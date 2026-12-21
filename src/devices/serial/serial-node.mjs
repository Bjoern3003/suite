import nodeFs from 'node:fs';
import { spawn as nodeSpawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { withoutOpenknxEnv } from '../../shared/server/access/child-env.js';
import { parseConsoleInfo } from '../usb/console-info.mjs';
import { needsDtr } from '../usb/usb-ids.mjs';
import { runCommand } from '../system/run-command.mjs';
import { createBridgePort } from './bridge-port.mjs';

export const BAUD = 115200;
export const INFO_COMMAND = 'info\r\n';
const STDERR_GRACE_MS = 100;
export const DEFAULTS = Object.freeze({ totalMs: 3000, quietMs: 300, pollMs: 40 });
export const MODE_EXE = `${process.env.SystemRoot || process.env.windir || 'C:\\Windows'}\\System32\\mode.com`;
export const STTY_PATHS = Object.freeze(['/bin/stty', '/usr/bin/stty']);
const MAX_TEXT = 64 * 1024;
const EXPIRED = Symbol('expired');

export const READER_SCRIPT = fileURLToPath(new URL('./win-reader.cjs', import.meta.url));

export function createNodeReaderSpawn({ spawn = nodeSpawn, execPath = process.execPath, env = withoutOpenknxEnv(process.env), script = READER_SCRIPT } = {}) {
  return (devicePath, hex) => spawn(execPath, [script, devicePath, hex], { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true, shell: false, env: { ...env, ELECTRON_RUN_AS_NODE: '1' } });
}

export function normalizePath(path, platform = process.platform) {
  const p = String(path ?? '');
  if (platform === 'win32') {
    const m = /^COM([1-9]\d{0,2})$/i.exec(p);
    return m ? { kind: 'com', name: `COM${m[1]}`, device: `\\\\.\\COM${m[1]}` } : null;
  }
  const re = platform === 'linux' ? /^\/dev\/tty(?:ACM|USB)\d+$/ : platform === 'darwin' ? /^\/dev\/cu\.[A-Za-z0-9._-]+$/ : /^\/dev\/(?:tty(?:ACM|USB)\d+|cu\.[A-Za-z0-9._-]+)$/;
  return re.test(p) ? { kind: 'tty', name: p, device: p } : null;
}

export const modeArgs = (name, chip, kind = null) => [`${name}:`, `BAUD=${BAUD}`, 'PARITY=n', 'DATA=8', 'STOP=1', 'TO=off', 'XON=off', 'ODSR=off', 'OCTS=off', 'IDSR=off', `DTR=${needsDtr(chip, kind) ? 'on' : 'off'}`, 'RTS=off'];

export const sttyArgs = (device, platform = process.platform) => [
  platform === 'darwin' ? '-f' : '-F', device, String(BAUD), 'raw', '-echo', '-echoe', '-echok', '-echoctl', '-echoke', 'cs8', '-parenb', '-cstopb', 'clocal', 'cread', '-crtscts', '-hupcl', 'min', '0', 'time', '1',
];

const code = (e) => String(e?.code ?? e?.name ?? 'error');
const BUSY = new Set(['EBUSY', 'EACCES', 'EPERM']);
const LOST = new Set(['EIO', 'ENXIO', 'ENODEV', 'ENOENT', 'ENOTTY']);

export async function readInfoNode({
  path, chip = null, kind = null, platform = process.platform, run = runCommand, fs = nodeFs, spawnReader = createNodeReaderSpawn(), createPort = createBridgePort, setTimer = setTimeout, clearTimer = clearTimeout,
  totalMs = DEFAULTS.totalMs, quietMs = DEFAULTS.quietMs, pollMs = DEFAULTS.pollMs,
} = {}) {
  const steps = [];
  const fail = (status, reason, text = '') => ({ status, info: null, text, reason, steps });
  const target = normalizePath(path, platform);
  if (!target) return fail('open-failed', 'bad-path');

  const timers = new Set();
  const timer = (fn, ms) => { const h = setTimer(fn, ms); h?.unref?.(); timers.add(h); return h; };
  const untimer = (h) => { clearTimer(h); timers.delete(h); };
  const sleep = (ms) => new Promise((resolve) => { timer(resolve, ms); });
  let expired = false;
  let onExpire = null;
  let expire;
  const deadline = new Promise((resolve) => { expire = resolve; });
  timer(() => { expired = true; expire(EXPIRED); if (onExpire) onExpire(); }, totalMs);
  const step = (promise) => Promise.race([Promise.resolve(promise), deadline]).then((v) => { if (v === EXPIRED) throw Object.assign(new Error('timeout'), { code: 'ETIMEDOUT' }); return v; });
  const cleanup = () => { for (const h of [...timers]) untimer(h); };

  let text = '';
  let info = null;
  const decoder = new TextDecoder();
  let stop = false;
  let quiet = null;
  let wake = null;
  const finish = () => { stop = true; if (wake) wake(); };
  onExpire = finish;
  const feed = (bytes) => {
    text += decoder.decode(bytes, { stream: true });
    if (text.length > MAX_TEXT) text = text.slice(-MAX_TEXT);
    info = parseConsoleInfo(text);
    if (quiet !== null) { untimer(quiet); quiet = null; }
    if (info.complete) finish();
    else if (info.ok) quiet = timer(finish, quietMs);
  };
  const result = (status, reason = null) => {
    cleanup();
    let s = status;
    if (s === 'no-answer' || (s === 'open-failed' && info?.ok)) s = info?.ok ? 'ok' : (text.trim() ? 'not-openknx' : 'no-answer');
    return { status: s, info: info?.ok ? info : null, text, reason, steps };
  };

  try {
    if (platform === 'win32') {
      if (needsDtr(chip, kind) && createPort) return await bridgeRead();
      const args = modeArgs(target.name, chip, kind);
      steps.push([MODE_EXE, ...args].join(' '));
      try { await step(run(MODE_EXE, args)); } catch (e) { if (e?.code === 'ETIMEDOUT' && expired) throw e; steps.push(`mode failed: ${code(e)}`); }
      return await windowsRead();
    }
    let stty = null;
    for (const candidate of STTY_PATHS) { try { await step(fs.promises.access(candidate)); stty = candidate; break; } catch (e) { if (e?.code === 'ETIMEDOUT') throw e; } }
    if (stty) {
      const args = sttyArgs(target.device, platform);
      steps.push([stty, ...args].join(' '));
      try { await step(run(stty, args)); } catch (e) { if (e?.code === 'ETIMEDOUT' && expired) throw e; steps.push(`stty failed: ${code(e)}`); }
    } else steps.push('stty not found');
    return await posixRead();
  } catch (e) {
    const c = code(e);
    steps.push(`error: ${c}`);
    if (c === 'ETIMEDOUT') return result('no-answer', 'timeout');
    return result(BUSY.has(c) ? 'busy-or-denied' : (LOST.has(c) ? 'lost' : 'open-failed'), c);
  }

  async function posixRead() {
    const flags = fs.constants.O_RDWR | (fs.constants.O_NOCTTY ?? 0) | (fs.constants.O_NONBLOCK ?? 0);
    steps.push(`open ${target.device}`);
    let fh;
    try { fh = await step(fs.promises.open(target.device, flags)); } catch (e) {
      const c = code(e);
      if (c === 'ETIMEDOUT') return result('no-answer', 'timeout');
      return result(BUSY.has(c) ? 'busy-or-denied' : (c === 'ENOENT' || c === 'ENXIO' ? 'lost' : 'open-failed'), c);
    }
    let status = 'no-answer';
    let reason = null;
    try {
      steps.push('write info');
      const out = Buffer.from(INFO_COMMAND, 'latin1');
      for (let attempt = 0; ; attempt += 1) {
        try { await step(fh.write(out, 0, out.length, null)); break; } catch (e) { if (code(e) !== 'EAGAIN' || attempt >= 5) throw e; await step(sleep(pollMs)); }
      }
      steps.push('read');
      const buf = Buffer.alloc(4096);
      while (!stop) {
        let n = 0;
        try { n = (await step(fh.read(buf, 0, buf.length, null))).bytesRead; } catch (e) { if (code(e) !== 'EAGAIN') throw e; }
        if (n > 0) feed(buf.subarray(0, n));
        else if (!stop) await Promise.race([sleep(pollMs), new Promise((resolve) => { wake = resolve; })]);
      }
    } catch (e) {
      const c = code(e);
      reason = c;
      status = c === 'ETIMEDOUT' ? 'no-answer' : (LOST.has(c) ? 'lost' : 'open-failed');
    }
    steps.push('close');
    await Promise.race([Promise.resolve().then(() => fh.close()).catch(() => {}), new Promise((resolve) => { timer(resolve, 1000); })]);
    return result(status, reason);
  }

  async function bridgeRead() {
    const port = createPort({ path: target.name, setTimer, clearTimer, openTimeoutMs: totalMs, ackTimeoutMs: totalMs });
    const mapOpen = (e) => {
      const msg = String(e?.message ?? e);
      if (/^busy:/.test(msg)) return ['busy-or-denied', 'EACCES'];
      if (/does not exist|nicht vorhanden|ENOENT/i.test(msg)) return ['lost', 'ENOENT'];
      return ['open-failed', msg.replace(/^open-failed:\s*/, '').slice(0, 120) || 'open-failed'];
    };
    let status = 'no-answer';
    let reason = null;
    let opened = false;
    try {
      steps.push(`bridge open ${target.name} ${BAUD} dtr=on rts=off`);
      try { await step(port.open({ baudRate: BAUD, dtr: true })); opened = true; } catch (e) {
        if (e?.code === 'ETIMEDOUT') throw e;
        [status, reason] = mapOpen(e);
        steps.push(`bridge open failed: ${reason}`);
        throw Object.assign(new Error(reason), { code: 'HANDLED' });
      }
      steps.push('write info');
      await step(port.writable.getWriter().write(Buffer.from(INFO_COMMAND, 'latin1')));
      steps.push('read');
      const reader = port.readable?.getReader();
      while (!stop && reader) {
        const r = await step(Promise.race([reader.read(), new Promise((resolve) => { wake = () => resolve({ done: false, value: null }); })]));
        if (stop) break;
        if (r.done) { status = 'lost'; reason = 'ENODEV'; break; }
        if (r.value?.length) feed(r.value);
      }
    } catch (e) {
      if (e?.code === 'ETIMEDOUT') { status = 'no-answer'; reason = 'timeout'; }
      else if (e?.code !== 'HANDLED') {
        const m = String(e?.message ?? e);
        status = opened ? 'lost' : 'open-failed';
        reason = e?.name === 'NetworkError' || /lost/i.test(m) ? 'ENODEV' : m.slice(0, 120);
        steps.push(`error: ${reason}`);
      }
    }
    steps.push('bridge close');
    await Promise.race([Promise.resolve().then(() => port.close()).catch(() => {}), new Promise((resolve) => { timer(resolve, 2000); })]);
    return result(status, reason);
  }

  function windowsRead() {
    return new Promise((resolve) => {
      steps.push(`spawn reader ${target.device}`);
      let child;
      let exitCode = null;
      let errText = '';
      let settled = false;
      const done = (status, reason = null) => {
        if (settled) return;
        settled = true;
        steps.push('kill reader');
        try { child?.kill('SIGKILL'); } catch { }
        resolve(result(status, reason));
      };
      try {
        child = spawnReader(target.device, Buffer.from(INFO_COMMAND, 'latin1').toString('hex'));
      } catch (e) { resolve(result('open-failed', code(e))); return; }
      child.stdout?.on('data', (b) => { if (!settled) feed(b); });
      let exited = false;
      let errEnded = !child.stderr;
      const evaluate = () => {
        if (settled || !exited) return;
        const ec = errText.trim() || null;
        if (exitCode === 3) done(BUSY.has(ec) ? 'busy-or-denied' : (ec === 'ENOENT' ? 'lost' : 'open-failed'), ec);
        else if (exitCode === 4 || exitCode === 5 || exitCode === 6) done(LOST.has(ec) || exitCode === 5 ? 'lost' : 'open-failed', ec);
        else done('no-answer', `exit ${exitCode}`);
      };
      child.stderr?.on('data', (b) => { errText += String(b); });
      for (const ev of ['end', 'close']) child.stderr?.on(ev, () => { errEnded = true; evaluate(); });
      child.on('error', (e) => done('open-failed', code(e)));
      child.on('exit', (c) => {
        exitCode = c;
        exited = true;
        if (settled) return;
        if (errEnded || errText !== '') { evaluate(); return; }
        timer(() => { errEnded = true; evaluate(); }, STDERR_GRACE_MS);
      });
      wake = () => done('no-answer');
      onExpire = finish;
    });
  }
}

import { spawn as nodeSpawn } from 'node:child_process';
import { withoutOpenknxEnv } from '../../shared/server/access/child-env.js';
import { powershellPath, powershellArgs } from '../system/powershell.mjs';
import { BRIDGE_SCRIPT } from './win-serial-bridge-script.mjs';

export function comName(p) {
  const m = /^(?:\\\\\.\\)?(COM[0-9]+)$/i.exec(String(p ?? ''));
  return m ? m[1].toUpperCase() : null;
}

const toHex = (b) => Buffer.from(b).toString('hex');
const fail = (message, name = 'Error') => Object.assign(new Error(message), { name });

export function createBridgePort({
  path: portPath, spawn = nodeSpawn, env = withoutOpenknxEnv(process.env), powershell = powershellPath(env), usbInfo = null, signal = null,
  setTimer = setTimeout, clearTimer = clearTimeout, openTimeoutMs = 20000, ackTimeoutMs = 10000, onTrace = () => {},
} = {}) {
  const name = comName(portPath);
  const signals = { dtr: false, rts: false };
  let child = null;
  let state = 'closed';
  let exited = null;
  let stderrText = '';
  let lineBuf = '';
  const acks = [];
  const chunks = [];
  let waiters = [];
  let openAck = null;

  const wakeReaders = (err) => {
    const w = waiters; waiters = [];
    if (err) w.forEach((x) => x.reject(err)); else w.forEach((x) => x.wake());
  };
  const rejectAcks = (err) => {
    if (openAck) { const o = openAck; openAck = null; clearTimer(o.timer); o.reject(err); }
    while (acks.length) { const a = acks.shift(); clearTimer(a.timer); a.reject(err); }
  };
  const lost = (message) => {
    if (exited) return;
    exited = message;
    const opening = state !== 'open';
    state = 'closed';
    const err = fail(opening ? `open-failed: ${message}` : `port lost: ${message}`, 'NetworkError');
    rejectAcks(err);
    wakeReaders(err);
  };

  const onLine = (line) => {
    const l = line.replace(/\r$/, '');
    if (!l) return;
    if (l.startsWith('R ')) {
      chunks.push(Uint8Array.from(Buffer.from(l.slice(2), 'hex')));
      wakeReaders();
    } else if (l === 'O') {
      if (openAck) { const o = openAck; openAck = null; clearTimer(o.timer); state = 'open'; o.resolve(); }
    } else if (l === 'K') {
      const a = acks.shift();
      if (a) { clearTimer(a.timer); a.resolve(); }
    } else if (l[0] === 'E') {
      const m = /^E (\S+)\s*(.*)$/.exec(l) ?? [null, 'failed', l.slice(1).trim()];
      const [, code, text] = m;
      onTrace(`bridge error ${code} ${text}`);
      if (openAck) {
        const o = openAck; openAck = null; clearTimer(o.timer);
        o.reject(fail(code === 'busy' ? `busy: ${text} (access denied, port in use)` : `open-failed: ${text}`, code === 'busy' ? 'InvalidStateError' : 'NetworkError'));
      } else if (code === 'port-lost') {
        lost(text || 'port lost');
        try { child?.kill(); } catch { }
      } else {
        const a = acks.shift();
        if (a) { clearTimer(a.timer); a.reject(fail(`${code}: ${text}`)); }
      }
    }
  };

  const command = (text) => new Promise((resolve, reject) => {
    if (state !== 'open' || !child) { reject(fail('port is not open', 'InvalidStateError')); return; }
    const entry = { resolve, reject, timer: null };
    entry.timer = setTimer(() => {
      const i = acks.indexOf(entry); if (i >= 0) acks.splice(i, 1);
      const dead = child;
      reject(fail(`bridge did not answer (${text.split(' ')[0]})`, 'NetworkError'));
      lost('bridge did not answer');
      try { dead?.kill(); } catch { }
    }, ackTimeoutMs);
    acks.push(entry);
    try { child.stdin.write(`${text}\n`); } catch (e) {
      const i = acks.indexOf(entry); if (i >= 0) acks.splice(i, 1);
      clearTimer(entry.timer);
      reject(fail(`port lost: ${e?.message ?? e}`, 'NetworkError'));
    }
  });

  const reader = {
    read: () => new Promise((resolve, reject) => {
      const attempt = () => {
        if (chunks.length) { resolve({ done: false, value: chunks.shift() }); return; }
        if (state !== 'open') { resolve({ done: true }); return; }
        waiters.push({ wake: attempt, reject });
      };
      attempt();
    }),
    async cancel() { },
    releaseLock() {},
  };
  const writer = {
    async write(bytes) { await command(`W ${toHex(bytes)}`); },
    releaseLock() {},
  };

  return {
    getInfo: () => (usbInfo ? { ...usbInfo } : {}),
    get readable() { return state === 'open' ? { getReader: () => reader } : null; },
    get writable() { return state === 'open' ? { getWriter: () => writer } : null; },

    async open({ baudRate = 115200, dtr = false } = {}) {
      if (!name) throw fail(`open-failed: invalid port name ${portPath}`);
      if (state !== 'closed') throw fail('busy: port already open', 'InvalidStateError');
      state = 'opening'; exited = null; stderrText = ''; lineBuf = ''; chunks.length = 0;
      signals.dtr = !!dtr; signals.rts = false;
      try {
        child = spawn(powershell, powershellArgs(BRIDGE_SCRIPT), { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true, shell: false, env });
      } catch (e) { state = 'closed'; child = null; throw fail(`open-failed: ${e?.message ?? e}`); }
      const mine = child;
      mine.stdout.on('data', (d) => {
        if (mine !== child) return;
        lineBuf += Buffer.isBuffer(d) ? d.toString('latin1') : String(d);
        let i;
        while ((i = lineBuf.indexOf('\n')) >= 0) { const l = lineBuf.slice(0, i); lineBuf = lineBuf.slice(i + 1); onLine(l); }
      });
      mine.stderr?.on?.('data', (d) => { stderrText = (stderrText + String(d)).slice(-600); });
      mine.stdin?.on?.('error', () => {});
      mine.on('error', (e) => { if (mine === child) lost(e?.message ?? String(e)); });
      mine.on('exit', (code) => { if (mine === child) lost(`bridge ended (exit ${code})${stderrText.trim() ? `: ${stderrText.trim().slice(-200)}` : ''}`); });
      const opened = new Promise((resolve, reject) => {
        openAck = { resolve, reject, timer: setTimer(() => { openAck = null; reject(fail('open-failed: bridge did not answer in time', 'NetworkError')); }, openTimeoutMs) };
      });
      try { mine.stdin.write(`A ${name} ${baudRate}${dtr ? ' D1' : ''}\n`); } catch (e) { lost(e?.message ?? String(e)); }
      const onAbort = () => { if (state === 'opening') { lost('aborted'); try { mine.kill(); } catch { } } };
      signal?.addEventListener?.('abort', onAbort);
      if (signal?.aborted) onAbort();
      try { await opened; } catch (e) { await this.close().catch(() => {}); throw e; } finally { signal?.removeEventListener?.('abort', onAbort); }
    },

    async setSignals({ dataTerminalReady, requestToSend } = {}) {
      if (dataTerminalReady !== undefined) signals.dtr = !!dataTerminalReady;
      if (requestToSend !== undefined) signals.rts = !!requestToSend;
      await command(`S D${signals.dtr ? 1 : 0} R${signals.rts ? 1 : 0}`);
    },

    async setSignalSequence(steps = []) {
      const tokens = [];
      for (const s of steps) {
        if (s.dataTerminalReady !== undefined) { signals.dtr = !!s.dataTerminalReady; tokens.push(`D${signals.dtr ? 1 : 0}`); }
        if (s.requestToSend !== undefined) { signals.rts = !!s.requestToSend; tokens.push(`R${signals.rts ? 1 : 0}`); }
      }
      if (tokens.length) await command(`S ${tokens.join(' ')}`);
    },

    async setBaudRate(baud) {
      const n = Number(baud);
      if (!Number.isInteger(n) || n < 300 || n > 4_000_000) throw fail(`bad-args: invalid baud rate ${baud}`);
      await command(`B ${n}`);
    },

    async close() {
      const c = child;
      const live = !exited;
      state = 'closed'; child = null; exited = exited ?? 'closed';
      rejectAcks(fail('port closed', 'InvalidStateError'));
      wakeReaders();
      if (!c || !live) return;
      await new Promise((resolve) => {
        const t = setTimer(() => { try { c.kill(); } catch { } resolve(); }, 1500);
        c.on('exit', () => { clearTimer(t); resolve(); });
        try { c.stdin.write('Q\n'); c.stdin.end(); } catch { clearTimer(t); try { c.kill(); } catch { } resolve(); }
      });
    },
  };
}

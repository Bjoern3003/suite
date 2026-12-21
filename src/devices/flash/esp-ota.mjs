import crypto from 'node:crypto';
import dgram from 'node:dgram';
import net from 'node:net';
import { classifyEspImage, otaAppSlice } from './esp-image.mjs';
import { uf2ToBin, gzipBin, isGzip } from './uf2-bin.mjs';

export const OTA_COMMAND_FLASH = 0;
export const OTA_COMMAND_AUTH = 200;
export const OTA_DEFAULT_PORT = 3232;
export const OTA_DEFAULTS = Object.freeze({
  inviteTries: 10, inviteTimeoutMs: 10000, authTimeoutMs: 10000, acceptTimeoutMs: 10000,
  chunkTimeoutMs: 10000, resultTimeoutMs: 60000, resultTries: 5, chunkSize: 1024,
});
export const OTA_PROGRAMMING_HINT_RP = 'The device did not answer the invitation. OTA may have to be allowed first: switch the device to programming mode, or set the ETS parameter for OTA to "always" (not "never").';
export const OTA_PROGRAMMING_HINT = 'The device did not answer the invitation. OTA may have to be allowed on the device first (programming mode).';

const md5 = (data) => crypto.createHash('md5').update(data).digest('hex');

export function createDefaultUdp() {
  const s = dgram.createSocket('udp4');
  return {
    send: (buf, port, host) => new Promise((resolve, reject) => s.send(buf, port, host, (e) => (e ? reject(e) : resolve()))),
    on: (ev, fn) => { s.on(ev, fn); },
    close: () => { try { s.close(); } catch { } },
  };
}

export function createDefaultTcpServer() {
  const server = net.createServer();
  return {
    listen: (port, address) => new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(port, address, () => { server.off('error', reject); resolve(server.address().port); });
    }),
    on: (ev, fn) => {
      if (ev === 'connection') {
        server.on('connection', (s) => {
          s.on('error', () => {});
          fn({
            remoteAddress: s.remoteAddress,
            write: (buf) => new Promise((res, rej) => s.write(buf, (e) => (e ? rej(e) : res()))),
            on: (e, f) => { s.on(e, f); },
            destroy: () => s.destroy(),
          });
        });
      } else server.on(ev, fn);
    },
    close: () => { try { server.close(); } catch { } },
  };
}

const sameAddress = (a, b) => {
  const norm = (x) => String(x ?? '').toLowerCase().replace(/%.*$/, '').replace(/^::ffff:/, '');
  return norm(a) !== '' && norm(a) === norm(b);
};

export function otaAuthResponse({ password, nonce, name = '', size, md5Hex, host }) {
  const cnonce = md5(`${name}${size}${md5Hex}${host}`);
  const result = md5(`${md5(password)}:${nonce}:${cnonce}`);
  return { cnonce, result };
}

class Stop extends Error {
  constructor(status, message, extra = {}) { super(message); this.status = status; this.extra = extra; }
}

export function prepareOtaImage({ firmware, name = '', chip = '' }) {
  const isRp = chip === 'rp2040' || chip === 'rp2350';
  const kind = classifyEspImage(firmware, name);
  if (!isRp) {
    if (kind.kind === 'complete' && kind.otaApp) {
      const { offset, size } = kind.otaApp;
      return { ok: true, payload: otaAppSlice(firmware, kind.otaApp), imageKind: 'complete', compressed: false, extracted: { offset, size } };
    }
    if (kind.kind !== 'app') return { ok: false, error: 'not-app-image', imageKind: kind.kind, message: `OTA accepts only an application image (found: ${kind.kind}).` };
    return { ok: true, payload: firmware, imageKind: 'app', compressed: false };
  }
  if (kind.kind === 'app' || kind.kind === 'complete') return { ok: false, error: 'esp-image-for-rp', imageKind: kind.kind, message: 'This is an ESP32 image, not firmware for an RP2040/RP2350.' };
  if (isGzip(firmware)) return { ok: true, payload: firmware, imageKind: 'gzip', compressed: true };
  if (kind.kind === 'uf2') {
    const r = uf2ToBin(firmware);
    if (!r.ok) return { ok: false, error: `uf2-${r.error}`, imageKind: 'uf2', message: `Invalid UF2 file (${r.error}).` };
    if (r.chip !== chip) return { ok: false, error: 'wrong-chip', imageKind: 'uf2', message: `The UF2 file is for ${r.chip}, the device is an ${chip}.` };
    return { ok: true, payload: gzipBin(r.bin), imageKind: 'uf2', compressed: true };
  }
  if (/.bin$/i.test(String(name))) return { ok: true, payload: gzipBin(firmware), imageKind: 'bin', compressed: true };
  return { ok: false, error: 'unknown-image', imageKind: 'unknown', message: 'Unknown file type; expected .uf2, .bin or .bin.gz.' };
}

export async function uploadOta(options) {
  const {
    host, port = OTA_DEFAULT_PORT, firmware: input, password = '', name = '', chip = '', hostAddress, hostPort = 0,
    createUdp = createDefaultUdp, createTcpServer = createDefaultTcpServer,
    timers = { setTimeout, clearTimeout }, onProgress = () => {}, signal,
  } = options || {};
  const lim = { ...OTA_DEFAULTS, ...(options?.limits || {}) };
  const isRp = chip === 'rp2040' || chip === 'rp2350';
  const hint = isRp ? OTA_PROGRAMMING_HINT_RP : OTA_PROGRAMMING_HINT;
  if (!host || !hostAddress || !Buffer.isBuffer(input) || !input.length) {
    return { status: 'invalid', message: 'Missing host, host address or firmware.', md5: '', size: 0 };
  }
  if (!net.isIP(String(host).replace(/^::ffff:/i, ''))) return { status: 'invalid', message: 'The device address must be an IP address.', md5: '', size: input.length };
  const prepared = prepareOtaImage({ firmware: input, name, chip });
  if (!prepared.ok) return { status: 'invalid', message: prepared.message, imageKind: prepared.imageKind, error: prepared.error, md5: '', size: input.length };
  const firmware = prepared.payload;
  const size = firmware.length;
  const fileMd5 = md5(firmware);
  const base = { md5: fileMd5, size, imageKind: prepared.imageKind, compressed: prepared.compressed };
  const progress = (phase, sent = 0, extra = {}) => { try { onProgress({ phase, sent, total: size, fraction: size ? sent / size : 0, ...extra }); } catch { } };

  const cleanups = [];
  const abortWaiters = new Set();
  let aborted = false;
  const onAbort = () => { aborted = true; for (const w of [...abortWaiters]) w(); };
  if (signal) {
    if (signal.aborted) return { status: 'aborted', message: 'Aborted.', ...base };
    signal.addEventListener('abort', onAbort, { once: true });
    cleanups.push(() => signal.removeEventListener('abort', onAbort));
  }

  const wait = (ms, register, onTimeout) => new Promise((resolve, reject) => {
    let done = false;
    let unregister = () => {};
    let t = null;
    const finish = (fn, v) => {
      if (done) return;
      done = true;
      timers.clearTimeout(t);
      abortWaiters.delete(abort);
      unregister();
      fn(v);
    };
    const abort = () => finish(reject, new Stop('aborted', 'Aborted.'));
    t = timers.setTimeout(() => finish(reject, onTimeout()), ms);
    abortWaiters.add(abort);
    unregister = register((v) => finish(resolve, v), (e) => finish(reject, e)) || (() => {});
    if (aborted) abort();
  });

  const server = createTcpServer();
  cleanups.push(() => server.close());
  let udp = null;
  let conn = null;
  cleanups.push(() => { if (udp) udp.close(); });
  cleanups.push(() => { if (conn) conn.destroy(); });

  try {
    let connectedResolve;
    const connected = new Promise((r) => { connectedResolve = r; });
    server.on('error', () => {});
    server.on('connection', (s) => { if (conn || !sameAddress(s.remoteAddress, host)) s.destroy(); else { conn = s; connectedResolve(s); } });
    let boundPort;
    try { boundPort = await server.listen(hostPort, hostAddress); } catch (e) {
      throw new Stop('listen-failed', `Listen failed: ${e?.message || e}`);
    }

    udp = createUdp();
    const inbox = [];
    let inboxWake = null;
    udp.on('message', (buf) => { inbox.push(String(buf)); if (inboxWake) inboxWake(); });
    udp.on('error', () => {});
    const nextMessage = (ms, onTimeout) => wait(ms, (res) => {
      const check = () => { if (inbox.length) { inboxWake = null; res(inbox.shift()); } };
      inboxWake = check;
      check();
      return () => { inboxWake = null; };
    }, onTimeout);

    const invite = Buffer.from(`${OTA_COMMAND_FLASH} ${boundPort} ${size} ${fileMd5}\n`);
    let answer = null;
    for (let attempt = 1; attempt <= lim.inviteTries && answer === null; attempt++) {
      progress('invite', 0, { attempt });
      try { await udp.send(invite, port, host); } catch (e) { throw new Stop('no-response', `Host ${host} not found: ${e?.message || e}`, { hint }); }
      try { answer = await nextMessage(lim.inviteTimeoutMs, () => new Stop('no-response', 'timeout')); } catch (e) {
        if (!(e instanceof Stop) || e.status !== 'no-response') throw e;
      }
    }
    if (answer === null) throw new Stop('no-response', 'No response from the device.', { hint });

    if (answer !== 'OK') {
      if (answer.startsWith('ERR')) throw new Stop('device-error', `Device reported: ${answer}`);
      if (!answer.startsWith('AUTH')) throw new Stop('bad-answer', `Bad answer: ${answer}`);
      const nonce = answer.split(/\s+/)[1] || '';
      if (!password) throw new Stop('auth-required', 'The device requires a password.');
      progress('auth');
      const { cnonce, result } = otaAuthResponse({ password, nonce, name, size, md5Hex: fileMd5, host });
      await udp.send(Buffer.from(`${OTA_COMMAND_AUTH} ${cnonce} ${result}\n`), port, host);
      const reply = await nextMessage(lim.authTimeoutMs, () => new Stop('auth-failed', 'No answer to the authentication.'));
      if (reply !== 'OK') throw new Stop('auth-failed', `Authentication failed: ${reply}`);
    }
    udp.close();
    udp = null;

    progress('connect');
    const sock = await wait(lim.acceptTimeoutMs, (res) => { connected.then(res); }, () => new Stop('device-not-connected', 'No response from device (no TCP connection).'));

    const rx = [];
    let rxWake = null;
    let closed = false;
    sock.on('data', (b) => { rx.push(String(b)); if (rxWake) rxWake(); });
    sock.on('close', () => { closed = true; if (rxWake) rxWake(); });
    sock.on('error', () => { closed = true; if (rxWake) rxWake(); });
    const nextData = (ms, onTimeout) => wait(ms, (res, rej) => {
      const check = () => {
        if (rx.length) { rxWake = null; const all = rx.join(''); rx.length = 0; res(all); }
        else if (closed) { rxWake = null; rej(new Stop('upload-error', 'Connection closed by the device.')); }
      };
      rxWake = check;
      check();
      return () => { rxWake = null; };
    }, onTimeout);

    progress('upload', 0);
    let sent = 0;
    let lastOk = false;
    while (sent < size) {
      const chunk = firmware.subarray(sent, Math.min(size, sent + lim.chunkSize));
      try { await sock.write(chunk); } catch (e) { throw new Stop('upload-error', `Error uploading: ${e?.message || e}`, { sent }); }
      sent += chunk.length;
      progress('upload', sent);
      let res;
      try { res = await nextData(lim.chunkTimeoutMs, () => new Stop('upload-error', 'Error uploading: no acknowledgement from the device.')); } catch (e) {
        if (e instanceof Stop && e.status === 'upload-error') e.extra = { ...e.extra, sent };
        throw e;
      }
      lastOk = res.includes('OK');
    }

    if (!lastOk) {
      progress('finish', sent);
      let ok = false;
      let lastText = '';
      for (let i = 0; i < lim.resultTries && !ok; i++) {
        const res = await nextData(lim.resultTimeoutMs, () => new Stop('device-error', 'No result from the device.', { sent }));
        lastText = res.trim();
        ok = res.includes('OK');
      }
      if (!ok) throw new Stop('device-error', `Error response from device${lastText ? `: ${lastText}` : ''}`, { sent });
    }
    progress('finish', size);
    return { status: 'ok', message: 'Success', sent: size, ...base };
  } catch (e) {
    if (e instanceof Stop) return { status: e.status, message: e.message, ...e.extra, ...base };
    return { status: 'upload-error', message: String(e?.message || e), ...base };
  } finally {
    for (const c of cleanups.reverse()) { try { c(); } catch { } }
  }
}

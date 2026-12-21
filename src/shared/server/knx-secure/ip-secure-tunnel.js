import net from 'node:net';
import { randomBytes } from 'node:crypto';
import { EventEmitter } from 'node:events';
import {
  SECURE_SERVICE as SV, SESSION_STATUS as ST, createSessionKeys, passwordHash, deviceAuthenticationCode, sessionResponseMac, sessionAuthenticateMac,
  buildSessionRequest, buildSessionAuthenticate, buildSessionStatus, parseSessionResponse, buildWrapper, parseWrapper, openWrapper, equalBytes, SEQ_MAX,
} from './ip-secure-wire.js';

export const IP_SECURE_TIMING = { connectMs: 5000, responseMs: 10000, statusMs: 10000, keepaliveMs: 14000 };
const MAX_FRAME = 4096;

export class IpSecureError extends Error {
  constructor(code, detail = '') { super(detail || code); this.name = 'IpSecureError'; this.code = code; this.detail = detail; }
}

const OWN_SERIAL = Uint8Array.from([0x00, 0xfa, ...randomBytes(4)]);
const globalTimers = {
  setTimeout: (fn, ms) => globalThis.setTimeout(fn, ms), clearTimeout: (t) => globalThis.clearTimeout(t),
  setInterval: (fn, ms) => globalThis.setInterval(fn, ms), clearInterval: (t) => globalThis.clearInterval(t),
};
const statusText = (code) => `0x${code.toString(16).padStart(2, '0')}`;

export function openSecureSocket({
  ip, port, user = 1, password = '', authCode = null, serial = OWN_SERIAL, createConnection = (o) => net.createConnection(o), timing = {}, timers = globalTimers, sessionKeys = createSessionKeys,
}) {
  const T = { ...IP_SECURE_TIMING, ...timing };
  return new Promise((resolve, reject) => {
    const sock = createConnection({ host: ip, port });
    const out = new EventEmitter();
    let stage = 'connect';
    let key = null;
    let sessionId = 0;
    let seqOut = 0;
    let seqIn = -1;
    let clientKeys = null;
    let serverPublic = null;
    let wait = null;
    let keepalive = null;
    let buf = Buffer.alloc(0);
    let deliberate = false;
    let settled = false;
    const local = { address: '0.0.0.0', port: 0 };

    const settle = (fn, v) => { if (settled) return; settled = true; fn(v); };
    function shutdown() {
      timers.clearTimeout(wait);
      timers.clearInterval(keepalive);
      stage = 'closed';
      try { sock.destroy(); } catch { }
    }
    function fail(code, detail = '') { shutdown(); settle(reject, new IpSecureError(code, detail)); }
    function lost(reason) {
      if (stage === 'closed') return;
      const wasOpen = stage === 'open';
      shutdown();
      if (wasOpen && !deliberate) out.emit('lost', reason);
    }
    const arm = (ms, what) => { timers.clearTimeout(wait); wait = timers.setTimeout(() => fail('timeout', what), ms); wait.unref?.(); };

    function writeInner(inner) {
      if (seqOut > SEQ_MAX) return Promise.reject(new IpSecureError('secureSession', 'sequence'));
      const frame = buildWrapper({ key, sessionId, seq: seqOut++, serial, tag: 0, inner });
      return new Promise((res, rej) => { sock.write(Buffer.from(frame), (e) => (e ? rej(e) : res())); });
    }

    function onResponse(f) {
      const r = parseSessionResponse(f);
      if (!r) return;
      if (r.sessionId === 0) { fail('secureSession', 'sessionId'); return; }
      const derived = clientKeys.derive(r.publicKey);
      if (!derived) { fail('secureSession', 'publicKey'); return; }
      if (authCode !== null && authCode !== undefined) {
        const want = sessionResponseMac(deviceAuthenticationCode(authCode), r.sessionId, clientKeys.publicKey, r.publicKey);
        if (!equalBytes(want, r.mac)) { fail('secureServer'); return; }
      }
      serverPublic = r.publicKey;
      sessionId = r.sessionId;
      key = derived.sessionKey;
      stage = 'auth';
      arm(T.statusMs, 'status');
      const hash = passwordHash(password);
      writeInner(buildSessionAuthenticate(user, sessionAuthenticateMac(hash, user, clientKeys.publicKey, serverPublic))).catch((e) => fail('connect', String(e?.message ?? e)));
    }
    function onInner(inner) {
      const service = (inner[2] << 8) | inner[3];
      if (service === SV.SESSION_STATUS && inner.length === 8) {
        const code = inner[6];
        if (stage === 'auth') {
          if (code === ST.AUTHENTICATION_SUCCESS) {
            timers.clearTimeout(wait);
            stage = 'open';
            keepalive = timers.setInterval(() => { writeInner(buildSessionStatus(ST.KEEPALIVE)).catch(() => {}); }, T.keepaliveMs);
            keepalive.unref?.();
            settle(resolve, out);
          } else fail(code === ST.AUTHENTICATION_FAILED ? 'secureLogin' : 'secureSession', statusText(code));
          return;
        }
        if (code !== ST.KEEPALIVE && code !== ST.AUTHENTICATION_SUCCESS) lost(`status ${statusText(code)}`);
        return;
      }
      if (stage !== 'open' || service === SV.WRAPPER || service === SV.SESSION_REQUEST || service === SV.SESSION_RESPONSE || service === SV.SESSION_AUTHENTICATE) return;
      out.emit('message', Buffer.from(inner), { address: ip, port, family: 'IPv4', size: inner.length });
    }
    function onWrapper(f) {
      if (stage !== 'auth' && stage !== 'open') return;
      const p = parseWrapper(f);
      if (!p || p.sessionId !== sessionId || p.tag !== 0 || p.seq <= seqIn) return;
      const inner = openWrapper(p, key);
      if (!inner) return;
      seqIn = p.seq;
      onInner(inner);
    }
    function onFrame(f) {
      const service = (f[2] << 8) | f[3];
      if (service === SV.SESSION_RESPONSE && stage === 'response') onResponse(f);
      else if (service === SV.WRAPPER) onWrapper(f);
    }
    sock.on('data', (d) => {
      buf = buf.length ? Buffer.concat([buf, d]) : Buffer.from(d);
      while (buf.length >= 6 && stage !== 'closed') {
        const total = (buf[4] << 8) | buf[5];
        if (buf[0] !== 0x06 || buf[1] !== 0x10 || total < 6 || total > MAX_FRAME) { if (stage === 'open') lost('invalid frame'); else fail('secureSession', 'invalid frame'); return; }
        if (buf.length < total) break;
        const f = Uint8Array.from(buf.subarray(0, total));
        buf = buf.subarray(total);
        try { onFrame(f); } catch { }
      }
    });
    sock.on('error', (e) => {
      if (stage === 'connect' || stage === 'response' || stage === 'auth') fail('connect', String(e?.message ?? e));
      else lost('tcp error');
    });
    sock.on('close', () => {
      if (stage === 'connect' || stage === 'response') fail('connect', 'closed');
      else if (stage === 'auth') fail('secureSession', 'closed');
      else lost('tcp closed');
    });

    out.send = (bytes, _port, _ip, cb) => {
      if (stage !== 'open') { const e = new IpSecureError('closed'); if (cb) cb(e); else out.emit('error', e); return; }
      writeInner(Uint8Array.from(bytes)).then(() => cb?.(null), (e) => cb?.(e));
    };
    out.close = () => {
      if (stage === 'closed') return;
      deliberate = true;
      if (stage === 'open') {
        timers.clearInterval(keepalive);
        writeInner(buildSessionStatus(ST.CLOSE)).catch(() => {}).finally(() => { stage = 'closed'; try { sock.end(); } catch { } const t = timers.setTimeout(() => { try { sock.destroy(); } catch { } }, 200); t.unref?.(); });
        stage = 'closing';
      } else shutdown();
    };
    out.address = () => ({ ...local });
    Object.defineProperty(out, 'session', { get: () => (stage === 'open' ? { id: sessionId, user } : null) });

    arm(T.connectMs, 'connect');
    sock.once('connect', () => {
      if (stage !== 'connect') return;
      try { local.address = sock.localAddress ?? local.address; local.port = sock.localPort ?? 0; sock.setNoDelay?.(true); } catch { }
      clientKeys = sessionKeys();
      stage = 'response';
      arm(T.responseMs, 'response');
      sock.write(Buffer.from(buildSessionRequest(clientKeys.publicKey)), (e) => { if (e) fail('connect', String(e?.message ?? e)); });
    });
  });
}

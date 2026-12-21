import { SECURE_SERVICE as SV, SESSION_STATUS as ST, generateKeyPair, sharedSecret, sessionKey, sessionResponseMac, sessionAuthenticateMac, buildSessionResponse, buildSessionStatus, buildWrapper, parseWrapper, openWrapper, SEQ_MAX } from './secure-crypto.mjs';
import { timingSafeEqual } from 'node:crypto';

export const SECURE_AUTH_TIMEOUT_MS = 10000;
export const SECURE_IDLE_TIMEOUT_MS = 60000;
export const STATUS_NAMES = new Map([[0, 'AUTHENTICATION_SUCCESS'], [1, 'AUTHENTICATION_FAILED'], [2, 'UNAUTHENTICATED'], [3, 'TIMEOUT'], [4, 'KEEPALIVE'], [5, 'CLOSE']]);
const HPAI_TCP_ROUTE_BACK = [0x08, 0x02, 0, 0, 0, 0, 0, 0];
const same = (a, b) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

export function createSecureSessions({ serial, config, maxSessions = () => 8, authTimeoutMs = SECURE_AUTH_TIMEOUT_MS, idleTimeoutMs = SECURE_IDLE_TIMEOUT_MS, keyPair = generateKeyPair, write, onEnd, onState }) {
  const sessions = new Map();
  let lastId = 0;
  const nextId = () => { for (let k = 0; k < 0xffff; k++) { lastId = (lastId % 0xffff) + 1; if (!sessions.has(lastId)) return lastId; } return null; };

  function arm(s, ms) {
    clearTimeout(s.timer);
    s.timer = setTimeout(() => end(s, ST.TIMEOUT, 'timeout'), ms);
    s.timer.unref?.();
  }
  function end(s, status, reason) {
    if (s.closed) return;
    if (status !== null) send(s, buildSessionStatus(status));
    s.closed = true;
    clearTimeout(s.timer);
    sessions.delete(s.id);
    try { onEnd?.(s, reason); } catch { }
  }
  function send(s, inner, meta = {}) {
    if (s.closed || s.seqOut > SEQ_MAX) return null;
    const frame = buildWrapper({ key: s.key, sessionId: s.id, seq: s.seqOut++, serial, tag: 0, inner });
    return write(s.conn, frame, { session: s, inner, meta }) ?? true;
  }

  function request(frame, conn) {
    const b = Uint8Array.from(frame);
    if (b.length !== 46) return { note: `SESSION_REQUEST must be 46 B, got ${b.length} – discarded` };
    if (!HPAI_TCP_ROUTE_BACK.every((x, i) => b[6 + i] === x)) return { note: 'SESSION_REQUEST needs HPAI TCP route back – discarded' };
    const cfg = config();
    if (!cfg) return { note: 'KNX IP Secure not available – ignored' };
    if (sessions.size >= maxSessions()) return { note: `all ${maxSessions()} secure sessions in use – no SESSION_RESPONSE` };
    const clientPublic = b.slice(14, 46);
    const kp = keyPair();
    const shared = sharedSecret(kp.privateKey, clientPublic);
    if (!shared) return { note: 'client public key unusable – discarded' };
    const id = nextId();
    if (id === null) return { note: 'no free session identifier – no SESSION_RESPONSE' };
    const s = { id, conn, state: 'unauthenticated', user: null, clientPublic, serverPublic: kp.publicKey, key: sessionKey(shared), seqIn: -1, seqOut: 0, timer: null, closed: false };
    sessions.set(id, s);
    const mac = sessionResponseMac(cfg.deviceAuthCode(), id, clientPublic, kp.publicKey);
    write(conn, buildSessionResponse({ sessionId: id, publicKey: kp.publicKey, mac }), { session: null });
    arm(s, authTimeoutMs);
    return { ok: true, session: s };
  }

  function authenticate(s, inner) {
    if (inner.length !== 0x18 || inner[6] !== 0x00) return { note: 'SESSION_AUTHENTICATE malformed (length or reserved octet) – discarded', session: s };
    const user = inner[7];
    if (s.state === 'authenticated') { end(s, ST.AUTHENTICATION_FAILED, 'second SESSION_AUTHENTICATE'); return { note: 'second SESSION_AUTHENTICATE – AUTHENTICATION_FAILED, session closed', session: s }; }
    const hash = config()?.passwordHash(user) ?? null;
    const ok = !!hash && same(sessionAuthenticateMac(hash, user, s.clientPublic, s.serverPublic), inner.subarray(8, 24));
    if (!ok) { end(s, ST.AUTHENTICATION_FAILED, `authentication of user ${user} failed`); return { note: `user ${user}: AUTHENTICATION_FAILED, session closed`, session: s }; }
    s.state = 'authenticated';
    s.user = user;
    send(s, buildSessionStatus(ST.AUTHENTICATION_SUCCESS));
    arm(s, idleTimeoutMs);
    try { onState?.(s); } catch { }
    return { note: `user ${user} authenticated`, session: s };
  }
  function status(s, inner) {
    if (inner.length !== 8) return { note: 'SESSION_STATUS malformed – discarded', session: s };
    const code = inner[6];
    if (code === ST.CLOSE) { end(s, ST.CLOSE, 'STATUS_CLOSE of the client'); return { note: 'session closed by the client', session: s }; }
    if (code === ST.KEEPALIVE) {
      if (s.state !== 'authenticated') { end(s, ST.UNAUTHENTICATED, 'KEEPALIVE before authentication'); return { note: 'KEEPALIVE before authentication – UNAUTHENTICATED, session closed', session: s }; }
      arm(s, idleTimeoutMs);
      return { note: 'keepalive', session: s };
    }
    return { note: `SESSION_STATUS ${code} from the client – no effect`, session: s };
  }

  function open(frame, conn) {
    const p = parseWrapper(frame);
    if (!p) return { note: 'SECURE_WRAPPER malformed – discarded' };
    const s = sessions.get(p.sessionId);
    if (!s || s.closed || s.conn !== conn) return { note: `secure session ${p.sessionId} unknown in this stream – discarded` };
    if (p.tag !== 0) return { note: 'message tag must be 0000h in unicast – discarded', session: s };
    if (p.seq <= s.seqIn) return { note: `sequence ${p.seq} not above ${s.seqIn} – discarded`, session: s };
    const inner = openWrapper(p, s.key);
    if (!inner) return { note: 'SECURE_WRAPPER not authentic (MAC) – discarded', session: s };
    s.seqIn = p.seq;
    return { session: s, inner };
  }
  function handle(s, inner) {
    if (s.closed) return { note: 'secure session already closed', session: s };
    const service = (inner[2] << 8) | inner[3];
    if (service === SV.SESSION_AUTHENTICATE) return authenticate(s, inner);
    if (service === SV.SESSION_STATUS) return status(s, inner);
    if (s.state !== 'authenticated') { end(s, ST.UNAUTHENTICATED, 'frame before authentication'); return { note: 'frame before authentication – UNAUTHENTICATED, session closed', session: s }; }
    arm(s, idleTimeoutMs);
    if (service === SV.WRAPPER || service === SV.SESSION_REQUEST) return { note: 'nested secure frame – ignored (IPS 2.2.3.5.1)', session: s };
    return { session: s, forward: true };
  }
  function wrapper(frame, conn) {
    const o = open(frame, conn);
    if (!o.inner) return o;
    return { ...handle(o.session, o.inner), inner: o.inner };
  }

  return {
    request, open, handle, wrapper, send,
    closeConn(conn) { for (const s of [...sessions.values()]) if (s.conn === conn) end(s, null, 'TCP stream ended'); },
    of: (conn) => [...sessions.values()].filter((s) => s.conn === conn),
    list: () => [...sessions.values()].map((s) => ({ id: s.id, user: s.user, state: s.state, remote: `${s.conn.ip}:${s.conn.port}` })),
    get size() { return sessions.size; },
    stop() { for (const s of [...sessions.values()]) end(s, null, 'stopped'); },
  };
}

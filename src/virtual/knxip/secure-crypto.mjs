import { createCipheriv, createHash, createPrivateKey, createPublicKey, diffieHellman, generateKeyPairSync, pbkdf2Sync, timingSafeEqual } from 'node:crypto';

export const SECURE_SERVICE = Object.freeze({ WRAPPER: 0x0950, SESSION_REQUEST: 0x0951, SESSION_RESPONSE: 0x0952, SESSION_AUTHENTICATE: 0x0953, SESSION_STATUS: 0x0954, TIMER_NOTIFY: 0x0955 });
export const SESSION_STATUS = Object.freeze({ AUTHENTICATION_SUCCESS: 0x00, AUTHENTICATION_FAILED: 0x01, UNAUTHENTICATED: 0x02, TIMEOUT: 0x03, KEEPALIVE: 0x04, CLOSE: 0x05 });
export const SALT_DEVICE = 'device-authentication-code.1.secure.ip.knx.org';
export const SALT_USER = 'user-password.1.secure.ip.knx.org';
export const PBKDF2_ROUNDS = 65536;
export const WRAPPER_MIN = 44;
export const SEQ_MAX = 2 ** 48 - 1;

const HEAD = 6;
const be16 = (n) => [(n >> 8) & 0xff, n & 0xff];
export const be48 = (n) => { const v = Math.floor(Number(n)); return Uint8Array.from({ length: 6 }, (_, i) => Math.floor(v / 2 ** (8 * (5 - i))) & 0xff); };
export const read48 = (b, o = 0) => { let v = 0; for (let i = 0; i < 6; i++) v = v * 256 + b[o + i]; return v; };
const bytes = (v, n, name) => {
  const b = v instanceof Uint8Array ? v : Uint8Array.from(v ?? []);
  if (n !== undefined && b.length !== n) throw new RangeError(`${name}: ${n} Oktette erwartet, ${b.length} erhalten`);
  return b;
};
const xor = (a, b) => Uint8Array.from(a, (x, i) => x ^ b[i]);
const b64url = (b) => Buffer.from(b).toString('base64url');

const PKCS8_X25519 = Buffer.from('302e020100300506032b656e04220420', 'hex');
const rawPublic = (keyObject) => Uint8Array.from(Buffer.from(keyObject.export({ format: 'jwk' }).x, 'base64url'));

export function generateKeyPair() {
  const { privateKey, publicKey } = generateKeyPairSync('x25519');
  return { privateKey, publicKey: rawPublic(publicKey) };
}
export function keyPairFromPrivate(raw) {
  const privateKey = createPrivateKey({ key: Buffer.concat([PKCS8_X25519, Buffer.from(bytes(raw, 32, 'privater Schlüssel'))]), format: 'der', type: 'pkcs8' });
  return { privateKey, publicKey: rawPublic(createPublicKey(privateKey)) };
}
export function sharedSecret(privateKey, peerPublic) {
  try {
    const publicKey = createPublicKey({ key: { kty: 'OKP', crv: 'X25519', x: b64url(bytes(peerPublic, 32, 'öffentlicher Schlüssel')) }, format: 'jwk' });
    return Uint8Array.from(diffieHellman({ privateKey, publicKey }));
  } catch { return null; }
}
export const sessionKey = (shared) => Uint8Array.from(createHash('sha256').update(bytes(shared, 32, 'Geheimnis')).digest().subarray(0, 16));

const pbkdf2 = (text, salt) => Uint8Array.from(pbkdf2Sync(Buffer.from(String(text ?? ''), 'latin1'), Buffer.from(salt.normalize('NFKC'), 'utf8'), PBKDF2_ROUNDS, 16, 'sha256'));
export const passwordHash = (password) => pbkdf2(password, SALT_USER);
export const deviceAuthenticationCode = (password) => pbkdf2(password, SALT_DEVICE);

export const fdskOf = (serial) => Uint8Array.from(createHash('sha256').update(bytes(serial, 6, 'Seriennummer')).digest().subarray(0, 16));

function aes(key) {
  const c = createCipheriv('aes-128-ecb', Buffer.from(bytes(key, 16, 'Schlüssel')), null);
  c.setAutoPadding(false);
  return (block) => Uint8Array.from(c.update(Buffer.from(block)));
}
const pad16 = (b) => { const out = new Uint8Array(Math.ceil(b.length / 16) * 16); out.set(b); return out; };
function cbcMac(enc, nonce14, a, p) {
  const blocks = [Uint8Array.from([...nonce14, ...be16(p.length)])];
  const rest = pad16(Uint8Array.from([...(a.length ? [...be16(a.length), ...a] : []), ...p]));
  for (let i = 0; i < rest.length; i += 16) blocks.push(rest.subarray(i, i + 16));
  let y = new Uint8Array(16);
  for (const b of blocks) y = enc(xor(y, b));
  return y;
}
const stream = (enc, nonce14, i) => enc(Uint8Array.from([...nonce14, 0xff, i & 0xff]));
function ctr(enc, nonce14, data) {
  const out = new Uint8Array(data.length);
  for (let o = 0, i = 1; o < data.length; o += 16, i++) {
    const s = stream(enc, nonce14, i);
    for (let j = 0; j < 16 && o + j < data.length; j++) out[o + j] = data[o + j] ^ s[j];
  }
  return out;
}
const nonceOf = (seq, serial, tag) => Uint8Array.from([...be48(seq), ...bytes(serial, 6, 'Seriennummer'), ...be16(tag)]);

export function ccmEncrypt({ key, seq = 0, serial = new Uint8Array(6), tag = 0, a = new Uint8Array(0), p = new Uint8Array(0) }) {
  const enc = aes(key);
  const n = nonceOf(seq, serial, tag);
  const t = cbcMac(enc, n, bytes(a), bytes(p));
  return { c: ctr(enc, n, bytes(p)), mac: xor(t, stream(enc, n, 0)) };
}
export function ccmDecrypt({ key, seq = 0, serial = new Uint8Array(6), tag = 0, a = new Uint8Array(0), c = new Uint8Array(0), mac }) {
  const enc = aes(key);
  const n = nonceOf(seq, serial, tag);
  const p = ctr(enc, n, bytes(c));
  const want = xor(cbcMac(enc, n, bytes(a), p), stream(enc, n, 0));
  const got = bytes(mac, 16, 'MAC');
  return timingSafeEqual(Buffer.from(want), Buffer.from(got)) ? p : null;
}

const header = (service, total) => Uint8Array.from([0x06, 0x10, service >> 8, service & 0xff, ...be16(total)]);
export function buildWrapper({ key, sessionId, seq, serial, tag = 0, inner }) {
  const p = bytes(inner);
  const total = 38 + p.length;
  const head = header(SECURE_SERVICE.WRAPPER, total);
  const sid = be16(sessionId);
  const { c, mac } = ccmEncrypt({ key, seq, serial, tag, a: Uint8Array.from([...head, ...sid]), p });
  return Uint8Array.from([...head, ...sid, ...be48(seq), ...bytes(serial, 6, 'Seriennummer'), ...be16(tag), ...c, ...mac]);
}
export function parseWrapper(buf) {
  const b = bytes(buf);
  if (b.length < WRAPPER_MIN || b[0] !== 0x06 || b[1] !== 0x10 || ((b[2] << 8) | b[3]) !== SECURE_SERVICE.WRAPPER) return null;
  const total = (b[4] << 8) | b[5];
  if (total !== b.length || total < WRAPPER_MIN) return null;
  return {
    sessionId: (b[6] << 8) | b[7], seq: read48(b, 8), serial: b.slice(14, 20), tag: (b[20] << 8) | b[21], total,
    head: b.slice(0, 8), c: b.slice(22, total - 16), mac: b.slice(total - 16, total),
  };
}
export function openWrapper(parsed, key) {
  if (!parsed || !key) return null;
  const p = ccmDecrypt({ key, seq: parsed.seq, serial: parsed.serial, tag: parsed.tag, a: parsed.head, c: parsed.c, mac: parsed.mac });
  if (!p || p.length < HEAD || p[0] !== 0x06 || p[1] !== 0x10 || ((p[4] << 8) | p[5]) !== p.length) return null;
  return p;
}

const ZERO6 = new Uint8Array(6);
export function sessionResponseMac(authCode, sessionId, clientPublic, serverPublic) {
  const a = Uint8Array.from([...header(SECURE_SERVICE.SESSION_RESPONSE, 0x38), ...be16(sessionId), ...xor(bytes(clientPublic, 32, 'X'), bytes(serverPublic, 32, 'Y'))]);
  return ccmEncrypt({ key: authCode, seq: 0, serial: ZERO6, tag: 0, a }).mac;
}
export function sessionAuthenticateMac(hash, userId, clientPublic, serverPublic) {
  const a = Uint8Array.from([...header(SECURE_SERVICE.SESSION_AUTHENTICATE, 0x18), 0x00, userId & 0xff, ...xor(bytes(clientPublic, 32, 'X'), bytes(serverPublic, 32, 'Y'))]);
  return ccmEncrypt({ key: hash, seq: 0, serial: ZERO6, tag: 0, a }).mac;
}
export function timerNotifyMac(backboneKey, timer, serial, tag) {
  return ccmEncrypt({ key: backboneKey, seq: timer, serial, tag, a: header(SECURE_SERVICE.TIMER_NOTIFY, 0x24) }).mac;
}
const HPAI_TCP_ROUTE_BACK = [0x08, 0x02, 0, 0, 0, 0, 0, 0];
export const buildSessionRequest = (clientPublic) => Uint8Array.from([...header(SECURE_SERVICE.SESSION_REQUEST, 0x2e), ...HPAI_TCP_ROUTE_BACK, ...bytes(clientPublic, 32, 'X')]);
export const buildSessionResponse = ({ sessionId, publicKey, mac }) => Uint8Array.from([...header(SECURE_SERVICE.SESSION_RESPONSE, 0x38), ...be16(sessionId), ...bytes(publicKey, 32, 'Y'), ...bytes(mac, 16, 'MAC')]);
export const buildSessionAuthenticate = (userId, mac) => Uint8Array.from([...header(SECURE_SERVICE.SESSION_AUTHENTICATE, 0x18), 0x00, userId & 0xff, ...bytes(mac, 16, 'MAC')]);
export const buildSessionStatus = (status) => Uint8Array.from([...header(SECURE_SERVICE.SESSION_STATUS, 0x08), status & 0xff, 0x00]);
export const buildTimerNotify = ({ key, timer, serial, tag }) => Uint8Array.from([...header(SECURE_SERVICE.TIMER_NOTIFY, 0x24), ...be48(timer), ...bytes(serial, 6, 'Seriennummer'), ...be16(tag), ...timerNotifyMac(key, timer, serial, tag)]);
export function openTimerNotify(buf, backboneKey) {
  const b = bytes(buf);
  if (b.length !== 0x24 || ((b[2] << 8) | b[3]) !== SECURE_SERVICE.TIMER_NOTIFY || ((b[4] << 8) | b[5]) !== 0x24) return null;
  const timer = read48(b, 6);
  const serial = b.slice(12, 18);
  const tag = (b[18] << 8) | b[19];
  const ok = ccmDecrypt({ key: backboneKey, seq: timer, serial, tag, a: b.subarray(0, 6), mac: b.subarray(20, 36) });
  return ok ? { timer, serial, tag } : null;
}

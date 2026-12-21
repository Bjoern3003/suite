import { createCipheriv, timingSafeEqual } from 'node:crypto';

export const SERVICE_WRAPPER = 0x0950;
export const SERVICE_SESSION_RESPONSE = 0x0952;
export const SERVICE_SESSION_AUTHENTICATE = 0x0953;
export const WRAPPER_MIN = 44;
export const SEQ_MAX = 2 ** 48 - 1;

export const be16 = (n) => [(n >> 8) & 0xff, n & 0xff];
export const be48 = (n) => Uint8Array.from({ length: 6 }, (_, i) => Math.floor(Number(n) / 2 ** (8 * (5 - i))) & 0xff);
export const read48 = (b, o = 0) => { let v = 0; for (let i = 0; i < 6; i++) v = v * 256 + b[o + i]; return v; };
export const bytes = (v, n, name) => {
  const b = v instanceof Uint8Array ? v : Uint8Array.from(v ?? []);
  if (n !== undefined && b.length !== n) throw new RangeError(`${name}: ${n} Oktette erwartet, ${b.length} erhalten`);
  return b;
};
export const xor = (a, b) => Uint8Array.from(a, (x, i) => x ^ b[i]);
export const header = (service, total) => Uint8Array.from([0x06, 0x10, service >> 8, service & 0xff, ...be16(total)]);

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
  return { c: ctr(enc, n, bytes(p)), mac: xor(cbcMac(enc, n, bytes(a), bytes(p)), stream(enc, n, 0)) };
}
export function ccmDecrypt({ key, seq = 0, serial = new Uint8Array(6), tag = 0, a = new Uint8Array(0), c = new Uint8Array(0), mac }) {
  const enc = aes(key);
  const n = nonceOf(seq, serial, tag);
  const p = ctr(enc, n, bytes(c));
  const want = xor(cbcMac(enc, n, bytes(a), p), stream(enc, n, 0));
  const got = bytes(mac, 16, 'MAC');
  return timingSafeEqual(Buffer.from(want), Buffer.from(got)) ? p : null;
}
export const equalBytes = (a, b) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

export function buildWrapper({ key, sessionId = 0, seq, serial, tag = 0, inner }) {
  if (!Number.isInteger(seq) || seq < 0 || seq > SEQ_MAX) throw new RangeError('Sequenznummer außerhalb 0…2^48-1');
  const p = bytes(inner);
  const head = header(SERVICE_WRAPPER, 38 + p.length);
  const sid = be16(sessionId);
  const { c, mac } = ccmEncrypt({ key, seq, serial, tag, a: Uint8Array.from([...head, ...sid]), p });
  return Uint8Array.from([...head, ...sid, ...be48(seq), ...bytes(serial, 6, 'Seriennummer'), ...be16(tag), ...c, ...mac]);
}
export function parseWrapper(buf) {
  const b = bytes(buf);
  if (b.length < WRAPPER_MIN || b[0] !== 0x06 || b[1] !== 0x10 || ((b[2] << 8) | b[3]) !== SERVICE_WRAPPER) return null;
  const total = (b[4] << 8) | b[5];
  if (total !== b.length) return null;
  return { sessionId: (b[6] << 8) | b[7], seq: read48(b, 8), serial: b.slice(14, 20), tag: (b[20] << 8) | b[21], head: b.slice(0, 8), c: b.slice(22, total - 16), mac: b.slice(total - 16, total) };
}
export function openWrapper(parsed, key) {
  if (!parsed || !key) return null;
  const p = ccmDecrypt({ key, seq: parsed.seq, serial: parsed.serial, tag: parsed.tag, a: parsed.head, c: parsed.c, mac: parsed.mac });
  if (!p || p.length < 6 || p[0] !== 0x06 || p[1] !== 0x10 || ((p[4] << 8) | p[5]) !== p.length) return null;
  return p;
}

import { createCipheriv, randomBytes, timingSafeEqual } from 'node:crypto';

export const SEQ_MAX = 0xffffffffffff;

export function seqBytes(n) {
  if (!Number.isInteger(n) || n < 0 || n > SEQ_MAX) throw new RangeError(`Sequenznummer außerhalb 0…2^48-1: ${n}`);
  const out = new Uint8Array(6);
  let v = n;
  for (let i = 5; i >= 0; i--) { out[i] = v % 256; v = Math.floor(v / 256); }
  return out;
}

export function seqOf(bytes, at = 0) {
  let v = 0;
  for (let i = 0; i < 6; i++) v = v * 256 + (bytes[at + i] ?? 0);
  return v;
}

export const randomOctets = (n) => new Uint8Array(randomBytes(n));
export const toHexText = (bytes) => Array.from(bytes, (x) => x.toString(16).padStart(2, '0')).join('');

export function equalBytes(a, b) {
  if (a.length !== b.length) return false;
  return timingSafeEqual(Buffer.from(a), Buffer.from(b));
}

function checkKey(key) {
  if (!key || key.length !== 16) throw new TypeError('AES-128-Schlüssel braucht 16 Oktette');
}

export function aesBlock(key, block) {
  checkKey(key);
  const c = createCipheriv('aes-128-ecb', key, null);
  c.setAutoPadding(false);
  return new Uint8Array(Buffer.concat([c.update(block), c.final()]));
}

function cipherOf(key) {
  checkKey(key);
  const c = createCipheriv('aes-128-ecb', key, null);
  c.setAutoPadding(false);
  return (block) => new Uint8Array(c.update(block));
}

const xorInto = (a, b) => { const out = new Uint8Array(a.length); for (let i = 0; i < a.length; i++) out[i] = a[i] ^ b[i]; return out; };

function header(nonce, src, dst) {
  if (!nonce || nonce.length !== 6) throw new TypeError('Nonce (SeqNr bzw. Random) braucht 6 Oktette');
  const h = new Uint8Array(16);
  h.set(nonce, 0);
  h[6] = (src >> 8) & 0xff; h[7] = src & 0xff;
  h[8] = (dst >> 8) & 0xff; h[9] = dst & 0xff;
  return h;
}

function cbcMac(aes, { nonce, src, dst, at, tpciApci, a, p }) {
  if (p.length > 255) throw new RangeError('P länger als 255 Oktette (q ist ein Oktett)');
  if (a.length > 0xffff) throw new RangeError('A zu lang');
  const b0 = header(nonce, src, dst);
  b0[10] = 0x00;
  b0[11] = at & 0xff;
  b0[12] = (tpciApci >> 8) & 0xff; b0[13] = tpciApci & 0xff;
  b0[14] = 0x00;
  b0[15] = p.length;
  const raw = new Uint8Array(2 + a.length + p.length);
  raw[0] = a.length >> 8; raw[1] = a.length & 0xff;
  raw.set(a, 2);
  raw.set(p, 2 + a.length);
  const padded = new Uint8Array(Math.ceil(raw.length / 16) * 16);
  padded.set(raw);
  let y = aes(b0);
  for (let i = 0; i < padded.length; i += 16) y = aes(xorInto(y, padded.subarray(i, i + 16)));
  return y;
}

function keyStream(aes, { nonce, src, dst }, length) {
  const ctr = (j) => { const c = header(nonce, src, dst); c[14] = 0x01; c[15] = j; return aes(c); };
  const s0 = ctr(0);
  const stream = new Uint8Array(Math.max(length, 0));
  let filled = 0;
  for (let i = 4; i < 16 && filled < length; i++) stream[filled++] = s0[i];
  for (let j = 1; filled < length; j++) { const s = ctr(j); for (let i = 0; i < 16 && filled < length; i++) stream[filled++] = s[i]; }
  return { s0, stream };
}

export function ccmEncrypt({ key, nonce, src, dst, at = 0, tpciApci, a = new Uint8Array(0), p = new Uint8Array(0) }) {
  const aes = cipherOf(key);
  const y = cbcMac(aes, { nonce, src, dst, at, tpciApci, a, p });
  const { s0, stream } = keyStream(aes, { nonce, src, dst }, p.length);
  return { c: xorInto(p, stream), mac: xorInto(y.subarray(0, 4), s0.subarray(0, 4)) };
}

export function ccmDecrypt({ key, nonce, src, dst, at = 0, tpciApci, a = new Uint8Array(0), c = new Uint8Array(0), mac }) {
  const aes = cipherOf(key);
  const { s0, stream } = keyStream(aes, { nonce, src, dst }, c.length);
  const p = xorInto(c, stream);
  const y = cbcMac(aes, { nonce, src, dst, at, tpciApci, a, p });
  const expected = xorInto(y.subarray(0, 4), s0.subarray(0, 4));
  return mac && mac.length === 4 && equalBytes(expected, mac) ? p : null;
}

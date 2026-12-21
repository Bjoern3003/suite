import { createHash } from 'node:crypto';

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
export const CERTIFICATE_LENGTH = 36;

export function serialBytes(serial) {
  if (typeof serial === 'string') {
    const hex = serial.replace(/[^0-9a-f]/gi, '');
    if (hex.length !== 12) throw new TypeError(`Seriennummer braucht 6 Oktette: ${serial}`);
    return Uint8Array.from({ length: 6 }, (_, i) => parseInt(hex.slice(i * 2, i * 2 + 2), 16));
  }
  if (!serial || serial.length !== 6) throw new TypeError('Seriennummer braucht 6 Oktette');
  return Uint8Array.from(serial, (b) => b & 0xff);
}

export function fdskBytes(fdsk) {
  if (typeof fdsk === 'string') {
    const hex = fdsk.replace(/[\s:_-]/g, '');
    if (!/^[0-9a-f]{32}$/i.test(hex)) throw new TypeError(`FDSK braucht 32 Hexziffern: ${fdsk}`);
    return Uint8Array.from({ length: 16 }, (_, i) => parseInt(hex.slice(i * 2, i * 2 + 2), 16));
  }
  if (!fdsk || fdsk.length !== 16) throw new TypeError('FDSK braucht 16 Oktette');
  return Uint8Array.from(fdsk, (b) => b & 0xff);
}

export function fdskOf(serial) {
  return new Uint8Array(createHash('sha256').update(serialBytes(serial)).digest().subarray(0, 16));
}

export function crc4(bytes22) {
  const n = bytes22.length * 8;
  const bits = new Uint8Array(n + 4);
  for (let i = 0; i < bytes22.length; i++) for (let b = 0; b < 8; b++) bits[i * 8 + b] = (bytes22[i] >> (7 - b)) & 1;
  for (let i = 0; i < n; i++) if (bits[i]) for (let j = 0; j < 5; j++) bits[i + j] ^= (0x13 >> (4 - j)) & 1;
  return (bits[n] << 3) | (bits[n + 1] << 2) | (bits[n + 2] << 1) | bits[n + 3];
}

export function base32Encode(bytes) {
  let out = '';
  let acc = 0;
  let n = 0;
  for (const b of bytes) {
    acc = ((acc << 8) | b) & 0xffff;
    n += 8;
    while (n >= 5) { out += ALPHABET[(acc >> (n - 5)) & 31]; n -= 5; }
  }
  if (n > 0) out += ALPHABET[(acc << (5 - n)) & 31];
  return out;
}

export function base32Decode(text) {
  const up = String(text).toUpperCase();
  const out = [];
  let acc = 0;
  let n = 0;
  for (const ch of up) {
    const v = ALPHABET.indexOf(ch);
    if (v < 0) return null;
    acc = ((acc << 5) | v) & 0xffff;
    n += 5;
    if (n >= 8) { out.push((acc >> (n - 8)) & 0xff); n -= 8; }
  }
  return { bytes: Uint8Array.from(out), rest: acc & ((1 << n) - 1), restBits: n };
}

export function certificateOf(serial, { grouped = true, fdsk = null } = {}) {
  const sn = serialBytes(serial);
  const a = new Uint8Array(23);
  a.set(sn, 0);
  a.set(fdsk ? fdskBytes(fdsk) : fdskOf(sn), 6);
  a[22] = crc4(a.subarray(0, 22)) << 4;
  const text = base32Encode(a).slice(0, CERTIFICATE_LENGTH);
  return grouped ? text.match(/.{6}/g).join('-') : text;
}

export function parseCertificate(text) {
  const clean = String(text ?? '').replace(/[\s-]/g, '');
  if (clean.length !== CERTIFICATE_LENGTH) return { ok: false, reason: 'length' };
  const dec = base32Decode(clean);
  if (!dec) return { ok: false, reason: 'charset' };
  const data = dec.bytes.subarray(0, 22);
  if (dec.bytes.length !== 22 || dec.restBits !== 4) return { ok: false, reason: 'length' };
  if (dec.rest !== crc4(data)) return { ok: false, reason: 'crc' };
  return { ok: true, serial: Uint8Array.from(data.subarray(0, 6)), fdsk: Uint8Array.from(data.subarray(6, 22)) };
}

export function projectCertificate(serial, { fdsk = null } = {}) {
  const sn = serialBytes(serial);
  return { SerialNumber: Buffer.from(sn).toString('base64'), FDSK: Buffer.from(fdsk ? fdskBytes(fdsk) : fdskOf(sn)).toString('base64') };
}

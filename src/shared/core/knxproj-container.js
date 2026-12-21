import { N_, format } from './i18n.js';
import { fmtBytes } from './format.js';
import { crcTable } from './zip-crypto.js';
import { cp437BestFit } from './cp437-bestfit.js';

export const ETS_PASSWORD_SALT = '21.project.ets.knx.org';
export const ETS_LEGACY_PASSWORD_SALT = '21.store.ets.knx.org';
export const ETS_PASSWORD_ITERATIONS = 65536;

export class KnxprojFileError extends Error {
  constructor(code, text, params = null) {
    super(format(text, params));
    this.code = code;
    this.text = text;
    this.params = params;
  }
}
const defaultFail = (code, text, params) => new KnxprojFileError(code, text, params);

const isSource = (x) => !!x && typeof x === 'object' && !ArrayBuffer.isView(x) && typeof x.read === 'function' && Number.isFinite(x.size);
const toU8 = (x) => (x instanceof Uint8Array ? x : new Uint8Array(x.buffer ?? x, x.byteOffset ?? 0, x.byteLength ?? x.length));
const toBytes = (x) => (isSource(x) ? x : toU8(x));
const view = (u8) => new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
const latin1 = (u8) => { let s = ''; for (let i = 0; i < u8.length; i += 8192) s += String.fromCharCode(...u8.subarray(i, i + 8192)); return s; };
const latin1Bytes = (s) => Uint8Array.from(s, (c) => c.charCodeAt(0) & 255);
const utf16le = (s) => { const out = new Uint8Array(s.length * 2); for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); out[2 * i] = c & 255; out[2 * i + 1] = c >>> 8; } return out; };
const sameBytes = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);
const safeEqual = (a, b) => { if (a.length !== b.length) return false; let d = 0; for (let i = 0; i < a.length; i++) d |= a[i] ^ b[i]; return d === 0; };

export function toBase64(u8) {
  const A = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  let s = '';
  for (let i = 0; i < u8.length; i += 3) {
    const n = (u8[i] << 16) | ((u8[i + 1] ?? 0) << 8) | (u8[i + 2] ?? 0);
    s += A[n >>> 18] + A[(n >>> 12) & 63] + (i + 1 < u8.length ? A[(n >>> 6) & 63] : '=') + (i + 2 < u8.length ? A[n & 63] : '=');
  }
  return s;
}

const derive = (password, salt, codec) => toBase64(codec.pbkdf2(utf16le(String(password)), latin1Bytes(salt), ETS_PASSWORD_ITERATIONS, 32, 'sha256'));
export function deriveZipPassword(password, codec) { return derive(password, ETS_PASSWORD_SALT, codec); }
export function deriveLegacyZipPassword(password, codec) { return derive(password, ETS_LEGACY_PASSWORD_SALT, codec); }

export const PASSWORD_SCHEMES = ['ets5', 'direct', 'ets6', 'legacy'];

export function cp437PasswordBytes(password) {
  const out = [];
  for (const ch of String(password)) {
    const c = ch.codePointAt(0);
    if (c < 0x80) { out.push(c); continue; }
    const k = c < 0x10000 ? CP437_HIGH.indexOf(ch) : -1;
    out.push(k >= 0 ? 0x80 + k : c < 0x10000 ? cp437BestFit(ch) : 0x3f);
  }
  return Uint8Array.from(out);
}

export function zipPasswordBytes(password, scheme, codec) {
  if (scheme === 'ets5') return cp437PasswordBytes(password);
  if (scheme === 'direct') return new TextEncoder().encode(String(password));
  return latin1Bytes(scheme === 'legacy' ? deriveLegacyZipPassword(password, codec) : deriveZipPassword(password, codec));
}

export const decodeText = (bytes) => new TextDecoder('utf-8').decode(bytes).replace(/^﻿/, '');

export const ZIP_UTF8_FLAG = 0x800;
const CP437_HIGH =
  'ÇüéâäàåçêëèïîìÄÅÉæÆôöòûùÿÖÜ¢£¥₧ƒáíóúñÑªº¿⌐¬½¼¡«»░▒▓│┤╡╢╖╕╣║╗╝╜╛┐└┴┬├─┼╞╟╚╔╩╦╠═╬╧╨╤╥╙╘╒╓╫╪┘┌█▄▌▐▀αßΓπΣσµτΦΘΩδ∞φε∩≡±≥≤⌠⌡÷≈°∙·√ⁿ²■ ';
export const cp437Decode = (u8) => { let s = ''; for (const b of u8) s += b < 0x80 ? String.fromCharCode(b) : CP437_HIGH[b - 0x80]; return s; };
export function cp437Encode(name) {
  const out = new Uint8Array(name.length);
  for (let i = 0; i < name.length; i++) {
    const c = name.charCodeAt(i);
    if (c < 0x80) { out[i] = c; continue; }
    const k = CP437_HIGH.indexOf(name[i]);
    if (k < 0) return null;
    out[i] = 0x80 + k;
  }
  return out;
}
export const decodeZipName = (nameBytes, flags) => (flags & ZIP_UTF8_FLAG ? new TextDecoder('utf-8').decode(nameBytes) : cp437Decode(nameBytes));
export const isCp437Name = (e) => !!e && !(e.flags & ZIP_UTF8_FLAG);

export function cp437Reading(name) {
  if (typeof name !== 'string' || /^[\x00-\x7f]*$/.test(name) || /[^\x00-\xff]/.test(name)) return null;
  return cp437Decode(latin1Bytes(name));
}
export function recoverZipName(name, known = () => false, { c1 = true } = {}) {
  const alt = cp437Reading(name);
  if (alt === null) return { name, cp437: false };
  const altKnown = !!known(alt);
  const selfKnown = !!known(name);
  if (altKnown && !selfKnown) return { name: alt, cp437: true };
  if (selfKnown && !altKnown) return { name, cp437: false };
  if (!altKnown && !selfKnown && c1 && /[\x80-\x9f]/.test(name)) return { name: alt, cp437: true };
  return null;
}

const SIG_EOCD = 0x06054b50;
const SIG_EOCD64 = 0x06064b50;
const SIG_LOC64 = 0x07064b50;
const SIG_CEN = 0x02014b50;
const SIG_LOC = 0x04034b50;
const AES_EXTRA = 0x9901;
const ZIP64_EXTRA = 0x0001;
const AES_KEY_LEN = { 1: 16, 2: 24, 3: 32 };

const u64 = (dv, o) => Number(dv.getBigUint64(o, true));

function findEocd(dv) {
  const min = Math.max(0, dv.byteLength - 0xffff - 22);
  for (let o = dv.byteLength - 22; o >= min; o--) if (dv.getUint32(o, true) === SIG_EOCD) return o;
  return -1;
}

const TAIL_BYTES = 0xffff + 22 + 20;

function zipEnd(tail, tailStart, broken) {
  const dv = view(tail);
  const eocd = tail.length >= 22 ? findEocd(dv) : -1;
  if (eocd < 0) return null;
  const end = { count: dv.getUint16(eocd + 10, true), cdSize: dv.getUint32(eocd + 12, true), cdOffset: dv.getUint32(eocd + 16, true) };
  if ((end.count === 0xffff || end.cdSize === 0xffffffff || end.cdOffset === 0xffffffff) && eocd >= 20 && dv.getUint32(eocd - 20, true) === SIG_LOC64) {
    const o = u64(dv, eocd - 20 + 8);
    if (o < tailStart) return { zip64: o };
    return zip64End(tail.subarray(o - tailStart), broken);
  }
  return end;
}
function zip64End(rec, broken) {
  const dv = view(rec);
  if (rec.length < 56 || dv.getUint32(0, true) !== SIG_EOCD64) throw broken();
  return { count: u64(dv, 32), cdSize: u64(dv, 40), cdOffset: u64(dv, 48) };
}

function centralEntries(cd, count, broken) {
  const dv = view(cd);
  const entries = [];
  let p = 0;
  for (let i = 0; i < count; i++) {
    if (p + 46 > cd.length || dv.getUint32(p, true) !== SIG_CEN) throw broken();
    const flags = dv.getUint16(p + 8, true);
    const nameLen = dv.getUint16(p + 28, true);
    const extraLen = dv.getUint16(p + 30, true);
    const commentLen = dv.getUint16(p + 32, true);
    const nameBytes = cd.subarray(p + 46, p + 46 + nameLen);
    const e = {
      name: decodeZipName(nameBytes, flags),
      method: dv.getUint16(p + 10, true),
      flags,
      time: dv.getUint16(p + 12, true),
      crc: dv.getUint32(p + 16, true),
      compressedSize: dv.getUint32(p + 20, true),
      size: dv.getUint32(p + 24, true),
      offset: dv.getUint32(p + 42, true),
      encrypted: !!(flags & 1),
      aes: null,
    };
    const extra = cd.subarray(p + 46 + nameLen, p + 46 + nameLen + extraLen);
    const xv = view(extra);
    for (let x = 0; x + 4 <= extra.length;) {
      const id = xv.getUint16(x, true);
      const len = xv.getUint16(x + 2, true);
      const d = extra.subarray(x + 4, x + 4 + len);
      const dvd = view(d);
      if (id === ZIP64_EXTRA) {
        let k = 0;
        for (const f of ['size', 'compressedSize', 'offset']) {
          if (e[f] === 0xffffffff && k + 8 <= d.length) { e[f] = u64(dvd, k); k += 8; }
        }
      } else if (id === AES_EXTRA && len >= 7) {
        e.aes = { version: dvd.getUint16(0, true), vendor: latin1(d.subarray(2, 4)), strength: d[4], method: dvd.getUint16(5, true) };
      }
      x += 4 + len;
    }
    e.dir = e.name.endsWith('/');
    entries.push(e);
    p += 46 + nameLen + extraLen + commentLen;
  }
  return entries;
}

export function readZipDirectory(bytes, { fail = defaultFail } = {}) {
  if (isSource(bytes)) return sourceDirectory(bytes, fail);
  const buf = toU8(bytes);
  const broken = () => fail('corrupt', N_('Die Datei ist beschädigt: Inhaltsverzeichnis nicht lesbar.'));
  let end = zipEnd(buf, 0, broken);
  if (!end) throw fail('notZip', N_('Die Datei ist kein ZIP-Archiv.'));
  if (end.zip64 !== undefined) throw broken();
  if (end.cdOffset + end.cdSize > buf.length) throw broken();
  return centralEntries(buf.subarray(end.cdOffset, end.cdOffset + end.cdSize), end.count, broken);
}

function sourceDirectory(src, fail) {
  const broken = () => fail('corrupt', N_('Die Datei ist beschädigt: Inhaltsverzeichnis nicht lesbar.'));
  const tailStart = Math.max(0, src.size - TAIL_BYTES);
  let end = zipEnd(toU8(src.read(tailStart, src.size)), tailStart, broken);
  if (!end) throw fail('notZip', N_('Die Datei ist kein ZIP-Archiv.'));
  if (end.zip64 !== undefined) end = zip64End(toU8(src.read(end.zip64, end.zip64 + 56)), broken);
  if (end.cdOffset + end.cdSize > src.size) throw broken();
  return centralEntries(toU8(src.read(end.cdOffset, end.cdOffset + end.cdSize)), end.count, broken);
}

export function zipComment(bytes, { fail = defaultFail } = {}) {
  const buf = toU8(bytes);
  const eocd = buf.length >= 22 ? findEocd(view(buf)) : -1;
  if (eocd < 0) throw fail('notZip', N_('Die Datei ist kein ZIP-Archiv.'));
  const len = view(buf).getUint16(eocd + 20, true);
  return buf.slice(eocd + 22, eocd + 22 + len);
}

async function readZipDirectoryAt(size, read, broken) {
  const tailStart = Math.max(0, size - TAIL_BYTES);
  let end = zipEnd(toU8(await read(tailStart, size)), tailStart, broken);
  if (!end) return null;
  if (end.zip64 !== undefined) end = zip64End(toU8(await read(end.zip64, end.zip64 + 56)), broken);
  if (end.cdOffset + end.cdSize > size) throw broken();
  return centralEntries(toU8(await read(end.cdOffset, end.cdOffset + end.cdSize)), end.count, broken);
}

export async function zipDirectoryAt({ size, read, fail = defaultFail }) {
  return readZipDirectoryAt(size, read, () => fail('corrupt', N_('Die Datei ist beschädigt: Inhaltsverzeichnis nicht lesbar.')));
}

function rawData(buf, e, fail) {
  const o = e.offset;
  const broken = () => fail('corrupt', N_('Die Datei ist beschädigt: Eintrag „{entry}“ nicht lesbar.'), { entry: e.name });
  if (isSource(buf)) {
    const head = toU8(buf.read(o, o + 30));
    const hv = view(head);
    if (head.length < 30 || hv.getUint32(0, true) !== SIG_LOC) throw broken();
    const from = o + 30 + hv.getUint16(26, true) + hv.getUint16(28, true);
    if (from + e.compressedSize > buf.size) throw broken();
    return toU8(buf.read(from, from + e.compressedSize));
  }
  const dv = view(buf);
  if (o + 30 > buf.length || dv.getUint32(o, true) !== SIG_LOC) throw broken();
  const start = o + 30 + dv.getUint16(o + 26, true) + dv.getUint16(o + 28, true);
  if (start + e.compressedSize > buf.length) throw broken();
  return buf.subarray(start, start + e.compressedSize);
}

export function aesCtrLe(codec, key, data) {
  const out = new Uint8Array(data.length);
  const CHUNK = 1 << 20;
  const ecb = codec.aesEcb(key);
  let lo = 1;
  let hi = 0;
  for (let o = 0; o < data.length; o += CHUNK) {
    const n = Math.min(CHUNK, data.length - o);
    const blocks = Math.ceil(n / 16);
    const ctr = new Uint8Array(blocks * 16);
    const cv = view(ctr);
    for (let b = 0; b < blocks; b++) {
      cv.setUint32(b * 16, lo, true);
      cv.setUint32(b * 16 + 4, hi, true);
      if (++lo > 0xffffffff) { lo = 0; hi++; }
    }
    const ks = ecb(ctr);
    for (let i = 0; i < n; i++) out[o + i] = data[o + i] ^ ks[i];
  }
  return out;
}

export function aesKeys(codec, pwBytes, salt, keyLen) {
  const d = codec.pbkdf2(pwBytes, salt, 1000, 2 * keyLen + 2, 'sha1');
  return { aesKey: d.subarray(0, keyLen), hmacKey: d.subarray(keyLen, 2 * keyLen), check: d.subarray(2 * keyLen) };
}

function aesParts(raw, e, fail) {
  const keyLen = AES_KEY_LEN[e.aes?.strength];
  if (!keyLen || e.aes.vendor !== 'AE') throw fail('unsupported', N_('Nicht unterstützte Verschlüsselung in „{entry}“.'), { entry: e.name });
  const saltLen = keyLen / 2;
  if (raw.length < saltLen + 2 + 10) throw fail('corrupt', N_('Die Datei ist beschädigt: Eintrag „{entry}“ nicht lesbar.'), { entry: e.name });
  return { keyLen, salt: raw.subarray(0, saltLen), check: raw.subarray(saltLen, saltLen + 2), cipher: raw.subarray(saltLen + 2, raw.length - 10), mac: raw.subarray(raw.length - 10) };
}

export function checkAesPassword(bytes, e, pwBytes, { codec, fail = defaultFail }) {
  const { keyLen, salt, check } = aesParts(rawData(toBytes(bytes), e, fail), e, fail);
  return sameBytes(aesKeys(codec, pwBytes, salt, keyLen).check, check);
}

function decryptAes(raw, e, pwBytes, codec, fail) {
  const { keyLen, salt, check, cipher, mac } = aesParts(raw, e, fail);
  const k = aesKeys(codec, pwBytes, salt, keyLen);
  if (!sameBytes(k.check, check)) throw fail('wrongPassword', N_('Falsches Passwort.'));
  const want = codec.hmacSha1(k.hmacKey, cipher).subarray(0, 10);
  if (!safeEqual(want, mac)) throw fail('corrupt', N_('Die Datei ist beschädigt: Prüfsumme von „{entry}“ stimmt nicht.'), { entry: e.name });
  return aesCtrLe(codec, k.aesKey, cipher);
}

function zipCryptoCipher(pwBytes) {
  const table = crcTable();
  const crcStep = (crc, b) => (table[(crc ^ b) & 255] ^ (crc >>> 8)) >>> 0;
  const k = [0x12345678, 0x23456789, 0x34567890];
  const update = (c) => {
    k[0] = crcStep(k[0], c);
    k[1] = (Math.imul((k[1] + (k[0] & 255)) >>> 0, 134775813) + 1) >>> 0;
    k[2] = crcStep(k[2], k[1] >>> 24);
  };
  for (const c of pwBytes) update(c);
  const stream = () => { const t = (k[2] | 2) & 0xffff; return (Math.imul(t, t ^ 1) >>> 8) & 255; };
  return {
    decrypt(data) { const out = new Uint8Array(data.length); for (let i = 0; i < data.length; i++) { out[i] = data[i] ^ stream(); update(out[i]); } return out; },
    encrypt(data) { const out = new Uint8Array(data.length); for (let i = 0; i < data.length; i++) { const p = data[i]; out[i] = p ^ stream(); update(p); } return out; },
  };
}
const zipCryptoCheckByte = (e) => (e.flags & 8 ? e.time >>> 8 : e.crc >>> 24) & 255;
export const isZipCrypto = (e) => !!e.encrypted && e.method !== 99;

export function zipCryptoEncrypt(data, pwBytes, header11, crc) {
  const c = zipCryptoCipher(pwBytes);
  const head = new Uint8Array(12);
  head.set(header11.subarray(0, 11));
  head[11] = (crc >>> 24) & 255;
  const out = new Uint8Array(12 + data.length);
  out.set(c.encrypt(head));
  out.set(c.encrypt(data), 12);
  return out;
}

export function checkZipCryptoPassword(bytes, e, pwBytes, { fail = defaultFail } = {}) {
  const raw = rawData(toBytes(bytes), e, fail);
  if (raw.length < 12) throw fail('corrupt', N_('Die Datei ist beschädigt: Eintrag „{entry}“ nicht lesbar.'), { entry: e.name });
  return zipCryptoCipher(pwBytes).decrypt(raw.subarray(0, 12))[11] === zipCryptoCheckByte(e);
}

export function checkEntryPassword(bytes, e, pwBytes, opts) {
  return isZipCrypto(e) ? checkZipCryptoPassword(bytes, e, pwBytes, opts) : checkAesPassword(bytes, e, pwBytes, opts);
}

export const MAX_ENTRY_BYTES = 1024 * 1024 * 1024;
export const MAX_VERIFY_BYTES = 2 * 1024 * 1024 * 1024;
export const MAX_NESTED_DEPTH = 3;
const DEFLATE_RATIO = 1100;

export const sizeText = (bytes, locale = 'de-DE') => fmtBytes(bytes, locale);
const sizeParam = (bytes) => (tr) => sizeText(bytes, tr?.locale);
const tooLarge = (fail, size, max) => fail('tooLarge', N_('Das Projekt ist zu groß: {size} entpackt, höchstens {max} möglich.'), { size: sizeParam(size), max: sizeParam(max) });

export const isAttachmentEntry = (name) => /(^|\/)userfiles\//i.test(name) || /\.etsapp$/i.test(name);

export function readZipEntry(bytes, e, { zipPassword, codec, fail = defaultFail } = {}) {
  if (e.dir) return new Uint8Array(0);
  let data = rawData(toBytes(bytes), e, fail);
  let method = e.method;
  let checkCrc = true;
  if (method === 99) {
    if (!e.aes) throw fail('unsupported', N_('Nicht unterstützte Verschlüsselung in „{entry}“.'), { entry: e.name });
    if (!zipPassword) throw fail('passwordRequired', N_('Das Projekt ist passwortgeschützt – bitte das Projektpasswort angeben.'));
    data = decryptAes(data, e, zipPassword, codec, fail);
    method = e.aes.method;
    checkCrc = e.aes.version === 1;
  } else if (e.encrypted) {
    if (e.flags & 0x2040) throw fail('unsupported', N_('Nicht unterstützte Verschlüsselung in „{entry}“.'), { entry: e.name });
    if (!zipPassword) throw fail('passwordRequired', N_('Das Projekt ist passwortgeschützt – bitte das Projektpasswort angeben.'));
    if (data.length < 12) throw fail('corrupt', N_('Die Datei ist beschädigt: Eintrag „{entry}“ nicht lesbar.'), { entry: e.name });
    const plain = zipCryptoCipher(zipPassword).decrypt(data);
    if (plain[11] !== zipCryptoCheckByte(e)) throw fail('wrongPassword', N_('Falsches Passwort.'));
    data = plain.subarray(12);
  }
  let out;
  if (method === 0) out = Uint8Array.from(data);
  else if (method === 8) {
    try {
      if (!Number.isSafeInteger(e.size) || e.size < 0 || e.size > MAX_ENTRY_BYTES || e.size > data.length * DEFLATE_RATIO + 1024) throw new Error('size');
      out = codec.inflateRaw(data, e.size);
    } catch {
      throw fail('corrupt', N_('Die Datei ist beschädigt: Eintrag „{entry}“ lässt sich nicht entpacken.'), { entry: e.name });
    }
  } else throw fail('unsupported', N_('Nicht unterstütztes Kompressionsverfahren ({method}) in „{entry}“.'), { entry: e.name, method });
  if (out.length !== e.size || (checkCrc && codec.crc32(out) >>> 0 !== e.crc)) {
    throw fail('corrupt', N_('Die Datei ist beschädigt: Prüfsumme von „{entry}“ stimmt nicht.'), { entry: e.name });
  }
  return out;
}

export function rawZipEntry(bytes, e, { fail = defaultFail } = {}) {
  if (e.encrypted || e.method === 99 || (e.method !== 0 && e.method !== 8)) {
    throw fail('unsupported', N_('Nicht unterstütztes Kompressionsverfahren ({method}) in „{entry}“.'), { entry: e.name, method: e.method });
  }
  return { method: e.method, crc: e.crc >>> 0, size: e.size, data: rawData(toBytes(bytes), e, fail) };
}

export function openZip(bytes, { zipPassword, codec, fail = defaultFail } = {}) {
  const buf = toBytes(bytes);
  const entries = readZipDirectory(buf, { fail }).filter((e) => !e.dir);
  const byName = new Map(entries.map((e) => [e.name, e]));
  const get = (name) => {
    const e = byName.get(name);
    if (!e) throw fail('missing', N_('Datei „{entry}“ fehlt im Projekt.'), { entry: name });
    return e;
  };
  const read = (name) => readZipEntry(buf, get(name), { zipPassword, codec, fail });
  return {
    entries, names: entries.map((e) => e.name), has: (name) => byName.has(name), entry: (name) => byName.get(name), read,
    text: (name) => decodeText(read(name)), raw: (name) => rawZipEntry(buf, get(name), { fail }),
  };
}

const NESTED_RE = /.(zip|etsapp|knxprod)$/i;
const codeOf = (e) => e?.zipCode ?? e?.code ?? e?.extra?.code;
export function verifyZipEntries(bytes, { zipPassword, codec, fail = defaultFail, skipNested = () => false, skipEntry = () => false, prefix = '', depth = 0, maxUnpackedBytes = MAX_VERIFY_BYTES, budget = { bytes: maxUnpackedBytes, max: maxUnpackedBytes } } = {}) {
  if (!codec) throw new Error('verifyZipEntries: Codec fehlt');
  const buf = toBytes(bytes);
  const named = (code, text, params) => fail(code, text, params?.entry !== undefined ? { ...params, entry: prefix + params.entry } : params);
  const label = prefix.slice(0, -3);
  const dirFail = prefix ? () => fail('corrupt', N_('Die Datei ist beschädigt: Eintrag „{entry}“ nicht lesbar.'), { entry: label }) : fail;
  const total = { entries: 0, skipped: 0 };
  const list = readZipDirectory(buf, { fail: dirFail }).filter((e) => !e.dir && !skipEntry(e.name));
  const plausible = (e) => Number.isSafeInteger(e.size) && e.size >= 0 && e.size <= MAX_ENTRY_BYTES && (e.method !== 8 || e.size <= e.compressedSize * DEFLATE_RATIO + 1024);
  const counted = (e) => (plausible(e) ? e.size : 0);
  if (depth === 0 && !list.some((e) => !plausible(e))) {
    const sum = list.reduce((n, e) => n + counted(e), 0);
    if (sum > budget.bytes) throw tooLarge(fail, sum, budget.max);
  }
  for (const e of list) {
    let out;
    try {
      budget.bytes -= counted(e);
      if (budget.bytes < 0) throw tooLarge(fail, budget.max - budget.bytes, budget.max);
      out = readZipEntry(buf, e, { zipPassword, codec, fail: named });
    } catch (err) {
      if (codeOf(err) === 'unsupported' || codeOf(err) === 'passwordRequired') { total.skipped++; continue; }
      throw err;
    }
    total.entries++;
    if (NESTED_RE.test(e.name) && !isAttachmentEntry(e.name) && !skipNested(e.name) && out.length >= 4 && out[0] === 0x50 && out[1] === 0x4b && out[2] === 3 && out[3] === 4) {
      if (depth + 1 >= MAX_NESTED_DEPTH) throw named('corrupt', N_('Die Datei ist beschädigt: Eintrag „{entry}“ lässt sich nicht entpacken.'), { entry: e.name });
      const inner = verifyZipEntries(out, { codec, fail, skipEntry, prefix: `${prefix}${e.name} › `, depth: depth + 1, budget });
      total.entries += inner.entries;
      total.skipped += inner.skipped;
    }
  }
  return total;
}

const PROJECT_ZIP_RE = /^(P-[0-9A-Fa-f]{4})\.zip$/;
const PROJECT_DIR_RE = /^(P-[0-9A-Fa-f]{4})\/(.+)$/;
const MANUFACTURER_DIR_RE = /^(M-[0-9A-Fa-f]{4})\//;
const SIGNATURE_RE = /^((?:[PM]-[0-9A-Fa-f]{4})?)\.?(signature|certificate|validation)$/;

function parseInfo(text) {
  try { return JSON.parse(text); } catch { return null; }
}

export function signatureFiles(names) {
  const out = [];
  for (const name of names) {
    if (name.includes('/')) continue;
    const m = SIGNATURE_RE.exec(name);
    if (m) out.push({ name, kind: m[2], of: m[1] || null });
  }
  return out;
}

export function openKnxproj(bytes, { password, codec, fail = defaultFail, verify = false, maxUnpackedBytes = MAX_VERIFY_BYTES, skipAttachments = false } = {}) {
  if (!codec) throw new Error('openKnxproj: Codec fehlt');
  const outer = openZip(bytes, { codec, fail });
  const check = { maxUnpackedBytes, ...(skipAttachments && { skipEntry: isAttachmentEntry }) };
  if (verify) verifyZipEntries(bytes, { codec, fail, skipNested: (n) => PROJECT_ZIP_RE.test(n), ...check });
  const names = outer.names;
  const projects = [];
  for (const name of names) {
    const m = PROJECT_ZIP_RE.exec(name);
    if (!m) continue;
    projects.push(openProjectZip(m[1], outer.read(name), password, outer, codec, fail, verify && check));
  }
  const folders = new Map();
  for (const name of names) {
    const m = PROJECT_DIR_RE.exec(name);
    if (m && !projects.some((p) => p.id === m[1])) (folders.get(m[1]) ?? folders.set(m[1], []).get(m[1])).push(m[2]);
  }
  for (const [id, files] of folders) {
    const full = (f) => `${id}/${f}`;
    projects.push({
      id, layout: 'folder', encrypted: false, passwordScheme: null, info: infoOf(outer, id), files,
      has: (f) => outer.has(full(f)), read: (f) => outer.read(full(f)), text: (f) => outer.text(full(f)), size: (f) => outer.entry(full(f))?.size ?? null,
      entry: (f) => outer.entry(full(f)),
    });
  }
  if (!projects.length) throw fail('noProject', N_('Kein Projekt in der Datei gefunden.'));

  const manufacturers = new Map();
  for (const name of names) {
    const m = MANUFACTURER_DIR_RE.exec(name);
    if (m) (manufacturers.get(m[1]) ?? manufacturers.set(m[1], []).get(m[1])).push(name);
  }
  return {
    names,
    read: outer.read,
    text: outer.text,
    has: outer.has,
    raw: outer.raw,
    entry: outer.entry,
    master: outer.has('knx_master.xml') ? 'knx_master.xml' : null,
    manufacturers: [...manufacturers].map(([id, files]) => ({ id, files, signature: outer.has(`${id}.signature`) ? `${id}.signature` : null })),
    signatures: signatureFiles(names),
    projects,
  };
}

function infoOf(outer, id) {
  return outer.has(`${id}.info`) ? parseInfo(outer.text(`${id}.info`)) : null;
}

function decryptsSmallestEntry(data, encEntries, bytes, { codec, fail }) {
  const bySize = (a, b) => a.compressedSize - b.compressedSize;
  const withContent = encEntries.filter((e) => e.size > 0).sort(bySize);
  const ordered = [...withContent, ...encEntries.filter((e) => !(e.size > 0)).sort(bySize)];
  const attempt = (entry) => {
    try {
      readZipEntry(data, entry, { zipPassword: bytes, codec, fail });
      return 'ok';
    } catch (e) {
      const code = e?.code ?? e?.extra?.code;
      if (code === 'corrupt' || code === 'wrongPassword') return { bad: e };
      if (code === 'unsupported') return { unsupported: e };
      throw e;
    }
  };
  let firstBad = null;
  let firstUnsupported = null;
  for (const entry of ordered) {
    const r = attempt(entry);
    if (r === 'ok') {
      if (firstBad) throw firstBad;
      return true;
    }
    if (r.unsupported) { firstUnsupported ??= r.unsupported; continue; }
    if (firstBad) return false;
    firstBad = r.bad;
  }
  if (firstBad) return false;
  throw firstUnsupported;
}

function openProjectZip(id, data, password, outer, codec, fail, verify = false) {
  const entries = readZipDirectory(data, { fail }).filter((e) => !e.dir);
  const encEntries = entries.filter((e) => e.method === 99 || e.encrypted);
  const enc = encEntries[0];
  let zipPassword = null;
  let passwordScheme = null;
  if (enc) {
    if (password === undefined || password === null || password === '') {
      throw fail('passwordRequired', N_('Das Projekt ist passwortgeschützt – bitte das Projektpasswort angeben.'));
    }
    if ((enc.method === 99 && !enc.aes) || enc.flags & 0x2040) throw fail('unsupported', N_('Nicht unterstützte Verschlüsselung in „{entry}“.'), { entry: enc.name });
    const order = [isZipCrypto(enc) ? 'ets5' : 'direct', 'ets6', 'legacy'];
    for (const scheme of order) {
      const bytes = zipPasswordBytes(password, scheme, codec);
      if (checkEntryPassword(data, enc, bytes, { codec, fail }) && decryptsSmallestEntry(data, encEntries, bytes, { codec, fail })) { zipPassword = bytes; passwordScheme = scheme; break; }
    }
    if (!zipPassword) throw fail('wrongPassword', N_('Falsches Passwort.'));
  }
  if (verify) verifyZipEntries(data, { zipPassword, codec, fail, prefix: `${id}.zip › `, ...verify });
  const zip = openZip(data, { zipPassword, codec, fail });
  return {
    id, layout: 'zip', encrypted: !!enc, passwordScheme, info: infoOf(outer, id), files: zip.names,
    has: zip.has, read: zip.read, text: zip.text, size: (f) => zip.entry(f)?.size ?? null, entry: zip.entry,
  };
}

export async function probeKnxproj({ size, read, inflate = null }) {
  const broken = () => new KnxprojFileError('corrupt', N_('Die Datei ist beschädigt: Inhaltsverzeichnis nicht lesbar.'));
  try {
    const outer = await readZipDirectoryAt(size, read, broken);
    if (!outer) return { encrypted: null };
    const zips = outer.filter((e) => !e.dir && PROJECT_ZIP_RE.test(e.name));
    if (!zips.length) return { encrypted: outer.some((e) => PROJECT_DIR_RE.test(e.name)) ? false : null };
    for (const e of zips) {
      const head = toU8(await read(e.offset, e.offset + 30));
      const hv = view(head);
      if (head.length < 30 || hv.getUint32(0, true) !== SIG_LOC) return { encrypted: null };
      const start = e.offset + 30 + hv.getUint16(26, true) + hv.getUint16(28, true);
      let inner;
      if (e.method === 0 && !e.encrypted) {
        inner = await readZipDirectoryAt(e.compressedSize, (a, b) => read(start + a, start + b), broken);
      } else if (e.method === 8 && !e.encrypted && inflate) {
        const data = toU8(await inflate(toU8(await read(start, start + e.compressedSize))));
        inner = readZipDirectory(data, { fail: () => broken() });
      } else return { encrypted: null };
      if (!inner) return { encrypted: null };
      if (inner.some((x) => !x.dir && (x.method === 99 || x.encrypted))) return { encrypted: true };
    }
    return { encrypted: false };
  } catch {
    return { encrypted: null };
  }
}

export async function probeKnxprojId({ size, read }) {
  try {
    const outer = await readZipDirectoryAt(size, read, () => new KnxprojFileError('corrupt', N_('Die Datei ist beschädigt: Inhaltsverzeichnis nicht lesbar.')));
    for (const e of outer ?? []) {
      const m = (!e.dir && PROJECT_ZIP_RE.exec(e.name)) || PROJECT_DIR_RE.exec(e.name);
      if (m) return m[1].toUpperCase();
    }
  } catch { }
  return null;
}

export function projectXmlTexts(project) {
  const installations = project.files.filter((f) => /^\d+\.xml$/.test(f)).sort((a, b) => parseInt(a, 10) - parseInt(b, 10))
    .map((file) => ({ file, text: project.text(file) }));
  return { projectXml: project.has('project.xml') ? project.text('project.xml') : null, installations };
}

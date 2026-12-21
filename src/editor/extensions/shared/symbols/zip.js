
export const ZIP_MAX_ENTRIES = 200;
export const ZIP_MAX_ENTRY_BYTES = 1024 * 1024;
export const ZIP_MAX_TOTAL_BYTES = 8 * 1024 * 1024;

export class ZipError extends Error {
  constructor(code, detail) {
    super(detail ? `${code}: ${detail}` : code);
    this.name = 'ZipError';
    this.code = code;
  }
}

let table = null;
export function crc32(bytes) {
  if (!table) {
    table = new Uint32Array(256);
    for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; table[n] = c >>> 0; }
  }
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = table[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

const u16 = (b, o) => b[o] | (b[o + 1] << 8);
const u32 = (b, o) => (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0;
const decodeName = (bytes, utf8) => {
  if (utf8 || typeof TextDecoder === 'undefined') return new TextDecoder('utf-8').decode(bytes);
  return Array.from(bytes, (c) => String.fromCharCode(c)).join('');
};

async function inflate(data, limit) {
  if (typeof DecompressionStream === 'undefined') throw new ZipError('zip-unsupported', 'DecompressionStream fehlt');
  const ds = new DecompressionStream('deflate-raw');
  const writer = ds.writable.getWriter();
  const write = writer.write(data).then(() => writer.close()).catch(() => {});
  const reader = ds.readable.getReader();
  const chunks = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.length;
      if (total > limit) { await reader.cancel().catch(() => {}); throw new ZipError('zip-too-large', 'Eintrag größer als angegeben'); }
      chunks.push(value);
    }
  } catch (e) {
    if (e instanceof ZipError) throw e;
    throw new ZipError('zip-format', 'Deflate-Daten nicht lesbar');
  }
  await write;
  const out = new Uint8Array(total);
  let at = 0;
  for (const c of chunks) { out.set(c, at); at += c.length; }
  return out;
}

export async function readZip(bytes) {
  if (!(bytes instanceof Uint8Array) || bytes.length < 22) throw new ZipError('zip-format', 'zu kurz');
  let eocd = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 22 - 65535); i--) {
    if (bytes[i] === 0x50 && bytes[i + 1] === 0x4b && bytes[i + 2] === 0x05 && bytes[i + 3] === 0x06) { eocd = i; break; }
  }
  if (eocd < 0) throw new ZipError('zip-format', 'Endekennung fehlt');
  const disk = u16(bytes, eocd + 4);
  const count = u16(bytes, eocd + 10);
  const dirSize = u32(bytes, eocd + 12);
  const dirOffset = u32(bytes, eocd + 16);
  if (disk !== 0 || u16(bytes, eocd + 6) !== 0) throw new ZipError('zip-unsupported', 'mehrteilig');
  if (count === 0xffff || dirSize === 0xffffffff || dirOffset === 0xffffffff) throw new ZipError('zip-unsupported', 'Zip64');
  if (count > ZIP_MAX_ENTRIES) throw new ZipError('zip-too-large', 'zu viele Einträge');
  if (dirOffset + dirSize > eocd) throw new ZipError('zip-format', 'Verzeichnis außerhalb');

  const out = [];
  let total = 0;
  let p = dirOffset;
  for (let i = 0; i < count; i++) {
    if (p + 46 > bytes.length || u32(bytes, p) !== 0x02014b50) throw new ZipError('zip-format', 'Verzeichniseintrag');
    const flags = u16(bytes, p + 8);
    const method = u16(bytes, p + 10);
    const crc = u32(bytes, p + 16);
    const csize = u32(bytes, p + 20);
    const usize = u32(bytes, p + 24);
    const nlen = u16(bytes, p + 28);
    const xlen = u16(bytes, p + 30);
    const clen = u16(bytes, p + 32);
    const local = u32(bytes, p + 42);
    if (p + 46 + nlen > bytes.length) throw new ZipError('zip-format', 'Name abgeschnitten');
    const name = decodeName(bytes.subarray(p + 46, p + 46 + nlen), !!(flags & 0x800));
    p += 46 + nlen + xlen + clen;
    if (name.endsWith('/')) continue;
    if (flags & 1) throw new ZipError('zip-unsupported', 'verschlüsselt');
    if (csize === 0xffffffff || usize === 0xffffffff) throw new ZipError('zip-unsupported', 'Zip64');
    if (method !== 0 && method !== 8) throw new ZipError('zip-unsupported', `Kompression ${method}`);
    if (usize > ZIP_MAX_ENTRY_BYTES) throw new ZipError('zip-too-large', name);
    total += usize;
    if (total > ZIP_MAX_TOTAL_BYTES) throw new ZipError('zip-too-large', 'insgesamt');
    if (local + 30 > bytes.length || u32(bytes, local) !== 0x04034b50) throw new ZipError('zip-format', 'lokaler Kopf');
    const start = local + 30 + u16(bytes, local + 26) + u16(bytes, local + 28);
    if (start + csize > bytes.length) throw new ZipError('zip-format', 'Daten abgeschnitten');
    const raw = bytes.subarray(start, start + csize);
    const data = method === 0 ? raw.slice() : await inflate(raw, usize);
    if (data.length !== usize) throw new ZipError('zip-size', name);
    if (crc32(data) !== crc) throw new ZipError('zip-crc', name);
    out.push({ name, data });
  }
  return out;
}

const enc = (s) => new TextEncoder().encode(s);

export function writeZip(files) {
  const parts = [];
  const central = [];
  let offset = 0;
  const push = (b) => { parts.push(b); offset += b.length; };
  for (const { name, data } of files) {
    const nameBytes = enc(name);
    const utf8 = nameBytes.length !== name.length;
    const crc = crc32(data);
    const head = new Uint8Array(30);
    const dv = new DataView(head.buffer);
    dv.setUint32(0, 0x04034b50, true);
    dv.setUint16(4, 20, true);
    dv.setUint16(6, utf8 ? 0x800 : 0, true);
    dv.setUint16(8, 0, true);
    dv.setUint16(10, 0, true);
    dv.setUint16(12, 0x21, true);
    dv.setUint32(14, crc, true);
    dv.setUint32(18, data.length, true);
    dv.setUint32(22, data.length, true);
    dv.setUint16(26, nameBytes.length, true);
    central.push({ nameBytes, utf8, crc, size: data.length, offset });
    push(head); push(nameBytes); push(data);
  }
  const dirStart = offset;
  for (const c of central) {
    const h = new Uint8Array(46);
    const dv = new DataView(h.buffer);
    dv.setUint32(0, 0x02014b50, true);
    dv.setUint16(4, 20, true);
    dv.setUint16(6, 20, true);
    dv.setUint16(8, c.utf8 ? 0x800 : 0, true);
    dv.setUint16(12, 0, true);
    dv.setUint16(14, 0x21, true);
    dv.setUint32(16, c.crc, true);
    dv.setUint32(20, c.size, true);
    dv.setUint32(24, c.size, true);
    dv.setUint16(28, c.nameBytes.length, true);
    dv.setUint32(42, c.offset, true);
    push(h); push(c.nameBytes);
  }
  const dirSize = offset - dirStart;
  const end = new Uint8Array(22);
  const dv = new DataView(end.buffer);
  dv.setUint32(0, 0x06054b50, true);
  dv.setUint16(8, central.length, true);
  dv.setUint16(10, central.length, true);
  dv.setUint32(12, dirSize, true);
  dv.setUint32(16, dirStart, true);
  push(end);
  const out = new Uint8Array(offset);
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
}

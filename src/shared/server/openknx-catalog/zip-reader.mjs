import zlib from 'node:zlib';

export const MAX_ENTRIES = 20000;
export const MAX_FILE_BYTES = 32 * 1024 * 1024;

export class ZipError extends Error {
  constructor(code, detail = '') {
    super(detail ? `${code}: ${detail}` : code);
    this.name = 'ZipError';
    this.code = code;
    this.detail = detail;
  }
}

const EOCD = 0x06054b50;
const CDIR = 0x02014b50;
const LOCAL = 0x04034b50;

export function safeName(raw) {
  const name = String(raw).replace(/\\/g, '/');
  if (!name || name.length > 500 || /[\u0000-\u001f]/.test(name)) return null;
  if (name.startsWith('/') || /^[A-Za-z]:/.test(name)) return null;
  if (name.split('/').some((s) => s === '..')) return null;
  return name;
}

export function listZip(buf, { maxEntries = MAX_ENTRIES } = {}) {
  if (!Buffer.isBuffer(buf) || buf.length < 22) throw new ZipError('not-zip', 'too short');
  let e = buf.length - 22;
  const stop = Math.max(0, buf.length - 22 - 0xFFFF);
  while (e >= stop && buf.readUInt32LE(e) !== EOCD) e -= 1;
  if (e < stop) throw new ZipError('not-zip', 'no end of central directory');
  const disk = buf.readUInt16LE(e + 4);
  const total = buf.readUInt16LE(e + 10);
  const cdSize = buf.readUInt32LE(e + 12);
  let off = buf.readUInt32LE(e + 16);
  if (disk !== 0 || buf.readUInt16LE(e + 6) !== 0) throw new ZipError('unsupported', 'multi-part archive');
  if (total === 0xFFFF || cdSize === 0xFFFFFFFF || off === 0xFFFFFFFF) throw new ZipError('unsupported', 'zip64');
  if (total > maxEntries) throw new ZipError('too-many-entries', String(total));
  if (off + cdSize > e) throw new ZipError('not-zip', 'central directory outside the file');
  const out = [];
  for (let i = 0; i < total; i += 1) {
    if (off + 46 > buf.length || buf.readUInt32LE(off) !== CDIR) throw new ZipError('not-zip', `bad directory entry ${i}`);
    const flags = buf.readUInt16LE(off + 8);
    const method = buf.readUInt16LE(off + 10);
    const crc = buf.readUInt32LE(off + 16);
    const csize = buf.readUInt32LE(off + 20);
    const usize = buf.readUInt32LE(off + 24);
    const nl = buf.readUInt16LE(off + 28);
    const el = buf.readUInt16LE(off + 30);
    const cl = buf.readUInt16LE(off + 32);
    const offset = buf.readUInt32LE(off + 42);
    if (off + 46 + nl > buf.length) throw new ZipError('not-zip', `bad name length ${i}`);
    const utf8 = (flags & 0x800) !== 0;
    const raw = buf.subarray(off + 46, off + 46 + nl).toString(utf8 ? 'utf8' : 'latin1');
    off += 46 + nl + el + cl;
    const name = safeName(raw);
    if (name === null || name.endsWith('/')) continue;
    out.push({ name, method, csize, usize, offset, crc, encrypted: (flags & 1) !== 0, zip64: csize === 0xFFFFFFFF || usize === 0xFFFFFFFF || offset === 0xFFFFFFFF });
  }
  return out;
}

const KIND = (lower) => (lower.endsWith('.uf2') ? 'uf2' : lower.endsWith('.factory.bin') ? 'factory' : lower.endsWith('.bin.gz') ? 'gz' : lower.endsWith('.bin') ? 'bin' : null);

export function firmwareFiles(entries) {
  const out = [];
  for (const e of entries) {
    const kind = KIND(e.name.toLowerCase());
    if (!kind || e.encrypted || e.zip64 || (e.method !== 0 && e.method !== 8)) continue;
    const i = e.name.lastIndexOf('/');
    out.push({ name: e.name, base: e.name.slice(i + 1), dir: i < 0 ? '' : e.name.slice(0, i), kind, size: e.usize });
  }
  return out;
}

export function readZipFile(buf, entry, { maxFileBytes = MAX_FILE_BYTES } = {}) {
  if (!entry || entry.encrypted || entry.zip64) throw new ZipError('unsupported', 'encrypted or zip64 entry');
  if (entry.method !== 0 && entry.method !== 8) throw new ZipError('unsupported', `method ${entry.method}`);
  if (entry.usize > maxFileBytes) throw new ZipError('too-large', `${entry.usize} bytes`);
  const o = entry.offset;
  if (o + 30 > buf.length || buf.readUInt32LE(o) !== LOCAL) throw new ZipError('bad-entry', 'local header');
  const start = o + 30 + buf.readUInt16LE(o + 26) + buf.readUInt16LE(o + 28);
  if (start + entry.csize > buf.length) throw new ZipError('bad-entry', 'data outside the file');
  const data = buf.subarray(start, start + entry.csize);
  let out;
  if (entry.method === 0) {
    if (entry.csize !== entry.usize) throw new ZipError('bad-data', 'stored size differs');
    out = Buffer.from(data);
  } else {
    try { out = zlib.inflateRawSync(data, { maxOutputLength: Math.max(1, entry.usize) }); } catch (e) { throw new ZipError('bad-data', e?.code === 'ERR_BUFFER_TOO_LARGE' ? 'larger than announced' : String(e?.message ?? e)); }
  }
  if (out.length !== entry.usize) throw new ZipError('bad-data', `length ${out.length}, announced ${entry.usize}`);
  if (typeof zlib.crc32 === 'function' && zlib.crc32(out) >>> 0 !== entry.crc >>> 0) throw new ZipError('crc', 'checksum of the file does not match');
  return out;
}

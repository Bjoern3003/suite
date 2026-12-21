import { unzipSync, strFromU8 } from 'fflate';
import { crc32 } from '../../shared/core/zip-crypto.js';
import { decodeZipName, ZIP_UTF8_FLAG } from '../../shared/core/knxproj-container.js';
import { Buffer } from 'buffer';
import { format, N_ } from '../../shared/core/i18n.js';

const utf8 = new TextDecoder('utf-8', { ignoreBOM: true });

class Entry {
  constructor(name, data) { this.entryName = name; this.isDirectory = name.endsWith('/'); this._data = data; }
  getData() { return Buffer.from(this._data.buffer, this._data.byteOffset, this._data.byteLength); }
}

const MAX_ENTRY_BYTES = 1024 * 1024 * 1024;
const MAX_TOTAL_BYTES = 2 * 1024 * 1024 * 1024;
const DEFLATE_RATIO = 1032;

function bomb(name) {
  const text = N_('Die Datei ist beschädigt: Eintrag „{entry}“ lässt sich nicht entpacken.');
  const err = new Error(format(text, { entry: name }));
  err.text = text;
  err.params = { entry: name };
  err.code = 'CORRUPT';
  return err;
}

function pruefeGrenzen(eintraege) {
  let total = 0;
  for (const e of eintraege) {
    if (e.size === undefined) continue;
    total += e.size;
    if (e.size > MAX_ENTRY_BYTES || total > MAX_TOTAL_BYTES || (e.method === 8 && e.size > e.csize * DEFLATE_RATIO)) throw bomb(e.name);
  }
}

function limit() {
  let total = 0;
  return (f) => {
    total += f.originalSize;
    if (f.originalSize > MAX_ENTRY_BYTES || total > MAX_TOTAL_BYTES || (f.compression === 8 && f.originalSize > f.size * DEFLATE_RATIO)) throw bomb(f.name);
    return true;
  };
}

function directory(u8) {
  const out = [];
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  let end = -1;
  for (let i = u8.length - 22; i >= Math.max(0, u8.length - 22 - 0xFFFF); i--) {
    if (dv.getUint32(i, true) === 0x06054b50) { end = i; break; }
  }
  if (end < 0) return out;
  const count = dv.getUint16(end + 10, true);
  let p = dv.getUint32(end + 16, true);
  for (let n = 0; n < count && p + 46 <= u8.length && dv.getUint32(p, true) === 0x02014b50; n++) {
    const nameLen = dv.getUint16(p + 28, true);
    const flags = dv.getUint16(p + 8, true);
    const bytes = u8.subarray(p + 46, p + 46 + nameLen);
    const key = strFromU8(bytes, !(flags & ZIP_UTF8_FLAG));
    const csize = dv.getUint32(p + 20, true);
    const size = dv.getUint32(p + 24, true);
    const sized = size !== 0xFFFFFFFF && csize !== 0xFFFFFFFF;
    out.push({ key, name: decodeZipName(bytes, flags), method: dv.getUint16(p + 10, true), ...(sized && { size, csize, crc: dv.getUint32(p + 16, true) }) });
    p += 46 + nameLen + dv.getUint16(p + 30, true) + dv.getUint16(p + 32, true);
  }
  return out;
}

class AdmZip {
  constructor(buffer) {
    const u8 = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
    const dir = directory(u8);
    pruefeGrenzen(dir);
    const files = unzipSync(u8, { filter: limit() });
    const info = new Map(dir.map((e) => [e.key, e]));
    for (const [name, data] of Object.entries(files)) {
      const c = info.get(name);
      if (c?.size !== undefined && (data.length !== c.size || (crc32(data) >>> 0) !== c.crc)) throw bomb(c.name);
    }
    this._entries = Object.entries(files).map(([name, data]) => new Entry(info.get(name)?.name ?? name, data));
  }
  getEntries() { return this._entries; }
  getEntry(name) { return this._entries.find((e) => e.entryName === name) ?? null; }
  readAsText(entry) { return utf8.decode(entry._data); }
  readFile(name) { const e = this.getEntry(name); return e ? e.getData() : null; }
}

export default AdmZip;

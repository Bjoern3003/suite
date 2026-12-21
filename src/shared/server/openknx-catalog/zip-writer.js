import zlib from 'node:zlib';
import { safeName } from './zip-reader.mjs';

const MAX_ENTRIES = 0xfffe;
const MAX_SIZE = 0xffffffff;
const DOS_TIME = 0;
const DOS_DATE = ((2020 - 1980) << 9) | (1 << 5) | 1;

export function writeZip(entries) {
  if (entries.length > MAX_ENTRIES) throw new RangeError('zip: too many entries');
  const locals = [];
  const central = [];
  const seen = new Set();
  let offset = 0;
  for (const e of entries) {
    const name = safeName(e.name);
    if (name === null || name !== e.name || name.endsWith('/')) throw new RangeError(`zip: unsafe entry name ${JSON.stringify(e.name)}`);
    if (seen.has(name)) throw new RangeError(`zip: duplicate entry ${name}`);
    seen.add(name);
    const data = Buffer.isBuffer(e.data) ? e.data : Buffer.from(e.data ?? '', 'utf8');
    if (data.length > MAX_SIZE) throw new RangeError('zip: entry too large');
    const method = e.store || data.length === 0 ? 0 : 8;
    const packed = method === 8 ? zlib.deflateRawSync(data, { level: 6 }) : data;
    const crc = zlib.crc32(data) >>> 0;
    const nameBuf = Buffer.from(name, 'utf8');
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(0x0800, 6); local.writeUInt16LE(method, 8);
    local.writeUInt16LE(DOS_TIME, 10); local.writeUInt16LE(DOS_DATE, 12); local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(packed.length, 18); local.writeUInt32LE(data.length, 22); local.writeUInt16LE(nameBuf.length, 26); local.writeUInt16LE(0, 28);
    const cd = Buffer.alloc(46);
    cd.writeUInt32LE(0x02014b50, 0); cd.writeUInt16LE(20, 4); cd.writeUInt16LE(20, 6); cd.writeUInt16LE(0x0800, 8); cd.writeUInt16LE(method, 10);
    cd.writeUInt16LE(DOS_TIME, 12); cd.writeUInt16LE(DOS_DATE, 14); cd.writeUInt32LE(crc, 16);
    cd.writeUInt32LE(packed.length, 20); cd.writeUInt32LE(data.length, 24); cd.writeUInt16LE(nameBuf.length, 28);
    cd.writeUInt32LE(offset, 42);
    locals.push(local, nameBuf, packed);
    central.push(cd, nameBuf);
    offset += local.length + nameBuf.length + packed.length;
    if (offset > MAX_SIZE) throw new RangeError('zip: archive too large');
  }
  const cdBuf = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(cdBuf.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cdBuf, end]);
}

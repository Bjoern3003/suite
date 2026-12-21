import fs from 'node:fs';
import zlib from 'node:zlib';

const u16 = (n) => { const b = Buffer.alloc(2); b.writeUInt16LE(n); return b; };
const u32 = (n) => { const b = Buffer.alloc(4); b.writeUInt32LE(n >>> 0); return b; };

function dosTime(d) {
  return { time: (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1), date: ((Math.max(d.getFullYear(), 1980) - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate() };
}

export function createZipWriter(file, now = new Date()) {
  const fd = fs.openSync(file, 'w');
  const central = [];
  let pos = 0;
  const write = (buf) => { for (let at = 0; at < buf.length;) at += fs.writeSync(fd, buf, at, buf.length - at); pos += buf.length; };
  const { time, date } = dosTime(now);
  let closed = false;
  return {
    add(name, data) {
      if (central.length >= 0xFFFF || data.length >= 0xFFFFFFFF) throw new Error('ZIP: zu viele oder zu große Einträge (ZIP64 nicht unterstützt)');
      const raw = zlib.deflateRawSync(data, { level: 6 });
      const stored = raw.length >= data.length;
      const body = stored ? data : raw;
      const method = stored ? 0 : 8;
      const nameBytes = Buffer.from(name, 'utf8');
      const crc = zlib.crc32(data);
      const header = Buffer.concat([u32(0x04034b50), u16(20), u16(0x0800), u16(method), u16(time), u16(date), u32(crc), u32(body.length), u32(data.length), u16(nameBytes.length), u16(0), nameBytes]);
      central.push({ nameBytes, method, crc, csize: body.length, size: data.length, offset: pos });
      write(header);
      write(body);
    },
    finish() {
      if (closed) return pos;
      closed = true;
      try {
        const start = pos;
        for (const c of central) write(Buffer.concat([u32(0x02014b50), u16(20), u16(20), u16(0x0800), u16(c.method), u16(time), u16(date), u32(c.crc), u32(c.csize), u32(c.size), u16(c.nameBytes.length), u16(0), u16(0), u16(0), u16(0), u32(0), u32(c.offset), c.nameBytes]));
        const size = pos - start;
        write(Buffer.concat([u32(0x06054b50), u16(0), u16(0), u16(central.length), u16(central.length), u32(size), u32(start), u16(0)]));
      } finally { fs.closeSync(fd); }
      return pos;
    },
    abort() { if (!closed) { closed = true; fs.closeSync(fd); } },
  };
}

import zlib from 'node:zlib';
import { parseUf2 } from './uf2.mjs';

export const FLASH_BASE = 0x10000000;
const FLAG_NOT_MAIN_FLASH = 0x0001;
const MAX_SPAN = 16 * 1024 * 1024;

export function uf2ToBin(buffer) {
  const info = parseUf2(buffer);
  if (!info.ok) return info;
  const buf = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer);
  const parts = [];
  let min = Infinity;
  let max = 0;
  for (let o = 0; o < buf.length; o += 512) {
    const flags = buf.readUInt32LE(o + 8);
    const addr = buf.readUInt32LE(o + 12);
    const len = buf.readUInt32LE(o + 16);
    if (flags & FLAG_NOT_MAIN_FLASH || addr < FLASH_BASE || addr >= 0x20000000 || len === 0) continue;
    parts.push({ addr, o: o + 32, len });
    min = Math.min(min, addr);
    max = Math.max(max, addr + len);
  }
  if (!parts.length) return { ok: false, error: 'no-data' };
  if (min !== FLASH_BASE) return { ok: false, error: 'not-flash-base', start: min };
  if (max - min > MAX_SPAN) return { ok: false, error: 'too-large' };
  const bin = Buffer.alloc(max - min, 0xff);
  for (const p of parts) buf.copy(bin, p.addr - min, p.o, p.o + p.len);
  return { ok: true, bin, start: min, end: max, chip: info.chip, blocks: parts.length };
}

export function gzipBinAsync(buffer) {
  return new Promise((resolve, reject) => zlib.gzip(buffer, { level: 9 }, (e, out) => (e ? reject(e) : resolve(out))));
}

export function gzipBin(buffer) {
  return zlib.gzipSync(buffer, { level: 9 });
}

export const isGzip = (buf) => Buffer.isBuffer(buf) && buf.length > 2 && buf[0] === 0x1f && buf[1] === 0x8b;

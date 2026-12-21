import crypto from 'node:crypto';
import fs from 'node:fs';
import zlib from 'node:zlib';
import { drained } from '../../../shared/server/drain.mjs';
import { zipDirectoryAt } from '../../../shared/core/knxproj-container.js';
import { writeZipSteps } from '../../../shared/core/zip-write.js';
import { nodeCodec } from './codec.js';
import { StoreError } from '../store/projects.js';
import { mapError } from './zip-write.js';

const FEED = 256 * 1024;

export function fileSource(file) {
  const fd = fs.openSync(file, 'r');
  const { size, mtimeMs } = fs.fstatSync(fd);
  return {
    size,
    mtimeMs,
    read(start, end) {
      const n = Math.max(0, Math.min(end, size) - start);
      const buf = Buffer.allocUnsafe(n);
      let got = 0;
      while (got < n) { const r = fs.readSync(fd, buf, got, n - got, start + got); if (!r) break; got += r; }
      return got === n ? buf : buf.subarray(0, got);
    },
    close() { try { fs.closeSync(fd); } catch { } },
  };
}

export function bufferSource(buf) {
  return { size: buf.length, read: (start, end) => buf.subarray(start, end), close() {} };
}

export const directoryOf = async (src) => (await zipDirectoryAt({ size: src.size, read: async (a, b) => src.read(a, b), fail: (code, text, params) => new StoreError(400, text, { code }, params) })) ?? [];

export function rawRange(src, e) {
  const head = src.read(e.offset, e.offset + 30);
  if (head.length < 30 || head.readUInt32LE(0) !== 0x04034b50) throw new StoreError(400, 'Die Datei ist beschädigt: Eintrag „{entry}“ nicht lesbar.', { code: 'corrupt' }, { entry: e.name });
  const start = e.offset + 30 + head.readUInt16LE(26) + head.readUInt16LE(28);
  if (start + e.compressedSize > src.size) throw new StoreError(400, 'Die Datei ist beschädigt: Eintrag „{entry}“ nicht lesbar.', { code: 'corrupt' }, { entry: e.name });
  return { start, end: start + e.compressedSize };
}

export function rawEntry(src, e) {
  if (e.encrypted || e.method === 99 || (e.method !== 0 && e.method !== 8)) {
    throw new StoreError(400, 'Nicht unterstütztes Kompressionsverfahren ({method}) in „{entry}“.', { code: 'unsupported' }, { entry: e.name, method: e.method });
  }
  const { start, end } = rawRange(src, e);
  return { method: e.method, crc: e.crc >>> 0, size: e.size, data: src.read(start, end) };
}

export function entryHead(src, e, bytes) {
  const { start, end } = rawRange(src, e);
  const part = src.read(start, Math.min(start + bytes, end));
  return e.method === 0 ? part : zlib.inflateRawSync(part, { finishFlush: zlib.constants.Z_SYNC_FLUSH });
}

export async function inflateChunks(src, e, onChunk) {
  const { start, end } = rawRange(src, e);
  if (e.method === 0) { for (let o = start; o < end; o += FEED) onChunk(src.read(o, Math.min(o + FEED, end))); return; }
  if (e.method !== 8) throw new Error(`Methode ${e.method} nicht lesbar`);
  const z = zlib.createInflateRaw({ chunkSize: 64 * 1024 });
  try {
    await new Promise((resolve, reject) => {
      z.on('data', (c) => { try { onChunk(c); } catch (e) { reject(e); } });
      z.on('end', resolve);
      z.on('error', reject);
      (async () => {
        for (let o = start; o < end && !z.destroyed; o += FEED) {
          if (!z.write(src.read(o, Math.min(o + FEED, end)))) await drained(z);
        }
        if (!z.destroyed) z.end();
      })().catch(reject);
    });
  } finally { z.destroy(); }
}

export async function inflateRawChunks(raw, onChunk) {
  if (raw.method === 0) { for (let o = 0; o < raw.data.length; o += FEED) onChunk(raw.data.subarray(o, Math.min(o + FEED, raw.data.length))); return; }
  if (raw.method !== 8) throw new Error(`Methode ${raw.method} nicht lesbar`);
  const z = zlib.createInflateRaw({ chunkSize: 64 * 1024 });
  try {
    await new Promise((resolve, reject) => {
      z.on('data', (c) => { try { onChunk(c); } catch (e) { reject(e); } });
      z.on('end', resolve);
      z.on('error', reject);
      (async () => {
        for (let o = 0; o < raw.data.length && !z.destroyed; o += FEED) {
          if (!z.write(raw.data.subarray(o, Math.min(o + FEED, raw.data.length)))) await drained(z);
        }
        if (!z.destroyed) z.end();
      })().catch(reject);
    });
  } finally { z.destroy(); }
}

export async function hashRaw(raw) {
  const h = crypto.createHash('sha256');
  let size = 0;
  let crc = 0;
  await inflateRawChunks(raw, (c) => { h.update(c); size += c.length; crc = zlib.crc32(c, crc) >>> 0; });
  return { size, sha: h.digest('hex'), crc };
}

export async function hashEntry(src, e) {
  const h = crypto.createHash('sha256');
  let size = 0;
  let crc = 0;
  await inflateChunks(src, e, (c) => { h.update(c); size += c.length; crc = zlib.crc32(c, crc) >>> 0; });
  return { size, sha: h.digest('hex'), crc };
}

export async function writeZipStreaming(entries, sink, { pause = async () => {}, ...opts } = {}) {
  const it = writeZipSteps(entries, { ...opts, codec: nodeCodec, onPart: (u8) => sink.write(Buffer.from(u8.buffer, u8.byteOffset, u8.byteLength)) });
  try { while (!it.next().done) await pause(); } catch (e) { throw mapError(e); }
}

export async function verifyArchive(src, expected, { isProduct = () => false, pause = async () => {} } = {}) {
  const bad = (file) => new StoreError(500, '„{file}“ weicht im fertigen Export vom Soll ab (fehlt, ist zusätzlich oder verändert) – es wurde nichts exportiert.', { code: 'exportVerify' }, { file });
  let entries;
  try { entries = (await directoryOf(src)).filter((e) => !e.dir); } catch { throw bad('*.knxproj'); }
  const byName = new Map();
  for (const e of entries) {
    if (byName.has(e.name)) throw bad(e.name);
    byName.set(e.name, e);
    if (isProduct(e.name) && !expected.has(e.name)) throw bad(e.name);
  }
  let n = 0;
  for (const [name, want] of expected) {
    const e = byName.get(name);
    if (!e) throw bad(name);
    let got;
    try { got = await hashEntry(src, e); } catch { throw bad(name); }
    if ((want.size !== null && got.size !== want.size) || got.sha !== want.sha || got.size !== e.size || got.crc !== (e.crc >>> 0)) throw bad(name);
    n += 1;
    await pause();
  }
  return n;
}

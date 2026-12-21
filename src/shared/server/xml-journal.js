import crypto from 'node:crypto';
import zlib from 'node:zlib';
import { unseal, VaultError } from './vault.js';

const MAGIC = Buffer.from('OKJ1', 'latin1');
export const HEAD = 12;
const MAX_FRAME = 256 * 1024 * 1024;
const BOM = Buffer.from([0xEF, 0xBB, 0xBF]);
export const PAD = 256;

export const sha1 = (buf) => crypto.createHash('sha1').update(buf).digest('hex');
export const crc32 = (buf) => zlib.crc32(buf) >>> 0;

export function encodeFrame(payload) {
  const head = Buffer.alloc(HEAD);
  MAGIC.copy(head, 0);
  head.writeUInt32LE(payload.length, 4);
  head.writeUInt32LE(crc32(payload), 8);
  return Buffer.concat([head, payload]);
}
function frameLength(buf, at) {
  if (at + HEAD > buf.length || !buf.subarray(at, at + 4).equals(MAGIC)) return 0;
  const len = buf.readUInt32LE(at + 4);
  if (len > MAX_FRAME || at + HEAD + len > buf.length) return 0;
  return crc32(buf.subarray(at + HEAD, at + HEAD + len)) === buf.readUInt32LE(at + 8) ? HEAD + len : 0;
}
export function decodeFrames(buf) {
  const payloads = [];
  let at = 0;
  for (let n = frameLength(buf, at); n; n = frameLength(buf, at)) {
    payloads.push(buf.subarray(at + HEAD, at + n));
    at += n;
  }
  let damaged = false;
  for (let i = buf.indexOf(MAGIC, at + 1); i >= 0 && at < buf.length && !damaged; i = buf.indexOf(MAGIC, i + 1)) damaged = frameLength(buf, i) > 0;
  return { payloads, end: at, damaged };
}

export function padPayload(json) {
  const rest = json.length % PAD;
  return rest ? Buffer.concat([json, Buffer.alloc(PAD - rest, 0x20)]) : json;
}

export function parseRecords(buf, cipher) {
  const { payloads, end, damaged } = decodeFrames(buf);
  const records = payloads.map((p) => {
    try { return JSON.parse((cipher ? unseal(cipher, p) : p).toString('utf8')); } catch (e) { if (e instanceof VaultError || e instanceof SyntaxError) return null; throw e; }
  });
  return { records, end, torn: buf.length - end, damaged };
}

export function applyEdits(text, edits) {
  let out = '';
  let prev = 0;
  for (const [at, del, ins] of edits) {
    if (at < prev || at + del > text.length) throw new Error('edit outside of text');
    out += text.slice(prev, at) + ins;
    prev = at + del;
  }
  return out + text.slice(prev);
}
export function applyEditsToBytes(baseBytes, baseText, edits) {
  if (!(baseBytes[0] === 0xEF && baseBytes[1] === 0xBB && baseBytes[2] === 0xBF)) throw new Error('no BOM');
  const parts = [baseBytes.subarray(0, 3)];
  let pos = 0;
  let at8 = 3;
  for (const { at, del, ins } of edits) {
    if (at < pos || at + del > baseText.length || !ins.isWellFormed()) throw new Error('edit outside of text');
    const keep = Buffer.byteLength(baseText.slice(pos, at));
    parts.push(baseBytes.subarray(at8, at8 + keep), Buffer.from(ins, 'utf8'));
    at8 += keep + Buffer.byteLength(baseText.slice(at, at + del));
    pos = at + del;
  }
  parts.push(baseBytes.subarray(at8));
  return Buffer.concat(parts);
}
export const bytesOfText = (plain) => Buffer.concat([BOM, Buffer.from(plain, 'utf8')]);
export function textOfBytes(bytes) {
  if (!(bytes[0] === 0xEF && bytes[1] === 0xBB && bytes[2] === 0xBF)) throw new Error('no BOM');
  return bytes.subarray(3).toString('utf8');
}

export function planReplay(records, readDisk, { only = null } = {}) {
  if (records.some((r) => !r || r.v !== 1)) return { ok: false, why: 'journal unreadable' };
  const entries = records.filter((r) => r.t === 'e');
  const marks = records.filter((r) => r.t === 'm');
  if (!entries.length) return { ok: true, entries: 0, writes: [] };
  if (entries.some((e, i) => e.n !== i + 1)) return { ok: false, why: 'entry numbers not contiguous' };
  const names = [...new Set(entries.flatMap((e) => e.files.map((f) => f.f)))].filter((n) => !only || only.includes(n));
  const writes = [];
  for (const name of names) {
    if (!/^(project|\d+)\.xml$/.test(name)) return { ok: false, why: `unknown file ${name}` };
    const chain = entries.flatMap((e) => e.files.filter((f) => f.f === name).map((f) => ({ n: e.n, f })));
    for (let i = 1; i < chain.length; i++) if (chain[i].f.bl !== chain[i - 1].f.tl) return { ok: false, why: `length chain of ${name} broken` };
    let disk;
    try { disk = readDisk(name); } catch (e) {
      if (typeof e?.code === 'string' && e.code !== 'ENOENT' && !(e instanceof VaultError)) throw e;
      return { ok: false, why: `${name} unreadable` };
    }
    let from = null;
    if (disk.length === chain[0].f.bl && chain[0].f.s && sha1(disk) === chain[0].f.s) from = 0;
    else {
      for (let m = marks.length - 1; m >= 0 && from === null; m--) {
        const t = marks[m].files.find((x) => x.f === name);
        if (t && disk.length === t.tl && sha1(disk) === t.s) from = chain.filter((c) => c.n <= marks[m].n).length;
      }
    }
    if (from === null) return { ok: false, why: `${name} matches neither the base state nor a target of the journal` };
    if (from === chain.length) continue;
    let data;
    try {
      let text = textOfBytes(disk);
      for (const c of chain.slice(from)) text = applyEdits(text, c.f.e);
      data = bytesOfText(text);
    } catch (e) { return { ok: false, why: `edits to ${name} not applicable (${e?.message ?? e})` }; }
    const last = chain[chain.length - 1].f;
    if (data.length !== last.tl) return { ok: false, why: `length of ${name} after replay does not match` };
    if (last.c !== undefined && crc32(data) !== last.c) return { ok: false, why: `checksum of ${name} after replay does not match` };
    writes.push({ name, data });
  }
  return { ok: true, entries: entries.length, writes };
}

import { effectiveCharset, DEFAULT_CHARSET, charByte, textFit, zeroTerminated } from './charset.js';
import { activeParamRefs } from './active-refs.js';
import { requireDeviceModel } from './logic.js';
import { ipv6Groups, colorParts, isHsv, rgbToHsv } from './format.js';
import { F16_MIN, F16_MAX } from './dpt-spec.js';
import { encodeF16 } from './float16.js';

export { activeParamRefs };

function toBigInt(value) {
  if (typeof value === 'bigint') return value;
  if (typeof value === 'string' && /^\s*-?\d+\s*$/.test(value)) return BigInt(value.trim());
  const n = Number(value);
  return Number.isFinite(n) ? BigInt(Math.trunc(n)) : 0n;
}

function toBigIntBits(value, size, signed) {
  let v = toBigInt(value);
  const mod = 1n << BigInt(size);
  if (signed && v < 0n) v += mod;
  return v & (mod - 1n);
}

function dpt9(value) {
  return encodeF16(Math.min(F16_MAX, Math.max(F16_MIN, Number(value) || 0)));
}

function bytesToBig(bytes) {
  let v = 0n;
  for (const b of bytes) v = (v << 8n) | BigInt(b);
  return v;
}

export function base64Bytes(s) {
  if (!s) return new Uint8Array(0);
  try {
    return Uint8Array.from(atob(String(s).replace(/\s+/g, '')), (c) => c.charCodeAt(0));
  } catch {
    return new Uint8Array(0);
  }
}

function bytesToBits(bytes, size) {
  if (size % 8) return bytesToBig(bytes) & ((1n << BigInt(size)) - 1n);
  const n = size / 8;
  return bytesToBig(Array.from({ length: n }, (_, i) => bytes[i] ?? 0));
}

function packedTime(unit, raw) {
  const n = Math.max(0, Math.trunc(Number(raw) || 0));
  const secMs = (sec, ms) => ((((ms >> 8) & 3) << 6) | (sec & 0x3f)) * 256 + (ms & 0xff);
  switch (unit) {
    case 'PackedDaysHoursMinutesAndSeconds':
      return (n % 60) * 65536 + Math.floor((n % 3600) / 60) * 256 + (((Math.floor(n / 86400) & 7) << 5) | Math.floor((n % 86400) / 3600));
    case 'PackedSecondsAndMilliseconds':
      return secMs(Math.floor(n / 1000), n % 1000);
    case 'PackedMinutesSecondsAndMilliseconds':
      return (Math.floor(n / 60000) & 0xff) * 65536 + secMs(Math.floor(n / 1000) % 60, n % 1000);
    default:
      return null;
  }
}

function ipv6Bytes(text) {
  const valid = ipv6Groups(text);
  if (valid) return valid.flatMap((w) => [w >> 8, w & 0xff]);
  let s = String(text || '').trim().replace(/^\[|\]$/g, '').split('%')[0];
  let tail = [];
  const v4 = /(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(s);
  if (v4) {
    const p = v4.slice(1).map((x) => Number(x) & 0xff);
    tail = [(p[0] << 8) | p[1], (p[2] << 8) | p[3]];
    s = s.slice(0, -v4[0].length);
    if (s.endsWith(':') && !s.endsWith('::')) s = s.slice(0, -1);
  }
  const groups = (part) => (part ? part.split(':').map((g) => (parseInt(g, 16) || 0) & 0xffff) : []);
  const gap = s.indexOf('::');
  let words;
  if (gap >= 0) {
    const a = groups(s.slice(0, gap));
    const b = [...groups(s.slice(gap + 2)), ...tail];
    words = [...a, ...Array(Math.max(0, 8 - a.length - b.length)).fill(0), ...b];
  } else {
    words = [...groups(s), ...tail];
  }
  words = words.slice(0, 8);
  while (words.length < 8) words.push(0);
  return words.flatMap((w) => [w >> 8, w & 0xff]);
}

export function encodeText(text, len, charset = DEFAULT_CHARSET, { zeroTerminate = false } = {}) {
  const out = new Uint8Array(len);
  const room = zeroTerminate ? Math.max(0, len - 1) : len;
  const s = String(text ?? '');
  if (charset === 'utf-8') {
    const enc = new TextEncoder();
    let n = 0;
    for (const ch of s) {
      const b = enc.encode(ch);
      if (n + b.length > room) break;
      out.set(b, n);
      n += b.length;
    }
    return out;
  }
  let i = 0;
  for (const ch of s) {
    if (i >= room) break;
    out[i++] = charByte(ch, charset) ?? 0x3f;
  }
  return out;
}

export function encodeValue(type, raw, size, { charset, zeroTerminate = false } = {}) {
  const k = type?.kind;
  switch (k) {
    case 'enum':
      if (type.base === 'BinaryValue') return bytesToBits(base64Bytes(type.enums?.find((x) => x.v === String(raw))?.bin), size);
      return toBigIntBits(raw, size, !!type.signed);
    case 'time': {
      const packed = packedTime(type.unit, raw);
      return toBigIntBits(packed ?? raw, size, packed === null && !!type.signed);
    }
    case 'number': case 'checkbox':
      return toBigIntBits(raw, size, !!type.signed);
    case 'float': {
      const n = Number(String(raw).replace(',', '.')) || 0;
      if (size === 16) return BigInt(dpt9(n));
      const buf = new DataView(new ArrayBuffer(size / 8));
      if (size === 64) buf.setFloat64(0, n); else buf.setFloat32(0, n);
      return bytesToBig(new Uint8Array(buf.buffer));
    }
    case 'text':
      return bytesToBig(encodeText(raw, Math.floor(size / 8), charset, { zeroTerminate }));
    case 'ip': {
      if (type.version === 'IPv6' || size === 128) return bytesToBits(ipv6Bytes(raw), size);
      const parts = String(raw || '0.0.0.0').split('.').map((x) => Number(x) & 0xff);
      return bytesToBig(parts.slice(0, size / 8));
    }
    case 'color': {
      const nums = colorParts(raw).slice(0, 3);
      if (isHsv(type.space) && nums.length) nums.splice(0, 3, ...rgbToHsv(nums[0], nums[1], nums[2]));
      return bytesToBig(Array.from({ length: size / 8 }, (_, i) => (nums[i] || 0) & 0xff));
    }
    case 'date': {
      const [y, m, d] = String(raw || '').split('-').map(Number);
      return bytesToBig([d || 0, m || 0, type.noYear ? 0 : (y || 2000) % 100]);
    }
    default:
      return null;
  }
}

export function byteOrderApplies(type) {
  const k = type?.kind;
  if (k === 'enum') return type.base !== 'BinaryValue';
  return k === 'number' || k === 'time' || k === 'float';
}

export function swapBytes(value, size) {
  let out = 0n;
  for (let i = 0; i < size / 8; i++) out = (out << 8n) | ((value >> BigInt(i * 8)) & 0xffn);
  return out;
}

export function invisibleMode(model, { download = false } = {}) {
  if (model?.preEts4) return 'Background';
  const o = model?.options?.DownloadInvisibleParameters;
  if (!download) return o === 'None' || o === 'Background' ? o : 'DefaultValue';
  const min = /^(\d+)/.exec(String(model?.minEtsVersion ?? ''));
  if (!min || Number(min[1]) < 5) return 'Background';
  if (o === 'None' || o === 'Background') return o;
  return model?.options === undefined ? 'Background' : 'DefaultValue';
}

export { reconstructModeOf, reconstructMode, applyParams } from './reconstruct-mode.js';

export const writeKey = (id) => String(id).split(/(\d+)/).map((x, i) => (i % 2 ? Number(x) : x));
export function writeOrder(x, y) {
  for (let i = 0; i < Math.min(x.length, y.length); i++) {
    if (x[i] === y[i]) continue;
    return x[i] < y[i] ? -1 : 1;
  }
  return x.length - y.length;
}

function writeBits(bytes, bitStart, size, value) {
  for (let i = 0; i < size; i++) {
    const bit = (value >> BigInt(size - 1 - i)) & 1n;
    const pos = bitStart + i;
    const byte = pos >> 3;
    if (byte >= bytes.length) return false;
    const mask = 0x80 >> (pos & 7);
    if (bit) bytes[byte] |= mask; else bytes[byte] &= ~mask;
  }
  return true;
}

const hexOf = (value, size) => value === null ? '' : value.toString(16).toUpperCase().padStart(Math.ceil(size / 4), '0');

export function segmentBase(s, { download = false } = {}) {
  const bytes = new Uint8Array(s.size).fill(download ? 0 : s.fill || 0);
  const data = base64Bytes(s.data);
  bytes.set(data.subarray(0, s.size));
  const mask = s.mask ? base64Bytes(s.mask) : null;
  if (download && mask) {
    const fillByte = s.fill || 0;
    for (let i = 0; i < Math.min(mask.length, data.length, s.size); i++) bytes[i] = (data[i] & mask[i]) | (fillByte & ~mask[i] & 0xff);
  }
  return { bytes, data, mask };
}

export function computeMemory(model, values, { charset: setting, project = null, download = false } = {}) {
  requireDeviceModel(model);
  const { charset, source: charsetSource } = effectiveCharset(model, { project, setting });
  const zeroTerminate = zeroTerminated(model);
  const littleEndian = model.options?.ParameterByteOrder === 'LittleEndian';
  const invisible = invisibleMode(model, { download });
  const active = activeParamRefs(model, values);
  const refsByPid = {};
  for (const p of Object.values(model.params)) (refsByPid[p.pid] ??= []).push(p);

  const segs = model.segments.map((s) => {
    const { bytes, data, mask } = segmentBase(s, { download });
    return {
      ...s,
      bytes,
      baseBytes: Math.min(data.length, s.size),
      ...(mask ? { mask, maskOpen: mask.subarray(0, s.size).reduce((n, b) => n + (b !== 0xff ? 1 : 0), 0) } : {}),
      owner: new Int32Array(s.size).fill(-1),
      bitsUsed: new Uint8Array(s.size),
      entries: [],
      conflicts: 0,
    };
  });
  const segById = Object.fromEntries(segs.map((s) => [s.id, s]));
  const noMemory = [];
  const unions = new Map();

  let order = 0;
  for (const [pid, mem] of Object.entries(model.memParams ?? {})) {
    const refs = refsByPid[pid] ?? [];
    const ref = refs.find((r) => active.has(r.id)) ?? refs[0];
    if (!ref) continue;
    const type = model.types[ref.type];
    const size = type?.size ?? 0;
    const entry = {
      pid, key: writeKey(pid), order: order++, ref: ref.id, name: ref.name, text: ref.text, type, size, bit: mem.bit,
      seg: mem.seg, prop: mem.prop, union: mem.union ?? null, unionDefault: !!mem.unionDefault,
      active: refs.some((r) => active.has(r.id)), raw: values[ref.id] ?? ref.value, def: ref.value ?? '',
      patchAlways: !!mem.patchAlways, written: false, conflict: false, truncated: false, replaced: false, invisible: null, hex: '', value: null,
    };
    if (mem.union) {
      if (!unions.has(mem.union)) unions.set(mem.union, []);
      unions.get(mem.union).push(entry);
    }
    const seg = segById[mem.seg];
    if (!seg) { noMemory.push(entry); continue; }
    seg.entries.push(entry);
  }

  for (const members of unions.values()) {
    const act = members.filter((m) => m.active);
    const chosen = act.length ? act : members.filter((m) => m.unionDefault);
    for (const m of chosen) m.write = true;
  }

  for (const seg of segs) {
    seg.entries.sort((a, b) => a.bit - b.bit || b.size - a.size);
    const indexOf = new Map(seg.entries.map((e, i) => [e, i]));
    const patched = (e) => e.patchAlways && !e.active;
    [...seg.entries].sort((a, b) => (patched(a) - patched(b)) || writeOrder(a.key, b.key)).forEach((e) => {
      const idx = indexOf.get(e);
      const shouldWrite = e.union ? !!e.write : true;
      if (shouldWrite && !e.active && !e.patchAlways) {
        e.invisible = { DefaultValue: 'default', None: 'none', Background: 'background' }[invisible];
        if (e.invisible === 'default' && String(e.raw) !== String(e.def)) { e.current = e.raw; e.raw = e.def; }
      }
      e.value = e.size ? encodeValue(e.type, e.raw, e.size, { charset, zeroTerminate }) : null;
      if (littleEndian && e.value !== null && e.size > 8 && e.size % 8 === 0 && e.bit % 8 === 0 && byteOrderApplies(e.type)) e.value = swapBytes(e.value, e.size);
      e.hex = hexOf(e.value, e.size);
      if (e.type?.kind === 'text' && e.size) {
        const fit = textFit(e.raw, Math.floor(e.size / 8), charset, { zeroTerminate });
        e.truncated = fit.overflow;
        e.replaced = fit.invalid !== null;
      }
      if (!shouldWrite || e.value === null || !e.size) return;
      if (e.invisible === 'none' || e.invisible === 'background') return;
      const vorher = patched(e) ? seg.bytes.slice() : null;
      for (let i = 0; i < e.size; i++) {
        const pos = e.bit + i;
        const byte = pos >> 3;
        if (byte >= seg.size) { e.conflict = 'außerhalb'; break; }
        const mask = 0x80 >> (pos & 7);
        if (seg.bitsUsed[byte] & mask) { e.conflict = 'überlappt'; break; }
      }
      if (e.conflict) seg.conflicts++;
      writeBits(seg.bytes, e.bit, e.size, e.value);
      if (vorher) {
        for (let i = 0; i < e.size; i++) {
          const pos = e.bit + i;
          const byte = pos >> 3;
          const m = 0x80 >> (pos & 7);
          if (byte < seg.size && (seg.bitsUsed[byte] & m)) seg.bytes[byte] = (seg.bytes[byte] & ~m) | (vorher[byte] & m);
        }
      }
      for (let i = 0; i < e.size; i++) {
        const pos = e.bit + i;
        const byte = pos >> 3;
        if (byte >= seg.size) break;
        seg.bitsUsed[byte] |= 0x80 >> (pos & 7);
        if (seg.owner[byte] < 0) seg.owner[byte] = idx;
      }
      e.written = true;
    });
    seg.usedBytes = seg.bitsUsed.reduce((n, b) => n + (b ? 1 : 0), 0);
    seg.textWarnings = seg.entries.filter((e) => e.written && (e.truncated || e.replaced)).length;
  }
  return { segments: segs, noMemory, activeCount: active.size, charset, charsetSource, invisible, byteOrder: littleEndian ? 'LittleEndian' : 'BigEndian' };
}

export function activeMemoryMask(model, values) {
  requireDeviceModel(model);
  const active = activeParamRefs(model, values);
  const activePids = new Set();
  for (const r of Object.values(model.params)) if (active.has(r.id)) activePids.add(r.pid);
  const typeOfPid = {};
  for (const p of Object.values(model.params)) typeOfPid[p.pid] ??= p.type;
  const masks = new Map(model.segments.map((s) => [s.id, new Uint8Array(s.size)]));
  for (const [pid, mem] of Object.entries(model.memParams ?? {})) {
    const mask = masks.get(mem.seg);
    const size = model.types[typeOfPid[pid]]?.size ?? 0;
    if (!mask || !size || !activePids.has(pid)) continue;
    for (let i = 0; i < size; i++) {
      const pos = mem.bit + i;
      if ((pos >> 3) < mask.length) mask[pos >> 3] |= 0x80 >> (pos & 7);
    }
  }
  return masks;
}

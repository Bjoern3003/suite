import { N_ } from './i18n.js';
import { restoreValues, initialValues, occurrences, comOccurrences, isAssignTarget, activeAssigns, isFixedRef } from './logic.js';
import { activeParamRefs } from './active-refs.js';
import { computeMemory, encodeValue, base64Bytes, byteOrderApplies, swapBytes, invisibleMode, segmentBase, writeKey, writeOrder } from './memory.js';
import { activationProposals, visibleNumbers, solveOptions, assignSwitches, candidateValues } from './branch-infer.js';
import { byteChar, DEFAULT_CHARSET, zeroTerminated } from './charset.js';
import { sameParamValue } from './knxproj-values.js';
import { checkValue } from './upgrade.js';
import { etsVersion, hex, isHsv } from './format.js';
import { derivePlan, runDerived } from './calc/plan.js';

export const OKXMEM_FORMAT = 'okxmem';
export const OKXMEM_VERSION = 2;
export const OKXMEM_SUFFIX = '.okxmem';
export const OKXMEM_ACCEPT = '.okxmem,application/json';
export const OKXMEM_MAX_BYTES = 4 * 1024 * 1024;
export const OKXMEM_MAX_FILE = 12 * 1024 * 1024;
const MAX_SEGMENTS = 64;
export const isOkxmemName = (name) => /\.okxmem$/i.test(String(name ?? ''));

export const OKXMEM_ERRORS = {
  notOkxmem: N_('Die Datei ist kein OpenKNX-Speicherabbild (.okxmem).'),
  corrupt: N_('Das OpenKNX-Speicherabbild ist beschädigt oder unvollständig.'),
  newer: N_('Das Speicherabbild hat ein neueres Format (Version {version}) – bitte die App aktualisieren.'),
  tooBig: N_('Das Speicherabbild ist zu groß.'),
};

export class OkxmemError extends Error {
  constructor(code, params = {}) {
    super(code);
    this.name = 'OkxmemError';
    this.code = code;
    this.params = params;
  }
}

export const manufacturerOf = (appId) => /^(M-[0-9A-Fa-f]{4})_/.exec(String(appId ?? ''))?.[1] ?? '';
export const appNumberOf = (appId) => {
  const m = /_A-([0-9A-Fa-f]{4})-/.exec(String(appId ?? ''));
  return m ? Number.parseInt(m[1], 16) : null;
};

export const bytesHex = (bytes) => Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
export function hexBytes(text) {
  const s = String(text ?? '');
  if (s.length % 2 || /[^0-9a-f]/i.test(s)) return null;
  const out = new Uint8Array(s.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(s.slice(i * 2, i * 2 + 2), 16);
  return out;
}

export function changedValues(model, values, defaults) {
  const out = {};
  for (const [k, v] of Object.entries(values ?? {})) {
    if (!sameParamValue(model?.types?.[model?.params?.[k]?.type], v, defaults?.[k])) out[k] = String(v);
  }
  return out;
}

export function buildOkxmem(model, values, { charset = DEFAULT_CHARSET, createdAt = new Date().toISOString() } = {}) {
  const mem = computeMemory(withPropertySegments(model), values, { charset });
  const memory = mem.segments.filter((s) => s.kind !== 'Property');
  const properties = mem.segments.filter((s) => s.kind === 'Property').map((s) => {
    const key = s.id.slice('prop:'.length);
    return { key, pid: Number(key.split('/')[1]), size: s.size, data: bytesHex(s.bytes) };
  });
  return {
    format: OKXMEM_FORMAT,
    formatVersion: properties.length ? 2 : 1,
    createdAt,
    app: { id: model.id, version: Number(model.version) },
    manufacturer: manufacturerOf(model.id),
    mask: model.mask ? String(model.mask) : null,
    segments: memory.map((s) => ({
      id: s.id, name: s.name ?? '', kind: s.kind ?? null, address: s.address ?? null, size: s.size, data: bytesHex(s.bytes), ranges: [[0, s.size]],
    })),
    ...(properties.length && { properties }),
  };
}

export const okxmemJson = (file) => `${JSON.stringify(file, null, 2)}\n`;

export function okxmemName(title, version) {
  const base = `${title || 'OpenKNX'} ${etsVersion(version)}`;
  return `${base.replace(/\p{Cc}+/gu, ' ').replace(/\s*[\\/:*?"<>|]+\s*/g, ' - ').replace(/\s+/g, ' ').trim()}${OKXMEM_SUFFIX}`;
}

const isObj = (x) => !!x && typeof x === 'object' && !Array.isArray(x);

export function parseOkxmem(obj) {
  if (!isObj(obj) || obj.format !== OKXMEM_FORMAT) throw new OkxmemError('notOkxmem');
  const v = obj.formatVersion;
  if (!Number.isInteger(v) || v < 1) throw new OkxmemError('corrupt');
  if (v > OKXMEM_VERSION) throw new OkxmemError('newer', { version: v });
  const app = obj.app;
  if (!isObj(app) || typeof app.id !== 'string' || !app.id || app.id.length > 200 || !Number.isFinite(Number(app.version))) throw new OkxmemError('corrupt');
  if (obj.mask != null && (typeof obj.mask !== 'string' || obj.mask.length > 40)) throw new OkxmemError('corrupt');
  if (obj.properties !== undefined && (!Array.isArray(obj.properties) || obj.properties.length > 256)) throw new OkxmemError('corrupt');
  const hasProps = Array.isArray(obj.properties) && obj.properties.length > 0;
  if (!Array.isArray(obj.segments) || (!obj.segments.length && !hasProps) || obj.segments.length > MAX_SEGMENTS) throw new OkxmemError('corrupt');
  const seen = new Set();
  let total = 0;
  const segments = obj.segments.map((s) => {
    if (!isObj(s) || typeof s.id !== 'string' || !s.id || s.id.length > 300 || seen.has(s.id) || !Number.isInteger(s.size) || s.size < 0
      || typeof s.data !== 'string' || s.data.length !== s.size * 2) throw new OkxmemError('corrupt');
    seen.add(s.id);
    total += s.size;
    if (total > OKXMEM_MAX_BYTES) throw new OkxmemError('tooBig');
    const bytes = hexBytes(s.data);
    if (!bytes) throw new OkxmemError('corrupt');
    let ranges = null;
    if (s.ranges !== undefined) {
      if (!Array.isArray(s.ranges) || !s.ranges.every((r) => Array.isArray(r) && r.length === 2 && Number.isInteger(r[0]) && Number.isInteger(r[1]) && r[0] >= 0 && r[0] <= r[1] && r[1] <= s.size)) throw new OkxmemError('corrupt');
      ranges = s.ranges.map(([a, b]) => [a, b]);
    }
    return {
      id: s.id, name: typeof s.name === 'string' ? s.name : '', kind: typeof s.kind === 'string' ? s.kind : null,
      address: Number.isInteger(s.address) ? s.address : null, size: s.size, data: s.data.toLowerCase(), ranges: ranges ?? [[0, s.size]], bytes,
    };
  });
  const seenProps = new Set();
  const properties = (obj.properties ?? []).map((q) => {
    if (!isObj(q) || typeof q.key !== 'string' || !PROPERTY_KEY_RE.test(q.key) || seenProps.has(q.key) || !Number.isInteger(q.size) || q.size < 0
      || typeof q.data !== 'string' || q.data.length !== q.size * 2) throw new OkxmemError('corrupt');
    seenProps.add(q.key);
    total += q.size;
    if (total > OKXMEM_MAX_BYTES) throw new OkxmemError('tooBig');
    const bytes = hexBytes(q.data);
    if (!bytes) throw new OkxmemError('corrupt');
    return { key: q.key, pid: Number(q.key.split('/')[1]), size: q.size, data: q.data.toLowerCase(), bytes };
  });
  return {
    format: OKXMEM_FORMAT,
    formatVersion: v,
    createdAt: typeof obj.createdAt === 'string' ? obj.createdAt : '',
    app: { id: app.id, version: Number(app.version) },
    manufacturer: typeof obj.manufacturer === 'string' && obj.manufacturer ? obj.manufacturer : manufacturerOf(app.id),
    mask: obj.mask ?? null,
    segments,
    properties,
  };
}

export function readOkxmem(bytes) {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  if (b.length > OKXMEM_MAX_FILE) throw new OkxmemError('tooBig');
  let text;
  try { text = new TextDecoder('utf-8', { fatal: true }).decode(b).replace(/^﻿/, ''); } catch { throw new OkxmemError('notOkxmem'); }
  let obj;
  try { obj = JSON.parse(text); } catch { throw new OkxmemError('notOkxmem'); }
  return parseOkxmem(obj);
}

export function okxmemMismatch(file, model) {
  if (file.app.id !== model?.id || file.app.version !== Number(model?.version)) {
    const same = manufacturerOf(file.app.id) === manufacturerOf(model?.id) && appNumberOf(file.app.id) !== null && appNumberOf(file.app.id) === appNumberOf(model?.id);
    if (!same) return 'app';
    return file.app.version === Number(model?.version) ? 'id' : 'version';
  }
  const known = new Map((model.segments ?? []).map((s) => [s.id, s]));
  let used = 0;
  for (const s of file.segments) {
    const m = known.get(s.id);
    if (!m) continue;
    if (m.size !== s.size) return 'layout';
    used++;
  }
  const usage = new Map(propertyUsage(model).map((u) => [u.key, u]));
  const keyOf = propertyKeyMapper(model);
  for (const q of file.properties ?? []) {
    const u = usage.get(keyOf(q.key));
    if (!u) continue;
    if (u.bytes !== q.size && keyOf.ambiguous(q.key)) continue;
    if (u.bytes !== q.size) return 'layout';
    used++;
  }
  return used ? null : 'layout';
}

function readBits(bytes, bit, size) {
  if (!size || ((bit + size - 1) >> 3) >= bytes.length) return null;
  let v = 0n;
  for (let i = 0; i < size; i++) {
    const pos = bit + i;
    v = (v << 1n) | BigInt((bytes[pos >> 3] >> (7 - (pos & 7))) & 1);
  }
  return v;
}

const bitsBytes = (v, n) => Array.from({ length: n }, (_, i) => Number((v >> BigInt((n - 1 - i) * 8)) & 0xffn));
const signedOf = (v, size, signed) => (signed && size && (v >> BigInt(size - 1)) & 1n ? v - (1n << BigInt(size)) : v);

function float32Text(f) {
  for (let p = 1; p <= 9; p++) {
    const s = Number(f.toPrecision(p));
    if (Math.fround(s) === f) return String(s);
  }
  return String(f);
}

function hsvToRgb(h, s, v) {
  const hh = (h / 255) * 6;
  const c = (s / 255) * v;
  const x = c * (1 - Math.abs((hh % 2) - 1));
  const [r, g, b] = hh < 1 ? [c, x, 0] : hh < 2 ? [x, c, 0] : hh < 3 ? [0, c, x] : hh < 4 ? [0, x, c] : hh < 5 ? [x, 0, c] : [c, 0, x];
  const m = v - c;
  return [r, g, b].map((y) => Math.max(0, Math.min(255, Math.round(y + m))));
}

const pad = (n, w) => String(n).padStart(w, '0');

export function decodeValue(type, bits, size, { charset = DEFAULT_CHARSET, current = '' } = {}) {
  switch (type?.kind) {
    case 'enum': {
      if (type.base === 'BinaryValue') {
        const hit = type.enums?.find((e) => {
          const b = base64Bytes(e.bin);
          if (size % 8) return (b.reduce((v, x) => (v << 8n) | BigInt(x), 0n) & ((1n << BigInt(size)) - 1n)) === bits;
          return bitsBytes(bits, size / 8).every((x, i) => x === (b[i] ?? 0));
        });
        return hit ? hit.v : null;
      }
      return String(signedOf(bits, size, !!type.signed));
    }
    case 'number': case 'checkbox':
      return String(signedOf(bits, size, !!type.signed));
    case 'time': {
      const n = Number(bits);
      switch (type.unit) {
        case 'PackedDaysHoursMinutesAndSeconds':
          return String(((n >> 5) & 7) * 86400 + (n & 31) * 3600 + ((n >> 8) & 255) * 60 + ((n >> 16) & 255));
        case 'PackedSecondsAndMilliseconds':
          return String(((n >> 8) & 63) * 1000 + ((((n >> 14) & 3) << 8) | (n & 255)));
        case 'PackedMinutesSecondsAndMilliseconds':
          return String(((n >> 16) & 255) * 60000 + ((n >> 8) & 63) * 1000 + ((((n >> 14) & 3) << 8) | (n & 255)));
        default:
          return String(signedOf(bits, size, !!type.signed));
      }
    }
    case 'float': {
      if (size === 16) {
        const n = Number(bits);
        const mant = (n & 0x7ff) - (n & 0x8000 ? 2048 : 0);
        return String(Number(((mant * 2 ** ((n >> 11) & 15)) / 100).toFixed(2)));
      }
      const dv = new DataView(new Uint8Array(bitsBytes(bits, size / 8)).buffer);
      return size === 64 ? String(dv.getFloat64(0)) : float32Text(dv.getFloat32(0));
    }
    case 'text': {
      const all = bitsBytes(bits, Math.floor(size / 8));
      const end = all.indexOf(0);
      const b = end < 0 ? all : all.slice(0, end);
      if (charset === 'utf-8') return new TextDecoder('utf-8').decode(Uint8Array.from(b));
      return b.map((x) => byteChar(x, charset)).join('');
    }
    case 'ip': {
      const b = bitsBytes(bits, size / 8);
      if (type.version === 'IPv6' || size === 128) return Array.from({ length: 8 }, (_, i) => hex(((b[i * 2] ?? 0) << 8) | (b[i * 2 + 1] ?? 0), 4)).join(':');
      return b.join('.');
    }
    case 'color': {
      const b = bitsBytes(bits, size / 8).slice(0, 3);
      if (isHsv(type.space)) b.splice(0, 3, ...hsvToRgb(b[0], b[1], b[2]));
      return b.map((x) => hex(x, 2)).join('');
    }
    case 'date': {
      const [d, m, y] = bitsBytes(bits, 3);
      const year = type.noYear ? (Number(String(current).split('-')[0]) || 2000) : (y >= 90 ? 1900 + y : 2000 + y);
      return `${pad(year, 4)}-${pad(m, 2)}-${pad(d, 2)}`;
    }
    default:
      return null;
  }
}

function deviceValueValid(type, v) {
  if (type?.kind === 'enum' && (v === null || v === undefined)) return false;
  if (type?.kind !== 'enum' && type?.kind !== 'number' && type?.kind !== 'checkbox') return true;
  return checkValue(type, v) === null;
}

const rawText = (v, bits, size) => (v === null || v === undefined ? `0x${bits.toString(16).toUpperCase().padStart(Math.ceil(size / 4), '0')}` : String(v));

export const propertyKey = (mem) => {
  if (!mem?.prop) return null;
  if (mem.objType === undefined) return `i${mem.prop}`;
  return mem.occurrence ? `t${mem.objType}.${mem.occurrence}/${mem.prop.split('/')[1]}` : `t${mem.prop}`;
};
export const PROPERTY_KEY_RE = /^(?:t\d{1,5}(?:\.\d{1,3})?|i\d{1,5})\/\d{1,3}$/;
export function propertyKeyMapper(model) {
  const keys = new Set(propertyUsage(model).map((u) => u.key));
  const others = (key) => {
    const m = /^t(\d+)\/(\d+)$/.exec(String(key ?? ''));
    return m ? [...keys].filter((k) => k.startsWith(`t${m[1]}.`) && k.endsWith(`/${m[2]}`)) : [];
  };
  const map = (key) => {
    if (keys.has(key)) return key;
    const hits = others(key);
    return hits.length === 1 ? hits[0] : key;
  };
  map.ambiguous = (key) => keys.has(key) && others(key).length > 0;
  return map;
}
export const propertySegId = (key) => `prop:${key}`;

export function withPropertySegments(model) {
  const props = Object.entries(model.memParams ?? {}).filter(([, m]) => m.prop && !m.seg);
  if (!props.length) return model;
  const typeOfPid = {};
  for (const p of Object.values(model.params ?? {})) typeOfPid[p.pid] ??= p.type;
  const sizes = new Map();
  const memParams = { ...model.memParams };
  for (const [pid, m] of props) {
    const id = propertySegId(propertyKey(m));
    const end = Math.ceil((m.bit + (model.types?.[typeOfPid[pid]]?.size ?? 0)) / 8);
    sizes.set(id, Math.max(sizes.get(id) ?? 0, end));
    memParams[pid] = { ...m, seg: id };
  }
  const segments = [...(model.segments ?? []), ...[...sizes].map(([id, size]) => ({ id, name: id, kind: 'Property', size, address: null, data: '' }))];
  return { ...model, memParams, segments };
}

export function propertyUsage(model) {
  const view = withPropertySegments(model);
  if (view === model) return [];
  const out = new Map();
  for (const m of Object.values(model.memParams ?? {})) {
    const key = propertyKey(m);
    if (!key || m.seg) continue;
    const [obj, pid] = m.prop.split('/');
    const seg = view.segments.find((s) => s.id === propertySegId(key));
    out.set(key, { key, ...(m.objType !== undefined ? { objType: m.objType, ...(m.occurrence ? { occurrence: m.occurrence } : {}) } : { objIndex: Number(obj) }), pid: Number(pid), bytes: seg?.size ?? 0 });
  }
  return [...out.values()];
}

export const validValue = (type, v) => v !== null && v !== undefined && deviceValueValid(type, v);

function blockBits(model, segBytes, mem, type, size) {
  const bytes = segBytes.get(mem.seg);
  let bits = bytes ? readBits(bytes, mem.bit, size) : null;
  if (bits === null) return null;
  if (model.options?.ParameterByteOrder === 'LittleEndian' && size > 8 && size % 8 === 0 && mem.bit % 8 === 0 && byteOrderApplies(type)) bits = swapBytes(bits, size);
  return bits;
}

export function storedValue(model0, blocks, ref, { charset = DEFAULT_CHARSET } = {}) {
  const model = withPropertySegments(model0);
  const p = model.params?.[ref];
  const mem = p ? model.memParams?.[p.pid] : null;
  const type = p ? model.types?.[p.type] : null;
  const size = type?.size ?? 0;
  if (!mem?.seg || !size) return null;
  const segBytes = new Map((blocks ?? []).map((b) => [b.id, b.bytes ?? hexBytes(b.data)]));
  const bits = blockBits(model, segBytes, mem, type, size);
  if (bits === null) return null;
  const v = decodeValue(type, bits, size, { charset });
  return validValue(type, v) ? String(v) : null;
}

export function presenceHints(model, blocks, { only = () => true, read = null, charset = DEFAULT_CHARSET } = {}) {
  const weak = invisibleMode(model, { download: true }) === 'None';
  const segBytes = new Map((blocks ?? []).map((b) => [b.id, b.bytes ?? hexBytes(b.data)]));
  const base = new Map();
  const baseOf = (seg) => {
    if (!base.has(seg)) { const sg = (model.segments ?? []).find((x) => x.id === seg); base.set(seg, sg ? segmentBase(sg, { download: true }).bytes : null); }
    return base.get(seg);
  };
  const typeOfPid = new Map();
  for (const p of Object.values(model.params ?? {})) if (!typeOfPid.has(p.pid)) typeOfPid.set(p.pid, p.type);
  const pids = new Set();
  for (const [pid, mem] of Object.entries(model.memParams ?? {})) {
    if (!mem.seg || mem.patchAlways || !only(pid)) continue;
    const type = model.types?.[typeOfPid.get(pid)];
    const size = type?.size ?? 0;
    const dev = segBytes.get(mem.seg);
    const bs = baseOf(mem.seg);
    if (!size || !dev || !bs) continue;
    const lo = mem.bit >> 3;
    const hi = ((mem.bit + size - 1) >> 3) + 1;
    const ranges = read?.get(mem.seg);
    if (ranges && !ranges.some(([a, b]) => a <= lo && hi <= b)) continue;
    const raw = readBits(dev, mem.bit, size);
    if (raw === null || raw === readBits(bs, mem.bit, size)) continue;
    const bits = blockBits(model, segBytes, mem, type, size);
    if (validValue(type, decodeValue(type, bits, size, { charset }))) pids.add(pid);
  }
  return { pids, weak };
}

function switchEvidence(model, { segBytes, bitsOf, sameBits, defaults, stored = {}, charset, refsByPid }) {
  const mode = invisibleMode(model, { download: true });
  const weak = mode === 'None';
  const base = new Map();
  for (const sg of model.segments ?? []) {
    base.set(sg.id, segmentBase(sg, { download: true }).bytes);
  }
  const unionWithDefault = new Set(Object.values(model.memParams ?? {}).filter((m) => m.union !== undefined && m.unionDefault).map((m) => m.union));
  const list = [];
  for (const [pid, mem] of Object.entries(model.memParams ?? {})) {
    const refs = refsByPid[pid];
    if (!refs?.length || !segBytes.get(mem.seg)) continue;
    const type = model.types[refs[0].type];
    const size = type?.size ?? 0;
    if (!size) continue;
    const bits = bitsOf(mem, type, size);
    if (bits === null) continue;
    const v = decodeValue(type, bits, size, { charset });
    const valid = validValue(type, v);
    const byDefault = mode === 'DefaultValue' && (mem.union === undefined || mem.unionDefault);
    const byBase = mode !== 'DefaultValue' || (mem.union !== undefined && !unionWithDefault.has(mem.union));
    const hint = !mem.patchAlways && valid && (byDefault
      ? !refs.some((r) => sameBits(type, bits, size, r.value) || sameBits(type, bits, size, defaults[r.id]))
      : byBase && readBits(base.get(mem.seg) ?? new Uint8Array(0), mem.bit, size) !== bits);
    let carriers = refs;
    let pinned = [];
    let conflict = false;
    if (valid && refs.some((r) => isFixedRef(model, r.id))) {
      const can = refs.filter((r) => !isFixedRef(model, r.id) || sameBits(type, bits, size, Object.hasOwn(stored, r.id) ? stored[r.id] : defaults[r.id]));
      if (can.length) {
        pinned = refs.filter((r) => isFixedRef(model, r.id)).map((r) => r.id);
        conflict = can.length < refs.length;
        carriers = can;
      }
    }
    list.push({ pid, mem, refs, carriers, pinned, conflict, type, size, bits, dec: valid ? v : null, end: mem.bit + size, valid, hint });
  }
  const groups = [];
  const bySeg = new Map();
  for (const c of list) (bySeg.get(c.mem.seg) ?? bySeg.set(c.mem.seg, []).get(c.mem.seg)).push(c);
  for (const l of bySeg.values()) {
    l.sort((x, y) => x.mem.bit - y.mem.bit);
    let cur = null;
    for (const c of l) {
      if (cur && c.mem.bit < cur.end) { cur.members.push(c); cur.end = Math.max(cur.end, c.end); } else { cur = { members: [c], end: c.end }; groups.push(cur); }
    }
  }
  const ev = new Map();
  for (const g of groups) {
    const strong = g.members.some((m) => m.hint);
    const fixedOnly = !strong && g.members.some((m) => m.conflict);
    if (!strong && !fixedOnly) continue;
    let cand = g.members.filter((m) => m.valid).map((m) => [m, 0]);
    if (mode !== 'DefaultValue' && g.members.length > 1) {
      const seg = g.members[0].mem.seg;
      const dev = segBytes.get(seg);
      const bs = base.get(seg);
      const lo = Math.min(...g.members.map((m) => m.mem.bit)) >> 3;
      const hi = (Math.max(...g.members.map((m) => m.end)) - 1) >> 3;
      const miss = (m) => { let n = 0; for (let b = lo; b <= hi; b++) if ((b < m.mem.bit >> 3 || b > (m.end - 1) >> 3) && dev[b] !== (bs?.[b] ?? 0)) n++; return n; };
      cand = cand.map(([m]) => [m, miss(m)]);
    }
    ev.set(g.members[0].pid, {
      weak: weak || fixedOnly, members: g.members.filter((m) => m.valid), chainRefs: cand.flatMap(([m, rank]) => m.carriers.map((r) => ({ ref: r.id, rank }))),
      idle: fixedOnly ? g.members.flatMap((m) => m.refs.map((r) => r.id)) : null,
    });
  }
  return ev;
}

const ASSIGN_RANK = 1000;

function inferSwitches(model, { res, seed, ev, linked, userSet, defaults, refsByPid, bitsOf, charset, sameBits, soft, derive, derived }) {
  const inject = {};
  const pinned = new Set();
  for (const g of ev.values()) for (const m of g.members) { for (const id of m.pinned) pinned.add(id); for (const r of m.refs) if (!m.pinned.includes(r.id)) inject[r.id] = m.dec; }
  const unpinned = (saved) => {
    let out = saved;
    for (const k in saved) {
      if (!pinned.has(k) || (Object.hasOwn(seed, k) && saved[k] === seed[k])) continue;
      if (out === saved) out = { ...saved };
      if (Object.hasOwn(seed, k)) out[k] = seed[k]; else delete out[k];
    }
    return out;
  };
  const stateOf = (saved) => {
    const hyp = { ...inject, ...unpinned(saved) };
    let values = restoreValues(model, hyp, { base: defaults });
    const out = derive ? derive(values) : null;
    if (out?.size) values = restoreValues(model, { ...hyp, ...Object.fromEntries(out) }, { base: defaults });
    return { values, act: activeParamRefs(model, values), vis: linked.size ? visibleNumbers(model, values) : null };
  };
  const comRefs = new Map();
  for (const c of Object.values(model.coms ?? {})) if (linked.has(c.number)) (comRefs.get(c.number) ?? comRefs.set(c.number, []).get(c.number)).push(c.id);
  const targets = [
    ...[...ev.entries()].map(([key, g]) => ({ key: `p:${key}`, weak: g.weak, idle: !!g.idle, chains: g.chainRefs.flatMap(({ ref, rank }) => occurrences(model, ref).map((chain) => ({ chain, rank: rank + (isAssignTarget(model, ref, chain) ? ASSIGN_RANK : 0) }))), on: (st) => g.members.some((m) => m.carriers.some((r) => st.act.has(r.id) && sameBits(m.type, m.bits, m.size, st.values[r.id]))) || (!!g.idle && !g.idle.some((id) => st.act.has(id))) })),
    ...[...comRefs.entries()].map(([n, refs]) => ({ key: `c:${n}`, chains: refs.flatMap((r) => comOccurrences(model, r).map((chain) => ({ chain, rank: 0 }))), on: (st) => st.vis.has(n) })),
  ];
  const explained = (st) => targets.reduce((n, t) => n + (t.on(st) ? 1 : 0), 0);
  const strongOn = (st) => targets.reduce((n, t) => n + (!t.weak && t.on(st) ? 1 : 0), 0);
  const st0 = stateOf({ ...res.saved });
  const ctx = {
    values: st0.values,
    assigns: activeAssigns(model, st0.values),
    soft,
    stored: (pid) => !!model.memParams?.[pid],
    imageValue: (pid) => {
      const mem = model.memParams[pid];
      const ref = refsByPid[pid][0];
      const type = model.types[ref.type];
      const bits = type?.size ? bitsOf(mem, type, type.size) : null;
      return bits === null ? null : decodeValue(type, bits, type.size, { charset, current: ctx.values[ref.id] });
    },
    locked: (ref) => userSet.has(ref) || !!derived?.has(ref),
  };
  const byKey = new Map(targets.map((t) => [t.key, t]));
  const score0 = explained(st0);

  const greedy = () => {
    let hyp = { ...res.saved };
    let st = st0;
    let score = score0;
    const set = {};
    ctx.values = st.values;
    const proposals = activationProposals(model, targets.map((t) => ({ key: t.key, chains: t.chains, active: t.on(st0) })), ctx).sort((a, b) => !!byKey.get(a.key).weak - !!byKey.get(b.key).weak);
    for (const pr of proposals) {
      const target = byKey.get(pr.key);
      if (target.on(st)) continue;
      const next = { ...hyp, ...pr.set, ...pr.image };
      const st2 = stateOf(next);
      if (!target.on(st2)) continue;
      const sc = explained(st2);
      if (sc <= score) continue;
      hyp = next;
      st = st2;
      score = sc;
      Object.assign(set, pr.set);
    }
    ctx.values = st0.values;
    return { set, score };
  };

  const joint = (list) => {
    ctx.values = st0.values;
    const groups = [];
    for (const t of list) {
      if (t.idle && t.on(st0)) continue;
      const options = solveOptions(model, t.chains, ctx);
      if (options?.length) groups.push({ key: t.key, options });
    }
    const { chosen, values, complete } = assignSwitches(groups);
    const set = {};
    for (const [, v] of values) {
      const cur = st0.values[v.ref];
      if (!v.allowed.includes(String(cur))) set[v.ref] = v.allowed[0];
    }
    const image = {};
    for (const o of chosen.values()) Object.assign(image, o.image);
    const st = stateOf({ ...res.saved, ...set, ...image });
    return { set, score: explained(st), strong: strongOn(st), complete: complete && groups.every((g) => byKey.get(g.key).on(st)) };
  };

  const strongTargets = targets.filter((t) => !t.weak);
  let best = joint(strongTargets);
  if (strongTargets.length < targets.length) {
    const all = joint(targets);
    if (all.strong >= best.strong && all.score > best.score) best = all;
  }
  if (!best.complete) { const g = greedy(); if (g.score > best.score) best = g; }
  if (best.score <= score0 || !Object.keys(best.set).length) return 0;
  const changed = Object.keys(best.set).filter((k) => !Object.hasOwn(seed, k) || seed[k] !== best.set[k]).length;
  Object.assign(seed, best.set);
  return changed;
}

export function decodeMemoryDetailed(model0, blocks, { defaults = initialValues(model0), charset = DEFAULT_CHARSET, rounds = 12, keep = null, skipOverlaps = false, infer = false, linked = null, start = null, onProgress = null, calc = null, overwritten = null } = {}) {
  const model = withPropertySegments(model0);
  const zeroTerminate = zeroTerminated(model);
  const sameBits = (type, bits, size, value) => {
    if (value === undefined) return false;
    try { return encodeValue(type, value, size, { charset, zeroTerminate }) === bits; } catch { return false; }
  };
  const segBytes = new Map((blocks ?? []).map((b) => [b.id, b.bytes ?? hexBytes(b.data)]));
  const littleEndian = model.options?.ParameterByteOrder === 'LittleEndian';
  const refsByPid = {};
  for (const p of Object.values(model.params)) (refsByPid[p.pid] ??= []).push(p);
  const lostMem = overwritten?.size ? new Set([...overwritten].map((p) => model.memParams?.[p]).filter(Boolean)) : null;
  const bitsOf = (mem, type, size) => {
    if (lostMem?.has(mem)) return null;
    const bytes = segBytes.get(mem.seg);
    let bits = bytes ? readBits(bytes, mem.bit, size) : null;
    if (bits === null) return null;
    if (littleEndian && size > 8 && size % 8 === 0 && mem.bit % 8 === 0 && byteOrderApplies(type)) bits = swapBytes(bits, size);
    return bits;
  };
  const sizeOfPid = (pid) => model.types[refsByPid[pid]?.[0]?.type]?.size ?? 0;
  let ordered = null;
  const shadowCache = new Map();
  const laterOverlaps = new Map();
  const shadowOf = (pid, only = null) => {
    if (!only && shadowCache.has(pid)) return shadowCache.get(pid);
    if (!ordered) {
      ordered = new Map();
      for (const [q, m] of Object.entries(model.memParams ?? {})) {
        const size = sizeOfPid(q);
        if (size && refsByPid[q]?.length) (ordered.get(m.seg) ?? ordered.set(m.seg, []).get(m.seg)).push({ pid: q, key: writeKey(q), bit: m.bit, size });
      }
      for (const l of ordered.values()) l.sort((a, b) => writeOrder(a.key, b.key));
    }
    const mem = model.memParams?.[pid];
    const size = sizeOfPid(pid);
    let later = laterOverlaps.get(pid);
    if (!later) {
      later = [];
      const list = ordered.get(mem?.seg) ?? [];
      const idx = list.findIndex((e) => e.pid === pid);
      if (idx >= 0) {
        for (let k = idx + 1; k < list.length; k++) {
          const q = list[k];
          if (!(q.bit >= mem.bit + size || q.bit + q.size <= mem.bit)) later.push(q);
        }
      }
      laterOverlaps.set(pid, later);
    }
    let out = null;
    for (const q of later) {
      if (only && !only.has(q.pid)) continue;
      out ??= Array(size).fill(false);
      for (let i = Math.max(q.bit, mem.bit); i < Math.min(q.bit + q.size, mem.bit + size); i++) out[i - mem.bit] = true;
    }
    if (!only) shadowCache.set(pid, out);
    return out;
  };
  const agreesVisible = (pid, mem, type, size, value, only = null) => {
    const sh = shadowOf(pid, only);
    const dev = segBytes.get(mem.seg) ? readBits(segBytes.get(mem.seg), mem.bit, size) : null;
    if (dev === null) return false;
    let enc;
    try { enc = encodeValue(type, value, size, { charset, zeroTerminate }); } catch { return false; }
    if (enc === null) return false;
    if (littleEndian && size > 8 && size % 8 === 0 && mem.bit % 8 === 0 && byteOrderApplies(type)) enc = swapBytes(enc, size);
    for (let i = 0; i < size; i++) {
      if (sh?.[i]) continue;
      const sh1 = BigInt(size - 1 - i);
      if (((enc >> sh1) & 1n) !== ((dev >> sh1) & 1n)) return false;
    }
    return true;
  };
  const softValues = (pid, ref, all, tests) => {
    if (!shadowOf(pid)) return [];
    const mem = model.memParams[pid];
    const type = model.types[model.params[ref]?.type];
    const size = type?.size ?? 0;
    if (!size) return [];
    return candidateValues(model, ref, tests).filter((v) => all(v) && validValue(type, v) && agreesVisible(pid, mem, type, size, v));
  };
  const seed = {};
  if (keep) for (const [k, v] of Object.entries(keep)) { const p = model.params[k]; if (p && !sameParamValue(model.types[p.type], v, defaults[k])) seed[k] = v; }
  const norm = (o) => JSON.stringify(Object.keys(o).sort().map((k) => [k, o[k]]));
  const derived = calc && model.calcs?.length ? derivePlan(model, { runnable: true }).derived : null;
  const derive = derived?.size ? (values) => runDerived(model, values, calc) : null;
  const withDerived = (saved) => {
    if (!derive) return saved;
    const out = derive(restoreValues(model, saved, { base: defaults }));
    if (!out.size) return saved;
    const next = { ...saved };
    for (const [ref, v] of out) {
      if (sameParamValue(model.types[model.params[ref]?.type], v, defaults[ref])) delete next[ref]; else next[ref] = v;
    }
    return next;
  };

  let roundNo = 0;
  const fixpoint = () => {
    let saved = { ...seed };
    let read = new Set();
    let refs = new Set();
    let ambiguous = new Set();
    const seen = new Map();
    let unstable = null;
    let converged = false;
    let used = 0;
    let candidates = 0;
    let invalid = [];
    let lost = new Set();
    for (let round = 0; round < rounds; round++) {
      used = round + 1;
      const values = restoreValues(model, saved, { base: defaults });
      const active = activeParamRefs(model, values);
      const cands = [];
      let storedActive = 0;
      lost = new Set();
      for (const [pid, mem] of Object.entries(model.memParams ?? {})) {
        const ref = (refsByPid[pid] ?? []).find((r) => active.has(r.id));
        if (!ref || !mem.seg) continue;
        const type = model.types[ref.type];
        const size = type?.size ?? 0;
        if (size) storedActive++;
        if (lostMem?.has(mem)) { if (size) lost.add(pid); continue; }
        if (!segBytes.get(mem.seg)) continue;
        if (size) cands.push({ pid, mem, ref, type, size, end: mem.bit + size });
      }
      const activePids = new Set(cands.map((c) => c.pid));
      candidates = storedActive;
      const amb = new Set();
      if (skipOverlaps) {
        const bySeg = new Map();
        for (const c of cands) (bySeg.get(c.mem.seg) ?? bySeg.set(c.mem.seg, []).get(c.mem.seg)).push(c);
        for (const list of bySeg.values()) {
          list.sort((x, y) => x.mem.bit - y.mem.bit);
          let holder = null;
          for (const c of list) {
            if (holder && c.mem.bit < holder.end) { amb.add(c.pid); amb.add(holder.pid); }
            if (!holder || c.end > holder.end) holder = c;
          }
        }
      }
      const decoded = {};
      const nextRead = new Set();
      const nextRefs = new Set();
      const unchanged = new Set();
      const bad = [];
      for (const { pid, mem, ref, type, size } of cands) {
        const bits = bitsOf(mem, type, size);
        if (bits === null) continue;
        if (amb.has(pid)) {
          const sh = shadowOf(pid, activePids);
          if (sh && (Object.hasOwn(seed, ref.id) || !sh.every(Boolean)) && validValue(type, values[ref.id]) && agreesVisible(pid, mem, type, size, values[ref.id], activePids)) { nextRead.add(pid); nextRefs.add(ref.id); unchanged.add(ref.id); continue; }
        }
        let v = decodeValue(type, bits, size, { charset, current: values[ref.id] });
        if (v === null && type?.kind !== 'enum') continue;
        if (amb.has(pid) && !validValue(type, v)) continue;
        const sameKeep = !!keep && sameBits(type, bits, size, keep[ref.id]);
        if (!sameKeep && !sameBits(type, bits, size, defaults[ref.id]) && !deviceValueValid(type, v)) { bad.push({ ref: ref.id, pid, raw: rawText(v, bits, size) }); continue; }
        nextRead.add(pid);
        nextRefs.add(ref.id);
        if (sameKeep) { unchanged.add(ref.id); continue; }
        if (sameBits(type, bits, size, defaults[ref.id])) v = defaults[ref.id];
        if (!sameParamValue(type, v, defaults[ref.id])) decoded[ref.id] = v;
      }
      let next = { ...decoded };
      for (const [k, v] of Object.entries(seed)) if (!nextRefs.has(k) || unchanged.has(k)) next[k] = v;
      next = withDerived(next);
      const key = norm(next);
      const same = key === norm(saved);
      saved = next;
      read = nextRead;
      refs = nextRefs;
      ambiguous = new Set([...amb].filter((pid) => !nextRead.has(pid)));
      invalid = bad;
      onProgress?.({ kind: 'round', round: ++roundNo, read: nextRead.size, candidates, changed: !same });
      if (same) { converged = true; break; }
      if (seen.has(key)) {
        const cycle = [...seen].slice([...seen.keys()].indexOf(key));
        const [, pick] = cycle.reduce((a, b) => (b[0] < a[0] ? b : a));
        ({ saved, read, refs, ambiguous, candidates, invalid, lost } = pick);
        unstable = 'cycle';
        converged = true;
        break;
      }
      seen.set(key, { saved, read, refs, ambiguous, candidates, invalid, lost });
    }
    if (!converged) unstable = 'rounds';
    return { saved, read, refs, ambiguous, unstable, candidates, invalid, overwritten: lost, rounds: used };
  };

  let res = fixpoint();
  let inferred = 0;
  if (infer) {
    const userSet = new Set(Object.keys(seed).filter((k) => !(start && Object.hasOwn(start, k) && sameParamValue(model.types[model.params[k]?.type], seed[k], start[k]))));
    const ev = switchEvidence(model, { segBytes, bitsOf, sameBits, defaults, stored: seed, charset, refsByPid });
    const links = new Set(linked ?? []);
    for (let pass = 0; pass < 8 && (ev.size || links.size); pass++) {
      const added = inferSwitches(model, { res, seed, ev, linked: links, userSet, defaults, refsByPid, bitsOf, charset, sameBits, soft: softValues, derive, derived });
      if (!added) break;
      inferred += added;
      onProgress?.({ kind: 'infer', pass: pass + 1, switches: added });
      const again = fixpoint();
      res = { ...again, unstable: again.unstable ?? res.unstable };
    }
  }
  return { ...res, rounds: roundNo, inferred };
}

export function decodeMemory(model, blocks, opts) {
  return decodeMemoryDetailed(model, blocks, opts).saved;
}

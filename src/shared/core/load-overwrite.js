import { base64Bytes } from './memory.js';
import { lcConfigAppCode, lcConfigAppScratch, LC_APP_MARKS, LC_APP_CODE_ADDRESS } from './lc-config-app.js';
import { propertyKey, propertySegId } from './memory-export.js';
import { staticLoadSteps, loadWriteTokens, lastWriter, systemBObjectIndex, SYSTEM_B_OBJECT_INDEX } from './load-writes.js';

export const OVERWRITE_CODES = ['gruppenobjekttabelle', 'adresstabelle', 'assoziationstabelle', 'konfigurationsanwendung', 'nichtGeladen', 'ohneLadeschritt', 'festeVorgabe'];

export const MAPPED_MAX = Object.freeze({ address: 252, association: 255 });
export const MAPPED_HEAD = Object.freeze({ address: 3, association: 1 });
export const mappedTableSize = (kind, n) => MAPPED_HEAD[kind] + 2 * n;

export const mappedFamily = (mask) => (mask <= 0x0013 ? 'bcu1' : mask <= 0x0025 ? 'bcu2' : 'bim');
export const comObjectLayout = (family) => (family === 'bim' ? { head: 3, size: 4 } : { head: 2, size: 3 });
export function comObjectTableSize(family, count) { const { head, size } = comObjectLayout(family); return head + size * count; }

export const keepsParamBits = (bits) => !!bits && bits !== 0xff;
export const overlayParamBits = (table, param, bits) => (keepsParamBits(bits) ? (table & ~bits & 0xff) | (param & bits) : table);

export function comObjectTemplate(template, family) {
  if (!template?.length) return null;
  const { head, size } = comObjectLayout(family);
  const count = template[0];
  return count > 0 && template.length >= head + size * count ? { head, size, count } : null;
}

export function groupObjectTop(model, groupObjects) {
  let top = 0;
  for (const c of Object.values(model?.coms ?? {})) if (c.toid === undefined && Number.isInteger(c.number) && c.number > top) top = c.number;
  for (const o of groupObjects ?? []) if (Number.isInteger(o.number) && o.number > top) top = o.number;
  return top;
}

export function comObjectTableExtent(model, mask, { count = null } = {}) {
  const co = model?.tables?.comObject;
  const seg = co?.seg ? (model.segments ?? []).find((s) => s.id === co.seg) : null;
  if (!Number.isInteger(seg?.address)) return null;
  const family = mappedFamily(mask);
  const base = seg.address + (co.offset ?? 0);
  if (Number.isInteger(count)) return { base, size: comObjectTableSize(family, count) };
  const tpl = seg.data ? comObjectTemplate(base64Bytes(seg.data).subarray(co.offset ?? 0), family) : null;
  if (tpl) return { base, size: tpl.head + tpl.size * tpl.count };
  const coms = Object.values(model.coms ?? {});
  if (!coms.length) return null;
  return { base, size: comObjectTableSize(family, groupObjectTop(model, coms) + 1) };
}

function tableLimits(model, bases) {
  const segs = (model.segments ?? []).filter((s) => Number.isInteger(s.address));
  return (base) => {
    let end = Infinity;
    for (const b of bases) if (Number.isInteger(b) && b > base && b < end) end = b;
    const seg = segs.find((s) => base >= s.address && base < s.address + (s.size ?? 0));
    return seg ? Math.min(end, seg.address + seg.size) : end;
  };
}

function deviceByte(model, device, addr) {
  if (!device) return null;
  for (const s of model.segments ?? []) {
    if (!Number.isInteger(s.address) || addr < s.address || addr >= s.address + (s.size ?? 0)) continue;
    const bytes = device.blocks.get(s.id);
    if (!bytes) continue;
    const off = addr - s.address;
    const ranges = device.ranges?.get(s.id);
    if (ranges && !ranges.some(([a, b]) => off >= a && off < b)) continue;
    if (off < bytes.length) return bytes[off];
  }
  return null;
}

export function overwrittenAreas(model, plan, { counts = null, device = null } = {}) {
  if (!plan?.ok || plan.style !== 'mapped') return [];
  const out = [];
  if (plan.coupler) {
    const code = lcConfigAppCode(plan.mask);
    if (!code) return out;
    const bytes = new Map();
    for (const x of [...LC_APP_MARKS, ...lcConfigAppScratch(plan.mask), { address: LC_APP_CODE_ADDRESS, data: code }]) x.data.forEach((b, i) => bytes.set(x.address + i, b));
    for (const x of [...LC_APP_MARKS, ...lcConfigAppScratch(plan.mask)]) out.push({ from: x.address, to: x.address + x.data.length, code: 'konfigurationsanwendung', bytes });
    out.push({ from: LC_APP_CODE_ADDRESS, to: LC_APP_CODE_ADDRESS + code.length, code: 'konfigurationsanwendung', bytes });
    return out;
  }
  const a = plan.tables?.address;
  const s = plan.tables?.association;
  const go0 = comObjectTableExtent(model, plan.mask);
  const limit = tableLimits(model, [a?.base, s?.base, go0?.base]);
  const fromDevice = (kind, t) => {
    if (Number.isInteger(counts?.[kind])) return counts[kind];
    const b = deviceByte(model, device, t.base);
    return b === null ? null : kind === 'address' ? b - 1 : b;
  };
  const table = (kind, t, code) => {
    if (!t) return;
    const end = limit(t.base);
    const cap = t.max > 0 ? t.max : MAPPED_MAX[kind];
    const n = fromDevice(kind, t);
    const ok = (k) => Number.isInteger(k) && k >= 0 && k <= cap && t.base + mappedTableSize(kind, k) <= end;
    const to = ok(n) ? t.base + mappedTableSize(kind, n) : t.max > 0 ? Math.min(end, t.base + mappedTableSize(kind, t.max)) : Number.isFinite(end) ? end : t.base + MAPPED_HEAD[kind];
    out.push({ from: t.base, to, code });
  };
  table('address', a, 'adresstabelle');
  table('association', s, 'assoziationstabelle');
  if (go0) {
    const family = mappedFamily(plan.mask);
    let c = Number.isInteger(counts?.groupObject) ? counts.groupObject : deviceByte(model, device, go0.base);
    if (!(Number.isInteger(c) && c >= 1 && comObjectTableSize(family, c) <= go0.size)) c = null;
    const go = c === null ? go0 : comObjectTableExtent(model, plan.mask, { count: c });
    out.push({ from: go.base, to: go.base + go.size, code: 'gruppenobjekttabelle', masked: true });
  }
  return out;
}

export function overwrittenParams(model, plan, { hasAp2 = null, counts = null, device = null, steps = null } = {}) {
  const out = new Map();
  if (!plan?.ok) return out;
  const segs = new Map((model.segments ?? []).map((s) => [s.id, s]));
  const sizeOf = {};
  for (const p of Object.values(model.params ?? {})) sizeOf[p.pid] ??= model.types?.[p.type]?.size ?? 0;
  if (plan.style === 'mapped') tableLost(model, plan, { segs, sizeOf, counts, device }, out);
  const st = Array.isArray(steps) ? { steps, incomplete: false } : staticLoadSteps(model, { mask: plan.mask, hasAp2 });
  if (st && !st.incomplete) procedureLost(model, plan, loadWriteTokens(st.steps), { segs, sizeOf, device }, out);
  return out;
}

function tableLost(model, plan, { segs, sizeOf, counts, device }, out) {
  const areas = overwrittenAreas(model, plan, { counts, device });
  if (!areas.length) return;
  const hits = [];
  for (const [pid, mem] of Object.entries(model.memParams ?? {})) {
    const seg = mem.seg ? segs.get(mem.seg) : null;
    const size = sizeOf[pid];
    if (!Number.isInteger(seg?.address) || !size) continue;
    const from = seg.address + (mem.bit >> 3);
    const to = seg.address + ((mem.bit + size - 1) >> 3) + 1;
    const list = areas.filter((x) => x.from < to && x.to > from);
    if (list.length) hits.push({ pid, mem, seg, size, from, to, list });
  }
  if (!hits.length) return;
  const unionOf = new Map();
  const union = (seg) => {
    let u = unionOf.get(seg.id);
    if (u) return u;
    u = new Uint8Array(seg.size ?? 0);
    for (const [pid, mem] of Object.entries(model.memParams ?? {})) {
      if (mem.seg !== seg.id) continue;
      const size = sizeOf[pid];
      for (let i = 0; i < size; i++) { const pos = mem.bit + i; if ((pos >> 3) < u.length) u[pos >> 3] |= 0x80 >> (pos & 7); }
    }
    unionOf.set(seg.id, u);
    return u;
  };
  const lostAt = (x, h, a) => {
    if (x.masked) return !keepsParamBits(union(h.seg)[a - h.seg.address]);
    if (x.bytes && device) { const b = deviceByte(model, device, a); return b === null || b === x.bytes.get(a); }
    return true;
  };
  for (const h of hits) {
    for (const x of h.list) {
      let lost = -1;
      for (let a = Math.max(h.from, x.from); a < Math.min(h.to, x.to) && lost < 0; a++) if (lostAt(x, h, a)) lost = a;
      if (lost >= 0) { out.set(h.pid, { code: x.code, adresse: lost }); break; }
    }
  }
}

const SYSTEM_B_INDICES = new Set(Object.values(SYSTEM_B_OBJECT_INDEX));

function paramOctets(bit, size) {
  const out = [];
  for (let i = 0; i < size; i++) {
    const pos = (bit + i) >> 3;
    if (out.at(-1)?.pos !== pos) out.push({ pos, mask: 0 });
    out.at(-1).mask |= 0x80 >> ((bit + i) & 7);
  }
  return out;
}

const propRange = (x) => ({ ...x, from: 0, to: x.data?.fest ? Math.max(0, ...x.data.fest.map((h) => String(h).length >> 1)) : Infinity });

function procedureLost(model, plan, tokens, { segs, sizeOf, device }, out) {
  const mem = tokens.filter((x) => x.k === 'mem' && x.space === 'Standard');
  const rel = new Map();
  const prop = new Map();
  const loads = new Set();
  let unclearLoad = false;
  let unclearRel = false;
  for (const x of tokens) {
    if (x.k === 'load' || x.k === 'rel') {
      const idx = systemBObjectIndex(x.obj);
      if (idx === null) { if (x.k === 'load') unclearLoad = true; else unclearRel = true; continue; }
      if (x.k === 'load') loads.add(idx);
      else (rel.get(idx) ?? rel.set(idx, []).get(idx)).push(x);
    } else if (x.k === 'prop') (prop.get(x.key) ?? prop.set(x.key, []).get(x.key)).push(propRange(x));
  }
  for (const [pid, m] of Object.entries(model.memParams ?? {})) {
    const size = sizeOf[pid];
    if (out.has(pid) || !size) continue;
    let writers;
    let base = 0;
    let where;
    let dev;
    if (m.seg) {
      const seg = segs.get(m.seg);
      if (plan.style === 'mapped' && Number.isInteger(seg?.address)) {
        writers = mem; base = seg.address; where = (pos) => ({ adresse: pos });
        dev = (pos) => deviceByte(model, device, pos);
      } else if (plan.style === 'objects' && seg?.kind === 'RelativeSegment' && Number.isInteger(seg.lsm)) {
        const fixedIdx = SYSTEM_B_INDICES.has(seg.lsm);
        if (!loads.has(seg.lsm)) { if (fixedIdx || !unclearLoad) out.set(pid, { code: 'nichtGeladen', objekt: seg.lsm }); continue; }
        if (unclearRel && !fixedIdx) continue;
        writers = rel.get(seg.lsm) ?? []; base = seg.offset ?? 0; where = () => ({ objekt: seg.lsm });
        dev = (pos) => device?.blocks.get(seg.id)?.[pos - base] ?? null;
      } else continue;
    } else if (m.prop) {
      const key = propertyKey(m);
      writers = prop.get(key);
      if (!writers) continue;
      where = () => ({ eigenschaft: key });
      dev = (pos) => device?.blocks.get(propertySegId(key))?.[pos] ?? null;
    } else continue;
    let lost = null;
    const fixed = [];
    for (const x of paramOctets(m.bit ?? 0, size)) {
      const pos = base + x.pos;
      const w = lastWriter(writers, pos);
      if (w === null && m.prop) continue;
      if (w === null) { lost = { code: 'ohneLadeschritt', ...where(pos) }; break; }
      if (w !== 'lesbar') fixed.push({ pos, mask: x.mask, fest: w.fest });
    }
    if (!lost && fixed.length) {
      const variants = Math.max(...fixed.map((x) => x.fest.length));
      const matches = (v) => fixed.every((x) => { const f = x.fest[Math.min(v, x.fest.length - 1)]; const b = dev(x.pos); return f === null || b === null || ((b ^ f) & x.mask) === 0; });
      if (!device || Array.from({ length: variants }, (_, v) => v).some(matches)) lost = { code: 'festeVorgabe', ...where(fixed[0].pos) };
    }
    if (lost) out.set(pid, lost);
  }
}

export function deviceOfImage(image, blocks) {
  const ranges = new Map((image?.segments ?? []).map((s) => [s.id, Array.isArray(s.ranges) ? s.ranges : null]));
  return { blocks: new Map((blocks ?? []).map((b) => [b.id, b.bytes])), ranges };
}

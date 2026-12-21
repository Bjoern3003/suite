import { memoryPlan, readStyle } from '../../shared/core/reconstruct-memory.js';
import { visibleComs } from '../../shared/core/upgrade.js';
import { effectiveCom, comRef } from '../../shared/core/com-settings.js';
import { objectSizeBits } from '../../shared/core/dpt.js';
import { maskLocksReadOnInit } from '../../shared/core/knxprod.js';
import { initialValues } from '../../shared/core/logic.js';
import { base64Bytes } from '../../shared/core/memory.js';
import { mappedFamily, comObjectTemplate, groupObjectTop, MAPPED_MAX } from '../../shared/core/load-overwrite.js';
import { gaIndex } from './reconstruct-groups.js';
import { usesDynamicTables, dynamicCaps, dynamicLayout, DTM_MASKS_BCU1, DTM_MASKS_BCU2 } from './dynamic-tables.js';

export class TableBuildError extends Error {
  constructor(code, params = {}) { super(code); this.name = 'TableBuildError'; this.code = code; this.params = params; }
}
const fail = (code, params) => { throw new TableBuildError(code, params); };

const SUPPORTED = new Set([0x0010, 0x0011, 0x0012, 0x0013, 0x0020, 0x0021, 0x0025, 0x0700, 0x0701, 0x0705, 0x2705, 0x5705, 0x07b0, 0x17b0, 0x27b0, 0x57b0]);
const NO_ASSOCIATION_OK = DTM_MASKS_BCU2;
const hex4 = (mask) => Number(mask).toString(16).toUpperCase().padStart(4, '0');

export const tableStyle = (mask) => (SUPPORTED.has(mask) ? readStyle(mask) : null);

const SLOT_MASKS = new Set([0x0010, 0x0011, 0x0012, 0x0013, 0x0020, 0x0021, 0x0025]);
export const layoutOf = (mask) => (SLOT_MASKS.has(mask) ? 'slots' : 'sorted');

const u16 = (n) => [(n >> 8) & 0xff, n & 0xff];
const isGa = (g) => Number.isInteger(g) && g >= 1 && g <= 0xfffe;
const IA_RE = /^(\d{1,2})\.(\d{1,2})\.(\d{1,3})$/;

export function iaNumber(address) {
  if (Number.isInteger(address)) return address >= 0 && address <= 0xffff ? address : null;
  const m = IA_RE.exec(String(address ?? ''));
  if (!m) return null;
  const [a, l, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  return a <= 15 && l <= 15 && d <= 255 ? (a << 12) | (l << 8) | d : null;
}

export function normalizeLinks(links) {
  const byAsap = new Map();
  for (const l of links ?? []) {
    if (!Number.isInteger(l.asap) || l.asap < 0 || l.asap > 0xffff) fail('asapRange', { asap: l.asap, min: 0, max: 0xffff });
    const gas = [...new Set(l.gas ?? [])];
    for (const g of gas) if (!isGa(g)) fail('gaRange', { ga: g });
    if (!gas.length) continue;
    if (byAsap.has(l.asap)) fail('duplicateAsap', { asap: l.asap });
    const send = l.send === undefined ? gas[0] : l.send;
    if (send !== null && !gas.includes(send)) fail('gaUnknown', { com: l.com ?? null, ga: send });
    byAsap.set(l.asap, { asap: l.asap, send, gas: send === null ? gas : [send, ...gas.filter((g) => g !== send)] });
  }
  return [...byAsap.values()].sort((a, b) => a.asap - b.asap);
}

export function assignTsaps(links) {
  const gas = [...new Set(normalizeLinks(links).flatMap((l) => l.gas))].sort((a, b) => a - b);
  return { gas, tsapOf: new Map(gas.map((g, i) => [g, i + 1])) };
}

const MAPPED_MAX_GA = MAPPED_MAX.address;
const limit = (hard, max) => (Number.isInteger(max) && max > 0 ? Math.min(hard, max) : hard);

export function buildAddressTable(gas, { style, ia = null, max = 0 } = {}) {
  const sorted = [...new Set(gas ?? [])].sort((a, b) => a - b);
  for (const g of sorted) if (!isGa(g)) fail('gaRange', { ga: g });
  const cap = limit(style === 'mapped' ? MAPPED_MAX_GA : 0xffff, max);
  if (sorted.length > cap) fail('tableOverflow', { table: 'address', count: sorted.length, max: cap });
  if (style === 'mapped') {
    const own = iaNumber(ia);
    if (own === null) fail('noIndividualAddress');
    return Uint8Array.from([sorted.length + 1, ...u16(own), ...sorted.flatMap(u16)]);
  }
  return Uint8Array.from([...u16(sorted.length), ...sorted.flatMap(u16)]);
}

export function buildAssociationTable(links, tsapOf, { style, format = 1, layout = 'slots', max = 0, asapCount = 0 } = {}) {
  const list = normalizeLinks(links);
  const tsap = (g) => tsapOf.get(g);
  if (style === 'mapped') {
    const entries = [];
    if (layout === 'sorted') {
      for (const l of list) {
        if (l.asap > 255) fail('asapRange', { asap: l.asap, min: 0, max: 255 });
        if (l.send === null) entries.push([0xfe, l.asap]);
        for (const g of l.gas) entries.push([tsap(g), l.asap]);
      }
    } else if (list.length || asapCount > 0) {
      const bySender = new Map(list.map((l) => [l.asap, l.send === null ? 0xfe : tsap(l.send)]));
      const places = Math.max(Number.isInteger(asapCount) ? asapCount : 0, list.length ? list[list.length - 1].asap + 1 : 0);
      if (places > 255) fail('asapRange', { asap: places - 1, min: 0, max: 254 });
      for (let i = 0; i < places; i++) entries.push([bySender.get(i) ?? 0xfe, i]);
      const lastSender = (t) => { let last = -1; for (const [i, tt] of bySender) if (tt === t && i > last) last = i; return last; };
      const filled = new Set();
      const behind = [];
      for (const l of list) {
        for (const g of l.gas) {
          if (g === l.send) continue;
          const t = tsap(g);
          const from = lastSender(t) + 1;
          let k = -1;
          for (let i = from; i < places; i++) if (i !== l.asap && (bySender.get(i) ?? 0xfe) === 0xfe && !filled.has(i)) { k = i; break; }
          if (k < 0) { behind.push([t, l.asap]); continue; }
          entries[k] = [t, l.asap];
          filled.add(k);
        }
      }
      entries.push(...behind);
    }
    const cap = limit(MAPPED_MAX.association, max);
    if (entries.length > cap) fail('tableOverflow', { table: 'association', count: entries.length, max: cap });
    return Uint8Array.from([entries.length, ...entries.flat()]);
  }
  const entries = [];
  const more = [];
  for (const l of list) {
    if (l.asap < 1) fail('asapRange', { asap: l.asap, min: 1, max: 0xffff });
    l.gas.forEach((g, i) => (i === 0 ? entries : more).push([tsap(g), l.asap]));
  }
  more.sort((x, y) => x[1] - y[1] || x[0] - y[0]);
  entries.push(...more);
  const cap = limit(0xffff, max);
  if (entries.length > cap) fail('tableOverflow', { table: 'association', count: entries.length, max: cap });
  if (format === 0) {
    for (const [t, a] of entries) { if (t > 255) fail('format0Range', { tsap: t }); if (a > 255) fail('format0Range', { asap: a }); }
    return Uint8Array.from([...u16(entries.length), ...entries.flat()]);
  }
  return Uint8Array.from([...u16(entries.length), ...entries.flatMap(([t, a]) => [...u16(t), ...u16(a)])]);
}

const FLAG_BITS = { u: 15, t: 14, i: 13, w: 12, r: 11, c: 10 };
const PRIORITY_CODE = { Low: 3, High: 1, Alert: 2 };
const PRIORITY_NAME = { 3: 'Low', 1: 'High', 2: 'Alert', 0: 'System' };
const SMALL_OCTETS = { 1: 7, 2: 8, 3: 9, 4: 10, 5: 15, 6: 11, 7: 16, 8: 12, 9: 17, 10: 13, 11: 18, 12: 19, 13: 20, 14: 14 };

export function valueFieldType(bits) {
  if (!Number.isInteger(bits) || bits < 1) return null;
  if (bits < 8) return bits - 1;
  if (bits % 8) return null;
  const n = bits / 8;
  if (SMALL_OCTETS[n] !== undefined) return SMALL_OCTETS[n];
  if (n >= 15 && n <= 248) return 21 + (n - 15);
  return n === 252 ? 255 : null;
}
export function typeBits(type) {
  if (!Number.isInteger(type) || type < 0 || type > 255) return null;
  if (type <= 6) return type + 1;
  const small = Object.entries(SMALL_OCTETS).find(([, t]) => t === type);
  if (small) return Number(small[0]) * 8;
  if (type >= 21 && type <= 254) return (15 + type - 21) * 8;
  return type === 255 ? 252 * 8 : null;
}

export function buildGroupObjectTable(objects, { initFlag = true, max = 0, count = 0 } = {}) {
  const byNumber = new Map();
  for (const o of objects ?? []) {
    if (!Number.isInteger(o.number) || o.number < 1 || o.number > 0xffff) fail('asapRange', { asap: o.number, min: 1, max: 0xffff });
    if (byNumber.has(o.number)) fail('duplicateAsap', { asap: o.number });
    byNumber.set(o.number, o);
  }
  const top = Math.max(byNumber.size ? Math.max(...byNumber.keys()) : 0, Number.isInteger(count) && count > 0 ? count : 0);
  if (top > 0xffff) fail('asapRange', { asap: top, min: 1, max: 0xffff });
  const cap = limit(0xffff, max);
  if (top > cap) fail('tableOverflow', { table: 'groupObject', count: top, max: cap });
  const out = [...u16(top)];
  for (let n = 1; n <= top; n++) {
    const o = byNumber.get(n);
    if (!o) { out.push(0, 0); continue; }
    const type = valueFieldType(objectSizeBits(o.size));
    if (type === null) fail('groupObjectSize', { number: n, size: o.size ?? '' });
    const prio = PRIORITY_CODE[o.priority || 'Low'];
    if (prio === undefined) fail('groupObjectPriority', { number: n, priority: o.priority });
    let word = (prio << 8) | type;
    for (const [k, bit] of Object.entries(FLAG_BITS)) if (o.flags?.[k] && (k !== 'i' || initFlag)) word |= 1 << bit;
    out.push(...u16(word));
  }
  return Uint8Array.from(out);
}

export function decodeGroupObjectTable(bytes) {
  const b = bytes ?? new Uint8Array(0);
  const n = b.length >= 2 ? (b[0] << 8) | b[1] : 0;
  const out = [];
  for (let i = 1; i <= n && 2 * i + 1 < b.length; i++) {
    const w = (b[2 * i] << 8) | b[2 * i + 1];
    out.push({
      number: i, flags: Object.fromEntries(Object.entries(FLAG_BITS).map(([k, bit]) => [k, !!(w & (1 << bit))])),
      priority: PRIORITY_NAME[(w >> 8) & 3], type: w & 0xff, bits: typeBits(w & 0xff),
    });
  }
  return out;
}

const MAPPED_FAMILY = mappedFamily;
const MAX_VALUE_TYPE = 14;

export function buildComObjectTable(objects, { mask, linked = new Set(), count = 0, max = 0, template = null, definitions = null } = {}) {
  if (tableStyle(mask) !== 'mapped') fail('unsupportedMask', { mask: hex4(mask) });
  const family = MAPPED_FAMILY(mask);
  const byNumber = new Map();
  for (const o of objects ?? []) {
    if (!Number.isInteger(o.number) || o.number < 0 || o.number > 0xfe) fail('asapRange', { asap: o.number, min: 0, max: 0xfe });
    if (byNumber.has(o.number)) fail('duplicateAsap', { asap: o.number });
    byNumber.set(o.number, o);
  }
  const top = Math.max(byNumber.size ? Math.max(...byNumber.keys()) : 0, Number.isInteger(count) && count > 0 ? count : 0);
  const cap = limit(0xfe, max);
  if (top > cap) fail('tableOverflow', { table: 'groupObject', count: top, max: cap });
  const tpl = comObjectTemplate(template, family);
  if (tpl) {
    const visibleTop = byNumber.size ? Math.max(...byNumber.keys()) : 0;
    const checked = family === 'bim' ? visibleTop : top;
    if (checked >= tpl.count) fail('tableOverflow', { table: 'groupObject', count: checked + 1, max: tpl.count });
    const out = Uint8Array.from(template.subarray(0, tpl.head + tpl.size * tpl.count));
    for (let n = 0; n < tpl.count; n++) {
      const at = tpl.head + tpl.size * n + tpl.size - 2;
      const o = byNumber.get(n);
      if (!o) {
        const def = family === 'bcu1' ? definitions?.get(n) : null;
        if (def) out[at] = definitionConfig(def, mask) | (out[at] & 0x20);
        else out[at] &= ~0x04;
        continue;
      }
      const cfg = comObjectConfig(o, n, { family, mask, linked });
      out[at] = cfg.cfg | (out[at] & 0x20); out[at + 1] = cfg.type;
    }
    return out;
  }
  const empty = family === 'bcu1' ? [0, mask === 0x0010 ? 0xc3 : 0x83, 0] : family === 'bcu2' ? [0, 0x03, 0] : [0, 0, 0, 0];
  const out = family === 'bim' ? [top + 1, 0, 0] : [top + 1, 0];
  for (let n = 0; n <= top; n++) {
    const o = byNumber.get(n);
    if (!o) { out.push(...empty); continue; }
    const { cfg, type } = comObjectConfig(o, n, { family, mask, linked });
    out.push(...(family === 'bim' ? [0, 0, cfg, type] : [0, cfg, type]));
  }
  return Uint8Array.from(out);
}

function definitionConfig({ flags = {}, priority = '' }, mask) {
  const prio = PRIORITY_CODE[priority || 'Low'] ?? PRIORITY_CODE.Low;
  return prio | (flags.r ? 0x08 : 0) | (flags.w ? 0x10 : 0) | (flags.t ? 0x40 : 0) | (flags.u ? 0x80 : 0) | 0x80 | (mask === 0x0010 ? 0x40 : 0);
}

function comObjectConfig(o, n, { family, mask, linked }) {
  const type = valueFieldType(objectSizeBits(o.size));
  if (type === null || type > MAX_VALUE_TYPE) fail('groupObjectSize', { number: n, size: o.size ?? '' });
  const prio = PRIORITY_CODE[o.priority || 'Low'];
  if (prio === undefined) fail('groupObjectPriority', { number: n, priority: o.priority });
  const f = o.flags ?? {};
  let cfg = prio | (linked.has(n) && f.c ? 0x04 : 0) | (f.r ? 0x08 : 0) | (f.w ? 0x10 : 0) | (f.t ? 0x40 : 0) | (f.u ? 0x80 : 0);
  if (family === 'bcu1') cfg |= 0x80 | (mask === 0x0010 ? 0x40 : 0);
  return { cfg, type };
}

export function decodeComObjectTable(bytes, mask) {
  const b = bytes ?? new Uint8Array(0);
  const bim = MAPPED_FAMILY(mask) === 'bim';
  const head = bim ? 3 : 2;
  const size = bim ? 4 : 3;
  const n = b.length ? b[0] : 0;
  const out = [];
  const fam = MAPPED_FAMILY(mask);
  const emptyCfg = fam === 'bcu1' ? (mask === 0x0010 ? 0xc3 : 0x83) : fam === 'bcu2' ? 0x03 : 0;
  for (let i = 0; i < n && head + size * (i + 1) <= b.length; i++) {
    const at = head + size * i + size - 2;
    const cfg = b[at];
    if (i === 0 && cfg === emptyCfg && b[at + 1] === 0) continue;
    out.push({
      number: i, flags: { c: !!(cfg & 0x04), r: !!(cfg & 0x08), w: !!(cfg & 0x10), t: !!(cfg & 0x40), u: !!(cfg & 0x80) },
      priority: PRIORITY_NAME[cfg & 3], type: b[at + 1], bits: typeBits(b[at + 1]),
    });
  }
  return out;
}

export function gaNumberMap(tree) {
  return new Map([...gaIndex(tree)].map(([number, { id }]) => [id, number]));
}

export function linksOfDevice({ device, model, values, gaNumbers, visible }) {
  const vis = resolveVisible(visible, model, values);
  const numberOf = typeof gaNumbers === 'function' ? gaNumbers : (id) => gaNumbers?.get(id);
  const links = [];
  const skipped = [];
  for (const [com, ids] of Object.entries(device?.links ?? {})) {
    if (!Array.isArray(ids) || !ids.length) continue;
    const v = vis.get(`_${com}`);
    if (!v) {
      const known = Object.values(model.coms ?? {}).some((c) => c.oid === `${model.id}_${com}`);
      skipped.push({ com, code: known ? 'inactive' : 'unknown' });
      continue;
    }
    const gas = ids.map((id) => {
      const n = numberOf(id);
      if (n === undefined || n === null) fail('gaUnknown', { com, ga: id });
      return n;
    });
    links.push({ com, asap: v.com.number, send: gas[0], gas });
  }
  return { links, skipped };
}

export function groupObjectsOfDevice({ device, model, values, visible }) {
  return groupObjectsOfVisible({ device, appId: model.id, visible: resolveVisible(visible, model, values) });
}

export function groupObjectsOfVisible({ device, appId, visible }) {
  const out = [];
  for (const [key, v] of visible) {
    const c = effectiveCom(v.com, device?.coms?.[comRef(appId, v.com.id)]);
    out.push({ com: key.replace(/^_/, ''), number: c.number, flags: { ...c.flags }, priority: c.prio ?? '', size: c.size ?? '' });
  }
  return out;
}

export function resolveVisible(visible, model, values) {
  if (typeof visible === 'function') return visible();
  return visible ?? visibleComs(model, values ?? initialValues(model));
}

export function memoVisible(fn) {
  let v = null;
  return () => (v ??= fn());
}

export function visibleOfActive(coms) {
  return new Map(Object.entries(coms ?? {}).map(([k, c]) => [`_${k}`, { com: { id: c.id, number: c.number, flags: c.flags ?? {}, prio: c.prio, size: c.size, dpt: c.dpt }, refs: new Set(c.refs ?? []) }]));
}

export function activeComRefsKey(model, values) {
  const ids = [];
  for (const { refs } of visibleComs(model, values).values()) for (const id of refs) ids.push(id);
  return ids.sort().join('|');
}

export function comRelevantRefs(template) {
  const dyn = template?.dynamic;
  if (!Array.isArray(dyn)) return null;
  const infos = [];
  const assigns = [];
  const counters = new Set();
  const defs = [];
  const collect = (map) => { for (const d of Object.values(map ?? {})) { defs.push(d); collect(d.subDefs); } };
  collect(template.moduleDefs);
  const walk = (list, stack) => {
    for (const n of list ?? []) {
      if (n.t === 'choose') {
        const info = { ref: n.ref, parent: stack[stack.length - 1] ?? null, co: false, prefs: new Set() };
        infos.push(info);
        for (const w of n.whens ?? []) walk(w.children, [...stack, info]);
        continue;
      }
      if (n.pref) for (const c of stack) c.prefs.add(n.pref);
      if (n.t === 'co' || n.t === 'module') for (const c of stack) c.co = true;
      else if (n.t === 'repeat') { for (const c of stack) c.co = true; if (n.ref) counters.add(n.ref); }
      else if (n.t === 'p') for (const c of stack) c.prefs.add(n.ref);
      else if (n.t === 'as') {
        for (const c of stack) { if (n.target) c.prefs.add(n.target); if (n.source) c.prefs.add(n.source); }
        if (n.target) assigns.push(n);
      }
      if (n.children) walk(n.children, stack);
    }
  };
  walk(dyn, []);
  for (const d of defs) walk(d.dynamic, []);
  const refs = new Set(counters);
  const marked = new Set();
  const mark = (info) => { for (let c = info; c && !marked.has(c); c = c.parent) { marked.add(c); if (c.ref) refs.add(c.ref); } };
  for (let changed = true; changed;) {
    const before = refs.size + marked.size;
    for (const info of infos) if (!marked.has(info) && (info.co || [...info.prefs].some((r) => refs.has(r)))) mark(info);
    for (const a of assigns) if (refs.has(a.target) && a.source && !refs.has(a.source)) refs.add(a.source);
    changed = refs.size + marked.size !== before;
  }
  const known = defs.length || counters.size ? new Set([...Object.keys(template.params ?? {}), ...defs.flatMap((d) => Object.keys(d.params ?? {}))]) : null;
  return { refs, known };
}

export function comRelevantKey(index, key) {
  if (index.refs.has(key)) return true;
  if (!index.known || index.known.has(key)) return false;
  const def = key.replace(/_MI?-[0-9]+(?:-[0-9]+)*(?=_)/g, '');
  return index.refs.has(def) || !index.known.has(def);
}

export function buildDeviceTables({ mask, links, ia = null, groupObjects = null, groupObjectCount = 0, groupObjectTemplate = null, groupObjectDefinitions = null, asapCount = 0, placement = null, format = 1, layout, initFlag } = {}) {
  const style = tableStyle(mask);
  if (!style) fail('unsupportedMask', { mask: hex4(mask) });
  if (format !== 0 && format !== 1) fail('badOption', { name: 'format', value: format });
  if (layout !== undefined && layout !== 'slots' && layout !== 'sorted') fail('badOption', { name: 'layout', value: layout });
  const noAssociation = style === 'mapped' && NO_ASSOCIATION_OK.has(mask) && !!placement?.address && !placement?.association;
  if (style === 'mapped' && !(placement?.address && placement?.association) && !noAssociation) fail('noTables');
  const used = style === 'mapped' ? layout ?? layoutOf(mask) : 'sorted';
  const norm = normalizeLinks(links);
  const { gas, tsapOf } = assignTsaps(norm);
  const issues = [];
  if (noAssociation && norm.length) issues.push({ code: 'associationNotPlaced', level: 'warning', links: norm.length });
  const where = (key) => ({ base: placement?.[key]?.base ?? null, object: placement?.[key]?.object ?? null, max: placement?.[key]?.max ?? 0 });
  const address = buildAddressTable(gas, { style, ia, max: where('address').max });
  const association = noAssociation ? Uint8Array.of(0) : buildAssociationTable(norm, tsapOf, { style, format, layout: used, max: where('association').max, asapCount });
  if (!gas.length) {
    for (const table of ['address', 'association']) {
      issues.push(style === 'objects'
        ? { code: 'emptyTable', table, level: 'warning', effect: table === 'address' ? 'acceptsAllGroupAddresses' : 'defaultAssociation' }
        : { code: 'emptyTable', table, level: 'info' });
    }
  }
  const out = {
    mask, style, format, layout: used, ia: style === 'mapped' ? iaNumber(ia) : null, gas,
    address: { bytes: address, size: address.length, count: gas.length, ...where('address') },
    association: { bytes: association, size: association.length, count: style === 'mapped' ? association[0] : (association[0] << 8) | association[1], ...where('association') },
    groupObject: null, linkCount: norm.length, issues,
  };
  const linked = new Set(norm.map((l) => l.asap));
  const goMax = placement?.groupObject?.max ?? 0;
  if (style === 'mapped' && groupObjects) {
    const go = buildComObjectTable(groupObjects, { mask, linked, count: groupObjectCount, max: goMax, template: groupObjectTemplate, definitions: groupObjectDefinitions });
    out.groupObject = { bytes: go, size: go.length, count: go[0], base: placement?.groupObject?.base ?? null, object: null, max: goMax };
  } else if (style === 'objects' && groupObjects) {
    const objs = groupObjects.map((o) => (o.flags?.c && !linked.has(o.number) ? { ...o, flags: { ...o.flags, c: false } } : o));
    const go = buildGroupObjectTable(objs, { initFlag: initFlag ?? !maskLocksReadOnInit(`MV-${hex4(mask)}`), max: goMax, count: groupObjectCount });
    out.groupObject = { bytes: go, size: go.length, count: (go[0] << 8) | go[1], base: null, object: placement?.groupObject?.object ?? 3, max: goMax };
  }
  return out;
}

function definitionsOfHidden(model, groupObjects) {
  const visible = new Set((groupObjects ?? []).map((o) => o.number));
  const out = new Map();
  for (const c of Object.values(model?.coms ?? {})) {
    if (!Number.isInteger(c.number) || visible.has(c.number) || out.has(c.number)) continue;
    const d = c.def ?? { flags: c.flags, prio: c.prio };
    out.set(c.number, { flags: d.flags ?? {}, priority: d.prio ?? '' });
  }
  return out;
}

export { groupObjectTop };

export function buildTablesOfDevice({ model, device, tree, values, mask, gaNumbers, format, layout, initFlag, inlineCrc = false, visible } = {}) {
  const m = Number.isInteger(mask) ? mask : Number.parseInt(String(model?.mask ?? '').replace(/^MV-/i, ''), 16);
  const vals = values ?? initialValues(model);
  const vis = memoVisible(() => resolveVisible(visible, model, vals));
  const { links, skipped } = linksOfDevice({ device, model, values: vals, gaNumbers: gaNumbers ?? gaNumberMap(tree), visible: vis });
  const plan = memoryPlan(model, { mask: m });
  const objects = tableStyle(m) === 'objects';
  const co = model.tables?.comObject;
  const coSeg = co?.seg ? (model.segments ?? []).find((x) => x.id === co.seg) : null;
  const coBase = Number.isInteger(coSeg?.address) ? coSeg.address + (co.offset ?? 0) : null;
  const addrOnly = (() => {
    if (plan.ok && plan.tables || !NO_ASSOCIATION_OK.has(m) || usesDynamicTables(model, m)) return null;
    const a = model.tables?.address;
    const seg = a?.seg ? (model.segments ?? []).find((x) => x.id === a.seg) : null;
    return Number.isInteger(seg?.address) ? { address: { base: seg.address + (a.offset ?? 0), max: a.max ?? 0 }, association: null } : null;
  })();
  const nominal = plan.ok && plan.tables ? plan.tables : addrOnly;
  const dtm = nominal !== null && !addrOnly && usesDynamicTables(model, m);
  const placement = plan.ok || addrOnly ? { ...(dtm ? dynamicCaps(plan.tables) : nominal), ...(objects ? { groupObject: { max: co?.max ?? 0 } } : coBase !== null ? { groupObject: { base: coBase, max: co?.max ?? 0 } } : {}) } : null;
  if (tableStyle(m) === 'mapped' && !(placement?.address && placement?.association) && !Object.keys(model.coms ?? {}).length && !links.length) return null;
  const groupObjects = tableStyle(m) ? groupObjectsOfDevice({ device, model, values: vals, visible: vis }) : null;
  const numbers = Object.values(model.coms ?? {}).map((c) => c.number).filter(Number.isInteger);
  const top = groupObjectTop(model, groupObjects);
  const coData = coSeg?.data ? base64Bytes(coSeg.data).subarray(co.offset ?? 0) : null;
  const build = (f) => buildDeviceTables({ mask: m, links, ia: device?.address ?? null, groupObjects, groupObjectCount: top, groupObjectTemplate: coData, groupObjectDefinitions: definitionsOfHidden(model, groupObjects), asapCount: numbers.length ? top + 1 : 0, placement, format: f, layout, initFlag });
  let t;
  if (format === undefined && objects) {
    let t0 = null;
    try { t0 = build(0); } catch (e) { if (!(e?.name === 'TableBuildError' && e.code === 'format0Range')) throw e; }
    const t1 = build(1);
    t = t0 ?? t1;
    t.associationFormats = { 0: t0 ? t0.association : null, 1: t1.association };
  } else t = build(format);
  if (dtm) {
    const d = dynamicLayout(t, nominal, { sum: DTM_MASKS_BCU1.has(m), crc: inlineCrc === true });
    if (d.overflow) fail('tableOverflow', { table: 'association', count: d.overflow.count, max: d.overflow.max });
    t = d.tables;
  }
  if (values === undefined || values === null) t.issues.push({ code: 'valuesMissing', level: 'warning' });
  return { ...t, skipped };
}

const TABLE_KEY = Object.freeze({ groupAddress: 'address', association: 'association', groupObject: 'groupObject' });

export function tablePlaceholder(tables, placeholder) {
  const t = tables?.[TABLE_KEY[placeholder?.table]];
  if (!t) return null;
  if (placeholder.kind === 'tableSize') return { size: t.size };
  if (placeholder.kind === 'tableData') return { data: t.bytes };
  return null;
}


import { readModel } from '../bridge/editor-core.mjs';

const PDT_SIZE = Object.freeze({ PDT_CHAR: 1, PDT_UNSIGNED_CHAR: 1, PDT_INT: 2, PDT_UNSIGNED_INT: 2, PDT_KNX_FLOAT: 2, PDT_DATE: 3, PDT_TIME: 3, PDT_LONG: 4, PDT_UNSIGNED_LONG: 4, PDT_FLOAT: 4, PDT_DOUBLE: 8,
  PDT_CHAR_BLOCK: 10, PDT_POLL_GROUP_SETTINGS: 3, PDT_SHORT_CHAR_BLOCK: 5, PDT_DATE_TIME: 8, PDT_VERSION: 2, PDT_ALARM_INFO: 6, PDT_BINARY_INFORMATION: 1, PDT_BITSET8: 1, PDT_BITSET16: 2, PDT_ENUM8: 1, PDT_SCALING: 1,
  ...Object.fromEntries(Array.from({ length: 20 }, (_, i) => [`PDT_GENERIC_${String(i + 1).padStart(2, '0')}`, i + 1])) });
const pdtName = (t) => (typeof t === 'string' ? t.replace(/^PDT_/, '').replace(/-/g, '') : null);

const hexBytes = (hex) => Uint8Array.from({ length: hex.length >> 1 }, (_, i) => parseInt(hex.slice(i * 2, i * 2 + 2), 16));

function compareValue(o) {
  const d = hexBytes(o.data);
  if (o.op !== 'compare' || !o.invert) return d;
  const m = o.mask ? hexBytes(o.mask) : null;
  return d.map((b, i) => b ^ (m ? (m[i] ?? 0) : 0xff));
}

export const loadPropsOfTemplate = (template) => loadPropsOf(readModel(template, {}));

export function hardwareTypeOfLoadProps(model) {
  const found = new Set();
  for (const o of Array.isArray(model?.loadProps) ? model.loadProps : []) {
    if (o.op !== 'compare' || o.objIdx !== 0 || o.pid !== 78 || o.objType !== undefined) continue;
    if (o.invert || o.mask) return null;
    const d = String(o.data ?? '');
    if (!/^[0-9A-F]{12}$/i.test(d)) return null;
    found.add(d.toUpperCase());
  }
  return found.size === 1 ? [...found][0] : null;
}

export const hardwareTypeOfLoadPropsTemplate = (template) => hardwareTypeOfLoadProps(readModel(template, {}));

export function loadPropsOf(model) {
  const ops = model?.loadProps;
  if (!Array.isArray(ops) || !ops.length) return [];
  const typeSize = new Map();
  for (const ref of Object.values(model.params ?? {})) if (ref?.pid && !typeSize.has(ref.pid)) typeSize.set(ref.pid, model.types?.[ref.type]?.size ?? 0);
  const total = new Map();
  for (const [pid, mem] of Object.entries(model.memParams ?? {})) {
    if (!mem?.prop) continue;
    const key = `${mem.objType !== undefined ? 'T' : 'I'}${mem.prop}`;
    total.set(key, Math.max(total.get(key) ?? 0, Math.ceil(((mem.bit ?? 0) + (typeSize.get(pid) ?? 0)) / 8)));
  }
  const out = new Map();
  const keyOf = (o) => (o.objType !== undefined ? `T${o.objType}.${o.occurrence ?? 0}/${o.pid}` : `I${o.objIdx}/${o.pid}`);
  const declared = new Map();
  for (const o of ops) if (o.op === 'declare' && (o.objIdx !== undefined || o.objType !== undefined)) declared.set(keyOf(o), o);
  const resets = ops.filter((o) => o.op === 'masterReset').map((o) => ({ op: 'masterReset', eraseCode: o.eraseCode, channel: o.channel ?? 0, applies: o.applies ?? null }));
  const functions = new Map();
  for (const o of ops) {
    if (o.op !== 'function') continue;
    const key = `${o.objType !== undefined ? `T${o.objType}.${o.occurrence ?? 0}` : `I${o.objIdx}`}/${o.pid}`;
    functions.set(key, { op: 'function', ...(o.objType !== undefined ? { objType: o.objType, occurrence: o.occurrence ?? 0 } : { objIdx: o.objIdx }), pid: o.pid, count: 1, size: 0, data: null });
  }
  const userMem = [];
  for (const o of ops) {
    if (o.op !== 'userMem' || !(o.size > 0)) continue;
    const at = userMem.find((u) => o.address <= u.address + u.size && u.address <= o.address + o.size);
    if (at) { const end = Math.max(at.address + at.size, o.address + o.size); at.address = Math.min(at.address, o.address); at.size = end - at.address; } else userMem.push({ op: 'userMem', address: o.address, size: o.size });
  }
  for (const o of ops) {
    if (o.op === 'function' || o.op === 'declare' || o.op === 'masterReset' || o.op === 'userMem') continue;
    if (o.ignoreNotFound) continue;
    const occ = o.occurrence ?? 0;
    const key = o.objType !== undefined ? `T${o.objType}.${occ}/${o.pid}` : `I${o.objIdx}/${o.pid}`;
    const sumKey = `${o.objType !== undefined ? 'T' : 'I'}${o.objType ?? o.objIdx}/${o.pid}`;
    const count = Math.max(1, o.count ?? 1);
    const start = Number.isInteger(o.start) ? o.start : 1;
    const need = start >= 1 ? start - 1 + count : count;
    const lsm = o.op === 'lsm' || o.pid === 5;
    const data = !lsm && o.data ? compareValue(o) : null;
    const prev = out.get(key);
    const e = prev ?? { op: lsm ? 'lsm' : o.op, ...(o.objType !== undefined ? { objType: o.objType, occurrence: occ } : { objIdx: o.objIdx }), pid: o.pid, count: 0, size: 0, data: null, dataSize: 0, sumKey };
    e.count = Math.max(e.count, need);
    if (data) { e.data = data; e.dataSize = Math.max(1, Math.ceil(data.length / count)); if (o.op === 'compare' && start > 1) e.dataStart = start - 1; else delete e.dataStart; }
    if (!lsm && o.op === 'compare') e.op = 'compare';
    else if (!lsm && e.op !== 'compare') e.op = o.op;
    out.set(key, e);
  }
  return [...[...out.entries()].map(([key, { dataSize, sumKey, ...e }]) => {
    if (e.op === 'lsm') return { ...e, count: 1, size: 1, data: null };
    const bytes = total.get(sumKey) ?? 0;
    const decl = declared.get(key);
    const declSize = decl ? PDT_SIZE[decl.propType] ?? 0 : 0;
    if (declSize) {
      const pdt = pdtName(decl.propType);
      return { ...e, count: Math.max(e.count, decl.maxElements ?? 0), size: declSize, desc: { pdt, readAccess: decl.readAccess, writeAccess: decl.writeAccess, writable: decl.writable } };
    }
    return { ...e, size: dataSize || (bytes ? Math.max(1, Math.ceil(bytes / e.count)) : 0) };
  }), ...functions.values(), ...resets, ...userMem];
}

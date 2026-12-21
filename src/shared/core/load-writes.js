import { appliesSet, placeholderOf, placeholderDefaults, absSegmentWritesImage, PROP_PLACEHOLDER_DATA, OPTION_STYLE_MASKS, newProgrammingStyle } from './load-placeholders.js';

const o = (n) => ({ ObjIdx: n });
const t = (type, occ = 0) => ({ ObjType: type, ...(occ ? { Occurrence: occ } : {}) });
const M = (id) => ({ op: 'Merge', MergeId: id });
const L = (x) => (x.ObjIdx !== undefined ? { op: 'Load', LsmIdx: x.ObjIdx } : { op: 'Load', ...x });
const MEM = (Address, Size, InlineData = null, AddressSpace = null) => ({ op: 'WriteMem', Address, Size, ...(InlineData !== null ? { InlineData } : {}), ...(AddressSpace ? { AddressSpace } : {}) });
const ABS = (lsm, Address, Size) => ({ op: 'AbsSegment', LsmIdx: lsm, SegType: 0, Address, Size, MemType: 3 });
const PROP = (x, PropId, InlineData) => ({ op: 'WriteProp', ...x, PropId, ...(InlineData !== undefined ? { InlineData } : {}) });
const Z9 = '000000000000000000';
const Z5 = '0000000000';
const bcu1 = (ia) => [MEM(0x10d, 1, '00'), MEM(0x116, 1, '01'), MEM(0x100, ia), MEM(0x104, 9), MEM(0x10e, 8), MEM(0x119, 230), MEM(0xce, 9, Z9), MEM(0xd7, 9, Z9), MEM(0x116, 1), MEM(0x10d, 1, 'FF')];
const bcu2 = [L(o(3)), ABS(3, 0x11a, 2), ABS(3, 0x100, 22), ABS(3, 0x11c, 852), MEM(0x10d, 1, '00'), MEM(0x116, 1, '01'), MEM(0x100, 1), MEM(0x103, 10), MEM(0x10e, 8), MEM(0x119, 230), MEM(0x200, 624), MEM(0x116, 1), MEM(0x10d, 1, 'FF')];
const coupler = [MEM(0x10e, 8), MEM(0x11a, 229), MEM(0x10e, 8, null, 'LcSlave'), MEM(0x11a, 229, null, 'LcSlave'), MEM(0x10d, 1, 'FF'), MEM(0x10d, 1, 'FF', 'LcSlave')];
const couplerNew = [M(1), M(2), L(t(6)), PROP(t(6), 52, '77'), PROP(t(6), 53, '77'), PROP(t(6), 54, '17'), PROP(t(6), 55, '17'), M(3), M(4)];
const sysB = (extra = [], tail = []) => ({
  all: [M(1), L(o(5)), M(3), L(o(4)), M(2), L(o(3)), L(o(1)), L(o(2)), M(5), M(4), ...extra, PROP(o(5), 13, Z5), PROP(o(4), 13, Z5), M(6), M(7), ...tail],
  ap1: [M(1), L(o(4)), M(2), L(o(3)), L(o(1)), L(o(2)), M(4), ...extra, PROP(o(4), 13, Z5), M(6), M(7), ...tail],
});
export const MASTER_LOAD = Object.freeze({
  '0010': { all: bcu1(1) }, '0011': { all: bcu1(1) }, '0012': { all: bcu1(1) }, '0013': { all: bcu1(1) },
  '1011': { all: bcu1(2) }, '1012': { all: bcu1(2) }, '1013': { all: bcu1(2) },
  '0020': { all: bcu2 }, '0021': { all: bcu2 },
  '0900': { all: coupler }, '0910': { all: coupler }, '0911': { all: coupler }, '0912': { all: coupler }, '091A': { all: coupler },
  '0912:neu': { all: couplerNew }, '091A:neu': { all: couplerNew },
  '1900': { all: [MEM(0x4003, 4365)] },
  '07B0': sysB(), '27B0': sysB(), '57B0': sysB(),
  '17B0': sysB([PROP(o(1), 53)], [PROP(o(0), 73, 'FF')]),
  '2920': { all: [M(1), M(2), L(o(0)), L(t(6, 1)), PROP(t(6, 1), 67, '01'), PROP(t(6), 61, '0005'), M(3)] },
});

const hex4 = (mask) => mask.toString(16).toUpperCase().padStart(4, '0');
export const masterLoadKey = (mask, options) => {
  const hex = hex4(mask);
  return OPTION_STYLE_MASKS.includes(hex) && newProgrammingStyle(options) ? `${hex}:neu` : hex;
};

function flatten(steps, out, state, cond = false) {
  for (const s of steps ?? []) {
    if (s.op === 'choose') { for (const w of s.whens ?? []) flatten(w.steps, out, state, true); continue; }
    if (s.unknown) continue;
    const set = appliesSet(s.AppliesTo);
    if (set && !set.has('full')) continue;
    if (s.op === 'Merge') { state.incomplete = true; continue; }
    out.push(cond ? { ...s, cond: true } : s);
  }
}

export function staticLoadSteps(model, { mask, hasAp2 = null } = {}) {
  if (!Number.isInteger(mask) || !model?.loadStyle) return null;
  const style = model.loadStyle;
  const frags = model?.loadProc ?? [];
  const state = { incomplete: false };
  const steps = [];
  if (style === 'ProductProcedure') {
    const own = frags.filter((f) => f.merge === null || f.merge === undefined);
    if (!own.length) return null;
    flatten(own[0].steps, steps, state);
    return { steps, incomplete: state.incomplete, sub: 'all' };
  }
  const entry = MASTER_LOAD[masterLoadKey(mask, model?.options)];
  if (!entry) return null;
  const sub = hasAp2 === false && entry.ap1 ? 'ap1' : 'all';
  for (const s of entry[sub]) {
    if (s.op !== 'Merge') { steps.push({ ...s, ...placeholderOf(s) }); continue; }
    if (style === 'MergedProcedure') { const f = frags.find((x) => x.merge === s.MergeId); if (f) flatten(f.steps, steps, state); }
  }
  return { steps, incomplete: state.incomplete, sub };
}

const objKey = (s) => {
  const idx = s.object?.index ?? s.target?.lsm ?? s.ObjIdx ?? s.LsmIdx;
  if (Number.isInteger(idx)) return `i${idx}`;
  const type = s.object?.type ?? s.target?.objectType ?? s.ObjType;
  const occ = s.object?.occurrence ?? s.target?.occurrence ?? s.Occurrence ?? 0;
  return Number.isInteger(type) ? `t${type}${occ ? `.${occ}` : ''}` : null;
};
function dataOf(s) {
  if (s.op === 'WriteProp') {
    const src = PROP_PLACEHOLDER_DATA[s.placeholder?.kind];
    if (src === 'vorgabe') return { fest: placeholderDefaults(s.placeholder) };
    return src ?? 'abbild';
  }
  return s.InlineData !== undefined ? { fest: [s.InlineData] } : 'abbild';
}

export function loadWriteTokens(steps) {
  const out = [];
  for (const s of steps ?? []) {
    const cond = s.cond ? { cond: true } : {};
    if (s.op === 'Merge') { out.push({ k: 'merge', id: s.MergeId, ...cond }); continue; }
    if (s.op === 'Load') { const obj = objKey(s); if (obj) out.push({ k: 'load', obj, ...cond }); continue; }
    if (s.placeholder?.kind === 'tableData') continue;
    if (absSegmentWritesImage(s) && Number.isInteger(s.Address) && Number.isInteger(s.Size)) out.push({ k: 'mem', space: 'Standard', from: s.Address, to: s.Address + s.Size, data: 'abbild', ...cond });
    else if (s.op === 'WriteMem' && Number.isInteger(s.Address) && Number.isInteger(s.Size)) out.push({ k: 'mem', space: s.AddressSpace ?? 'Standard', from: s.Address, to: s.Address + s.Size, data: dataOf(s), ...cond });
    else if (s.op === 'WriteRelMem' && Number.isInteger(s.Size)) { const obj = objKey(s); const from = s.Offset ?? 0; if (obj) out.push({ k: 'rel', obj, from, to: from + s.Size, data: dataOf(s), ...cond }); }
    else if (s.op === 'WriteProp' && Number.isInteger(s.PropId)) { const obj = objKey(s); if (obj) out.push({ k: 'prop', key: `${obj}/${s.PropId}`, data: dataOf(s), ...cond }); }
  }
  return out;
}

export function lastWriter(writers, pos) {
  let fixed = null;
  let image = false;
  for (let i = writers.length - 1; i >= 0; i--) {
    const w = writers[i];
    if (pos < w.from || pos >= w.to) continue;
    if (w.data === 'abbild' || w.data === 'parameter') {
      if (!w.cond) return fixed ?? 'lesbar';
      image = true;
      continue;
    }
    const bytes = w.data === 'projekt' ? [null] : w.data.fest.map((h) => { const b = parseInt(String(h).substr(2 * (pos - w.from), 2), 16); return Number.isFinite(b) ? b : null; });
    fixed ??= { fest: bytes };
    if (!w.cond) return fixed;
  }
  return fixed ?? (image ? 'lesbar' : null);
}

export const SYSTEM_B_OBJECT_INDEX = Object.freeze({ 0: 0, 1: 1, 2: 2, 9: 3, 3: 4, 4: 5 });

export function systemBObjectIndex(obj) {
  const m = /^(?:i(\d+)|t(\d+)(?:\.(\d+))?)$/.exec(String(obj ?? ''));
  if (!m) return null;
  if (m[1] !== undefined) return Number(m[1]);
  if (m[3] !== undefined && Number(m[3]) !== 0) return null;
  return SYSTEM_B_OBJECT_INDEX[Number(m[2])] ?? null;
}

const NO_ID_KEYS = Object.freeze(['2920', '0912:neu', '091A:neu']);

export function loadWritesNoAppId(model, mask) {
  if (!Number.isInteger(mask) || !NO_ID_KEYS.includes(masterLoadKey(mask, model?.options))) return false;
  const st = staticLoadSteps(model, { mask });
  return !loadWriteTokens(st?.steps ?? []).some((x) => x.k === 'prop' && /^[it]0\/13$/.test(x.key));
}


import { findMask, selectConfig, findProcedure } from './load-master.js';
import { testMatches, initialValues } from '../../shared/core/logic.js';
import { walkSteps, applyBaseAttrs } from '../../shared/core/load-steps.js';
import { activeWhenIds, moduleOrder, cmpModuleOrder } from '../../shared/core/knxproj-write-helpers.js';
import { TABLE_OF_INDEX, appliesSet, appliesToKinds, placeholderOf } from '../../shared/core/load-placeholders.js';
import { openKnxMaker } from '../../shared/core/meta.js';

export const PROCEDURE_SUBS = Object.freeze(['all', 'par', 'grp', 'par,grp', 'cfg', 'ap1']);
const KINDS = Object.freeze({ all: ['full'], ap1: ['full'], par: ['par'], grp: ['grp'], 'par,grp': ['par', 'grp'], cfg: [] });
const PARTIAL = new Set(['par', 'grp', 'par,grp']);
const SUPERSETS = Object.freeze({ par: ['par,grp'], grp: ['par,grp'], 'par,grp': [] });
const LSM_OPS = new Set(['Unload', 'Load', 'LoadCompleted', 'AbsSegment', 'RelSegment', 'TaskSegment', 'TaskPtr', 'TaskCtrl1', 'TaskCtrl2', 'MaxLength']);
const OBJECT_OPS = new Set(['WriteProp', 'CompareProp', 'LoadImageProp', 'InvokeFunctionProp', 'ReadFunctionProp', 'WriteRelMem', 'CompareRelMem', 'LoadImageRelMem', 'DeclarePropDesc']);
const DATA_OPS = new Set(['WriteMem', 'WriteRelMem', 'WriteProp', 'CompareMem', 'CompareRelMem', 'CompareProp']);
export { TABLE_OF_INDEX };

const fail = (error, extra = {}) => ({ ok: false, error, ...extra });

export function resolveProcedure(model, master, { type = 'Load', sub = 'all', access = 'remote', values, legacy, kinds = null, ap2 = null, product = null } = {}) {
  if (type !== 'Load' && type !== 'Unload') return fail('badRequest', { reason: 'type' });
  if (!PROCEDURE_SUBS.includes(sub) || (type === 'Unload' && sub !== 'all')) return fail('badRequest', { reason: 'sub' });
  const issues = [];
  const mask = findMask(master, model?.mask);
  if (!mask) return fail('maskUnknown', { mask: model?.mask ?? null });
  const sel = selectConfig(mask, { options: model.options, legacy });
  if (!sel) return fail('noConfig', { mask: mask.id });
  const { config } = sel;
  let style = model.loadStyle;
  if (!style) { style = 'DefaultProcedure'; issues.push({ code: 'styleMissing' }); }
  const base = { mask: mask.id, maskHex: mask.hex, model: mask.model, style, type, sub };
  const merged = style === 'MergedProcedure';
  const ko = merged || (style === 'ProductProcedure' && type === 'Load') ? withOpenKnxKoImage(model, product, { style }) : null;
  const all = ko ? ko.frags : model.loadProc ?? [];
  if (ko) issues.push({ code: 'openknxKoImage', inserted: ko.inserted });
  if (style === 'DefaultProcedure' && all.length) issues.push({ code: 'loadProceduresIgnored' });
  const messages = new Map((model.messages ?? []).map((m) => [m.id, m.text]));
  const ctx = { issues, merged: [], used: new Set(), conditions: [], unknown: [], messages, values, model, K: [], frags: merged ? all : [] };
  if (ap2 && type === 'Load' && sub !== 'ap1' && sub !== 'cfg') {
    if (!merged || ap2.loadStyle !== 'MergedProcedure') return fail('ap2Incompatible', { ...base, reason: 'style', style: ap2.loadStyle ?? null });
    if (findMask(master, ap2.mask)?.id !== mask.id) return fail('ap2Incompatible', { ...base, reason: 'mask', ap2Mask: ap2.mask ?? null });
    ctx.model2 = ap2;
    for (const m of ap2.messages ?? []) if (!messages.has(m.id)) messages.set(m.id, m.text);
    ctx.frags = [...ctx.frags, ...(ap2.loadProc ?? []).map((f) => ({ ...f, program: 2 }))];
  }

  const want = sub;
  let fallback = null;

  let subUsed = want;
  let masterProc = null;
  let out;
  if (style === 'ProductProcedure' && type === 'Load') {
    if (want === 'cfg' || want === 'ap1') return fail('noProcedure', { ...base, reason: 'productSub' });
    const own = all.filter((f) => f.merge === null);
    if (!own.length) return fail('noLoadProcedures', { ...base, ...(all.length ? { reason: 'mergeOnly', merges: all.map((f) => f.merge) } : {}) });
    const mine = own.slice(0, 1);
    if (own.length > 1) issues.push({ code: 'productProceduresIgnored', count: own.length - 1 });
    let explicit = false;
    for (const f of mine) walkSteps(f.steps, (s) => { if (s.op !== 'choose' && appliesSet(s.AppliesTo, []) !== null) explicit = true; });
    if (PARTIAL.has(want) && !explicit) { subUsed = 'all'; fallback = { requested: sub, used: 'all', reason: 'noAppliesTo' }; }
    ctx.K = kinds ?? KINDS[subUsed];
    out = [];
    for (const f of mine) expand(f.steps, { kind: 'app' }, ctx, out);
  } else {
    masterProc = findProcedure(config, type, want, access);
    if (!masterProc && type === 'Load' && PARTIAL.has(want)) {
      for (const alt of SUPERSETS[want]) {
        masterProc = findProcedure(config, type, alt, access);
        if (masterProc) { subUsed = alt; fallback = { requested: sub, used: alt, reason: 'superset' }; break; }
      }
      if (!masterProc) {
        masterProc = findProcedure(config, type, 'all', access);
        if (masterProc) { subUsed = 'all'; fallback = { requested: sub, used: 'all', reason: 'noSubProcedure' }; }
      }
    }
    if (!masterProc) return fail('noProcedure', { ...base, access, legacy: sel.legacy });
    if (merged && !all.length) issues.push({ code: 'noLoadProcedures' });
    ctx.K = kinds ?? KINDS[subUsed];
    out = [];
    expand(masterProc.steps, { kind: 'master' }, ctx, out);
  }

  if (ctx.fatal) return fail('moduleMerge', { ...base, ...ctx.fatal });
  out.forEach((s, i) => { s.idx = i; });
  const mergeUnused = [...new Set(ctx.frags.filter((f) => !ctx.used.has(f)).map((f) => f.merge))].sort((a, b) => (a ?? Infinity) - (b ?? Infinity));
  return {
    ok: true, ...base, subUsed, fallback, fullInsteadOfPartial: !!fallback && fallback.used === 'all',
    config: { legacy: sel.legacy, reason: sel.reason, features: config.features, resources: config.resources, interfaceObjects: config.interfaceObjects ?? [] },
    access,
    source: { master: masterProc ? { type: masterProc.type, sub: masterProc.sub, access: masterProc.access } : null, app: style === 'ProductProcedure' && type === 'Load' },
    steps: out, merges: ctx.merged, mergeUnused, conditions: ctx.conditions, unknown: ctx.unknown, issues,
  };
}

const OPENKNX_MARK = /openknx/i;
export function isOpenKnxApplication(model, product = null) {
  const m = /^(M-[0-9A-F]{4})_A-([0-9A-F]{4})/i.exec(String(model?.id ?? ''));
  if (!m) return false;
  const n = Number.isInteger(Number(model?.number)) && String(model?.number ?? '').trim() !== '' ? Number(model.number) : Number.parseInt(m[2], 16);
  if (openKnxMaker(m[1], n) === null) return false;
  return OPENKNX_MARK.test(String(model?.name ?? '')) || OPENKNX_MARK.test(String(product ?? ''));
}
const isMcbStep = (s, obj) => s.op === 'LoadImageProp' && s.PropId === 27 && s.ObjIdx === obj;

export function withOpenKnxKoImage(model, product = null, { style = 'MergedProcedure' } = {}) {
  if (!isOpenKnxApplication(model, product)) return null;
  const frags = model.loadProc ?? [];
  const mine = (f) => (style === 'ProductProcedure' ? f.merge === null : f.merge === 7);
  const relevant = frags.filter(mine);
  let has4 = false;
  let has3 = false;
  for (const f of relevant) walkSteps(f.steps, (s) => { if (isMcbStep(s, 4)) has4 = true; if (isMcbStep(s, 3)) has3 = true; });
  if (!has4 || has3) return null;
  let inserted = 0;
  const copy = (steps) => {
    const out = [];
    for (const s of steps ?? []) {
      if (s.op === 'choose') { out.push({ ...s, whens: s.whens.map((w) => ({ ...w, steps: copy(w.steps) })) }); continue; }
      if (isMcbStep(s, 4)) {
        out.push({ op: 'LoadImageProp', ObjIdx: 3, PropId: 27, ...(s.AppliesTo !== undefined ? { AppliesTo: s.AppliesTo } : {}), inserted: 'openknxKoImage' });
        inserted++;
      }
      out.push(s);
    }
    return out;
  };
  const frags2 = frags.map((f) => (mine(f) ? { ...f, steps: copy(f.steps) } : f));
  return inserted ? { frags: frags2, inserted } : null;
}

function defaultValues(ctx, program = 1) {
  const key = program === 2 ? 'defaults2' : 'defaults';
  if (!ctx[key]) {
    try { ctx[key] = initialValues(program === 2 ? ctx.model2 : ctx.model); } catch { ctx[key] = {}; }
  }
  return ctx[key];
}

function pickWhen(s, ctx, program = 1, ref = s.ref) {
  let v = program === 2 ? undefined : ctx.values?.[ref];
  let source = 'values';
  if (v === undefined || v === null) {
    v = defaultValues(ctx, program)[ref];
    source = v === undefined || v === null ? 'none' : 'default';
  }
  const hit = s.whens.find((w) => !w.default && w.test !== undefined && testMatches(w.test, v)) ?? s.whens.find((w) => w.default);
  ctx.conditions.push({ ref, value: v ?? null, source, test: hit ? (hit.default ? 'default' : hit.test) : null });
  return hit ?? null;
}

function instanceRef(inst, id) {
  for (const [def, to] of inst.remap ?? []) if (typeof id === 'string' && id.startsWith(`${def}_`)) return to + id.slice(def.length);
  return id;
}

function instanceOrder(m, id) {
  const local = String(id).slice(String(m.id ?? '').length + 1);
  if (local.includes('_SM-')) return [Infinity, Infinity, 1, local];
  return moduleOrder(/_MI-\d+$/.test(local) ? local : `${local}_MI-1`);
}
const cmpOrder = cmpModuleOrder;
export function orderModuleInstances(m, list) {
  return list.map((x) => ({ x, o: instanceOrder(m, x.id) })).sort((a, b) => cmpOrder(a.o, b.o)).map((e) => e.x);
}

function activeInstances(ctx, program) {
  const key = program === 2 ? 'active2' : 'active1';
  if (!ctx[key]) {
    const m = program === 2 ? ctx.model2 : ctx.model;
    const all = m.moduleLoadInst ?? [];
    let act = null;
    if (all.some((x) => x.whens?.length)) {
      const values = { ...defaultValues(ctx, program), ...(program === 2 ? {} : ctx.values ?? {}) };
      act = activeWhenIds({ dynamic: m.dynamic ?? [] }, values);
    }
    ctx[key] = orderModuleInstances(m, all.filter((x) => !act || (x.whens ?? []).every((w) => act.has(w))));
  }
  return ctx[key];
}

function expandModuleMerge(s, origin, ctx, out) {
  const program = origin.program ?? 1;
  const m = program === 2 ? ctx.model2 : ctx.model;
  const stack = origin.stack ?? [];
  if (stack.includes(s.MergeId)) { ctx.fatal ??= { reason: 'cycle', mergeId: s.MergeId, module: origin.module ?? null }; return; }
  const defs = new Set(Object.entries(m?.moduleLoadProc ?? {}).filter(([, list]) => list.some((f) => f.merge === s.MergeId)).map(([id]) => id));
  if (!defs.size) {
    ctx.issues.push({ code: 'moduleMergeEmpty', mergeId: s.MergeId });
    ctx.merged.push({ mergeId: s.MergeId, fragments: 0, module: true, instances: 0 });
    return;
  }
  if (!Array.isArray(m.moduleLoadInst)) { ctx.fatal ??= { reason: 'instancesMissing', mergeId: s.MergeId, module: null }; return; }
  const list = activeInstances(ctx, program).filter((x) => defs.has(x.def));
  let fragments = 0;
  for (const inst of list) {
    for (const f of m.moduleLoadProc[inst.def].filter((g) => g.merge === s.MergeId)) {
      fragments++;
      expand(f.steps, { kind: 'module', merge: s.MergeId, module: inst.id, ...(program === 2 ? { program: 2 } : {}), stack: [...stack, s.MergeId] }, ctx, out, inst);
    }
  }
  ctx.merged.push({ mergeId: s.MergeId, fragments, module: true, instances: list.length });
}

function expand(steps, origin, ctx, out, inst = null) {
  for (const s of steps) {
    if (ctx.fatal) return;
    if (s.op === 'choose') {
      const w = pickWhen(s, ctx, origin.program ?? 1, inst ? instanceRef(inst, s.ref) : s.ref);
      if (w) expand(w.steps, origin, ctx, out, inst);
      continue;
    }
    if (!s.unknown) {
      if (!appliesToKinds(s.AppliesTo, ctx.K, ctx.issues)) continue;
    }
    if (s.op === 'Merge' && !s.unknown) {
      if (origin.kind !== 'master') { expandModuleMerge(s, origin, ctx, out); continue; }
      const all = ctx.frags.filter((f) => f.merge === s.MergeId);
      const mine = all.filter((f, i) => all.findIndex((g) => (g.program ?? 1) === (f.program ?? 1)) === i);
      if (mine.length < all.length) ctx.issues.push({ code: 'mergeFragmentsIgnored', mergeId: s.MergeId, count: all.length - mine.length });
      ctx.merged.push({ mergeId: s.MergeId, fragments: mine.length });
      for (const f of mine) { ctx.used.add(f); expand(f.steps, { kind: 'merge', merge: s.MergeId, ...(f.program === 2 ? { program: 2 } : {}) }, ctx, out); }
      continue;
    }
    let step = s;
    if (inst && !s.unknown) {
      const r = applyBaseAttrs(s, (id) => (inst.args?.[id] === undefined || inst.args[id] === '' ? NaN : Number(inst.args[id])));
      if (r.missing) { ctx.fatal ??= { reason: 'argMissing', mergeId: origin.merge, module: inst.id, arg: r.missing }; return; }
      step = r.step;
    }
    const { stack: _stack, ...own } = origin;
    out.push(decorate(step, own, ctx));
  }
}

function decorate(s, origin, ctx) {
  if (s.unknown) {
    ctx.unknown.push({ op: s.op, origin });
    ctx.issues.push({ code: 'unknownElement', op: s.op });
    return { ...s, origin };
  }
  const d = { ...s, origin };
  if (s.onError) d.onError = s.onError.map((e) => ({ ...e, ...(e.messageRef !== undefined ? { message: ctx.messages.get(e.messageRef) ?? null } : {}) }));
  if (LSM_OPS.has(s.op)) {
    d.target = s.LsmIdx !== undefined ? { lsm: s.LsmIdx } : s.ObjType !== undefined ? { objectType: s.ObjType, occurrence: s.Occurrence ?? 0 } : null;
  }
  if (OBJECT_OPS.has(s.op)) {
    d.object = s.ObjIdx !== undefined ? { index: s.ObjIdx } : s.ObjType !== undefined ? { type: s.ObjType, occurrence: s.Occurrence ?? 0 } : null;
  }
  if (DATA_OPS.has(s.op)) d.dataFrom = s.InlineData !== undefined ? 'inline' : 'image';
  if (origin.kind === 'master') Object.assign(d, placeholderOf(s));
  return d;
}

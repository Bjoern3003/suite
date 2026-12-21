
import { N_ } from './i18n.js';
import { inInstance } from './knxprod-dynamic.js';
import { resolveModuleLoadProp } from './load-steps.js';
import { restoreValues, activeWhens, evalMemo } from './logic.js';

export const INSTANCE_MAX = 100000;
export const INSTANCE_PASSES = 8;

const dict = () => Object.create(null);

function subst(text, args) {
  return args && text && text.includes('{{') ? text.replace(/\{\{\s*([A-Za-z_]\w*)\s*\}\}/g, (m, k) => (Object.hasOwn(args, k) ? args[k] : m)) : text;
}
function localized(o, args, keys) {
  const c = { ...o, args: undefined, argTr: undefined };
  for (const k of keys) if (c[k]) c[k] = subst(c[k], args);
  return c;
}

export function repeatCount(count, value) {
  const s = String(value ?? '').trim();
  const v = s === '' ? NaN : Number(s);
  return (Number.isFinite(count) ? count : 0) + (Number.isFinite(v) ? Math.max(0, Math.trunc(v)) : 0);
}

export function instantiate(template, values = {}, opts = undefined) {
  return solve(template, values, false, opts).model;
}

export function solveInstances(template, values = {}, opts = undefined) {
  return solve(template, values, false, opts);
}

export function instanceTrace(template, values = {}, opts = undefined) {
  const { model } = solve(template, values, true, opts);
  return { model, repeats: model.instanceTrace };
}

export function instanceKey(template, values = {}) {
  return solve(template, values, true).key;
}

function flatDefs(defs, out = dict()) {
  for (const d of Object.values(defs ?? {})) {
    out[d.id] = d;
    flatDefs(d.subDefs, out);
  }
  return out;
}

function maxWid(list, m = { v: 0 }) {
  for (const n of list ?? []) {
    for (const w of n.whens ?? []) { if (w.wid > m.v) m.v = w.wid; maxWid(w.children, m); }
    maxWid(n.children, m);
  }
  return m.v;
}

function maxUnion(memParams, m = 0) {
  for (const x of Object.values(memParams ?? {})) if (x.union > m) m = x.union;
  return m;
}

function prepare(tpl) {
  const defs = flatDefs(tpl.moduleDefs);
  let wid = maxWid(tpl.dynamic);
  let union = tpl.unionBase ?? maxUnion(tpl.memParams);
  for (const d of Object.values(defs)) {
    wid = Math.max(wid, maxWid(d.dynamic));
    if (tpl.unionBase === undefined) union = maxUnion(d.memParams, union);
  }
  return { defs, wid0: wid, unionBase: union, entries: new Map() };
}

function solve(tpl, values, light, opts, ext) {
  if (!tpl?.template) throw new Error(N_('Keine Vorlage: readKnxprod liefert die Vorlage, das Geräte-Modell entsteht mit instantiate'));
  const pre = ext?.pre ?? prepare(tpl);
  if (ext) ext.pre = pre;
  const deps = ext?.deps ?? null;
  let plan = { act: new Map(), cnt: new Map() };
  let st;
  let stable = false;
  let pass = 0;
  while (pass < INSTANCE_PASSES) {
    pass++;
    st = build(tpl, values, plan, pre, light, opts ?? {}, !!deps);
    const next = evaluate(st, values, plan);
    if (deps) readRefs(st, deps);
    if (!next) { stable = true; break; }
    plan = next;
  }
  if (!stable) st.warnings.add(N_('Modul-Instanzen nicht stabil'));
  return { ...finish(tpl, st), passes: pass, stable };
}

function evaluate(st, values, plan) {
  if (!st.elems.size && !st.reps.size) return null;
  const vals = restoreValues(st.model, values ?? {});
  const memo = evalMemo();
  let changed = false;
  const next = { act: new Map(plan.act), cnt: new Map(plan.cnt) };
  for (const [key, e] of st.elems) {
    const on = e.force ?? e.chain.every(({ c, w }) => activeWhens(c, vals, memo).includes(w));
    if (on !== e.used) changed = true;
    next.act.set(key, on);
  }
  for (const [key, r] of st.reps) {
    const n = r.fixed ?? repeatCount(r.count, r.ref ? vals[r.ref] : undefined);
    if (n !== r.used) changed = true;
    next.cnt.set(key, n);
  }
  return changed ? next : null;
}

function readRefs(st, deps) {
  if (!st.elems.size && !st.reps.size) return;
  const seenC = new Set();
  const seenV = new Set();
  const chooses = [];
  const refs = [];
  const addRef = (r) => { if (r && !seenV.has(r)) { seenV.add(r); refs.push(r); } };
  const addChain = (chain) => { for (const { c } of chain) if (!seenC.has(c)) { seenC.add(c); chooses.push(c); } };
  for (const r of st.reps.values()) if (r.fixed === undefined) addRef(r.ref);
  for (const e of st.elems.values()) if (e.force === undefined) addChain(e.chain);
  while (chooses.length || refs.length) {
    if (chooses.length) {
      const c = chooses.pop();
      addRef(c.ref);
      for (const chain of c.occ ?? []) addChain(chain);
      continue;
    }
    const r = refs.pop();
    deps.add(r);
    for (const a of st.asg.get(r) ?? []) { addChain(a.chain); addRef(a.source); }
  }
}

const ROOT_LV = { ks: [], ri: [] };

function build(tpl, values, plan, pre, light, opt, track) {
  const st = {
    tpl, values: values ?? {}, plan, pre, light, opt, loc: tpl.lang !== undefined,
    params: Object.assign(dict(), tpl.params),
    coms: Object.assign(dict(), tpl.coms),
    memParams: Object.assign(dict(), tpl.memParams),
    validations: null, calcs: null, loadInst: null, loadProps: null,
    modules: [], subModules: [], elems: new Map(), reps: new Map(),
    warnings: new Set(), errors: [], errSeen: new Set(),
    alloc: new Map(), budget: INSTANCE_MAX, wid: pre.wid0, union: pre.unionBase,
    keyParts: [], activeDefs: [],
    trace: [], instLog: [], repStack: [],
    asg: track ? new Map() : null,
  };
  const dynamic = walkList(st, tpl.dynamic, null, ROOT_LV, [], false);
  const { template: _t, moduleDefs: _d, allocators: _a, unionBase: _u, ...base } = tpl;
  st.model = { ...base, params: st.params, coms: st.coms, memParams: st.memParams, dynamic, modules: st.modules, subModules: st.subModules };
  if (st.validations) st.model.validations = [...(tpl.validations ?? []), ...st.validations];
  if (st.calcs) st.model.calcs = [...(tpl.calcs ?? []), ...st.calcs];
  if (st.loadInst || (tpl.moduleLoadProc && Object.keys(tpl.moduleLoadProc).length)) st.model.moduleLoadInst = st.loadInst ?? [];
  if (st.loadProps) st.model.loadProps = [...(tpl.loadProps ?? []), ...st.loadProps];
  return st;
}

function finish(tpl, st) {
  const model = st.model;
  model.warnings = [...new Set([...(tpl.warnings ?? []), ...st.warnings])];
  model.allocatorErrors = st.errors;
  model.instanceKey = st.keyParts.join('|');
  Object.defineProperty(model, 'instanceTrace', { value: st.trace, configurable: true, enumerable: false });
  return { model, key: model.instanceKey };
}

function take(st, want) {
  const ok = Math.max(0, Math.min(want, st.budget));
  if (ok < want) st.warnings.add(N_('Dynamic (zu viele Instanzen)'));
  st.budget -= ok;
  return ok;
}

function walkList(st, list, ctx, lv, chain, fresh) {
  const out = [];
  for (const n of list) walkNode(st, n, ctx, lv, chain, fresh, out);
  if (sameList(out, list)) return list;
  return out.length < 16 ? out.slice() : out;
}

function inst(st, n, ctx) {
  const c = inInstance(n, ctx);
  return st.loc ? localized(c, ctx.argsT, ['text']) : c;
}

const sameList = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);

function walkNode(st, n, ctx, lv, chain, fresh, out) {
  switch (n.t) {
    case 'module': moduleNode(st, n, ctx, lv, chain, out); return;
    case 'repeat': repeatNode(st, n, ctx, lv, chain, out); return;
    case 'choose': {
      const c = ctx ? inst(st, n, ctx) : { ...n };
      const whens = new Array(n.whens.length);
      c.whens = whens;
      let same = !ctx && !fresh;
      for (let i = 0; i < n.whens.length; i++) {
        const w = n.whens[i];
        const wo = { wid: ctx || fresh ? ++st.wid : w.wid, test: w.test, def: w.def, children: null };
        wo.children = walkList(st, w.children, ctx, lv, [...chain, { c, w: wo }], fresh);
        if (wo.children !== w.children) same = false;
        whens[i] = wo;
      }
      if (same) c.whens = n.whens;
      out.push(c);
      return;
    }
    case 'ch': case 'cib': case 'pb': {
      const kids = walkList(st, n.children, ctx, lv, chain, fresh);
      if (!ctx && kids === n.children) out.push(n);
      else out.push({ ...(ctx ? inst(st, n, ctx) : n), children: kids });
      return;
    }
    default: {
      if ((st.light || st.opt.lean) && ctx && (n.t === 'co' || n.t === 'sep' || n.t === 'btn' || n.t === 'rn')) return;
      const x = ctx ? inst(st, n, ctx) : n;
      if (st.asg && n.t === 'as' && x.target) {
        let l = st.asg.get(x.target);
        if (!l) st.asg.set(x.target, l = []);
        l.push({ source: x.source, chain });
      }
      out.push(x);
    }
  }
}

function repeatNode(st, n, ctx, lv, chain, out) {
  const rid = ctx ? ctx.remap(n.id) : n.id;
  const ref = n.ref ? (ctx ? ctx.remap(n.ref) : n.ref) : null;
  const key = `${ctx ? ctx.inst : ''}|${rid}`;
  const fixed = st.opt.counts?.(key, { count: n.count, ref, param: ref ? st.params[ref] : null });
  let used = fixed ?? st.plan.cnt.get(key);
  if (used === undefined) used = repeatCount(n.count, ref ? (st.values[ref] ?? st.params[ref]?.value) : undefined);
  const first = !st.reps.has(key);
  if (first) st.reps.set(key, { ref, count: n.count, used, fixed });
  const times = take(st, used);
  st.keyParts.push(`x:${ctx ? ctx.inst : ''}/${rid}=${times}`);
  const tr = first ? { key, ref, count: n.count, used: times, chain, owner: ctx ? ctx.inst : '', iters: [] } : null;
  if (tr) st.trace.push(tr);
  st.repStack.push(key);
  try {
    for (let i = 1; i <= times; i++) {
      const lv2 = { ks: [...lv.ks, i], ri: [...lv.ri, `${n.xo}x${i}`] };
      const mark = st.instLog.length;
      for (const c of n.children) walkNode(st, c, ctx, lv2, chain, true, out);
      tr?.iters.push(st.instLog.slice(mark));
    }
  } finally { st.repStack.pop(); }
}

function findAllocator(st, ctx, id) {
  for (let c = ctx; c; c = c.parent) {
    const a = st.pre.defs[c.defId]?.allocators[id];
    if (a) return { a, owner: c.inst };
  }
  const a = st.tpl.allocators[id];
  return a ? { a, owner: '' } : null;
}

const alignUp = (v, align) => (align > 1 ? Math.ceil(v / align) * align : v);

function moduleNode(st, n, ctx, lv, chain, out) {
  const def = st.pre.defs[n.def];
  if (!def) { st.warnings.add(N_('Module (Definition fehlt)')); return; }
  const id = ctx ? ctx.remap(n.id) : n.id;
  const ekey = `${ctx ? ctx.inst : ''}|${id}`;
  const force = st.opt.force?.(ekey, st.repStack);
  const used = force ?? st.plan.act.get(ekey) ?? false;
  if (!st.elems.has(ekey)) st.elems.set(ekey, { chain, used, force });
  if (!used) return;
  if (st.activeDefs.includes(def.id)) { st.warnings.add(N_('Module (zyklisch)')); return; }
  if (take(st, 1) < 1) return;
  const k = lv.ks.length ? lv.ks.join('-') : '1';
  const inst = k === '1' ? id : `${id}_MI-${k}`;
  const outer = ctx ? ctx.remap : (s) => s;
  const remap = (s) => (s && s.startsWith(def.id + '_') ? inst + s.slice(def.id.length) : outer(s));

  const args = dict();
  const argById = dict();
  let argTr = null;
  const argsT = st.loc ? dict() : null;
  const pending = new Map();
  const allocVals = [];
  let over = null;
  for (const a of n.args) {
    const arg = def.args[a.ref];
    if (!arg) continue;
    let v = a.value ?? '';
    if (a.allocator || a.base) {
      let num = a.value !== undefined ? Number(a.value) : 0;
      let baseV = 0;
      if (a.base) {
        const b = ctx?.argById[a.base];
        if (b === undefined || b === '' || !Number.isFinite(Number(b))) st.warnings.add(N_('BaseValue (Argument fehlt)'));
        else baseV = Number(b);
      }
      if (a.allocator) {
        const f = findAllocator(st, ctx, a.allocator);
        if (!f) st.warnings.add(N_('Allocator (Definition fehlt)'));
        else {
          const lk = `${f.owner}\u0001${a.allocator}`;
          const last = pending.get(lk) ?? st.alloc.get(lk);
          const align = arg.align;
          num = last === undefined ? alignUp(f.a.start, align) + baseV : alignUp(last, align);
          if (f.a.max !== null && num - baseV + arg.allocates > f.a.max) over ??= a.allocator;
          pending.set(lk, num + arg.allocates);
          allocVals.push(num);
          baseV = 0;
        }
      }
      v = String(num + baseV);
    }
    if (a.id) (argTr ??= dict())[arg.name] = a.id;
    args[arg.name] = argById[a.ref] = v;
    if (argsT) argsT[arg.name] = a.tvalue ?? v;
  }
  if (over) {
    if (!st.errSeen.has(over)) { st.errSeen.add(over); st.errors.push({ allocator: over, instance: inst }); }
    st.warnings.add(N_('Allocator (Bereich überschritten)'));
    st.keyParts.push(`${inst}!`);
    return;
  }
  for (const [lk, end] of pending) st.alloc.set(lk, end);
  st.keyParts.push(allocVals.length ? `${inst}@${allocVals.join(',')}` : inst);
  st.instLog.push(inst);

  const cnt = [...(ctx ? ctx.cnt : []), ...lv.ks, 1];
  const fileK = cnt.slice(0, -1).join('-') || '1';
  const fid = ctx ? `${ctx.fid}${n.id.slice(ctx.defId.length)}_MI-${fileK}` : `${id}_MI-${fileK}`;
  const ri = [...(ctx ? ctx.ri : []), ...lv.ri, `${n.xo}x1`];
  const argNum = (argId) => (argById[argId] === undefined || argById[argId] === '' ? NaN : Number(argById[argId]));
  if (!ctx) {
    st.modules.push({
      id: inst, module: id, k, repeatIndex: ri.join(' '),
      args: n.args.filter((a) => def.args[a.ref]).map((a) => ({ ref: a.ref, value: String(argById[a.ref] ?? ''), ...(a.allocator && { allocator: true }) })),
    });
  }
  if (ctx) {
    st.subModules.push({
      id: inst, fileId: fid, module: ctx.top, topDef: ctx.topDef, repeatIndex: ri.join(' '),
      args: n.args.filter((a) => def.args[a.ref]).map((a) => ({ ref: a.ref, value: String(argById[a.ref] ?? ''), ...(a.allocator && { allocator: true }) })),
    });
  }
  const self = { inst, defId: def.id, topDef: ctx ? ctx.topDef : def.id, top: ctx ? ctx.top : id, fid, cnt, ri, remap, args, argById, argTr, argsT, parent: ctx };
  const extra = argTr ? { argTr } : {};

  for (const [rid, { baseValue, ...p }] of Object.entries(def.params)) {
    if (baseValue) {
      const kind = st.tpl.types?.[p.type]?.kind;
      const b = argNum(baseValue);
      const v = Number(p.value);
      if (!['number', 'checkbox', 'enum', 'float'].includes(kind) || !Number.isFinite(v) || String(p.value).trim() === '') st.warnings.add(N_('BaseValue (Parametertyp nicht numerisch)'));
      else if (!Number.isFinite(b)) st.warnings.add(N_('BaseValue (Argument fehlt)'));
      else { const s = v + b; p.value = String(Number.isInteger(s) ? s : parseFloat(s.toPrecision(12))); }
    }
    const q = { ...p, id: remap(rid), tid: rid, pid: remap(p.pid), tpid: p.pid, ...(p.tpr ? { tpr: remap(p.tpr) } : {}), args, ...extra };
    st.params[remap(rid)] = argsT ? localized(q, argsT, ['text', 'suffix']) : q;
  }
  if (!st.light) instanceContent(st, def, self, argNum);

  st.activeDefs.push(def.id);
  try {
    for (const c of def.dynamic) walkNode(st, c, self, ROOT_LV, chain, true, out);
  } finally { st.activeDefs.pop(); }
}

function entriesOf(st, def, kind) {
  const key = `${kind}${def.id}`;
  let e = st.pre.entries.get(key);
  if (!e) st.pre.entries.set(key, e = Object.entries(def[kind] ?? {}));
  return e;
}

function instanceContent(st, def, self, argNum) {
  const { remap, argById, args } = self;
  const extra = self.argTr ? { argTr: self.argTr } : {};
  const lean = st.opt.lean;
  for (const [rid, c0] of entriesOf(st, def, 'coms')) {
    let number = c0.number;
    if (c0.base) {
      const v = argNum(c0.base);
      if (Number.isFinite(v)) number += v;
      else st.warnings.add(N_('BaseNumber (Argument fehlt)'));
    }
    if (lean) { if (st.opt.numbers?.has(number)) st.coms[remap(rid)] = { id: remap(rid), number }; continue; }
    const { base: _b, ...c } = c0;
    const q = { ...c, number, id: remap(rid), tid: rid, oid: remap(c.oid), toid: c.oid, tpr: remap(c.tpr), args, ...extra };
    st.coms[remap(rid)] = self.argsT ? localized(q, self.argsT, ['text', 'fn']) : q;
  }
  const unions = new Map();
  for (const [pid, { baseOffset, baseIndex, baseOccurrence, ...m }] of Object.entries(def.memParams)) {
    if (m.union) {
      if (!unions.has(m.union)) unions.set(m.union, ++st.union);
      m.union = unions.get(m.union);
    }
    if (baseOffset) {
      const v = argNum(baseOffset);
      if (Number.isFinite(v)) m.bit += v * 8;
      else st.warnings.add(N_('BaseOffset (Argument fehlt)'));
    }
    if (baseIndex) {
      const v = argNum(baseIndex);
      const [oi, propId] = m.prop.split('/');
      if (Number.isFinite(v) && /^\d+$/.test(oi)) m.prop = `${Number(oi) + v}/${propId}`;
      else st.warnings.add(N_('BaseIndex (Argument fehlt)'));
    }
    if (baseOccurrence) st.warnings.add(N_('BaseOccurrence (Property in Modulen)'));
    st.memParams[remap(pid)] = m;
  }
  if (st.opt.lean) return;
  for (const v of def.validations ?? []) {
    (st.validations ??= []).push({ ...v, id: remap(v.id), tid: v.id, refs: v.refs.map((r) => ({ ...r, ref: remap(r.ref) })) });
  }
  for (const c of def.calcs ?? []) {
    const has = (w) => w && (w.code !== undefined || w.fn !== undefined);
    const rl = has(c.rl) ? c.rl : null, lr = has(c.lr) ? c.lr : null;
    if (!rl && !lr) continue;
    const side = (list) => list.map((r) => ({ ...r, ref: remap(r.ref) }));
    (st.calcs ??= []).push({ ...c, id: remap(c.id), tid: c.id, rl, lr, L: side(c.L), R: side(c.R) });
  }
  if (def.loadProc) {
    const chain = [];
    for (let c = self; c; c = c.parent) chain.push([c.defId, c.inst]);
    const argVals = dict();
    for (const [k, v] of Object.entries(argById)) argVals[k] = v;
    (st.loadInst ??= []).push({ id: self.inst, def: def.id, args: argVals, remap: chain });
    for (const p of def.loadScan ?? []) {
      const r = resolveModuleLoadProp(p, argNum);
      if (r) (st.loadProps ??= []).push({ ...r, module: self.inst });
      else st.warnings.add(N_('Ladeschritt im Modul (Argument fehlt)'));
    }
  }
}

function valueToken(values, ref) {
  const raw = values[ref];
  const type = typeof raw;
  if ((type === 'object' && raw !== null) || type === 'function' || type === 'symbol') return null;
  if (Object.prototype.propertyIsEnumerable.call(values, ref)) return raw === undefined ? 'u' : raw === null ? 'n' : `s${raw}`;
  return raw == null ? '-' : `i${raw}`;
}

function tokensOf(values, deps) {
  const out = new Array(deps.length);
  for (let i = 0; i < deps.length; i++) {
    const t = valueToken(values, deps[i]);
    if (t === null) return null;
    out[i] = t;
  }
  return out;
}

function sameTokens(values, sig) {
  const { deps, toks } = sig;
  for (let i = 0; i < deps.length; i++) if (valueToken(values, deps[i]) !== toks[i]) return false;
  return true;
}

export function createInstanceCache({ max = 32 } = {}) {
  let perTemplate = new WeakMap();
  const limit = Math.max(1, max);
  let solves = 0;
  let hits = 0;
  return {
    get(template, values = {}) {
      let e = perTemplate.get(template);
      if (!e) perTemplate.set(template, e = { models: new Map(), sigs: [], pre: null });
      const { models, sigs } = e;
      const vals = values ?? {};
      for (let i = 0; i < sigs.length; i++) {
        const s = sigs[i];
        const hit = models.get(s.key);
        if (!hit || !sameTokens(vals, s)) continue;
        if (i) { sigs.splice(i, 1); sigs.unshift(s); }
        models.delete(s.key); models.set(s.key, hit);
        hits++;
        return hit;
      }
      const ext = { pre: e.pre, deps: new Set() };
      solves++;
      const { key } = solve(template, values, true, undefined, ext);
      e.pre = ext.pre;
      const deps = [...ext.deps];
      const toks = tokensOf(vals, deps);
      if (toks) {
        sigs.unshift({ deps, toks, key });
        if (sigs.length > limit * 4) sigs.length = limit * 4;
      }
      const hit = models.get(key);
      if (hit) { models.delete(key); models.set(key, hit); return hit; }
      solves++;
      const model = solve(template, values, false, undefined, { pre: e.pre }).model;
      models.set(key, model);
      while (models.size > limit) {
        const old = models.keys().next().value;
        models.delete(old);
        for (let i = sigs.length - 1; i >= 0; i--) if (sigs[i].key === old) sigs.splice(i, 1);
      }
      return model;
    },
    clear() { perTemplate = new WeakMap(); },
    stats() { return { solves, hits }; },
  };
}

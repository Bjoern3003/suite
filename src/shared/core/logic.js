
import { N_ } from './i18n.js';

export function requireDeviceModel(model) {
  if (model?.template === true) throw new Error(N_('Vorlage statt Geräte-Modell'));
  return model;
}

function annotate(model) {
  if (model._renames) return;
  const occ = new Map();
  const occAs = new Map();
  const occCo = new Map();
  const chooses = [];
  const renames = new Map();
  const put = (map, key, x) => { const l = map.get(key); if (l) l.push(x); else map.set(key, [x]); };
  const add = (ref, chain) => { if (ref) put(occ, ref, chain); };
  (function walk(nodes, chain) {
    for (const n of nodes) {
      if (n.pref) add(n.pref, chain);
      if (n.t === 'choose') {
        chooses.push(n);
        for (const w of n.whens) walk(w.children, chain.concat({ c: n, w }));
      } else if (n.t === 'p') {
        add(n.ref, chain);
      } else if (n.t === 'co') {
        if (n.ref) put(occCo, n.ref, chain);
      } else if (n.t === 'as') {
        add(n.target, chain);
        add(n.source, chain);
        if (n.target) { let l = occAs.get(n.target); if (!l) occAs.set(n.target, (l = new Set())); l.add(chain); }
      } else if (n.t === 'rn') {
        if (n.ref) put(renames, n.ref, { r: n, chain });
      } else if (n.children) {
        walk(n.children, chain);
      }
    }
  })(model.dynamic ?? [], []);
  for (const c of chooses) {
    Object.defineProperty(c, 'occ', { value: occ.get(c.ref) ?? [], writable: true, configurable: true, enumerable: false });
    if (model.preEts4) Object.defineProperty(c, 'lenient', { value: true, writable: true, configurable: true, enumerable: false });
  }
  Object.defineProperty(model, '_renames', { value: renames, configurable: true, enumerable: false });
  Object.defineProperty(model, '_occ', { value: occ, configurable: true, enumerable: false });
  Object.defineProperty(model, '_occAs', { value: occAs, configurable: true, enumerable: false });
  Object.defineProperty(model, '_occCo', { value: occCo, configurable: true, enumerable: false });
}

export function occurrences(model, ref) {
  annotate(model);
  return model._occ.get(ref) ?? [];
}

export function isAssignTarget(model, ref, chain) {
  annotate(model);
  return model._occAs.get(ref)?.has(chain) ?? false;
}

export function isFixedRef(model, ref) {
  if (model.params?.[ref]?.access !== 'None') return false;
  if ((model.calcs ?? []).some((c) => c.L?.some((x) => x.ref === ref) || c.R?.some((x) => x.ref === ref))) return false;
  annotate(model);
  return !model._occAs.has(ref);
}

export function activeAssigns(model, values) {
  annotate(model);
  const out = new Map();
  for (const c of collectAssigns(model, values)) out.set(c.target, { source: c.source || null, value: c.source ? undefined : c.value ?? '' });
  return out;
}

export function comOccurrences(model, comRef) {
  annotate(model);
  return model._occCo.get(comRef) ?? [];
}

export const evalMemo = () => ({ active: new Map(), whens: new Map(), open: new Set(), cyc: false, read: new Map(), refs: [], vals: [], raw: false, dynamic: undefined, list: {} });
const newMemo = evalMemo;

const STATES = 3;
const statesOf = new WeakMap();
const holds = (memo, values) => {
  const { refs, vals } = memo;
  for (let i = 0; i < refs.length; i++) if (values[refs[i]] !== vals[i]) return false;
  return true;
};
export function stateMemo(model, values) {
  if (!model || !values) return evalMemo();
  let list = statesOf.get(model);
  if (!list) statesOf.set(model, (list = []));
  for (let i = list.length - 1; i >= 0; i--) if (list[i].raw || list[i].dynamic !== model.dynamic) list.splice(i, 1);
  const i = list.findIndex((m) => holds(m, values));
  if (i === 0) return list[0];
  const memo = i > 0 ? list.splice(i, 1)[0] : evalMemo();
  memo.dynamic = model.dynamic;
  list.unshift(memo);
  if (list.length > STATES) list.length = STATES;
  return memo;
}

export function memoList(model, values, key, build) {
  const memo = stateMemo(model, values);
  if (memo.raw || !Object.hasOwn(memo.list, key)) memo.list[key] = build(memo);
  return memo.list[key];
}

function controlValue(ref, values, memo) {
  const known = memo.read.get(ref);
  if (known !== undefined || memo.read.has(ref)) return known;
  const v = values[ref];
  memo.read.set(ref, v);
  memo.refs.push(ref);
  memo.vals.push(v);
  return v;
}

export const VALUES_SCHEMA = 2;

export function paramDefaults(model) {
  requireDeviceModel(model);
  const values = {};
  for (const [id, p] of Object.entries(model.params)) values[id] = p.value;
  return values;
}

export function initialValues(model) {
  requireDeviceModel(model);
  annotate(model);
  const values = paramDefaults(model);
  applyAssigns(model, values);
  return values;
}

export function atStandard(model, defaults, ref, value) {
  if (value === defaults?.[ref]) return true;
  const p = model?.params?.[ref];
  if (p?.initial === undefined) return false;
  const float = model.types?.[p.type]?.kind === 'float';
  const same = (a) => a === value || (float && String(a).trim() !== '' && String(value).trim() !== '' && Number(a) === Number(value));
  return (p.initials ?? [p.initial]).some(same);
}

export const standardOf = (model, defaults, ref) => model?.params?.[ref]?.initial ?? defaults?.[ref];

export function restoreValues(model, saved, { base } = {}) {
  annotate(model);
  const values = { ...(base ?? initialValues(model)) };
  for (const [ref, v] of Object.entries(saved ?? {})) {
    if (Object.hasOwn(model.params, ref)) values[ref] = String(v);
  }
  applyAssigns(model, values);
  return values;
}

export function restoreOverlay(model, saved, base) {
  annotate(model);
  const values = Object.create(base);
  Object.defineProperty(values, ASSIGNED, { value: undefined, writable: true, configurable: true, enumerable: false });
  for (const [ref, v] of Object.entries(saved ?? {})) {
    if (Object.hasOwn(model.params, ref)) values[ref] = String(v);
  }
  applyAssigns(model, values);
  return values;
}

export function testMatches(test, value) {
  const v = String(value ?? '');
  const num = v.trim() === '' ? NaN : Number(v);
  const tokens = String(test ?? '').trim().split(/\s+/);
  for (const tok of tokens) {
    const m = /^(<=|>=|!=|<>|=|<|>)?(.*)$/.exec(tok);
    const op = m[1] || '=';
    const rhs = m[2];
    const rnum = rhs === '' ? NaN : Number(rhs);
    const both = !Number.isNaN(num) && !Number.isNaN(rnum);
    const a = both ? num : v;
    const b = both ? rnum : rhs;
    let ok;
    switch (op) {
      case '=': ok = a === b; break;
      case '!=': case '<>': ok = a !== b; break;
      case '<': ok = both && a < b; break;
      case '>': ok = both && a > b; break;
      case '<=': ok = both && a <= b; break;
      case '>=': ok = both && a >= b; break;
    }
    if (ok) return true;
  }
  return false;
}

function matchingWhens(choose, values, memo) {
  let r = memo.whens.get(choose);
  if (r) return r;
  if (choose.occ === undefined) memo.raw = true;
  r = whensFor(choose, controlValue(choose.ref, values, memo));
  memo.whens.set(choose, r);
  return r;
}
function whensFor(choose, val) {
  const hit = choose.whens.filter((w) => !w.def && w.test !== undefined && testMatches(w.test, val));
  return hit.length ? hit : choose.whens.filter((w) => w.def);
}

const DYN_USE = Symbol('Verwendung im Dynamic');
export function dynamicEffect(model, ref, before, after) {
  if (!Object.hasOwn(model, DYN_USE)) {
    const use = new Map();
    const at = (r) => use.get(r) ?? use.set(r, { chooses: [], assign: false }).get(r);
    (function walk(nodes) {
      for (const n of nodes ?? []) {
        if (n.t === 'choose') { if (n.ref) at(n.ref).chooses.push(n); for (const w of n.whens) walk(w.children); }
        else if (n.t === 'as') { if (n.target) at(n.target).assign = true; if (n.source) at(n.source).assign = true; }
        else walk(n.children);
      }
    })(model.dynamic);
    Object.defineProperty(model, DYN_USE, { value: use });
  }
  const u = model[DYN_USE].get(ref);
  const branches = !!u && before !== after && u.chooses.some((c) => {
    const a = whensFor(c, before);
    const b = whensFor(c, after);
    return a.length !== b.length || a.some((w, i) => w !== b[i]);
  });
  return { branches, assigns: branches || !!u?.assign };
}

export const unconditional = (c) => c.occ === undefined || (!c.occ.length && !!c.lenient);
const hasOcc = (c) => !unconditional(c);

function resolveActive(root, values, memo) {
  const order = [];
  const seen = new Set([root]);
  const stack = [root];
  while (stack.length) {
    const n = stack.pop();
    order.push(n);
    for (const chain of n.occ) {
      for (const { c: d } of chain) {
        if (!seen.has(d) && hasOcc(d) && !memo.active.has(d)) { seen.add(d); stack.push(d); }
      }
    }
  }
  const on = new Set();
  const queue = [];
  const turnOn = (n) => { if (!on.has(n)) { on.add(n); queue.push(n); } };
  const waiting = new Map();
  for (const n of order) {
    for (const chain of n.occ) {
      if (!chain.every(({ c, w }) => matchingWhens(c, values, memo).includes(w))) continue;
      const need = new Set();
      let dead = false;
      for (const { c } of chain) {
        if (!hasOcc(c)) continue;
        if (!memo.active.has(c)) need.add(c);
        else if (!memo.active.get(c)) { dead = true; break; }
      }
      if (dead) continue;
      if (!need.size) { turnOn(n); continue; }
      const st = { n, left: need.size };
      for (const c of need) { if (!waiting.has(c)) waiting.set(c, []); waiting.get(c).push(st); }
    }
  }
  while (queue.length) {
    for (const st of waiting.get(queue.pop()) ?? []) if (--st.left === 0) turnOn(st.n);
  }
  for (const n of order) memo.active.set(n, on.has(n));
}

const chainActive = (chain, values, memo) => chain.every(({ c, w }) => matchingWhens(c, values, memo).includes(w)) && chain.every(({ c }) => chooseActive(c, values, memo));

function chooseActive(c, values, memo) {
  if (!hasOcc(c)) return true;
  const known = memo.active.get(c);
  if (known !== undefined) return known;
  if (memo.cyc) return false;
  if (memo.open.has(c)) { memo.cyc = true; return false; }
  memo.open.add(c);
  let res = false;
  for (const chain of c.occ) {
    if (chainActive(chain, values, memo)) { res = true; break; }
  }
  memo.open.delete(c);
  if (res || !memo.cyc) memo.active.set(c, res);
  if (!memo.open.size && memo.cyc) {
    memo.cyc = false;
    if (!memo.active.has(c)) resolveActive(c, values, memo);
    return memo.active.get(c);
  }
  return res;
}

const activeIn = (choose, values, memo) => (chooseActive(choose, values, memo) ? matchingWhens(choose, values, memo) : []);

export function activeWhens(choose, values, memo = newMemo()) {
  return activeIn(choose, values, memo);
}

export function expand(nodes, values, out = [], memo = newMemo()) {
  (function walk(list) {
    for (const n of list) {
      if (n.t === 'choose') {
        for (const w of activeIn(n, values, memo)) walk(w.children);
      } else {
        out.push(n);
      }
    }
  })(nodes);
  return out;
}

export function renamedText(model, values, n, memo) {
  return activeRename(model, values, n, memo)?.text ?? n?.text;
}

export function activeRename(model, values, n, memo) {
  if (!n?.id) return null;
  annotate(model);
  const list = model._renames?.get(n.id);
  if (!list) return null;
  memo ??= stateMemo(model, values);
  let found = null;
  for (const { r, chain } of list) if (chainActive(chain, values, memo)) found = r;
  return found;
}

function collectAssigns(model, values) {
  const memo = stateMemo(model, values);
  const out = [];
  (function walk(list) {
    for (const n of list) {
      if (n.t === 'choose') {
        for (const w of activeIn(n, values, memo)) walk(w.children);
      } else if (n.t === 'as') {
        if (n.target) out.push(n);
      } else if (n.children) {
        walk(n.children);
      }
    }
  })(model.dynamic ?? []);
  return out;
}

const ASSIGNED = Symbol('aktive Assign-Ziele');
export const assignHistory = (values) => values?.[ASSIGNED];
export function setAssignHistory(values, history) {
  if (history === undefined) delete values[ASSIGNED];
  else Object.defineProperty(values, ASSIGNED, { value: history, writable: true, configurable: true, enumerable: false });
}

export function applyAssigns(model, values) {
  const { ok, conflict } = runAssigns(model, values);
  if (values[ASSIGNED]) values[ASSIGNED].unstable = !ok || conflict;
  return ok;
}

export const assignsUnstable = (values) => !!values?.[ASSIGNED]?.unstable;

function conflicting(active, values) {
  const seen = new Map();
  for (const c of active) {
    const v = c.source ? values[c.source] : c.value ?? '';
    if (seen.has(c.target) && seen.get(c.target) !== v) return true;
    seen.set(c.target, v);
  }
  return false;
}

function runAssigns(model, values) {
  annotate(model);
  for (let round = 0; round < 5; round++) {
    let active;
    let stable = false;
    for (let pass = 0; pass < 50; pass++) {
      let changed = false;
      active = collectAssigns(model, values);
      const last = new Map();
      for (const c of active) last.set(c.target, c);
      for (const c of active) {
        if (last.get(c.target) !== c) continue;
        const nv = c.source ? values[c.source] : c.value ?? '';
        if (nv !== undefined && values[c.target] !== nv) { values[c.target] = nv; changed = true; }
      }
      if (!changed) { stable = true; break; }
    }
    const now = new Set(active.map((c) => c.target));
    const prev = values[ASSIGNED];
    Object.defineProperty(values, ASSIGNED, { value: now, writable: true, configurable: true, enumerable: false });
    let reset = false;
    if (prev) {
      for (const ref of prev) {
        if (now.has(ref)) continue;
        const def = model.params[ref]?.value;
        if (def !== undefined && values[ref] !== def) { values[ref] = def; reset = true; }
      }
    }
    if (!reset) return { ok: stable, conflict: conflicting(active, values) };
  }
  return { ok: false, conflict: false };
}

export function siblings(model, ref) {
  if (!model._refsByPid) {
    const byPid = {};
    for (const p of Object.values(model.params)) (byPid[p.pid] ??= []).push(p.id);
    Object.defineProperty(model, '_refsByPid', { value: byPid, writable: true, configurable: true, enumerable: false });
  }
  return model._refsByPid[model.params[ref]?.pid] ?? [ref];
}

export function setValue(model, values, ref, value) {
  values[ref] = value;
  applyAssigns(model, values);
}

export function displayValue(model, values, ref) {
  const p = model.params[ref];
  if (!p) return '';
  const raw = values[ref] ?? '';
  const t = model.types[p.type];
  if (t && t.kind === 'enum') return t.enums.find((e) => e.v === raw)?.text ?? raw;
  return raw;
}

export function fmt(model, values, text, tpr) {
  if (!text || !text.includes('{{')) return text ?? '';
  const val = tpr ? String(displayValue(model, values, tpr)).trim() : '';
  return text.replace(/\{\{\s*\d+\s*(?::\s*([^}]*?))?\s*\}\}/g, (_, def) => val || (def ?? ''));
}

export function dptLabel(dpt) {
  if (!dpt) return '';
  return dpt.split(/\s+/).map((d) => {
    const m = /^DPS?T-(\d+)(?:-(\d+))?$/.exec(d);
    if (!m) return d;
    return m[2] ? `${m[1]}.${m[2].padStart(3, '0')}` : `${m[1]}.*`;
  }).join(', ');
}

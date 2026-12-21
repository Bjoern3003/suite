import { expand, stateMemo, memoList, requireDeviceModel } from './logic.js';

export function activeParamRefs(model, values, nodes = model.dynamic, out = null, memo = null) {
  if (nodes === model.dynamic) requireDeviceModel(model);
  if (nodes === model.dynamic && !out && !memo) return new Set(memoList(model, values, 'params', (m) => activeParamRefs(model, values, nodes, new Set(), m)));
  out ??= new Set();
  memo ??= stateMemo(model, values);
  for (const n of expand(nodes ?? [], values, [], memo)) {
    if (n.t === 'p' && n.ref) out.add(n.ref);
    if (n.t === 'as') { if (n.target) out.add(n.target); if (n.source) out.add(n.source); }
    if (n.pref) out.add(n.pref);
    if (n.children) activeParamRefs(model, values, n.children, out, memo);
  }
  return out;
}

const dynamicRefsOf = new WeakMap();
export function dynamicParamRefs(model) {
  let set = dynamicRefsOf.get(model);
  if (!set) {
    set = new Set();
    (function walk(v) {
      if (Array.isArray(v)) { for (const x of v) walk(x); return; }
      if (v === null || typeof v !== 'object') return;
      if (v.t === 'p' && v.ref) set.add(v.ref);
      if (v.t === 'as') { if (v.target) set.add(v.target); if (v.source) set.add(v.source); }
      if (v.pref) set.add(v.pref);
      for (const k of ['children', 'whens', 'default']) if (v[k]) walk(v[k]);
    })(model.dynamic);
    dynamicRefsOf.set(model, set);
  }
  return set;
}

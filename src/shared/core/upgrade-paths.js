import { expand, stateMemo } from './logic.js';
import { buildPages, findPath, findPageOfRef, menuPaths, nodeText } from './model.js';

export function findPageOfCom(model, values, ref, pages = buildPages(model, values)) {
  const memo = stateMemo(model, values);
  const shown = (nodes) => {
    for (const n of expand(nodes, values, [], memo)) {
      if (n.t === 'co') { if (n.ref === ref) return true; }
      else if (((n.t === 'pb' && n.inline && n.access !== 'None') || n.t === 'cib') && shown(n.children ?? [])) return true;
    }
    return false;
  };
  const visit = (list, trail) => {
    for (const p of list) {
      const here = [...trail, p.id];
      if (shown(p.node.children ?? [])) return { id: p.id, path: here, visible: true };
      const f = visit(p.children, here);
      if (f) return f;
    }
    return null;
  };
  const hit = visit(pages, []);
  if (hit) return hit;
  let best = null;
  const walk = (nodes, stack) => {
    for (const n of nodes ?? []) {
      if (n.t === 'co' && n.ref === ref) {
        for (let i = stack.length - 1; i >= 0 && !best; i--) { const path = findPath(pages, stack[i]); if (path) best = { id: stack[i], path: path.map((x) => x.id), visible: false }; }
        if (best) return true;
        continue;
      }
      const next = n.id && (n.t === 'ch' || n.t === 'pb') ? [...stack, n.id] : stack;
      if (walk(n.children, next)) return true;
      for (const w of n.whens ?? []) if (walk(w.children, next)) return true;
    }
    return false;
  };
  walk(model.dynamic, []);
  return best;
}

function pathTexts(pages, ids) {
  const last = ids[ids.length - 1];
  const trail = last ? findPath(pages, last) : null;
  return (trail ?? []).map((p) => ({ id: p.id, text: p.title ?? '' }));
}

function menuFallback(model, values, ref) {
  const e = menuPaths(model).get(ref);
  if (!e?.pages?.length) return null;
  const memo = stateMemo(model, values);
  const path = e.pages.map((n) => ({ id: n.id, text: nodeText(model, values, n, memo) ?? '' }));
  return { page: path[path.length - 1].id, path, visible: false };
}

const NONE = { page: null, path: [], visible: false };

export function changePaths(model, values, { dropped = [], coms = [], progress = null } = {}) {
  if (!model?.dynamic) return { dropped: dropped.map((x) => ({ ...x, ...NONE })), coms: coms.map((x) => ({ ...x, ...NONE })) };
  const pages = buildPages(model, values);
  const total = dropped.length + coms.length;
  let done = 0;
  const tick = () => { done++; progress?.({ done, total }); };
  const outDropped = dropped.map((x) => {
    tick();
    if (!model.params?.[x.ref]) return { ...x, ...NONE };
    const hit = findPageOfRef(model, values, x.ref, pages);
    if (hit) return { ...x, page: hit.id, path: pathTexts(pages, hit.path), visible: hit.visible };
    return { ...x, ...(menuFallback(model, values, x.ref) ?? NONE) };
  });
  const outComs = coms.map((x) => {
    tick();
    if (!model.coms?.[x.ref]) return { ...x, ...NONE };
    const hit = findPageOfCom(model, values, x.ref, pages);
    if (!hit) return { ...x, ...NONE };
    return { ...x, page: hit.id, path: pathTexts(pages, hit.path), visible: hit.visible && !x.hidden };
  });
  return { dropped: outDropped, coms: outComs };
}

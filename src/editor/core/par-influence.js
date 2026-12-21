import { unpadIds } from '../../shared/core/id-zeros.js';
import { walkSteps } from '../../shared/core/load-steps.js';
import { modelMask, readStyle, isCouplerMask } from '../../shared/core/reconstruct-memory.js';
import { comObjectTableExtent, comObjectTableSize, groupObjectTop, mappedFamily } from '../../shared/core/load-overwrite.js';

export const PAR_INFLUENCE_VERSION = 3;

export function influenceKey(ref) {
  const s = unpadIds(ref);
  return s.includes('_MD-') ? s.replace(/_MI?-\d+(?:-\d+)*(?=_)/g, '') : s;
}

export function influences(quiet, refs) {
  let any = false;
  for (const r of refs) {
    any = true;
    if (!quiet.has(influenceKey(r))) return true;
  }
  return !any;
}

export function koTableMayOverlap(template) {
  try {
    const mask = modelMask(template);
    const style = mask === null ? null : readStyle(mask);
    if (style === 'objects') return false;
    if (style !== 'mapped' || isCouplerMask(mask)) return true;
    if (Object.keys(template.moduleDefs ?? {}).length) return true;
    const go = comObjectTableExtent(template, mask);
    if (!go) return true;
    const end = go.base + Math.max(go.size, comObjectTableSize(mappedFamily(mask), groupObjectTop(template, []) + 1));
    const segs = new Map((template.segments ?? []).map((x) => [x.id, x]));
    const typeOf = {};
    for (const p of Object.values(template.params ?? {})) typeOf[p.pid] ??= p.type;
    for (const [pid, mem] of Object.entries(template.memParams ?? {})) {
      if (mem.seg === undefined) { if (mem.prop !== undefined) continue; return true; }
      if (mem.baseOffset !== undefined) return true;
      const seg = segs.get(mem.seg);
      const size = template.types?.[typeOf[pid]]?.size;
      if (!Number.isInteger(seg?.address) || !(size > 0)) return true;
      const from = seg.address + (mem.bit >> 3);
      const to = seg.address + ((mem.bit + size - 1) >> 3) + 1;
      if (from < end && to > go.base) return true;
    }
    return false;
  } catch {
    return true;
  }
}

export function refsWithoutInfluence(template) {
  if (!template?.params || !Array.isArray(template.dynamic)) return null;
  const units = [template];
  const collect = (map) => { for (const d of Object.values(map ?? {})) { units.push(d); collect(d.subDefs); } };
  collect(template.moduleDefs);

  const hot = new Set();
  const queue = [];
  const heat = (ref) => { if (ref && !hot.has(ref)) { hot.add(ref); queue.push(ref); } };
  const feeds = new Map();
  const shownBy = new Map();
  const push = (map, key, x) => { const l = map.get(key); if (l) l.push(x); else map.set(key, [x]); };
  for (const u of units) for (const ref in u.params) if (u.memParams?.[u.params[ref].pid]) hot.add(ref);
  const heatChoose = (c) => { for (let x = c; x && !x.hot; x = x.up) { x.hot = true; heat(x.ref); } };

  const shown = (ref, up) => { if (!ref || !up || up.hot) return; if (hot.has(ref)) heatChoose(up); else push(shownBy, ref, up); };
  const feed = (target, source) => { if (hot.has(target)) heat(source); else push(feeds, target, source); };

  let overlap = null;
  const koMayOverlap = () => (overlap ??= koTableMayOverlap(template));
  const walk = (list, up) => {
    for (const n of list ?? []) {
      if (n.t === 'choose') {
        const c = { ref: n.ref, up, hot: false };
        for (const w of n.whens ?? []) walk(w.children, c);
        continue;
      }
      if (n.pref) shown(n.pref, up);
      if (n.t === 'p') shown(n.ref, up);
      else if (n.t === 'as') { shown(n.target, up); shown(n.source, up); if (n.target && n.source) feed(n.target, n.source); }
      if (n.t === 'module' || n.t === 'repeat' || (n.t === 'co' && up && koMayOverlap())) {
        heatChoose(up);
        if (n.t === 'repeat') heat(n.ref);
      }
      if (n.children) walk(n.children, up);
    }
  };
  for (const u of units) {
    for (const f of u.loadProc ?? []) walkSteps(f.steps, (s) => { if (s.op === 'choose') heat(s.ref); });
    walk(u.dynamic, null);
  }
  while (queue.length) {
    const ref = queue.pop();
    for (const r of feeds.get(ref) ?? []) heat(r);
    for (const c of shownBy.get(ref) ?? []) heatChoose(c);
  }

  const quiet = new Set();
  const odd = [];
  const from = String(template.id ?? '').length;
  for (const u of units) {
    for (const ref in u.params) {
      if (!hot.has(ref)) quiet.add(influenceKey(ref));
      else if (ref.includes('-0', from) || ref.includes('_MD-', from)) odd.push(ref);
    }
  }
  if (quiet.size) for (const ref of odd) quiet.delete(influenceKey(ref));
  return [...quiet].filter((k) => !hot.has(k)).sort();
}

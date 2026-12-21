
export const VIEWS_MAX = 20;
export const VIEW_NAME_MAX = 40;
export const VIEW_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
export const VIEWS_KEYS = ['current', 'next', 'list'];
const SNAP_KEYS = ['panes', 'hash', 'devices', 'place', 'scroll', 'fallback'];
const DEPTH_MAX = 8;
const TEXT_MAX = 2048;
const ITEMS_MAX = 10000;
const N_MAX = 1e6;
const DATA_KEYS = new Set(['values', 'model', 'meta', 'project', 'catalog', 'xml', 'password', 'knxproj', 'data']);

const plain = (v) => !!v && typeof v === 'object' && !Array.isArray(v) && Object.getPrototypeOf(v) === Object.prototype;
export const cleanViewName = (s) => (typeof s === 'string' ? s.replace(/\s+/g, ' ').trim().slice(0, VIEW_NAME_MAX).trim() : '');

function cleanJson(v, depth) {
  if (v === null || typeof v === 'boolean') return v;
  if (typeof v === 'number') return Number.isFinite(v) ? v : undefined;
  if (typeof v === 'string') return v.length <= TEXT_MAX ? v : undefined;
  if (depth >= DEPTH_MAX) return undefined;
  if (Array.isArray(v)) {
    if (v.length > ITEMS_MAX) return undefined;
    const out = [];
    for (const x of v) { const c = cleanJson(x, depth + 1); if (c === undefined) return undefined; out.push(c); }
    return out;
  }
  if (!plain(v)) return undefined;
  const out = {};
  for (const [k, x] of Object.entries(v)) {
    if (DATA_KEYS.has(k) || k.length > 64) return undefined;
    const c = cleanJson(x, depth + 1);
    if (c === undefined) return undefined;
    out[k] = c;
  }
  return out;
}

export function cleanSnap(s) {
  if (s === null || s === undefined) return null;
  if (!plain(s)) return undefined;
  const out = {};
  for (const k of SNAP_KEYS) {
    if (!(k in s) || s[k] === undefined) continue;
    const c = cleanJson(s[k], 1);
    if (c === undefined) return undefined;
    out[k] = c;
  }
  if ('panes' in out && !plain(out.panes)) return undefined;
  if ('hash' in out && (typeof out.hash !== 'string' || !out.hash.startsWith('#/prj/'))) return undefined;
  return out;
}

export function cleanViews(raw) {
  if (!plain(raw) || !Array.isArray(raw.list)) return null;
  const list = [];
  const ids = new Set();
  for (const v of raw.list) {
    if (list.length >= VIEWS_MAX) break;
    if (!plain(v) || typeof v.id !== 'string' || !VIEW_ID_RE.test(v.id) || ids.has(v.id)) continue;
    if (v.name !== undefined && typeof v.name !== 'string') continue;
    const snap = cleanSnap(v.snap);
    if (snap === undefined) continue;
    ids.add(v.id);
    list.push({ id: v.id, n: v.n, name: cleanViewName(v.name), snap });
  }
  if (!list.length) return null;
  normalizeViewNumbers(list);
  const current = typeof raw.current === 'string' && ids.has(raw.current) ? raw.current : list[0].id;
  const least = Math.max(...list.map((v) => v.n)) + 1;
  const next = Number.isInteger(raw.next) && raw.next >= least && raw.next <= N_MAX ? raw.next : least;
  return { current, next, list };
}

export function nextViewNumber(list) {
  const used = new Set(list.map((v) => v.n));
  let n = 1;
  while (used.has(n)) n++;
  return n;
}
export function normalizeViewNumbers(list) {
  if (list.length === 1) { list[0].n = 1; return list; }
  const used = new Set();
  const bad = [];
  for (const v of list) {
    if (Number.isInteger(v.n) && v.n >= 1 && v.n <= N_MAX && !used.has(v.n)) used.add(v.n); else bad.push(v);
  }
  for (const v of bad) {
    let n = 1;
    while (used.has(n)) n++;
    v.n = n;
    used.add(n);
  }
  return list;
}
export const canonJson = (x) => JSON.stringify(x, (k, v) => (plain(v) ? Object.fromEntries(Object.keys(v).sort().map((key) => [key, v[key]])) : v));
export function strictViews(raw) {
  if (!plain(raw) || Object.keys(raw).some((k) => !VIEWS_KEYS.includes(k))) return null;
  const clean = cleanViews(raw);
  return clean && canonJson(clean) === canonJson(raw) ? clean : null;
}

export function encodeSnap(x) {
  if (x instanceof Set) return { $set: [...x].map(encodeSnap) };
  if (Array.isArray(x)) return x.map(encodeSnap);
  if (x && typeof x === 'object') return Object.fromEntries(Object.entries(x).filter(([, v]) => v !== undefined).map(([k, v]) => [k, encodeSnap(v)]));
  return x;
}
export function decodeSnap(x) {
  if (Array.isArray(x)) return x.map(decodeSnap);
  if (x && typeof x === 'object') {
    const keys = Object.keys(x);
    if (keys.length === 1 && keys[0] === '$set' && Array.isArray(x.$set)) return new Set(x.$set.map(decodeSnap));
    return Object.fromEntries(keys.map((k) => [k, decodeSnap(x[k])]));
  }
  return x;
}

const MARK_KEYS = ['tableSel', 'lineSel', 'spaceSel', 'funcSel', 'tradeSel', 'gaSel', 'entrySel'];
const without = (o, keys) => (plain(o) && keys.some((k) => k in o) ? Object.fromEntries(Object.entries(o).filter(([k]) => !keys.includes(k))) : o);
export function paneEntryWithoutMarks(e) {
  if (!plain(e)) return e;
  const out = without(e, MARK_KEYS);
  const upper = without(e.upper, [...MARK_KEYS, 'co']);
  return upper === e.upper ? out : { ...out, upper };
}
export function snapWithoutMarks(snap) {
  if (!plain(snap)) return snap;
  const out = { ...snap };
  if (plain(snap.panes)) out.panes = paneEntryWithoutMarks(snap.panes);
  if (plain(snap.devices)) {
    out.devices = Object.fromEntries(Object.entries(snap.devices).map(([pane, v]) => [pane, plain(v) && plain(v.view) ? { ...v, view: without(v.view, ['highlightCo', 'comSel']) } : v]));
  }
  if (plain(snap.place)) {
    out.place = Object.fromEntries(Object.entries(snap.place).map(([pane, v]) => [pane, without(v, [...MARK_KEYS, 'co', 'assocSel', 'assocGa'])]));
  }
  return out;
}
export function viewsWithoutMarks(views) {
  if (!plain(views) || !Array.isArray(views.list)) return views;
  return { ...views, list: views.list.map((v) => (plain(v) && plain(v.snap) ? { ...v, snap: snapWithoutMarks(v.snap) } : v)) };
}

export const viewsSize = (views) => JSON.stringify({ views }).length;

export function fitViews(views, budget) {
  if (viewsSize(views) <= budget) return views;
  const v = JSON.parse(JSON.stringify(views));
  const others = v.list.filter((x) => x.id !== v.current && x.snap);
  const steps = [
    (s) => { delete s.scroll; },
    (s) => { delete s.place; delete s.fallback; },
    (s) => { delete s.devices; },
    (s) => { if (plain(s.panes)) { s.panes.expanded = []; if (plain(s.panes.upper)) s.panes.upper.expanded = []; } },
  ];
  for (const step of steps) {
    for (const x of others) step(x.snap);
    if (viewsSize(v) <= budget) return v;
  }
  const cur = v.list.find((x) => x.id === v.current);
  if (cur?.snap) { delete cur.snap.scroll; if (viewsSize(v) <= budget) return v; }
  for (const x of others) x.snap = null;
  if (viewsSize(v) <= budget || !cur?.snap) return v;
  const lists = () => {
    const s = cur.snap;
    const out = [];
    const take = (o, k) => { if (o && Array.isArray(o[k]) && o[k].length) out.push([o, k]); };
    if (plain(s.panes)) { take(s.panes, 'expanded'); take(s.panes.upper, 'expanded'); }
    for (const pane of ['upper', 'lower']) {
      const view = s.devices?.[pane]?.view;
      if (!plain(view)) continue;
      for (const k of ['expanded', 'comCollapsed']) if (plain(view[k])) take(view[k], '$set'); else take(view, k);
    }
    return out;
  };
  for (let l = lists(); l.length; l = lists()) {
    for (const [o, k] of l) o[k] = o[k].slice(0, Math.floor(o[k].length / 2));
    if (viewsSize(v) <= budget) return v;
  }
  delete cur.snap.devices; delete cur.snap.place; delete cur.snap.fallback;
  if (viewsSize(v) <= budget) return v;
  cur.snap = null;
  return v;
}

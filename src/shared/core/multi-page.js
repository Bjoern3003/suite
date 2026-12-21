import { expand, stateMemo, setValue, atStandard, fmt, renamedText } from './logic.js';
import { checkboxOn } from './format.js';
import { sameParamValue } from './knxproj-values.js';

export function defaultKey(model, n, values = {}) {
  if (n.t === 'p') { const p = model.params?.[n.ref]; return `p|${fmt(model, values, p?.text, p?.tpr)}`; }
  if (n.t === 'sep') return `sep|${(n.hint ?? '').toLowerCase()}|${fmt(model, values, renamedText(model, values, n), n.tpr)}`;
  if (n.t === 'btn') return `btn|${fmt(model, values, renamedText(model, values, n), n.tpr)}`;
  return null;
}

export function valueForRef(model, values, ref, value) {
  const v = String(typeof value === 'function' ? value(ref) : value);
  const ty = model.types?.[model.params?.[ref]?.type];
  if (!ty) return v;
  const num = (x) => (x.trim() === '' ? NaN : Number(x.replace(',', '.')));
  switch (ty.kind) {
    case 'enum': return (ty.enums ?? []).some((e) => e.v === v) ? v : null;
    case 'number': case 'float': case 'time': {
      const n = num(v);
      if (Number.isNaN(n) || (Number.isFinite(ty.min) && n < ty.min) || (Number.isFinite(ty.max) && n > ty.max)) return null;
      if (ty.kind !== 'float' && !Number.isInteger(n)) return null;
      return v;
    }
    case 'checkbox': {
      const n = num(v);
      return Number.isNaN(n) ? null : n === 0 ? '0' : checkboxOn(ty);
    }
    case 'date': {
      const m = /^(\d{4})-(\d{2}-\d{2})$/.exec(v);
      if (!ty.noYear || !m) return v;
      const own = /^(\d{4})-/.exec(values?.[ref] ?? '');
      return `${own ? own[1] : m[1]}-${m[2]}`;
    }
    case 'color': {
      const h = v.replace('#', '');
      if (!/^[0-9a-f]{6}([0-9a-f]{2})?$/i.test(h)) return v;
      return h.slice(0, 6).toUpperCase();
    }
    default: return v;
  }
}

export const valueFits = (model, ref, value, values = {}) => valueForRef(model, values, ref, value) !== null;

export function resolveAll(model, values, refs, value, valuesList = null) {
  const out = refs.map((r, i) => valueForRef(model, valuesList?.[i] ?? values, r, value));
  return out.includes(null) ? null : out;
}

export function flatPages(pages) {
  const out = [];
  (function walk(list) { for (const p of list) { out.push(p); walk(p.children); } })(pages);
  return out;
}

function rowsOfPage(model, values, page, keyOf) {
  const rows = [];
  const seen = new Map();
  const memo = stateMemo(model, values);
  (function walk(nodes, blocks) {
    for (const n of expand(nodes, values, [], memo)) {
      if (n.t === 'pb') { if (n.inline && n.access !== 'None') walk(n.children, [...blocks, n]); continue; }
      if (n.t === 'p' && (model.params?.[n.ref]?.access ?? 'None') === 'None') continue;
      if (n.t === 'sep' && n.access === 'None') continue;
      const base = keyOf(model, n, values);
      if (base === null || base === undefined) continue;
      const k = (seen.get(base) ?? 0) + 1;
      seen.set(base, k);
      rows.push({ key: `${base}#${k}`, node: n, blocks });
    }
  })(page.node.children, []);
  return rows;
}

export function matchRows(model, values, pages, { keyOf = defaultKey } = {}) {
  if (!pages || pages.length < 2) return null;
  const per = pages.map((p) => (p.kind === 'ch' ? [] : rowsOfPage(model, p.values ?? values, p, keyOf)));
  const byKey = per.map((rows) => new Map(rows.map((r) => [r.key, r])));
  const rows = [];
  const matched = new Set();
  const refOf = new Map();
  for (const r of per[0]) {
    if (!byKey.every((m) => m.has(r.key))) continue;
    const nodes = byKey.map((m) => m.get(r.key).node);
    rows.push({ key: r.key, nodes, refs: nodes.map((n) => n.ref) });
    matched.add(r.node);
    for (const b of r.blocks) matched.add(b);
    refOf.set(r.node, nodes.map((n) => n.ref));
  }
  return { pages, lead: pages[0], rows, matched, refOf, empty: rows.length === 0 };
}

export const refsAt = (match, n) => match.refOf.get(n) ?? [n.ref];

export const visibleShared = (match, values, nodes) => expand(nodes, values).filter((n) => match.matched.has(n));

export function summaryOf(values, refs, model = null, valuesList = null) {
  const at = (i) => (valuesList?.[i] ?? values)[refs[i]] ?? '';
  const first = at(0);
  const same = (r, i) => {
    const v = at(i);
    if (v === first) return true;
    const ty = model?.types?.[model.params?.[r]?.type];
    if (ty?.kind === 'color') return String(v).replace('#', '').toLowerCase().slice(0, 6) === String(first).replace('#', '').toLowerCase().slice(0, 6);
    return !!ty && sameParamValue(ty, v, first);
  };
  return { mixed: refs.some((r, i) => !same(r, i)), value: first };
}

export const anyChanged = (model, defaults, values, refs, valuesList = null) => refs.some((r, i) => !atStandard(model, defaults, r, (valuesList?.[i] ?? values)[r]));

export function setAll(model, values, refs, value, { assign = true } = {}) {
  const put = assign ? (r, v) => setValue(model, values, r, v) : (r, v) => { values[r] = v; };
  if (refs.length === 1) { put(refs[0], typeof value === 'function' ? value(refs[0]) : value); return true; }
  const out = resolveAll(model, values, refs, value);
  if (!out) return false;
  refs.forEach((r, i) => put(r, out[i]));
  return true;
}

export function nextTreeSelection(cur, id, { ctrl = false, shift = false } = {}, rowIds = [], { lead = false } = {}) {
  const ids = cur.ids ?? [];
  const base = cur.base ?? [];
  const anchor = cur.anchor ?? ids[0];
  if (shift && anchor != null && ids.length) {
    const a = rowIds.indexOf(anchor);
    const b = rowIds.indexOf(id);
    if (a < 0 || b < 0) return { ids: [id], anchor: id, base: [], active: id };
    const have = new Set(base);
    const range = rowIds.slice(Math.min(a, b), Math.max(a, b) + 1).filter((x) => !have.has(x));
    let out = [...base, ...range];
    if (lead && ids[0] !== undefined && out.includes(ids[0])) out = [ids[0], ...out.filter((x) => x !== ids[0])];
    return { ids: out, anchor, base, active: id };
  }
  if (ctrl) {
    const next = ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id];
    return { ids: next, anchor: id, base: next, active: next.includes(id) ? id : next.at(-1) ?? null };
  }
  return { ids: [id], anchor: id, base: [], active: id };
}

export const nextTableSelection = (cur, id, mods = {}, rowIds = []) => nextTreeSelection(cur, id, mods, rowIds);

export function multiOf(V, flat) {
  const m = V?.multi;
  if (!m || m.active !== V.selected?.params) return null;
  const byId = new Map(flat.map((p) => [p.id, p]));
  const list = m.ids.map((id) => byId.get(id)).filter(Boolean);
  return list.length > 1 ? list : null;
}

export function normalizeMulti(V, flat) {
  const m = V?.multi;
  if (!m) return null;
  const present = new Set(flat.map((p) => p.id));
  const ids = m.ids.filter((id) => present.has(id));
  const gone = !present.has(m.active);
  if (ids.length < 2 || m.active !== V.selected?.params) { V.multi = null; return null; }
  m.ids = ids;
  if (gone) { m.active = ids[ids.length - 1]; V.selected.params = m.active; }
  if (!present.has(m.anchor)) m.anchor = ids[0];
  m.base = (m.base ?? []).filter((id) => present.has(id));
  return multiOf(V, flat);
}

const copyMulti = (m) => (m ? { ...m, ids: [...m.ids], base: [...(m.base ?? [])] } : null);
const awayNow = (V) => !!V.away && V.selected.params === V.away.sub && (V.multi ?? null) === V.away.subMulti;
export const chosenPage = (V) => (awayNow(V) ? V.away.page : V.selected.params);
function takeBack(V) {
  V.selected.params = V.away.page;
  V.multi = V.away.multi;
  V.away = null;
}
export function keepPage(V, flat, draft) {
  if (V.away && !awayNow(V)) V.away = null;
  if (!V.away && !draft) return;
  const there = new Set(flat.map((p) => p.id));
  const all = (page, multi) => there.has(page) && (multi?.ids ?? []).every((id) => there.has(id));
  if (V.away) {
    if (all(V.away.page, V.away.multi) || (!draft && there.has(V.away.page))) takeBack(V); else if (!draft) V.away = null;
  } else if (V.selected.params) {
    const multi = V.multi?.active === V.selected.params ? V.multi : null;
    if (!all(V.selected.params, multi)) V.away = { page: V.selected.params, multi: copyMulti(multi), sub: null, subMulti: null };
  }
}
export function settlePage(V) {
  if (V.away) Object.assign(V.away, { sub: V.selected.params, subMulti: V.multi ?? null });
}
export function dropAway(V, flat) {
  if (!V.away) return null;
  const was = V.away;
  keepPage(V, flat, false);
  return V.selected.params === was.page && V.multi === was.multi ? 'back' : 'gone';
}

function findPathOf(pages, id, trail = []) {
  for (const p of pages) {
    if (p.id === id) return [...trail, p];
    const f = findPathOf(p.children, id, [...trail, p]);
    if (f) return f;
  }
  return null;
}

export function commonPath(pages, selected) {
  const paths = selected.map((s) => findPathOf(pages, s.id)).filter(Boolean);
  const out = [];
  for (let i = 0; paths.every((p) => p[i]); i++) {
    if (paths.every((p) => p[i].id === paths[0][i].id)) out.push(paths[0][i]); else break;
  }
  return out;
}

import { splitProjectHash } from './routes.js';
import { isDevSel, rootOf } from './project-kit.js';

const MARKS = ['tableSel', 'lineSel', 'spaceSel', 'funcSel', 'tradeSel', 'gaSel', 'entrySel'];
const FRESH_MS = 2000;

export function createProjectPlace(sh) {
  const { ctx, P } = sh;
  const tabKey = (...a) => sh.tabKey(...a);
  const shownNow = () => { const d = P.data.get(P.active); return d?.project && (ctx.view === 'project' || (ctx.view === 'device' && ctx.S?.prj === P.active)) ? d : null; };
  let touched = [];

  const stateOf = (d, dev) => ctx.tabs.find((v) => v.key === tabKey(d.id, dev))?.state ?? null;
  const areaOf = (x, st) => (x.isLower ? st?.split : st);

  function placeOf(x) {
    const d = rootOf(x);
    const own = (k) => (Object.hasOwn(x, k) ? x[k] : null);
    const place = { pane: x.isLower ? 'lower' : 'upper', center: x.center ?? null, assocSel: own('assocSel'), assocGa: x.sel?.ga ?? null };
    for (const k of MARKS) place[k] = x[k] ?? null;
    if (isDevSel(x.sel) && x.sel.tunnel === undefined) {
      const a = areaOf(x, stateOf(d, x.sel.dev));
      if (a?.tab === 'coms' && typeof a.highlightCo === 'string') place.co = { dev: x.sel.dev, id: a.highlightCo, sel: Array.isArray(a.comSel) ? [...a.comSel] : [a.highlightCo], anchor: typeof a.comAnchor === 'string' ? a.comAnchor : null };
    }
    const ext = extPlace(x, d);
    if (ext) place.ext = ext;
    return place;
  }
  function extPlace(x, d) {
    if (!isDevSel(x.sel) || x.sel.tunnel !== undefined) return null;
    const st = stateOf(d, x.sel.dev);
    const a = areaOf(x, st);
    const id = typeof a?.tab === 'string' && a.tab.startsWith('ext:') && a.tab.length > 4 ? a.tab.slice(4) : null;
    if (!id) return null;
    let state = null;
    try { state = ctx.memo?.extensions?.host?.navState?.(st, x.isLower ? 'split' : 'main', id) ?? null; } catch { state = null; }
    return { dev: x.sel.dev, id, state };
  }

  function leavePlace(x) {
    const place = placeOf(x);
    const multi = (x.isLower ? P.win?.lower : P.win?.upper)?.tableMarks?.();
    if (multi) place.multi = multi;
    return place;
  }

  function noteLeave(x, { soft = false } = {}) {
    const l = P.leave;
    if (soft && l && l.from === location.hash && Date.now() - l.at < 300) return;
    const d = rootOf(x);
    if (!d?.project || P.active !== d.id) { P.leave = null; return; }
    P.leave = { place: leavePlace(x), from: location.hash, at: Date.now() };
  }
  function navTakeLeave() {
    const l = P.leave;
    P.leave = null;
    return l && Date.now() - l.at < FRESH_MS ? l.place : null;
  }
  function navSnapshot() {
    const d = shownNow();
    if (!d) return null;
    return leavePlace(d.lowerOpen && d.focus === 'lower' ? d.lower : d);
  }

  function keepOf(d, hash, pane) {
    const f = d.fullRoute;
    const sc = f && f.hash === hash ? f.scroll?.[pane] : null;
    return sc ? { tree: !!sc.tree, mid: !!sc.mid } : null;
  }

  function navPlace(place, hash, d = P.data.get(P.active), { keepScroll, soft = false } = {}) {
    if (!d?.project || !place || typeof hash !== 'string') return;
    const sp = splitProjectHash(hash);
    const lower = place.pane === 'lower';
    const keep = keepScroll ?? keepOf(d, hash, lower ? 'lower' : 'upper');
    if (lower ? sp.lower === null : !(sp.main === `#/prj/${d.id}` || sp.main.startsWith(`#/prj/${d.id}/`))) return;
    let coSet = false;
    if (place.co && typeof place.co.dev === 'string' && typeof place.co.id === 'string') {
      const st = stateOf(d, place.co.dev);
      const a = st?.model ? areaOf(lower ? d.lower : d, st) : null;
      if (a) { coSet = true; a.highlightCo = place.co.id; a.comSel = Array.isArray(place.co.sel) && place.co.sel.length ? [...place.co.sel] : [place.co.id]; if (a.comSel.length > 1 && a.comSel.includes(place.co.anchor)) a.comAnchor = place.co.anchor; a.revealCo = place.co.id; a.revealSoft = soft; touched.push(a); }
    }
    if (place.ext && typeof place.ext.dev === 'string' && typeof place.ext.id === 'string' && place.ext.state != null) {
      try { ctx.memo?.extensions?.host?.queueRestore?.(d.id, place.ext.dev, lower ? 'split' : 'main', place.ext.id, place.ext.state); } catch { }
    }
    const marks = {};
    for (const k of MARKS) if (typeof place[k] === 'string') marks[k] = place[k];
    if (lower) {
      d.lowerRestore = { soft, center: place.center, assocSel: place.assocSel, assocGa: place.assocGa, marks, keepScroll: keep, co: coSet ? place.co.dev : null };
    } else {
      d.restoreMarks = { hash: sp.main, center: place.center, ...marks, ...(place.assocSel && place.assocGa && { assocWant: { ga: place.assocGa, key: place.assocSel } }) };
      if (!keep?.tree) d.centerSel = soft ? 'soft' : true;
      if (!keep?.mid) d.centerMid = soft ? 'soft' : true;
    }
  }
  function navPlaceDone() {
    try { ctx.memo?.extensions?.host?.sweepRestores?.(); } catch { }
    for (const a of touched) { a.revealCo = null; a.revealSoft = false; }
    touched = [];
    const d = P.data.get(P.active);
    if (!d) return;
    d.restoreMarks = null; d.lowerRestore = null;
    for (const x of [d, d.lower]) {
      if (!x) continue;
      for (const k of ['centerSel', 'centerMid']) if (Object.hasOwn(x, k)) x[k] = false;
      if (Object.hasOwn(x, 'assocWant') && !x.assocsBusy) x.assocWant = null;
    }
  }

  function navMarks(place) {
    const m = place?.multi;
    const d = P.data.get(P.active);
    if (!m || !d?.project || !P.win || (m.table !== 'dev' && m.table !== 'ga')) return false;
    const lower = place.pane === 'lower';
    const x = lower ? d.lower : d;
    const pane = lower ? P.win.lower : P.win.upper;
    if (!x || (lower && !d.lowerOpen)) return false;
    const active = pane?.setTableMarks?.(m);
    if (active == null) return false;
    x[m.table === 'dev' ? 'tableSel' : 'gaSel'] = active;
    sh.savePanes?.(x);
    ctx.renderProps?.();
    const attr = m.table === 'dev' ? 'data-dev' : 'data-ga';
    const tr = [...(pane.element?.querySelectorAll('tr[' + attr + ']') ?? [])].find((r) => r.getAttribute(attr) === String(active));
    if (tr) {
      if (!tr.hasAttribute('tabindex')) tr.setAttribute('tabindex', '-1');
      try { tr.focus({ preventScroll: true }); } catch { }
    }
    return true;
  }

  return { placeOf, noteLeave, navTakeLeave, navSnapshot, navPlace, navPlaceDone, navMarks };
}

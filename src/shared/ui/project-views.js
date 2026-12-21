import { pickView, applyView } from '../device/state.js';
import { parentsOf } from '../core/nearest-node.js';
import { deviceLine } from '../core/topology.js';
import { moveHash, moveKeys, movePlace, moveSel } from '../core/topology-move.js';
import { splitProjectHash } from './routes.js';
import { parentSelOf } from './project-tree-actions.js';
import { extViewsOf, isDevSel } from './project-kit.js';
import { readScroll, applyScroll } from './view-scroll.js';
import { panelTabOf } from './panel-tab.js';
import { VIEWS_MAX, cleanViews, snapWithoutMarks, encodeSnap, decodeSnap, nextViewNumber, normalizeViewNumbers } from '../core/project-views-format.js';

const WAIT_MS = 5000;
const MARKS = ['center', 'tableSel', 'lineSel', 'spaceSel', 'funcSel', 'tradeSel', 'gaSel', 'entrySel'];

export function createProjectViews(sh) {
  const { ctx, P } = sh;
  const store = new Map();
  const wanted = new Map();
  const pending = new Map();
  let applySeq = 0;
  const ext = (name, ...args) => { for (const x of extViewsOf(ctx)) { try { x.views?.[name]?.(...args); } catch (err) { console.warn('[Ansicht des Werkzeugs] Ansichten:', err); } } };
  let inflight = null;
  let scrolling = null;

  const takenIds = () => new Set([...store.values()].flatMap((e) => e.list.map((v) => v.id)));
  function newId(taken = takenIds()) {
    let id;
    do id = `v${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`; while (taken.has(id));
    return id;
  }
  function entryOf(d) {
    let e = store.get(d.id);
    if (!e) {
      const id = newId();
      e = { list: [{ id, n: 1, name: '', snap: null }], current: id, next: 2, reopen: false };
      store.set(d.id, e);
    }
    return e;
  }
  const list = (d) => entryOf(d).list.map((v) => ({ id: v.id, n: v.n }));
  const current = (d) => entryOf(d).current;
  const known = (prjId) => store.get(prjId)?.list.map((v) => ({ id: v.id, n: v.n })) ?? null;
  function chosen(prjId) {
    const e = store.get(prjId);
    if (!e?.list.length) return null;
    const w = wanted.get(prjId);
    if (w && e.list.some((v) => v.id === w)) return w;
    return e.list.some((v) => v.id === e.current) ? e.current : e.list[0].id;
  }
  const isStale = (d) => !!store.get(d?.id)?.stale;
  function describe(d, id) {
    const e = store.get(d?.id);
    if (!e) return null;
    if (id === e.current && !e.stale && d.project) {
      const tabOf = (x, pane) => {
        const own = panelTabOf(x);
        if (own || !isDevSel(x.sel)) return own;
        const st = stateOf(d, x.sel.dev);
        return (pane === 'upper' ? st?.tab : st?.split?.tab) ?? null;
      };
      const live = (x, pane) => ({ panel: x.panel, sel: x.sel, pcatSel: x.pcatSel ?? null, devTab: tabOf(x, pane), x });
      return { upper: live(d, 'upper'), lower: d.lowerOpen ? live(d.lower, 'lower') : null, dir: d.lowerDir === 'v' ? 'v' : 'h' };
    }
    const s = e.list.find((x) => x.id === id)?.snap;
    if (!s) return null;
    const panes = s.panes && typeof s.panes === 'object' ? s.panes : {};
    const sp = typeof s.hash === 'string' ? splitProjectHash(s.hash) : null;
    const usel = sp && (sp.main === `#/prj/${d.id}` || sp.main.startsWith(`#/prj/${d.id}/`)) ? sh.selOfHash(sp.main) : null;
    return {
      upper: { panel: panes.upperPanel ?? null, sel: usel ?? { kind: 'root' }, pcatSel: panes.upperPcat ?? null, devTab: panes.upper?.devTab ?? s.devices?.upper?.view?.tab ?? null },
      lower: panes.open ? { panel: panes.panel ?? null, sel: panes.sel ?? { kind: 'root' }, pcatSel: panes.pcatSel ?? null, devTab: panes.devTab ?? s.devices?.lower?.view?.tab ?? null } : null,
      dir: panes.dir === 'v' ? 'v' : 'h',
    };
  }
  function upperPanelOf(d, id) {
    const e = store.get(d?.id);
    if (!e) return null;
    if (id === e.current && !e.stale && d.project) return typeof d.panel === 'string' ? d.panel : null;
    const v = e.list.find((x) => x.id === id);
    const k = v?.snap?.panes?.upperPanel;
    return typeof k === 'string' ? k : null;
  }
  function lowerPanelOf(d, id) {
    const e = store.get(d?.id);
    if (!e) return null;
    if (id === e.current && !e.stale && d.project) return d.lowerOpen && typeof d.lower?.panel === 'string' ? d.lower.panel : null;
    const p = e.list.find((x) => x.id === id)?.snap?.panes;
    return p?.open && typeof p.panel === 'string' ? p.panel : null;
  }
  const has = (d, id) => !!d && entryOf(d).list.some((v) => v.id === id);
  const canAdd = (d) => !!d && entryOf(d).list.length < VIEWS_MAX;
  const save = (d) => sh.savePanes?.(d);
  const stateOf = (d, dev) => ctx.tabs.find((x) => x.key === sh.tabKey(d.id, dev))?.state ?? null;

  function deviceOf(d, x, pane) {
    if (pane === 'lower' && !d.lowerOpen) return null;
    if (!isDevSel(x.sel) || x.sel.tunnel !== undefined) return null;
    const dev = x.sel.dev;
    const st = stateOf(d, dev);
    if (!st?.model) {
      const want = pending.get(d.id)?.get(dev)?.[pane];
      return want ? { dev, view: structuredClone(want) } : null;
    }
    return { dev, view: pickView(pane === 'upper' ? st : st.split) };
  }
  function fallbackOf(d, x) {
    if (!isDevSel(x.sel)) {
      const parents = parentsOf(d.project, x.sel);
      return parents.length ? { parents } : null;
    }
    const dv = d.project.devices.find((v) => v.id === x.sel.dev);
    return dv ? { space: dv.space ?? null, line: deviceLine(dv) } : null;
  }
  function scrollHosts(d, pane) {
    const hosts = {};
    if (!shows(d) || !P.win || (pane === 'lower' && !d.lowerOpen)) return hosts;
    const root = (pane === 'upper' ? P.win.upper : P.win.lower)?.element;
    if (!root?.isConnected) return hosts;
    const shown = (e) => !!e && root.contains(e) && !e.closest('[hidden]');
    const own = (sel) => [...root.querySelectorAll(sel)].filter((e) => e.closest('.project-pane') === root && shown(e));
    const put = (key, e) => { if (shown(e)) hosts[key] = e; };
    put('tree', own('.project-panel > .project-panel-body')[0]);
    put('mid', own('.project-devices > .project-devices-list')[0]);
    const adv = own('.project-pane-advanced')[0];
    if (adv) put('advanced', own('.project-adv-table').find((e) => adv.contains(e)) ?? adv);
    let pages = null;
    let content = null;
    if (pane === 'upper') {
      const slot = P.win.upper?.deviceSlot;
      if (shown(slot)) { pages = slot.querySelector('#tree'); content = slot.querySelector('#content'); }
    } else {
      const a = P.lowerArea;
      if (a?.alive && a.owner && a.owner === P.lowerState && shown(a.host)) { pages = a.tree; content = a.body; }
    }
    put('pages', pages);
    put('content', content);
    if (shown(content)) {
      put('memDump', content.querySelector('.mem-dump'));
      put('memList', content.querySelector('.mem-list'));
    }
    return hosts;
  }
  const shows = (d) => !!d && P.active === d.id && !!P.winHost?.isConnected && !P.winHost.hidden;
  function scrollOf(d, pane) {
    const got = readScroll(scrollHosts(d, pane));
    const run = scrolling?.prj === d.id ? scrolling.runs[pane] : null;
    return run ? { ...got, ...run.pending() } : got;
  }
  function stopScroll(prjId = null) {
    if (!scrolling || (prjId !== null && scrolling.prj !== prjId)) return;
    for (const r of Object.values(scrolling.runs)) r.cancel();
    scrolling = null;
  }

  const SIZE_FIELDS = { treeUpper: 'treeUpperW', treeLower: 'treeLowerW', height: 'lowerHeight', width: 'lowerWidth' };
  function holdSizes(d) {
    if (!shows(d) || !P.win?.sizes) return;
    for (const [k, v] of Object.entries(P.win.sizes())) if (v > 0 && !(d[SIZE_FIELDS[k]] > 0)) d[SIZE_FIELDS[k]] = v;
  }
  function fillSize(prjId, key, px) {
    const e = store.get(prjId);
    if (!e || !(px > 0) || !(key in SIZE_FIELDS)) return;
    for (const v of e.list) if (v.id !== e.current && v.snap?.panes && !(v.snap.panes[key] > 0)) v.snap.panes[key] = Math.round(px);
  }
  function tabsOf(x) {
    const m = Object.hasOwn(x, 'tabScroll') ? x.tabScroll : null;
    return m && Object.keys(m).length ? { tabs: structuredClone(m) } : {};
  }
  function snapshot(d, prev = null) {
    holdSizes(d);
    return {
      panes: structuredClone(sh.paneEntry(d)),
      hash: typeof d.lastHash === 'string' ? d.lastHash : `#/prj/${d.id}`,
      devices: { upper: deviceOf(d, d, 'upper'), lower: deviceOf(d, d.lower, 'lower') },
      place: { upper: sh.placeOf(d), lower: d.lowerOpen ? sh.placeOf(d.lower) : null },
      scroll: shows(d) ? { upper: { ...scrollOf(d, 'upper'), ...tabsOf(d) }, lower: d.lowerOpen ? { ...scrollOf(d, 'lower'), ...tabsOf(d.lower) } : {} } : structuredClone(prev?.scroll ?? null),
      fallback: { upper: fallbackOf(d, d), lower: fallbackOf(d, d.lower) },
    };
  }

  const ready = (d) => typeof d.lastHash === 'string' && !d.restoreView && !d.restoreUpper;

  function capture(d) {
    if (!d?.project || !d.lower || !ready(d)) return;
    const e = entryOf(d);
    if (e.stale) return;
    if (inflight && inflight.prj === d.id && inflight.id === e.current) return;
    const v = e.list.find((x) => x.id === e.current);
    if (v) v.snap = snapshot(d, v.snap);
  }

  function blurField() {
    const a = document.activeElement;
    if (!a || a === document.body || !P.winHost?.contains(a)) return;
    if (a.matches?.('input, textarea, select, [contenteditable=""], [contenteditable="true"]')) a.blur();
  }

  function fixSel(d, kind, sel, fb) {
    const up = sh.nearest(d, sel);
    if (up !== sel && sh.selValid(d, up)) return up;
    const kept = Array.isArray(fb?.parents) && fb.parents.find((p) => p?.kind && sh.selValid(d, p));
    if (kept) return kept;
    if (isDevSel(sel) && fb) {
      const p = parentSelOf(kind, fb, d.project);
      const gone = p.kind === 'none' || (p.kind === 'noroom' && !!fb.space);
      if (!gone && sh.selValid(d, p)) return p;
    }
    return { kind: 'root' };
  }

  function applySnap(d, snap, id, { at = null } = {}) {
    const s = structuredClone(snap);
    const seq = ++applySeq;
    const pend = new Map();
    pending.set(d.id, pend);
    const panes = s.panes && typeof s.panes === 'object' ? s.panes : {};
    const fell = { upper: false, lower: false };
    if (panes.sel && !sh.selValid(d, panes.sel)) { panes.sel = fixSel(d, panes.panel, panes.sel, s.fallback?.lower); fell.lower = true; }
    const src = typeof s.hash === 'string' ? s.hash : null;
    const sp = src ? splitProjectHash(src) : null;
    const own = !!sp && (sp.main === `#/prj/${d.id}` || sp.main.startsWith(`#/prj/${d.id}/`));
    let upperSel = own ? sh.selOfHash(sp.main) : null;
    if (at) fell.upper = true;
    else if (!upperSel || !sh.selValid(d, upperSel)) { upperSel = fixSel(d, panes.upperPanel ?? d.panel, upperSel, s.fallback?.upper); fell.upper = true; }
    for (const x of [d, d.lower]) for (const k of MARKS) x[k] = null;
    sh.applyPaneEntry(d, panes);
    d.restoreUpper = null;
    const hash = at ? linkHash(d, at) : fell.upper || fell.lower ? sh.stamp(d, fell.upper ? sh.hashOf(d.id, upperSel) : sp.main) : s.hash;
    for (const pane of ['upper', 'lower']) {
      const dv = s.devices?.[pane];
      if (!dv?.view || typeof dv.dev !== 'string' || fell[pane] || (pane === 'lower' && !d.lowerOpen)) continue;
      const st = stateOf(d, dv.dev);
      if (st?.model) setView(st, pane, dv.view);
      else pend.set(dv.dev, { ...pend.get(dv.dev), [pane]: dv.view });
    }
    const scroll = { upper: fell.upper ? null : s.scroll?.upper ?? null, lower: fell.lower || !d.lowerOpen ? null : s.scroll?.lower ?? null };
    const tabsIn = (sc) => (sc?.tabs && typeof sc.tabs === 'object' && !Array.isArray(sc.tabs) ? sc.tabs : {});
    d.tabScroll = tabsIn(scroll.upper);
    if (d.lower) d.lower.tabScroll = tabsIn(scroll.lower);
    const keepOf = (sc) => (sc ? { tree: !!sc.tree, mid: !!sc.mid } : null);
    if (!fell.upper && s.place?.upper) sh.navPlace(s.place.upper, hash, d, { keepScroll: keepOf(scroll.upper) });
    if (!fell.lower && d.lowerOpen && s.place?.lower) sh.navPlace(s.place.lower, hash, d, { keepScroll: keepOf(scroll.lower) });
    keepScroll(d, d, scroll.upper, s.devices?.upper);
    keepScroll(d, d.lower, scroll.lower, s.devices?.lower);
    const pc = s.place?.upper?.co;
    const co = !fell.upper && !scroll.upper?.content && pc && typeof pc.dev === 'string' && typeof pc.id === 'string' && !stateOf(d, pc.dev)?.model;
    if (co) d.pendingUpperCo = { dev: pc.dev, id: pc.id };
    let resolve;
    const done = new Promise((r) => { resolve = r; });
    if (inflight) abandon(inflight);
    const token = { prj: d.id, id, hash, seq, focus: panes.focus === 'lower' ? 'lower' : 'upper', fell, scroll, done, resolve, timer: 0, taken: false, step: null, co: !!co };
    token.timer = setTimeout(() => { if (!token.taken) abandon(token); }, WAIT_MS);
    inflight = token;
    d.fullRoute = token;
    d.lastHash = hash;
    return hash;
  }
  function linkHash(d, at) {
    const a = splitProjectHash(at);
    const lower = a.lower ?? splitProjectHash(sh.stamp(d, a.main)).lower;
    return `${a.main}${a.view ? `/view/${a.view}` : ''}${lower !== null ? `/lower${lower}` : ''}`;
  }
  function keepScroll(d, x, sc, dv) {
    if (!sc) return;
    if (sc.tree) x.centerSel = false;
    if (sc.mid) x.centerMid = false;
    if (sc.content && typeof dv?.dev === 'string') {
      const st = stateOf(d, dv.dev);
      const a = x.isLower ? st?.split : st;
      if (a?.revealCo) a.revealCo = null;
    }
  }
  function setView(st, pane, view) {
    applyView(pane === 'upper' ? st : st.split, view);
    if (pane === 'lower' && P.lowerState === st) P.lowerArea?.setTab?.(st.split.tab);
  }

  function enter(d, id) {
    if (!d?.project) return undefined;
    const e = entryOf(d);
    const v = e.list.find((x) => x.id === id);
    if (!v) return undefined;
    if (id === e.current && !e.stale) return null;
    capture(d);
    e.stale = false;
    stopScroll();
    blurField();
    e.current = id;
    e.reopen = false;
    if (!v.snap) return false;
    return applySnap(d, v.snap, id);
  }

  function select(d, id, { record = true } = {}) {
    const hash = enter(d, id);
    if (hash === undefined) return false;
    if (hash === null) return true;
    ctx.updateNavButtons?.();
    if (hash !== false) {
      if (!record) { sh.replaceHash(hash); sh.routeProjects(hash); }
      else if (location.hash !== hash) location.hash = hash;
      else if (ctx.route) ctx.route(); else sh.routeProjects(hash);
    }
    if (hash === false) save(d);
    return true;
  }

  function reapply(d, change, { before, after, inDevice = false } = {}) {
    if (!d?.project || !ready(d) || entryOf(d).stale) return null;
    const e = entryOf(d);
    blurField();
    let token = null;
    const failed = (err) => { d.keepTree = false; if (token && token === inflight) abandon(token); throw err; };
    try {
      const snap = change({ ...snapshot(d), hash: sh.fullHash(d) });
      stopScroll();
      d.keepTree = true;
      const hash = applySnap(d, snap, e.current);
      token = inflight;
      Object.assign(token, { keepTree: true, after, inDevice });
      before?.();
      const v = e.list.find((x) => x.id === e.current);
      if (v) v.snap = snap;
      sh.replaceHash(hash);
      return Promise.resolve(sh.routeProjects(hash)).then((r) => { if (token.error) throw token.error; return r; }, failed);
    } catch (err) { return failed(err); }
  }

  function add(d) {
    if (!d?.project) return null;
    const e = entryOf(d);
    if (e.list.length >= VIEWS_MAX) return null;
    return duplicate(d, e.current);
  }

  function duplicate(d, id) {
    if (!d?.project) return null;
    const e = entryOf(d);
    if (e.list.length >= VIEWS_MAX) return null;
    if (id === e.current) capture(d);
    const src = e.list.find((x) => x.id === id);
    if (!src) return null;
    const v = { id: newId(), n: nextViewNumber(e.list), name: '', snap: structuredClone(src.snap ?? null) };
    e.list.splice(e.list.indexOf(src) + 1, 0, v);
    e.next = Math.max(e.next, v.n + 1);
    ext('copy', d.id, src.id, v.id);
    select(d, v.id);
    save(d);
    return v.id;
  }

  function reorder(d, ids) {
    const e = store.get(d?.id);
    if (!e) return false;
    const pos = new Map(ids.map((id, i) => [id, i]));
    const before = e.list.map((v) => v.id).join();
    e.list.sort((a, b) => (pos.get(a.id) ?? Infinity) - (pos.get(b.id) ?? Infinity));
    if (e.list.map((v) => v.id).join() === before) return false;
    save(d);
    return true;
  }

  function remove(d, id) {
    const e = entryOf(d);
    const i = e.list.findIndex((x) => x.id === id);
    if (i < 0 || e.list.length < 2) return false;
    if (id === e.current) {
      const next = e.list[i + 1] ?? e.list[i - 1];
      if (sh.routeId(location.hash) === d.id) select(d, next.id);
      else {
        e.current = next.id;
        if (next.snap) { e.stale = true; d.lastHash = next.snap.hash ?? d.lastHash; }
      }
    }
    e.list.splice(e.list.findIndex((x) => x.id === id), 1);
    normalizeViewNumbers(e.list);
    e.next = Math.max(...e.list.map((v) => v.n)) + 1;
    ctx.nav?.dropView?.(`#/prj/${d.id}`, id);
    ext('drop', d.id, id);
    ctx.updateNavButtons?.();
    save(d);
    return true;
  }

  function dump(d) {
    if (!d || !ready(d)) return null;
    const e = entryOf(d);
    capture(d);
    return { current: e.current, next: Math.max(...e.list.map((v) => v.n)) + 1, list: e.list.map((v) => ({ id: v.id, n: v.n, name: v.name ?? '', snap: v.snap ? encodeSnap(v.snap) : null })) };
  }

  function restore(d, raw, o = {}) {
    const before = (store.get(d.id)?.list ?? []).map((v) => v.id);
    try { return restoreIn(d, raw, o); } finally {
      const now = new Set((store.get(d.id)?.list ?? []).map((v) => v.id));
      for (const id of before) if (!now.has(id)) ext('drop', d.id, id);
    }
  }
  function restoreIn(d, raw, { keep = true } = {}) {
    const w = wanted.get(d.id);
    wanted.delete(d.id);
    let mem = store.get(d.id);
    if (mem && !keep) { forget(d.id, true); mem = null; }
    if (!mem?.reopen) {
      const got = raw === undefined || raw === null ? null : cleanViews(raw);
      if (!got) return null;
      if (mem) forget(d.id, true);
      adopt(got);
      store.set(d.id, { list: got.list, current: got.current, next: got.next, reopen: false });
    }
    const e = store.get(d.id);
    if (w && e.list.some((x) => x.id === w)) e.current = w;
    const v = e.list.find((x) => x.id === e.current);
    if (!v?.snap) return null;
    e.reopen = true;
    return structuredClone(v.snap.panes ?? null);
  }

  function adopt(got) {
    const taken = takenIds();
    for (const v of got.list) {
      if (taken.has(v.id)) { const id = newId(taken); if (got.current === v.id) got.current = id; v.id = id; }
      taken.add(v.id);
      if (v.snap) v.snap = decodeSnap(snapWithoutMarks(v.snap));
    }
    return got;
  }
  function preload(prjId, raw) {
    if (store.has(prjId) || raw === undefined || raw === null) return false;
    const got = cleanViews(raw);
    if (!got) return false;
    adopt(got);
    store.set(prjId, { list: got.list, current: got.current, next: got.next, reopen: false });
    return true;
  }
  function want(prjId, id) { if (typeof id === 'string') wanted.set(prjId, id); else wanted.delete(prjId); }
  function dropUnloaded(prjId, id) {
    const e = store.get(prjId);
    const i = e ? e.list.findIndex((x) => x.id === id) : -1;
    if (i < 0 || e.list.length < 2) return null;
    if (e.current === id) e.current = (e.list[i + 1] ?? e.list[i - 1]).id;
    e.list.splice(i, 1);
    normalizeViewNumbers(e.list);
    e.next = Math.max(...e.list.map((v) => v.n)) + 1;
    if (wanted.get(prjId) === id) wanted.delete(prjId);
    ctx.nav?.dropView?.(`#/prj/${prjId}`, id);
    ext('drop', prjId, id);
    return { current: e.current, next: e.next, list: e.list.map((v) => ({ id: v.id, n: v.n, name: v.name ?? '', snap: v.snap ? encodeSnap(v.snap) : null })) };
  }

  function moveLines(d, move) {
    const keys = (list) => { if (!list) return list; const set = new Set(list); moveKeys(set, move); return Array.isArray(list) ? [...set] : set; };
    const pane = (x) => ({ ...movePlace(x, move), ...(x.expanded && { expanded: keys(x.expanded) }) });
    for (const { snap } of store.get(d.id)?.list ?? []) {
      if (!snap) continue;
      const { panes, place, fallback } = snap;
      snap.hash = moveHash(snap.hash, d.id, move);
      if (panes) {
        snap.panes = { ...pane(panes), ...(panes.sel && { sel: moveSel(panes.sel, move) }) };
        if (panes.upper) snap.panes.upper = pane(panes.upper);
      }
      for (const k of ['upper', 'lower']) {
        if (place?.[k]) place[k] = movePlace(place[k], move);
        if (fallback?.[k]?.line) fallback[k] = { ...fallback[k], line: move(fallback[k].line) };
      }
    }
  }

  function forget(prjId, quiet = false) {
    wanted.delete(prjId);
    stopScroll(prjId);
    store.delete(prjId);
    pending.delete(prjId);
    if (!quiet) ext('drop', prjId);
    if (inflight?.prj === prjId) abandon(inflight);
  }

  function closing(d) {
    if (!d?.project) return;
    capture(d);
    stopScroll(d.id);
    if (inflight?.prj === d.id) abandon(inflight);
  }
  function closed(prjId) {
    const e = store.get(prjId);
    if (e) e.reopen = true;
    ext('drop', prjId);
  }
  function opened(d) {
    const e = store.get(d.id);
    if (!e?.reopen) return;
    e.reopen = false;
    d.restoreView = true;
  }
  function reopen(d, { hash = null, bare = true } = {}) {
    const e = store.get(d.id);
    const stale = !!e?.stale;
    if (e) e.stale = false;
    const v = e?.list.find((x) => x.id === e.current);
    if (!v?.snap) return null;
    if (!bare && hash !== v.snap.hash) return stale && typeof hash === 'string' ? applySnap(d, v.snap, v.id, { at: hash }) : null;
    return applySnap(d, v.snap, v.id);
  }
  function applyPending(d, st, pane) {
    const m = pending.get(d.id);
    const p = m?.get(st.dev);
    if (!p?.[pane] || !st.model) return false;
    setView(st, pane, p[pane]);
    delete p[pane];
    if (!p.upper && !p.lower) m.delete(st.dev);
    return true;
  }
  function abandon(token) {
    if (!token) return;
    clearTimeout(token.timer);
    if (token === inflight) inflight = null;
    const d = P.data.get(token.prj);
    if (d && token.keepTree) d.keepTree = false;
    if (d?.fullRoute === token) d.fullRoute = null;
    if (d && token.co) d.pendingUpperCo = null;
    token.resolve();
  }
  function take(hash) {
    const shown = P.active ? P.data.get(P.active) : null;
    if (shown?.project && shows(shown) && sh.routeId(hash) !== shown.id) capture(shown);
    const f = inflight;
    if (!f) return null;
    if (!f.taken) {
      const d = P.data.get(f.prj);
      if (f.hash === hash && d?.fullRoute === f) {
        f.taken = true;
        f.step = ctx.navStep ?? null;
        clearTimeout(f.timer);
        d.fullRoute = null;
        return f;
      }
      abandon(f);
      return null;
    }
    if (sh.routeId(hash) !== f.prj || (ctx.navStep && ctx.navStep !== f.step)) abandon(f);
    return null;
  }
  const applying = (prjId) => !!inflight && inflight.prj === prjId;
  function routed(token) {
    if (!token) return;
    if (token !== inflight || sh.routeId(location.hash) !== token.prj) { abandon(token); return; }
    clearTimeout(token.timer);
    inflight = null;
    sh.navPlaceDone?.();
    const d = P.data.get(token.prj);
    if (d && token.co) d.pendingUpperCo = null;
    if (d && token.keepTree) d.keepTree = false;
    if (d?.project && P.active === d.id) { try { token.after?.(); } catch (err) { token.error = err; } }
    if (d?.project && P.active === d.id && d.lowerOpen) sh.focusPane(token.focus, !!token.inDevice);
    if (token.inDevice) { ctx.syncFocus?.(); ctx.renderProps?.(); }
    if (token.after) sh.refreshProgram?.();
    stopScroll();
    if (d?.project && P.active === d.id && token.scroll) {
      const runs = {};
      for (const pane of ['upper', 'lower']) {
        const sc = token.scroll[pane];
        if (sc && Object.keys(sc).length) runs[pane] = applyScroll(scrollHosts(d, pane), sc, { alive: () => shows(d) });
      }
      scrolling = { prj: d.id, runs };
    }
    if (d?.project) sh.savePanes(d);
    token.resolve();
  }
  function whenApplied() {
    const f = inflight;
    if (!f) return Promise.resolve();
    return new Promise((resolve) => {
      const timer = setTimeout(resolve, WAIT_MS);
      f.done.then(() => { clearTimeout(timer); resolve(); });
    });
  }

  return { moveLines, list, known, chosen, isStale, upperPanelOf, lowerPanelOf, describe, current, viewId: current, has, canAdd, capture, fillSize, add, duplicate, reorder, select, reapply, remove, forget, preload, want, dropUnloaded, dump, restore, closing, closed, opened, reopen, applyPending, take, routed, applying, whenApplied, scrollHosts };
}

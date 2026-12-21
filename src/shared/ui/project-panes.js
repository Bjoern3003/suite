import { PANELS } from './project-window.js';
import { tunnelsOf } from '../core/tunnels.js';
import { isFolderSel } from './project-search-folders.js';
import { findSpace } from '../core/buildings.js';
import { deviceLine, deviceSegment, findLine, findSegment } from '../core/topology.js';
import { splitDirOf } from './split-button.js';
import { ratioOf } from './split-ratio.js';
import { splitProjectHash } from './routes.js';
import { moveHash, movePlace, moverOfJump, moveKeys, moveSel } from '../core/topology-move.js';
import { nearestHash, nearestSel, nearestStep } from '../core/nearest-node.js';
import { BUILDING_SELS, FIXED_SELS, GROUP_SELS, PANEL_SELS, TOPOLOGY_SELS, extViewOf, hostsCatalog, isDevSel, rootOf } from './project-kit.js';
import { fitViews, canonJson, viewsWithoutMarks, paneEntryWithoutMarks } from '../core/project-views-format.js';
import { isDeviceTab, panelTabOf } from './panel-tab.js';
import { viewStorage } from '../platform/view-storage.js';
import { toolsEntry, applyToolsEntry } from './panel-switches.js';

const FREE_PANELS = ['catalog', 'products', 'advanced'];

export function createProjectPanes(sh) {
  const { ctx, P, RO } = sh;
  const isPanel = (v) => v === 'products' || PANELS.some((x) => x.value === v) || (!RO && !!extViewOf(ctx, v));
  const isFree = (v) => FREE_PANELS.includes(v) || !!extViewOf(ctx, v);
  const { B, F, G, SF } = sh;
  const { hashOf, selKey, stamp, writeHash } = sh;
  const tabKey = (...a) => sh.tabKey(...a);
  const { isActive } = sh;
  const loadAssocs = (...a) => sh.loadAssocs(...a);
  const loadDpts = (...a) => sh.loadDpts(...a);
  const loadGlobal = (...a) => sh.loadGlobal(...a);
  const openLowerDevice = (...a) => sh.openLowerDevice(...a);
  const renderBar = (...a) => sh.renderBar(...a);
  const renderPane = (...a) => sh.renderPane(...a);
  const renderWindow = (...a) => sh.renderWindow(...a);
  const routeProjects = (...a) => sh.routeProjects(...a);
  const syncLayout = (...a) => sh.syncLayout(...a);
  const tabArgOf = (...a) => sh.tabArgOf(...a);

  const act = (d) => (d.focus === 'lower' && d.lowerOpen ? d.lower : d);
  const panesOf = (d) => [d, ...(d.lowerOpen ? [d.lower] : [])];

  const VIEW_MS = 1000;
  const VIEW_BUDGET = 240 * 1024;
  const KEEPALIVE_BUDGET = 48 * 1024;
  const viewTimers = new Map();
  const viewPending = new Map();
  const viewSent = new Map();
  const viewState = new Map();
  const viewRetry = new Set();
  const viewLast = new Map();
  function readPanes() {
    if (RO) return {};
    try {
      const v = JSON.parse(viewStorage().getItem('openknx.prj.panes') || '{}');
      return v && typeof v === 'object' && !Array.isArray(v) ? v : {};
    } catch { return {}; }
  }
  function writePanes(all) {
    if (RO) return;
    try { viewStorage().setItem('openknx.prj.panes', JSON.stringify(all)); } catch { }
  }
  const withoutParents = (x) => JSON.stringify(x, (k, v) => (Array.isArray(v?.parents) ? null : v));
  const isLegacy = (e) => !!e && typeof e === 'object' && typeof e.panel === 'string';
  function saveSizes(d) {
    const h = d.lowerHeight || 0, w = d.lowerWidth || 0;
    const all = readPanes();
    const cur = all[d.id];
    if (cur && (cur.height || 0) === h && (cur.width || 0) === w) return;
    all[d.id] = isLegacy(cur) ? { ...cur, height: h, width: w } : { height: h, width: w };
    writePanes(all);
  }
  function trimLocal(id) {
    const all = readPanes();
    const cur = all[id];
    if (!isLegacy(cur)) return;
    all[id] = { height: cur.height || 0, width: cur.width || 0 };
    writePanes(all);
  }
  function flushView(id, { keepalive = false, pool = null } = {}) {
    if (viewState.get(id) !== 'ok') return Promise.resolve();
    clearTimeout(viewTimers.get(id));
    viewTimers.delete(id);
    const d = viewPending.get(id) ?? P.data?.get(id);
    viewPending.delete(id);
    if (!d?.lower) return Promise.resolve();
    let views;
    try { views = sh.views?.dump?.(d); } catch { views = null; }
    if (!views) return Promise.resolve();
    const entry = { views: fitViews(viewsWithoutMarks(views), VIEW_BUDGET) };
    const json = JSON.stringify(entry);
    const sent = viewSent.get(id);
    if (sent && (sent === json || withoutParents(JSON.parse(sent)) === withoutParents(entry))) return Promise.resolve();
    let ka = false;
    if (keepalive) {
      const budget = pool ?? { left: KEEPALIVE_BUDGET, first: id };
      ka = json.length <= budget.left;
      if (ka) budget.left -= json.length;
      else if (budget.first !== id) { viewPending.set(id, d); return Promise.resolve(); }
    }
    viewSent.set(id, json);
    const failed = () => { if (viewSent.get(id) === json) viewSent.delete(id); if (!viewPending.has(id)) viewPending.set(id, d); };
    try { return Promise.resolve(sh.api.projects.view.put(id, entry, { keepalive: ka })).then(() => trimLocal(id), failed); } catch { failed(); return Promise.resolve(); }
  }
  const flushAllViews = (o) => {
    const ids = new Set(viewPending.keys());
    for (const [id, st] of viewState) if (st === 'ok' && P.data?.get(id)?.project) ids.add(id);
    const first = ids.has(P.active) ? P.active : [...ids][0];
    const pool = { left: KEEPALIVE_BUDGET, first };
    for (const id of [first, ...[...ids].filter((x) => x !== first)]) if (id !== undefined) flushView(id, { ...o, pool });
  };
  if (!RO && typeof window !== 'undefined') {
    window.addEventListener('pagehide', () => flushAllViews({ keepalive: true }));
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') flushAllViews({ keepalive: true }); });
  }
  function retryView(id) {
    if (viewRetry.has(id) || !sh.api.projects?.view) return;
    viewRetry.add(id);
    Promise.resolve(sh.api.projects.view.get(id)).then((v) => {
      viewRetry.delete(id);
      if (!viewState.has(id)) return;
      if (v && typeof v === 'object' && Object.keys(v).length) return;
      viewState.set(id, 'ok');
      if (viewPending.has(id)) { clearTimeout(viewTimers.get(id)); viewTimers.set(id, setTimeout(() => flushView(id), VIEW_MS)); }
    }, () => { viewRetry.delete(id); });
  }
  function savePanes(x) {
    const d = rootOf(x);
    if (!d?.lower) return;
    if (RO) return;
    if (sh.views?.applying?.(d.id)) return;
    saveSizes(d);
    viewLast.set(d.id, JSON.parse(JSON.stringify(paneEntry(d))));
    if (viewState.has(d.id) && viewState.get(d.id) !== 'ok') retryView(d.id);
    viewPending.set(d.id, d);
    clearTimeout(viewTimers.get(d.id));
    viewTimers.set(d.id, setTimeout(() => flushView(d.id), VIEW_MS));
  }
  const sizeOf = (v) => (Number.isFinite(v) && v > 0 ? Math.round(v) : 0);
  const isSize = (v) => Number.isFinite(v) && v >= 0;
  function paneEntry(d) {
    const lo = d.lower;
    return { devTab: panelTabOf(lo), open: !!d.lowerOpen, dir: d.lowerDir, height: sizeOf(d.lowerHeight), width: sizeOf(d.lowerWidth), ratioH: ratioOf(d.lowerRatioH), ratioV: ratioOf(d.lowerRatioV), treeUpper: sizeOf(d.treeUpperW), treeLower: sizeOf(d.treeLowerW), panel: lo.panel, focus: d.focus, sel: lo.sel, expanded: [...lo.expanded],
      center: lo.center, tableSel: lo.tableSel, lineSel: lo.lineSel, spaceSel: lo.spaceSel, funcSel: lo.funcSel, tradeSel: lo.tradeSel, gaSel: lo.gaSel, entrySel: lo.entrySel,
      pcatSel: lo.pcatSel, prevPanel: lo.prevPanel, upperPanel: d.panel, upperPrev: d.prevPanel, upperPcat: d.pcatSel, catTab: d.catTab ?? null,
      ...toolsEntry(ctx, lo),
      ...(d.swapped && { swapped: true }),
      upper: upperState(d, viewLast.get(d.id)?.upper) };
  }
  function upperState(d, prev) {
    const main = typeof d.lastHash === 'string' ? splitProjectHash(d.lastHash).main : null;
    const own = main === `#/prj/${d.id}` || !!main?.startsWith(`#/prj/${d.id}/`);
    let co = null;
    if (isDevSel(d.sel) && d.sel.tunnel === undefined) {
      const st = ctx.tabs?.find((v) => v.key === tabKey(d.id, d.sel.dev))?.state;
      if (st?.tab === 'coms' && typeof st.highlightCo === 'string') co = { dev: d.sel.dev, id: st.highlightCo };
    }
    return { hash: own ? main : prev?.hash ?? null, devTab: panelTabOf(d), expanded: [...d.expanded], center: d.center, tableSel: d.tableSel, lineSel: d.lineSel, spaceSel: d.spaceSel, funcSel: d.funcSel,
      tradeSel: d.tradeSel, gaSel: d.gaSel, entrySel: d.entrySel, co, ...toolsEntry(ctx, d) };
  }
  function forgetPanes(id) {
    clearTimeout(viewTimers.get(id));
    for (const m of [viewTimers, viewPending, viewSent, viewLast, viewState]) m.delete(id);
    viewRetry.delete(id);
    sh.views?.forget?.(id);
    const all = readPanes();
    if (!(id in all)) return;
    delete all[id];
    writePanes(all);
  }
  function selValid(d, sel) {
    if (!sel || typeof sel !== 'object') return false;
    if (RO && (FIXED_SELS.includes(sel.kind) || isFolderSel(sel))) return false;
    if (sel.kind === 'root' || FIXED_SELS.includes(sel.kind)) return true;
    if (isFolderSel(sel)) return SF.valid(sel);
    if (F.owns(sel)) return F.valid(d, sel);
    if (sel.kind === 'line') return typeof sel.line === 'string' && !!findLine(d.project.topology, sel.line);
    if (sel.kind === 'segment') return typeof sel.line === 'string' && findSegment(findLine(d.project.topology, sel.line), sel.segment) !== null;
    if (sel.kind === 'space') return typeof sel.space === 'string' && !!findSpace(d.project.buildings, sel.space);
    if (sel.kind === 'ga') return typeof sel.ga === 'string' && !!G.find(d, sel.ga);
    if (sel.kind === 'dev' || sel.kind === 'page') {
      const dv = typeof sel.dev === 'string' ? d.project.devices.find((x) => x.id === sel.dev) : null;
      return !!dv && (sel.tunnel === undefined || (Number.isInteger(sel.tunnel) && sel.tunnel >= 0 && sel.tunnel < tunnelsOf(dv).length));
    }
    return false;
  }
  function restorePanes(d, view = null) {
    if (RO) return;
    clearTimeout(viewTimers.get(d.id));
    viewTimers.delete(d.id);
    viewPending.delete(d.id);
    const local = readPanes()[d.id];
    const failed = view === null;
    const known = !failed && !!view && typeof view === 'object' && !Array.isArray(view) && Object.keys(view).length > 0;
    const keep = failed || view === undefined || (viewSent.has(d.id) && canonJson(JSON.parse(viewSent.get(d.id))) === canonJson(known ? view : {}));
    const fromViews = sh.views?.restore?.(d, known ? view.views : undefined, { keep });
    const panes = isLegacy(fromViews) ? fromViews : null;
    const onServer = !panes && isLegacy(view);
    const seed = !failed && !known && !panes && isLegacy(local);
    const mine = (k) => (panes && isSize(panes[k]) ? panes[k] : local?.[k]);
    const s = panes ? { ...panes, height: mine('height'), width: mine('width') } : onServer ? { ...paneEntryWithoutMarks(view), height: mine('height'), width: mine('width') } : seed ? paneEntryWithoutMarks(local) : { height: local?.height, width: local?.width };
    if (view !== undefined) viewState.set(d.id, failed ? 'failed' : 'ok');
    if (known) { viewSent.set(d.id, JSON.stringify(view)); trimLocal(d.id); } else if (!failed && view !== undefined) viewSent.delete(d.id);
    if (panes || onServer) viewLast.set(d.id, panes ?? view);
    else if (seed) viewLast.set(d.id, local);
    if (!isLegacy(s)) {
      d.lowerHeight = Number.isFinite(s?.height) && s.height > 0 ? Math.round(s.height) : 0;
      d.lowerWidth = Number.isFinite(s?.width) && s.width > 0 ? Math.round(s.width) : 0;
      if (ctx.split) { d.lowerOpen = true; d.lowerDir = splitDirOf(ctx.splitDir); savePanes(d); }
      return;
    }
    d.lowerHeight = Number.isFinite(s.height) && s.height > 0 ? Math.round(s.height) : 0;
    d.lowerWidth = Number.isFinite(s.width) && s.width > 0 ? Math.round(s.width) : 0;
    applyPaneEntry(d, s);
  }
  function applyPaneEntry(d, s) {
    if (isSize(s.height)) d.lowerHeight = Math.round(s.height);
    if (isSize(s.width)) d.lowerWidth = Math.round(s.width);
    d.lowerRatioH = ratioOf(s.ratioH);
    d.lowerRatioV = ratioOf(s.ratioV);
    d.treeUpperW = isSize(s.treeUpper) ? Math.round(s.treeUpper) : 0;
    d.treeLowerW = isSize(s.treeLower) ? Math.round(s.treeLower) : 0;
    applyPaneRest(d, s);
  }
  function applyPaneRest(d, s) {
    const lo = d.lower;
    d.swapped = s.swapped === true;
    applyToolsEntry(ctx, lo, s, 'split');
    applyToolsEntry(ctx, d, s.upper, 'main');
    if (isPanel(s.panel)) lo.panel = s.panel;
    if (isPanel(s.upperPanel)) d.panel = s.upperPanel;
    if (isPanel(s.upperPrev)) d.prevPanel = s.upperPrev;
    if (typeof s.upperPcat === 'string') d.pcatSel = s.upperPcat;
    if (s.catTab === 'catalog' || s.catTab === 'products') d.catTab = s.catTab;
    if (isPanel(s.prevPanel)) lo.prevPanel = s.prevPanel;
    if (typeof s.pcatSel === 'string') lo.pcatSel = s.pcatSel;
    d.devTab = isDeviceTab(s.upper?.devTab) ? s.upper.devTab : null;
    lo.devTab = isDeviceTab(s.devTab) ? s.devTab : null;
    if (d.panel === 'products' && lo.panel === 'products') lo.panel = lo.prevPanel && !hostsCatalog(lo.prevPanel) ? lo.prevPanel : 'buildings';
    if (!d.catTab && s.catTab === undefined) { const k = [d.panel, s.open ? lo.panel : null].find((p) => p && hostsCatalog(p)); if (k) d.catTab = k; }
    const u = s.upper;
    if (u && typeof u === 'object' && !Array.isArray(u)) {
      if (Array.isArray(u.expanded)) d.expanded = new Set(u.expanded.filter((k) => typeof k === 'string'));
      d.restoreUpper = u;
    }
    if (Array.isArray(s.expanded)) lo.expanded = new Set(s.expanded.filter((k) => typeof k === 'string'));
    for (const k of ['center', 'tableSel', 'lineSel', 'spaceSel', 'funcSel', 'tradeSel', 'gaSel', 'entrySel']) if (typeof s[k] === 'string') lo[k] = s[k];
    d.lowerDir = splitDirOf(s.dir);
    const free = isFree(lo.panel);
    applySel(lo, !free && selValid(d, s.sel) ? s.sel : { kind: 'root' }, { keepMarks: true });
    d.lowerOpen = !!s.open;
    if (d.lowerOpen) lo.centerMid = true;
    if (d.lowerOpen && lo.sel.kind !== 'root') lo.centerSel = true;
    d.focus = d.lowerOpen && s.focus === 'lower' ? 'lower' : 'upper';
  }

  const hasNodeKey = (nodes, key) => nodes.some((v) => v.key === key || hasNodeKey(v.kids ?? [], key));
  const hasDeviceTree = (x) => x.panel === 'topology' || x.panel === 'buildings';
  const deviceViewOf = (x) => (x.prevPanel === 'topology' || x.prevPanel === 'buildings' ? x.prevPanel : 'buildings');
  function revealDeviceLine(x, dv) {
    const line = deviceLine(dv);
    if (!line) { x.expanded.delete('search:closed'); x.expanded.add('none'); return; }
    x.expanded.add(`line:${line.split('.')[0]}.0`).add(`line:${line}`);
    if (deviceSegment(dv)) x.expanded.add(`segment:${line}:${deviceSegment(dv)}`);
  }
  const koOf = (x) => (Object.hasOwn(x, 'treeKo') ? x.treeKo : null);

  function applySel(x, sel, { keepMarks = false } = {}) {
    if (!keepMarks && selKey(sel) !== selKey(x.sel)) { if (Object.hasOwn(x, 'assocSel')) x.assocSel = null; if (Object.hasOwn(x, 'assocMarks')) x.assocMarks = null; x.lineSel = null; x.spaceSel = null; x.funcSel = null; x.tradeSel = null; x.gaSel = null; x.gaMarks = null; x.center = x.pendingTableSel ? 'devices' : null; x.tableSel = x.pendingTableSel ?? null; }
    if (selKey(sel) !== selKey(x.sel)) {
      if (x.multiKeepFor !== selKey(sel)) { x.treeMulti = null; x.tunnelMulti = null; x.gaTreeMulti = null; }
      x.multiKeepFor = null;
    }
    x.pendingTableSel = null;
    const sameSel = selKey(sel) === selKey(x.sel);
    if (koOf(x) && !(sel.kind === 'dev' && sel.tunnel === undefined && x.treeKo.split(':')[1] === sel.dev)) x.treeKo = null;
    x.sel = sel;
    const follow = (p) => { if (x.panel !== p) { if (!hostsCatalog(x.panel)) x.prevPanel = x.panel; x.panel = p; } };
    if (BUILDING_SELS.includes(sel.kind)) follow('buildings');
    if (TOPOLOGY_SELS.includes(sel.kind)) follow('topology');
    if (GROUP_SELS.includes(sel.kind)) follow('groups');
    const assocsRunning = sameSel && x.assocsBusy && x.assocs?.ga === sel.ga && x.assocsGen === sh.api?.writeGeneration?.();
    if (sel.kind === 'ga') { if (!assocsRunning) loadAssocs(x); }
    if (sel.kind === 'fga') { if (!assocsRunning) loadAssocs(x); loadDpts(x); }
    if (sel.kind === 'func') loadDpts(x);
    if (x.panel === 'groups') loadDpts(x);
    if (isDevSel(sel) && !hasDeviceTree(x)) follow(deviceViewOf(x));
    revealSel(x, sel);
  }

  function settleTreePick(x) {
    x.selNonce = (Object.hasOwn(x, 'selNonce') ? x.selNonce : 0) + 1;
  }

  function revealSel(x, sel) {
    if (rootOf(x).keepTree) return;
    if (sel.kind === 'space') B.reveal(x, sel.space);
    if (isFolderSel(sel) || FIXED_SELS.includes(sel.kind)) x.expanded.delete('search:closed');
    if (F.owns(sel)) F.reveal(x, sel);
    if (sel.kind === 'ga') G.reveal(x, sel.ga);
    if (isDevSel(sel) && x.panel === 'buildings') { const dv = x.project.devices.find((v) => v.id === sel.dev); if (dv?.space) { B.reveal(x, dv.space); x.expanded.add(`space:${dv.space}`); } }
    if (isDevSel(sel) && x.panel === 'topology') { const dv = x.project.devices.find((v) => v.id === sel.dev); if (dv) revealDeviceLine(x, dv); }
    if (sel.kind === 'segment') x.expanded.add('line:0.0').add(`line:${sel.line.split('.')[0]}.0`).add(`line:${sel.line}`);
    if (sel.kind === 'dev' && sel.tunnel !== undefined) x.expanded.add(`dev:${sel.dev}`);
  }

  function showDevice(x, devId, { trade = null } = {}) {
    const d = rootOf(x);
    const dv = d.project.devices.find((v) => v.id === devId);
    if (!dv) return false;
    for (const q of [d, d.lower]) {
      if (!q?.expanded) continue;
      revealDeviceLine(q, dv);
      if (dv.space) { B.reveal(q, dv.space); q.expanded.add(`space:${dv.space}`); }
      if (trade) { F.reveal(q, { kind: 'trade', trade }); q.expanded.add(`trade:${trade}`); } else if (!dv.space) q.expanded.add('noroom');
    }
    x.tradeFocus = trade ? { dev: devId, trade } : null;
    const sel = { kind: 'dev', dev: devId };
    if (isDevSel(x.sel) && x.sel.tunnel === undefined && x.sel.dev === devId && devShown(x, x.sel)) {
      x.revealNonce = (Object.hasOwn(x, 'revealNonce') ? x.revealNonce : 0) + 1;
      savePanes(d);
      if (x === d) renderWindow(d); else renderPane(x);
      return true;
    }
    keepStatusOnOpen(d, dv);
    nav(x, sel);
    return true;
  }

  function keepStatusOnOpen(d, dv) {
    if (!dv.appId) return;
    const entry = sh.entryOf(d, dv);
    if (entry) sh.deviceState(d, dv, entry).openMark = sh.statusMark() - 1;
  }

  function nav(x, sel) {
    const d = rootOf(x);
    if (P.active !== d.id) return;
    sh.noteLeave(x, { soft: true });
    if (x === d) {
      const h = stamp(d, hashOf(d.id, sel, selKey(sel) === selKey(d.sel) ? tabArgOf(d) : undefined));
      const before = d.routePending;
      if (location.hash !== h) { location.hash = h; d.routePending = location.hash; if (before && before !== d.routePending) d.routeLost = true; if (P.keySel) P.keyNavHash = location.hash; return; }
      P.leave = null;
      if (!isDevSel(sel) || devShown(d, sel)) { if (selKey(sel) === selKey(d.sel)) settleTreePick(d); renderWindow(d); ctx.renderProps(); return; }
      routeProjects(h);
      return;
    }
    applySel(x, sel);
    d.pendingLowerPart = null;
    if (isDevSel(sel)) {
      d.focus = 'lower';
      P.win?.update({ focus: 'lower' });
    }
    savePanes(d);
    renderPane(x);
    if (isDevSel(sel)) openLowerDevice(d, sel);
    ctx.renderProps();
    const before = location.hash;
    writeHash(d);
    if (location.hash === before) P.leave = null;
    if (P.keySel && location.hash !== before) P.keyNavHash = location.hash;
  }
  function devShown(x, sel) {
    const d = rootOf(x);
    if (x.isLower) return P.lowerState?.prj === d.id && P.lowerState.dev === sel.dev && !!P.lowerArea?.alive;
    return ctx.view === 'device' && P.upperState?.prj === d.id && P.upperState.dev === sel.dev;
  }
  function foldersChanged(d) {
    const gone = (sel) => isFolderSel(sel) && !SF.valid(sel);
    let hashed = false;
    for (const x of P.data.values()) {
      if (!x.project) continue;
      if (gone(x.lower.sel)) applySel(x.lower, { kind: 'root' });
      if (!gone(x.sel)) continue;
      if (isActive(x.id)) hashed = retarget(x, gone, () => ({ kind: 'root' })) || hashed;
      else applySel(x, { kind: 'root' });
    }
    const cur = d?.project ? rootOf(d) : null;
    if (!hashed && cur && isActive(cur.id)) { renderWindow(cur); ctx.renderProps(); }
  }
  function retarget(d, pred, to, { keep = false } = {}) {
    let hash = false;
    const here = shownHere(d);
    const low = pred(d.lower.sel);
    const up = pred(d.sel);
    if (low) applySel(d.lower, to(d.lower.sel), { keepMarks: keep });
    const away = here && sh.routeAway(d) ? sh.pendingSel(d) : null;
    const want = away ?? d.sel;
    if (here && (pred(want) || (away && low))) {
      const h = stamp(d, pred(want) ? hashOf(d.id, to(want), keep && !away ? tabArgOf(d) : undefined) : splitProjectHash(location.hash).main);
      if (location.hash !== h) { location.hash = h; hash = true; if (away) d.routePending = location.hash; }
    }
    if (up && (away || keep || !here)) applySel(d, to(d.sel), { keepMarks: keep });
    if (here ? low && !hash && !away : low || up) fixHash(d);
    savePanes(d);
    return hash;
  }
  const shownHere = (d) => isActive(d.id) && sh.inProject(location.hash, d.id);
  function fixHash(d) {
    const here = shownHere(d);
    const old = here ? location.hash : d.lastHash;
    const h = sh.fullHash(d);
    if (typeof old !== 'string' || old === h) return;
    if (here) sh.replaceHash(h);
    const history = here ? ctx.nav : ctx.nav?.of?.(`prj:${d.id}`);
    if (history?.current?.()?.hash === old) history.mark({ hash: h });
    d.lastHash = h;
    if (here) sh.noteRouted(d.id);
  }

  function moveLineMarks(d, move) {
    for (const x of [d, d.lower]) {
      if (x.lineSel) x.lineSel = move(x.lineSel);
      moveKeys(x.expanded, move);
    }
  }
  function moveLineSteps(d, move) {
    ctx.nav?.rewriteAll?.(`#/prj/${d.id}`, (e) => ({ hash: moveHash(e.hash, d.id, move), ...(e.place && { place: movePlace(e.place, move) }) }));
    sh.views?.moveLines?.(d, move);
    savePanes(d);
    ctx.updateNavButtons?.();
  }
  const nearest = (d, sel) => nearestSel(rootOf(d).project, sel, { gone: rootOf(d).gone });
  const nodeGone = (d, sel) => nearest(d, sel) !== sel;
  function dropGoneSteps(d, { all = false } = {}) {
    let any = false;
    ctx.nav?.rewriteAll?.(`#/prj/${d.id}`, (e) => { const to = nearestStep(d.project, e, d.id, { gone: d.gone, all }); any ||= 'hash' in to; return to; });
    if (any) ctx.updateNavButtons?.();
  }
  const stepTarget = (d, hash) => (d?.project ? nearestHash(d.project, hash, d.id, { gone: d.gone, all: true }) : hash);
  function followHistory(d, jump) {
    const move = moverOfJump(d.project.topology, jump);
    if (move) moveLineMarks(d, move);
    const to = (sel) => nearest(d, move ? moveSel(sel, move) : sel);
    const changed = (sel) => to(sel) !== sel;
    const follow = (x) => applySel(x, to(x.sel), { keepMarks: !!move && moveSel(x.sel, move) !== x.sel });
    const away = shownHere(d) && sh.routeAway(d) ? sh.pendingSel(d) : null;
    const low = changed(d.lower.sel);
    const up = changed(d.sel);
    if (low) follow(d.lower);
    if (up) follow(d);
    if (away && (low || changed(away))) {
      const h = stamp(d, changed(away) ? hashOf(d.id, to(away)) : splitProjectHash(location.hash).main);
      if (location.hash !== h) { location.hash = h; d.routePending = location.hash; }
    } else if (!away && (low || up)) fixHash(d);
    if (move) moveLineSteps(d, move);
    dropGoneSteps(d);
  }

  function toggleSplit(d) { setSplitMode(d, d.lowerOpen ? 'off' : d.lowerDir); }
  function setSplitMode(d, mode) {
    if (!d) return;
    if (mode === 'off') { if (d.lowerOpen) setLower(d, null); return; }
    const dir = splitDirOf(mode);
    if (d.lowerOpen) {
      if (dir === d.lowerDir) return;
      d.lowerDir = dir;
      savePanes(d);
      P.win.update({ lowerDir: dir, lowerHeight: d.lowerHeight, lowerWidth: d.lowerWidth, lowerRatioH: d.lowerRatioH ?? null, lowerRatioV: d.lowerRatioV ?? null });
      renderBar(d);
      return;
    }
    d.lowerDir = dir;
    const lo = d.lower;
    let kind = lo.panel;
    if (kind === 'products' && d.panel === 'products') kind = lo.prevPanel && !hostsCatalog(lo.prevPanel) ? lo.prevPanel : 'buildings';
    d.focus = 'lower';
    const tab = d.catTab;
    setLower(d, kind);
    if (kind === 'products' && d.catTab !== tab) { d.catTab = tab; savePanes(d); }
  }

  function setLower(x, panel) {
    const d = rootOf(x);
    if (!panel) {
      d.lowerOpen = false;
      if (d.focus === 'lower') d.focus = 'upper';
    } else {
      const lo = d.lower;
      d.lowerOpen = true;
      setPanel(lo, panel);
    }
    savePanes(d);
    sh.syncTabIcons?.(d.id);
    renderWindow(d, panel === 'products' ? null : 'lower');
    syncLayout();
    ctx.renderProps();
    writeHash(d);
  }
  function setPanel(x, v) {
    const r = setPanelRun(x, v);
    sh.syncTabIcons?.(rootOf(x).id);
    return r;
  }
  const selFits = (x, sel) => (isFree(x.panel) ? sel.kind === 'root' : !Object.entries(PANEL_SELS).some(([k, list]) => k !== x.panel && list.includes(sel.kind)) && !(isDevSel(sel) && !hasDeviceTree(x)));
  function setPanelRun(x, v) {
    const d = rootOf(x);
    if (x.panel !== v && !hostsCatalog(x.panel)) x.prevPanel = x.panel;
    x.panel = v;
    if (hostsCatalog(v)) d.catTab = v;
    if (v === 'catalog') loadGlobal(x);
    if (v === 'groups') loadDpts(x);
    if (v === 'products') {
      const o = x.isLower ? d : d.lower;
      if (o.panel === 'products') {
        o.panel = o.prevPanel && !hostsCatalog(o.prevPanel) ? o.prevPanel : 'buildings';
        if (o.panel === 'groups') loadDpts(o);
        if (o.panel === 'catalog') loadGlobal(o);
      }
      ctx.catalog.render();
    }
    const other = !selFits(x, x.isLower ? x.sel : sh.upperSel(d));
    if (x.isLower && other) { applySel(x, { kind: 'root' }); x.panel = v; return false; }
    return other;
  }

  return { act, panesOf, savePanes, paneEntry, applyPaneEntry, flushView, forgetPanes, selValid, restorePanes, hasNodeKey, hasDeviceTree, deviceViewOf, revealDeviceLine, showDevice, koOf, applySel, settleTreePick, revealSel, nav, devShown, foldersChanged, moveLineSteps, dropGoneSteps, stepTarget, nearest, nodeGone, retarget, moveLineMarks, followHistory, toggleSplit, setSplitMode, setLower, setPanel };
}

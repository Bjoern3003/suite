import { PANELS } from './project-window.js';
import { isFolderSel } from './project-search-folders.js';
import { devicePart, applyDevicePart, splitProjectHash, upperHashOf } from './routes.js';
import { replaceUrl } from './nav-control.js';
import { FIXED_SELS, PANEL_SELS, ROUTE, RO_PANELS, extViewsOf, isDevSel, rootOf } from './project-kit.js';
import { tabFor } from './panel-tab.js';

export function createProjectHash(sh) {
  const { ctx, P, RO, tabKey } = sh;
  const { F, SF } = sh;
  const applySel = (...a) => sh.applySel(...a);
  const centerOf = (...a) => sh.centerOf(...a);
  const centerTabsOf = (...a) => sh.centerTabsOf(...a);
  const devShown = (...a) => sh.devShown(...a);
  const openLowerDevice = (...a) => sh.openLowerDevice(...a);
  const renderLowerDevice = (...a) => sh.renderLowerDevice(...a);
  const renderWindow = (...a) => sh.renderWindow(...a);
  const routeProjects = (...a) => sh.routeProjects(...a);
  const savePanes = (...a) => sh.savePanes(...a);
  const selValid = (...a) => sh.selValid(...a);
  const setPanel = (...a) => sh.setPanel(...a);
  const syncLayout = (...a) => sh.syncLayout(...a);
  const tabArgOf = (...a) => sh.tabArgOf(...a);

  const inProject = (hash, id) => hash === `#/prj/${id}` || hash.startsWith(`#/prj/${id}/`);
  const projectShown = () => {
    const d = P.data.get(P.active);
    return d && (ctx.view === 'project' || (ctx.view === 'device' && ctx.S?.prj === P.active)) && inProject(location.hash, P.active) ? d : null;
  };
  const replaceHash = (h) => { if (ctx.replaceHash) ctx.replaceHash(h); else replaceUrl(h); };
  const redirect = (h0, orig = null) => {
    const sp = orig ? splitProjectHash(orig) : null;
    const h = sp && sp.lower !== null ? `${h0}${sp.view ? `/view/${sp.view}` : ''}/lower${sp.lower}` : stampFor(h0);
    replaceHash(h); return /^#\/prj(\/|$)/.test(h) ? routeProjects(h) : (ctx.routeView ?? ctx.route)?.(); };
  const stateOpen = (st) => !!st?.model && !st.saveBlocked && ctx.tabs.some((x) => x.state === st);
  const stateFor = (id, dev) => { const st = ctx.tabs.find((x) => x.key === tabKey(id, dev))?.state; return stateOpen(st) ? st : null; };
  const partFor = (x, st, V, shown) => (shown ? devicePart(V) : devicePart({ tab: tabFor(x, st, V), selected: V.selected, mem: V.mem }));
  const upperPart = (id, dev) => {
    const st = stateFor(id, dev);
    const d = P.data.get(id);
    return st ? partFor(d, st, st, P.upperState === st && ctx.view === 'device') : '';
  };
  const routeId = (h) => ROUTE.exec(splitProjectHash(h).main)?.[1];
  function noteRouted(id) {
    P.routedHash = location.hash;
    P.routedMainId = id;
    P.routedMain = upperHashOf(location.hash);
    const d = P.data.get(id);
    if (d?.project) sh.notePanelTabs?.(d);
    if (d?.project && !d.fresh) savePanes(d);
  }
  const decodePart = (x) => { try { return decodeURIComponent(x); } catch { return null; } };
  const hasDevice = (hash, id, dev, partOnly) => {
    const sp = splitProjectHash(hash);
    const test = (path, base) => (partOnly ? path.startsWith(`${base}/`) && /^(page|coms|channels|memory|ext)(\/|$)/.test(path.slice(base.length + 1)) : path === base || path.startsWith(`${base}/`));
    return (inProject(sp.main, id) && test(sp.main, `#/prj/${id}/dev/${dev}`)) || (sp.lower !== null && inProject(sp.main, id) && test(sp.lower, `/dev/${dev}`));
  };
  const forgetDevicePart = (id, dev) => {
    ctx.nav?.removeWhere((e) => hasDevice(e.hash, id, dev, true));
    ctx.updateNavButtons?.();
  };
  const forgetDevice = (id, dev) => {
    ctx.nav?.removeWhere((e) => hasDevice(e.hash, id, dev, false));
    ctx.updateNavButtons?.();
  };
  const forgetNav = (id) => { P.gone?.delete(id); ctx.nav?.drop(ctx.nav.keyOf(`#/prj/${id}`)); ctx.updateNavButtons?.(); };

  function selKey(sel) {
    if (FIXED_SELS.includes(sel.kind)) return sel.kind;
    if (F.owns(sel)) return F.keyOf(sel);
    if (isFolderSel(sel)) return SF.keyOf(sel);
    if (sel.kind === 'ga') return `ga:${sel.ga}`;
    if (sel.kind === 'space') return `space:${sel.space}`;
    if (sel.kind === 'line') return `line:${sel.line}`;
    if (sel.kind === 'segment') return `segment:${sel.line}:${sel.segment}`;
    if (sel.kind === 'dev' && sel.tunnel !== undefined) return `tunnel:${sel.dev}:${sel.tunnel}`;
    if (sel.kind === 'dev') return `dev:${sel.dev}`;
    if (sel.kind === 'page') return `dev:${sel.dev}`;
    return null;
  }

  const hashOf = (id, sel, tab) => {
    const base = hashBase(id, sel);
    return tab && sel.kind !== 'dev' && sel.kind !== 'page' ? `${base}/tab/${encodeURIComponent(tab)}` : base;
  };
  const hashBase = (id, sel, devPart = (dev) => upperPart(id, dev)) => {
    if (FIXED_SELS.includes(sel.kind)) return `#/prj/${id}/${sel.kind}`;
    if (isFolderSel(sel)) return `#/prj/${id}/${sel.kind}/${sel.folder}`;
    if (sel.kind === 'trades') return `#/prj/${id}/trades`;
    if (sel.kind === 'trade') return `#/prj/${id}/trade/${sel.trade}`;
    if (sel.kind === 'func') return `#/prj/${id}/func/${sel.func}`;
    if (sel.kind === 'fga') return `#/prj/${id}/func/${sel.func}/ga/${sel.ga}`;
    if (sel.kind === 'ga') return `#/prj/${id}/ga/${sel.ga}`;
    if (sel.kind === 'space') return `#/prj/${id}/space/${sel.space}`;
    if (sel.kind === 'line') return `#/prj/${id}/line/${sel.line}`;
    if (sel.kind === 'segment') return `#/prj/${id}/line/${sel.line}/seg/${sel.segment}`;
    if (sel.kind === 'dev' && sel.tunnel !== undefined) return `#/prj/${id}/dev/${sel.dev}/tunnel/${sel.tunnel}`;
    if (sel.kind === 'dev') return `#/prj/${id}/dev/${sel.dev}${devPart(sel.dev)}`;
    if (sel.kind === 'page') return `#/prj/${id}/dev/${sel.dev}/page/${encodeURIComponent(sel.page)}`;
    return `#/prj/${id}`;
  };

  const derivedPanel = (sel) => Object.entries(PANEL_SELS).find(([, list]) => list.includes(sel?.kind))?.[0] ?? null;
  const viewSuffix = (panel, sel) => {
    if (!panel || derivedPanel(sel)) return '';
    if (isDevSel(sel)) return panel === 'topology' ? '/view/topology' : '';
    return panel !== 'buildings' ? `/view/${panel}` : '';
  };
  const viewKeys = () => [...PANELS.map((x) => x.value), 'products', ...(RO ? [] : extViewsOf(ctx).map((x) => x.value))];
  const viewFits = (sel, view) => viewKeys().includes(view) && (!RO || RO_PANELS.some((x) => x.value === view))
    && (derivedPanel(sel) ? derivedPanel(sel) === view : isDevSel(sel) ? ['buildings', 'topology'].includes(view) : true);
  const lowerPart = (d) => {
    const lo = d.lower;
    const sel = lo.sel.kind === 'page' && stateFor(d.id, lo.sel.dev) ? { kind: 'dev', dev: lo.sel.dev } : lo.sel;
    const st = sel.kind === 'dev' && sel.tunnel === undefined ? stateFor(d.id, sel.dev) : null;
    const base = hashBase(d.id, sel, () => (st ? partFor(lo, st, st.split, P.lowerState === st) : '')).slice(`#/prj/${d.id}`.length);
    const tab = sel.kind !== 'dev' && sel.kind !== 'page' ? tabArgOf(lo) : undefined;
    return `/lower${base}${tab ? `/tab/${encodeURIComponent(tab)}` : ''}${viewSuffix(lo.panel, sel)}`;
  };
  const stamp = (d, h) => {
    const sel = selOfHash(h) ?? d.sel;
    const panel = isDevSel(sel) && !sh.hasDeviceTree(d) ? sh.deviceViewOf(d) : d.panel;
    return `${h}${viewSuffix(panel, sel)}${d.lowerOpen ? lowerPart(d) : ''}`;
  };
  const stampFor = (h) => { const d = P.data.get(routeId(h)); return d?.project ? stamp(d, h) : h; };
  const fullMain = (d) => hashOf(d.id, d.sel.kind === 'page' && upperPart(d.id, d.sel.dev) ? { kind: 'dev', dev: d.sel.dev } : d.sel, tabArgOf(d));
  const fullHash = (d) => stamp(d, fullMain(d));
  function lowerHash(d) {
    const own = !!ctx.navStep?.own;
    const sel = pendingSel(d);
    if (!sel || !(routeAway(d) || (P.routedMainId === d.id && P.routedMain !== upperHashOf(location.hash)))) return fullHash(d);
    const bare = own && !splitProjectHash(location.hash).view && !derivedPanel(sel);
    return `${upperHashOf(location.hash)}${bare ? '/view/buildings' : ''}${d.lowerOpen ? lowerPart(d) : ''}`;
  }
  function writeHash(d, { upper = null } = {}) {
    if (!d || P.active !== d.id || (ctx.view !== 'project' && ctx.view !== 'device')) return;
    if (!upper) d.lowerRestore = null;
    const h = !upper ? lowerHash(d) : stamp(d, upper.sel === d.sel ? fullMain(d) : hashOf(d.id, upper.sel, upper.tab));
    if (location.hash === h) return;
    if (!upper) ctx.navKeepStep?.();
    location.hash = h;
  }
  const upperSel = (d) => (routeAway(d) ? pendingSel(d) : d.sel);
  function parseLower(d, spec) {
    let rest = spec;
    let view = null;
    let tab = null;
    const mv = /\/view\/([a-z]+)$/.exec(rest);
    if (mv) { view = mv[1]; rest = rest.slice(0, mv.index); }
    const mt = /\/tab\/([^/]+)$/.exec(rest);
    if (mt) { tab = decodePart(mt[1]); rest = rest.slice(0, mt.index); }
    const m = ROUTE.exec(`#/prj/${d.id}${rest}`);
    if (!m) return { sel: { kind: 'root' }, view, tab, part: null };
    const [, , sub, line, space, ga, dev, page, tunnel, devTab, devKey, func, fga, trade] = m;
    const sel = selFromRoute(sub, line, space, ga, dev, page, func, fga, trade, tunnel);
    const pk = page ? decodePart(page) : null;
    const kp = devKey ? decodePart(devKey) : null;
    const part = pk !== null ? { tab: 'params', key: pk } : devTab === 'ext' ? (kp ? { tab: `ext:${kp}`, key: null } : null) : devTab && devTab !== 'app' && (!devKey || kp !== null) ? { tab: devTab, key: kp } : null;
    if (selValid(d, sel)) return { sel, view, tab, part };
    const up = selKey(sel) === selKey(d.lower.sel) ? sh.nearest(d, sel) : sel;
    return { sel: selValid(d, up) ? up : { kind: 'root' }, view, tab, part };
  }
  function applyLowerState(d, spec, { step = false } = {}) {
    if (spec === null) {
      if (step && d.lowerOpen) { d.lowerOpen = false; d.pendingLowerPart = null; if (d.focus === 'lower') d.focus = 'upper'; sh.syncTabIcons?.(d.id); return { changed: true, closed: true }; }
      return { changed: false };
    }
    const lo = d.lower;
    const p = parseLower(d, spec);
    const key = () => JSON.stringify([d.lowerOpen, lo.panel, selKey(lo.sel), centerOf(lo)]);
    const before = key();
    d.lowerOpen = true;
    applySel(lo, p.sel);
    if (p.view === 'todos') { if (!derivedPanel(p.sel) && lo.panel !== 'buildings') setPanel(lo, 'buildings'); } else if (p.view && viewFits(p.sel, p.view)) { if (lo.panel !== p.view) setPanel(lo, p.view); } else if (!p.view && step && !derivedPanel(p.sel) && lo.panel !== 'buildings') setPanel(lo, 'buildings');
    lo.center = p.tab && centerTabsOf(lo).some((c) => c.key === p.tab) ? p.tab : null;
    let partChanged = false;
    d.pendingLowerPart = null;
    if (p.part && isDevSel(p.sel)) {
      const ls = P.lowerState;
      if (stateOpen(ls) && ls.prj === d.id && ls.dev === p.sel.dev) { partChanged = applyDevicePart(ls.split, p.part, ls.model.segments); if (partChanged) P.lowerArea?.setTab?.(ls.split.tab); } else d.pendingLowerPart = { dev: p.sel.dev, part: p.part };
    }
    sh.syncTabIcons?.(d.id);
    return { changed: before !== key() || partChanged, dev: isDevSel(p.sel) ? p.sel : null, partChanged };
  }
  async function showLower(d, st) {
    if (!st.changed) return;
    savePanes(d);
    renderWindow(d, d.lower.panel === 'products' ? null : 'lower');
    syncLayout();
    ctx.renderProps();
    if (!st.dev || st.closed) return;
    if (st.partChanged) renderLowerDevice(d);
    else if (!devShown(d.lower, st.dev) && !P.lowerLoad) P.lowerLoad = openLowerDevice(d, st.dev);
  }

  const segmentSel = (line) => { const m = /^(\d{1,2}\.\d{1,2})\/seg\/(\d{1,3})$/.exec(line); return m ? { kind: 'segment', line: m[1], segment: +m[2] } : { kind: 'line', line }; };
  function selFromRoute(sub, line, space, ga, dev, page, func, fga, trade, tunnel) {
    const mf = /^([tbg]folder)\/(.+)$/.exec(sub ?? '');
    if (RO && (mf || FIXED_SELS.includes(sub))) return { kind: 'root' };
    if (mf) return { kind: mf[1], folder: mf[2] };
    if (func) return fga ? { kind: 'fga', func, ga: fga } : { kind: 'func', func };
    if (trade) return { kind: 'trade', trade };
    if (sub === 'trades') return { kind: 'trades' };
    return dev ? (page ? { kind: 'page', dev, page: decodePart(page) ?? page } : tunnel !== undefined ? { kind: 'dev', dev, tunnel: +tunnel } : { kind: 'dev', dev }) : line ? segmentSel(line)
      : space ? { kind: 'space', space } : ga ? { kind: 'ga', ga }
        : FIXED_SELS.includes(sub) ? { kind: sub } : { kind: 'root' };
  }
  function selOfHash(h) {
    const m = ROUTE.exec(h);
    if (!m?.[1]) return null;
    const [, , sub, line, space, ga, dev, page, tunnel, , , func, fga, trade] = m;
    return selFromRoute(sub, line, space, ga, dev, page, func, fga, trade, tunnel);
  }

  function routeAway(x) {
    const sel = pendingSel(x);
    return !!sel && selKey(sel) !== selKey(x.sel);
  }
  function pendingSel(x) {
    const d = rootOf(x);
    if (P.active !== d.id || !d.project || !inProject(location.hash, d.id)) return null;
    const sp = splitProjectHash(location.hash);
    if (!x.isLower) return selOfHash(sp.main);
    return sp.lower === null ? null : parseLower(d, sp.lower).sel;
  }

  return { routeAway, pendingSel, upperSel, inProject, projectShown, replaceHash, redirect, routeId, noteRouted, decodePart, forgetDevicePart, forgetDevice, forgetNav, selKey, hashOf, derivedPanel, viewSuffix, viewFits, stamp, stampFor, fullHash, lowerHash, writeHash, applyLowerState, showLower, selFromRoute, selOfHash };
}

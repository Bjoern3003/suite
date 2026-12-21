import { extViewsOf, isDevSel } from './project-kit.js';
import { splitProjectHash } from './routes.js';
import { markRegionAt, regionSnapshot } from './region-mark.js';

const WAIT_STEP_MS = 20;
const other = (pane) => (pane === 'lower' ? 'upper' : 'lower');
const OWN = ['treeKo', 'assocSel', 'assocMarks', 'gaMarks', 'tradeFocus'];
const FIELDS = ['sel', 'treeMulti', 'tunnelMulti', 'gaTreeMulti', 'multiKeepFor', 'advPage', 'attachSel', 'lastDev', 'assocs'];
const AREA_FIELDS = ['areaFocus', 'focusCtx', 'focusStash', 'comAnchor', 'multi'];

export function swapHash(prjId, hash) {
  const base = `#/prj/${prjId}`;
  const { lower } = splitProjectHash(hash);
  if (lower === null || !(hash.startsWith(`${base}/`))) return hash;
  const upper = hash.slice(base.length, hash.length - lower.length - '/lower'.length);
  return `${base}${lower}/lower${upper}`;
}

export function swapRegion(region) {
  if (!Array.isArray(region)) return region;
  const i = region.findIndex((s) => s.cls?.includes('project-pane'));
  if (i < 0) return region;
  if (region.slice(i + 1).some((s) => s.id || s.cls?.some((c) => c.startsWith('split-')))) return null;
  return region.map((s, k) => (k === i ? { ...s, idx: s.idx === 0 ? 1 : 0 } : s));
}

export function swapStep(prjId, e) {
  if (splitProjectHash(e.hash).lower === null) return {};
  return {
    hash: swapHash(prjId, e.hash), focus: other(e.focus ?? 'upper'), region: swapRegion(e.region),
    ...(e.place && { place: { ...e.place, pane: other(e.place.pane) } }),
  };
}

const areaView = (view) => ({ ...view, tab: view.tab ?? 'params', expanded: view.expanded ?? new Set(), comCollapsed: view.comCollapsed ?? new Set() });

function swapSnap(prjId, s, upperSel) {
  const p = s.panes;
  const u = p.upper;
  const pick = (from) => Object.fromEntries(['devTab', 'expanded', 'center', 'tableSel', 'lineSel', 'spaceSel', 'funcSel', 'tradeSel', 'gaSel', 'entrySel', 'help', 'hl', 'helpH'].map((k) => [k, from[k]]));
  const flip = (x) => (x ? { upper: x.lower ?? null, lower: x.upper ?? null } : x);
  const dev = (x) => (x ? { dev: x.dev, view: areaView(x.view) } : null);
  const place = (x, pane) => (x ? { ...x, pane } : null);
  return {
    ...s,
    hash: swapHash(prjId, s.hash),
    panes: {
      ...p, ...pick(u), upper: { ...u, ...pick(p), hash: null, co: null }, sel: upperSel,
      panel: p.upperPanel, upperPanel: p.panel, prevPanel: p.upperPrev, upperPrev: p.prevPanel, pcatSel: p.upperPcat, upperPcat: p.pcatSel,
      swapped: !p.swapped, treeUpper: p.treeLower, treeLower: p.treeUpper, focus: other(p.focus),
    },
    devices: { upper: dev(s.devices.lower), lower: dev(s.devices.upper) },
    place: { upper: place(s.place.lower, 'upper'), lower: place(s.place.upper, 'lower') },
    scroll: flip(s.scroll),
    fallback: flip(s.fallback),
  };
}

export function createProjectSwap(sh) {
  const { ctx, P } = sh;
  let last = Promise.resolve();
  const stateOf = (d, dev) => ctx.tabs.find((x) => x.key === sh.tabKey(d.id, dev))?.state ?? null;
  const paneOf = (which) => (which === 'lower' ? P.win?.lower : P.win?.upper);

  function deviceOf(d, x) {
    const st = isDevSel(x.sel) ? stateOf(d, x.sel.dev) : null;
    return st?.model ? { st, tunnel: x.sel.tunnel !== undefined } : null;
  }
  const takeArea = (V) => structuredClone(Object.fromEntries(AREA_FIELDS.map((k) => [k, V[k] ?? null])));

  function swapFields(d) {
    const lo = d.lower;
    const own = (x, k) => (Object.hasOwn(x, k) ? x[k] : null);
    const pairs = [...OWN.map((k) => [k, own(d, k), own(lo, k)]), ...FIELDS.map((k) => [k, d[k] ?? null, lo[k] ?? null])];
    for (const [k, upper, lower] of pairs) { d[k] = lower; lo[k] = upper; }
    const req = Math.max(d.assocsReq ?? 0, lo.assocsReq ?? 0) + 1;
    for (const x of [d, lo]) { x.assocsReq = req; x.assocsBusy = false; x.prevPanel = null; x.pcatSel = null; }
    if (d.lastPanelRegion) d.lastPanelRegion = { ...d.lastPanelRegion, lower: !d.lastPanelRegion.lower };
  }

  function markedArea(d) {
    const mark = P.winHost?.querySelector('.is-last-region');
    if (!mark) return null;
    for (const pane of ['upper', 'lower']) {
      const hit = Object.entries(hostsOf(d, pane)).find(([, host]) => mark.contains(host));
      if (hit) return { pane, key: hit[0] };
    }
    return null;
  }
  function hostsOf(d, pane) {
    const ext = paneOf(pane)?.element.querySelector('.project-pane-ext:not([hidden])');
    return { ...sh.views.scrollHosts(d, pane), ...(ext && { ext }) };
  }

  const opening = (d) => [d, d.lower].some((x) => isDevSel(x.sel) && !!stateOf(d, x.sel.dev)?.opening);
  async function settled(d) {
    const shown = () => P.active === d.id && !!d.project && !!d.lowerOpen && (ctx.view === 'project' || ctx.view === 'device');
    while (shown() && (sh.views.applying(d.id) || ctx.isRouting?.() || opening(d))) await new Promise((resolve) => setTimeout(resolve, WAIT_STEP_MS));
    return shown();
  }

  function swapPanes(d) {
    const run = last.then(() => swapNow(d));
    last = run.catch(() => {});
    return run;
  }
  async function swapNow(d) {
    if (!d?.lowerOpen || !(await settled(d))) return false;
    P.leave = null;
    const up = deviceOf(d, d);
    const lo = deviceOf(d, d.lower);
    const upperSel = d.sel;
    const areas = { split: up && !up.tunnel ? takeArea(up.st) : null, main: lo && !lo.tunnel ? takeArea(lo.st.split) : null };
    const tunnelTab = { lower: up?.tunnel ? up.st.tab : null, upper: lo?.tunnel ? P.lowerArea?.tab ?? null : null };
    const focus = other(d.focus);
    const active = (d.focus === 'lower' ? lo : up)?.st ?? null;
    const inDevice = !!active && !active.panelFocus;
    const search = { upper: paneOf('lower')?.searchText() ?? '', lower: paneOf('upper')?.searchText() ?? '' };
    const marks = { upper: paneOf('lower')?.rowMarks() ?? null, lower: paneOf('upper')?.rowMarks() ?? null };
    const catTree = { upper: d.lower.panel === 'catalog' ? paneOf('lower')?.catTreeState() : null, lower: d.panel === 'catalog' ? paneOf('upper')?.catTreeState() : null };
    const region = markedArea(d);

    let rollExt = [];
    let fields = false;
    const apply = () => sh.views.reapply(d, (snap) => {
      const next = swapSnap(d.id, snap, upperSel);
      swapFields(d);
      fields = true;
      if ((up?.tunnel || lo?.tunnel) && up?.st === lo?.st) { sh.dropLowerArea(); P.lowerState = null; }
      return next;
    }, {
      inDevice,
      before() {
        fields = false;
        ctx.deviceSearchText?.swap();
        try { ctx.memo?.extensions?.host?.swapAreas?.(d.id); } catch (err) { console.warn('[Erweiterung] Vertauschen:', err); }
        ctx.nav?.rewrite?.(location.hash, (e) => swapStep(d.id, e));
        for (const x of extViewsOf(ctx)) { try { x.views?.swap?.(d.id, sh.views.current(d)); } catch (err) { console.warn('[Ansicht des Werkzeugs] Vertauschen:', err); } }
        const ext = { upper: paneOf('lower')?.takeExt(), lower: paneOf('upper')?.takeExt() };
        rollExt = ['upper', 'lower'].map((pane) => paneOf(pane)?.putExt(ext[pane]));
        for (const [area, x, dev] of [['main', areas.main, lo], ['split', areas.split, up]]) {
          if (!x) continue;
          const V = area === 'split' ? dev.st.split : dev.st;
          Object.assign(V, x);
          if (area === 'split') { V.used = true; V.revealed = V.selected?.params; }
          else { delete dev.st.tunnelTabFor; delete dev.st.tabBeforeTunnel; }
        }
        if (active) active.active = focus === 'lower' ? 'split' : 'main';
        for (const pane of ['upper', 'lower']) paneOf(pane)?.setSearch(search[pane]);
      },
      after() {
        if (active) active.active = focus === 'lower' ? 'split' : 'main';
        for (const pane of ['upper', 'lower']) {
          if (catTree[pane]) paneOf(pane)?.adoptCatTree(catTree[pane]);
          if (paneOf(pane)?.setRowMarks(marks[pane])) (pane === 'lower' ? d.lower : d).assocWant = null;
        }
        for (const roll of rollExt) roll?.();
        if (tunnelTab.upper && P.upperState && P.upperState.tab !== tunnelTab.upper) { P.upperState.tab = tunnelTab.upper; sh.withState(P.upperState, () => ctx.showDevice('main')); }
        if (tunnelTab.lower && P.lowerArea && P.lowerArea.tab !== tunnelTab.lower) { P.lowerArea.setTab(tunnelTab.lower); sh.renderLowerDevice(d); }
        sh.syncTabIcons?.(d.id);
        if (region) { markRegionAt(hostsOf(d, other(region.pane))[region.key]); ctx.nav?.mark?.({ region: regionSnapshot() }); }
        if (ctx.nav?.current?.()?.hash !== location.hash) ctx.nav?.mark?.({ hash: location.hash });
        ctx.updateNavButtons?.();
      },
    });
    let done;
    try { done = apply(); } catch (err) { if (fields) swapFields(d); throw err; }
    if (!done) return false;
    await done;
    return true;
  }

  return { swapPanes };
}

import { newState, SAVE_BLOCKED_MSG, SAVE_CONFLICT_MSG } from '../device/state.js';
import { treeDeviceLabel } from '../platform/description-in-name.js';
import { deviceLabel } from '../core/device-label.js';
import { $, el, showDeviceTools } from './dom.js';
import { applyDevicePart } from './routes.js';
import { t } from './i18n.js';
import { modelStatusNote, markAssignNote } from './model-notes.js';
import { developerModeOn } from '../platform/developer-mode.js';
import { isDevSel } from './project-kit.js';
import { settleReveal } from './extension-reveal.js';
import { applyPanelTab, adoptPanelTab, setPanelTab } from './panel-tab.js';

export function createProjectDeviceAreas(sh) {
  const { ctx, api, P, quiet4xx, restoreStatus, RO, setStatus, statusMark, tabKey } = sh;
  const { entryOf, koEntriesOf } = sh;
  const { fullHash, hashOf, redirect, replaceHash } = sh;
  const { openIds, refresh } = sh;
  const { devShown, savePanes } = sh;
  const { ensureWindow, renderWindow, syncTakeButton, takeButton } = sh;
  const { ensureHome, noteCoverTags } = sh;
  const clearDeviceFocus = (...a) => sh.clearDeviceFocus(...a);
  const editingProps = (...a) => sh.editingProps(...a);
  const selectPageByName = (...a) => sh.selectPageByName(...a);

  const catalogWhere = (d) => (d.panel === 'products' ? 'upper' : d.lowerOpen && d.lower.panel === 'products' ? 'lower' : null);
  function catalogNow() {
    const catalog = $('#catalog');
    if (P.win?.upper?.catalogSlot.contains(catalog)) return 'upper';
    if (P.win?.lower?.catalogSlot.contains(catalog)) return 'lower';
    return null;
  }
  const catTreePane = () => document.getElementById('catalog-tree')?.closest('.cat-tree-pane') ?? null;
  function parkCatalog() {
    const catalog = $('#catalog');
    const main = $('.shell-main');
    const tree = catTreePane();
    const body = catalog?.querySelector('.cat-body');
    if (tree && body && tree.parentNode !== body) {
      body.prepend(tree);
      tree.style.width = tree.dataset.width ?? '';
      delete tree.dataset.width;
    }
    P.takeBtn?.remove();
    P.addBtn?.remove();
    if (catalog && catalog.parentNode !== main) { main.prepend(catalog); catalog.hidden = ctx.view !== 'catalog'; }
    sh.placeTabButton?.();
  }

  function placeCatalog(d) {
    const where = catalogWhere(d);
    const pane = where === 'upper' ? P.win?.upper : where === 'lower' ? P.win?.lower : null;
    if (!pane) { parkCatalog(); return; }
    if (catalogNow() !== where) parkCatalog();
    const catalog = $('#catalog');
    const tree = catTreePane();
    if (tree.parentNode !== pane.catTreeSlot) {
      tree.dataset.width = tree.style.width;
      tree.style.width = '';
      pane.catTreeSlot.append(tree);
    }
    if (catalog.parentNode !== pane.catalogSlot) { pane.catalogSlot.append(catalog); ctx.catalog.render(); }
    catalog.hidden = false;
    for (const b of catalog.querySelectorAll('.cat-toolbar .tool-btn:not([title])')) b.title = b.textContent.trim();
    const btn = takeButton();
    if (!btn.isConnected) {
      const bar = catalog.querySelector('.cat-toolbar');
      const after = bar?.querySelector('#catalog-delete');
      if (after) after.after(btn); else bar?.querySelector('.spacer')?.before(btn);
    }
    sh.placeAddButton(catalog);
    syncTakeButton();
  }

  function syncLayout() {
    const inPrj = !!P.win && (ctx.view === 'project' || (ctx.view === 'device' && !!ctx.S?.prj));
    const main = $('.shell-main');
    const catalog = $('#catalog');
    const device = $('#device');
    if (P.homeHost) P.homeHost.hidden = ctx.view !== 'projects';
    const wasHidden = !!P.winHost?.hidden;
    if (P.winHost) P.winHost.hidden = !inPrj;
    if (inPrj && wasHidden) for (const pane of [P.win?.upper, P.win?.lower]) pane?.extShown?.();
    P.bar?.update({ hidden: !inPrj });
    $('#toolbar-context').hidden = inPrj;
    document.querySelector('.shell-toolbar .tool-sep').hidden = inPrj;
    $('#split-tools').hidden = inPrj;
    if (inPrj) {
      const d = P.data.get(P.active);
      if (ctx.view === 'device') { if (device.parentNode !== P.win.deviceSlot) P.win.deviceSlot.append(device); device.hidden = false; }
      else if (device.parentNode !== main) { catalog.parentNode === main ? catalog.after(device) : main.prepend(device); device.hidden = true; }
      const noApp = noAppDevice(d);
      const mode = ctx.view === 'device' || noApp ? 'device' : 'table';
      if (P.upperMode !== mode) { P.upperMode = mode; P.win.update({ mode }); }
      showNoApp(noApp);
      placeCatalog(d);
    } else {
      showNoApp(null);
      parkCatalog();
      if (device.parentNode !== main) catalog.after(device);
    }
  }

  function noAppDevice(d) {
    if (ctx.view !== 'project' || !isDevSel(d?.sel)) return null;
    const dv = d.project.devices.find((x) => x.id === d.sel.dev);
    return dv && !dv.appId ? dv : null;
  }
  function lowerNoApp(d) {
    if (!d?.lowerOpen || !isDevSel(d.lower.sel)) return null;
    const dv = d.project?.devices.find((x) => x.id === d.lower.sel.dev);
    return dv && !dv.appId ? dv : null;
  }
  function showNoApp(dv, which = 'upper') {
    P.noAppEls ??= {};
    P.noAppEls[which]?.remove();
    P.noAppEls[which] = null;
    const slot = which === 'lower' ? P.win?.lower?.deviceSlot : P.win?.deviceSlot;
    if (!dv || !slot) return;
    P.noAppEls[which] = el('div', 'props-empty project-noapp', {}, el('div', '', { text: t('Dieses Gerät hat keine Parameter.') }));
    slot.append(P.noAppEls[which]);
  }

  async function showHome() {
    ensureHome();
    ctx.view = 'projects';
    $('#catalog').hidden = true;
    $('#device').hidden = true;
    showDeviceTools(false);
    $('#toolbar-context').textContent = t('Projekte');
    document.title = `${ctx.config.name} – ${t('Projekte')}`;
    syncLayout();
    ctx.renderTabs();
    try { P.projects = await api.projects.list(); } catch (e) { setStatus(t('Projekte nicht lesbar: {error}', { error: e.message }), quiet4xx(e)); }
    noteCoverTags(P.projects);
    if (P.homeSel && !P.projects.some((x) => x.id === P.homeSel)) P.homeSel = null;
    P.home.update({ projects: P.projects, selected: P.homeSel, open: openIds() });
    ctx.renderProps();
  }

  function showWindow(d) {
    ensureWindow();
    ctx.view = 'project';
    P.upperState = null;
    if (d.focus === 'lower' && P.lowerState && lowerDevOf(d) === P.lowerState.dev) ctx.S = P.lowerState;
    $('#catalog').hidden = true;
    $('#device').hidden = true;
    showDeviceTools(false);
    document.title = `${ctx.config.name} – ${d.project.name}`;
    syncLayout();
    renderWindow(d, 'upper');
    openLowerIfClosed(d);
    syncLowerMemory(d);
    ctx.renderTabs();
    ctx.renderProps();
  }

  function deviceState(d, dv, entry) {
    const key = tabKey(d.id, dv.id);
    let tab = ctx.tabs.find((x) => x.key === key);
    if (!tab) {
      tab = { key, prj: d.id, dev: dv.id, state: newState(dv.pid, dv.appId, entry, { source: api.projects.source(d.id, dv.id), prj: d.id, dev: dv.id, product: dv.product, label: deviceLabel(dv), ...(RO && { memoryOnly: true }) }) };
      ctx.tabs.push(tab);
    }
    if (sh.editReadOnly(d.id)) tab.state.readonly = true;
    tab.state.busy = sh.deviceBusy(d.id, dv.id);
    tab.state.label = deviceLabel(dv);
    tab.state.tabLabel = treeDeviceLabel(dv);
    tab.state.device = dv;
    return tab.state;
  }

  const withState = (st, fn) => { const prev = ctx.S; ctx.S = st; try { return fn(); } finally { ctx.S = prev; } };
  function lowerDevOf(d) {
    if (!d?.lowerOpen || !isDevSel(d.lower.sel)) return null;
    const dv = d.project?.devices.find((x) => x.id === d.lower.sel.dev);
    return dv?.appId ? dv.id : null;
  }
  function deviceAreas(st) {
    const d = st?.prj ? P.data.get(st.prj) : null;
    const here = !!d && P.active === d.id;
    return {
      main: here && P.upperState === st,
      split: here && P.lowerState === st && lowerDevOf(d) === st.dev && !!P.lowerArea?.alive && P.lowerArea.host.isConnected,
    };
  }
  function ensureLowerArea() {
    const slot = P.win?.lower?.deviceSlot;
    if (!slot) return null;
    if (P.lowerArea && P.lowerArea.host.parentNode !== slot) dropLowerArea();
    if (!P.lowerArea) {
      const host = el('section', 'split-pane', { hidden: '' });
      slot.append(host);
      P.lowerArea = ctx.createSplitArea(host, { resizable: false });
    }
    return P.lowerArea;
  }
  function dropLowerArea() {
    P.lowerArea?.destroy();
    P.lowerArea = null;
  }
  function beginOpen(st) { st.opening = (st.opening ?? 0) + 1; st.openMark ??= statusMark(); }
  function endOpen(st) {
    if (--st.opening > 0) return;
    delete st.opening;
    delete st.openMark;
  }
  async function openLowerDevice(d, sel = d.lower.sel) {
    const dv = d.project.devices.find((x) => x.id === sel.dev);
    if (!dv?.appId || !d.lowerOpen) return;
    const entry = entryOf(d, dv);
    if (!entry) { setStatus(t('Produkt des Geräts fehlt im Projektkatalog.'), true); return; }
    const st = deviceState(d, dv, entry);
    beginOpen(st);
    try { await openLowerState(d, sel, dv, st); } finally { endOpen(st); }
  }
  async function openLowerState(d, sel, dv, st) {
    const switched = P.lowerState !== st;
    if (switched) dropLowerArea();
    P.lowerState = st;
    if (switched && st.model && sel.tunnel === undefined) applyPanelTab(d.lower, st, st.split);
    if (switched && !st.model && sel.tunnel === undefined && sel.kind !== 'page') (st.panelTabWant ??= {}).lower = true;
    if (sel.tunnel !== undefined) clearDeviceFocus(st, true);
    if (sel.kind === 'page') { st.split.tab = 'params'; delete st.split.hiddenTab; st.split.selected.params = sel.page; }
    if (d.focus === 'lower') ctx.S = st;
    const loadedBefore = !!st.model;
    if (!st.model) {
      st.loading ??= withState(st, () => ctx.loadApp(st.appId)).finally(() => { st.loading = null; });
      await st.loading;
      settleReveal(ctx, st, 'split', P.lowerState === st && P.data.get(P.active) === d);
    }
    await sh.dptsReady?.(d);
    if (P.lowerState !== st || P.data.get(P.active) !== d) return;
    await refreshParsed(d, dv, st);
    if (P.lowerState !== st || P.data.get(P.active) !== d) return;
    if (!loadedBefore) applyLoadedTab(d, st, 'lower');
    sh.views?.applyPending?.(d, st, 'lower');
    if (d.pendingLowerPart) {
      const pp = d.pendingLowerPart;
      d.pendingLowerPart = null;
      if (st.model && pp.dev === st.dev && applyDevicePart(st.split, pp.part, st.model.segments)) P.lowerArea?.setTab?.(st.split.tab);
    }
    resolveJumpCom(d, st);
    if (st.saveBlocked) { ctx.setStatus(t(st.saveConflict ? SAVE_CONFLICT_MSG : SAVE_BLOCKED_MSG), !st.saveWarned); st.saveWarned = true; }
    else if (st.model && !(!modelStatusNote(st) && restoreStatus(st.openMark))) ctx.setStatus(modelStatusNote(st));
    if (st.model) markAssignNote(st);
    const drawn = lowerDrawn;
    renderWindow(d, 'lower');
    if (lowerDrawn === drawn) renderLowerDevice(d);
    if (!editingProps()) ctx.renderProps();
    notePanelTabs(d, 'lower');
    ctx.pullDeviceHash?.(st, 'split');
  }
  function resolveJumpCom(d, st) {
    const dv = d.project.devices.find((v) => v.id === st.dev);
    if (!st.model || !dv) return false;
    let done = false;
    for (const area of [st, st.split]) {
      if (!area?.jumpCom) continue;
      const id = koEntriesOf(d, dv)?.find((e) => e.com === area.jumpCom)?.id;
      delete area.jumpCom;
      if (!id) continue;
      area.tab = 'coms'; area.highlightCo = id; area.comSel = [id]; area.revealCo = id;
      done = true;
    }
    return done;
  }
  function openLowerIfClosed(d) {
    const dev = lowerDevOf(d);
    if (dev && !devShown(d.lower, { kind: 'dev', dev })) P.lowerLoad = openLowerDevice(d);
  }
  function syncLowerMemory(d) {
    const area = P.lowerArea;
    if (!area || !P.lowerState?.model) return;
    const on = developerModeOn(ctx);
    if (area.tab === 'memory' ? !on : (on && area.hiddenTab)) renderLowerDevice(d);
  }
  let lowerDrawn = 0;
  function renderLowerDevice(d) {
    const st = P.lowerState;
    if (!st?.model || lowerDevOf(d) !== st.dev || !ensureLowerArea()) return;
    lowerDrawn++;
    withState(st, () => ctx.render(true, 'split', 'split'));
  }

  async function refreshParsed(d, dv, st) {
    if (!RO || !st.model || st.meta.apps.find((a) => a.id === st.appId)?.languages?.length) return false;
    try { await refresh(d); } catch { }
    const e = entryOf(d, dv);
    if (e) st.meta = e;
    return true;
  }

  async function openDevice(d, devId, part = null, routed = null) {
    try { await openDeviceNow(d, devId, part, routed); } finally {
      if (d.pendingStatus) { const ps = d.pendingStatus; d.pendingStatus = null; if (ps.text) setStatus(ps.text, ps.error); }
    }
  }
  async function openDeviceNow(d, devId, part, routed) {
    ensureWindow();
    const pc = d.pendingUpperCo;
    d.pendingUpperCo = null;
    const dv = d.project.devices.find((x) => x.id === devId);
    if (!dv.appId) {
      if (!d.keepTree) sh.revealDeviceLine(d, dv);
      showWindow(d);
      return;
    }
    const entry = entryOf(d, dv);
    if (!entry) { setStatus(t('Produkt des Geräts fehlt im Projektkatalog.'), true); await redirect(hashOf(d.id, { kind: 'root' })); return; }
    const st = deviceState(d, dv, entry);
    beginOpen(st);
    try { await openUpperState(d, devId, part, routed, pc, dv, st); } finally { endOpen(st); }
  }
  async function openUpperState(d, devId, part, routed, pc, dv, st) {
    const switched = P.upperState !== st || ctx.view !== 'device';
    const tunnel = d.sel.tunnel !== undefined;
    if (part?.link) setPanelTab(d, 'params');
    P.upperState = st;
    const loadedBefore = !!st.model;
    if (switched) leaveTunnel(st);
    if (switched && loadedBefore) applyPanelTab(d, st, st);
    else if (switched) (st.panelTabWant ??= {}).upper = true;
    const applied = !!part && !!st.model && applyDevicePart(st, part, st.model.segments);
    if (d.focus !== 'upper') { d.focus = 'upper'; savePanes(d); P.win.update({ focus: 'upper' }); }
    if (!d.keepTree) sh.revealDeviceLine(d, dv);
    renderWindow(d, 'upper');
    openLowerIfClosed(d);
    syncLowerMemory(d);
    await sh.dptsReady?.(d);
    await ctx.openState(st, { only: 'main' });
    const mine = () => P.upperState === st && P.data.get(P.active) === d;
    settleReveal(ctx, st, 'main', mine());
    if (!loadedBefore && st.model && mine() && applyLoadedTab(d, st, 'upper', !tunnel) && ctx.S === st && ctx.view === 'device') ctx.showDevice('main');
    if (mine() && sh.views?.applyPending?.(d, st, 'upper') && ctx.S === st && ctx.view === 'device') ctx.showDevice('main');
    if (await refreshParsed(d, dv, st) && mine() && ctx.S === st && ctx.view === 'device') ctx.showDevice('main');
    if (part && st.model && mine() && ctx.S === st && !applied && !loadedBefore) {
      st.active = 'main';
      if (applyDevicePart(st, part, st.model.segments)) ctx.showDevice('main');
    }
    if (mine() && resolveJumpCom(d, st) && ctx.S === st && ctx.view === 'device') ctx.showDevice('main');
    let pageJumped = false;
    if (part?.pageName !== undefined && st.model && mine()) {
      const ok = selectPageByName(st, part.pageName);
      if (part.force) part.force.found = ok;
      if (ok && ctx.S === st) { st.active = 'main'; ctx.showDevice('main'); pageJumped = true; }
    }
    if (mine()) renderWindow(d, 'upper');
    if (pc && pc.dev === devId && st.model && mine() && ctx.S === st && ctx.view === 'device' && st.tab === 'coms') {
      st.highlightCo = pc.id; st.comSel = [pc.id]; st.revealCo = pc.id;
      ctx.showDevice('main');
      const ref = pc.id.split('@')[0];
      if (![...(document.getElementById('content')?.querySelectorAll('tr[data-ref]') ?? [])].some((r) => r.dataset.ref === ref)) { st.highlightCo = null; st.comSel = []; st.revealCo = null; ctx.showDevice('main'); }
    }
    if (routed && st.model && mine() && d.sel.tunnel === undefined && location.hash === routed) {
      const want = fullHash(d);
      if (want !== routed) {
        replaceHash(want);
        if (ctx.nav?.current()?.hash === routed) ctx.nav.mark({ hash: want });
        d.lastHash = want; savePanes(d);
      }
    }
    if (pageJumped && mine() && ctx.S === st) ctx.centerChannelIn?.(st, 'main');
  }

  function notePanelTabs(d, only = null) {
    if (!d?.lower) return false;
    let changed = false;
    const up = only === 'lower' ? null : P.upperState;
    if (up?.model && ctx.view === 'device' && P.active === d.id && up.prj === d.id && isDevSel(d.sel) && d.sel.dev === up.dev && d.sel.tunnel === undefined) changed = adoptPanelTab(d, up, up) || changed;
    const lo = only === 'upper' ? null : P.lowerState;
    if (lo?.model && lo.prj === d.id && lowerDevOf(d) === lo.dev && d.lower.sel.tunnel === undefined) changed = adoptPanelTab(d.lower, lo, lo.split) || changed;
    return changed;
  }
  function leaveTunnel(st) {
    if (st.tunnelTabFor === undefined && st.tabBeforeTunnel === undefined) return;
    if (st.tab === 'assocs' || st.tabBeforeTunnel !== undefined) st.tab = st.tabBeforeTunnel ?? 'params';
    delete st.tunnelTabFor;
    delete st.tabBeforeTunnel;
  }
  function applyLoadedTab(d, st, pane, apply = true) {
    const w = st.panelTabWant;
    if (!w?.[pane]) return false;
    delete w[pane];
    if (!w.upper && !w.lower) delete st.panelTabWant;
    if (!apply || !st.model || P.data.get(P.active) !== d || (pane === 'upper' ? P.upperState : P.lowerState) !== st) return false;
    if (sh.views?.applyPending?.(d, st, pane)) return true;
    return pane === 'upper' ? applyPanelTab(d, st, st) : applyPanelTab(d.lower, st, st.split);
  }
  function beforeShowLoaded(st) {
    const d = st?.prj ? P.data.get(st.prj) : null;
    if (!d?.lower) return;
    applyLoadedTab(d, st, 'upper');
    applyLoadedTab(d, st, 'lower');
  }
  function notePanelTab(st, area = 'main') {
    const d = st?.prj ? P.data.get(st.prj) : null;
    if (!d?.lower) return false;
    const where = deviceAreas(st);
    const changed = area === 'split' ? where.split && d.lower.sel.tunnel === undefined && adoptPanelTab(d.lower, st, st.split, { force: true }) : where.main && d.sel.tunnel === undefined && adoptPanelTab(d, st, st, { force: true });
    if (changed) savePanes(d);
    return changed;
  }

  return { notePanelTabs, notePanelTab, beforeShowLoaded, catalogWhere, catalogNow, parkCatalog, placeCatalog, syncLayout, lowerNoApp, showNoApp, showHome, showWindow, deviceState, withState, lowerDevOf, deviceAreas, dropLowerArea, openLowerDevice, renderLowerDevice, openDevice };
}

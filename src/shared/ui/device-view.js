import { findPath } from '../core/model.js';
import { flatPages, multiOf, commonPath } from '../core/multi-page.js';
import { singleLine } from '../core/format.js';
import { appName } from '../core/meta.js';
import { SAVE_BLOCKED_MSG, SAVE_CONFLICT_MSG, deviceTitle, appTitle } from '../device/state.js';
import { $, el, showDeviceTools } from './dom.js';
import { t, tn, uiLang } from './i18n.js';
import { renderMemory, releaseMemory, memoryCheck } from './memory-view.js';
import { deviceCharset } from './settings-view.js';
import { TREE_TABS, createTitlebarFit } from './split-view.js';
import { comBadge } from './ko-table.js';
import { developerModeOn, fallBackFromMemory } from '../platform/developer-mode.js';
import { highlightOn } from './highlight-layer.js';
import { helpOn } from './panel-switches.js';
import { modelStatusNote, idleNote, markAssignNote, syncAssignStatus } from './model-notes.js';
import { ensureUiSelect } from './ui-select.js';
import { hasDeviceSearch, deviceSearchText, deviceSearchSpecFor } from './device-search-state.js';
import { centerRow, revealRowIfHidden } from './reveal-row.js';
import { isExtensionTab } from './device-tabs.js';
import { createDeviceTabBar } from './device-tab-bar.js';
import { extensionsAccess } from './extensions-access.js';
import { navTokens, navText, setNavTokens } from './nav-text.js';
import { createTabScroll, ownTabScroll, tabScrollKey } from './view-scroll.js';

export function createDeviceView(ctx) {
  const setIdle = () => {
    const mark = ctx.S.openMark;
    if (!ctx.S.opening) delete ctx.S.openMark;
    markAssignNote(ctx.S);
    if (!modelStatusNote(ctx.S) && ctx.restoreStatus?.(mark)) return;
    ctx.setStatus(idleStatus());
  };
  const idleStatus = () => idleNote(ctx.S);
  function syncDeviceTools() {
    if (!ctx.S?.meta) return;
    syncParamTools();
    const app = ctx.S.meta.apps.find((a) => a.id === ctx.S.appId);
    const title = singleLine(deviceTitle(ctx.S, t));
    const path = $('#toolbar-path');
    if (!ctx.S.prj && path) {
      $('#toolbar-context').textContent = t('Katalog');
      path.textContent = title;
      path.hidden = false;
    } else {
      $('#toolbar-context').textContent = title;
      if (path) path.hidden = true;
    }
    const want = ctx.S.lang || app?.defaultLanguage;
    const sel = $('#app-select');
    ensureUiSelect(sel).setOptions(ctx.S.meta.apps.map((a) => ({ value: a.id, label: `${singleLine(appName(a, want))} (${a.number} · ${a.version >> 4}.${a.version & 15})`, selected: a.id === ctx.S.appId })));
    sel.hidden = ctx.S.meta.apps.length < 2 || !!ctx.S.prj;
    const langs = [...new Set([app?.defaultLanguage, ...(app?.languages ?? [])].filter(Boolean))];
    const names = new Intl.DisplayNames([uiLang()], { type: 'language' });
    const ls = $('#lang-select');
    ensureUiSelect(ls).setOptions(langs.map((l) => ({ value: l, label: names.of(l) ?? l, selected: l === ctx.S.lang })), { keep: false });
    ls.hidden = langs.length < 2 || !!ctx.config.features?.projects;
    const sep = $('#device-tools-sep');
    if (sep) sep.hidden = !path || path.hidden || (sel.hidden && ls.hidden);
    document.title = `${ctx.config.name} – ${deviceTitle(ctx.S, t)}`;
  }

  function saveWarning() {
    markAssignNote(ctx.S);
    const msg = t(ctx.S.saveConflict ? SAVE_CONFLICT_MSG : SAVE_BLOCKED_MSG);
    ctx.setStatus(msg, !ctx.S.saveWarned);
    ctx.S.saveWarned = true;
  }

  function showDevice(only = null) {
    if (!mainShown()) {
      if (ctx.S.model) {
        if (ctx.S.saveBlocked) { delete ctx.S.openMark; saveWarning(); }
        else setIdle();
        render(true, 'split', 'split');
      }
      ctx.renderProps();
      return;
    }
    ctx.view = 'device';
    $('#catalog').hidden = true;
    $('#device').hidden = false;
    showDeviceTools(true);
    ctx.layoutProject?.();
    syncDeviceTools();
    guardMemoryTab();
    syncDeviceTabs();
    ctx.renderTabs();
    if (ctx.S.model) {
      if (ctx.S.saveBlocked) { delete ctx.S.openMark; saveWarning(); }
      else setIdle();
      render(false, 'main', only);
    }
    ctx.renderProps();
  }

  const HAS_TREE = TREE_TABS;
  const projectAreas = () => (ctx.S?.prj && ctx.deviceAreas ? ctx.deviceAreas(ctx.S) : null);
  const mainShown = () => projectAreas()?.main ?? true;
  const splitShown = () => !!ctx.S?.model && (ctx.S.prj ? !!projectAreas()?.split : !!ctx.split && ctx.view === 'device');
  const areaHosts = () => [...(mainShown() ? [$('#content')] : []), ...(splitShown() && ctx.splitBody?.() ? [ctx.splitBody()] : [])].filter(Boolean);
  const areaView = (a) => (a === 'split' ? ctx.S.split : ctx.S);
  const activeArea = () => (splitShown() && ctx.S.active === 'split' ? 'split' : 'main');
  const activeView = () => areaView(activeArea());
  const sidebar = () => document.querySelector('#device > .workspace > .sidebar');

  const mainState = () => (ctx.S?.prj ? ctx.upperState?.() ?? null : ctx.S);

  function syncToolsOf(tools, st, V, help) {
    if (!tools || !st?.model) return;
    const onComs = V.tab === 'coms';
    const show = V.tab === 'params' || (onComs && !!st.prj);
    if (tools.hidden === show) tools.hidden = !show;
    const btn = (k) => tools.querySelector(`[data-tool="${k}"]`);
    const h = btn('help');
    if (h) {
      if (h.hidden !== onComs) h.hidden = onComs;
      const none = !st.helpSet?.size;
      if (h.disabled !== none) h.disabled = none;
      h.classList.toggle('is-pressed', !none && helpOn(ctx, help, st));
    }
    const hl = btn('highlight');
    if (hl) {
      if (hl.hidden !== (onComs && !st.prj)) hl.hidden = onComs && !st.prj;
      hl.classList.toggle('is-pressed', highlightOn(ctx, help, st));
    }
    const reset = btn('reset');
    const noReset = onComs || !!st.readonly || !!st.busy;
    if (reset && reset.hidden !== noReset) reset.hidden = noReset;
    const recalc = btn('recalc');
    const noRecalc = noReset || !developerModeOn(ctx) || !st.model.calcs?.some((c) => c.rl || c.lr);
    if (recalc && recalc.hidden !== noRecalc) recalc.hidden = noRecalc;
  }
  function syncParamTools() {
    const st = mainState();
    if (st) syncToolsOf($('#param-tools'), st, st, 'main');
  }

  function markAreas() {
    if (ctx.S?.prj) return;
    const on = splitShown();
    document.querySelector('.device-tabs')?.classList.toggle('is-inactive-area', on && activeArea() === 'split');
    document.querySelector('#split-pane .split-tabs')?.classList.toggle('is-inactive-area', on && activeArea() === 'main');
  }

  function setActiveArea(a, force = false) {
    const next = splitShown() && a === 'split' ? 'split' : 'main';
    if (ctx.S.active === next && !force) return;
    ctx.S.active = next;
    if (ctx.S.model) markAreas();
    if (syncFocus()) ctx.renderProps?.();
  }

  function contentFocus(e, area = 'main') {
    ctx.S.panelFocus = false;
    setActiveArea(area);
    const V = areaView(area);
    const prm = e.target.closest('.param[data-ref]');
    const co = e.target.closest('tr[data-ref]');
    if (!prm && e.type === 'click' && V.areaFocus?.kind === 'param') clearParamFocus(area);
    if (prm) { V.areaFocus = { kind: 'param', ref: prm.dataset.ref }; ctx.focusParamMemory?.(prm.dataset.ref); }
    else if (co && V.tab === 'coms') V.areaFocus = { kind: 'com', id: co.dataset.ref };
    syncFocus();
    const page = e.target.closest('.page');
    let h = e.target.closest('[data-help]');
    if (h === page) h = null;
    const onElement = e.target.closest('.param, .separator, .block, .btn-row, .grid-cell');
    if (h) V.help = h.dataset.help;
    else if (!onElement) { const ph = ctx.pageHelp(area); if (ph) V.help = ph; }
    ctx.renderProps();
    ctx.renderHelpPane();
  }

  function clearParamFocus(area) {
    const V = ctx.S ? areaView(area) : null;
    if (!V || V.areaFocus?.kind !== 'param') return;
    V.areaFocus = null;
    if (activeArea() === area && syncFocus()) ctx.renderProps?.();
  }
  const KEEP_FOCUS = '#props, .ui-sel-list, .ui-sel-pop, .color-popup, .date-calendar, [role="listbox"], [role="dialog"], [role="menu"]';
  const POPUP_OPEN = '.ui-sel-list, .color-popup, .date-calendar';
  const inKeep = (node, area) => {
    if (!node?.closest) return false;
    if (node.closest(KEEP_FOCUS)) return true;
    const own = area === 'split' ? ctx.splitBody?.() : $('#content');
    return !!own && own.contains(node) && !!node.closest('.param[data-ref]');
  };
  function paramLeave(e, area = 'main') {
    if (!e.target?.closest?.('.param[data-ref]')) return;
    if (e.relatedTarget && inKeep(e.relatedTarget, area)) return;
    setTimeout(() => {
      if (!ctx.S || areaView(area)?.areaFocus?.kind !== 'param') return;
      if (document.querySelector(POPUP_OPEN)) return;
      if (e.target.isConnected === false) return;
      const a = document.activeElement;
      if (a && a !== document.body && inKeep(a, area)) return;
      clearParamFocus(area);
    }, 0);
  }
  function paramPointerAway(target) {
    if (!ctx.S) return;
    for (const area of ['main', 'split']) {
      if (areaView(area)?.areaFocus?.kind !== 'param' || (area === 'split' && !ctx.S.split)) continue;
      if (target?.closest?.(KEEP_FOCUS)) continue;
      const prm = target?.closest?.('.param[data-ref]');
      if (prm && areaHosts().some((h) => h.contains(prm))) continue;
      clearParamFocus(area);
    }
  }

  function syncFocus() {
    const V = ctx.S ? activeView() : null;
    if (!V || V.areaFocus === undefined) return false;
    const f = ctx.S.panelFocus ? null : V.areaFocus ?? null;
    if (ctx.S.focus === f) return false;
    ctx.S.focus = f;
    return true;
  }

  const comMarked = (V, id) => V.highlightCo?.split('@')[0] === id;
  function noteAreaContext(area) {
    const V = areaView(area);
    if (!V || V.areaFocus === undefined) return false;
    const key = `${V.tab}|${V.tab === 'params' ? V.selected?.params ?? '' : V.tab === 'coms' ? V.selected?.coms ?? '' : ''}`;
    if (V.focusCtx === key) return false;
    const old = V.focusCtx;
    V.focusCtx = key;
    const stash = V.focusStash ?? (V.focusStash = {});
    if (old != null) { if (V.areaFocus && V.areaFocus.kind !== 'param') stash[old] = V.areaFocus; else delete stash[old]; }
    const back = stash[key];
    const ok = back && back.kind === 'com' && comMarked(V, back.id);
    const next = ok ? back : null;
    if (!V.areaFocus && !next) return false;
    V.areaFocus = next;
    return syncFocus();
  }

  function guardMemoryTab() {
    if (!ctx.S) return;
    const on = developerModeOn(ctx);
    const changed = fallBackFromMemory(ctx.S, on);
    fallBackFromMemory(ctx.S.split, on);
    if (changed && mainShown()) syncDeviceTabs();
  }

  function renderTitle() {
    if (!mainShown()) return;
    const el = $('#device-title');
    wireNavTitle(el);
    showNavTitle(el, ctx.S);
    syncParamTools();
  }

  function wireNavTitle(el) {
    if (!el) return;
    el.onclick = () => {
      if (globalThis.getSelection?.()?.toString()) return;
      const st = mainState();
      if (!st?.model) return;
      const prev = ctx.S;
      ctx.S = st;
      try { centerNavTitle('main'); } finally { ctx.S = prev; }
    };
  }

  function centerNavTitle(area = 'main') {
    const V = area === 'split' ? ctx.S?.split : ctx.S;
    if (!V || !ctx.S?.model) return;
    if (ctx.S.prj) ctx.centerNavTree?.(ctx.S, area);
    centerParamPage(area);
  }

  function centerParamPage(area = 'main', id = null, ifHidden = false) {
    const V = area === 'split' ? ctx.S?.split : ctx.S;
    if (!V || !ctx.S?.model || V.tab !== 'params' || !V.expanded || !(area === 'split' ? splitShown() : mainShown())) return false;
    if (id === null) {
      const closed = (findPath(ctx.S.pages ?? [], V.selected.params) ?? []).slice(0, -1).filter((p) => !V.expanded.has(p.id));
      if (closed.length) { for (const p of closed) V.expanded.add(p.id); ctx.renderTree?.(area); }
      if (area === 'main' && !ifHidden) mainScroll.cancel();
    }
    const host = area === 'split' ? ctx.splitTree?.() : (ctx.treeHost?.() ?? $('#tree'));
    const li = id === null ? null : [...(host?.querySelectorAll('li.tree-node') ?? [])].find((x) => x.dataset.key === id);
    const row = id === null ? host?.querySelector('.tree-item.selected') : li?.querySelector(':scope > .tree-item');
    if (!row) return false;
    if (ifHidden) return revealRowIfHidden(row);
    centerRow(row);
    return true;
  }

  function centerChannelIn(st, area, id, ifHidden = false) {
    const prev = ctx.S;
    ctx.S = st;
    try { return centerParamPage(area, id, ifHidden); } finally { ctx.S = prev; }
  }

  function showNavTitle(el, V) {
    if (!el) return;
    const tokens = navTokens(navPartsOf(V));
    const text = navText(tokens);
    const full = titleOf(V);
    const tip = full || text;
    setNavTokens(el, tokens);
    if (el.dataset.tooltipTitle !== undefined) { if (tip && el.dataset.tooltipTitle !== tip) el.dataset.tooltipTitle = tip; return; }
    if ((el.getAttribute('title') ?? '') !== tip) { if (tip) el.setAttribute('title', tip); else el.removeAttribute('title'); }
  }

  function navPartsOf(V) {
    if (V.tab === 'params') return pathPartsOf(V);
    const many = V === ctx.S ? ctx.multiDevices?.() : null;
    const name = many ? appTitle(ctx.S) : ctx.S.label || appTitle(ctx.S);
    return (many ? [tn(many.states.length, '1 Gerät', '{n} Geräte'), name] : [name]).map(singleLine);
  }

  const titleOf = (V) => navText(navTokens(pathPartsOf(V)));
  function pathPartsOf(V) {
    if (V.tab === 'assocs') return [];
    const many = V === ctx.S ? ctx.multiDevices?.() : null;
    const parts = [many ? appTitle(ctx.S) : ctx.S.label || appTitle(ctx.S)];
    if (many) parts.unshift(tn(many.states.length, '1 Gerät', '{n} Geräte'));
    if (V.tab === 'params') {
      const multi = multiOf(V, flatPages(ctx.S.pages ?? []));
      if (multi) parts.push(...commonPath(ctx.S.pages, multi).map((p) => p.title), '...');
      else parts.push(...(findPath(ctx.S.pages ?? [], V.selected.params) ?? []).map((p) => p.title));
    }
    else if (isExtensionTab(V.tab)) { }
    else if (V.tab === 'coms') {
      parts.push(t('Kommunikationsobjekte'));
    } else if (V.tab === 'memory') {
      parts.push(t('Speicher'));
      const seg = ctx.S.model.segments?.find((s) => s.id === V.mem.seg);
      if (seg) parts.push(seg.name);
    } else parts.push(t('Kanäle'));
    return parts.map(singleLine);
  }

  let titleFit = null;
  function fitTitlebar() {
    if (titleFit) return;
    const bar = document.querySelector('#device > .device-titlebar');
    if (bar) titleFit = createTitlebarFit(bar);
  }

  function memoryTools() {
    const bar = document.querySelector('#device > .device-titlebar');
    if (!bar) return null;
    let mt = bar.querySelector('#mem-tools');
    if (!mt) {
      mt = el('span', 'param-tools', { id: 'mem-tools', hidden: '' });
      const box = bar.querySelector(':scope > .search-box');
      if (box) box.before(mt); else bar.append(mt);
    }
    return mt;
  }

  function renderMainContent() {
    if (!mainShown()) return;
    const host = $('#content');
    ctx.noteParamArea?.('main', { st: ctx.S, tab: ctx.S.tab, hosts: [host, $('#tree')] });
    if (isExtensionTab(ctx.S.tab)) { releaseMemory(host); ctx.dropLinkRows?.('main'); return; }
    if (ctx.S.tab !== 'memory') releaseMemory(host);
    const mt = memoryTools();
    if (mt && ctx.S.tab !== 'memory') mt.hidden = true;
    const at = $('#assoc-tools');
    if (at && ctx.S.tab !== 'assocs') at.hidden = true;
    if (ctx.S.tab === 'assocs') ctx.renderTunnelAssocs?.(host);
    else if (ctx.S.tab === 'params') ctx.renderParamsContent(host, 'main');
    else if (ctx.S.tab === 'coms') ctx.renderComsContent();
    else if (ctx.S.tab === 'memory') {
      ctx.followParamMemory?.(ctx.S.mem);
      renderMemory(host, ctx.S.model, ctx.S.values, ctx.S.mem, () => render(true), { charset: deviceCharset(ctx), actions: ctx.memoryActions?.(ctx.S), check: memoryCheck(ctx), tools: mt, search: deviceSearchText(ctx, 'main', 'memory') });
    } else ctx.renderChannelsContent();
  }

  let tabBar = null;
  function selectMainTab(key) {
    if (!ctx.S) return;
    ctx.commitPending?.(ctx.S);
    ctx.S.tab = key;
    delete ctx.S.hiddenTab;
    ctx.setActiveArea('main');
    ctx.notePanelTab?.(ctx.S, 'main');
    ctx.render();
    if (key !== 'assocs') ctx.syncDeviceHash?.(ctx.S, 'main');
  }
  function mainBadge(key, tun) {
    if (!ctx.S?.model) return '';
    if (key === 'channels') return ctx.buildChannels ? String(ctx.buildChannels().length) : '';
    if (key === 'assocs') return tun ? String(tun.count) : '';
    if (key === 'coms') return ctx.countComs ? comBadge(ctx.S, ctx.countComs(ctx.S.model.dynamic)) : '';
    return '';
  }
  function mainExtensions(tun) {
    if (!ctx.config?.modules?.extensions || ctx.memo?.extensions?.failed) return [];
    const host = ctx.memo?.extensions?.host;
    return host ? host.tabsFor(ctx.S, !!tun) : null;
  }
  function syncDeviceTabs(st = ctx.S, coms = null) {
    const nav = document.querySelector('.device-tabs');
    if (!nav || !ctx.S) return;
    if (st !== ctx.S) { if (coms !== null) tabBar?.setBadge('coms', coms); return; }
    if (tabBar?.nav !== nav) { tabBar?.destroy(); tabBar = createDeviceTabBar(nav, { attr: 'data-tab', onSelect: selectMainTab }); }
    const tun = mainShown() ? ctx.tunnelOf?.(ctx.S) ?? null : null;
    tabBar.update({ tab: ctx.S.tab, tunnel: tun, developer: developerModeOn(ctx), extensions: mainExtensions(tun), badge: (k) => mainBadge(k, tun) });
  }

  function syncTunnelTabs() {
    if (!ctx.S) return;
    const tun = mainShown() ? ctx.tunnelOf?.(ctx.S) ?? null : null;
    if (tun) {
      const key = `${tun.dv.id}:${tun.index}`;
      if (ctx.S.tunnelTabFor !== key) {
        if (ctx.S.tabBeforeTunnel === undefined && ctx.S.tab !== 'assocs') ctx.S.tabBeforeTunnel = ctx.S.tab;
        ctx.S.tunnelTabFor = key;
        ctx.S.tab = tun.count && !tun.noBus ? 'assocs' : 'params';
      } else if ((ctx.S.tab !== 'assocs' || tun.noBus) && ctx.S.tab !== 'params') ctx.S.tab = 'params';
    } else if (ctx.S.tunnelTabFor !== undefined) {
      delete ctx.S.tunnelTabFor;
      if (ctx.S.tab === 'assocs' || ctx.S.tabBeforeTunnel !== undefined) ctx.S.tab = ctx.S.tabBeforeTunnel ?? 'params';
      delete ctx.S.tabBeforeTunnel;
    }
    syncDeviceTabs();
  }

  function syncExtensionTabs() {
    const main = document.querySelector('#device .device-main');
    if (!ctx.S || !main) return;
    const wanted = isExtensionTab(ctx.S.tab);
    const known = (ctx.memo ??= {}).extensions;
    if (!known?.host && !ctx.S.prj && !wanted) return;
    const redraw = Object.assign(() => { if (ctx.S?.model && mainShown() && !document.querySelector('#device')?.hidden) ctx.render(true); }, { owner: 'main' });
    const access = extensionsAccess(ctx, redraw);
    if (access.absent) {
      if (wanted) { ctx.S.tab = 'params'; syncDeviceTabs(); ctx.syncDeviceHash?.(ctx.S, 'main'); }
      return;
    }
    if (!access.host) return;
    const before = ctx.S.tab;
    access.host.syncTabs({ main, st: ctx.S, tunnel: !!ctx.tunnelOf?.(ctx.S) });
    syncDeviceTabs();
    if (ctx.S.tab !== before) ctx.syncDeviceHash?.(ctx.S, 'main');
  }

  let searchSig = null;
  let searchShown = '';
  let searchTab = null;
  function syncSearch() {
    const box = ctx.deviceSearch;
    if (!box?.update) return;
    const tab = ctx.S.tab;
    const on = hasDeviceSearch(tab);
    const switched = searchTab !== (on ? tab : null);
    searchTab = on ? tab : null;
    const host = document.getElementById('device-searchbox');
    if (host && host.hidden === on) host.hidden = !on;
    if (!on) return;
    const spec = deviceSearchSpecFor(ctx, tab, 'main');
    const sig = `${tab}|${spec.fields.map((f) => f.key).join(',')}|${spec.gaStyle ?? ''}`;
    if (sig !== searchSig) { searchSig = sig; box.update(spec); }
    const want = deviceSearchText(ctx, 'main', tab);
    if (switched || want !== searchShown) { searchShown = want; box.set?.(want); }
  }
  function onSearchInput(v) {
    if (!searchTab) return;
    searchShown = v;
    ctx.deviceSearchText?.set('main', searchTab, v);
    const st = mainState();
    if (!st?.model) return;
    const prev = ctx.S;
    ctx.S = st;
    try { render(true, 'main', 'main'); } finally { ctx.S = prev; }
  }

  function tabScrollMemo(st, area = 'main') {
    if (!st) return null;
    return ownTabScroll(st.prj ? ctx.tabScrollPanel?.(st, area) ?? null : area === 'split' ? st.split : st);
  }
  const mainScroll = createTabScroll({
    memo: (st) => tabScrollMemo(st, 'main'),
    hosts: () => {
      const content = $('#content');
      return { content, pages: $('#tree'), memDump: content?.querySelector('.mem-dump'), memList: content?.querySelector('.mem-list') };
    },
  });
  let scrollWatched = null;
  function watchMainScroll() {
    const ws = document.querySelector('#device > .workspace') ?? $('#content')?.parentElement;
    if (!ws || ws === scrollWatched) return;
    scrollWatched = ws;
    ws.addEventListener('scroll', () => mainScroll.note(), { capture: true, passive: true });
  }

  function render(keepScroll, resetArea = 'main', only = null) {
    const st = ctx.S;
    renderNow(keepScroll, resetArea, only);
    if (st?.model) syncAssignStatus(st, ctx.setStatus);
    if (st?.model) ctx.onDeviceValuesChanged?.(st);
  }
  function renderNow(keepScroll, resetArea, only) {
    if (!ctx.S.model) return;
    guardMemoryTab();
    ctx.memo.changed = new Map();
    const main = mainShown() && only !== 'split';
    const split = only !== 'main';
    if (!main) {
      if (split && splitShown()) {
        if (ctx.S.split.tab === 'memory') ctx.followParamMemory?.(ctx.S.split.mem);
        ctx.renderSplit(keepScroll || resetArea !== 'split');
        ctx.paintHighlights('split');
      }
      return;
    }
    mainScroll.hold();
    syncTunnelTabs();
    syncExtensionTabs();
    syncSearch();
    const content = $('#content');
    const top = content.scrollTop;
    const left = content.scrollLeft;
    const treeTop = $('#tree').scrollTop;
    if (ctx.S.tab === 'memory') ctx.followParamMemory?.(ctx.S.mem);
    if (split && splitShown() && ctx.S.split.tab === 'memory') ctx.followParamMemory?.(ctx.S.split.mem);
    ctx.renderTree();
    renderMainContent();
    if (noteAreaContext('main')) ctx.renderProps();
    if (split) ctx.renderSplit(keepScroll || resetArea !== 'split');
    renderTitle();
    ctx.renderHelpPane();
    sidebar().hidden = !HAS_TREE.has(ctx.S.tab);
    const title = $('#device-title');
    (title.closest('.device-titlebar') ?? title).hidden = false;
    syncParamTools();
    fitTitlebar();
    syncDeviceTabs();
    const reset = !keepScroll && resetArea === 'main';
    if (!reset) { content.scrollTop = top; content.scrollLeft = left; $('#tree').scrollTop = treeTop; } else content.scrollTop = 0;
    watchMainScroll();
    mainScroll.shown(ctx.S, ctx.S.tab, tabScrollKey(ctx.S, ctx.S), { restore: reset });
    if (ctx.S.revealCo) { const id = ctx.S.revealCo; const soft = ctx.S.revealSoft; ctx.S.revealCo = null; ctx.S.revealSoft = false; mainScroll.cancel(); (soft ? revealRowIfHidden : centerRow)([...content.querySelectorAll('tr[data-ref]')].find((r) => r.dataset.ref === id)); }
    ctx.paintHighlights(split ? null : 'main');
    markAreas();
  }

  function patchDevice(st, marks = false) {
    if (!st?.model) return;
    const prev = ctx.S;
    const other = st !== prev ? (st.prj ? ctx.deviceAreas?.(st) : null) ?? {} : null;
    const upper = () => (other ? ctx.view === 'device' && !!other.main : mainShown());
    const lower = () => (other ? !!other.split : splitShown());
    if (other && !upper() && !lower()) { ctx.onDeviceValuesChanged?.(st); return; }
    ctx.S = st;
    try {
      ctx.memo.changed = new Map();
      if (upper()) {
        const { tab } = st;
        if (tab === 'memory') {
          const c = $('#content');
          const at = [c.scrollTop, c.scrollLeft];
          ctx.renderTree();
          renderMainContent();
          [c.scrollTop, c.scrollLeft] = at;
        }
        syncExtensionTabs();
        if (st.tab !== tab) { render(true); return; }
        if (marks) ctx.markTree?.('main');
      }
      if (lower()) {
        ctx.patchSplit?.();
        if (marks) ctx.markTree?.('split');
      }
      ctx.paintHighlights?.();
      ctx.onDeviceValuesChanged?.(st);
    } finally { ctx.S = prev; }
  }

  const syncAssignNote = () => syncAssignStatus(ctx.S, ctx.setStatus);
  return { patchDevice, syncDeviceTabs, syncExtensionTabs, tabScrollMemo, syncAssignNote, showDevice, guardMemoryTab, syncTunnelTabs, syncSearch, onSearchInput, syncDeviceTools, renderTitle, titleOf, showNavTitle, centerNavTitle, centerParamPage, centerChannelIn, syncToolsOf, syncParamTools, mainState, render, renderMainContent, mainShown, splitShown, areaHosts, areaView, activeArea, activeView, setActiveArea, syncFocus, noteAreaContext, contentFocus, paramLeave, paramPointerAway };
}

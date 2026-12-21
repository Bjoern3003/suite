import { serverBoot } from './server-boot.js';
import { newState, deviceTitle } from '../device/state.js';
import { $, el, showDeviceTools } from './dom.js';
import { ask } from './dialog.js';
import { createStatusNotify } from './status-notify.js';
import { isUnreachable } from '../platform/api-client.js';
import { singleLine } from '../core/format.js';
import { createShellTab, renderShellTabs } from './shell-tab.js';
import { renderSettingsView } from './settings-view.js';
import { createStartView } from './start-view.js';
import { createTabScroller } from './tab-scroller.js';
import { t } from './i18n.js';
import { createContextMenu } from './context-menu.js';
import { parseViewHash, viewHash, diagKeyOf, diagIdOf, devicePart, parseCatalogTail, applyDevicePart } from './routes.js';
import { createNavControl, replaceUrl } from './nav-control.js';
import { viewStorage } from '../platform/view-storage.js';
import { createServerStatus } from './server-status.js';

export function createShell(ctx) {
  const startView = ctx.config.features?.start ? createStartView(ctx) : null;
  const isStart = () => !!startView && /^(#|#\/start)?$/.test(location.hash);

  const replaceHash = (h) => { replaceUrl(h); navControl.settle(h); };

  const navControl = createNavControl(ctx);
  ctx.nav = navControl.nav;
  ctx.navStepHere = navControl.stepHere;
  ctx.navStepAgain = navControl.stepAgain;
  ctx.navKeepStep = navControl.keepStep;
  ctx.replaceHash = replaceHash;

  const catalogBase = (st) => `#/p/${st.pid}/${encodeURIComponent(st.appId)}`;
  const catalogHash = (st) => {
    const lower = ctx.split && st.split ? devicePart(st.split) : '';
    return `${catalogBase(st)}${devicePart(st)}${lower ? `/split${lower}` : ''}`;
  };
  ctx.deviceHash = (st, area = 'main') => (st?.prj ? ctx.projectDeviceHash?.(st, area) ?? null : st?.model ? catalogHash(st) : null);
  ctx.syncDeviceHash = (st, area = 'main') => {
    if (!st?.prj && !(ctx.view === 'device' && ctx.S === st)) return;
    const h = ctx.deviceHash(st, area);
    if (!h || location.hash === h) return;
    if (st.prj && area === 'split') navControl.keepStep();
    location.hash = h;
  };
  ctx.pullDeviceHash = (st, area = 'main') => {
    queueMicrotask(() => {
      if (routing || !st?.model || (!st.prj && !(ctx.view === 'device' && ctx.S === st))) return;
      const h = ctx.deviceHash(st, area);
      const now = location.hash;
      const base = st.prj ? `#/prj/${st.prj}` : catalogBase(st);
      if (!h || h === now || !(now === base || now.startsWith(`${base}/`))) return;
      replaceHash(h);
      if (ctx.nav.current()?.hash === now) ctx.nav.mark({ hash: h });
      const tab = ctx.tabs.find((x) => x.state === st);
      if (tab && !st.prj) tab.lastHash = h;
      if (st.prj) ctx.noteProjectHash?.(st.prj, h);
    });
  };

  const editorHome = !!ctx.config.features?.projects;
  const homeHash = editorHome ? '#/prj' : '#/';

  let catalogRetry = null;
  let catalogFailed = false;
  let started = false;
  ctx.isStarted = () => started;
  let routing = 0;
  ctx.isRouting = () => routing > 0;
  async function route() {
    if (navControl.holdRoute()) return;
    const step = navControl.begin();
    routing++;
    try {
      if (ctx.hasPending?.()) {
        await ctx.commitPending();
        while (navControl.holdRoute()) await navControl.whenReleased();
        if (navControl.overtaken(step)) return;
      }
      await routeView();
      if (ctx.catalogLoaded) navControl.end(step, isStart() ? '#/start' : undefined);
    } finally {
      routing--;
      if (ctx.navStep === step) { ctx.navStep = null; navControl.updateButtons(); }
      if (ctx.catalogLoaded) { started = true; ctx.startReady?.(); }
    }
  }
  async function routeView() {
    if (editorHome && /^#?$/.test(location.hash)) replaceHash('#/prj');
    if (!ctx.catalogLoaded) {
      try { await ctx.catalog.load(); } catch (e) {
        const net = ctx.config.api?.transport !== 'worker' && isUnreachable(e);
        if (!ctx.startFailed?.(net, e?.message)) setStatus(net ? t('Server nicht erreichbar.') : (e?.message || t('Server nicht erreichbar.')), !net && !catalogFailed ? true : 'offline');
        catalogFailed = true;
        clearTimeout(catalogRetry);
        catalogRetry = setTimeout(() => { if (!ctx.catalogLoaded) route(); }, 5000);
        return;
      }
      ctx.catalogLoaded = true;
      await restoreTabs();
      await ctx.restoreProjectTabs?.();
      ctx.startServerWatch?.();
    }
    const pathEl = $('#toolbar-path');
    if (pathEl && !(/^#\/p\//.test(location.hash) && ctx.view === 'device' && ctx.S && !ctx.S.prj)) pathEl.hidden = true;
    const vr = parseViewHash(location.hash);
    const settingsHost = $('#settings');
    if (settingsHost) settingsHost.hidden = vr?.view !== 'settings';
    const diagHost = $('#diagnostics');
    if (diagHost) diagHost.hidden = !(ctx.diagnostics && vr?.view === 'diagnostics');
    ctx.diagnostics?.showTools?.(vr?.view === 'diagnostics');
    const startHost = $('#start');
    if (startHost) startHost.hidden = !isStart();
    const bar = $('.shell-toolbar');
    if (bar) bar.hidden = isStart();
    if (isStart()) { showStart(); return; }
    if (ctx.routeProjects && /^#\/prj(\/|$)/.test(location.hash)) { await ctx.routeProjects(location.hash); return; }
    if (vr?.view === 'settings') { showSettings(vr.key); return; }
    if (ctx.diagnostics && vr?.view === 'diagnostics') { showDiagnostics(vr.key, vr.param); return; }
    const m = /^#\/p\/([0-9a-f]+)(?:\/(.*))?$/.exec(location.hash);
    if (!m) { showCatalog(); return; }
    const entry = ctx.catalog.productEntry(m[1]);
    if (!entry) { setStatus(t('Produkt nicht im Katalog.'), started ? 'hint' : undefined); replaceHash(homeHash); return routeView(); }
    const tail = parseCatalogTail(m[2]);
    const appId = tail.app ? (entry.apps.some((a) => a.id === tail.app) ? tail.app : null) : (entry.apps[0]?.id ?? null);
    if (appId === null) { setStatus(t('Applikation nicht im Katalog.'), started ? 'hint' : undefined); replaceHash(homeHash); return routeView(); }
    const tab = ensureTab(entry, appId);
    const st = tab.state;
    const routed = location.hash;
    const apply = () => {
      const segs = st.model.segments;
      const main = applyDevicePart(st, tail.main, segs);
      const split = !!(ctx.split && tail.split && st.split && applyDevicePart(st.split, tail.split, segs));
      if (split) ctx.setSplitTab?.(st, tail.split.tab);
      return { main, split };
    };
    const shown = !!st.model && ctx.view === 'device' && ctx.S === st && !st.loading && !viewDiverged();
    const here = () => ctx.S === st && ctx.view === 'device' && location.hash === routed;
    const loadedBefore = !!st.model;
    const before = st.model ? apply() : { main: false, split: false };
    if (shown) {
      if (before.main || before.split) {
        ctx.render(false, before.main ? 'main' : 'split', before.main && before.split ? null : before.main ? 'main' : 'split');
        ctx.renderProps?.();
      }
    } else {
      await openState(st);
      if (st.model && here() && !loadedBefore && !before.main && !before.split) {
        const after = apply();
        if (after.main || after.split) ctx.showDevice();
      }
    }
    let want = routed;
    if (st.model && here()) {
      want = catalogHash(st);
      if (want !== routed) replaceHash(want);
    }
    if (ctx.S === st && ctx.view === 'device' && (location.hash === routed || location.hash === want)) tab.lastHash = location.hash;
  }

  function ensureTab(entry, appId) {
    const key = `${entry.id}/${appId}`;
    let tab = ctx.tabs.find((t) => t.key === key);
    if (!tab) {
      tab = { key, state: newState(entry.id, appId, entry) };
      ctx.tabs.push(tab);
    }
    return tab;
  }

  async function openState(st, { only = null } = {}) {
    ctx.S = st;
    if (st.model) { ctx.showDevice(only); return; }
    ctx.view = 'device';
    $('#catalog').hidden = true;
    $('#device').hidden = false;
    ctx.layoutProject?.();
    $('#tree').replaceChildren();
    $('#device-title').textContent = '';
    $('#device-title').removeAttribute('title');
    $('#content').replaceChildren(el('p', 'empty', {}, el('span', 'mdi mdi-loading mdi-spin'), document.createTextNode(' ' + t('Lade Applikation …'))));
    if (only !== 'main') ctx.renderSplit?.();
    ctx.renderHelpPane?.();
    renderTabs();
    const saving = closing.get(ctx.tabs.find((x) => x.state === st)?.key);
    st.loading ??= (saving ? saving.then(() => ctx.loadApp(st.appId)) : ctx.loadApp(st.appId)).finally(() => { st.loading = null; });
    await st.loading;
  }

  const closing = new Map();
  function forgetNav(key) {
    const [pid, ...rest] = key.split('/');
    ctx.nav.drop(ctx.nav.keyOf(`#/p/${pid}/${encodeURIComponent(rest.join('/'))}`));
    ctx.nav.drop(ctx.nav.keyOf(`#/p/${pid}`));
    navControl.updateButtons();
  }
  function closeTab(key) {
    const i = ctx.tabs.findIndex((t) => t.key === key);
    if (i < 0) return;
    const st = ctx.tabs[i].state;
    if (ctx.hasPending?.(st)) { ctx.commitPending(st).then(() => closeTab(key)); return; }
    if (st.saveTimer || st.saveRun) {
      const p = Promise.resolve(ctx.saveState(st)).finally(() => { if (closing.get(key) === p) closing.delete(key); });
      closing.set(key, p);
    }
    const wasActive = ctx.view === 'device' && ctx.S === st;
    ctx.tabs.splice(i, 1);
    forgetNav(key);
    if (!wasActive) { renderTabs(); return; }
    const rest = ctx.tabs.filter((t) => !t.prj);
    const next = rest.find((t) => ctx.tabs.indexOf(t) >= i) ?? rest.filter((t) => ctx.tabs.indexOf(t) < i).pop();
    location.hash = next ? `#/p/${next.key.split('/')[0]}/${encodeURIComponent(next.state.appId)}` : homeHash;
  }

  function stopSaving(st) {
    clearTimeout(st.saveTimer);
    st.saveTimer = null;
    st.saveBlocked = true;
  }

  function replaceTabs(list) {
    let reopen = null;
    for (const { from, to, apps } of list) {
      for (const t of ctx.tabs.filter((x) => x.state.pid === from && !x.prj)) {
        const st = t.state;
        stopSaving(st);
        forgetNav(t.key);
        const appId = apps.find(([a]) => a === st.appId)?.[1];
        const entry = ctx.catalog.productEntry(to);
        const i = ctx.tabs.indexOf(t);
        if (!appId || !entry) { ctx.tabs.splice(i, 1); continue; }
        const key = `${to}/${appId}`;
        if (ctx.tabs.some((x) => x.key === key)) ctx.tabs.splice(i, 1);
        else ctx.tabs[i] = { key, state: newState(to, appId, entry) };
        if (ctx.S === st && ctx.view === 'device') reopen = `#/p/${to}/${encodeURIComponent(appId)}`;
      }
    }
    if (reopen) { replaceHash(reopen); route(); } else renderTabs();
  }

  function removeTabs(pids) {
    const gone = new Set(pids);
    const hit = ctx.tabs.filter((t) => gone.has(t.state.pid) && !t.prj);
    if (!hit.length) return;
    for (const t of hit) { stopSaving(t.state); forgetNav(t.key); ctx.tabs.splice(ctx.tabs.indexOf(t), 1); }
    if (ctx.view === 'device' && !ctx.S.prj && gone.has(ctx.S.pid)) { replaceHash(homeHash); route(); } else renderTabs();
  }

  const VIEW_HOSTS = { catalog: '#catalog', device: '#device', settings: '#settings', diagnostics: '#diagnostics', start: '#start', projects: '#projects', project: '#project' };
  function viewsOfHash(hash) {
    const vr = parseViewHash(hash);
    if (vr) return [vr.view];
    if (/^#\/prj(\/|$)/.test(hash)) return ['projects', 'project', 'device'];
    if (/^#\/p\//.test(hash)) return ['device'];
    if (isStart()) return ['start'];
    return ['catalog'];
  }
  function viewDiverged() {
    if (!viewsOfHash(location.hash).includes(ctx.view)) return true;
    const host = $(VIEW_HOSTS[ctx.view] ?? '');
    return !host || host.hidden || !host.firstElementChild;
  }

  const busyApi = ctx.config.api?.busy && ctx.config.api.transport === 'http' ? ctx.config.api.busy : null;
  const serverEl = busyApi ? $('#server-status') : null;
  if (serverEl) createServerStatus(serverEl, busyApi);

  let scroller = null;
  let scrollerHost = null;
  let devTabMenu = null;

  function moveTab(from, to, before) {
    if (from.group !== to.group || from.id === to.id) return;
    if (from.group === 'prj') { ctx.moveProjectTab?.(from.id, to.id, before); return; }
    const i = ctx.tabs.findIndex((x) => x.key === from.id);
    if (i < 0) return;
    const [item] = ctx.tabs.splice(i, 1);
    const j = ctx.tabs.findIndex((x) => x.key === to.id);
    ctx.tabs.splice(j < 0 ? ctx.tabs.length : j + (before ? 0 : 1), 0, item);
    renderTabs();
  }

  function renderTabs() {
    ctx.syncConnectionSelect?.();
    const host = $('#shell-tabs');
    if (scrollerHost !== host) {
      scroller?.destroy();
      scrollerHost = host;
      scroller = host ? createTabScroller(host, { onMove: moveTab }) : null;
    }
    const tab = (o) => createShellTab({ ...o, onClick: (e) => {
      const before = location.hash;
      o.onClick(e);
      if (location.hash === before && viewDiverged()) route();
    } });
    const own = ctx.tabs.filter((d) => !d.prj);
    const free = !ctx.preparingFront?.();
    const projects = !!ctx.config.features?.projects;
    const start = startView ? tab({ key: 'start', icon: 'home-outline', title: t('Start'), active: free && ctx.view === 'start', cls: 'is-home', onClick: () => { location.hash = '#/start'; } }) : null;
    const home = projects ? tab({ key: 'projects', icon: 'home-outline', title: t('Projekte'), active: free && ctx.view === 'projects', cls: 'is-home', onClick: () => { location.hash = '#/prj'; } }) : null;
    const catalog = tab({ key: 'catalog', icon: 'book-open-page-variant-outline', title: t('Katalog'), active: free && ctx.view === 'catalog', cls: editorHome ? 'is-catalog' : '', onClick: () => { location.hash = '#/'; } });
    const fixedLeft = [...(start ? [start] : []), ...(home ? [home] : []), ...(editorHome ? [] : [catalog])];
    const list = [
      ...(ctx.projectTabs?.(tab) ?? []),
      ...own.map((d) => {
        const st = d.state;
        const title = st.tabLabel ?? deviceTitle(st, t);
        return tab({ key: `dev:${d.key}`, icon: 'network-outline', title, active: free && ctx.view === 'device' && ctx.S === st,
          onClick: () => { location.hash = ctx.deviceHash(st) ?? d.lastHash ?? `#/p/${st.pid}/${encodeURIComponent(st.appId)}`; },
          onClose: () => closeTab(d.key), drag: { group: 'dev', id: d.key },
          onMenu: (e, node) => {
            devTabMenu ??= createContextMenu();
            devTabMenu.open([{ action: 'close', icon: 'tab-remove', label: t('Schließen'), gesture: 'middleclick' }], e.clientX, e.clientY, (action) => { if (action === 'close') closeTab(d.key); }, { target: node });
          } });
      })];
    const settings = tab({ key: 'settings', icon: 'cog-outline', title: t('Einstellungen'), active: free && ctx.view === 'settings', cls: 'is-settings', onClick: () => { location.hash = viewHash('settings', ctx.settingsArea); } });
    const diag = ctx.diagnostics ? tab({ key: 'diagnostics', icon: 'stethoscope', title: t('Diagnose'), active: free && ctx.view === 'diagnostics', cls: 'is-diagnostics', onClick: () => { location.hash = diagHash(); } }) : null;
    renderShellTabs(scroller, list, [...(editorHome ? [catalog] : []), ...(diag ? [diag] : []), settings], { fixedLeft });
    const saved = own.map((t) => ({ pid: t.state.pid, appId: t.state.appId }));
    if (ctx.catalogLoaded) try { viewStorage().setItem('openknx.tabs', JSON.stringify(editorHome ? { boot: ctx.boot ?? ctx.storedBoot ?? null, tabs: saved } : saved)); } catch { }
  }

  async function restoreTabs() {
    let raw = null;
    try { raw = JSON.parse(viewStorage().getItem('openknx.tabs') || '[]'); } catch { raw = null; }
    const list = Array.isArray(raw) ? raw : (editorHome && Array.isArray(raw?.tabs) ? raw.tabs : []);
    if (editorHome) { if (typeof raw?.boot === 'string') ctx.storedBoot ??= raw.boot; await serverBoot(ctx); }
    for (const item of list) {
      const { pid, appId } = item ?? {};
      if (typeof pid !== 'string' || typeof appId !== 'string') continue;
      const entry = ctx.catalog.productEntry(pid);
      if (!entry || !entry.apps.some((a) => a.id === appId)) continue;
      const key = `${pid}/${appId}`;
      if (!ctx.tabs.some((t) => t.key === key)) ctx.tabs.push({ key, state: newState(pid, appId, entry) });
    }
  }

  function showSettings(key) {
    const wasShown = ctx.view === 'settings' && !!$('#settings')?.childElementCount;
    if (key) ctx.settingsArea = key;
    ctx.view = 'settings';
    let host = $('#settings');
    if (!host) { host = el('section', 'settings-host', { id: 'settings' }); $('.shell-main').append(host); }
    host.hidden = false;
    if (wasShown && key && key === ctx.settingsShown) { renderSettingsContext(); return; }
    $('#device').hidden = true;
    $('#catalog').hidden = true;
    showDeviceTools(false);
    $('#toolbar-context').textContent = t('Einstellungen');
    document.title = `${ctx.config.name} – ${t('Einstellungen')}`;
    ctx.layoutProject?.();
    renderSettingsView(host, ctx);
    ctx.settingsShown = ctx.settingsArea;
    replaceHash(viewHash('settings', ctx.settingsArea));
    renderSettingsContext();
    renderTabs();
    ctx.renderProps();
  }

  const diagParam = () => {
    const d = ctx.diagnostics;
    if (d?.routeParam) return d.routeParam() || undefined;
    return d?.state?.area === 'device' ? d.deviceAddress?.() || undefined : undefined;
  };
  const diagHash = () => viewHash('diagnostics', diagKeyOf((ctx.diagnostics?.activeView?.() ?? ctx.diagnostics)?.state?.area), diagParam());
  ctx.navigateArea = (view, key, param) => {
    if (view === 'settings') ctx.settingsShown = key;
    const h = viewHash(view, key, param);
    if (location.hash !== h) location.hash = h;
  };

  function showDiagnostics(key, param) {
    const wasShown = ctx.view === 'diagnostics' && !!$('#diagnostics')?.childElementCount;
    const want = key ? diagIdOf(key) : null;
    const st = ctx.diagnostics.state;
    ctx.view = 'diagnostics';
    let host = $('#diagnostics');
    if (!host) { host = el('section', 'diag-host', { id: 'diagnostics' }); $('.shell-main').append(host); }
    host.hidden = false;
    let same;
    if (ctx.diagnostics.showRoute) same = !want || !ctx.diagnostics.showRoute(want, param);
    else {
      same = !want || want === st.area;
      if (!same) ctx.diagnostics.switchArea(want);
    }
    if (st.area === 'device' && param) ctx.diagnostics.setDeviceAddress?.(param);
    replaceHash(diagHash());
    if (wasShown && same) { renderDiagnosticsContext(); return; }
    $('#device').hidden = true;
    $('#catalog').hidden = true;
    showDeviceTools(false);
    document.title = `${ctx.config.name} – ${t('Diagnose')}`;
    ctx.layoutProject?.();
    ctx.diagnostics.render(host);
    renderDiagnosticsContext();
    renderTabs();
    ctx.renderProps();
  }

  function showStart() {
    ctx.view = 'start';
    let host = $('#start');
    if (!host) { host = el('section', 'start-host', { id: 'start' }); $('.shell-main').append(host); }
    host.hidden = false;
    $('#device').hidden = true;
    $('#catalog').hidden = true;
    showDeviceTools(false);
    $('#toolbar-context').textContent = t('Start');
    showToolbarContext();
    document.title = ctx.config.name;
    ctx.layoutProject?.();
    startView.render(host);
    renderTabs();
    ctx.renderProps();
  }

  function renderSettingsContext() {
    if (ctx.view !== 'settings') return;
    $('#toolbar-context').textContent = t('Einstellungen');
    $('#toolbar-context').hidden = true;
    const sep = document.querySelector('.shell-toolbar .tool-sep');
    if (sep) sep.hidden = true;
    const path = $('#toolbar-path');
    if (path) path.hidden = true;
  }
  const showToolbarContext = () => {
    $('#toolbar-context').hidden = false;
    const sep = document.querySelector('.shell-toolbar .tool-sep');
    if (sep) sep.hidden = false;
  };
  ctx.renderSettingsContext = renderSettingsContext;

  function renderDiagnosticsContext() {
    if (ctx.view !== 'diagnostics') return;
    $('#toolbar-context').textContent = t('Diagnose');
    $('#toolbar-context').hidden = true;
    const sep = document.querySelector('.shell-toolbar .tool-sep');
    if (sep) sep.hidden = true;
    const path = $('#toolbar-path');
    if (path) path.hidden = true;
  }
  ctx.renderDiagnosticsContext = renderDiagnosticsContext;

  function renderCatalogContext() {
    if (ctx.view !== 'catalog') return;
    $('#toolbar-context').textContent = t('Katalog');
    showToolbarContext();
    const path = $('#toolbar-path');
    if (!path) return;
    const parts = ctx.catalog.nodePath?.() ?? [];
    path.textContent = parts.map(singleLine).join(' > ');
    path.hidden = !parts.length;
  }

  function showCatalog() {
    ctx.view = 'catalog';
    $('#device').hidden = true;
    $('#catalog').hidden = false;
    showDeviceTools(false);
    renderCatalogContext();
    document.title = `${ctx.config.name} – ${t('Katalog')}`;
    ctx.layoutProject?.();
    ctx.catalog.render();
    renderTabs();
    ctx.renderProps();
  }

  const notify = createStatusNotify({ statusEl: $('#status'), ask });
  const setStatus = notify.setStatus;

  return { route, routeView, goBack: navControl.goBack, goForward: navControl.goForward, updateNavButtons: navControl.updateButtons, openState, closeTab, replaceTabs, removeTabs, renderTabs, restoreTabs, showCatalog, renderCatalogContext, setStatus };
}

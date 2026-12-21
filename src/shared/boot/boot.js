import { wireProjectConnection } from '../ui/project-connection.js';
import { changeInterfaceAddress } from '../ui/interface-address-dialog.js';
import { projectAddressOwner } from '../ui/project-address-owner.js';
import { projectDeviceAt } from '../ui/usb-context.js';
import { newState, createDeviceState } from '../device/state.js';
import { createStructure } from '../device/structure.js';
import { fmtBytes } from '../core/format.js';
import { createCatalogView } from '../ui/catalog-view.js';
import { createMakerIcons } from '../ui/maker-icons.js';
import { createAppContextMenu } from '../ui/app-context-menu.js';
import { createTooltips } from '../ui/tooltip.js';
import { createDragCursor } from '../ui/drag-cursor.js';
import { createTouchMenu } from '../ui/touch-menu.js';
import { createChannelsTable } from '../ui/channels-table.js';
import { createDeviceView } from '../ui/device-view.js';
import { ask, messageBox, YES_NO_SAFE } from '../ui/dialog.js';
import { $, el } from '../ui/dom.js';
import { createHelpPane } from '../ui/help-pane.js';
import { createHighlightLayer } from '../ui/highlight-layer.js';
import { createIcons } from '../ui/icons.js';
import { createKoTable } from '../ui/ko-table.js';
import { createParamPage } from '../ui/param-page.js';
import { createParamSave } from '../ui/param-save.js';
import { createPropsPanel } from '../ui/props-panel.js';
import { createProjectShell } from '../ui/project-shell.js';
import { createDeviceUndo } from '../ui/device-undo.js';
import { createProjectUndo } from '../ui/project-undo.js';
import { createFindKey } from '../ui/find-key.js';
import { createMemoryTransfer } from '../ui/memory-transfer.js';
import { createShell } from '../ui/shell.js';
import { createServerWatch } from '../ui/server-watch.js';
import { createOperationsResume } from '../ui/operations-resume.js';
import { createServerOffline } from '../ui/server-offline.js';
import { createSearchBox, SEARCH_DELAY_MS } from '../ui/search-box.js';
import { deviceHistoryFields } from '../ui/device-search-fields.js';
import { createDeviceSearchText } from '../ui/device-search-state.js';
import { deviceCharset } from '../ui/settings-view.js';
import { createSplitter } from '../ui/splitter.js';
import { installRegionMark } from '../ui/region-mark.js';
import { installOverlayScrollbars } from '../ui/overlay-scrollbar.js';
import { createSplitPane, loadSplitOn, saveSplitOn, loadSplitDir, saveSplitDir } from '../ui/split-view.js';
import { createSplitButton } from '../ui/split-button.js';
import { createAppConfig, appSettings, appView } from '../platform/app-config.js';
import { useSettings, currentSettings } from '../platform/settings.js';
import { viewStorage, handoverKeyOf, HANDOVER_PREFIX } from '../platform/view-storage.js';
import { createTree } from '../ui/tree.js';
import { setUiLang, translatePage, t, tn, locale } from '../ui/i18n.js';
import { N_, uiLangForLang, uiLangOf } from '../core/i18n.js';
import { createLogin } from '../ui/login.js';
import { resetRestoredGuards } from '../ui/nav-control.js';
import { serverBoot } from '../ui/server-boot.js';
import { linkSuiteHome } from '../ui/suite-home-link.js';
import { setLogoTooltip } from '../ui/logo-tooltip.js';
import { isUnreachable, createApiClient, httpTransport } from '../platform/api-client.js';
import { switchesOf, toolsOf } from '../ui/panel-switches.js';
import { openExample } from '../platform/url-example.js';
import { welcomeShouldShow } from '../platform/welcome.js';
import { splashActive, splashDone } from '../ui/splash-done.js';

const SPLASH_TEXTS = {
  loading: N_('Oberfläche wird geladen …'),
  done: N_('Fertig'),
  settings: N_('Einstellungen …'),
  worker: N_('Hintergrundprozess wird gestartet …'),
  modules: N_('Module werden geladen …'),
  translations: N_('Übersetzungen …'),
  build: N_('Oberfläche wird aufgebaut …'),
  catalog: N_('Katalog …'),
  projects: N_('Projekte …'),
  retry: N_('Erneut versuchen'),
  cssFailed: N_('Die Oberfläche konnte nicht vollständig geladen werden.'),
  unreachable: N_('Server nicht erreichbar – der Start ist gescheitert.'),
  failed: N_('Der Start ist gescheitert.'),
  offline: N_('Server nicht erreichbar'),
  reconnecting: N_('Die Verbindung wird automatisch wiederhergestellt.'),
};
const splashStep = (key, pct) => globalThis.__splash?.step?.(SPLASH_TEXTS[key], pct);
const splashFail = (net, detail) => !!globalThis.__splash?.fail?.(net ? SPLASH_TEXTS.unreachable : SPLASH_TEXTS.failed, net ? '' : detail);

export function leaveBusy(ctx) {
  if (ctx.hasPendingSaves?.() || ctx.hasPending?.() || ctx.onlineRuns?.size) return true;
  if (!ctx.config?.features?.projects) return false;
  const ops = ctx.desktopApp ? ctx.programOps?.state?.() : null;
  return !!(ops && (ops.running || ops.queued > 0)) || ctx.boundRuns?.size > 0;
}

export async function boot(spec) {
  try {
    resetRestoredGuards();
    const preloaded = preloadModules(spec);
    if (spec?.features?.login && spec.transport !== 'worker') preloadAssets();
    if (spec?.features?.login && spec.transport !== 'worker') {
      const logo = document.querySelector('#ld-splash .ld-logo img')?.getAttribute('src') ?? document.querySelector('.shell-logo-img')?.getAttribute('src') ?? '';
      const lang = uiLangOf(document.documentElement.lang) ?? uiLangForLang('', navigator.languages?.length ? navigator.languages : [navigator.language].filter(Boolean));
      setUiLang(lang);
      const bootApi = createApiClient({ transport: httpTransport(), uiLang: lang });
      bootApi.auth.restore();
      const login = createLogin({ api: bootApi, logo });
      await login.ensure({ tolerate: isUnreachable });
      login.watch();
    }
    splashStep('settings', 74);
    const [settings] = await Promise.all([appSettings(window, spec), appView(window, spec)]);
    await start(spec, settings, preloaded);
  } catch (e) {
    splashFail(spec?.transport !== 'worker' && isUnreachable(e), e?.message);
    throw e;
  }
}

function preloadModules(spec) {
  if (!spec?.features?.diagnostics) return null;
  const run = (load) => {
    if (!load) return null;
    let p;
    try { p = Promise.resolve(load()); } catch (e) { p = Promise.reject(e); }
    p.catch(() => { });
    return p;
  };
  return { diagnostics: run(spec.modules?.diagnostics), connectionSelect: run(spec.modules?.connectionSelect), testsuite: run(spec.modules?.testsuite) };
}

function hasLocalFont(name) {
  try {
    const c = new OffscreenCanvas(1, 1).getContext('2d');
    const w = (f) => { c.font = `16px ${f}`; return c.measureText('mmmmmmmmmmlli').width; };
    return w(`"${name}", monospace`) !== w('monospace') || w(`"${name}", serif`) !== w('serif');
  } catch { return false; }
}

function preloadAssets() {
  const quiet = (run) => { try { Promise.resolve(run()).catch(() => { }); } catch { } };
  const fonts = document.fonts;
  if (fonts?.load) {
    quiet(() => fonts.load('16px "Material Design Icons"'));
    if (!hasLocalFont('Segoe UI')) for (const weight of [300, 400, 600, 700]) quiet(() => fonts.load(`${weight} 12px Selawik`));
  }
  const icon = document.querySelector('link[rel~="icon"]')?.getAttribute('href');
  if (icon) quiet(() => { new Image().src = icon; });
}

async function start(spec, settings, preloaded = null) {
  useSettings(settings);
  if (spec.transport === 'worker') splashStep('worker', 78);
  const config = createAppConfig(window, spec, { settings });
  const APP_NAME = config.name;
  globalThis.__splash?.lang?.(config.uiLang);
  if (config.features.diagnostics) splashStep('modules', 80);
  const diagnosticsModule = config.features.diagnostics ? await (preloaded?.diagnostics ?? config.modules.diagnostics()) : null;
  const connectionModule = config.features.diagnostics ? await (preloaded?.connectionSelect ?? config.modules.connectionSelect()) : null;
  const testsuiteModule = config.features.diagnostics && config.modules?.testsuite ? await (preloaded?.testsuite ?? config.modules.testsuite()) : null;
  splashStep('translations', 84);
  setUiLang(config.uiLang, { debug: /\/src\/shared\/boot\/boot\.js(\?|$)/.test(import.meta.url ?? '') });
  translatePage();
  if (window.__OPENKNX_TEST__) window.__openknx = { api: config.api, view: viewStorage };
  if (config.features.persistStorage) { try { navigator.storage?.persist?.(); } catch { } }

  splashStep('build', 88);
  const ctx = {
    config,
    t, tn,
    S: null,
    view: 'catalog',
    tabs: [],
    P: { open: true, tab: 'details', helpPane: { main: true, split: true } },
    highlight: false,
    split: false,
    splitDir: 'h',
    catalogLoaded: false,
    catalog: null,
    deviceSearch: null,
    deviceSearchText: createDeviceSearchText(),
    dragDepth: 0,
    memo: {
      changed: new Map(),
      tprRaw: new WeakMap(),
      help: new Map(),
      mdiKnown: new Map(),
    },
  };
  ctx.highlight = false;
  try { ctx.highlight = viewStorage().getItem('openknx.highlight') === '1'; } catch { }
  ctx.highlightSplit = ctx.highlight;
  try { const s = viewStorage().getItem('openknx.highlight.split'); if (s !== null) ctx.highlightSplit = s === '1'; } catch { }
  ctx.split = loadSplitOn();
  ctx.splitDir = loadSplitDir();
  const logoName = document.querySelector('.shell-logo-text strong');
  const [firstWord, ...restWords] = APP_NAME.split(' ');
  if (logoName.closest('.shell-logo--img') && restWords.length) {
    logoName.replaceChildren(el('span', 'shell-logo-line1', { text: firstWord }), ' ', el('span', 'shell-logo-line2', { text: restWords.join(' ') }));
  } else logoName.textContent = APP_NAME;
  document.title = APP_NAME;
  serverBoot(ctx).then((sb) => { linkSuiteHome({ suite: sb.suite }); setLogoTooltip(sb.about, APP_NAME); }).catch(() => {});

  ctx.S = newState();
  try { ctx.session = window.sessionStorage ?? null; } catch { ctx.session = null; }
  ctx.sessionScope = handoverKeyOf(window).slice(HANDOVER_PREFIX.length);
  if (window.__OPENKNX_TEST__ && Number.isFinite(window.__OPENKNX_VALUES_WAIT_MS)) ctx.valuesWaitMs = window.__OPENKNX_VALUES_WAIT_MS;
  if (window.__OPENKNX_TEST__ && Number.isFinite(window.__OPENKNX_SAVE_DELAY_MS)) ctx.saveDelayMs = window.__OPENKNX_SAVE_DELAY_MS;

  Object.assign(ctx,
    createDeviceState(ctx),
    createStructure(ctx),
    createDeviceView(ctx),
    createShell(ctx),
    createIcons(ctx),
    createTree(ctx),
    createParamPage(ctx),
    createParamSave(ctx),
    createKoTable(ctx),
    createChannelsTable(ctx),
    createPropsPanel(ctx),
    createHelpPane(ctx),
    createHighlightLayer(ctx),
    createSplitPane(ctx),
    createMemoryTransfer(ctx),
  );
  ctx.charsetOf = (st = ctx.S) => deviceCharset(ctx, st);
  ctx.operationsResume = createOperationsResume({ api: config.api, onError: (e) => ctx.setStatus(t('Ein laufender Vorgang lässt sich nicht wieder anzeigen: {error}', { error: e?.message ?? String(e) }), true) });
  if (config.features.projects || config.features.singleProject) Object.assign(ctx, createProjectShell(ctx));
  ctx.interfaceAddressFor = (projectId) => (config.api.diagnostics?.interfaceAddress ? (entry) => {
    const project = projectId() || null;
    return changeInterfaceAddress({ api: config.api.diagnostics.interfaceAddress, ...entry, app: 'editor', project, projectOwner: (address, exceptId) => projectAddressOwner(ctx.projectModel?.(project) ?? null, address, exceptId), report: (msg) => ctx.setStatus(msg, true) });
  } : null);
  if (diagnosticsModule) ctx.diagnostics = diagnosticsModule.createDiagnosticsView(ctx);
  const extraPanels = [diagnosticsModule, testsuiteModule].flatMap((m) => (m?.projectPanels ? m.projectPanels(ctx) : []));
  if (extraPanels.length) ctx.extraPanels = extraPanels;
  if (connectionModule) {
    ctx.connectionSelect = wireProjectConnection({ host: $('#connection-tools'), ctx, createConnectionSelect: connectionModule.createConnectionSelect, projectApi: config.api.diagnostics.projectConnection,
      usbContext: () => ({ deviceAt: (ia) => projectDeviceAt(ctx.projectModel?.(ctx.shownProjectId?.()), ia) }),
      onAddress: ctx.interfaceAddressFor(() => ctx.shownProjectId?.()),
      onError: (msg) => ctx.setStatus(msg, true),
      onManage: () => { ctx.settingsArea = 'connections'; if (location.hash === '#/settings/connections') ctx.route(); else location.hash = '#/settings/connections'; } }).select;
  }
  const { loadApp, render, renderHelpPane, renderProps, route, setStatus } = ctx;
  viewStorage().setReporter?.((text) => setStatus(t(text), true));

  ctx.appMenu = createAppContextMenu({ onStatus: (msg, err) => setStatus(msg, err), linkFor: (target) => ctx.pageLinkFor?.(target) ?? null });
  ctx.tooltips = createTooltips();
  ctx.touchMenu = createTouchMenu();

  addEventListener('pagehide', () => { ctx.commitPending?.(); ctx.leavePage(); });
  addEventListener('pageshow', (e) => { if (e.persisted) { ctx.pageResumed?.(); ctx.rescheduleDirtySaves?.(); } });
  addEventListener('beforeunload', (e) => {
    if (ctx.hasPending?.()) ctx.commitPending();
    if (ctx.config.api.transport === 'worker' && !ctx.hasPending?.()) ctx.flushSaves?.();
    if (!leaveBusy(ctx)) return;
    e.preventDefault();
    e.returnValue = '';
  });

  $('#app-select').addEventListener('change', (e) => { location.hash = `#/p/${ctx.S.pid}/${encodeURIComponent(e.target.value)}`; });
  installRegionMark();
  installOverlayScrollbars();
  addEventListener('hashchange', route);
  $('#nav-back')?.addEventListener('click', () => ctx.goBack());
  $('#nav-forward')?.addEventListener('click', () => ctx.goForward());
  $('#lang-select').addEventListener('change', (e) => loadApp(ctx.S.appId, e.target.value));
  const repaint = (st, only = null) => { const prev = ctx.S; ctx.S = st; try { render(true, 'main', only); ctx.pullDeviceHash?.(st); } finally { ctx.S = prev; } };
  const stOfArea = (area, st) => st ?? (area === 'split' ? ctx.S : ctx.mainState?.() ?? ctx.S);
  ctx.sharedHelpSize = (area) => { try { return Number(viewStorage().getItem(area === 'split' ? 'openknx.size.split-help' : 'openknx.size.help')) || 0; } catch { return 0; } };
  const viewerStart = !!ctx.config.features?.singleProject;
  const shareStart = (key, value) => { if (!viewerStart) return; try { if (value === null) viewStorage().removeItem(key); else viewStorage().setItem(key, value); } catch { } };
  ctx.shareHelpSize = (area, px) => shareStart(area === 'split' ? 'openknx.size.split-help' : 'openknx.size.help', px > 0 ? String(Math.round(px)) : null);
  ctx.setHelp = (area, on, st) => {
    const s = stOfArea(area, st);
    const sw = switchesOf(ctx, area, s);
    if (sw) { sw.help = on; ctx.noteUpperSel?.(s); } else ctx.P.helpPane[area] = on;
    renderHelpPane();
  };
  ctx.toggleHelp = (area, st) => ctx.setHelp(area, !(switchesOf(ctx, area, stOfArea(area, st))?.help ?? ctx.P.helpPane[area]), st);
  let helpHeightOwn = false;
  ctx.applyHelpHeight = (st) => {
    const sw = switchesOf(ctx, 'main', st);
    if (sw) { helpHeightOwn = true; if ($('#help-pane').style.height !== (sw.helpH ? `${sw.helpH}px` : '')) helpSplitter.setSize(sw.helpH); } else if (helpHeightOwn) { helpHeightOwn = false; helpSplitter.restore(); }
  };
  ctx.toggleHighlight = (area = 'main', st = null) => {
    const split = area === 'split';
    const s = stOfArea(area, st);
    const sw = switchesOf(ctx, area, s);
    const on = !(sw ? sw.hl : split ? ctx.highlightSplit : ctx.highlight);
    if (sw) { sw.hl = on; ctx.noteUpperSel?.(s); shareStart(split ? 'openknx.highlight.split' : 'openknx.highlight', on ? '1' : '0'); } else {
      if (split) ctx.highlightSplit = on; else ctx.highlight = on;
      try {
        if (split) viewStorage().setItem('openknx.highlight.split', on ? '1' : '0');
        else viewStorage().setItem('openknx.highlight', on ? '1' : '0');
      } catch { }
    }
    ctx.memo.changed = new Map();
    for (const x of new Set(split ? (ctx.splitOwners?.() ?? []) : [ctx.mainState?.()])) if (x?.model) repaint(x, area);
    ctx.syncParamTools?.();
  };
  ctx.resetValues = (st) => ctx.deviceUndo.resetValues(st, (hidden) => {
    const question = t('Alle Parameter auf die Standardwerte zurücksetzen?');
    return hidden?.length ? ctx.linkGuard.confirm([{ st, hidden }], { lead: question }) : ask(question, { title: t('Standardwerte laden'), kind: 'warning', icon: 'alert-outline', buttons: YES_NO_SAFE() });
  });
  ctx.recalcValues = (st) => ctx.deviceUndo.recalcValues(st, (hidden) => ctx.linkGuard.confirm([{ st, hidden }]));
  ctx.repaintDevice = repaint;
  if (ctx.config.api.transport === 'http' && ctx.config.api.projects?.history) ctx.projectUndo = createProjectUndo(ctx);
  ctx.deviceUndo = createDeviceUndo(ctx);
  ctx.findKey = createFindKey();
  if (window.__OPENKNX_TEST__) window.__openknx.ctx = ctx;
  $('#reset-values').addEventListener('click', () => ctx.resetValues(ctx.mainState?.() ?? ctx.S));
  $('#recalc-values')?.addEventListener('click', () => ctx.recalcValues(ctx.mainState?.() ?? ctx.S));
  ctx.wirePropsToggles();
  $('#help-toggle').addEventListener('click', () => ctx.toggleHelp('main'));
  $('#hl-toggle').classList.toggle('is-pressed', ctx.highlight);
  $('#hl-toggle').addEventListener('click', () => ctx.toggleHighlight('main'));
  const splitTitles = () => ({
    h: t('Unten einen zweiten Bereich mit eigenem Reiter zeigen (Kanäle, Kommunikationsobjekte, Parameter, Speicher)'),
    v: t('Rechts einen zweiten Bereich mit eigenem Reiter zeigen (Kanäle, Kommunikationsobjekte, Parameter, Speicher)'),
  });
  const setSplit = (on, dir = ctx.splitDir) => {
    const dirChanged = dir !== ctx.splitDir;
    if (on === ctx.split && !dirChanged) return;
    ctx.split = on;
    ctx.splitDir = dir;
    ctx.setActiveArea('main', true);
    saveSplitOn(on);
    if (dirChanged) saveSplitDir(dir);
    ctx.splitButton.update({ on, dir });
    render(true);
    ctx.pullDeviceHash?.(ctx.S);
  };
  ctx.splitButton = createSplitButton({
    element: $('#split-tools'), on: ctx.split, dir: ctx.splitDir, titles: splitTitles(),
    onToggle: () => setSplit(!ctx.split),
    onPick: (mode) => (mode === 'off' ? setSplit(false) : setSplit(true, mode)),
  });
  $('#help-pane-close').addEventListener('click', () => ctx.setHelp('main', false));

  createSplitter($('.sidebar'), { key: 'tree', edge: 'right', min: 120, max: () => $('.workspace').clientWidth - 240 });
  createSplitter($('#props'), { key: 'props', edge: 'left', min: 240, max: () => innerWidth * 0.6 });
  const helpSplitter = createSplitter($('#help-pane'), { key: 'help', edge: 'top', min: 60, max: () => $('.device-main').clientHeight - 80,
    local: () => helpHeightOwn, onEnd: (px) => { const st = ctx.mainState?.() ?? ctx.S; const sw = switchesOf(ctx, 'main', st); if (sw) { sw.helpH = px; ctx.noteUpperSel?.(st); ctx.shareHelpSize('main', px); } } });
  const syncCatHead = () => { $('.cat-pane-head').style.width = $('.cat-tree-pane').style.width; };
  createSplitter($('.cat-tree-pane'), { key: 'catalog-tree', edge: 'right', min: 120, max: () => $('.cat-body').clientWidth - 240, onResize: syncCatHead });
  syncCatHead();

  ctx.deviceSearch = createSearchBox($('#device-searchbox'), { theme: 'geraet', themeFields: deviceHistoryFields(), onChange: (v) => ctx.onSearchInput(v), delay: () => (ctx.mainState?.()?.tab === 'memory' ? SEARCH_DELAY_MS : 0) });
  document.querySelectorAll('.props-tabs button').forEach((b) => b.addEventListener('click', () => { ctx.P.tab = b.dataset.ptab; renderProps(); }));

  $('#content').addEventListener('pointerdown', () => ctx.setActiveArea('main'));
  $('#content').addEventListener('click', (e) => ctx.contentFocus(e, 'main'));
  $('#content').addEventListener('focusin', (e) => ctx.contentFocus(e, 'main'));
  $('#content').addEventListener('focusout', (e) => ctx.paramLeave(e, 'main'));
  document.addEventListener('pointerdown', (e) => ctx.paramPointerAway(e.target), true);
  const overlay = (on) => { $('#drop-overlay').hidden = !on; };
  addEventListener('dragenter', (e) => { if (e.dataTransfer?.types?.includes('Files')) { ctx.dragDepth++; overlay(true); } });
  addEventListener('dragleave', () => { if (--ctx.dragDepth <= 0) { ctx.dragDepth = 0; overlay(false); } });
  createDragCursor(window);
  addEventListener('drop', async (e) => {
    const handled = e.defaultPrevented;
    e.preventDefault();
    ctx.dragDepth = 0;
    overlay(false);
    if (handled) return;
    let files = [...e.dataTransfer.files];
    if (!files.length) return;
    if (ctx.openProjectFiles && files.some((f) => /\.knxproj$/i.test(f.name))) {
      await ctx.openProjectFiles(files.filter((f) => /\.knxproj$/i.test(f.name)));
      files = files.filter((f) => !/\.knxproj$/i.test(f.name));
      if (!files.length) return;
    }
    if (location.hash.startsWith('#/p/')) location.hash = '#/';
    await ctx.catalog.importFiles(files);
  });
  if (config.features.onlineCatalog) $('#catalog-online').hidden = false;
  if (config.features.wipeData) {
    const wipe = $('#catalog-wipe');
    wipe.hidden = false;
    wipe.addEventListener('click', async () => {
      let info = '';
      try {
        const s = await config.api.storage.info();
        const counts = { products: s.products, states: s.states };
        info = '\n\n' + (s.usage != null
          ? t('Gespeichert: {products} Produkt(e), {states} Geräteeinstellung(en), ca. {size}', { ...counts, size: fmtBytes(s.usage, locale()) })
          : t('Gespeichert: {products} Produkt(e), {states} Geräteeinstellung(en)', counts));
      } catch { }
      const question = t('Alle im Browser gespeicherten Daten von „{app}“ endgültig löschen?', { app: APP_NAME }) + '\n\n'
        + t('Produkte, geänderte Parameter, offene Reiter und Suchverlauf werden entfernt. Das kann nicht rückgängig gemacht werden.') + info;
      if (!(await ask(question, { title: t('Alle Daten löschen'), kind: 'danger', icon: 'alert-outline', buttons: [{ label: t('Ja'), value: true }, { label: t('Nein'), value: false, primary: true }] }))) return;
      for (const t of ctx.tabs) {
        clearTimeout(t.state.saveTimer);
        t.state.saveTimer = null;
        t.state.saveBlocked = true;
      }
      ctx.deviceUndo?.forgetAll();
      let wipeError = null;
      try { await config.api.data.wipe(); } catch (e) { wipeError = e ?? new Error('?'); }
      config.api.stop();
      const restart = Object.assign(el('button', 'tool-btn', { type: 'button' }, el('span', '', { text: t('Neu starten') })), { onclick: () => location.replace(location.pathname) });
      if (wipeError) {
        document.body.replaceChildren(el('div', 'wiped', {},
          el('h1', '', { text: t('Daten nicht gelöscht') }),
          el('p', '', { text: t('Die Daten von „{app}“ konnten nicht gelöscht werden: {detail}', { app: APP_NAME, detail: wipeError.message ?? String(wipeError) }) }),
          restart));
        return;
      }
      try { for (const k of Object.keys(localStorage)) if (k.startsWith('openknx.')) localStorage.removeItem(k); } catch { }
      try { sessionStorage.clear(); } catch { }
      try { for (const k of await caches.keys()) await caches.delete(k); } catch { }
      try { for (const k of Object.keys(localStorage)) if (k.startsWith('openknx.')) localStorage.removeItem(k); } catch { }
      document.body.replaceChildren(el('div', 'wiped', {},
        el('h1', '', { text: t('Alle Daten gelöscht') }),
        el('p', '', { text: t('Es sind keine Daten von „{app}“ mehr in diesem Browser gespeichert. Du kannst dieses Fenster schließen.', { app: APP_NAME }) }),
        restart));
    });
  }

  if (config.features.makerIcons) ctx.makerIcons = createMakerIcons({ api: config.api.makerIcons, onChange: () => { ctx.catalog.render(); ctx.redrawMakerIcons?.(); } });
  ctx.catalog = createCatalogView($('#catalog'), {
    api: config.api,
    makerIcons: () => ctx.makerIcons,
    openknxCatalog: !!config.features.onlineCatalog,
    productSearch: () => !!config.features.onlineCatalog && currentSettings().productSearchTokenSet === true,
    lang: config.lang,
    onOpen: (pid, appId) => { location.hash = `#/p/${pid}/${encodeURIComponent(appId ?? '')}`; },
    draggable: config.features.projects,
    lock: (entry, opts) => ctx.catalogLock?.(entry, opts) ?? null,
    onStatus: setStatus,
    contextItems: () => ctx.catalogContextItems?.() ?? [],
    onContextPick: (action) => ctx.catalogContextPick?.(action),
    onSelect: () => { ctx.onCatalogSelect?.(); if (ctx.view === 'catalog' || ctx.catalogInProject?.()) renderProps(); },
    extra: () => ctx.catalogExtra?.() ?? null,
    onNode: () => { ctx.renderCatalogContext?.(); ctx.renderCatalogBar?.(); },
    onBeforeOverwrite: () => ctx.flushSaves(),
    onReplaced: (list) => { for (const x of list) if (x?.from) ctx.deviceUndo?.forgetCatalog(x.from); ctx.replaceTabs(list); },
    onRemoved: (pids) => { for (const pid of pids) ctx.deviceUndo?.forgetCatalog(pid); ctx.removeTabs(pids); },
  });

  const loadCatalog = ctx.catalog.load;
  ctx.catalog.load = (...args) => { splashStep('catalog', 92); return loadCatalog.apply(ctx.catalog, args); };
  const restoreProjects = ctx.restoreProjectTabs;
  if (restoreProjects) ctx.restoreProjectTabs = (...args) => { splashStep('projects', 97); return restoreProjects.apply(ctx, args); };
  let exampleDone = false;
  let welcomeDone = false;
  const showWelcome = () => {
    if (welcomeDone || !config.features.welcome || !config.modules.welcome) return;
    welcomeDone = true;
    if (!welcomeShouldShow(config)) return;
    Promise.resolve().then(() => config.modules.welcome())
      .then((m) => m.createWelcomeDialog(document.body, { settings: config.settings, onError: (text) => ctx.setStatus(text, true) }))
      .catch(() => { });
  };
  ctx.startReady = () => {
    splashDone();
    showWelcome();
    if (exampleDone || !config.features.examples || !ctx.openProjectFiles) return;
    exampleDone = true;
    openExample({
      search: location.search, base: location.href, fetch: (...a) => globalThis.fetch(...a), t,
      openFiles: async (files, o) => {
        const p = await ctx.openProjectFiles(files, o);
        if (p?.id) {
          ctx.exampleProject = { id: p.id, name: String(files[0]?.name ?? '').replace(/\.knxproj$/, '') };
          ctx.highlight = true; ctx.highlightSplit = true;
          const dd = ctx.projectData?.(p.id);
          if (dd?.lower) { toolsOf(ctx, dd, 'main').hl = true; toolsOf(ctx, dd.lower, 'split').hl = true; }
          ctx.memo.changed = new Map();
          ctx.syncParamTools?.();
        }
        return p;
      },
      openDevice: (id, pa, o) => ctx.openProjectDeviceAt?.(id, pa, o), setStatus: (m, k) => ctx.setStatus(m, k),
      message: (m) => messageBox(m, { title: APP_NAME }),
    }).catch((e) => ctx.setStatus(e?.message ?? String(e), true));
  };
  if (globalThis.__splash) globalThis.__splash.onBeforeReload = () => config.api.auth?.stash?.();
  ctx.reloadPage ??= () => { try { config.api.auth?.stash?.(); } catch { } location.reload(); };
  if (config.features.serverEvents && typeof config.api.onUnreachable === 'function') {
    ctx.serverOffline = createServerOffline({ probe: () => config.api.probe(), reload: () => ctx.reloadPage(), flush: () => ctx.flushSaves?.() });
    config.api.onUnreachable(() => { ctx.serverOffline.suspect(); });
    addEventListener('beforeunload', () => ctx.serverOffline.quiet(3000));
    addEventListener('pagehide', () => ctx.serverOffline.quiet(Infinity));
    addEventListener('pageshow', () => ctx.serverOffline.quiet(0));
  }
  if (config.features.serverEvents) {
    const watch = createServerWatch(ctx);
    ctx.startServerWatch = () => watch.start();
  }
  ctx.startFailed = splashFail;

  ctx.refreshCatalog = async () => {
    try { await ctx.catalog.load(); } catch { return; }
    ctx.catalog.render();
    if (ctx.view === 'catalog' || ctx.catalogInProject?.()) renderProps();
  };

  let dialogWatch = null;
  if (splashActive()) {
    dialogWatch = new MutationObserver(() => {
      const prepare = document.querySelector('.project-prepare:not([hidden])');
      if (!document.querySelector('dialog[open]') && !(prepare && !prepare.closest('[hidden]'))) return;
      dialogWatch.disconnect();
      splashDone();
    });
    dialogWatch.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['open', 'hidden'] });
    const ready = ctx.startReady;
    ctx.startReady = (...args) => { dialogWatch.disconnect(); return ready(...args); };
  }
  route();

  const snapButtons = () => {
    const buttons = [...document.querySelectorAll('.tool-btn:not(.icon-only):not(.is-icons)')];
    for (const b of buttons) if (b.style.minWidth) b.style.minWidth = '';
    const widths = buttons.map((b) => b.getBoundingClientRect().width);
    buttons.forEach((b, i) => { if (widths[i]) b.style.minWidth = `${Math.ceil(widths[i])}px`; });
  };
  let snapPending = false;
  const snapSoon = () => { if (snapPending) return; snapPending = true; requestAnimationFrame(() => { snapPending = false; snapButtons(); }); };
  document.fonts.ready.then(snapButtons);
  addEventListener('hashchange', () => setTimeout(snapButtons, 0));
  new MutationObserver((records) => {
    if (records.some((m) => m.target.nodeType === 1 && (m.target.matches('.tool-btn') || m.target.querySelector('.tool-btn:not(.icon-only)')))) snapSoon();
  }).observe(document.body, { subtree: true, attributes: true, attributeFilter: ['hidden'] });
}

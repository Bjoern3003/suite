import { setUiLang, t, N_ } from '../../shared/ui/i18n.js';
import { uiLangForLang } from '../../shared/core/i18n.js';
import { el } from '../../shared/ui/dom.js';
import { installOverlayScrollbars } from '../../shared/ui/overlay-scrollbar.js';
import { createDragCursor } from '../../shared/ui/drag-cursor.js';
import { createTooltips } from '../../shared/ui/tooltip.js';
import { linkSuiteHome } from '../../shared/ui/suite-home-link.js';
import { setLogoTooltip } from '../../shared/ui/logo-tooltip.js';
import { createCrumbBar } from './crumb-bar.js';
import { ask } from '../../shared/ui/dialog.js';
import { createConnectionNotice } from './connection-notice.js';
import { createStatusNotify } from '../../shared/ui/status-notify.js';
import en from '../i18n/en/devices.js';
import { createApi } from './api.js';
import { createDevicesStore } from './devices-store.js';
import { createDevicesView } from './devices-view.js';
import { createEditorHandoff } from './flash/editor-handoff.js';
import { createDevicesTabs } from './devices-tabs.js';
import { createCatalogView } from './catalog-view.js';
import { createSettingsPage } from './settings-page.js';
import { withSecureAccess } from './secure-retry.js';
import { createAppContextMenu } from '../../shared/ui/app-context-menu.js';
import { errorText } from './labels.js';
import { createLogin } from '../../shared/ui/login.js';
import { loadViewStorage, useViewStorage, viewStorage } from '../../shared/platform/view-storage.js';
import { wireConnectionSelect } from './connection-wire.js';
import { createServerStatus } from '../../shared/ui/server-status.js';
import { createDevicesNav, positionCrumbs, navigateCrumb, separatorShown, recordCatalogPlace, recordListPlace, activatesCatalog } from './devices-nav.js';
import { chooseUsbMode } from './usb-mode.js';
import { createUsbWatch } from './usb/usb-watch.js';
import { createDeviceManager } from './device/device-manager.js';
import { attachUnloadGuard } from './unload-guard.js';
import { createReloadWatch } from '../../shared/ui/reload-watch.js';
import { openDialogCount } from '../../shared/ui/dialog-frame.js';
import { wireStoreOffline, probeVia } from '../../shared/ui/store-offline.js';
import { descriptionMode } from './description-mode.js';
import { splashDone } from '../../shared/ui/splash-done.js';

const splashStep = (text, pct) => globalThis.__splash?.step?.(text, pct);

const asked = new URLSearchParams(location.search).get('lang');
const lang = asked === 'de' || asked === 'en' ? asked : uiLangForLang('', navigator.languages?.length ? navigator.languages : [navigator.language].filter(Boolean));
setUiLang(lang, { dicts: { en } });
globalThis.__splash?.lang?.(lang);
document.title = t('OpenKNX Gerätemanager');
for (const logo of document.querySelectorAll('.shell-logo-line2')) logo.textContent = t('Gerätemanager');

installOverlayScrollbars();
createTooltips();
createDragCursor(window, { files: false, nativeFields: true });
const api = createApi();
api.auth.restore();

const login = createLogin({ api, logo: 'src/shared/assets/logo-badge.svg', productName: t('Gerätemanager'), hint: t('Bitte Passwort eingeben, um den OpenKNX Gerätemanager zu öffnen.') });
await login.ensure({ tolerate: (e) => e?.code === 'network' }).catch(() => { });
const stopWatchingLogin = login.watch();
splashStep(N_('Einstellungen …'), 74);
const shared = await api.language.get().catch(() => null);
descriptionMode.apply(shared?.descriptionInName);
const chosen = asked === 'de' || asked === 'en' ? null : shared ? (shared.lang ?? '') : null;
if (chosen) {
  setUiLang(uiLangForLang(chosen), { dicts: { en } });
  globalThis.__splash?.lang?.(uiLangForLang(chosen));
  document.title = t('OpenKNX Gerätemanager');
  for (const logo of document.querySelectorAll('.shell-logo-line2')) logo.textContent = t('Gerätemanager');
}
splashStep(N_('Übersetzungen …'), 84);
let reloadWatch = null;
let aboutBoot = null;
const editorHandoff = createEditorHandoff({ headers: () => api.auth.header() });
api.about().then((about) => { linkSuiteHome(about); setLogoTooltip(about, t('OpenKNX Gerätemanager')); editorHandoff.setSuite(about?.suite === true); aboutBoot = about?.boot ?? null; reloadWatch?.hello({ boot: aboutBoot }); }).catch(() => {});
useViewStorage(await loadViewStorage(api, { win: window }));
splashStep(N_('Oberfläche wird aufgebaut …'), 88);
const store = createDevicesStore(withSecureAccess(api));
const views = document.getElementById('views');
const viewTools = document.getElementById('view-tools');

const notify = createStatusNotify({ statusEl: document.getElementById('status'), ask });
viewStorage().setReporter?.((text) => notify.setStatus(t(text), true));
const showNote = (message) => notify.setStatus(message, 'hint');
const connectionNotice = createConnectionNotice({ state: store.state, notify });
const drawConnection = () => connectionNotice.update();

let current = 'devices';
let catalogView = null;
let settingsPage = null;
let view = null;
let failure = null;
let devs = null;
let nav = null;
const crumbBar = createCrumbBar(document.querySelector('.shell-toolbar'), {
  onNavigate: (c) => { if (!navigateCrumb(c.key, { nav, view, openTab: (key) => { tabs.select(key); showTab(key); } })) catalogView?.navigate(c.key); },
});
const toolbarSep = document.getElementById('toolbar-sep');
function drawPosition() {
  if (toolbarSep) toolbarSep.hidden = !separatorShown(current);
  if (current === 'catalog') { crumbBar.update(catalogView?.crumbs() ?? [{ label: t('Applikationen'), key: 'group:listed' }]); crumbBar.setHidden(false); return; }
  const node = current === 'devices' ? view?.nodeByKey(view.selected()) : (current === 'settings' ? null : view?.nodeForTab(current.slice(current.indexOf(':') + 1)));
  crumbBar.update(positionCrumbs({ tab: current, node, title: tabs.titleOf(current), list: current === 'devices' && view ? { key: view.list(), label: view.listLabel(), icon: view.listIcon() } : null }));
  crumbBar.setHidden(false);
}
function showTab(key) {
  const changed = current !== key;
  const leaving = changed && current === 'catalog' && catalogView && nav && !nav.applying() ? catalogView.snapshot() : null;
  current = key;
  document.body.dataset.tab = key;
  if (view) view.element.hidden = key !== 'devices';
  if (key === 'catalog' && !failure) {
    const created = !catalogView;
    catalogView ??= createCatalogView({ host: views, toolsHost: document.getElementById('catalog-tools'), store, setStatus: notify.setStatus, onSelect: (info) => { drawPosition(); recordCatalog(info); } });
    catalogView.element.hidden = false;
    if (activatesCatalog({ created, changed })) catalogView.activate();
  } else if (catalogView) { catalogView.element.hidden = true; }
  if (key === 'settings' && !failure) {
    settingsPage ??= createSettingsPage({ host: views, api, setStatus: (text, isError) => notify.setStatus(text, isError) });
    settingsPage.setVisible(true);
  } else settingsPage?.setVisible(false);
  devs?.show(key);
  if (changed && nav) nav.record({ tab: key, sel: key === 'devices' ? (view?.selected() ?? null) : null, ...(key === 'devices' && view ? { list: view.list() } : {}), ...(key === 'catalog' ? (catalogView?.address() ?? {}) : {}) }, { leaving });
  drawPosition();
}
function recordCatalog(info) {
  if (current === 'catalog' && catalogView) recordCatalogPlace(nav, catalogView.address(), info);
}

const tabs = createDevicesTabs({ host: document.getElementById('shell-tabs'), onOpen: showTab, onClose: (key) => { nav.removeTab(key); devs.close(key); } });
devs = createDeviceManager({ host: views, toolsHost: viewTools, store, tabs, showTab, resolve: (tabKey) => view?.nodeForTab(tabKey) ?? null, onChange: () => view?.refresh(), setStatus: notify.setStatus });
const appMenu = createAppContextMenu({ onStatus: (msg, err) => notify.setStatus(msg, err) });
let restoring = false;
let lastList = null;
const onList = (key) => {
  lastList = key;
  recordListPlace(nav, { current, sel: view?.selected() ?? null, list: key, restoring });
  drawPosition();
};
const viewProps = { host: views, store, onList, onSelect: (key) => { if (key && nav && !nav.applying()) nav.record({ tab: 'devices', sel: key, list: view?.list() }); drawPosition(); }, toolsHost: document.getElementById('devices-tools'), onOpenConsole: (node) => devs.openConsole(node), onOpenFiles: (node) => devs.openFiles(node), onOpenCatalog: (app) => { tabs.select('catalog'); showTab('catalog'); catalogView?.place({ app }, { main: 'releases' }); drawPosition(); }, onNote: showNote, deviceState: (node) => devs.stateOf(node), onBeforeFlash: (way) => devs.closeForFlash(way), editor: editorHandoff };
view = createDevicesView(viewProps);
const navBack = document.getElementById('nav-back');
const navForward = document.getElementById('nav-forward');
navBack.title = t('Zurück');
navForward.title = t('Vor');
nav = createDevicesNav({
  back: navBack, forward: navForward,
  win: window,
  go: (stelle, state) => applyStelle(stelle, state),
  capture: () => (current === 'catalog' && catalogView ? catalogView.snapshot() : null),
  actual: (stelle) => (stelle.tab === 'catalog' && catalogView && store.state.catalog ? { tab: 'catalog', sel: null, ...catalogView.address() } : null),
});
function applyStelle({ tab, sel = null, list = null, app = null, group = null, category = null, sub = null, version = null, main = null }, state = null) {
  if (!tabs.has(tab)) return;
  tabs.select(tab);
  showTab(tab);
  if (tab === 'devices' && view) {
    if (list && list !== view.list()) view.setList(list).then(() => { view?.select(sel); drawPosition(); });
    else view.select(sel);
  }
  if (tab === 'catalog') catalogView?.place({ app, group, category, sub, version, main }, state);
  drawPosition();
}
const startAt = nav.fromAddress();
const startStelle = startAt && ['devices', 'catalog', 'settings'].includes(startAt.tab) ? startAt : { tab: 'devices', sel: null };
const startList = startStelle.tab === 'devices' ? (startStelle.list ?? null) : null;
nav.start(startStelle);
nav.silently(() => { if (startStelle.tab !== 'devices') applyStelle(startStelle); else { showTab('devices'); if (startStelle.sel) view?.select(startStelle.sel); } });
store.on((ev) => {
  if (ev.kind === 'connection') drawConnection();
  if (ev.kind === 'error' && !failure) {
    view?.destroy();
    view = null;
    catalogView?.destroy();
    catalogView = null;
    settingsPage?.destroy();
    settingsPage = null;
    devs.closeAll();
    failure = el('div', 'devices-failure', { role: 'alert', text: errorText(store.state.error) });
    views.replaceChildren(failure);
  }
  if (ev.kind === 'loaded' && failure) {
    failure.remove();
    failure = null;
    view = createDevicesView(viewProps);
    showTab(current);
    restoring = true;
    view.restoreList(lastList).finally(() => { restoring = false; });
  }
});
const connectionSelect = wireConnectionSelect({ host: document.getElementById('connection-tools'), api, showNote: (text) => notify.setStatus(text, true), onActive: (key, info) => store.setKnxEffective(key, info), onManage: () => { tabs.select('settings'); showTab('settings'); } });
const serverStatus = createServerStatus(document.getElementById('server-status'), api.busy);
let linkTimer = null;
const stopBusyRefresh = api.busy.subscribe(() => { if (linkTimer === null) linkTimer = setTimeout(() => { linkTimer = null; connectionSelect.refresh(); }, 150); });
const loaded = new Promise((resolve) => { const off = store.on((ev) => { if (ev.kind === 'loaded') { off(); resolve(); } }); setTimeout(resolve, 3000); });
chooseUsbMode({ api, store, createWatch: createUsbWatch, whenLoaded: loaded }).catch(() => {});
restoring = true;
loaded.then(() => view?.restoreList(startList)).then(() => { if (startStelle.sel) view?.select(startStelle.sel); }).catch(() => {}).finally(() => { restoring = false; });
store.on((ev) => {
  if (ev.kind === 'view') viewStorage().applyRemote?.(ev.event);
  if (ev.kind === 'loaded') viewStorage().resync?.()?.catch?.(() => {});
});
splashStep(N_('Geräte werden geladen …'), 92);
store.start().finally(() => { document.body.removeAttribute('aria-busy'); splashDone(); });
store.on(() => drawPosition());
drawPosition();
reloadWatch = createReloadWatch({ guardKey: 'openknx.devices.bootReload', busy: () => store.transferActive() || Boolean(catalogView?.busy?.()) || openDialogCount() > 0, reload: () => { try { api.auth.stash(); } catch { } location.reload(); } });
if (aboutBoot) reloadWatch.hello({ boot: aboutBoot });
const storeOffline = wireStoreOffline({ store, probe: probeVia(() => api.about()), busy: () => store.transferActive(), reload: () => { try { api.auth.stash(); } catch { } location.reload(); } });
store.on((ev) => { if (ev.kind === 'hello') reloadWatch.hello(ev.event); else if (ev.kind === 'reload') reloadWatch.reload(); });
const detachUnloadGuard = attachUnloadGuard(window, () => store.leaveBusy());
const refreshDescription = () => { if (document.visibilityState !== 'hidden') descriptionMode.refresh(api); };
window.addEventListener('focus', refreshDescription);
document.addEventListener('visibilitychange', refreshDescription);
window.addEventListener('pagehide', () => { reloadWatch.destroy(); storeOffline.destroy(); detachUnloadGuard(); stopWatchingLogin(); stopBusyRefresh(); clearTimeout(linkTimer); serverStatus.destroy(); connectionSelect.destroy(); notify.destroy(); store.detachUsb(); store.stop(); view?.destroy(); catalogView?.destroy(); settingsPage?.destroy(); devs.destroy(); tabs.destroy(); appMenu.destroy(); });

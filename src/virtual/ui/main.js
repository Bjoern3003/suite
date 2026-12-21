import { setUiLang, uiLang, t, createLogin, uiLangForLang, installRegionMark, installOverlayScrollbars, createTooltips, linkSuiteHome, setLogoTooltip, createAppContextMenu, createStatusNotify, ask, createReloadWatch, openDialogCount, wireStoreOffline, probeVia, N_, splashDone } from './bridge/editor-ui.mjs';
import en from '../i18n/en/virtual.js';
import { createApi } from './api.js';
import { createPlantStore } from './plant-store.js';
import { createAppShell } from './app-shell.js';

const splashStep = (text, pct) => globalThis.__splash?.step?.(text, pct);

const asked = new URLSearchParams(location.search).get('lang');
const override = asked === 'de' || asked === 'en' ? asked : null;

const pickLang = (chosen) => override ?? uiLangForLang(typeof chosen === 'string' ? chosen : '', navigator.languages?.length ? navigator.languages : [navigator.language].filter(Boolean));

const api = createApi();
api.auth.restore();
installRegionMark();
installOverlayScrollbars();
createTooltips();
setUiLang(pickLang(null), { dicts: { en } });
globalThis.__splash?.lang?.(uiLang());
document.title = t('OpenKNX Virtual');

const login = createLogin({ api, logo: 'src/shared/assets/logo-badge.svg', productName: 'Virtual', hint: t('Bitte Passwort eingeben, um OpenKNX Virtual zu öffnen.') });
await login.ensure({ tolerate: (e) => e?.code === 'network' }).catch(() => { });
login.watch();
splashStep(N_('Einstellungen …'), 74);

const first = await api.settings().catch(() => null);
setUiLang(pickLang(first?.settings?.lang), { dicts: { en } });
globalThis.__splash?.lang?.(uiLang());
splashStep(N_('Übersetzungen …'), 84);
api.about().then((about) => { linkSuiteHome(about); setLogoTooltip(about, 'OpenKNX Virtual'); }).catch(() => {});
document.title = t('OpenKNX Virtual');

const notify = createStatusNotify({ statusEl: null, ask });
createAppContextMenu({ onStatus: (msg, err) => notify.setStatus(msg, err) });

const store = createPlantStore(api);
let shell = null;
let shown = uiLang();

function applyLang(chosen) {
  setUiLang(pickLang(chosen), { dicts: { en } });
  if (uiLang() === shown) return;
  shown = uiLang();
  document.title = t('OpenKNX Virtual');
  shell?.relabel();
}

splashStep(N_('Oberfläche wird aufgebaut …'), 88);
shell = createAppShell({
  api, store,
  tabsHost: document.getElementById('shell-tabs'),
  viewsHost: document.getElementById('views'),
  langOverride: override,
  onSettings: (settings) => applyLang(settings.lang),
});
const reloadWatch = createReloadWatch({ guardKey: 'openknx.virtual.bootReload', busy: () => openDialogCount() > 0, reload: () => { try { api.auth.stash(); } catch { } location.reload(); } });
store.on((ev) => {
  if (ev.kind === 'settings') applyLang(ev.settings.lang);
  if (ev.kind === 'hello') reloadWatch.hello(ev.event);
  else if (ev.kind === 'reload') reloadWatch.reload();
});
const storeOffline = wireStoreOffline({ store, probe: probeVia(() => api.about()), reload: () => { try { api.auth.stash(); } catch { } location.reload(); } });
window.addEventListener('pagehide', () => { reloadWatch.destroy(); storeOffline.destroy(); });
splashStep(N_('Anlage wird geladen …'), 92);
store.start().catch(() => { }).finally(() => { document.body.removeAttribute('aria-busy'); splashDone(); });

import { createNavHistory } from '../../shared/core/nav-history.js';
import { bindNavKeys } from '../../shared/ui/nav-keys.js';
import { replaceUrl } from '../../shared/ui/nav-control.js';
import { t } from '../../shared/ui/i18n.js';
import { DEVICE_ICON, DEVICE_ICON_CLS } from '../../shared/ui/device-icon.js';
import { nodeTitle } from './devices-found.js';
import { addressChoice, addressProblem } from './files/files-model.js';
import { isListKey } from './devices-reiter.js';
import { tabIcon, CONSOLE_ICON, FILES_ICON } from './devices-tabs.js';

const enc = encodeURIComponent;
const dec = (x) => { try { return decodeURIComponent(x); } catch { return x; } };
export function hashOf({ tab, sel = null, list = null, app = null, group = null, category = null, sub = null, version = null, main = null }) {
  const appTail = main === 'devices' ? '?tab=devices' : version ? `/${enc(version)}` : '';
  if (tab === 'devices') {
    if (!list) return sel ? `#/devices/${enc(sel)}` : '#/devices';
    return sel ? `#/devices/${enc(list)}/${enc(sel)}` : `#/devices/${enc(list)}`;
  }
  if (tab === 'catalog' && group) {
    if (group === 'applications') return category ? `#/catalog/applications?category=${enc(category)}` : '#/catalog';
    if (group === 'devices') return category ? `#/catalog/devices?category=${enc(category)}` : sub ? `#/catalog/devices/${enc(sub)}` : '#/catalog/devices';
    if (group === 'favorites') return sub ? `#/catalog/favorites/${enc(sub)}${appTail}` : '#/catalog/favorites';
    if (group === 'imported') return '#/catalog/imported';
  }
  if (tab === 'catalog') return app ? `#/catalog/applications/${enc(app)}${appTail}` : '#/catalog';
  if (tab === 'settings') return '#/settings';
  return sel ? `#/tab/${enc(tab)}/${enc(sel)}` : `#/tab/${enc(tab)}`;
}
export function parseHash(text) {
  const whole = String(text ?? '');
  const q = whole.indexOf('?');
  const query = q < 0 ? '' : whole.slice(q + 1);
  const m = /^#?\/([^/]+)(?:\/([^/]*))?(?:\/([^/]*))?(?:\/([^/]*))?\/?$/.exec(q < 0 ? whole : whole.slice(0, q));
  if (!m) return null;
  const [, kind, a1, a2, a3] = m;
  if (kind === 'devices') {
    if (a1 && a2) return { tab: 'devices', sel: dec(a2), list: dec(a1) };
    if (a1 && isListKey(dec(a1))) return { tab: 'devices', sel: null, list: dec(a1) };
    return { tab: 'devices', sel: a1 ? dec(a1) : null };
  }
  if (kind === 'catalog') return parseCatalog(a1, a2, a3, query);
  if (kind === 'settings') return { tab: 'settings', sel: null };
  if (kind === 'tab' && a1) return { tab: dec(a1), sel: a2 ? dec(a2) : null };
  return null;
}
function parseCatalog(a1, a2, a3, query) {
  const base = { tab: 'catalog', sel: null };
  const pair = query.split('&').find((p) => p.startsWith('category='));
  const category = pair ? dec(pair.slice('category='.length)) || null : null;
  const first = a1 ? dec(a1) : '';
  const onDevices = query.split('&').includes('tab=devices');
  const rest = (v) => (onDevices ? { main: 'devices' } : v ? { version: dec(v) } : {});
  const tail = (n) => (n ? { sub: dec(n), ...rest(a3) } : {});
  switch (first) {
    case '': return base;
    case 'applications': return category ? { ...base, group: 'applications', category } : a2 ? { ...base, app: dec(a2), ...rest(a3) } : base;
    case 'devices': return category ? { ...base, group: 'devices', category } : { ...base, group: 'devices', ...(a2 ? { sub: dec(a2) } : {}) };
    case 'favorites': case '~favorites': return { ...base, group: 'favorites', ...tail(a2) };
    case 'imported': case '~imported': return { ...base, group: 'imported' };
    case '~devices': return { ...base, group: 'devices', ...(a2 ? { sub: dec(a2) } : {}) };
    case '~category': return a2 ? { ...base, group: 'applications', category: dec(a2) } : base;
    case '~devcategory': return a2 ? { ...base, group: 'devices', category: dec(a2) } : { ...base, group: 'devices' };
    default: return { ...base, app: first, ...rest(a2) };
  }
}
export const sameCatalogPlace = (a, b) => a?.tab === 'catalog' && b?.tab === 'catalog' && ['app', 'group', 'category', 'sub', 'main'].every((k) => (a[k] ?? null) === (b[k] ?? null));

export function recordCatalogPlace(nav, address, info) {
  if (!nav || nav.applying()) return;
  const stelle = { tab: 'catalog', sel: null, ...address };
  nav.record(stelle, { replace: Boolean(info?.fallback) || sameCatalogPlace(nav.current(), stelle), leaving: info?.leaving ?? null });
}

export function recordListPlace(nav, { current, sel = null, list, restoring = false }) {
  if (!nav || nav.applying() || current !== 'devices') return;
  nav.record({ tab: 'devices', sel, list }, { replace: restoring });
}

export const activatesCatalog = ({ created, changed }) => Boolean(created || changed);

export function deviceText(node) {
  if (!node) return '';
  const pa = addressChoice(node).address;
  return [pa && addressProblem(pa) === null ? pa : null, nodeTitle(node)].filter(Boolean).join(' ');
}

const deviceMark = (node) => (node?.icon ? { icon: node.icon, ...(node.iconCls ? { iconCls: node.iconCls } : {}) } : { icon: DEVICE_ICON, iconCls: DEVICE_ICON_CLS });

export const CRUMB_DEVICES = 'devices';
export const CRUMB_LIST = 'list:';
export const CRUMB_DEVICE = 'device:';

export function positionCrumbs({ tab, node = null, title = null, list = null }) {
  const home = { label: t('Geräte'), key: CRUMB_DEVICES, icon: tabIcon('devices'), iconCls: DEVICE_ICON_CLS };
  if (tab === 'devices') {
    const text = deviceText(node);
    const mid = list?.label ? [{ label: list.label, key: CRUMB_LIST + list.key, ...(list.icon ? { icon: list.icon } : {}) }] : [];
    const first = mid.length ? [] : [home];
    return text ? [...first, ...mid, { label: text, key: CRUMB_DEVICE + node.key, ...deviceMark(node) }] : [...first, ...mid];
  }
  if (tab === 'catalog') return [{ label: t('Katalog'), key: 'catalog', icon: tabIcon('catalog') }];
  if (tab === 'settings') return [{ label: t('Einstellungen'), key: 'settings', icon: tabIcon('settings') }];
  const isConsole = String(tab).startsWith('console:');
  const kind = isConsole ? t('Konsole') : t('Dateien');
  const text = node ? deviceText(node) : (title === kind ? '' : (title ?? ''));
  return [home, ...(text ? [{ label: text, key: CRUMB_DEVICE + (node?.key ?? ''), ...(node ? deviceMark(node) : { icon: DEVICE_ICON, iconCls: DEVICE_ICON_CLS }) }] : []), { label: kind, key: tab, icon: isConsole ? CONSOLE_ICON : FILES_ICON }];
}

export const separatorShown = (tab) => tab !== 'catalog' && tab !== 'settings' && tab !== 'devices';

export function navigateCrumb(key, { nav, view, openTab }) {
  const k = String(key ?? '');
  if (k !== CRUMB_DEVICES && !k.startsWith(CRUMB_DEVICE) && !k.startsWith(CRUMB_LIST)) return false;
  const sel = k.startsWith(CRUMB_DEVICE) ? k.slice(CRUMB_DEVICE.length) || null : null;
  nav.silently(() => {
    view?.select(sel);
    if (sel && view?.selected() !== sel) view.select(null);
  });
  openTab('devices');
  nav.record({ tab: 'devices', sel: view?.selected() ?? null, ...(view?.list ? { list: view.list() } : {}) });
  return true;
}

export function createDevicesNav({ back = null, forward = null, go = () => {}, actual = null, capture = null, signal = new AbortController().signal, win = null } = {}) {
  const nav = createNavHistory();
  let busy = false;

  function update() {
    if (back) back.disabled = !nav.canBack();
    if (forward) forward.disabled = !nav.canForward();
  }

  const apply = (stelle, state = null) => {
    busy = true;
    try { go(stelle, state); } finally { busy = false; }
    correct(stelle);
    update();
  };

  function correct(stelle) {
    const now = actual?.(stelle);
    if (!now) return;
    const hash = hashOf(now);
    if (hash === nav.current()?.hash) return;
    nav.mark({ hash });
    if (win) replaceUrl(hash);
  }

  function start(stelle) {
    const hash = hashOf(stelle);
    nav.record(hash);
    if (win) replaceUrl(hash);
    update();
  }

  const fromAddress = () => (win ? parseHash(win.location.hash) : null);

  const keep = (state) => { if (state) nav.mark({ state }); };
  const keepShown = () => keep(capture?.() ?? null);

  function record(stelle, { replace = false, leaving = null } = {}) {
    if (busy || !stelle?.tab) return;
    const hash = hashOf(stelle);
    const before = nav.current()?.hash ?? null;
    if (before === hash) { update(); return; }
    if (leaving && !replace && before !== null) keep(leaving);
    if (replace && before !== null) nav.replace(hash); else nav.record(hash);
    if (win && (before === null || replace)) replaceUrl(hash);
    else if (win && before !== hash) win.history.pushState(null, '', hash);
    update();
  }

  function step(dir) {
    if (win) {
      if (dir < 0 ? !nav.canBack() : !nav.canForward()) return false;
      if (dir < 0) win.history.back(); else win.history.forward();
      return true;
    }
    if (dir < 0 ? !nav.canBack() : !nav.canForward()) return false;
    keepShown();
    const r = nav.step(dir);
    if (!r) return false;
    apply(parseHash(r.entry.hash), r.entry.state ?? null);
    return true;
  }

  function onPop() {
    let hash = win.location.hash;
    const stelle = parseHash(hash);
    if (!stelle) return;
    const canon = hashOf(stelle);
    if (canon !== hash) { replaceUrl(canon); hash = canon; }
    if (nav.current()?.hash === hash) return;
    keepShown();
    let r = nav.step(-1);
    if (r && r.entry.hash !== hash) { nav.step(1); r = null; }
    if (!r) { r = nav.step(1); if (r && r.entry.hash !== hash) { nav.step(-1); r = null; } }
    if (!r) nav.record(hash);
    apply(stelle, r?.entry.state ?? null);
  }
  win?.addEventListener('popstate', onPop, { signal });

  back?.addEventListener('click', () => step(-1), { signal });
  forward?.addEventListener('click', () => step(1), { signal });
  bindNavKeys({ go: step, signal });
  update();

  return {
    record, keep, start, fromAddress, goBack: () => step(-1), goForward: () => step(1), update,
    canBack: () => nav.canBack(), canForward: () => nav.canForward(),
    current: () => (nav.current() ? parseHash(nav.current().hash) : null),
    applying: () => busy,
    silently(fn) { busy = true; try { fn(); } finally { busy = false; } update(); },
    removeTab(tab) { nav.removeWhere((e) => parseHash(e.hash)?.tab === tab); update(); },
  };
}

import { el } from '../../shared/ui/dom.js';
import { t, pt } from '../../shared/ui/i18n.js';
import { createTopologyTree } from '../../shared/ui/topology-tree.js';
import { createSplitter } from '../../shared/ui/splitter.js';
import { createContextMenu } from '../../shared/ui/context-menu.js';
import { createSearchBox } from '../../shared/ui/search-box.js';
import { createToolMenu } from '../../shared/ui/tool-menu.js';
import { DEVICE_ICON } from '../../shared/ui/device-icon.js';
import { viewStorage } from '../../shared/platform/view-storage.js';
import { messageBox, ask, YES_NO_SAFE } from '../../shared/ui/dialog.js';
import { N_ } from '../../shared/core/i18n.js';
import { markdown } from '../../shared/core/markdown.js';
import { createColumnTable, columnState } from '../../shared/ui/column-table.js';
import { createTableSelection } from '../../shared/ui/table-select.js';
import { buildCatalog, compareVersion, parseVersion, normalizeAppId } from '../../shared/core/openknx-catalog-model.js';
import { saveBlob } from '../../shared/ui/save-blob.js';
import { createKnxprodExport } from './knxprod-export.js';
import { errorText } from './labels.js';
import { createCatalogProps } from './catalog-props.js';
import { zipParts, zipVariant } from '../catalog/model/zip-name.mjs';
import { GROUP_LISTED, GROUP_FAVORITES, GROUP_IMPORTED, GROUP_DEVICES, GROUP_ICON, APP_ICON, DEV_ICON, appIcon, deviceIcon, devKey, isDevKey, repoKey, favKey, impApp, importKey, favoriteApps, favoriteKeys, sortedApps, groupApps, categoryGroups, categoryValue, categoryLabel, catKey, devCatKey, isCatKey, isDevCatKey, isDevAllKey, DEV_ALL, catValueOf, groupIcon } from './catalog-groups.js';
import { deviceHit, appHit, importHit, deviceQuery, appQuery, importQuery, sortedDevices, deviceRows, statusText, categoryText, connectionText } from './catalog-device.js';
import { createTabBar } from './tab-bar.js';
import { deviceDrawing } from './device-drawing.js';
import { createDeviceBar } from './catalog-device-bar.js';
import { NATURAL_BASE } from '../../shared/ui/collator.js';
import { wireTile } from '../../shared/ui/tile-kit.js';
import { dateText, sizeText, errorTexts } from './catalog-format.js';
import { DEVICES_COLS_KEY, APPS_COLS_KEY, deviceListColumns, appListColumns, deviceListText, deviceListValue, appListText, appListValue, newestRelease } from './catalog-group-table.js';

const PANEL_KEY = 'openknx.devices.catalogPanel';
const PANELS = [
  { value: 'apps', icon: 'package-variant-closed', label: () => t('Applikationen') },
  { value: 'devices', icon: DEVICE_ICON, label: () => t('Geräte') },
];
const IMPORT_ID = 'imported';
const MAIN_KEY = 'openknx.devices.catalogMain';
const MAIN_TABS = [['releases', 'tag-multiple-outline', N_('Releases')], ['devices', DEVICE_ICON, N_('Geräte')]];
const DEV_VIEW_KEY = 'openknx.devices.catalogDeviceView';
const GROUPS_KEY = 'openknx.devices.catalogGroups';
const DEV_TABS = [['apps', 'package-variant-closed', N_('Applikationen')]];
const DEV_COLS_KEY = 'openknx.cols.devicesDeviceApps';
const isGroup = (key) => key.startsWith('group:');
const repoOf = (key) => (key.startsWith('repo:') ? key.slice(5) : key.startsWith('fav:') ? key.slice(4) : null);
const isZipAsset = (a) => a.zip === true || /\.zip$/i.test(a.name);
const zipBase = (r, src) => (r.import ? r.import.appName ?? null : src?.repo ?? null);
const COLS_KEY = 'openknx.cols.devicesReleases';
const IMPORT_COLS_KEY = 'openknx.cols.devicesImports';
const DEFAULT_SORT = { key: 'date', dir: -1 };
const textCmp = (a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });
const SORT_COLS = [
  { key: 'version', cmp: { key: (r) => r.parts, compare: (a, b) => compareVersion(a, b) } },
  { key: 'name', cmp: { key: (r) => (r.import ? impApp(r.import) : null), compare: textCmp } },
  { key: 'variant', cmp: { key: (r, src) => { const a = r.assets.find(isZipAsset); return a ? zipVariant(a.name, zipBase(r, src)) : null; }, compare: textCmp } },
  { key: 'date', cmp: { key: (r) => (r.publishedAt ? Date.parse(r.publishedAt) : null), compare: (a, b) => a - b } },
  { key: 'appid', cmp: { key: (r, src) => src.ids(r).map((a) => a.appId).join(', ') || null, compare: textCmp } },
  { key: 'file', cmp: { key: (r) => r.assets.find(isZipAsset)?.name ?? null, compare: textCmp } },
  { key: 'size', cmp: { key: (r) => { const s = r.assets.find(isZipAsset)?.size; return Number.isFinite(s) ? s : null; }, compare: (a, b) => a - b } },
  { key: 'loaded', cmp: { key: (r, src) => { const a = r.assets.find(isZipAsset); return a ? (src.loaded(a) ? 1 : 0) : null; }, compare: (a, b) => a - b } },
];
export const releaseColumns = () => [
  { key: 'loaded', title: t('Geladen'), headIcon: 'tray-arrow-down', fixedWidth: true, grow: 0, cls: 'catalog-loaded' },
  { key: 'version', title: t('Version'), grow: 0, sample: '88.88.88' },
  { key: 'variant', title: t('Variante'), grow: 0, sample: 'OneWire' },
  { key: 'date', title: t('Datum'), grow: 0, minWidth: 100, sample: '30.12.2026', optional: 1 },
  { key: 'appid', title: t('App-ID'), grow: 0, minWidth: 110, sample: '$A012, $A013' },
  { key: 'file', title: t('Datei'), grow: 1, minWidth: 120, shrink: 'middle', hidden: true },
];
export const importColumns = () => [
  { key: 'name', title: t('Name'), grow: 0, sample: 'RaumController' },
  { key: 'version', title: t('Version'), grow: 0, sample: '88.88.88' },
  { key: 'variant', title: t('Variante'), grow: 0, sample: 'OneWire' },
  { key: 'appid', title: t('App-ID'), grow: 0, minWidth: 110, sample: '$A012, $A013' },
  { key: 'date', title: t('Datum'), grow: 0, minWidth: 100, sample: '30.12.2026', optional: 2 },
  { key: 'file', title: t('Datei'), grow: 1, minWidth: 120, shrink: 'middle' },
  { key: 'size', title: t('Größe'), grow: 0, minWidth: 90, cls: 'catalog-size', sample: '2.048 KiB', optional: 1 },
];
export const deviceAppColumns = () => [
  { key: 'loaded', title: t('Geladen'), headIcon: 'tray-arrow-down', fixedWidth: true, grow: 0, cls: 'catalog-loaded' },
  { key: 'app', title: t('Applikation'), grow: 1, minWidth: 120, shrink: 'middle' },
  { key: 'category', title: t('Kategorie'), grow: 0, minWidth: 90, sample: 'Universal', optional: 1 },
  { key: 'status', title: t('Status'), grow: 0, minWidth: 80, sample: 'Veraltet', optional: 2 },
  { key: 'since', title: t('Seit'), grow: 0, minWidth: 64, sample: '88.88.88', optional: 4 },
  { key: 'last', title: t('Bis'), grow: 0, minWidth: 64, sample: '88.88.88', optional: 3 },
  { key: 'firmware', title: t('Neueste Firmware'), grow: 0, minWidth: 110, sample: '88.88.88' },
];
const importRelease = (imp) => ({
  tag: importKey(imp), version: zipParts(imp.name)?.version ?? imp.version ?? null, parts: parseVersion(zipParts(imp.name)?.version ?? imp.version)?.parts ?? null, publishedAt: Number.isFinite(imp.importedAt) ? new Date(imp.importedAt).toISOString() : null, prerelease: false, body: '', url: null,
  assets: [{ name: imp.name, size: imp.size, sha256: imp.sha256 ?? null, zip: true }], import: imp,
});
const releaseAppIds = (r, app, asset = null) => {
  const ids = [...new Set((asset ? [asset] : r.appIds ?? r.assets).map((a) => a.appId).filter(Boolean))];
  return ids.map((id) => app.appIds.find((x) => x.appId === id) ?? { appId: id, label: r.assets.find((a) => a.appId === id)?.type ?? '' });
};

export function createCatalogView({ host, store, toolsHost = null, initial = null, initialVersion = null, onSelect = () => {}, onError = (e) => messageBox(errorText(e), { kind: 'error' }), setStatus = (text) => messageBox(text, { title: t('Hinweis') }) }) {
  let alive = true;
  let selected = initial || GROUP_LISTED;
  let wantVersion = initialVersion;
  let mainOverride = null;
  let model = null;
  let modelFor = null;
  const ac = new AbortController();
  const menu = createContextMenu();

  const tools = el('span', 'device-tools catalog-tools');
  const searchBox = el('div', 'search-box', { 'data-history': 'devices-catalog' }, el('input', '', { type: 'text', placeholder: t('Suchen'), 'aria-label': t('Suchen'), autocomplete: 'off', spellcheck: 'false' }));
  const refreshIcon = (spin) => el('span', `mdi mdi-refresh${spin ? ' mdi-spin' : ''}`, { 'aria-hidden': 'true' });
  let refreshSym = refreshIcon(false);
  const refreshBtn = el('button', 'tool-btn', { type: 'button', 'data-action': 'refresh', title: t('Den Katalog jetzt neu laden (höchstens alle 10 Sekunden)') },
    refreshSym, el('span', 'tool-btn-text', { text: pt('Katalog', 'Aktualisieren') }));
  const importIcon = (spin) => el('span', `mdi mdi-${spin ? 'loading mdi-spin' : 'tray-arrow-up'}`, { 'aria-hidden': 'true' });
  let importSym = importIcon(false);
  const importBtn = el('button', 'tool-btn', { type: 'button', 'data-action': 'import', title: t('Ein Zip aus dem Rechner in den Katalog importieren (Applikation und Firmware)') },
    importSym, el('span', 'tool-btn-text', { text: t('Importieren') }));
  const importInput = el('input', 'flash-file-input', { type: 'file', accept: '.zip', hidden: '', tabindex: '-1', 'data-action': 'import-file', 'aria-hidden': 'true' });
  let groupNodes = [];
  const deviceBar = createDeviceBar({ viewKey: DEV_VIEW_KEY, onChange: () => { if (alive) redrawGroup(); } });
  deviceBar.viewButton.hidden = true;
  tools.append(deviceBar.viewButton, importBtn, refreshBtn, searchBox);
  let query = '';

  const treeHost = el('div', 'devices-tree');
  const noMatch = el('p', 'empty-hint', { text: t('Keine Treffer.'), hidden: '' });
  const savedPanel = (() => { try { const v = viewStorage().getItem(PANEL_KEY); return PANELS.some((x) => x.value === v && !x.disabled) ? v : 'apps'; } catch { return 'apps'; } })();
  let panel = initial ? (isDevKey(initial) ? 'devices' : 'apps') : savedPanel;
  if (!initial && panel === 'devices') selected = GROUP_DEVICES;
  const lastSel = { apps: null, devices: null };
  const panelDef = () => PANELS.find((x) => x.value === panel);
  const panelIcon = el('span', `project-panel-icon mdi mdi-${panelDef().icon}`);
  const panelLabel = el('span', 'project-panel-text', { text: panelDef().label() });
  const panelSelect = el('button', 'project-panel-select', { type: 'button', title: t('Ansicht des Baums wählen'), 'aria-label': t('Ansicht des Baums'), 'aria-haspopup': 'menu', 'aria-expanded': 'false' },
    panelIcon, panelLabel, el('span', 'project-panel-chevron mdi mdi-chevron-down'));
  const picker = createToolMenu();
  const openPicker = (focus) => picker.open({
    items: PANELS.map((x) => ({ kind: x.value, label: x.label(), icon: x.icon, ...(x.disabled ? { disabled: true, title: x.title() } : {}) })), anchor: panelSelect, owner: panelSelect, selected: panel,
    minWidth: panelSelect.getBoundingClientRect().width, cls: 'tool-menu-panels', focus,
    onPick: (v) => { if (!alive || v === panel) return; select(lastSel[v] ?? (v === 'devices' ? GROUP_DEVICES : GROUP_LISTED)); },
  });
  panelSelect.addEventListener('click', () => { if (picker.isOpen(panelSelect)) picker.close(); else openPicker(false); }, { signal: ac.signal });
  panelSelect.addEventListener('keydown', (e) => {
    if (picker.isOpen(panelSelect) || !['Enter', ' ', 'ArrowDown'].includes(e.key)) return;
    e.preventDefault();
    openPicker(true);
  }, { signal: ac.signal });
  const syncPanel = () => {
    const want = isDevKey(selected) ? 'devices' : 'apps';
    lastSel[want] = selected;
    if (want === panel) return;
    panel = want;
    if (propsSplitter) mountPropsSplitter();
    panelIcon.className = `project-panel-icon mdi mdi-${panelDef().icon}`;
    panelLabel.textContent = panelDef().label();
    try { viewStorage().setItem(PANEL_KEY, want); } catch { }
  };
  const panelHead = el('header', 'project-panel-head', {}, panelSelect);
  treeHost.classList.add('project-panel-body');
  const nav = el('aside', 'cat-tree-pane devices-nav catalog-nav', {}, panelHead, treeHost, noMatch);
  const details = el('div', 'devices-details catalog-details');
  const main = el('section', 'cat-main devices-main', {}, details);
  const props = createCatalogProps({
    store, menu,
    onOpenDevice: (id) => place({ group: 'devices', sub: id }), knowsDevice: (id) => Boolean(ensureModel()?.deviceOf(id)),
    deviceApps: (dev) => deviceRows(ensureModel(), dev), onShowApp: (row) => showAppOfRow(row),
    onOpenApp: (key) => navigate(repoKey(key)), knowsApp: (key) => Boolean(ensureModel()?.appOfKey(key)), labelOfApp: (key) => labelOfKey(key),
    onError: (e, name) => { if (alive) messageBox(t('„{name}“ konnte nicht heruntergeladen werden: {reason}', { name, reason: errorText(e) }), { title: t('Download fehlgeschlagen'), kind: 'error' }); },
  });
  const element = el('div', 'view-frame catalog-frame', {}, el('div', 'cat-body', {}, nav, main, props.element, props.rail));
  element.append(importInput);
  host.append(element);
  if (toolsHost) toolsHost.append(tools); else element.prepend(tools);
  const splitter = createSplitter(nav, { key: 'catalog-nav', edge: 'right', min: 200, max: () => Math.max(200, element.clientWidth - 300 - (props.element.hidden ? 0 : props.element.offsetWidth)) });
  let propsSplitter = null;
  const mountPropsSplitter = () => {
    propsSplitter?.destroy();
    const apps = panel !== 'devices';
    propsSplitter = createSplitter(props.element, { key: apps ? 'devices-catalog-props-apps' : 'devices-catalog-props', edge: 'left', min: 220, max: () => Math.max(220, element.clientWidth - 300 - nav.offsetWidth), standard: () => (apps ? 400 : 320) });
  };
  mountPropsSplitter();

  const current = () => store.state.catalog;
  const ensureModel = () => {
    const c = current();
    if (c?.applications !== modelFor?.applications || c?.devices !== modelFor?.devices || c?.releases !== modelFor?.releases) {
      model = c?.applications || c?.devices || c?.releases ? buildCatalog({ applications: c.applications, devices: c.devices, releases: c.releases }) : null;
      modelFor = { applications: c?.applications, devices: c?.devices, releases: c?.releases };
    }
    return model;
  };
  const listsDiffer = () => store.state.imports !== shownLists?.imports || store.state.favorites !== shownLists?.favorites;
  const hasChanged = () => current()?.applications !== shown?.applications || current()?.devices !== shown?.devices || current()?.releases !== shown?.releases || Boolean(store.state.catalogError) !== shownFailed;
  let shown = null;
  let shownLists = null;
  let favReady = false;
  let impReady = false;
  let importing = false;
  let shownFailed = false;
  let revealed = false;

  const idsText = (app) => app.appIds.map((a) => `${a.appId} (${a.label})`).join(', ');
  const appNode = (app, key = repoKey(app.key), badge = null) => ({ key, ...(badge ? { badge } : {}), label: app.label ?? app.key, icon: appIcon(app), title: [app.description, idsText(app), app.archived ? t('Archiviert') : '', app.status === 'deprecated' ? t('Veraltet') : '', app.supersededBy ? t('Ersetzt durch {key}', { key: ensureModel()?.labelOf?.(app.supersededBy) ?? app.supersededBy }) : ''].filter(Boolean).join('\n') });
  const devNode = (d) => ({ key: devKey(d.id), label: d.name, icon: deviceIcon(d), title: [d.description, d.status === 'deprecated' ? statusText('deprecated') : ''].filter(Boolean).join('\n') });
  const inDevGroup = (key) => (d) => isDevAllKey(key) || categoryValue(d) === catValueOf(key);
  function deviceNodes(m) {
    const q = deviceQuery(query);
    const shown = sortedDevices(m, { hit: (d) => deviceHit(d, q) });
    const all = shown.length ? [{ key: devCatKey(DEV_ALL), label: t('Alle'), icon: groupIcon(devCatKey(DEV_ALL)), indent: true, count: shown.length }] : [];
    return [...all, ...categoryGroups(shown).map((g) => ({ key: devCatKey(g.value), label: g.label, icon: groupIcon(devCatKey(g.value)), collapsible: true, count: g.items.length, kids: g.items.map(devNode) }))];
  }
  function nodes() {
    const m = ensureModel();
    if (!m) return [];
    if (panel === 'devices') return deviceNodes(m);
    const q = appQuery(query);
    const iq = importQuery(query);
    const hit = (a) => appHit(a, q);
    const starOf = (a) => (favSet().has(a.key) ? 'star' : null);
    const { imports: imps, favorites: favs, categories } = groupApps(m, { favorites: store.state.favorites ?? [], imports: importsList(), hit, hitImport: (i) => importHit(i, iq, impApp(i)) });
    return [
      ...(imps.length ? [{ key: GROUP_IMPORTED, label: t('Importiert'), icon: GROUP_ICON[GROUP_IMPORTED], indent: true, count: imps.length }] : []),
      ...(favs.length ? [{ key: GROUP_FAVORITES, label: t('Favoriten'), icon: GROUP_ICON[GROUP_FAVORITES], collapsible: true, count: favs.length, kids: favs.map((a) => appNode(a, favKey(a.key))) }] : []),
      ...categories.map((g) => ({ key: catKey(g.value), label: g.label, icon: groupIcon(catKey(g.value)), collapsible: true, count: g.items.length, kids: g.items.map((a) => appNode(a, repoKey(a.key), starOf(a))) })),
    ];
  }
  const favSet = () => favoriteKeys(ensureModel(), store.state.favorites ?? []);
  const favApps = () => favoriteApps(ensureModel(), store.state.favorites ?? []);
  const importsList = () => store.state.imports ?? [];
  const appOfKey = (key) => { const k = repoOf(key); return k === null ? null : ensureModel()?.appOfKey(k) ?? null; };
  const devOfKey = (key) => (key.startsWith('dev:') ? ensureModel()?.deviceOf(key.slice(4)) ?? null : null);
  const newestZip = (app) => {
    const withZip = app.releases.filter((r) => r.assets.some(isZipAsset));
    const r = withZip.find((x) => !x.prerelease) ?? withZip[0] ?? null;
    return r ? { r, asset: r.assets.find(isZipAsset).name, a: r.assets.find(isZipAsset) } : null;
  };
  const isLoaded = (a) => Boolean(a && (!a.url || cachedUrls.has(a.url)));
  const treeMenu = (n) => {
    if (n.key === GROUP_IMPORTED) return [{ action: 'import', icon: 'tray-arrow-up', label: t('Importieren'), disabled: importing }];
    const app = appOfKey(n.key);
    if (!app) return [];
    const hit = newestZip(app);
    const why = hit ? '' : t('Diese Applikation hat kein Release mit Zip');
    const isFav = favSet().has(app.key);
    return [
      { action: 'favorite', icon: isFav ? 'star' : 'star-outline', label: isFav ? t('Aus Favoriten entfernen') : t('Zu Favoriten hinzufügen'), disabled: !favReady, title: favReady ? '' : t('Die Favoriten werden noch geladen') },
      { separator: true },
      ...(app.helpThread ? [{ action: 'help', icon: 'forum-outline', label: t('Hilfe-Thread öffnen') }] : []),
      ...(app.repoUrl ? [{ action: 'repo', icon: 'github', label: t('Repository öffnen') }] : []),
      ...(app.helpThread || app.repoUrl ? [{ separator: true }] : []),
      ...(hit && !isLoaded(hit.a)
        ? [{ action: 'load', icon: 'tray-arrow-down', label: t('Lokal herunterladen (neueste Version)'), disabled: loading.has(hit.a.url) }]
        : [
          { action: 'knxprod', icon: 'package-down', label: t('Erstelle .knxprod (neueste Version)'), disabled: !hit || busy.has(busyKey('knxprod', app.key, hit.r, hit.asset)), title: why },
          { action: 'zip', icon: 'tray-arrow-down', label: t('Exportieren (neueste Version)'), disabled: !hit || busy.has(busyKey('zip', app.key, hit.r, hit.asset)), title: why },
        ]),
    ];
  };
  const treeMenuPick = (n, action) => {
    if (n.key === GROUP_IMPORTED) { if (action === 'import' && !importing) importInput.click(); return; }
    const app = appOfKey(n.key);
    if (!app) return;
    const hit = newestZip(app);
    if (action === 'favorite') toggleFavorite(app);
    else if (action === 'load' && hit) loadZip(hit.a);
    else if (action === 'knxprod' && hit) exportKnxprod(app.key, hit.r, hit.asset);
    else if (action === 'zip' && hit) exportZip(app.key, hit.r, hit.asset);
    else if (action === 'help' && app.helpThread) window.open(app.helpThread, '_blank', 'noopener,noreferrer');
    else if (action === 'repo' && app.repoUrl) window.open(app.repoUrl, '_blank', 'noopener,noreferrer');
  };
  const closedGroups = (() => { try { const v = JSON.parse(viewStorage().getItem(GROUPS_KEY) ?? '[]'); return new Set(Array.isArray(v) ? v.filter((x) => typeof x === 'string') : []); } catch { return new Set(); } })();
  const saveGroups = () => { try { viewStorage().setItem(GROUPS_KEY, JSON.stringify([...closedGroups])); } catch { } };
  const searching = () => Boolean(query.trim());
  const expandedNow = () => (searching() ? new Set() : new Set([...closedGroups].map((k) => `${k}:closed`)));
  const toggleGroup = (n) => {
    if (searching() || !isGroup(n.key) || !n.kids?.length) return;
    if (closedGroups.has(n.key)) closedGroups.delete(n.key); else closedGroups.add(n.key);
    saveGroups();
    drawTree();
  };
  const groupOfKey = (key) => (key.startsWith('fav:') ? GROUP_FAVORITES : catKey(categoryValue(appOfKey(key))));
  const revealGroup = (key) => {
    const group = repoOf(key) !== null ? groupOfKey(key) : key.startsWith('dev:') ? devCatKey(categoryValue(devOfKey(key))) : null;
    if (group && closedGroups.delete(group)) saveGroups();
  };
  const treeProps = () => ({ nodes: nodes(), selected, expanded: expandedNow(), onSelect: (n) => select(n.key), onToggle: toggleGroup, menu: treeMenu, onMenu: treeMenuPick });
  const treeBox = createTopologyTree(treeHost, treeProps());
  const drawTree = () => { treeBox.update(treeProps()); noMatch.hidden = !(query.trim() && !nodes().length); };
  treeHost.addEventListener('dblclick', (e) => {
    if (e.target.closest?.('.topology-toggle')) return;
    const key = e.target.closest?.('.topology-row.is-root')?.dataset.key;
    const n = key ? nodes().find((x) => x.key === key) : null;
    if (n) toggleGroup(n);
  }, { signal: ac.signal });
  const search = createSearchBox(searchBox, { theme: 'devices-catalog', onChange: (v) => { query = v; drawTree(); if (isListGroup() && !isDevCatKey(selected) && ensureModel()) { drawDetails(); drawProps(); } } });

  const isZip = isZipAsset;

  const releaseText = (r) => {
    if (!r?.body) return el('span', 'devices-none', { text: t('Kein Release-Text im Katalog') });
    const body = el('div', 'catalog-body help-body');
    body.innerHTML = markdown(r.body, { gfm: true });
    return body;
  };

  const busy = new Set();
  const busyKey = (kind, appKey, r, asset) => `${kind}|${appKey}|${r.tag}|${asset}`;
  const refOf = (appKey, r, asset) => (r.import ? { import: importKey(r.import) } : { key: appKey, tag: r.tag, asset });
  const knxprod = createKnxprodExport({ store, onError: (e) => onError(e), setStatus: (text, art) => setStatus(text, art), isAlive: () => alive, signal: ac.signal });
  async function exportKnxprod(appKey, r, asset) {
    const key = busyKey('knxprod', appKey, r, asset);
    if (busy.has(key)) return;
    busy.add(key);
    try { await knxprod.exportKnxprod(refOf(appKey, r, asset), asset); } finally { busy.delete(key); }
  }
  async function exportZip(appKey, r, asset) {
    const key = busyKey('zip', appKey, r, asset);
    if (busy.has(key)) return;
    busy.add(key);
    try {
      const out = await guard(() => store.zipExport(refOf(appKey, r, asset)));
      if (!out || !alive) return;
      saveBlob(out.blob, out.name ?? asset);
    } finally { busy.delete(key); }
  }

  const shaTitle = (a) => (a?.sha256 ? { title: `SHA-256 ${a.sha256}` } : {});
  const zipsOf = (r) => r.assets.filter(isZip);
  const ROW_SEP = '\u001f';
  const rowId = ({ g, a }) => `${g.r.tag}${ROW_SEP}${a?.name ?? ''}`;
  const rowsOf = (g) => (zipsOf(g.r).length ? zipsOf(g.r) : [null]).map((a) => ({ g, a }));

  let releaseCtl = null;
  let cachedUrls = new Set();
  const loadingUrls = new Set((store.state?.assetLoads ? [...store.state.assetLoads.keys()] : []));
  function syncLoading() {
    const now = new Set(store.state?.assetLoads ? [...store.state.assetLoads.keys()] : []);
    const changed = [...new Set([...loadingUrls, ...now])].filter((u) => loadingUrls.has(u) !== now.has(u));
    loadingUrls.clear();
    for (const u of now) loadingUrls.add(u);
    for (const u of changed) releaseCtl?.loadedCell?.(u);
  }
  async function refreshLoaded() {
    try {
      const r = await store.catalogAssetStates?.();
      if (!alive || !Array.isArray(r?.cached)) return;
      cachedUrls = new Set(r.cached);
      releaseCtl?.refresh?.();
    } catch { }
  }
  let mountInfoSplitter = null;
  let infoSplitter = null;
  let appDevPick = null;
  let devRowPick = null;
  let groupPick = null;
  let pick = { key: null, tag: null, row: null };

  const zipItems = (appKey, r, a) => (a && !isLoaded(a) ? [{ action: 'load', icon: 'tray-arrow-down', label: t('Lokal herunterladen'), disabled: loading.has(a.url) }, { separator: true }] : [
    { action: 'knxprod', icon: 'package-down', label: t('Erstelle .knxprod'), disabled: !a || busy.has(busyKey('knxprod', appKey, r, a.name)) || Boolean(r.import && !r.import.hasApp), title: !a ? t('Dieses Release hat kein Zip') : r.import && !r.import.hasApp ? t('Dieses Zip enthält keine Applikation') : '' },
    { action: 'zip', icon: 'tray-arrow-down', label: t('Exportieren'), disabled: !a || busy.has(busyKey('zip', appKey, r, a.name)), title: a ? '' : t('Dieses Release hat kein Zip') },
    { separator: true },
    ...(a?.url ? [{ action: 'unload', icon: 'trash-can-outline', label: t('Lokal entfernen'), disabled: loading.has(a.url) || busy.has(busyKey('knxprod', appKey, r, a.name)) || busy.has(busyKey('zip', appKey, r, a.name)) }, { separator: true }] : []),
  ]);
  const loading = new Set();
  async function unloadZip(a) {
    if (!a?.url || loading.has(a.url)) return;
    try { await store.catalogAssetRemove(a.url); } catch (e) { if (alive) onError(e, a.name); return; }
    if (!alive) return;
    cachedUrls.delete(a.url);
    releaseCtl?.loadedCell?.(a.url);
  }
  async function loadZip(a) {
    if (!a?.url || loading.has(a.url)) return;
    loading.add(a.url);
    try { await props.loadAsset(a); } finally { loading.delete(a.url); }
  }

  function tableDetails(src) {
    const out = [];
    const groups = src.releases.map((r, i) => ({ r, i }));
    let order = groups;
    const infoBody = el('div', 'help-pane-body');
    const info = el('aside', 'help-pane catalog-info', { 'aria-live': 'polite' }, infoBody);
    const pane = el('div', 'catalog-table-pane');
    let shownTag = null;
    const showInfo = (rowKey) => {
      const tag = rowKey.split(ROW_SEP)[0];
      const g = groups.find((x) => x.r.tag === tag);
      if (!g) return;
      pick = { key: src.id, tag, row: rowKey, version: g.r.version ?? g.r.tag };
      drawProps();
      if (tag === shownTag) return;
      shownTag = tag;
      onSelect({ leaving: takeLeaving() });
      infoBody.replaceChildren(src.info(g.r));
      infoBody.scrollTop = 0;
    };
    const columnsOf = src.columns ?? releaseColumns;
    const sortNow = () => columnState(src.storeKey, columnsOf(), DEFAULT_SORT, null, true).sort ?? DEFAULT_SORT;
    const sorted = () => {
      const sort = sortNow();
      const cmp = SORT_COLS.find((c) => c.key === sort.key)?.cmp;
      if (!cmp) return groups;
      return [...groups].sort((a, b) => {
        const ka = cmp.key(a.r, src); const kb = cmp.key(b.r, src);
        if (ka == null || kb == null) return ka == null && kb == null ? a.i - b.i : ka == null ? 1 : -1;
        return sort.dir * cmp.compare(ka, kb) || a.i - b.i;
      });
    };
    const loadedCell = (s, a) => (loadingUrls.has(a.url) ? el('span', 'mdi mdi-loading mdi-spin catalog-loading', { title: t('Wird geladen …'), 'aria-label': t('Wird geladen …') }) : s.loaded(a) ? el('span', 'mdi mdi-check', { title: t('Geladen'), 'aria-label': t('Geladen') }) : '');
    const cells = ({ g, a }) => {
      const r = g.r;
      const ids = src.ids(r, a);
      return {
        name: r.import ? el('span', '', { text: impApp(r.import), title: a?.name ?? '' }) : '–',
        version: el('span', '', { title: r.tag }, el('span', 'catalog-version', { text: src.versionText(r) }), ...((a?.prerelease ?? r.prerelease) ? [el('span', 'catalog-pre', { text: t('Vorabversion') })] : [])),
        variant: (a && zipVariant(a.name, zipBase(r, src))) || '–',
        date: dateText(r.publishedAt),
        appid: ids.length ? el('span', 'catalog-appid', { text: ids.map((x) => x.appId).join(', '), title: ids.map((x) => (x.label ? `${x.appId} (${x.label})` : x.appId)).join(', ') }) : '–',
        file: a ? el('span', '', { text: a.name, title: a.name }) : '–',
        size: a ? sizeText(a.size) : '',
        loaded: !a ? el('span', 'mdi mdi-alpha-x-box-outline catalog-nofile', { title: t('Keine Datei im Release'), 'aria-label': t('Keine Datei im Release') }) : loadedCell(src, a),
      };
    };
    const row = (item) => {
      const tr = el('tr', 'catalog-row', { 'data-row': rowId(item), 'data-tag': item.g.r.tag, ...(item.a ? { 'data-asset': item.a.name } : {}), ...shaTitle(item.a) });
      tr.addEventListener('contextmenu', (e) => { e.preventDefault(); sel.contextSelect(rowId(item)); openRowMenu(item, e.clientX, e.clientY, e.target); }, { signal: ac.signal });
      return { tr, cells: cells(item) };
    };
    function openRowMenu({ g, a }, x, y, target = null) {
      menu.open(src.menu(g.r, a), x, y, (action) => src.pickMenu(action, g.r, a), { target });
    }
    pane.addEventListener('keydown', (e) => {
      if (e.target.matches?.('tr.catalog-row') === false || !(e.key === 'ContextMenu' || (e.key === 'F10' && e.shiftKey))) return;
      const tr = e.target;
      const item = order.flatMap(rowsOf).find((it) => rowId(it) === tr.dataset.row);
      if (!item) return;
      e.preventDefault();
      const box = tr.getBoundingClientRect();
      sel.contextSelect(rowId(item));
      openRowMenu(item, Math.round(box.left + 24), Math.round(box.bottom), tr);
    }, { signal: ac.signal });
    const items = () => { order = sorted(); return order.flatMap(rowsOf); };
    const decorate = () => {
      const sort = sortNow();
      for (const th of ct.table.querySelectorAll('thead th[data-key]')) {
        th.tabIndex = 0;
        th.setAttribute('aria-sort', th.dataset.key === sort.key ? (sort.dir > 0 ? 'ascending' : 'descending') : 'none');
        th.addEventListener('keydown', (e) => { if (e.target === th && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); th.click(); } }, { signal: ac.signal });
      }
    };
    const redraw = () => { ct.update({ items: items(), columns: columnsOf() }); decorate(); sel.sync(); };
    const ct = createColumnTable(pane, { storeKey: src.storeKey, cls: 'data-table catalog-releases', columns: columnsOf(), items: items(), presorted: true, value: () => '', defaultSort: DEFAULT_SORT, sessionSort: true, fit: true, onChange: () => redraw(), row });
    decorate();
    const sel = createTableSelection(pane, {
      attr: 'data-row', multi: false, order: () => order.flatMap(rowsOf).map(rowId),
      paint: (ids) => { for (const tr of pane.querySelectorAll('tbody tr[data-row]')) { const on = ids.has(tr.dataset.row); tr.classList.toggle('selected', on); tr.setAttribute('aria-selected', String(on)); } },
      onChange: ({ active }) => { if (active !== null) showInfo(active); },
    });
    const rowKeys = order.flatMap(rowsOf).map(rowId);
    const byVersion = wantVersion ? rowKeys.find((k) => { const r = groups.find((x) => x.r.tag === k.split(ROW_SEP)[0])?.r; return r && (r.version ?? r.tag) === wantVersion; }) : null;
    wantVersion = null;
    const same = byVersion ?? (pick.key === src.id ? (rowKeys.includes(pick.row) ? pick.row : rowKeys.find((k) => k.split(ROW_SEP)[0] === pick.tag)) : null);
    sel.only(same ?? rowKeys[0]);
    sel.sync();
    releaseCtl = { destroy() { sel.destroy(); ct.destroy(); }, refresh: redraw, loadedCell: (url) => {
      for (const it of order.flatMap(rowsOf)) {
        if (it.a?.url !== url) continue;
        const td = pane.querySelector(`tbody tr[data-row="${CSS.escape(rowId(it))}"] td.catalog-loaded`);
        if (td) td.replaceChildren(loadedCell(src, it.a));
      }
    } };
    mountInfoSplitter = () => { infoSplitter = createSplitter(info, { key: 'catalog-info', edge: 'top', min: 80, max: () => Math.max(80, details.clientHeight - 120), standard: () => 200 }); };
    out.push(pane, info);
    return out;
  }

  function appDetails(app) {
    if (!app.releases.length) return [el('p', 'empty-hint', { text: t('Diese Applikation hat keine Releases.') })];
    return tableDetails({
      id: app.key, repo: app.repository, releases: app.releases, storeKey: COLS_KEY, loaded: (a) => Boolean(a?.url && cachedUrls.has(a.url)),
      ids: (r, a) => releaseAppIds(r, app, a), versionText: (r) => r.version ?? r.tag, info: releaseText,
      menu: (r, a) => [...zipItems(app.key, r, a), { action: 'page', icon: 'open-in-new', label: t('Release-Seite öffnen'), disabled: !r.url }],
      pickMenu: (action, r, a) => {
        if (action === 'load' && a) loadZip(a);
        else if (action === 'unload' && a) unloadZip(a);
        else if (action === 'knxprod' && a) exportKnxprod(app.key, r, a.name);
        else if (action === 'zip' && a) exportZip(app.key, r, a.name);
        else if (action === 'page' && r.url) window.open(r.url, '_blank', 'noopener,noreferrer');
      },
    });
  }

  function importDetails() {
    const list = importsList().map(importRelease);
    if (!list.length) return [el('p', 'empty-hint', { text: t('Es sind keine Zips importiert.') })];
    return tableDetails({
      id: IMPORT_ID, releases: list, storeKey: IMPORT_COLS_KEY, columns: importColumns, loaded: () => true,
      ids: (r) => (r.import.appIds ?? []).map((x) => ({ appId: normalizeAppId(x) ?? String(x), label: '' })), versionText: (r) => r.version ?? '–', info: importInfo,
      menu: (r, a) => [...zipItems('', r, a), { action: 'remove', icon: 'delete-outline', label: t('Entfernen') }],
      pickMenu: (action, r, a) => {
        if (action === 'knxprod' && a) exportKnxprod('', r, a.name);
        else if (action === 'zip' && a) exportZip('', r, a.name);
        else if (action === 'remove') removeImport(r.import);
      },
    });
  }
  function importInfo(r) {
    const imp = r.import;
    const body = el('div', 'catalog-body help-body');
    body.append(
      el('p', '', { text: t('Applikation: {name}', { name: imp.appName ?? '–' }) }),
      el('p', '', { text: t('Version: {version}', { version: imp.version ?? '–' }) }),
      el('p', '', { text: imp.hasFirmware ? t('Firmware enthalten') : t('Keine Firmware') }),
    );
    return body;
  }

  const versionOf = (h) => h.release.version ?? h.release.tag;
  function showAppOfRow(it) { if (it?.app) place({ app: it.app.key, version: it.hit ? versionOf(it.hit) : null }, { main: 'releases' }); }

  function deviceDetails(dev) {
    const items = deviceRows(ensureModel(), dev);
    const byKey = new Map(items.map((it) => [it.key, it]));
    const pane = el('div', 'catalog-table-pane');
    const body = el('div', 'catalog-body help-body');
    const lines = String(dev.description ?? '').replace(/\r\n?/g, '\n').split('\n').filter((l) => l.trim());
    body.append(...(lines.length ? lines.map((l) => el('p', '', { text: l })) : [el('span', 'devices-none', { text: t('Keine Beschreibung im Katalog') })]));
    const info = el('aside', 'help-pane catalog-info', { 'aria-live': 'polite' }, el('div', 'help-pane-body', {}, body));
    const loadedMark = (a) => (!a ? '' : loadingUrls.has(a.url) ? el('span', 'mdi mdi-loading mdi-spin catalog-loading', { title: t('Wird geladen …'), 'aria-label': t('Wird geladen …') }) : isLoaded(a) ? el('span', 'mdi mdi-check', { title: t('Geladen'), 'aria-label': t('Geladen') }) : '');
    const VALUE = {
      loaded: (it) => (it.hit && isLoaded(it.hit.asset) ? 1 : 0), app: (it) => it.label, category: (it) => categoryText(it.category) ?? '', status: (it) => statusText(it.status) ?? '',
      since: (it) => it.since ?? '', last: (it) => it.last ?? '', firmware: (it) => (it.hit ? versionOf(it.hit) : ''),
    };
    const row = (it) => {
      const tr = el('tr', 'catalog-row', { 'data-row': it.key, ...(it.hit ? { 'data-asset': it.hit.asset.name } : {}) });
      return { tr, cells: {
        loaded: loadedMark(it.hit?.asset),
        app: el('span', '', { text: it.label, title: it.app?.description || it.label }),
        category: categoryText(it.category) ?? '–', status: statusText(it.status) ?? '–', since: it.since ?? '–', last: it.last ?? '–',
        firmware: it.hit ? el('span', '', { title: it.hit.asset.name }, el('span', 'catalog-version', { text: versionOf(it.hit) }), ...(it.hit.asset.prerelease ? [el('span', 'catalog-pre', { text: t('Vorabversion') })] : [])) : '–',
      } };
    };
    const showApp = showAppOfRow;
    const menuOf = (it) => {
      const a = it.hit?.asset;
      return [
        { action: 'show', icon: APP_ICON, label: t('Applikation im Katalog zeigen'), disabled: !it.app },
        { separator: true },
        ...(a && !isLoaded(a)
          ? [{ action: 'load', icon: 'tray-arrow-down', label: t('Lokal herunterladen'), disabled: loading.has(a.url) }]
          : [{ action: 'zip', icon: 'tray-arrow-down', label: t('Exportieren'), disabled: !a || busy.has(busyKey('zip', it.app.key, it.hit.release, a.name)), title: a ? '' : t('Für dieses Gerät gibt es keine Firmware') }]),
        { separator: true },
      ];
    };
    const openMenu = (it, x, y, target) => menu.open(menuOf(it), x, y, (action) => {
      const a = it.hit?.asset;
      if (action === 'show') showApp(it);
      else if (action === 'load' && a) loadZip(a);
      else if (action === 'zip' && a) exportZip(it.app.key, it.hit.release, a.name);
    }, { target });
    const redraw = () => { ct.update({ items, columns: deviceAppColumns() }); sel.sync(); };
    const ct = createColumnTable(pane, { storeKey: DEV_COLS_KEY, cls: 'data-table catalog-releases', columns: deviceAppColumns(), items, value: (it, k) => VALUE[k](it), defaultSort: { key: 'app', dir: 1 }, sessionSort: true, fit: true, onChange: redraw, row });
    const sel = createTableSelection(pane, {
      attr: 'data-row', multi: false,
      paint: (ids) => { for (const tr of pane.querySelectorAll('tbody tr[data-row]')) { const on = ids.has(tr.dataset.row); tr.classList.toggle('selected', on); tr.setAttribute('aria-selected', String(on)); } },
      onChange: ({ active }) => { if (active !== null) devRowPick = active; },
      onOpen: (id) => showApp(byKey.get(id)),
      keyHandlers: { onOpen: (tr) => showApp(byKey.get(tr.dataset.row)) },
      onContextMenu: (id, e) => { const it = byKey.get(id); if (it) { e.preventDefault(); openMenu(it, e.clientX, e.clientY, e.target); } },
    });
    pane.addEventListener('keydown', (e) => {
      const tr = e.target.closest?.('tr.catalog-row');
      if (!tr || !(e.key === 'ContextMenu' || (e.key === 'F10' && e.shiftKey))) return;
      const it = byKey.get(tr.dataset.row);
      if (!it) return;
      e.preventDefault();
      const box = tr.getBoundingClientRect();
      sel.contextSelect(it.key);
      openMenu(it, Math.round(box.left + 24), Math.round(box.bottom), tr);
    }, { signal: ac.signal });
    const first = ct.displayItems?.()[0] ?? items[0];
    const start = devRowPick !== null && byKey.has(devRowPick) ? byKey.get(devRowPick) : first;
    if (start) sel.only(start.key);
    sel.sync();
    releaseCtl = { destroy() { sel.destroy(); ct.destroy(); }, refresh: redraw, loadedCell: (url) => {
      for (const it of items) {
        if (it.hit?.asset.url !== url) continue;
        const td = pane.querySelector(`tbody tr[data-row="${CSS.escape(it.key)}"] td.catalog-loaded`);
        if (td) td.replaceChildren(loadedMark(it.hit.asset));
      }
    } };
    mountInfoSplitter = () => { infoSplitter = createSplitter(info, { key: 'catalog-info', edge: 'top', min: 80, max: () => Math.max(80, details.clientHeight - 120), standard: () => 200 }); };
    return [pane, info];
  }

  const isListGroup = () => isDevCatKey(selected) || isCatKey(selected) || selected === GROUP_FAVORITES;
  function groupDetails() {
    const m = ensureModel();
    const isDev = isDevCatKey(selected);
    const q = appQuery(query);
    const inGroup = isDev ? inDevGroup(selected) : (a) => categoryValue(a) === catValueOf(selected);
    if (isDev) deviceBar.setChoices(sortedDevices(m).filter(inGroup));
    const items = isDev ? sortedDevices(m, { hit: (d) => deviceBar.match(d) }).filter(inGroup)
      : (selected === GROUP_FAVORITES ? favApps() : sortedApps(m.apps.filter(inGroup))).filter((a) => appHit(a, q));
    if (!items.length) return [el('p', 'empty-hint', { text: t('Keine Treffer.') })];
    const idOf = (it) => (isDev ? it.id : it.key);
    const byId = new Map(items.map((it) => [idOf(it), it]));
    const columns = isDev ? deviceListColumns : appListColumns;
    const textOf = isDev ? deviceListText : appListText;
    const asTiles = isDev && deviceBar.view() === 'tiles';
    const pane = el('div', asTiles ? 'catalog-table-pane home-body catalog-tiles' : 'catalog-table-pane');
    const cellsOf = (it) => {
      const cells = Object.fromEntries(columns().map((c) => [c.key, textOf(it, c.key) ?? '–']));
      if (isDev) cells.name = el('span', '', { text: it.name, title: it.description || it.name });
      else {
        cells.app = el('span', '', { text: it.label ?? it.key, title: it.description || it.label || it.key });
        if (it.status === 'deprecated') cells.status = el('span', '', { text: cells.status, ...(it.supersededBy ? { title: t('Ersetzt durch {key}', { key: ensureModel()?.labelOf?.(it.supersededBy) ?? it.supersededBy }) } : {}) });
        const r = newestRelease(it);
        if (r) cells.version = el('span', 'catalog-version', { text: r.version ?? r.tag, title: r.tag });
      }
      return cells;
    };
    const row = (it) => ({ tr: el('tr', 'catalog-row', { 'data-row': idOf(it) }), cells: cellsOf(it) });
    const open = (it) => {
      if (!it) return;
      if (isDev) { select(devKey(it.id)); return; }
      const leaving = snapshot();
      pick = { key: null, tag: null, row: null };
      wantVersion = null;
      select(selected === GROUP_FAVORITES ? favKey(it.key) : repoKey(it.key), { leaving });
    };
    const menuOf = (it) => [
      { action: 'open', icon: isDev ? DEV_ICON : APP_ICON, label: t('Öffnen') },
      ...(isDev ? [] : [{ action: 'favorite', icon: favSet().has(it.key) ? 'star' : 'star-outline', label: favSet().has(it.key) ? t('Aus Favoriten entfernen') : t('Zu Favoriten hinzufügen'), disabled: !favReady, title: favReady ? '' : t('Die Favoriten werden noch geladen') }]),
      { separator: true },
    ];
    const openMenu = (it, x, y, target) => menu.open(menuOf(it), x, y, (action) => { if (action === 'open') open(it); else if (action === 'favorite') toggleFavorite(it); }, { target });
    if (asTiles) return deviceTiles(pane, items, { open, openMenu });
    const redraw = () => { ct.update({ items, columns: columns() }); sel.sync(); };
    const ct = createColumnTable(pane, {
      storeKey: isDev ? DEVICES_COLS_KEY : APPS_COLS_KEY, cls: 'data-table catalog-releases', columns: columns(), items, value: isDev ? deviceListValue : appListValue,
      defaultSort: { key: isDev ? 'name' : 'app', dir: 1 }, sessionSort: true, fit: true, onChange: redraw, row,
    });
    const sel = createTableSelection(pane, {
      attr: 'data-row', multi: false,
      paint: (ids) => { for (const tr of pane.querySelectorAll('tbody tr[data-row]')) { const on = ids.has(tr.dataset.row); tr.classList.toggle('selected', on); tr.setAttribute('aria-selected', String(on)); } },
      onChange: ({ active }) => { if (active === groupPick) return; groupPick = active; drawProps(); },
      onOpen: (id) => open(byId.get(id)),
      keyHandlers: { onOpen: (tr) => open(byId.get(tr.dataset.row)) },
      onContextMenu: (id, e) => { const it = byId.get(id); if (it) { e.preventDefault(); openMenu(it, e.clientX, e.clientY, e.target); } },
    });
    pane.addEventListener('keydown', (e) => {
      const tr = e.target.closest?.('tr.catalog-row');
      if (!tr || !(e.key === 'ContextMenu' || (e.key === 'F10' && e.shiftKey))) return;
      const it = byId.get(tr.dataset.row);
      if (!it) return;
      e.preventDefault();
      const box = tr.getBoundingClientRect();
      sel.contextSelect(tr.dataset.row);
      openMenu(it, Math.round(box.left + 24), Math.round(box.bottom), tr);
    }, { signal: ac.signal });
    if (groupPick !== null && !byId.has(groupPick)) groupPick = null;
    if (groupPick !== null) sel.only(groupPick);
    sel.sync();
    releaseCtl = { destroy() { sel.destroy(); ct.destroy(); }, refresh: redraw, loadedCell() {} };
    return [pane];
  }

  const drawingDisc = (d) => el('span', 'tile-placeholder has-drawing', { 'aria-hidden': 'true' }, deviceDrawing(d));

  function deviceTiles(pane, items, { open, openMenu, pickState = { get: () => groupPick, set: (id) => { groupPick = id; }, onPick: drawProps } }) {
    const byId = new Map(items.map((d) => [d.id, d]));
    const paint = () => { for (const n of pane.querySelectorAll('.device-tile')) { const on = n.dataset.key === pickState.get(); n.classList.toggle('is-selected', on); n.setAttribute('aria-current', String(on)); } };
    const pick = (id) => { if (pickState.get() === id) return; pickState.set(id); paint(); pickState.onPick(); };
    const tile = (d) => {
      const sub = d.unknown ? (d.processors ?? []).join(', ') : [deviceListText(d, 'formFactor'), connectionText(d)].filter(Boolean).join(' · ');
      const low = d.unknown ? '' : d.id;
      const title = d.unknown ? d.id : [d.description || d.name, d.status === 'deprecated' ? statusText('deprecated') : ''].filter(Boolean).join('\n');
      const n = el('div', 'project-tile device-tile', { role: 'listitem', tabindex: '0', 'data-key': d.id, title },
        el('div', 'tile-image is-placeholder', {}, el('span', 'devices-glyph', {}, drawingDisc(d))),
        el('div', 'tile-info', {}, el('div', 'tile-line', {}, el('span', 'tile-name', { text: d.name })), ...(sub ? [el('div', 'devices-sub', { text: sub })] : []), ...(low ? [el('div', 'tile-dates devices-where', { text: low })] : [])));
      wireTile(n, { select: () => pick(d.id), open: () => open(d), menu: (x, y) => openMenu(d, x, y, n), signal: ac.signal });
      return n;
    };
    pane.append(el('div', 'home-tiles', { role: 'list', 'aria-label': t('Geräte') }, ...items.map(tile)));
    if (pickState.get() !== null && !byId.has(pickState.get())) pickState.set(null);
    paint();
    releaseCtl = { destroy() {}, refresh: paint, loadedCell() {} };
    return [pane];
  }

  function appDevicesTiles(app) {
    const known = [];
    const unknown = [];
    for (const e of ensureModel().devicesFor(app.key)) (e.device ? known : unknown).push(e.device ?? { id: e.id, name: e.id, unknown: true, processors: e.processors });
    const byName = (a, b) => NATURAL_BASE.compare(a.name, b.name) || NATURAL_BASE.compare(a.id, b.id);
    const items = [...known.sort(byName), ...unknown.sort((a, b) => NATURAL_BASE.compare(a.id, b.id))];
    if (!items.length) return [el('p', 'empty-hint', { text: t('Der Katalog nennt für diese Applikation keine Geräte.') })];
    const open = (d) => { if (d && !d.unknown) place({ group: 'devices', sub: d.id }); };
    const openMenu = (d, x, y, target) => menu.open([
      { action: 'show', icon: DEVICE_ICON, label: t('Gerät im Katalog zeigen'), ...(d.unknown ? { disabled: true, title: t('Dieses Gerät steht nicht im Katalog') } : {}) },
    ], x, y, (action) => { if (action === 'show') open(d); }, { target });
    const pane = el('div', 'catalog-table-pane home-body catalog-tiles');
    return deviceTiles(pane, items, { open, openMenu, pickState: { get: () => appDevPick, set: (id) => { appDevPick = id; }, onPick() {} } });
  }

  let mainTabsCtl = null;
  const storedMainTab = () => { try { const v = viewStorage().getItem(MAIN_KEY); return MAIN_TABS.some(([id]) => id === v) ? v : 'releases'; } catch { return 'releases'; } };
  const mainTab = () => mainOverride ?? storedMainTab();
  function makeTabs(tabs, active, label, onPick = () => {}) {
    const tb = createTabBar({ items: tabs.map(([key, icon, text]) => ({ key, icon, label: t(text) })), active, label, onPick, cls: 'catalog-main-tabs' });
    mainTabsCtl = tb;
    return tb.bar;
  }
  function mainTabs({ only = null } = {}) {
    const pickTab = (key) => {
      const shown = mainTab();
      if (key === shown && mainOverride === null) return;
      const leaving = snapshot();
      mainOverride = null;
      try { viewStorage().setItem(MAIN_KEY, key); } catch { }
      if (key === shown) return;
      pendingLeaving = leaving;
      drawDetails();
      drawProps();
      onSelect({ leaving: takeLeaving() });
      details.querySelector(`.catalog-main-tabs button[data-tab="${key}"]`)?.focus();
    };
    return makeTabs(MAIN_TABS.filter(([key]) => !only || key === only), only ?? mainTab(), t('Applikation'), pickTab);
  }
  function deviceTabs() { return makeTabs(DEV_TABS, 'apps', t('Gerät')); }
  function singleTabs() {
    if (selected === GROUP_IMPORTED) return mainTabs({ only: 'releases' });
    return panel === 'devices' ? makeTabs([MAIN_TABS[1]], 'devices', t('Geräte')) : makeTabs(DEV_TABS, 'apps', t('Applikationen'));
  }
  function redrawGroup() {
    if (panel !== 'devices' || !isDevCatKey(selected)) return;
    releaseCtl?.destroy();
    releaseCtl = null;
    for (const n of groupNodes) n.remove();
    groupNodes = groupDetails();
    details.append(...groupNodes);
    drawProps();
  }
  function drawDetails() {
    deviceBar.viewButton.hidden = !(panel === 'devices' && isDevCatKey(selected) && ensureModel());
    importBtn.hidden = panel === 'devices';
    mainTabsCtl?.destroy();
    mainTabsCtl = null;
    infoSplitter?.destroy();
    infoSplitter = null;
    releaseCtl?.destroy();
    releaseCtl = null;
    mountInfoSplitter = null;
    details.classList.remove('is-release-view', 'split-content');
    const m = ensureModel();
    if (selected === GROUP_IMPORTED && importsList().length) { showTable([mainTabs({ only: 'releases' }), ...importDetails()]); return; }
    if (!m) {
      const failed = store.state.catalogError;
      details.classList.add('is-release-view');
      details.replaceChildren(singleTabs(), el('p', 'empty-hint', { text: failed ? errorText(failed) : current()?.refreshing || !current() ? t('Der Katalog wird geladen …') : t('Der Katalog ist leer.') }));
      return;
    }
    if (panel === 'devices') {
      if (isDevCatKey(selected)) { details.classList.add('is-release-view', 'split-content'); groupNodes = groupDetails(); details.replaceChildren(singleTabs(), deviceBar.element, ...groupNodes); deviceBar.remeasure(); return; }
      if (devOfKey(selected)) { showTable([deviceTabs(), ...deviceDetails(devOfKey(selected))]); refreshLoaded(); return; }
      details.classList.add('is-release-view', 'split-content');
      details.replaceChildren(singleTabs(), el('div', 'props-empty catalog-empty', { text: t('Wähle links ein Gerät, um seine Applikationen zu sehen.') }));
      return;
    }
    const app = appOfKey(selected);
    if (app) {
      const tabs = mainTabs();
      if (mainTab() === 'devices') {
        details.classList.add('is-release-view', 'split-content');
        details.replaceChildren(tabs, ...appDevicesTiles(app));
        return;
      }
      showTable([tabs, ...appDetails(app)]);
      refreshLoaded();
      return;
    }
    if (isListGroup()) { details.classList.add('is-release-view', 'split-content'); details.replaceChildren(singleTabs(), ...groupDetails()); return; }
    details.classList.add('is-release-view', 'split-content');
    details.replaceChildren(singleTabs(), el('div', 'props-empty catalog-empty', { text: t('Wähle links eine Applikation, um ihre Releases zu sehen.') }));
  }
  function showTable(tableNodes) {
    details.replaceChildren(...tableNodes);
    if (mountInfoSplitter) { details.classList.add('is-release-view', 'split-content'); mountInfoSplitter(); }
  }

  function drawBar() {
    const busy = Boolean(current()?.refreshing);
    refreshBtn.disabled = busy;
    if (refreshSym.classList.contains('mdi-spin') !== busy) { const next = refreshIcon(busy); refreshSym.replaceWith(next); refreshSym = next; }
    importBtn.disabled = importing;
    if (importSym.classList.contains('mdi-spin') !== importing) { const next = importIcon(importing); importSym.replaceWith(next); importSym = next; }
  }

  function normalize(key) {
    const m = ensureModel();
    const firstCategory = () => { const g = m ? categoryGroups(m.apps)[0] : null; return g ? catKey(g.value) : GROUP_LISTED; };
    if (key === GROUP_LISTED) return m ? firstCategory() : key;
    if (isCatKey(key)) return !m || m.apps.some((a) => categoryValue(a) === catValueOf(key)) ? key : firstCategory();
    if (isDevKey(key)) {
      if (!m) return key;
      if (key.startsWith('dev:') && m.deviceOf(key.slice(4))) return key;
      if (isDevCatKey(key) && m.devices.some(inDevGroup(key))) return key;
      const first = categoryGroups(sortedDevices(m))[0]?.items[0];
      return first ? devKey(first.id) : GROUP_DEVICES;
    }
    if (key === GROUP_FAVORITES) return !favReady || !m || favApps().length ? key : firstCategory();
    if (key === GROUP_IMPORTED) return !impReady || importsList().length ? key : firstCategory();
    const repo = repoOf(key);
    if (repo === null) return firstCategory();
    if (!m) return key;
    if (!m.appOfKey(repo)) {
      const hit = m.appOfRepository(repo);
      return hit ? (key.startsWith('fav:') ? favKey(hit.key) : repoKey(hit.key)) : firstCategory();
    }
    if (key.startsWith('fav:') && favReady && !favSet().has(repo)) return repoKey(repo);
    return key;
  }

  function propsContext() {
    const dev = devOfKey(selected);
    if (dev) return { kind: 'device', dev };
    if (isGroup(selected)) {
      const m = ensureModel();
      if (selected === GROUP_DEVICES) return null;
      if (!m && selected !== GROUP_IMPORTED) return null;
      if (selected === GROUP_IMPORTED) {
        const imp = pick.key === IMPORT_ID ? importsList().find((i) => importKey(i) === pick.tag) : null;
        if (imp) return { kind: 'import', imp, asset: { name: imp.name, size: imp.size, sha256: imp.sha256 ?? null, import: importKey(imp) } };
        return { kind: 'group', title: groupLabel(selected), count: importsList().length };
      }
      if (isListGroup() && groupPick !== null) {
        const dev = isDevCatKey(selected) ? m?.deviceOf(groupPick) : null;
        const app = isDevCatKey(selected) ? null : m?.appOfKey(groupPick);
        if (dev) return { kind: 'device', dev };
        if (app) return { kind: 'app', app, release: null, asset: null };
      }
      const list = selected === GROUP_FAVORITES ? favApps() : isDevCatKey(selected) ? (m?.devices ?? []).filter(inDevGroup(selected)) : (m?.apps ?? []).filter((a) => categoryValue(a) === catValueOf(selected));
      return { kind: 'group', title: groupLabel(selected), count: list.length };
    }
    const app = appOfKey(selected);
    if (!app) return null;
    const release = pick.key === app.key ? app.releases.find((r) => r.tag === pick.tag) ?? null : null;
    const name = release && pick.row ? pick.row.split(ROW_SEP)[1] : '';
    const asset = release ? release.assets.find((a) => a.name === name && isZipAsset(a)) ?? null : null;
    return { kind: 'app', app, release, asset };
  }
  function drawProps() {
    if (!alive) return;
    props.setMode(panel === 'devices' ? 'device' : appOfKey(selected) && mainTab() === 'devices' ? 'info' : 'releases');
    props.show(propsContext());
  }

  function redraw() {
    let fallback = false;
    const shot = snapshot();
    const next = normalize(selected);
    if (next !== selected) { if (next === GROUP_LISTED || isCatKey(next)) wantVersion = null; selected = next; fallback = true; syncPanel(); }
    if (!revealed && ensureModel()) { revealed = true; revealGroup(selected); }
    drawTree();
    drawDetails();
    drawProps();
    if (!fallback) restoreView(shot);
    drawBar();
    onSelect({ fallback });
    shown = { applications: current()?.applications, devices: current()?.devices, releases: current()?.releases };
    shownFailed = Boolean(store.state.catalogError);
    shownLists = { imports: store.state.imports, favorites: store.state.favorites };
  }

  function snapshot() {
    return {
      main: mainTab(), props: props.tab(), appDevPick, groupPick, devRowPick, appPick: props.appPick(), pick: { ...pick },
      scroll: { content: details.querySelector('.catalog-table-pane')?.scrollTop ?? 0, props: props.scrollTop() },
    };
  }
  function restoreView(state) {
    if (state.appPick !== undefined) props.setAppPick(state.appPick);
    if (state.props) props.setTab(state.props);
    const content = details.querySelector('.catalog-table-pane');
    if (content && Number.isFinite(state.scroll?.content)) content.scrollTop = state.scroll.content;
    if (Number.isFinite(state.scroll?.props)) props.setScrollTop(state.scroll.props);
  }

  let pendingLeaving = null;
  const takeLeaving = () => { const l = pendingLeaving; pendingLeaving = null; return l; };
  function select(key, { state = null, leaving = snapshot() } = {}) {
    if (!alive) return;
    const next = normalize(key);
    const fallback = next !== key;
    mainOverride = state?.main ?? null;
    pendingLeaving = leaving;
    if (next !== selected) { groupPick = null; appDevPick = null; devRowPick = null; }
    if (state) {
      if (state.devRowPick !== undefined) devRowPick = state.devRowPick;
      if (state.groupPick !== undefined) groupPick = state.groupPick;
      if (state.appDevPick !== undefined) appDevPick = state.appDevPick;
      if (state.pick) pick = { ...state.pick };
    }
    if ((next === GROUP_LISTED || isCatKey(next)) && fallback) wantVersion = null;
    selected = next;
    syncPanel();
    revealGroup(selected);
    drawTree();
    drawDetails();
    drawProps();
    if (state) restoreView(state);
    onSelect({ fallback, leaving: takeLeaving() });
  }

  function listsChanged() {
    const shot = snapshot();
    const next = normalize(selected);
    const moved = next !== selected;
    if (moved) { selected = next; groupPick = null; appDevPick = null; devRowPick = null; }
    shownLists = { imports: store.state.imports, favorites: store.state.favorites };
    drawTree();
    if (moved || selected === GROUP_IMPORTED || selected === GROUP_FAVORITES) { drawDetails(); drawProps(); if (!moved) restoreView(shot); onSelect({ fallback: moved }); }
  }

  const address = () => {
    if (isDevKey(selected)) {
      if (selected.startsWith('dev:')) return { group: 'devices', sub: selected.slice(4) };
      if (isDevCatKey(selected)) return { group: 'devices', category: catValueOf(selected) };
      return { group: 'devices' };
    }
    const repo = repoOf(selected);
    const withVersion = repo && mainTab() === 'devices' ? { main: 'devices' } : repo && pick.key === repo && pick.version ? { version: pick.version } : {};
    if (selected.startsWith('fav:')) return { group: 'favorites', sub: repo, ...withVersion };
    if (isCatKey(selected)) return { group: 'applications', category: catValueOf(selected) };
    if (selected === GROUP_IMPORTED) return { group: 'imported' };
    if (selected === GROUP_FAVORITES) return { group: 'favorites' };
    return repo ? { app: repo, ...withVersion } : {};
  };
  const place = ({ app = null, group = null, category = null, sub = null, version = null, main = null } = {}, given = null) => {
    if (!alive) return;
    const state = (app || (group === 'favorites' && sub)) && !given?.main ? { ...given, main: main ?? 'releases' } : given;
    const leaving = snapshot();
    const to = (key) => select(key, { state, leaving });
    pick = { key: null, tag: null, row: null };
    if (group === 'devices') {
      wantVersion = null;
      if (category) { to(devCatKey(category)); return; }
      const m = ensureModel();
      to(sub && (!m || m.deviceOf(sub)) ? devKey(sub) : GROUP_DEVICES);
      return;
    }
    wantVersion = state?.pick?.row ? null : version;
    if (group === 'applications') { to(category ? catKey(category) : GROUP_LISTED); return; }
    const m = ensureModel();
    const keyOf = (name) => (m && !m.appOfKey(name) ? m.appOfRepository(name)?.key ?? name : name);
    to(group === 'imported' ? GROUP_IMPORTED : group === 'favorites' ? (sub ? favKey(keyOf(sub)) : GROUP_FAVORITES) : app ? repoKey(keyOf(app)) : GROUP_LISTED);
  };
  const groupLabel = (key) => isDevAllKey(key) ? t('Alle') : ({ [GROUP_LISTED]: t('Applikationen'), [GROUP_FAVORITES]: t('Favoriten'), [GROUP_IMPORTED]: t('Importiert'), [GROUP_DEVICES]: t('Geräte') })[key] ?? (catValueOf(key) !== null ? categoryLabel(catValueOf(key)) : undefined);
  const crumbs = () => {
    const group = (key) => ({ label: groupLabel(key), key, icon: groupIcon(key) });
    if (isGroup(selected)) return [group(selected)];
    if (selected.startsWith('dev:')) {
      const d = devOfKey(selected);
      return [group(devCatKey(categoryValue(d))), { label: position(), key: selected, icon: d ? deviceIcon(d) : DEV_ICON }];
    }
    const app = appOfKey(selected);
    return [group(selected.startsWith('fav:') ? GROUP_FAVORITES : app ? catKey(categoryValue(app)) : GROUP_LISTED), { label: position(), key: selected, icon: app ? appIcon(app) : APP_ICON }];
  };
  const navigate = (key) => {
    if (!alive) return;
    if (isGroup(key)) { select(key); return; }
    const leaving = snapshot();
    pick = { key: null, tag: null, row: null };
    select(key, { leaving });
  };
  const labelOfKey = (k) => (k === null ? k : ensureModel()?.labelOf?.(k) ?? k);
  const position = () => (isGroup(selected) ? groupLabel(selected) : selected.startsWith('dev:') ? devOfKey(selected)?.name ?? selected.slice(4) : labelOfKey(repoOf(selected)));

  async function guard(fn) { try { return await fn(); } catch (e) { if (alive) onError(e); return null; } }
  refreshBtn.addEventListener('click', async () => {
    const c = await guard(() => store.refreshCatalog({ force: true }));
    if (alive && c?.skipped) setStatus(t('Gerade erst aktualisiert, bitte einen Moment warten'), 'hint');
    else if (alive && c && errorTexts(c).length) setStatus(errorTexts(c).join('\n'), 'hint');
  }, { signal: ac.signal });

  const importReason = (e) => {
    const text = e?.code === 'tooLarge' ? N_('Die Datei ist zu groß für den Import.')
      : e?.code === 'badZip' ? N_('Die Datei ist kein gültiges Zip-Archiv.')
        : e?.code === 'noContent' ? N_('Das Zip enthält weder eine Applikation noch Firmware.')
          : e?.status === 415 ? N_('Der Server hat die Datei nicht angenommen (falscher Dateityp).')
            : e?.code === 'storeBusy' && !e.text ? N_('Die Ablage des Katalogs ist gerade nicht lesbar. Es wurde nichts geändert.') : null;
    return errorText(text ? { text } : e);
  };
  const failDialog = (title, text) => { if (alive) messageBox(text, { title, kind: 'error' }); };
  const progFill = el('div', 'import-bar-fill');
  const progCount = el('span', 'import-count');
  const progText = el('span', 'catalog-progress-text');
  const progBar = el('div', 'import-bar', { role: 'progressbar', 'aria-valuemin': '0', 'aria-valuemax': '100' }, progFill);
  const progress = el('div', 'import-progress catalog-progress', { hidden: '', 'data-role': 'import-progress', role: 'status' }, progBar, progCount, progText);
  element.prepend(progress);
  const paintProgress = (name, fraction) => {
    const waiting = fraction >= 1;
    const pct = Math.round(Math.min(1, fraction) * 100);
    progress.hidden = false;
    progFill.style.width = `${pct}%`;
    progBar.setAttribute('aria-valuenow', String(pct));
    progress.classList.toggle('is-waiting', waiting);
    progCount.textContent = waiting ? '' : `${pct} %`;
    progText.textContent = waiting ? t('„{name}“ wird geprüft und gespeichert …', { name }) : t('„{name}“ wird hochgeladen …', { name });
  };
  importBtn.addEventListener('click', () => { if (!importing) importInput.click(); }, { signal: ac.signal });
  importInput.addEventListener('change', async () => {
    const file = importInput.files?.[0] ?? null;
    importInput.value = '';
    if (!file || importing) return;
    importing = true;
    drawBar();
    paintProgress(file.name, 0);
    store.setBound?.(true);
    try {
      const imp = await store.importZip(file, file.name, (fraction) => { if (alive) paintProgress(file.name, fraction); });
      if (!alive) return;
      if (imp) pick = { key: IMPORT_ID, tag: importKey(imp), row: `${importKey(imp)}${ROW_SEP}${imp.name}`, version: zipParts(imp.name)?.version ?? imp.version ?? importKey(imp) };
      wantVersion = null;
      select(GROUP_IMPORTED);
    } catch (e) { failDialog(t('Import fehlgeschlagen'), t('„{name}“ konnte nicht importiert werden: {reason}', { name: file.name, reason: importReason(e) })); } finally { importing = false; store.setBound?.(false); if (alive) { progress.hidden = true; drawBar(); } }
  }, { signal: ac.signal });

  async function removeImport(imp) {
    const ok = await ask(t('Das importierte Zip „{name}“ aus dem Katalog entfernen?', { name: imp.name }), { title: t('Import entfernen'), kind: 'danger', icon: 'alert-outline', buttons: YES_NO_SAFE() });
    if (!ok || !alive) return;
    try { await store.removeImport(importKey(imp)); } catch (e) { failDialog(t('Entfernen fehlgeschlagen'), t('„{name}“ konnte nicht entfernt werden: {reason}', { name: imp.name, reason: importReason(e) })); }
    if (!alive) return;
    pick = { key: null, tag: null, row: null };
    listsChanged();
  }

  async function toggleFavorite(app) {
    if (!favReady) return;
    const on = !favSet().has(app.key);
    const raw = on ? [] : (store.state.favorites ?? []).filter((f) => f !== app.key && ensureModel()?.appOfRepository(f) === app);
    await guard(async () => { for (const f of raw) await store.toggleFavorite(f, false); await store.toggleFavorite(app.key, on); });
  }

  let loadingLists = null;
  function loadLists() {
    if (loadingLists) return loadingLists;
    const one = (ready, load) => (ready() ? Promise.resolve() : Promise.resolve().then(() => load()).then(() => true, () => false));
    loadingLists = Promise.all([
      one(() => impReady, () => store.loadImports?.()).then((ok) => { if (ok) impReady = true; }),
      one(() => favReady, () => store.loadFavorites?.()).then((ok) => { if (ok) favReady = true; }),
    ]).then(() => { loadingLists = null; if (alive) { listsChanged(); recheckFavorites(); } });
    return loadingLists;
  }

  async function activate() {
    if (!alive) return;
    redraw();
    const lists = loadLists();
    try { if (!current()) await store.loadCatalog(); } catch { }
    await lists;
    try { await store.refreshCatalog({ force: false }); } catch { }
  }

  let favCheckedFor = null;
  function recheckFavorites() {
    const apps = current()?.applications ?? null;
    if (!favReady || !apps || apps === favCheckedFor) return;
    const m = ensureModel();
    if (!m) return;
    favCheckedFor = apps;
    if ((store.state.favorites ?? []).some((f) => !m.appOfKey(f))) store.loadFavorites?.().catch(() => {});
  }

  const off = store.on((ev) => {
    if (alive && ev.kind === 'assetload' && ev.event?.url) {
      const { url, phase } = ev.event;
      const was = loadingUrls.has(url);
      const wasCached = cachedUrls.has(url);
      if (phase === 'removed') { loadingUrls.delete(url); cachedUrls.delete(url); } else if (phase === 'done') { loadingUrls.delete(url); cachedUrls.add(url); } else if (phase === 'error') loadingUrls.delete(url); else loadingUrls.add(url);
      if (was !== loadingUrls.has(url) || wasCached !== cachedUrls.has(url)) releaseCtl?.loadedCell?.(url);
      return;
    }
    if (alive && ev.kind === 'loaded') { syncLoading(); return; }
    if (!alive || ev.kind !== 'catalog') return;
    if (!impReady || !favReady) loadLists();
    recheckFavorites();
    if (hasChanged()) redraw();
    else { drawBar(); if (listsDiffer()) listsChanged(); }
  });
  redraw();

  return {
    element, tools, activate, busy: () => importing || busy.size > 0,
    select, position, crumbs, navigate, key: () => selected, address, place, snapshot,
    destroy() { alive = false; off(); ac.abort(); splitter.destroy(); propsSplitter?.destroy(); mainTabsCtl?.destroy(); props.destroy(); deviceBar.destroy(); picker.destroy(); search.destroy(); menu.destroy(); infoSplitter?.destroy(); releaseCtl?.destroy(); treeBox.destroy(); tools.remove(); element.remove(); },
  };
}

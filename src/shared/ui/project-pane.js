import { el, NO_AUTOFILL, onDoubleClick, sameData, cloneData } from './dom.js';
import { uiSelect } from './ui-select.js';
import { createColumnTable } from './column-table.js';
import { createTableState, LOAD_DELAY_MS } from './loading-box.js';
import { assocSecureCell } from './secure-shield.js';
import { createSearchBox, searchDelayFor } from './search-box.js';
import { createTabFit } from './tab-fit.js';
import { setRefDrag } from './object-ref-drag.js';
import { LINK_ALLOWED, linkEffect } from './drag-effect.js';
import { createTopologyTree, isProductDrag, DEVICE_DRAG_TYPE, GA_DRAG_TYPE, COM_DRAG_TYPE, ASSOC_DRAG_TYPE, MULTI_DRAG_TYPE, isComDrag, isAssocDrag, isMultiDrag, DRAG_TYPE, ENTRY_DRAG_TYPE, isEntryDrag } from './topology-tree.js';
import { createContextMenu } from './context-menu.js';
import { createGaBusif } from './ga-busif.js';
import { createToolMenu } from './tool-menu.js';
import { t, tn, locale, uiLang } from './i18n.js';
import { DEVICE_ICON, deviceIconEl } from './device-icon.js';
import { N_, NP_ } from '../core/i18n.js';
import { LOADED_FLAGS } from '../core/project-info.js';
import { SECURE_SORT } from '../core/device-security.js';
import { singleLine } from '../core/format.js';
import { SEARCH_SPECS, SEARCH_COLUMNS, queryFilter, searchOptions, historyThemeFields } from './project-search-fields.js';
import { CATALOG_SEARCH } from './catalog-search-fields.js';
import { compileQuery } from '../core/search-query.js';
import { formatShortcut } from './keys.js';
import { multiSelectTip } from './key-chips.js';
import { setTip, refreshTip } from './tooltip.js';
import { gaTipContent } from './ga-tip.js';
import { wireTableKeys } from './table-keys.js';
import { createTableSelection } from './table-select.js';
import { centerRow, revealRowIfHidden } from './reveal-row.js';
import { navTokens, setNavTokens } from './nav-text.js';
import { bindLinkItemClick, linkOpenItems, runLinkOpen } from './link-item-click.js';
import { BUS_CURRENT_GUESS, busCurrentText } from '../core/bus-current.js';
import { viewStorage } from '../platform/view-storage.js';
import { createToolbarFit } from './toolbar-fit.js';

const SEGMENT_COLUMNS = [
  { key: 'name', title: N_('Name') },
  { key: 'description', title: N_('Beschreibung') },
  { key: 'medium', title: N_('Medientyp') },
  { key: 'domain', title: N_('Domänenadresse') },
];
export const LINE_COLUMNS = [
  { key: 'address', title: N_('Adresse') },
  { key: 'name', title: N_('Name') },
  { key: 'description', title: N_('Beschreibung') },
  { key: 'medium', title: N_('Medium') },
  { key: 'devices', title: N_('Geräte') },
];
const DEVICES_TAB = { key: 'devices', label: N_('Geräte'), icon: DEVICE_ICON, own: true };
export const SPACE_COLUMNS = [
  { key: 'name', title: N_('Name') },
  { key: 'description', title: N_('Beschreibung') },
  { key: 'number', title: N_('Nummer') },
];
export const SECURE_COLUMN = { key: 'secure', title: N_('Sicherheit'), hiddenForSaved: true, minWidth: 20 };
const GA_FIT_ROWS = 300;
const GA_SWAP_MAX = 40;
export const GA_COLUMNS = [
  { key: 'secure', title: N_('Sicherheit'), pinned: true, icon: 'shield' },
  { key: 'address', title: N_('Adresse') },
  { key: 'name', title: N_('Name') },
  { key: 'description', title: N_('Beschreibung') },
  { key: 'central', title: N_('Zentral') },
  { key: 'dpt', title: N_('Datentyp') },
  { key: 'length', title: N_('Länge') },
  { key: 'count', title: N_('Anzahl') },
  { key: 'last', title: N_('Letzter Wert') },
  { key: 'func', title: N_('Gebäudefunktion'), hidden: true },
  { key: 'part', title: N_('Gebäudeteil'), hidden: true },
];
export const ASSOC_COLUMNS = [
  SECURE_COLUMN,
  { key: 'object', title: N_('Objekt') },
  { key: 'device', title: N_('Gerät') },
  { key: 'send', title: N_('Senden') },
  { key: 'dpt', title: N_('Datentyp') },
  { key: 'c', title: N_('K') },
  { key: 'r', title: N_('L') },
  { key: 'w', title: N_('S') },
  { key: 't', title: N_('Ü') },
  { key: 'u', title: N_('A') },
  { key: 'product', title: N_('Produkt') },
  { key: 'app', title: N_('Applikation') },
  { key: 'size', title: N_('Länge') },
  { key: 'priority', title: N_('Priorität') },
  { key: 'gas', title: N_('Gruppenadresse') },
  { key: 'description', title: N_('Beschreibung') },
];
export function assocMenu(row) {
  if (row.bus) return [];
  return [
    { action: 'unlink', icon: 'link-variant-off', label: t('Trennen'), shortcut: 'delete' },
    { action: 'send', icon: 'send-outline', label: t('Sendend setzen'), disabled: row.send === 'S' },
    { action: 'copy', icon: 'content-copy', label: t('Kopieren'), shortcut: 'mod+c' },
    { action: 'cut', icon: 'content-cut', label: t('Ausschneiden'), shortcut: 'mod+x' },
  ];
}
const gaKey = (a) => String(a ?? '').split('/').map((x) => x.padStart(5, '0')).join('/');
export const PRODUCTS_PANEL = { value: 'products', text: N_('Globaler Katalog'), icon: 'book-open-page-variant-outline' };
export const ADVANCED_PANEL = { value: 'advanced', text: N_('Erweitert'), icon: 'toolbox-outline' };
export const PANELS = [
  { value: 'buildings', text: NP_('Ansicht', 'Gebäude'), icon: 'domain' },
  { value: 'topology', text: N_('Topologie'), icon: 'sitemap' },
  { value: 'groups', text: N_('Gruppenadressen'), icon: 'view-grid-outline' },
  { value: 'catalog', text: N_('Katalog'), icon: 'book-open-page-variant-outline' },
  ADVANCED_PANEL,
];
export const ENTRY_COLUMNS = [
  { key: 'secure', title: N_('Sicherheit'), pinned: true, icon: 'shield-lock' },
  { key: 'manufacturer', title: N_('Hersteller') },
  { key: 'name', title: N_('Name') },
  { key: 'order', title: N_('Bestellnummer') },
  { key: 'medium', title: N_('Medientyp') },
  { key: 'appName', title: N_('Applikation') },
  { key: 'version', title: N_('Version') },
  { key: 'used', title: N_('Verwendet von') },
  { key: 'global', title: N_('Im globalen Katalog') },
];
const FUNC_COLUMNS = SPACE_COLUMNS;
const ENTRIES_TAB = { key: 'entries', label: N_('Projektkatalog'), icon: 'package-variant-closed', own: true };
const GLOBAL_TAB = { key: 'global', label: N_('Globaler Katalog'), icon: 'book-open-page-variant-outline', own: true };

export const DEVICE_COLUMNS = [
  { key: 'secure', title: N_('Sicherheit'), pinned: true, icon: 'shield' },
  { key: 'address', title: N_('Adresse') },
  { key: 'room', title: N_('Raum') },
  { key: 'description', title: N_('Beschreibung') },
  { key: 'app', title: N_('Applikationsprogramm') },
  { key: 'loaded', title: LOADED_FLAGS.map((f) => f.short).join(' '), fixed: true, cls: 'status', minWidth: 114, minDrag: 114, grow: 0 },
  { key: 'manufacturer', title: N_('Hersteller') },
  { key: 'serial', title: N_('Seriennummer'), minWidth: 84, hiddenForSaved: true },
  { key: 'order', title: N_('Bestellnummer') },
  { key: 'product', title: N_('Produkt') },
  { key: 'name', title: N_('Name'), hidden: true },
  { key: 'modified', title: N_('Zuletzt geändert'), hidden: true, minWidth: 119 },
  { key: 'lastDownload', title: N_('Letzte Programmierung'), hidden: true, minWidth: 145 },
  { key: 'noDownload', title: N_('Kein Download'), hidden: true, minWidth: 99 },
  { key: 'reimport', title: N_('Neuimport notwendig'), hidden: true, minWidth: 141 },
  { key: 'busCurrent', title: N_('Busstrom'), hidden: true, minWidth: 119 },
];

const stampFormats = new Map();
const stampFormat = (loc) => {
  let f = stampFormats.get(loc);
  if (!f) {
    f = new Intl.DateTimeFormat(loc, { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' });
    stampFormats.set(loc, f);
  }
  return f;
};
const fmtStamp = (iso) => {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return stampFormat(locale()).format(d).replace(', ', ' ');
};
const stampSort = (iso) => { const t = iso ? Date.parse(iso) : NaN; return Number.isNaN(t) ? -1 : t; };
const loadedSort = (loaded) => {
  const on = LOADED_FLAGS.map((f) => !!loaded?.[f.key]);
  return on.filter(Boolean).length * 100 + on.reduce((sum, v, i) => sum + (v ? 2 ** (on.length - 1 - i) : 0), 0);
};
const NS = 'http://www.w3.org/2000/svg';
const CHECK_PIXELS = 'M10 4h1v1h-1z M9 5h3v1h-3z M3 6h1v1h-1z M8 6h3v1h-3z M2 7h3v1h-3z M7 7h3v1h-3z M3 8h6v1h-6z M4 9h4v1h-4z M5 10h2v1h-2z';
function loadedCell(loaded) {
  const box = el('span', 'status-icons');
  for (const f of LOADED_FLAGS) {
    const on = !!loaded?.[f.key];
    const cell = el('span', 'status-cell', { title: `${t(f.label)}: ${on ? t('geladen') : t('nicht geladen')}` });
    if (on) {
      const svg = document.createElementNS(NS, 'svg');
      svg.setAttribute('viewBox', '0 0 14 14');
      svg.setAttribute('aria-hidden', 'true');
      const disc = document.createElementNS(NS, 'circle');
      for (const [k, v] of Object.entries({ class: 'status-disc', cx: 7, cy: 7, r: 6.5 })) disc.setAttribute(k, v);
      const check = document.createElementNS(NS, 'path');
      for (const [k, v] of Object.entries({ class: 'status-check', d: CHECK_PIXELS })) check.setAttribute(k, v);
      svg.append(disc, check);
      cell.append(svg);
    } else cell.append(el('span', 'status-none'));
    box.append(cell);
  }
  return box;
}

const panelText = (x) => t(x.text);

const secureCell = (on) => el('span', `secure-icon mdi mdi-shield-lock${on ? '' : ' is-off'}`, { title: on ? 'KNX Secure' : t('kein KNX Secure') });
const deviceSecureCell = (state) => {
  if (state === 'on') return el('span', 'secure-icon is-device mdi mdi-shield', { title: t('Sichere Inbetriebnahme aktiviert'), 'aria-label': t('Sichere Inbetriebnahme aktiviert') });
  if (state === 'off') return el('span', 'secure-icon is-off is-inactive mdi mdi-shield-remove-outline', { title: t('Sichere Inbetriebnahme deaktiviert'), 'aria-label': t('Sichere Inbetriebnahme deaktiviert') });
  return '';
};
const tcols = (cols) => cols.map((c) => ({ ...c, title: c.fixed ? c.title : t(c.title) }));

const addrKey = (a, line) => (a ? a.split('.').map((x) => x.padStart(3, '0')).join('.')
  : line ? `${line.split('.').map((x) => x.padStart(3, '0')).join('.')}.-` : 'zzz');

export function createProjectPane(host, props) {
  const panelTitle = (x) => panelText(x);
  let p = { panel: 'buildings', panels: PANELS, mode: 'table', devices: [], entries: [], lines: [], spaces: [], funcs: [], trades: [], gas: [], assocs: [], centerTabs: [DEVICES_TAB], center: 'devices', ...props };
  let alive = true;
  let filter = '';
  let table = null;
  let gaTable = null;
  let gaSortRaw = null;
  let gaSortKey = null;
  let gaDptEdit = null;
  let assocTable = null;
  let entryTable = null;
  const assocMenuCtl = createContextMenu();
  const tableMenuCtl = createContextMenu();
  const ROW_OPEN = { segments: 'onSegmentOpen', gas: 'onGaOpen', lines: 'onLineOpen', spaces: 'onSpaceOpen', funcs: 'onFuncOpen', trades: 'onTradeOpen' };
  const RO_OPEN = { ...ROW_OPEN, devices: 'onDeviceOpen' };
  function openTableMenu(e, kind, id) {
    if (!p.tableMenu) return;
    let items = p.readonly && kind !== 'gas' ? [] : (p.tableMenu(kind, id) ?? []);
    const opener = id != null ? (p.readonly ? RO_OPEN : ROW_OPEN)[kind] : null;
    const entryRow = kind === 'entries' && id != null && !!p.onToGlobal;
    if (p.readonly && !(opener && p[opener]) && !items.length && !entryRow) return;
    e.preventDefault();
    if (!alive) return;
    const openRow = opener && p[opener] && !(kind === 'gas' && gaSel.ids().length > 1) ? () => p[opener](id) : null;
    if (openRow && !items.some((x) => x.action === 'open')) items = [{ action: 'open', icon: 'folder-open-outline', label: t('Öffnen'), shortcut: 'open', gesture: 'dblclick' }, ...(items.length ? [{ separator: true }] : []), ...items];
    else items = items.map((x) => (x.action === 'open' && !x.gesture && id != null ? { ...x, gesture: 'dblclick' } : x));
    if (kind === 'gas' && id != null && !p.readonly && p.onGaDpt && e.target.closest?.('td.c-dpt') && gaSel.ids().length <= 1) {
      items = [{ action: 'edit-dpt', icon: 'pencil', label: t('Datentyp bearbeiten'), gesture: 'dblclick' }, ...(items.length ? [{ separator: true }] : []), ...items];
    }
    const removeIds = () => { const marked = inRowOrder(entrySel, entryList, 'data-pid'); return marked.length > 1 && marked.includes(id) ? marked : [id]; };
    if (entryRow) {
      const why = p.editFrozen ? t('Das Projekt wird in einem anderen Fenster bearbeitet – hier nur lesen.') : removeIds().map((i) => p.entries.find((x) => x.id === i)?.removeReason).find(Boolean);
      const rows = removeIds().map((i) => p.entries.find((x) => x.id === i)).filter(Boolean);
      const fresh = rows.filter((x) => !x.inGlobal);
      items = [...items, ...(items.length ? [{ separator: true }] : []),
        { action: 'to-global', icon: 'book-arrow-right-outline', label: t('In den globalen Katalog übernehmen'), disabled: !fresh.length, title: !fresh.length ? (rows.length === 1 ? t('Der Eintrag liegt schon im globalen Katalog.') : t('Alle markierten Einträge liegen schon im globalen Katalog.')) : t('Die knxprod der markierten Einträge in den globalen Katalog übernehmen (vorhandene werden übersprungen)') },
        ...(p.readonly ? [] : [{ separator: true }, { action: 'remove-entry', icon: 'delete-outline', label: t('Entfernen'), shortcut: 'delete', disabled: !!why, title: why || t('Eintrag aus dem Projektkatalog entfernen') }])];
    }
    tableMenuCtl.open(items, e.clientX, e.clientY, (action) => {
      if (!alive) return;
      if (action === 'edit-dpt') { gaDptEdit = id; renderGas(); }
      else if (action === 'open' && openRow) openRow();
      else if (action === 'to-global') { const fresh = removeIds().filter((i) => !p.entries.find((x) => x.id === i)?.inGlobal); if (fresh.length) p.onToGlobal?.(fresh); }
      else if (action === 'remove-entry') { const ids = removeIds(); if (ids.length > 1 && p.onRemoveEntries) p.onRemoveEntries(ids); else p.onRemoveEntry?.(id); }
      else p.onTableMenu?.(kind, id, action);
    }, { target: e.target });
  }
  function wireRowMenu(tr, kind, id, select) {
    tr.addEventListener('contextmenu', (e) => {
      if (!p.tableMenu) return;
      if (alive && !tr.classList.contains('selected')) select();
      openTableMenu(e, kind, id);
    });
  }
  function menuKey(kind, id, action) {
    if (!alive || p.readonly) return false;
    const flat = (items) => items.flatMap((x) => (x.items ? flat(x.items) : [x]));
    if (!flat(p.tableMenu?.(kind, id) ?? []).some((x) => x.action === action && !x.disabled)) return false;
    p.onTableMenu?.(kind, id, action);
    return true;
  }

  const panelIcon = el('span', 'project-panel-icon mdi');
  const panelLabel = el('span', 'project-panel-text');
  const select = el('button', 'project-panel-select', { type: 'button', title: t('Panel wählen'), 'aria-label': t('Panel'), 'aria-haspopup': 'menu', 'aria-expanded': 'false' },
    panelIcon, panelLabel, el('span', 'project-panel-chevron mdi mdi-chevron-down'));
  const picker = createToolMenu();
  const panelKey = () => (p.panel === 'products' ? 'catalog' : p.panel);
  const openPicker = (focus) => picker.open({
    items: p.panels.map((x) => ({ kind: x.value, label: panelTitle(x), icon: x.icon })), anchor: select, owner: select, selected: panelKey(),
    minWidth: select.getBoundingClientRect().width, cls: 'tool-menu-panels', focus,
    onPick: (v) => { if (alive && v !== panelKey()) p.onPanel?.(v); },
  });
  select.addEventListener('click', () => { if (!alive) return; if (picker.isOpen(select)) picker.close(); else openPicker(false); });
  select.addEventListener('keydown', (e) => {
    if (!alive || picker.isOpen(select) || !['Enter', ' ', 'ArrowDown'].includes(e.key)) return;
    e.preventDefault();
    openPicker(true);
  });
  const head = el('header', 'project-panel-head', {}, select);
  const treeHost = el('div', 'project-panel-body');
  const tree = createTopologyTree(treeHost, p.tree ?? {});
  const btn = (icon, text, title) => el('button', 'tool-btn', { type: 'button', title }, el('span', `mdi mdi-${icon}`), el('span', 'tool-btn-text', { text }));
  const removeBtn = btn('delete-outline', t('Entfernen'), t('Entfernen'));
  const cleanupBtn = btn('broom', t('Aufräumen'), t('Alle Einträge entfernen, die kein Gerät verwendet'));
  const globalBtn = btn('book-arrow-right-outline', t('In den globalen Katalog übernehmen'), '');
  const allGlobalBtn = btn('book-multiple-outline', t('Alle in globalen Katalog übernehmen'), '');
  removeBtn.dataset.action = 'remove';
  cleanupBtn.dataset.action = 'cleanup';
  globalBtn.dataset.action = 'to-global';
  allGlobalBtn.dataset.action = 'all-to-global';
  removeBtn.addEventListener('click', () => {
    if (!p.entrySel) return;
    const marked = inRowOrder(entrySel, entryList, 'data-pid');
    if (marked.length > 1 && marked.includes(p.entrySel) && p.onRemoveEntries) p.onRemoveEntries(marked);
    else p.onRemoveEntry?.(p.entrySel);
  });
  cleanupBtn.addEventListener('click', () => p.onCleanup?.());
  globalBtn.addEventListener('click', () => { const ids = selectedEntries(); if (ids.length) p.onToGlobal?.(ids); });
  allGlobalBtn.addEventListener('click', () => p.onAllToGlobal?.());
  const searchBox = el('div', 'search-box', { ...(!p.readonly && { 'data-history': 'prjdevices' }) }, el('input', '', { ...(p.searchId && { id: p.searchId }), type: 'text', placeholder: t('Suchen'), spellcheck: 'false', ...NO_AUTOFILL }));
  const navText = el('span', 'project-nav-text nav-text');
  navText.addEventListener('click', () => { if (globalThis.getSelection?.()?.toString()) return; p.onNavClick?.(); });
  const catalogTools = el('div', 'project-catalog-tools', {}, navText, removeBtn, cleanupBtn, globalBtn, allGlobalBtn, searchBox);
  [removeBtn.dataset.fitPrio, cleanupBtn.dataset.fitPrio, globalBtn.dataset.fitPrio, allGlobalBtn.dataset.fitPrio] = ['3', '2', '1', '0'];
  const catalogFit = createToolbarFit(catalogTools, { wrap: true });
  const selectedEntries = () => entrySel.ids().filter((id) => p.entries.some((e) => e.id === id));
  const entryList = el('div', 'project-devices-list project-catalog-list');
  const entryEmpty = el('p', 'project-devices-empty');
  const catTreeSlot = el('div', 'project-panel-body project-cat-tree');
  const advMenu = el('div', 'project-panel-body project-adv-menu', { hidden: true });
  const advList = el('div', 'view-nav-list', { role: 'tablist', tabindex: '0', 'aria-orientation': 'vertical', 'aria-label': t('Erweitert') });
  advMenu.append(advList);
  const advSlot = el('div', 'project-pane-advanced', { hidden: true });
  const advBar = el('div', 'project-devices-bar project-adv-tabbar', { role: 'tablist', hidden: true });
  const advPick = (id) => { if (alive && id !== p.advPage) p.onAdvPage?.(id); };
  advList.addEventListener('keydown', (e) => {
    const items = p.advItems ?? [];
    const i = items.findIndex((x) => x.id === p.advPage);
    const next = { ArrowDown: i + 1, ArrowUp: i - 1, Home: 0, End: items.length - 1 }[e.key];
    if (next === undefined || !items.length) return;
    e.preventDefault();
    advPick(items[Math.max(0, Math.min(items.length - 1, next))].id);
  });
  const newExtMenu = () => el('div', 'project-panel-body project-adv-menu project-ext-menu', { hidden: true });
  const newExtSlot = () => el('div', 'project-pane-ext', { hidden: true });
  let extMenu = newExtMenu();
  let extSlot = newExtSlot();
  let extInst = null;
  function dropExt() {
    if (!extInst) return;
    const { inst } = extInst;
    extInst = null;
    inst?.destroy?.();
    extMenu.replaceChildren();
    extSlot.replaceChildren();
  }
  function takeExt() {
    if (!alive || !extInst) return null;
    const rolled = [extMenu, extSlot].flatMap((r) => [r, ...r.querySelectorAll('*')]).filter((e) => e.scrollTop || e.scrollLeft).map((e) => [e, e.scrollTop, e.scrollLeft]);
    const out = { inst: extInst, menu: extMenu, main: extSlot, rolled, p: { panel: p.panel, ext: p.ext, extProps: p.extProps } };
    extInst = null;
    extMenu = newExtMenu(); out.menu.replaceWith(extMenu);
    extSlot = newExtSlot(); out.main.replaceWith(extSlot);
    p = { ...p, ext: null };
    return out;
  }
  function putExt(x) {
    if (!alive || !x) return () => {};
    dropExt();
    extMenu.replaceWith(x.menu); extMenu = x.menu;
    extSlot.replaceWith(x.main); extSlot = x.main;
    extInst = x.inst;
    p = { ...p, ...x.p };
    return () => { for (const [e, top, left] of x.rolled) { e.scrollTop = top; e.scrollLeft = left; } };
  }
  function renderExt() {
    const v = p.ext && p.ext.value === p.panel ? p.ext : null;
    if (extInst && extInst.value !== v?.value) dropExt();
    if (!v) return;
    if (!extInst) extInst = { value: v.value, project: p.extProps?.project ?? null, inst: v.mount({ menu: extMenu, main: extSlot, ...p.extProps }) };
    else { extInst.project = p.extProps?.project ?? null; extInst.inst?.update?.({ ...p.extProps }); }
  }
  const projTreeEl = el('div', 'cat-tree', { role: 'tree' });
  const projTreeSlot = el('div', 'project-panel-body project-cat-tree', { hidden: '' }, el('div', 'project-cat-tree-body', {}, projTreeEl));
  let projTree = null;
  let projTreeAc = null;
  let projNodeShown = null;
  const catKey = (path) => (path ? `all/${path}` : 'all');
  function ensureProjTree() {
    if (!projTree && p.createCatalogTree) {
      projTreeAc = new AbortController();
      projTree = p.createCatalogTree(projTreeEl, { paths: () => p.catPaths ?? [], makerIds: () => p.catMakerIds, signal: projTreeAc.signal,
        idPrefix: `project-cat-tree-${p.tableScope?.includes('is-lower') ? 'lower' : 'upper'}`,
        onPick: (key) => { projNodeShown = key; p.onCatNode?.(key === 'all' ? null : key.slice('all/'.length)); } });
    }
    return projTree;
  }
  function renderProjTree() {
    if (!ensureProjTree()) return;
    const want = catKey(p.catNode);
    if (want !== projNodeShown) projNodeShown = projTree.adopt({ node: want });
    projTree.render();
  }
  const panel = el('aside', 'project-panel', {}, head, treeHost, catTreeSlot, projTreeSlot, advMenu, extMenu);

  const tabsHost = el('span', 'project-devices-tabs');
  const bar = el('nav', 'project-devices-bar', { role: 'tablist' }, tabsHost, el('span', 'spacer'));
  const tabFit = createTabFit(bar);
  const SEARCH_THEME = { gas: 'adressen', assocs: 'adressen', lines: 'projekt', devices: 'projekt', spaces: 'projekt', entries: 'kataloge' };
  const themeOf = (kind) => SEARCH_THEME[kind] ?? 'projekt';
  const themeFieldsOf = (kind) => historyThemeFields(themeOf(kind), themeOf(kind) === 'kataloge' ? CATALOG_SEARCH.products.fields : []);
  const hasSearch = () => !!activeKind() || (p.panel !== 'products' && p.panel !== 'advanced' && p.panel !== 'catalog' && p.center === 'busif');
  const activeKind = () => (p.panel === 'products' || p.panel === 'advanced' ? null : p.panel === 'catalog' ? 'entries' : SEARCH_SPECS[p.center] ? p.center : null);
  const filters = new Map();
  const filterOf = (kind) => {
    const hit = filters.get(kind);
    if (hit && hit.text === filter && hit.style === p.gaStyle) return hit.fn;
    const q = compileQuery(filter, SEARCH_SPECS[kind].fields, searchOptions(kind, p.gaStyle));
    const fn = queryFilter(kind, q);
    filters.set(kind, { text: filter, style: p.gaStyle, fn, q });
    return fn;
  };
  const searchOf = (kind) => {
    const fn = filterOf(kind);
    const q = fn ? filters.get(kind).q : null;
    return q && !q.empty ? { query: q, fields: SEARCH_COLUMNS[kind] } : null;
  };
  const filtered = (kind, items) => { const fn = filterOf(kind); return fn ? items.filter(fn) : items; };
  const built = new Map();
  const storeRaw = (k) => { try { return viewStorage().getItem(k); } catch { return null; } };
  const inputKey = (storeKey, ...more) => JSON.stringify([uiLang(), storeRaw(storeKey), !!p.readonly, p.tableScope ?? null, !!p.dragRef, ...more]);
  const stands = (kind, tbl, rows, key) => { const b = built.get(kind); return !!(tbl && tbl.measured && b && b.key === key && sameData(b.rows, rows)); };
  const remember = (kind, rows, key) => built.set(kind, { rows: cloneData(rows), key });
  const shownRows = () => {
    const v = p[p.panel === 'catalog' ? 'entries' : p.center];
    if (Array.isArray(v)) return v.length;
    return Math.max(...[p.devices, p.gas, p.assocs, p.entries, p.spaces, p.funcs, p.trades, p.lines].map((x) => x?.length ?? 0));
  };
  const search = createSearchBox(searchBox, {
    history: !p.readonly,
    theme: themeOf(activeKind()),
    themeFields: themeFieldsOf(activeKind()),
    themeWide: activeKind() === 'entries',
    delay: () => searchDelayFor(shownRows()),
    onChange: (v, query) => {
      filter = v;
      const kind = activeKind();
      if (query && kind) filters.set(kind, { text: v, style: p.gaStyle, fn: queryFilter(kind, query), q: query });
      renderTable(); renderSimples(); renderGas(); renderAssocs(); renderBusif(); renderEntries();
    },
  });
  let searchSig = null;
  const syncSearch = () => {
    const kind = activeKind();
    const sig = `${kind ?? ''}|${p.gaStyle ?? ''}`;
    if (sig === searchSig) return;
    searchSig = sig;
    if (!kind) { search.update({ theme: themeOf(kind), themeFields: themeFieldsOf(kind), themeWide: false, fields: [], gaStyle: p.gaStyle }); return; }
    const o = searchOptions(kind, p.gaStyle);
    search.update({ theme: themeOf(kind), themeFields: themeFieldsOf(kind), themeWide: kind === 'entries', fields: SEARCH_SPECS[kind].fields, gaStyle: p.gaStyle, builder: o.named, named: o.named });
  };
  const list = el('div', 'project-devices-list');
  const lineList = el('div', 'project-devices-list project-lines-list');
  const lineEmpty = el('p', 'project-devices-empty');
  const segList = el('div', 'project-devices-list project-segments-list');
  const segEmpty = el('p', 'project-devices-empty');
  const spaceList = el('div', 'project-devices-list project-spaces-list');
  const spaceEmpty = el('p', 'project-devices-empty');
  const emptyNote = el('p', 'project-devices-empty');
  const funcList = el('div', 'project-devices-list project-funcs-list');
  const funcEmpty = el('p', 'project-devices-empty');
  const tradeList = el('div', 'project-devices-list project-trades-list');
  const tradeEmpty = el('p', 'project-devices-empty');
  const gaList = el('div', 'project-devices-list project-gas-list');
  const gaEmpty = el('p', 'project-devices-empty');
  const assocList = el('div', 'project-devices-list project-assocs-list');
  const assocEmpty = createTableState({ delay: LOAD_DELAY_MS });
  const busifList = el('div', 'project-devices-list project-busif-list');
  let busifView = null;
  function dropTarget(target, onDrop, accept = () => true, mark = () => true) {
    target.addEventListener('dragover', (e) => { if (p.readonly || !isProductDrag(e.dataTransfer) || !accept(e.dataTransfer)) return; e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; target.classList.toggle('is-drop-target', mark()); });
    target.addEventListener('dragleave', (e) => { if (!target.contains(e.relatedTarget)) target.classList.remove('is-drop-target'); });
    target.addEventListener('drop', (e) => {
      target.classList.remove('is-drop-target');
      if (p.readonly || !isProductDrag(e.dataTransfer) || !accept(e.dataTransfer)) return;
      e.preventDefault();
      if (alive) onDrop(e.dataTransfer);
    });
  }
  dropTarget(list, (dt) => p.onTableDrop?.(dt), undefined, () => !(p.devicesDrop === 'folder' && p.panel !== 'buildings'));
  dropTarget(entryList, (dt) => p.onCatalogDrop?.(dt), (dt) => !isEntryDrag(dt));
  for (const [area, kind] of [[list, 'devices'], [lineList, 'lines'], [spaceList, 'spaces'], [funcList, 'funcs'], [tradeList, 'trades'], [gaList, 'gas'], [entryList, 'entries']]) {
    area.addEventListener('contextmenu', (e) => { if (!e.defaultPrevented && !e.target.closest?.('thead, tbody tr')) openTableMenu(e, kind, null); });
  }
  const ro = () => p.readonly;
  const keyList = (listEl, attr, kind, open) => wireTableKeys(listEl, {
    rowSel: `tbody tr[${attr}]`, readonly: ro,
    onOpen: (tr) => (alive && open ? (open(tr.getAttribute(attr)), true) : false),
    onRename: (tr) => menuKey(kind, tr.getAttribute(attr), 'rename'),
    onDelete: (tr) => menuKey(kind, tr.getAttribute(attr), 'remove'),
  });
  const keyWires = [
    keyList(segList, 'data-segment', 'segments', (id) => p.onSegmentOpen?.(id)),
    keyList(lineList, 'data-line', 'lines', (id) => p.onLineOpen?.(id)),
    keyList(spaceList, 'data-space', 'spaces', (id) => p.onSpaceOpen?.(id)),
    keyList(funcList, 'data-func', 'funcs', (id) => p.onFuncOpen?.(id)),
    keyList(tradeList, 'data-trade', 'trades', (id) => p.onTradeOpen?.(id)),
  ];
  let syncing = false;
  const makeSel = (box, { attr, selKey, notify, kind, plain, onChanged, onOpen, onContext, keyHandlers, order }) => createTableSelection(box, {
    attr, order, multi: !plain, onOpen, keyHandlers: { readonly: ro, ...keyHandlers },
    onChange: ({ active, source }) => {
      if (!alive || syncing) return;
      const was = p[selKey];
      p[selKey] = active;
      onChanged?.();
      if (source === 'click' || was !== active) p[notify]?.(active);
    },
    onContextMenu: (id, e) => { if (!alive) return; if (onContext) onContext(id, e); else if (kind) openTableMenu(e, kind, id); },
  });
  const gaOrder = () => (gaTable ? gaTable.displayItems().map((d) => String(d.id)) : [...gaList.querySelectorAll('tbody tr[data-ga]')].map((r) => r.dataset.ga));
  const shownGa = (ids) => { const vis = new Set(gaOrder()); return ids.filter((x) => vis.has(x)); };
  const gaInOrder = () => { const on = new Set(gaSel.ids()); return gaOrder().filter((x) => on.has(x)); };
  const inRowOrder = (inst, box, attr) => { const on = new Set(inst.ids()); return [...box.querySelectorAll(`tbody tr[${attr}]`)].map((r) => r.getAttribute(attr)).filter((x) => on.has(x)); };
  const markedIn = (inst, box, attr, id) => { const ids = inRowOrder(inst, box, attr); return ids.includes(id) ? ids : [id]; };
  let gaMarksSent = '';
  function reportGaMarks() {
    if (!alive) return;
    const ids = gaInOrder();
    const s = ids.join('\n');
    if (s === gaMarksSent) return;
    gaMarksSent = s;
    p.onGaMarks?.(ids);
  }
  const gaSel = makeSel(gaList, {
    attr: 'data-ga', selKey: 'gaSel', notify: 'onGaSelect', onChanged: reportGaMarks, kind: 'gas', plain: p.readonly,
    order: gaOrder,
    onOpen: (id, e) => { if (!alive) return; if (!p.readonly && p.onGaDpt && e.target.closest?.('td.c-dpt')) { gaDptEdit = id; renderGas(); } else p.onGaOpen?.(id); },
    keyHandlers: {
      virtual: () => gaTable?.virt ?? null,
      onOpen: (tr) => (alive ? (p.onGaOpen?.(tr.dataset.ga), true) : false),
      onRename: (tr) => menuKey('gas', tr.dataset.ga, 'rename'),
      onDelete: (tr) => {
        const id = tr.dataset.ga;
        const marked = gaInOrder();
        if (alive && marked.length > 1 && marked.includes(id) && p.onGasDelete && (p.tableMenu?.('gas', id) ?? []).some((x) => x.action === 'remove' && !x.disabled)) { p.onGasDelete(marked); return true; }
        return menuKey('gas', id, 'remove');
      },
    },
  });
  const devSel = makeSel(list, {
    attr: 'data-dev', selKey: 'deviceSel', notify: 'onDeviceSelect', kind: 'devices',
    onOpen: (id) => { if (alive) p.onDeviceOpen?.(id); },
    keyHandlers: {
      onOpen: (tr) => (alive ? (p.onDeviceOpen?.(tr.dataset.dev), true) : false),
      onRename: (tr) => menuKey('devices', tr.dataset.dev, 'rename'),
      onProgram: (tr, action) => menuKey('devices', tr.dataset.dev, action),
      onDelete: (tr) => {
        if (!alive) return false;
        const id = tr.dataset.dev;
        const ids = markedIn(devSel, list, 'data-dev', id);
        const fn = ids.length > 1 ? p.onDevicesDelete : p.onDeviceDelete;
        if (!fn) return false;
        if (ids.length > 1) fn(ids); else fn(id);
        return true;
      },
    },
  });
  const entrySel = makeSel(entryList, {
    attr: 'data-pid', selKey: 'entrySel', notify: 'onEntrySelect', kind: 'entries', onChanged: () => syncTools(),
    keyHandlers: {
      onDelete: (tr) => {
        if (!alive) return false;
        const id = tr.dataset.pid;
        const marked = inRowOrder(entrySel, entryList, 'data-pid');
        if (marked.length > 1 && marked.includes(id) && p.onRemoveEntries) { p.onRemoveEntries(marked); return true; }
        if (!p.onRemoveEntry) return false;
        p.onRemoveEntry(id);
        return true;
      },
    },
  });
  const assocRowOf = (key) => p.assocs.find((a) => a.key === key);
  let assocMarksSent = '';
  const assocMarked = () => { const vis = new Set(filtered('assocs', p.assocs).map((a) => a.key)); return assocSel.ids().filter((k) => vis.has(k)); };
  function reportAssocMarks() {
    if (!alive) return;
    const ids = assocMarked();
    const s = ids.join('\n');
    if (s === assocMarksSent) return;
    assocMarksSent = s;
    p.onAssocMarks?.(ids);
  }
  const runAssocAction = (action, d) => {
    if (action === 'unlink') p.onAssocUnlink?.(d);
    else if (action === 'send') p.onAssocSend?.(d);
    else if (action === 'copy') p.onAssocCopy?.(d);
    else if (action === 'cut') p.onAssocCut?.(d);
  };
  const unlinkableMarked = () => assocMarked().some((k) => { const r = assocRowOf(k); return r && !r.bus && r.com; });
  const assocSel = makeSel(assocList, {
    attr: 'data-assoc', selKey: 'assocSel', notify: 'onAssocSel', onChanged: reportAssocMarks,
    onOpen: (id) => { const d = assocRowOf(id); if (alive && d) p.onAssocOpen?.(d.dev); },
    onContext: (id, e) => {
      const d = assocRowOf(id);
      if (!d) return;
      const canOpen = d.dev && p.onAssocOpen;
      if (p.readonly && !canOpen) return;
      e.preventDefault();
      const open = canOpen ? [{ action: 'open', icon: 'folder-open-outline', label: t('Öffnen'), shortcut: 'open', gesture: 'dblclick' }, ...(p.readonly ? [] : [{ separator: true }])] : [];
      const own = d.bus ? (unlinkableMarked() ? assocMenu({ send: '' }).filter((i) => i.action === 'unlink') : []) : assocMenu(d);
      assocMenuCtl.open([...open, ...(p.readonly ? [] : own)], e.clientX, e.clientY, (action) => {
        if (action === 'open') p.onAssocOpen?.(d.dev);
        else runAssocAction(action, d);
      });
    },
    keyHandlers: {
      onOpen: (tr) => { const d = assocRowOf(tr.dataset.assoc); return alive && d ? (p.onAssocOpen?.(d.dev), true) : false; },
      onDelete: (tr) => {
        const d = assocRowOf(tr.dataset.assoc);
        if (!alive || !d || (d.bus && !unlinkableMarked()) || !p.onAssocUnlink || !tr.classList.contains('selected')) return false;
        p.onAssocUnlink(d);
        return true;
      },
    },
  });
  const syncSel = (inst, sel, ids) => {
    syncing = true;
    try {
      inst.update({ multi: !(inst === gaSel && p.readonly) });
      inst.prune(ids);
      if ((inst.active() ?? null) !== (sel ?? null)) { if (sel == null) inst.clear(); else inst.only(sel); }
    } finally { syncing = false; }
  };
  const devicesView = el('div', 'project-devices', {}, catalogTools, list, lineList, segList, spaceList, funcList, tradeList, gaList, assocList, busifList, entryList);
  const deviceSlot = el('div', 'project-device-slot');
  const catalogSlot = el('div', 'project-pane-catalog');
  const center = el('div', 'project-center', {}, bar, devicesView, deviceSlot, catalogSlot, advBar, advSlot, extSlot);
  const root = el('div', 'project-pane', {}, panel, center);
  const inDevice = (e) => deviceSlot.contains(e.target);
  const regionOf = (e) => (panel.contains(e.target) ? 'tree' : center.contains(e.target) ? 'center' : null);
  root.addEventListener('pointerdown', (e) => { if (alive) p.onFocus?.(inDevice(e), regionOf(e)); }, { capture: true });
  root.addEventListener('focusin', (e) => { if (alive) p.onFocus?.(inDevice(e), regionOf(e)); }, { capture: true });
  host.append(root);

  const unseen = (host) => devicesView.hidden || host.hidden;
  function renderTabs() {
    const counts = { devices: p.devices.length, lines: p.lines.length, ...p.tabCounts, spaces: p.spaces.length, funcs: p.funcs.length, trades: p.trades.length, gas: p.gas.length, assocs: p.assocsLoading || (p.assocsFailed && !p.assocs.length) ? undefined : p.assocs.length, busif: (p.busif ?? []).length };
    tabsHost.replaceChildren(...tabs().map((tab) => {
      const name = tab.own ? t(tab.label) : tab.label;
      const b = el('button', tab.key === (p.panel === 'products' ? 'global' : p.center) ? 'active' : '', { role: 'tab', type: 'button', 'data-center': tab.key, title: name },
        el('span', `mdi mdi-${tab.icon}`), el('span', '', { text: name }), counts[tab.key] === undefined && tab.key === 'assocs' ? el('span', 'tab-badge is-pending', { text: '0', 'aria-hidden': 'true' }) : el('span', 'tab-badge', { text: String(counts[tab.key] ?? '') }));
      b.addEventListener('click', () => {
        if (!alive) return;
        if (p.panel === 'catalog' || p.panel === 'products') { const to = tab.key === 'global' ? 'products' : 'catalog'; if (to !== p.panel) p.onPanel?.(to); return; }
        if (tab.key !== p.center) p.onCenterTab?.(tab.key);
      });
      return b;
    }));
  }

  const simple = {};
  const namedSpec = (kind, k) => ({
    shown: () => p.centerTabs.some((x) => x.key === kind), list: k.list, empty: k.empty, items: () => p[kind] ?? [], filter: 'funcs', fitCells: true,
    storeKey: k.storeKey, cls: k.cls, columns: FUNC_COLUMNS, defaultSort: { key: 'name', dir: 1 },
    value: (d, key) => (d[key] ?? '').toLocaleLowerCase('de'),
    id: 'id', attr: k.attr, sel: k.sel, onSelect: k.onSelect, onOpen: k.onOpen, menu: kind,
    lead: (d) => el('span', `mdi mdi-${d.icon ?? k.icon} ${d.iconCls ?? ''}`.trim()),
    emptyText: (items) => (items.length ? t(k.noHit) : p.readonly || !p[k.addText] ? t(k.none) : t(k.noneAdd, { add: p[k.addText] })),
  });
  const SIMPLE = {
    lines: {
      shown: () => p.centerTabs.some((x) => x.key === 'lines' || x.key === 'areas'), list: lineList, empty: lineEmpty, items: () => p.lines, filter: 'lines',
      storeKey: 'openknx.cols.prjlines', cls: 'project-lines-table', columns: LINE_COLUMNS, defaultSort: { key: 'address', dir: 1 },
      value: (d, k) => (k === 'address' ? addrKey(d.address) : k === 'devices' ? d.devices : d[k] ?? ''),
      id: 'key', attr: 'data-line', sel: 'lineSel', onSelect: 'onLineSelect', onOpen: 'onLineOpen', menu: 'lines',
      lead: (d) => el('span', `mdi mdi-${d.icon ?? 'lan'} ${d.iconCls ?? 'is-tp'}`),
      emptyText: () => {
        const areas = p.center === 'areas' || p.centerTabs.find((x) => x.key === 'lines')?.label === t('Bereiche');
        return p.lines.length ? (areas ? t('Kein Eintrag passt zur Suche.') : t('Keine Linie passt zur Suche.'))
          : p.readonly ? (areas ? t('Keine Bereiche.') : t('Keine Linien.')) : areas ? t('Keine Bereiche – „Bereiche hinzufügen“ im Kontextmenü (Rechtsklick) legt einen an.') : t('Keine Linien – „Linien hinzufügen“ im Kontextmenü (Rechtsklick) legt eine an.');
      },
    },
    segments: {
      shown: () => p.centerTabs.some((x) => x.key === 'segments'), list: segList, empty: segEmpty, items: () => p.segments ?? [], filter: 'segments',
      storeKey: 'openknx.cols.prjsegments', cls: 'project-segments-table', columns: SEGMENT_COLUMNS, defaultSort: { key: 'domain', dir: 1 },
      value: (d, k) => d[k] ?? '',
      id: 'key', attr: 'data-segment', onOpen: 'onSegmentOpen', menu: 'segments',
      lead: (d) => el('span', `mdi mdi-${d.icon ?? 'lan-connect'} ${d.iconCls ?? 'is-tp'}`),
      emptyText: () => ((p.segments ?? []).length ? t('Kein Segment passt zur Suche.') : t('Keine Segmente.')),
    },
    spaces: {
      shown: () => p.centerTabs.some((x) => x.key === 'spaces'), list: spaceList, empty: spaceEmpty, items: () => p.spaces, filter: 'spaces', fitCells: true,
      storeKey: 'openknx.cols.prjspaces', cls: 'project-spaces-table', columns: SPACE_COLUMNS, defaultSort: { key: 'name', dir: 1 },
      value: (d, k) => (d[k] ?? '').toLocaleLowerCase('de'),
      id: 'id', attr: 'data-space', sel: 'spaceSel', onSelect: 'onSpaceSelect', onOpen: 'onSpaceOpen', menu: 'spaces', ref: 'space',
      lead: (d) => el('span', `mdi mdi-${d.icon ?? 'door'} ${d.iconCls ?? ''}`),
      emptyText: () => (p.spaces.length ? t('Kein Gebäudeteil passt zur Suche.') : p.readonly || !p.spacesAddText ? t('Keine Gebäudeteile.') : t('Keine Gebäudeteile – „{add}“ im Kontextmenü (Rechtsklick) legt welche an.', { add: p.spacesAddText })),
    },
    funcs: namedSpec('funcs', { list: funcList, empty: funcEmpty, attr: 'data-func', sel: 'funcSel', onSelect: 'onFuncSelect', onOpen: 'onFuncOpen', addText: 'funcsAddText', storeKey: 'openknx.cols.prjfuncs',
      cls: 'project-funcs-table', icon: 'square-root', none: N_('Keine Funktionen.'), noneAdd: N_('Keine Funktionen – „{add}“ im Kontextmenü (Rechtsklick) legt welche an.'), noHit: N_('Keine Funktion passt zur Suche.') }),
    trades: namedSpec('trades', { list: tradeList, empty: tradeEmpty, attr: 'data-trade', sel: 'tradeSel', onSelect: 'onTradeSelect', onOpen: 'onTradeOpen', addText: 'tradesAddText', storeKey: 'openknx.cols.prjtrades',
      cls: 'project-trades-table', icon: 'tools', none: N_('Keine Gewerke.'), noneAdd: N_('Keine Gewerke – „{add}“ im Kontextmenü (Rechtsklick) legt welche an.'), noHit: N_('Kein Gewerk passt zur Suche.') }),
  };
  function renderSimple(kind) {
    const s = SIMPLE[kind];
    if (!s.shown()) { simple[kind]?.destroy(); simple[kind] = null; s.list.replaceChildren(); return; }
    if (unseen(s.list)) return;
    const items = s.items();
    const rows = filtered(s.filter, items);
    const tprops = {
      scope: p.tableScope, storeKey: s.storeKey, cls: `data-table project-devices-table ${s.cls}`, columns: tcols(s.columns), items: rows, lead: true, ...(s.fitCells && { fitCells: true }),
      value: s.value,
      search: searchOf(s.filter),
      defaultSort: s.defaultSort,
      onChange: () => renderSimple(kind),
      row: (d) => {
        const id = d[s.id];
        const tr = el('tr', s.sel && id === p[s.sel] ? 'selected' : '', { [s.attr]: id, tabindex: '-1' });
        tr.addEventListener('click', () => {
          if (s.sel) p[s.sel] = id;
          for (const x of s.list.querySelectorAll(`tr[${s.attr}]`)) x.classList.toggle('selected', x === tr);
          if (s.sel) p[s.onSelect]?.(id);
        });
        onDoubleClick(tr, () => p[s.onOpen]?.(id));
        if (s.menu) wireRowMenu(tr, s.menu, id, () => tr.click());
        if (s.ref) wireRef(tr, s.ref, id);
        const cells = {};
        for (const c of s.columns) cells[c.key] = String(d[c.key] ?? '');
        return { tr, cells, lead: s.lead(d) };
      },
    };
    if (simple[kind]) simple[kind].update(tprops); else simple[kind] = createColumnTable(s.list, tprops);
    s.empty.textContent = s.emptyText(items);
    s.empty.hidden = rows.length > 0;
    s.list.append(s.empty);
  }
  const renderSimples = () => { for (const kind of Object.keys(SIMPLE)) renderSimple(kind); };

  function wireRef(tr, kind, id) {
    if (!p.dragRef) return;
    tr.draggable = true;
    tr.addEventListener('dragstart', (e) => {
      const ref = p.dragRef(kind, id);
      if (!ref) { if (!e.dataTransfer.types.length) e.preventDefault(); return; }
      setRefDrag(e.dataTransfer, ref);
    });
  }

  const shown = (box, attr, ids) => { const vis = new Set([...box.querySelectorAll(`tbody tr[${attr}]`)].map((r) => r.getAttribute(attr))); return ids.filter((x) => vis.has(x)); };

  function markGaTargets(ids) {
    const want = new Set(ids ?? []);
    for (const r of gaList.querySelectorAll('tbody tr[data-ga]')) {
      if (want.has(r.dataset.ga)) r.classList.add('is-map-target', 'is-link-target');
      else if (r.classList.contains('is-map-target')) r.classList.remove('is-map-target', 'is-link-target');
    }
  }

  function wireGaLinks(tr, d) {
    const marked = () => shownGa(gaSel.ids());
    const modified = (e) => e.ctrlKey || e.shiftKey || e.metaKey || (e.altKey && !marked().length);
    tr.draggable = true;
    tr.addEventListener('dragstart', (e) => {
      const ids = shownGa(gaSel.dragIds(d.id));
      if (p.linkDrag) p.linkDrag.start(e, { type: GA_DRAG_TYPE, data: JSON.stringify(ids), icon: d.icon ?? 'view-grid-outline', iconCls: d.iconCls ?? 'is-ga' });
      else { e.dataTransfer.setData(GA_DRAG_TYPE, JSON.stringify(ids)); e.dataTransfer.effectAllowed = LINK_ALLOWED; }
      if (ids.length >= 2 && p.onGaMapDrop) e.dataTransfer.setData(MULTI_DRAG_TYPE, JSON.stringify({ title: p.gaTitle ?? '', head: p.gaHead }));
    });
    tr.addEventListener('dragover', (e) => {
      if (!isComDrag(e.dataTransfer)) return;
      const marks = !e.altKey && p.onGaMapDrop && isMultiDrag(e.dataTransfer) ? gaInOrder() : [];
      const toDialog = marks.length >= 2 && marks.includes(d.id);
      const ok = p.linkDrag ? p.linkDrag.accept(e, { selected: marked().length > 0, map: toDialog }) : !modified(e) && (e.preventDefault(), (e.dataTransfer.dropEffect = linkEffect()), true);
      markGaTargets(ok && toDialog ? marks : null);
      tr.classList.toggle('is-link-target', !!ok);
    });
    tr.addEventListener('dragleave', (e) => { if (!tr.contains(e.relatedTarget)) { tr.classList.remove('is-link-target'); if (!gaList.contains(e.relatedTarget)) markGaTargets(null); } });
    tr.addEventListener('drop', (e) => {
      tr.classList.remove('is-link-target');
      markGaTargets(null);
      if (!isComDrag(e.dataTransfer) || modified(e)) return;
      e.preventDefault();
      if (!alive) return;
      const marks = gaInOrder();
      if (!e.altKey && isMultiDrag(e.dataTransfer) && p.onGaMapDrop && marks.length >= 2 && marks.includes(d.id)) { p.onGaMapDrop(marks, e.dataTransfer); return; }
      p.onGaDrop?.(e.altKey ? marked() : d.id, e.dataTransfer, e.altKey ? undefined : { all: gaOrder });
    });
  }
  const mapFree = (e) => !p.readonly && !!p.onGaMapDrop && isComDrag(e.dataTransfer) && !isAssocDrag(e.dataTransfer) && isMultiDrag(e.dataTransfer) && !e.target.closest?.('tbody tr[data-ga], thead');
  gaList.addEventListener('dragover', (e) => {
    if (e.target.closest?.('thead') && isComDrag(e.dataTransfer)) { e.dataTransfer.dropEffect = 'none'; gaList.classList.remove('is-link-target'); e.stopPropagation(); return; }
    const ok = mapFree(e) && (p.linkDrag ? p.linkDrag.accept(e, { map: true }) : (e.preventDefault(), (e.dataTransfer.dropEffect = linkEffect()), true));
    gaList.classList.toggle('is-link-target', !!ok);
  }, true);
  gaList.addEventListener('dragleave', (e) => { if (!gaList.contains(e.relatedTarget)) gaList.classList.remove('is-link-target'); }, true);
  gaList.addEventListener('drop', (e) => {
    gaList.classList.remove('is-link-target');
    if (!mapFree(e) || e.ctrlKey || e.shiftKey || e.metaKey || e.altKey) return;
    e.preventDefault();
    if (alive) p.onGaMapDrop(gaOrder(), e.dataTransfer);
  }, true);

  function gaDptSelect(d) {
    const sel = uiSelect('cell-select', { 'aria-label': t('Datentyp') },
      (p.gaDptOptions?.(d.id) ?? []).map((o) => ({ value: o.value, label: o.label, selected: o.value === (d.dptId ?? '') })));
    const done = (commit) => {
      if (gaDptEdit !== d.id) return;
      gaDptEdit = null;
      if (commit && sel.value !== (d.dptId ?? '')) p.onGaDpt?.(d.id, sel.value);
      else renderGas();
    };
    sel.addEventListener('change', () => done(true));
    sel.addEventListener('blur', () => { if (sel.isOpen()) return; if (sel.isConnected) done(false); else if (gaDptEdit === d.id) gaDptEdit = null; });
    sel.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.stopPropagation(); done(false); } });
    for (const ev of ['click', 'dblclick']) sel.addEventListener(ev, (e) => e.stopPropagation());
    queueMicrotask(() => { if (sel.isConnected) sel.focus(); });
    return sel;
  }

  function gaCountCell(d) {
    const sp = el('span', 'ga-count', { text: String(d.count) });
    const redraw = () => refreshTip(sp);
    sp.addEventListener('pointerenter', () => p.gaTip.assocs(d.id, { onLoad: redraw, retry: true }));
    setTip(sp, () => gaTipContent({ text: d.address, name: d.name, dpt: p.gaTip.dpt(d.id), res: p.gaTip.assocs(d.id, { onLoad: redraw }) }), { delay: 0, at: 'element' });
    return sp;
  }

  function gaLastCell(d) {
    const sp = el('span', 'ga-last', { text: singleLine(d.last) });
    setTip(sp, () => { const when = p.gaLastTip(d.id); return when ? `${sp.textContent}\n${when}` : null; });
    return sp;
  }

  function renderGas() {
    if (!p.centerTabs.some((x) => x.key === 'gas')) { gaTable?.destroy(); gaTable = null; built.delete('gas'); gaList.replaceChildren(); return; }
    if (unseen(gaList)) return;
    syncSel(gaSel, p.gaSel, p.gas.map((g) => g.id));
    const rows = filtered('gas', p.gas);
    const key = inputKey('openknx.cols.prjgas', filter, gaDptEdit, !!p.onGaDpt, !!p.gaDptOptions, !!p.linkDrag);
    const same = stands('gas', gaTable, rows, key);
    const swapped = !same && swapGaRows(rows, key);
    const tprops = same || swapped ? null : {
      scope: p.tableScope, storeKey: 'openknx.cols.prjgas', cls: 'data-table project-devices-table project-gas-table', columns: tcols(GA_COLUMNS), items: rows, lead: true, fitCells: true, virtual: true, search: searchOf('gas'),
      value: (d, k) => (k === 'address' ? gaKey(d.address) : k === 'secure' ? (d.secure ? 1 : 0) : k === 'count' ? Number(d.count) : (d[k] ?? '').toLocaleLowerCase('de')),
      defaultSort: { key: 'address', dir: 1 },
      onChange: renderGas,
      row: (d) => {
        const tr = el('tr', gaSel.has(d.id) ? 'selected' : '', { 'data-ga': d.id, tabindex: '-1' });
        if (!p.readonly) wireGaLinks(tr, d);
        wireRef(tr, 'ga', d.id);
        const cells = {};
        for (const c of GA_COLUMNS) cells[c.key] = String(d[c.key] ?? '');
        cells.secure = d.secure ? assocSecureCell() : '';
        if (gaDptEdit === d.id && p.onGaDpt) cells.dpt = gaDptSelect(d);
        if (Number(d.count) > 0 && p.gaTip) cells.count = gaCountCell(d);
        if (p.gaLastTip) cells.last = gaLastCell(d);
        return { tr, cells, lead: el('span', `mdi mdi-${d.icon ?? 'view-grid-outline'} ${d.iconCls ?? 'is-ga'}`) };
      },
    };
    if (swapped) remember('gas', rows, key);
    else if (!same) {
      if (gaTable) gaTable.update(tprops); else gaTable = createColumnTable(gaList, tprops);
      remember('gas', rows, key);
    }
    gaSel.sync();
    reportGaMarks();
    gaEmpty.textContent = p.gas.length ? t('Keine Gruppenadresse passt zur Suche.') : p.gasAddText ? t('Keine Gruppenadressen – „{add}“ im Kontextmenü (Rechtsklick) legt welche an.', { add: p.gasAddText }) : t('Keine Gruppenadressen.');
    gaEmpty.hidden = rows.length > 0;
    gaList.append(gaEmpty);
  }

  function gaSortKeyNow() {
    let raw = null;
    try { raw = viewStorage().getItem('openknx.cols.prjgas'); } catch { }
    if (raw !== gaSortRaw) {
      gaSortRaw = raw;
      gaSortKey = null;
      try { gaSortKey = JSON.parse(raw || 'null')?.sort?.key ?? null; } catch { }
    }
    return gaSortKey;
  }

  function swapGaRows(rows, key) {
    const b = built.get('gas');
    if (!alive || !gaTable || !gaTable.measured || !b || b.key !== key || b.rows.length !== rows.length || gaDptEdit || filterOf('gas')) return false;
    if (gaList.querySelector('tbody input, tbody select, tbody textarea')) return false;
    const sort = gaTable.sort?.key ?? null;
    const changed = [];
    for (let i = 0; i < rows.length; i++) {
      const a = b.rows[i];
      const r = rows[i];
      if (a.id !== r.id) return false;
      if (sameData(a, r)) continue;
      if ((sort !== null && a[sort] !== r[sort]) || changed.length >= GA_SWAP_MAX) return false;
      changed.push({ r, keys: [...new Set([...Object.keys(a), ...Object.keys(r)])].filter((k) => !sameData(a[k], r[k])), old: a });
    }
    if (!changed.length) return false;
    try {
      const items = gaTable.displayItems();
      const own = new Map(items.map((d, i) => [d.id, { d, i }]));
      if (own.size !== items.length) return false;
      let fits = true;
      let shown = null;
      const drawn = () => (shown ??= new Set([...gaList.querySelectorAll('tbody tr[data-ga]')].map((x) => x.dataset.ga)));
      for (const { r, keys, old } of changed) {
        const hit = own.get(r.id);
        if (!hit) return false;
        const d = hit.d;
        if (d !== r) { for (const k of Object.keys(d)) if (!(k in r)) delete d[k]; Object.assign(d, r); }
        const tr = gaTable.replaceItem(d);
        if (!tr) {
          if (!gaTable.windowed || drawn().has(String(r.id))) return false;
          if (hit.i < GA_FIT_ROWS && keys.some((k) => String(r[k] ?? '').length > String(old[k] ?? '').length)) return false;
          continue;
        }
        for (const k of keys) { const cv = tr.querySelector(`td.c-${k} > .cv`); if (cv && cv.scrollWidth > cv.clientWidth) fits = false; }
      }
      return fits;
    } catch { return false; }
  }

  function patchGaLast(rows) {
    if (!alive || !gaTable || gaDptEdit || !p.centerTabs.some((x) => x.key === 'gas') || filterOf('gas')) return false;
    if (gaSortKeyNow() === 'last') return false;
    const old = built.get('gas')?.rows;
    if (!old || rows.length !== old.length) return false;
    const changed = [];
    for (let i = 0; i < rows.length; i++) {
      const a = old[i];
      const b = rows[i];
      if (a.id !== b.id || Object.keys(b).some((k) => k !== 'last' && a[k] !== b[k])) return false;
      if (a.last !== b.last) changed.push(b);
    }
    p.gas = rows;
    let fits = true;
    const trs = changed.length ? new Map([...gaList.querySelectorAll('tr[data-ga]')].map((x) => [x.dataset.ga, x])) : null;
    for (const r of changed) {
      const tr = trs.get(r.id);
      if (!tr) { if (!gaTable.windowed) fits = false; continue; }
      const cv = tr.querySelector('td.c-last > .cv');
      if (!cv) continue;
      (cv.querySelector('.ga-last') ?? cv).textContent = singleLine(r.last);
      if (cv.scrollWidth > cv.clientWidth) fits = false;
    }
    if (fits && changed.length) {
      built.get('gas').rows = cloneData(rows);
      if (gaTable.windowed) { const byId = new Map(changed.map((r) => [r.id, r])); gaTable.mapItems((d) => byId.get(d.id) ?? d); }
    }
    return fits;
  }

  function renderAssocs() {
    if (!p.centerTabs.some((x) => x.key === 'assocs')) { assocMenuCtl.close(); assocTable?.destroy(); assocTable = null; assocList.replaceChildren(); assocSel.forgetFocus(); return; }
    if (unseen(assocList)) return;
    syncSel(assocSel, p.assocSel, p.assocs.map((a) => a.key));
    const rows = filtered('assocs', p.assocs);
    const tprops = {
      scope: p.tableScope, storeKey: 'openknx.cols.prjassocs', cls: 'data-table project-devices-table project-assocs-table',
      columns: tcols(ASSOC_COLUMNS), items: rows, lead: true, search: searchOf('assocs'),
      emptyKeys: p.assocs.some((a) => a.secure) ? null : new Set(['secure']),
      value: (d, k) => (k === 'object' ? d.sortObject ?? d.object : k === 'secure' ? (d.secure ? 1 : 0) : (d[k] ?? '').toLocaleLowerCase('de')),
      defaultSort: { key: 'object', dir: 1 },
      onChange: renderAssocs,
      row: (d) => {
        const tr = el('tr', assocSel.has(d.key) ? 'selected' : '', { 'data-assoc': d.key, tabindex: '-1', ...(d.hidden && { 'data-hidden': '', title: t('Im Gerät ausgeblendet – die KO-Tabelle zeigt das Objekt nicht; Verknüpfung über das Kontextmenü lösen') }) });
        if (!p.readonly && p.linkDrag && !d.bus && d.com) {
          tr.draggable = true;
          tr.addEventListener('dragstart', (e) => {
            p.linkDrag.start(e, { type: COM_DRAG_TYPE, icon: 'swap-horizontal-bold', iconCls: 'is-com',
              data: JSON.stringify({ dev: d.dev, com: d.com, number: d.number, fromGa: d.ga, coms: [{ com: d.com, number: d.number, label: d.object, name: d.object }] }) });
            e.dataTransfer.setData(ASSOC_DRAG_TYPE, '1');
          });
        }
        const cells = {};
        for (const c of ASSOC_COLUMNS) cells[c.key] = String(d[c.key] ?? '');
        cells.secure = d.secure ? assocSecureCell() : '';
        if (p.onAssocDevice && d.dev && !d.bus && d.device) {
          const sp = el('span', `ko-link-item ${p.readonly ? 'is-open' : 'is-live'}`, { text: d.device, 'data-dev': d.dev });
          const openDev = (opt) => p.onAssocDevice(d, opt);
          bindLinkItemClick(sp, openDev, () => assocSel.only(d.key));
          sp.addEventListener('contextmenu', (e) => {
            e.preventDefault();
            e.stopPropagation();
            assocSel.contextSelect(d.key);
            assocMenuCtl.open(p.readonly ? linkOpenItems(t('Gerät öffnen')).filter((x) => !x.separator) : [...linkOpenItems(t('Gerät öffnen')), ...assocMenu(d)], e.clientX, e.clientY, (action) => {
              if (runLinkOpen(action, openDev)) return;
              runAssocAction(action, d);
            }, { target: e.target });
          });
          cells.device = sp;
        }
        return { tr, cells, lead: el('span', `mdi mdi-${d.send === 'S' ? 'arrow-right-bold-box-outline' : 'swap-horizontal-bold'} is-ko`) };
      },
    };
    if (assocTable) assocTable.update(tprops); else assocTable = createColumnTable(assocList, tprops);
    assocSel.sync();
    reportAssocMarks();
    assocEmpty.sync({ loading: !!p.assocsLoading && !p.assocs.length, failed: !!p.assocsFailed && !p.assocs.length, empty: rows.length ? null : p.assocs.length ? t('Keine Assoziation passt zur Suche.') : p.readonly ? t('Keine Assoziationen.') : t('Keine Assoziationen – Kommunikationsobjekte per Drag & Drop mit der Gruppenadresse verknüpfen.') });
    if (assocEmpty.node.parentNode !== assocList) assocList.append(assocEmpty.node);
  }

  function renderBusif() {
    if (!p.centerTabs.some((x) => x.key === 'busif')) { busifView?.destroy(); busifView = null; busifList.replaceChildren(); return; }
    if (unseen(busifList)) return;
    busifView ??= createGaBusif(busifList, {
      linkDrag: p.linkDrag, readonly: () => p.readonly, lock: () => p.busifLock,
      onDropTunnels: (items) => p.onBusifDrop?.(items),
      onUnlink: (row) => p.onBusifUnlink?.(row),
      onOpen: (row) => p.onBusifOpen?.(row),
    });
    busifView.update({ rows: p.busif ?? [], search: filter, label: p.busifLabel ?? '' });
  }

  function renderTable() {
    if (unseen(list)) return;
    syncSel(devSel, p.deviceSel, p.devices.map((d) => d.id));
    const rows = filtered('devices', p.devices);
    const columns = tcols(DEVICE_COLUMNS);
    const key = inputKey('openknx.cols.prjdevices', filter);
    const same = stands('devices', table, rows, key);
    const tprops = same ? null : {
      scope: p.tableScope, storeKey: 'openknx.cols.prjdevices', cls: 'data-table project-devices-table', columns, items: rows, lead: true, search: searchOf('devices'),
      value: (d, k) => (k === 'address' ? addrKey(d.address, d.line) : k === 'secure' ? SECURE_SORT[d.secureState ?? (d.secureCommissioning ? 'on' : 'none')] : k === 'loaded' ? loadedSort(d.loaded) : k === 'busCurrent' ? d.busCurrent ?? (d.productKnown ? BUS_CURRENT_GUESS : -1) : k === 'modified' || k === 'lastDownload' ? stampSort(d[k]) : d[k] ?? ''),
      defaultSort: { key: 'address', dir: 1 },
      onChange: renderTable,
      row: (d) => {
        const tr = el('tr', devSel.has(d.id) ? 'selected' : '', { 'data-dev': d.id, tabindex: '-1', ...(!p.readonly && { draggable: 'true' }) });
        if (!p.readonly) {
          tr.addEventListener('dragstart', (e) => {
            const ids = shown(list, 'data-dev', devSel.dragIds(d.id));
            e.dataTransfer.setData(DEVICE_DRAG_TYPE, ids.length > 1 ? JSON.stringify(ids) : d.id);
            e.dataTransfer.effectAllowed = 'move';
          });
        }
        wireRef(tr, 'dev', d.id);
        const cells = {};
        for (const c of columns) cells[c.key] = d[c.key] ?? '';
        cells.noDownload = cells.reimport = '';
        cells.secure = deviceSecureCell(d.secureState ?? (d.secureCommissioning === true ? 'on' : 'none'));
        cells.loaded = loadedCell(d.loaded);
        cells.modified = fmtStamp(d.modified);
        cells.lastDownload = fmtStamp(d.lastDownload);
        cells.busCurrent = d.busCurrent == null ? (d.productKnown ? t('{n} mA (geschätzt)', { n: BUS_CURRENT_GUESS }) : '') : t('{n} mA', { n: busCurrentText(d.busCurrent, locale()) });
        return { tr, cells, lead: deviceIconEl() };
      },
    };
    if (!same) {
      if (table) table.update(tprops); else table = createColumnTable(list, tprops);
      remember('devices', rows, key);
    }
    devSel.sync();
    emptyNote.textContent = p.devices.length ? t('Kein Gerät passt zur Suche.') : p.readonly || p.devicesDrop === 'folder' ? t('Keine Geräte.')
      : p.devicesDrop === 'noplace' ? t('Keine Geräte – Produkte aus dem Katalog auf einen Raum oder eine Linie ziehen („Geräte hinzufügen“ im Kontextmenü öffnet den Katalog).')
        : t('Keine Geräte – Produkte aus dem Katalog hierher, auf einen Raum oder eine Linie ziehen („Geräte hinzufügen“ im Kontextmenü öffnet den Katalog).');
    emptyNote.hidden = rows.length > 0;
    list.append(emptyNote);
  }

  function renderEntries() {
    if (p.panel !== 'catalog') { entryTable?.destroy(); entryTable = null; entryList.replaceChildren(); return; }
    if (unseen(entryList)) return;
    syncSel(entrySel, p.entrySel, p.entries.map((e) => e.id));
    const rows = filtered('entries', p.entries);
    const tprops = {
      scope: p.tableScope, storeKey: 'openknx.cols.prjcatalog', cls: 'data-table project-devices-table project-catalog-table', columns: tcols(ENTRY_COLUMNS), items: rows, lead: true, search: searchOf('entries'),
      value: (d, k) => (k === 'used' ? Number(d.usedBy) : k === 'secure' ? (d.secure ? 1 : 0) : String(d[k] ?? '').toLocaleLowerCase('de')),
      defaultSort: { key: 'name', dir: 1 },
      onChange: renderEntries,
      row: (d) => {
        const locked = !!d.lock?.disabled;
        const tr = el('tr', (entrySel.has(d.id) ? 'selected' : '') + (locked ? ' is-locked' : ''), { 'data-pid': d.id, tabindex: '-1', ...(locked && { title: d.lock.title }), ...(!p.readonly && !locked && { draggable: 'true' }) });
        if (!p.readonly && !locked) {
          tr.addEventListener('dragstart', (e) => {
            e.dataTransfer.setData(DRAG_TYPE, JSON.stringify([{ pid: d.id, appId: d.appId, name: d.product ?? d.name, ...(d.item && { item: d.item }) }]));
            e.dataTransfer.setData(ENTRY_DRAG_TYPE, '1');
            e.dataTransfer.effectAllowed = 'copy';
          });
        }
        const cells = {};
        for (const c of ENTRY_COLUMNS) cells[c.key] = c.key === 'secure' ? secureCell(d.secure) : String(d[c.key] ?? '');
        return { tr, cells, lead: el('span', `pkg-icon mdi mdi-package-variant-closed${d.appId ? '' : ' is-off'}`) };
      },
    };
    if (entryTable) entryTable.update(tprops); else entryTable = createColumnTable(entryList, tprops);
    entrySel.sync();
    entryEmpty.textContent = p.entries.length ? t('Kein Eintrag passt zur Suche.') : p.readonly ? t('Der Projektkatalog ist leer.') : t('Der Projektkatalog ist leer – Produkte aus dem Katalog hierher ziehen.');
    entryEmpty.hidden = rows.length > 0;
    entryList.append(entryEmpty);
    syncTools();
  }
  function syncToolVisibility() {
    const cat = p.panel === 'catalog';
    for (const b of [removeBtn, cleanupBtn]) b.hidden = !cat || !!p.readonly;
    for (const b of [globalBtn, allGlobalBtn]) b.hidden = !cat;
  }
  function syncTools() {
    syncToolVisibility();
    const marked = selectedEntries().map((id) => p.entries.find((e) => e.id === id));
    const fresh = marked.filter((e) => !e.inGlobal);
    globalBtn.disabled = !fresh.length;
    const globalText = !marked.length ? t('Eintrag wählen (Mehrfachauswahl mit {mod}/{shift})', { mod: formatShortcut('mod'), shift: formatShortcut('shift') })
      : !fresh.length ? (marked.length === 1 ? t('Der Eintrag liegt schon im globalen Katalog.') : t('Alle markierten Einträge liegen schon im globalen Katalog.'))
        : t('Die knxprod der markierten Einträge in den globalen Katalog übernehmen (vorhandene werden übersprungen)');
    globalBtn.title = globalText;
    setTip(globalBtn, () => (marked.length ? globalText : multiSelectTip(t('Eintrag wählen'))), { label: globalText });
    const allFresh = p.entries.filter((e) => !e.inGlobal).length;
    allGlobalBtn.disabled = !allFresh;
    allGlobalBtn.title = allFresh ? t('Die knxprod aller Einträge in den globalen Katalog übernehmen (vorhandene werden übersprungen)') : t('Alle Einträge liegen schon im globalen Katalog.');
    const sel = p.entries.find((e) => e.id === p.entrySel);
    const markedIds = inRowOrder(entrySel, entryList, 'data-pid');
    const multi = sel && p.onRemoveEntries && markedIds.length > 1 && markedIds.includes(sel.id) ? markedIds.map((id) => p.entries.find((e) => e.id === id)).filter(Boolean) : null;
    if (multi) {
      const free = multi.filter((e) => !e.removeReason);
      removeBtn.disabled = !free.length;
      removeBtn.title = free.length ? tn(free.length, '1 markierten Eintrag aus dem Projektkatalog entfernen', '{n} markierte Einträge aus dem Projektkatalog entfernen') : multi[0].removeReason;
    } else {
      removeBtn.disabled = !sel || !!sel.removeReason;
      removeBtn.title = !sel ? t('Eintrag wählen') : sel.removeReason || t('Eintrag aus dem Projektkatalog entfernen');
    }
    cleanupBtn.disabled = !p.entries.some((e) => !e.usedBy);
    if (p.editFrozen) {
      const why = t('Das Projekt wird in einem anderen Fenster bearbeitet – hier nur lesen.');
      for (const b of [removeBtn, cleanupBtn]) { b.disabled = true; b.title = why; }
    }
  }

  const tabs = () => (p.panel === 'catalog' || p.panel === 'products' ? (p.readonly ? [ENTRIES_TAB] : [ENTRIES_TAB, GLOBAL_TAB]) : p.centerTabs);

  function renderSelect() {
    const key = panelKey();
    const cur = p.panels.find((x) => x.value === key) ?? PANELS.find((x) => x.value === key) ?? PANELS[0];
    if (select.dataset.value !== key) picker.close();
    select.dataset.value = key;
    panelIcon.className = `project-panel-icon mdi mdi-${cur.icon}`;
    panelLabel.textContent = panelTitle(cur);
  }

  function renderAdvanced() {
    const items = p.advItems ?? [];
    advList.replaceChildren(...items.map((x) => {
      const on = x.id === p.advPage;
      const row = el('div', `cat-tree-item view-nav-item${on ? ' selected' : ''}`, { role: 'tab', tabindex: '-1', 'data-area': x.id, 'aria-selected': String(on) },
        el('span', `cat-tree-icon mdi mdi-${x.icon}`, { 'aria-hidden': 'true' }), el('span', 'cat-tree-label', { text: x.title }));
      row.addEventListener('click', () => advPick(x.id));
      return row;
    }));
    const cur = items.find((x) => x.id === p.advPage);
    advBar.replaceChildren(...(cur ? [el('button', 'active', { role: 'tab', type: 'button', 'aria-selected': 'true', title: cur.title, 'data-center': 'advanced' },
      el('span', `mdi mdi-${cur.icon}`), el('span', '', { text: cur.title }), el('span', 'tab-badge'))] : []));
    p.advRender?.(p.advPage, advSlot);
    advBar.classList.toggle('is-table', !!advSlot.querySelector('.project-adv-page.is-table'));
  }

  function apply() {
    renderSelect();
    const products = p.panel === 'products';
    const advanced = p.panel === 'advanced';
    const ext = !!p.ext && p.ext.value === p.panel;
    const projectCat = p.panel === 'catalog';
    treeHost.hidden = products || projectCat || advanced || ext;
    catTreeSlot.hidden = !products;
    projTreeSlot.hidden = !projectCat;
    if (projectCat) renderProjTree();
    catalogSlot.hidden = !products;
    advMenu.hidden = !advanced;
    advSlot.hidden = !advanced;
    advBar.hidden = !advanced;
    extMenu.hidden = !ext;
    extSlot.hidden = !ext;
    devicesView.hidden = products || advanced || ext || p.mode !== 'table';
    deviceSlot.hidden = products || advanced || ext || p.mode !== 'device';
    const ts = tabs();
    if (p.panel === 'catalog') p.center = 'entries';
    else if (p.panel !== 'products' && !ts.some((x) => x.key === p.center)) p.center = ts[0]?.key ?? 'devices';
    bar.hidden = advanced || ext || (!products && p.mode !== 'table');
    catalogTools.hidden = !hasSearch();
    const nav = p.navText ?? '';
    setNavTokens(navText, navTokens(nav ? [nav] : []));
    if (nav) navText.title = nav; else navText.removeAttribute('title');
    syncToolVisibility();
    list.hidden = p.center !== 'devices';
    lineList.hidden = p.center !== 'lines' && p.center !== 'areas';
    segList.hidden = p.center !== 'segments';
    spaceList.hidden = p.center !== 'spaces';
    funcList.hidden = p.center !== 'funcs';
    tradeList.hidden = p.center !== 'trades';
    gaList.hidden = p.center !== 'gas';
    assocList.hidden = p.center !== 'assocs';
    busifList.hidden = p.center !== 'busif';
    entryList.hidden = p.center !== 'entries';
    syncSearch();
    renderTabs();
    renderSimples();
    renderGas();
    renderAssocs();
    renderBusif();
    if (!treeHost.hidden) tree.update(p.tree ?? {});
    renderTable();
    renderEntries();
    if (advanced) renderAdvanced();
    else if (advSlot.firstChild) p.advDispose?.(advSlot);
    renderExt();
    revealMid();
  }
  function revealMid() {
    if (p.assocWant && !devicesView.hidden && !assocList.hidden) {
      const key = p.assocWant;
      p.onAssocWanted?.();
      const tr = [...assocList.querySelectorAll('tr[data-assoc]')].find((r) => r.dataset.assoc === key);
      if (tr) { assocSel.only(key); revealRowIfHidden(tr); }
    }
    if (!p.centerMid || devicesView.hidden) return;
    const host = [list, lineList, segList, spaceList, funcList, tradeList, gaList, entryList].find((l) => !l.hidden);
    let row = host?.querySelector('tbody tr.selected');
    if (!row && host === gaList && gaTable?.virt && p.gaSel != null) {
      const i = gaTable.displayItems().findIndex((d) => String(d.id) === String(p.gaSel));
      if (i >= 0) row = gaTable.virt.reveal(i, 'center');
    }
    if (!row) return;
    p.centerMid = false;
    p.onMidCentered?.();
    (p.centerMidSoft ? revealRowIfHidden : centerRow)(row);
  }
  apply();

  return {
    element: root, panel, head, tree, deviceSlot, catTreeSlot, catalogSlot,
    catTreeState: () => (ensureProjTree() ? { node: projTree.node(), expanded: new Set(projTree.expanded) } : { node: 'all', expanded: new Set() }),
    adoptCatTree(st) { if (!alive || !ensureProjTree()) return null; projNodeShown = projTree.adopt(st); return projNodeShown; },
    update(next = {}) { if (!alive) return; p = { ...p, ...next }; apply(); },
    extInstance: () => (alive && extInst && extInst.value === p.panel ? extInst.inst ?? null : null),
    takeExt, putExt,
    extShown() { if (alive && extInst) extInst.inst?.update?.({ ...p.extProps }); },
    dropExt(prj) { if (extInst && (prj === undefined || extInst.project === prj)) { dropExt(); p = { ...p, ext: null }; } },
    patchGaLast,
    tableMarks() {
      if (!alive || p.mode !== 'table') return null;
      const [table, inst, box] = !list.hidden ? ['dev', devSel, list] : !gaList.hidden ? ['ga', gaSel, gaList] : [];
      if (!inst || box.hidden || inst.ids().length < 2) return null;
      return { table, ids: inst.ids(), active: inst.active(), anchor: inst.anchor() };
    },
    setTableMarks(m) {
      if (!alive || p.mode !== 'table' || !m) return null;
      const dev = m.table === 'dev';
      const [inst, box, rows, key] = dev ? [devSel, list, p.devices, 'deviceSel'] : m.table === 'ga' ? [gaSel, gaList, p.gas, 'gaSel'] : [];
      if (!inst || box.hidden) return null;
      const valid = new Set(rows.map((r) => String(r.id)));
      const ids = (m.ids ?? []).map(String).filter((x) => valid.has(x));
      if (ids.length < 2) return null;
      const active = ids.includes(String(m.active)) ? String(m.active) : ids.at(-1);
      syncing = true;
      try { inst.set({ ids, active, anchor: ids.includes(String(m.anchor)) ? String(m.anchor) : active }); p[key] = active; } finally { syncing = false; }
      if (!dev) reportGaMarks();
      return active;
    },
    searchText: () => filter,
    setSearch(v) {
      if (!alive || v === filter) return;
      search.set(v);
      filter = v;
      filters.clear();
      renderTable(); renderSimples(); renderGas(); renderAssocs(); renderBusif(); renderEntries();
    },
    rowMarks: () => Object.fromEntries(Object.entries({ dev: devSel, ga: gaSel, entry: entrySel, assoc: assocSel }).map(([k, inst]) => [k, { ids: [...inst.ids()], active: inst.active(), anchor: inst.anchor() }])),
    setRowMarks(m) {
      if (!alive || !m) return;
      syncing = true;
      try {
        for (const [k, inst, active] of [['dev', devSel, p.deviceSel], ['ga', gaSel, p.gaSel], ['entry', entrySel, p.entrySel]]) {
          if (String(m[k].active ?? '') === String(active ?? '')) inst.set(m[k]);
        }
      } finally { syncing = false; }
      const rows = new Set(p.assocs.map((a) => a.key));
      assocSel.set({ ...m.assoc, ids: m.assoc.ids.filter((x) => rows.has(x)) });
      reportGaMarks(); reportAssocMarks(); syncTools();
      return m.assoc.ids.length > 0 && m.assoc.ids.every((x) => rows.has(x));
    },
    clearSearch() {
      if (!alive) return;
      search.set('');
      if (!filter) return;
      filter = '';
      filters.clear();
      renderTable(); renderSimples(); renderGas(); renderAssocs(); renderBusif(); renderEntries();
    },
    centerTree: () => alive && tree.centerSelected(),
    destroy() {
      if (!alive) return;
      alive = false;
      catalogFit.destroy();
      p.advDispose?.(advSlot);
      dropExt();
      table?.destroy();
      for (const tb of Object.values(simple)) tb?.destroy();
      gaTable?.destroy();
      assocTable?.destroy();
      assocEmpty.destroy();
      entryTable?.destroy();
      for (const w of keyWires) w.destroy();
      for (const x of [gaSel, devSel, entrySel, assocSel]) x.destroy();
      assocMenuCtl.destroy();
      busifView?.destroy();
      tableMenuCtl.destroy();
      picker.destroy();
      search.destroy();
      tabFit.destroy();
      projTreeAc?.abort();
      projTree?.stop();
      tree.destroy();
      root.remove();
    },
  };
}

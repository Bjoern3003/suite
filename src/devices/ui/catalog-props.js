import { el } from '../../shared/ui/dom.js';
import { t } from '../../shared/ui/i18n.js';
import { N_ } from '../../shared/core/i18n.js';
import { saveBlob } from '../../shared/ui/save-blob.js';
import { createTableSelection } from '../../shared/ui/table-select.js';
import { createColumnTable } from '../../shared/ui/column-table.js';
import { createPropsShell, propsList } from './props-shell.js';
import { dateText, sizeText } from './catalog-format.js';
import { errorText } from './labels.js';
import { variantLabel } from '../catalog/model/variant.mjs';
import { DEVICE_ICON } from '../../shared/ui/device-icon.js';
import { APP_ICON } from './catalog-groups.js';
import { statusText, categoryText, formFactorText, listText, listWords } from './catalog-device.js';

const OPEN_KEY = 'openknx.devices.catalogProps';
const FW_COLS_KEY = 'openknx.cols.devicesCatalogFw';
const APPS_COLS_KEY = 'openknx.cols.devicesCatalogDeviceApps';
const APPS_TAB = ['apps', APP_ICON, 'Applikationen'];
const INFO_TABS = [['info', 'information-outline', 'Info']];
const TABS = [['general', 'information-outline', 'Allgemein'], ['devices', DEVICE_ICON, 'Firmwares']];
const KIND_SHORT = { uf2: N_('UF2'), factory: N_('Factory'), bin: N_('BIN'), gz: N_('GZ') };
const KIND_TEXT = { uf2: N_('UF2'), factory: N_('Factory-Image (.factory.bin)'), bin: N_('Firmware (.bin)'), gz: N_('Firmware gepackt (.bin.gz)') };

export function shortFileName(f) {
  const base = String(f.base ?? '');
  const m = /\.(?:factory\.bin|bin\.gz|bin|uf2)$/i.exec(base);
  const label = variantLabel(f);
  if (!m || !label) return base;
  const stem = base.slice(0, m.index);
  if (!stem.toLowerCase().endsWith(label.toLowerCase())) return base;
  const prefix = stem.slice(0, stem.length - label.length).replace(/[-_ ]+$/, '');
  return `${prefix || 'firmware'}${m[0]}`;
}

export function groupVariants(files) {
  const map = new Map();
  for (const f of files) { const k = variantLabel(f); if (!map.has(k)) map.set(k, []); map.get(k).push(f); }
  return [...map].map(([name, list]) => ({ name, files: list })).sort((a, b) => (a.name === '' ? 1 : 0) - (b.name === '' ? 1 : 0));
}

export const fwColumns = () => [
  { key: 'device', title: t('Firmware'), grow: 1, minWidth: 80, shrink: 'middle' },
  { key: 'deviceId', title: t('Geräte-ID'), grow: 0, minWidth: 80, sample: 'REG1-LAN-TP-Base', shrink: 'middle' },
];

export function createCatalogProps({ store, menu, onError = () => {}, onOpenApp = null, knowsApp = () => true, labelOfApp = (key) => key, onOpenDevice = null, knowsDevice = () => false, deviceApps = () => [], onShowApp = null }) {
  let ctx = null;
  let alive = true;
  const fw = new Map();
  const shell = createPropsShell({ openKey: OPEN_KEY, tabs: TABS, cls: 'catalog-props', onTab: () => { draw(); if (current()) probe(current()); } });
  const { element, rail, body } = shell;
  const ac = new AbortController();
  let fwTable = null;
  let shownFiles = new Map();

  const keyOf = (a) => (a ? (a.import ? `import:${a.import}` : a.url ?? null) : null);
  const entryOf = (a) => { const k = keyOf(a); if (!k) return null; if (!fw.has(k)) fw.set(k, { cached: a.import ? true : null, state: 'idle', files: [], sha256: null, error: '', progress: null, probing: false }); return fw.get(k); };
  const current = () => ctx?.asset ?? null;
  const yesNo = (v) => (v === null || v === undefined ? null : v ? t('Ja') : t('Nein'));
  const list = (rows) => propsList(rows.filter(([, v]) => v !== null && v !== undefined && v !== ''), { onOpen: onOpenApp });
  let img = { id: null, url: null, failed: false };
  const releaseImage = () => { if (img.url) URL.revokeObjectURL(img.url); img = { id: null, url: null, failed: false }; };
  async function loadImage(id) {
    const mine = img;
    try {
      const blob = await store.catalogDeviceImage(id);
      if (!alive || img !== mine) return;
      mine.url = URL.createObjectURL(blob);
    } catch {
      if (!alive || img !== mine) return;
      mine.failed = true;
    }
    const old = body.querySelector('figure[data-role="device-image"]');
    if (!old || ctx?.kind !== 'device' || ctx.dev.id !== id) return;
    const pic = figureNode(ctx.dev);
    if (pic) old.replaceWith(pic); else old.remove();
  }
  function imageNode(dev) {
    if (!dev.image || !store.catalogDeviceImage) { releaseImage(); return null; }
    if (img.id !== dev.id) { releaseImage(); img = { id: dev.id, url: null, failed: false }; loadImage(dev.id); }
    return figureNode(dev);
  }
  function figureNode(dev) {
    if (img.failed) return null;
    return el('figure', `catalog-device-image${img.url ? '' : ' is-loading'}`, { 'data-role': 'device-image' }, ...(img.url ? [el('img', '', { src: img.url, alt: dev.name ?? '' })] : []));
  }
  const section = (id, title, ...kids) => el('section', 'details-section', { 'data-section': id }, el('h3', '', { text: title }), ...kids);

  const tags = (words) => (words.length ? el('span', 'catalog-props-tags', {}, ...words.map((w) => el('span', 'topology-count', { text: w }))) : null);
  const maintainer = (v) => (v && /^[a-z\d](?:[a-z\d-]{0,38})$/i.test(v) ? { text: v, href: `https://github.com/${v}`, plain: true } : v);
  const statusTag = (v) => (v ? el('span', 'topology-count catalog-status', { 'data-status': v, text: statusText(v) }) : null);
  const isGithub = (href) => { try { return /(^|\.)github\.com$/.test(new URL(href).hostname); } catch { return false; } };
  const hostOf = (href) => { try { return new URL(href).hostname; } catch { return href; } };
  const linkOf = (icon, label, href) => (isGithub(href) ? ['github', t('Repository'), href] : [icon, label, href]);
  function linkSection(links) {
    const shown = links.filter(([, , href]) => href);
    if (!shown.length) return [];
    return [section('links', t('Verweise'), el('div', 'catalog-links', {}, ...shown.map(([icon, label, href]) => el('a', 'tool-btn icon-only', { href, target: '_blank', rel: 'noopener noreferrer', title: `${label}\n${href}`, 'aria-label': label },
      el('span', `mdi mdi-${icon}`, { 'aria-hidden': 'true' })))))];
  }

  function deviceSection(d) {
    return [
      ...linkSection([['forum-outline', t('Forum'), d.links.forum], ['book-open-variant', t('Wiki'), d.links.wiki], linkOf('developer-board', t('Hardware'), d.links.hardware), linkOf('web', t('Webseite'), d.links.source)]),
      section('device', t('Gerät'), list([
        [t('Kategorie'), categoryText(d.category)], [t('Status'), statusTag(d.status)], [t('Verfügbarkeit'), tags(listWords('availability', d.availability))], [t('Maintainer'), maintainer(d.maintainer)],
      ])),
      section('tech', t('Technik'), list([
        [t('Plattform'), d.platform], [t('Bauform'), formFactorText(d.formFactor)], [t('MCU'), d.mcu], [t('Netzwerk'), listText('network', d.network)], [t('Versorgung'), listText('power', d.power)],
      ])),
    ];
  }
  function general() {
    if (ctx.kind === 'group') return [section('group', t('Gruppe'), list([[t('Name'), ctx.title], [t('Anzahl'), String(ctx.count)]]))];
    if (ctx.kind === 'device') return deviceSection(ctx.dev);
    if (ctx.kind === 'import') {
      const i = ctx.imp;
      return [section('import', t('Import'), list([
        [t('Name'), i.name], [t('Version'), i.version ?? null], [t('Applikation'), i.appName ?? null], [t('App-IDs'), tags([...new Set(i.appIds ?? [])])],
        [t('Größe'), sizeText(i.size)], [t('SHA-256'), i.sha256 ?? null], [t('Importiert am'), Number.isFinite(i.importedAt) ? dateText(new Date(i.importedAt).toISOString()) : null],
        [t('Firmware enthalten'), yesNo(i.hasFirmware === true)],
      ]))];
    }
    const { app, release, asset } = ctx;
    const out = [
      ...linkSection([['forum-outline', t('Hilfe-Thread'), app.helpThread], ['book-open-variant', t('Wiki'), app.links?.wiki], ['file-document-outline', t('Dokumentation'), app.links?.docs], linkOf('source-repository', t('Repository'), app.repoUrl)]),
      section('app', t('Applikation'), list([
        [t('Applikationsname'), app.key], [t('Kategorie'), categoryText(app.category)], [t('Status'), statusTag(app.status)], [t('Maintainer'), maintainer(app.maintainer)], [t('App-IDs'), tags([...new Set(app.appIds.map((a) => a.appId))])],
        ...(app.supersededBy ? [[t('Ersetzt durch'), knowsApp(app.supersededBy) ? { text: labelOfApp(app.supersededBy), open: app.supersededBy } : labelOfApp(app.supersededBy)]] : []),
      ])),
    ];
    if (release) {
      out.push(section('release', t('Release'), list([
        [t('Version'), release.version ?? release.tag], [t('Datum'), release.publishedAt ? dateText(release.publishedAt) : null], [t('Vorabversion'), release.prerelease === true ? t('Ja') : null],
        [t('Release-Seite'), release.url ? { text: hostOf(release.url), href: release.url } : null],
        ...(asset ? [
          [t('Datei'), asset.name], [t('Größe'), Number.isFinite(asset.size) ? sizeText(asset.size) : null],
          [t('SHA-256'), asset.sha256 ?? t('nicht bestätigt')], [t('Schon geladen'), yesNo(entryOf(asset)?.cached)],
        ] : []),
      ])));
    }
    return out;
  }

  const serverLoad = (a) => (a && !a.import && a.url ? store.state?.assetLoads?.get(a.url) ?? null : null);
  const progressNode = (e) => {
    const total = e.progress?.total || 0;
    const pct = total ? Math.min(100, Math.round(((e.progress?.done ?? 0) / total) * 100)) : 0;
    return el('div', 'import-progress catalog-props-progress', { 'data-role': 'asset-progress', role: 'status' },
      el('div', 'import-bar', { role: 'progressbar', 'aria-valuemin': '0', 'aria-valuemax': '100', 'aria-valuenow': String(pct) }, el('div', 'import-bar-fill', { style: `width: ${pct}%` })),
      el('span', 'import-count', { text: total ? `${pct} %` : '' }));
  };
  function openMenu(item, x, y, target) {
    const entries = item.v.files.map((f, i) => ({ action: `file:${i}`, icon: 'download', label: t('{typ} herunterladen', { typ: t(KIND_SHORT[f.kind] ?? f.kind) }) }));
    const deviceId = item.a?.import ? null : item.v.files.map((f) => f.deviceId).find((d) => typeof d === 'string' && d) ?? null;
    const known = Boolean(deviceId && onOpenDevice && knowsDevice(deviceId));
    const show = { action: 'device', icon: DEVICE_ICON, label: t('Gerät im Katalog zeigen'), ...(known ? {} : { disabled: true, title: t('Dieses Gerät steht nicht im Katalog') }) };
    menu.open([...entries, { separator: true }, show], x, y, (action) => {
      if (action === 'device') { if (known) onOpenDevice(deviceId); return; }
      const f = item.v.files[Number(action.slice(5))]; if (f && action.startsWith('file:')) download(f, item.a);
    }, { target });
  }
  const MAIN_ORDER = ['uf2', 'factory', 'bin', 'gz'];
  const NL = String.fromCharCode(10);
  const mainFile = (v) => [...v.files].sort((x, y) => MAIN_ORDER.indexOf(x.kind) - MAIN_ORDER.indexOf(y.kind))[0];
  const deviceIdOf = (v) => [mainFile(v), ...v.files].map((f) => f.deviceId).find((d) => typeof d === 'string' && d) ?? '–';
  const FW_VALUE = { device: (it) => it.v.name || '–', deviceId: (it) => deviceIdOf(it.v) };
  function fileTable(variants, a) {
    const host = el('div', 'catalog-fw-host');
    const items = variants.map((v) => ({ v, main: mainFile(v) }));
    const row = (it) => {
      const id = it.main.name;
      shownFiles.set(id, { f: it.main, v: it.v, a });
      const tr = el('tr', 'catalog-fw-file', { 'data-file': id, tabindex: '-1', title: it.v.files.map((f) => f.name).join(NL) });
      const kindTitle = it.v.files.map((f) => `${t(KIND_SHORT[f.kind] ?? f.kind)}: ${t(KIND_TEXT[f.kind] ?? f.kind)}`).join(NL);
      return { tr, cells: { device: el('span', '', { text: it.v.name || '–', title: it.v.files.map((f) => f.base).join(NL) }), deviceId: el('span', '', { text: deviceIdOf(it.v), title: `${deviceIdOf(it.v)}${NL}${kindTitle}` }) } };
    };
    const decorate = () => { const first = ct.table.querySelector('tbody tr[data-file]'); if (first && !ct.table.querySelector('tbody tr[data-file][tabindex="0"]')) first.tabIndex = 0; };
    const redraw = () => { shownFiles = new Map(); ct.update({ items, columns: fwColumns() }); decorate(); };
    shownFiles = new Map();
    const ct = createColumnTable(host, { storeKey: FW_COLS_KEY, cls: 'data-table catalog-fw-table', columns: fwColumns(), items, value: (it, k) => FW_VALUE[k](it), sessionSort: true, fit: true, onChange: redraw, row });
    decorate();
    fwTable = ct;
    return host;
  }
  function devices() {
    const a = current();
    if (!a || !keyOf(a)) return [el('p', 'empty-hint', { text: ctx.kind === 'app' && ctx.release ? t('Dieses Release hat kein Zip') : t('Wähle eine Zeile der Tabelle, um die Hardware-Varianten ihres Zips zu sehen.') })];
    const e = entryOf(a);
    if (e.state === 'loading') return [el('p', 'empty-hint', { text: t('Das Paket wird geladen …') }), progressNode(e)];
    const server = serverLoad(a);
    if (server && e.state === 'idle') return [el('p', 'empty-hint', { text: t('Das Paket wird geladen …') }), progressNode({ progress: server })];
    if (e.state === 'ready') {
      if (!e.files.length) return [el('p', 'empty-hint', { 'data-role': 'no-firmware', text: t('Dieses Paket enthält keine Firmware.') })];
      return [fileTable(groupVariants(e.files), a)];
    }
    if (e.state !== 'error' && (e.cached === null || (e.cached === true && !a.import) || a.import)) return [el('p', 'empty-hint', { text: t('Das Paket wird gelesen …') })];
    const again = el('button', 'btn props-action', { type: 'button', 'data-action': 'asset-load' }, el('span', `mdi mdi-${a.import ? 'refresh' : 'tray-arrow-down'}`, { 'aria-hidden': 'true' }), el('span', '', { text: a.import ? t('Erneut lesen') : t('Lokal herunterladen') }));
    again.addEventListener('click', () => load(a), { signal: ac.signal });
    return [
      ...(e.state === 'error' ? [el('div', 'details-warning', { 'data-role': 'asset-error' }, el('span', 'mdi mdi-alert-outline', { 'aria-hidden': 'true' }), el('span', 'details-warning-text', { text: e.error }))] : []),
      ...(a.import ? [] : [el('p', 'empty-hint', { text: t('Das Paket ist noch nicht geladen. Es wird erst nach „Lokal herunterladen“ aus dem Netz geholt.') })]),
      el('div', 'props-actions', {}, again),
    ];
  }

  const same = (a) => alive && keyOf(current()) === keyOf(a);
  async function probe(a) {
    const e = entryOf(a);
    if (!e) return;
    if (!a.import && e.cached !== true && !e.probing) {
      e.probing = true;
      try { e.cached = (await store.catalogAssetState(a.url))?.cached === true; } catch { e.cached = false; }
      e.probing = false;
      if (same(a)) draw();
    }
    if (e.cached === true && e.state === 'idle' && shell.tab() === 'devices' && same(a)) await fetchList(a, { network: false });
  }
  async function fetchList(a, { network }) {
    const e = entryOf(a);
    if (e.state === 'loading') return;
    e.state = 'loading'; e.error = ''; e.progress = { done: 0, total: a.size ?? 0 };
    if (same(a)) draw();
    try {
      const r = await store.catalogAsset(a.import ? { import: a.import } : { url: a.url, sha256: a.sha256, ...(network ? {} : { cachedOnly: true }) });
      e.files = r.files ?? []; e.sha256 = r.sha256 ?? a.sha256 ?? null; e.cached = true; e.state = 'ready';
    } catch (err) {
      if (!network && !a.import && err?.code === 'assetNotLoaded') { e.state = 'idle'; e.cached = false; }
      else { e.state = 'error'; e.error = errorText(err); if (!a.import) e.cached = false; }
    }
    if (same(a)) draw();
  }
  const load = (a) => fetchList(a, { network: true });

  const busy = new Set();
  async function download(f, a) {
    const k = `${keyOf(a)}|${f.name}`;
    if (!a || busy.has(k)) return;
    busy.add(k);
    try {
      const e = entryOf(a);
      const buf = await store.catalogAssetFile(a.import ? { import: a.import, file: f.name } : { url: a.url, sha256: e?.sha256 ?? a.sha256, file: f.name });
      if (alive) saveBlob(new Blob([buf], { type: 'application/octet-stream' }), f.base);
    } catch (err) { if (alive) onError(err, f.base); } finally { busy.delete(k); }
  }
  const off = store.on?.((ev) => {
    if (alive && ev.kind === 'loaded') { const a0 = current(); const e0 = a0 && keyOf(a0) ? fw.get(keyOf(a0)) : null; if (e0 && e0.state !== 'loading' && e0.state !== 'ready') draw(); return; }
    if (!alive || ev.kind !== 'assetload') return;
    const url = ev.event?.url;
    const e = url ? fw.get(url) : null;
    if (!e) return;
    if (ev.event.phase === 'done') {
      e.cached = true;
      const a = current();
      if (a && a.url === url) { if (e.state === 'loading') return; draw(); probe(a); }
      return;
    }
    if (ev.event.phase === 'removed') {
      if (e.state === 'loading') return;
      e.cached = false; e.state = 'idle'; e.files = []; e.sha256 = null; e.error = '';
      const a = current();
      if (a && a.url === url) draw();
      return;
    }
    const a = current();
    if (a && a.url === url && e.state === 'idle' && serverLoad(a)) {
      if (body.querySelector('[data-role="asset-progress"]')) body.querySelector('[data-role="asset-progress"]').replaceWith(progressNode({ progress: ev.event })); else draw();
      return;
    }
    if (a && a.url === url && e.state === 'idle' && ev.event.phase === 'error') { draw(); return; }
    if (!a || a.url !== url || e.state !== 'loading') return;
    e.progress = ev.event;
    body.querySelector('[data-role="asset-progress"]')?.replaceWith(progressNode(e));
  }) ?? (() => {});

  const itemOf = (id) => shownFiles.get(id) ?? null;
  const sel = createTableSelection(body, {
    attr: 'data-file', multi: false,
    onOpen: (id) => { const it = itemOf(id); if (it) download(it.f, it.a); },
    keyHandlers: { onOpen: (tr) => { const it = itemOf(tr.dataset.file); if (it) download(it.f, it.a); } },
    onContextMenu: (id, e) => { const it = itemOf(id); if (!it) return; e.preventDefault(); openMenu(it, e.clientX, e.clientY, e.target); },
  });
  body.addEventListener('keydown', (ev) => {
    const tr = ev.target.closest?.('tr.catalog-fw-file');
    if (!tr || !(ev.key === 'ContextMenu' || (ev.key === 'F10' && ev.shiftKey))) return;
    const it = itemOf(tr.dataset.file);
    if (!it) return;
    ev.preventDefault();
    const b = tr.getBoundingClientRect();
    sel.contextSelect(tr.dataset.file);
    openMenu(it, Math.round(b.left + 24), Math.round(b.bottom), tr);
  }, { signal: ac.signal });

  const appRows = new Map();
  let appPickKey = null;
  const appsCols = () => [
    { key: 'app', title: t('Applikation'), grow: 1, minWidth: 80, shrink: 'middle' },
    { key: 'version', title: t('Version'), grow: 0, minWidth: 80, sample: '88.88.88' },
  ];
  const versionText = (it) => (it.hit ? it.hit.release.version ?? it.hit.release.tag : '');
  function deviceAppsPane() {
    const rows = ctx?.kind === 'device' ? deviceApps(ctx.dev) : [];
    if (!rows.length) return [el('p', 'empty-hint', { text: t('Für dieses Gerät nennt der Katalog keine Applikationen.') })];
    const host = el('div', 'catalog-fw-host');
    const VALUE = { app: (it) => it.label, version: versionText };
    const row = (it) => {
      appRows.set(it.key, it);
      return { tr: el('tr', 'catalog-fw-file', { 'data-app': it.key, tabindex: '-1' }), cells: { app: el('span', '', { text: it.label, title: it.app?.description || it.label }), version: versionText(it) || '–' } };
    };
    const redraw = () => { appRows.clear(); ct.update({ items: rows, columns: appsCols() }); first(); };
    const first = () => { const f = ct.table.querySelector('tbody tr[data-app]'); if (f && !ct.table.querySelector('tbody tr[data-app][tabindex="0"]')) f.tabIndex = 0; };
    appRows.clear();
    const ct = createColumnTable(host, { storeKey: APPS_COLS_KEY, cls: 'data-table catalog-fw-table', columns: appsCols(), items: rows, value: (it, k) => VALUE[k](it), defaultSort: { key: 'app', dir: 1 }, sessionSort: true, fit: true, onChange: redraw, row });
    first();
    fwTable = ct;
    if (appPickKey !== null && appRows.has(appPickKey)) selApps.only(appPickKey);
    return [host];
  }
  const showAppRow = (it) => { if (it?.app && onShowApp) onShowApp(it); };
  function openAppMenu(it, x, y, target) {
    menu.open([{ action: 'show', icon: APP_ICON, label: t('Applikation im Katalog zeigen'), disabled: !it.app }], x, y, (action) => { if (action === 'show') showAppRow(it); }, { target });
  }
  const selApps = createTableSelection(body, {
    attr: 'data-app', multi: false,
    onChange: ({ active, source }) => { if (source !== 'clear' && source !== 'prune' && active !== null) appPickKey = active; },
    onOpen: (id) => showAppRow(appRows.get(id)),
    keyHandlers: { onOpen: (tr) => showAppRow(appRows.get(tr.dataset.app)) },
    onContextMenu: (id, e) => { const it = appRows.get(id); if (!it) return; e.preventDefault(); openAppMenu(it, e.clientX, e.clientY, e.target); },
  });
  body.addEventListener('keydown', (ev) => {
    const tr = ev.target.closest?.('tr[data-app]');
    if (!tr || !(ev.key === 'ContextMenu' || (ev.key === 'F10' && ev.shiftKey))) return;
    const it = appRows.get(tr.dataset.app);
    if (!it) return;
    ev.preventDefault();
    const b = tr.getBoundingClientRect();
    selApps.contextSelect(tr.dataset.app);
    openAppMenu(it, Math.round(b.left + 24), Math.round(b.bottom), tr);
  }, { signal: ac.signal });

  let drawnSig = null;
  const signature = () => [mode, shell.tab(), ctx?.kind, ctx?.dev?.id ?? ctx?.app?.key ?? ctx?.imp?.name ?? ctx?.title, ctx?.release?.tag, keyOf(ctx?.asset)].join('|');
  function draw() {
    const top = body.scrollTop;
    const was = drawnSig;
    drawBody();
    drawnSig = signature();
    if (drawnSig === was && top > 0) body.scrollTop = top;
  }
  function drawBody() {
    fwTable?.destroy(); fwTable = null;
    shownFiles = new Map();
    appRows.clear();
    sel.clear();
    selApps.clear();
    if (mode === 'info' || !ctx || ctx.kind !== 'device' || shell.tab() !== 'general') releaseImage();
    if (mode === 'info') { body.replaceChildren(); return; }
    if (!ctx) { body.replaceChildren(el('div', 'props-empty', { text: t('Wähle links eine Applikation oder eine Gruppe, um ihre Eigenschaften zu sehen.') })); return; }
    const title = ctx.kind === 'group' ? ctx.title : ctx.kind === 'import' ? ctx.imp.name : ctx.kind === 'device' ? ctx.dev.name : ctx.app.label ?? ctx.app.key;
    const sub = ctx.kind === 'device' ? ctx.dev.id : '';
    const text = ctx.kind === 'app' ? ctx.app.description : '';
    if (shell.tab() === 'apps') { body.replaceChildren(...deviceAppsPane()); selApps.sync(); return; }
    if (shell.tab() !== 'general') { body.replaceChildren(...devices()); return; }
    const pic = ctx.kind === 'device' ? imageNode(ctx.dev) : null;
    body.replaceChildren(...(pic ? [pic] : []), el('div', 'details-head', {}, el('h2', '', { text: title }), ...(sub ? [el('div', 'muted', {}, sub)] : []), ...(text ? [el('p', 'catalog-props-text', { text })] : [])), ...general());
  }
  let mode = 'releases';
  function setMode(next) {
    if (next === mode) return;
    mode = next;
    shell.setTabs(next === 'info' ? INFO_TABS : next === 'device' ? deviceTabs() : TABS, { persist: next === 'releases' });
    draw();
    if (current()) probe(current());
  }
  const deviceTabs = () => (ctx?.kind === 'device' ? [TABS[0], APPS_TAB] : [TABS[0]]);
  function show(next) {
    if (next?.kind !== 'device' || next.dev.id !== ctx?.dev?.id) appPickKey = null;
    ctx = next;
    if (mode === 'device' && deviceTabs().length !== shell.tabCount()) shell.setTabs(deviceTabs(), { persist: false, keepTab: true });
    draw();
    if (current()) probe(current());
  }
  show(null);
  return { element, rail, show, setMode, loadAsset: (a) => load(a),
    tab: () => shell.tab(), appPick: () => appPickKey,
    setAppPick(key) { if (!alive || key === appPickKey) return; appPickKey = key; if (shell.tab() === 'apps') draw(); }, scrollTop: () => body.scrollTop, setScrollTop: (y) => { body.scrollTop = y; },
    setTab(id) { if (alive && shell.selectTab(id)) { draw(); if (current()) probe(current()); } },
    destroy() { alive = false; releaseImage(); off(); ac.abort(); fwTable?.destroy(); sel.destroy(); selApps.destroy(); shell.destroy(); } };
}

import { el } from './dom.js';
import { t, pt, locale } from './i18n.js';
import { createColumnTable } from './column-table.js';
import { createContextMenu } from './context-menu.js';
import { createTableSelection } from './table-select.js';
import { createToolMenu } from './tool-menu.js';
import { ask } from './dialog.js';
import { fmtSize } from './import-dialog.js';
import { etsVersionText } from '../core/schema-ets-version.js';
import { createProgressItem, setProgressStep, rowProgress } from './row-progress.js';
import { createToolbarFit } from './toolbar-fit.js';

export const masterSchemaText = (n) => { const v = etsVersionText(n, t); return v ? t('{schema} (ETS {version})', { schema: n, version: v }) : String(n); };
const dateText = (v) => { const d = v ? new Date(v) : null; return d && !Number.isNaN(d.getTime()) ? d.toLocaleString(locale(), { dateStyle: 'short', timeStyle: 'short' }) : ''; };
const defaultErrorText = (e) => e?.message ?? String(e);
const defaultShowError = (text) => ask(text, { title: t('Fehler'), icon: 'alert-circle-outline', buttons: [{ label: t('OK'), value: true, primary: true }] });

export function createMasterSection({ api, sectionHead, errorText = defaultErrorText, showError = defaultShowError, purpose = 'editor' } = {}) {
  let rows = [];
  let maxBytes = null;
  let selected = null;
  let table = null;
  let destroyed = false;
  let seq = 0;
  const loading = new Map();
  const menu = createContextMenu();
  const toolMenu = createToolMenu();

  const row = (n) => rows.find((r) => r.schema === n) ?? null;
  const visible = () => rows.filter((r) => r.present || loading.has(r.schema));
  const current = () => (selected == null ? null : row(selected));
  const has = (r) => !!r?.present;
  const busy = (r) => !!r && loading.has(r.schema);
  const report = (e) => { if (!destroyed) showError(errorText(e)); };

  const btn = (action, icon, label, title) => el('button', 'tool-btn', { type: 'button', 'data-action': action, title: title ?? label, 'aria-label': label }, el('span', `mdi mdi-${icon}`), el('span', 'tool-btn-text', { text: label }));
  const loadBtn = el('button', 'tool-btn', { type: 'button', 'data-action': 'master-load', 'aria-haspopup': 'menu', title: t('Master eines Schemas von update.knx.org laden (ein vorhandener wird ersetzt)') },
    el('span', 'mdi mdi-cloud-download-outline'), el('span', 'tool-btn-text', { text: t('Aus Internet laden') }), el('span', 'mdi mdi-chevron-down'));
  const uploadBtn = btn('master-upload', 'upload-outline', t('Hochladen'), t('knx_master.xml hochladen (das Schema wird aus der Datei erkannt)'));
  const downloadBtn = btn('master-download', 'download-outline', pt('Master', 'Herunterladen'), t('Master als Datei speichern'));
  const removeBtn = btn('master-remove', 'delete-outline', t('Entfernen'));
  const fileInput = el('input', '', { type: 'file', accept: '.xml', hidden: '', 'data-action': 'master-file' });
  const toolbar = el('div', 'cat-toolbar', {}, loadBtn, uploadBtn, downloadBtn, el('span', 'tool-sep'), removeBtn, fileInput);
  const bar = el('div', 'cat-top settings-keyring-bar', {}, toolbar);
  [loadBtn.dataset.fitPrio, uploadBtn.dataset.fitPrio, downloadBtn.dataset.fitPrio, removeBtn.dataset.fitPrio] = ['3', '2', '1', '0'];
  const toolFit = createToolbarFit(toolbar, { room: () => bar.clientWidth });
  const box = el('div', 'settings-master-table');
  const list = el('div', 'settings-master-list', {}, bar, box);

  const can = (r) => ({ load: !!r && !busy(r), download: has(r) && !busy(r), remove: has(r) && !busy(r) });
  const schemaLabel = (n) => { const v = etsVersionText(n, t); return v ? t('Schema {n} (ETS {version})', { n, version: v }) : t('Schema {n}', { n }); };
  const loadItems = () => [...rows].sort((a, b) => a.schema - b.schema).map((r) => ({ kind: `load-${r.schema}`, action: `load-${r.schema}`, icon: 'database-outline', label: schemaLabel(r.schema), disabled: loading.has(r.schema) }));
  function sync() {
    const c = can(current());
    downloadBtn.disabled = !c.download;
    removeBtn.disabled = !c.remove;
  }

  const stateCell = (r) => {
    if (loading.has(r.schema)) return rowProgress(loading.get(r.schema));
    const [cls, icon, text] = ['ok', 'check-circle-outline', t('vorhanden')];
    return el('span', `row-progress is-${cls}`, { title: text, 'data-state': cls },
      el('span', `row-progress-icon mdi mdi-${icon}`, { 'aria-hidden': 'true' }), el('span', 'row-progress-text', { text }));
  };
  const config = () => ({
    simple: true, cls: 'data-table project-devices-table settings-master-cols', fitCells: true, lead: true,
    columns: [
      { key: 'schema', title: t('Schema'), sample: t('{schema} (ETS {version})', { schema: '99', version: t('ab {version}', { version: '6.2' }) }) },
      { key: 'version', title: t('Version'), sample: '1747' },
      { key: 'date', title: t('Stand'), sample: dateText(new Date(2026, 10, 2, 14, 31)) },
      { key: 'size', title: t('Größe'), sample: '1.134 KiB' },
      { key: 'state', title: t('Zustand'), grow: 2, sample: t('vorhanden') },
    ],
    items: visible(), emptyText: t('Noch kein Master geladen.'), onChange: redraw, defaultSort: { key: 'schema', dir: 1 },
    value: (r, k) => ({ schema: r.schema, version: Number(r.version) || 0, date: r.present ? String(r.fetchedAt ?? '') : '', size: r.present ? r.size ?? 0 : -1, state: loading.has(r.schema) ? 0 : has(r) ? 2 : 1 })[k],
    row: (r) => {
      const tr = el('tr', r.schema === selected ? 'selected' : '', { 'data-schema': String(r.schema), tabindex: '-1' });
      return { tr, lead: el('span', 'mdi mdi-database-outline', { 'aria-hidden': 'true' }), cells: { schema: masterSchemaText(r.schema), version: has(r) ? String(r.version ?? '') : '', date: has(r) ? dateText(r.fetchedAt) : '', size: has(r) && Number.isFinite(r.size) ? fmtSize(r.size) : '', state: stateCell(r) } };
    },
  });
  function redraw() {
    if (destroyed) return;
    if (selected != null && !visible().some((r) => r.schema === selected)) selected = null;
    if (!table) table = createColumnTable(box, config()); else table.update(config());
    sel.sync();
    sync();
  }

  async function reload() {
    const mine = ++seq;
    let r;
    try { r = await api.list(); } catch (e) { if (mine === seq) report(e); return; }
    if (destroyed || mine !== seq) return;
    rows = r?.schemas ?? [];
    maxBytes = Number.isFinite(r?.maxBytes) ? r.maxBytes : maxBytes;
    redraw();
  }
  const setRow = (entry) => {
    const i = rows.findIndex((r) => r.schema === entry.schema);
    if (i >= 0) rows[i] = entry; else rows.push(entry);
  };
  async function load(n) {
    if (loading.has(n)) return;
    const item = createProgressItem([{ id: 'dl', label: 'Laden' }]);
    setProgressStep(item, 'dl', { state: 'running', text: t('wird geladen …') });
    loading.set(n, item);
    redraw();
    try {
      const entry = await api.load(n);
      if (destroyed) return;
      ++seq;
      if (entry) setRow(entry);
    } catch (e) {
      if (destroyed) return;
      report(e);
    }
    loading.delete(n);
    redraw();
  }
  async function upload(file) {
    if (maxBytes != null && file.size > maxBytes) { showError(t('Die Datei ist zu groß (höchstens {max}).', { max: fmtSize(maxBytes) })); return; }
    try {
      const r = await api.upload(file);
      if (destroyed) return;
      await reload();
      if (destroyed || r?.schema == null) return;
      selected = r.schema;
      sel.set({ ids: [r.schema], active: r.schema, anchor: r.schema });
      redraw();
    } catch (e) { report(e); }
  }
  async function download(n) {
    try {
      const { blob, name } = await api.download(n);
      if (destroyed) return;
      const a = el('a', '', { href: URL.createObjectURL(blob), download: name });
      document.body.append(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 0);
    } catch (e) { report(e); }
  }
  async function remove(n) {
    if (!has(row(n)) || loading.has(n)) return;
    const yes = await ask(t('Master für Schema {n} entfernen? Er wird bei Bedarf neu geladen.', { n }), { title: t('Master entfernen'), kind: 'danger', icon: 'alert-outline', buttons: [{ label: t('Ja'), value: true }, { label: t('Nein'), value: false, primary: true }] });
    if (!yes || destroyed) return;
    try {
      await api.remove(n);
      if (destroyed) return;
      ++seq;
      setRow({ schema: n, present: false });
      redraw();
    } catch (e) { report(e); }
  }

  const menuItems = (r) => {
    const c = can(r);
    const loadItem = r
      ? { action: 'load', icon: 'cloud-download-outline', label: t('Aus Internet laden'), disabled: !c.load }
      : { icon: 'cloud-download-outline', label: t('Aus Internet laden'), items: loadItems().map((i) => ({ action: i.action, icon: i.icon, label: i.label, disabled: i.disabled })) };
    return [
      loadItem,
      { separator: true },
      { action: 'download', icon: 'download-outline', label: pt('Master', 'Herunterladen'), disabled: !c.download },
      { separator: true },
      { action: 'remove', icon: 'delete-outline', label: t('Entfernen'), shortcut: 'delete', disabled: !c.remove },
    ];
  };
  function run(action) {
    const r = current();
    if (action?.startsWith('load-')) { load(Number(action.slice(5))); return; }
    if (!r) return;
    if (action === 'load') load(r.schema);
    else if (action === 'download') download(r.schema);
    else if (action === 'remove') remove(r.schema);
  }
  const openMenu = (e) => menu.open(menuItems(current()), e.clientX, e.clientY, run, { target: e.target });
  const sel = createTableSelection(box, {
    attr: 'data-schema', multi: false, parseId: Number,
    onChange: ({ active }) => { selected = active; sync(); },
    onContextMenu: (id, e) => { e.preventDefault(); openMenu(e); },
    keyHandlers: { onDelete: () => { if (can(current()).remove) remove(selected); } },
  });

  const ac = new AbortController();
  const on = (target, type, fn) => target.addEventListener(type, fn, { signal: ac.signal });
  on(loadBtn, 'click', () => { const items = loadItems(); if (items.length) toolMenu.open({ anchor: loadBtn, owner: loadBtn, focus: true, items, onPick: (k) => load(Number(k.slice(5))) }); });
  on(uploadBtn, 'click', () => fileInput.click());
  on(downloadBtn, 'click', () => run('download'));
  on(removeBtn, 'click', () => run('remove'));
  on(fileInput, 'change', () => { const f = fileInput.files?.[0]; fileInput.value = ''; if (f) upload(f); });
  on(box, 'contextmenu', (e) => {
    if (e.defaultPrevented || e.target.closest?.('thead, tbody tr')) return;
    e.preventDefault();
    sel.clear();
    openMenu(e);
  });

  const hint = purpose === 'virtual'
    ? t('Der KNX-Master (knx_master.xml) enthält die Stammdaten (Datentypen, Medien, Hersteller …) für den Download der Testgeräte als ETS-Fassung; je Projektschema gibt es einen. Er wird bei Bedarf automatisch von update.knx.org geladen; bringt eine eingelesene knxprod einen neueren mit, wird dieser übernommen. Hier lässt er sich aus dem Internet laden, hochladen, herunterladen oder entfernen.')
    : t('Der KNX-Master (knx_master.xml) enthält die Stammdaten (Datentypen, Medien, Hersteller …) für den Export und die Ansicht; je Projektschema gibt es einen. Er wird bei Bedarf automatisch von update.knx.org geladen; bringt eine eingelesene knxprod oder ein importiertes Projekt einen neueren mit, wird dieser übernommen. Hier lässt er sich aus dem Internet laden, hochladen, herunterladen oder entfernen.');
  const element = el('section', 'settings-section settings-master', { 'data-section': 'master' },
    sectionHead('database-outline', t('KNX-Master')),
    el('p', 'settings-hint', { text: hint }),
    list);

  redraw();
  reload();

  return {
    element,
    reload,
    destroy() {
      if (destroyed) return;
      destroyed = true;
      ++seq;
      ac.abort();
      toolFit.destroy();
      menu.destroy?.();
      toolMenu.destroy?.();
      sel.destroy();
      table?.destroy();
      table = null;
      element.remove();
    },
  };
}

import { el } from './dom.js';
import { t, tn } from './i18n.js';
import { linkEffect } from './drag-effect.js';
import { N_ } from '../core/i18n.js';
import { createColumnTable } from './column-table.js';
import { SECURE_COLUMN } from './project-pane.js';
import { assocSecureCell } from './secure-shield.js';
import { singleLine } from '../core/format.js';
import { compileQuery } from '../core/search-query.js';
import { createContextMenu } from './context-menu.js';
import { createTableSelection } from './table-select.js';
import { askForm } from './form-dialog.js';
import { isGaDrag, gaDragIds } from './topology-tree.js';

const TUNNEL_ASSOC_COLUMNS = [
  SECURE_COLUMN,
  { key: 'ga', title: N_('Gruppenadresse') },
  { key: 'description', title: N_('Beschreibung') },
  { key: 'dpt', title: N_('Datentyp') },
  { key: 'central', title: N_('Zentralfunktion') },
];
const tcols = (cols) => cols.map((c) => ({ ...c, title: c.fixed ? c.title : t(c.title) }));
const gaKey = (a) => String(a ?? '').split(/[/.]/).map((x) => x.padStart(5, '0')).join('/');

export function createTunnelAssocs(host, { linkDrag = null, readonly = false, lock = null, onDropGas = null, onUnlink = null, tools = null, targets = null, onCopy = null } = {}) {
  const box = el('div', 'tunnel-assocs', {});
  const list = el('div', 'tunnel-assocs-list');
  const empty = el('p', 'project-devices-empty');
  box.append(list, empty);
  host.replaceChildren(box);
  let table = null;
  let alive = true;
  let state = { rows: [], search: '' };
  const menu = createContextMenu();
  const isRO = () => (typeof readonly === 'function' ? !!readonly() : !!readonly);
  const lockOf = () => ((typeof lock === 'function' ? lock() : lock) ?? { disabled: false, title: '' });
  const editable = () => !isRO() && !lockOf().disabled && !!onUnlink;
  const copyTargets = () => (targets?.() ?? []);
  const canCopy = () => editable() && !!onCopy;
  const canDrop = () => !isRO() && !lockOf().disabled && !!onDropGas;
  if (onDropGas) {
    box.addEventListener('dragover', (e) => {
      if (!canDrop() || !isGaDrag(e.dataTransfer)) return;
      const ok = linkDrag ? linkDrag.accept(e) : (e.preventDefault(), (e.dataTransfer.dropEffect = linkEffect()), true);
      box.classList.toggle('is-link-target', !!ok);
    });
    box.addEventListener('dragleave', (e) => { if (!box.contains(e.relatedTarget)) box.classList.remove('is-link-target'); });
    box.addEventListener('drop', (e) => {
      box.classList.remove('is-link-target');
      if (!canDrop() || !isGaDrag(e.dataTransfer) || e.ctrlKey || e.shiftKey || e.metaKey || e.altKey) return;
      e.preventDefault();
      const ids = gaDragIds(e.dataTransfer);
      if (ids.length) onDropGas(ids);
    });
  }
  const allIds = () => state.rows.map((r) => r.id);
  async function unlink(ids, { ask = ids.length > 1 } = {}) {
    if (!alive || !editable() || !ids.length) return;
    if (ask) {
      const yes = await askForm({
        title: t('Assoziationen trennen'), icon: 'link-variant-off',
        text: tn(ids.length, '1 Assoziation des Tunnels wirklich trennen?', '{n} Assoziationen des Tunnels wirklich trennen?'),
        choices: [{ label: t('Trennen'), value: true, danger: true }, { label: t('Abbrechen'), value: null }],
      });
      if (!yes || !alive) return;
    }
    onUnlink(ids);
  }
  async function copy(ids) {
    if (!alive || !canCopy() || !ids.length || !copyTargets().length) return;
    const v = await askForm({
      title: t('Auf anderen Tunnel kopieren'), icon: 'content-copy', okLabel: t('Kopieren'),
      fields: [{ key: 'target', label: t('Ziel'), type: 'select', value: '*', options: [{ value: '*', label: t('Alle anderen Tunnel') }, ...copyTargets()] }],
      note: tn(ids.length, '1 Assoziation wird kopiert. Fehlende kommen beim Ziel dazu, vorhandene bleiben.', '{n} Assoziationen werden kopiert. Fehlende kommen beim Ziel dazu, vorhandene bleiben.'),
    });
    if (v && alive) onCopy(ids, v.target);
  }
  const selection = createTableSelection(list, {
    attr: 'data-ga', rowSel: 'tbody tr[data-ga]',
    keyHandlers: {
      readonly: () => !editable(),
      onDelete: (tr) => {
        if (!alive || !editable() || !tr.classList.contains('selected')) return false;
        unlink(selection.ids());
        return true;
      },
    },
    onContextMenu: (id, e) => {
      if (!editable()) return;
      e.preventDefault();
      const ids = selection.ids();
      menu.open([
        { action: 'unlink', icon: 'link-variant-off', label: t('Trennen'), shortcut: 'delete' },
        ...(onCopy ? [{ action: 'copy', icon: 'content-copy', label: t('Auf anderen Tunnel kopieren …'), disabled: !copyTargets().length }] : []),
      ], e.clientX, e.clientY, (action) => { if (action === 'unlink') unlink(ids); else if (action === 'copy') copy(ids); });
    },
  });

  const toolBtn = (key, icon, run) => {
    const btn = el('button', 'tool-btn icon-only', { type: 'button', 'data-assoc-tool': key }, el('span', `mdi mdi-${icon}`));
    btn.addEventListener('click', run);
    return btn;
  };
  const btnAll = tools ? toolBtn('unlink-all', 'link-variant-off', () => unlink(allIds(), { ask: true })) : null;
  const btnCopy = tools && onCopy ? toolBtn('copy-all', 'content-copy', () => copy(allIds())) : null;
  function syncTools() {
    if (!tools) return;
    const show = !isRO() && !!onUnlink;
    tools.hidden = !show;
    if (!show) { tools.replaceChildren(); return; }
    if (btnAll.parentNode !== tools) tools.replaceChildren(btnAll, ...(btnCopy ? [btnCopy] : []));
    const locked = lockOf().disabled;
    btnAll.disabled = locked || !state.rows.length;
    btnAll.title = btnAll.ariaLabel = t('Alle trennen');
    if (btnCopy) {
      btnCopy.disabled = locked || !state.rows.length || !copyTargets().length;
      btnCopy.title = btnCopy.ariaLabel = t('Alle kopieren …');
    }
  }

  const SEARCH_FIELDS = ['address', 'name', 'description', 'dpt', 'central'].map((key) => ({ key, kind: 'text' }));
  function render() {
    if (!alive) return;
    const q = compileQuery(state.search ?? '', SEARCH_FIELDS, { named: false });
    const rows = q.empty ? state.rows : state.rows.filter((r) => q.match((k) => r[k]));
    const props = {
      storeKey: 'openknx.cols.tunnelassocs', cls: 'data-table project-devices-table project-assocs-table tunnel-assocs-table', columns: tcols(TUNNEL_ASSOC_COLUMNS), items: rows, lead: true, fitCells: true,
      search: q.empty ? null : { query: q, fields: { ga: { field: ['address', 'name'], sep: null }, description: 'description', dpt: 'dpt', central: 'central' } },
      emptyKeys: state.rows.some((r) => r.secure) ? null : new Set(['secure']),
      value: (r, k) => (k === 'ga' ? gaKey(r.address) : k === 'secure' ? (r.secure ? 1 : 0) : String(r[k] ?? '').toLocaleLowerCase('de')),
      defaultSort: { key: 'ga', dir: 1 },
      onChange: render,
      row: (r) => {
        const tr = el('tr', selection.has(r.id) ? 'selected' : '', { 'data-ga': r.id, tabindex: '-1' });
        return {
          tr,
          cells: { secure: r.secure ? assocSecureCell() : '', ga: singleLine(`${r.address} ${r.name ?? ''}`.trim()), description: r.description ?? '', dpt: r.dpt ?? '', central: r.central ?? '' },
          lead: el('span', 'mdi mdi-view-grid-outline is-ga'),
        };
      },
    };
    if (table) table.update(props); else table = createColumnTable(list, props);
    selection.prune(state.rows.map((r) => r.id));
    selection.sync();
    syncTools();
    box.title = lockOf().disabled ? lockOf().title : '';
    empty.textContent = state.rows.length ? t('Keine Assoziation passt zur Suche.') : !canDrop() ? t('Keine Assoziationen.') : t('Keine Assoziationen – Gruppenadressen per Drag & Drop mit dem Tunnel verknüpfen.');
    empty.hidden = rows.length > 0;
    list.append(empty);
  }

  return {
    attached: () => box.parentNode === host,
    update(next = {}) { state = { ...state, ...next }; render(); },
    destroy() { alive = false; selection.destroy(); if (tools) { tools.replaceChildren(); tools.hidden = true; } menu.destroy?.(); table?.destroy?.(); table = null; box.remove(); },
  };
}

import { el, onDoubleClick } from './dom.js';
import { t } from './i18n.js';
import { linkEffect } from './drag-effect.js';
import { N_ } from '../core/i18n.js';
import { createColumnTable } from './column-table.js';
import { SECURE_COLUMN } from './project-pane.js';
import { assocSecureCell } from './secure-shield.js';
import { singleLine } from '../core/format.js';
import { compileQuery } from '../core/search-query.js';
import { createContextMenu } from './context-menu.js';
import { wireTableKeys } from './table-keys.js';
import { isTunnelDrag, tunnelDragItems } from './topology-tree.js';

const gaBusifColumns = () => [
  SECURE_COLUMN,
  { key: 'iface', title: N_('Schnittstelle') },
  { key: 'device', title: N_('Gerät') },
  { key: 'product', title: N_('Produkt') },
  { key: 'app', title: N_('Applikation') },
  { key: 'count', title: N_('Anzahl') },
  { key: 'description', title: N_('Beschreibung') },
];
const ifaceText = (r) => `${r.address ?? ''} ${r.name ?? ''}`.trim();
const SEARCH_FIELDS = ['iface', 'device', 'product', 'app', 'count', 'description'].map((key) => ({ key, kind: 'text' }));
const SEARCH_COLUMNS = Object.fromEntries(SEARCH_FIELDS.map((f) => [f.key, f.key]));
const tcols = (cols) => cols.map((c) => ({ ...c, title: c.fixed ? c.title : t(c.title) }));
const addrKey = (a) => String(a ?? '').split('.').map((x) => (/^\d+$/.test(x) ? x.padStart(5, '0') : '99999')).join('.');

export function createGaBusif(host, { linkDrag = null, readonly = false, lock = null, onDropTunnels = null, onUnlink = null, onOpen = null } = {}) {
  const box = el('div', 'ga-busif', {});
  const list = el('div', 'ga-busif-list');
  const empty = el('p', 'project-devices-empty');
  box.append(list, empty);
  host.replaceChildren(box);
  let table = null;
  let alive = true;
  let state = { rows: [], search: '', label: '' };
  let selected = null;
  const menu = createContextMenu();
  const isRO = () => (typeof readonly === 'function' ? !!readonly() : !!readonly);
  const lockOf = () => ((typeof lock === 'function' ? lock() : lock) ?? { disabled: false, title: '' });
  const editable = () => !isRO() && !lockOf().disabled && !!onUnlink;
  const canDrop = () => !isRO() && !lockOf().disabled && !!onDropTunnels;
  const rowOf = (key) => state.rows.find((r) => r.key === key);
  if (onDropTunnels) {
    box.addEventListener('dragover', (e) => {
      if (!canDrop() || !isTunnelDrag(e.dataTransfer)) return;
      const ok = linkDrag ? linkDrag.accept(e) : (e.preventDefault(), (e.dataTransfer.dropEffect = linkEffect()), true);
      box.classList.toggle('is-link-target', !!ok);
    });
    box.addEventListener('dragleave', (e) => { if (!box.contains(e.relatedTarget)) box.classList.remove('is-link-target'); });
    box.addEventListener('drop', (e) => {
      box.classList.remove('is-link-target');
      if (!canDrop() || !isTunnelDrag(e.dataTransfer) || e.ctrlKey || e.shiftKey || e.metaKey || e.altKey) return;
      e.preventDefault();
      const items = tunnelDragItems(e.dataTransfer);
      if (items.length) onDropTunnels(items);
    });
  }
  const keys = wireTableKeys(list, {
    rowSel: 'tbody tr[data-tunnel]', readonly: () => !editable(),
    onOpen: (tr) => { const r = rowOf(tr.dataset.tunnel); if (!alive || !r || !onOpen) return false; onOpen(r); return true; },
    onDelete: (tr) => {
      const r = rowOf(tr.dataset.tunnel);
      if (!alive || !r || !editable() || !tr.classList.contains('selected')) return false;
      onUnlink(r);
      return true;
    },
  });

  function render() {
    if (!alive) return;
    const q = compileQuery(state.search ?? '', SEARCH_FIELDS, { named: false });
    const rows = q.empty ? state.rows : state.rows.filter((r) => q.match((k) => (k === 'iface' ? ifaceText(r) : r[k])));
    const props = {
      storeKey: 'openknx.cols.gabusif', cls: 'data-table project-devices-table project-assocs-table ga-busif-table', columns: tcols(gaBusifColumns()), items: rows, lead: true, fitCells: true,
      search: q.empty ? null : { query: q, fields: SEARCH_COLUMNS },
      emptyKeys: state.rows.some((r) => r.secure) ? null : new Set(['secure']),
      value: (r, k) => (k === 'iface' ? `${addrKey(r.address)} ${String(r.name ?? '').toLocaleLowerCase('de')}` : k === 'count' ? Number(r.count ?? 0) : k === 'secure' ? (r.secure ? 1 : 0) : String(r[k] ?? '').toLocaleLowerCase('de')),
      defaultSort: { key: 'iface', dir: 1 },
      onChange: render,
      row: (r) => {
        const tr = el('tr', r.key === selected ? 'selected' : '', { 'data-tunnel': r.key, tabindex: '-1' });
        const select = () => { selected = r.key; for (const x of list.querySelectorAll('tr[data-tunnel]')) x.classList.toggle('selected', x === tr); };
        tr.addEventListener('click', select);
        onDoubleClick(tr, () => onOpen?.(r));
        tr.addEventListener('contextmenu', (e) => {
          if (!editable()) {
            if (!isRO() || !onOpen) return;
            e.preventDefault();
            select();
            menu.open([{ action: 'open', icon: 'folder-open-outline', label: t('Öffnen'), shortcut: 'open', gesture: 'dblclick' }], e.clientX, e.clientY, (action) => { if (action === 'open') onOpen(r); }, { target: e.target });
            return;
          }
          e.preventDefault();
          select();
          menu.open([...(onOpen ? [{ action: 'open', icon: 'folder-open-outline', label: t('Öffnen'), shortcut: 'open', gesture: 'dblclick' }, { separator: true }] : []), { action: 'unlink', icon: 'link-variant-off', label: t('Trennen'), shortcut: 'delete' }], e.clientX, e.clientY, (action) => { if (action === 'open') onOpen?.(r); else if (action === 'unlink') onUnlink(r); });
        });
        return {
          tr,
          cells: { secure: r.secure ? assocSecureCell() : '', iface: singleLine(ifaceText(r)), device: singleLine(r.device ?? ''), product: singleLine(r.product ?? ''), app: singleLine(r.app ?? ''), count: String(r.count ?? 0), description: singleLine(r.description ?? '') },
          lead: el('span', 'mdi mdi-power-plug-outline is-tunnel'),
        };
      },
    };
    if (table) table.update(props); else table = createColumnTable(list, props);
    box.title = lockOf().disabled ? lockOf().title : '';
    empty.textContent = state.rows.length ? t('Keine Busschnittstelle passt zur Suche.')
      : !canDrop() ? t('Keine Busschnittstellen.') : t('Keine Busschnittstellen – Tunnel per Drag & Drop mit der Gruppenadresse verknüpfen.');
    empty.hidden = rows.length > 0;
    list.append(empty);
  }

  return {
    update(next = {}) { state = { ...state, ...next }; render(); },
    destroy() { alive = false; keys.destroy?.(); menu.destroy?.(); table?.destroy?.(); table = null; box.remove(); },
  };
}

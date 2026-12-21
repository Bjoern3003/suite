import { el } from '../../shared/ui/dom.js';
import { t } from '../../shared/ui/i18n.js';
import { createColumnTable, columnState } from '../../shared/ui/column-table.js';
import { createTableSelection } from '../../shared/ui/table-select.js';
import { SORT_DEFAULT } from './devices-arrange.js';

export const COLS_KEY = 'openknx.cols.devicesTable';

const columnsOf = () => [
  { key: 'room', title: t('Raum'), grow: 1, minWidth: 80 },
  { key: 'name', title: t('Name'), grow: 2, minWidth: 100 },
  { key: 'desc', title: t('Beschreibung'), grow: 1, minWidth: 100 },
  { key: 'usb', title: t('USB'), grow: 0, sample: '/dev/ttyUSB0' },
  { key: 'pa', title: t('PA'), grow: 0, sample: '● 15.15.255' },
  { key: 'ip', title: t('IP-Adresse'), grow: 0, sample: '● 192.168.100.100' },
  { key: 'app', title: t('Applikation'), grow: 0, minWidth: 90, sample: 'RaumController' },
  { key: 'version', title: t('Version'), grow: 0, sample: '10.10.10 ●' },
];

const PROJECT_ONLY = new Set(['desc', 'room']);
export const tableSort = () => columnState(COLS_KEY, columnsOf(), SORT_DEFAULT, null, true).sort ?? SORT_DEFAULT;

export function createDevicesTable(host, { onSelect = () => {}, onOpen = () => {}, onMenu = () => {}, onRemove = () => {}, onSort = () => {}, menuItems = null } = {}) {
  const ac = new AbortController();
  const collapsed = new Set();
  let last = null;
  let ct = null;
  let alive = true;
  const deviceOf = new Map();
  let activeRow = null;
  const keyOf = (id) => deviceOf.get(id) ?? null;
  const rowOf = (key) => (key == null ? null : keyOf(activeRow) === key ? activeRow : [...deviceOf].find(([, k]) => k === key)?.[0] ?? null);

  const items = () => {
    const out = [];
    deviceOf.clear();
    for (const g of last.groups) {
      if (g.title !== null) out.push({ group: { title: g.title, count: null, depth: 0, collapsed: collapsed.has(g.key), onToggle: () => { if (collapsed.has(g.key)) collapsed.delete(g.key); else collapsed.add(g.key); redraw(); } } });
      if (g.title === null || !collapsed.has(g.key)) for (const n of g.nodes) { const id = `${g.key}|${n.key}`; deviceOf.set(id, n.key); out.push({ node: n, id }); }
    }
    return out;
  };
  const row = (it) => {
    if (it.group) return { group: it.group };
    return { tr: el('tr', 'devices-row', { 'data-row': it.id, 'data-key': it.node.key, tabindex: '-1' }), cells: last.cellsOf(it.node) };
  };
  const decorate = () => {
    const sort = tableSort();
    for (const th of ct.table.querySelectorAll('thead th[data-key]')) {
      th.tabIndex = 0;
      th.setAttribute('aria-sort', th.dataset.key === sort?.key ? (sort.dir > 0 ? 'ascending' : 'descending') : 'none');
    }
  };
  host.addEventListener('keydown', (e) => {
    const th = e.target.closest?.('thead th[data-key]');
    if (th && e.target === th && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); th.click(); }
  }, { signal: ac.signal });
  const props = () => ({ items: items(), columns: columnsOf(), menuItems, emptyKeys: last.mode === 'project' ? null : PROJECT_ONLY });
  function redraw() {
    if (!alive || !last) return;
    if (!ct) ct = createColumnTable(host, { storeKey: COLS_KEY, cls: 'data-table devices-table', ...props(), value: () => '', defaultSort: SORT_DEFAULT, presorted: true, row, sessionSort: true, onChange: () => onSort() });
    else ct.update(props());
    decorate();
    const id = rowOf(last.selected);
    sel.set({ ids: id ? [id] : [], active: id, anchor: id });
    sel.sync();
  }

  const sel = createTableSelection(host, {
    attr: 'data-row', multi: false,
    onChange: ({ active, source }) => {
      if (active !== null) activeRow = active;
      if (source !== 'set' && source !== 'prune' && active !== null && last) { const key = keyOf(active); last = { ...last, selected: key }; onSelect(key); }
    },
    onOpen: (id) => onOpen(keyOf(id)),
    onContextMenu: (id, e, tr) => { e.preventDefault(); onMenu(e.clientX, e.clientY, keyOf(id), e.target.closest?.('td[class^="c-"]') ?? tr.querySelector('td.c-name') ?? tr); },
    keyHandlers: { onOpen: (tr) => { onOpen(tr.dataset.key); }, onDelete: (tr) => onRemove(tr.dataset.key) },
  });
  host.addEventListener('keydown', (e) => {
    if (!(e.key === 'ContextMenu' || (e.key === 'F10' && e.shiftKey)) || !e.target.matches?.('tr.devices-row')) return;
    e.preventDefault();
    const tr = e.target;
    const box = tr.getBoundingClientRect();
    sel.contextSelect(tr.dataset.row);
    onMenu(Math.round(box.left + 24), Math.round(box.bottom), tr.dataset.key, tr.querySelector('td.c-name') ?? tr);
  }, { signal: ac.signal });

  return {
    draw(next) { last = next; redraw(); },
    select(key) { if (!last) return; last = { ...last, selected: key }; const id = rowOf(key); sel.set({ ids: id ? [id] : [], active: id, anchor: id }); },
    destroy() { if (!alive) return; alive = false; ac.abort(); sel.destroy(); ct?.destroy(); ct = null; },
  };
}

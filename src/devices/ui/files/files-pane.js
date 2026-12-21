import { el } from '../../../shared/ui/dom.js';
import { t } from '../../../shared/ui/i18n.js';
import { columnState, wireColumns } from '../../../shared/ui/column-table.js';
import { createTableSelection } from '../../../shared/ui/table-select.js';
import { navTarget, scrollRowIntoView } from '../../../shared/ui/table-keys.js';
import { mod, isContextClick, isOpenKey } from '../../../shared/ui/keys.js';
import { createTableState, syncKeep } from '../../../shared/ui/loading-box.js';
import { byteText, dateText } from './files-model.js';

const UP = '..';
const COLS_KEY = 'openknx.cols.files';
const COLUMNS = [{ key: 'name', title: 'Name', w: 280 }, { key: 'size', title: 'Größe', w: 90 }, { key: 'date', title: 'Änderung', w: 150 }];

const isOs = (dt) => Array.from(dt?.types ?? []).includes('Files');
function osFiles(dt) {
  const out = [];
  for (let i = 0; i < (dt?.files?.length ?? 0); i += 1) {
    if (dt.items?.[i]?.webkitGetAsEntry?.()?.isDirectory) continue;
    out.push(dt.files[i]);
  }
  return out;
}

export function createPane({ side, title, columns = { size: true, date: false }, acceptsDrop = () => false, on = {} }) {
  const ac = new AbortController();
  const { signal } = ac;
  let view = { crumbs: [], entries: [], up: false, loading: false, error: null, message: null };
  let cursor = null;
  let sel = null;

  const nameBtn = el('button', 'files-pane-name', { type: 'button', text: title, title });
  nameBtn.addEventListener('click', () => { const root = view.crumbs[0]?.path; if (root !== undefined) on.crumb?.(root); }, { signal });
  const path = el('span', 'files-crumbs-path', { 'data-no-overlay-scrollbar': '' });
  const crumbsEnd = el('span', 'files-crumbs-end');
  const crumbs = el('nav', 'files-crumbs', { 'aria-label': t('Pfad') }, nameBtn, path, crumbsEnd);
  const bar = el('div', 'files-pane-bar', { role: 'toolbar', 'aria-label': t('Dateibefehle') });
  const body = el('div', 'files-pane-body', { tabindex: '0', role: 'group', 'aria-label': title });
  const main = el('div', 'files-pane-main', {}, body);
  const element = el('section', 'files-pane', { 'data-side': side }, el('header', 'files-pane-head', {}, crumbs, bar), main);

  const sortValue = { name: (e) => String(e.name).toLowerCase(), size: (e) => (Number.isFinite(e.size) ? e.size : -1), date: (e) => (Number.isFinite(e.mtime) ? e.mtime : (Date.parse(e.mtime) || 0)) };
  let curSort = null;
  let memo = { entries: null, sort: null, list: [] };
  const visible = () => {
    const s = curSort;
    const get = s && sortValue[s.key];
    if (!get) return view.entries;
    if (memo.entries === view.entries && memo.sort === s) return memo.list;
    const rank = (e) => (e.type === 'dir' ? 0 : 1);
    const list = [...view.entries].sort((a, b) => rank(a) - rank(b) || (s.dir < 0 && rank(a) === rank(b) ? -1 : 1) * (get(a) < get(b) ? -1 : get(a) > get(b) ? 1 : 0));
    memo = { entries: view.entries, sort: s, list };
    return list;
  };
  const allCols = () => COLUMNS.filter((c) => c.key === 'name' || columns[c.key]).map((c) => ({ ...c, title: t(c.title) }));
  const colState = () => columnState(`${COLS_KEY}${side === 'local' ? 'Local' : 'Device'}`, allCols());
  let wired = null;
  function buildTable(rows) {
    wired?.destroy();
    const st = colState();
    const all = allCols();
    const byKey = new Map(all.map((c) => [c.key, c]));
    const cols = st.order.filter((k) => !st.hidden.has(k)).map((k) => byKey.get(k));
    const widthOf = (c) => st.widths[c.key] ?? c.w;
    const table = el('table', 'data-table files-table');
    const colEls = new Map(cols.map((c) => [c.key, el('col', '', { style: `width:${widthOf(c)}px` })]));
    const fitWidth = () => { table.style.width = `${cols.reduce((n, c) => n + widthOf(c), 0)}px`; };
    fitWidth();
    const ths = cols.map((c) => {
      const th = el('th', `files-col-${c.key} sortable`, { 'data-key': c.key }, el('span', '', { text: c.title }));
      if (st.sort?.key === c.key) th.append(el('span', `sort-arrow mdi mdi-menu-${st.sort.dir > 0 ? 'up' : 'down'}`));
      return th;
    });
    const thead = el('thead', '', {}, el('tr', '', {}, ...ths, el('th', 'fill')));
    wired = wireColumns(thead, st, all, {
      width: (th, c) => widthOf(c),
      setWidth: (c) => { colEls.get(c.key).style.width = `${st.widths[c.key]}px`; fitWidth(); },
      resetWidth: (c) => { colEls.get(c.key).style.width = `${c.w}px`; fitWidth(); },
      onChange: draw,
      onSort: (c, dir) => { st.sort = { key: c.key, dir: dir ?? (st.sort?.key === c.key ? -st.sort.dir : 1) }; st.save(); draw(); },
    });
    table.append(el('colgroup', '', {}, ...colEls.values(), el('col')), thead, el('tbody', '', {}, ...rows.map((r) => r(cols))));
    return table;
  }
  function rowOf(entry) {
    const isUp = entry === UP;
    const name = isUp ? UP : entry.name;
    const icon = isUp ? 'folder-arrow-up-outline' : entry.type === 'dir' ? 'folder-outline' : 'file-outline';
    const cellOf = {
      name: () => el('td', 'files-col-name', {}, el('span', `mdi mdi-${icon}`, { 'aria-hidden': 'true' }), el('span', 'files-entry-name', { text: name })),
      size: () => {
        if (isUp || entry.type === 'dir') return el('td', 'files-col-size');
        const state = view.sizeState?.(entry);
        if (state?.pending) return el('td', 'files-col-size', {}, el('span', 'mdi mdi-loading mdi-spin files-size-spinner', { role: 'img', title: t('Größe wird gelesen'), 'aria-label': t('Größe wird gelesen') }));
        return el('td', 'files-col-size', { text: view.sizeOf ? view.sizeOf(entry) : Number.isFinite(entry.size) ? byteText(entry.size) : '', ...(state?.error ? { title: state.error } : {}) });
      },
      date: () => el('td', 'files-col-date', { text: isUp ? '' : dateText(entry.mtime) }),
    };
    return (cols) => finishRow(entry, isUp, name, [...cols.map((c) => cellOf[c.key]()), el('td', 'fill')]);
  }
  function finishRow(entry, isUp, name, cells) {
    const tr = el('tr', `files-row`, { 'data-name': name, 'data-type': isUp ? 'up' : entry.type, ...(!isUp ? { draggable: 'true' } : {}) }, ...cells);
    if (!isUp) {
      tr.addEventListener('dragstart', (e) => {
        sel.contextSelect(name);
        const names = sel.dragIds(name);
        try { e.dataTransfer.setData('text/plain', names.join('\n')); e.dataTransfer.effectAllowed = 'copy'; } catch { }
        on.dragStart?.(names);
      }, { signal });
      tr.addEventListener('dragend', () => { clearDrop(); on.dragEnd?.(); }, { signal });
    }
    if (isUp || entry.type === 'dir') {
      const target = isUp ? { type: 'dir', name: UP, up: true } : entry;
      tr.addEventListener('dragover', (e) => { if (acceptsDrop(target, { os: isOs(e.dataTransfer) })) { e.preventDefault(); e.stopPropagation(); clearDrop(); tr.classList.add('is-drop-target'); } }, { signal });
      tr.addEventListener('drop', (e) => { const os = isOs(e.dataTransfer); if (!acceptsDrop(target, { os })) return; e.preventDefault(); e.stopPropagation(); clearDrop(); on.drop?.(target, { files: os ? osFiles(e.dataTransfer) : [] }); }, { signal });
    }
    return tr;
  }

  const state = createTableState({ emptyCls: 'files-state-empty' });
  state.loadEl.querySelector('.devinfo-loading-text').textContent = t('Ordner wird gelesen …');
  function draw() {
    path.replaceChildren(...view.crumbs.flatMap((c, i) => {
      const b = el('button', 'files-crumb', { type: 'button', 'data-path': c.path, text: c.name, title: c.path });
      b.addEventListener('click', () => on.crumb?.(c.path), { signal });
      return i ? [el('span', 'files-crumb-sep', { text: '›', 'aria-hidden': 'true' }), b] : [b];
    }));
    path.scrollLeft = path.scrollWidth;
    curSort = colState().sort;
    sel.prune(visible().map((e) => e.name));
    const rows = [];
    if (view.up) rows.push(rowOf(UP));
    for (const e of visible()) rows.push(rowOf(e));
    const table = buildTable(rows);
    let below = null;
    if (view.message) {
      const m = view.message;
      const action = m.action ? el('button', 'tool-btn files-message-action', { type: 'button', 'data-action': 'recheck' }, el('span', 'tool-btn-text', { text: m.action.label })) : null;
      action?.addEventListener('click', () => m.action.run(), { signal });
      below = el('div', 'files-message', { role: 'status' }, el('span', `mdi mdi-${m.icon ?? 'information-outline'} files-message-icon`, { 'aria-hidden': 'true' }), el('h3', '', { text: m.title }), el('p', '', { text: m.text }), ...(action ? [action] : []));
    } else if (view.error) {
      below = el('div', 'files-message is-error', { role: 'alert' }, el('span', 'mdi mdi-alert-circle-outline files-message-icon', { 'aria-hidden': 'true' }), el('p', '', { text: view.error }));
    } else if (!view.loading && !visible().length) below = el('div', 'files-empty', { text: t('Dieser Ordner ist leer') });
    state.sync({ loading: view.loading && !view.message && !view.error && !visible().length });
    syncKeep(body, [table, ...(below ? [below] : []), state.node]);
    sel.sync();
  }

  const names = () => [...(view.up ? [UP] : []), ...visible().map((e) => e.name)];
  let changed = false;
  sel = createTableSelection(body, {
    attr: 'data-name',
    canSelect: (name) => name !== UP,
    onChange: ({ active, source }) => {
      cursor = active;
      if (source === 'prune' || source === 'set') return;
      changed = true;
      on.select?.();
    },
    onContextMenu: (name, e) => showMenu(e, name),
    onOpen: (name) => open(name === UP ? UP : visible().find((x) => x.name === name)),
    keyHandlers: {
      onOpen: (tr) => {
        const name = tr.dataset.name;
        if (name === UP) { open(UP); return true; }
        const only = selection();
        if (only.length !== 1) return false;
        open(only[0]);
        return true;
      },
    },
  });
  function open(entry) {
    if (!entry) return;
    if (entry === UP) { on.up?.(); return; }
    if (entry.type === 'dir') on.open?.(entry);
  }
  function clickUp(e) {
    const first = e?.shiftKey ? names().find((n) => n !== UP) : null;
    changed = false;
    if (first) sel.click(first, e); else sel.clear();
    cursor = UP;
    if (!changed) on.select?.();
  }
  body.addEventListener('click', (e) => {
    const tr = e.target.closest?.('tbody tr[data-name]');
    if (!tr) return;
    on.activate?.();
    if (tr.dataset.name !== UP || e.target.closest('button, input, select, textarea')) return;
    if (isContextClick(e)) return;
    clickUp(e);
  }, { signal, capture: true });
  function scrollToCursor() {
    const r = [...body.querySelectorAll('tbody tr')].find((x) => x.dataset.name === (sel.active() ?? cursor));
    if (!r) return;
    const headH = body.querySelector('thead')?.offsetHeight ?? 0;
    if (r.offsetTop - headH < body.scrollTop) body.scrollTop = Math.max(0, r.offsetTop - headH);
    r.scrollIntoView?.({ block: 'nearest' });
  }

  function showMenu(e, name) {
    e.preventDefault();
    on.activate?.();
    const entry = name && name !== UP ? visible().find((x) => x.name === name) ?? null : null;
    on.menu?.({ x: e.clientX, y: e.clientY, entry, up: name === UP });
  }
  body.addEventListener('contextmenu', (e) => { if (!e.defaultPrevented && !e.target.closest?.('thead, tbody tr[data-name]')) showMenu(e, null); }, { signal });
  body.addEventListener('focus', () => on.activate?.(), { signal });
  body.addEventListener('mousedown', () => on.activate?.(), { signal });
  body.addEventListener('keydown', (e) => {
    if (e.defaultPrevented) return;
    if (e.key === 'ContextMenu' || (e.key === 'F10' && e.shiftKey)) {
      e.preventDefault();
      const at = cursor ?? sel.ids()[0];
      const r = [...body.querySelectorAll('tbody tr')].find((x) => x.dataset.name === at);
      const box = (r ?? body).getBoundingClientRect();
      on.menu?.({ x: Math.round(box.left + 24), y: Math.round(r ? box.bottom : box.top + 8), entry: selection()[0] ?? null, up: false });
      return;
    }
    if (e.key === 'Tab') { e.preventDefault(); on.command?.(e.shiftKey ? 'switchBack' : 'switch'); return; }
    if (e.target === body) {
      const trs = [...body.querySelectorAll('tbody tr[data-name]')];
      const go = navTarget(e, trs, trs.find((r) => r.dataset.name === cursor));
      if (go) {
        e.preventDefault();
        const name = go.tr.dataset.name;
        if (name === UP) clickUp({ shiftKey: go.shift }); else sel.click(name, { shiftKey: go.shift });
        scrollRowIntoView(go.tr);
        return;
      }
      if (isOpenKey(e)) {
        e.preventDefault();
        const only = selection();
        if (cursor === UP && !only.length) open(UP); else if (only.length === 1) open(only[0]);
        return;
      }
    }
    if (e.key === 'Backspace') { e.preventDefault(); if (view.up) on.up?.(); return; }
    if (e.key === 'F5') { e.preventDefault(); on.command?.('copy'); return; }
    if (e.key === 'F2') { e.preventDefault(); on.command?.('rename'); return; }
    if (e.key === 'Delete') { e.preventDefault(); on.command?.('remove'); return; }
    if (mod(e) && (e.key === 'r' || e.key === 'R')) { e.preventDefault(); on.command?.('refresh'); }
  }, { signal });

  function clearDrop() { for (const x of element.querySelectorAll('.is-drop-target')) x.classList.remove('is-drop-target'); element.classList.remove('is-drop-target'); }
  element.addEventListener('dragover', (e) => { if (acceptsDrop(null, { os: isOs(e.dataTransfer) })) { e.preventDefault(); if (!e.target.closest?.('tr.is-drop-target')) element.classList.add('is-drop-target'); } }, { signal });
  element.addEventListener('dragleave', (e) => { if (!element.contains(e.relatedTarget)) clearDrop(); }, { signal });
  element.addEventListener('drop', (e) => { const os = isOs(e.dataTransfer); if (!acceptsDrop(null, { os })) return; e.preventDefault(); clearDrop(); on.drop?.(null, { files: os ? osFiles(e.dataTransfer) : [] }); }, { signal });

  const selection = () => visible().filter((e) => sel.has(e.name));
  draw();

  return {
    element, bar, crumbsEnd,
    setView(next) { view = { crumbs: [], entries: [], up: false, loading: false, error: null, message: null, ...next }; if (cursor && !names().includes(cursor)) cursor = null; draw(); },
    setActive(flag) { element.classList.toggle('is-active', Boolean(flag)); },
    selection, selectedNames: () => selection().map((e) => e.name),
    select(list) { const ids = list.filter((n) => n !== UP); sel.set({ ids, anchor: ids[0] ?? null, active: ids[0] ?? null }); cursor = ids[0] ?? null; scrollToCursor(); on.select?.(); },
    focus() { body.focus(); },
    destroy() { wired?.destroy(); sel.destroy(); ac.abort(); element.remove(); },
  };
}

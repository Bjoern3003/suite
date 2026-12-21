import { el } from './dom.js';
import { t } from './i18n.js';
import { createDialogFrame } from './dialog-frame.js';

const textOf = (c) => (c && typeof c === 'object' ? c.text ?? '' : c ?? '');

export function createSnapshotDialog(host, props = {}) {
  let p = { title: '', icon: 'history', columns: [], rows: [], actions: [], note: '', foot: '', empty: '', ...props };
  let selected = null;
  let busy = false;
  let closed = false;
  let resolve;
  const result = new Promise((r) => { resolve = r; });

  const frame = createDialogFrame({ kind: 'info', size: 'l', title: p.title, icon: p.icon, bar: true, className: 'snapshot-dialog', enterSubmits: false, onCancel: () => done() });
  const dlg = frame.dialog;
  const list = el('div', 'snapshot-list', { role: 'listbox', tabindex: '0', 'aria-label': t('Sicherungen') });
  const emptyEl = el('div', 'snapshot-empty');
  const footEl = el('div', 'snapshot-foot');
  const noteEl = el('div', 'snapshot-note');
  const actionsEl = frame.bar;
  actionsEl.classList.add('snapshot-actions');
  frame.body.append(list, emptyEl, footEl, noteEl);
  const close = el('button', 'msg-btn is-primary', { type: 'button', text: t('Schließen') });
  frame.setButtons([close]);

  const rowOf = (id) => p.rows.find((r) => r.id === id) ?? null;
  const current = () => rowOf(selected);
  const isEnabled = (a) => !busy && (a.enabled ? a.enabled(current()) : !!current());

  function done() {
    if (closed) return;
    closed = true;
    frame.close();
    p.onClose?.();
    resolve();
  }
  async function run(a) {
    if (!isEnabled(a)) return;
    busy = true;
    frame.setLocked(true);
    syncActions();
    try { await p.onAction?.(a.id, current()); } finally { busy = false; if (!closed) { frame.setLocked(false); syncActions(); } }
  }

  function syncActions() {
    for (const b of actionsEl.children) {
      const a = p.actions.find((x) => x.id === b.dataset.action);
      b.disabled = !a || !isEnabled(a);
    }
    close.disabled = busy;
  }
  function drawActions() {
    actionsEl.replaceChildren(...p.actions.map((a) => {
      const b = el('button', 'tool-btn', { type: 'button', 'data-action': a.id }, ...(a.icon ? [el('span', `mdi mdi-${a.icon}`, { 'aria-hidden': 'true' })] : []), el('span', '', { text: a.label }));
      b.addEventListener('click', () => run(a));
      return b;
    }));
    syncActions();
  }

  function cellNode(row, col) {
    const c = row.cells?.[col.key];
    const text = textOf(c);
    const kids = [];
    const icon = c && typeof c === 'object' ? c.icon : null;
    if (icon) kids.push(el('span', `snapshot-cell-icon mdi mdi-${icon}`, { 'aria-hidden': 'true' }));
    kids.push(el('span', 'snapshot-cell-text', { text }));
    const warn = c && typeof c === 'object' ? c.warn : null;
    if (warn) kids.push(el('span', 'snapshot-cell-warn mdi mdi-alert-outline', { title: warn, role: 'img', 'aria-label': warn }));
    return el('span', `snapshot-cell${col.cls ? ` ${col.cls}` : ''}`, { role: 'gridcell', ...(c && typeof c === 'object' && c.title ? { title: c.title } : { title: text }) }, ...kids);
  }
  function drawRows() {
    if (selected && !rowOf(selected)) selected = null;
    list.style.setProperty('--snapshot-cols', p.columns.map((c) => c.width ?? 'minmax(0, 1fr)').join(' '));
    list.replaceChildren(
      el('div', 'snapshot-head', { role: 'row' }, ...p.columns.map((c) => el('span', `snapshot-cell${c.cls ? ` ${c.cls}` : ''}`, { role: 'columnheader', text: c.label }))),
      ...p.rows.map((r) => {
        const rowEl = el('div', `snapshot-row${r.id === selected ? ' is-selected' : ''}`, { role: 'option', 'data-id': r.id, 'aria-selected': String(r.id === selected), ...(r.title && { title: r.title }) },
          ...p.columns.map((c) => cellNode(r, c)));
        rowEl.addEventListener('click', () => select(r.id));
        rowEl.addEventListener('dblclick', () => { select(r.id); const a = p.actions.find((x) => x.dbl && isEnabled(x)); if (a) run(a); });
        return rowEl;
      }));
    emptyEl.textContent = p.rows.length ? '' : p.empty;
    emptyEl.hidden = p.rows.length > 0;
    list.hidden = !p.rows.length;
    syncActions();
  }
  function select(id) {
    selected = id;
    for (const r of list.querySelectorAll('.snapshot-row')) {
      const on = r.dataset.id === id;
      r.classList.toggle('is-selected', on);
      r.setAttribute('aria-selected', String(on));
    }
    syncActions();
  }
  function drawText() {
    frame.setTitle(p.title);
    noteEl.textContent = p.note;
    noteEl.hidden = !p.note;
    footEl.textContent = p.foot;
    footEl.hidden = !p.foot;
  }

  list.addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    e.preventDefault();
    const i = p.rows.findIndex((r) => r.id === selected);
    const next = p.rows[Math.max(0, Math.min(p.rows.length - 1, i < 0 ? 0 : i + (e.key === 'ArrowDown' ? 1 : -1)))];
    if (next) { select(next.id); list.querySelector(`.snapshot-row[data-id="${CSS.escape(next.id)}"]`)?.scrollIntoView?.({ block: 'nearest' }); }
  });
  close.addEventListener('click', done);

  drawText();
  drawActions();
  drawRows();
  frame.open(host);
  list.focus();

  return {
    result,
    element: dlg,
    selected: () => current(),
    update(next = {}) {
      if (closed) return;
      p = { ...p, ...next };
      if ('title' in next || 'note' in next || 'foot' in next) drawText();
      if ('actions' in next) drawActions();
      if ('rows' in next || 'columns' in next || 'empty' in next) drawRows();
    },
    destroy: done,
  };
}

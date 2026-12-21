import { el } from './dom.js';
import { t } from './i18n.js';
import { createColumnTable } from './column-table.js';
import { KIND_ICON } from './todo-panel.js';
import { TODO_TEXT_MAX } from '../core/todo-edit.js';
import { isDeleteKey, isRenameKey, inField } from './keys.js';
import { createTableSelection } from './table-select.js';
import { createContextMenu } from './context-menu.js';
import { createToolbarFit } from './toolbar-fit.js';

const DONE = 'Accomplished';
const NEW = '\u0000neu';

export function createTasksPage(info) {
  let cur = info;
  let editing = null;
  let commitEdit = null;
  let busy = Promise.resolve();
  const queue = (fn) => { busy = busy.then(fn, fn); return busy; };

  const add = el('button', 'tool-btn', { type: 'button', 'data-action': 'todo-add', title: t('Aufgabe hinzufügen'), 'aria-label': t('Aufgabe hinzufügen') }, el('span', 'mdi mdi-plus'), el('span', 'tool-btn-text', { text: t('Aufgabe hinzufügen') }));
  const clean = el('button', 'tool-btn', { type: 'button', 'data-action': 'todo-remove-done', title: t('Erledigte Aufgaben entfernen'), 'aria-label': t('Erledigte Aufgaben entfernen') }, el('span', 'mdi mdi-broom'), el('span', 'tool-btn-text', { text: t('Erledigte entfernen') }));
  const toolbar = el('div', 'cat-toolbar', {}, add, clean);
  const bar = el('div', 'cat-top project-adv-bar', {}, toolbar);
  add.dataset.fitPrio = '1';
  const toolFit = createToolbarFit(toolbar);
  const box = el('div', 'project-adv-table');
  const empty = el('p', 'project-adv-empty', { text: t('Keine Aufgaben.') });
  const element = el('div', 'project-adv-view project-adv-tasks-view', { tabindex: '-1' }, bar, box, empty);
  let table = null;
  const menu = createContextMenu();
  const sel = createTableSelection(box, {
    attr: 'data-todo', multi: true, canSelect: (id) => id !== NEW,
    onContextMenu: (id, e) => {
      if (id === NEW || editing || inField(e.target)) return;
      e.preventDefault();
      openMenu(e);
    },
  });
  const marked = () => cur.todos.filter((x) => sel.has(x.id));

  const rowsOf = () => [...cur.todos, ...(editing === NEW ? [{ id: NEW, description: '', status: 'Open' }] : [])];
  const cellsOf = (todo) => {
    const text = el('span', '', { text: todo.description });
    const r = todo.id === NEW ? null : cur.refOf?.(todo);
    return {
      description: todo.id === editing ? editor(todo) : text,
      object: r ? el('span', 'project-adv-ref', { title: r.raw ?? '' }, el('span', `mdi mdi-${(KIND_ICON[r.kind] ?? ['help-circle-outline', ''])[0]} ${(KIND_ICON[r.kind] ?? ['', ''])[1]}`.trim(), { 'aria-hidden': 'true' }), el('span', '', { text: r.label })) : '',
    };
  };
  function editor(todo) {
    const input = el('input', 'ui-input project-adv-edit', { type: 'text', maxlength: String(TODO_TEXT_MAX), value: todo.description, 'aria-label': t('Beschreibung'), placeholder: t('Text hier eingeben.') });
    let closed = false;
    const finish = (save, quiet = false) => {
      if (closed) return;
      closed = true;
      commitEdit = null;
      const text = input.value;
      const wasNew = todo.id === NEW;
      editing = null;
      if (!quiet) redraw();
      if (!save || (!wasNew && text === todo.description) || !text.trim()) return;
      queue(async () => { const r = wasNew ? await cur.create(text) : await cur.update(todo.id, { description: text }); if (wasNew && r) sel.only(r.id); });
    };
    input.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Enter') { e.preventDefault(); finish(true); } else if (e.key === 'Escape') { e.preventDefault(); finish(false); }
    });
    input.addEventListener('blur', () => finish(true));
    commitEdit = () => finish(true, true);
    queueMicrotask(() => input.focus());
    return input;
  }
  function startEdit(id) {
    if (cur.readonly) return;
    editing = id;
    if (id === NEW) sel.clear(); else sel.only(id);
    redraw();
  }
  function check(todo) {
    const cb = el('input', 'ui-checkbox todo-check', { type: 'checkbox', 'aria-label': t('Erledigt') });
    cb.checked = todo.status === DONE;
    cb.disabled = todo.id === NEW || !!cur.readonly;
    cb.addEventListener('change', () => queue(() => cur.update(todo.id, { status: cb.checked ? DONE : 'Open' })));
    return el('span', 'pick-box', {}, cb);
  }
  const config = () => ({
    storeKey: 'openknx.cols.advtasks', cls: 'data-table project-devices-table project-adv-tasks-table is-pick', lead: true, fitCells: true,
    columns: [{ key: 'description', title: t('Beschreibung'), grow: 3, sample: t('Text hier eingeben.') }, { key: 'object', title: t('Objekt'), grow: 1, sample: 'Wohnzimmer' }],
    items: rowsOf(), onChange: redraw,
    row: (todo) => {
      const tr = el('tr', `${sel.has(todo.id) ? 'selected ' : ''}${todo.status === DONE ? 'is-done' : ''}`.trim(), { 'data-todo': todo.id, tabindex: '-1' });
      tr.addEventListener('dblclick', () => { if (todo.id !== NEW) startEdit(todo.id); });
      return { tr, cells: cellsOf(todo), lead: check(todo) };
    },
  });
  function redraw() {
    const done = cur.todos.some((x) => x.status === DONE);
    clean.disabled = !done || !!cur.readonly;
    add.disabled = !!cur.readonly;
    empty.hidden = rowsOf().length > 0;
    if (!table) table = createColumnTable(box, config());
    else table.update(config());
    sel.sync();
  }

  function setStatus(list, status) {
    const ids = list.filter((x) => x.status !== status).map((x) => x.id);
    if (ids.length) queue(() => cur.setStatusSet(ids, status));
  }
  function removeMarked() {
    const ids = marked().map((x) => x.id);
    if (ids.length) queue(() => cur.removeSet(ids));
  }
  function run(action) {
    if (cur.readonly) return;
    const list = marked();
    if (action === 'add') startEdit(NEW);
    else if (action === 'done') setStatus(list, DONE);
    else if (action === 'open') setStatus(list, 'Open');
    else if (action === 'rename' && list.length === 1) startEdit(list[0].id);
    else if (action === 'delete') removeMarked();
  }
  function openMenu(e) {
    const list = marked();
    const ro = !!cur.readonly;
    const addItem = { action: 'add', icon: 'plus', label: t('Aufgabe hinzufügen'), disabled: ro };
    const items = list.length ? [
      addItem,
      { separator: true },
      { action: 'done', icon: 'checkbox-marked-outline', label: t('Als erledigt markieren'), disabled: ro || !list.some((x) => x.status !== DONE) },
      { action: 'open', icon: 'checkbox-blank-outline', label: t('Als offen markieren'), disabled: ro || !list.some((x) => x.status === DONE) },
      { action: 'rename', icon: 'pencil-outline', label: t('Bearbeiten'), shortcut: 'rename', disabled: ro || list.length !== 1 },
      { separator: true },
      { action: 'delete', icon: 'delete-outline', label: t('Löschen'), shortcut: 'delete', disabled: ro },
    ] : [addItem];
    menu.open(items, e.clientX, e.clientY, run, { target: e.target });
  }
  element.addEventListener('contextmenu', (e) => {
    if (e.defaultPrevented || e.target.closest?.('thead, tbody tr, .project-adv-bar') || inField(e.target)) return;
    e.preventDefault();
    sel.clear();
    openMenu(e);
  });
  add.addEventListener('click', () => startEdit(NEW));
  clean.addEventListener('click', () => queue(() => cur.removeDone()));
  element.addEventListener('keydown', (e) => {
    if (editing || cur.readonly || e.target.closest?.('input, button')) return;
    const list = marked();
    if (!list.length) return;
    if (isRenameKey(e)) { if (list.length === 1) { e.preventDefault(); startEdit(list[0].id); } }
    else if (isDeleteKey(e)) { e.preventDefault(); removeMarked(); }
    else if (e.key === ' ') { e.preventDefault(); setStatus(list, list.every((x) => x.status === DONE) ? 'Open' : DONE); }
  });
  redraw();
  return {
    element,
    update(next) {
      cur = next;
      sel.prune(cur.todos.map((x) => x.id));
      redraw();
    },
    destroy() { commitEdit?.(); toolFit.destroy(); sel.destroy(); menu.destroy(); table?.destroy(); table = null; element.remove(); },
  };
}

import { el, onDoubleClick } from './dom.js';
import { t } from './i18n.js';
import { setTip } from './tooltip.js';
import { mod, isDeleteKey, isRenameKey, formatShortcut } from './keys.js';
import { createContextMenu } from './context-menu.js';
import { wireRefTarget } from './object-ref-drag.js';
import { DEVICE_ICON, DEVICE_ICON_CLS } from './device-icon.js';
import { TODO_TEXT_MAX } from '../core/todo-edit.js';

const DONE = 'Accomplished';
const OPEN = 'Open';
const LONG = 140;
export const KIND_ICON = {
  device: [DEVICE_ICON, DEVICE_ICON_CLS], comObject: ['swap-horizontal-bold', 'is-ko'], space: ['door', 'is-space-floor'],
  ga: ['view-grid-outline', 'is-ga'], gaRange: ['view-grid-outline', 'is-ga-middle'],
};
const norm = (s) => String(s ?? '').replace(/\r\n?/g, '\n');

export const todoPanelProps = (info) => ({ todos: info.todos, refOf: info.refOf, onCreate: info.create, onUpdate: info.update, onRemove: info.remove, onRemoveDone: info.removeDone, tab: info.tab?.(), onTab: info.setTab,
  readonly: !!info.readonly, onDuplicate: info.duplicate, onOpen: info.open, linkDrag: info.linkDrag, onClearRef: info.clearRef, onNoRef: info.noRef, onDropRef: info.canRef ? info.setRef : undefined, onDraft: info.draft });

export function createTodoPanel(host, props) {
  let p = { ...props };
  let tab = p.tab === 'done' ? 'done' : 'open';
  let selectedId = null;
  let editingId = null;
  let freshId = null;
  let rendering = false;
  let sig = '';
  let alive = true;
  let chain = Promise.resolve();
  let notified = null;
  const drafts = new Map();
  const expanded = new Set();
  const menu = createContextMenu();
  const uid = Math.random().toString(36).slice(2, 8);

  const root = el('div', 'todo-panel');
  const mdi = (name) => el('span', `mdi mdi-${name}`, { 'aria-hidden': 'true' });
  const tabBtn = (id, icon, text) => el('button', 'ops-tab', { type: 'button', role: 'tab', id: `todo-tab-${uid}-${id}`, 'data-tab': id }, mdi(icon), el('span', 'ops-tab-text', { text }));
  const tabs = el('div', 'ops-tabs', { role: 'tablist', 'aria-label': t('Aufgaben') }, tabBtn('open', 'checkbox-blank-outline', t('Offen')), tabBtn('done', 'check-all', t('Erledigt')));
  const list = el('div', 'todo-list', { tabindex: '0', role: 'group', 'aria-label': t('Aufgaben') });
  const action = el('button', 'ops-action tool-btn', { type: 'button' });
  const foot = el('div', 'ops-foot', {}, action);
  root.append(tabs, list, foot);
  host.replaceChildren(root);

  const todos = () => p.todos ?? [];
  const find = (id) => todos().find((x) => x.id === id) ?? null;
  const cardId = (id) => `todo-${uid}-${id}`;
  const placeholder = () => t('Text hier eingeben.');
  const inTab = (x) => (tab === 'done' ? x.status === DONE : x.status !== DONE);
  const visible = () => todos().filter(inTab);
  const isOpen = (id) => visible().some((x) => x.id === id);

  function pick(id) {
    if (id === tab) return;
    tab = id;
    selectedId = null;
    p.onTab?.(tab);
    render(true);
  }
  tabs.addEventListener('click', (e) => { const b = e.target.closest?.('.ops-tab'); if (b) pick(b.dataset.tab); });
  tabs.addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    e.preventDefault();
    pick(tab === 'open' ? 'done' : 'open');
    tabs.querySelector(`[data-tab="${tab}"]`)?.focus();
  });

  function run(fn) {
    const next = chain.then(() => (alive ? fn() : null)).catch(() => null);
    chain = next;
    return next;
  }

  async function add() {
    if (p.readonly) return;
    if (tab !== 'open') pick('open');
    const todo = await run(() => p.onCreate(placeholder()));
    if (!todo) return;
    if (!alive) { chain = chain.then(() => p.onRemove?.(todo.id, { draft: true, quiet: true })).catch(() => null); return; }
    selectedId = todo.id;
    editingId = todo.id;
    freshId = todo.id;
    render(true);
  }
  async function toggle(id) {
    if (p.readonly) return;
    const todo = find(id);
    if (!todo) { render(true); return; }
    const status = todo.status === DONE ? OPEN : DONE;
    const order = visible();
    const i = order.findIndex((x) => x.id === id);
    const next = order[i + 1] ?? order[i - 1] ?? null;
    const wasSelected = selectedId === id;
    const hadFocus = list.contains(document.activeElement);
    const ok = await run(() => (find(id) ? p.onUpdate(id, { status }) : null));
    if (!alive) return;
    if (ok) {
      drafts.delete(id);
      expanded.delete(id);
      if (wasSelected) selectedId = next && next.id !== id && isOpen(next.id) ? next.id : null;
    }
    render(true);
    if (ok && hadFocus) list.focus();
  }
  async function remove(id, opts) {
    if (p.readonly) return;
    if (!find(id)) return;
    const order = visible();
    const i = order.findIndex((x) => x.id === id);
    const next = order[i + 1] ?? order[i - 1] ?? null;
    const wasSelected = selectedId === id;
    const ok = await run(() => (find(id) ? p.onRemove(id, opts) : null));
    if (!alive) return;
    if (ok) {
      drafts.delete(id);
      expanded.delete(id);
      if (freshId === id) freshId = null;
      if (editingId === id) editingId = null;
      if (wasSelected) selectedId = next && next.id !== id && find(next.id) ? next.id : null;
    }
    render(true);
    list.focus();
  }
  async function removeDone() {
    if (p.readonly) return;
    if (!p.onRemoveDone || !todos().some((x) => x.status === DONE)) return;
    const ok = await run(() => p.onRemoveDone());
    if (!alive) return;
    if (ok) { selectedId = null; expanded.clear(); }
    render(true);
    list.focus();
  }
  action.addEventListener('click', removeDone);
  async function duplicate(id) {
    if (p.readonly) return;
    if (!find(id) || !p.onDuplicate) return;
    const hadFocus = list.contains(document.activeElement);
    const copy = await run(() => (find(id) ? p.onDuplicate(id) : null));
    if (!alive) return;
    if (copy) selectedId = copy.id;
    render(true);
    if (copy && hadFocus) list.focus();
  }
  async function setRef(id, ref) {
    if (p.readonly) return;
    if (!find(id) || !p.onDropRef) return;
    await run(() => (find(id) ? p.onDropRef(id, ref) : null));
    if (alive) render(true);
  }
  async function clearRef(id) {
    if (p.readonly) return;
    if (!find(id) || !p.onClearRef) return;
    await run(() => (find(id) ? p.onClearRef(id) : null));
    if (alive) render(true);
  }
  function startEdit(id) {
    if (p.readonly) return;
    if (!find(id)) return;
    selectedId = id;
    editingId = id;
    render(true);
  }
  function choose(id) {
    selectedId = id;
    render(true);
  }

  async function finishEdit(id, value, { cancel = false } = {}) {
    if (editingId !== id) return;
    const todo = find(id);
    const fresh = freshId === id;
    const text = value.trim();
    editingId = null;
    drafts.delete(id);
    if (!todo) { render(true); return; }
    if (fresh && (cancel || !text || text === placeholder())) { await remove(id, { draft: true }); return; }
    if (cancel || !text || norm(value) === norm(todo.description)) {
      freshId = null;
      render(true);
      list.focus();
      return;
    }
    drafts.set(id, value);
    render(true);
    const ok = await run(() => (find(id) ? p.onUpdate(id, { description: text }) : null));
    if (!alive) return;
    if (ok) {
      drafts.delete(id);
      if (freshId === id) freshId = null;
      render(true);
      list.focus();
    } else if (find(id) && editingId === null) {
      editingId = id;
      render(true);
    }
  }

  function menuFor(todo, x, y, target) {
    const ref = p.refOf?.(todo) ?? null;
    const jump = ref && ref.kind !== 'unknown' && p.onOpen ? [{ action: 'jump', icon: 'crosshairs-gps', label: t('Zum Objekt springen'), gesture: 'dblclick' }] : [];
    if (p.readonly && !jump.length) return;
    selectedId = todo.id;
    render(true);
    menu.open(p.readonly ? jump : [
      ...jump, ...(jump.length ? [{ separator: true }] : []),
      { action: 'toggle', icon: todo.status === DONE ? 'checkbox-blank-outline' : 'check', label: todo.status === DONE ? t('Wieder öffnen') : t('Erledigt') },
      { action: 'edit', icon: 'pencil', label: t('Bearbeiten'), shortcut: 'rename', ...(jump.length ? {} : { gesture: 'dblclick' }) },
      ...(p.onDuplicate ? [{ action: 'duplicate', icon: 'content-duplicate', label: t('Duplizieren'), shortcut: 'mod+d', title: t('Kopie ohne Objektreferenz, immer offen ({key})', { key: formatShortcut('mod+d') }) }] : []),
      ...(todo.objectPath && p.onClearRef ? [{ action: 'clearRef', icon: 'link-variant-off', label: t('Objektreferenz entfernen') }] : []),
      { separator: true },
      { action: 'remove', icon: 'close', label: t('Löschen'), shortcut: 'delete' },
    ], x, y, (a) => {
      if (a === 'jump') p.onOpen?.(todo, ref); else if (a === 'toggle') toggle(todo.id); else if (a === 'edit') startEdit(todo.id); else if (a === 'duplicate') duplicate(todo.id); else if (a === 'remove') remove(todo.id); else if (a === 'clearRef') clearRef(todo.id);
    }, { target: target?.querySelector?.('.todo-title') ?? target });
  }

  function editor(todo) {
    const value = drafts.get(todo.id) ?? todo.description;
    const rows = (v) => Math.min(8, Math.max(2, norm(v).split('\n').length));
    const area = el('textarea', 'ui-input ui-textarea todo-edit', {
      rows: String(rows(value)), maxlength: String(TODO_TEXT_MAX), 'aria-label': t('Aufgabe bearbeiten'),
    });
    setTip(area, () => ({ title: t('Aufgabe bearbeiten'), actions: [
      { text: t('Speichern'), keys: 'enter' }, { text: t('Zeilenumbruch'), keys: 'shift+enter' }, { text: t('Verwerfen'), keys: 'esc' },
    ] }), { label: t('Enter speichert, Umschalt+Enter fügt einen Zeilenumbruch ein, Esc verwirft.') });
    area.value = value;
    area.addEventListener('input', () => { area.rows = rows(area.value); });
    area.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); finishEdit(todo.id, area.value); }
      else if (e.key === 'Escape') { e.preventDefault(); finishEdit(todo.id, area.value, { cancel: true }); }
    });
    area.addEventListener('blur', () => { if (!rendering) finishEdit(todo.id, area.value); });
    area.addEventListener('click', (e) => e.stopPropagation());
    const keepFocus = (b) => b.addEventListener('mousedown', (e) => e.preventDefault());
    const save = el('button', 'btn todo-save', { type: 'button' }, el('span', 'mdi mdi-check'), el('span', '', { text: t('Speichern') }));
    const cancel = el('button', 'btn', { type: 'button', text: t('Abbrechen') });
    keepFocus(save);
    keepFocus(cancel);
    save.addEventListener('click', (e) => { e.stopPropagation(); finishEdit(todo.id, area.value); });
    cancel.addEventListener('click', (e) => { e.stopPropagation(); finishEdit(todo.id, area.value, { cancel: true }); });
    return el('div', 'todo-editor', {}, area, el('div', 'todo-editbar', {}, save, cancel, el('span', 'todo-edit-hint', { text: t('Enter / Esc') })));
  }

  function card(todo) {
    const ref = p.refOf?.(todo) ?? null;
    const editing = editingId === todo.id;
    const selected = selectedId === todo.id;
    const long = todo.description.length > LONG || norm(todo.description).split('\n').length > 3;
    const open = expanded.has(todo.id);
    const titleId = `${cardId(todo.id)}-title`;
    const done = todo.status === DONE;
    const box = el('input', 'project-check todo-check', { type: 'checkbox', 'aria-labelledby': titleId });
    box.checked = done;
    box.disabled = !!p.readonly;
    box.addEventListener('click', (e) => e.stopPropagation());
    box.addEventListener('change', () => { selectedId = todo.id; toggle(todo.id); });
    const head = el('div', 'todo-card-head', {}, box);
    if (editing) {
      head.append(editor(todo));
    } else {
      head.append(el('div', `todo-title${long && !open ? ' is-clamped' : ''}`, { id: titleId, text: todo.description }));
      if (p.readonly) {
      } else if (done) {
        const x = el('button', 'ops-dismiss todo-dismiss', { type: 'button', title: t('Aufgabe löschen'), 'aria-label': t('Aufgabe löschen'), tabindex: '-1' }, mdi('close'));
        x.addEventListener('click', (e) => { e.stopPropagation(); selectedId = todo.id; remove(todo.id); });
        head.append(x);
      } else {
        const more = el('button', 'tool-btn icon-only row-action todo-more', { type: 'button', title: t('Weitere Aktionen'), 'aria-label': t('Weitere Aktionen'), 'aria-haspopup': 'menu', tabindex: '-1' }, el('span', 'mdi mdi-dots-vertical'));
        more.addEventListener('click', (e) => {
          e.stopPropagation();
          const r = more.getBoundingClientRect();
          menuFor(todo, r.right, r.bottom, node);
        });
        head.append(el('div', 'row-actions', {}, more));
      }
    }
    const node = el('div', `todo-card${selected ? ' is-selected' : ''}${editing ? ' is-editing' : ''}${done ? ' is-done' : ''}`,
      { id: cardId(todo.id), role: 'listitem', 'data-todo': todo.id, ...(selected && { 'aria-current': 'true' }) }, head);
    if (editing) node.querySelector('.todo-check').setAttribute('aria-hidden', 'true');
    if (long && !editing) {
      const toggleMore = el('button', 'todo-more-text', { type: 'button', 'aria-expanded': open ? 'true' : 'false', text: open ? t('Weniger anzeigen') : t('Mehr anzeigen') });
      toggleMore.addEventListener('click', (e) => { e.stopPropagation(); if (open) expanded.delete(todo.id); else expanded.add(todo.id); render(true); });
      node.append(toggleMore);
    }
    if (ref) {
      const [icon, cls] = KIND_ICON[ref.kind] ?? KIND_ICON.comObject;
      node.append(el('div', 'todo-foot', {}, el('span', 'object-ref', { title: ref.raw ?? ref.label },
        el('span', `mdi mdi-${icon} ${cls}`, { 'aria-hidden': 'true' }), el('span', 'object-ref-label', { text: ref.label }))));
    }
    node.addEventListener('click', () => { if (selectedId !== todo.id) choose(todo.id); list.focus(); });
    if ((p.onDropRef || p.onNoRef) && !editing && !p.readonly) wireRefTarget(node, { linkDrag: p.linkDrag, onDrop: p.onDropRef ? (r) => setRef(todo.id, r) : undefined, onNone: () => p.onNoRef?.() });
    onDoubleClick(node, () => {
      if (ref && ref.kind !== 'unknown' && p.onOpen) p.onOpen(todo, ref);
      else startEdit(todo.id);
    });
    return node;
  }

  function emptyState() {
    if (tab === 'done') {
      return el('div', 'empty-state', {}, el('span', 'mdi mdi-check-all empty-state-icon', { 'aria-hidden': 'true' }), el('div', 'empty-state-title', { text: t('Keine erledigten Aufgaben') }));
    }
    return el('div', 'empty-state', {}, el('span', 'mdi mdi-clipboard-check-outline empty-state-icon', { 'aria-hidden': 'true' }),
      el('div', 'empty-state-title', { text: t('Keine offenen Aufgaben') }), el('div', 'empty-state-text', { text: t('Mit „+“ eine neue Aufgabe anlegen.') }));
  }

  function syncChrome() {
    for (const b of tabs.querySelectorAll('.ops-tab')) {
      const on = b.dataset.tab === tab;
      b.classList.toggle('active', on);
      b.setAttribute('aria-selected', String(on));
      b.tabIndex = on ? 0 : -1;
      b.querySelector('.ops-tab-text').textContent = b.dataset.tab === 'open' ? t('Offen') : t('Erledigt');
    }
    root.classList.toggle('is-done-tab', tab === 'done');
    list.setAttribute('aria-labelledby', `todo-tab-${uid}-${tab}`);
    foot.hidden = tab !== 'done';
    action.replaceChildren(mdi('eraser'), el('span', '', { text: t('Erledigte entfernen') }));
    action.disabled = p.readonly || !todos().some((x) => x.status === DONE);
  }

  function syncDraft() {
    const now = freshId && find(freshId) ? freshId : null;
    if (now === notified) return;
    const before = notified;
    notified = now;
    if (before) p.onDraft?.(before, false);
    if (now) p.onDraft?.(now, true);
  }
  function render(force = false) {
    if (!alive) return;
    if (selectedId && !isOpen(selectedId)) selectedId = null;
    if (editingId && !isOpen(editingId)) { editingId = null; freshId = null; }
    syncDraft();
    syncChrome();
    const next = JSON.stringify([tab, !!p.readonly, todos(), todos().map((x) => p.refOf?.(x) ?? null), selectedId, editingId, [...expanded], [...drafts].filter(([id]) => id !== editingId)]);
    if (!force && next === sig) return;
    sig = next;
    const live = list.querySelector('.todo-edit');
    if (live && editingId) drafts.set(editingId, live.value);
    const focused = list.contains(document.activeElement) || document.activeElement === list;
    rendering = true;
    list.replaceChildren();
    const items = visible();
    if (!items.length) list.append(emptyState());
    else list.append(el('div', 'todo-cards', { role: 'list', 'aria-label': t('Aufgaben') }, ...items.map(card)));
    if (selectedId && visible().some((x) => x.id === selectedId)) list.setAttribute('aria-activedescendant', cardId(selectedId)); else list.removeAttribute('aria-activedescendant');
    rendering = false;
    const edit = list.querySelector('.todo-edit');
    if (edit) { edit.focus(); if (freshId === editingId || !drafts.has(editingId)) edit.select(); }
    else if (focused && !list.contains(document.activeElement)) list.focus();
    list.querySelector('.todo-card.is-selected')?.scrollIntoView?.({ block: 'nearest' });
  }

  list.addEventListener('keydown', (e) => {
    if (e.target !== list) return;
    const order = visible();
    const i = order.findIndex((x) => x.id === selectedId);
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'Home' || e.key === 'End') {
      e.preventDefault();
      const n = e.key === 'Home' ? 0 : e.key === 'End' ? order.length - 1 : e.key === 'ArrowDown' ? Math.min(order.length - 1, i + 1) : Math.max(0, i < 0 ? 0 : i - 1);
      if (order[n]) choose(order[n].id);
    } else if (e.key === ' ' && selectedId) {
      e.preventDefault();
      toggle(selectedId);
    } else if (isDeleteKey(e) && selectedId) {
      e.preventDefault();
      remove(selectedId);
    } else if ((e.key === 'd' || e.key === 'D') && mod(e) && !e.shiftKey && selectedId && p.onDuplicate) {
      e.preventDefault();
      duplicate(selectedId);
    } else if ((isRenameKey(e) || e.key === 'Enter') && selectedId) {
      e.preventDefault();
      startEdit(selectedId);
    } else if ((e.key === 'ContextMenu' || (e.key === 'F10' && e.shiftKey)) && selectedId) {
      e.preventDefault();
      const c = list.querySelector('.todo-card.is-selected');
      const r = c?.getBoundingClientRect();
      menuFor(find(selectedId), r ? r.left + 24 : 0, r ? r.top + 24 : 0, c);
    }
  });
  list.addEventListener('contextmenu', (e) => {
    const c = e.target.closest?.('.todo-card');
    const id = c?.dataset.todo ?? (e.target === list ? selectedId : null);
    const todo = id ? find(id) : null;
    if (!todo) return;
    e.preventDefault();
    menuFor(todo, e.clientX, e.clientY, c ?? list);
  });

  render(true);

  return {
    update(next) { p = { ...p, ...next }; if (next.tab !== undefined) tab = next.tab === 'done' ? 'done' : 'open'; render(); },
    tab: () => tab,
    select(id) { selectedId = id; render(); },
    edit: startEdit,
    add,
    selected: () => selectedId,
    destroy() {
      if (!alive) return;
      const id = editingId;
      const typed = id ? (list.querySelector('.todo-edit')?.value ?? drafts.get(id) ?? null) : null;
      const todo = id ? find(id) : null;
      editingId = null;
      alive = false;
      if (todo && typed !== null && !p.readonly) {
        const text = typed.trim();
        const fresh = freshId === id;
        if (text && text !== placeholder() && norm(typed) !== norm(todo.description)) chain = chain.then(() => p.onUpdate(id, { description: text }, { quiet: true })).catch(() => null);
        else if (fresh) chain = chain.then(() => p.onRemove?.(id, { draft: true, quiet: true })).catch(() => null);
      }
      if (notified) { p.onDraft?.(notified, false); notified = null; }
      menu.destroy();
      host.replaceChildren();
    },
  };
}

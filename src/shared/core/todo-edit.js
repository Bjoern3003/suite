import { N_ } from './i18n.js';
import { parseObjectPath } from './todo-path.js';

export const TODO_TEXT_MAX = 10_000;
export const TODO_STATES = ['Open', 'Accomplished'];

export function checkTodoText(value, required) {
  if (value === undefined && !required) return { text: undefined };
  if (typeof value !== 'string' || !value.trim()) return { error: N_('Die Beschreibung der Aufgabe fehlt.') };
  const text = value.trim();
  if (text.length > TODO_TEXT_MAX) return { error: N_('Die Beschreibung der Aufgabe ist zu lang (höchstens {max} Zeichen).'), params: { max: TODO_TEXT_MAX } };
  if (/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/.test(text)) return { error: N_('Die Beschreibung der Aufgabe enthält ungültige Steuerzeichen.') };
  return { text };
}

export function checkTodoState(value, fallback) {
  if (value === undefined || value === null) return { status: fallback };
  if (!TODO_STATES.includes(value)) return { error: N_('Ungültiger Status der Aufgabe (erlaubt: {allowed}).'), params: { allowed: TODO_STATES.join(', ') } };
  return { status: value };
}

export function checkTodoAfter(value) {
  if (value === undefined || value === null) return { after: undefined };
  if (typeof value !== 'string' || !value) return { error: N_('Ungültige Angabe, hinter welcher Aufgabe eingefügt wird.') };
  return { after: value };
}

export const TODO_PATH_MAX = 1000;

export function checkTodoPath(value) {
  if (value === undefined) return { path: undefined };
  if (value === null) return { path: null };
  if (typeof value !== 'string' || !value.trim() || /[\u0000-\u001F\u007F]/.test(value)) return { error: N_('Ungültige Objektreferenz der Aufgabe.') };
  if (value.length > TODO_PATH_MAX) return { error: N_('Die Objektreferenz der Aufgabe ist zu lang (höchstens {max} Zeichen).'), params: { max: TODO_PATH_MAX } };
  if (parseObjectPath(value).kind === 'unknown') return { error: N_('Ungültige Objektreferenz der Aufgabe.') };
  return { path: value };
}

export const TODO_RESTORE_MAX = 10_000;
export const TODO_RESTORE_TEXT_MAX = 1_000_000;
const TODO_ID_RE = /^[A-Za-z0-9_-]{6,32}$/;
const XML_INVALID_RE = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\uFFFE\uFFFF]/;

export function checkTodoRestore(value) {
  const bad = { error: N_('Ungültige Angabe zum Wiederherstellen von Aufgaben.') };
  if (!Array.isArray(value) || !value.length || value.length > TODO_RESTORE_MAX) return bad;
  const items = [];
  const seen = new Set();
  for (const it of value) {
    const todo = it?.todo;
    if (!todo || typeof todo !== 'object' || Array.isArray(todo)) return bad;
    if (typeof todo.id !== 'string' || !TODO_ID_RE.test(todo.id) || seen.has(todo.id)) return bad;
    if (typeof todo.description !== 'string' || todo.description.length > TODO_RESTORE_TEXT_MAX || XML_INVALID_RE.test(todo.description)) return bad;
    if (todo.objectPath !== undefined && (typeof todo.objectPath !== 'string' || !todo.objectPath || todo.objectPath.length > TODO_RESTORE_TEXT_MAX || XML_INVALID_RE.test(todo.objectPath))) return bad;
    const st = checkTodoState(todo.status, 'Open');
    if (st.error || !Number.isInteger(it.index) || it.index < 0) return bad;
    seen.add(todo.id);
    items.push({ todo: { id: todo.id, description: todo.description, status: st.status, ...(todo.objectPath !== undefined && { objectPath: todo.objectPath }) }, index: it.index });
  }
  return { items };
}

export function insertTodos(list, items) {
  const sorted = [...items].sort((a, b) => a.index - b.index);
  for (const { todo, index } of sorted) list.splice(Math.min(index, list.length), 0, todo);
}

export function moveAccomplishedTodo(list, id) {
  const from = list.findIndex((x) => x.id === id);
  if (from < 0) return;
  const firstDone = list.findIndex((x) => x.id !== id && x.status === 'Accomplished');
  if (firstDone < 0) return;
  const [todo] = list.splice(from, 1);
  list.splice(firstDone > from ? firstDone - 1 : firstDone, 0, todo);
}

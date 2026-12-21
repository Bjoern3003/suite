import { el } from './dom.js';
import { t } from './i18n.js';

export function loadingBox(text, small = false) {
  return el('div', `devinfo-loading${small ? ' is-small' : ''}`, { role: 'status' }, el('span', 'mdi mdi-loading devinfo-spinner', { 'aria-hidden': 'true' }), el('span', 'devinfo-loading-text', { text }));
}

export const LOAD_DELAY_MS = 200;

export function syncKeep(parent, nodes) {
  for (const c of [...parent.childNodes]) if (!nodes.includes(c)) c.remove();
  nodes.forEach((n, i) => { if (parent.childNodes[i] !== n) parent.insertBefore(n, parent.childNodes[i] ?? null); });
}

export function createTableState({ emptyCls = 'project-devices-empty', emptyTag = 'p', delay = 0 } = {}) {
  const emptyEl = el(emptyTag, emptyCls, { hidden: '' });
  const loadEl = loadingBox(t('Wird geladen …'), true);
  loadEl.hidden = true;
  const node = el('div', 'table-state', { hidden: '' }, loadEl, emptyEl);
  let timer = null;
  let due = false;
  let last = {};
  const stop = () => { if (timer) clearTimeout(timer); timer = null; };
  function sync(args = {}) {
    last = args;
    const { loading = false, empty = null, failed = false } = args;
    const waiting = loading && !failed;
    if (!waiting) { stop(); due = false; } else if (!due && !timer) {
      if (delay > 0) timer = setTimeout(() => { timer = null; due = true; sync(last); }, delay); else due = true;
    }
    const showLoad = waiting && due;
    const showEmpty = !loading && !failed && !!empty;
    if (showEmpty && emptyEl.textContent !== empty) emptyEl.textContent = empty;
    loadEl.hidden = !showLoad;
    emptyEl.hidden = !showEmpty;
    node.hidden = !showLoad && !showEmpty;
    return { loading: showLoad, showEmpty };
  }
  return { node, emptyEl, loadEl, sync, destroy() { stop(); node.remove(); } };
}

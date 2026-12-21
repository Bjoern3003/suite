import { revealRow } from './reveal-row.js';
import { isDeleteKey, isOpenKey, isRenameKey, isSelectAll, inField, programKey } from './keys.js';
import { registerRegionKeys } from './region-keys.js';

export const NAV_IDLE_MS = 150;

export function navIndex(e, n, i, page = 0) {
  if (e.ctrlKey || e.metaKey || e.altKey || !n) return null;
  if (e.key === 'ArrowDown') return i < 0 ? 0 : Math.min(i + 1, n - 1);
  if (e.key === 'ArrowUp') return i < 0 ? 0 : Math.max(i - 1, 0);
  if (e.key === 'Home') return 0;
  if (e.key === 'End') return n - 1;
  if (page > 0 && e.key === 'PageDown') return i < 0 ? 0 : Math.min(i + page, n - 1);
  if (page > 0 && e.key === 'PageUp') return i < 0 ? 0 : Math.max(i - page, 0);
  return null;
}

export function navTarget(e, rows, cur) {
  const to = navIndex(e, rows.length, rows.indexOf(cur));
  return to === null ? null : { tr: rows[to], shift: !!e.shiftKey };
}

export function scrollRowIntoView(tr) {
  revealRow(tr, 'nearest');
}

export function syncTabStops(container, rowSel) {
  const rows = [...container.querySelectorAll(rowSel)];
  if (!rows.length) return;
  const act = globalThis.document?.activeElement;
  const stop = rows.find((r) => r === act || r.contains(act)) ?? rows.find((r) => r.classList.contains('selected')) ?? rows[0];
  for (const r of rows) {
    const want = r === stop ? '0' : '-1';
    if (r.getAttribute('tabindex') !== want) r.setAttribute('tabindex', want);
  }
}

export function createRowNav(container, rowSel) {
  let pending = null;
  let timer = 0;
  const idOf = (tr) => [...tr.attributes].filter((a) => a.name.startsWith('data-')).map((a) => [a.name, a.value]);
  const rowsNow = () => [...container.querySelectorAll(rowSel)];
  const findRow = (p) => rowsNow().find((r) => p.id.every(([k, v]) => r.getAttribute(k) === v)) ?? (p.tr.isConnected ? p.tr : null);
  const fire = (tr, shift) => {
    tr.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, shiftKey: shift }));
    const now = tr.isConnected ? tr : globalThis.document?.activeElement;
    if (now?.tagName === 'TR') scrollRowIntoView(now);
  };
  const stop = () => { clearTimeout(timer); timer = 0; };
  const flush = () => {
    stop();
    const p = pending;
    pending = null;
    const tr = p && findRow(p);
    if (tr) fire(tr, p.shift);
  };
  const cancel = () => {
    stop();
    const p = pending;
    pending = null;
    if (!p) return;
    for (const r of rowsNow()) r.classList.toggle('selected', p.was.has(r));
  };
  return {
    go(tr, shift, repeat = false) {
      tr.focus({ preventScroll: true });
      scrollRowIntoView(tr);
      if (!repeat) { stop(); pending = null; fire(tr, shift); return; }
      if (!pending) pending = { was: new Set(rowsNow().filter((r) => r.classList.contains('selected'))) };
      Object.assign(pending, { tr, shift, id: idOf(tr) });
      if (!shift) for (const r of rowsNow()) r.classList.toggle('selected', r === tr); else tr.classList.add('selected');
      stop();
      timer = setTimeout(flush, NAV_IDLE_MS);
    },
    flush,
    cancel,
    destroy() { stop(); pending = null; },
  };
}

export function wireTableKeys(listEl, { rowSel, onOpen, onRename, onDelete, onSelectAll, onProgram, readonly = false, virtual = null }) {
  const ac = new AbortController();
  const nav = createRowNav(listEl, rowSel);
  const isReadonly = () => (typeof readonly === 'function' ? !!readonly() : !!readonly);
  if (!listEl.hasAttribute('tabindex')) listEl.setAttribute('tabindex', '-1');
  listEl.addEventListener('keydown', (e) => {
    if (e.defaultPrevented) return;
    const v = virtual?.() ?? null;
    if (e.target === listEl) {
      const from = v ? v.focusIndex() : null;
      if (from !== null) {
        const to = navIndex(e, v.count(), from, v.pageRows());
        if (to !== null) { e.preventDefault(); const next = v.reveal(to); if (next) nav.go(next, e.shiftKey, e.repeat); return; }
      }
      if (!isSelectAll(e)) return;
      const rows = [...listEl.querySelectorAll(rowSel)];
      const cur = rows.find((r) => r.classList.contains('selected')) ?? rows[0];
      if (cur) onSelectAll?.(cur, e);
      e.preventDefault();
      return;
    }
    const tr = e.target;
    if (!tr?.matches?.(rowSel) || inField(tr)) return;
    let go;
    if (v) {
      const to = navIndex(e, v.count(), v.indexOf(tr), v.pageRows());
      const next = to === null ? null : v.reveal(to);
      go = next ? { tr: next, shift: !!e.shiftKey } : null;
    } else go = navTarget(e, [...listEl.querySelectorAll(rowSel)], tr);
    if (go) { e.preventDefault(); nav.go(go.tr, go.shift, e.repeat); return; }
    if (!['Shift', 'Control', 'Alt', 'Meta', 'AltGraph'].includes(e.key)) nav.flush();
    if (isSelectAll(e)) { onSelectAll?.(tr, e); e.preventDefault(); return; }
    const prog = onProgram ? programKey(e) : null;
    if (prog) { if (onProgram(tr, prog, e) !== false) e.preventDefault(); return; }
    let handler = null;
    if (isOpenKey(e)) handler = onOpen;
    else if (isRenameKey(e)) handler = isReadonly() ? null : onRename;
    else if (isDeleteKey(e)) handler = isReadonly() ? null : onDelete;
    if (!handler) return;
    if (handler(tr, e) !== false) e.preventDefault();
  }, { signal: ac.signal });
  let queued = false;
  const sync = () => syncTabStops(listEl, rowSel);
  listEl.addEventListener('focusin', sync, { signal: ac.signal });
  listEl.addEventListener('pointerdown', (e) => {
    nav.cancel();
    const tr = e.target?.closest?.(rowSel);
    if (tr && listEl.contains(tr) && !inField(e.target) && document.activeElement !== tr) tr.focus({ preventScroll: true });
  }, { signal: ac.signal, capture: true });
  listEl.addEventListener('focusout', (e) => { if (!listEl.contains(e.relatedTarget)) nav.cancel(); }, { signal: ac.signal });
  const mo = typeof MutationObserver === 'function' ? new MutationObserver(() => { if (queued) return; queued = true; queueMicrotask(() => { queued = false; sync(); }); }) : null;
  mo?.observe(listEl, { childList: true, subtree: true });
  sync();
  registerRegionKeys(listEl, { rowSel, signal: ac.signal });
  return { destroy() { ac.abort(); mo?.disconnect(); nav.destroy(); } };
}

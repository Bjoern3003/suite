import { nextTableSelection } from '../core/multi-page.js';
import { wireTableKeys } from './table-keys.js';
import { mod, inField, isMac } from './keys.js';

export function createTableSelection(container, props = {}) {
  let p = { ...props };
  let ids = [];
  let idSet = new Set();
  let anchor = null;
  let base = [];
  let active = null;
  let keysCtl = null;
  let destroyed = false;
  const ac = new AbortController();

  const attr = () => p.attr ?? 'data-id';
  const rowSel = () => p.rowSel ?? `tbody tr[${attr()}]`;
  const parse = (v) => (p.parseId ? p.parseId(v) : v);
  const idOf = (tr) => (tr?.hasAttribute?.(attr()) ? parse(tr.getAttribute(attr())) : null);
  const rowEls = () => [...container.querySelectorAll(rowSel())];
  const order = () => (p.order ? p.order() : rowEls().map(idOf));
  const multi = () => p.multi !== false;
  const can = (id) => (p.canSelect ? !!p.canSelect(id) : true);
  const paint = () => {
    if (p.paint) { p.paint(idSet); return; }
    for (const tr of rowEls()) tr.classList.toggle('selected', idSet.has(idOf(tr)));
  };
  const state = (source) => ({ ids: [...ids], active, anchor, source });
  const apply = (next, source) => {
    const changed = next.ids.length !== ids.length || next.ids.some((x, i) => x !== ids[i]) || next.active !== active || next.anchor !== anchor;
    ids = next.ids;
    idSet = new Set(ids);
    anchor = next.anchor;
    active = next.active;
    base = next.base ?? [];
    paint();
    if (changed || source === 'click' || source === 'key') p.onChange?.(state(source));
  };

  function click(id, e, source = 'click') {
    if (destroyed) return;
    if (!can(id)) return;
    const range = multi() && !!e?.shiftKey && ids.length > 0;
    const r = nextTableSelection({ ids, anchor, base: base.filter((x) => idSet.has(x)) }, id, multi() ? { ctrl: !!e && mod(e), shift: !!e?.shiftKey } : {}, range ? order() : []);
    const list = r.ids.filter(can);
    apply({ ids: list, anchor: r.anchor, active: r.active, base: r.base.filter(can) }, source);
  }
  const moveTo = (id, { shift = false } = {}) => click(id, { shiftKey: !!shift }, 'key');
  const only = (id, source = 'set') => { if (!destroyed) apply({ ids: [id], anchor: id, active: id, base: [] }, source); };
  function selectAll(tr) {
    if (destroyed || !multi()) return;
    const all = order().filter(can);
    if (!all.length) return;
    const own = tr ? idOf(tr) : null;
    const act = own !== null && can(own) ? own : tr ? all[0] : active ?? all[0];
    apply({ ids: all, anchor: anchor ?? act, active: act, base: [] }, 'select-all');
  }
  const clear = () => { if (!destroyed) apply({ ids: [], anchor: null, active: null, base: [] }, 'clear'); };
  function contextSelect(id) {
    if (destroyed || !can(id)) return false;
    if (idSet.has(id)) { if (active !== id) apply({ ids, anchor, active: id, base }, 'context'); return false; }
    only(id, 'context');
    return true;
  }
  function prune(validIds) {
    if (destroyed) return;
    const ok = new Set(validIds);
    const keep = ids.filter((x) => ok.has(x));
    if (keep.length === ids.length && (active === null || ok.has(active))) return;
    apply({ ids: keep, anchor: ok.has(anchor) ? anchor : keep[0] ?? null, active: active !== null && ok.has(active) ? active : keep.at(-1) ?? null, base: base.filter((x) => ok.has(x)) }, 'prune');
  }
  const set = (s = {}) => { if (!destroyed) { const nids = [...(s.ids ?? ids)]; const keep = new Set(nids); apply({ ids: nids, anchor: s.anchor === undefined ? anchor : s.anchor, active: s.active === undefined ? active : s.active, base: s.base ?? base.filter((x) => keep.has(x)) }, 'set'); } };

  const rowOf = (e) => { const tr = e.target?.closest?.(rowSel()); return tr && container.contains(tr) ? tr : null; };
  const focusRow = (tr) => {
    if (!tr) return;
    if (!tr.hasAttribute('tabindex')) tr.setAttribute('tabindex', '-1');
    if (globalThis.document?.activeElement !== tr) tr.focus({ preventScroll: true });
  };
  container.addEventListener('mousedown', (e) => {
    const tr = rowOf(e);
    if ((e.shiftKey || mod(e)) && tr && !inField(e.target)) { e.preventDefault(); focusRow(tr); }
  }, { signal: ac.signal });
  container.addEventListener('click', (e) => {
    const tr = rowOf(e);
    if (!tr || inField(e.target)) return;
    if (isMac() && e.ctrlKey) return;
    const id = idOf(tr);
    click(id, e);
    if (can(id) && !e.shiftKey && !mod(e)) p.onActivate?.(id, e, tr);
    if (e.detail === 2) p.onOpen?.(id, e, tr);
  }, { signal: ac.signal });
  container.addEventListener('contextmenu', (e) => {
    const tr = rowOf(e);
    if (!tr) return;
    if (!inField(e.target)) focusRow(tr);
    const id = idOf(tr);
    contextSelect(id);
    p.onContextMenu?.(id, e, tr);
  }, { signal: ac.signal });
  let focusId = null;
  let docAc = null;
  ac.signal.addEventListener('abort', () => docAc?.abort(), { once: true });
  const setFocusId = (v) => {
    focusId = v;
    if (v === null) { docAc?.abort(); docAc = null; return; }
    if (docAc || !globalThis.document) return;
    docAc = new AbortController();
    globalThis.document.addEventListener('pointerdown', (e) => { if (!container.contains(e.target)) setFocusId(null); }, { signal: docAc.signal, capture: true });
  };
  container.addEventListener('focusin', (e) => { const tr = rowOf(e); setFocusId(tr ? idOf(tr) : null); }, { signal: ac.signal });
  container.addEventListener('focusout', (e) => { if (e.relatedTarget && !container.contains(e.relatedTarget)) setFocusId(null); }, { signal: ac.signal });
  function restoreFocus() {
    const doc = globalThis.document;
    if (focusId === null || !doc || (doc.activeElement && doc.activeElement !== doc.body)) return;
    const rows = rowEls();
    const tr = rows.find((r) => idOf(r) === focusId) ?? rows.find((r) => active !== null && idOf(r) === active) ?? rows[0];
    const target = tr ?? container;
    if (!target.hasAttribute('tabindex')) target.setAttribute('tabindex', '-1');
    target.focus({ preventScroll: true });
  }
  if (p.keys !== false) keysCtl = wireTableKeys(container, { ...p.keyHandlers, rowSel: rowSel(), onSelectAll: (tr, e) => { selectAll(tr); p.keyHandlers?.onSelectAll?.(tr, e); } });

  return {
    ids: () => [...ids], active: () => active, anchor: () => anchor, has: (id) => idSet.has(id), count: () => ids.length,
    state: () => state('get'), click, moveTo, only, selectAll, clear, set, prune, contextSelect,
    dragIds: (id) => (multi() && idSet.has(id) ? [...ids] : [id]),
    forgetFocus: () => setFocusId(null),
    sync() { paint(); restoreFocus(); },
    update(next = {}) { p = { ...p, ...next }; },
    destroy() { if (destroyed) return; destroyed = true; ac.abort(); keysCtl?.destroy(); keysCtl = null; },
  };
}

import { regionKey, ownsKey, copyKey } from './keys.js';
import { activeRegion } from './region-mark.js';

const STATE = new WeakMap();

const shown = (node) => node.isConnected && node.getClientRects().length > 0;
const POPUP = '[role="combobox"][aria-expanded="true"], [aria-haspopup]:not([aria-haspopup="false"])[aria-expanded="true"], body > [role="listbox"]';
const popupOpen = (doc) => Array.from(doc.querySelectorAll(`[role="menu"], ${POPUP}`)).some((m) => !m.closest('[hidden]'));
const IGNORE_POINT = 'dialog, [role="menu"], [role="listbox"]';

function selectedRow(host, rowSel) {
  const rows = Array.from(host.querySelectorAll(rowSel)).filter((r) => r.classList.contains('selected'));
  return rows.find((r) => r.getAttribute('tabindex') === '0') ?? rows[0] ?? null;
}

function regionOf(st, tgt, doc) {
  if (tgt && tgt !== doc.body && tgt !== doc.documentElement) return activeRegion(tgt);
  const pt = st.point;
  if (pt && !pt.region) return null;
  if (pt?.region.isConnected) { const r = activeRegion(pt.region); if (r) return r; }
  return activeRegion(null);
}

export function regionKeyTarget(e) {
  const doc = e.target?.ownerDocument ?? (e.target?.nodeType === 9 ? e.target : null);
  const st = doc && STATE.get(doc);
  if (!st || st.forwarding || e.defaultPrevented) return null;
  const kind = regionKey(e);
  if (!kind) return null;
  const tgt = e.target?.closest ? e.target : null;
  if (tgt && (tgt.closest('dialog') || ownsKey(tgt, kind))) return null;
  if (doc.querySelector('dialog[open]') || popupOpen(doc)) return null;
  if (kind === 'clip' && doc.getSelection?.()?.toString()) return null;
  const hosts = [...st.hosts];
  if (tgt && hosts.some((h) => h.handles(tgt))) return null;
  const region = regionOf(st, tgt, doc);
  if (!region) return null;
  let cand = hosts.filter((h) => region.contains(h.host) && shown(h.host) && !h.host.closest('dialog'));
  if (cand.length > 1) cand = cand.filter((h) => h.selected());
  if (cand.length !== 1) return null;
  return cand[0].target() ?? cand[0].host;
}

function onKey(e) {
  const to = regionKeyTarget(e);
  if (!to) return;
  const st = STATE.get(e.currentTarget);
  const fwd = copyKey(e, e.currentTarget.defaultView);
  st.forwarding = true;
  try { to.dispatchEvent(fwd); } finally { st.forwarding = false; }
  if (fwd.defaultPrevented) e.preventDefault();
}

function onPoint(e) {
  const t = e.target;
  if (!t?.closest || t.closest(IGNORE_POINT)) return;
  const doc = t.ownerDocument;
  const st = STATE.get(doc);
  if (st) st.point = { region: t === doc.body || t === doc.documentElement ? null : activeRegion(t) };
}

function stateOf(doc) {
  let st = STATE.get(doc);
  if (!st) {
    const ac = new AbortController();
    st = { hosts: new Set(), forwarding: false, point: null, ac };
    STATE.set(doc, st);
    doc.addEventListener('keydown', onKey, { signal: ac.signal });
    doc.addEventListener('pointerdown', onPoint, { signal: ac.signal, capture: true });
  }
  return st;
}

export function registerRegionKeys(host, { rowSel = null, target = null, handles = null, selected = null, signal = null } = {}) {
  if (signal?.aborted) return () => {};
  const doc = host.ownerDocument;
  const st = stateOf(doc);
  const entry = {
    host,
    target: target ?? (() => (rowSel ? selectedRow(host, rowSel) : null)),
    handles: handles ?? ((n) => !!rowSel && host.contains(n) && !!n.closest(rowSel)),
    selected: selected ?? (() => !!rowSel && !!selectedRow(host, rowSel)),
  };
  st.hosts.add(entry);
  const off = () => {
    if (!st.hosts.delete(entry) || st.hosts.size) return;
    st.ac.abort();
    if (STATE.get(doc) === st) STATE.delete(doc);
  };
  signal?.addEventListener('abort', off, { once: true });
  return off;
}

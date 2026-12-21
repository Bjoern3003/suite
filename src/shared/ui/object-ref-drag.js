import { el } from './dom.js';
import { t } from './i18n.js';
import { LINK_ALLOWED, linkEffect } from './drag-effect.js';

export const OBJREF_DRAG_TYPE = 'application/x-openknx-objref';
export const OBJREF_NONE_TYPE = 'application/x-openknx-objref-none';

const typesOf = (dt) => [...(dt?.types ?? [])];
export function refDragState(dt) {
  const types = typesOf(dt);
  if (types.includes(OBJREF_DRAG_TYPE)) return 'ok';
  if (types.includes(OBJREF_NONE_TYPE)) return 'none';
  return null;
}
export function readRefDrag(dt) {
  try {
    const v = JSON.parse(dt?.getData?.(OBJREF_DRAG_TYPE) || 'null');
    return v && typeof v.kind === 'string' && typeof v.id === 'string' && v.id ? { kind: v.kind, id: v.id, ...(typeof v.deviceId === 'string' && v.deviceId && { deviceId: v.deviceId }) } : null;
  } catch { return null; }
}
export function setRefDrag(dt, ref) {
  if (!dt || !ref) return;
  if (ref.none || !ref.id) dt.setData(OBJREF_NONE_TYPE, '1');
  else dt.setData(OBJREF_DRAG_TYPE, JSON.stringify({ kind: ref.kind, id: ref.id, ...(ref.deviceId && { deviceId: ref.deviceId }) }));
  if (dt.effectAllowed === 'uninitialized') dt.effectAllowed = LINK_ALLOWED;
}
const effectOf = (dt) => (['move', 'copyMove'].includes(dt.effectAllowed) ? 'move' : ['copy'].includes(dt.effectAllowed) ? 'copy' : linkEffect());

export function wireRefTarget(node, { linkDrag = null, text = () => t('Objektreferenz setzen'), hint: withHint = true, onDrop, onNone }) {
  const hint = () => el('div', 'drop-hint', {}, el('span', 'mdi mdi-link-plus', { 'aria-hidden': 'true' }), el('span', '', { text: t('Loslassen zum Setzen der Objektreferenz') }));
  const clear = () => { node.classList.remove('is-drop-target'); node.querySelector(':scope > .drop-hint')?.remove(); };
  const stateOf = (dt) => { const s = refDragState(dt); return s === 'ok' && !onDrop ? 'none' : s; };
  node.addEventListener('dragover', (e) => {
    const state = stateOf(e.dataTransfer);
    if (!state || e.ctrlKey || e.shiftKey || e.altKey || e.metaKey) return;
    e.preventDefault();
    if (state === 'none') { e.dataTransfer.dropEffect = effectOf(e.dataTransfer); return; }
    if (linkDrag?.active()) linkDrag.accept(e, { text: text() }); else e.dataTransfer.dropEffect = effectOf(e.dataTransfer);
    if (!node.classList.contains('is-drop-target')) { node.classList.add('is-drop-target'); if (withHint) node.append(hint()); }
  });
  node.addEventListener('dragleave', (e) => { if (!node.contains(e.relatedTarget)) clear(); });
  node.addEventListener('drop', (e) => {
    const state = stateOf(e.dataTransfer);
    clear();
    if (!state || e.ctrlKey || e.shiftKey || e.altKey || e.metaKey) return;
    e.preventDefault();
    e.stopPropagation();
    if (state === 'none') { onNone?.(); return; }
    const ref = readRefDrag(e.dataTransfer);
    if (ref) onDrop?.(ref);
  });
}

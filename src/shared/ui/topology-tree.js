import { createContextMenu } from './context-menu.js';
import { singleLine, keepSpaces } from '../core/format.js';
import { el, sameData, cloneData } from './dom.js';
import { setRefDrag } from './object-ref-drag.js';
import { t } from './i18n.js';
import { LINK_ALLOWED, linkEffect } from './drag-effect.js';
import { isDeleteKey, isRenameKey, isOpenKey, inField, programKey } from './keys.js';
import { scrollRowIntoView } from './table-keys.js';
import { registerRegionKeys } from './region-keys.js';
import { centerRow, revealRowIfHidden, revealRowCentered, subtreeScroll } from './reveal-row.js';
import { foldMenu, foldChanges, isFoldAction, FOLD_TOGGLE } from './fold-menu.js';
import { nextTreeSelection } from '../core/multi-page.js';

export const DRAG_TYPE = 'application/x-openknx-products';
export const ENTRY_DRAG_TYPE = 'application/x-openknx-entry';
export const isEntryDrag = (dt) => !!dt && [...(dt.types ?? [])].includes(ENTRY_DRAG_TYPE);
export const DEVICE_DRAG_TYPE = 'application/x-openknx-device';
export const isProductDrag = (dt) => !!dt && [...(dt.types ?? [])].some((t) => t === DRAG_TYPE || t === 'Files');
export const isDeviceDrag = (dt) => !!dt && [...(dt.types ?? [])].includes(DEVICE_DRAG_TYPE);
export function deviceDragIds(dt) {
  const raw = dt?.getData?.(DEVICE_DRAG_TYPE) ?? '';
  if (raw.startsWith('[')) { try { const l = JSON.parse(raw); return Array.isArray(l) ? l.map(String) : []; } catch { return []; } }
  return raw ? [raw] : [];
}
export const SPACE_DRAG_TYPE = 'application/x-openknx-space';
export const isSpaceDrag = (dt) => !!dt && [...(dt.types ?? [])].includes(SPACE_DRAG_TYPE);
export const GA_DRAG_TYPE = 'application/x-openknx-ga';
export const COM_DRAG_TYPE = 'application/x-openknx-com';
export function gaDragIds(dt) {
  const raw = dt?.getData(GA_DRAG_TYPE) ?? '';
  if (!raw) return [];
  try { const v = JSON.parse(raw); if (Array.isArray(v)) return v.filter((x) => typeof x === 'string' && x); } catch { }
  return [raw];
}
export const isGaDrag = (dt) => !!dt && [...(dt.types ?? [])].includes(GA_DRAG_TYPE);
export const GA_GROUP_DRAG_TYPE = 'application/x-openknx-ga-group';
export const isGaGroupDrag = (dt) => !!dt && [...(dt.types ?? [])].includes(GA_GROUP_DRAG_TYPE);
export function gaSourceIds(dt) {
  const ids = gaDragIds(dt);
  if (ids.length) return ids;
  try { const v = JSON.parse(dt?.getData(GA_GROUP_DRAG_TYPE) ?? ''); return Array.isArray(v) ? v.filter((x) => typeof x === 'string' && x) : []; } catch { return []; }
}
export const TUNNEL_DRAG_TYPE = 'application/x-openknx-tunnel';
export const isTunnelDrag = (dt) => !!dt && [...(dt.types ?? [])].includes(TUNNEL_DRAG_TYPE);
export function tunnelDragItems(dt) {
  try {
    const v = JSON.parse(dt?.getData(TUNNEL_DRAG_TYPE) ?? '');
    return Array.isArray(v) ? v.filter((x) => x && typeof x.dev === 'string' && Number.isInteger(x.index)) : [];
  } catch { return []; }
}
export const isComDrag = (dt) => !!dt && [...(dt.types ?? [])].includes(COM_DRAG_TYPE);
export const MULTI_DRAG_TYPE = 'application/x-openknx-multi';
export const isMultiDrag = (dt) => !!dt && [...(dt.types ?? [])].includes(MULTI_DRAG_TYPE);
export function multiDragInfo(dt) {
  try { const v = JSON.parse(dt?.getData(MULTI_DRAG_TYPE) ?? ''); return v && typeof v === 'object' ? v : null; } catch { return null; }
}
export const ASSOC_DRAG_TYPE = 'application/x-openknx-assoc';
export const isAssocDrag = (dt) => !!dt && [...(dt.types ?? [])].includes(ASSOC_DRAG_TYPE);
export const FUNC_DRAG_TYPE = 'application/x-openknx-function';
export const isFuncDrag = (dt) => !!dt && [...(dt.types ?? [])].includes(FUNC_DRAG_TYPE);
export const RANGE_DRAG_TYPE = 'application/x-openknx-ga-range';
export const isRangeDrag = (dt) => !!dt && [...(dt.types ?? [])].includes(RANGE_DRAG_TYPE);
const moveText = (target) => t('Verschieben nach {target}', { target });

export const TREE_NAV_IDLE_MS = 250;
const NAV_KEYS = ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End'];
const MODIFIER_KEYS = ['Shift', 'Control', 'Alt', 'Meta', 'AltGraph'];

export const VIRTUAL_MIN = 200;
export const VIRTUAL_BUFFER = 30;
const FALLBACK_ROWS = 40;

const EXPAND_DELAY = 700;

export function createTopologyTree(host, props) {
  let p = { nodes: [], selected: null, expanded: new Set(), ...props };
  let alive = true;
  const menu = createContextMenu();
  const uid = `tt${Math.random().toString(36).slice(2, 8)}`;
  let pend = null;
  let held = null;
  let fired = null;
  let selAnchor = null;
  let selBase = [];
  let told = null;
  let hint = null;
  let marks = { nodes: new Set(), first: null, direct: false, explicit: false };
  let rowNo = 0;
  const rowOf = new Map();
  let hover = null;
  const stopHover = () => { if (hover) clearTimeout(hover.timer); hover = null; };
  const root = el('div', 'topology-tree', { role: 'tree', tabindex: '0', 'data-tooltip-at': 'mouse' });
  host.append(root);

  const stopPend = () => { if (pend) clearTimeout(pend.timer); pend = null; };
  function markState() {
    const ex = pend ?? (held && held.base === p.selected ? held : null);
    const key = ex ? ex.key : p.selected;
    const none = { nodes: new Set(), first: null, direct: false, explicit: false };
    if (key == null) return none;
    const vis = visible();
    const hits = vis.filter((v) => v.n.key === key);
    if (hits.length && !ex && p.marked?.size > 1) {
      const all = vis.filter((v) => p.marked.has(v.n.key) || v.n.key === key).map((v) => v.n);
      return { nodes: new Set(all), first: hits[0].n, direct: true, explicit: false };
    }
    if (hits.length) {
      if (ex) { const v = hits[ex.occ] ?? hits[0]; return { nodes: new Set([v.n]), first: v.n, direct: true, explicit: true }; }
      return { nodes: new Set(hits.map((v) => v.n)), first: ((p.pickTrade != null && hits.find((v) => v.n.trade === p.pickTrade)) || hits.find((v) => !v.mirrored) || hits[0]).n, direct: true, explicit: false };
    }
    const path = pathOf(p.nodes, key);
    if (path) for (let i = 0; i < path.length - 1; i++) if (!isOpen(path[i], i)) return { nodes: new Set([path[i]]), first: path[i], direct: false, explicit: false };
    return none;
  }
  const sigOf = () => `${p.selected}|${[...(p.marked ?? [])].sort().join(',')}`;
  const isGaKey = (k) => String(k).startsWith('ga:');
  const occOf = (n) => visible().filter((v) => v.n.key === n.key).findIndex((v) => v.n === n);

  function closeMenu() { menu.close(); }

  function foldables(nodes = p.nodes, depth = 0, path = [], out = []) {
    for (const n of nodes) {
      const here = [...path, n];
      if (n.kids?.length && (depth > 0 || n.collapsible)) out.push({ n, depth, path: here });
      foldables(n.kids ?? [], depth + 1, here, out);
    }
    return out;
  }
  const foldList = () => foldables().map((f) => ({ key: f.n.key, path: f.path.map((x) => x.key), open: isOpen(f.n, f.depth) }));
  const leafPath = (n) => (pathOf(p.nodes, n.key) ?? [n]).map((x) => x.key);
  function foldItems(n) {
    if (!p.onToggle) return [];
    return foldMenu(foldList(), n.key, leafPath(n));
  }
  function applyFold(action, n) {
    const keys = new Set(foldChanges(foldList(), action, n.key, leafPath(n)));
    const list = [];
    for (const f of foldables()) if (keys.delete(f.n.key)) list.push(f.n);
    if (!list.length) return;
    if (action === FOLD_TOGGLE && list.length === 1) startFold(list[0], foldables().find((f) => f.n === list[0])?.depth ?? 1);
    if (p.onFold) p.onFold(list); else for (const x of list) p.onToggle?.(x);
  }
  function openMenu(n, x, y, target) {
    const own = p.menu?.(n) ?? [];
    const fold = foldItems(n);
    const items = fold.length ? [...own, ...(own.length ? [{ separator: true }] : []), ...fold] : own;
    menu.open(items, x, y, (action) => { if (!alive) return; if (isFoldAction(action)) applyFold(action, n); else p.onMenu?.(n, action); }, { target });
  }

  const takesRange = (n, dt) => !!n.dropRange && (isRangeDrag(dt) || (n.dropRange !== 'ranges' && isGaDrag(dt)));

  function wireDrop(r, n) {
    const accepts = (dt, e) => (p.altTarget && e?.altKey && isComDrag(dt)) || (n.dropKo && (isGaDrag(dt) || (isComDrag(dt) && !isAssocDrag(dt)))) || (n.drop && (isProductDrag(dt) || isDeviceDrag(dt))) || (n.dropSpace && isSpaceDrag(dt)) || (n.dropCom && isComDrag(dt))
      || (n.dropFunc && isFuncDrag(dt)) || (n.dropGa && isGaDrag(dt)) || (n.dropDevice && isDeviceDrag(dt)) || takesRange(n, dt);
    const flagged = (dt, e) => (p.altTarget && e?.altKey && isComDrag(dt)) || (n.dropCom && isComDrag(dt)) || (n.dropKo && (isGaDrag(dt) || (isComDrag(dt) && !isAssocDrag(dt)))) || (n.dropGa && isGaDrag(dt)) || (n.dropFunc && isFuncDrag(dt)) || takesRange(n, dt);
    const modified = (e, dt) => e.ctrlKey || e.shiftKey || e.metaKey || (e.altKey && !(p.altTarget && isComDrag(dt)));
    r.addEventListener('dragover', (e) => {
      if (!accepts(e.dataTransfer, e)) return;
      const dt = e.dataTransfer;
      if (flagged(dt, e)) {
        const text = (n.dropFunc && isFuncDrag(dt)) || takesRange(n, dt) ? moveText(n.label) : undefined;
        const ok = p.linkDrag ? p.linkDrag.accept(e, { text, selected: !!p.altTarget && isComDrag(dt) }) : !modified(e, dt) && (e.preventDefault(), (dt.dropEffect = linkEffect()), true);
        r.classList.toggle('is-link-target', !!ok);
        return;
      }
      e.preventDefault();
      dt.dropEffect = isDeviceDrag(dt) || isSpaceDrag(dt) ? 'move' : 'copy';
      r.classList.add('is-drop-target');
    });
    r.addEventListener('dragleave', () => r.classList.remove('is-drop-target', 'is-link-target'));
    r.addEventListener('drop', (e) => {
      r.classList.remove('is-drop-target', 'is-link-target');
      if (!accepts(e.dataTransfer, e) || (flagged(e.dataTransfer, e) && modified(e, e.dataTransfer))) return;
      e.preventDefault();
      if (!alive) return;
      if (p.altTarget && e.altKey && isComDrag(e.dataTransfer)) p.onDrop?.(n, e.dataTransfer, { selected: true });
      else p.onDrop?.(n, e.dataTransfer);
    });
  }

  const isOpen = (n, depth) => (depth === 0 ? !n.collapsible || !p.expanded.has(`${n.key}:closed`) : p.expanded.has(n.key));

  function row({ n, depth, sh }) {
    const kids = n.kids ?? [];
    const isRoot = depth === 0;
    const open = isOpen(n, depth);
    const on = marks.nodes.has(n);
    const tip = n.title ?? n.label;
    const toggle = (!isRoot || n.collapsible) && kids.length ? el('span', `topology-toggle mdi ${open ? 'mdi-chevron-down' : 'mdi-chevron-right'}`) : null;
    const r = el('div', 'topology-row' + (isRoot ? ' is-root' : '') + (isRoot && (n.collapsible || n.indent) ? ' is-collapsible' : '') + (on ? ' is-selected' : '') + (n.drop ? ' is-drop' : ''),
      { role: 'treeitem', id: `${uid}-${rowNo++}`, 'aria-selected': String(on), 'aria-level': String(depth + 1), 'data-key': n.key, style: `--depth:${depth + sh}`, title: tip == null ? tip : String(tip).split(/\r?\n/).map(keepSpaces).join('\n'), 'aria-expanded': kids.length ? String(open) : false },
      toggle,
      n.iconNode ?? el('span', `topology-icon mdi mdi-${n.icon ?? 'circle-small'} ${n.iconCls ?? ''}`.trim()),
      el('span', 'topology-label', { text: singleLine(n.label) }),
      n.count !== undefined ? el('span', 'topology-count', { text: String(n.count) }) : null,
      n.badge ? el('span', `topology-badge mdi mdi-${n.badge}`, { 'aria-hidden': 'true' }) : null);
    toggle?.addEventListener('click', (e) => { e.stopPropagation(); userToggle(n, depth); });
    r.addEventListener('click', (e) => {
      if (p.onMark && p.multiKey?.(n) && (e.ctrlKey || e.metaKey || e.shiftKey)) {
        const keys = nextMarks(n, { ctrl: e.ctrlKey || e.metaKey, shift: e.shiftKey });
        e.preventDefault();
        if (!(keys.length === 1 && keys[0] === n.key && !(p.marked?.size > 1) && n.key !== p.selected)) {
          stopPend(); held = null; fired = null; hint = null; told = { keys, sig: sigOf() }; paintMark(); if (alive) p.onMark(keys, n); return; }
      }
      if (p.multiKey?.(n)) { selAnchor = n.key; selBase = []; }
      stopPend(); held = null; fired = null; hint = { key: n.key, occ: occOf(n) }; held = { ...hint, base: p.selected }; if (n.key === p.selected) hint = null; told = n.key === p.selected && !(p.marked?.size > 1) ? null : { keys: p.multiKey?.(n) ? [n.key] : [], sig: sigOf() }; paintMark(); if (alive && p.onSelect?.(n) === false) { held = null; hint = null; told = null; paintMark(); if (kids.length && !open && isOpen(n, depth)) { startFold(n, depth, false); flushFold(); } } });
    if (p.multiKey?.(n)) r.addEventListener('mousedown', (e) => { if (e.shiftKey) e.preventDefault(); });
    r.addEventListener('dblclick', () => { if (toggle && alive && !n.collapsible) userToggle(n, depth); });
    r.addEventListener('contextmenu', (e) => {
      if (!p.menu && !foldItems(n).length) return;
      e.preventDefault();
      if (!alive) return;
      stopPend();
      if (p.marked?.size > 1 && p.marked.has(n.key)) { held = null; }
      else if (held && held.base === p.selected && held.key === n.key) { } else { held = null; if (n.key !== p.selected || p.leaving?.()) { hint = n.key === p.selected ? null : { key: n.key, occ: occOf(n) }; if (p.onSelect?.(n, { menu: true }) === false) { hint = null; paintMark(); }   } }
      openMenu(n, e.clientX, e.clientY, e.target);
    });
    if (n.drop || n.dropSpace || n.dropCom || n.dropFunc || n.dropGa || n.dropDevice || n.dropKo || n.dropRange || p.altTarget) wireDrop(r, n);
    if (!isRoot && kids.length && !open) {
      r.addEventListener('dragenter', () => {
        if (!alive || hover?.key === n.key) return;
        stopHover();
        hover = { key: n.key, timer: setTimeout(() => { hover = null; if (alive) p.onToggle?.(n); }, EXPAND_DELAY) };
      });
      r.addEventListener('dragleave', (e) => { if (hover?.key === n.key && !r.contains(e.relatedTarget)) stopHover(); });
    }
    if (n.refuse) {
      const takes = (dt) => !n.drop && isProductDrag(dt) && !isDeviceDrag(dt);
      r.addEventListener('dragover', (e) => {
        const dt = e.dataTransfer;
        if (!alive || !(isProductDrag(dt) || isDeviceDrag(dt))) return;
        if (takes(dt)) { e.preventDefault(); dt.dropEffect = 'copy'; }
        p.onRefuse?.(n);
      });
      r.addEventListener('drop', (e) => {
        if (!takes(e.dataTransfer)) return;
        e.preventDefault();
        if (alive) p.onDrop?.(n, e.dataTransfer);
      });
    }
    if (n.drag || n.dragSpace || n.dragGa || n.dragFunc || n.dragCom || n.dragRange || n.dragRef || n.dragTunnel || (n.mapGroup && p.gaMapInfo)) {
      r.draggable = true;
      r.addEventListener('dragstart', (e) => {
        e.stopPropagation();
        pinDrag(n);
        setRefDrag(e.dataTransfer, n.dragRef);
        if (n.mapGroup && p.gaMapInfo && mapGroupDrag(e, n)) return;
        if (n.dragCom) {
          if (p.linkDrag) { p.linkDrag.start(e, { type: COM_DRAG_TYPE, data: JSON.stringify(n.dragCom), icon: n.icon ?? 'swap-horizontal-bold', iconCls: n.iconCls }); return; }
          e.dataTransfer.setData(COM_DRAG_TYPE, JSON.stringify(n.dragCom));
          e.dataTransfer.effectAllowed = LINK_ALLOWED;
          return;
        }
        if (n.dragTunnel) {
          const group = p.marked?.size > 1 && p.marked.has(n.key) ? [...p.marked].map((k) => find(p.nodes, k)?.dragTunnel).filter(Boolean) : [];
          const data = JSON.stringify(group.length > 1 ? group : [n.dragTunnel]);
          if (p.linkDrag) { p.linkDrag.start(e, { type: TUNNEL_DRAG_TYPE, data, icon: n.icon ?? 'tunnel-outline', iconCls: n.iconCls }); return; }
          e.dataTransfer.setData(TUNNEL_DRAG_TYPE, data);
          e.dataTransfer.effectAllowed = LINK_ALLOWED;
          return;
        }
        if (n.dragRange) {
          if (p.linkDrag) { p.linkDrag.start(e, { type: RANGE_DRAG_TYPE, data: n.dragRange, icon: n.icon ?? 'view-grid-outline', iconCls: n.iconCls }); return; }
          e.dataTransfer.setData(RANGE_DRAG_TYPE, n.dragRange);
          e.dataTransfer.effectAllowed = LINK_ALLOWED;
          return;
        }
        if (n.dragGa && p.linkDrag) { const ids = gaGroup(n); p.linkDrag.start(e, { type: GA_DRAG_TYPE, data: JSON.stringify(ids), icon: n.icon ?? 'view-grid-outline', iconCls: n.iconCls }); markMulti(e, ids); return; }
        if (n.dragFunc) {
          if (p.linkDrag) { p.linkDrag.start(e, { type: FUNC_DRAG_TYPE, data: n.dragFunc, icon: n.icon, iconCls: n.iconCls }); return; }
          e.dataTransfer.setData(FUNC_DRAG_TYPE, n.dragFunc);
          e.dataTransfer.effectAllowed = LINK_ALLOWED;
          return;
        }
        if (!n.drag && !n.dragSpace && !n.dragGa) return;
        const group = n.drag && p.marked?.size > 1 && p.marked.has(n.key) ? [...p.marked].map((k) => find(p.nodes, k)?.drag).filter(Boolean) : [];
        const gas = !n.drag && !n.dragSpace ? gaGroup(n) : [];
        e.dataTransfer.setData(n.drag ? DEVICE_DRAG_TYPE : n.dragSpace ? SPACE_DRAG_TYPE : GA_DRAG_TYPE, group.length > 1 ? JSON.stringify(group) : gas.length > 1 ? JSON.stringify(gas) : n.drag ?? n.dragSpace ?? n.dragGa);
        e.dataTransfer.effectAllowed = n.dragGa ? LINK_ALLOWED : 'move';
        if (n.dragGa) markMulti(e, gas);
      });
    }
    rowOf.set(n, r);
    return r;
  }

  function visible(nodes = p.nodes, depth = 0, parent = null, out = [], inMirror = false, top = null, shift = 0) {
    nodes.forEach((n, i) => {
      const mirrored = inMirror || !!n.mirror;
      const t0 = top ?? i;
      const sh = shift + (depth === 0 && (n.collapsible || n.indent) ? 1 : 0);
      out.push({ n, depth, parent, mirrored, top: t0, sh });
      if (isOpen(n, depth)) visible(n.kids ?? [], depth + 1, n, out, mirrored, t0, sh);
    });
    return out;
  }

  function pathOf(nodes, key, trail = [], mirrors = false) {
    for (const n of nodes) {
      if (n.mirror && !mirrors) continue;
      const here = [...trail, n];
      if (n.key === key) return here;
      const r = pathOf(n.kids ?? [], key, here, mirrors);
      if (r) return r;
    }
    return mirrors || trail.length ? null : pathOf(nodes, key, trail, true);
  }

  function paintMark() {
    marks = markState();
    for (const [n, r] of rowOf) {
      const on = marks.nodes.has(n);
      if (r.classList.contains('is-selected') !== on) {
        r.classList.toggle('is-selected', on);
        if (r.classList.contains('is-drop')) { r.classList.remove('is-drop'); r.classList.add('is-drop'); }
      }
      r.setAttribute('aria-selected', String(on));
    }
    layout();
    return syncActive();
  }

  function syncActive() {
    const active = marks.first ? rowOf.get(marks.first) : null;
    if (active) root.setAttribute('aria-activedescendant', active.id); else root.removeAttribute('aria-activedescendant');
    if (active && marks.explicit && marks.direct && marks.first.key !== p.selected) root.dataset.picked = marks.first.key; else delete root.dataset.picked;
    if (active && marks.first.trade != null) root.dataset.pickedTrade = marks.first.trade; else delete root.dataset.pickedTrade;
    return active;
  }

  function flush() {
    if (!pend) return null;
    const { key, occ, timer } = pend;
    clearTimeout(timer);
    pend = null;
    const n = visible().filter((v) => v.n.key === key)[occ]?.n ?? find(p.nodes, key);
    if (!n) { paintMark(); return null; }
    held = { key, occ, base: p.selected };
    paintMark();
    const select = alive && (key !== p.selected || !!p.leaving?.());
    if (select) { fired = key; p.onSelect?.(n, { key: true }); }
    return { n, fired: select };
  }

  function go(n) {
    stopPend();
    held = null;
    if (hint && hint.key !== p.selected) fired = hint.key;
    hint = null;
    pend = { key: n.key, occ: occOf(n), timer: setTimeout(flush, TREE_NAV_IDLE_MS) };
    const row = paintMark();
    if (row) { scrollRowIntoView(row); layout(); }
  }

  function navigate(key) {
    const list = visible();
    if (!list.length) return;
    const i = marks.first ? list.findIndex((v) => v.n === marks.first) : -1;
    let to = i;
    if (key === 'ArrowDown') to = i < 0 ? 0 : Math.min(i + 1, list.length - 1);
    else if (key === 'ArrowUp') to = i < 0 ? 0 : Math.max(i - 1, 0);
    else if (key === 'Home') to = 0;
    else if (key === 'End') to = list.length - 1;
    else if (i < 0) to = 0;
    else {
      const { n, depth, parent } = list[i];
      const kids = !!n.kids?.length;
      const open = isOpen(n, depth);
      if (key === 'ArrowRight') {
        if (!kids) return;
        if (!open) { userToggle(n, depth); return; }
        to = i + 1;
      } else if (kids && open && (depth > 0 || n.collapsible)) { userToggle(n, depth); return; }
      else if (parent) to = list.findIndex((v) => v.n === parent);
      else return;
    }
    if (to !== i && to >= 0) go(list[to].n);
  }

  function targetNode() {
    marks = markState();
    return marks.direct ? marks.first : null;
  }

  root.addEventListener('keydown', (e) => {
    if (!alive || e.defaultPrevented || MODIFIER_KEYS.includes(e.key) || inField(e.target)) return;
    if (!e.ctrlKey && !e.metaKey && !e.altKey && NAV_KEYS.includes(e.key)) {
      e.preventDefault();
      if (!e.shiftKey) navigate(e.key);
      return;
    }
    const fl = flush();
    const n = targetNode();
    if (!n) return;
    if (isOpenKey(e)) {
      e.preventDefault();
      if (!fl?.fired) p.onSelect?.(n, { key: true });
      if ((!p.nodes.includes(n) || n.collapsible) && n.kids?.length) userToggle(n, visible().find((v) => v.n === n)?.depth ?? 1);
      return;
    }
    const prog = programKey(e);
    if (prog) {
      const flat = (items) => items.flatMap((x) => (x.items ? flat(x.items) : [x]));
      if (!flat(p.menu?.(n) ?? []).some((x) => x.action === prog && x.shortcut && !x.disabled)) return;
      e.preventDefault();
      p.onMenu?.(n, prog, { key: true });
      return;
    }
    const del = isDeleteKey(e);
    if (!del && !isRenameKey(e)) return;
    if (del && p.onDelete?.(n, parentOf(p.nodes, n))) { e.preventDefault(); return; }
    const action = del ? 'remove' : 'rename';
    const item = (p.menu?.(n) ?? []).find((x) => x.action === action && !x.disabled);
    if (!item) return;
    e.preventDefault();
    p.onMenu?.(n, action, { key: true });
  });
  root.addEventListener('pointerdown', (e) => { stopPend(); if (!(e.ctrlKey || e.metaKey || e.shiftKey)) held = null; paintMark(); }, true);
  root.addEventListener('focusout', (e) => { if (!root.contains(e.relatedTarget)) { stopPend(); paintMark(); } });

  function parentOf(nodes, node, parent = null) {
    for (const n of nodes) {
      if (n === node) return parent;
      const r = parentOf(n.kids ?? [], node, n);
      if (r !== undefined) return r;
    }
    return undefined;
  }

  function find(nodes, key) {
    for (const n of nodes) {
      if (n.key === key) return n;
      const k = find(n.kids ?? [], key);
      if (k) return k;
    }
    return null;
  }

  function gaGroup(n) {
    const all = p.marked?.size > 1 && p.marked.has(n.key) ? [...p.marked].map((k) => find(p.nodes, k)?.dragGa).filter(Boolean) : [];
    return all.length > 1 ? all : [n.dragGa];
  }
  function markMulti(e, ids) {
    if (ids.length < 2 || !p.gaMapInfo) return false;
    const info = p.gaMapInfo(ids, null);
    if (!info) return false;
    e.dataTransfer.setData(MULTI_DRAG_TYPE, JSON.stringify(info));
    return true;
  }
  const gaLeaves = (n, out = []) => { for (const k of n.kids ?? []) { if (k.dragGa) out.push(k.dragGa); else gaLeaves(k, out); } return out; };
  function mapGroupDrag(e, n) {
    const ids = gaLeaves(n);
    if (ids.length < 2) return false;
    const info = p.gaMapInfo(ids, n.key);
    if (!info) return false;
    const data = JSON.stringify(ids);
    const dt = e.dataTransfer;
    if (p.linkDrag) p.linkDrag.start(e, n.dragRange ? { type: RANGE_DRAG_TYPE, data: n.dragRange, icon: n.icon ?? 'view-grid-outline', iconCls: n.iconCls } : { type: GA_GROUP_DRAG_TYPE, data, icon: n.icon ?? 'view-grid-outline', iconCls: n.iconCls });
    else { if (n.dragRange) dt.setData(RANGE_DRAG_TYPE, n.dragRange); dt.effectAllowed = LINK_ALLOWED; }
    dt.setData(GA_GROUP_DRAG_TYPE, data);
    dt.setData(MULTI_DRAG_TYPE, JSON.stringify(info));
    return true;
  }
  function nextMarks(n, mods) {
    const tunnel = (k) => String(k).startsWith('tunnel:');
    const same = (k) => tunnel(k) === tunnel(n.key) && isGaKey(k) === isGaKey(n.key);
    const all = visible();
    const top = all.find((v) => v.n === n)?.top;
    const rows = [...new Set(all.filter((v) => p.multiKey?.(v.n) && same(v.n.key) && (!isGaKey(n.key) || top === undefined || v.top === top)).map((v) => v.n.key))];
    const fresh = told && told.sig === sigOf() ? told : null;
    let ids = fresh ? [...fresh.keys] : p.marked?.size > 1 ? [...p.marked] : [];
    if (ids.length && !same(ids[0])) ids = [];
    if (!ids.length && !fresh) {
      const sel = (held && find(p.nodes, held.key)) || find(p.nodes, p.selected);
      if (sel && p.multiKey?.(sel) && same(sel.key)) ids.push(sel.key);
      else if (!tunnel(n.key) && !isGaKey(n.key)) {
        const lead = p.leadKey?.() ?? (sel ? parentOf(p.nodes, sel)?.key : null);
        const node = lead ? find(p.nodes, lead) : null;
        if (node && p.multiKey?.(node) && same(node.key)) ids.push(node.key);
      }
    }
    let from = selAnchor && rows.includes(selAnchor) ? selAnchor : undefined;
    if (!from) { const k = p.anchorKey?.(); if (k && same(k) && rows.includes(k)) from = k; }
    if (!ids.length && mods.shift && from) ids = [from];
    if (!ids.length) { selAnchor = n.key; selBase = []; return [n.key]; }
    const have = new Set(ids);
    const r = nextTreeSelection({ ids, anchor: from, base: from ? selBase.filter((k) => have.has(k)) : [] }, n.key, mods, rows, { lead: !isGaKey(n.key) });
    selAnchor = r.anchor;
    selBase = r.base;
    return r.ids;
  }

  let built = null;
  const inputsOf = () => ({ ref: p.nodes, nodes: cloneData(p.nodes), expanded: new Set(p.expanded), stepped: !!p.stepped, altTarget: !!p.altTarget, multi: !!p.multiKey });
  const unchanged = () => !!built && built.stepped === !!p.stepped && built.altTarget === !!p.altTarget && built.multi === !!p.multiKey && sameData(built.expanded, p.expanded) && sameData(built.nodes, p.nodes);

  function render() {
    built = inputsOf();
    stopHover();
    root.classList.toggle('is-stepped', !!p.stepped);
    marks = markState();
    rowNo = 0;
    rowOf.clear();
    flat = visible();
    virtual = flat.length > VIRTUAL_MIN;
    shown = [];
    win = null;
    if (!virtual) {
      indexOf = null;
      root.replaceChildren(...flat.map((v) => row(v)));
    } else {
      indexOf = new Map();
      flat.forEach((v, i) => { if (!indexOf.has(v.n)) indexOf.set(v.n, i); });
      root.replaceChildren(el('div', 'topology-spacer', { 'aria-hidden': 'true', style: `height:${flat.length * rowH()}px` }));
      listen();
      layout(true);
    }
    syncActive();
    flushScroll();
    flushFold();
  }

  let flat = [];
  let virtual = false;
  let indexOf = null;
  let shown = [];
  let win = null;
  let dragSrc = null;
  let rowHeight = 0;
  let watched = null;
  let listening = false;
  const life = new AbortController();
  registerRegionKeys(root, { target: () => root, handles: (n) => root.contains(n), selected: () => p.selected != null, signal: life.signal });
  const sizeWatch = typeof ResizeObserver === 'function' ? new ResizeObserver(() => { flushScroll(); flushFold(); layout(); }) : null;
  const rowH = () => {
    if (!rowHeight) rowHeight = parseFloat(globalThis.getComputedStyle?.(root).getPropertyValue('--size-topology-row-h')) || 24;
    return rowHeight;
  };
  function scrollerOf() {
    const doc = root.ownerDocument;
    for (let x = root.parentElement; x && x !== doc.body && x !== doc.documentElement; x = x.parentElement) {
      if (/(auto|scroll|overlay)/.test(globalThis.getComputedStyle(x).overflowY)) return x;
    }
    return null;
  }
  function geometry() {
    const sc = scrollerOf();
    const top = sc ? sc.getBoundingClientRect().top : 0;
    const h = (sc ? sc.clientHeight : globalThis.innerHeight) || 0;
    return { rel: top - root.getBoundingClientRect().top, h: h > 0 ? h : FALLBACK_ROWS * rowH() };
  }
  function watchScroller() {
    if (!sizeWatch || !virtual) return;
    const sc = scrollerOf();
    if (sc === watched) return;
    if (watched) sizeWatch.unobserve?.(watched);
    watched = sc;
    if (sc) sizeWatch.observe(sc);
  }
  function layout(force = false) {
    if (!virtual || !alive) return;
    const N = flat.length;
    const H = rowH();
    const { rel, h } = geometry();
    const fv = Math.min(Math.max(Math.floor(rel / H), 0), Math.max(N - 1, 0));
    const lv = Math.min(Math.max(Math.ceil((rel + h) / H), 0), N);
    const M = VIRTUAL_BUFFER / 2;
    if (!win || (fv < win.a + M && win.a > 0) || (lv > win.b - M && win.b < N)) win = { a: Math.max(0, fv - VIRTUAL_BUFFER), b: Math.min(N, lv + VIRTUAL_BUFFER) };
    const want = new Set();
    for (let i = win.a; i < win.b; i++) want.add(i);
    for (const pin of [marks.first, dragSrc]) { const i = pin ? indexOf.get(pin) : undefined; if (i !== undefined) want.add(i); }
    const idxs = [...want].sort((x, y) => x - y);
    if (!force && idxs.length === shown.length && idxs.every((v, i) => v === shown[i])) return;
    shown = idxs;
    const keep = new Set(idxs.map((i) => flat[i].n));
    for (const [n, r] of rowOf) if (!keep.has(n)) { r.remove(); rowOf.delete(n); }
    for (const c of [...root.children]) if (c.classList.contains('topology-spacer')) c.remove();
    const spacer = (count) => el('div', 'topology-spacer', { 'aria-hidden': 'true', style: `height:${count * H}px` });
    const seq = [];
    let prev = -1;
    for (const i of idxs) {
      if (i > prev + 1) seq.push(spacer(i - prev - 1));
      seq.push(rowOf.get(flat[i].n) ?? row(flat[i]));
      prev = i;
    }
    if (N - 1 > prev) seq.push(spacer(N - 1 - prev));
    let cur = root.firstChild;
    for (const x of seq) { if (cur === x) cur = cur.nextSibling; else root.insertBefore(x, cur); }
    if (hover && ![...rowOf.keys()].some((n) => n.key === hover.key)) stopHover();
  }
  function listen() {
    watchScroller();
    if (listening) return;
    listening = true;
    const doc = root.ownerDocument;
    doc.addEventListener('scroll', (e) => { if (virtual && (e.target === doc || e.target.contains?.(root))) layout(); }, { capture: true, passive: true, signal: life.signal });
    doc.defaultView?.addEventListener('resize', () => layout(), { signal: life.signal });
  }
  function pinDrag(n) {
    if (!virtual) return;
    dragSrc = n;
    const doc = root.ownerDocument;
    const ctl = new AbortController();
    const done = () => { ctl.abort(); if (dragSrc === n) dragSrc = null; layout(); };
    life.signal.addEventListener('abort', () => ctl.abort(), { once: true });
    doc.addEventListener('dragend', done, { capture: true, signal: ctl.signal });
    doc.addEventListener('drop', done, { capture: true, signal: ctl.signal });
  }

  function flushScroll() {
    if (!scrollPending || !alive) return;
    const row = marks.first ? rowOf.get(marks.first) : null;
    if (!row) { scrollPending = false; p.onCentered?.(); return; }
    if (!root.isConnected || !root.getClientRects().length) return;
    scrollPending = false;
    const own = scrollOwn;
    scrollOwn = false;
    if (p.centerOnce) { (p.centerSoft ? revealRowIfHidden : centerRow)(row); p.onCentered?.(); } else if (own) scrollRowIntoView(row); else revealRowCentered(row);
    layout();
    if (fold?.own != null) fold.own = scrollTopNow();
  }

  let fold = null;
  let foldWatch = false;
  const FOLD_WAIT_MS = 2000;
  const scrollTopNow = () => { const sc = scrollerOf(); return sc ? sc.scrollTop : (globalThis.scrollY ?? 0); };
  function startFold(n, depth, check = true) {
    if (!alive || !p.onToggle) return;
    if (fold?.key === n.key) fold = null;
    if (!n.kids?.length || (check && isOpen(n, depth))) return;
    fold = { key: n.key, occ: Math.max(occOf(n), 0), sel: p.selected, t: Date.now(), opened: false, loading: false, own: null };
    if (!foldWatch) {
      foldWatch = true;
      const doc = root.ownerDocument;
      doc.addEventListener('scroll', (e) => {
        if (fold?.own != null && (e.target === doc || e.target.contains?.(root)) && Math.abs(scrollTopNow() - fold.own) > 1) fold = null;
      }, { capture: true, passive: true, signal: life.signal });
    }
  }
  function userToggle(n, depth) {
    if (!alive) return;
    startFold(n, depth);
    p.onToggle?.(n);
  }
  function flushFold() {
    if (!fold || !alive) return;
    const idx = [];
    flat.forEach((v, i) => { if (v.n.key === fold.key) idx.push(i); });
    const i = idx[fold.occ] ?? idx[0];
    if (i === undefined) { fold = null; return; }
    const v = flat[i];
    if (!isOpen(v.n, v.depth)) { if (Date.now() - fold.t > FOLD_WAIT_MS) fold = null; return; }
    const loading = (v.n.kids ?? []).some((k) => String(k.key).startsWith('coload:'));
    if (fold.opened && loading) return;
    if (!root.isConnected || !root.getClientRects().length) return;
    let last = i;
    while (last + 1 < flat.length && flat[last + 1].depth > v.depth) last++;
    const H = rowH();
    const { rel, h } = geometry();
    const d = Math.round(subtreeScroll({ top: i * H, bottom: (last + 1) * H, rel, h }) - rel);
    if (d) { const sc = scrollerOf(); if (sc) sc.scrollTop += d; else globalThis.scrollBy?.(0, d); }
    layout();
    if (!fold.opened && loading) { fold.opened = true; fold.loading = true; fold.own = scrollTopNow(); } else fold = null;
  }
  let scrollPending = p.selected != null;
  let scrollOwn = false;
  render();
  sizeWatch?.observe(root);
  watchScroller();

  return {
    element: root,
    closeMenu,
    centerSelected() {
      const row = alive && marks.first ? rowOf.get(marks.first) : null;
      if (!row || !root.isConnected || !root.getClientRects().length) return false;
      centerRow(row);
      layout();
      if (fold?.own != null) fold.own = scrollTopNow();
      return true;
    },
    update(next = {}) {
      if (!alive) return;
      const was = p.selected;
      const nonceWas = p.revealNonce;
      const selNonceWas = p.selNonce;
      p = { ...p, ...next };
      if (told && told.sig !== sigOf()) told = null;
      const same = unchanged();
      if (same) p = { ...p, nodes: built.ref };
      const changed = p.selected !== was;
      if (p.revealNonce != null && p.revealNonce !== nonceWas) { scrollPending = p.selected != null; scrollOwn = false; }
      if (fold && changed && p.selected !== fold.key && p.selected !== fold.sel) fold = null;
      if (changed) {
        scrollPending = p.selected != null;
        scrollOwn = !!((hint && hint.key === p.selected) || fired === p.selected || (held && held.key === p.selected));
      }
      if (held && held.base !== p.selected) held = p.selected === held.key ? { ...held, base: p.selected } : null;
      if (hint && changed) { if (p.selected === hint.key) held = { ...hint, base: p.selected }; hint = null; }
      if (!changed && p.selNonce !== selNonceWas) { if (held && held.key !== p.selected) held = null; hint = null; told = null; fired = null; }
      if (held && !find(p.nodes, held.key)) held = null;
      if (changed && selAnchor && p.selected !== selAnchor && !(p.marked?.size > 1) && (isGaKey(selAnchor) || (() => { const sn = find(p.nodes, p.selected); return !!sn && !!p.multiKey?.(sn); })())) { selAnchor = null; selBase = []; }
      if (changed && p.selected === fired) fired = null;
      else if (changed && pend && p.selected !== pend.key) { stopPend(); fired = null; }
      if (pend && !find(p.nodes, pend.key)) stopPend();
      if (same) { stopHover(); paintMark(); flushScroll(); flushFold(); } else render();
    },
    destroy() {
      if (!alive) return;
      alive = false;
      life.abort();
      sizeWatch?.disconnect();
      stopPend();
      stopHover();
      menu.destroy();
      root.remove();
    },
  };
}

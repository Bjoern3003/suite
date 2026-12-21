import { el } from './dom.js';
import { t } from './i18n.js';
import { elementText, rowTextCell } from './app-context-menu.js';
import { TOUCH_MENU_ATTR } from './context-menu.js';

const AREA = '[role=tree], [role=grid], [role=listbox], table, [data-touch-area]';
const SELECTED = '.is-selected, .selected, [aria-selected="true"]';
const ROW = '[role=treeitem], tr, [role=row], [role=option]';
const TAP_MS = 350;
const TAP_PX = 10;
const BTN_SIZE = 44;
const BTN_GAP = 14;
const TIP_GAP = 8;
const TIP_CELLS = 3;
const TIP_CELL_CHARS = 28;

const isTouchType = (type) => type === 'touch' || type === 'pen';

function rowHasMenu(row) {
  if (!row?.isConnected) return false;
  if (row.closest('[data-touch-area]')) return true;
  if (row.matches('[role=treeitem]') || row.closest('[role=treeitem]')) return true;
  if (row.closest('button, [role=button], [role=menuitem]')) return false;
  if (row.matches('tr')) return !!rowTextCell(row);
  const cells = row.matches('tr') ? [...row.cells] : [...row.querySelectorAll('td, th, [role=gridcell], [role=cell]')];
  if (cells.length) return cells.some((c) => elementText(c));
  return !!elementText(row);
}

export function createTouchMenu() {
  let alive = true;
  let touch = false;
  let area = null;
  let lastRow = null;
  let btn = null;
  let tip = null;
  let row = null;
  let frame = 0;
  let observer = null;
  let host = null;
  let dismissed = false;
  const taps = new Map();
  let areaKind = '';
  const ac = new AbortController();
  const o = { signal: ac.signal };

  function hide() {
    row = null;
    btn?.remove();
    btn = null;
    tip?.remove();
    tip = null;
  }

  function rowLabel(r) {
    const cut = (x) => (x.length > TIP_CELL_CHARS ? `${x.slice(0, TIP_CELL_CHARS - 1)}…` : x);
    if (r.dataset?.touchLabel) return cut(r.dataset.touchLabel);
    if (r.matches('[data-touch-area]')) return '';
    const first = (node) => elementText(node).split('\n')[0] ?? '';
    const cells = r.matches('tr') ? [...r.cells] : [...r.querySelectorAll('td, th, [role=gridcell], [role=cell]')];
    if (cells.length && !r.matches('[role=treeitem]')) {
      return cells.map(first).filter(Boolean).slice(0, TIP_CELLS).map(cut).join(' · ');
    }
    return cut(first(r));
  }

  function targetRow() {
    if (!area?.isConnected) resolveArea();
    if (!area?.isConnected) return null;
    if (area.matches('[data-touch-area]')) {
      let chosen = null;
      try { chosen = area.dataset.touchArea ? area.querySelector(area.dataset.touchArea) : null; } catch { chosen = null; }
      return chosen ?? area;
    }
    const sel = [...area.querySelectorAll(SELECTED)].filter((x) => x.matches(ROW) || (x.closest(ROW) && area.contains(x.closest(ROW))));
    if (!sel.length) return null;
    return sel.find((x) => lastRow && (x === lastRow || x.contains(lastRow) || lastRow.contains(x))) ?? sel[0];
  }

  function boxOf(x) {
    for (let a = x; a && a !== document.documentElement; a = a.parentElement) {
      const cs = getComputedStyle(a);
      const sc = (v) => v === 'auto' || v === 'scroll' || v === 'overlay';
      if (sc(cs.overflowY || cs.overflow) || sc(cs.overflowX || cs.overflow)) return a;
    }
    return x.closest('.content, .split-body, .project-panel-body, .project-devices-list, dialog') ?? x.parentElement ?? x;
  }

  function areaRect(x) {
    let { left, top, right, bottom } = x.getBoundingClientRect();
    for (let a = x; a; a = a.parentElement) {
      const root = a === document.documentElement;
      const cs = getComputedStyle(a);
      const ox = cs.overflowX || cs.overflow || 'visible';
      const oy = cs.overflowY || cs.overflow || 'visible';
      if (!root && ox === 'visible' && oy === 'visible') continue;
      const b = a.getBoundingClientRect();
      const bw = Math.max(0, (a.offsetWidth || 0) - (a.clientWidth || 0));
      const bh = Math.max(0, (a.offsetHeight || 0) - (a.clientHeight || 0));
      if (root || ox !== 'visible') { left = Math.max(left, b.left); right = Math.min(right, b.right - (root ? 0 : bw)); }
      if (root || oy !== 'visible') { top = Math.max(top, b.top); bottom = Math.min(bottom, b.bottom - (root ? 0 : bh)); }
    }
    right = Math.min(right, innerWidth || right);
    bottom = Math.min(bottom, innerHeight || bottom);
    return { left, top, right, bottom };
  }

  function blockedByModal(x) {
    return [...document.querySelectorAll('dialog[open]')].some((d) => {
      let modal = false;
      try { modal = d.matches(':modal'); } catch { modal = false; }
      return modal && !d.contains(x);
    });
  }

  function place() {
    frame = 0;
    if (!alive) return;
    const r = touch && !dismissed ? targetRow() : null;
    if (!r || !rowHasMenu(r)) { hide(); return; }
    if (blockedByModal(r)) { hide(); return; }
    const v = areaRect(boxOf(area));
    if (v.bottom - v.top < BTN_SIZE + BTN_GAP || v.right - v.left < BTN_SIZE + BTN_GAP) { hide(); return; }
    const full = document.fullscreenElement;
    const parent = r.closest('dialog[open]') ?? (full && full !== document.documentElement && full !== document.body && full.contains(r) ? full : document.body);
    if (!btn || btn.parentNode !== parent) {
      hide();
      btn = el('button', 'touch-menu-btn', { type: 'button', 'aria-label': t('Menü öffnen'), title: t('Menü öffnen'), tabindex: '-1', 'aria-haspopup': 'menu' },
        el('span', 'mdi mdi-dots-vertical', { 'aria-hidden': 'true' }));
      btn.addEventListener('click', onBtnClick);
      for (const type of ['mousedown', 'pointerdown']) btn.addEventListener(type, (e) => e.preventDefault());
      tip = el('div', 'touch-menu-tip', { 'aria-hidden': 'true' });
      parent.append(tip, btn);
    }
    row = r;
    const left = Math.round(v.right - BTN_GAP - BTN_SIZE);
    const top = Math.round(v.bottom - BTN_GAP - BTN_SIZE);
    btn.style.left = `${left}px`;
    btn.style.top = `${top}px`;
    const label = rowLabel(r);
    tip.textContent = label;
    tip.hidden = !label;
    tip.style.right = `${Math.round((innerWidth || v.right) - left + TIP_GAP)}px`;
    tip.style.top = `${top + Math.round((BTN_SIZE - 20) / 2)}px`;
    tip.style.maxWidth = `${Math.max(0, Math.round(left - TIP_GAP - v.left - 4))}px`;
  }

  function schedule() {
    if (!alive || frame) return;
    frame = (globalThis.requestAnimationFrame ?? ((f) => setTimeout(f, 16)))(place);
  }

  function onBtnClick(e) {
    e.preventDefault();
    e.stopPropagation();
    if (!row?.isConnected || !btn) return;
    const b = btn.getBoundingClientRect();
    fire(row, Math.round(b.left), Math.round(b.bottom));
  }

  function fire(target, x, y) {
    const root = document.documentElement;
    root.setAttribute(TOUCH_MENU_ATTR, '');
    try {
      target.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, composed: true, button: 2, buttons: 2, clientX: x, clientY: y }));
    } finally { root.removeAttribute(TOUCH_MENU_ATTR); }
  }

  const touches = new Map();
  let gesture = null;

  function onDown(e) {
    const wasTouch = touch;
    touch = isTouchType(e.pointerType);
    if (!touch) {
      touches.clear();
      taps.clear();
      gesture = null;
      if (wasTouch) hide();
      return;
    }
    if (e.target?.closest?.('.touch-menu-btn')) return;
    const hitRow = e.target?.closest?.(`${ROW}`);
    if (e.target?.closest?.('.topology-menu, .home-menu, [role=menu]')) { }
    else if (e.target?.closest?.('[data-touch-area]')) dismissed = false;
    else if (hitRow && !hitRow.closest('thead') && e.target.closest(AREA) && rowHasMenu(hitRow)) dismissed = false;
    else if (!touches.size) taps.set(e.pointerId, { x: e.clientX, y: e.clientY, moved: false });
    const a = e.target?.closest?.(AREA);
    if (a) { area = a; lastRow = e.target.closest(ROW); observe(); }
    else if (!wasTouch || !host?.isConnected) { area = null; lastRow = null; }
    touches.set(e.pointerId, { x: e.clientX, y: e.clientY, target: e.target, t: e.timeStamp });
    if (touches.size === 2) {
      const pts = [...touches.values()];
      gesture = { t0: Math.min(...pts.map((p) => p.t)), first: pts[0].target, pts: new Map([...touches].map(([id, p]) => [id, { x: p.x, y: p.y }])), ok: true };
    } else if (touches.size > 2 && gesture) gesture.ok = false;
    else if (touches.size === 1) gesture = null;
    schedule();
  }

  function onMove(e) {
    const tp = taps.get(e.pointerId);
    if (tp && Math.hypot(e.clientX - tp.x, e.clientY - tp.y) > TAP_PX) tp.moved = true;
    if (!gesture) return;
    const p = gesture.pts.get(e.pointerId);
    if (p && Math.hypot(e.clientX - p.x, e.clientY - p.y) > TAP_PX) gesture.ok = false;
  }

  function onUp(e) {
    const tp = taps.get(e.pointerId);
    taps.delete(e.pointerId);
    if (tp && !tp.moved && e.type === 'pointerup' && touches.size === 1 && alive) { dismissed = true; hide(); }
    const g = gesture;
    const known = touches.delete(e.pointerId);
    if (!known) return;
    if (!g) { schedule(); return; }
    gesture = null;
    if (e.type === 'pointerup' && g.ok && g.pts.has(e.pointerId) && e.timeStamp - g.t0 <= TAP_MS && alive) {
      const ps = [...g.pts.values()];
      const x = Math.round(ps.reduce((s, p) => s + p.x, 0) / ps.length);
      const y = Math.round(ps.reduce((s, p) => s + p.y, 0) / ps.length);
      if (g.first?.isConnected) fire(g.first, x, y);
    }
    schedule();
  }

  window.addEventListener('pointerdown', onDown, { ...o, capture: true });
  window.addEventListener('pointermove', onMove, { ...o, capture: true });
  window.addEventListener('pointerup', onUp, { ...o, capture: true });
  window.addEventListener('pointercancel', onUp, { ...o, capture: true });
  document.addEventListener('click', schedule, { ...o, capture: true });
  document.addEventListener('scroll', schedule, { ...o, capture: true, passive: true });
  window.addEventListener('resize', schedule, o);
  document.addEventListener('fullscreenchange', schedule, o);

  function observe() {
    observer?.disconnect();
    host = area?.parentElement ?? null;
    areaKind = area ? `${area.tagName}|${area.getAttribute('role') ?? ''}` : '';
    if (!host || typeof MutationObserver === 'undefined') return;
    observer ??= new MutationObserver(schedule);
    observer.observe(host, { subtree: true, childList: true, attributes: true, attributeFilter: ['class', 'aria-selected'] });
  }

  function resolveArea() {
    if (!host?.isConnected) { area = null; lastRow = null; host = null; observer?.disconnect(); return; }
    const found = [...host.querySelectorAll(AREA)].find((a) => `${a.tagName}|${a.getAttribute('role') ?? ''}` === areaKind);
    area = found ?? null;
    lastRow = null;
  }

  return {
    refresh: schedule,
    destroy() {
      if (!alive) return;
      alive = false;
      ac.abort();
      observer?.disconnect();
      hide();
    },
  };
}

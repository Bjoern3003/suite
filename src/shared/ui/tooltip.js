
import { appendOperation } from './key-chips.js';

const TARGET = '[title], [data-tooltip-title], [data-tooltip]';
const QUICK_MS = 150;
const ARROW = 5;
const GAP = 4;
const EDGE = 4;
const BLOCKING = '[role="menu"]';
const MOUSE_DX = 12;
const MOUSE_DY = 18;

export function setTip(el, contentFn, { label, at, delay } = {}) {
  if (typeof contentFn !== 'function') { delete el.tooltipContent; delete el.tooltipDelay; delete el.dataset.tooltip; delete el.dataset.tooltipAt; return; }
  if (at === 'mouse' || at === 'element') el.dataset.tooltipAt = at;
  if (Number.isFinite(delay) && delay >= 0) el.tooltipDelay = delay; else delete el.tooltipDelay;
  el.tooltipContent = contentFn;
  el.dataset.tooltip = '';
  if (label) {
    const named = el.hasAttribute('aria-label') || el.hasAttribute('aria-labelledby') || (el.textContent ?? '').trim();
    el.setAttribute(named ? 'aria-description' : 'aria-label', label);
  }
}

export const requestTip = (el) => el.dispatchEvent(new CustomEvent('tooltip-request', { bubbles: true }));

export const refreshTip = (el) => el.dispatchEvent(new CustomEvent('tooltip-refresh', { bubbles: true }));

export const tipContentOf = (el) => (typeof el?.tooltipContent === 'function' ? el.tooltipContent : null);

const mk = (doc, tag, cls, text) => {
  const n = doc.createElement(tag);
  if (cls) n.className = cls;
  if (text != null) n.textContent = text;
  return n;
};

export function tipNode(c, doc = document) {
  const node = mk(doc, 'div', 'tip');
  node.setAttribute('role', 'tooltip');
  if (typeof c === 'string') {
    for (const line of c.split('\n')) node.append(mk(doc, 'div', 'tip-line', line));
    return node;
  }
  if (c.nowrap) node.classList.add('tip-nowrap');
  const head = mk(doc, 'div', 'tip-head');
  if (c.icon) head.append(mk(doc, 'span', `mdi ${c.icon}`));
  head.append(mk(doc, 'span', 'tip-head-text', c.title ?? ''));
  if (c.aside) head.append(mk(doc, 'span', 'tip-aside', c.aside));
  if (c.key) head.append(mk(doc, 'span', 'tip-keychip', c.key));
  node.append(head);
  if (c.rows?.length) {
    const dl = mk(doc, 'dl', 'tip-rows');
    const anyIcon = c.rows.some(([, v]) => v && typeof v === 'object' && v.icon);
    for (const [k, v] of c.rows) {
      const dt = mk(doc, 'dt', null, k ?? '');
      dl.append(dt);
      const dd = mk(doc, 'dd');
      if (v && typeof v === 'object') {
        if (v.dot) dd.append(mk(doc, 'span', `tip-dot${v.dot === 'ok' ? ' is-ok' : ''}`));
        if (anyIcon) {
          const ico = mk(doc, 'span', v.icon ? `mdi ${v.icon} tip-ico` : 'tip-ico');
          if (v.icon && v.iconLabel) { ico.setAttribute('role', 'img'); ico.setAttribute('aria-label', v.iconLabel); } else ico.setAttribute('aria-hidden', 'true');
          dd.append(ico);
        }
        dd.append(doc.createTextNode(v.text ?? ''));
      }
      else dd.textContent = v ?? '';
      dl.append(dd);
    }
    node.append(dl);
  }
  if (c.actions?.length) {
    const list = mk(doc, 'div', 'tip-actions');
    for (const a of c.actions) {
      const row = mk(doc, 'div', 'tip-action');
      row.append(mk(doc, 'span', 'tip-action-text', a.text ?? ''));
      const dd = mk(doc, 'span', 'tip-action-keys');
      appendOperation(doc, dd, { keys: a.keys, gesture: a.gesture, sep: ' + ' });
      row.append(dd);
      list.append(row);
    }
    node.append(list);
  }
  if (c.note) node.append(mk(doc, 'div', 'tip-note', c.note));
  return node;
}

const norm = (s) => String(s ?? '').replace(/\s+/g, ' ').trim().toLocaleLowerCase();

const visibleText = (el) => norm(el.innerText ?? el.textContent);

const isTruncated = (el) => {
  const cut = (n) => n.scrollWidth > n.clientWidth;
  if (cut(el)) return true;
  for (const n of el.querySelectorAll('*')) if (cut(n)) return true;
  return false;
};

export function redundant(el, c) {
  const text = typeof c === 'string' ? c : (c.rows?.length || c.actions?.length || c.note || c.icon || c.key ? null : c.title);
  if (!text) return false;
  const vis = visibleText(el);
  if (isTruncated(el)) return false;
  const n = norm(text);
  if (vis !== '' && n === vis) return true;
  for (const k of el.querySelectorAll('*')) if (k.children.length === 0 && visibleText(k) === n && n !== '') return true;
  return false;
}

export function createTooltips({ doc = document, delay = 500 } = {}) {
  const ac = new AbortController();
  const { signal } = ac;
  const win = doc.defaultView ?? globalThis;
  let timer = 0;
  let current = null;
  let tip = null;
  let seq = 0;
  let lastClosed = 0;
  let touch = false;
  let observer = null;
  let titleObs = null;
  let prevDescribed = null;
  let dead = false;
  let pt = null;
  let sticky = false;
  let viaMouse = false;
  let raf = 0;

  const isEl = (n) => n && typeof n.closest === 'function';
  const hasContent = (el) => tipContentOf(el) !== null || Boolean(el.getAttribute('title')?.trim()) || Boolean(el.dataset.tooltipTitle?.trim());
  const targetOf = (n) => {
    const el = isEl(n) ? n.closest(TARGET) : null;
    return el && hasContent(el) ? el : null;
  };
  const stash = (el) => {
    const v = el.getAttribute('title');
    if (v === null || v === '') return;
    el.dataset.tooltipTitle = v;
    el.removeAttribute('title');
  };
  const unstash = (el) => {
    if (!el || el.dataset.tooltipTitle === undefined) return;
    if (!el.getAttribute('title')) el.setAttribute('title', el.dataset.tooltipTitle);
    delete el.dataset.tooltipTitle;
  };
  function watchTitle(el) {
    if (!win.MutationObserver) return;
    titleObs = new win.MutationObserver(() => {
      if (el !== current) return;
      const v = el.getAttribute('title');
      if (v === null || v === '') return;
      stash(el);
      if (tip) refreshOpen();
    });
    titleObs.observe(el, { attributes: true, attributeFilter: ['title'] });
  }
  function refreshOpen() {
    const c = contentOf(current);
    if (!c) { hide(); return; }
    const node = tipNode(c, doc);
    node.id = tip.id;
    tip.replaceWith(node);
    tip = node;
    if (anchorOf(current) === 'mouse') placeMouse(tip); else place(current, tip);
  }
  const contentOf = (el) => {
    const fn = tipContentOf(el);
    let c;
    if (fn) { try { c = fn(); } catch { c = null; } } else c = el.dataset.tooltipTitle ?? el.getAttribute('title');
    if (c == null || c === '') return null;
    const out = typeof c === 'string' ? c : (c.title || c.rows?.length || c.actions?.length || c.note ? c : null);
    return out && redundant(el, out) ? null : out;
  };

  const delayOf = (el) => {
    if (Number.isFinite(el.tooltipDelay)) return el.tooltipDelay;
    const v = Number(el.closest('[data-tooltip-delay]')?.dataset.tooltipDelay);
    return Number.isFinite(v) && v >= 0 ? v : delay;
  };

  const anchorOf = (el) => ((el.closest('[data-tooltip-at]')?.dataset.tooltipAt ?? 'mouse') === 'mouse' && viaMouse && pt ? 'mouse' : 'element');

  function placeMouse(node) {
    const w = node.offsetWidth;
    const h = node.offsetHeight;
    const vw = win.innerWidth;
    const vh = win.innerHeight;
    let left = pt.x + MOUSE_DX;
    if (left + w > vw - EDGE) left = pt.x - MOUSE_DX - w;
    let top = pt.y + MOUSE_DY;
    if (top + h > vh - EDGE) top = pt.y - GAP - h;
    node.dataset.place = 'mouse';
    node.style.left = `${Math.round(Math.max(EDGE, Math.min(left, vw - EDGE - w)))}px`;
    node.style.top = `${Math.round(Math.max(EDGE, top))}px`;
  }

  function place(el, node) {
    const r = el.getBoundingClientRect();
    const w = node.offsetWidth;
    const h = node.offsetHeight;
    const vw = win.innerWidth;
    const vh = win.innerHeight;
    let left = r.left;
    if (left + w > vw - EDGE) left = r.right - w;
    left = Math.max(EDGE, Math.min(left, vw - EDGE - w));
    const gap = GAP + ARROW;
    let top = r.bottom + gap;
    let side = 'bottom';
    if (top + h > vh - EDGE) { top = r.top - gap - h; side = 'top'; }
    node.dataset.place = side;
    node.style.setProperty('--tip-arrow-x', `${Math.round(Math.max(10, Math.min(r.left + Math.min(r.width, 24) / 2 - left, w - 10)))}px`);
    node.style.left = `${Math.round(left)}px`;
    node.style.top = `${Math.round(Math.max(EDGE, top))}px`;
  }

  function watch() {
    if (observer || !win.MutationObserver) return;
    observer = new win.MutationObserver(() => { if (current && !current.isConnected) hide(); });
    observer.observe(doc.documentElement, { childList: true, subtree: true });
  }

  const fullscreenHost = (el) => { const f = doc.fullscreenElement; return f && f !== doc.documentElement && f !== doc.body && f.contains(el) ? f : null; };

  function show(el) {
    timer = 0;
    if (dead || el !== current || !el.isConnected || doc.querySelector(BLOCKING)) return;
    const c = contentOf(el);
    if (!c) return;
    tip = tipNode(c, doc);
    tip.id = `tip-${++seq}`;
    (el.closest('dialog[open]') ?? fullscreenHost(el) ?? doc.body).append(tip);
    if (anchorOf(el) === 'mouse') placeMouse(tip); else place(el, tip);
    prevDescribed = el.getAttribute('aria-describedby');
    el.setAttribute('aria-describedby', prevDescribed ? `${prevDescribed} ${tip.id}` : tip.id);
  }

  function hide() {
    win.clearTimeout(timer);
    timer = 0;
    win.cancelAnimationFrame?.(raf);
    raf = 0;
    observer?.disconnect();
    observer = null;
    titleObs?.disconnect();
    titleObs = null;
    if (tip) {
      if (prevDescribed === null) current?.removeAttribute('aria-describedby'); else current?.setAttribute('aria-describedby', prevDescribed);
      tip.remove();
      tip = null;
      lastClosed = Date.now();
    }
    unstash(current);
    current = null;
  }

  function enter(el, byMouse = false, slow = false) {
    if (dead || (el === current && !slow)) return;
    viaMouse = byMouse;
    sticky = slow;
    const wasOpen = !slow && (Boolean(tip) || Date.now() - lastClosed < QUICK_MS);
    hide();
    current = el;
    stash(el);
    watchTitle(el);
    watch();
    if (wasOpen) show(el); else timer = win.setTimeout(() => show(el), delayOf(el));
  }

  const on = (target, type, fn, capture = false) => target.addEventListener(type, fn, { signal, capture });
  on(doc, 'pointerover', (e) => { touch = e.pointerType === 'touch'; }, true);
  on(doc, 'mousemove', (e) => {
    pt = { x: e.clientX, y: e.clientY };
    if (!tip || !current || anchorOf(current) !== 'mouse' || raf) return;
    raf = win.requestAnimationFrame(() => { raf = 0; if (tip && current && pt) placeMouse(tip); });
  }, true);
  on(doc, 'mouseover', (e) => {
    if (touch) return;
    if (e.clientX !== undefined) pt = { x: e.clientX, y: e.clientY };
    const el = targetOf(e.target);
    if (el) enter(el, true); else if (!(sticky && current)) hide();
  });
  on(doc, 'mouseout', (e) => { if ((!e.relatedTarget || !targetOf(e.relatedTarget)) && !(sticky && current)) hide(); });
  on(doc, 'focusin', (e) => {
    if (touch || !isEl(e.target)) return;
    let visible = true;
    try { visible = e.target.matches(':focus-visible'); } catch { }
    const el = visible ? targetOf(e.target) : null;
    if (el) enter(el);
  });
  on(doc, 'tooltip-request', (e) => {
    const el = targetOf(e.target);
    if (touch || !el || !el.matches(':focus-within')) return;
    enter(el, false, true);
  });
  on(doc, 'tooltip-refresh', (e) => {
    if (dead || !tip || !current || (e.target !== current && targetOf(e.target) !== current)) return;
    refreshOpen();
  });
  on(doc, 'focusout', () => hide());
  on(doc, 'pointerdown', () => hide(), true);
  on(doc, 'contextmenu', () => hide(), true);
  on(doc, 'keydown', () => { pt = null; hide(); }, true);
  on(doc, 'scroll', () => hide(), true);
  on(doc, 'dragstart', () => hide(), true);
  on(doc, 'visibilitychange', () => hide());
  on(win, 'blur', () => hide());
  on(win, 'resize', () => hide());

  return {
    destroy() {
      if (dead) return;
      dead = true;
      ac.abort();
      hide();
    },
  };
}

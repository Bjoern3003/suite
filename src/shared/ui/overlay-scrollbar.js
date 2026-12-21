
import { dragStep } from './scroll-edge.js';

export const NO_OVERLAY_SCROLLBAR = 'data-no-overlay-scrollbar';
export const OVERLAY_SCROLLBAR_LEFT = 'data-overlay-scrollbar-left';

export const NO_DRAG_AUTOSCROLL = 'data-no-drag-autoscroll';

const AXES = {
  v: { pos: 'scrollTop', size: 'scrollHeight', client: 'clientHeight', dim: 'height', main: 'clientY', start: 'top', overflow: 'overflowY', by: 'top', delta: 'deltaY' },
  h: { pos: 'scrollLeft', size: 'scrollWidth', client: 'clientWidth', dim: 'width', main: 'clientX', start: 'left', overflow: 'overflowX', by: 'left', delta: 'deltaX' },
};
const CLIPPING = /^(hidden|auto|scroll|clip)$/;
const FADE_MS = 400;
const INPUT_MS = 1000;
const PAGE = 0.9;

const states = new WeakMap();

export function installOverlayScrollbars(opts = {}) {
  const doc = opts.doc ?? document;
  if (states.has(doc)) return states.get(doc).dispose;
  const hideDelay = opts.hideDelay ?? 5000;
  const leaveDelay = opts.leaveDelay ?? 300;
  const win = doc.defaultView;
  const root = doc.documentElement;

  const fields = new Map();
  const byOverlay = new Map();
  const layers = new Map();
  let chain = [];
  let lastTarget = null;
  let lastInput = -Infinity;
  let dirty = new Set();
  let raf = 0;

  const abort = new AbortController();
  const { signal } = abort;

  const hasStyle = (el) => !!el.ownerDocument.defaultView;
  function canScroll(el, a) {
    const ax = AXES[a];
    let ov = getComputedStyle(el)[ax.overflow];
    const isRoot = el === root;
    if (isRoot && ov === 'visible') ov = getComputedStyle(doc.body)[ax.overflow];
    const ok = isRoot ? ov !== 'hidden' && ov !== 'clip' : ov === 'auto' || ov === 'scroll';
    return ok && el[ax.size] - el[ax.client] > 1;
  }
  const scrollsAny = (el) => hasStyle(el) && (canScroll(el, 'v') || canScroll(el, 'h'));
  const excluded = (el) => el.hasAttribute?.(NO_OVERLAY_SCROLLBAR);

  function scrollableChain(start) {
    const out = [];
    for (let el = start; el; el = el.parentElement) {
      if (el === doc.body) continue;
      if (!excluded(el) && scrollsAny(el)) out.push(el);
    }
    return out;
  }

  const hostOf = (el) => el.closest?.('dialog[open]') ?? doc.body;
  function tierOf(el) {
    for (let p = el; p && p !== doc.body; p = p.parentElement) if (getComputedStyle(p).position === 'fixed') return 'top';
    return 'base';
  }
  function layerFor(host, tier) {
    let pair = layers.get(host);
    if (!pair) { pair = { base: null, top: null }; layers.set(host, pair); }
    let layer = pair[tier];
    if (layer) return layer;
    layer = doc.createElement('div');
    layer.className = tier === 'base' ? 'os-layer os-layer--base' : 'os-layer';
    layer.setAttribute('aria-hidden', 'true');
    host.append(layer);
    pair[tier] = layer;
    return layer;
  }
  function dropLayerIfEmpty(layer, host) {
    if (layer.childElementCount > 0) return;
    layer.remove();
    const pair = layers.get(host);
    if (!pair) return;
    for (const k of ['base', 'top']) if (pair[k] === layer) pair[k] = null;
    if (!pair.base && !pair.top) layers.delete(host);
  }

  function ensure(el) {
    let f = fields.get(el);
    if (f) { if (f.kill) { clearTimeout(f.kill); f.kill = 0; } return f; }
    if (!scrollsAny(el)) return null;
    f = createField(el);
    return f;
  }

  function createField(el) {
    const host = hostOf(el);
    const layer = layerFor(host, tierOf(el));
    const overlay = doc.createElement('div');
    overlay.className = 'os-field';
    const f = { el, host, layer, overlay, bars: {}, timer: 0, kill: 0, visible: false, drag: null, ro: null };
    for (const a of ['v', 'h']) {
      const bar = doc.createElement('div');
      bar.className = `os-bar os-bar--${a}`;
      const thumb = doc.createElement('div');
      thumb.className = 'os-thumb';
      bar.append(thumb);
      overlay.append(bar);
      f.bars[a] = { bar, thumb, active: false, free: 0, range: 0 };
      bar.addEventListener('pointerdown', (e) => onBarDown(f, a, e), { signal });
      thumb.addEventListener('pointerdown', (e) => onThumbDown(f, a, e), { signal });
      thumb.addEventListener('pointerenter', () => thumb.classList.add('is-hot'), { signal });
      thumb.addEventListener('pointerleave', () => { if (!f.drag) thumb.classList.remove('is-hot'); }, { signal });
    }
    overlay.addEventListener('wheel', (e) => {
      const k = e.deltaMode === 1 ? 16 : 1;
      el.scrollBy({ left: e.deltaX * k, top: e.deltaY * k });
      e.preventDefault();
    }, { passive: false, signal });
    layer.append(overlay);
    fields.set(el, f);
    byOverlay.set(overlay, f);
    if (typeof ResizeObserver === 'function') {
      f.ro = new ResizeObserver(() => dirtyField(f));
      f.ro.observe(el);
      for (const c of el.children) f.ro.observe(c);
    }
    layout(f);
    return f;
  }

  function destroyField(f) {
    clearTimeout(f.timer); clearTimeout(f.kill);
    f.ro?.disconnect();
    f.overlay.remove();
    fields.delete(f.el);
    byOverlay.delete(f.overlay);
    dirty.delete(f);
    dropLayerIfEmpty(f.layer, f.host);
  }

  const anyBar = (f) => f.bars.v.active || f.bars.h.active;

  function show(f) {
    if (f.kill) { clearTimeout(f.kill); f.kill = 0; }
    if (!f.visible) layout(f);
    if (!anyBar(f)) return;
    f.visible = true;
    f.overlay.classList.add('is-visible');
    clearTimeout(f.timer);
    f.timer = setTimeout(() => hide(f), hideDelay);
  }
  function hide(f) {
    if (f.drag) return;
    f.visible = false;
    f.overlay.classList.remove('is-visible');
    for (const b of Object.values(f.bars)) b.thumb.classList.remove('is-hot');
    clearTimeout(f.kill);
    f.kill = setTimeout(() => { f.kill = 0; if (!f.visible) destroyField(f); }, FADE_MS);
  }
  function leave(f) {
    if (f.drag) return;
    clearTimeout(f.timer);
    f.timer = setTimeout(() => hide(f), leaveDelay);
  }

  function visibleRect(el) {
    let box;
    if (el === root) box = { left: 0, top: 0, right: root.clientWidth, bottom: root.clientHeight };
    else {
      const r = el.getBoundingClientRect();
      const left = r.left + el.clientLeft;
      const top = r.top + el.clientTop;
      box = { left, top, right: left + el.clientWidth, bottom: top + el.clientHeight };
      for (let p = el.parentElement; p; p = p.parentElement) {
        const cs = getComputedStyle(p);
        if (p === doc.body || p === root || !(CLIPPING.test(cs.overflowX) || CLIPPING.test(cs.overflowY))) continue;
        const pr = p.getBoundingClientRect();
        const pl = pr.left + p.clientLeft;
        const pt = pr.top + p.clientTop;
        box = { left: Math.max(box.left, pl), top: Math.max(box.top, pt), right: Math.min(box.right, pl + p.clientWidth), bottom: Math.min(box.bottom, pt + p.clientHeight) };
      }
    }
    box.left = Math.max(box.left, 0); box.top = Math.max(box.top, 0);
    box.right = Math.min(box.right, root.clientWidth || win.innerWidth); box.bottom = Math.min(box.bottom, root.clientHeight || win.innerHeight);
    return box;
  }

  const minThumb = () => parseFloat(getComputedStyle(root).getPropertyValue('--size-overlay-scrollbar-min')) || 24;
  const grabSize = () => parseFloat(getComputedStyle(root).getPropertyValue('--size-overlay-scrollbar-grab')) || 12;
  const insetSize = () => parseFloat(getComputedStyle(root).getPropertyValue('--space-overlay-scrollbar-inset')) || 0;

  function layout(f) {
    const { el, overlay } = f;
    const need = { v: canScroll(el, 'v'), h: canScroll(el, 'h') };
    const corner = need.v && need.h;
    const box = visibleRect(el);
    const origin = f.layer.getBoundingClientRect();
    const w = Math.round(box.right - box.left);
    const h = Math.round(box.bottom - box.top);
    const empty = w <= 0 || h <= 0;
    overlay.classList.toggle('is-left', el.hasAttribute?.(OVERLAY_SCROLLBAR_LEFT) ?? false);
    overlay.style.left = `${Math.round(box.left - origin.left)}px`;
    overlay.style.top = `${Math.round(box.top - origin.top)}px`;
    overlay.style.width = `${Math.max(w, 0)}px`;
    overlay.style.height = `${Math.max(h, 0)}px`;
    const grab = grabSize() + insetSize();
    const min = minThumb();
    for (const a of ['v', 'h']) {
      const b = f.bars[a];
      const ax = AXES[a];
      b.active = need[a] && !empty;
      b.bar.hidden = !b.active;
      b.bar.classList.toggle('has-corner', corner);
      if (!b.active) continue;
      const track = (a === 'v' ? h : w) - (corner ? grab : 0);
      const view = el[ax.client];
      const total = el[ax.size];
      const len = Math.max(0, Math.min(track, Math.max(min, Math.round((view / total) * track))));
      const range = total - view;
      const free = track - len;
      const off = range > 0 ? Math.round((el[ax.pos] / range) * free) : 0;
      b.thumb.style[ax.dim] = `${len}px`;
      b.thumb.style.transform = a === 'v' ? `translateY(${off}px)` : `translateX(${off}px)`;
      b.free = free; b.range = range;
    }
    if (!anyBar(f) && f.visible) { f.visible = false; overlay.classList.remove('is-visible'); }
  }

  function dirtyField(f) {
    dirty.add(f);
    if (raf) return;
    raf = requestAnimationFrame(() => {
      raf = 0;
      const todo = dirty; dirty = new Set();
      for (const g of todo) if (fields.get(g.el) === g) layout(g);
    });
  }
  const dirtyVisible = () => { for (const f of fields.values()) if (f.visible) dirtyField(f); };

  function onThumbDown(f, a, e) {
    if (e.button !== 0) return;
    e.preventDefault(); e.stopPropagation();
    const b = f.bars[a];
    const ax = AXES[a];
    f.drag = { a, start: e[ax.main], scroll: f.el[ax.pos] };
    b.thumb.setPointerCapture?.(e.pointerId);
    b.thumb.classList.add('is-hot', 'is-drag');
    const move = (ev) => {
      if (!b.free) return;
      f.el[ax.pos] = f.drag.scroll + ((ev[ax.main] - f.drag.start) / b.free) * b.range;
      show(f);
    };
    const up = () => {
      b.thumb.removeEventListener('pointermove', move);
      b.thumb.removeEventListener('pointerup', up);
      b.thumb.removeEventListener('pointercancel', up);
      b.thumb.classList.remove('is-drag');
      f.drag = null;
      if (!b.thumb.matches(':hover')) b.thumb.classList.remove('is-hot');
      if (chain.includes(f.el)) show(f); else leave(f);
    };
    b.thumb.addEventListener('pointermove', move);
    b.thumb.addEventListener('pointerup', up);
    b.thumb.addEventListener('pointercancel', up);
  }

  function onBarDown(f, a, e) {
    const b = f.bars[a];
    if (e.target !== b.bar || e.button !== 0) return;
    e.preventDefault();
    const ax = AXES[a];
    const dir = e[ax.main] < b.thumb.getBoundingClientRect()[ax.start] ? -1 : 1;
    f.el.scrollBy({ [ax.by]: dir * f.el[ax.client] * PAGE });
    show(f);
  }

  function onPointer(e) {
    const target = e.target;
    if (!(target instanceof win.Element)) return;
    if (target !== lastTarget) {
      lastTarget = target;
      const own = target.closest('.os-field');
      const start = own ? byOverlay.get(own)?.el : target;
      const next = start ? scrollableChain(start) : [];
      for (const el of chain) if (!next.includes(el)) { const f = fields.get(el); if (f) leave(f); }
      chain = next;
    }
    for (const el of chain) {
      const f = ensure(el);
      if (f) show(f);
    }
  }
  const onInput = () => { lastInput = Date.now(); };
  function onScroll(e) {
    const el = e.target === doc ? root : e.target;
    if (!(el instanceof win.Element)) return;
    dirtyVisible();
    let f = fields.get(el);
    if (f?.visible) { show(f); return; }
    if (Date.now() - lastInput > INPUT_MS || excluded(el)) return;
    f = ensure(el);
    if (f) show(f);
  }
  function onOut(e) {
    if (e.relatedTarget) return;
    lastTarget = null;
    for (const el of chain) { const f = fields.get(el); if (f) leave(f); }
    chain = [];
  }

  const scrollsStyle = (el) => {
    if (el === root) return true;
    const cs = getComputedStyle(el);
    return /^(auto|scroll)$/.test(cs.overflowX) || /^(auto|scroll)$/.test(cs.overflowY);
  };
  function innermostField(start) {
    for (let el = start; el; el = el.parentElement) {
      if (el === doc.body || excluded(el) || !hasStyle(el)) continue;
      if (scrollsStyle(el)) return el;
    }
    return null;
  }
  let dragTarget = null;
  let dragPointer = null;
  let dragRaf = 0;
  function dragTick() {
    dragRaf = 0;
    const el = dragTarget;
    if (!el || !dragPointer || el.hasAttribute(NO_DRAG_AUTOSCROLL) || !canScroll(el, 'v')) return;
    const box = visibleRect(el);
    if (dragPointer.x >= box.left && dragPointer.x <= box.right) {
      const step = dragStep(dragPointer.y, box);
      if (step) (el === root ? (doc.scrollingElement ?? root) : el).scrollTop += step;
    }
    dragRaf = requestAnimationFrame(dragTick);
  }
  function stopDragScroll() { cancelAnimationFrame(dragRaf); dragRaf = 0; dragPointer = null; }
  function onDrag(e) {
    lastInput = Date.now();
    const target = e.target;
    if (!(target instanceof win.Element)) return;
    if (target !== lastTarget) {
      lastTarget = target;
      const own = target.closest('.os-field');
      const start = own ? byOverlay.get(own)?.el : target;
      const inner = start ? innermostField(start) : null;
      const next = inner && scrollsAny(inner) ? inner : null;
      for (const el of chain) if (el !== next) { const f = fields.get(el); if (f) leave(f); }
      chain = next ? [next] : [];
      dragTarget = next;
    }
    if (!dragTarget) { stopDragScroll(); return; }
    if (e.type === 'dragover' || e.type === 'dragenter') {
      dragPointer = { x: e.clientX, y: e.clientY };
      if (!dragRaf) dragRaf = requestAnimationFrame(dragTick);
    }
    const f = ensure(dragTarget);
    if (f) show(f);
  }
  function onDragEnd(e) {
    if (e.type === 'dragleave' && e.relatedTarget) return;
    lastTarget = null; dragTarget = null;
    stopDragScroll();
    for (const el of chain) { const f = fields.get(el); if (f) leave(f); }
    chain = [];
  }

  doc.addEventListener('dragenter', onDrag, { capture: true, passive: true, signal });
  doc.addEventListener('dragover', onDrag, { capture: true, passive: true, signal });
  doc.addEventListener('dragleave', onDragEnd, { capture: true, passive: true, signal });
  doc.addEventListener('dragend', onDragEnd, { capture: true, passive: true, signal });
  doc.addEventListener('drop', onDragEnd, { capture: true, passive: true, signal });
  doc.addEventListener('pointerover', onPointer, { capture: true, passive: true, signal });
  doc.addEventListener('pointermove', onPointer, { capture: true, passive: true, signal });
  doc.addEventListener('pointerout', onOut, { capture: true, passive: true, signal });
  doc.addEventListener('scroll', onScroll, { capture: true, passive: true, signal });
  for (const type of ['wheel', 'keydown', 'pointerdown', 'touchstart']) doc.addEventListener(type, onInput, { capture: true, passive: true, signal });
  win.addEventListener('resize', dirtyVisible, { signal });

  function dispose() {
    abort.abort();
    cancelAnimationFrame(raf);
    stopDragScroll();
    for (const f of [...fields.values()]) destroyField(f);
    states.delete(doc);
  }
  states.set(doc, { dispose });
  return dispose;
}

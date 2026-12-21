import { el } from '../../../ui/dom.js';
import { linkEffect } from '../../../ui/drag-effect.js';
import { t, tn, uiLang } from '../../../ui/i18n.js';
import { createSearchBox } from '../../../ui/search-box.js';
import { setTip } from '../../../ui/tooltip.js';
import { clippedTip } from '../../../ui/clipped-tip.js';
import { mod, hasModifier, isContextClick } from '../../../ui/keys.js';
import { compileQuery } from '../../../core/search-query.js';
import { N_ } from '../../../core/i18n.js';
import { createContextMenu } from '../../../ui/context-menu.js';
import { createSplitter } from '../../../ui/splitter.js';
import { createViewFlag } from '../../../ui/view-flag.js';
import { chainOf, OUT_LABEL, fnIcon, FN_TIMER } from '../core/graph.js';
import { pageNamesFor } from '../core/pages.js';
import { counterparts, nextIndex, farEnd, viewFor, rideMs, ridePoint } from '../core/jump.js';
import { layoutGraph, portOffset, sideOf, boxHeight, SIZE } from '../core/layout.js';
import { pathOf as curvePath } from '../core/route.js';
import { GA_REQUEST_EVENT, isGaRequest, readGaRequest } from '../../../core/ga-request.js';
import { loadLogic } from './load.js';
import { stepLines } from './steps.js';
import { createDisclosure } from './disclosure.js';
import { collectHits, groupGet, stepFirst, stepTo } from '../core/hits.js';
import { paintHitMarks, clearHitMarks } from './hit-marks.js';
import { createHitBar } from './hit-bar.js';

const SVG = 'http://www.w3.org/2000/svg';
const LIST_FLAG_KEY = 'openknx.logic.list';
const LIST_FULL_FLAG_KEY = 'openknx.logic.list.full';
const LIST_SPLIT_KEY = 'logic-list';
const ZOOM_MIN = 0.1;
const ZOOM_MAX = 4;
const ZOOM_STEP = 1.25;
const FIT_MAX = 1.5;
const FIT_PAD = 24;
const SMOOTH_MS = 90;
const ANCHOR_TIP_MAX = 6;
const VALUE_FLASH_MS = 1000;
const FLASH_MS = 1400;
const PINCH_MIN = 6;
const PINCH_MENU_MS = 400;
const DRAG_MIN = 4;
const REFRESH_MS = 600;
const LINE_CLASS = { int: 'is-int', ko: 'is-ko', ga: 'is-ga', send: 'is-send', shared: 'is-shared' };
const isKoLink = (e) => ['ko', 'send', 'shared'].includes(e.kind) && [e.from, e.to].every((id) => id.startsWith('c:'));
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

const svg = (name, attrs = {}) => { const e = document.createElementNS(SVG, name); for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v)); return e; };
const SEARCH_FIELDS = [
  { key: 'nr', aliases: ['nummer', 'number', 'kanal', 'ko'], kind: 'num', label: N_('Nummer') },
  { key: 'name', kind: 'text', label: N_('Name') },
  { key: 'funktion', aliases: ['fn', 'function', 'func'], kind: 'text', label: N_('Objektfunktion') },
  { key: 'ga', kind: 'ga', label: N_('Gruppenadresse') },
  { key: 'schritt', aliases: ['signal', 'step'], kind: 'text', label: N_('Signalverarbeitung') },
];
const icon = (name, cls = '') => el('span', `mdi mdi-${name}${cls ? ` ${cls}` : ''}`, { 'aria-hidden': 'true' });

export function mountLogic(host, context) {
  let alive = true;
  let data = null;
  let current = null;
  let layout = null;
  let query = null;
  let chosen = null;
  const openBoxes = new Set();
  const fnText = (raw) => data?.stepFns?.get(String(raw));
  const view = { k: 1, tx: 0, ty: 0, auto: true, mode: 'fit' };
  const nodeEls = new Map();
  const anchorLines = new Map();
  const lineEls = [];
  const ctxMenu = createContextMenu();
  let refreshTimer = null;
  let offChange = null;
  let offKo = null;
  let offValues = null;
  let offFull = null;
  const gv = context.groupValues ?? null;
  const gaEls = new Map();

  const root = el('div', 'logic-view', { tabindex: '-1' });
  host.append(root);

  const tb = context.toolbar ?? { tools: el('span', 'param-tools'), search: el('div', 'search-box') };
  const tool = (ic, label, text = false) => el('button', 'tool-btn', { type: 'button', title: label, 'aria-label': label }, ...(ic ? [icon(ic)] : []), ...(text ? [el('span', 'tool-btn-text', { text: label })] : []));
  const bMon = gv?.canStart ? tool('play-circle-outline', t('Gruppenmonitor starten'), true) : null;
  if (bMon) { bMon.title = t('Startet den Gruppenmonitor für das Projekt dieses Geräts, damit die Werte der Gruppenadressen aufleuchten. Läuft schon einer, passiert nichts Neues.'); bMon.dataset.fitPrio = '2'; }
  const bClr = gv?.canClear ? tool('delete-outline', t('Werte leeren'), true) : null;
  if (bClr) { bClr.title = t('Verwirft alle gemerkten letzten Werte der Gruppenadressen des Projekts. Neue Telegramme füllen sie wieder.'); bClr.dataset.fitPrio = '2'; }
  const bIn = tool('magnify-plus-outline', t('Vergrößern'));
  const bOut = tool('magnify-minus-outline', t('Verkleinern'));
  const bFit = tool('fit-to-screen-outline', t('Einpassen'));
  const bWidth = tool('arrow-expand-horizontal', t('Breite anpassen'));
  const bZoom = el('button', 'tool-btn logic-zoom', { type: 'button', title: t('Zoom auf 100 % setzen'), 'aria-label': t('Zoom auf 100 % setzen') }, el('span', 'logic-zoom-text', { text: '100 %' }));
  const bFull = tool('fullscreen', t('Vollbild'));
  const fs = context.fullscreen ?? null;
  const fullOn = () => !!fs?.active();
  const listFlag = createViewFlag(LIST_FLAG_KEY, true);
  const listFullFlag = createViewFlag(LIST_FULL_FLAG_KEY, false);
  const listFlagNow = () => (fullOn() ? listFullFlag : listFlag);
  const bList = tool('page-layout-sidebar-left', t('Gruppenliste'), true);
  bList.title = t('Gruppenliste ein-/ausblenden'); bList.setAttribute('aria-label', bList.title); bList.dataset.fitPrio = '2';
  tb.tools.append(bList, el('span', 'tool-sep'));
  tb.tools.append(...(bMon || bClr ? [...(bMon ? [bMon] : []), ...(bClr ? [bClr] : []), el('span', 'tool-sep')] : []), bIn, bOut, bFit, bWidth, bZoom, el('span', 'tool-sep'), bFull);
  tb.search.append(el('input', '', { type: 'text', placeholder: t('Suchen'), autocomplete: 'off', spellcheck: 'false', 'aria-label': t('Logik-Gruppen suchen') }));

  const list = el('div', 'tree tree--flat tree--no-toggle logic-tree', { role: 'tree', tabindex: '0', 'aria-label': t('Gruppen der Logik'), 'data-tooltip-at': 'mouse' });
  const side = el('aside', 'sidebar logic-sidebar', {}, list);

  const lines = svg('svg', { class: 'logic-lines' });
  const nodesLayer = el('div', 'logic-nodes');
  const world = el('div', 'logic-world', {}, lines, nodesLayer);
  const message = el('p', 'logic-message settings-hint', { text: t('Logik wird gelesen …') });
  const stage = el('div', 'logic-stage', { tabindex: '0', 'data-touch-area': '.logic-node.is-chosen > .logic-head, .logic-node.is-chosen:not(.is-channel)' }, world, message);
  const main = el('div', 'logic-main', {}, stage);
  const body = el('div', 'logic-body', {}, side, main);
  root.append(body);

  const splitter = createSplitter(side, { key: LIST_SPLIT_KEY, edge: 'right', min: 120,
    max: () => { const w = body.clientWidth; return Math.max(w - 240, Math.min(w - 100, 240)); } });
  let listOn = listFlagNow().get();
  const syncList = () => {
    side.hidden = !listOn;
    bList.classList.toggle('is-pressed', listOn);
    bList.setAttribute('aria-pressed', String(listOn));
    if (!listOn && list.contains(root.ownerDocument.activeElement)) stage.focus({ preventScroll: true });
  };
  const setList = (on) => {
    listOn = on;
    syncList();
    listFlagNow().set(on);
    if (view.auto) queueMicrotask(refit);
  };
  bList.addEventListener('click', () => setList(!listOn));
  syncList();

  const applyView = () => {
    world.style.setProperty('--logic-k', String(view.k));
    world.style.transform = `translate(${Math.round(view.tx)}px, ${Math.round(view.ty)}px) scale(${view.k})`;
    placeAnchors();
    bZoom.querySelector('.logic-zoom-text').textContent = `${Math.round(view.k * 100)} %`;
    bIn.disabled = view.k >= ZOOM_MAX - 1e-6; bOut.disabled = view.k <= ZOOM_MIN + 1e-6;
  };
  const zoomAt = (factor, px, py) => {
    const k = clamp(view.k * factor, ZOOM_MIN, ZOOM_MAX);
    const f = k / view.k;
    view.tx = px - (px - view.tx) * f; view.ty = py - (py - view.ty) * f; view.k = k; view.auto = false;
    applyView();
  };
  const centre = () => { const r = stage.getBoundingClientRect(); return [r.width / 2, r.height / 2]; };
  const fit = () => {
    const r = stage.getBoundingClientRect();
    if (!layout || r.width < 10 || r.height < 10) return;
    const k = clamp(Math.min((r.width - 2 * FIT_PAD) / layout.width, (r.height - 2 * FIT_PAD) / layout.height, FIT_MAX), ZOOM_MIN, ZOOM_MAX);
    view.k = k; view.tx = (r.width - layout.width * k) / 2; view.ty = (r.height - layout.height * k) / 2; view.auto = true; view.mode = 'fit';
    applyView();
  };
  const fitWidth = () => {
    const r = stage.getBoundingClientRect();
    if (!layout || r.width < 10 || r.height < 10) return;
    const k = clamp(Math.min((r.width - 2 * FIT_PAD) / layout.width, FIT_MAX), ZOOM_MIN, ZOOM_MAX);
    view.k = k; view.tx = (r.width - layout.width * k) / 2;
    view.ty = layout.height * k <= r.height - 2 * FIT_PAD ? (r.height - layout.height * k) / 2 : FIT_PAD;
    view.auto = true; view.mode = 'width';
    applyView();
  };
  const refit = () => (view.mode === 'width' ? fitWidth() : fit());
  const actual = () => { const [cx, cy] = centre(); zoomAt(1 / view.k, cx, cy); };
  bIn.addEventListener('click', () => zoomAt(ZOOM_STEP, ...centre()));
  bOut.addEventListener('click', () => zoomAt(1 / ZOOM_STEP, ...centre()));
  bFit.addEventListener('click', fit);
  bWidth.addEventListener('click', fitWidth);
  bZoom.addEventListener('click', actual);
  stage.addEventListener('wheel', (e) => {
    e.preventDefault();
    cancelRide();
    const r = stage.getBoundingClientRect();
    zoomAt(Math.exp(-e.deltaY * (e.deltaMode === 1 ? 0.05 : 0.0015)), e.clientX - r.left, e.clientY - r.top);
  }, { passive: false });
  const gaNodeOf = (e) => {
    const id = e.target?.closest?.('.logic-node.is-ga')?.dataset.id;
    const n = id ? current?.nodes.find((x) => x.id === id) : null;
    return n?.kind === 'ga' && Number.isInteger(n.number) && n.number > 0 ? { n, el: nodeEls.get(n.id) } : null;
  };
  const clearTarget = () => { for (const x of nodesLayer.querySelectorAll('.is-link-target')) x.classList.remove('is-link-target'); };
  nodesLayer.addEventListener('dragover', (e) => {
    if (!isGaRequest(e.dataTransfer)) return;
    const hit = gaNodeOf(e);
    clearTarget();
    if (!hit) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = linkEffect();
    hit.el?.classList.add('is-link-target');
  });
  nodesLayer.addEventListener('dragleave', (e) => { if (!nodesLayer.contains(e.relatedTarget)) clearTarget(); });
  nodesLayer.addEventListener('drop', (e) => {
    if (!isGaRequest(e.dataTransfer)) return;
    clearTarget();
    const hit = gaNodeOf(e);
    const req = readGaRequest(e.dataTransfer);
    if (!hit || !req) return;
    e.preventDefault();
    e.stopPropagation();
    root.ownerDocument.dispatchEvent(new CustomEvent(GA_REQUEST_EVENT, { detail: { token: req.token, ga: hit.n.number } }));
  });
  const pointers = new Map();
  let pinch = null;
  let pinchedAt = -Infinity;
  const pinchState = () => { const [a, b] = [...pointers.values()]; return { d: Math.hypot(b.x - a.x, b.y - a.y) || 1, cx: (a.x + b.x) / 2, cy: (a.y + b.y) / 2 }; };
  let drag = null;
  const focusAt = (e) => { const f = e.target.closest?.('[tabindex]'); (f && stage.contains(f) ? f : stage).focus?.({ preventScroll: true }); };
  stage.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    if (isContextClick(e)) return;
    e.preventDefault();
    if (e.pointerType === 'mouse' || !pointers.size) focusAt(e);
    if (e.pointerType === 'touch' || e.pointerType === 'pen') {
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pointers.size === 2) {
        try { stage.setPointerCapture?.(e.pointerId); } catch { }
        if (drag) drag.moved = true;
        pinch = { ...pinchState(), k: view.k, tx: view.tx, ty: view.ty, active: false };
        return;
      }
      if (pointers.size > 2) return;
    }
    if (!mod(e)) cancelRide();
    drag = { id: e.pointerId, x: e.clientX, y: e.clientY, tx: view.tx, ty: view.ty, moved: false, node: e.target.closest?.('.logic-node')?.dataset.id ?? null,
      anchor: e.target.closest?.('.logic-anchor') ?? null, hit: e.target.closest?.('.logic-hit') ?? null, jump: mod(e) };
    try { stage.setPointerCapture?.(e.pointerId); } catch { }
  });
  stage.addEventListener('mousedown', (e) => {
    if (e.button !== 0 || isContextClick(e)) return;
    e.preventDefault();
    focusAt(e);
  });
  stage.addEventListener('pointermove', (e) => {
    const p = pointers.get(e.pointerId);
    if (p) { p.x = e.clientX; p.y = e.clientY; }
    if (pinch && pointers.size === 2) {
      const now = pinchState();
      if (!pinch.active && Math.hypot(now.cx - pinch.cx, now.cy - pinch.cy) < PINCH_MIN && Math.abs(now.d - pinch.d) < PINCH_MIN) return;
      if (!pinch.active) { pinch.active = true; cancelRide(); stage.classList.add('is-panning'); }
      pinchedAt = performance.now();
      const r = stage.getBoundingClientRect();
      const k = clamp(pinch.k * now.d / pinch.d, ZOOM_MIN, ZOOM_MAX);
      const wx = (pinch.cx - r.left - pinch.tx) / pinch.k; const wy = (pinch.cy - r.top - pinch.ty) / pinch.k;
      view.k = k; view.tx = now.cx - r.left - wx * k; view.ty = now.cy - r.top - wy * k; view.auto = false;
      applyView();
      return;
    }
    if (!drag || pinch || (drag.id !== undefined && e.pointerId !== drag.id)) return;
    const dx = e.clientX - drag.x; const dy = e.clientY - drag.y;
    if (!drag.moved && Math.hypot(dx, dy) < DRAG_MIN) return;
    drag.moved = true; stage.classList.add('is-panning');
    view.tx = drag.tx + dx; view.ty = drag.ty + dy; view.auto = false;
    applyView();
  });
  const endDrag = (e) => {
    if (pointers.delete(e.pointerId) && pinch) {
      try { stage.releasePointerCapture?.(e.pointerId); } catch { }
      if (pointers.size === 2) { pinch = { ...pinchState(), k: view.k, tx: view.tx, ty: view.ty, active: pinch.active }; return; }
      if (pointers.size > 2) return;
      pinch = null;
      const rest = [...pointers].find(() => true);
      if (rest && drag) { drag.id = rest[0]; drag.x = rest[1].x; drag.y = rest[1].y; drag.tx = view.tx; drag.ty = view.ty; drag.moved = true; }
      else { drag = null; stage.classList.remove('is-panning'); }
      return;
    }
    if (!drag || (drag.id !== undefined && e.pointerId !== drag.id)) return;
    const d = drag; drag = null;
    stage.classList.remove('is-panning');
    try { stage.releasePointerCapture?.(e.pointerId); } catch { }
    if (!d.moved && e.type === 'pointerup' && d.jump && (d.anchor || d.hit) && jumpFrom(d)) return;
    if (!d.moved && e.type === 'pointerup') choose(d.node === chosen ? null : d.node);
  };
  stage.addEventListener('pointerup', endDrag);
  stage.addEventListener('pointercancel', endDrag);
  stage.addEventListener('lostpointercapture', endDrag);
  for (const type of ['gesturestart', 'gesturechange', 'gestureend']) stage.addEventListener(type, (e) => e.preventDefault());
  stage.addEventListener('dblclick', (e) => { if (!e.target.closest('.logic-node')) fit(); });

  let jumpState = { key: null, i: null };
  let anim = 0;
  let ride = null;
  let flashEl = null; let flashTimer = null;
  const reduced = () => !!globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  function cancelRide() { anim++; world.classList.remove('is-gliding'); if (ride) { ride.hot(false); ride = null; } }
  function flash(id, port) {
    flashEl?.classList.remove('is-flash'); clearTimeout(flashTimer);
    flashEl = nodeEls.get(id)?.querySelector(`.logic-anchor[data-port="${port}"]`) ?? null;
    flashEl?.classList.add('is-flash');
    flashTimer = setTimeout(() => { flashEl?.classList.remove('is-flash'); flashEl = null; }, FLASH_MS);
  }
  function rideAlong(entry, start, target) {
    cancelRide();
    const r = stage.getBoundingClientRect();
    const k = view.k;
    const centreW = () => ({ x: (r.width / 2 - view.tx) / k, y: (r.height / 2 - view.ty) / k });
    const forward = entry.l.edge.from === start.id && entry.l.edge.fromPort === start.port;
    const len = typeof entry.path.getTotalLength === 'function' ? entry.path.getTotalLength() : 0;
    const pointAt = (len > 0 && typeof entry.path.getPointAtLength === 'function')
      ? (s) => { const q = entry.path.getPointAtLength(forward ? s : len - s); return { x: q.x, y: q.y }; }
      : (s) => ({ x: start.x + (target.x - start.x) * (len ? s / len : 1), y: start.y + (target.y - start.y) * (len ? s / len : 1) });
    const length = len || Math.hypot(target.x - start.x, target.y - start.y);
    const from = centreW();
    view.auto = false;
    const place = (q) => { Object.assign(view, viewFor(k, r.width, r.height, q.x, q.y)); applyView(); };
    const glide = (q) => { const v = viewFor(k, r.width, r.height, q.x, q.y); view.tx = v.tx; view.ty = v.ty; world.style.transform = `translate(${v.tx}px, ${v.ty}px) scale(${k})`; };
    if (reduced()) { place(target); flash(target.id, target.port); return; }
    const id = ++anim;
    ride = { hot: entry.hot }; entry.hot(true); world.classList.add('is-gliding');
    const ms = rideMs((Math.hypot(start.x - from.x, start.y - from.y) + length) * k);
    const t0 = performance.now();
    let cam = from; let last = t0;
    const step = (now) => {
      if (!alive || id !== anim) return;
      const p = Math.min(1, (now - t0) / ms);
      const want = ridePoint(p, from, start, length, pointAt);
      const a = 1 - Math.exp(-Math.max(0, now - last) / SMOOTH_MS); last = now;
      cam = { x: cam.x + (want.x - cam.x) * a, y: cam.y + (want.y - cam.y) * a };
      const done = p >= 1 && Math.hypot(target.x - cam.x, target.y - cam.y) * k < 0.5;
      if (!done) { glide(cam); requestAnimationFrame(step); return; }
      place(target); cancelRide(); flash(target.id, target.port);
    };
    requestAnimationFrame(step);
  }
  function jumpFrom(d) {
    if (!layout) return false;
    if (d.anchor) {
      const id = d.anchor.dataset.node; const port = d.anchor.dataset.port;
      const list = counterparts(layout.edges, id, port);
      if (!list.length) return false;
      const key = `${id}|${port}`;
      const i = nextIndex(list.length, jumpState.key === key ? jumpState.i : null);
      jumpState = { key, i };
      const target = list[i];
      const entry = lineEls.find((x) => x.l.edge === target.edge);
      const own = layout.nodes.get(id) ? ownPoint(target.edge, id, port) : null;
      if (!entry || !own) return false;
      rideAlong(entry, { id, port, ...own }, target);
    } else {
      const entry = lineEls.find((x) => x.hit === d.hit);
      if (!entry) return false;
      const r = stage.getBoundingClientRect();
      const target = farEnd(entry.l, (d.x - r.left - view.tx) / view.k, (d.y - r.top - view.ty) / view.k);
      const e = entry.l.edge;
      const start = target.id === e.to && target.port === e.toPort ? { id: e.from, port: e.fromPort, x: entry.l.x1, y: entry.l.y1 } : { id: e.to, port: e.toPort, x: entry.l.x2, y: entry.l.y2 };
      jumpState = { key: null, i: null };
      rideAlong(entry, start, target);
    }
    return true;
  }
  const ownPoint = (e, id, port) => { const l = layout.edges.find((x) => x.edge === e); return !l ? null : e.from === id && e.fromPort === port ? { x: l.x1, y: l.y1 } : { x: l.x2, y: l.y2 }; };

  const syncFull = () => {
    const on = fullOn();
    bFull.replaceChildren(icon(on ? 'fullscreen-exit' : 'fullscreen'));
    bFull.title = on ? t('Vollbild beenden') : t('Vollbild');
    bFull.setAttribute('aria-label', bFull.title);
    root.classList.toggle('is-fullscreen', on);
    listOn = listFlagNow().get();
    syncList();
    if (view.auto) queueMicrotask(refit);
  };
  const toggleFull = () => fs?.toggle();
  bFull.addEventListener('click', toggleFull);
  if (!fs?.supported) bFull.hidden = true;
  offFull = fs?.onChange(syncFull) ?? null;

  function setAllBoxes(open, anchorId = null) {
    if (!current) return;
    for (const x of current.nodes) if (x.kind === 'ch' && x.steps?.length) { if (open) openBoxes.add(x.id); else openBoxes.delete(x.id); }
    relayout(anchorId && nodeEls.has(anchorId) ? anchorId : null, { focus: 'node' });
  }
  const rowOf = (target) => {
    if (target?.closest?.('.logic-box')) return 'steps';
    const port = target?.closest?.('.logic-row')?.dataset.port;
    return port === 'O' ? 'O' : port === 'E1' || port === 'E2' || port === 'I1' || port === 'I2' ? port : 'head';
  };
  function editRow(n, row) {
    if (!n || n.kind !== 'ch') return;
    choose(n.id);
    try { context.params.open(pageNamesFor(row, n.c, { timer: n.fnId === FN_TIMER })); } catch (err) { console.warn('[Logik]', err); }
  }
  const stateNow = () => (pendingRestore ?? (pendingReveal ? { reveal: pendingReveal } : null) ?? (current ? { group: current.id, node: chosen, k: view.k, tx: view.tx, ty: view.ty, auto: view.auto, mode: view.mode, full: fullOn(), boxes: [...openBoxes] } : { group: null }));
  let pendingRestore = null;
  let pendingReveal = null;
  function applyRestore(s) {
    if (!data || !s || typeof s !== 'object') return;
    if (s.reveal && typeof s.reveal === 'object') { applyReveal(s.reveal); return; }
    const g = typeof s.group === 'string' ? data.graph.groups.find((x) => x.id === s.group) : null;
    if (!g) { reconcile(); return; }
    openBoxes.clear();
    for (const id of Array.isArray(s.boxes) ? s.boxes : []) if (typeof id === 'string') openBoxes.add(id);
    cancelRide();
    current = g;
    if (hits[at]?.g.id !== g.id) placeCursor();
    drawList(); drawGroup();
    if ([s.k, s.tx, s.ty].every((x) => Number.isFinite(x))) { Object.assign(view, { k: clamp(s.k, ZOOM_MIN, ZOOM_MAX), tx: s.tx, ty: s.ty, auto: !!s.auto, mode: s.mode === 'width' ? 'width' : 'fit' }); applyView(); }
    if (view.auto) requestAnimationFrame(() => { if (alive) refit(); });
    if (typeof s.node === 'string' && nodeEls.has(s.node)) { chosen = s.node; applyChoice(); }
    if (!view.auto && !!s.full !== fullOn() && chosen && layout?.nodes.get(chosen)) {
      const b = layout.nodes.get(chosen); const r = stage.getBoundingClientRect();
      if (r.width >= 10 && r.height >= 10) { Object.assign(view, viewFor(view.k, r.width, r.height, b.x + b.w / 2, b.y + b.h / 2)); applyView(); }
    }
  }
  function applyReveal(target) {
    const c = Number(target?.channel);
    if (!data || !Number.isInteger(c) || c < 1) return;
    const id = `c:${c}`;
    const g = data.graph.groups.find((x) => x.channels.includes(id));
    if (!g) return;
    if (query && !query.empty && !visibleGroups().includes(g)) { search.set(''); lastText = ''; query = null; computeHits(); }
    cancelRide();
    message.hidden = true;
    if (g !== current) { current = g; placeCursor(); drawList(); drawGroup(); } else drawList();
    if (!side.hidden) list.querySelector('.selected')?.scrollIntoView?.({ block: 'nearest' });
    choose(id);
    centreOn(id);
    const want = { ...view };
    requestAnimationFrame(() => { if (alive && current === g && chosen === id && (view.auto || (view.k === want.k && view.tx === want.tx && view.ty === want.ty))) centreOn(id); });
  }
  const offNavState = context.nav?.state?.(stateNow) ?? null;
  const offNavRestore = context.nav?.onRestore?.((s) => { if (data) applyRestore(s); else { pendingRestore = s; pendingReveal = null; } }) ?? null;
  const offNavReveal = context.nav?.onReveal?.((target) => { if (data) applyReveal(target); else { pendingReveal = target; pendingRestore = null; } }) ?? null;

  stage.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    if (pinch?.active || performance.now() - pinchedAt < PINCH_MENU_MS) return;
    const n = current?.nodes.find((x) => x.id === e.target.closest?.('.logic-node')?.dataset.id);
    const readGas = readTargets(n);
    const writeMenu = writeTargets(n);
    const edit = n?.kind === 'ch' && typeof context.params?.open === 'function' ? rowOf(e.target) : null;
    const link = typeof context.link?.for === 'function' ? context.link.for(n?.kind === 'ch' ? { channel: n.c } : {}) : null;
    const linkItem = typeof link === 'string' && link ? { action: 'link', icon: 'link-variant', label: t('Link kopieren') } : link?.hint ? { action: 'link', icon: 'link-variant', label: t('Link kopieren'), disabled: true, title: link.hint } : null;
    const editItem = { action: 'edit', icon: 'playlist-edit', label: t('Parameter öffnen'), title: t('Öffnet die passende Parameterseite; Zurück führt hierher.') };
    ctxMenu.open([
      ...(edit ? [editItem, { separator: true }] : []),
      ...(readGas.length || writeMenu.length ? [...(readGas.length ? [{ action: 'read', icon: 'eye-outline', label: t('Wert lesen'), title: t('Fragt den aktuellen Wert über den Bus ab; die Antwort steht in der Spalte „Letzter Wert“.') }] : []), ...writeMenu, { separator: true }] : []),
      ...(linkItem ? [linkItem, { separator: true }] : []),
      ...(current?.nodes.some((x) => x.kind === 'ch' && x.steps?.length) ? [{ action: 'boxesOpen', icon: 'unfold-more-horizontal', label: t('Alle Signalverarbeitungen aufklappen') }, { action: 'boxesClose', icon: 'unfold-less-horizontal', label: t('Alle Signalverarbeitungen zuklappen') }, { separator: true }] : []),
      { action: 'fit', icon: 'fit-to-screen-outline', label: t('Einpassen') },
      { action: 'width', icon: 'arrow-expand-horizontal', label: t('Breite anpassen') },
      { action: 'actual', icon: 'magnify-scan', label: t('Zoom auf 100 % setzen') },
      { separator: true },
      { action: 'full', icon: fullOn() ? 'fullscreen-exit' : 'fullscreen', label: fullOn() ? t('Vollbild beenden') : t('Vollbild') },
    ], e.clientX, e.clientY, (a) => { if (a === 'edit') editRow(n, edit); else if (a === 'link') context.link.copy(link).catch((err) => console.warn('[Logik]', err)); else if (a === 'read') gv.read(readGas).catch((err) => console.warn('[Logik]', err)); else if (a.startsWith('writevalue:')) gv.write(writeGas(n), a).catch((err) => console.warn('[Logik]', err)); else if (a === 'boxesOpen' || a === 'boxesClose') setAllBoxes(a === 'boxesOpen', n?.kind === 'ch' ? n.id : null); else if (a === 'fit') fit(); else if (a === 'width') fitWidth(); else if (a === 'actual') actual(); else if (a === 'full') toggleFull(); }, { target: e.target });
  });
  stage.addEventListener('keydown', (e) => {
    if (hasModifier(e)) return;
    if (e.key === '+' || e.key === '=') zoomAt(ZOOM_STEP, ...centre());
    else if (e.key === '-') zoomAt(1 / ZOOM_STEP, ...centre());
    else if (e.key === '0') actual();
    else if (e.key.toLowerCase() === 'f') fit();
    else if (e.key.toLowerCase() === 'b') fitWidth();
    else if (e.key === 'Escape' && ride) cancelRide();
    else if (e.key === 'Escape' && chosen) choose(null);
    else return;
    e.preventDefault();
  });

  function lastOf(n) { return gv?.get([{ address: n.address, number: n.number, dpt: n.dpt }]).get(n.address) ?? null; }
  function valueEl(n) {
    const span = el('span', 'logic-ga-value');
    gaEls.set(n.address, { span, n });
    seenTime.set(n.address, lastOf(n)?.time ?? null);
    setTop(span, n);
    return span;
  }
  function setTop(span, n) {
    const last = lastOf(n);
    span.textContent = last ? last.text : n.dpt || '–';
    span.classList.toggle('is-muted', !last);
  }
  const seenTime = new Map();
  const valueTimers = new WeakMap();
  function flashValue(span) {
    clearTimeout(valueTimers.get(span));
    span.classList.remove('is-flash'); void span.offsetWidth; span.classList.add('is-flash');
    valueTimers.set(span, setTimeout(() => span.classList.remove('is-flash'), VALUE_FLASH_MS));
  }
  function refreshValues() {
    for (const { span, n } of gaEls.values()) {
      setTop(span, n);
      const time = lastOf(n)?.time ?? null;
      if (time && time !== seenTime.get(n.address)) flashValue(span);
      seenTime.set(n.address, time);
    }
  }
  const gaTargets = (n) => (!n ? [] : n.kind === 'ga' ? (n.number ? [n] : []) : n.kind === 'ko' ? (n.gas ?? []).slice(0, 1).filter((g) => g.number) : []);
  const readTargets = (n) => (gv?.canRead ? gaTargets(n) : []);
  const writeGas = (n) => (gv?.canWrite ? gaTargets(n) : []);
  const writeTargets = (n) => { const gas = writeGas(n); return gas.length ? gv.writeItems(gas) : []; };

  const stepTexts = (n) => stepLines(n.steps ?? [], { fnText }).map((l) => l.text);
  let hits = [];
  let at = -1;
  let jumped = false;
  const orderCache = new Map();
  const positions = (g) => {
    let m = orderCache.get(g.id);
    if (!m) { m = new Map([...layoutGraph(g.nodes, g.edges).nodes].map(([id, b]) => [id, { x: b.x, y: b.y }])); orderCache.set(g.id, m); }
    return m;
  };
  const hitBar = tb.status ? createHitBar(tb.status, { onStep: (dir) => stepHit(dir) }) : null;
  const computeHits = () => { hits = data && query && !query.empty ? collectHits({ groups: visibleGroups(), query, fields: SEARCH_FIELDS, stepTexts, positions }) : []; };
  const placeCursor = (keep = null) => {
    const i = keep ? hits.findIndex((h) => h.id === keep.id && h.g.id === keep.group) : -1;
    if (i >= 0) { at = i; return; }
    at = stepFirst(hits, current?.id); jumped = false;
  };
  function paintHits() {
    const mine = new Set(hits.filter((h) => h.g.id === current?.id).map((h) => h.id));
    const nowId = hits[at] && hits[at].g.id === current?.id ? hits[at].id : null;
    if (current) paintHitMarks(nodesLayer, current.nodes, { query, hitIds: mine, nowId, stepTexts }); else clearHitMarks(nodesLayer);
    hitBar?.update({ active: !!query && !query.empty, at: Math.max(0, at), total: hits.length });
  }
  function centreOn(id) {
    const b = layout?.nodes.get(id);
    const r = stage.getBoundingClientRect();
    if (!b || r.width < 10 || r.height < 10) return;
    const k = clamp(Math.max(1, view.k), ZOOM_MIN, ZOOM_MAX);
    Object.assign(view, { k, ...viewFor(k, r.width, r.height, b.x + b.w / 2, b.y + b.h / 2), auto: false });
    applyView();
  }
  function jumpToHit(i) {
    const h = hits[i];
    if (!h || !data) return;
    cancelRide();
    at = i; jumped = true;
    const inBox = h.n.kind === 'ch' && stepTexts(h.n).some((x) => query.ranges('schritt', x).length > 0);
    const opens = inBox && !openBoxes.has(h.n.id);
    if (inBox) openBoxes.add(h.n.id);
    if (h.g.id !== current?.id) {
      current = h.g; drawList(); drawGroup();
      if (!side.hidden) list.querySelector('.selected')?.scrollIntoView?.({ block: 'nearest' });
    } else if (opens) relayout(null);
    else paintHits();
    centreOn(h.id);
  }
  function stepHit(dir) {
    if (!hits.length) return;
    const i = jumped ? stepTo(hits.length, at, dir) : dir > 0 ? Math.max(0, at) : stepTo(hits.length, Math.max(0, at), -1);
    jumpToHit(i);
  }

  const groupTitle = (g) => {
    const first = data.graph.nodes.get(g.channels[0]);
    const lead = g.nodes.filter((n) => n.kind === 'ch').sort((a, b) => a.c - b.c)[0] ?? first;
    return { num: String(lead.c), name: lead.name ?? '', suspended: g.nodes.filter((n) => n.kind === 'ch').every((n) => n.suspended), sub: g.channels.length > 1 ? tn(g.channels.length, '1 Kanal', '{n} Kanäle') : t('Einzelkanal') };
  };
  const visibleGroups = () => {
    if (!data) return [];
    const gs = data.graph.groups;
    return query && !query.empty ? gs.filter((g) => query.match(groupGet(g, stepTexts))) : gs;
  };
  function drawList() {
    list.replaceChildren();
    const gs = visibleGroups();
    const ul = el('ul', 'tree-list tree-list--depth0', { role: 'group' });
    for (const g of gs) {
      const { num, name, sub, suspended } = groupTitle(g);
      const on = g === current;
      const label = el('span', 'tree-label', {}, el('span', 'logic-num', { text: num }), name);
      const row = el('div', `tree-item${on ? ' selected' : ''}${suspended ? ' is-suspended' : ''}`, { 'data-group': g.id },
        el('span', 'tree-icon mdi mdi-gate-nand', { 'aria-hidden': 'true' }), label, el('span', 'tree-count', { text: String(g.channels.length), title: sub }));
      clippedTip(row, label);
      const li = el('li', 'tree-node tree-node--top', { role: 'treeitem', 'aria-selected': String(on) }, row);
      row.addEventListener('click', () => { selectGroup(g); list.focus(); });
      ul.append(li);
    }
    list.append(ul);
    if (!gs.length) list.append(el('p', 'logic-list-empty settings-hint', { text: t('Keine Gruppe gefunden.') }));
  }
  list.addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp' && e.key !== 'Home' && e.key !== 'End') return;
    const gs = visibleGroups();
    if (!gs.length) return;
    const at = gs.indexOf(current);
    const next = e.key === 'Home' ? 0 : e.key === 'End' ? gs.length - 1 : clamp(at + (e.key === 'ArrowDown' ? 1 : -1), 0, gs.length - 1);
    e.preventDefault();
    selectGroup(gs[next]);
    list.querySelector('.selected')?.scrollIntoView({ block: 'nearest' });
  });
  let lastText = null;
  const search = createSearchBox(tb.search, { theme: 'logik', builder: false, fields: SEARCH_FIELDS, onChange: (v, q) => { if (v === lastText) return; lastText = v; query = q ?? compileQuery(v, SEARCH_FIELDS); reconcile(); } });
  tb.search.querySelector('input')?.addEventListener('keydown', (e) => { if (e.key !== 'Enter' || e.defaultPrevented || e.isComposing) return; stepHit(e.shiftKey ? -1 : 1); });
  bMon?.addEventListener('click', async () => {
    if (bMon.disabled) return;
    bMon.disabled = true;
    try { await gv.startMonitor(); } catch (err) { console.warn('[Logik]', err); } finally { if (alive) bMon.disabled = false; }
  });

  bClr?.addEventListener('click', async () => {
    if (bClr.disabled) return;
    bClr.disabled = true;
    try { await gv.clear(); } catch (err) { console.warn('[Logik]', err); } finally { if (alive) bClr.disabled = false; }
  });

  const pathOf = (l, p1 = null, p2 = null) => curvePath(l.curve, p1 && [p1.x, p1.y], p2 && [p2.x, p2.y]);
  const anchorEls = [];
  let placedKey = '';
  const even = (v) => 2 * Math.round(v / 2);
  function snapPoint(x, y) {
    const dpr = globalThis.devicePixelRatio || 1; const k = view.k;
    const ox = Math.round(view.tx); const oy = Math.round(view.ty);
    const sx = Math.round((ox + k * x) * dpr) / dpr; const sy = Math.round((oy + k * y) * dpr) / dpr;
    return { x: (sx - ox) / k, y: (sy - oy) / k };
  }
  function placeAnchors(force = false) {
    if (!layout) return;
    const dpr = globalThis.devicePixelRatio || 1; const k = view.k;
    const key = `${k}|${dpr}|${dpr % 1 ? `${Math.round(view.tx)},${Math.round(view.ty)}` : ''}`;
    if (!force && key === placedKey) return;
    placedKey = key;
    const sd = Math.max(6, even(Math.min(16, Math.max(8, 10 * k)) * dpr));
    const rd = Math.max(1, Math.round(sd * 0.2));
    const idd = sd - 2 * rd;
    const cd = Math.max(2, idd - 2);
    const css = (d) => `${d / dpr}px`;
    world.style.setProperty('--a-s', css(sd)); world.style.setProperty('--a-i', css(idd)); world.style.setProperty('--a-c', css(cd));
    world.style.setProperty('--logic-lw', `${Math.max(2, even(2 * k * dpr)) / dpr / k}px`);
    for (const e of anchorEls) { const s = snapPoint(e.cx, e.cy); e.a.style.transform = `translate(${s.x - e.cx}px, ${s.y - e.cy}px) scale(${1 / k})`; }
    for (const e of lineEls) { const d = pathOf(e.l, snapPoint(e.l.x1, e.l.y1), snapPoint(e.l.x2, e.l.y2)); e.path.setAttribute('d', d); e.hit.setAttribute('d', d); }
  }
  const portText = (n, p) => {
    const s = p.source;
    const src = s.type === 'own' ? (s.ko != null ? t('KO {n}', { n: s.ko }) : '') : s.type === 'abs' ? t('absolutes KO {n}', { n: s.ko }) : s.type === 'rel' ? t('relatives KO {n}', { n: s.ko ?? '?' })
      : s.type === 'channel' ? t('Kanal {n}', { n: s.channel }) : t('Statuskanal');
    return { name: p.desc, src };
  };
  const koTitle = (n) => `${n.number} ${n.func}`.trim() || t('KO {n}', { n: n.number });
  const flagText = (f) => (f ? [['c', 'K'], ['r', 'L'], ['w', 'S'], ['t', 'Ü'], ['u', 'A'], ['i', 'I']].map(([k, l]) => (f[k] ? t(l) : '-')).join(' ') : '');
  function koTip(n) {
    const rows = [];
    if (n.func) rows.push([t('Funktion'), n.func]);
    if (n.name) rows.push([t('Name'), n.name]);
    if (n.dpt) rows.push([t('Datentyp'), n.dpt]);
    const fl = flagText(n.flags);
    if (fl) rows.push([t('Flags'), fl]);
    for (const e of current?.edges ?? []) {
      if (e.from !== n.id) continue;
      const ch = data.graph.nodes.get(e.to);
      if (ch?.kind === 'ch') rows.push([`${t('Kanal {n}', { n: ch.c })}${ch.name ? ` ${ch.name}` : ''}`, t('Eingang {n}', { n: ch.inputs.find((p) => p.key === e.toPort)?.label ?? '' }).trim()]);
    }
    for (const e of current?.edges ?? []) {
      if (e.to !== n.id || e.kind !== 'send') continue;
      const ch = data.graph.nodes.get(e.from);
      if (ch?.kind === 'ch') rows.push([`${t('Kanal {n}', { n: ch.c })}${ch.name ? ` ${ch.name}` : ''}`, edgeNote(e)]);
    }
    return { title: t('KO {n}', { n: n.number }), aside: n.dpt || undefined, rows };
  }
  function gaTip(n) {
    const rows = [];
    const [main, middle] = n.path ?? [];
    if (main) rows.push([t('Hauptgruppe'), main]);
    if (middle) rows.push([t('Mittelgruppe'), middle]);
    for (const e of current?.edges ?? []) {
      const out = e.from === n.id;
      if (!out && e.to !== n.id) continue;
      const ch = data.graph.nodes.get(out ? e.to : e.from);
      if (ch?.kind !== 'ch') continue;
      const port = out ? ch.inputs.find((p) => p.key === e.toPort)?.label : null;
      rows.push([`${t('Kanal {n}', { n: ch.c })}${ch.name ? ` ${ch.name}` : ''}`, out ? t('Eingang {n}', { n: port ?? '' }).trim() : t('Ausgang')]);
    }
    const last = lastOf(n);
    if (last) rows.unshift([t('Letzter Wert'), last.text], [t('Zeit'), new Date(last.time).toLocaleString(uiLang())], ...(last.source ? [[t('Quelle'), last.source]] : []));
    return { title: `${n.address} ${n.name}`.trim(), aside: n.dpt || undefined, rows };
  }
  const portLabel = (n, port) => (n.kind !== 'ch' ? '' : port === 'O' ? t('Ausgang') : t('Eingang {n}', { n: n.inputs.find((q) => q.key === port)?.label ?? '' }).trim());
  function ownTitle(n, port) {
    if (n.kind === 'ch') return `${t('Kanal {n}', { n: n.c })} · ${portLabel(n, port)}`;
    if (n.kind === 'ga') return `${t('Gruppenadresse')} ${n.address}`;
    return t('KO {n}', { n: n.number });
  }
  function edgeNote(e) {
    if (e.kind === 'shared') return t('gleiches KO {n}', { n: e.label ?? '' }).trim();
    if (e.kind === 'send') return e.on && e.off ? t('EIN und AUS zusätzlich gesendet') : e.on ? t('EIN zusätzlich gesendet') : t('AUS zusätzlich gesendet');
    return '';
  }
  function extraTargets(n) {
    return (current?.edges ?? []).filter((e) => e.kind === 'send' && e.from === n.id).map((e) => {
      const o = data.graph.nodes.get(e.to);
      const where = o?.kind === 'ch' ? `${t('Kanal {n}', { n: o.c })} ${e.toPort === 'O' ? t('Ausgang') : t('Eingang {n}', { n: o.inputs.find((p) => p.key === e.toPort)?.label ?? '' }).trim()}` : t('KO {n}', { n: o?.number ?? e.label ?? '' });
      return [where, edgeNote(e)];
    });
  }
  function sideRow(n, port) {
    if (n.kind === 'ga') {
      const last = lastOf(n);
      const val = !gv?.available ? '' : last ? `${last.text} (${new Date(last.time).toLocaleTimeString(uiLang())})` : '–';
      return [n.address, [n.name, n.dpt, val].filter(Boolean).join(' · ')];
    }
    if (n.kind === 'ko') return [t('KO {n}', { n: n.number }), [n.func, n.name, n.dpt].filter(Boolean).join(' · ')];
    return [t('Kanal {n}', { n: n.c }), [n.name, portLabel(n, port)].filter(Boolean).join(' · ')];
  }
  function anchorTip(n, port) {
    const list = layout ? counterparts(layout.edges, n.id, port) : [];
    const rows = list.slice(0, ANCHOR_TIP_MAX).map((c) => { const o = current?.nodes.find((x) => x.id === c.id); const r = o ? sideRow(o, c.port) : null; const note = r ? edgeNote(c.edge) : ''; return r && note ? [r[0], [r[1], note].filter(Boolean).join(' · ')] : r; }).filter(Boolean);
    if (!rows.length && n.kind === 'ch' && port !== 'O') { const q = n.inputs.find((i) => i.key === port); if (q) { const x = portText(n, q); if (x.src) rows.push([t('Quelle'), x.src]); } }
    const more = list.length - ANCHOR_TIP_MAX;
    return { title: ownTitle(n, port), rows, ...(more > 0 ? { note: tn(more, '+ 1 weitere', '+ {n} weitere') } : {}) };
  }
  function drawGroup() {
    nodeEls.clear(); lineEls.length = 0; gaEls.clear(); anchorEls.length = 0; placedKey = '';
    nodesLayer.replaceChildren(); lines.replaceChildren();
    if (!current) { layout = null; paintHits(); return; }
    for (const n of current.nodes) if (n.kind === 'ch') n.open = openBoxes.has(n.id);
    layout = layoutGraph(current.nodes, current.edges);
    world.style.width = `${layout.width}px`; world.style.height = `${layout.height}px`;
    lines.setAttribute('width', layout.width); lines.setAttribute('height', layout.height);
    const used = new Set();
    for (const l of layout.edges) { used.add(`${l.edge.from}|${l.edge.fromPort}`); used.add(`${l.edge.to}|${l.edge.toPort}`); }
    const anchor = (n, port, top) => { const a = el('span', `logic-anchor ${sideOf(port) === 'l' ? 'is-in' : 'is-out'}${used.has(`${n.id}|${port}`) ? ' is-ok' : ''}`, { 'data-port': port, 'data-node': n.id, style: `top:${top}px` }); { const b = layout.nodes.get(n.id); const o = portOffset(n, port); anchorEls.push({ a, cx: b.x + o.x, cy: b.y + o.y }); } setTip(a, () => anchorTip(n, port), { label: ownTitle(n, port) }); return a; };
    for (const n of current.nodes) {
      const box = layout.nodes.get(n.id);
      let node;
      if (n.kind === 'ch') {
        const rowAnchor = ((SIZE.rowH - SIZE.anchor) >> 1) - 1;
        const rows = n.inputs.map((p) => {
          const x = portText(n, p);
          const a = anchor(n, p.key, rowAnchor);
          const row = el('div', 'logic-row', { 'data-port': p.key }, a, el('span', p.inv ? 'logic-port is-inv' : 'logic-port', {}, p.inv ? el('span', 'logic-port-text', { text: p.label }) : p.label), el('span', 'logic-row-name', { text: x.name }));
          setTip(row, () => ({ title: `${p.label} ${x.name}`.trim(), aside: p.inv ? t('invertiert') : undefined, rows: x.src ? [[t('Quelle'), x.src]] : [] }), { label: `${p.label} ${x.name}`.trim() });
          return row;
        });
        const lines = stepLines(n.steps ?? [], { fnText });
        const stepNote = lines.map((l) => l.text).join('\n');
        const box = lines.length ? createDisclosure({ title: t('Signalverarbeitung'), icons: [...new Set(lines.map((l) => l.icon))], rows: lines, open: !!n.open, tip: () => ({ title: t('Signalverarbeitung'), aside: tn(lines.length, '1 Schritt', '{n} Schritte'), note: stepNote }), onToggle: (all) => toggleBox(n.id, all) }) : null;
        if (box) box.style.height = `${boxHeight(n)}px`;
        const outText = n.outName || t('Ausgang');
        const outRow = el('div', 'logic-row logic-row-out', { 'data-port': 'O' }, anchor(n, 'O', rowAnchor), el('span', 'logic-port', { text: OUT_LABEL }), el('span', 'logic-row-name', { text: outText }));
        setTip(outRow, () => ({ title: `${OUT_LABEL} ${outText}`.trim(), aside: n.fn || undefined, rows: [...(n.out != null ? [[t('Quelle'), t('KO {n}', { n: n.out })]] : []), ...extraTargets(n)] }), { label: `${OUT_LABEL} ${outText}`.trim() });
        const fnEl = el('span', `mdi mdi-${fnIcon(n.fnId)} logic-head-icon logic-head-fn`, { 'aria-hidden': 'true' });
        setTip(fnEl, () => ({ title: n.fn || String(n.fnId) }), { label: n.fn });
        const head = el('div', 'logic-head', {}, fnEl, ...(n.suspended ? [el('span', 'mdi mdi-minus-circle logic-head-icon logic-head-susp', { 'aria-hidden': 'true' })] : []), el('span', 'logic-no', { text: String(n.c) }), el('span', 'logic-name', { text: n.name || t('(ohne Namen)') }));
        node = el('div', `logic-node is-channel${n.suspended ? ' is-suspended' : ''}`, {}, head, ...rows, ...(box ? [box] : []), outRow);
        setTip(node, () => ({ title: `${t('Kanal {n}', { n: n.c })} ${n.name}`.trim(), aside: n.fn || undefined, ...(n.suspended ? { rows: [[t('Status'), t('suspendiert')]] } : {}), ...(lines.length ? { note: `${t('Signalverarbeitung')}\n${stepNote}` } : {}) }), { label: `${t('Kanal {n}', { n: n.c })} ${n.name}`.trim() });
      } else {
        const top = ((SIZE.smallH - SIZE.anchor) >> 1) - 1;
        const ports = [];
        for (const port of ['I', 'O']) if (used.has(`${n.id}|${port}`)) ports.push(anchor(n, port, top));
        node = n.kind === 'ga'
          ? el('div', 'logic-node is-ga', {}, el('span', 'logic-small-title', {}, icon('view-grid-outline', 'is-ga'), el('span', 'logic-ga-addr', { text: n.address }), ...(gv?.available ? [valueEl(n)] : n.dpt ? [el('span', 'logic-small-dpt', { text: n.dpt })] : [])),
            el('span', 'logic-small-sub logic-ga-name', {}, el('span', 'logic-ga-name-text', { text: n.name })), ...ports)
          : el('div', 'logic-node is-ko', {}, el('span', 'logic-small-title', {}, icon('swap-horizontal-bold', 'is-com'), el('span', 'logic-small-no', { text: String(n.number) }), el('span', 'logic-ko-func', { text: n.func })), el('span', 'logic-small-sub', { text: n.name }), ...ports);
      }
      if (n.kind === 'ko') setTip(node, () => koTip(n), { label: koTitle(n) });
      if (n.kind === 'ga') setTip(node, () => gaTip(n), { label: `${t('Gruppenadresse')} ${n.address} ${n.name}`.trim() });
      node.dataset.id = n.id; node.tabIndex = -1;
      node.style.cssText = `left:${box.x}px;top:${box.y}px;width:${box.w}px;height:${box.h}px`;
      node.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); choose(chosen === n.id ? null : n.id); } });
      nodesLayer.append(node);
      nodeEls.set(n.id, node);
    }
    anchorLines.clear();
    for (const l of layout.edges) {
      const d = pathOf(l);
      const path = svg('path', { d, class: `is-ok ${LINE_CLASS[l.edge.kind]}${l.back ? ' is-back' : ''}${isKoLink(l.edge) ? ' is-ko-link' : ''}${[l.edge.from, l.edge.to].some((id) => current.nodes.find((x) => x.id === id)?.suspended) ? ' is-suspended' : ''}` });
      const hit = svg('path', { d, class: 'logic-hit' });
      const ends = [[l.edge.from, l.edge.fromPort], [l.edge.to, l.edge.toPort]];
      const hot = (on) => {
        path.classList.toggle('is-hot', on);
        for (const [id, port] of ends) nodeEls.get(id)?.querySelector(`.logic-anchor[data-port="${port}"]`)?.classList.toggle('is-hot', on);
      };
      for (const [id, port] of ends) { const k = `${id}|${port}`; (anchorLines.get(k) ?? anchorLines.set(k, []).get(k)).push(hot); }
      hit.addEventListener('pointerenter', () => hot(true));
      hit.addEventListener('pointerleave', () => hot(false));
      lines.append(path, hit);
      lineEls.push({ l, path, hit, hot });
    }
    for (const a of nodesLayer.querySelectorAll('.logic-anchor')) {
      const hots = () => anchorLines.get(`${a.dataset.node}|${a.dataset.port}`) ?? [];
      a.addEventListener('pointerenter', () => { a.classList.add('is-hot'); for (const h of hots()) h(true); focusAnchor(a); });
      a.addEventListener('pointerleave', () => { a.classList.remove('is-hot'); for (const h of hots()) h(false); world.classList.remove('is-anchor-hover'); applyChoice(); });
    }
    placeAnchors(true);
    chosen = null;
    applyChoice();
    paintHits();
  }
  function toggleBox(id, all = false) {
    const open = !openBoxes.has(id);
    const ids = all ? (current?.nodes ?? []).filter((x) => x.kind === 'ch' && x.steps?.length).map((x) => x.id) : [id];
    for (const x of ids) { if (open) openBoxes.add(x); else openBoxes.delete(x); }
    relayout(id, { focus: 'head' });
  }
  function relayout(keepId, { focus = null } = {}) {
    if (!current) return;
    const held = keepId ?? current.nodes[0]?.id;
    const oldX = layout?.nodes.get(held)?.x; const oldY = keepId ? layout?.nodes.get(keepId)?.y : null; const was = { ...view }; const keepChosen = chosen;
    cancelRide();
    drawGroup();
    Object.assign(view, was);
    const nowX = layout?.nodes.get(held)?.x; const nowY = keepId ? layout?.nodes.get(keepId)?.y : null;
    if (oldX != null && nowX != null) view.tx = was.tx + (oldX - nowX) * view.k;
    if (oldY != null && nowY != null) view.ty = was.ty + (oldY - nowY) * view.k;
    view.auto = false;
    chosen = keepChosen && nodeEls.has(keepChosen) ? keepChosen : null;
    applyChoice(); applyView(); placeAnchors(true);
    if (keepId && focus === 'head') nodeEls.get(keepId)?.querySelector('.logic-box-head')?.focus({ preventScroll: true });
    else if (keepId && focus === 'node') nodeEls.get(keepId)?.focus({ preventScroll: true });
  }
  function focusAnchor(a) {
    const own = a.dataset.node; const port = a.dataset.port;
    const mine = lineEls.filter((x) => (x.l.edge.from === own && x.l.edge.fromPort === port) || (x.l.edge.to === own && x.l.edge.toPort === port));
    const keep = new Set([own]);
    for (const x of mine) { keep.add(x.l.edge.from); keep.add(x.l.edge.to); }
    world.classList.add('has-choice', 'is-anchor-hover');
    for (const [id, node] of nodeEls) node.classList.toggle('is-dim', !keep.has(id));
    for (const x of lineEls) x.path.classList.toggle('is-dim', !mine.includes(x));
  }
  function applyChoice() {
    const chain = chosen ? chainOf(current.edges, chosen) : null;
    world.classList.toggle('has-choice', !!chain);
    const cn = chosen ? current.nodes.find((x) => x.id === chosen) : null;
    const tipText = !cn ? '' : cn.kind === 'ch' ? `${cn.c} ${cn.name ?? ''}`.trim() : cn.kind === 'ga' ? `${cn.address ?? ''} ${cn.name ?? ''}`.trim() : `${cn.number ?? ''} ${cn.name ?? ''}`.trim();
    for (const x of nodesLayer.querySelectorAll('[data-touch-label]')) delete x.dataset.touchLabel;
    if (tipText) { const nd = nodeEls.get(chosen); const tgt = nd?.querySelector(':scope > .logic-head') ?? nd; if (tgt) tgt.dataset.touchLabel = tipText; }
    for (const [id, node] of nodeEls) { node.classList.toggle('is-chosen', id === chosen); node.classList.toggle('is-dim', !!chain && !chain.has(id)); }
    for (const { l, path } of lineEls) path.classList.toggle('is-dim', !!chain && !(chain.has(l.edge.from) && chain.has(l.edge.to)));
  }
  function choose(id) { chosen = id; applyChoice(); if (id) nodeEls.get(id)?.focus({ preventScroll: true }); }

  function reconcile(refreshed = false) {
    if (!data) return;
    const keepHit = refreshed && hits[at] ? { group: hits[at].g.id, id: hits[at].id } : null;
    const gs = visibleGroups();
    computeHits();
    const keep = current?.id;
    const next = gs.find((g) => g.id === keep) ?? gs[0] ?? null;
    if (!next) {
      const held = query && !query.empty && keep ? data.graph.groups.find((g) => g.id === keep) : null;
      if (held) {
        const redraw = refreshed || held !== current;
        current = held; at = -1; jumped = false;
        drawList();
        if (redraw) redrawKeepingView(); else paintHits();
        message.hidden = true;
        return;
      }
      current = null; at = -1; drawList(); drawGroup();
      message.textContent = t('Keine Gruppe gefunden.');
      message.hidden = !data.graph.groups.length;
      return;
    }
    message.hidden = true;
    if (next.id !== keep) { selectGroup(next); return; }
    const redraw = refreshed || next !== current;
    current = next;
    placeCursor(keepHit);
    drawList();
    if (redraw) redrawKeepingView(); else paintHits();
  }
  function redrawKeepingView() {
    const was = { ...view }; const keepChosen = chosen;
    drawGroup();
    Object.assign(view, was);
    chosen = keepChosen && nodeEls.has(keepChosen) ? keepChosen : null;
    applyChoice(); applyView();
  }
  function selectGroup(g) {
    current = g;
    placeCursor();
    drawList();
    drawGroup();
    view.auto = true;
    requestAnimationFrame(() => { if (alive) refit(); });
  }

  async function load(first) {
    try {
      const d = await loadLogic(context);
      if (!alive) return;
      if (!d) { message.hidden = true; data = null; current = null; hits = []; at = -1; drawList(); drawGroup(); return; }
      data = d;
      orderCache.clear();
      if (first) current = null;
      reconcile(true);
      if (pendingRestore) { const s = pendingRestore; pendingRestore = null; applyRestore(s); }
      if (pendingReveal) { const r = pendingReveal; pendingReveal = null; applyReveal(r); }
    } catch (e) {
      if (!alive) return;
      console.warn('[Logik]', e);
      message.textContent = e?.message || t('Die Logik konnte nicht gelesen werden.'); message.hidden = false;
    }
  }
  let stale = false;
  const refresh = () => { clearTimeout(refreshTimer); refreshTimer = setTimeout(() => { if (!alive) return; if (host.hidden) { stale = true; return; } stale = false; load(false); }, REFRESH_MS); };
  const showObs = typeof MutationObserver === 'function' ? new MutationObserver(() => { if (alive && !host.hidden && stale) refresh(); }) : null;
  showObs?.observe(host, { attributes: true, attributeFilter: ['hidden'] });
  offChange = context.params.onChange(refresh);
  offKo = context.device?.onComObjectsChange?.(refresh) ?? null;
  offValues = gv?.onChange(refreshValues) ?? null;
  load(true);

  const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(() => { if (view.auto) refit(); }) : null;
  ro?.observe(stage);
  applyView();

  return {
    destroy() {
      alive = false;
      clearTimeout(refreshTimer); clearTimeout(flashTimer); cancelRide(); showObs?.disconnect();
      offChange?.();
      offKo?.();
      ro?.disconnect();
      search.destroy?.();
      hitBar?.destroy();
      splitter.destroy();
      tb.tools.replaceChildren(); tb.search.replaceChildren();
      ctxMenu.destroy();
      offFull?.(); offValues?.(); offNavState?.(); offNavRestore?.(); offNavReveal?.();
      root.remove();
    },
  };
}

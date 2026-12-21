import { el } from '../../shared/ui/dom.js';
import { linkEffect } from '../../shared/ui/drag-effect.js';
import { t } from '../../shared/ui/i18n.js';
import { setTip } from '../../shared/ui/tooltip.js';
import { createTableSelection } from '../../shared/ui/table-select.js';
import { rowMoveKey, clipKey } from '../../shared/ui/keys.js';
import { isSourceDrag } from './testsuite-drop.js';
import { GA_REQUEST_EVENT, setGaRequest } from '../../shared/core/ga-request.js';
import { kindIcon } from './testsuite-text.js';

const STATE_CLASS = { pending: 'is-pending', active: 'is-active', done: 'is-done', failed: 'is-failed' };
const STATES = Object.keys(STATE_CLASS);
const GA_KINDS = new Set(['send', 'check', 'read']);
const SENT_MS = 1500;

export function createTestFlow(host, props = {}) {
  let p = { steps: [], run: null, locked: false, ...props };
  let destroyed = false;
  const ac = new AbortController();
  const flow = el('div', 'test-flow is-inactive', { role: 'listbox', 'aria-multiselectable': 'true', tabindex: '-1' });
  let sig = null;
  let rows = new Map();
  const sent = new Map();
  const stepIds = () => p.steps.map((s) => s.id);

  const sel = createTableSelection(flow, {
    attr: 'data-step', rowSel: '.test-step', multi: true,
    order: stepIds,
    paint: (ids) => {
      for (const { row } of rows.values()) {
        const on = ids.has(row.dataset.step);
        row.classList.toggle('is-selected', on);
        row.classList.toggle('selected', on);
        row.setAttribute('aria-selected', String(on));
      }
    },
    onChange: ({ ids, active, source }) => p.onSelect?.({ ids, active, source }),
    keyHandlers: {
      onDelete: () => { if (p.locked) return false; const ids = inOrder(sel.ids()); if (!ids.length) return false; p.onDelete?.({ ids }); return true; },
      onRename: (tr) => { if (p.locked) return false; p.onRename?.({ id: tr.dataset.step }); return true; },
    },
    onContextMenu: (id, e, tr) => {
      e.preventDefault();
      const at = pointOf(e, tr);
      p.onContextMenu?.({ id, ids: inOrder(sel.ids()), x: at.x, y: at.y, event: e });
    },
  });
  const inOrder = (ids) => { const set = new Set(ids); return stepIds().filter((id) => set.has(id)); };
  function pointOf(e, tr) {
    if ((e.clientX || e.clientY) || !tr) return { x: e.clientX, y: e.clientY };
    const r = tr.getBoundingClientRect();
    return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
  }
  flow.addEventListener('contextmenu', (e) => {
    if (e.target.closest?.('.test-step')) return;
    e.preventDefault();
    p.onContextMenu?.({ id: null, ids: [], x: e.clientX, y: e.clientY, event: e });
  }, { signal: ac.signal });
  flow.addEventListener('click', (e) => { if (e.target === flow && sel.count()) sel.clear(); }, { signal: ac.signal });
  flow.addEventListener('keydown', (e) => {
    const delta = rowMoveKey(e);
    if (!delta || !e.target.closest?.('.test-step') || e.target.closest('.test-step-send')) return;
    e.preventDefault();
    e.stopPropagation();
    const ids = inOrder(sel.ids());
    if (!p.locked && ids.length) p.onMoveBy?.({ ids, delta });
  }, { signal: ac.signal, capture: true });
  flow.addEventListener('keydown', (e) => {
    const action = clipKey(e);
    if (!action || (e.target !== flow && !e.target.closest?.('.test-step'))) return;
    e.preventDefault();
    e.stopPropagation();
    const ids = inOrder(sel.ids());
    if (action === 'paste') { if (!p.locked) p.onPaste?.(); return; }
    if (!ids.length) return;
    if (action === 'copy') p.onCopy?.({ ids });
    else if (!p.locked) p.onCut?.({ ids });
  }, { signal: ac.signal, capture: true });
  flow.addEventListener('focusin', () => flow.classList.remove('is-inactive'), { signal: ac.signal });
  flow.addEventListener('focusout', (e) => { if (!flow.contains(e.relatedTarget)) flow.classList.add('is-inactive'); }, { signal: ac.signal });

  let drag = null;
  let request = null;
  const hasGa = (id) => GA_KINDS.has(p.steps.find((x) => x.id === id)?.kind);
  const marks = () => flow.querySelectorAll('.drop-before, .drop-after');
  const clearDrop = () => { for (const r of marks()) r.classList.remove('drop-before', 'drop-after'); };
  const insertPoint = (y) => {
    const list = [...flow.querySelectorAll('.test-step')];
    const before = list.find((r) => { const b = r.getBoundingClientRect(); return y < b.top + b.height / 2; });
    const row = before ?? list.at(-1) ?? null;
    return { row, target: row ? (before ? { before: row.dataset.step } : { after: row.dataset.step }) : null };
  };
  const markInsert = ({ row, target }) => row?.classList.add(target.before !== undefined ? 'drop-before' : 'drop-after');
  const clearDrag = () => { clearDrop(); for (const r of flow.querySelectorAll('.is-dragging')) r.classList.remove('is-dragging'); };
  let pressedSend = false;
  flow.addEventListener('mousedown', (e) => { pressedSend = !!e.target.closest?.('.test-step-send'); }, { signal: ac.signal, capture: true });
  flow.addEventListener('dragstart', (e) => {
    const row = e.target.closest?.('.test-step');
    if (!row || p.locked || pressedSend) { e.preventDefault(); return; }
    const id = row.dataset.step;
    if (!sel.has(id)) sel.only(id);
    const ids = inOrder(sel.ids());
    drag = { ids, target: null };
    if (e.dataTransfer) {
      e.dataTransfer.effectAllowed = 'all';
      e.dataTransfer.setData('text/plain', ids.join(','));
      request = null;
      if (p.onSetGa && ids.length === 1 && hasGa(ids[0])) {
        request = { token: `${Date.now().toString(36)}${Math.random().toString(36).slice(2)}`, id: ids[0] };
        setGaRequest(e.dataTransfer, { token: request.token, step: ids[0] });
      }
    }
    for (const id of ids) rows.get(id)?.row.classList.add('is-dragging');
  }, { signal: ac.signal });
  flow.addEventListener('dragover', (e) => {
    if (!drag) return;
    e.preventDefault();
    if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
    clearDrop();
    const point = insertPoint(e.clientY);
    drag.target = point.target;
    if (point.row && !drag.ids.includes(point.row.dataset.step)) markInsert(point);
  }, { signal: ac.signal });
  flow.addEventListener('dragleave', (e) => { if (!flow.contains(e.relatedTarget)) clearDrop(); }, { signal: ac.signal });
  flow.addEventListener('drop', (e) => {
    if (!drag) return;
    e.preventDefault();
    const d = drag;
    drag = null;
    clearDrag();
    const refId = d.target?.before ?? d.target?.after;
    if (d.target && !d.ids.includes(refId) && !p.locked) p.onMove?.({ ids: d.ids, target: d.target });
  }, { signal: ac.signal });
  flow.addEventListener('dragend', () => { drag = null; request = null; clearDrag(); }, { signal: ac.signal });
  document.addEventListener(GA_REQUEST_EVENT, (e) => {
    const r = request;
    if (!r || e.detail?.token !== r.token || p.locked || !hasGa(r.id) || !Number.isInteger(e.detail.ga)) return;
    p.onSetGa?.({ id: r.id, ga: e.detail.ga });
  }, { signal: ac.signal });

  let hot = null;
  const clearHot = () => { hot?.classList.remove('is-link-target'); hot = null; };
  const sourceTarget = (e) => {
    if (drag || !p.onDropSources || p.locked || !isSourceDrag(e.dataTransfer) || e.ctrlKey || e.shiftKey || e.metaKey || e.altKey) return null;
    const row = e.target.closest?.('.test-step');
    if (!row) return insertPoint(e.clientY);
    const b = row.getBoundingClientRect();
    const half = { row, target: e.clientY < b.top + b.height / 2 ? { before: row.dataset.step } : { after: row.dataset.step } };
    if (!hasGa(row.dataset.step)) return half;
    const edge = Math.floor(b.height / 4);
    return e.clientY < b.top + edge || e.clientY > b.bottom - edge ? half : { row, on: row.dataset.step };
  };
  flow.addEventListener('dragover', (e) => {
    if (drag) return;
    const hit = sourceTarget(e);
    clearDrop();
    const lit = hit?.on ? hit.row : hit && !hit.row ? flow : null;
    if (hot !== lit) { clearHot(); hot = lit; lit?.classList.add('is-link-target'); }
    if (!hit) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = linkEffect();
    if (!hit.on) markInsert(hit);
  }, { signal: ac.signal });
  const clearSource = () => { if (!drag) { clearHot(); clearDrop(); } };
  flow.addEventListener('dragleave', (e) => { if (!flow.contains(e.relatedTarget)) clearSource(); }, { signal: ac.signal });
  document.addEventListener('dragend', clearSource, { signal: ac.signal });
  flow.addEventListener('drop', (e) => {
    if (drag) return;
    const hit = sourceTarget(e);
    clearSource();
    if (!hit) return;
    e.preventDefault();
    e.stopPropagation();
    p.onDropSources({ ...(hit.on ? { on: hit.on } : { target: hit.target }), dataTransfer: e.dataTransfer, x: e.clientX, y: e.clientY });
  }, { signal: ac.signal });

  const titleOf = (s) => s.name || p.nameOf?.(s) || '';
  const subOf = (s) => (s.name ? p.nameOf?.(s) ?? '' : '');
  const signature = () => JSON.stringify(p.steps.map((s) => [s.id, s.kind, titleOf(s), subOf(s)]));
  const runOf = () => new Map((p.run ?? []).map((r) => [r.id, r]));

  const iconClass = (s, state) => `mdi mdi-${state === 'active' ? 'loading mdi-spin' : kindIcon(s.kind)}`;
  function buildRow(s) {
    const icon = el('span', iconClass(s, null), { 'aria-hidden': 'true' });
    const node = el('span', 'test-step-node', {}, icon);
    const title = el('span', 'test-step-title', { text: titleOf(s) });
    const sub = subOf(s);
    const card = el('div', 'test-step-card', {}, title, sub ? el('span', 'test-step-sub', { text: sub }) : null);
    const row = el('div', 'test-step', { role: 'option', 'aria-selected': 'false', 'data-step': s.id, tabindex: '-1' }, node, card);
    return { row, node, icon, card, susp: null, send: null, result: null, value: null, key: '' };
  }

  function applySend(s, r) {
    const show = s.kind === 'send' && !!p.onSend;
    r.card.classList.toggle('has-send', show);
    if (!show) { r.send?.remove(); r.send = null; return; }
    if (!r.send) {
      r.send = el('button', 'tool-btn row-action test-step-send', { type: 'button', 'aria-label': t('Senden') }, el('span', 'mdi mdi-play', { 'aria-hidden': 'true' }));
      setTip(r.send, () => t('Senden'), { label: t('Senden'), at: 'element' });
      r.send.addEventListener('click', () => sendOne(s.id));
      r.card.insertBefore(r.send, r.result);
    }
    const state = sent.get(s.id)?.state;
    const cls = `mdi mdi-${state === 'busy' ? 'loading mdi-spin' : state === 'ok' ? 'check' : 'play'}`;
    if (r.send.firstChild.className !== cls) r.send.firstChild.className = cls;
    r.send.classList.toggle('is-sent', state === 'ok');
    r.send.setAttribute('aria-disabled', String(state === 'busy' || !!p.sendBlocked || p.sendable?.(s) === false));
    if (state === 'busy') r.send.setAttribute('aria-busy', 'true'); else r.send.removeAttribute('aria-busy');
  }
  const paintSend = (id) => { const s = p.steps.find((x) => x.id === id); const r = rows.get(id); if (s && r) applySend(s, r); };
  async function sendOne(id) {
    if (rows.get(id)?.send?.getAttribute('aria-disabled') !== 'false') return;
    clearTimeout(sent.get(id)?.timer);
    sent.set(id, { state: 'busy' });
    paintSend(id);
    let ok = false;
    try { ok = await p.onSend?.({ id }); } finally {
      if (!destroyed) {
        if (ok) sent.set(id, { state: 'ok', timer: setTimeout(() => { sent.delete(id); paintSend(id); }, SENT_MS) }); else sent.delete(id);
        paintSend(id);
      }
    }
  }

  function applyState() {
    const run = runOf();
    p.steps.forEach((s, i) => {
      const r = rows.get(s.id);
      if (!r) return;
      const st = run.get(s.id);
      const state = STATES.includes(st?.state) ? st.state : null;
      const after = p.steps.slice(i + 1).find((x) => x.suspended !== true);
      const next = run.get(after?.id)?.state;
      for (const name of STATES) r.row.classList.toggle(STATE_CLASS[name], state === name);
      r.row.classList.toggle('is-link-done', next === 'done' || next === 'failed');
      r.row.classList.toggle('is-no-line', i < p.steps.length - 1 && (!after || !p.steps.slice(0, i + 1).some((x) => x.suspended !== true)));
      const off = s.suspended === true;
      r.row.classList.toggle('is-suspended', off);
      if (off) r.row.setAttribute('aria-description', t('suspendiert')); else r.row.removeAttribute('aria-description');
      if (off && !r.susp) { r.susp = el('span', 'test-step-susp', { 'aria-hidden': 'true' }, el('span', 'mdi mdi-minus-circle')); r.card.prepend(r.susp); }
      else if (!off && r.susp) { r.susp.remove(); r.susp = null; }
      const cls = iconClass(s, state);
      if (r.icon.className !== cls) {
        const icon = el('span', cls, { 'aria-hidden': 'true' });
        r.icon.replaceWith(icon);
        r.icon = icon;
      }
      applySend(s, r);
      const reason = state === 'failed' ? p.reasonOf?.(s, st.reason) ?? '' : '';
      const info = state === 'done' || state === 'failed' ? p.infoOf?.(s, st) ?? '' : '';
      const tip = [reason, info].filter(Boolean).join('\n');
      const key = `${state}|${tip}`;
      if (r.key !== key) {
        r.key = key;
        r.result?.remove();
        r.result = null;
        if (state === 'done') r.result = el('span', 'test-step-result mdi mdi-check-circle', { role: 'img', 'aria-label': t('Verarbeitet'), ...(tip && { tabindex: '0' }) });
        else if (state === 'failed') r.result = el('span', 'test-step-result mdi mdi-alert-circle', { role: 'img', tabindex: '0', 'aria-label': tip || t('Fehlgeschlagen') });
        if (r.result && tip) setTip(r.result, () => tip, { label: tip, at: 'element' });
        if (r.result) r.card.append(r.result);
      }
      const text = state && st.value && s.kind === 'read' ? p.valueOf?.(s, st.value) ?? '' : '';
      if (!text) { r.value?.remove(); r.value = null; }
      else {
        if (!r.value) { r.value = el('span', 'test-step-sub test-step-value'); r.card.append(r.value); }
        if (r.value.textContent !== text) r.value.textContent = text;
      }
      const draggable = !p.locked;
      if (r.row.getAttribute('draggable') !== String(draggable)) r.row.setAttribute('draggable', String(draggable));
    });
  }

  function render() {
    const now = signature();
    if (now !== sig) {
      sig = now;
      rows = new Map(p.steps.map((s) => [s.id, buildRow(s)]));
      flow.replaceChildren(...[...rows.values()].map((r) => r.row));
    }
    flow.setAttribute('aria-label', p.ariaLabel ?? t('Ablauf'));
    flow.setAttribute('aria-busy', String(!!p.run?.some((x) => x.state === 'pending' || x.state === 'active')));
    applyState();
    sel.prune(stepIds());
    sel.sync();
  }

  render();
  host?.append(flow);

  return {
    element: flow,
    update(next = {}) {
      if (destroyed) return;
      p = { ...p, ...next };
      render();
    },
    ids: () => inOrder(sel.ids()),
    active: () => sel.active(),
    select(ids) {
      const list = inOrder(ids);
      sel.set({ ids: list, active: list.at(-1) ?? null, anchor: list[0] ?? null, base: [] });
    },
    clearSelection: () => sel.clear(),
    focus() {
      const id = sel.active() ?? stepIds()[0];
      (id !== undefined && rows.get(id)?.row ? rows.get(id).row : flow).focus({ preventScroll: true });
    },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      ac.abort();
      for (const { timer } of sent.values()) clearTimeout(timer);
      sent.clear();
      sel.destroy();
      flow.remove();
      rows.clear();
    },
  };
}

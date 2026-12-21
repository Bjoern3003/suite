import { el } from './dom.js';
import { t } from './i18n.js';
import { luminance } from './color-picker.js';

const EDGE = 8;
const GAP = 1;
const MAX_ROWS = 12;
const ROW_H = 20;
const SEQ = { n: 0 };
const DARK_MARK_MAX = 0.25;
const EDGE_MIN = 0.8;

export function createUiMultiSelect(host, props = {}) {
  let p = { ...props };
  let opts = [];
  let chosen = new Set();
  let pop = null;
  let alive = true;

  const field = el('div');
  for (const c of ['ui-sel', 'ui-multisel', ...String(p.cls ?? '').split(/\s+/)]) if (c) field.classList.add(c);
  for (const [k, v] of Object.entries(p.attrs ?? {})) if (v !== undefined && v !== null && v !== false) field.setAttribute(k, v === true ? '' : v);
  field.setAttribute('role', 'combobox');
  field.setAttribute('aria-haspopup', 'listbox');
  field.setAttribute('aria-expanded', 'false');
  field.tabIndex = 0;
  const text = el('span', 'ui-sel-text');
  const sizer = el('span', 'ui-sel-sizer', { 'aria-hidden': 'true' });
  field.replaceChildren(el('span', 'ui-sel-body', {}, text, sizer));

  const values = () => opts.filter((o) => chosen.has(o.value)).map((o) => o.value);
  const summary = () => {
    const picked = opts.filter((o) => chosen.has(o.value));
    if (p.summary) return p.summary(picked.map((o) => o.value), opts);
    if (!picked.length) return p.placeholder ?? '';
    return picked.length === 1 ? picked[0].label : t('{n} gewählt', { n: String(picked.length) });
  };
  function refresh() {
    text.textContent = summary();
    let longest = text.textContent;
    for (const o of opts) if (o.label.length > longest.length) longest = o.label;
    sizer.textContent = longest;
    field.classList.toggle('is-placeholder', !chosen.size && !!p.placeholder && !p.summary);
  }

  function setOptions(list) {
    opts = (list ?? []).map((o) => ({ value: String(o?.value ?? ''), label: String(o?.label ?? o?.value ?? ''), title: o?.title ? String(o.title) : '', color: o?.color ? String(o.color) : '', divider: !!o?.divider, dividerAfter: !!o?.dividerAfter }));
    chosen = new Set(values());
    refresh();
    if (pop) { renderList(pop.act); place(); }
  }
  function setValues(list) {
    const want = new Set((list ?? []).map(String));
    chosen = new Set(opts.filter((o) => want.has(o.value)).map((o) => o.value));
    refresh();
    if (pop) renderList(pop.act);
  }
  setOptions(p.options ?? []);
  if (p.values) setValues(p.values);
  host?.append(field);

  function emit() {
    field.dispatchEvent(new Event('input', { bubbles: true }));
    field.dispatchEvent(new Event('change', { bubbles: true }));
    p.onChange?.(values());
  }
  function setChosen(i, on) {
    const o = opts[i];
    if (!o || chosen.has(o.value) === on) return;
    if (on) chosen.add(o.value); else chosen.delete(o.value);
    refresh();
    renderList(i);
    emit();
  }
  const toggle = (i) => { if (opts[i]) setChosen(i, !chosen.has(opts[i].value)); };

  field.addEventListener('click', () => { if (pop) close(true); else open(); });
  field.addEventListener('keydown', (e) => {
    if (e.defaultPrevented) return;
    if (pop) { onKey(e); return; }
    if (e.key === 'Enter' || e.key === ' ' || e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'F4') { e.preventDefault(); e.stopImmediatePropagation(); open(); }
  });
  field.addEventListener('blur', (e) => { if (pop && !pop.box.contains(e.relatedTarget)) close(false); });

  function open() {
    if (!alive || pop || !field.isConnected || !opts.length) return;
    const id = `uim${++SEQ.n}`;
    const ac = new AbortController();
    const label = field.getAttribute('aria-label') || undefined;
    const list = el('div', 'ui-sel-list', { id: `${id}-list`, role: 'listbox', 'aria-multiselectable': 'true', 'aria-label': label });
    const box = el('div', 'ui-sel-pop ui-multisel-pop', { id: `${id}-pop` }, list);
    pop = { box, list, id, rows: [], act: -1, ac, frame: 0, rect: '' };
    (field.closest('dialog[open]') ?? field.ownerDocument.body).append(box);
    box.addEventListener('mousedown', (e) => e.preventDefault());
    box.addEventListener('focusin', () => field.focus({ preventScroll: true }));
    list.addEventListener('pointermove', (e) => { const row = e.target.closest?.('.ui-sel-item'); if (row) setActive(Number(row.dataset.i), false); });
    list.addEventListener('input', (e) => e.stopPropagation());
    list.addEventListener('change', (e) => { e.stopPropagation(); const row = e.target.closest?.('.ui-sel-item'); if (row) setChosen(Number(row.dataset.i), !!e.target.checked); });
    renderList(0);
    field.setAttribute('aria-expanded', 'true');
    field.setAttribute('aria-controls', list.id);
    field.classList.add('is-open');
    place();
    const o = { signal: ac.signal, capture: true };
    document.addEventListener('pointerdown', (e) => { if (!box.contains(e.target) && !field.contains(e.target)) close(true); }, o);
    window.addEventListener('blur', () => close(false), { signal: ac.signal });
    window.addEventListener('resize', place, { signal: ac.signal });
    document.addEventListener('scroll', (e) => { if (!box.contains(e.target)) place(); }, o);
    const follow = () => {
      if (!pop || pop.box !== box) return;
      if (!field.isConnected) { close(false); return; }
      place();
      pop.frame = globalThis.requestAnimationFrame?.(follow) ?? 0;
    };
    pop.frame = globalThis.requestAnimationFrame?.(follow) ?? 0;
    p.onOpen?.();
  }

  function close(refocus = false) {
    if (!pop) return;
    const { box, ac, frame } = pop;
    pop = null;
    ac.abort();
    if (frame) globalThis.cancelAnimationFrame?.(frame);
    box.remove();
    field.setAttribute('aria-expanded', 'false');
    field.removeAttribute('aria-controls');
    field.removeAttribute('aria-activedescendant');
    field.classList.remove('is-open');
    if (refocus && field.isConnected) field.focus({ preventScroll: true });
  }

  function boxOf(o, on) {
    const b = el('input', 'project-check', { type: 'checkbox', tabindex: '-1', 'aria-hidden': 'true', ...(on && { checked: '' }) });
    if (o.color) {
      const lum = luminance(o.color);
      b.style.setProperty('--check-bg', o.color);
      b.style.setProperty('--check-mark', lum <= DARK_MARK_MAX ? 'var(--color-surface)' : 'var(--color-text)');
      if (lum > EDGE_MIN) b.style.setProperty('--check-edge', 'var(--color-tag-light-edge)');
    }
    return b;
  }

  function renderList(keep) {
    const { list, id } = pop;
    const rows = [];
    const nodes = [];
    opts.forEach((o, i) => {
      if (o.divider) nodes.push(el('div', 'ui-sel-sep', { role: 'separator' }));
      const on = chosen.has(o.value);
      const row = el('label', 'ui-sel-item ui-multisel-item', { id: `${id}-o${i}`, role: 'option', 'data-i': String(i), 'aria-selected': String(on) }, boxOf(o, on), el('span', 'ui-sel-label', { text: o.label }));
      if (o.title || o.label.length > 40) row.title = o.title || o.label;
      rows[i] = row;
      nodes.push(row);
      if (o.dividerAfter) nodes.push(el('div', 'ui-sel-sep', { role: 'separator' }));
    });
    list.replaceChildren(...nodes);
    pop.rows = rows;
    pop.act = -1;
    setActive(keep !== undefined && rows[keep] ? keep : 0, false);
  }

  function setActive(i, scroll = true) {
    if (!pop) return;
    pop.rows[pop.act]?.classList.remove('is-active');
    pop.act = i >= 0 && pop.rows[i] ? i : -1;
    const row = pop.rows[pop.act];
    row?.classList.add('is-active');
    if (row) field.setAttribute('aria-activedescendant', row.id); else field.removeAttribute('aria-activedescendant');
    if (row && scroll) row.scrollIntoView?.({ block: 'nearest' });
  }

  function place() {
    if (!pop) return;
    const { box, list } = pop;
    const r = field.getBoundingClientRect();
    const sig = `${r.left}|${r.top}|${r.width}|${r.height}|${innerWidth}|${innerHeight}|${opts.length}`;
    if (sig === pop.rect) return;
    pop.rect = sig;
    box.style.minWidth = `${Math.ceil(r.width)}px`;
    list.style.maxHeight = '';
    const rowH = list.querySelector('.ui-sel-item')?.offsetHeight || ROW_H;
    const cap = MAX_ROWS * rowH;
    list.style.maxHeight = `${cap}px`;
    const full = box.getBoundingClientRect().height;
    const chrome = full - list.getBoundingClientRect().height;
    const below = innerHeight - r.bottom - EDGE;
    const above = r.top - EDGE;
    const down = full <= below || below >= above;
    const room = (down ? below : above) - GAP;
    if (full > room) list.style.maxHeight = `${Math.max(rowH * 3, Math.min(cap, room - chrome))}px`;
    const b = box.getBoundingClientRect();
    box.style.left = `${Math.round(Math.max(EDGE, Math.min(r.left, innerWidth - b.width - EDGE)))}px`;
    box.style.top = `${Math.round(down ? r.bottom + GAP : Math.max(EDGE, r.top - b.height - GAP))}px`;
  }

  function onKey(e) {
    const k = e.key;
    const stop = () => { e.preventDefault(); e.stopImmediatePropagation(); };
    const last = opts.length - 1;
    if (k === 'Escape') { stop(); close(true); return; }
    if (k === 'Tab') { close(false); return; }
    if (k === 'ArrowDown' && e.altKey) { stop(); close(true); return; }
    if (k === 'ArrowDown') { stop(); setActive(Math.min(pop.act + 1, last)); return; }
    if (k === 'ArrowUp') { stop(); setActive(Math.max(pop.act - 1, 0)); return; }
    if (k === 'Home') { stop(); setActive(0); return; }
    if (k === 'End') { stop(); setActive(last); return; }
    if (k === ' ' || k === 'Enter') { stop(); if (pop.act >= 0) toggle(pop.act); }
  }

  const api = {
    element: field,
    open, close: () => close(false), isOpen: () => !!pop,
    setOptions, setValues, values,
    update(next = {}) {
      p = { ...p, ...next };
      if ('options' in next) setOptions(next.options);
      if ('values' in next) setValues(next.values);
      if ('placeholder' in next || 'summary' in next) refresh();
    },
    destroy() { if (!alive) return; close(false); alive = false; },
  };
  return api;
}

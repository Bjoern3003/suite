import { t } from './i18n.js';

export const TOOLBAR_FIT_HYSTERESIS = 8;
const ICONS = 'is-icons';
const ALL = 'is-fit-icons';
const FIELDS = 'is-fit-fields';
const WRAP = 'is-fit-wrap';
const NOLABEL = 'is-fit-nolabel';
const CONN = 'is-fit-conn';
const SEARCH = 'is-fit-search';
const SHORT = 'is-fit-short';
const NAV = '.nav-text';
const NOCHEV = 'is-fit-nochev';
const COMPACT = 'is-fit-compact';
const MEASURE = 'is-fit-measure';
const num = (v) => { const n = parseFloat(v); return Number.isFinite(n) ? n : 0; };

export const fitLast = (b) => b.dataset.fitLast !== undefined;
export const fitPrio = (b) => { const n = Number(b.dataset.fitPrio); return b.dataset.fitPrio != null && Number.isFinite(n) ? n : 0; };

const MARGIN_MAX = 32;
function margin(k, kcs, side) {
  const v = num(side === 'left' ? kcs.marginLeft : kcs.marginRight);
  const typed = k.computedStyleMap?.().get(`margin-${side}`);
  if (typed) return String(typed) === 'auto' ? 0 : v;
  return Math.abs(v) > MARGIN_MAX ? 0 : v;
}

export function measureRow(row) {
  const cs = getComputedStyle(row);
  const gap = num(cs.columnGap);
  let sum = num(cs.paddingLeft) + num(cs.paddingRight) + num(cs.borderLeftWidth) + num(cs.borderRightWidth);
  let n = 0;
  const searchRow = !!row.querySelector(':scope > .search-box');
  for (const k of row.children) {
    if (k.hidden) continue;
    const kcs = getComputedStyle(k);
    if (kcs.display === 'none' || kcs.position === 'absolute' || kcs.position === 'fixed') continue;
    n++;
    sum += margin(k, kcs, 'left') + margin(k, kcs, 'right');
    if (k.classList.contains('spacer')) continue;
    if (row.classList.contains(SHORT) && k.matches(NAV)) { sum += num(kcs.paddingLeft) + num(kcs.paddingRight) + num(kcs.borderLeftWidth) + num(kcs.borderRightWidth); continue; }
    if (searchRow && !row.classList.contains(ALL) && !row.classList.contains(FIELDS) && (k.classList.contains('search-box') || (num(kcs.flexShrink) > 0 && kcs.minWidth.endsWith('px') && !k.classList.contains('tool-btn')))) {
      const keep = k.style.flexShrink;
      k.style.flexShrink = '0';
      const nominal = Math.ceil(k.getBoundingClientRect().width);
      k.style.flexShrink = keep;
      if (nominal > 0) { sum += nominal; continue; }
    }
    const shrinks = num(kcs.flexShrink) > 0 && kcs.minWidth.endsWith('px') && !k.classList.contains('tool-btn');
    const own = Math.max(k.getBoundingClientRect().width, k.scrollWidth + num(kcs.borderLeftWidth) + num(kcs.borderRightWidth));
    sum += shrinks ? num(kcs.minWidth) : Math.ceil(own);
  }
  return Math.ceil(sum + gap * Math.max(0, n - 1));
}

function nameOf(textEl) {
  const kids = [...textEl.children];
  if (!kids.length) return textEl.textContent.trim();
  const shown = kids.find((k) => { const s = getComputedStyle(k); return s.display !== 'none' && s.visibility !== 'hidden'; });
  return (shown ?? kids[0]).textContent.trim();
}

export function createToolbarFit(host, { grow = null, room = null, watch = [], wrap = false, keepMin = false, hysteresis = TOOLBAR_FIT_HYSTERESIS, after = null, measure = measureRow } = {}) {
  let destroyed = false;
  let stage = 0;
  let items = [];
  let levels = [];
  let lastBtn = false;
  let boxes = [];
  let hasConn = false;
  let hasLabel = false;
  let hasChev = false;
  let hasNav = false;
  let plan = [{}];
  let needs = null;
  let raf = 0;
  const meta = new WeakMap();
  const pinned = new Set();
  const grows = (Array.isArray(grow) ? grow : [grow]).filter(Boolean);
  const measured = !after || !!room || grows.length > 0;
  const ac = new AbortController();

  const hiddenIn = (b) => { for (let n = b; n && n !== host; n = n.parentElement) if (n.hidden) return true; return false; };
  const collect = () => {
    items = [...host.querySelectorAll('.tool-btn')].filter((b) => !b.classList.contains('icon-only') && b.querySelector(':scope > .tool-btn-text'));
    const shown = items.filter((b) => !hiddenIn(b));
    levels = [...new Set(shown.filter((b) => !fitLast(b)).map(fitPrio))].sort((a, b) => a - b);
    lastBtn = shown.some(fitLast);
    boxes = [...host.querySelectorAll(':scope > .search-box')].filter((b) => !hiddenIn(b));
    hasConn = [...host.querySelectorAll('[data-fit-conn]')].some((c) => !hiddenIn(c));
    hasLabel = [...host.querySelectorAll('.diag-field-label')].some((c) => !hiddenIn(c));
    hasChev = shown.some((b) => b.querySelector(':scope > .mdi-chevron-down'));
    hasNav = [...host.querySelectorAll(':scope > .nav-text')].some((c) => !hiddenIn(c));
    plan = buildPlan();
  };
  function buildPlan() {
    const L = levels.length;
    const out = [];
    for (let k = 0; k < L; k++) out.push({ cut: levels[k] });
    if (L === 0) out.push({});
    if (L > 0) out.push({ all: true, fin: !lastBtn });
    if (lastBtn) out.push({ all: L > 0, fields: true }, { all: L > 0, fields: true, last: true, fin: true });
    else if (L === 0 && (hasConn || hasLabel || boxes.length)) out.push({ fields: true });
    if (hasNav) out.push({ ...out.at(-1), short: true });
    if (hasLabel) out.push({ ...out.at(-1), label: true });
    if (hasConn) out.push({ ...out.at(-1), conn: true });
    if (boxes.length) out.push({ ...out.at(-1), search: true });
    if (hasChev && out.length > 1) out.push({ ...out.at(-1), nochev: true });
    if (wrap && measured && !after && !keepMin) out.push({ ...out.at(-1), wrap: true });
    return out;
  }
  const last = () => plan.length - 1;
  function setStage(s) {
    const d = plan[Math.min(s, last())] ?? {};
    for (const b of items) {
      const icon = fitLast(b) ? !!d.last : !!d.all || (d.cut !== undefined && fitPrio(b) < d.cut);
      if (!icon && b.classList.contains(ICONS)) b.style.width = '';
      b.classList.toggle(ICONS, icon);
    }
    host.classList.toggle(ALL, !!d.fin);
    host.classList.toggle(FIELDS, !!d.fields);
    host.classList.toggle(SHORT, !!d.short);
    host.classList.toggle(NOLABEL, !!d.label);
    host.classList.toggle(CONN, !!d.conn);
    host.classList.toggle(SEARCH, !!d.search);
    host.classList.toggle(NOCHEV, !!d.nochev);
    host.classList.toggle(WRAP, !!d.wrap);
    for (const b of boxes) b.classList.toggle(COMPACT, !!d.search);
  }
  const unpin = (b) => { b.style.minWidth = ''; b.style.width = ''; };
  function pin() {
    for (const b of pinned) unpin(b);
    pinned.clear();
    const shown = items.filter((b) => !hiddenIn(b));
    for (const b of items) if (b.classList.contains(ICONS)) unpin(b);
    const widths = shown.map((b) => b.getBoundingClientRect().width);
    shown.forEach((b, i) => {
      if (!widths[i]) return;
      if (b.classList.contains(ICONS)) b.style.width = `${Math.ceil(widths[i])}px`; else b.style.minWidth = `${Math.ceil(widths[i])}px`;
      pinned.add(b);
    });
  }

  function titles() {
    for (const b of items) {
      if (b.dataset.tooltipTitle !== undefined) continue;
      const text = b.querySelector(':scope > .tool-btn-text');
      let m = meta.get(b);
      if (!m) { m = { hint: b.getAttribute('title') ?? '', set: null, aria: null }; meta.set(b, m); }
      const now = b.getAttribute('title') ?? '';
      if (m.set !== null && now !== m.set) m.hint = now;
      const name = text ? nameOf(text) : '';
      const icon = b.classList.contains(ICONS);
      const label = b.getAttribute('aria-label');
      if (m.aria !== null && label !== m.aria) m.aria = null;
      const own = label !== null && m.aria === null;
      let title = m.hint;
      if (icon && name) title = m.hint && !m.hint.includes(name) ? `${name} – ${m.hint}` : (m.hint || name);
      if (title) b.setAttribute('title', title); else b.removeAttribute('title');
      m.set = title;
      if (!own) {
        if (icon && name) { b.setAttribute('aria-label', name); m.aria = name; } else if (m.aria !== null) { b.removeAttribute('aria-label'); m.aria = null; }
      }
    }
  }

  function connLabels() {
    for (const c of host.querySelectorAll('[data-fit-conn] .conn-sel')) {
      const text = c.querySelector('.ui-sel-text')?.textContent.trim() ?? '';
      const compact = host.classList.contains(CONN) && text;
      if (compact && c.dataset.fitAria === undefined) c.dataset.fitAria = c.getAttribute('aria-label') ?? '';
      if (compact) { const base = c.dataset.fitAria; c.setAttribute('aria-label', base ? t('{label}: {name}', { label: base, name: text }) : text); } else if (c.dataset.fitAria !== undefined) {
        if (c.dataset.fitAria) c.setAttribute('aria-label', c.dataset.fitAria); else c.removeAttribute('aria-label');
        delete c.dataset.fitAria;
      }
    }
  }

  function measureAll() {
    collect();
    const keep = Math.min(stage, last());
    needs = [];
    if (measured || keepMin) {
      for (const b of items) unpin(b);
      pinned.clear();
      if (keepMin) host.style.minWidth = '';
      for (const b of boxes) b.classList.add(MEASURE);
      const wraps = !!plan[last()].wrap;
      for (let s = 0; s <= last() - (wraps ? 1 : 0); s++) { setStage(s); pin(); needs.push(Math.ceil(measure(host))); }
      if (wraps) needs.push(0);
      for (const b of boxes) b.classList.remove(MEASURE);
      if (keepMin) host.style.minWidth = `${needs[last()]}px`;
    }
    stage = keep;
    setStage(stage);
  }

  const inner = () => { const cs = getComputedStyle(host); return (room ? room() : host.clientWidth) - num(cs.paddingLeft) - num(cs.paddingRight); };
  const space = () => (room ? room() : host.clientWidth + grows.reduce((w, g) => w + g.clientWidth, 0));

  let parentSeen = false;
  const later = { measure: false };
  function update() {
    if (raf) { globalThis.cancelAnimationFrame?.(raf); raf = 0; }
    if (destroyed || !host.isConnected || !host.getClientRects().length) return false;
    if (inner() <= 0) return false;
    if (!parentSeen && host.parentElement) { parentSeen = true; ro?.observe(host.parentElement); }
    if (mo && relevant(mo.takeRecords())) needs = null;
    if (later.measure) { later.measure = false; needs = null; }
    if (!needs) measureAll();
    let to = 0;
    if (measured) {
      const avail = space();
      let target = last();
      for (let s = 0; s < last(); s++) if (needs[s] <= avail) { target = s; break; }
      to = target;
      if (target < stage) { to = stage; for (let s = 0; s < stage; s++) if (needs[s] + hysteresis <= avail) { to = s; break; } }
    }
    setStage(to);
    if (after) while (after() === true && to < last()) setStage(++to);
    stage = to;
    pin();
    titles();
    connLabels();
    mo?.takeRecords();
    return true;
  }

  function remeasure() {
    if (destroyed) return;
    needs = null;
    update();
  }
  const soon = (fn) => {
    if (destroyed) return;
    if (typeof requestAnimationFrame !== 'function') { fn(); return; }
    if (raf) cancelAnimationFrame(raf);
    raf = requestAnimationFrame(() => { raf = 0; fn(); });
  };
  const flush = () => { if (later.measure) { later.measure = false; remeasure(); } else update(); };

  const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(() => {
    if (destroyed) return;
    if (!needs || !measured || space() < needs[stage] || after) update(); else soon(flush);
  }) : null;
  ro?.observe(host);
  for (const g of [...grows, ...watch]) ro?.observe(g);
  if (host.parentElement) { parentSeen = true; ro?.observe(host.parentElement); }
  const inButton = (n) => { const e = n?.nodeType === 1 ? n : n?.parentElement; return !!e && (e === host || e.parentElement === host || !!e.closest?.('.tool-btn, [data-fit-watch]')); };
  const relevant = (records) => records.some((r) => !(r.type === 'attributes' && r.attributeName === 'title') && inButton(r.target));
  const titleOnly = (records) => records.some((r) => r.type === 'attributes' && r.attributeName === 'title');
  const mo = typeof MutationObserver === 'function' ? new MutationObserver((records) => {
    if (destroyed) return;
    if (hasConn && records.some((r) => (r.target.nodeType === 1 ? r.target : r.target.parentElement)?.closest?.('[data-fit-conn]'))) { connLabels(); mo.takeRecords(); }
    if (relevant(records)) { later.measure = true; soon(flush); } else if (titleOnly(records)) { titles(); mo.takeRecords(); }
  }) : null;
  mo?.observe(host, { childList: true, characterData: true, subtree: true, attributes: true, attributeFilter: ['hidden', 'title'] });
  const onFonts = () => { later.measure = true; soon(flush); };
  document.fonts?.ready?.then(() => { if (!destroyed) onFonts(); }).catch(() => {});
  document.fonts?.addEventListener?.('loadingdone', onFonts, { signal: ac.signal });
  update();

  return {
    update, remeasure,
    stage: () => stage,
    stages: () => last() + 1,
    destroy() {
      if (destroyed) return;
      destroyed = true;
      if (raf) { globalThis.cancelAnimationFrame?.(raf); raf = 0; }
      ro?.disconnect();
      mo?.disconnect();
      ac.abort();
      for (const b of pinned) unpin(b);
      pinned.clear();
      if (keepMin) host.style.minWidth = '';
      for (const b of items) {
        b.classList.remove(ICONS);
        const m = meta.get(b);
        if (!m) continue;
        if (m.hint) b.setAttribute('title', m.hint); else b.removeAttribute('title');
        if (m.aria !== null && b.getAttribute('aria-label') === m.aria) b.removeAttribute('aria-label');
      }
      host.classList.remove(ALL, FIELDS, SHORT, NOLABEL, CONN, SEARCH, NOCHEV, WRAP);
      connLabels();
      for (const b of boxes) b.classList.remove(COMPACT, MEASURE);
    },
  };
}

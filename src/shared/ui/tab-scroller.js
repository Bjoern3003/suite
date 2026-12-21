import { el } from './dom.js';
import { t } from './i18n.js';
import { createTabReorder } from './tab-reorder.js';

const EPS = 0.5;
const LINE_PX = 40;
const GAP_PX = 6;

export function createTabScroller(host, { onMove = null } = {}) {
  const ac = new AbortController();
  const { signal } = ac;
  const strip = el('div', 'shell-tabs-strip', { 'data-no-overlay-scrollbar': '' });
  const prev = el('button', 'shell-tabs-scroll-btn is-prev', { type: 'button' }, el('span', 'mdi mdi-chevron-left', { 'aria-hidden': 'true' }));
  const next = el('button', 'shell-tabs-scroll-btn is-next', { type: 'button' }, el('span', 'mdi mdi-chevron-right', { 'aria-hidden': 'true' }));
  const box = el('div', 'shell-tabs-scroll', { hidden: true }, prev, next);
  let fixedL = [];
  let fixedR = [];
  const fixedAll = () => [...fixedL, ...fixedR];
  const origTitle = new WeakMap();
  const origAria = new WeakMap();
  let stage = 0;
  const labels = () => {
    for (const [b, text] of [[prev, t('Reiter nach links blättern')], [next, t('Reiter nach rechts blättern')]]) {
      b.title = text;
      b.setAttribute('aria-label', text);
    }
  };
  labels();
  host.replaceChildren(strip, box);

  let follow = true;
  let destroyed = false;
  let shown = null;

  const span = (tab) => {
    const s = strip.getBoundingClientRect();
    const r = tab.getBoundingClientRect();
    const left = r.left - s.left + strip.scrollLeft;
    return { left, right: left + r.width };
  };
  const tabs = () => [...strip.children];
  const maxScroll = () => Math.max(0, strip.scrollWidth - strip.clientWidth);

  const sumW = (list) => list.reduce((sum, c) => sum + c.getBoundingClientRect().width, 0);
  function setStage(n) {
    stage = n;
    host.classList.toggle('is-icons-right', n >= 1);
    host.classList.toggle('is-icons-left', n >= 2);
  }
  function paintNames() {
    for (const [list, from] of [[fixedL, 2], [fixedR, 1]]) {
      for (const c of list) {
        const orig = origTitle.get(c) ?? '';
        if (stage >= from) {
          const name = c.querySelector('.shell-tab-title')?.textContent || orig;
          c.setAttribute('aria-label', name);
          c.title = !orig ? name : (orig === name || orig.startsWith(name)) ? orig : `${name} – ${orig}`;
        } else {
          const aria = origAria.get(c) ?? null;
          if (aria === null) c.removeAttribute('aria-label'); else c.setAttribute('aria-label', aria);
          c.title = orig;
        }
      }
    }
  }

  function update(x = strip.scrollLeft) {
    if (destroyed) return;
    box.hidden = true;
    strip.style.width = '';
    const kids = tabs();
    strip.hidden = kids.length === 0;
    const avail = host.getBoundingClientRect().width;
    const sw = kids.length ? sumW(kids) + GAP_PX * (kids.length - 1) : 0;
    const need = (n) => {
      setStage(n);
      const items = fixedL.length + (kids.length ? 1 : 0) + fixedR.length;
      return sumW(fixedL) + sw + sumW(fixedR) + GAP_PX * Math.max(0, items - 1) + (fixedR.length ? GAP_PX : 0);
    };
    let n = 0;
    let over = false;
    if (kids.length + fixedL.length + fixedR.length > 0 && avail > 0) {
      for (; n < 2; n++) if (need(n) <= avail + EPS) break;
      over = kids.length > 0 && n === 2 && need(2) > avail + EPS;
    }
    setStage(n);
    paintNames();
    box.hidden = !over;
    host.classList.toggle('is-overflow', over);
    box.style.marginRight = over && !fixedR.length ? `${GAP_PX}px` : '';
    if (over) {
      const boxW = box.getBoundingClientRect().width + (parseFloat(getComputedStyle(box).marginLeft) || 0);
      const items = fixedL.length + 2 + fixedR.length;
      const room = avail - sumW(fixedL) - sumW(fixedR) - boxW - GAP_PX * (items - 1) - GAP_PX;
      const x0 = strip.getBoundingClientRect().left;
      strip.style.width = `${Math.max(0, Math.floor(x0 + room) - x0)}px`;
    }
    strip.scrollLeft = over ? x : 0;
    sync();
  }

  function sync() {
    const over = !box.hidden;
    prev.disabled = !over || strip.scrollLeft <= EPS;
    next.disabled = !over || strip.scrollLeft >= maxScroll() - 1;
  }

  function reveal(tab = strip.querySelector('.active')) {
    if (!tab || box.hidden || tab.parentElement !== strip) return;
    const { left, right } = span(tab);
    const w = strip.clientWidth;
    if (left < strip.scrollLeft - EPS) strip.scrollLeft = left;
    else if (right > strip.scrollLeft + w + EPS) strip.scrollLeft = Math.ceil(right - w);
    sync();
  }

  function scroll(dir) {
    if (box.hidden) return;
    follow = false;
    const x = strip.scrollLeft;
    const w = strip.clientWidth;
    const list = tabs().map(span);
    if (dir < 0) {
      const hit = list.filter((s) => s.left < x - EPS).pop();
      strip.scrollLeft = hit ? Math.floor(hit.left) : 0;
    } else {
      const hit = list.find((s) => s.right > x + w + EPS);
      strip.scrollLeft = hit ? Math.ceil(hit.right - w) : maxScroll();
    }
    sync();
  }

  prev.addEventListener('click', () => scroll(-1), { signal });
  next.addEventListener('click', () => scroll(1), { signal });
  strip.addEventListener('wheel', (e) => {
    if (box.hidden) return;
    const d = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
    if (!d) return;
    e.preventDefault();
    follow = false;
    strip.scrollLeft += d * (e.deltaMode === 1 ? LINE_PX : e.deltaMode === 2 ? strip.clientWidth : 1);
    sync();
  }, { passive: false, signal });
  strip.addEventListener('scroll', sync, { signal });

  const reorder = createTabReorder(strip, {
    host, tabs,
    edge: { rect: () => strip.getBoundingClientRect(), enabled: () => !box.hidden, scrollBy: (dx) => { follow = false; strip.scrollLeft += dx; sync(); } },
    onMove,
  });

  const order = () => [...fixedL, ...tabs(), ...fixedR];
  const tabKey = (tab) => (tab.dataset.dragGroup ? `${tab.dataset.dragGroup}:${tab.dataset.dragId}`
    : (tab.dataset.tab ?? [...tab.classList].find((c) => /^is-(home|catalog|diagnostics|settings)$/.test(c)) ?? origTitle.get(tab) ?? tab.title));
  function stops(stop = null) {
    const all = order();
    const one = (stop && all.includes(stop) ? stop : null) ?? all.find((c) => c.classList.contains('active')) ?? all[0];
    for (const c of all) c.tabIndex = c === one ? 0 : -1;
  }
  const focusedTab = () => {
    const a = host.ownerDocument.activeElement;
    const c = a && host.contains(a) ? a.closest?.('.shell-tab') : null;
    return c && order().includes(c) ? c : null;
  };
  host.addEventListener('focusin', (e) => {
    const c = e.target.closest?.('.shell-tab');
    if (c && order().includes(c)) stops(c);
  }, { signal });
  host.addEventListener('keydown', (e) => {
    const cur = e.target;
    if (!cur.classList?.contains('shell-tab') || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
    const all = order();
    const i = all.indexOf(cur);
    if (i < 0) return;
    let to = null;
    if (e.key === 'ArrowRight') to = all[(i + 1) % all.length];
    else if (e.key === 'ArrowLeft') to = all[(i - 1 + all.length) % all.length];
    else if (e.key === 'Home') to = all[0];
    else if (e.key === 'End') to = all.at(-1);
    else if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); cur.click(); return; }
    if (!to) return;
    e.preventDefault();
    follow = false;
    to.focus({ preventScroll: true });
    reveal(to);
  }, { signal });

  let raf = 0;
  const refit = () => {
    update();
    if (follow) reveal();
  };
  const ro = typeof ResizeObserver === 'function' ? new ResizeObserver((entries) => {
    if (typeof requestAnimationFrame !== 'function' || entries?.some((e) => e.target === host || e.target === strip)) { refit(); return; }
    if (raf) return;
    raf = requestAnimationFrame(() => { raf = 0; if (!destroyed) refit(); });
  }) : null;
  ro?.observe(strip);

  function render(list, fixedRight = [], { fixedLeft = [] } = {}) {
    if (destroyed) return;
    reorder.cancel();
    const x = strip.scrollLeft;
    const hadFocus = focusedTab();
    const focusKey = hadFocus ? tabKey(hadFocus) : null;
    for (const f of fixedAll()) f.remove();
    fixedL = [...fixedLeft];
    fixedR = [...fixedRight];
    for (const f of fixedAll()) if (!origTitle.has(f)) { origTitle.set(f, f.title); origAria.set(f, f.getAttribute('aria-label')); }
    for (const f of fixedL) f.classList.add('is-fixed-left');
    for (const f of fixedR) f.classList.add('is-fixed-right');
    strip.replaceChildren(...list);
    host.replaceChildren(...fixedL, strip, box, ...fixedR);
    labels();
    if (ro) { ro.disconnect(); ro.observe(strip); ro.observe(host); for (const tab of [...list, ...fixedAll()]) ro.observe(tab); }
    const every = [...fixedL, ...list, ...fixedR];
    const active = every.findIndex((x) => x.classList.contains('active'));
    const sig = `${active}|${every[active]?.title ?? ''}`;
    if (sig !== shown) { shown = sig; follow = true; }
    update(x);
    if (follow) reveal();
    const back = focusKey === null ? null : (every.find((c) => tabKey(c) === focusKey) ?? every[active] ?? every[0]);
    stops(back);
    if (back) back.focus({ preventScroll: true });
  }

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    reorder.destroy();
    ac.abort();
    ro?.disconnect();
    if (raf && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(raf);
    raf = 0;
    host.classList.remove('is-overflow', 'is-icons-right', 'is-icons-left');
    host.replaceChildren();
  }

  return { strip, prev, next, render, scroll, reveal, update, destroy };
}

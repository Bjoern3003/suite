import { $, el } from './dom.js';
import { anyChanged } from '../core/multi-page.js';
import { hlOn } from './panel-switches.js';

export const highlightOn = (ctx, area = 'main', st = ctx.S) => hlOn(ctx, area, st);

export function createHighlightLayer(ctx) {
  const watchers = new WeakMap();

  function unwatch(c) {
    const w = watchers.get(c);
    if (!w) return;
    w.ro?.disconnect();
    if (w.frame) cancelAnimationFrame(w.frame);
    watchers.delete(c);
  }

  function place(c, pairs) {
    const top0 = c.getBoundingClientRect().top - c.scrollTop + c.clientTop;
    for (const [r, band] of pairs) {
      const rect = r.getBoundingClientRect();
      const top = `${Math.round(rect.top - top0)}px`;
      const h = `${Math.round(rect.height)}px`;
      if (band.style.top !== top) band.style.top = top;
      if (band.style.getPropertyValue('--row-h') !== h) band.style.setProperty('--row-h', h);
    }
  }

  function watch(c, pairs) {
    if (typeof ResizeObserver === 'undefined') return;
    const w = { ro: null, frame: 0 };
    w.ro = new ResizeObserver(() => {
      if (w.frame) return;
      w.frame = requestAnimationFrame(() => { w.frame = 0; place(c, pairs); });
    });
    for (const [r] of pairs) w.ro.observe(r);
    w.ro.observe(c);
    watchers.set(c, w);
  }
  function paintHighlights(only = null) {
    if (only !== 'split' && ctx.mainShown?.() !== false) paint($('#content'), ctx.S.tab === 'params', 'main');
    const sb = only === 'main' ? null : ctx.splitBody?.();
    if (sb && (ctx.splitShown?.() ?? true)) paint(sb, ctx.S.split.tab === 'params', 'split');
  }

  function paint(c, isParams, area) {
    unwatch(c);
    c.querySelector(':scope > .hl-layer')?.remove();
    if (!highlightOn(ctx, area) || !isParams) return;
    c.querySelectorAll('.param[data-ref]').forEach((r) => r.classList.toggle('is-changed', anyChanged(ctx.S.model, ctx.S.defaults, ctx.S.values, (r.dataset.refs ?? r.dataset.ref).split(' '))));
    const rows = [...c.querySelectorAll('.param.is-changed:not(.param--cell)')];
    if (!rows.length) return;
    const layer = el('div', 'hl-layer');
    const pairs = rows.map((r) => [r, el('div', 'hl-band')]);
    layer.append(...pairs.map(([, band]) => band));
    c.prepend(layer);
    place(c, pairs);
    watch(c, pairs);
  }

  return { paintHighlights };
}

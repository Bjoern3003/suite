import { el } from './dom.js';
import { singleLine } from '../core/format.js';

export const CRUMB_LAST_MIN = 96;

export function createCrumbPath(host, { onNavigate, alwaysShort = false, lastMin = CRUMB_LAST_MIN } = {}) {
  let alive = true;
  let list = [];
  let more = null;

  const showText = (it, short) => {
    const text = short ? it.short : it.full;
    it.text.textContent = text;
    const tip = it.c.title ?? (text !== it.full ? it.full : '');
    if (tip) it.seg.title = tip; else it.seg.removeAttribute('title');
  };

  function update(crumbs = []) {
    if (!alive) return;
    list = [];
    host.replaceChildren(...crumbs.flatMap((c, i) => {
      const last = i === crumbs.length - 1;
      const text = el('span', '');
      const seg = el(last ? 'span' : 'button', 'project-crumb' + (last ? ' is-current' : ''), last ? {} : { type: 'button' },
        c.icon ? el('span', `project-crumb-icon mdi mdi-${c.icon} ${c.iconCls ?? ''}`.trim(), { 'aria-hidden': 'true' }) : null, text);
      if (c.key !== undefined) seg.dataset.key = c.key;
      if (!last) seg.addEventListener('click', () => { if (alive) onNavigate?.(c); });
      const sep = i ? el('span', 'project-crumb-sep', { text: '/' }) : null;
      const it = { c, last, sep, seg, text, full: singleLine(c.label), short: c.short === undefined ? null : singleLine(c.short) };
      list.push(it);
      return sep ? [sep, seg] : [seg];
    }));
    more = null;
    fit();
  }

  function fit() {
    if (!alive) return false;
    more?.remove();
    more = null;
    for (const it of list) { it.sep?.classList.remove('is-folded'); it.seg.classList.remove('is-folded'); }
    const canShort = (it) => !it.last && it.short !== null;
    for (const it of list) showText(it, alwaysShort && canShort(it));
    const avail = host.clientWidth;
    if (!list.length || !avail) return false;
    const box = (node) => {
      const r = node.getBoundingClientRect();
      const cs = getComputedStyle(node);
      return r.width + (parseFloat(cs.marginLeft) || 0) + (parseFloat(cs.marginRight) || 0);
    };
    const last = list.at(-1);
    last.seg.classList.add('is-measuring');
    const need = () => list.reduce((s, it) => s + (it.sep ? box(it.sep) : 0) + (it.last ? Math.min(box(it.seg), lastMin) : box(it.seg)), 0);
    let total = need();
    const trimmed = Math.round(total) > avail;
    if (Math.round(total) > avail && !alwaysShort) {
      for (const it of list) if (canShort(it)) showText(it, true);
      total = need();
    }
    if (Math.round(total) > avail && list.length > 1) {
      more = el('span', 'project-crumb project-crumb-more', { text: '…', title: list.map((it) => it.full).join(' / ') });
      host.insertBefore(more, list[0].seg);
      total += box(more);
      for (let k = 1; k < list.length; k++) {
        const w = box(list[k - 1].seg);
        list[k - 1].seg.classList.add('is-folded');
        total -= w;
        if (k > 1) { const sw = box(list[k - 1].sep); list[k - 1].sep.classList.add('is-folded'); total -= sw; }
        if (Math.round(total) <= avail) break;
      }
    }
    last.seg.classList.remove('is-measuring');
    return trimmed;
  }

  return {
    update, fit,
    destroy() { if (!alive) return; alive = false; more?.remove(); host.replaceChildren(); },
  };
}

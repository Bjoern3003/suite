export const FLASH_CLASS = 'is-undo-flash';
const RETRY_MS = 350;

function scroller(el) {
  for (let x = el?.parentElement; x; x = x.parentElement) {
    if (x.scrollHeight > x.clientHeight + 1 || x.scrollWidth > x.clientWidth + 1) {
      const o = typeof getComputedStyle === 'function' ? getComputedStyle(x) : null;
      if (!o || /auto|scroll/.test(`${o.overflowY} ${o.overflowX}`)) return x;
    }
  }
  return null;
}

export function centerPosition(box, el, lead = null) {
  const b = box.getBoundingClientRect();
  const r = el.getBoundingClientRect();
  let top = box.scrollTop + (r.top - b.top) - (box.clientHeight - r.height) / 2;
  let left = box.scrollLeft;
  if (box.scrollWidth > box.clientWidth + 1) {
    const cw = box.clientWidth;
    const elL = box.scrollLeft + (r.left - b.left);
    const elR = elL + r.width;
    const leadL = lead ? Math.min(elL, box.scrollLeft + (lead.getBoundingClientRect().left - b.left)) : elL;
    if (lead && elR - leadL <= cw) left = leadL;
    else if (r.width >= cw || elL < box.scrollLeft) left = elL;
    else if (elR > box.scrollLeft + cw) left = elR - cw;
  }
  top = Math.max(0, Math.min(top, Math.max(0, box.scrollHeight - box.clientHeight)));
  left = Math.max(0, Math.min(left, Math.max(0, box.scrollWidth - box.clientWidth)));
  return { top: Math.round(top), left: Math.round(left) };
}

export function createUndoFlash({ duration = 1500, reduced, smooth = true } = {}) {
  const isReduced = reduced ?? (() => !!globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches);
  let cur = null;
  let gen = 0;

  function clear() {
    gen++;
    if (!cur) return;
    for (const id of cur.timers) clearTimeout(id);
    cur.el.classList.remove(FLASH_CLASS, `${FLASH_CLASS}-in`, `${FLASH_CLASS}-still`);
    cur = null;
  }

  function paint(el, inset, still) {
    el.classList.remove(FLASH_CLASS, `${FLASH_CLASS}-in`, `${FLASH_CLASS}-still`);
    void el.offsetWidth;
    el.classList.add(FLASH_CLASS);
    if (inset ?? !!el.closest?.('.grid-cell, td')) el.classList.add(`${FLASH_CLASS}-in`);
    if (still) el.classList.add(`${FLASH_CLASS}-still`);
  }

  function show(target, { container, inset, lead } = {}) {
    clear();
    const my = gen;
    const resolve = () => (typeof target === 'function' ? target() : target);
    const el = resolve();
    if (!el) return false;
    const still = !!isReduced();
    const box = container ?? scroller(el);
    const begin = (node) => {
      if (my !== gen || !node) return;
      paint(node, inset, still);
      cur = { el: node, timers: [] };
      cur.timers.push(setTimeout(() => {
        if (my !== gen) return;
        cur?.el.classList.remove(FLASH_CLASS, `${FLASH_CLASS}-in`, `${FLASH_CLASS}-still`);
        node.classList.remove(FLASH_CLASS, `${FLASH_CLASS}-in`, `${FLASH_CLASS}-still`);
        cur = null;
      }, duration + 60));
      cur.timers.push(setTimeout(() => {
        if (my !== gen || node.isConnected) return;
        const again = resolve();
        if (!again || again === node) return;
        const left = cur;
        paint(again, inset, still);
        cur = { el: again, timers: left.timers };
      }, RETRY_MS));
    };
    if (box) {
      const to = centerPosition(box, el, (typeof lead === 'function' ? lead() : lead) ?? null);
      const moves = Math.abs(to.top - box.scrollTop) >= 2 || Math.abs(to.left - box.scrollLeft) >= 2;
      if (moves && smooth && !still && typeof box.scrollTo === 'function') {
        let done = false;
        const go = () => { if (done) return; done = true; box.removeEventListener?.('scrollend', go); begin(resolve() ?? el); };
        box.addEventListener?.('scrollend', go);
        box.scrollTo({ top: to.top, left: to.left, behavior: 'smooth' });
        setTimeout(go, 700);
        return true;
      }
      if (moves) { box.scrollTop = to.top; box.scrollLeft = to.left; }
    }
    begin(el);
    return true;
  }

  return { show, clear, active: () => cur?.el ?? null, destroy: clear };
}

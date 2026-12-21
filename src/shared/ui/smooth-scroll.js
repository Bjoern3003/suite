import { centerRow } from './reveal-row.js';

export const GLIDE_STEP_MS = 180;
export const GLIDE_JUMP_MS = 70;

export function glidePlan({ from, to, viewH, jump = false, reduced = false, instant = false }) {
  if (Math.round(from) === Math.round(to)) return { animate: false, ms: 0 };
  if (reduced || instant) return { animate: false, ms: 0 };
  if (jump || Math.abs(to - from) > viewH) return { animate: true, ms: GLIDE_JUMP_MS };
  return { animate: true, ms: GLIDE_STEP_MS };
}

export function centerTarget(box, row) {
  const b = box.getBoundingClientRect();
  const r = row.getBoundingClientRect();
  const head = box.querySelector('thead')?.offsetHeight || 0;
  const mid = b.top + head + (b.height - head) / 2;
  const want = box.scrollTop + (r.top + r.bottom) / 2 - mid;
  return Math.round(Math.max(0, Math.min(want, box.scrollHeight - box.clientHeight)));
}

const running = new WeakMap();
const reducedMotion = () => !!globalThis.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches;

export function stopGlide(box) {
  const run = running.get(box);
  if (run) { globalThis.cancelAnimationFrame?.(run.raf); running.delete(box); }
}

export function glideTo(box, to, ms) {
  stopGlide(box);
  const from = box.scrollTop;
  if (!ms || typeof globalThis.requestAnimationFrame !== 'function') { box.scrollTop = to; return; }
  let t0 = null;
  const step = (now) => {
    t0 ??= now;
    const p = Math.min(1, (now - t0) / ms);
    box.scrollTop = Math.round(from + (to - from) * (1 - (1 - p) ** 3));
    if (p < 1) running.set(box, { raf: globalThis.requestAnimationFrame(step) }); else running.delete(box);
  };
  running.set(box, { raf: globalThis.requestAnimationFrame(step) });
}

export function glideCenter(box, row, { jump = false, instant = false } = {}) {
  if (!row) return;
  if (!(box.scrollHeight > box.clientHeight)) { centerRow(row); return; }
  const to = centerTarget(box, row);
  const plan = glidePlan({ from: box.scrollTop, to, viewH: box.clientHeight, jump, instant, reduced: reducedMotion() });
  if (plan.animate) glideTo(box, to, plan.ms);
  else { stopGlide(box); box.scrollTop = to; }
}

import { t } from './i18n.js';
import { isDragFollow } from './keys.js';
import { setTip } from './tooltip.js';
import { viewStorage } from '../platform/view-storage.js';

export const SPLITTER_PLACE = 3;

const SNAP_PX = 8;

export function createSplitter(pane, { key, edge, min = 120, max = () => Infinity, standard = () => 0, snap, snapStandard, follow, followHint, followReset, dblTarget, local, onResize, onEnd }) {
  let props = { min, max, standard, snap, snapStandard, follow, followHint, followReset, dblTarget, local, onResize, onEnd };
  const own = () => props.local?.() === true;
  const ac = new AbortController();
  const vertical = edge === 'top';
  const prop = vertical ? 'height' : 'width';
  const storeKey = `openknx.size.${key}`;
  const clamp = (v) => { const hi = props.max(); return Math.round(Math.max(props.min, hi > props.min ? Math.min(hi, v) : v)); };
  let stdTarget = 0;
  const snapped = (v) => {
    const hi = props.max();
    let best = v;
    let dist = SNAP_PX + 1;
    for (const raw of [...(props.snap?.() ?? []), ...(stdTarget ? [stdTarget] : [])]) {
      const target = Math.round(raw);
      if (!Number.isFinite(target) || target < props.min || (hi > props.min && target > hi)) continue;
      const d = Math.abs(target - v);
      if (d <= SNAP_PX && d < dist) { best = target; dist = d; }
    }
    return best;
  };
  const remember = (v) => { if (own()) return; try { viewStorage().setItem(storeKey, String(Math.round(v))); } catch { } };
  const apply = (v) => { pane.style[prop] = v ? `${v}px` : ''; props.onResize?.(); };

  const savedSize = () => { if (own()) return 0; try { return Number(viewStorage().getItem(storeKey)) || 0; } catch { return 0; } };
  const standardSize = () => { const v = Math.round(props.standard?.() || 0); return v > 0 ? clamp(v) : 0; };
  const measureStandard = () => {
    const std = standardSize();
    if (std) return std;
    const cur = pane.style[prop];
    pane.style[prop] = '';
    const v = parseFloat(getComputedStyle(pane)[prop]);
    pane.style[prop] = cur;
    return v > 0 ? clamp(v) : 0;
  };
  const initial = () => { const v = savedSize(); return v ? clamp(v) : standardSize(); };
  const first = initial();
  if (first) pane.style[prop] = `${first}px`;

  const grip = document.createElement('div');
  grip.className = `splitter splitter--${edge}`;
  const dblRows = () => {
    const dt = props.dblTarget?.();
    return [
      dt?.text ? { text: dt.text, gesture: 'dblclick' } : { text: t('Standardgröße'), gesture: 'dblclick' },
      ...(props.followHint?.() && props.followReset ? [{ text: t('Standardgröße (gemeinsam)'), keys: 'shift', gesture: 'dblclick' }] : []),
    ];
  };
  const tipActions = () => [
    { text: t('Verschieben'), gesture: 'drag' },
    ...(props.followHint?.() ? [{ text: t('Verschieben (gemeinsam)'), keys: 'shift', gesture: 'drag' }] : []),
    ...dblRows(),
  ];
  const setTitle = () => {
    setTip(grip, () => ({ title: t('Trenner'), icon: vertical ? 'mdi-arrow-up-down' : 'mdi-arrow-left-right', actions: tipActions() }),
      { label: props.dblTarget ? t('Trenner: Ziehen ändert die Größe, Doppelklick wechselt das Teilungsverhältnis') : t('Trenner: Ziehen ändert die Größe, Doppelklick setzt die Standardgröße zurück') });
  };
  setTitle();
  if (edge === 'right') pane.after(grip); else pane.before(grip);

  let endDrag = null;
  const refit = () => {
    const cur = parseFloat(pane.style[prop]);
    if (endDrag || !cur) return;
    const fit = clamp(cur);
    if (fit < cur) apply(fit);
  };
  window.addEventListener('resize', refit, { signal: ac.signal });
  if (typeof ResizeObserver === 'function' && pane.parentElement) {
    const ro = new ResizeObserver(refit);
    ro.observe(pane.parentElement);
    ac.signal.addEventListener('abort', () => ro.disconnect());
  }

  grip.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const start = vertical ? e.clientY : e.clientX;
    const startSize = parseFloat(getComputedStyle(pane)[prop]);
    const sign = edge === 'right' ? 1 : -1;
    try { grip.setPointerCapture(e.pointerId); } catch { }
    document.body.classList.add('is-splitting', vertical ? 'is-splitting-y' : 'is-splitting-x');
    let size = startSize;
    stdTarget = props.snapStandard ? measureStandard() : 0;
    let following = false;
    let lastFollowed = null;
    const followTo = (v) => { lastFollowed = v; props.follow(v, false); };
    const move = (ev) => {
      following = !!props.follow && isDragFollow(ev);
      size = clamp(startSize + sign * ((vertical ? ev.clientY : ev.clientX) - start));
      if (!following) size = snapped(size);
      apply(size);
      if (following) followTo(Math.round(size));
    };
    const up = () => {
      grip.removeEventListener('pointermove', move);
      grip.removeEventListener('pointerup', up);
      grip.removeEventListener('pointercancel', up);
      document.body.classList.remove('is-splitting', 'is-splitting-x', 'is-splitting-y');
      endDrag = null;
      remember(size);
      if (lastFollowed !== null) props.follow(lastFollowed, true);
      props.onEnd?.(Math.round(size));
    };
    endDrag = up;
    grip.addEventListener('pointermove', move);
    grip.addEventListener('pointerup', up);
    grip.addEventListener('pointercancel', up);
  }, { signal: ac.signal });
  const reset = () => {
    if (!own()) try { viewStorage().removeItem(storeKey); } catch { }
    apply(standardSize());
  };
  grip.addEventListener('dblclick', (e) => {
    const target = props.dblTarget?.();
    if (target && target.size > 0) {
      const v = clamp(target.size);
      remember(v);
      apply(v);
      props.onEnd?.(v);
      return;
    }
    reset();
    if (props.followReset && props.followHint?.() && isDragFollow(e)) props.followReset();
    props.onEnd?.(0);
  }, { signal: ac.signal });

  return {
    grip,
    reset,
    restore() { const v = initial(); pane.style[prop] = v ? `${v}px` : ''; },
    setSize(v, save = false) { const c = v > 0 ? clamp(v) : standardSize(); pane.style[prop] = c ? `${c}px` : ''; if (save && c) remember(c); return c; },
    update(next = {}) { props = { ...props, ...next }; setTitle(); },
    destroy() {
      endDrag?.();
      ac.abort();
      grip.remove();
    },
  };
}

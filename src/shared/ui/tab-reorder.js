export const DRAG_PX = 5;
const EDGE_PX = 28;
const EDGE_STEP = 14;
const EDGE_MS = 40;
const MARKS = ['is-dragging', 'drop-before', 'drop-after'];

export function createTabReorder(strip, { host = strip, selector = '.shell-tab', skip = '.shell-tab-close', tabs = () => [...strip.children], edge = null, onMove = null } = {}) {
  const ac = new AbortController();
  const { signal } = ac;
  let drag = null;
  const clearMarks = () => { for (const c of tabs()) c.classList.remove(...MARKS); };

  function end(drop) {
    const d = drag;
    if (!d) return;
    drag = null;
    d.ac.abort();
    clearInterval(d.timer);
    host.classList.remove('is-tab-dragging');
    clearMarks();
    if (d.active) {
      if (drop) swallowClick();
      if (drop && d.target) onMove?.({ group: d.group, id: d.id }, { group: d.target.dataset.dragGroup, id: d.target.dataset.dragId }, d.before);
    }
  }

  function aim(d, x) {
    const peers = tabs().filter((c) => c !== d.tab && c.dataset.dragGroup === d.group);
    d.target = null;
    for (const c of peers) {
      const r = c.getBoundingClientRect();
      if (x < r.left + r.width / 2) { d.target = c; d.before = true; break; }
    }
    if (!d.target && peers.length) { d.target = peers[peers.length - 1]; d.before = false; }
    clearMarks();
    d.tab.classList.add('is-dragging');
    d.target?.classList.add(d.before ? 'drop-before' : 'drop-after');
  }

  function onPointerMove(e) {
    const d = drag;
    if (!d) return;
    d.lastX = e.clientX;
    if (!d.active) {
      if (Math.hypot(e.clientX - d.x, e.clientY - d.y) < DRAG_PX) return;
      d.active = true;
      host.classList.add('is-tab-dragging');
      if (edge) {
        d.timer = setInterval(() => {
          if (!edge.enabled()) return;
          const s = edge.rect();
          const dx = d.lastX < s.left + EDGE_PX ? -EDGE_STEP : d.lastX > s.right - EDGE_PX ? EDGE_STEP : 0;
          if (!dx) return;
          edge.scrollBy(dx);
          aim(d, d.lastX);
        }, EDGE_MS);
      }
    }
    aim(d, e.clientX);
  }

  strip.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || drag) return;
    const tab = e.target.closest?.(selector);
    if (!tab || !strip.contains(tab) || !tab.dataset.dragGroup || (skip && e.target.closest(skip))) return;
    const ac2 = new AbortController();
    drag = { tab, x: e.clientX, y: e.clientY, lastX: e.clientX, active: false, target: null, before: true, ac: ac2, timer: 0, group: tab.dataset.dragGroup, id: tab.dataset.dragId };
    const o = { signal: ac2.signal };
    document.addEventListener('pointermove', onPointerMove, o);
    document.addEventListener('pointerup', () => end(true), o);
    document.addEventListener('pointercancel', () => end(false), o);
    window.addEventListener('blur', () => end(false), o);
    document.addEventListener('keydown', (k) => {
      if (k.key !== 'Escape') return;
      k.preventDefault();
      k.stopPropagation();
      end(false);
    }, { ...o, capture: true });
  }, { signal });
  function swallowClick() {
    const off = new AbortController();
    const mine = (target) => !target?.isConnected || host.contains(target) || target.contains?.(host);
    for (const type of ['click', 'auxclick']) {
      document.addEventListener(type, (e) => {
        if (!mine(e.target)) return;
        off.abort();
        e.stopPropagation();
        e.preventDefault();
      }, { capture: true, signal: off.signal });
    }
    setTimeout(() => off.abort(), 0);
  }

  return {
    cancel: () => end(false),
    dragging: () => !!drag?.active,
    destroy() { end(false); ac.abort(); },
  };
}

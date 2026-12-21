
export function wheelStep(target, { step, enabled = () => true, focusEl = target }) {
  const ac = new AbortController();
  target.addEventListener('wheel', (e) => {
    if (!e.deltaY || target.disabled || target.readOnly || !enabled()) return;
    const active = target.ownerDocument.activeElement;
    if (active !== focusEl && !(focusEl.contains?.(active))) return;
    e.preventDefault();
    step(e.deltaY < 0 ? 1 : -1);
  }, { passive: false, signal: ac.signal });
  return { destroy: () => ac.abort() };
}

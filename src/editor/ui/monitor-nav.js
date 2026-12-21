
export function pageRows(viewH, headH, rowH) {
  return Math.max(1, Math.floor((viewH - headH) / rowH));
}

export function monitorNavIndex(e, cur, n, page, extend = false) {
  if (e.ctrlKey || e.metaKey || e.altKey || (e.shiftKey && !extend) || !(n > 0)) return null;
  const last = n - 1;
  const none = cur < 0;
  switch (e.key) {
    case 'ArrowDown': return none ? 0 : Math.min(cur + 1, last);
    case 'ArrowUp': return none ? last : Math.max(cur - 1, 0);
    case 'PageDown': return none ? 0 : Math.min(cur + page, last);
    case 'PageUp': return none ? last : Math.max(cur - page, 0);
    case 'Home': return 0;
    case 'End': return last;
    default: return null;
  }
}

export function scrollTopFor(i, scrollTop, viewH, rowH, headH) {
  if (i * rowH < scrollTop) return Math.max(0, i * rowH);
  const bottom = headH + (i + 1) * rowH;
  if (bottom > scrollTop + viewH) return Math.max(0, bottom - viewH);
  return scrollTop;
}

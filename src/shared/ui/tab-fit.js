const HYSTERESIS = 8;

export function createTabFit(bar, { hysteresis = HYSTERESIS } = {}) {
  let need = null;
  let destroyed = false;
  const num = (v) => { const n = parseFloat(v); return Number.isFinite(n) ? n : 0; };

  function measure() {
    return withLabels(() => {
      const cs = getComputedStyle(bar);
      const gap = num(cs.columnGap);
      let sum = num(cs.paddingLeft) + num(cs.paddingRight);
      let n = 0;
      for (const k of bar.children) {
        if (k.hidden || k.classList.contains('spacer')) continue;
        const kcs = getComputedStyle(k);
        if (kcs.display === 'none') continue;
        sum += k.classList.contains('search-box') ? num(kcs.minWidth) : k.getBoundingClientRect().width;
        n++;
      }
      return Math.ceil(sum + gap * Math.max(0, n - 1));
    });
  }

  function withLabels(fn) {
    const icons = bar.classList.contains('is-icons');
    if (icons) bar.classList.remove('is-icons');
    try { return fn(); } finally { if (icons) bar.classList.add('is-icons'); }
  }

  function spacerMin() {
    const gap = num(getComputedStyle(bar).columnGap);
    let sum = 0;
    for (const k of bar.children) {
      if (k.hidden || !k.classList.contains('spacer')) continue;
      const kcs = getComputedStyle(k);
      const min = num(kcs.minWidth);
      if (min > 0 && kcs.display !== 'none') sum += min + num(kcs.marginLeft) + num(kcs.marginRight) + gap;
    }
    return Math.ceil(sum);
  }

  function update() {
    if (destroyed) return;
    const avail = bar.clientWidth;
    if (!avail) return;
    need ??= measure();
    const want = need + spacerMin();
    const icons = bar.classList.contains('is-icons');
    if (!icons && avail < want) bar.classList.add('is-icons');
    else if (icons && avail >= want + hysteresis) bar.classList.remove('is-icons');
  }

  function remeasure() {
    if (destroyed) return;
    need = null;
    watchKids();
    update();
  }

  const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(() => update()) : null;
  const kidRo = typeof ResizeObserver === 'function' ? new ResizeObserver(() => remeasure()) : null;
  const watched = new Set();
  function watchKids() {
    if (!kidRo) return;
    for (const k of bar.children) {
      if (watched.has(k) || k.classList.contains('search-box')) continue;
      watched.add(k);
      if (k.classList.contains('spacer')) ro?.observe(k);
      else kidRo.observe(k);
    }
  }
  ro?.observe(bar);
  const mo = typeof MutationObserver === 'function' ? new MutationObserver(() => remeasure()) : null;
  mo?.observe(bar, { childList: true, characterData: true, subtree: true });
  const onFonts = () => remeasure();
  document.fonts?.ready?.then(onFonts).catch(() => {});
  document.fonts?.addEventListener?.('loadingdone', onFonts);
  watchKids();
  update();

  return {
    update, remeasure, withLabels,
    destroy() {
      if (destroyed) return;
      destroyed = true;
      ro?.disconnect();
      kidRo?.disconnect();
      mo?.disconnect();
      document.fonts?.removeEventListener?.('loadingdone', onFonts);
      bar.classList.remove('is-icons');
    },
  };
}

import { el } from './dom.js';

export const cssPx = (v) => `${Math.round(v * 10000) / 10000}px`;

export function pixelScale(w, h, aw, ah, dpr = globalThis.devicePixelRatio || 1) {
  const f = Math.floor(Math.min((aw * dpr) / w, (ah * dpr) / h) + 1e-6);
  if (f < 1) return { scale: Math.max(0, Math.min(aw / w, ah / h)), factor: 0, smooth: true };
  return { scale: f / dpr, factor: f, smooth: false };
}

export function pixelScaleGrow(w, h, nominalCss, dpr = globalThis.devicePixelRatio || 1) {
  const edge = Math.max(w, h);
  if (edge > nominalCss * dpr + 1e-6) return { scale: nominalCss / edge, factor: 0, smooth: true };
  const f = Math.max(1, Math.ceil((nominalCss * dpr) / edge - 1e-6));
  return { scale: f / dpr, factor: f, smooth: false };
}

export function grayToRgba(gray, width, height) {
  const out = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    const g = gray[i] ?? 255;
    out[i * 4] = g; out[i * 4 + 1] = g; out[i * 4 + 2] = g; out[i * 4 + 3] = 255;
  }
  return out;
}

export function createPixelImage(host, props = {}) {
  let p = { width: 0, height: 0, gray: null, mode: 'fit', size: 64, ...props };
  let alive = true;
  let frame = 0;
  const ac = new AbortController();
  const { signal } = ac;
  const canvas = el('canvas', 'pixel-image-canvas');
  const element = el('div', 'pixel-image', {}, canvas);

  function draw() {
    canvas.width = p.width || 0;
    canvas.height = p.height || 0;
    const ctx = p.width && p.height && p.gray ? canvas.getContext?.('2d') : null;
    if (ctx) ctx.putImageData(new ImageData(grayToRgba(p.gray, p.width, p.height), p.width, p.height), 0, 0);
  }

  function snap() {
    canvas.style.transform = '';
    if (!canvas.isConnected) return;
    const r = canvas.getBoundingClientRect();
    const d = globalThis.devicePixelRatio || 1;
    const dx = (Math.round(r.x * d) - r.x * d) / d;
    const dy = (Math.round(r.y * d) - r.y * d) / d;
    if (dx || dy) canvas.style.transform = `translate(${cssPx(dx)}, ${cssPx(dy)})`;
  }
  function requestSnap() {
    if (frame || !alive) return;
    frame = (globalThis.requestAnimationFrame ?? ((f) => setTimeout(f, 0)))(() => { frame = 0; if (alive) snap(); });
  }

  function layout() {
    if (!alive) return;
    element.classList.toggle('is-grow', p.mode === 'grow');
    if (!(p.width > 0 && p.height > 0)) { canvas.style.width = '0px'; canvas.style.height = '0px'; return; }
    const r = p.mode === 'grow'
      ? pixelScaleGrow(p.width, p.height, p.size ?? 64)
      : pixelScale(p.width, p.height, element.clientWidth, element.clientHeight);
    canvas.style.width = cssPx(p.width * r.scale);
    canvas.style.height = cssPx(p.height * r.scale);
    canvas.classList.toggle('is-smooth', r.smooth);
    requestSnap();
  }

  function labelText() {
    if (p.label) { canvas.setAttribute('role', 'img'); canvas.setAttribute('aria-label', p.label); }
    else { canvas.removeAttribute('role'); canvas.removeAttribute('aria-label'); canvas.setAttribute('aria-hidden', 'true'); }
  }

  function watchDpr() {
    const mq = globalThis.matchMedia?.(`(resolution: ${globalThis.devicePixelRatio || 1}dppx)`);
    mq?.addEventListener?.('change', () => { if (!alive) return; layout(); watchDpr(); }, { once: true, signal });
  }

  draw();
  labelText();
  host?.append(element);
  layout();
  if (typeof window !== 'undefined') {
    window.addEventListener('resize', layout, { signal });
    document.addEventListener('scroll', requestSnap, { capture: true, passive: true, signal });
    watchDpr();
  }
  const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(() => layout()) : null;
  ro?.observe(element);

  return {
    element,
    update(next = {}) {
      if (!alive) return;
      const pixels = 'width' in next || 'height' in next || 'gray' in next;
      p = { ...p, ...next };
      if (pixels) draw();
      labelText();
      layout();
    },
    destroy() {
      if (!alive) return;
      alive = false;
      ac.abort();
      ro?.disconnect();
      element.remove();
    },
  };
}


export const SIZE = 64;
export const FITS = ['fit', 'fill', 'stretch'];
export const DITHERS = ['none', 'floyd'];

export function isBlackWhite(gray) {
  for (let i = 0; i < gray.length; i++) if (gray[i] !== 0 && gray[i] !== 255) return false;
  return true;
}

export function rgbaToGray(rgba, width, height) {
  const gray = new Uint8Array(width * height);
  for (let i = 0; i < gray.length; i++) {
    const a = rgba[i * 4 + 3] / 255;
    const mix = (c) => c * a + 255 * (1 - a);
    gray[i] = Math.round((mix(rgba[i * 4]) + mix(rgba[i * 4 + 1]) + mix(rgba[i * 4 + 2])) / 3);
  }
  return gray;
}

function weights(srcLen, from, to, dstLen) {
  const scale = (to - from) / dstLen;
  const out = [];
  for (let d = 0; d < dstLen; d++) {
    const a = from + d * scale;
    const b = a + scale;
    const first = Math.max(0, Math.floor(a + 1e-9));
    const last = Math.min(srcLen - 1, Math.ceil(b - 1e-9) - 1);
    const list = [];
    let sum = 0;
    for (let s = first; s <= last; s++) {
      const w = Math.min(b, s + 1) - Math.max(a, s);
      if (w > 0) { list.push([s, w]); sum += w; }
    }
    out.push(list.map(([s, w]) => [s, w / sum]));
  }
  return out;
}

export function resizeArea(gray, width, height, sx, sy, sw, sh, dw, dh) {
  const wx = weights(width, sx, sx + sw, dw);
  const wy = weights(height, sy, sy + sh, dh);
  const tmp = new Float32Array(dw * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < dw; x++) {
      let v = 0;
      for (const [s, w] of wx[x]) v += gray[y * width + s] * w;
      tmp[y * dw + x] = v;
    }
  }
  const out = new Float32Array(dw * dh);
  for (let y = 0; y < dh; y++) {
    for (let x = 0; x < dw; x++) {
      let v = 0;
      for (const [s, w] of wy[y]) v += tmp[s * dw + x] * w;
      out[y * dw + x] = v;
    }
  }
  return out;
}

export function fitToSquare(gray, width, height, fit = 'fit', size = SIZE) {
  if (!(width > 0 && height > 0) || gray.length !== width * height) throw new RangeError('Graubild passt nicht zur Größe');
  const N = size;
  const out = new Float32Array(N * N).fill(255);
  let sx = 0, sy = 0, sw = width, sh = height;
  let region = { x: 0, y: 0, w: N, h: N };
  if (fit === 'fill') {
    const side = Math.min(width, height);
    sx = (width - side) / 2; sy = (height - side) / 2; sw = side; sh = side;
  } else if (fit === 'fit') {
    const w = Math.max(1, Math.min(N, Math.round((width * N) / Math.max(width, height))));
    const h = Math.max(1, Math.min(N, Math.round((height * N) / Math.max(width, height))));
    region = { x: Math.floor((N - w) / 2), y: Math.floor((N - h) / 2), w, h };
  }
  const part = resizeArea(gray, width, height, sx, sy, sw, sh, region.w, region.h);
  for (let y = 0; y < region.h; y++) for (let x = 0; x < region.w; x++) out[(region.y + y) * N + region.x + x] = part[y * region.w + x];
  return { gray: out, region };
}

export function otsu(gray, region, size = SIZE) {
  const r = region ?? { x: 0, y: 0, w: size, h: size };
  const hist = new Array(256).fill(0);
  let total = 0;
  for (let y = r.y; y < r.y + r.h; y++) {
    for (let x = r.x; x < r.x + r.w; x++) {
      hist[Math.min(255, Math.max(0, Math.round(gray[y * size + x])))]++;
      total++;
    }
  }
  let sumAll = 0;
  for (let i = 0; i < 256; i++) sumAll += i * hist[i];
  let wB = 0, sumB = 0, best = -1, thr = 128;
  for (let t = 0; t < 256; t++) {
    wB += hist[t];
    if (!wB) continue;
    const wF = total - wB;
    if (!wF) break;
    sumB += t * hist[t];
    const d = sumB / wB - (sumAll - sumB) / wF;
    const between = wB * wF * d * d;
    if (between > best) { best = between; thr = t + 1; }
  }
  return best < 0 ? 128 : thr;
}

export function binarize(gray, threshold, dither = 'none', size = SIZE) {
  const out = new Uint8Array(size * size);
  if (dither === 'floyd') {
    const w = Float32Array.from(gray);
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const i = y * size + x;
        const old = w[i];
        const v = old < threshold ? 0 : 255;
        out[i] = v;
        const err = old - v;
        if (x + 1 < size) w[i + 1] += (err * 7) / 16;
        if (y + 1 < size) {
          if (x > 0) w[i + size - 1] += (err * 3) / 16;
          w[i + size] += (err * 5) / 16;
          if (x + 1 < size) w[i + size + 1] += err / 16;
        }
      }
    }
  } else {
    for (let i = 0; i < out.length; i++) out[i] = gray[i] < threshold ? 0 : 255;
  }
  return out;
}

export function convertToBitmap(gray, width, height, { fit = 'fit', threshold = 'auto', dither = 'none', size = SIZE } = {}) {
  const fitted = fitToSquare(gray, width, height, fit, size);
  const raw = threshold === 'auto' ? otsu(fitted.gray, fitted.region, size) : Math.min(255, Math.max(0, Math.round(Number(threshold))));
  const t = Number.isFinite(raw) ? raw : 128;
  return { gray: binarize(fitted.gray, t, dither, size), threshold: t };
}

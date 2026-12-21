
export function toGray({ data, width, height }) {
  const n = width * height;
  if (data.length === n) return { gray: data instanceof Uint8Array ? data : Uint8Array.from(data), width, height };
  const gray = new Uint8Array(n);
  for (let i = 0, p = 0; i < n; i++, p += 4) gray[i] = (data[p] * 77 + data[p + 1] * 150 + data[p + 2] * 29) >> 8;
  return { gray, width, height };
}

function histogramOf(gray) {
  const h = new Uint32Array(256);
  for (let i = 0; i < gray.length; i++) h[gray[i]]++;
  return h;
}

function percentile(hist, total, q) {
  const goal = total * q;
  let acc = 0;
  for (let i = 0; i < 256; i++) { acc += hist[i]; if (acc >= goal) return i; }
  return 255;
}

export function binarize(gray, width, height, { mode = 'local' } = {}) {
  const n = width * height;
  const out = new Uint8Array(n);
  const hist = histogramOf(gray);
  const lo = percentile(hist, n, 0.001);
  const hi = percentile(hist, n, 0.999);
  const range = hi - lo;
  if (range < 24) return out;
  const global = (lo + hi) / 2;
  if (mode === 'global') {
    for (let i = 0; i < n; i++) out[i] = gray[i] < global ? 1 : 0;
    return out;
  }
  const B = Math.min(16, Math.max(4, Math.round(Math.min(width, height) / 60)));
  const bw = Math.ceil(width / B);
  const bh = Math.ceil(height / B);
  const mid = new Float32Array(bw * bh);
  const rich = new Uint8Array(bw * bh);
  const minContrast = Math.max(16, range * 0.4);
  for (let by = 0; by < bh; by++) {
    for (let bx = 0; bx < bw; bx++) {
      let lo = 255;
      let hi = 0;
      const y1 = Math.min(height, (by + 1) * B);
      const x1 = Math.min(width, (bx + 1) * B);
      for (let y = by * B; y < y1; y++) {
        for (let x = bx * B, i = y * width + x; x < x1; x++, i++) {
          const v = gray[i];
          if (v < lo) lo = v;
          if (v > hi) hi = v;
        }
      }
      if (hi - lo >= minContrast) { rich[by * bw + bx] = 1; mid[by * bw + bx] = (lo + hi) / 2; }
    }
  }
  const R = 2;
  for (let by = 0; by < bh; by++) {
    for (let bx = 0; bx < bw; bx++) {
      let sum = 0;
      let cnt = 0;
      for (let yy = Math.max(0, by - R); yy <= Math.min(bh - 1, by + R); yy++) {
        for (let xx = Math.max(0, bx - R); xx <= Math.min(bw - 1, bx + R); xx++) {
          if (rich[yy * bw + xx]) { sum += mid[yy * bw + xx]; cnt++; }
        }
      }
      const t = cnt ? sum / cnt : global;
      const y1 = Math.min(height, (by + 1) * B);
      const x1 = Math.min(width, (bx + 1) * B);
      for (let y = by * B; y < y1; y++) {
        for (let x = bx * B, i = y * width + x; x < x1; x++, i++) out[i] = gray[i] < t ? 1 : 0;
      }
    }
  }
  return out;
}

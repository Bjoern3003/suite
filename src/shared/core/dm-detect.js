import { darkComponents } from './cc-label.js';
import { homography, sampleGrid } from './qr-sample.js';
import { DM_SIZES } from './dm-tables.js';
import { decodeDataMatrixGrid } from './dm-decode.js';

const MAX_SCORE_TRIES = 3;

const pixel = (bits, width, height, x, y) => {
  const px = Math.floor(x);
  const py = Math.floor(y);
  return px >= 0 && py >= 0 && px < width && py < height ? bits[py * width + px] : 0;
};

function edgeDarkness(bits, width, height, a, b, m) {
  const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
  const steps = Math.max(8, Math.floor(len));
  const mx = (a[0] + b[0]) / 2;
  const my = (a[1] + b[1]) / 2;
  const ox = m[0] - mx;
  const oy = m[1] - my;
  const on = Math.hypot(ox, oy) || 1;
  let dark = 0;
  let n = 0;
  for (let i = Math.floor(steps * 0.05); i <= Math.ceil(steps * 0.95); i++) {
    const t = i / steps;
    const x = a[0] + (b[0] - a[0]) * t + (ox / on) * 1.5;
    const y = a[1] + (b[1] - a[1]) * t + (oy / on) * 1.5;
    dark += pixel(bits, width, height, x, y);
    n++;
  }
  return n ? dark / n : 0;
}

function barThickness(bits, width, height, a, b, inside) {
  const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
  let nx = -(b[1] - a[1]) / len;
  let ny = (b[0] - a[0]) / len;
  if ((inside[0] - a[0]) * nx + (inside[1] - a[1]) * ny < 0) { nx = -nx; ny = -ny; }
  let min = Infinity;
  for (let i = 1; i <= 11; i++) {
    const t = 0.05 + (0.9 * i) / 12;
    const x = a[0] + (b[0] - a[0]) * t;
    const y = a[1] + (b[1] - a[1]) * t;
    let d = 1;
    while (d <= 3 && !pixel(bits, width, height, x + nx * d, y + ny * d)) d++;
    if (d > 3) continue;
    const first = d;
    while (d < len * 0.4 && pixel(bits, width, height, x + nx * d, y + ny * d)) d++;
    const thick = d - 1 + 1.5 + (first - 1);
    if (thick < min) min = thick;
  }
  return min >= 2 && min < Infinity ? min : 0;
}

function sizeScore(bits, width, height, map, cols, rows) {
  let ok = 0;
  let n = 0;
  const at = (col, row) => { const [x, y] = map(col + 0.5, row + 0.5); return pixel(bits, width, height, x, y); };
  for (let c = 0; c < cols; c++) { ok += at(c, 0) === (c % 2 === 0 ? 1 : 0) ? 1 : 0; ok += at(c, rows - 1) === 1 ? 1 : 0; n += 2; }
  for (let r = 1; r < rows - 1; r++) { ok += at(0, r) === 1 ? 1 : 0; ok += at(cols - 1, r) === (r % 2 === 1 ? 1 : 0) ? 1 : 0; n += 2; }
  return ok / n;
}

function simplify(poly, tol) {
  const pts = poly.slice();
  for (;;) {
    let worst = -1;
    let least = Infinity;
    for (let i = 0; i < pts.length && pts.length > 4; i++) {
      const a = pts[(i + pts.length - 1) % pts.length];
      const p = pts[i];
      const c = pts[(i + 1) % pts.length];
      const len = Math.hypot(c[0] - a[0], c[1] - a[1]) || 1;
      const d = Math.abs((c[0] - a[0]) * (a[1] - p[1]) - (a[0] - p[0]) * (c[1] - a[1])) / len;
      if (d < least) { least = d; worst = i; }
    }
    if (worst < 0 || least >= tol) return pts;
    pts.splice(worst, 1);
  }
}

function findL(hull, extent) {
  const poly = simplify(hull, 1.2 + extent * 0.004);
  const list = [];
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i];
    const a = poly[(i + poly.length - 1) % poly.length];
    const c = poly[(i + 1) % poly.length];
    const la = Math.hypot(a[0] - p[0], a[1] - p[1]);
    const lc = Math.hypot(c[0] - p[0], c[1] - p[1]);
    const cos = ((a[0] - p[0]) * (c[0] - p[0]) + (a[1] - p[1]) * (c[1] - p[1])) / (la * lc || 1);
    const score = Math.min(la, lc);
    if (Math.abs(cos) < 0.55 && score >= 10 && score >= extent * 0.18) list.push({ score, C: p, P: a, Q: c });
  }
  return list.sort((x, y) => y.score - x.score).slice(0, 4);
}

function trackScore(bits, width, height, map, cols, rows, frac) {
  let ok = 0;
  let n = 0;
  const at = (col, row) => { const [x, y] = map(col + 0.5, row + 0.5); return pixel(bits, width, height, x, y); };
  const nc = Math.max(4, Math.ceil(cols * frac));
  const nr = Math.max(4, Math.ceil(rows * frac));
  for (let c = 1; c < nc; c++) { ok += at(c, 0) === (c % 2 === 0 ? 1 : 0) ? 1 : 0; n++; }
  for (let r = 1; r < nr; r++) { const row = rows - 1 - r; ok += at(cols - 1, row) === (row % 2 === 1 ? 1 : 0) ? 1 : 0; n++; }
  return ok / n;
}

function searchCorner(bits, width, height, size, TL, BR, BL, D0, extent) {
  const quadMap = (D) => homography([[0, 0], [size.cols, 0], [size.cols, size.rows], [0, size.rows]], [TL, D, BR, BL]);
  let bestD = D0;
  for (const [frac, range, n] of [[0.25, 0.24, 6], [0.5, 0.05, 4], [0.75, 0.025, 3], [1, 0.012, 3], [1, 0.005, 2], [1, 0.002, 2]]) {
    const center = bestD;
    let best = -1;
    for (let i = -n; i <= n; i++) {
      for (let j = -n; j <= n; j++) {
        const D = [center[0] + (i * range * extent) / n, center[1] + (j * range * extent) / n];
        const map = quadMap(D);
        if (!map) continue;
        const sc = trackScore(bits, width, height, map, size.cols, size.rows, frac);
        if (sc > best) { best = sc; bestD = D; }
      }
    }
  }
  const map = quadMap(bestD);
  return { map, score: map ? sizeScore(bits, width, height, map, size.cols, size.rows) : 0 };
}

function readComponent(bits, width, height, comp) {
  const extent = Math.max(comp.x1 - comp.x0, comp.y1 - comp.y0) + 1;
  for (const L of findL(comp.hull, extent)) {
    const r = readL(bits, width, height, L, extent);
    if (r) return r;
  }
  return null;
}

function readL(bits, width, height, L, extent) {
  const { C, P, Q } = L;
  const e1 = [P[0] - C[0], P[1] - C[1]];
  const e2 = [Q[0] - C[0], Q[1] - C[1]];
  const D0 = [C[0] + e1[0] + e2[0], C[1] + e1[1] + e2[1]];
  const mid = [(C[0] + D0[0]) / 2, (C[1] + D0[1]) / 2];
  if (edgeDarkness(bits, width, height, C, P, mid) < 0.8 || edgeDarkness(bits, width, height, C, Q, mid) < 0.8) return null;
  const crossE = e1[0] * e2[1] - e1[1] * e2[0];
  const rightEnd = crossE < 0 ? P : Q;
  const upEnd = crossE < 0 ? Q : P;
  const BL = C;
  const BR = rightEnd;
  const TL = upEnd;
  const wLen = Math.hypot(BR[0] - BL[0], BR[1] - BL[1]);
  const hLen = Math.hypot(TL[0] - BL[0], TL[1] - BL[1]);
  const D = [TL[0] + BR[0] - BL[0], TL[1] + BR[1] - BL[1]];
  const mBottom = barThickness(bits, width, height, BL, BR, TL);
  const mLeft = barThickness(bits, width, height, BL, TL, BR);
  if (!mBottom || !mLeft) return null;
  const nCols = wLen / mBottom;
  const nRows = hLen / mLeft;
  const candidates = [];
  for (const size of DM_SIZES) {
    const fc = Math.max(0.22, 1.3 / mBottom);
    const fr = Math.max(0.22, 1.3 / mLeft);
    if (size.cols < nCols * (1 - fc) || size.cols > nCols / (1 - fc) || size.rows < nRows * (1 - fr) || size.rows > nRows / (1 - fr)) continue;
    const map = homography([[0, 0], [size.cols, 0], [size.cols, size.rows], [0, size.rows]], [TL, D, BR, BL]);
    if (map) candidates.push({ size, map, score: sizeScore(bits, width, height, map, size.cols, size.rows) });
  }
  candidates.sort((a, b) => b.score - a.score);
  const read = (c) => {
    const grid = sampleGrid(bits, width, height, c.size.cols, c.size.rows, c.map);
    const text = grid && decodeDataMatrixGrid(grid, c.size);
    return text ? { text, rows: c.size.rows, cols: c.size.cols } : null;
  };
  for (const c of candidates.slice(0, MAX_SCORE_TRIES)) {
    if (c.score < 0.85) break;
    const r = read(c);
    if (r) return r;
  }
  for (const c of candidates) {
    const found = searchCorner(bits, width, height, c.size, TL, BR, BL, D, extent);
    if (found.score < 0.8) continue;
    const r = read({ size: c.size, map: found.map });
    if (r) return r;
  }
  return null;
}

export function decodeDataMatrixBits(bits, width, height, ctx = {}) {
  const minSize = Math.max(10, Math.round(Math.min(width, height) / 80));
  for (const comp of darkComponents(bits, width, height, { minSize })) {
    if (comp.area > width * height * 0.5) continue;
    ctx.tried = (ctx.tried ?? 0) + 1;
    const r = readComponent(bits, width, height, comp);
    if (r) return r;
  }
  return null;
}

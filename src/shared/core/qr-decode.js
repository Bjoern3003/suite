import { toGray, binarize } from './qr-binarize.js';
import { findFinders, findTriples, findAlignment, findAlignments } from './qr-finder.js';
import { homography, sampleMatrix, timingScore } from './qr-sample.js';
import { readFormat, readVersion, extractData } from './qr-matrix.js';
import { parseSegments } from './qr-bits.js';
import { QR_LEVELS, dimensionOf, alignmentPositions } from './qr-tables.js';

const MAX_TRIPLES = 4;

function refineWithAlignment(bits, width, height, triple, version, start) {
  const dim = dimensionOf(version);
  const { tl, tr, bl } = triple;
  const pos = alignmentPositions(version);
  const last = pos.at(-1);
  const spots = [];
  for (const j of pos) for (const i of pos) if (!((i === 6 && j === 6) || (i === 6 && j === last) || (i === last && j === 6))) spots.push([i + 0.5, j + 0.5]);
  spots.sort((a, b) => Math.hypot(a[0] - (last + 0.5), a[1] - (last + 0.5)) - Math.hypot(b[0] - (last + 0.5), b[1] - (last + 0.5)));
  let map = start;
  let src = [[3.5, 3.5], [dim - 3.5, 3.5], [3.5, dim - 3.5]];
  let dst = [[tl.x, tl.y], [tr.x, tr.y], [bl.x, bl.y]];
  for (const [u, v] of spots) {
    const first = src.length === 3;
    const [ex, ey] = map(u, v);
    const [ox, oy] = map(u + 1, v);
    const [px, py] = map(u, v + 1);
    const axes = { ux: ox - ex, uy: oy - ey, vx: px - ex, vy: py - ey };
    let ap = null;
    if (first) {
      for (const reach of [6, 12, 24]) {
        let best = 0.8;
        for (const cand of findAlignments(bits, width, height, ex, ey, axes, reach, 8)) {
          const m = homography([...src, [u, v]], [...dst, [cand.x, cand.y]]);
          const score = m ? timingScore(bits, width, height, dim, m) : 0;
          if (score > best) { best = score; ap = cand; }
        }
        if (ap) break;
      }
      if (!ap) return map;
    } else {
      for (const reach of [3, 6]) { ap = findAlignment(bits, width, height, ex, ey, axes, reach); if (ap) break; }
      if (!ap) continue;
    }
    src = [...src, [u, v]];
    dst = [...dst, [ap.x, ap.y]];
    map = homography(src, dst) ?? map;
  }
  return map;
}

function tryVersion(bits, width, height, triple, version) {
  const dim = dimensionOf(version);
  const { tl, tr, bl } = triple;
  const corner = [tr.x + bl.x - tl.x, tr.y + bl.y - tl.y];
  const from = [[3.5, 3.5], [dim - 3.5, 3.5], [3.5, dim - 3.5], [dim - 3.5, dim - 3.5]];
  let map = homography(from, [[tl.x, tl.y], [tr.x, tr.y], [bl.x, bl.y], corner]);
  if (!map) return null;
  if (version >= 2) map = refineWithAlignment(bits, width, height, triple, version, map);
  const matrix = sampleMatrix(bits, width, height, dim, map);
  if (!matrix) return null;
  if (version >= 7) {
    const real = readVersion(matrix, dim);
    if (real && real !== version) return { retry: real };
  }
  for (const f of readFormat(matrix, dim)) {
    const data = extractData(matrix, version, f.level, f.mask);
    if (!data) continue;
    const parsed = parseSegments(data, version);
    if (parsed) return { text: parsed.text, version, level: QR_LEVELS[f.level], mask: f.mask };
  }
  return null;
}

export function decodeQrBits(bits, width, height, ctx = {}) {
  const finders = findFinders(bits, width, height);
  if (finders.length < 3) return null;
  const triples = findTriples(finders).slice(0, MAX_TRIPLES);
  ctx.tried = (ctx.tried ?? 0) + triples.length;
  for (const triple of triples) {
    const tried = new Set();
    const order = [-2, -1, 0, 1, 2].map((d) => Math.round(triple.estimate) + d).sort((x, y) => Math.abs(x - triple.estimate) - Math.abs(y - triple.estimate));
    while (order.length) {
      const v = order.shift();
      if (v < 1 || v > 40 || tried.has(v)) continue;
      tried.add(v);
      const r = tryVersion(bits, width, height, triple, v);
      if (r?.retry) order.unshift(r.retry);
      else if (r) return r;
    }
  }
  return null;
}

export function decodeQr(image) {
  const { gray, width, height } = toGray(image);
  if (width < 21 || height < 21) return null;
  return decodeQrBits(binarize(gray, width, height), width, height) ?? decodeQrBits(binarize(gray, width, height, { mode: 'global' }), width, height);
}

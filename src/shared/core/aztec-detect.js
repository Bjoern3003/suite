import { convexHull, minAreaRect } from './cc-label.js';
import { sampleGrid } from './qr-sample.js';
import { aztecMatrixSize, modeMessagePositions, orientationMarks, parseModeMessage, decodeAztecGrid } from './aztec-decode.js';

const MAX_CANDIDATES = 12;
const TWEAKS = (() => {
  const out = [];
  for (const scale of [1, 0.99, 1.01, 0.98, 1.02, 0.97, 1.03]) for (const deg of [0, 0.6, -0.6, 1.2, -1.2, 1.8, -1.8]) out.push([scale, (deg * Math.PI) / 180]);
  return out.sort((p, q) => Math.abs(p[0] - 1) * 40 + Math.abs(p[1]) * 40 - (Math.abs(q[0] - 1) * 40 + Math.abs(q[1]) * 40));
})();

function sevenRuns(bits, width, height, x, y, dx, dy) {
  if (!bits[y * width + x]) return null;
  const run = (sx, sy, sdx, sdy) => {
    const counts = [];
    let px = sx; let py = sy;
    let color = bits[py * width + px];
    let len = 0;
    for (;;) {
      px += sdx; py += sdy;
      if (px < 0 || py < 0 || px >= width || py >= height) return null;
      const c = bits[py * width + px];
      if (c === color) { len++; continue; }
      counts.push(len);
      len = 1; color = c;
      if (counts.length === 4) return counts;
    }
  };
  const back = run(x, y, -dx, -dy);
  const fwd = run(x, y, dx, dy);
  if (!back || !fwd) return null;
  const center = back[0] + 1 + fwd[0];
  const runs = [back[3], back[2], back[1], center, fwd[1], fwd[2], fwd[3]];
  const mean = runs.reduce((a, b) => a + b, 0) / 7;
  if (mean < 1.2 || runs.some((r) => Math.abs(r - mean) > Math.max(mean * 0.3, 0.9))) return null;
  return { mean, centerOffset: (fwd[0] - back[0]) / 2 };
}

function findBullseyes(bits, width, height) {
  const found = [];
  const failed = [];
  const step = Math.max(1, Math.round(height / 360));
  for (let y = Math.floor(step / 2); y < height; y += step) {
    const row = y * width;
    let x = 0;
    while (x < width) {
      if (!bits[row + x]) { x++; continue; }
      const s = x;
      while (x < width && bits[row + x]) x++;
      const cx = Math.floor((s + x - 1) / 2);
      let px = cx;
      let py = y;
      let mean = 0;
      let settled = false;
      for (let it = 0; it < 5 && !settled; it++) {
        const h = sevenRuns(bits, width, height, px, py, 1, 0);
        if (!h) { mean = 0; break; }
        const nx = Math.round(px + h.centerOffset);
        const v = sevenRuns(bits, width, height, nx, py, 0, 1);
        if (!v) { mean = 0; break; }
        const ny = Math.round(py + v.centerOffset);
        settled = Math.abs(nx - px) <= 1 && Math.abs(ny - py) <= 1;
        px = nx; py = ny;
        mean = (h.mean + v.mean) / 2;
      }
      if (!settled || !mean) continue;
      if (!sevenRuns(bits, width, height, px, py, 1, 1) || !sevenRuns(bits, width, height, px, py, 1, -1)) continue;
      const cand = { x: px + 0.5, y: py + 0.5, m: mean, count: 1 };
      const near = (f) => Math.abs(f.x - cand.x) < f.m * 0.7 && Math.abs(f.y - cand.y) < f.m * 0.7;
      const same = found.find(near);
      if (same) { same.count++; continue; }
      if (failed.some(near)) continue;
      cand.dot = centerDot(bits, width, height, cand);
      if (cand.dot) { if (found.length < 200) found.push(cand); } else failed.push(cand);
    }
  }
  return found.sort((a, b) => b.count - a.count).slice(0, MAX_CANDIDATES);
}

function floodHull(bits, width, height, x0, y0, limit) {
  if (!bits[y0 * width + x0]) return null;
  const seen = new Set([y0 * width + x0]);
  const stack = [y0 * width + x0];
  const lo = new Map();
  const hi = new Map();
  while (stack.length) {
    const i = stack.pop();
    const x = i % width;
    const y = (i - x) / width;
    if (!lo.has(y) || x < lo.get(y)) lo.set(y, x);
    if (!hi.has(y) || x > hi.get(y)) hi.set(y, x);
    if (seen.size > limit) return null;
    for (const [nx, ny] of [[x - 1, y], [x + 1, y], [x, y - 1], [x, y + 1]]) {
      if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
      const j = ny * width + nx;
      if (bits[j] && !seen.has(j)) { seen.add(j); stack.push(j); }
    }
  }
  const pts = [];
  for (const [y, l] of lo) pts.push([l, y], [l, y + 1], [hi.get(y) + 1, y], [hi.get(y) + 1, y + 1]);
  return convexHull(pts);
}

function ringTwoSeed(bits, width, height, x0, y0, dx, dy, maxLen) {
  const at = (x, y) => (x < 0 || y < 0 || x >= width || y >= height ? -1 : bits[y * width + x]);
  if (at(x0, y0) !== 1) return null;
  let x = x0;
  let y = y0;
  let n = 0;
  const skip = (color) => {
    let len = 0;
    while (at(x, y) === color && n < maxLen) { x += dx; y += dy; n++; len++; }
    return len;
  };
  skip(1);
  if (!skip(0)) return null;
  const sx = x;
  const sy = y;
  const len = skip(1);
  if (!len) return null;
  return [Math.round(sx + (dx * (len - 1)) / 2), Math.round(sy + (dy * (len - 1)) / 2)];
}

const sampleAt = (bits, width, height, x, y) => {
  const px = Math.floor(x);
  const py = Math.floor(y);
  return px >= 0 && py >= 0 && px < width && py < height ? bits[py * width + px] : -1;
};

function ringScore(bits, width, height, c, X, Y, from, to) {
  let ok = 0;
  let n = 0;
  for (let d = from; d <= to; d++) {
    const want = d % 2 === 0 ? 1 : 0;
    for (let t = -d; t <= d; t++) {
      for (const [dx, dy] of d === 0 ? [[0, 0]] : [[t, -d], [t, d], [-d, t], [d, t]]) {
        const v = sampleAt(bits, width, height, c.x + dx * X[0] + dy * Y[0], c.y + dx * X[1] + dy * Y[1]);
        n++;
        if (v === want) ok++;
      }
      if (d === 0) break;
    }
  }
  return n ? ok / n : 0;
}

function marksScore(bits, width, height, c, X, Y, compact) {
  const { dark, light } = orientationMarks(compact);
  let ok = 0;
  for (const [dx, dy] of dark) ok += sampleAt(bits, width, height, c.x + dx * X[0] + dy * Y[0], c.y + dx * X[1] + dy * Y[1]) === 1 ? 1 : 0;
  for (const [dx, dy] of light) ok += sampleAt(bits, width, height, c.x + dx * X[0] + dy * Y[0], c.y + dx * X[1] + dy * Y[1]) === 0 ? 1 : 0;
  return ok;
}

function centerDot(bits, width, height, cand) {
  for (const [ox, oy] of [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, -1], [1, -1], [-1, 1]]) {
    const dx = Math.floor(cand.x) + ox;
    const dy = Math.floor(cand.y) + oy;
    if (sampleAt(bits, width, height, dx, dy) !== 1) continue;
    const dot = floodHull(bits, width, height, dx, dy, Math.ceil(cand.m * cand.m * 3) + 20);
    const dr = dot && minAreaRect(dot);
    if (!dr) continue;
    const da = Math.hypot(dr[1][0] - dr[0][0], dr[1][1] - dr[0][1]);
    const db = Math.hypot(dr[3][0] - dr[0][0], dr[3][1] - dr[0][1]);
    if (Math.min(da, db) < cand.m * 0.35 || Math.max(da, db) > cand.m * 1.7) continue;
    return { x: (dr[0][0] + dr[2][0]) / 2, y: (dr[0][1] + dr[2][1]) / 2, side: (da + db) / 2 };
  }
  return null;
}

function gridScore(bits, width, height, st, size) {
  const half = size >> 1;
  let ok = 0;
  for (let L = 0; L <= half; L += 16) {
    for (const lateral of L === 0 ? [0] : [-L, L]) {
      for (let t = -half; t <= half; t++) {
        const want = t % 2 === 0 ? 1 : 0;
        const [ax, ay] = project(st, lateral, t);
        const [bx, by] = project(st, t, lateral);
        if (sampleAt(bits, width, height, ax, ay) === want) ok++;
        if (sampleAt(bits, width, height, bx, by) === want) ok++;
      }
    }
  }
  return ok;
}

function project(st, dx, dy) {
  const w = 1 + st.g[0] * dx + st.g[1] * dy;
  return [st.c.x + (dx * st.X[0] + dy * st.Y[0]) / w, st.c.y + (dx * st.X[1] + dy * st.Y[1]) / w];
}

function refineByGrid(bits, width, height, start, size) {
  let state = { c: { ...start.c }, X: [...start.X], Y: [...start.Y], g: [0, 0] };
  let best = gridScore(bits, width, height, state, size);
  const len = Math.hypot(start.X[0], start.X[1]);
  const gUnit = 1 / size;
  const change = [
    (st, d) => { st.X[0] += d * len; }, (st, d) => { st.X[1] += d * len; }, (st, d) => { st.Y[0] += d * len; }, (st, d) => { st.Y[1] += d * len; },
    (st, d) => { st.c.x += d * len; }, (st, d) => { st.c.y += d * len; }, (st, d) => { st.g[0] += d * gUnit; }, (st, d) => { st.g[1] += d * gUnit; },
  ];
  const copy = (st) => ({ c: { ...st.c }, X: [...st.X], Y: [...st.Y], g: [...st.g] });
  for (const step of [0.02, 0.01, 0.005, 0.0025, 0.00125]) {
    for (let round = 0; round < 6; round++) {
      let improved = false;
      for (const apply of change) {
        for (const sign of [1, -1]) {
          const trial = copy(state);
          apply(trial, sign * step);
          const sc = gridScore(bits, width, height, trial, size);
          if (sc > best) { best = sc; state = trial; improved = true; break; }
        }
      }
      if (!improved) break;
    }
  }
  return state;
}

const rot = (v) => [-v[1], v[0]];

function readBullseye(bits, width, height, cand) {
  const dotCenter = cand.dot;
  if (!dotCenter) return null;
  let hull = null;
  const limit = Math.ceil(cand.m * 6);
  for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
    const seed = ringTwoSeed(bits, width, height, Math.floor(dotCenter.x), Math.floor(dotCenter.y), dx, dy, limit);
    if (seed) hull = floodHull(bits, width, height, seed[0], seed[1], Math.ceil(240 * cand.m * cand.m) + 200);
    if (hull) break;
  }
  if (!hull) return null;
  const rect = minAreaRect(hull);
  if (!rect) return null;
  const a = Math.hypot(rect[1][0] - rect[0][0], rect[1][1] - rect[0][1]);
  const b = Math.hypot(rect[3][0] - rect[0][0], rect[3][1] - rect[0][1]);
  if (Math.min(a, b) < 5 || Math.max(a, b) > Math.min(a, b) * 1.35) return null;
  const mEst = ((a + b) / 2 - dotCenter.side) / 4;
  if (!(mEst > 1.2)) return null;
  const unit = (vx, vy) => { const l = Math.hypot(vx, vy); return [(vx / l) * mEst, (vy / l) * mEst]; };
  const u = unit((rect[1][0] - rect[0][0]) + (rect[2][0] - rect[3][0]), (rect[1][1] - rect[0][1]) + (rect[2][1] - rect[3][1]));
  let v = unit((rect[3][0] - rect[0][0]) + (rect[2][0] - rect[1][0]), (rect[3][1] - rect[0][1]) + (rect[2][1] - rect[1][1]));
  if (u[0] * v[1] - u[1] * v[0] < 0) v = [-v[0], -v[1]];
  const center = { x: (rect[0][0] + rect[2][0]) / 2, y: (rect[0][1] + rect[2][1]) / 2 };
  const results = [];
  for (const compact of [false, true]) {
    let X = u; let Y = v;
    for (let k = 0; k < 4; k++, X = rot(X), Y = rot(Y)) {
      results.push({ compact, X, Y, marks: marksScore(bits, width, height, center, X, Y, compact), rings: ringScore(bits, width, height, center, X, Y, 0, compact ? 4 : 6) });
    }
  }
  const plausible = results.filter((r) => r.marks >= 11 && r.rings >= 0.88).sort((p, q) => q.marks - p.marks || q.rings - p.rings);
  for (const r of plausible) {
    const bitsMsg = modeMessagePositions(r.compact).map(([dx, dy]) => {
      let dark = 0;
      for (const [ox, oy] of [[0, 0], [-0.2, -0.2], [0.2, -0.2], [-0.2, 0.2], [0.2, 0.2]]) {
        dark += sampleAt(bits, width, height, center.x + (dx + ox) * r.X[0] + (dy + oy) * r.Y[0], center.y + (dx + ox) * r.X[1] + (dy + oy) * r.Y[1]) === 1 ? 1 : 0;
      }
      return dark >= 3 ? 1 : 0;
    });
    const mode = parseModeMessage(bitsMsg, r.compact);
    if (!mode || mode.layers < 1 || mode.layers > (r.compact ? 4 : 32)) continue;
    const size = aztecMatrixSize(mode.layers, r.compact);
    const attempt = (st) => {
      const map = (uu, vv) => project(st, uu - size / 2, vv - size / 2);
      const grid = sampleGrid(bits, width, height, size, size, map);
      return grid ? decodeAztecGrid(grid, size, mode.layers, r.compact, mode.dataWords) : null;
    };
    const done = (text) => ({ text, layers: mode.layers, compact: r.compact });
    const plain = { c: center, X: r.X, Y: r.Y, g: [0, 0] };
    let text = attempt(plain);
    if (text !== null) return done(text);
    let base = plain;
    if (!r.compact && size > 23) {
          base = refineByGrid(bits, width, height, base, size);
      text = attempt(base);
      if (text !== null) return done(text);
    }
    for (const [scale, turn] of TWEAKS) {
      const cs = Math.cos(turn);
      const sn = Math.sin(turn);
      const tx = (v) => [(v[0] * cs - v[1] * sn) * scale, (v[0] * sn + v[1] * cs) * scale];
      text = attempt({ ...base, X: tx(base.X), Y: tx(base.Y) });
      if (text !== null) return done(text);
      if (size <= 15) break;
    }
  }
  return null;
}

export function decodeAztecBits(bits, width, height, ctx = {}) {
  const cands = findBullseyes(bits, width, height);
  for (const cand of cands) {
    ctx.tried = (ctx.tried ?? 0) + 1;
    const r = readBullseye(bits, width, height, cand);
    if (r) return r;
  }
  return null;
}

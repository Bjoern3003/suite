
const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

function moduleDistance(a, b) {
  const phi = Math.abs(Math.atan2(b.y - a.y, b.x - a.x)) % (Math.PI / 2);
  const cos = Math.cos(Math.min(phi, Math.PI / 2 - phi));
  return dist(a, b) / (((a.size + b.size) / 2) * cos);
}

function finderRatio(r0, r1, r2, r3, r4) {
  const total = r0 + r1 + r2 + r3 + r4;
  if (total < 7) return 0;
  const m = total / 7;
  const tol = m * 0.65;
  if (Math.abs(r0 - m) < tol && Math.abs(r1 - m) < tol && Math.abs(r2 - 3 * m) < 3 * tol && Math.abs(r3 - m) < tol && Math.abs(r4 - m) < tol) return m;
  return 0;
}

function walk(bits, width, height, x, y, dx, dy, dir) {
  const at = (px, py) => bits[py * width + px];
  const start = at(x, y);
  const counts = [0, 0, 0];
  let state = 0;
  let px = x + dx * dir;
  let py = y + dy * dir;
  while (px >= 0 && py >= 0 && px < width && py < height) {
    const isStartColor = at(px, py) === start;
    if ((state === 1) === isStartColor) {
      state++;
      if (state === 3) break;
    }
    counts[state]++;
    px += dx * dir;
    py += dy * dir;
  }
  return counts;
}

function crossCheck(bits, width, height, x, y, dx, dy, expectTotal) {
  const back = walk(bits, width, height, x, y, dx, dy, -1);
  const fwd = walk(bits, width, height, x, y, dx, dy, 1);
  if (back[2] === 0 || fwd[2] === 0) return null;
  const r2 = back[0] + 1 + fwd[0];
  const total = back[2] + back[1] + r2 + fwd[1] + fwd[2];
  if (Math.abs(total - expectTotal) * 5 >= expectTotal * 2) return null;
  const m = finderRatio(back[2], back[1], r2, fwd[1], fwd[2]);
  if (!m) return null;
  const pos = dx ? x : y;
  const centerStart = pos - back[0];
  return { center: centerStart + r2 / 2, total, size: m };
}

export function findFinders(bits, width, height) {
  const found = [];
  const step = Math.max(1, Math.round(height / 240));
  const runStart = new Int32Array(width + 1);
  for (let y = Math.floor(step / 2); y < height; y += step) {
    let runs = 0;
    const row = y * width;
    let prev = bits[row];
    runStart[0] = 0;
    for (let x = 1; x < width; x++) {
      if (bits[row + x] !== prev) { runs++; runStart[runs] = x; prev = bits[row + x]; }
    }
    runs++;
    runStart[runs] = width;
    const firstColor = bits[row];
    for (let i = 4; i < runs; i++) {
      if ((firstColor ^ (i & 1)) !== 1) continue;
      const r0 = runStart[i - 3] - runStart[i - 4];
      const r1 = runStart[i - 2] - runStart[i - 3];
      const r2 = runStart[i - 1] - runStart[i - 2];
      const r3 = runStart[i] - runStart[i - 1];
      const r4 = runStart[i + 1] - runStart[i];
      const m = finderRatio(r0, r1, r2, r3, r4);
      if (!m) continue;
      const total = r0 + r1 + r2 + r3 + r4;
      const cx = runStart[i - 2] + r2 / 2;
      const v = crossCheck(bits, width, height, Math.floor(cx), y, 0, 1, total);
      if (!v) continue;
      const cy = v.center;
      const h = crossCheck(bits, width, height, Math.floor(cx), Math.min(height - 1, Math.max(0, Math.floor(cy))), 1, 0, total);
      if (!h) continue;
      const size = (v.size + h.size) / 2;
      const cand = { x: h.center, y: cy, size, count: 1 };
      const same = found.find((f) => Math.abs(f.x - cand.x) < f.size && Math.abs(f.y - cand.y) < f.size && Math.abs(f.size - size) < f.size * 0.5);
      if (same) {
        const n = same.count;
        same.x = (same.x * n + cand.x) / (n + 1);
        same.y = (same.y * n + cand.y) / (n + 1);
        same.size = (same.size * n + size) / (n + 1);
        same.count++;
      } else if (found.length < 400) found.push(cand);
    }
  }
  return found;
}

function ordered(p, q, r) {
  const d = [dist(q, r), dist(p, r), dist(p, q)];
  const k = d.indexOf(Math.max(...d));
  const tl = [p, q, r][k];
  const [a, b] = [p, q, r].filter((_, i) => i !== k);
  const cross = (a.x - tl.x) * (b.y - tl.y) - (a.y - tl.y) * (b.x - tl.x);
  return cross > 0 ? { tl, tr: a, bl: b } : { tl, tr: b, bl: a };
}

export function findTriples(finders) {
  const strong = finders.filter((f) => f.count >= 2);
  const pool = (strong.length >= 3 ? strong : finders).slice().sort((a, b) => b.count - a.count).slice(0, 12);
  const out = [];
  for (let i = 0; i < pool.length; i++) {
    for (let j = i + 1; j < pool.length; j++) {
      for (let k = j + 1; k < pool.length; k++) {
        const sizes = [pool[i].size, pool[j].size, pool[k].size];
        if (Math.max(...sizes) > Math.min(...sizes) * 2.6) continue;
        const { tl, tr, bl } = ordered(pool[i], pool[j], pool[k]);
        const a = dist(tl, tr);
        const b = dist(tl, bl);
        if (Math.min(a, b) < Math.max(a, b) * 0.55) continue;
        const cos = ((tr.x - tl.x) * (bl.x - tl.x) + (tr.y - tl.y) * (bl.y - tl.y)) / (a * b);
        if (Math.abs(cos) > 0.5) continue;
        const size = (tl.size + tr.size + bl.size) / 3;
        const modules = (moduleDistance(tl, tr) + moduleDistance(tl, bl)) / 2;
        if (modules < 9.5 || modules > 175) continue;
        const estimate = (modules - 10) / 4;
        const version = Math.max(1, Math.min(40, Math.round(estimate)));
        const dev = Math.abs(modules - (10 + 4 * version));
        if (dev > 3.5) continue;
        const score = dev + Math.abs(cos) * 4 + Math.abs(Math.log(a / b)) * 3 - (tl.count + tr.count + bl.count) * 0.02;
        out.push({ tl, tr, bl, version, estimate, size, score });
      }
    }
  }
  return out.sort((x, y) => x.score - y.score).map(({ score, ...t }) => t);
}

function fits5x5(at, cx, cy, { ux, uy, vx, vy }, maxWrong) {
  let wrong = 0;
  for (let j = -2; j <= 2; j++) {
    for (let i = -2; i <= 2; i++) {
      const want = Math.max(Math.abs(i), Math.abs(j)) === 1 ? 0 : 1;
      if (at(Math.floor(cx + i * ux + j * vx), Math.floor(cy + i * uy + j * vy)) !== want) wrong++;
    }
  }
  return wrong <= maxWrong;
}

export function findAlignments(bits, width, height, ex, ey, axes, reach = 7, maxWrong = 3) {
  const size = (Math.hypot(axes.ux, axes.uy) + Math.hypot(axes.vx, axes.vy)) / 2;
  const R = Math.ceil(size * reach);
  const x0 = Math.max(0, Math.floor(ex - R));
  const x1 = Math.min(width - 1, Math.ceil(ex + R));
  const y0 = Math.max(0, Math.floor(ey - R));
  const y1 = Math.min(height - 1, Math.ceil(ey + R));
  const at = (x, y) => (x < 0 || y < 0 || x >= width || y >= height ? -1 : bits[y * width + x]);
  const found = [];
  const seen = [];
  for (let y = y0; y <= y1; y++) {
    let x = x0;
    const runs = [];
    while (x <= x1) {
      const c = bits[y * width + x];
      const s = x;
      while (x <= x1 && bits[y * width + x] === c) x++;
      runs.push({ c, s, n: x - s });
    }
    for (let i = 1; i + 1 < runs.length; i++) {
      const [a, b, c] = [runs[i - 1], runs[i], runs[i + 1]];
      if (a.c !== 0 || b.c !== 1 || c.c !== 0) continue;
      const lo = size * 0.5;
      const hi = size * 1.6;
      if (a.n < lo || a.n > hi || b.n < lo || b.n > hi || c.n < lo || c.n > hi) continue;
      const cx = b.s + b.n / 2;
      let up = 0;
      let down = 0;
      const px = Math.floor(cx);
      while (at(px, y - 1 - up) === 1) up++;
      while (at(px, y + 1 + down) === 1) down++;
      const core = up + down + 1;
      if (core < lo || core > hi) continue;
      const cy = y - up + core / 2;
      let whiteU = 0;
      let whiteD = 0;
      while (at(px, y - up - 1 - whiteU) === 0) whiteU++;
      while (at(px, y + down + 1 + whiteD) === 0) whiteD++;
      if (whiteU < lo || whiteU > hi || whiteD < lo || whiteD > hi) continue;
      const m = (a.n + b.n + c.n + core + whiteU + whiteD) / 6;
      const ix = Math.floor(cx);
      const iy = Math.floor(cy);
      const near = Math.round(m);
      const ring = (dx, dy) => {
        if (at(ix + dx * near, iy + dy * near) !== 0) return false;
        for (let r = Math.round(m * 1.6); r <= Math.round(m * 2.4); r++) if (at(ix + dx * r, iy + dy * r) === 1) return true;
        return false;
      };
      if (!ring(1, 0) || !ring(-1, 0) || !ring(0, 1) || !ring(0, -1)) continue;
      if (seen.some((p) => Math.hypot(p.x - cx, p.y - cy) < size * 0.8)) continue;
      seen.push({ x: cx, y: cy });
      if (!fits5x5(at, cx, cy, axes, maxWrong)) continue;
      found.push({ x: cx, y: cy, d: Math.hypot(cx - ex, cy - ey) });
    }
  }
  return found.sort((p, q) => p.d - q.d).slice(0, 4).map(({ x, y }) => ({ x, y }));
}

export const findAlignment = (...args) => findAlignments(...args)[0] ?? null;

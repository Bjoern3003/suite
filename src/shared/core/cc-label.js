
export function convexHull(points) {
  const pts = points.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const uniq = pts.filter((p, i) => i === 0 || p[0] !== pts[i - 1][0] || p[1] !== pts[i - 1][1]);
  if (uniq.length < 3) return uniq;
  const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lower = [];
  for (const p of uniq) {
    while (lower.length >= 2 && cross(lower.at(-2), lower.at(-1), p) <= 0) lower.pop();
    lower.push(p);
  }
  const upper = [];
  for (let i = uniq.length - 1; i >= 0; i--) {
    const p = uniq[i];
    while (upper.length >= 2 && cross(upper.at(-2), upper.at(-1), p) <= 0) upper.pop();
    upper.push(p);
  }
  lower.pop();
  upper.pop();
  return lower.concat(upper);
}

export function minAreaRect(hull) {
  if (hull.length < 3) return null;
  let best = null;
  for (let i = 0; i < hull.length; i++) {
    const a = hull[i];
    const b = hull[(i + 1) % hull.length];
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (len < 1e-6) continue;
    const dx = (b[0] - a[0]) / len;
    const dy = (b[1] - a[1]) / len;
    let d0 = Infinity; let d1 = -Infinity; let n0 = Infinity; let n1 = -Infinity;
    for (const p of hull) {
      const d = p[0] * dx + p[1] * dy;
      const n = -p[0] * dy + p[1] * dx;
      if (d < d0) d0 = d; if (d > d1) d1 = d; if (n < n0) n0 = n; if (n > n1) n1 = n;
    }
    const area = (d1 - d0) * (n1 - n0);
    if (!best || area < best.area) best = { area, dx, dy, d0, d1, n0, n1 };
  }
  if (!best) return null;
  const at = (d, n) => [d * best.dx - n * best.dy, d * best.dy + n * best.dx];
  return [at(best.d0, best.n0), at(best.d1, best.n0), at(best.d1, best.n1), at(best.d0, best.n1)];
}

export function darkComponents(bits, width, height, { minSize = 12, maxCount = 8 } = {}) {
  let cap = 4096;
  let rx0 = new Int32Array(cap);
  let rx1 = new Int32Array(cap);
  let ry = new Int32Array(cap);
  let parent = new Int32Array(cap);
  let n = 0;
  const grow = () => {
    cap *= 2;
    for (const [name, old] of [['rx0', rx0], ['rx1', rx1], ['ry', ry], ['parent', parent]]) {
      const next = new Int32Array(cap);
      next.set(old);
      if (name === 'rx0') rx0 = next; else if (name === 'rx1') rx1 = next; else if (name === 'ry') ry = next; else parent = next;
    }
  };
  const find = (i) => {
    let r = i;
    while (parent[r] !== r) r = parent[r];
    for (let j = i; parent[j] !== r;) { const nx = parent[j]; parent[j] = r; j = nx; }
    return r;
  };
  let prevStart = 0;
  let prevEnd = 0;
  for (let y = 0; y < height; y++) {
    const rowStart = n;
    const base = y * width;
    let x = 0;
    while (x < width) {
      if (!bits[base + x]) { x++; continue; }
      const s = x;
      while (x < width && bits[base + x]) x++;
      if (n >= cap) grow();
      rx0[n] = s; rx1[n] = x - 1; ry[n] = y; parent[n] = n;
      n++;
    }
    let p = prevStart;
    for (let i = rowStart; i < n; i++) {
      while (p < prevEnd && rx1[p] < rx0[i] - 1) p++;
      for (let q = p; q < prevEnd && rx0[q] <= rx1[i] + 1; q++) {
        const a = find(i);
        const b = find(q);
        if (a !== b) parent[Math.max(a, b)] = Math.min(a, b);
      }
    }
    prevStart = rowStart;
    prevEnd = n;
  }
  const stats = new Map();
  for (let i = 0; i < n; i++) {
    const r = find(i);
    let s = stats.get(r);
    if (!s) { s = { area: 0, x0: width, y0: height, x1: -1, y1: -1 }; stats.set(r, s); }
    s.area += rx1[i] - rx0[i] + 1;
    if (rx0[i] < s.x0) s.x0 = rx0[i];
    if (rx1[i] > s.x1) s.x1 = rx1[i];
    if (ry[i] < s.y0) s.y0 = ry[i];
    if (ry[i] > s.y1) s.y1 = ry[i];
  }
  const chosen = [...stats.entries()]
    .filter(([, s]) => s.x1 - s.x0 + 1 >= minSize && s.y1 - s.y0 + 1 >= minSize && s.x1 - s.x0 + 1 <= width * 0.92 && s.y1 - s.y0 + 1 <= height * 0.92)
    .sort((a, b) => b[1].area - a[1].area)
    .slice(0, maxCount);
  const byRoot = new Map(chosen.map(([r]) => [r, { lo: new Int32Array(height).fill(width), hi: new Int32Array(height).fill(-1) }]));
  for (let i = 0; i < n; i++) {
    const c = byRoot.get(find(i));
    if (!c) continue;
    if (rx0[i] < c.lo[ry[i]]) c.lo[ry[i]] = rx0[i];
    if (rx1[i] > c.hi[ry[i]]) c.hi[ry[i]] = rx1[i];
  }
  return chosen.map(([r, s]) => {
    const { lo, hi } = byRoot.get(r);
    const points = [];
    for (let y = 0; y < height; y++) if (hi[y] >= 0) points.push([lo[y], y], [lo[y], y + 1], [hi[y] + 1, y], [hi[y] + 1, y + 1]);
    return { area: s.area, x0: s.x0, y0: s.y0, x1: s.x1, y1: s.y1, hull: convexHull(points) };
  });
}

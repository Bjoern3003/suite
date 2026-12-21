
const LANE = { clear: 6, step: 5, g: 24, gStep: 8, gMax: 108, same: 12 };
const ARC = 0.5523;

export function curveOf(points) {
  const out = [];
  for (let i = 1; i < points.length; i++) {
    const [x0, y0] = points[i - 1]; const [x1, y1] = points[i];
    const dx = (x1 - x0) / 2;
    out.push([[x0, y0], [x0 + dx, y0], [x1 - dx, y1], [x1, y1]]);
  }
  return out;
}

export function loopCurve(a, b, g, yb) {
  const k = 1.33 * g;
  return [[a, [a[0] + k, a[1]], [a[0] + k, yb], [a[0], yb]], [[a[0], yb], [b[0], yb]], [[b[0], yb], [b[0] - k, yb], [b[0] - k, b[1]], b]];
}

function turnCurve(x, y0, y1, g) {
  const r = Math.sign(y1 - y0) * Math.min(Math.abs(g), Math.abs(y1 - y0) / 2); const q = 1 - ARC;
  const out = [[[x, y0], [x + g * ARC, y0], [x + g, y0 + r * q], [x + g, y0 + r]]];
  if (Math.abs(y1 - y0 - 2 * r) > 0.5) out.push([[x + g, y0 + r], [x + g, y1 - r]]);
  out.push([[x + g, y1 - r], [x + g, y1 - r * q], [x + g * ARC, y1], [x, y1]]);
  return out;
}

export function pathOf(curve, a = null, b = null) {
  const c = curve.map((s) => s.slice());
  const move = (s, end, ctrl, p) => { const d = [p[0] - s[end][0], p[1] - s[end][1]]; s[end] = p; if (s.length === 4) s[ctrl] = [s[ctrl][0] + d[0], s[ctrl][1] + d[1]]; };
  if (a) move(c[0], 0, 1, a);
  if (b) { const s = c[c.length - 1]; move(s, s.length - 1, 2, b); }
  return `M${c[0][0][0]},${c[0][0][1]} ${c.map((s) => `${s.length === 4 ? 'C' : 'L'}${s.slice(1).map((p) => `${p[0]},${p[1]}`).join(' ')}`).join(' ')}`;
}

function freeOf(taken) {
  const out = []; let lo = -Infinity;
  for (const [a, b] of taken.sort((p, q) => p[0] - q[0])) { if (a >= lo) out.push([lo, a]); lo = Math.max(lo, b); }
  out.push([lo, Infinity]);
  return out;
}

export function routeLines(lines, cols, fixed = []) {
  const plans = lines.map((l, i) => {
    const ga = l.ca + (l.sa === 'r' ? 1 : 0); const gb = l.cb + (l.sb === 'r' ? 1 : 0);
    const dir = Math.sign(gb - ga);
    return { l, i, dir, from: Math.min(ga, gb), to: Math.max(ga, gb) - 1, turnA: dir !== (l.sa === 'r' ? 1 : -1), turnB: dir !== (l.sb === 'r' ? -1 : 1), lane: null, gA: 0, gB: 0 };
  });
  const lanes = [];
  for (const p of plans.filter((q) => q.dir).sort((a, b) => (a.to - a.from) - (b.to - b.from) || Math.abs(a.l.y1 - a.l.y2) - Math.abs(b.l.y1 - b.l.y2) || a.i - b.i)) {
    const { y1, y2, src } = p.l;
    const near = lanes.filter((q) => q.from <= p.to + 1 && q.to >= p.from - 1);
    const taken = near.filter((q) => q.src !== src).map((q) => [q.y - LANE.step, q.y + LANE.step]);
    for (let c = p.from; c <= p.to; c++) for (const [t, b] of cols[c].boxes) taken.push([t - LANE.clear, b + LANE.clear]);
    const own = near.filter((q) => q.src === src).map((q) => q.y);
    let best = null;
    for (const [lo, hi] of freeOf(taken)) {
      const at = [lo, hi, y1, y2, ...own, ...(hi - lo < 4 * LANE.step ? [Math.round((lo + hi) / 2)] : [])];
      for (const y of at) {
        if (!Number.isFinite(y) || y < lo || y > hi) continue;
        const cost = Math.abs(y1 - y) + Math.abs(y2 - y) - (own.includes(y) ? LANE.same : 0);
        if (!best || cost < best.cost) best = { y, cost };
      }
    }
    p.lane = best.y;
    lanes.push({ y: p.lane, from: p.from, to: p.to, src });
  }
  const turns = [];
  for (const p of plans) {
    const add = (which, side, x, y0, y1) => turns.push({ p, which, sign: side === 'r' ? 1 : -1, x, lo: Math.min(y0, y1), hi: Math.max(y0, y1), src: p.l.src });
    if (!p.dir) { if (p.l.sa === p.l.sb) add('gA', p.l.sa, p.l.x1, p.l.y1, p.l.y2); continue; }
    if (p.turnA) add('gA', p.l.sa, p.l.x1, p.l.y1, p.lane);
    if (p.turnB) add('gB', p.l.sb, p.l.x2, p.l.y2, p.lane);
  }
  const used = fixed.map((f) => ({ ...f, src: null }));
  const steps = [];
  for (const off of [0, LANE.gStep / 2]) for (let g = LANE.g + off; g <= LANE.gMax; g += LANE.gStep) steps.push(g);
  for (const t of turns.sort((a, b) => (a.hi - a.lo) - (b.hi - b.lo) || a.p.i - b.p.i)) {
    const near = used.filter((u) => u.src !== t.src && u.lo < t.hi + 2 && u.hi > t.lo - 2);
    let best = null;
    for (const g of steps) {
      const x = t.x + t.sign * g;
      const hits = near.reduce((n, u) => n + (Math.abs(u.x - x) < LANE.gStep / 2 ? 1 : 0), 0);
      if (!best || hits < best.hits) best = { g, x, hits };
      if (!hits) break;
    }
    t.p[t.which] = t.sign * best.g;
    used.push({ x: best.x, lo: t.lo, hi: t.hi, src: t.src });
  }
  return plans.map((p) => {
    const { x1, y1, x2, y2 } = p.l;
    if (!p.dir) return p.l.sa === p.l.sb ? turnCurve(x1, y1, y2, p.gA) : curveOf([[x1, y1], [x2, y2]]);
    const enter = p.dir > 0 ? cols[p.from].left : cols[p.to].right;
    const leave = p.dir > 0 ? cols[p.to].right : cols[p.from].left;
    return [
      ...(p.turnA ? turnCurve(x1, y1, p.lane, p.gA) : curveOf([[x1, y1], [enter, p.lane]])),
      ...(enter === leave ? [] : [[[enter, p.lane], [leave, p.lane]]]),
      ...(p.turnB ? turnCurve(x2, y2, p.lane, p.gB).reverse().map((s) => s.slice().reverse()) : curveOf([[leave, p.lane], [x2, y2]])),
    ];
  });
}

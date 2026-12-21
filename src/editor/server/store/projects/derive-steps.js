
export const STEP_LIMITS = { count: 400, size: 256 * 1024, total: 8 * 1024 * 1024 };

const isMap = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);
const TOO_BIG = Symbol('zu groß');

export function deltaOf(a, b, max = STEP_LIMITS.size) {
  let size = 0;
  const count = (n) => { size += n; if (size > max) throw TOO_BIG; };
  const text = (v) => JSON.stringify(v) ?? '';
  const replaced = (x, y) => { count(text(x).length + text(y).length); return { r: [x, y] }; };
  const diff = (x, y) => {
    if (x === y) return null;
    if (!isMap(x) || !isMap(y)) return text(x) === text(y) ? null : replaced(x, y);
    const kx = Object.keys(x);
    const ky = Object.keys(y);
    const rem = [];
    const add = [];
    const both = [];
    kx.forEach((k, i) => { if (Object.hasOwn(y, k)) both.push(k); else { count(k.length + text(x[k]).length); rem.push([i, k, x[k]]); } });
    let n = 0;
    let sameOrder = true;
    ky.forEach((k, i) => { if (Object.hasOwn(x, k)) { if (both[n++] !== k) sameOrder = false; } else { count(k.length + text(y[k]).length); add.push([i, k, y[k]]); } });
    if (!sameOrder) return replaced(x, y);
    const ch = [];
    for (const k of both) { const d = diff(x[k], y[k]); if (d) { count(k.length); ch.push([k, d]); } }
    return ch.length || rem.length || add.length ? { ch, rem, add } : null;
  };
  try {
    return { delta: diff(a, b), size };
  } catch (e) { if (e === TOO_BIG) return null; throw e; }
}

export function applyDelta(value, d, fwd) {
  if (d.r) return d.r[fwd ? 1 : 0];
  const drop = new Set((fwd ? d.rem : d.add).map(([, k]) => k));
  const put = fwd ? d.add : d.rem;
  const changed = new Map(d.ch);
  const out = [];
  let p = 0;
  const fill = () => { while (p < put.length && put[p][0] === out.length) { out.push([put[p][1], put[p][2]]); p++; } };
  for (const [k, v] of Object.entries(value)) {
    if (drop.has(k)) continue;
    fill();
    out.push([k, changed.has(k) ? applyDelta(v, changed.get(k), fwd) : v]);
  }
  fill();
  return Object.fromEntries(out);
}

export class StepStore {
  constructor(limits = STEP_LIMITS) { this.limits = limits; this.map = new Map(); this.size = 0; }
  static key(a, b) { return a < b ? `${a}|${b}` : `${b}|${a}`; }
  note(a, va, b, vb) {
    if (a === b) return;
    const key = StepStore.key(a, b);
    const old = this.map.get(key);
    if (old) { this.map.delete(key); this.map.set(key, old); return; }
    const x = deltaOf(va, vb, this.limits.size);
    if (!x) return;
    this.map.set(key, { from: a, to: b, ...x });
    this.size += x.size;
    while (this.map.size > this.limits.count || this.size > this.limits.total) {
      const [k, e] = this.map.entries().next().value;
      this.map.delete(k);
      this.size -= e.size;
    }
  }
  go(a, va, b) {
    const next = new Map();
    const link = (from, to, key, e) => (next.get(from) ?? next.set(from, []).get(from)).push({ to, key, e });
    for (const [key, e] of this.map) { link(e.from, e.to, key, e); link(e.to, e.from, key, e); }
    const via = new Map([[a, null]]);
    const queue = [a];
    for (let i = 0; i < queue.length && !via.has(b); i++) {
      for (const x of next.get(queue[i]) ?? []) if (!via.has(x.to)) { via.set(x.to, { at: queue[i], ...x }); queue.push(x.to); }
    }
    if (!via.get(b)) return null;
    const path = [];
    for (let x = via.get(b); x; x = via.get(x.at)) path.unshift(x);
    let v = va;
    for (const { at, key, e } of path) {
      if (e.delta) v = applyDelta(v, e.delta, e.from === at);
      this.map.delete(key); this.map.set(key, e);
    }
    return v;
  }
}

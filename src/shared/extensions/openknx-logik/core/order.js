
const MANY = 200;

export function crossings(links, y) {
  const gaps = new Map();
  for (const l of links) if (l.gap != null) (gaps.get(l.gap) ?? gaps.set(l.gap, []).get(l.gap)).push([y.get(l.a) + l.oa, y.get(l.b) + l.ob]);
  let sum = 0;
  for (const list of gaps.values()) {
    list.sort((p, q) => p[0] - q[0] || p[1] - q[1]);
    const seen = [];
    for (const [, r] of list) {
      let lo = 0; let hi = seen.length;
      while (lo < hi) { const m = (lo + hi) >> 1; if (seen[m] <= r) lo = m + 1; else hi = m; }
      sum += seen.length - lo;
      seen.splice(lo, 0, r);
    }
  }
  return sum;
}
const lengthOf = (links, y) => links.reduce((s, l) => s + Math.abs(y.get(l.a) + l.oa - y.get(l.b) - l.ob), 0);

function neighbours(cols, links) {
  const nb = new Map(cols.flat().map((id) => [id, []]));
  for (const l of links) { nb.get(l.a).push({ id: l.b, d: l.ob - l.oa }); nb.get(l.b).push({ id: l.a, d: l.oa - l.ob }); }
  return nb;
}
function place(col, want, size, gapY, y) {
  const blocks = []; let before = 0;
  for (const id of col) {
    let b = { sum: want.get(id) - before, n: 1, ids: [[id, before]] };
    before += size.get(id) + gapY;
    while (blocks.length && blocks[blocks.length - 1].sum / blocks[blocks.length - 1].n > b.sum / b.n) { const p = blocks.pop(); b = { sum: p.sum + b.sum, n: p.n + b.n, ids: p.ids.concat(b.ids) }; }
    blocks.push(b);
  }
  for (const b of blocks) { const at = Math.round(b.sum / b.n); for (const [id, off] of b.ids) y.set(id, at + off); }
}
function sweep({ cols, size, gapY }, nb, y, pass, sort) {
  for (const col of pass % 2 ? cols.slice().reverse() : cols) {
    const want = new Map(col.map((id) => { const n = nb.get(id); return [id, n.length ? n.reduce((s, m) => s + y.get(m.id) + m.d, 0) / n.length : y.get(id)]; }));
    if (sort) col.sort((a, b) => want.get(a) - want.get(b));
    place(col, want, size, gapY, y);
  }
}

export function orderColumns(g) {
  const { cols, links, size, gapY, passes = 12 } = g;
  const nb = neighbours(cols, links);
  const first = cols.map((col) => col.slice());
  let best = null;
  const run = (begin, swap) => {
    cols.forEach((col, i) => { col.splice(0, col.length, ...begin[i]); });
    const y = new Map();
    for (const col of cols) { let top = 0; for (const id of col) { y.set(id, top); top += size.get(id) + gapY; } }
    const keep = () => { const c = crossings(links, y); const len = lengthOf(links, y); if (!best || c < best.c || (c === best.c && len < best.len)) best = { c, len, y: new Map(y), cols: cols.map((col) => col.slice()) }; return c; };
    keep();
    for (const pass of [0, 1]) { sweep(g, nb, y, pass, false); keep(); }
    for (let pass = 0; pass < passes; pass++) { sweep(g, nb, y, pass, true); if (keep() && swap && swapNeighbours(g, y)) keep(); }
  };
  run(first, true);
  if (best.c && links.length <= MANY) run(first, false);
  if (best.c && links.length <= MANY) run(first.map((col) => col.slice().reverse()), true);
  cols.forEach((col, i) => { col.splice(0, col.length, ...best.cols[i]); });
  return best.y;
}

function swapNeighbours({ cols, links, size }, y) {
  const left = new Map(cols.flat().map((id) => [id, []])); const right = new Map(cols.flat().map((id) => [id, []]));
  for (const l of links) if (l.gap != null) { right.get(l.a).push([l.b, l.ob]); left.get(l.b).push([l.a, l.oa]); }
  const count = (up, low) => {
    let now = 0; let then = 0;
    for (const side of [left, right]) {
      const ls = side.get(low);
      if (ls.length) for (const [id, o] of side.get(up)) { const u = y.get(id) + o; for (const [m, p] of ls) { const l = y.get(m) + p; if (u > l) now++; else if (u < l) then++; } }
    }
    return [now, then];
  };
  let any = false;
  for (let round = 0; round < 4; round++) {
    let changed = false;
    for (const col of cols) {
      for (let i = 1; i < col.length; i++) {
        const up = col[i - 1]; const low = col[i];
        const [now, then] = count(up, low);
        if (then > now || (then === now && !(now && round % 2))) continue;
        const top = y.get(up); const bottom = y.get(low) + size.get(low);
        y.set(low, top); y.set(up, bottom - size.get(up));
        col[i - 1] = low; col[i] = up; changed = true; any = true;
      }
    }
    if (!changed && round % 2) break;
  }
  return any;
}

export function settle(g) {
  const { cols, links, size, gapY, start, passes = 12 } = g;
  const nb = neighbours(cols, links);
  const y = new Map();
  for (const col of cols) place(col, start, size, gapY, y);
  let best = { len: lengthOf(links, y), y: new Map(y) };
  for (let pass = 0; pass < passes; pass++) {
    sweep(g, nb, y, pass, false);
    const len = lengthOf(links, y);
    if (len < best.len) best = { len, y: new Map(y) };
  }
  return best.y;
}

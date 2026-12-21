export function counterparts(edges, id, port) {
  const out = [];
  for (const l of edges) {
    const e = l.edge;
    if (e.from === id && e.fromPort === port) out.push({ id: e.to, port: e.toPort, side: l.toSide, x: l.x2, y: l.y2, edge: e });
    else if (e.to === id && e.toPort === port) out.push({ id: e.from, port: e.fromPort, side: l.fromSide, x: l.x1, y: l.y1, edge: e });
  }
  return out;
}

export const nextIndex = (count, previous) => (count <= 0 ? -1 : previous == null || previous < 0 ? 0 : (previous + 1) % count);

export function farEnd(l, x, y) {
  const a = { id: l.edge.from, port: l.edge.fromPort, side: l.fromSide, x: l.x1, y: l.y1 };
  const b = { id: l.edge.to, port: l.edge.toPort, side: l.toSide, x: l.x2, y: l.y2 };
  return Math.hypot(a.x - x, a.y - y) >= Math.hypot(b.x - x, b.y - y) ? a : b;
}

export const viewFor = (k, width, height, x, y) => ({ tx: width / 2 - x * k, ty: height / 2 - y * k });

export const rideMs = (screenPx) => Math.min(1200, Math.max(300, Math.round(300 + screenPx * 0.6)));
export const ease = (p) => (p < 0.5 ? 4 * p * p * p : 1 - ((-2 * p + 2) ** 3) / 2);
export function ridePoint(p, from, start, length, pointAt) {
  const lead = Math.hypot(start.x - from.x, start.y - from.y);
  const s = ease(Math.min(1, Math.max(0, p))) * (lead + length);
  if (s < lead) { const q = s / lead; return { x: from.x + (start.x - from.x) * q, y: from.y + (start.y - from.y) * q }; }
  return pointAt(Math.min(length, s - lead));
}

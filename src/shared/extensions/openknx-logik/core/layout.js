import { orderColumns, settle } from './order.js';
import { curveOf, loopCurve, routeLines } from './route.js';

export const SIZE = { w: 240, headH: 28, rowH: 22, padB: 4, smallH: 44, gapX: 120, gapY: 22, anchor: 10, dummyH: 8, boxH: 22, stepH: 22 };

export const boxHeight = (n) => (n.steps?.length ? SIZE.boxH + (n.open ? n.steps.length * SIZE.stepH : 0) : 0);
export const boxTop = (n) => SIZE.headH + n.inputs.length * SIZE.rowH;
export const outRowTop = (n) => boxTop(n) + boxHeight(n);
export function sizeOf(n) {
  if (n.dummy) return { w: 0, h: SIZE.dummyH };
  if (n.kind === 'ch') return { w: SIZE.w, h: outRowTop(n) + SIZE.rowH + SIZE.padB };
  return { w: SIZE.w, h: SIZE.smallH };
}
export const sideOf = (port) => (port === 'O' ? 'r' : 'l');
export function portOffset(n, port) {
  const s = sizeOf(n);
  const x = sideOf(port) === 'r' ? s.w : 0;
  if (n.kind !== 'ch') return { x, y: s.h / 2 };
  if (port === 'O') return { x, y: outRowTop(n) + SIZE.rowH / 2 };
  const i = Math.max(0, n.inputs.findIndex((p) => p.key === port));
  return { x, y: SIZE.headH + i * SIZE.rowH + SIZE.rowH / 2 };
}

const LOOP = { g: 24, step: 8, lane: 6, laneStep: 4 };

export function layoutGraph(nodeList, edgeList) {
  const nodes = nodeList;
  const ids = new Set(nodes.map((n) => n.id));
  const ok = edgeList.filter((e) => ids.has(e.from) && ids.has(e.to));
  const valid = ok.filter((e) => e.from !== e.to);
  const selfs = ok.filter((e) => e.from === e.to && e.kind !== 'shared');
  const shared = valid.filter((e) => e.kind === 'shared');
  const edges = valid.filter((e) => e.kind !== 'shared');
  const out = new Map(nodes.map((n) => [n.id, []]));
  const inn = new Map(nodes.map((n) => [n.id, []]));
  for (const e of edges) { out.get(e.from).push(e.to); inn.get(e.to).push(e.from); }
  const back = new Set();
  const state = new Map();
  for (const n of nodes) {
    if (state.get(n.id)) continue;
    const stack = [[n.id, 0]];
    state.set(n.id, 1);
    while (stack.length) {
      const top = stack[stack.length - 1];
      const next = out.get(top[0])[top[1]++];
      if (next === undefined) { state.set(top[0], 2); stack.pop(); continue; }
      if (state.get(next) === 1) back.add(`${top[0]}>${next}`);
      else if (!state.get(next)) { state.set(next, 1); stack.push([next, 0]); }
    }
  }
  const isBack = (a, b) => back.has(`${a}>${b}`);
  const fwd = new Map(nodes.map((n) => [n.id, []]));
  for (const e of edges) if (!isBack(e.from, e.to)) fwd.get(e.from).push({ t: e.to, w: 1 });
  const reaches = (from, to) => {
    const seen = new Set([from]); const st = [from];
    while (st.length) for (const m of fwd.get(st.pop())) { if (m.t === to) return true; if (!seen.has(m.t)) { seen.add(m.t); st.push(m.t); } }
    return false;
  };
  const implied = new Map();
  const listeners = new Map();
  for (const s of shared) { const k = `${s.from}|${s.fromPort}`; (listeners.get(k) ?? listeners.set(k, new Set()).get(k)).add(s.to); }
  for (const s of shared) {
    const hear = listeners.get(`${s.from}|${s.fromPort}`);
    const srcs = edges.filter((q) => q.to === s.from && q.toPort === s.fromPort && !hear.has(q.from) && !isBack(q.from, q.to));
    for (const [a, w] of srcs.length ? srcs.map((q) => [q.from, 1]) : [[s.from, 0]]) { const k = `${a}>${s.to}`; implied.set(k, { a, b: s.to, w: Math.max(w, implied.get(k)?.w ?? 0) }); }
  }
  const impliedIn = new Set();
  for (const { a, b, w } of implied.values()) {
    if (a === b || reaches(b, a)) continue;
    fwd.get(a).push({ t: b, w }); impliedIn.add(b);
  }
  const layer = new Map(nodes.map((n) => [n.id, 0]));
  const indeg = new Map(nodes.map((n) => [n.id, 0]));
  for (const list of fwd.values()) for (const m of list) indeg.set(m.t, indeg.get(m.t) + 1);
  const queue = nodes.filter((n) => indeg.get(n.id) === 0).map((n) => n.id);
  while (queue.length) {
    const id = queue.shift();
    for (const m of fwd.get(id)) {
      layer.set(m.t, Math.max(layer.get(m.t), layer.get(id) + m.w));
      indeg.set(m.t, indeg.get(m.t) - 1);
      if (indeg.get(m.t) === 0) queue.push(m.t);
    }
  }
  for (const n of nodes) {
    const f = fwd.get(n.id);
    if (!inn.get(n.id).length && !impliedIn.has(n.id) && f.length) layer.set(n.id, Math.min(...f.map((m) => layer.get(m.t) - m.w)));
  }
  const minL = Math.min(0, ...layer.values());
  const cols = new Map();
  for (const n of nodes) {
    const l = layer.get(n.id) - minL;
    layer.set(n.id, l);
    if (!cols.has(l)) cols.set(l, []);
    cols.get(l).push(n);
  }
  const all = [...nodes];
  const chains = new Map();
  const links = [];
  const around = (e) => e.kind === 'shared' || isBack(e.from, e.to) || sideOf(e.toPort) === 'r';
  edges.forEach((e, k) => {
    const a = layer.get(e.from); const b = layer.get(e.to);
    if (around(e)) { links.push({ a: e.from, pa: e.fromPort, b: e.to, pb: e.toPort, gap: null }); return; }
    const ids = [];
    let prev = { id: e.from, port: e.fromPort };
    for (let l = a + 1; l < b; l++) {
      const d = { id: `~${k}:${l}`, dummy: true };
      all.push(d);
      layer.set(d.id, l);
      if (!cols.has(l)) cols.set(l, []);
      cols.get(l).push(d);
      links.push({ a: prev.id, pa: prev.port, b: d.id, pb: null, gap: l }); ids.push(d.id); prev = { id: d.id, port: null };
    }
    links.push({ a: prev.id, pa: prev.port, b: e.to, pb: e.toPort, gap: b });
    if (ids.length) chains.set(e, ids);
  });
  for (const e of shared) links.push({ a: e.from, pa: e.fromPort, b: e.to, pb: e.toPort, gap: null });
  const order = [...cols.keys()].sort((a, b) => a - b);
  const byId = new Map(all.map((n) => [n.id, n]));
  const size = new Map(all.map((n) => [n.id, sizeOf(n)]));
  for (const l of order) cols.get(l).sort((a, b) => (a.c ?? 1e6) - (b.c ?? 1e6) || String(a.id).localeCompare(String(b.id), 'de', { numeric: true }));
  const colIds = order.map((l) => cols.get(l).map((n) => n.id));
  const shape = (view) => {
    const v = new Map(all.map((n) => [n.id, view(n)]));
    const at = (id, port) => (v.get(id).dummy ? SIZE.dummyH / 2 : portOffset(v.get(id), port).y);
    return { cols: colIds, gapY: SIZE.gapY, size: new Map([...v].map(([id, n]) => [id, sizeOf(n).h])), links: links.map((k) => ({ a: k.a, oa: at(k.a, k.pa), b: k.b, ob: at(k.b, k.pb), gap: k.gap })) };
  };
  const start = orderColumns(shape((n) => (n.open ? { ...n, open: false } : n)));
  const y = settle({ ...shape((n) => n), start });
  const minY = Math.min(...y.values());
  for (const [id, v] of y) y.set(id, v - minY);
  const colL = new Map(); const colR = new Map();
  const placed = new Map();
  let left = 0;
  for (const l of order) {
    const w = Math.max(...cols.get(l).map((n) => size.get(n.id).w));
    for (const n of cols.get(l)) placed.set(n.id, { x: left, y: y.get(n.id), w: size.get(n.id).w, h: size.get(n.id).h });
    colL.set(l, left); colR.set(l, left + w);
    left += w + SIZE.gapX;
  }
  const loopOf = new Map();
  const selfBy = new Map();
  for (const e of selfs) (selfBy.get(e.from) ?? selfBy.set(e.from, []).get(e.from)).push(e);
  const below = new Map();
  for (const [id, list] of selfBy) {
    const n = byId.get(id); const b = placed.get(id);
    const row = (e) => Math.max(0, (n.inputs ?? []).findIndex((p) => p.key === e.toPort));
    list.sort((a, c) => row(a) - row(c));
    list.forEach((e, i) => { const k = list.length - 1 - i; loopOf.set(e, { g: LOOP.g + LOOP.step * k, yb: b.y + b.h + LOOP.lane + LOOP.laneStep * k }); });
    below.set(id, loopOf.get(list[0]).yb);
  }
  const lines = [...edges, ...shared, ...selfs].map((e) => {
    const a = placed.get(e.from); const b = placed.get(e.to);
    const p = portOffset(byId.get(e.from), e.fromPort); const q = portOffset(byId.get(e.to), e.toPort);
    const o = { edge: e, x1: a.x + p.x, y1: a.y + p.y, x2: b.x + q.x, y2: b.y + q.y, fromSide: sideOf(e.fromPort), toSide: sideOf(e.toPort), back: e.kind !== 'shared' && e.from !== e.to && isBack(e.from, e.to), points: null, curve: null };
    if (loopOf.has(e)) { o.loop = loopOf.get(e); o.curve = loopCurve([o.x1, o.y1], [o.x2, o.y2], o.loop.g, o.loop.yb); } else if (!around(e)) {
      const fl = layer.get(e.from); const tl = layer.get(e.to);
      o.points = [[o.x1, o.y1]];
      if (colR.get(fl) > o.x1) o.points.push([colR.get(fl), o.y1]);
      for (const id of chains.get(e) ?? []) {
        const yc = y.get(id) + SIZE.dummyH / 2; const l = layer.get(id);
        o.points.push([colL.get(l), yc], [colR.get(l), yc]);
      }
      if (colL.get(tl) < o.x2) o.points.push([colL.get(tl), o.y2]);
      o.points.push([o.x2, o.y2]);
      o.curve = curveOf(o.points);
    }
    return o;
  });
  const routed = lines.filter((l) => !l.curve);
  if (routed.length) {
    const at = new Map(order.map((l, i) => [l, i]));
    const columns = order.map((l) => ({ left: colL.get(l), right: colR.get(l), boxes: cols.get(l).map((n) => { const b = placed.get(n.id); return [b.y, below.get(n.id) ?? b.y + b.h]; }) }));
    const fixed = lines.filter((l) => l.loop).flatMap((l) => [{ x: l.x1 + l.loop.g, lo: l.y1, hi: l.loop.yb }, { x: l.x2 - l.loop.g, lo: l.y2, hi: l.loop.yb }]);
    const curves = routeLines(routed.map((l) => ({ src: `${l.edge.from}|${l.edge.fromPort}`, x1: l.x1, y1: l.y1, x2: l.x2, y2: l.y2, ca: at.get(layer.get(l.edge.from)), sa: l.fromSide, cb: at.get(layer.get(l.edge.to)), sb: l.toSide })), columns, fixed);
    routed.forEach((l, i) => { l.curve = curves[i]; });
  }
  const ext = { l: 0, t: 0, r: 0, b: 0 };
  for (const b of placed.values()) { ext.r = Math.max(ext.r, b.x + b.w); ext.b = Math.max(ext.b, b.y + b.h); }
  const reach = (x0, y0, x1, y1) => { ext.l = Math.min(ext.l, x0 - 1); ext.t = Math.min(ext.t, y0 - 1); ext.r = Math.max(ext.r, x1 + 1); ext.b = Math.max(ext.b, y1 + 1); };
  for (const l of lines) if (l.loop) reach(Math.min(1, l.x2 - l.loop.g), 1, l.x1 + l.loop.g, l.loop.yb);
  for (const l of routed) for (const [px, py] of l.curve.flat()) reach(px, py, px, py);
  const dx = -Math.floor(ext.l); const dy = -Math.floor(ext.t);
  const nodesOut = new Map();
  for (const n of nodes) { const b = placed.get(n.id); nodesOut.set(n.id, { ...b, x: b.x + dx, y: b.y + dy }); }
  for (const l of lines) {
    const mv = ([px, py]) => [px + dx, py + dy];
    l.x1 += dx; l.x2 += dx; l.y1 += dy; l.y2 += dy;
    if (l.points) l.points = l.points.map(mv);
    if (l.loop) l.loop = { g: l.loop.g, yb: l.loop.yb + dy };
    l.curve = l.curve.map((seg) => seg.map(mv));
  }
  const width = Math.ceil(ext.r) + dx;
  const height = Math.max(Math.ceil(ext.b), ...all.filter((d) => d.dummy).map((d) => placed.get(d.id).y + SIZE.dummyH)) + dy;
  return { nodes: nodesOut, edges: lines, width, height, layers: order.length };
}

import { findLine, findSegment } from './topology.js';
import { gaOf, walkGa } from './group-addresses.js';
import { findSpace, walk } from './buildings.js';
import { findFunction, findTrade, walkFunctions, walkTrades } from './functions.js';

const ROOT = { kind: 'root' };
const spaceSel = (id) => ({ kind: 'space', space: id });
const gaSel = (id) => ({ kind: 'ga', ga: id });
const keyOf = (sel) => (sel.kind === 'fga' ? `fga:${sel.func}:${sel.ga}` : `${sel.kind}:${sel[sel.kind]}`);

const KINDS = {
  space: { has: (p, s) => !!findSpace(p.buildings, s.space), top: () => ROOT },
  ga: { has: (p, s) => !!gaOf(p.groupAddresses, s.ga), top: () => ROOT },
  func: { has: (p, s) => !!findFunction(p.buildings, s.func), top: () => ROOT },
  fga: { has: (p, s) => !!findFunction(p.buildings, s.func)?.func.groupAddresses?.some((r) => r.ga === s.ga) && gaOf(p.groupAddresses, s.ga)?.level === 'ga', top: (s) => ({ kind: 'func', func: s.func }) },
  trade: { has: (p, s) => !!findTrade(p.trades, s.trade), top: () => ({ kind: 'trades' }) },
};

function walkNodes(project, fn) {
  walk(project.buildings, (s, parent) => fn(`space:${s.id}`, () => (parent ? spaceSel(parent.id) : ROOT)));
  walkGa(project.groupAddresses, (n, level, main, middle, chain) => {
    const up = chain ? chain.at(-1) : level === 'main' ? null : level === 'ga' ? middle ?? main : main;
    fn(`ga:${n.id}`, () => (up ? gaSel(up.id) : ROOT));
  });
  walkFunctions(project.buildings, (f, space) => {
    fn(`func:${f.id}`, () => spaceSel(space.id));
    for (const r of f.groupAddresses ?? []) fn(`fga:${f.id}:${r.ga}`, () => ({ kind: 'func', func: f.id }));
  });
  walkTrades(project.trades, (tr, parent) => fn(`trade:${tr.id}`, () => (parent ? { kind: 'trade', trade: parent.id } : { kind: 'trades' })));
}

export function noteGone(gone, before, after) {
  if (!before || !after || before === after) return gone;
  const now = new Set();
  walkNodes(after, (key) => now.add(key));
  walkNodes(before, (key, parent) => { if (!now.has(key)) gone.set(key, parent()); });
  return gone;
}

export function parentsOf(project, sel) {
  if (!KINDS[sel?.kind]) return [];
  const up = new Map();
  walkNodes(project, (key, parent) => up.set(key, parent));
  const list = [];
  for (let at = up.get(keyOf(sel))?.(); at && at.kind !== 'root'; at = up.get(keyOf(at))?.()) list.push(at);
  return list;
}

export function nearestSel(project, sel, { gone = new Map(), all = false } = {}) {
  if ((sel?.kind === 'line' || sel?.kind === 'segment') && typeof sel.line === 'string') {
    const line = findLine(project.topology, sel.line);
    if (line) return sel.kind === 'line' || findSegment(line, sel.segment) ? sel : { kind: 'line', line: sel.line };
    const area = `${sel.line.split('.')[0]}.0`;
    return { kind: 'line', line: findLine(project.topology, area) ? area : '0.0' };
  }
  let at = sel;
  while (KINDS[at?.kind] && !KINDS[at.kind].has(project, at)) {
    const up = gone.get(keyOf(at)) ?? (all ? KINDS[at.kind].top(at) : null);
    if (!up) return sel;
    at = up;
  }
  return at;
}

const SEL_OF = {
  line: (line, sub, no) => (sub === 'seg' ? { kind: 'segment', line, segment: +no } : { kind: 'line', line }),
  space: spaceSel,
  ga: gaSel,
  func: (func, sub, ga) => (sub === 'ga' ? { kind: 'fga', func, ga } : { kind: 'func', func }),
  trade: (id) => ({ kind: 'trade', trade: id }),
};
const pathOf = (sel) => (sel.kind === 'root' ? '' : sel.kind === 'trades' ? '/trades' : `/${sel.kind}/${sel[sel.kind]}`);

export function nearestHash(project, hash, prjId, opts) {
  const base = `#/prj/${prjId}`;
  if (typeof hash !== 'string' || !hash.startsWith(`${base}/`)) return hash;
  return base + hash.slice(base.length).replace(/(^|\/lower)\/(line|space|ga|func|trade)\/([^/]+)(?:\/(seg|ga)\/([^/]+))?(?:\/tab\/[^/]+)?(\/view\/[a-z]+)?(?=\/|$)/g, (all, pre, kind, id, sub, no, view = '') => {
    const sel = SEL_OF[kind](id, sub, no);
    const to = nearestSel(project, sel, opts);
    if (to === sel) return all;
    return `${pre}${pathOf(to)}${to.kind === 'root' && kind === 'ga' ? '/view/groups' : view}`;
  });
}

const halfOf = (hash, pane) => { const i = hash.search(/\/lower(?=\/|$)/); return pane === 'lower' ? (i < 0 ? '' : hash.slice(i)) : i < 0 ? hash : hash.slice(0, i); };

export function nearestStep(project, { hash, place }, prjId, opts) {
  const to = nearestHash(project, hash, prjId, opts);
  if (to === hash) return {};
  return { hash: to, ...(place && halfOf(to, place.pane) !== halfOf(hash, place.pane) && { place: undefined }) };
}

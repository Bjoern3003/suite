import { compileQuery } from '../../../core/search-query.js';

const filled = (list) => list.filter((x) => x != null && x !== '');

export function nodeValues(n, key, stepTexts) {
  if (key === 'nr') return filled([n.kind === 'ch' ? n.c : n.kind === 'ko' ? n.number : undefined]);
  if (key === 'name') return filled([n.name, ...(n.kind === 'ch' ? [...(n.inputs ?? []).map((p) => p.desc), n.outName] : [])]);
  if (key === 'funktion') return filled([n.kind === 'ch' ? n.fn : n.kind === 'ko' ? n.func : undefined]);
  if (key === 'ga') return filled([n.kind === 'ga' ? n.address : undefined]);
  if (key === 'schritt') return n.kind === 'ch' ? filled(stepTexts(n)) : [];
  return [];
}

export const groupGet = (g, stepTexts) => (key) => g.nodes.flatMap((n) => nodeValues(n, key, stepTexts));

export const positiveMatchers = (query, fields) => (query?.terms ?? []).filter((t) => !t.neg && !(t.kind === 'regex' && !t.re)).map((t) => compileQuery(t.raw, fields));

export function collectHits({ groups, query, fields, stepTexts, positions }) {
  if (!query || query.empty) return [];
  const subs = positiveMatchers(query, fields);
  if (!subs.length) return [];
  const out = [];
  for (const g of groups) {
    const hit = g.nodes.filter((n) => { const get = (key) => nodeValues(n, key, stepTexts); return subs.some((q) => q.match(get)); });
    if (!hit.length) continue;
    const at = positions(g);
    const pos = (n) => at.get(n.id) ?? { x: 0, y: 0 };
    hit.sort((a, b) => pos(a).x - pos(b).x || pos(a).y - pos(b).y);
    for (const n of hit) out.push({ g, n, id: n.id });
  }
  return out;
}

export const stepFirst = (hits, groupId) => (hits.length ? Math.max(0, hits.findIndex((h) => h.g.id === groupId)) : -1);

export const stepTo = (count, at, dir) => (count <= 0 ? -1 : (((at + dir) % count) + count) % count);

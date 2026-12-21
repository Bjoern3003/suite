import { mapFit } from './link-map-fit.js';
import { discriminate, functionHit, namesAgree, objectTaken, prepareList, scoreMatrix, strictScore, usesAbbrev } from './link-map-score.js';
import { REST_SCORE, REST_SMALL, restPairs, statusPairs, uniqueDptPairs } from './link-map-rest.js';
import { smallPairs } from './link-map-small.js';
import { foldWords, tokenize } from './link-map-text.js';

export { CONCEPTS, conceptOf, conceptsOf, foldWords, tokenize, tokenSim } from './link-map-text.js';
export { FIT_WEIGHT, fitWeight, mapBits, mapFit } from './link-map-fit.js';
export { CONTEXT_COM, CONTEXT_GA, conceptFactor, discriminate, OBJECT_MISS, pairScore, prepareList, statusFactor, statusLevel, textScore } from './link-map-score.js';

export const MIN_SCORE = 0.2;
export const MARGIN = 0.09;
const SOLE = 0.6;
const TAKEN = 0.9;
const BLOCK_UP = 1.3;
const BLOCK_DOWN = 0.85;
const ALT = 0.8;

const FIRM_PAIRS = 3;
const BESTAND = 'bestand';
const BROADCAST = new Set(['scene', 'alarm']);
const COHERE = 1.5;

function best2(i, js, val, free) {
  let [bj, b1, b2] = [-1, 0, 0];
  for (const j of js) {
    if (free && !free.has(j)) continue;
    const v = val(i, j);
    if (v > b1) { b2 = b1; b1 = v; bj = j; } else if (v > b2) b2 = v;
  }
  return [bj, b1, b2];
}

const minKey = (list) => list.map((x) => String(x.key)).sort()[0] ?? '';

export function suggestMapping(sources, targets, opts = {}) {
  const valid = (list) => (Array.isArray(list) ? list.filter((x) => x && typeof x === 'object' && x.key != null) : []);
  [sources, targets] = [valid(sources), valid(targets)];
  if (!sources.length || !targets.length) return [];
  const comS = sources.every((s) => s.kind === 'com');
  const comT = targets.every((t) => t.kind === 'com');
  const flip = comS !== comT ? comT : minKey(targets) < minKey(sources);
  if (!flip) return mapCore(sources, targets, opts);
  return mapCore(targets, sources, opts).map((r) => ({ ...r, source: r.target, target: r.source }));
}

function mapCore(sources, targets, { oneToOne = false, minScore = MIN_SCORE, margin = MARGIN, bestand = false } = {}) {
  const setBlock = targets.length <= REST_SMALL * sources.length;
  const T = prepareList(targets, { setBlock });
  const S = discriminate(prepareList(sources, { setBlock }), T);
  const exclusive = oneToOne || targets.every((t) => t.kind === 'com');
  const comToCom = sources.every((s) => s.kind === 'com') && targets.every((t) => t.kind === 'com');
  const mixed = sources.every((s) => s.kind === 'com') !== targets.every((t) => t.kind === 'com');
  const M = scoreMatrix(S, T);
  const sure = (b1, b2) => b1 >= (b2 > 0 ? minScore : minScore * SOLE) && b1 - b2 >= margin;
  const result = [];
  const anchors = cohere(S, T, (i, j) => M.score(i, j), minScore * SOLE);
  const back = cohere(T, S, (j, i) => M.score(i, j), minScore * SOLE);
  const firm = new Map([...anchors].map(([g, hs]) => [g, new Set(hs)]));
  const pairsOf = new Map();
  const take = (i, j, v, basis = basisOf(i, j)) => {
    result.push({ i, j, v, basis });
    const [g, h] = [S[i].channel, T[j].channel];
    if (!anchors.has(g)) anchors.set(g, new Set());
    anchors.get(g).add(h);
    const k = `${g}\u0000${h}`;
    pairsOf.set(k, (pairsOf.get(k) ?? 0) + 1);
    if (pairsOf.get(k) >= FIRM_PAIRS) { if (!firm.has(g)) firm.set(g, new Set()); firm.get(g).add(h); }
  };
  const freeS = new Set(S.keys());
  const freeT = new Set(T.keys());
  const indexT = new Map(T.map((t, j) => [t.el.key, j]));
  const indexS = new Map(S.map((x, i) => [x.el.key, i]));
  const existing = new Set();
  if (bestand) {
    for (const [i, x] of S.entries()) for (const k of x.el.linkedKeys ?? []) if (indexT.has(k)) existing.add(`${i}|${indexT.get(k)}`);
    for (const [j, t] of T.entries()) for (const k of t.el.linkedKeys ?? []) if (indexS.has(k)) existing.add(`${indexS.get(k)}|${j}`);
  }
  for (const e of [...existing].sort()) {
    const [i, j] = e.split('|').map(Number);
    if (mapFit(S[i].el, T[j].el) === 'bad') continue;
    take(i, j, 1, BESTAND);
    freeS.delete(i);
    freeT.delete(j);
  }
  const blocks = new Map();
  for (const j of T.keys()) blocks.set(T[j].channel, [...(blocks.get(T[j].channel) ?? []), j]);
  let offset = null;
  const grouped = (i, j) => {
    let v = M.score(i, j);
    if (!v) return 0;
    const up = Math.abs(S[i].status - T[j].status) >= 0.75 ? 1 : BLOCK_UP;
    const own = anchors.get(S[i].channel);
    if (own) v = own.has(T[j].channel) ? Math.min(1, v * up) : v * BLOCK_DOWN;
    const from = back.get(T[j].channel);
    if (from) v = from.has(S[i].channel) ? Math.min(1, v * up) : v * BLOCK_DOWN;
    return v;
  };
  const onOffset = (i, j) => {
    const [ns, nt] = [S[i].el.number, T[j].el.number];
    return offset !== null && Number.isFinite(ns) && Number.isFinite(nt) && nt - ns === offset;
  };
  const val = (i, j) => {
    const v = grouped(i, j);
    return v && onOffset(i, j) ? v * 1.35 + 0.1 : v;
  };
  const basisOf = (i, j) => (onOffset(i, j) ? 'abstand' : Math.abs(grouped(i, j) - M.score(i, j)) > 1e-9 ? 'gruppe' : 'text');
  for (let round = 0; round < S.length + 5 && freeS.size; round++) {
    const picks = [];
    for (const i of freeS) {
      const [bj, b1, b2] = best2(i, M.row[i], val, freeT);
      if (bj < 0 || !sure(b1, b2)) continue;
      let o = 0;
      for (const k of M.col[bj]) if (k !== i && freeS.has(k)) o = Math.max(o, val(k, bj));
      if (sure(b1, o)) picks.push([i, bj]);
    }
    if (!picks.length) {
      if (comToCom && offset === null && result.length >= 2) {
        const count = new Map();
        for (const r of result) {
          const d = T[r.j].el.number - S[r.i].el.number;
          if (Number.isFinite(d)) count.set(d, (count.get(d) ?? 0) + 1);
        }
        const [d, c] = [...count].sort((x, y) => y[1] - x[1] || x[0] - y[0])[0] ?? [null, 0];
        if (d !== null && c >= 2 && c * 2 > result.length) { offset = d; continue; }
      }
      break;
    }
    const seen = new Set();
    for (const [i, j] of picks.sort((x, y) => val(y[0], y[1]) - val(x[0], x[1]) || x[0] - y[0])) {
      const g = S[i].channel;
      if (!freeS.has(i) || !freeT.has(j) || seen.has(g)) continue;
      const own = anchors.get(g);
      const h = T[j].channel;
      const before = own ? own.has(h) : null;
      const v = val(i, j);
      freeS.delete(i);
      freeT.delete(j);
      take(i, j, v);
      if (before === true) continue;
      if (before === null || (blocks.get(h) ?? []).some((k) => freeT.has(k) && M.col[k].some((x) => freeS.has(x) && S[x].channel === g))) seen.add(g);
    }
  }
  if (!exclusive) {
    const owner = new Map();
    for (const r of result) owner.set(r.j, [...(owner.get(r.j) ?? []), r.i]);
    const soft = (i, j) => {
      const own = owner.get(j);
      if (!own) return val(i, j);
      if (own.some((k) => S[k].channel === S[i].channel)) return 0;
      return val(i, j) * TAKEN;
    };
    const late = new Map();
    for (const i of freeS) {
      const [bj, b1, b2] = best2(i, M.row[i], soft);
      if (bj >= 0 && owner.has(bj) && mixed && objectTaken(S[i], T[bj], owner.get(bj).map((k) => S[k]))) continue;
      if (bj >= 0 && sure(b1, b2)) late.set(i, [bj, b1]);
    }
    const byT = new Map();
    for (const [i, [j]] of late) byT.set(j, [...(byT.get(j) ?? []), i]);
    for (const [j, group] of byT) {
      if (group.length > 1) {
        if (new Set(group.map((i) => S[i].channel)).size < group.length) continue;
        const alt = new Set();
        for (const i of group) {
          const b = late.get(i)[1];
          for (const k of M.row[i]) if (k !== j && !owner.has(k) && soft(i, k) >= ALT * b) alt.add(k);
        }
        if (alt.size >= group.length - 1) continue;
      }
      for (const i of group) { freeS.delete(i); freeT.delete(j); take(i, j, late.get(i)[1]); }
    }
  }
  const sureOf = new Map();
  for (const r of result) sureOf.set(S[r.i].channel, (sureOf.get(S[r.i].channel) ?? 0) + 1);
  if (mixed) for (const [i, j, basis] of restPairs(S, T, M, freeS, freeT, firm, sureOf)) take(i, j, Math.min(REST_SCORE, M.score(i, j) || REST_SCORE), basis);
  if (mixed && !exclusive) for (const [i, j] of statusPairs(S, T, M, freeS, freeT, firm, sureOf, result)) { freeS.delete(i); take(i, j, Math.min(REST_SCORE, M.score(i, j) || REST_SCORE), 'rest'); }
  if (mixed && !exclusive) {
    for (const [i, j, basis] of smallPairs(S, T, M, freeS, freeT, result)) {
      const had = result.find((r) => r.i === i && r.j === j);
      if (had) { had.basis = basis; continue; }
      freeS.delete(i);
      freeT.delete(j);
      take(i, j, Math.min(REST_SCORE, M.score(i, j) || REST_SCORE), basis);
    }
  }
  for (const [i, j] of uniqueDptPairs(S, T, M, freeS, freeT, result)) take(i, j, Math.min(REST_SCORE, M.score(i, j) || REST_SCORE), 'dpt');
  const drop = new Set();
  const inBlock = (r) => result.some((o) => o !== r && !M.statusOnly(o.i, o.j) && S[o.i].channel === S[r.i].channel && T[o.j].channel === T[r.j].channel);
  for (const r of result) if (M.statusOnly(r.i, r.j) && !inBlock(r)) drop.add(r);
  if (mixed) {
    const byTarget = new Map();
    for (const r of result) if (!drop.has(r)) byTarget.set(r.j, [...(byTarget.get(r.j) ?? []), r]);
    const own = (j) => T[j].toks.filter((x) => !x.ctx);
    const chanWords = (x) => tokenize(x.el.texts?.[0] ?? '').filter((p) => !p.c && p.t.length >= 2 && !/\d/.test(p.t));
    for (const [j, rs] of byTarget) {
      if (rs.length < 2 || own(j).some((x) => x.c === 'central' || x.c2 === 'central')) continue;
      const byFn = new Map();
      for (const r of rs) { const k = foldWords(S[r.i].el.texts?.[1] ?? ''); byFn.set(k, [...(byFn.get(k) ?? []), r]); }
      for (const [k, same] of byFn) {
        if (!k || new Set(same.map((r) => S[r.i].channel)).size < 2) continue;
        if (same.every((r) => chanWords(S[r.i]).some((p) => own(j).some((q) => q.t === p.t)))) continue;
        if (same.some((r) => [...S[r.i].fnText].some((c) => BROADCAST.has(c)))) continue;
        for (const r of same) drop.add(r);
      }
    }
  }
  for (const r of result) {
    if (!mixed || (r.basis !== 'gruppe' && r.basis !== 'text') || functionHit(S[r.i], T[r.j])) continue;
    if (!namesAgree(S[r.i], T[r.j], true)) drop.add(r);
    else if (r.basis === 'gruppe' && M.score(r.i, r.j) < minScore) { r.basis = 'rest'; r.v = Math.min(r.v, REST_SCORE); }
  }
  for (const r of result) if ((r.basis === 'text' || r.basis === 'gruppe') && r.v < minScore) { r.basis = 'rest'; r.v = Math.min(r.v, REST_SCORE); }
  for (const r of result) {
    if ((r.basis !== 'text' && r.basis !== 'gruppe' && r.basis !== 'abstand') || !usesAbbrev(S[r.i], T[r.j])) continue;
    const v0 = strictScore(S[r.i], T[r.j]);
    let b2 = 0;
    for (const k of M.row[r.i]) if (k !== r.j) b2 = Math.max(b2, strictScore(S[r.i], T[k]));
    for (const k of M.col[r.j]) if (k !== r.i) b2 = Math.max(b2, strictScore(S[k], T[r.j]));
    if (!sure(v0, b2)) { r.basis = 'rest'; r.v = Math.min(r.v, REST_SCORE); }
  }
  return result.filter((r) => r.basis !== BESTAND && !drop.has(r) && M.fit(r.i, r.j) !== 'bad').map(({ i, j, v, basis }) => ({ source: S[i].el.key, target: T[j].el.key, score: Math.round(Math.min(1, v) * 1000) / 1000, fit: M.fit(i, j), basis }));
}

function cohere(S, T, score, floor) {
  const anchors = new Map();
  const bySource = new Map();
  for (const i of S.keys()) bySource.set(S[i].channel, [...(bySource.get(S[i].channel) ?? []), i]);
  for (const [g, list] of bySource) {
    if (list.length < 2) continue;
    const sum = new Map();
    const hits = new Map();
    for (const i of list) {
      const best = new Map();
      for (const j of T.keys()) {
        const v = score(i, j);
        if (v >= floor && v > (best.get(T[j].channel) ?? 0)) best.set(T[j].channel, v);
      }
      for (const [h, v] of best) { sum.set(h, (sum.get(h) ?? 0) + v); hits.set(h, (hits.get(h) ?? 0) + 1); }
    }
    const [[h1, s1] = [null, 0], [, s2] = [null, 0]] = [...sum].sort((x, y) => y[1] - x[1] || (x[0] < y[0] ? -1 : 1));
    if (h1 !== null && s2 > 0 && hits.get(h1) >= 2 && s1 >= COHERE * s2) anchors.set(g, new Set([h1]));
  }
  return anchors;
}

export function offsetMapping(sources, targets, startNumber) {
  const src = (sources ?? []).filter((s) => s.kind === 'com' && Number.isFinite(s.number)).sort((a, b) => a.number - b.number);
  if (!src.length || !Number.isFinite(startNumber)) return [];
  const byNumber = new Map();
  for (const t of targets ?? []) if (t.kind === 'com' && Number.isFinite(t.number) && !byNumber.has(t.number)) byNumber.set(t.number, t);
  const base = src[0].number;
  const out = [];
  const used = new Set();
  for (const s of src) {
    const t = byNumber.get(startNumber + s.number - base);
    if (!t || used.has(t.key)) continue;
    const fit = mapFit(s, t);
    if (fit === 'bad') continue;
    used.add(t.key);
    out.push({ source: s.key, target: t.key, score: 1, fit, basis: 'abstand' });
  }
  return out;
}

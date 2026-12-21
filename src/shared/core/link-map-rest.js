import { dptParse } from './dpt-spec.js';
import { dptsOf, fitWeight, FIT_WEIGHT } from './link-map-fit.js';
import { namesAgree, qualifierClash, statusClash } from './link-map-score.js';
import { polarityOf, tokenize } from './link-map-text.js';

export const REST_SMALL = 2;
export const REST_MIN = 2;
export const REST_SCORE = 0.15;
const UNIQUE_MIN = 2;

const LOOSE_FN = new Set(['value', 'dimRel', 'short', 'long', 'dayNight']);

function restFits(a, b, fit, small) {
  if (fit !== 'same' && fit !== 'main' && !(small && fit === 'unknown')) return false;
  if (fit === 'main' && fitWeight(a.el, b.el, fit) < FIT_WEIGHT.main) return false;
  if (Math.abs(a.status - b.status) >= 0.75) return false;
  const [ga, com] = a.el.kind === 'ga' ? [a, b] : [b, a];
  if (small && !com.fnText.size) return true;
  for (const c of ga.fnText) if (!com.fn.has(c)) return false;
  if (!small) for (const c of com.fnText) if (!LOOSE_FN.has(c) && !ga.fnText.has(c)) return false;
  return !ga.fnText.size || !com.fnText.size || [...ga.fnText].some((c) => com.fnText.has(c));
}

export function restPairs(S, T, M, freeS, freeT, anchors, sureOf) {
  const small = T.length <= REST_SMALL * S.length;
  const byDpt = small && S.length >= 2 && T.length >= 2;
  const out = [];
  const put = (i, j, basis) => { out.push([i, j, basis]); freeS.delete(i); freeT.delete(j); };
  const takenBetter = (i, best, ok) => [...T.keys()].some((j) => !freeT.has(j) && M.score(i, j) > 0 && M.score(i, j) >= best && ok(j));
  for (let changed = true; changed && freeS.size && freeT.size;) {
    changed = false;
    const cand = new Map();
    const rev = new Map();
    for (const i of freeS) {
      if ((sureOf.get(S[i].channel) ?? 0) < REST_MIN) continue;
      const own = anchors.get(S[i].channel);
      if (!small && !own) continue;
      const inScope = (j) => (small || own.has(T[j].channel)) && restFits(S[i], T[j], M.fit(i, j), small);
      const js = [...freeT].filter(inScope);
      if (takenBetter(i, Math.max(0, ...js.map((j) => M.score(i, j))), inScope)) continue;
      cand.set(i, js);
      for (const j of js) rev.set(j, [...(rev.get(j) ?? []), i]);
    }
    const only = (i) => cand.get(i)?.length === 1;
    const forced = (i, j) => only(i) && rev.get(j).filter(only).length === 1;
    for (const [i, js] of cand) {
      const j = js.find((k) => forced(i, k));
      if (j === undefined || !freeT.has(j) || !freeS.has(i)) continue;
      put(i, j, 'rest');
      changed = true;
      break;
    }
    if (!changed && small) for (const [i, j] of orderPairs(S, T, M, cand, rev)) { put(i, j, 'reihenfolge'); changed = true; }
    if (!changed && byDpt) for (const [i, j, basis] of dptPairs(S, T, M, freeS, freeT, takenBetter)) { put(i, j, basis); changed = true; }
  }
  return out;
}

export function statusPairs(S, T, M, freeS, freeT, anchors, sureOf, result) {
  const small = T.length <= REST_SMALL * S.length;
  const ownerOf = new Map();
  for (const r of result) ownerOf.set(r.j, [...(ownerOf.get(r.j) ?? []), r.i]);
  const shares = (a, b) => [...a.fnText].some((c) => !LOOSE_FN.has(c) && b.fn.has(c));
  const out = [];
  for (const i of freeS) {
    const s = S[i];
    if (s.status < 0.75 || !s.fnText.size) continue;
    if ((sureOf.get(s.channel) ?? 0) < REST_MIN) continue;
    const own = anchors.get(s.channel);
    if (!small && !own) continue;
    const scope = [...T.keys()].filter((j) => (own ? own.has(T[j].channel) : small) && shares(s, T[j]));
    if (scope.some((j) => freeT.has(j))) continue;
    const fits = scope.filter((j) => M.fit(i, j) === 'same' || M.fit(i, j) === 'main');
    if (fits.length !== 1) continue;
    const j = fits[0];
    const cmd = (ownerOf.get(j) ?? []).filter((k) => S[k].channel === s.channel && S[k].status < 0.25 && shares(S[k], T[j]));
    if (!cmd.length) continue;
    out.push([i, j]);
  }
  return out;
}

export function uniqueDptPairs(S, T, M, freeS, freeT, result) {
  if (S.length < UNIQUE_MIN || T.length < UNIQUE_MIN) return [];
  const mixed = S.every((x) => x.el.kind === 'com') !== T.every((x) => x.el.kind === 'com');
  const small = T.length <= REST_SMALL * S.length;
  const blocksOf = new Map();
  for (const r of result) blocksOf.set(S[r.i].channel, (blocksOf.get(S[r.i].channel) ?? new Set()).add(T[r.j].channel));
  const inBlock = (i, j) => small || (mixed && !!blocksOf.get(S[i].channel)?.has(T[j].channel));
  const names = (i, j) => !mixed || (namesAgree(S[i], T[j]) && !qualifierClash(S[i], T[j]));
  const otherObject = (i, j) => !mixed && !!S[i].el.app && S[i].el.app === T[j].el.app && S[i].el.number !== T[j].el.number;
  const exact = (el) => ((el.texts ?? []).some((x) => LOGIC.test(x)) ? [] : dptsOf(el.dpt).filter((d) => dptParse(d).length === 2));
  const out = [];
  for (let changed = true; changed && freeS.size && freeT.size;) {
    changed = false;
    const bySrc = new Map();
    const byTgt = new Map();
    for (const i of freeS) for (const d of new Set(exact(S[i].el))) bySrc.set(d, [...(bySrc.get(d) ?? []), i]);
    for (const j of freeT) for (const d of new Set(exact(T[j].el))) byTgt.set(d, [...(byTgt.get(d) ?? []), j]);
    const cand = [];
    for (const [d, is] of bySrc) {
      const js = byTgt.get(d);
      if (is.length === 1 && js?.length === 1) cand.push([is[0], js[0]]);
    }
    const count = (k, side) => cand.filter((c) => c[side] === k).length;
    for (const [i, j] of cand) {
      if (count(i, 0) > 1 || count(j, 1) > 1) continue;
      if (!inBlock(i, j) || otherObject(i, j) || M.fit(i, j) === 'bad' || statusClash(S[i], T[j]) || polarClash(S[i], T[j]) || !names(i, j)) continue;
      out.push([i, j]);
      freeS.delete(i);
      freeT.delete(j);
      changed = true;
    }
  }
  return out;
}

export function polarClash(a, b) {
  const poles = (x) => x.toks.filter((p) => !p.ctx).map((p) => polarityOf(p.t)).filter(Boolean);
  const [pa, pb] = [poles(a), poles(b)];
  const axis = (p) => p.slice(0, -1);
  return [...new Set(pa.map(axis))].some((x) => pb.some((q) => axis(q) === x) && !pa.some((p) => axis(p) === x && pb.includes(p)));
}

const flagsOf = (el) => Object.keys(el.flags ?? {}).filter((k) => el.flags[k]).sort().join('');

function dptPairs(S, T, M, freeS, freeT, takenBetter) {
  const fitOf = (i, j) => M.fit(i, j);
  const okPair = (i, j) => !statusClash(S[i], T[j]) && namesAgree(S[i], T[j]);
  const partners = (i, level) => [...freeT].filter((j) => fitOf(i, j) === level);
  const partnersT = (j, level) => [...freeS].filter((i) => fitOf(i, j) === level);
  for (const level of ['same', 'main']) {
    for (const i of freeS) {
      if (level === 'main' && partners(i, 'same').length) continue;
      const js = partners(i, level);
      if (js.length !== 1) continue;
      const j = js[0];
      if (level === 'main' && partnersT(j, 'same').length) continue;
      if (partnersT(j, level).length !== 1 || !okPair(i, j)) continue;
      if (level === 'main' && fitWeight(S[i].el, T[j].el, 'main') < FIT_WEIGHT.main) continue;
      if (takenBetter(i, M.score(i, j), (k) => fitOf(i, k) === 'same' || fitOf(i, k) === 'main')) continue;
      return [[i, j, 'dpt']];
    }
  }
  const groups = new Map();
  for (const j of freeT) {
    const d = dptsOf(T[j].el.dpt);
    if (d.length !== 1 || dptParse(d[0]).length !== 2) continue;
    groups.set(d[0], [...(groups.get(d[0]) ?? []), j]);
  }
  const out = [];
  for (const [d, js] of groups) {
    const is = [...freeS].filter((i) => dptsOf(S[i].el.dpt).includes(d));
    if (is.length < 2 || is.length !== js.length) continue;
    if (is.some((i) => [...freeT].some((j) => !js.includes(j) && fitOf(i, j) === 'same'))) continue;
    if (new Set(is.map((i) => `${dptsOf(S[i].el.dpt).join(' ')}|${flagsOf(S[i].el)}|${S[i].channel}`)).size !== 1) continue;
    if (is.some((i) => js.some((j) => statusClash(S[i], T[j]) || (fitOf(i, j) !== 'same' && fitOf(i, j) !== 'main')))) continue;
    const si = [...is].sort((a, b) => byOrder(S[a].el, S[b].el));
    const tj = [...js].sort((a, b) => byOrder(T[a].el, T[b].el));
    if (si.some((i, k) => !namesAgree(S[i], T[tj[k]]))) continue;
    if (!orderBacked(S, M, si, tj)) continue;
    si.forEach((i, k) => out.push([i, tj[k], 'reihenfolge']));
  }
  return out;
}

const PLACEHOLDER = /\{\d+\}/;
export const LOGIC = /\b(logik|logic)/i;
const SERIAL = /^(\d+|[a-z])$/;
export function orderBacked(S, M, si, tj) {
  const texts = si.map((i) => (S[i].el.texts ?? []).join(' | '));
  if (texts.some((x) => PLACEHOLDER.test(x) || LOGIC.test(x)) || new Set(texts).size !== texts.length) return false;
  const parts = texts.map((x) => { const w = tokenize(x).map((t) => t.t); return { pat: w.filter((t) => !SERIAL.test(t)).join(' '), id: w.filter((t) => SERIAL.test(t)).join(' ') }; });
  const byPat = new Map();
  for (const p of parts) byPat.set(p.pat, [...(byPat.get(p.pat) ?? []), p.id]);
  if (parts.every((p) => p.id) && [...byPat.values()].every((ids) => ids.length >= 2 && new Set(ids).size === ids.length)) return true;
  const ok = si.some((i, k) => {
    const v = M.score(i, tj[k]);
    return v > 0 && tj.every((j, m) => m === k || M.score(i, j) < v);
  });
  return ok;
}

const orderKey = (el) => (el.kind === 'com' ? [el.number ?? 0] : String(el.address ?? '').split(/[/.]/).map(Number));
const byOrder = (a, b) => {
  const [x, y] = [orderKey(a), orderKey(b)];
  for (let k = 0; k < Math.max(x.length, y.length); k++) if ((x[k] ?? 0) !== (y[k] ?? 0)) return (x[k] ?? 0) - (y[k] ?? 0);
  return 0;
};

function orderPairs(S, T, M, cand, rev) {
  const out = [];
  const seen = new Set();
  for (const [i0] of cand) {
    if (seen.has(i0)) continue;
    const [is, js] = [new Set([i0]), new Set()];
    for (let grew = true; grew;) {
      grew = false;
      for (const i of is) for (const j of cand.get(i) ?? []) if (!js.has(j)) { js.add(j); grew = true; }
      for (const j of js) for (const i of rev.get(j) ?? []) if (!is.has(i)) { is.add(i); grew = true; }
    }
    for (const i of is) seen.add(i);
    if (is.size < 2 || is.size !== js.size) continue;
    const same = (set, list, f) => new Set([...set].map((k) => f(list[k].el))).size === 1;
    if (new Set([...is].map((i) => S[i].channel)).size !== 1) continue;
    if (!same(is, S, (el) => `${el.dpt}|${flagsOf(el)}`) || !same(js, T, (el) => el.dpt ?? '')) continue;
    const si = [...is].sort((a, b) => byOrder(S[a].el, S[b].el));
    const tj = [...js].sort((a, b) => byOrder(T[a].el, T[b].el));
    if (si.some((i, k) => !cand.get(i).includes(tj[k]))) continue;
    if (!orderBacked(S, M, si, tj)) continue;
    si.forEach((i, k) => out.push([i, tj[k]]));
  }
  return out;
}

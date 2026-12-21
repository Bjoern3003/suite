import { dptParse } from './dpt-spec.js';
import { dptsOf, fitWeight, mapBits, mapFit } from './link-map-fit.js';
import { abbrevOf, foldWords, tokenize, tokenSim, tokenSimStrict } from './link-map-text.js';

const DISPLAY = /^(anzeige|display|led)/;
const TOGGLE = /^(umschalt|toggle)/;

export function statusLevel(el, toks) {
  if (toks.some((x) => x.c === 'status' || x.c2 === 'status')) return 1;
  if (el.kind !== 'com') return 0;
  const f = el.flags ?? {};
  if (f.w && toks.some((x) => TOGGLE.test(x.t)) && toks.some((x) => x.c === 'value')) return 1;
  return toks.some((x) => x.c === 'statusWeak' || DISPLAY.test(x.t)) || (f.t && !f.w) ? 0.5 : 0;
}

const FLAG_STATUS = 0.75;

export const CONTEXT_GA = 0.5;
export const CONTEXT_COM = 0.15;
const NUMBER_WEIGHT = 0.4;
const SHARED_WEIGHT = 0.5;

export const FUNCTION_CONCEPTS = new Set(['dimRel', 'value', 'position', 'upDown', 'step', 'lock', 'force', 'scene', 'temperature', 'measure',
  'setpoint', 'actuating', 'mode', 'power', 'energy', 'reset', 'time', 'date', 'dayNight', 'presence', 'contact', 'humidity', 'lux', 'wind',
  'rain', 'color', 'colorTemp', 'volume', 'alarm', 'fault', 'short', 'long']);
const MISS_GA = 0.7;
const BLOCK_FREE = new Set([...FUNCTION_CONCEPTS, 'status', 'statusWeak', 'switch', 'dim']);
const MISS_COM = 0.85;

export function conceptFactor(a, b) {
  let f = 1;
  for (const c of a.fn) if (!b.fn.has(c)) f *= a.el.kind === 'ga' && b.el.kind === 'com' ? MISS_GA : MISS_COM;
  for (const c of b.fn) if (!a.fn.has(c)) f *= b.el.kind === 'ga' && a.el.kind === 'com' ? MISS_GA : MISS_COM;
  return f;
}

const conceptsOfTok = (x) => (x.c2 ? [x.c, x.c2] : x.c ? [x.c] : []);

const keyOf = (tok) => tok.c ?? tok.t;

export function prepareList(list, { setBlock = false } = {}) {
  const split = (el) => {
    const own = (el.texts ?? []).flatMap(tokenize);
    const ctx = (el.context ?? []).flatMap(tokenize).filter((x) => !own.some((o) => o.t === x.t));
    return { el, own, ctx };
  };
  const raw = list.map(split);
  const dfOwn = new Map();
  const dfAll = new Map();
  for (const r of raw) {
    for (const k of new Set(r.own.map(keyOf))) dfOwn.set(k, (dfOwn.get(k) ?? 0) + 1);
    for (const k of new Set([...r.own, ...r.ctx].map(keyOf))) dfAll.set(k, (dfAll.get(k) ?? 0) + 1);
  }
  const n = raw.length;
  const idf = (tok, df) => {
    const d = df.get(keyOf(tok)) ?? 1;
    return Math.log(1 + n / d) * (/^\d+$/.test(tok.t) ? NUMBER_WEIGHT : 1) * (n >= 2 && d >= n ? SHARED_WEIGHT : 1);
  };
  const bit1 = (el) => mapBits(el) === 1;
  const sender = new Set(raw.filter(({ el }) => el.kind === 'com' && bit1(el) && el.flags?.t && !el.flags?.w).map(({ el }) => foldWords(el.texts?.[0] ?? '').trim()));
  const blockOf = (own) => [...new Set(own.filter((x) => !BLOCK_FREE.has(x.c) && (!setBlock || !SET_WORD.test(x.t))).map((x) => x.t))].sort().join(' ');
  const withFn = new Set();
  for (const { el, own, ctx } of raw) {
    if (el.kind === 'ga' && own.some((x) => BLOCK_FREE.has(x.c)) && !ctx.some((x) => x.c === 'status')) withFn.add(blockOf(own));
  }
  const baseWord = (el, own, ctx) => {
    if (el.kind !== 'ga' || own.some((x) => BLOCK_FREE.has(x.c)) || ctx.some((x) => x.c === 'status') || !withFn.has(blockOf(own))) return null;
    const d = dptsOf(el.dpt).map(dptParse);
    if (d.length && !d.some((x) => x[0] === 1)) return null;
    return d.some((x) => x[0] === 1 && x[1] === 8) ? { t: 'fahren', c: 'upDown' } : { t: 'schalten', c: 'switch' };
  };
  return raw.map(({ el, own, ctx }) => {
    const chText = el.kind === 'com' ? foldWords(el.texts?.[0] ?? '').trim() : '';
    const base = baseWord(el, own, ctx);
    if (base) own = [...own, { ...base, base: true }];
    const cw = el.kind === 'com' ? CONTEXT_COM : CONTEXT_GA;
    const toks = [...own.map((x) => ({ ...x, w: x.base ? Math.log(1 + n / ((dfOwn.get(x.c) ?? 0) + 1)) : idf(x, dfOwn) })), ...ctx.map((x) => ({ ...x, w: idf(x, dfAll) * cw, ctx: true }))];
    const channel = el.kind === 'com' ? (chText ? `c:${chText}` : `c#${el.key}`) : `g:${blockOf(own)}`;
    const fn = new Set([...own, ...ctx].flatMap(conceptsOfTok).filter((c) => FUNCTION_CONCEPTS.has(c)));
    const objText = el.kind === 'com' ? tokenize(el.texts?.[0] ?? '') : own;
    const obj = objText.filter((x) => !x.c && x.t.length > 2 && !/^\d+$/.test(x.t));
    let status = statusLevel(el, el.kind === 'com' ? own : [...own, ...ctx]);
    const f = el.flags ?? {};
    const generic = dptsOf(el.dpt).map(dptParse).every((x) => x[0] === 1 && (x.length === 1 || [1, 2, 11].includes(x[1])));
    if (!status && el.kind === 'com' && bit1(el) && f.w && (f.u || f.t) && !fn.size && generic && chText && sender.has(chText)) status = FLAG_STATUS;
    const fed = el.kind === 'com' && (status === FLAG_STATUS || statusLevel({ ...el, flags: { ...f, t: false } }, own) > 0);
    const fnText = new Set((el.kind === 'com' ? tokenize(el.texts?.[1] ?? '') : own).flatMap(conceptsOfTok).filter((c) => FUNCTION_CONCEPTS.has(c)));
    const out = { el, toks, channel, fn, fnText, obj, status, fed, dir: el.kind === 'ga' ? dirOf(own) : '', total: toks.reduce((s, x) => s + x.w, 0) };
    out.central = isCentral(out);
    out.dist = distinctions(out);
    out.quals = (el.texts ?? []).flatMap((text, k) => qualifiers(text, el.kind !== 'com' || k === 1));
    if (base) out.plain = { ...out, toks: toks.filter((x) => !x.base), total: toks.filter((x) => !x.base).reduce((s, x) => s + x.w, 0) };
    return out;
  });
}
export function discriminate(S, T) {
  const n = T.length;
  if (n < DISCRIMINATE_MIN) return S;
  const df = new Map();
  for (const t of T) for (const k of new Set(t.toks.filter((x) => !x.ctx).map((x) => x.t))) df.set(k, (df.get(k) ?? 0) + 1);
  const top = Math.log(1 + n);
  const scale = (x) => {
    const d = df.get(x.t);
    return x.ctx || !d ? x : { ...x, w: x.w * Math.log(1 + n / d) / top };
  };
  return S.map((s) => {
    const toks = s.toks.map(scale);
    const out = { ...s, toks, total: toks.reduce((a, x) => a + x.w, 0) };
    if (s.plain) out.plain = { ...out, toks: toks.filter((x) => !x.base), total: toks.filter((x) => !x.base).reduce((a, x) => a + x.w, 0) };
    return out;
  });
}
const DISCRIMINATE_MIN = 30;

function coverage(a, b, sim) {
  if (!a.total) return 0;
  let s = 0;
  for (const x of a.toks) {
    let best = 0;
    for (const y of b.toks) { const v = sim(x, y); if (v > best) best = v; }
    s += x.w * best;
  }
  return s / a.total;
}

export function textScore(a, b, sim = tokenSim) {
  return Math.sqrt(coverage(a, b, sim) * coverage(b, a, sim));
}

export const statusFactor = (a, b) => 1 - 0.5 * Math.abs(a.status - b.status);

export const OBJECT_MISS = 0.75;
function objectFactor(a, b, sim) {
  if (!a.obj.length) return 1;
  return a.obj.some((p) => b.toks.some((q) => sim(p, q) >= 0.6)) ? 1 : OBJECT_MISS;
}

const SET_WORD = /^(setzen|setze|setz|set|stellen|stelle|einstellen|vorgeben)$/;
export const DIR_MISS = 0.75;
const dirOf = (own) => (own.some((x) => SET_WORD.test(x.t)) ? 'set' : '');
function dirFactor(a, b) {
  if (a.el.kind === b.el.kind) return 1;
  const [com, ga] = a.el.kind === 'com' ? [a, b] : [b, a];
  const f = com.el.flags ?? {};
  return ga.dir === 'set' && f.w && f.t ? DIR_MISS : 1;
}

const SAME_APP_NUMBER = 0.3;

const STATUS_WORD = /^(status|stati|rueckmeldungen|rueckmeldung|rueckmeld|feedback|feedbacks|state|states|zustand|zustaende|rm|aktuell|aktuelle|aktueller|aktuellen|aktuelles|actual)$/;
const statusWord = (p) => STATUS_WORD.test(p.t);
const usable = (p) => !p.ctx && !p.base && !/^\d+$/.test(p.t);
function ownOverlap(a, b, sim, strict = false) {
  const hit = (x, y, yOwnOnly) => {
    const long = x.toks.some((p) => usable(p) && p.t.length > 1);
    return x.toks.some((p) => usable(p) && (p.t.length > 1 || !long) && !(strict && statusWord(p)) && y.toks.some((q) => (!yOwnOnly || !q.ctx) && !q.base && sim(p, q) >= 0.6));
  };
  const [ca, cb] = [a.el.kind === 'com', b.el.kind === 'com'];
  if (ca && cb) return hit(a, b, true);
  if (ca) return hit(a, b, false);
  if (cb) return hit(b, a, false);
  return hit(a, b, false) || hit(b, a, false);
}
const statusOnlyWith = (a, b, sim) => a.el.kind === 'com' && b.el.kind !== 'com' && !ownOverlap(a, b, sim, true);

export const CENTRAL_MISS = 0.6;
const CENTRAL_RIVAL = 0.5;
const isCentral = (x) => x.toks.some((p) => !p.base && (x.el.kind === 'ga' || !p.ctx) && (p.c === 'central' || p.c2 === 'central'));

export function qualifierClash(a, b) {
  if (!((a.dist.length && b.dist.length) || (a.quals.length && b.quals.length)) || (a.el.kind === 'com') === (b.el.kind === 'com')) return false;
  for (const x of a.dist) {
    for (const y of b.dist) {
      if (x.h !== y.h || x.d === y.d) continue;
      if (mentions(b, x) || mentions(a, y)) continue;
      if (otherLiteral(a, b, x.h)) continue;
      return true;
    }
  }
  for (const x of a.quals) {
    for (const y of b.quals) {
      if (x.h !== y.h || x.q === y.q) continue;
      if (has(b, x.q) || has(a, y.q) || otherLiteral(a, b, x.h)) continue;
      return true;
    }
  }
  return false;
}
const has = (x, t) => x.toks.some((p) => !p.ctx && p.t === t);

const VALUE_HEAD = new Set(['setpoint', 'temperature', 'value', 'actuating', 'position', 'mode']);
const VARIANT = new Set(['mode', 'dayNight', 'heat', 'cool']);
function qualifiers(text, numbers) {
  const ts = tokenize(text), out = [];
  for (let k = 1; k < ts.length; k++) {
    const h = ts[k - 1], q = ts[k];
    if (STATUS_WORD.test(h.t) || h.t.length < 3 || /^\d+$/.test(h.t)) continue;
    if (/^\d+$/.test(q.t)) { if (numbers && !h.c) out.push({ h: h.t, q: q.t }); }
    else if (VALUE_HEAD.has(h.c) && VARIANT.has(q.c) && !q.stem && !q.c2) out.push({ h: h.c, q: q.t });
  }
  return out;
}

function distinctions(x) {
  const out = [];
  for (const p of x.toks) {
    if (p.ctx || p.base) continue;
    if (p.stem && p.c) out.push({ t: p.t, h: p.c, d: p.stem });
    else if (p.c2 && CAUSE.has(p.c)) out.push({ t: p.t, h: p.c2, d: '#' + p.c });
  }
  return out;
}
const CAUSE = new Set(['wind', 'rain', 'heat', 'cool', 'humidity', 'presence', 'contact', 'fault', 'fan']);
const stemRoot = (s) => { const r = s.replace(/[esn]$/, ''); return r.length >= 4 ? r : s; };

function mentions(x, q) {
  const root = q.d.startsWith('#') ? null : stemRoot(q.d);
  for (const p of x.toks) {
    if (p.ctx) continue;
    if (p.t === q.t) return true;
    if (root ? p.t.startsWith(root) : p.c === q.d.slice(1) && !p.c2) return true;
  }
  return false;
}

function otherLiteral(a, b, h) {
  const ok = (p) => !p.ctx && !p.base && p.t.length > 1 && p.t !== h && p.c !== h && p.c2 !== h && !STATUS_WORD.test(p.t);
  const num = (p) => !p.ctx && /^\d+$/.test(p.t);
  if (b.toks.some((p) => ok(p) && !num(p) && a.toks.some((q) => q.t === p.t && ok(q)))) return true;
  const na = new Set(a.toks.filter(num).map((p) => p.t));
  return new Set(b.toks.filter((p) => num(p) && na.has(p.t)).map((p) => p.t)).size >= 2;
}

function scoreWith(a, b, fit, fw, sim) {
  if (a.plain && b.fed) a = a.plain;
  if (b.plain && a.fed) b = b.plain;
  if (fit === 'bad' || !ownOverlap(a, b, sim) || qualifierClash(a, b)) return 0;
  let score = textScore(a, b, sim) * fw * statusFactor(a, b) * conceptFactor(a, b) * dirFactor(a, b) * objectFactor(a, b, sim) * objectFactor(b, a, sim);
  if (a.el.kind === 'com' && b.el.kind === 'com' && a.el.app && a.el.app === b.el.app && a.el.number === b.el.number) score = Math.min(1, score + SAME_APP_NUMBER);
  return score;
}

export function strictScore(a, b) {
  const fit = mapFit(a.el, b.el);
  return fit === 'bad' ? 0 : scoreWith(a, b, fit, fitWeight(a.el, b.el, fit), tokenSimStrict);
}
export const usesAbbrev = (a, b) => a.toks.some((p) => !p.ctx && b.toks.some((q) => !q.ctx && abbrevOf(p, q) && !tokenSimStrict(p, q)));

export function pairScore(a, b) {
  const fit = mapFit(a.el, b.el);
  return { score: fit === 'bad' ? 0 : scoreWith(a, b, fit, fitWeight(a.el, b.el, fit), tokenSim), fit };
}

const FITS = ['same', 'main', 'unknown', 'size', 'bad'];

export function scoreMatrix(S, T) {
  const [ns, nt] = [S.length, T.length];
  const fitKeys = (list) => {
    const keys = new Map();
    const of = new Int32Array(list.length);
    const reps = [];
    list.forEach((x, k) => {
      const key = `${mapBits(x.el)}|${typeof x.el.dpt === 'string' ? x.el.dpt : ''}`;
      if (!keys.has(key)) { keys.set(key, reps.length); reps.push(x.el); }
      of[k] = keys.get(key);
    });
    return { of, reps };
  };
  const [fs, ft] = [fitKeys(S), fitKeys(T)];
  const fitCode = new Uint8Array(fs.reps.length * ft.reps.length);
  const fitW = new Float64Array(fs.reps.length * ft.reps.length);
  fs.reps.forEach((a, x) => ft.reps.forEach((b, y) => {
    const fit = mapFit(a, b);
    fitCode[x * ft.reps.length + y] = FITS.indexOf(fit);
    fitW[x * ft.reps.length + y] = fit === 'bad' ? 0 : fitWeight(a, b, fit);
  }));
  const fitAt = (i, j) => fs.of[i] * ft.reps.length + ft.of[j];
  const vocab = (list, mark) => {
    const ids = new Map();
    const protos = [];
    const put = (x) => {
      if (!ids.has(x.t)) { ids.set(x.t, protos.length); protos.push(x); }
      x[mark] = ids.get(x.t);
    };
    for (const e of list) { for (const x of e.toks) put(x); for (const x of e.obj) put(x); }
    return protos;
  };
  const [ws, wt] = [vocab(S, 'r'), vocab(T, 'k')];
  const nw = wt.length;
  const table = new Float64Array(ws.length * nw);
  const near = ws.map((x, r) => {
    const out = [];
    for (let k = 0; k < nw; k++) { const v = tokenSim(x, wt[k]); table[r * nw + k] = v; if (v >= 0.6) out.push(k); }
    return out;
  });
  const sim = (x, y) => (x.r !== undefined && y.k !== undefined ? table[x.r * nw + y.k] : table[y.r * nw + x.k]);
  const posting = Array.from({ length: nw }, () => []);
  T.forEach((t, j) => { for (const k of new Set(t.toks.filter((x) => !x.base).map((x) => x.k))) posting[k].push(j); });
  const score = new Float64Array(ns * nt);
  const weak = new Set();
  const rows = [];
  const cols = Array.from({ length: nt }, () => []);
  const mark = new Uint8Array(nt);
  S.forEach((s, i) => {
    const cand = [];
    for (const r of new Set(s.toks.filter((x) => !x.base).map((x) => x.r))) for (const k of near[r]) for (const j of posting[k]) if (!mark[j]) { mark[j] = 1; cand.push(j); }
    for (const j of cand) mark[j] = 0;
    cand.sort((a, b) => a - b);
    const row = [];
    const statusSrc = s.el.kind === 'com' && s.toks.some((p) => usable(p) && statusWord(p));
    for (const j of cand) {
      const v = scoreWith(s, T[j], FITS[fitCode[fitAt(i, j)]], fitW[fitAt(i, j)], sim);
      if (v > 0) {
        score[i * nt + j] = v; row.push(j); cols[j].push(i);
        if (statusSrc && statusOnlyWith(s, T[j], sim)) weak.add(i * nt + j);
      }
    }
    if (row.length > 1 && (s.el.kind === 'com') !== (T[row[0]].el.kind === 'com')) {
      const room = !s.central && s.obj.length > 0;
      const words = fnWords(s);
      const hasFn = (t) => !words.length || words.some((p) => t.toks.some((q) => !q.ctx && tokenSim(p, q) >= 0.6));
      const fits = (t) => (s.central ? t.central : !t.central && s.obj.some((p) => t.toks.some((q) => sim(p, q) >= 0.6))) && hasFn(t);
      const avoid = (t) => (s.central ? !t.central : t.central);
      if (s.central || room) {
        let [bh, bm] = [0, 0];
        for (const j of row) { const v = score[i * nt + j]; if (fits(T[j])) bh = Math.max(bh, v); else if (avoid(T[j])) bm = Math.max(bm, v); }
        if (bh > 0 && bm > 0 && bh >= CENTRAL_RIVAL * bm) for (const j of row) if (avoid(T[j])) score[i * nt + j] *= CENTRAL_MISS;
      }
    }
    rows.push(Int32Array.from(row));
  });
  return {
    score: (i, j) => score[i * nt + j],
    fit: (i, j) => FITS[fitCode[fitAt(i, j)]],
    statusOnly: (i, j) => weak.has(i * nt + j),
    row: rows,
    col: cols.map((c) => Int32Array.from(c)),
  };
}

const fnWords = (com) => tokenize(com.el.texts?.[1] ?? '').filter((x) => !/^\d+$/.test(x.t));

export function functionHit(a, b) {
  const [com, ga] = a.el.kind === 'com' ? [a, b] : [b, a];
  const words = fnWords(com);
  if (!words.length) return true;
  return words.some((p) => ga.toks.some((q) => !q.ctx && tokenSim(p, q) >= 0.6));
}

const ACTS = new Set(['switch', 'dim']);
const NEUTRAL = new Set(['measure', 'dimRel', 'short', 'long', 'dayNight']);
const NEUTRAL_VALUE = /^(wert|werte|value|values|absolut|abs|prozent|percent)$/;
const neutral = (x) => NEUTRAL.has(x.c) || (x.c === 'value' && NEUTRAL_VALUE.test(x.t));
const actsOf = (toks, base = false) => new Set(toks.filter((x) => !x.ctx && (base || !x.base) && x.t.length > 2 && !neutral(x)).flatMap(conceptsOfTok).filter((c) => FUNCTION_CONCEPTS.has(c) || ACTS.has(c)));
const ABSOLUTE = /^(absolut|abs)$/;
export function namesAgree(a, b, whole = false) {
  const [ga, com] = a.el.kind === 'ga' ? [a, b] : [b, a];
  const kt = (whole ? com.el.texts ?? [] : [com.el.texts?.[1] ?? '']).flatMap(tokenize);
  const [g, k] = [actsOf(ga.toks, whole && !com.fed), actsOf(kt)];
  const fn = tokenize(com.el.texts?.[1] ?? '');
  if (fn.some((x) => x.c === 'dim') && (fn.some((x) => ABSOLUTE.test(x.t)) || mapBits(com.el) === 8)) k.add('value');
  return !g.size || !k.size || [...g].some((c) => k.has(c));
}

export const statusClash = (a, b) => Math.abs(a.status - b.status) >= 0.75;

const objectWords = (x) => new Set(x.toks.filter((p) => !p.ctx && !p.base && !p.c && p.t.length >= 2 && !/\d/.test(p.t)).map((p) => p.t));
export function objectTaken(com, ga, owners) {
  const g = objectWords(ga);
  if (!g.size) return false;
  const mine = objectWords(com);
  return owners.some((o) => [...objectWords(o)].some((w) => g.has(w) && !mine.has(w)));
}

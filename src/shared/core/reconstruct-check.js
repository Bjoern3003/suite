import { N_ } from './i18n.js';
import { occurrences, comOccurrences, isFixedRef, isAssignTarget, unconditional, requireDeviceModel } from './logic.js';
import { holds, candidateValues } from './branch-infer.js';
import { memoryPlan } from './reconstruct-memory.js';
import { reconstructMode } from './reconstruct-mode.js';
import { derivePlan } from './calc/plan.js';
import { writeKey, writeOrder } from './memory.js';
import { menuPaths } from './model.js';
import { instantiate, repeatCount } from './instances.js';
import { overwrittenParams } from './load-overwrite.js';

export const CHECK_ERGEBNISSE = ['garantiert', 'nichtGarantiert', 'nicht'];
export const CHECK_VERSION = 1;
export const CHECK_TITEL = {
  garantiert: N_('Garantiert rekonstruierbar'),
  nichtGarantiert: N_('Nicht garantiert rekonstruierbar'),
  nicht: N_('Nicht rekonstruierbar'),
};
export const CHECK_GRUND = {
  gruppenobjekttabelle: N_('Die Gruppenobjekttabelle überschreibt den Speicherort beim Laden.'),
  adresstabelle: N_('Die Adresstabelle kann den Speicherort beim Laden überschreiben.'),
  assoziationstabelle: N_('Die Assoziationstabelle kann den Speicherort beim Laden überschreiben.'),
  konfigurationsanwendung: N_('Die Konfigurationsanwendung des Kopplers überschreibt den Speicherort beim Laden.'),
  nichtGeladen: N_('Der Speicherort liegt in einem Lade-Objekt, das beim Laden nicht geladen wird.'),
  ohneLadeschritt: N_('Die Ladeprozedur schreibt den Speicherort nie.'),
  festeVorgabe: N_('Die Ladeprozedur schreibt dort einen festen Wert statt des Parameters.'),
};
export const CHECK_MAX = 2000;

function valueClasses(model, ref, chooses) {
  let vals = candidateValues(model, ref);
  if (!vals.length) {
    const set = new Set(['', '\u0001']);
    for (const c of chooses) for (const w of c.whens) if (!w.def && w.test !== undefined) for (const t of String(w.test).trim().split(/\s+/)) set.add(t.replace(/^(?:<=|>=|!=|<>|=|<|>)/, ''));
    vals = [...set];
  }
  const index = new Map();
  for (const c of chooses) for (const w of c.whens) index.set(w, index.size);
  const out = new Map();
  for (const v of vals) {
    const whens = [];
    for (const c of chooses) for (const w of c.whens) if (holds(c, w, v)) whens.push(w);
    const key = whens.map((w) => index.get(w)).join(',');
    if (!out.has(key)) out.set(key, { wert: v, werte: [], whens: new Set(whens) });
    out.get(key).werte.push(v);
  }
  return [...out.values()];
}

function analysisModel(model) {
  if (model?.template !== true) return requireDeviceModel(model);
  return instantiate(model, {}, { force: () => true, counts: (_, rep) => Math.max(1, repeatCount(rep.count, rep.param?.value)) });
}

const paramInfo = (model, ref) => { const p = model.params[ref]; return { id: ref, name: p?.name ?? '', text: p?.text ?? '', ...(p?.tpr ? { tpr: p.tpr } : {}) }; };
const segment = (n) => ({ text: n.text ?? n.name ?? '', ...(n.tpr ? { tpr: n.tpr } : {}) });
function placeOf(model, ref) {
  const e = menuPaths(model).get(ref);
  if (!e) return { pages: [], info: { pfad: [] } };
  return { pages: e.pages, info: { pfad: e.pages.map(segment), ...(e.count > 1 ? { stellen: e.count } : {}), ...(e.hidden ? { unsichtbar: true } : {}), ...(e.label ? { bezeichnung: e.label } : {}) } };
}
const paramWithPlace = (model, ref) => ({ ...paramInfo(model, ref), ...placeOf(model, ref).info });
const comInfo = (model, id) => { const c = model.coms[id]; return { id, name: c?.name ?? '', text: c?.text ?? '', nummer: c?.number ?? null, ...(c?.tpr ? { tpr: c.tpr } : {}) }; };

function containerPaths(model) {
  if (model._containerPaths) return model._containerPaths;
  const out = new Map();
  (function walk(nodes, stack) {
    for (const n of nodes ?? []) {
      const here = n.t === 'ch' || n.t === 'pb' ? [...stack, n] : stack;
      if (n.pref && !out.has(n.pref)) out.set(n.pref, stack);
      if ((n.t === 'p' || n.t === 'co') && n.ref && !out.has(`${n.t}|${n.ref}`)) out.set(`${n.t}|${n.ref}`, stack);
      if (n.t === 'choose') { for (const w of n.whens) walk(w.children, stack); continue; }
      if (n.children) walk(n.children, here);
    }
  })(model.dynamic, []);
  Object.defineProperty(model, '_containerPaths', { value: out, configurable: true, enumerable: false });
  return out;
}
const commonPrefix = (paths) => { let i = 0; while (paths.every((p) => i < p.length && p[i] === paths[0][i])) i++; return i; };
function siblingContainers(paths) {
  if (paths.some((p) => !p)) return null;
  const i = commonPrefix(paths);
  const own = paths.map((p) => p[i]);
  return own.every(Boolean) && new Set(own).size === own.length ? own : null;
}

export function numbersText(nummern) {
  const list = [...nummern].sort((a, b) => Number(a) - Number(b));
  const out = [];
  for (let i = 0; i < list.length;) {
    let j = i;
    while (j + 1 < list.length && Number(list[j + 1]) === Number(list[j]) + 1) j++;
    out.push(j > i ? `${list[i]}–${list[j]}` : list[i]);
    i = j + 1;
  }
  return out.join(', ');
}

function sameSpotRow(model, list, nummern) {
  const mp = menuPaths(model);
  const es = list.map((g) => mp.get(g.ref));
  if (es.some((e) => !e || e.order === undefined)) return false;
  const p0 = es[0].pages;
  if (!es.every((e) => e.pages.length === p0.length && e.pages.every((n, i) => n === p0[i]))) return false;
  if (new Set(list.map((g) => model.params[g.ref]?.type)).size !== 1) return false;
  const byOrder = list.map((g, k) => ({ o: es[k].order, n: Number(nummern[k]) })).sort((x, y) => x.o - y.o);
  return byOrder.every((x, k) => k === 0 || (x.o === byOrder[k - 1].o + 1 && x.n > byOrder[k - 1].n));
}

const kindOf = (g) => ({ art: g.art, ...(g.grund ? { grund: g.grund } : {}) });

function numberedRows(model, groups) {
  const paths = containerPaths(model);
  const ownPath = (g) => paths.get(`p|${g.ref}`) ?? paths.get(g.ref) ?? null;
  const targetPath = (g) => {
    const ps = g.ziele.map((t) => paths.get(`${t.kind === 'ko' ? 'co' : 'p'}|${t.ref}`)).filter(Boolean);
    return ps.length ? ps[0].slice(0, commonPrefix(ps)) : null;
  };
  const parts = new Map(groups.map((g) => [g, g.parameter.name.split(/(\d+)/)]));
  const cand = new Map();
  for (const g of groups) {
    const tok = parts.get(g);
    for (let i = 1; i < tok.length; i += 2) {
      const muster = tok.map((x, k) => (k === i ? '#' : x)).join('');
      const key = `${i}|${muster}|${g.instanzen}|${g.steuert.parameter}|${g.steuert.kos}|${g.art}|${g.grund?.code ?? ''}`;
      (cand.get(key) ?? cand.set(key, { i, muster, list: [] }).get(key)).list.push(g);
    }
  }
  const used = new Set();
  const rows = [];
  for (const c of [...cand.values()].sort((x, y) => y.list.length - x.list.length || x.muster.localeCompare(y.muster))) {
    const list = c.list.filter((g) => !used.has(g));
    if (list.length < 2) continue;
    const nummern = list.map((g) => parts.get(g)[c.i]);
    if (new Set(nummern).size !== nummern.length) continue;
    const orte = siblingContainers(list.map(ownPath)) ?? siblingContainers(list.map(targetPath));
    if (!orte && !sameSpotRow(model, list, nummern)) continue;
    for (const g of list) used.add(g);
    const sorted = list.map((g, k) => ({ g, n: nummern[k], ort: orte?.[k] ?? null })).sort((x, y) => Number(x.n) - Number(y.n));
    const first = sorted[0].g;
    const seg = (x) => ({ name: x.ort.name ?? '', text: x.ort.text ?? '', ...(x.ort.tpr ? { tpr: x.ort.tpr } : {}) });
    const bez = list.map((g) => { const b = g.parameter.bezeichnung ?? g.parameter; return `${b.text}\u0000${b.tpr ?? ''}`; });
    const gleich = new Set(bez).size === 1 && !!list[0].parameter.bezeichnung;
    rows.push({
      ...kindOf(first), parameter: first.parameter, instanzen: list.reduce((n, g) => n + g.instanzen, 0), steuert: first.steuert,
      reihe: { muster: c.muster, nummern: sorted.map((x) => x.n), erste: sorted[0].n, bereich: orte ? placeOf(model, first.ref).pages.indexOf(sorted[0].ort) : -1,
        orte: orte ? [sorted[0], sorted.at(-1)].map(seg) : [], ...(gleich ? { gleicheBezeichnung: true } : {}) },
    });
  }
  for (const g of groups) if (!used.has(g)) rows.push({ ...kindOf(g), parameter: g.parameter, instanzen: g.instanzen, steuert: g.steuert });
  return rows;
}

const CONTEXTS = new WeakMap();

function analysisContext(model0, { hasAp2 = null } = {}) {
  const model = analysisModel(model0);
  const hersteller = reconstructMode(model);
  const refs = Object.values(model.params ?? {});
  const coms = Object.values(model.coms ?? {});
  const plan = memoryPlan(model);
  const ctx = { model, hersteller, plan, refs, coms, hasAp2 };
  CONTEXTS.set(model0, ctx);
  if (!plan.ok) return ctx;

  const badSeg = new Set(plan.skipped.filter((s) => s.code === 'noAddress').map((s) => s.id));
  const propsOk = !plan.skipped.some((s) => s.code === 'noProperties');
  const stored = (pid) => { const m = model.memParams?.[pid]; return !!m && (m.seg ? !badSeg.has(m.seg) : !!m.prop && propsOk); };
  const blocked = overwrittenParams(model, plan, { hasAp2 });
  const readable = (pid) => stored(pid) && !blocked.has(pid);
  const derived = derivePlan(model, { runnable: true }).derived;

  const choosesOf = new Map();
  const assignsOf = new Map();
  const editable = new Set();
  (function walk(nodes) {
    for (const n of nodes ?? []) {
      if (n.pref) editable.add(n.pref);
      if (n.t === 'p' && n.ref) editable.add(n.ref);
      if (n.t === 'choose') { (choosesOf.get(n.ref) ?? choosesOf.set(n.ref, []).get(n.ref)).push(n); for (const w of n.whens) walk(w.children); }
      else if (n.t === 'as') { if (n.target) (assignsOf.get(n.target) ?? assignsOf.set(n.target, []).get(n.target)).push(n); }
      else if (n.children) walk(n.children);
    }
  })(model.dynamic);
  const isSwitch = (ref) => choosesOf.has(ref) && !!model.params[ref] && !readable(model.params[ref].pid);

  const depsChain = new Map();
  const depsRef = new Map();
  const EMPTY = new Set();
  const ofRef = (ref) => {
    if (depsRef.has(ref)) return depsRef.get(ref) ?? EMPTY;
    depsRef.set(ref, null);
    let out = EMPTY;
    for (const ch of occurrences(model, ref)) { const d = ofChain(ch); if (d.size) out = out === EMPTY ? new Set(d) : (d.forEach((x) => out.add(x)), out); }
    depsRef.set(ref, out);
    return out;
  };
  const ofChain = (ch) => {
    let out = depsChain.get(ch);
    if (out) return out;
    out = EMPTY;
    const add = (x) => { if (out === EMPTY) out = new Set(); out.add(x); };
    for (const { c } of ch) {
      if (isSwitch(c.ref)) add(c.ref);
      if (!unconditional(c)) for (const x of ofRef(c.ref)) add(x);
    }
    depsChain.set(ch, out);
    return out;
  };

  const fixed = (ref) => isFixedRef(model, ref) || (model.params[ref]?.access === 'Read' && !assignsOf.has(ref) && !derived.has(ref));
  const kind = new Map();
  const blockedRefs = new Set(refs.filter((p) => blocked.has(p.pid) && occurrences(model, p.id).length).map((p) => p.id));
  for (const s of new Set([...choosesOf.keys(), ...blockedRefs])) {
    if (!isSwitch(s) && !blockedRefs.has(s)) continue;
    kind.set(s, fixed(s) || !occurrences(model, s).length ? 'fest' : derived.has(s) ? 'berechnet'
      : assignsOf.has(s) && (model.params[s].access !== 'ReadWrite' || !editable.has(s)) && assignsOf.get(s).every((a) => !a.source || readable(model.params[a.source]?.pid) || derived.has(a.source) || isFixedRef(model, a.source)) ? 'zugewiesen' : null);
  }
  const free = (s) => kind.has(s) && kind.get(s) === null;
  for (let changed = true; changed;) {
    changed = false;
    for (const [s, k] of kind) {
      if (k !== 'zugewiesen') continue;
      const chains = occurrences(model, s).filter((ch) => isAssignTarget(model, s, ch));
      if (chains.some((ch) => [...ofChain(ch)].some(free))) { kind.set(s, null); changed = true; }
    }
  }

  const targetsOf = new Map();
  const addTarget = (t) => {
    const d = new Set();
    for (const ch of t.chains) for (const x of ofChain(ch)) d.add(x);
    for (const s of d) (targetsOf.get(s) ?? targetsOf.set(s, []).get(s)).push(t);
  };
  for (const p of refs) {
    if (!readable(p.pid)) continue;
    const chains = occurrences(model, p.id);
    if (chains.length) addTarget({ kind: 'parameter', ref: p.id, chains });
  }
  for (const c of coms) {
    const chains = comOccurrences(model, c.id);
    if (chains.length) addTarget({ kind: 'ko', ref: c.id, chains });
  }
  const pidKey = (ref) => model.params[ref]?.pid ?? ref;
  const koKey = (id) => model.coms[id]?.number ?? id;
  return Object.assign(ctx, { stored, readable, blocked, blockedRefs, choosesOf, kind, free, targetsOf, ofRef, ofChain, pidKey, koKey });
}

function influence(ctx, s) {
  const { model, ofRef } = ctx;
  const targets = ctx.targetsOf.get(s) ?? [];
  if (!targets.length) return null;
  const classes = valueClasses(model, s, ctx.choosesOf.get(s));
  const K = classes.length;
  if (K < 2) return null;
  const ALL = (1n << BigInt(K)) - 1n;
  const whenMask = new Map();
  classes.forEach((cl, i) => { for (const w of cl.whens) whenMask.set(w, (whenMask.get(w) ?? 0n) | (1n << BigInt(i))); });
  const mayRef = new Map();
  const mayChain = new Map();
  const chooseMask = (c) => (unconditional(c) ? ALL : !c.occ.length ? 0n : mayOf(c.ref));
  const mayOf = (ref) => {
    if (!ofRef(ref).has(s)) return occurrences(model, ref).length ? ALL : 0n;
    if (mayRef.has(ref)) return mayRef.get(ref) ?? ALL;
    mayRef.set(ref, null);
    let m = 0n;
    for (const ch of occurrences(model, ref)) m |= chainMay(ch);
    mayRef.set(ref, m);
    return m;
  };
  const chainMay = (ch) => {
    if (mayChain.has(ch)) return mayChain.get(ch);
    let m = ALL;
    for (const l of ch) { m &= l.c.ref === s ? whenMask.get(l.w) ?? 0n : ALL; m &= chooseMask(l.c); if (!m) break; }
    mayChain.set(ch, m);
    return m;
  };
  const ziele = [];
  for (const t of targets) {
    let may = 0n;
    for (const ch of t.chains) may |= chainMay(ch);
    if (may !== 0n && may !== ALL) ziele.push({ t, may });
  }
  return ziele.length ? { classes, ziele } : null;
}

function causes(ctx) {
  if (ctx.causes) return ctx.causes;
  const out = { rows: [], affected: new Set(), schalterFrei: 0, schalterNichtLesbar: 0, schalterBestimmt: 0, bestimmt: { fest: 0, berechnet: 0, zugewiesen: 0 } };
  for (const s of ctx.choosesOf.keys()) {
    if (!ctx.kind.has(s)) continue;
    const inf = influence(ctx, s);
    if (!inf) continue;
    if (!ctx.free(s)) { out.schalterBestimmt++; out.bestimmt[ctx.kind.get(s)]++; continue; }
    if (ctx.blocked.has(ctx.model.params[s]?.pid)) out.schalterNichtLesbar++; else out.schalterFrei++;
    const ziele = inf.ziele.map((z) => z.t);
    for (const t of ziele) out.affected.add(t);
    out.rows.push({ s, ziele });
  }
  ctx.causes = out;
  return out;
}

function rowKind(ctx, ref) {
  const g = ctx.blocked.get(ctx.model.params[ref]?.pid);
  return g && ctx.stored(ctx.model.params[ref].pid) ? { art: 'nichtLesbar', grund: { ...g } } : { art: 'schalter' };
}

export function reconstructCheck(model0, { max = CHECK_MAX, beispiele = 3, hasAp2 = null } = {}) {
  const ctx = analysisContext(model0, { hasAp2 });
  const { model, hersteller, plan, coms } = ctx;
  const zahlen = { parameterGespeichert: 0, parameterBetroffen: 0, kos: new Set(coms.map((c) => c.number)).size, kosBetroffen: 0, schalterFrei: 0, schalterBestimmt: 0, bestimmt: { fest: 0, berechnet: 0, zugewiesen: 0 }, nichtLesbar: 0, zeilen: 0, zeilenNichtLesbar: 0 };
  if (!plan.ok) return { ergebnis: 'nicht', hersteller, lesen: { code: plan.code, params: plan.params ?? {} }, ursachen: [], zahlen };
  const { pidKey, koKey } = ctx;
  zahlen.parameterGespeichert = new Set(ctx.refs.filter((p) => ctx.readable(p.pid)).map((p) => p.pid)).size;
  const c = causes(ctx);
  zahlen.schalterFrei = c.schalterFrei;
  zahlen.schalterBestimmt = c.schalterBestimmt;
  zahlen.bestimmt = { ...c.bestimmt };
  zahlen.parameterBetroffen = new Set([...c.affected].filter((t) => t.kind === 'parameter').map((t) => pidKey(t.ref))).size;
  zahlen.kosBetroffen = new Set([...c.affected].filter((t) => t.kind === 'ko').map((t) => koKey(t.ref))).size;

  const groups = new Map();
  for (const { s, ziele } of c.rows) {
    const key = model.params[s]?.tid ?? s;
    let g = groups.get(key);
    if (!g) groups.set(key, (g = { ...rowKind(ctx, s), parameter: { ...paramWithPlace(model, s), ...switchInfo(model, s) }, instanzen: 0, steuert: { parameter: 0, kos: 0, beispiele: [] }, seen: new Set(), ref: s, ziele }));
    g.instanzen++;
    for (const t of ziele) {
      const k = t.kind === 'parameter' ? `p${pidKey(t.ref)}` : `k${koKey(t.ref)}`;
      if (g.seen.has(k)) continue;
      g.seen.add(k);
      if (t.kind === 'parameter') g.steuert.parameter++; else g.steuert.kos++;
      if (g.steuert.beispiele.length >= beispiele) continue;
      if (t.kind === 'parameter') g.steuert.beispiele.push({ art: 'p', ...paramWithPlace(model, t.ref) });
      else { const k2 = comInfo(model, t.ref); g.steuert.beispiele.push({ art: 'ko', id: k2.id, name: k2.name, text: k2.text, number: k2.nummer, ...(k2.tpr ? { tpr: k2.tpr } : {}) }); }
    }
  }

  const inRows = new Set(c.rows.map((r) => pidKey(r.s)));
  const lost = new Set();
  for (const s of ctx.blockedRefs) {
    const pid = pidKey(s);
    if (!ctx.free(s) || lost.has(pid)) continue;
    lost.add(pid);
    if (inRows.has(pid)) continue;
    const key = model.params[s]?.tid ?? s;
    let g = groups.get(key);
    if (!g) groups.set(key, (g = { ...rowKind(ctx, s), parameter: { ...paramWithPlace(model, s), ...switchInfo(model, s) }, instanzen: 0, steuert: { parameter: 0, kos: 0, beispiele: [] }, seen: new Set(), ref: s, ziele: [] }));
    g.instanzen++;
  }
  zahlen.nichtLesbar = lost.size;

  const reihen = numberedRows(model, [...groups.values()]);
  const sum = (r) => r.instanzen * (r.steuert.parameter + r.steuert.kos);
  const nameKey = new Map(reihen.map((r) => [r, writeKey(r.parameter.name)]));
  const ursachen = reihen.sort((x, y) => sum(y) - sum(x) || writeOrder(nameKey.get(x), nameKey.get(y)));
  zahlen.zeilen = ursachen.length;
  zahlen.zeilenNichtLesbar = ursachen.filter((u) => u.art === 'nichtLesbar').length;
  const ergebnis = ursachen.length ? 'nichtGarantiert' : 'garantiert';
  return { ergebnis, hersteller, lesen: null, ursachen: ursachen.slice(0, max), zahlen };
}

function typeInfo(type) {
  if (!type) return { art: 'unknown' };
  if (type.kind === 'enum') return { art: 'enum', eintraege: (type.enums ?? []).map((e) => ({ v: e.v, text: e.text ?? '' })) };
  if (type.kind === 'number' || type.kind === 'float' || type.kind === 'time') return { art: type.kind, ...(type.min !== undefined ? { min: type.min } : {}), ...(type.max !== undefined ? { max: type.max } : {}) };
  return { art: type.kind };
}

function valuesOf(type, classes, may) {
  const inMask = (i) => (may >> BigInt(i)) & 1n;
  if (type?.kind === 'number' || type?.kind === 'checkbox') {
    const pts = [];
    classes.forEach((cl, i) => { for (const v of cl.werte) pts.push({ n: Number(v), on: !!inMask(i) }); });
    pts.sort((a, b) => a.n - b.n);
    const lo = type.kind === 'checkbox' ? 0 : type.min;
    const hi = type.kind === 'checkbox' ? 1 : type.max;
    const out = [];
    for (let i = 0; i < pts.length; i++) {
      if (!pts[i].on) continue;
      let j = i;
      while (j + 1 < pts.length && pts[j + 1].on) j++;
      out.push({ von: i === 0 ? (Number.isFinite(lo) ? lo : null) : pts[i].n, bis: j === pts.length - 1 ? (Number.isFinite(hi) ? hi : null) : pts[j].n });
      i = j;
    }
    return out;
  }
  const enumText = (v) => type?.enums?.find((e) => e.v === v)?.text;
  const out = [];
  classes.forEach((cl, i) => { if (inMask(i)) for (const v of cl.werte) { const x = enumText(v); out.push({ v, ...(x !== undefined ? { text: x } : {}) }); } });
  if (type?.kind === 'enum') { const pos = new Map((type.enums ?? []).map((e, k) => [e.v, k])); out.sort((a, b) => (pos.get(a.v) ?? 1e9) - (pos.get(b.v) ?? 1e9)); }
  return out;
}

function switchInfo(model, ref) {
  const p = model.params[ref];
  const type = model.types?.[p?.type];
  const v = String(p?.value ?? '');
  const text = type?.enums?.find((e) => e.v === v)?.text;
  return { typ: typeInfo(type), standard: { v, ...(text !== undefined ? { text } : {}) } };
}

export function reconstructCheckDetails(model0, ursache, { hasAp2 } = {}) {
  const cached = CONTEXTS.get(model0);
  const ctx = cached && (hasAp2 === undefined || cached.hasAp2 === hasAp2) ? cached : analysisContext(model0, { hasAp2: hasAp2 ?? null });
  if (!ctx.plan.ok) return null;
  const { model, pidKey, koKey } = ctx;
  const s0 = ursache?.parameter?.id;
  const p0 = model.params[s0];
  if (!p0 || !ctx.free(s0)) return null;
  const key = p0.tid ?? s0;
  const switches = causes(ctx).rows.map((r) => r.s).filter((s) => (model.params[s]?.tid ?? s) === key);
  const schalter = { ...paramWithPlace(model, s0), ...switchInfo(model, s0) };
  const mp = menuPaths(model);
  const byKey = new Map();
  for (const s of switches) {
    const inf = influence(ctx, s);
    if (!inf) continue;
    const st = model.types?.[model.params[s]?.type];
    for (const { t, may } of inf.ziele) {
      const k = t.kind === 'parameter' ? `p${pidKey(t.ref)}` : `k${koKey(t.ref)}`;
      const bei = valuesOf(st, inf.classes, may);
      const have = byKey.get(k);
      if (have) {
        const seen = new Set(have.bei.map((x) => JSON.stringify(x)));
        for (const x of bei) if (!seen.has(JSON.stringify(x))) { have.bei.push(x); seen.add(JSON.stringify(x)); }
        continue;
      }
      if (t.kind === 'parameter') byKey.set(k, { art: 'p', ...paramWithPlace(model, t.ref), bei, ord: mp.get(t.ref)?.order ?? Number.MAX_SAFE_INTEGER });
      else { const c = comInfo(model, t.ref); byKey.set(k, { art: 'ko', id: c.id, name: c.name, text: c.text, number: c.nummer, ...(c.tpr ? { tpr: c.tpr } : {}), bei, ord: Number.MAX_SAFE_INTEGER }); }
    }
  }
  const all = [...byKey.values()];
  const ziele = [...all.filter((z) => z.art === 'p').sort((a, b) => a.ord - b.ord), ...all.filter((z) => z.art === 'ko').sort((a, b) => (a.number ?? 0) - (b.number ?? 0))]
    .map((z) => { const out = { ...z }; delete out.ord; return out; });
  return { schalter, ziele, zahlen: { parameter: ziele.filter((z) => z.art === 'p').length, kos: ziele.filter((z) => z.art === 'ko').length } };
}

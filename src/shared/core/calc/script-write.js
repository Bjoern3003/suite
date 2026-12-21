import { N_, format } from '../i18n.js';
import { applyAssigns, assignHistory, setAssignHistory, dynamicEffect } from '../logic.js';
import { activeParamRefs } from '../active-refs.js';
import { valueForRef } from '../multi-page.js';
import { effectiveCharset, patternError, textFit, zeroTerminated } from '../charset.js';
import { acceptParamValue, sameOutput, scriptValue, MAX_TEXT_LENGTH } from './inline.js';
import { assignCalcTargets, calcIndex } from './plan.js';

export const WRITE_INVALID = N_('Der Wert „{value}“ ist für den Parameter „{name}“ nicht zulässig.');
export const WRITE_CALC_FAILED = N_('Der Parameter „{name}“ kann nicht gesetzt werden, da eine Berechnung fehlgeschlagen ist.');
export const WRITE_TOO_LONG = N_('Der Text ist für den Parameter „{name}“ zu lang.');
export const WRITE_PATTERN = N_('Eingabewert entspricht nicht dem angegebenen Format');
const problem = (key, params) => ({ key, params, text: format(key, params) });

export const NO_VALUE = Symbol('nicht darstellbar');
export const TOO_LONG = Symbol('zu lang');
export { MAX_TEXT_LENGTH };

const shown = (raw) => (typeof raw === 'symbol' || raw === null || raw === undefined ? '' : String(raw).slice(0, 80));
const whole = (n) => { const r = Math.round(n) + 0; return Number.isSafeInteger(r) ? r : null; };

function numberOf(raw, empty, comma) {
  if (typeof raw === 'boolean') return raw ? 1 : 0;
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : null;
  if (typeof raw !== 'string') return null;
  const s = raw.trim();
  if (!s) return empty;
  const n = Number(comma ? s.replace(',', '.') : s);
  return Number.isFinite(n) ? n : null;
}

export function convertScriptValue(model, values, ref, raw, charset = effectiveCharset(model).charset) {
  const name = model.params[ref]?.name ?? ref;
  const t = model.types?.[model.params[ref]?.type];
  const invalid = () => ({ error: problem(WRITE_INVALID, { value: shown(raw), name }) });
  switch (t?.kind) {
    case 'number': case 'checkbox': case 'enum': case 'float': {
      const float = t.kind === 'float';
      const read = numberOf(raw, float ? null : 0, float);
      const n = read === null || float ? read : whole(read);
      if (n === null) return invalid();
      if (t.kind === 'enum') {
        if (!t.enums) return { text: String(n) };
        const entry = t.enums.find((e) => e.v !== undefined && Number(e.v) === n);
        return entry ? { text: entry.v } : invalid();
      }
      return (Number.isFinite(t.min) && n < t.min) || (Number.isFinite(t.max) && n > t.max) ? invalid() : { text: String(n) };
    }
    case 'time': {
      const read = typeof raw === 'boolean' ? null : numberOf(raw, null, true);
      const n = read === null ? null : whole(read);
      return n === null || (Number.isFinite(t.min) && n < t.min) || (Number.isFinite(t.max) && n > t.max) ? invalid() : { text: String(n) };
    }
    case 'text': {
      const pattern = (text) => patternError(t, text, model, WRITE_PATTERN);
      const bad = (msg) => ({ error: msg === WRITE_PATTERN ? problem(msg) : { text: msg } });
      if (raw === null || raw === undefined) { const msg = pattern(''); return msg ? bad(msg) : { none: true }; }
      if (raw === NO_VALUE) return invalid();
      const text = raw === TOO_LONG ? null : typeof raw === 'boolean' ? (raw ? 'True' : 'False') : String(raw);
      if (text === null || text.length > MAX_TEXT_LENGTH) return { error: problem(WRITE_TOO_LONG, { name }) };
      if (textFit(text, t.size ? Math.floor(t.size / 8) : undefined, charset, { zeroTerminate: zeroTerminated(model) }).overflow) return { error: problem(WRITE_TOO_LONG, { name }) };
      const msg = pattern(text);
      return msg ? bad(msg) : { text };
    }
    default: {
      const text = typeof raw === 'symbol' ? null : acceptParamValue(model, ref, raw);
      const own = text === null ? null : valueForRef(model, values, ref, text);
      return own === null ? invalid() : { text: own };
    }
  }
}

export function createScriptWriter(model, values, { validate, calculate, active = null, charset }) {
  const act = new Set(active ?? activeParamRefs(model, values));
  let settled = false;

  async function write(ref, raw) {
    const fx = { ref, raw, error: null, set: [], on: [], off: [], history: assignHistory(values) };
    const name = model.params[ref]?.name ?? ref;
    const { text, none, error } = convertScriptValue(model, values, ref, raw, charset);
    if (error) { fx.error = error; return fx; }
    if (none) return fx;
    const check = await validate(ref, text);
    if (!check.ok) { fx.error = { text: check.message, key: check.key }; return fx; }
    if (sameOutput(model, ref, values[ref], text)) return fx;

    let branches = false;
    const log = (r, before) => {
      fx.set.push([r, before]);
      if (dynamicEffect(model, r, before, values[r]).branches) branches = true;
    };
    const set = (r, nv) => {
      const before = values[r];
      values[r] = nv;
      log(r, before);
      if (settled && !dynamicEffect(model, r, before, nv).assigns) return [];
      settled = true;
      const targets = assignCalcTargets(model).all;
      const old = targets.map((x) => values[x]);
      applyAssigns(model, values);
      return targets.filter((x, i) => { if (values[x] === old[i]) return false; log(x, old[i]); return true; });
    };
    const assigned = new Set(set(ref, text));
    if (model.calcs?.length) {
      const idx = calcIndex(model);
      const triggers = new Set([ref, ...(assigned.size ? [...idx.keys()].filter((r) => assigned.has(r)) : [])].filter((r) => idx.has(r)));
      if (triggers.size) {
        try { await calculate(triggers, set); }
        catch {
          undo(fx);
          fx.set = [];
          fx.error = problem(WRITE_CALC_FAILED, { name });
          return fx;
        }
      }
    }
    if (branches) {
      const now = activeParamRefs(model, values);
      for (const r of now) if (!act.has(r)) fx.on.push(r);
      for (const r of act) if (!now.has(r)) fx.off.push(r);
      for (const r of fx.on) act.add(r);
      for (const r of fx.off) act.delete(r);
    }
    return fx;
  }

  function undo(fx) {
    for (let i = fx.set.length - 1; i >= 0; i--) {
      const [r, before] = fx.set[i];
      if (before === undefined) delete values[r]; else values[r] = before;
    }
    setAssignHistory(values, fx.history);
    for (const r of fx.on) act.delete(r);
    for (const r of fx.off) act.add(r);
  }

  function wire(fx) {
    const c = [...new Set([fx.ref, ...fx.set.map(([r]) => r)])];
    return { r: fx.ref, ...encodeRaw(fx.raw), e: fx.error ? fx.error.text : null, c, n: c.map((r) => scriptValue(model, r, values)), on: fx.on, off: fx.off };
  }

  return { write, undo, wire };
}

const ODD = { NaN, Infinity, '-Infinity': -Infinity, long: TOO_LONG, '?': NO_VALUE };
export function encodeRaw(raw) {
  if (raw === NO_VALUE || raw === TOO_LONG) return { v: null, x: raw === TOO_LONG ? 'long' : '?' };
  return typeof raw === 'number' && !Number.isFinite(raw) ? { v: null, x: String(raw) } : { v: raw ?? null, x: '' };
}
export function decodeRaw(v, x) {
  if (x) return Object.hasOwn(ODD, x) ? ODD[x] : NO_VALUE;
  if (typeof v === 'string') return v.length <= MAX_TEXT_LENGTH ? v : TOO_LONG;
  return v === null || typeof v === 'boolean' || typeof v === 'number' ? v : NO_VALUE;
}
const sameRaw = (a, b) => a === b || (a !== a && b !== b);

const sameList = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);
const sameWire = (a, b) => a.e === b.e && sameList(a.c, b.c) && sameList(a.n, b.n) && sameList(a.on, b.on) && sameList(a.off, b.off);
const assumed = ([r, v]) => ({ e: null, c: [r], n: [v], on: [], off: [] });

export async function replayHandler(writer, run, { maxRounds = 200, maxMs = 30000 } = {}) {
  const done = [];
  let known = [];
  const start = Date.now();
  let last = start;
  const stop = (rounds) => ({ effects: [], error: null, over: false, rounds, stopped: true });
  for (let rounds = 1; ; rounds++) {
    const res = await run(known);
    if (res.lost) return { effects: [], error: res.error, over: false, rounds, stopped: false };
    const { writes } = res;
    let k = 0;
    while (k < known.length && k < writes.length && writes[k][0] === known[k].r && sameRaw(writes[k][1], done[k].raw) && writes[k][2] === k) k++;
    const before = known;
    known = known.slice(0, k);
    while (done.length > k) writer.undo(done.pop());
    let wrong = -1;
    for (let i = k; i < writes.length; i++) {
      const fx = await writer.write(writes[i][0], writes[i][1]);
      const w = writer.wire(fx);
      done.push(fx);
      known.push(w);
      if (wrong < 0 && !sameWire(w, before[writes[i][2]] ?? assumed(writes[i]))) wrong = i;
      if (Date.now() - start > maxMs) return stop(rounds);
      if (res.over && wrong >= 0) break;
      if (Date.now() - last > 40) { await new Promise((r) => { setTimeout(r, 0); }); last = Date.now(); }
    }
    if (wrong < 0) return { effects: done, error: res.error, over: res.over || false, rounds, stopped: false };
    if (rounds >= maxRounds || Date.now() - start > maxMs) return stop(rounds);
  }
}

export function updatesOf(effects, base, values) {
  const refs = new Set(effects.flatMap((fx) => fx.set.map(([r]) => r)));
  return [...refs].filter((r) => values[r] !== base[r]).map((r) => [r, values[r]]);
}

export const sameValues = (base, values) => {
  const refs = Object.keys(values);
  return refs.length === Object.keys(base).length && refs.every((r) => values[r] === base[r]);
};

export function adoptUpdates(model, values, updates, history = null) {
  if (!updates.length) return;
  const own = assignHistory(values);
  for (const [r, v] of updates) values[r] = v;
  if (history?.end) {
    const extra = own && own !== history.start ? [...own].filter((r) => !history.start?.has(r)) : [];
    setAssignHistory(values, new Set([...history.end, ...extra]));
  }
  applyAssigns(model, values);
}

import { N_, format, uiLangOf } from '../core/i18n.js';
import { SANDBOX_WORKER_SOURCE, MAX_PROTOCOL_TEXT, MAX_WRITES } from './sandbox-worker.js';
import { acceptValue, acceptParamValue, scriptValue, inlineJob, jobKey, parseOutputs, outputError, sameOutput, compileInline, outputRangeProblem } from '../core/calc/inline.js';
import { planCalcs, calcSnapshot, changedSince, hasRunnableCalcs } from '../core/calc/plan.js';
import { prepareRecalc, planRecalc } from '../core/upgrade.js';
import { createScriptWriter, replayHandler, updatesOf, decodeRaw, MAX_TEXT_LENGTH } from '../core/calc/script-write.js';
import { initialValues, assignHistory, setAssignHistory } from '../core/logic.js';
import * as VBS from '../core/calc/vbs.js';

export { acceptValue, acceptParamValue, MAX_WRITES };

export const sandboxOptions = { timeout: 3000, startTimeout: 30000, rounds: 200, total: 30000 };
const MAX_ERROR_LENGTH = 500;
const WORKER_URL = 'data:text/javascript;charset=utf-8,' + encodeURIComponent(SANDBOX_WORKER_SOURCE);

const OFFLINE_ERROR = N_('Online-Zugriff (Geräteverbindung) ist hier nicht möglich');
const UNSUPPORTED_ERROR = N_('{name}() wird hier nicht unterstützt');
const LOCKED_ERROR = N_('Die Sandbox für Skripte ist nicht abgesichert; das Skript wurde nicht ausgeführt.');
const MISSING_ERROR = N_('Funktion fehlt: {name}');
const THROWN_ERROR = N_('Das Skript hat einen Fehler ausgelöst, der sich nicht als Text darstellen lässt.');
const TOO_MANY_WRITES = N_('Das Skript setzt zu viele Parameter (Endlosschleife?).');
const TOO_MUCH_TEXT = N_('Das Skript schreibt zu viel Text in die Parameter.');
const NOT_SETTLED = N_('Die Aktion ließ sich nicht zu Ende rechnen, es wurde nichts geändert.');
export const coded = (key, params) => Object.assign(new Error(format(key, params)), { key, params });

const runners = new Map();
const TIMED_OUT = N_('Zeitüberschreitung');
const BAD_RESULT = N_('Das Ergebnis für „{name}“ ist ungültig (keine endliche Zahl oder zu langer Text).');
const timeoutError = () => Object.assign(new Error(TIMED_OUT), { timeout: true });
export function createRunner(script, opts = {}) {
  let seq = 0;
  const pending = new Map();
  let worker = null;
  let startError = null;
  try { worker = new Worker(opts.url ?? WORKER_URL); } catch (e) { startError = e; }
  const runner = { worker, pending, ready: null, error: null, disposed: false };
  let started = false;
  let startTimer = null;
  const onStart = [];
  const markStarted = () => { if (started) return; started = true; clearTimeout(startTimer); for (const f of onStart.splice(0)) f(); };
  if (!worker) {
    runner.dispose = () => {};
    runner.call = () => Promise.reject(new Error(String(startError?.message ?? startError)));
    runner.ready = Promise.resolve();
    runner.error = startError instanceof Error ? startError : new Error(String(startError));
    return runner;
  }
  worker.onmessage = (ev) => {
    const m = ev.data;
    markStarted();
    if (m && typeof m === 'object' && m.type === 'started' && !('id' in m)) return;
    if (opts.onProgress && m && typeof m === 'object' && m.type === 'progress' && !('id' in m)) { opts.onProgress(m); return; }
    if (opts.onWrite && m && typeof m === 'object' && m.type === 'write' && !('id' in m)) { opts.onWrite(m); return; }
    const p = m && typeof m === 'object' && Number.isInteger(m.id) ? pending.get(m.id) : null;
    if (!p || m.type !== p.expect) {
      console.warn('Skript der Applikation: unerwartete Antwort des Sandbox-Workers verworfen');
      return;
    }
    pending.delete(m.id);
    const reject = (err) => { if (m.output !== undefined) err.partialOutput = m.output; p.reject(err); };
    if (m.code === 'locked') {
      console.warn('Skript der Applikation: Sandbox nicht abgesichert, Skript nicht ausgeführt –', String(m.detail ?? '').slice(0, MAX_ERROR_LENGTH));
      reject(Object.assign(coded(LOCKED_ERROR), { locked: true }));
      return;
    }
    if (m.code === 'offline') { reject(coded(OFFLINE_ERROR)); return; }
    if (m.code === 'missing') { reject(coded(MISSING_ERROR, { name: String(typeof m.name === 'string' ? m.name : '').slice(0, 80) })); return; }
    if (m.code === 'thrown') { reject(coded(THROWN_ERROR)); return; }
    if (m.code === 'writes') { reject(coded(m.name === 'text' ? TOO_MUCH_TEXT : TOO_MANY_WRITES)); return; }
    if (m.code === 'write') { reject(Object.assign(coded(VALIDATION_FAILED), { write: Number(m.name) })); return; }
    const extra = m.code && opts.codeError ? opts.codeError(m) : null;
    if (extra) { reject(extra); return; }
    if (m.code === 'unsupported') { reject(coded(UNSUPPORTED_ERROR, { name: String(typeof m.name === 'string' ? m.name : '').slice(0, 80) })); return; }
    m.error ? reject(new Error(String(m.error).slice(0, MAX_ERROR_LENGTH))) : p.resolve(m);
  };
  const fail = (err) => {
    if (runner.disposed) return;
    runner.disposed = true;
    runner.failed = err;
    clearTimeout(startTimer);
    onStart.length = 0;
    worker.terminate();
    if (runners.get(script) === runner) runners.delete(script);
    for (const p of pending.values()) p.reject(err);
    pending.clear();
  };
  worker.onerror = (ev) => fail(new Error(String(ev?.message || 'Worker').slice(0, MAX_ERROR_LENGTH)));
  runner.dispose = () => fail(timeoutError());
  startTimer = setTimeout(() => { if (!started) fail(Object.assign(timeoutError(), { start: true })); }, sandboxOptions.startTimeout);
  const post = (msg, { timeout = sandboxOptions.timeout, expect } = {}) => new Promise((resolve, reject) => {
    if (runner.disposed) { reject(runner.failed ?? timeoutError()); return; }
    const id = ++seq;
    pending.set(id, { resolve, reject, expect: expect ?? (msg.type === 'init' ? 'ready' : 'result') });
    worker.postMessage({ ...msg, id });
    const arm = () => setTimeout(() => { if (pending.has(id)) { pending.delete(id); reject(timeoutError()); runner.dispose(); } }, timeout);
    if (timeout !== null) { if (started) arm(); else onStart.push(arm); }
  });
  runner.call = post;
  runner.ready = opts.init === false ? Promise.resolve() : post({ type: 'init', script }).catch((e) => { runner.error = e; });
  return runner;
}

function runnerFor(script) {
  if (!runners.has(script)) runners.set(script, createRunner(script));
  return runners.get(script);
}

export const VALIDATION_TIMEOUT = N_('Die Prüfung der Applikation hat zu lange gedauert und wurde abgebrochen.');

const messagesOf = (model) => (model.messages ?? []).map((m) => [m.name, String(m.id ?? '').split('-').pop(), m.text]);

export const errorKeyOf = (e) => (e?.key ? { errorKey: e.key, errorParams: e.params } : {});

const toScript = scriptValue;

export const calcOptions = { vbs: VBS };
export const resetVbsTranslator = () => { compiled.clear(); };

const compiled = new Map();
const COMPILED_MAX = 4000;
const calcLang = (lang) => uiLangOf(lang) ?? uiLangOf(globalThis.document?.documentElement?.lang) ?? 'de';
function compiledOf(job, vbs, lang) {
  if (job.lang !== 'vbs') return compileInline(job, null);
  const key = `${lang}|${job.code}|${job.names.join(',')}|${job.outs.join(',')}`;
  if (!compiled.has(key)) {
    if (compiled.size >= COMPILED_MAX) compiled.clear();
    compiled.set(key, compileInline(job, vbs, { lang }));
  }
  return compiled.get(key);
}
let funcRunner = null;
async function funcRunnerFor(script) {
  if (!funcRunner || funcRunner.script !== script || funcRunner.runner.disposed) {
    funcRunner?.runner.dispose();
    const runner = createRunner('', { init: false });
    funcRunner = { script, runner };
    runner.sent = runner.call({ type: 'script', script }, { expect: 'result' }).catch((e) => { runner.error = e; });
  }
  await funcRunner.runner.sent;
  return funcRunner.runner;
}
async function execInline(job, lang, retried = false, script = '') {
  const c = compiledOf(job, job.lang === 'vbs' ? calcOptions.vbs : null, lang);
  if (c.error) throw Object.assign(new Error(c.error), { tool: true });
  if (job.func && !script) throw Object.assign(new Error('Skript der Applikation fehlt'), { tool: true });
  const runner = job.func ? await funcRunnerFor(script) : runnerFor('');
  await runner.ready;
  if (runner.error) throw runner.error;
  const res = await runner.call({ type: 'inline', code: c.code, names: c.names, vals: job.vals, outs: c.outs, func: !!job.func });
  const err = outputError(res.output);
  if (err) {
    if (err.poisoned) runner.dispose();
    if (err.poisoned && err.text.startsWith('~') && !retried) return execInline(job, lang, true, script);
    throw Object.assign(new Error(err.text), { script: true });
  }
  const list = parseOutputs(res.output, job.outs.length);
  if (!list) throw Object.assign(new Error('ungültige Antwort'), { script: true });
  return list;
}

export class CalcRejected extends Error {
  constructor(calc, dir, reason) {
    super(`Berechnung ${calc.name} (${dir.toUpperCase()}): ${reason?.key ? format(reason.key, reason.params) : reason}`);
    this.name = 'CalcRejected';
    this.calc = calc.name;
    this.dir = dir;
    this.reason = reason?.key ? reason : String(reason);
  }
}
const rangeProblem = outputRangeProblem;

async function runOne(model, values, calc, dir, setRef, lang, strict = false) {
  const fail = (reason) => { if (strict) { const e = new CalcRejected(calc, dir, reason); console.warn(e.message); throw e; } };
  const t = calc[dir];
  const to = dir === 'lr' ? calc.R : calc.L;
  const from = dir === 'lr' ? calc.L : calc.R;
  const changed = [];
  if (t.fn) {
    if (!model.script) return changed;
    const runner = runnerFor(model.script);
    await runner.ready;
    if (runner.error) { console.warn('Skript der Applikation:', runner.error); return changed; }
    const input = Object.fromEntries(from.map((p) => [p.alias, toScript(model, p.ref, values)]));
    const output = Object.fromEntries(to.map((p) => [p.alias, toScript(model, p.ref, values)]));
    let res;
    try { res = await runner.call({ type: 'call', fn: t.fn, input, output, context: t.params ?? {} }); }
    catch (e) { console.warn(`Berechnung ${calc.name} (${t.fn}):`, e.message); fail(e?.timeout ? { key: TIMED_OUT } : String(e?.message ?? e)); return changed; }
    const out = res.output && typeof res.output === 'object' && !Array.isArray(res.output) ? res.output : {};
    for (const p of to) {
      if (!Object.hasOwn(out, p.alias)) continue;
      const nv = acceptParamValue(model, p.ref, out[p.alias]);
      if (nv === null) { console.warn(`Berechnung ${calc.name} (${t.fn}): Wert für „${p.alias}“ verworfen (nur Zahl oder Text bis ${MAX_TEXT_LENGTH} Zeichen)`); fail({ key: BAD_RESULT, params: { name: p.alias } }); continue; }
      const bad = strict ? rangeProblem(model, p.ref, nv) : null;
      if (bad) fail(bad);
      if (values[p.ref] !== nv) { setRef(p.ref, nv); changed.push(p.ref); }
    }
    return changed;
  }
  const job = inlineJob(model, calc, dir, values);
  if (!job) return changed;
  let list;
  try { list = await execInline(job, lang); }
  catch (e) { console.warn(`Berechnung ${calc.name} (${dir.toUpperCase()}):`, e?.message ?? e); fail(e?.timeout ? { key: TIMED_OUT } : String(e?.message ?? e)); return changed; }
  job.outRefs.forEach((ref, i) => {
    const nv = acceptParamValue(model, ref, list[i]);
    if (nv === null) { console.warn(`Berechnung ${calc.name} (${dir.toUpperCase()}): Wert für „${job.outs[i]}“ verworfen (nur Zahl oder Text bis ${MAX_TEXT_LENGTH} Zeichen)`); fail({ key: BAD_RESULT, params: { name: job.outs[i] } }); return; }
    const bad = strict ? rangeProblem(model, ref, nv) : null;
    if (bad) fail(bad);
    if (!sameOutput(model, ref, values[ref], nv)) { setRef(ref, nv); changed.push(ref); }
  });
  return changed;
}

export async function runCalculations(model, values, changedRefs, setRef, opts = {}) {
  if (!model.calcs?.length) return [];
  const lang = calcLang(opts.lang);
  const changed = [];
  const done = new Set();
  let triggers = new Set(changedRefs);
  if (opts.before) for (const r of changedSince(opts.before, values)) triggers.add(r);
  for (let wave = 0; wave < 32 && triggers.size; wave++) {
    const { order, cyclic } = planCalcs(model, triggers, done);
    if (cyclic.length) console.warn('Berechnungen im Zyklus nicht ausgeführt:', cyclic.map((c) => c.name).join(', '));
    const next = new Set();
    const touched = new Set(triggers);
    for (const { calc, dir } of order) {
      const from = dir === 'lr' ? calc.L : calc.R;
      if (!from.some((p) => touched.has(p.ref))) continue;
      done.add(calc);
      const snap = calcSnapshot(model, values);
      const outs = await runOne(model, values, calc, dir, setRef, lang, !!opts.strict);
      for (const r of outs) { changed.push(r); touched.add(r); }
      for (const r of changedSince(snap, values)) if (!outs.includes(r)) { touched.add(r); next.add(r); changed.push(r); }
    }
    triggers = next;
  }
  return [...new Set(changed)];
}

const RECALC_ROUNDS = 8;
export async function planRecalcValues(model, values, opts = {}) {
  if (!model.calcs?.length) return { changes: [], failed: [], skipped: [] };
  const prep = prepareRecalc(model, values, { defaults: opts.defaults ?? initialValues(model) });
  const results = {};
  const state = { spent: 0, stopped: false };
  for (let round = 0; ; round++) {
    const missing = new Map();
    const exec = (job) => {
      const k = jobKey(job);
      if (Object.hasOwn(results, k)) { const r = results[k]; return Array.isArray(r) ? r : r === null ? null : undefined; }
      missing.set(k, job);
      return undefined;
    };
    const plan = planRecalc(model, values, { prep, calc: exec });
    if (!missing.size || round >= RECALC_ROUNDS) return plan;
    Object.assign(results, await runCalcJobs([...missing].map(([key, job]) => ({ key, job })), { script: model.script ?? '', lang: opts.lang, state }));
  }
}

export async function withCalcs(model, run, { rounds = 8, lang: wantLang } = {}) {
  if (!hasRunnableCalcs(model)) return run(null);
  const lang = calcLang(wantLang);
  const cache = new Map();
  for (let i = 0; ; i++) {
    const missing = new Map();
    const exec = (job) => {
      const k = jobKey(job);
      if (cache.has(k)) return cache.get(k);
      missing.set(k, job);
      return null;
    };
    const res = run(exec);
    if (!missing.size) return res;
    if (i >= rounds) { console.warn(`Berechnungen: nach ${rounds} Wiederholungen noch ${missing.size} Läufe offen – sie bleiben ohne Ergebnis`); return res; }
    for (const [k, job] of missing) cache.set(k, await execInline(job, lang, false, model.script).catch((e) => { console.warn(`Berechnung ${job.id} (${job.dir.toUpperCase()}):`, e?.message ?? e); return null; }));
  }
}

export async function runCalcJobs(list, { script = '', lang: wantLang, state = { spent: 0, stopped: false }, budget = 10000, onProgress = null } = {}) {
  const lang = calcLang(wantLang);
  const out = {};
  if (typeof Worker !== 'function') state.stopped = true;
  let done = 0;
  const tick = () => { done++; try { onProgress?.({ done, total: list.length }); } catch { } };
  for (const { key, job } of list) {
    if (state.stopped || state.spent >= budget) { out[key] = false; tick(); continue; }
    const t0 = Date.now();
    try { out[key] = await execInline(job, lang, false, script); }
    catch (e) {
      console.warn(`Berechnung ${job.id} (${job.dir.toUpperCase()}):`, e?.message ?? e);
      if (e?.script || (e?.timeout && !e.start)) out[key] = null;
      else { out[key] = false; if (!e?.tool) state.stopped = true; }
    }
    state.spent += Date.now() - t0;
    tick();
  }
  return out;
}

export const moduleInstanceOf = (id) => /^(.*_M-\d+(?:_MI-\d+)?)_B-/.exec(id ?? '')?.[1] ?? null;

export function eventRequest(model, values, btn, activeRefs) {
  let context = {};
  try { context = btn.hparams ? JSON.parse(btn.hparams) : {}; } catch { }
  const refs = Object.keys(model.params);
  return {
    type: 'event', fn: btn.handler, refs, vals: refs.map((r) => toScript(model, r, values)), act: refs.map((r) => (activeRefs?.has(r) ? 1 : 0)),
    names: refs.map((r) => model.params[r].name ?? ''), inst: moduleInstanceOf(btn.id), context, msgs: messagesOf(model),
  };
}

export const scriptWriter = (model, values, { active = null, lang, charset } = {}) => createScriptWriter(model, values, {
  active, charset,
  validate: async (ref, text) => {
    const r = validationsOf(model, ref).length ? await validateChange(model, values, ref, text) : { ok: true };
    return { ok: r.ok, message: r.message, ...([VALIDATION_FAILED, VALIDATION_TIMEOUT].includes(r.message) && { key: r.message }) };
  },
  calculate: (triggers, set) => runCalculations(model, values, triggers, set, { strict: true, lang }),
});
export function copyValues(values) {
  const copy = { ...values };
  setAssignHistory(copy, assignHistory(values));
  return copy;
}

export const denied = (error, effects) => {
  const own = effects[error?.write]?.error;
  return own ? Object.assign(new Error(own.text), { key: own.key, params: own.params }) : error;
};

export const acceptWrite = (model, ref, v, x) => (typeof ref === 'string' && Object.hasOwn(model.params, ref) ? [ref, decodeRaw(v, x)] : null);
function acceptProtocol(model, output) {
  const { refs, vals, odd = [], used = [] } = output ?? {};
  if (!Array.isArray(refs) || !Array.isArray(vals) || !Array.isArray(used) || !Array.isArray(odd) || refs.length !== vals.length || refs.length > MAX_WRITES
    || vals.reduce((n, v) => n + (typeof v === 'string' ? Math.min(v.length, MAX_TEXT_LENGTH) : 0), 0) > MAX_PROTOCOL_TEXT) {
    console.warn('Skript der Applikation: Ergebnis des Handlers verworfen (ungültige Form oder zu viele Einträge)');
    return [];
  }
  const out = [];
  refs.forEach((ref, i) => {
    const write = acceptWrite(model, ref, vals[i], odd[i]);
    if (!write) { console.warn('Skript der Applikation: Wert des Handlers verworfen (fremde Referenz)'); return; }
    out.push([...write, Number.isInteger(used[i]) ? used[i] : -1]);
  });
  return out;
}

export async function runEventHandler(model, values, btn, setRef, activeRefs, { charset } = {}) {
  if (!model.script || !btn.handler) return { changed: [], error: null };
  const base = copyValues(values);
  const copy = copyValues(values);
  const request = eventRequest(model, base, btn, activeRefs);
  const fixed = { seed: Math.floor(Math.random() * 2 ** 32), now: Date.now() };
  const overOf = (output) => (output?.over === 'text' ? 'text' : !!output?.over);
  const run = async (fx) => {
    const runner = createRunner(model.script, { init: false });
    try {
      try { await runner.call({ type: 'init', script: model.script, ...fixed }); }
      catch (e) { return { lost: true, error: e.locked ? e : new Error(String(e)) }; }
      const res = await runner.call({ ...request, fx });
      return { writes: acceptProtocol(model, res.output), over: overOf(res.output), error: null };
    } catch (e) {
      if (e?.partialOutput === undefined) return { lost: true, error: e };
      return { writes: acceptProtocol(model, e.partialOutput), over: overOf(e.partialOutput), error: e };
    } finally { runner.dispose(); }
  };
  const res = await replayHandler(scriptWriter(model, copy, { active: activeRefs, charset }), run, { maxRounds: sandboxOptions.rounds, maxMs: sandboxOptions.total });
  if (res.stopped) console.warn(`Skript der Applikation: ${btn.handler} nach ${res.rounds} Läufen nicht zu Ende gerechnet, nichts übernommen`);
  const error = res.stopped ? coded(NOT_SETTLED) : res.over ? coded(res.over === 'text' ? TOO_MUCH_TEXT : TOO_MANY_WRITES) : denied(res.error, res.effects);
  if (error) return { changed: [], error: error.message, ...errorKeyOf(error) };
  const updates = updatesOf(res.effects, base, copy);
  for (const [ref, nv] of updates) setRef(ref, nv);
  return { changed: updates.map(([r]) => r), error: null, history: { start: assignHistory(base), end: assignHistory(copy) } };
}

export const VALIDATION_FAILED = N_('Der Parameterwert kann nicht gesetzt werden, da die Validierung fehlgeschlagen ist.');

const BY_REF = Symbol('validationsByRef');
export function validationsOf(model, ref) {
  if (!model?.validations?.length) return [];
  let idx = model[BY_REF];
  if (!idx) {
    idx = new Map();
    for (const v of model.validations) {
      for (const r of v.refs) {
        if (!model.params[r.ref]) continue;
        const list = idx.get(r.ref) ?? [];
        if (!list.includes(v)) list.push(v);
        idx.set(r.ref, list);
      }
    }
    Object.defineProperty(model, BY_REF, { value: idx });
  }
  return idx.get(ref) ?? [];
}

const aliasOf = (model, r) => r.alias || model.params[r.ref]?.name || r.ref;

async function runValidation(model, values, v, changedRef, next) {
  if (!model.script) return { ok: true, message: '', error: null };
  const hit = v.refs.find((r) => r.ref === changedRef) ?? v.refs[0];
  const input = {};
  for (const r of v.refs) {
    input[aliasOf(model, r)] = r.ref === changedRef ? toScript(model, r.ref, { [r.ref]: String(next) }) : toScript(model, r.ref, values);
  }
  const runner = runnerFor(model.script);
  await runner.ready;
  if (runner.error?.timeout) return { ok: false, message: VALIDATION_TIMEOUT, error: runner.error.message };
  if (runner.error) return { ok: true, message: '', error: String(runner.error) };
  const msgs = messagesOf(model);
  try {
    const res = await runner.call({ type: 'validate', fn: v.fn, input, changed: aliasOf(model, hit), prev: toScript(model, hit.ref, values), context: v.params ?? {}, msgs });
    const ok = res.output?.ok === true;
    const msg = typeof res.output?.message === 'string' ? res.output.message.slice(0, MAX_ERROR_LENGTH) : '';
    return { ok, message: ok ? '' : (msg || VALIDATION_FAILED), error: null };
  } catch (e) {
    console.warn(`Prüfung ${v.name} (${v.fn}):`, e.message);
    if (e.timeout) return { ok: false, message: VALIDATION_TIMEOUT, error: e.message };
    return { ok: true, message: '', error: e.message };
  }
}

export async function validateChange(model, values, ref, next) {
  const failed = [];
  let message = '';
  for (const v of validationsOf(model, ref)) {
    const r = await runValidation(model, values, v, ref, next);
    if (!r.ok) { failed.push(v.id); message ||= r.message; }
  }
  return { ok: !failed.length, message, failed };
}

export async function validateStored(model, values, list) {
  const out = new Map();
  for (const v of list) {
    const first = v.refs[0]?.ref;
    const r = await runValidation(model, values, v, first, values[first] ?? model.params[first]?.value ?? '');
    out.set(v.id, r.ok ? '' : r.message);
  }
  return out;
}

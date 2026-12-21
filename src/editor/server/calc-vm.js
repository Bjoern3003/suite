import { spawn as nodeSpawn } from 'node:child_process';
import { withoutOpenknxEnv } from '../../shared/server/access/child-env.js';
import * as VBS from '../../shared/core/calc/vbs.js';
import { INLINE_RUNNER_SOURCE, MAX_OUTPUT_LENGTH, compileInline, jobKey, parseOutputs, outputError } from '../../shared/core/calc/inline.js';

export const MAX_BUNDLE = 200;
const MAX_BUNDLE_BYTES = 400000;
const MAX_BUNDLE_REPLY = 1000000;
const NOT_RUN = Symbol('nichtGerechnet');

const BATCH_SOURCE = `(function (G, run, key) {
  'use strict';
  var now = G.Date.now, quote = G.JSON.stringify, res = null, fin = true, cur = -1;
  function list() { var s = '['; for (var i = 0; i < res.length; i++) s += (i ? ',' : '') + quote(res[i]); return s + ']'; }
  return function batch(k, script, jobs, budget, slice, maxReply, seq) {
    'use strict';
    if (k !== key) return '';
    if (jobs === null) return res === null || seq !== cur ? '' : (fin ? 'f' : 'c') + list();
    res = []; fin = false; cur = seq;
    var t0 = now(), chars = 0;
    for (var i = 0; i < jobs.length; i++) {
      if (i) { var dt = now() - t0; if (dt >= budget || dt >= slice || chars >= maxReply) break; }
      var j = jobs[i], r = run((j[4] ? script + '\\n' : '') + j[0], j[1], j[2], j[3]);
      if (typeof r !== 'string') r = '!Antwort ungültig';
      res[res.length] = r;
      chars += r.length;
      if (r.length > 1 && r[0] === '!' && r[1] === '!') break;
    }
    fin = true;
    return 'e' + list();
  };
})`;

const BOOT = "process.once('message', (m) => { const ipc = { on: (f) => process.on('message', f), send: (x) => process.send(x), onClose: (f) => process.on('disconnect', f) }; require('node:vm').runInThisContext(m.src)(require, ipc); });";
export const CHILD_SOURCE = `(function (require, ipc) {
  'use strict';
  const vm = require('node:vm');
  const { randomUUID } = require('node:crypto');
  let ctx = null, key = '', script = '';
  const fresh = () => {
    const t0 = performance.now();
    ctx = vm.createContext(Object.create(null), { codeGeneration: { strings: true, wasm: false }, microtaskMode: 'afterEvaluate' });
    key = randomUUID();
    vm.runInContext('Object.defineProperty(globalThis, "$okxCalcRun", { value: (' + ${JSON.stringify(INLINE_RUNNER_SOURCE)} + ')(globalThis), writable: false, configurable: false, enumerable: false });'
      + 'Object.defineProperty(globalThis, "$okxCalcBatch", { value: (' + ${JSON.stringify(BATCH_SOURCE)} + ')(globalThis, $okxCalcRun, ' + JSON.stringify(key) + '), writable: false, configurable: false, enumerable: false });', ctx);
    vm.runInContext('$okxCalcRun("", [], [], [])', ctx);
    return performance.now() - t0;
  };
  const MAX_REPLY = ${MAX_BUNDLE_REPLY};
  const parse = (r) => {
    if (typeof r !== 'string' || r.length < 3) return null;
    let list;
    try { list = JSON.parse(r.slice(1)); } catch { return null; }
    return Array.isArray(list) && list.every((x) => typeof x === 'string') ? { tag: r[0], list } : null;
  };
  ipc.on((m) => {
    if (typeof m.script === 'string') { script = m.script; return; }
    const jobs = Array.isArray(m.jobs) ? m.jobs : [];
    const outs = [];
    let spent = 0, chars = 0, evaluated = false, seq = 0;
    const run = (src) => {
      evaluated = true;
      const t0 = performance.now();
      try { return vm.runInContext(src, ctx, { timeout: m.timeout }); } finally { spent += performance.now() - t0; }
    };
    const check = () => {
      const t0 = performance.now();
      try { return vm.runInContext('$okxCalcRun(null)', ctx); } finally { spent += performance.now() - t0; }
    };
    const push = (r) => { const out = typeof r === 'string' ? r.slice(0, ${MAX_OUTPUT_LENGTH + 2}) : '!Antwort ungültig'; outs.push(out); chars += out.length; };
    const full = () => (outs.length > 0 && chars >= MAX_REPLY) || ((outs.length > 0 || evaluated) && spent >= m.budget);
    const once = (j) => {
      if (!ctx) spent += fresh();
      let r = run('$okxCalcRun(' + JSON.stringify((j.func ? script + '\\n' : '') + j.code) + ',' + JSON.stringify(j.names) + ',' + JSON.stringify(j.vals) + ',' + JSON.stringify(j.outs) + ')');
      if (typeof r === 'string' && !r.startsWith('!!') && run('$okxCalcRun(null)') !== '') r = '!!' + (r[0] === '!' ? r.slice(1) : 'globaler Bereich nach Mikroaufgaben verändert');
      return r;
    };
    const single = (j) => {
      try {
        let r = once(j);
        if (typeof r === 'string' && r.startsWith('!!~')) { ctx = null; r = once(j); }
        if (typeof r === 'string' && r.startsWith('!!')) ctx = null;
        return r;
      } catch (e) { ctx = null; return null; }
    };
    let pos = 0, hi = jobs.length, again = -1, stop = false;
    const accepted = () => { if (pos >= hi) hi = jobs.length; };
    const slow = (to) => {
      while (pos < to) {
        if (full()) { stop = true; return; }
        const r = single(jobs[pos]);
        if (r === null) { outs.push(null); stop = true; return; }
        push(r);
        pos++;
      }
      accepted();
    };
    while (pos < jobs.length && !stop && !full()) {
      if (!ctx) spent += fresh();
      const to = Math.min(hi, jobs.length);
      const part = jobs.slice(pos, to);
      const nr = ++seq;
      const src = '$okxCalcBatch(' + JSON.stringify(key) + ',' + JSON.stringify(part.some((j) => j.func) ? script : '') + ','
        + JSON.stringify(part.map((j) => [j.code, j.names, j.vals, j.outs, !!j.func])) + ',' + (m.budget - spent) + ',' + Math.max(1, m.timeout / 2) + ',' + (MAX_REPLY - chars) + ',' + nr + ')';
      let r, cut = false;
      try { r = run(src); } catch (e) { cut = true; }
      if (cut) {
        let st = null;
        try { st = parse(run('$okxCalcBatch(' + JSON.stringify(key) + ',"",null,0,0,0,' + nr + ')')); } catch (e) { st = null; }
        ctx = null;
        if (st && st.tag === 'c' && st.list.length < part.length) {
          if (!st.list.length) { outs.push(null); stop = true; break; }
          hi = pos + st.list.length;
          continue;
        }
        slow(pos + (st && st.tag === 'f' ? Math.min(st.list.length, part.length) : part.length));
        continue;
      }
      const res = parse(r);
      if (!res || res.tag !== 'e' || !res.list.length || res.list.length > part.length) { ctx = null; slow(to); continue; }
      const list = res.list, last = list[list.length - 1];
      if (last.startsWith('!!')) {
        ctx = null;
        if (list.length > 1) { hi = pos + list.length - 1; continue; }
        if (last.startsWith('!!~') && again !== pos) { again = pos; continue; }
        push(last);
        pos++;
        accepted();
        continue;
      }
      let clean = false;
      try { clean = check() === ''; } catch (e) { clean = false; }
      if (!clean) { ctx = null; slow(pos + list.length); continue; }
      for (const o of list) push(o);
      pos += list.length;
      accepted();
    }
    ipc.send({ id: m.id, outs, spent });
  });
  ipc.onClose(() => process.exit(0));
  ipc.send({ ready: true });
})`;

export function desktopChildEntry(memoryMb = 64) {
  const worker = `const { parentPort } = require('node:worker_threads');
(${CHILD_SOURCE})(require, { on: (f) => parentPort.on('message', f), send: (m) => parentPort.postMessage(m), onClose: () => {} });`;
  return `'use strict';
const { Worker } = require('node:worker_threads');
const port = process.parentPort;
const w = new Worker(${JSON.stringify(worker)}, { eval: true, env: {}, resourceLimits: { maxOldGenerationSizeMb: ${Number(memoryMb)}, maxYoungGenerationSizeMb: 3, stackSizeMb: 1 } });
w.on('message', (m) => port.postMessage(m));
w.on('error', () => process.exit(1));
w.on('exit', () => process.exit(1));
port.on('message', (e) => w.postMessage(e.data));
`;
}

export function defaultSpawn(memoryMb) {
  if (process.versions.electron) return null;
  return () => nodeSpawn(process.execPath, [`--max-old-space-size=${memoryMb}`, '--max-semi-space-size=1', '--stack-size=900', '-e', BOOT], { stdio: ['ignore', 'ignore', 'ignore', 'ipc'], windowsHide: true, shell: false, env: { ...withoutOpenknxEnv(process.env), NODE_OPTIONS: '' } });
}

export function createServerCalc({ timeout = 1000, budget = 10000, memoryMb = 64, vbs = VBS, spawn, idleMs = 5000, maxParallel = 2 } = {}) {
  const starter = spawn === undefined ? defaultSpawn(memoryMb) : spawn;
  let active = 0;
  const queue = [];
  const acquire = () => (active < maxParallel ? (active++, Promise.resolve()) : new Promise((resolve) => queue.push(resolve)));
  const release = () => { const next = queue.shift(); if (next) next(); else active--; };
  const compiled = new Map();
  const compiledOf = (job, lang) => {
    if (job.lang !== 'vbs') return compileInline(job, null);
    const key = `${lang}|${job.code}|${job.names.join(',')}|${job.outs.join(',')}`;
    if (!compiled.has(key)) { if (compiled.size >= 4000) compiled.clear(); compiled.set(key, compileInline(job, vbs, { lang })); }
    return compiled.get(key);
  };
  function session({ lang = 'de', script = '', change = false } = {}) {
    const what = change ? 'des Applikationswechsels' : 'dieser Rekonstruktion';
    const cache = new Map();
    const missing = new Map();
    let child = null, ready = null, seq = 0, spent = 0, idle = null, slot = false, closed = false;
    const waiting = new Map();
    const s = { stopped: starter ? null : 'kein Kindprozess (Desktop-Programm)', get pending() { return missing.size; } };
    if (!starter) console.warn(`Berechnungen ${what}: kein Kindprozess verfügbar – ohne Berechnungen`);
    const kill = () => {
      if (!child) return;
      const c = child;
      child = null;
      if (slot) { slot = false; release(); }
      try { c.kill('SIGKILL'); } catch { }
      for (const r of waiting.values()) r(null);
      waiting.clear();
    };
    s.stop = (why, job) => {
      if (!s.stopped) console.warn(`Berechnungen ${what} abgeschaltet: ${why}${job ? ` (bei ${job.id} ${job.dir.toUpperCase()})` : ''}`);
      s.stopped = why;
      missing.clear();
      kill();
    };
    const start = () => {
      child = starter();
      const c = child;
      c.unref?.();
      c.channel?.unref?.();
      ready = new Promise((resolve) => {
        const timer = setTimeout(() => resolve(false), 10000);
        const done = (v) => { clearTimeout(timer); resolve(v); };
        c.on('message', (m) => {
          if (m?.ready) { if (script) c.send({ script }); done(true); return; }
          const r = waiting.get(m?.id);
          if (r) { waiting.delete(m.id); r(Array.isArray(m.outs) ? m : null); }
        });
        c.on('exit', () => { done(false); if (child === c) { child = null; if (slot) { slot = false; release(); } for (const r of waiting.values()) r(null); waiting.clear(); } });
        c.on('error', () => { done(false); });
      });
      c.send({ src: CHILD_SOURCE });
    };
    const ask = (msg, limit) => new Promise((resolve) => {
      const id = ++seq;
      const timer = setTimeout(() => { waiting.delete(id); resolve(null); kill(); }, limit);
      waiting.set(id, (m) => { clearTimeout(timer); resolve(m); });
      child.send({ ...msg, id, timeout });
    });
    s.exec = (job) => {
      const key = jobKey(job);
      if (cache.has(key)) return cache.get(key);
      if (!s.stopped) missing.set(key, job);
      return null;
    };
    s.execChange = (job) => {
      const key = jobKey(job);
      if (cache.has(key)) { const r = cache.get(key); return r === NOT_RUN ? undefined : r; }
      if (!s.stopped) missing.set(key, job);
      return undefined;
    };
    const noResult = change ? NOT_RUN : null;
    s.fill = async () => {
      clearTimeout(idle);
      const list = [...missing];
      missing.clear();
      let i = 0;
      while (i < list.length) {
        if (s.stopped) break;
        if (spent >= budget) { s.stop(`Zeitbudget ${budget} ms ausgeschöpft`, list[i][1]); break; }
        const bundle = [];
        let bytes = 0;
        while (i < list.length && bundle.length < MAX_BUNDLE && bytes < MAX_BUNDLE_BYTES) {
          const [key, job] = list[i++];
          if (job.func && !script) { cache.set(key, noResult); continue; }
          const c = compiledOf(job, lang);
          if (c.error) { console.warn(`Berechnung ${job.id} (${job.dir.toUpperCase()}):`, c.error); cache.set(key, noResult); continue; }
          const msg = { code: c.code, names: c.names, vals: job.vals, outs: c.outs, func: !!job.func };
          bytes += c.code.length + JSON.stringify(job.vals).length + 100;
          bundle.push({ key, job, msg });
        }
        if (!bundle.length) continue;
        if (!child) {
          await acquire();
          slot = true;
          if (closed || s.stopped) { slot = false; release(); break; }
          start();
        }
        if (!(await ready)) { s.stop('Kindprozess startet nicht', bundle[0].job); break; }
        const reply = await ask({ jobs: bundle.map((b) => b.msg), budget: budget - spent }, budget - spent + timeout + 1500);
        if (!reply) {
          if (!change) { for (const b of bundle) cache.set(b.key, null); s.stop('keine Antwort (Zeit- oder Speichergrenze, Absturz)', bundle[0].job); break; }
          console.warn(`Berechnungen ${what}: keine Antwort (Zeit- oder Speichergrenze, Absturz) bei ${bundle.length} Läufen`);
          for (const b of bundle) cache.set(b.key, bundle.length === 1 ? null : NOT_RUN);
          spent += timeout;
          kill();
          continue;
        }
        spent += Number.isFinite(reply.spent) ? Math.max(0, reply.spent) : timeout;
        let requeued = false;
        for (let k = 0; k < reply.outs.length && k < bundle.length; k++) {
          const { key, job } = bundle[k];
          const out = reply.outs[k];
          if (out === null && change) {
            console.warn(`Berechnung ${job.id} (${job.dir.toUpperCase()}): Zeitüberschreitung`);
            cache.set(key, null);
            list.splice(i, 0, ...bundle.slice(k + 1).map((b) => [b.key, b.job]));
            requeued = true;
            kill();
            break;
          }
          if (out === null) { cache.set(key, null); s.stop('Zeitüberschreitung', job); break; }
          if (typeof out !== 'string') { cache.set(key, null); continue; }
          const err = outputError(out);
          if (err) { console.warn(`Berechnung ${job.id} (${job.dir.toUpperCase()}):`, err.text); if (!(err.poisoned && err.text.startsWith('~'))) cache.set(key, null); continue; }
          cache.set(key, parseOutputs(out, job.outs.length));
        }
        if (!s.stopped && !requeued && reply.outs.length < bundle.length) list.splice(i, 0, ...bundle.slice(reply.outs.length).map((b) => [b.key, b.job]));
      }
      if (child) idle = setTimeout(kill, idleMs).unref();
    };
    s.close = () => { closed = true; clearTimeout(idle); kill(); };
    return s;
  }
  return { session };
}

export async function reconstructWithCalcs(session, run, { rounds = 8 } = {}) {
  for (let i = 0; ; i++) {
    const res = run(session.exec);
    if (!session.pending) return res;
    if (i >= rounds) { console.warn(`Berechnungen: nach ${rounds} Wiederholungen noch ${session.pending} Läufe offen – sie bleiben ohne Ergebnis`); return res; }
    await session.fill();
  }
}

export const calcOptionsFor = (starter) => (starter === undefined ? {} : { spawn: starter });

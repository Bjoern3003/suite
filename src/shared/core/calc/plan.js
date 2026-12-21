import { calcJob, sameOutput, acceptParamValue, outputRangeProblem } from './inline.js';
import { applyAssigns, assignHistory, setAssignHistory } from '../logic.js';

const INDEX = Symbol('calcIndex');
const DERIVE = Symbol('calcDerive');
const DERIVE_RUN = Symbol('calcDeriveRunnable');
const memo = (model, key, make) => {
  if (!Object.hasOwn(model, key)) Object.defineProperty(model, key, { value: make() });
  return model[key];
};

export function calcIndex(model) {
  return memo(model, INDEX, () => {
    const idx = new Map();
    for (const c of model.calcs ?? []) {
      for (const side of ['L', 'R']) {
        for (const r of c[side] ?? []) {
          if (!model.params?.[r.ref]) continue;
          const list = idx.get(r.ref) ?? idx.set(r.ref, []).get(r.ref);
          if (!list.some((x) => x.calc === c)) list.push({ calc: c, side });
        }
      }
    }
    return idx;
  });
}

const dirOfSide = (side) => (side === 'L' ? 'lr' : 'rl');
const outputsOf = (calc, dir) => (dir === 'lr' ? calc.R : calc.L) ?? [];

function topo(model, nodes) {
  const idx = calcIndex(model);
  const byCalc = new Map(nodes.map((n, i) => [n.calc, i]));
  const succ = nodes.map(() => new Set());
  const indeg = nodes.map(() => 0);
  nodes.forEach((n, i) => {
    for (const r of outputsOf(n.calc, n.dir)) {
      for (const hit of idx.get(r.ref) ?? []) {
        const j = hit.calc !== n.calc ? byCalc.get(hit.calc) : undefined;
        if (j === undefined || nodes[j].dir !== dirOfSide(hit.side) || succ[i].has(j)) continue;
        succ[i].add(j);
        indeg[j]++;
      }
    }
  });
  const order = [];
  const ready = nodes.map((_, i) => i).filter((i) => !indeg[i]);
  while (ready.length) {
    ready.sort((a, b) => a - b);
    const i = ready.shift();
    order.push(nodes[i]);
    for (const j of succ[i]) if (!--indeg[j]) ready.push(j);
  }
  const cyclic = nodes.filter((_, i) => indeg[i] > 0).map((n) => n.calc);
  return { order, cyclic };
}

export function planCalcs(model, triggers, skip = new Set()) {
  const idx = calcIndex(model);
  const nodes = [];
  const seen = new Map();
  const add = (calc, dir) => {
    if (skip.has(calc) || seen.has(calc) || !calc[dir]) return;
    seen.set(calc, dir);
    nodes.push({ calc, dir });
  };
  for (const ref of triggers) for (const hit of idx.get(ref) ?? []) add(hit.calc, dirOfSide(hit.side));
  for (let i = 0; i < nodes.length; i++) {
    for (const r of outputsOf(nodes[i].calc, nodes[i].dir)) for (const hit of idx.get(r.ref) ?? []) if (hit.calc !== nodes[i].calc) add(hit.calc, dirOfSide(hit.side));
  }
  return topo(model, nodes);
}

export function derivePlan(model, { runnable = false } = {}) {
  return memo(model, runnable ? DERIVE_RUN : DERIVE, () => {
    const stored = (r) => !!model.memParams?.[model.params?.[r.ref]?.pid];
    const known = new Set();
    for (const c of model.calcs ?? []) for (const r of [...(c.L ?? []), ...(c.R ?? [])]) if (model.params?.[r.ref] && stored(r)) known.add(r.ref);
    const dirs = new Map();
    const blocked = new Set();
    for (let changed = true; changed;) {
      changed = false;
      for (const c of model.calcs ?? []) {
        if (dirs.has(c) || blocked.has(c)) continue;
        const L = c.L ?? [], R = c.R ?? [];
        const sL = L.some(stored), sR = R.some(stored);
        if (sL && sR) { blocked.add(c); continue; }
        const kL = L.some((r) => known.has(r.ref)), kR = R.some((r) => known.has(r.ref));
        const dir = kL && !sR ? 'lr' : kR && !sL ? 'rl' : null;
        if (!dir) continue;
        if (!c[dir] || (runnable && !isRunnable(model, c[dir]))) { blocked.add(c); continue; }
        dirs.set(c, dir);
        for (const r of outputsOf(c, dir)) if (model.params?.[r.ref]) known.add(r.ref);
        changed = true;
      }
    }
    const nodes = (model.calcs ?? []).filter((c) => dirs.has(c)).map((calc) => ({ calc, dir: dirs.get(calc) }));
    const { order, cyclic } = topo(model, nodes);
    const derived = new Set(order.flatMap((n) => outputsOf(n.calc, n.dir).map((r) => r.ref)).filter((r) => model.params?.[r]));
    return { order, cyclic, derived, skipped: (model.calcs ?? []).filter((c) => !dirs.has(c)) };
  });
}

export const isRunnable = (model, t) => typeof t?.code === 'string' || (typeof t?.fn === 'string' && !!t.fn && typeof model.script === 'string' && !!model.script);

export const hasRunnableCalcs = (model) => (model.calcs ?? []).some((c) => isRunnable(model, c.rl) || isRunnable(model, c.lr));

export const hasInlineCalcs = (model) => (model.calcs ?? []).some((c) => typeof c.rl?.code === 'string' || typeof c.lr?.code === 'string');

export function calcSnapshot(model, values) {
  const out = new Map();
  for (const ref of calcIndex(model).keys()) out.set(ref, values[ref]);
  return out;
}
export const changedSince = (before, values) => [...before].filter(([ref, v]) => values[ref] !== v).map(([ref]) => ref);

export function runDerived(model, values, exec) {
  const out = new Map();
  if (!exec || !model.calcs?.length) return out;
  for (const { calc, dir } of derivePlan(model, { runnable: true }).order) {
    const job = calcJob(model, calc, dir, values);
    if (!job) continue;
    const res = exec(job);
    if (!Array.isArray(res) || res.length !== job.outRefs.length) continue;
    job.outRefs.forEach((ref, i) => {
      const nv = acceptParamValue(model, job.outRefs[i], res[i]);
      if (nv === null || sameOutput(model, ref, values[ref], nv)) return;
      values[ref] = nv;
      out.set(ref, nv);
    });
  }
  return out;
}

const WATCH = Symbol('assignCalcTargets');
export function assignCalcTargets(model) {
  if (!Object.hasOwn(model, WATCH)) {
    const idx = calcIndex(model);
    const all = new Set();
    (function walk(list) { for (const n of list ?? []) { if (n.t === 'as' && n.target) all.add(n.target); if (n.t === 'choose') for (const w of n.whens ?? []) walk(w.children); else if (n.children) walk(n.children); } })(model.dynamic);
    Object.defineProperty(model, WATCH, { value: { all: [...all], watch: new Set([...all].filter((r) => idx.has(r))) } });
  }
  return model[WATCH];
}

export function setWithCalcs(model, defaults, entries, exec, { keep = false, seed = null, frozen = null } = {}) {
  const cur = { ...defaults, ...seed };
  setAssignHistory(cur, assignHistory(defaults));
  const skipped = [];
  const written = new Set();
  const computed = new Set();
  const wrote = new Map();
  const blocked = new Map();
  const failed = [];
  const idx = exec && model.calcs?.length ? calcIndex(model) : null;
  const { all, watch } = idx ? assignCalcTargets(model) : { all: [], watch: new Set() };
  for (const e of entries) {
    if (sameOutput(model, e.to, cur[e.to], e.value)) { if (wrote.has(e.to)) wrote.set(e.to, e.value); continue; }
    const log = [];
    const hist = assignHistory(cur);
    let notRun = 0;
    const set = (ref, v, kind) => { log.push([ref, cur[ref], kind, v]); cur[ref] = v; };
    const assigned = () => {
      if (!watch.size) return [];
      const before = all.map((r) => cur[r]);
      applyAssigns(model, cur);
      const out = [];
      all.forEach((r, i) => { if (cur[r] !== before[i]) { log.push([r, before[i], 'assign']); if (watch.has(r)) out.push(r); } });
      return out;
    };
    set(e.to, e.value, 'set');
    let ok = true;
    if (idx) {
      let triggers = new Set([e.to, ...assigned()]);
      const done = new Set();
      for (let wave = 0; ok && wave < 32 && triggers.size; wave++) {
        const { order } = planCalcs(model, triggers, done);
        const next = new Set();
        const touched = new Set(triggers);
        for (const { calc, dir } of order) {
          const from = (dir === 'lr' ? calc.L : calc.R) ?? [];
          if (!from.some((p) => touched.has(p.ref))) continue;
          done.add(calc);
          const job = calcJob(model, calc, dir, cur);
          if (!job) continue;
          const res = exec(job);
          if (res === undefined) { notRun++; continue; }
          if (!Array.isArray(res) || res.length !== job.outRefs.length) { ok = false; break; }
          const outs = [];
          for (let i = 0; i < res.length; i++) {
            const nv = acceptParamValue(model, job.outRefs[i], res[i]);
            if (nv === null || outputRangeProblem(model, job.outRefs[i], nv)) { ok = false; break; }
            outs.push([job.outRefs[i], nv]);
          }
          if (!ok) break;
          const changed = outs.filter(([ref, nv]) => {
            if (sameOutput(model, ref, cur[ref], nv)) return false;
            if (frozen?.has(ref)) { blocked.set(ref, (blocked.get(ref) ?? 0) + 1); return false; }
            return true;
          });
          for (const [ref, nv] of changed) { set(ref, nv, 'calc'); touched.add(ref); }
          if (changed.length) for (const r of assigned()) if (!changed.some(([ref]) => ref === r)) { touched.add(r); next.add(r); }
        }
        triggers = next;
      }
    }
    if (!ok) {
      for (let i = log.length - 1; i >= 0; i--) cur[log[i][0]] = log[i][1];
      setAssignHistory(cur, hist);
      failed.push(e);
      if (keep) {
        cur[e.to] = e.value;
        if (watch.size) applyAssigns(model, cur);
        written.add(e.to);
        wrote.set(e.to, e.value);
      }
      continue;
    }
    for (const [r, , kind, v] of log) {
      if (kind === 'assign') continue;
      written.add(r);
      wrote.set(r, v);
      if (kind === 'calc') computed.add(r);
    }
    if (notRun) skipped.push({ entry: e, n: notRun });
  }
  return { cur, written, computed, wrote, failed, skipped, blocked };
}

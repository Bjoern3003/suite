import { testMatches, expand } from './logic.js';

export function holds(c, w, value) {
  const hit = c.whens.filter((x) => !x.def && x.test !== undefined && testMatches(x.test, value));
  return (hit.length ? hit : c.whens.filter((x) => x.def)).includes(w);
}

function choosesByPid(model) {
  if (model._branch) return model._branch;
  const byPid = new Map();
  (function walk(nodes) {
    for (const n of nodes) {
      if (n.t === 'choose') {
        const pid = model.params[n.ref]?.pid;
        if (pid) { const set = byPid.get(pid) ?? byPid.set(pid, new Set()).get(pid); for (const w of n.whens) if (!w.def && w.test !== undefined) for (const tok of String(w.test).trim().split(/\s+/)) set.add(tok); }
        for (const w of n.whens) walk(w.children);
      } else if (n.children) walk(n.children);
    }
  })(model.dynamic ?? []);
  Object.defineProperty(model, '_branch', { value: byPid, configurable: true, enumerable: false });
  return byPid;
}

export function candidateValues(model, ref, tests = []) {
  const p = model.params[ref];
  const type = model.types?.[p?.type];
  if (!p || !type) return [];
  const out = [];
  const add = (v) => { const s = String(v); if (!out.includes(s)) out.push(s); };
  add(p.value ?? '');
  if (type.kind === 'enum') { for (const e of type.enums ?? []) add(e.v); return out.filter((v) => v !== '' || (type.enums ?? []).some((e) => e.v === '')); }
  if (type.kind === 'number' || type.kind === 'checkbox') {
    const lo = type.kind === 'checkbox' ? 0 : type.min ?? -Infinity;
    const hi = type.kind === 'checkbox' ? 1 : type.max ?? Infinity;
    const nums = new Set([0, 1]);
    const toks = [...(choosesByPid(model).get(p.pid) ?? [])];
    for (const t of tests) toks.push(...String(t ?? '').trim().split(/\s+/));
    for (const tok of toks) {
      const n = Number(/^(?:<=|>=|!=|<>|=|<|>)?(.*)$/.exec(tok)[1]);
      if (Number.isFinite(n)) { nums.add(n); nums.add(n + 1); nums.add(n - 1); }
    }
    for (const n of [...nums].sort((a, b) => a - b)) if (n >= lo && n <= hi && Number.isInteger(n)) add(n);
    return out.filter((v) => v !== '');
  }
  return [];
}

export function solveChain(model, chain, ctx) {
  const resolve = (ref) => {
    const seen = new Set();
    let r = ref;
    while (ctx.assigns?.has(r) && !seen.has(r)) {
      seen.add(r);
      const a = ctx.assigns.get(r);
      if (!a.source) return { constant: a.value };
      r = a.source;
    }
    return { ref: r };
  };
  const byRef = new Map();
  for (const link of chain) {
    const target = link.c.ref;
    if (!model.params[target]?.pid) return null;
    const res = resolve(target);
    if (res.constant !== undefined) { if (!holds(link.c, link.w, res.constant)) return null; continue; }
    const ref = res.ref;
    const pid = model.params[ref]?.pid;
    if (!pid) return null;
    const e = byRef.get(ref) ?? byRef.set(ref, { pid, links: [] }).get(ref);
    e.links.push(link);
  }
  const set = {};
  const image = {};
  const vars = new Map();
  for (const [ref, { pid, links }] of byRef) {
    const all = (v) => links.every(({ c, w }) => holds(c, w, v));
    const cur = ctx.values[ref];
    if (ctx.stored(pid)) {
      const v = ctx.imageValue(pid);
      if (v !== null && v !== undefined && all(v)) {
        if (String(v) !== String(cur)) image[ref] = v;
        continue;
      }
      const soft = ctx.soft?.(pid, ref, all, links.map(({ w }) => w.test)) ?? [];
      if (!soft.length) return null;
      const allowed = soft.includes(String(cur)) ? [String(cur), ...soft.filter((x) => x !== String(cur))] : soft;
      vars.set(ref, { ref, allowed });
      if (!soft.includes(String(cur))) set[ref] = allowed[0];
      continue;
    }
    if (ctx.locked(ref)) { if (all(cur)) continue; return null; }
    const allowed = candidateValues(model, ref, links.map(({ w }) => w.test)).filter(all);
    if (String(cur) !== '' && all(cur) && !allowed.includes(String(cur))) allowed.unshift(String(cur));
    if (!allowed.length) { if (all(cur)) continue; return null; }
    vars.set(ref, { ref, allowed });
    if (!all(cur)) set[ref] = allowed[0];
  }
  return { set, image, vars };
}

export function visibleNumbers(model, values) {
  const out = new Set();
  (function walk(nodes) {
    for (const n of expand(nodes, values)) {
      if (n.t === 'co') { const c = model.coms?.[n.ref]; if (c) out.add(c.number); } else if (n.children) walk(n.children);
    }
  })(model.dynamic ?? []);
  return out;
}

export function activationProposals(model, targets, ctx) {
  const out = [];
  for (const t of targets) {
    if (t.active) continue;
    let best = null;
    for (const { chain, rank } of t.chains) {
      if (!chain.length) continue;
      const r = solveChain(model, chain, ctx);
      if (!r) continue;
      const n = Object.keys(r.set).length;
      if (!n && !Object.keys(r.image).length) continue;
      if (!best || rank < best.rank || (rank === best.rank && n < best.n)) best = { key: t.key, set: r.set, image: r.image, n, rank };
    }
    if (best) out.push(best);
  }
  return out.sort((a, b) => a.n - b.n);
}

export function solveOptions(model, chains, ctx) {
  if (chains.some(({ chain }) => !chain.length)) return null;
  const seen = new Map();
  const out = [];
  for (const { chain, rank } of chains) {
    const r = solveChain(model, chain, ctx);
    if (!r) continue;
    const key = JSON.stringify([[...r.vars].map(([ref, v]) => [ref, v.allowed]).sort(), Object.entries(r.image).sort()]);
    const known = seen.get(key);
    if (known) { known.rank = Math.min(known.rank, rank); continue; }
    const opt = { vars: r.vars, image: r.image, cost: Object.keys(r.set).length, rank };
    seen.set(key, opt);
    out.push(opt);
  }
  return out;
}

function merge(options) {
  const out = new Map();
  for (const opt of options) {
    for (const [pid, v] of opt.vars) {
      const a = out.get(pid);
      if (!a) { out.set(pid, { ref: v.ref, allowed: [...v.allowed] }); continue; }
      const both = a.allowed.filter((x) => v.allowed.includes(x));
      if (!both.length) return null;
      a.allowed = both;
    }
  }
  return out;
}

const compatible = (dom, opt) => { for (const [pid, v] of opt.vars) { const d = dom.get(pid); if (d && !v.allowed.some((x) => d.includes(x))) return false; } return true; };
const narrowed = (dom, opt) => {
  const out = new Map(dom);
  for (const [pid, v] of opt.vars) { const d = out.get(pid); out.set(pid, d ? d.filter((x) => v.allowed.includes(x)) : [...v.allowed]); }
  return out;
};
const sortedOptions = (g) => [...g.options].sort((x, y) => x.rank - y.rank || x.cost - y.cost);

function coverAll(groups, ops = 3_000_000) {
  let budget = ops;
  const chosen = new Map();
  const dfs = (rest, dom) => {
    if (!rest.length) return true;
    if (budget <= 0) return false;
    let pick = null;
    let pickOpts = null;
    for (const g of rest) {
      budget -= g.options.length;
      const opts = g.options.filter((o) => compatible(dom, o));
      if (!opts.length) return false;
      if (!pick || opts.length < pickOpts.length) { pick = g; pickOpts = opts; }
    }
    const next = rest.filter((g) => g !== pick);
    for (const opt of sortedOptions({ options: pickOpts })) {
      chosen.set(pick.key, opt);
      if (dfs(next, narrowed(dom, opt))) return true;
      chosen.delete(pick.key);
      if (budget <= 0) return false;
    }
    return false;
  };
  return dfs(groups, new Map()) ? chosen : null;
}

export function assignSwitches(groups) {
  const chosen = new Map();
  const byKey = new Map(groups.map((g) => [g.key, g]));
  const fits = (opts) => merge(opts) !== null;
  const place = (g, base) => {
    for (const opt of [...g.options].sort((x, y) => x.rank - y.rank || x.cost - y.cost)) if (fits([...base.values(), opt])) { base.set(g.key, opt); return true; }
    return false;
  };
  const order = [...groups].sort((a, b) => a.options.length - b.options.length);
  for (const g of order) place(g, chosen);
  let guard = 0;
  for (const g of order) {
    if (chosen.has(g.key)) continue;
    for (const opt of g.options.slice(0, 40)) {
      if (guard++ > 4000) break;
      const clash = [...chosen].filter(([, o]) => !fits([o, opt]));
      if (!clash.length || clash.length > 3) continue;
      const trial = new Map(chosen);
      for (const [k] of clash) trial.delete(k);
      if (!fits([...trial.values(), opt])) continue;
      trial.set(g.key, opt);
      if (clash.every(([k]) => place(byKey.get(k), trial))) { chosen.clear(); for (const [k, v] of trial) chosen.set(k, v); break; }
    }
  }
  if (chosen.size < groups.length) {
    const all = coverAll(groups);
    if (all) return { chosen: all, values: merge([...all.values()]) ?? new Map(), complete: true };
  }
  return { chosen, values: merge([...chosen.values()]) ?? new Map(), complete: chosen.size === groups.length };
}

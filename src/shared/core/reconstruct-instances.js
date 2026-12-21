
import { instantiate, instanceTrace } from './instances.js';
import { activeAssigns, initialValues, restoreValues } from './logic.js';
import { applyParams } from './memory.js';
import { presenceHints, propertyKeyMapper, storedValue } from './memory-export.js';
import { sameParamValue } from './knxproj-values.js';
import { solveChain } from './branch-infer.js';
import { startValues } from './start-values.js';
import { imageBlocks, imageOfOkxmem, reconstructValues } from './reconstruct-memory.js';
import { hasRunnableCalcs } from './calc/plan.js';

export const RECON_REPEAT_MAX = 1024;
const FINAL_PASSES = 3;
const STEP_MAX = 4096;

function counterMax(types, param, count) {
  const type = param ? types?.[param.type] : null;
  let max = 0;
  if (type?.kind === 'checkbox') max = 1;
  else if (type?.kind === 'enum') for (const e of type.enums ?? []) { const n = Number(e.v); if (Number.isInteger(n) && n > max) max = n; }
  else if (Number.isFinite(type?.max)) max = Math.trunc(type.max);
  return Math.max(0, Math.min(max, RECON_REPEAT_MAX - (count || 0)));
}

function imageParts(model, image) {
  const keyOf = image?.properties?.length ? propertyKeyMapper(model) : null;
  const blocks = imageBlocks(keyOf ? { ...image, properties: image.properties.map((p) => ({ ...p, key: keyOf(p.key) })) } : image);
  const read = new Map();
  for (const s of image?.segments ?? []) if (Array.isArray(s.ranges)) read.set(s.id, s.ranges);
  return { blocks, read };
}

function setValue(work, model, ref, value) {
  const p = model.params?.[ref];
  if (!p) return;
  if (sameParamValue(model.types?.[p.type], String(value), p.value)) delete work[ref];
  else work[ref] = String(value);
}

function mergeSaved(work, model, saved) {
  const out = {};
  for (const [k, v] of Object.entries(work)) if (!Object.hasOwn(model.params, k)) out[k] = v;
  return Object.assign(out, saved);
}

function ownerOf(owners, id) {
  for (let j = id.lastIndexOf('_'); j > 0; j = id.lastIndexOf('_', j - 1)) {
    const v = owners.get(id.slice(0, j));
    if (v !== undefined && !id.startsWith('MI-', j + 1)) return v;
  }
  return undefined;
}

export function lastEvidence(model, trace, { blocks, read, linked, charset }) {
  const owners = new Map();
  trace.iters.forEach((ids, i) => { for (const id of ids) owners.set(id, i + 1); });
  if (!owners.size) return 0;
  let k = 0;
  const hints = presenceHints(model, blocks, { only: (pid) => ownerOf(owners, pid) !== undefined, read, charset });
  if (!hints.weak) for (const pid of hints.pids) k = Math.max(k, ownerOf(owners, pid) ?? 0);
  if (linked?.size) {
    for (const c of Object.values(model.coms ?? {})) {
      if (!linked.has(c.number)) continue;
      const i = ownerOf(owners, c.id) ?? 0;
      if (i > k) k = i;
    }
  }
  return k;
}

export function readModel(template, values = {}, { inst = instantiate } = {}) {
  const base = inst(template, values);
  if (!template?.moduleDefs || !Object.keys(template.moduleDefs).length) return base;
  const top = (only) => instantiate(template, values, {
    counts: (key, { count, param }) => (only && key !== only ? count : count + counterMax(template.types, param, count)),
    force: () => true,
  });
  const wide = top(null);
  const models = [wide];
  const defsOf = new Map();
  (function walk(list, rep) {
    for (const n of list ?? []) {
      if (n.t === 'repeat') { defsOf.set(`|${n.id}`, new Set()); walk(n.children, `|${n.id}`); continue; }
      if (n.t === 'module' && rep) defsOf.get(rep).add(n.def);
      walk(n.children, rep);
      for (const w of n.whens ?? []) walk(w.children, rep);
    }
  })(template.dynamic, null);
  const sig = (key) => [...(defsOf.get(key) ?? [])].sort().join(' ');
  const covered = new Set();
  for (const r of wide.instanceTrace ?? []) if (r.iters.some((ids) => ids.length)) covered.add(sig(r.key));
  for (const r of wide.instanceTrace ?? []) {
    const s = sig(r.key);
    if (!defsOf.has(r.key) || !s || covered.has(s)) continue;
    covered.add(s);
    models.push(top(r.key));
  }
  const params = Object.assign({}, ...models.map((m) => m.params), base.params);
  const memParams = Object.assign({}, ...models.map((m) => m.memParams), base.memParams);
  const seen = new Set();
  const loadProps = [];
  for (const m of [base, ...models]) for (const p of m.loadProps ?? []) { const k = JSON.stringify(p); if (!seen.has(k)) { seen.add(k); loadProps.push(p); } }
  return { ...base, params, memParams, ...(loadProps.length ? { loadProps } : {}) };
}

export function templateHasCalcs(template, model) {
  if (model && hasRunnableCalcs(model)) return true;
  const any = (defs) => Object.values(defs ?? {}).some((d) => d.calcs?.length || any(d.subDefs));
  return any(template?.moduleDefs);
}

export function reconstructInstances(template, image, { saved = {}, charset, linked = null, onProgress = null, params, calc = null, inst = instantiate, hasAp2 = null, counts: tableCounts = null, mask = null, overwritten = null } = {}) {
  const m0 = inst(template, saved);
  const run = (model, work, progress = null) => reconstructValues(model, image, { saved: work, defaults: initialValues(model), charset, linked, onProgress: progress, params, calc, hasAp2, counts: tableCounts, mask, overwritten });
  if (!applyParams(m0, params) || !template?.moduleDefs || !Object.keys(template.moduleDefs).length) return { ...run(m0, saved, onProgress), model: m0, counts: {} };

  const { blocks, read } = imageParts(m0, image);
  const links = new Set(linked ?? []);
  let work = { ...saved };

  const wide = instantiate(template, work, { force: (key, reps) => (reps.length ? undefined : true) });
  if (wide.instanceKey !== m0.instanceKey) work = mergeSaved(work, wide, run(wide, work).saved);

  const start = startValues(m0, { defaults: initialValues(m0) }).saved;
  const locked = (ref) => Object.hasOwn(saved, ref) && !(Object.hasOwn(start, ref) && sameParamValue(m0.types?.[m0.params?.[ref]?.type], saved[ref], start[ref]));
  const done = new Set();
  const counts = {};
  for (let step = 0; step < STEP_MAX; step++) {
    const { model: lm, repeats } = instanceTrace(template, work, { counts: (key, { count }) => (done.has(key) ? undefined : count) });
    const R = repeats.find((x) => !done.has(x.key));
    if (!R) break;
    done.add(R.key);
    if (!R.ref) continue;
    const v = storedValue(lm, blocks, R.ref, { charset });
    if (v !== null) { setValue(work, lm, R.ref, v); continue; }
    const max = counterMax(template.types, lm.params[R.ref], R.count);
    const mT = instantiate(template, work, {
      counts: (key, { count }) => (key === R.key ? count + max : done.has(key) ? undefined : count),
      force: (key, reps) => (reps.includes(R.key) ? true : undefined),
      lean: true, numbers: links,
    });
    const v2 = storedValue(mT, blocks, R.ref, { charset });
    if (v2 !== null) { setValue(work, mT, R.ref, v2); continue; }
    const tr = (mT.instanceTrace ?? []).find((x) => x.key === R.key);
    const k = tr ? lastEvidence(mT, tr, { blocks, read, linked: links, charset }) : 0;
    if (k <= R.count) continue;
    const values = restoreValues(mT, work);
    const w = { wid: -1, test: `>=${k - R.count}`, def: false, children: [] };
    const chain = [...R.chain, { c: { t: 'choose', ref: R.ref, whens: [w] }, w }];
    const sol = solveChain(mT, chain, {
      values, assigns: activeAssigns(mT, values), locked,
      stored: (pid) => !!mT.memParams?.[pid],
      imageValue: (pid) => { const ref = Object.keys(mT.params).find((r) => mT.params[r].pid === pid); return ref ? storedValue(mT, blocks, ref, { charset }) : null; },
    });
    if (!sol) continue;
    for (const [ref, val] of Object.entries(sol.set)) { setValue(work, mT, ref, val); if (ref === R.ref) counts[ref] = String(val); }
  }

  let model = inst(template, work);
  let r = null;
  for (let pass = 0; pass < FINAL_PASSES; pass++) {
    r = run(model, work, onProgress);
    work = mergeSaved(work, model, r.saved);
    const next = inst(template, work);
    if (next.instanceKey === model.instanceKey) break;
    if (pass === FINAL_PASSES - 1) { r = run(next, work, onProgress); model = next; r.unstable ??= 'instances'; break; }
    model = next;
  }
  return { ...r, model, counts };
}

export function importOkxmemInstances(template, file, { saved = {}, inst = instantiate, ...opt } = {}) {
  const { image, ignored } = imageOfOkxmem(file, readModel(template, saved, { inst }));
  return { ...reconstructInstances(template, image, { saved, inst, ...opt, overwritten: new Set() }), image, ignored };
}

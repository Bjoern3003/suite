import { resolveProcedure } from './load-procedure.js';
import { familyOfMask, stepObjectIndex } from './load-run.js';

const PARTIAL = new Set(['par', 'grp', 'par,grp']);
const DERIVE_FAMILIES = new Set(['bcu1', 'bcu2', 'm112']);
const COUPLER1_DERIVE = new Set(['superset', 'noSubProcedure']);
const TABLE_LSMS = new Set([1, 2]);
const TASK_OPS = new Set(['TaskSegment', 'TaskPtr', 'TaskCtrl1', 'TaskCtrl2']);
const LSM_OPS = new Set(['Unload', 'Load', 'LoadCompleted', 'AbsSegment', 'RelSegment', ...TASK_OPS, 'MaxLength']);

const maskOf = (model) => { const m = /^(?:MV-)?([0-9A-F]{4})/i.exec(String(model?.mask ?? '')); return m ? Number.parseInt(m[1], 16) : null; };

export function deriveProductSteps(steps, sub) {
  const out = [];
  for (const s of steps) {
    const lsm = s.target?.lsm;
    if (!LSM_OPS.has(s.op) || lsm === undefined) { out.push(s); continue; }
    const table = TABLE_LSMS.has(lsm);
    if (table) { if (sub !== 'par') out.push(s); continue; }
    if (s.op === 'Unload' || TASK_OPS.has(s.op) || s.op === 'RelSegment') continue;
    out.push(s.op === 'AbsSegment' ? { ...s, writeOnly: true } : s);
  }
  out.forEach((s, i) => { s.idx = i; });
  return out;
}

export function deriveCouplerGrpSteps(steps) {
  const out = steps.filter((s) => !(s.op === 'WriteMem' && s.InlineData === undefined && s.placeholder === undefined));
  out.forEach((s, i) => { s.idx = i; });
  return out;
}

export function dropAp2Steps(steps, mask) {
  const out = steps.filter((s) => !((s.target || s.object) && stepObjectIndex(mask, s) === 5));
  out.forEach((s, i) => { s.idx = i; });
  return out;
}

export function resolvePartial(model, master, { sub, values, hasAp2 = null, ap2 = null, product = null } = {}) {
  const r = resolveProcedure(model, master, { type: 'Load', sub, values, ap2, product });
  if (!r.ok || !PARTIAL.has(sub)) return r;
  const mask = maskOf(model);
  const family = familyOfMask(mask);
  let out = { ...r, part: sub, derived: null };
  const reason = r.fallback?.reason;
  if (reason && ['superset', 'noSubProcedure', 'noAppliesTo'].includes(reason) && DERIVE_FAMILIES.has(family)) {
    const steps = reason === 'noAppliesTo' ? deriveProductSteps(r.steps, sub) : r.steps;
    out = { ...out, steps, fallback: null, fullInsteadOfPartial: false, derived: { from: r.subUsed, reason } };
  } else if (reason && COUPLER1_DERIVE.has(reason) && (family === 'coupler1' || (family === 'router' && r.config?.legacy === true))) {
    const steps = sub === 'grp' ? deriveCouplerGrpSteps(r.steps) : r.steps;
    out = { ...out, steps, fallback: null, fullInsteadOfPartial: false, derived: { from: r.subUsed, reason, legacyCoupler: true } };
  } else if (r.fallback) {
    out = { ...out, part: null };
  }
  if (family === 'systemB' && hasAp2 === false && out.part) out = { ...out, steps: dropAp2Steps(out.steps, mask) };
  return out;
}

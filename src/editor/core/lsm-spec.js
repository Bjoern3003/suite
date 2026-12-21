
import { ProgramError } from './program-error.js';
import { DTM_MASKS_BCU2 } from './dynamic-tables.js';

const LSM_OPS = new Set(['Unload', 'Load', 'LoadCompleted', 'AbsSegment', 'RelSegment', 'TaskSegment', 'TaskPtr', 'TaskCtrl1', 'TaskCtrl2', 'MaxLength']);
const MEMORY_LSM = Object.freeze({ GroupAddressTableLoadControl: 1, GroupAssociationTableLoadControl: 2, ApplicationLoadControl: 3, PeiprogLoadControl: 4 });
const PROPERTY_SPACES = new Set(['Property', 'SystemProperty']);
export const ABS_COBJ_LSM = 5;
const SKIP_LSM5_OPS = new Set(['Load', 'LoadCompleted']);
const BIM_PROPERTY_SKIP = new Set([0x0705]);
const skipsLoad5 = (maskData) => { const m = Number.parseInt(String(maskData?.hex ?? ''), 16); return DTM_MASKS_BCU2.has(m) || BIM_PROPERTY_SKIP.has(m); };

function lsmOf(s) {
  if (s.target?.objectType !== undefined || s.ObjType !== undefined) return undefined;
  const v = s.target?.lsm ?? s.LsmIdx;
  return Number.isInteger(v) ? v : undefined;
}

export function knownLsms(maskData) {
  if (!maskData || !Array.isArray(maskData.configs) || !maskData.configs.length) return null;
  const out = new Set();
  for (const c of maskData.configs) {
    for (const r of c.resources ?? []) {
      if (!/LoadControl$/.test(r.name ?? '')) continue;
      if (PROPERTY_SPACES.has(r.space) && Number.isInteger(r.objectRef)) out.add(r.objectRef);
      else if (r.space === 'StandardMemory' && MEMORY_LSM[r.name] !== undefined) out.add(MEMORY_LSM[r.name]);
    }
    for (const p of c.procedures ?? []) {
      for (const s of p.steps ?? []) {
        if (!LSM_OPS.has(s.op)) continue;
        const lsm = lsmOf(s);
        if (lsm !== undefined) out.add(lsm);
      }
    }
  }
  return out;
}

export function lsmStepsBySpec(steps, maskData) {
  const known = knownLsms(maskData);
  if (!known) return { steps, issues: [] };
  const out = [];
  const issues = [];
  for (const s of steps ?? []) {
    const lsm = LSM_OPS.has(s.op) ? lsmOf(s) : undefined;
    if (lsm === undefined || known.has(lsm)) { out.push(s); continue; }
    if (lsm === ABS_COBJ_LSM && SKIP_LSM5_OPS.has(s.op) && skipsLoad5(maskData)) {
      issues.push({ code: 'lsmStepDropped', lsm, op: s.op });
      continue;
    }
    if (s.op === 'TaskSegment' && lsm === ABS_COBJ_LSM) {
      issues.push({ code: 'lsmAnnouncementDropped', lsm, address: Number.isInteger(s.Address) ? s.Address : null });
      continue;
    }
    throw new ProgramError('lsmUnknown', { lsm, op: s.op, mask: maskData.hex ?? null });
  }
  return { steps: out.length === (steps ?? []).length ? steps : out, issues };
}

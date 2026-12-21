
export const BIM_PEI_MASKS = new Set([0x0700, 0x0701]);
export const isBimPeiMask = (mask) => BIM_PEI_MASKS.has(mask);

const PEI_OPS = new Set(['Unload', 'Load', 'AbsSegment', 'TaskSegment', 'LoadCompleted']);
const lsmOf = (s) => s.target?.lsm ?? s.LsmIdx;

function split(steps) {
  const list = steps ?? [];
  const head = list[0]?.op === 'Connect' ? [list[0]] : [];
  let i = head.length;
  const unloads = [];
  while (list[i]?.op === 'Unload') unloads.push(list[i++]);
  const tail = list.length > i && list[list.length - 1]?.op === 'Disconnect' ? [list[list.length - 1]] : [];
  return { head, unloads, body: list.slice(i, list.length - tail.length), tail };
}

export function peiProcedureProblem(peiSteps) {
  const p = split(peiSteps);
  for (const s of [...p.unloads, ...p.body]) {
    if (!PEI_OPS.has(s.op)) return `step:${s.op}`;
    if (lsmOf(s) !== 4) return `lsm:${lsmOf(s) ?? ''}`;
  }
  return null;
}

export function segmentOverlap(appSteps, peiSteps) {
  const abs = (steps) => (steps ?? []).filter((s) => s.op === 'AbsSegment' && Number.isInteger(s.Address) && Number.isInteger(s.Size) && s.Size > 0);
  for (const q of abs(peiSteps)) {
    for (const a of abs(appSteps)) {
      if (q.Address < a.Address + a.Size && a.Address < q.Address + q.Size) {
        const r = (s) => `0x${s.Address.toString(16)}+${s.Size}`;
        return { app: r(a), pei: r(q) };
      }
    }
  }
  return null;
}

export function mergePeiSteps(appSteps, peiSteps) {
  const a = split(appSteps);
  const p = split(peiSteps);
  const pei = (s) => ({ ...s, origin: { ...(s.origin ?? { kind: 'app' }), program: 2, pei: 'bim' } });
  const own = new Set(a.unloads.map(lsmOf));
  const peiUnloads = p.unloads.filter((s) => !own.has(lsmOf(s)));
  const out = [...a.head, ...peiUnloads.map(pei), ...a.unloads, ...p.body.map(pei), ...a.body, ...a.tail];
  return out.map((s, idx) => ({ ...s, idx }));
}

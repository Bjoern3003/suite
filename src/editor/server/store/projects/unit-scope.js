export function runInUnit(ctx, prj, fn) {
  const prev = ctx.unitScope.current;
  ctx.unitScope.current = { prj, box: null, parts: null, structure: null, stamps: new Map(), place: null, legacy: undefined, sealed: undefined, missing: new Set(), activeOk: new Set() };
  try {
    const r = fn();
    if (r && typeof r.then === 'function') throw new Error('Einheit muss synchron sein');
    return r;
  } finally { ctx.unitScope.current = prev; }
}
export const unitOf = (ctx, prj) => (ctx.unitScope?.current?.prj === prj ? ctx.unitScope.current : null);

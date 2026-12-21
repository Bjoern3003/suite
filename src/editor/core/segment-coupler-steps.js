import { DA_FILTER_LENGTH } from './da-filter-table.js';

const ROUTER = 6;
const LSM_OPS = new Set(['Unload', 'Load', 'LoadCompleted']);
const origin = { kind: 'ets', what: 'segmentCoupler' };
const hex = (bytes) => Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('').toUpperCase();
const routerStep = (s) => LSM_OPS.has(s.op) && (s.target?.objectType ?? s.ObjType) === ROUTER;
const instanceOf = (s) => s.target?.occurrence ?? s.Occurrence ?? 0;

const copyFor = (s, occurrence) => ({ ...s, Occurrence: occurrence, target: { ...s.target, objectType: ROUTER, occurrence }, idx: undefined, origin: { ...origin } });
const write = (occurrence, pid, data, count, start) => ({
  op: 'WriteProp', ObjType: ROUTER, Occurrence: occurrence, PropId: pid, ...(start !== undefined ? { StartElement: start } : {}), Count: count, InlineData: hex(data), Verify: true,
  object: { type: ROUTER, occurrence }, dataFrom: 'inline', origin: { ...origin },
});

export function withSegmentCouplerSteps(steps, daFilter) {
  const list = Array.isArray(steps) ? steps : [];
  if (daFilter !== null && (!(daFilter instanceof Uint8Array) || daFilter.length !== DA_FILTER_LENGTH)) throw new TypeError('daFilter');
  const out = [];
  for (const s of list) {
    out.push(s);
    if (!routerStep(s)) continue;
    const has = (occ) => list.some((x) => routerStep(x) && x.op === s.op && instanceOf(x) === occ);
    if (instanceOf(s) === 0 && !has(1)) out.push(copyFor(s, 1));
  }
  if (daFilter === null) return out;
  const at = out.map((s) => (s.op === 'Load' && routerStep(s) ? 1 : 0)).lastIndexOf(1);
  if (at < 0) return out;
  return [...out.slice(0, at + 1), write(0, 59, Uint8Array.of(0x02), 1), write(1, 68, daFilter, DA_FILTER_LENGTH, 1), ...out.slice(at + 1)];
}

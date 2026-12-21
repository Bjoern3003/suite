
export const TABLE_OF_INDEX = Object.freeze({ 1: 'groupAddress', 2: 'association', 3: 'groupObject' });
const MAX_WRITE_REL = 1048576;
const ROUTER_OBJECT = 6;
const PID_HOP_COUNT = 61;
const PID_FILTER_TABLE_USE = 67;
const HOP_COUNT_BACKBONE = '0004';

export const optionTrue = (v) => /^(true|1)$/i.test(String(v ?? '').trim());
export const OPTION_STYLE_MASKS = Object.freeze(['0912', '091A']);
export const newProgrammingStyle = (options) => optionTrue(options?.LineCoupler0912NewProgrammingStyle);

const isZero = (hex) => typeof hex === 'string' && hex.length > 0 && /^0+$/.test(hex);

export const PROP_PLACEHOLDER_DATA = Object.freeze({ applicationId: 'projekt', hopCount: 'vorgabe', filterTableUse: 'parameter' });

export const absSegmentWritesImage = (s) => s?.op === 'AbsSegment' && (s.SegType ?? 0) === 0 && ((s.MemType ?? 3) & 3) === 3;

export const placeholderDefaults = (ph) => (ph?.kind === 'hopCount' ? [ph.default, ph.backbone].filter((x) => typeof x === 'string' && x.length) : []);

export function appliesSet(raw, issues = []) {
  if (raw === undefined || raw === 'auto' || raw === 'all') return null;
  const set = new Set();
  for (const t of String(raw).split(',').map((x) => x.trim())) {
    if (t === 'all' || t === 'auto') return null;
    if (t === 'full' || t === 'par' || t === 'grp') set.add(t);
    else issues.push({ code: 'appliesToUnknown', value: raw });
  }
  return set.size ? set : null;
}

export function appliesToKinds(raw, kinds, issues = []) {
  const set = appliesSet(raw, issues);
  if (!set) return true;
  if (!set.has('full') && set.has('par') && set.has('grp')) return !kinds.includes('full') && kinds.includes('par') && kinds.includes('grp');
  return kinds.some((k) => set.has(k));
}

export function placeholderOf(s) {
  const own = (placeholder, skipIf) => ({ placeholder, ...(skipIf ? { skipIf } : {}) });
  if (s.op === 'RelSegment' && s.Size === 2) return own({ kind: 'tableSize', table: TABLE_OF_INDEX[s.LsmIdx] ?? null });
  if (s.op === 'WriteMem' && s.AddressSpace === 'LcFilter') return own({ kind: 'tableData', table: 'filter' });
  if (s.op === 'WriteRelMem' && s.Size === MAX_WRITE_REL) return own({ kind: 'tableData', table: TABLE_OF_INDEX[s.ObjIdx] ?? null });
  if (s.op === 'WriteRelMem' && s.ObjType === ROUTER_OBJECT) return own({ kind: 'tableData', table: 'filter' }, { kind: 'filterTableUse', equals: 0 });
  if (s.op === 'WriteProp' && s.PropId === 13 && isZero(s.InlineData)) return own({ kind: 'applicationId' });
  if (s.op === 'WriteProp' && s.ObjType === ROUTER_OBJECT && s.PropId === PID_HOP_COUNT) return own({ kind: 'hopCount', default: s.InlineData, backbone: HOP_COUNT_BACKBONE });
  if (s.op === 'WriteProp' && s.ObjType === ROUTER_OBJECT && s.PropId === PID_FILTER_TABLE_USE) return own({ kind: 'filterTableUse', default: s.InlineData });
  if (s.op === 'CompareProp' && isZero(s.InlineData)) return own({ kind: 'savedValue' });
  return {};
}

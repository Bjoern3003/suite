
import { LD_OPS } from '../../shared/core/load-steps.js';
import { propertyLocation, findPropertySegment, inlineForSize, propertyData, propertySegmentsOf, mergeLoadedProperty, sameObject, loadImageRange, propertyWriteData, COUNT_OFFSET } from './prop-image.js';
import { tablePlaceholder } from './device-tables.js';
import { TABLE_OF_INDEX, PROP_PLACEHOLDER_DATA, absSegmentWritesImage } from '../../shared/core/load-placeholders.js';
import { withRealSecureSteps, secureConnect, writeSecureTable, secureGap } from './load-secure.js';
import { segmentKnownWhole } from './param-octets.js';
import { readDeviceApdu } from '../../shared/core/apdu-discover.js';
import { normalizeApdu, etsFallbackApdu, APDU_STD, SECURE_APDU_OVERHEAD } from '../../shared/core/apdu.js';
import { ProgModeError } from '../../shared/core/prog-mode.js';
import { APCI, individualFrame, functionPropertyExtStateRead } from '../../shared/core/mgmt-frames.js';
import { crc16Mcb, mcbFromProperty } from '../../shared/core/knxproj-loaded-image.js';
import { lcConfigAppCode, lcConfigAppScratch, LC_APP_MARKS, LC_APP_LCMODE, LC_APP_CODE_ADDRESS } from '../../shared/core/lc-config-app.js';
import { mappedTableSize, overlayParamBits } from '../../shared/core/load-overwrite.js';
import { SYSTEM_B_OBJECT_INDEX } from '../../shared/core/load-writes.js';
import { procedureSteps } from './procedure-log.js';

export const RUN_TIMING = Object.freeze({ factor: 1, pollMs: 1000, lsmTimeoutMs: 30000, lsmReadDelayMs: 100, lsmStaleMs: 20000, lsmStaleFastMs: 200, lsmStaleFastUntilMs: 2000 });
export const ETS_ERROR = Object.freeze({ readProtected: 0xc0042b07, writeProtected: 0xc0042b08, verifyFailed: 0xc0042b09, notAvailable: 0xc0042b28 });

const FAMILY_OF = new Map([
  ...[0x0010, 0x0011, 0x0012, 0x0013].map((m) => [m, 'bcu1']),
  ...[0x0020, 0x0021, 0x0025].map((m) => [m, 'bcu2']),
  ...[0x0700, 0x0701, 0x0705, 0x2705, 0x5705].map((m) => [m, 'm112']),
  ...[0x07b0, 0x27b0, 0x57b0].map((m) => [m, 'systemB']),
  ...[0x0900, 0x0910, 0x0911].map((m) => [m, 'coupler1']),
  ...[0x0912, 0x091a].map((m) => [m, 'router']),
  [0x2920, 'coupler2'],
]);
export const LOAD_RUN_MASKS = Object.freeze([...FAMILY_OF.keys()]);
export const memoryExtOf = (model) => /^(1|true)$/i.test(String(model?.options?.SupportsExtendedMemoryServices ?? ''));
export const propertyExtOf = (model) => /^(1|true)$/i.test(String(model?.options?.SupportsExtendedPropertyServices ?? ''));
export const familyOfMask = (mask) => FAMILY_OF.get(mask) ?? null;
const ADDRESS_SPACES = new Set(['Standard', 'User', 'LcSlave', 'LcFilter']);
const MEMORY_SERVICE_LIMIT = 12;
const NO_PROPERTIES = new Set([0x0010, 0x0011, 0x0012, 0x0013, 0x0700, 0x0900, 0x0910, 0x0911]);
const NO_AUTHORIZE = new Set([0x0010, 0x0011, 0x0012, 0x0013, 0x0900, 0x0910, 0x0911]);
const VERIFY_MODE = new Set([0x0020, 0x0021, 0x0025, 0x0705, 0x2705, 0x5705, 0x07b0, 0x27b0, 0x57b0, 0x0912, 0x091a, 0x2920]);
const ETS_READ_ORDER = new Set([0x0700, 0x0701, 0x0705, 0x2705, 0x5705, 0x07b0, 0x27b0, 0x57b0, 0x2920]);
const SERIAL_MEMORY = new Map([[0x0700, 0xb61a]]);
const MANUFACTURER_MAP = new Map([[0xabb2, 2], [0xabb7, 7]]);
const M112_MASKS = new Set([0x0700, 0x0701, 0x0705, 0x2705, 0x5705]);
const M112_CONTROL_LENGTH = 11;
const PROPERTY_LSM = new Set([0x0705, 0x2705, 0x5705]);
const HAS_APDU = new Set([0x0705, 0x2705, 0x5705, 0x07b0, 0x27b0, 0x57b0, 0x0912, 0x091a, 0x2920]);
export const maskHasLongApdu = (mask) => HAS_APDU.has(mask);
const INDEX_OF_TYPE = Object.freeze({
  systemB: SYSTEM_B_OBJECT_INDEX,
  bcu2: { 0: 0, 1: 1, 2: 2, 3: 3 },
  m112: { 0: 0, 1: 1, 2: 2, 3: 3, 4: 4 },
  router: { 0: 0 },
  coupler2: { 0: 0 },
});
export const FIXED_OBJECT_INDEX = INDEX_OF_TYPE;
function indexOfType(family, type, occurrence = 0) {
  const v = INDEX_OF_TYPE[family]?.[type];
  return Array.isArray(v) ? v[occurrence] : occurrence === 0 ? v : undefined;
}
const FIRST_APP_OBJECT = 5;
const ROUTER_OBJECT_TYPE = 6;
const IP_OBJECT_TYPE = 11;
const PRE_LOAD_TYPES = new Set([ROUTER_OBJECT_TYPE, IP_OBJECT_TYPE]);
const STOP_AFTER_EMPTY = 3;
const NO_REPLY = 'noReply';
const ETS_RF_OP = 'ReadWriteProp';
const UNSUPPORTED = new Set([]);
const FUNCTION_OPS = new Set(['InvokeFunctionProp', 'ReadFunctionProp']);
const LSM_OPS = new Set(['Unload', 'Load', 'LoadCompleted', 'AbsSegment', 'RelSegment', 'TaskSegment', 'TaskPtr', 'TaskCtrl1', 'TaskCtrl2', 'MaxLength']);
const PROP_ELEMENT_SIZE = { 27: 8 };
const OBJECT_OPS = new Set(['WriteProp', 'ReadWriteProp', 'CompareProp', 'LoadImageProp', 'InvokeFunctionProp', 'ReadFunctionProp', 'WriteRelMem', 'CompareRelMem', 'LoadImageRelMem', 'DeclarePropDesc']);

const PDT_OF_NAME = Object.freeze({
  PDT_CONTROL: 0, PDT_CHAR: 1, PDT_UNSIGNED_CHAR: 2, PDT_INT: 3, PDT_UNSIGNED_INT: 4, PDT_KNX_FLOAT: 5, PDT_DATE: 6, PDT_TIME: 7, PDT_LONG: 8, PDT_UNSIGNED_LONG: 9, PDT_FLOAT: 10, PDT_DOUBLE: 11,
  PDT_CHAR_BLOCK: 12, PDT_POLL_GROUP_SETTINGS: 13, PDT_SHORT_CHAR_BLOCK: 14, PDT_DATE_TIME: 15, PDT_VARIABLE_LENGTH: 16, 'PDT_UTF-8': 47, PDT_VERSION: 48, PDT_ALARM_INFO: 49, PDT_BINARY_INFORMATION: 50,
  PDT_BITSET8: 51, PDT_BITSET16: 52, PDT_ENUM8: 53, PDT_SCALING: 54, PDT_NE_VL: 60, PDT_NE_FL: 61, PDT_FUNCTION: 62,
  ...Object.fromEntries(Array.from({ length: 20 }, (_, i) => [`PDT_GENERIC_${String(i + 1).padStart(2, '0')}`, 17 + i])),
});

const PID = Object.freeze({ objectType: 1, routingApdu: 58, lsm: 5, base: 7, serial: 11, manufacturer: 12, appId: 13, mcb: 27, hardwareType: 78, version: 25, orderInfo: 15, routeTable: 56, downloadCounter: 30, ioList: 71 });
const PROP_MAX_COUNT = 15;
const LC_MODE = 0x0119;
const LC_KDEF = 0x011b;
const LC_MARKER = 0x0424;
const SRVID_CLEAR_ROUTINGTABLE = 1;
const LSM = Object.freeze({ unloaded: 0, loaded: 1, loading: 2, error: 3, unloading: 4, completing: 5 });
const EV = Object.freeze({ load: 1, completed: 2, alc: 3, unload: 4 });
const M112_CONTROL = 0x0104;
const M112_STATUS = 0xb6ea;
const MEMORY_END = 0x10000;
const USER_END = 0x100000;
const MEMORY_EXT_END = 0x1000000;
const MAX_AUTH_LEVEL = 2;
const AUTH_FREE = 0xffffffff;

export class LoadRunError extends Error {
  constructor(code, params = {}) {
    super(code);
    this.name = 'LoadRunError';
    this.code = code;
    this.params = params;
    this.stepIndex = null;
    this.op = null;
    this.wrote = false;
    this.unloaded = false;
    this.deviceUnloaded = false;
    this.restarted = false;
  }
}
const SECURITY_OBJECT_TYPE = 17;
const PID_SECURITY_MODE = 51;
const fail = (code, params) => { throw new LoadRunError(code, params); };

const hex = (n, w = 4) => Number(n).toString(16).toUpperCase().padStart(w, '0');
const hexOf = (b) => [...(b ?? [])].map((x) => x.toString(16).toUpperCase().padStart(2, '0')).join('');
const sameBytes = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);
const u32 = (n) => [(n >>> 24) & 0xff, (n >> 16) & 0xff, (n >> 8) & 0xff, n & 0xff];
const u16 = (n) => [(n >> 8) & 0xff, n & 0xff];
const defaultSleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

function fromHex(text) {
  const s = String(text ?? '').replace(/\s+/g, '');
  if (s.length % 2 || /[^0-9a-f]/i.test(s)) return null;
  return Uint8Array.from({ length: s.length / 2 }, (_, i) => Number.parseInt(s.slice(i * 2, i * 2 + 2), 16));
}
function bytesOf(value, n = 0) {
  const b = typeof value === 'string' ? fromHex(value) : Array.isArray(value) || value instanceof Uint8Array ? Uint8Array.from(value) : null;
  return b && (n === 0 || b.length === n) ? b : null;
}
function maskNumber(v) {
  if (Number.isInteger(v)) return v;
  const m = /^(?:MV-)?([0-9A-F]{4})$/i.exec(String(v ?? ''));
  return m ? Number.parseInt(m[1], 16) : null;
}
const numberOf = (v) => (typeof v === 'string' ? Number.parseInt(v, 16) : typeof v === 'number' ? v : null);

export function isSecureApplication(model) {
  return model?.secure === true;
}

export function applicationIdOf(model) {
  const m = /^M-([0-9A-F]{4})_A-([0-9A-F]{4})-([0-9A-F]{2})/i.exec(String(model?.id ?? ''));
  return m ? fromHex(`${m[1]}${m[2]}${m[3]}`) : null;
}

const MASTER_TASK_PEI = 1;
const MASTER_TASK_ID = Uint8Array.of(0xff, 0xff, 0x00, 0x00, 0xff);

const ASSOC_POINTER = 0x0111;
export const segmentHasSource = (s) => !((s.baseBytes === 0 || (s.mask && !s.mask.some((b) => b))) && !(s.paramOctets ?? s.bitsUsed)?.some((b) => b));
const bcuMask = (mask) => ['bcu1', 'bcu2'].includes(FAMILY_OF.get(mask));
const ASSOC_POINTER_MASKS = new Set([0x0010, 0x0011, 0x0012, 0x0013, 0x0020, 0x0021]);
function tableTail(t, kind) {
  if (!t || !Number.isInteger(t.base) || !t.bytes || !Number.isInteger(t.max) || !Number.isInteger(t.count)) return null;
  const from = t.base + t.bytes.length;
  const extra = t.bytes.length - mappedTableSize(kind, t.count);
  const to = t.base + mappedTableSize(kind, t.max) + extra;
  return t.bytes.length - 2 * t.count >= 0 && to > from ? [from, to] : null;
}

function runsOfSkip(skip) {
  if (!skip?.some((x) => x)) return null;
  const runs = [];
  for (let i = 0; i < skip.length;) {
    if (skip[i]) { i++; continue; }
    let j = i;
    while (j < skip.length && !skip[j]) j++;
    runs.push([i, j]);
    i = j;
  }
  return runs;
}
const runBytes = (runs, length) => (runs ? runs.reduce((n, [a, b]) => n + (b - a), 0) : length);

const LC_BLOCK = 0x011a;
const LC_BLOCK_SIZE = 229;
function lcFlavour(data, { lkdefForce = 0, lkgrpForce = 0xcc, owned = [0, 0, 0] } = {}) {
  const out = Uint8Array.from(data);
  out[0] = (out[0] & owned[0]) | (0xff & ~owned[0]);
  out[1] |= lkdefForce & ~owned[1];
  out[2] |= lkgrpForce & ~owned[2];
  return out;
}

const FILTER_GAP = 16;
function filterRuns(data, cleared, gap = FILTER_GAP) {
  if (!cleared) return null;
  const runs = [];
  for (let i = 0; i < data.length;) {
    if (!data[i]) { i++; continue; }
    let j = i + 1;
    let last = i;
    while (j < data.length && j - last <= gap) { if (data[j]) last = j; j++; }
    runs.push([i, last + 1]);
    i = last + 1;
  }
  return runs;
}
const clearedBefore = (steps, index) => steps.slice(0, index).some((x) => x.op === 'ClearLCFilterTable');

function compose(address, size, segments, tables, patches = null, overlayParams = true, imageless = false) {
  const out = new Uint8Array(size);
  const seen = new Uint8Array(size);
  let covered = 0;
  const lay = (base, bytes) => {
    const from = Math.max(address, base);
    const to = Math.min(address + size, base + bytes.length);
    for (let a = from; a < to; a++) {
      out[a - address] = bytes[a - base];
      if (!seen[a - address]) { seen[a - address] = 1; covered++; }
    }
  };
  const hasSource = segmentHasSource;
  for (const s of segments) if (Number.isInteger(s.address) && s.bytes && hasSource(s)) lay(s.address, s.bytes);
  for (const x of patches ?? []) lay(x.address, x.bytes);
  for (const t of [tables?.address, tables?.association]) if (t && Number.isInteger(t.base) && t.bytes) lay(t.base, t.bytes);
  const go = tables?.groupObject;
  if (go && Number.isInteger(go.base) && go.bytes) {
    lay(go.base, go.bytes);
    if (overlayParams) {
      for (const s of segments) {
        if (!Number.isInteger(s.address) || !s.bytes || !s.bitsUsed) continue;
        const from = Math.max(address, go.base, s.address);
        const to = Math.min(address + size, go.base + go.bytes.length, s.address + s.bytes.length);
        for (let a = from; a < to; a++) {
          out[a - address] = overlayParamBits(out[a - address], s.bytes[a - s.address], s.bitsUsed[a - s.address]);
        }
      }
    }
  }
  const assoc = tables?.association;
  if (ASSOC_POINTER_MASKS.has(tables?.mask) && Number.isInteger(assoc?.base) && assoc.base >= 0x100 && assoc.base <= 0x1ff) {
    const at = ASSOC_POINTER - address;
    if (at >= 0 && at < size && (seen[at] || imageless)) { if (!seen[at]) { seen[at] = 1; covered++; } out[at] = assoc.base - 0x100; }
  }
  let skip = null;
  for (const [from, to] of [tableTail(tables?.address, 'address'), tableTail(tables?.association, 'association')].filter(Boolean)) {
    for (let a = Math.max(address, from); a < Math.min(address + size, to); a++) {
      const own = [tables.address, tables.association, tables.groupObject].some((t) => t && Number.isInteger(t.base) && t.bytes && a >= t.base && a < t.base + t.bytes.length);
      const param = segments.some((s) => Number.isInteger(s.address) && s.bitsUsed && a >= s.address && a < s.address + s.bitsUsed.length && s.bitsUsed[a - s.address]);
      if (own || param) continue;
      skip ??= new Uint8Array(size);
      skip[a - address] = 1;
    }
  }
  const adr = tables?.address;
  if (tables?.style === 'mapped' && adr && Number.isInteger(adr.base) && adr.bytes?.length >= 3) {
    for (const a of [adr.base + 1, adr.base + 2]) if (a >= address && a < address + size) { skip ??= new Uint8Array(size); skip[a - address] = 1; }
  }
  for (const s of segments) {
    if (!Number.isInteger(s.address) || !s.bytes || hasSource(s)) continue;
    for (let a = Math.max(address, s.address); a < Math.min(address + size, s.address + s.bytes.length); a++) {
      if (seen[a - address]) continue;
      skip ??= new Uint8Array(size);
      skip[a - address] = 1;
    }
  }
  const ownTable = (a) => [tables?.address, tables?.association, tables?.groupObject].some((t) => t && Number.isInteger(t.base) && t.bytes && a >= t.base && a < t.base + t.bytes.length);
  const patched = (a) => (patches ?? []).some((x) => a >= x.address && a < x.address + x.bytes.length);
  const pointerAt = ASSOC_POINTER_MASKS.has(tables?.mask) && Number.isInteger(assoc?.base) && assoc.base >= 0x100 && assoc.base <= 0x1ff ? ASSOC_POINTER : -1;
  for (const s of segments) {
    if (!Number.isInteger(s.address) || !s.bytes || !hasSource(s)) continue;
    if (!s.mask && !M112_MASKS.has(tables?.mask)) continue;
    if (!s.mask && s.baseBytes === undefined) continue;
    const maskLen = s.mask ? s.mask.length : s.bytes.length;
    for (let a = Math.max(address, s.address); a < Math.min(address + size, s.address + s.bytes.length, s.address + maskLen); a++) {
      const k = a - s.address;
      const maskAt = s.mask ? s.mask[k] : k < s.baseBytes ? 0xff : 0;
      if (maskAt !== 0 || (s.paramOctets ? s.paramOctets[k] : s.bitsUsed?.[k]) || ownTable(a) || a === pointerAt || patched(a)) continue;
      skip ??= new Uint8Array(size);
      skip[a - address] = 1;
    }
  }
  return { bytes: out, covered, skip, seen };
}

function composePart(address, size, segments, tables, part) {
  const wantPar = part.includes('par');
  const wantGrp = part.includes('grp');
  const full = compose(address, size, segments, tables, null, wantPar);
  const out = Uint8Array.from(full.bytes);
  const tableAt = (a) => {
    const adr = tables?.address;
    if (adr && Number.isInteger(adr.base) && adr.bytes && a >= adr.base && a < adr.base + adr.bytes.length) return a === adr.base + 1 || a === adr.base + 2 ? 'pa' : 'table';
    for (const t of [tables?.association, tables?.groupObject]) if (t && Number.isInteger(t.base) && t.bytes && a >= t.base && a < t.base + t.bytes.length) return 'table';
    return a === ASSOC_POINTER && ASSOC_POINTER_MASKS.has(tables?.mask) && Number.isInteger(tables?.association?.base) ? 'table' : null;
  };
  const countOctet = Number.isInteger(tables?.address?.base) ? tables.address.base : null;
  const skip = new Uint8Array(size).fill(1);
  let need = 0;
  let covered = 0;
  for (let i = 0; i < size; i++) {
    const a = address + i;
    let param = false;
    let src = null;
    for (const s of segments) {
      if (!Number.isInteger(s.address) || !s.bytes || a < s.address || a >= s.address + s.bytes.length) continue;
      const k = a - s.address;
      if (s.paramOctets ? s.paramOctets[k] : s.bitsUsed?.[k]) { param = true; src = s; }
    }
    const isTable = tableAt(a) === 'table';
    const control = a === countOctet;
    if (!((wantPar && param) || (wantGrp && isTable) || control)) continue;
    if (full.skip?.[i] && !param) continue;
    skip[i] = 0;
    need++;
    if (wantPar && !wantGrp && param && !control) out[i] = src.bytes[a - src.address];
    else if (wantPar && wantGrp && param && isTable) {
      const bits = src.bitsUsed?.[a - src.address] ?? 0;
      if (bits && bits !== 0xff) out[i] = (full.bytes[i] & ~bits & 0xff) | (src.bytes[a - src.address] & bits);
    }
    if (param || isTable) covered++;
  }
  return { bytes: out, covered, need, skip };
}

const isGrpOnly = (step) => {
  const a = String(step?.AppliesTo ?? '').toLowerCase().split(',').map((x) => x.trim()).filter(Boolean);
  return a.includes('grp') && !a.some((x) => x === 'par' || x === 'all' || x === 'auto');
};
const overlayFor = (step, tables) => !(isGrpOnly(step) && tables?.linkCount > 0);

const ownImageData = (s) => s.origin?.kind === 'ets';
const andMask = (image, step) => (step ? Uint8Array.from(image, (b, i) => (i < step.length ? b & step[i] : b)) : image);
function imageElements(data, each, guessed, s) {
  const count = elementCount(data, each, s);
  if (!guessed || !each || data.length >= count * each) return { data, count };
  const out = new Uint8Array(count * each);
  out.set(data);
  return { data: out, count };
}
const zeroCompareMask = (mask, length) => !!mask && length > 0 && mask.length >= length && mask.subarray(0, length).every((b) => b === 0);
const elementCount = (data, each, s) => Math.max(1, Math.min(s.Count ?? 1, each ? Math.ceil(data.length / each) : s.Count ?? 1));

function objectKey(s) {
  const o = s.object ?? s.target;
  if (!o) return 'none';
  return o.index !== undefined ? String(o.index) : o.lsm !== undefined ? String(o.lsm) : `t${o.type ?? o.objectType}.${o.occurrence ?? 0}`;
}

function maskPdt(types, o, pid) {
  const obj = (types?.objects ?? []).find((x) => (o?.index !== undefined ? x.index === o.index : x.type === (o?.type ?? o?.objectType)));
  const prop = obj?.properties?.find((x) => x.id === pid && x.dataType);
  return prop && PDT_OF_NAME[prop.dataType] !== undefined ? PDT_OF_NAME[prop.dataType] : undefined;
}

function staticPdt(types, s) {
  if (!types) return undefined;
  const o = s?.object ?? s?.target;
  const pid = s?.PropId;
  let type = o?.index === undefined ? (o?.type ?? o?.objectType) : undefined;
  if (o?.index !== undefined) {
    const obj = (types.objects ?? []).find((x) => x.index === o.index);
    const prop = obj?.properties?.find((x) => x.id === pid && x.dataType);
    if (prop && PDT_OF_NAME[prop.dataType] !== undefined) return PDT_OF_NAME[prop.dataType];
    type = o.index === 0 ? 0 : obj?.type;
  }
  const known = pid <= 50 ? types.general?.[pid] : type !== undefined ? types.byType?.[`${type}/${pid}`] : undefined;
  return known === null ? undefined : known;
}

function planPdt(propDesc, key, s, write, types) {
  const d = key ? propDesc.get(key) : undefined;
  if (d) return { pdt: d.pdt, size: elementSizeOfPdt(d.pdt, write) };
  const known = staticPdt(types, s);
  if (known !== undefined) return { pdt: known, size: elementSizeOfPdt(known, write) };
  if (types) return { size: 0 };
  const type = s?.object?.type ?? s?.ObjType;
  const ext = type !== undefined && s?.object?.index === undefined ? KNOWN_EXT_PDT.get(`${type}/${s.PropId}`) : undefined;
  if (ext !== undefined) return { pdt: ext, size: elementSizeOfPdt(ext, write) };
  return { size: PROP_ELEMENT_SIZE[s?.PropId] || 0 };
}
const elementSizeOf = (propDesc, key, s, write, types = null) => planPdt(propDesc, key, s, write, types).size;

export const FILL_RUN_MAX = 31;
export const minFillRun = (apdu = 15) => Math.min(FILL_RUN_MAX, Math.max(1, apdu - 7));

export function maskedRuns(data, opts = {}) {
  return maskedWrite(data, opts).runs;
}

export function maskedWrite(data, { offset = 0, active = null, range = null, apdu = 15, kept = null, bridge = false } = {}) {
  if (bridge && range) return bridgedWrite(data, { offset, active, range, apdu, kept });
  const n = data.length;
  const drop = new Uint8Array(n);
  let any = false;
  if (active) for (let i = 0; i < n; i++) if (!active[offset + i]) { drop[i] = 1; any = true; }
  const hi = range ? Math.min(n, range.to - offset) : 0;
  if (range && hi > 0) {
    const minRun = minFillRun(apdu);
    const fill = range.fill ?? 0;
    const startEdge = true;
    const endEdge = true;
    let inRun = startEdge;
    let runStart = -1;
    for (let i = 0; i < hi; i++) {
      if (data[i] === fill && !kept?.[i]) {
        if (inRun) { drop[i] = 1; any = true; continue; }
        if (runStart < 0) runStart = i;
        if (i - runStart + 1 >= minRun) { for (let j = runStart; j <= i; j++) drop[j] = 1; any = true; inRun = true; }
      } else { runStart = -1; inRun = false; }
    }
    if (runStart >= 0 && endEdge) { for (let j = runStart; j < hi; j++) drop[j] = 1; any = true; }
    const isFill = (i) => data[i] === fill && !kept?.[i];
    for (let a = 0; a < hi; a++) {
      if (drop[a]) continue;
      let b = a;
      while (b < n && !drop[b]) b++;
      let x = a;
      while (x < b && x < hi && isFill(x)) { drop[x] = 1; any = true; x++; }
      if (b <= hi) { let y = b; while (y > x && isFill(y - 1)) { y--; drop[y] = 1; any = true; } }
      a = b;
    }
  }
  return { runs: any ? runsOfSkip(drop) : null, fillAt: null };
}

function bridgedWrite(data, { offset, active, range, apdu, kept }) {
  const n = data.length;
  const hi = Math.max(0, Math.min(n, range.to - offset));
  const fill = range.fill ?? 0;
  const minRun = minFillRun(apdu);
  const kind = new Uint8Array(hi);
  for (let i = 0; i < hi; i++) {
    const on = !active || active[offset + i];
    if (kept?.[i]) kind[i] = on ? 1 : 2;
    else kind[i] = on && data[i] !== fill ? 1 : 0;
  }
  const drop = new Uint8Array(n);
  let fillAt = null;
  for (let a = 0; a < hi;) {
    if (kind[a] === 1) { a++; continue; }
    let b = a;
    let sep = false;
    while (b < hi && kind[b] !== 1) { if (kind[b] === 2) sep = true; b++; }
    if (a === 0 || b === hi || sep || b - a >= minRun) drop.fill(1, a, b);
    else for (let i = a; i < b; i++) if (data[i] !== fill) { fillAt ??= new Uint8Array(n); fillAt[i] = 1; }
    a = b;
  }
  if (active) for (let i = hi; i < n; i++) if (!active[offset + i]) drop[i] = 1;
  return { runs: drop.some((x) => x) ? runsOfSkip(drop) : null, fillAt };
}

function withFill(data, fillAt, fill) {
  if (!fillAt) return data;
  const out = Uint8Array.from(data);
  for (let i = 0; i < out.length; i++) if (fillAt[i]) out[i] = fill;
  return out;
}

export function runsCost(runs, length, chunk) {
  const size = Math.max(1, chunk);
  let telegrams = 0;
  let bytes = 0;
  for (const [a, b] of runs ?? [[0, length]]) { if (b > a) { telegrams += Math.ceil((b - a) / size); bytes += b - a; } }
  return { telegrams, bytes };
}

function fillRangeBefore(steps, index) {
  const key = objectKey(steps[index]);
  for (let k = index - 1; k >= 0; k--) {
    const s = steps[k];
    if (s.op !== 'RelSegment' || objectKey(s) !== key) continue;
    return (s.Mode ?? 0) === 1 ? { to: s.Size ?? 0, fill: s.Fill ?? 0 } : null;
  }
  return null;
}

function keptBefore(entries, e) {
  const key = objectKey(e.step);
  const at = entries.indexOf(e);
  let alloc = -1;
  for (let k = at - 1; k >= 0; k--) if (entries[k].op === 'RelSegment' && objectKey(entries[k].step) === key) { alloc = k; break; }
  if (alloc < 0) return null;
  const base = e.step.Offset ?? 0;
  let kept = null;
  for (let k = alloc + 1; k < at; k++) {
    const w = entries[k];
    if (w.skip || w.op !== 'WriteRelMem' || objectKey(w.step) !== key || !w.data) continue;
    const o = w.step.Offset ?? 0;
    for (const [a, b] of w.runs ?? [[0, w.data.length]]) {
      for (let p = a; p < b; p++) {
        const i = o + p - base;
        if (i >= 0 && i < e.data.length) { kept ??= new Uint8Array(e.data.length); kept[i] = 1; }
      }
    }
  }
  return kept;
}

const entryBytes = (e) => runBytes(e.runs, e.data.length) + (e.planAdj ?? 0);
function planBytes(c, e, target) {
  const d = target - entryBytes(e);
  if (!d) return;
  c.plan.plannedBytes += d;
  e.planAdj = (e.planAdj ?? 0) + d;
  if (c.work) c.work = null;
}

function applyMaskedRuns(plan, apdu, memoryApdu = apdu, bridge = false) {
  for (const e of plan.entries) {
    if (e.executedBytes !== undefined) continue;
    if (e.filterCleared && !e.skip) {
      const before = runBytes(e.runs, e.data.length);
      e.runs = filterRuns(e.data, true, Math.min(FILL_RUN_MAX, Math.max(1, memoryApdu - 7)));
      plan.plannedBytes += runBytes(e.runs, e.data.length) - before;
      continue;
    }
    const m = e.masked ?? (bridge ? e.bridgeOnly : null);
    if (!m || e.skip) continue;
    const before = runBytes(e.runs, e.data.length);
    const w = maskedWrite(e.data, { ...m, apdu, kept: keptBefore(plan.entries, e), bridge });
    e.runs = w.runs;
    if (w.fillAt) e.writeData = withFill(e.data, w.fillAt, m.range?.fill ?? 0); else delete e.writeData;
    e.paramRuns = m.range ? maskedRuns(e.data, { ...m, range: null, apdu }) : e.runs;
    plan.plannedBytes += runBytes(e.runs, e.data.length) - before;
  }
}

export function planProcedure(steps, { image = null, tables = null, values = {}, secure = false, secureConnection = false, part = null, apdu = null, staticImage = true, identity = null, propertyTypes = null, bridgeGaps = false } = {}) {
  if (!Array.isArray(steps)) fail('badStep', { reason: 'steps' });
  if (secure === true) fail('secureUnsupported', { reason: 'device' });
  const segments = Array.isArray(image) ? image : image?.segments ?? [];
  const known = new Set([...LD_OPS, ETS_RF_OP]);
  steps.forEach((s, index) => {
    if (!s || s.unknown || !known.has(s.op)) fail('unknownStep', { index, op: s?.op ?? null });
    if (UNSUPPORTED.has(s.op)) fail('unsupportedStep', { index, op: s.op, reason: 'op' });
    if ((LSM_OPS.has(s.op) && !s.target) || (OBJECT_OPS.has(s.op) && !s.object)) fail('badStep', { index, op: s.op, reason: 'noTarget' });
    if (s.AddressSpace !== undefined && !ADDRESS_SPACES.has(s.AddressSpace)) fail('unsupportedStep', { index, op: s.op, reason: 'addressSpace', value: s.AddressSpace });
  });

  const issues = [];
  const filterUse = values.filterTableUse === undefined || values.filterTableUse === null ? null : numberOf(values.filterTableUse);
  const imagesSeen = new Map();
  let plannedBytes = 0;

  const trimInline = (data, s, index) => {
    if (s.Size === undefined || data.length === s.Size) return data;
    if (data.length < s.Size) fail('badStep', { index, op: s.op, reason: 'inlineSize', size: s.Size, length: data.length });
    issues.push({ code: 'inlineTrimmed', index, op: s.op, size: s.Size, length: data.length });
    return data.subarray(0, s.Size);
  };
  const needValue = (index, op, name, value) => { if (value === null || value === undefined) fail('missingValue', { index, op, name }); return value; };
  const inline = (s, index) => {
    const b = fromHex(s.InlineData);
    if (!b) fail('badStep', { index, op: s.op, reason: 'inlineData' });
    return b;
  };
  const places = identity?.places ?? null;
  const hitsPlace = (s, pl) => pl && s.PropId === pl.propertyId && (pl.space === 'SystemProperty' ? (s.object?.index ?? s.ObjIdx) === pl.objectRef : pl.space === 'Property' ? (s.object?.type ?? s.ObjType) === pl.objectRef : false);
  const identityWrite = (s) => {
    if (!places || s.InlineData === undefined || s.placeholder || !values.applicationId || fromHex(s.InlineData)?.length !== 5) return null;
    if (hitsPlace(s, places.app)) return 'app';
    return hitsPlace(s, places.pei) ? 'pei' : null;
  };
  const isPeiPlace = (s) => (places?.pei ? hitsPlace(s, places.pei) : (s.object?.index ?? s.ObjIdx) === 5);
  const appId = (s, index) => {
    const raw = values.applicationId2 !== undefined && isPeiPlace(s) ? values.applicationId2 : values.applicationId;
    return needValue(index, s.op, 'applicationId', bytesOf(raw, 5));
  };

  const propDesc = new Map();
  const descKey = (s) => {
    const o = s.object ?? s.target;
    return o?.index !== undefined ? `i${o.index}/${s.PropId}` : o?.type !== undefined ? `t${o.type}/${s.PropId}` : null;
  };
  const declared = new Map();
  for (const s of steps) {
    const key = s?.op === 'DeclarePropDesc' ? descKey(s) : null;
    if (key && PDT_OF_NAME[s.PropType] !== undefined) declared.set(key, elementSizeOfPdt(PDT_OF_NAME[s.PropType], true));
  }
  const propSegs = propertySegmentsOf(segments, (o, pid) => {
    const known = maskPdt(propertyTypes, o, pid);
    return (known !== undefined ? elementSizeOfPdt(known, true) : 0) || (declared.get(o.index !== undefined ? `i${o.index}/${pid}` : `t${o.type}/${pid}`) ?? 0);
  });
  const propertyStepData = (s, index, write) => {
    const elem = elementSizeOf(propDesc, descKey(s), s, write, propertyTypes);
    let loc = propertyLocation(s, elem);
    const raw = s.InlineData !== undefined ? inline(s, index) : null;
    const inl = raw ? inlineForSize(raw, loc.size) : null;
    let each = elem;
    let guessed = false;
    if (!elem && !raw && (s.StartElement ?? 1) !== 0) {
      const base = propSegs.find((x) => x.start === 0 && x.pid === s.PropId && sameObject(x.object, loc.object));
      each = base ? Math.ceil(base.bytes.length / Math.max(1, s.Count ?? 1)) : 0;
      if (each) { loc = propertyLocation(s, each); guessed = true; }
    }
    const seg = ownImageData(s) ? null : findPropertySegment(propSegs, loc);
    return { loc, inl, raw, seg, each, guessed, elem, r: propertyData({ inline: inl, loc, segment: seg }), discarded: !!raw && !inl };
  };
  const loadedBefore = (s, d) => {
    const key = `${objectKey(s)}:${s.PropId}`;
    if (!imagesSeen.has(key) || ownImageData(s)) return null;
    const start = imagesSeen.get(key);
    if (start === null || start === undefined) return null;
    const base = findPropertySegment(propSegs, { object: d.loc.object, pid: s.PropId, start });
    return { key, start, loc: d.loc, inline: d.inl, base, plan: d.seg, each: d.each, guessed: d.guessed };
  };
  const productTable = (s) => {
    if (!['WriteRelMem', 'RelSegment'].includes(s.op) || s.placeholder || s.InlineData !== undefined || s.origin?.kind === 'master' || tables?.style !== 'objects') return null;
    const idx = s.op === 'RelSegment' ? s.target?.lsm ?? s.LsmIdx : s.object?.index ?? s.ObjIdx;
    const table = TABLE_OF_INDEX[idx];
    const kind = s.op === 'RelSegment' ? 'tableSize' : 'tableData';
    if (!table || !tablePlaceholder(tables, { kind, table })) return null;
    return segments.some((x) => x.kind === 'RelativeSegment' && x.lsm === idx && x.bytes) ? null : { kind, table };
  };
  const entries = steps.map((s0, index) => {
    const tph = productTable(s0);
    let s = tph ? { ...s0, placeholder: tph } : s0;
    const e = { index, step: s, op: s.op, skip: null, data: null, size: null, expected: null, mask: null, auto: null, runs: null };
    const ph = s.placeholder;
    if (s.skipIf?.kind === 'filterTableUse' && filterUse !== null && filterUse === s.skipIf.equals) { e.skip = 'filterTableUse'; return e; }
    if (s.Mask !== undefined) e.mask = fromHex(s.Mask);
    if ((s?.target?.objectType ?? s?.object?.type) === SECURITY_OBJECT_TYPE) {
      if (secureConnection && s.origin?.kind === 'secure') {
        e.secureStep = true;
        if (s.op === 'WriteProp') e.data = inline(s, index);
        return e;
      }
      e.skip = 'secureOnly'; if (!secureConnection) issues.push({ code: 'secureStepSkipped', index, op: s.op }); return e;
    }
    if (s.secureOnly === true && !secureConnection) { e.skip = 'secureOnly'; return e; }
    if (part && part !== 'par' && s.op === 'LoadImageMem') { e.skip = 'part'; return e; }
    if (!part && s.op === 'LoadImageMem') { e.skip = 'full'; return e; }
    switch (s.op) {
      case 'DeclarePropDesc': {
        const key = descKey(s);
        const pdt = PDT_OF_NAME[s.PropType];
        if (key && pdt !== undefined) propDesc.set(key, { pid: s.PropId, pdt, name: s.PropType, maxElements: s.MaxElements ?? null, readAccess: s.ReadAccess ?? null, writeAccess: s.WriteAccess ?? null, writable: s.Writable === true });
        break;
      }
      case 'RelSegment': {
        if (ph?.kind === 'tableSize') e.size = needValue(index, s.op, 'tableSize', tablePlaceholder(tables, ph)?.size ?? null);
        else e.size = s.Size;
        break;
      }
      case 'TaskSegment': {
        e.expected = needValue(index, s.op, 'applicationId', bytesOf(s.origin?.pei === 'bim' && values.applicationId2 !== undefined ? values.applicationId2 : values.applicationId, 5));
        break;
      }
      case 'AbsSegment': {
        if (absSegmentWritesImage(s)) {
          const c = part ? composePart(s.Address, s.Size, segments, tables, part) : compose(s.Address, s.Size, segments, tables, null, overlayFor(s, tables));
          if (c.covered > 0) { e.auto = c.bytes; e.runs = runsOfSkip(c.skip); }
          else if (!part) issues.push({ code: 'noSegmentData', index, address: s.Address, size: s.Size });
        }
        break;
      }
      case 'WriteMem': {
        if (ph?.kind === 'tableData' && ph.table === 'filter') {
          const t = needValue(index, s.op, 'filterTable', bytesOf(values.filterTable));
          if (t.length < s.Size) fail('badStep', { index, op: s.op, reason: 'filterTableSize', size: s.Size, length: t.length });
          e.data = t.subarray(0, s.Size);
          e.runs = filterRuns(e.data, clearedBefore(steps, index));
          e.filterCleared = e.runs !== null;
        } else if (s.InlineData !== undefined) {
          e.data = trimInline(inline(s, index), s, index);
        } else {
          const c = part ? composePart(s.Address, s.Size, segments, tables, part) : compose(s.Address, s.Size, segments, tables, values.patches ?? null, overlayFor(s, tables), values.bcuFamily === true || bcuMask(tables?.mask));
          const need = part ? c.need : s.Size;
          if (!part && c.covered < need && (values.bcuFamily === true || bcuMask(tables?.mask)) && !segments.some((x) => Number.isInteger(x.address) && x.bytes && segmentHasSource(x) && x.address < s.Address + s.Size && x.address + x.bytes.length > s.Address)) {
            issues.push({ code: 'writeMemNoImage', index, address: s.Address, size: s.Size, written: c.covered });
            if (c.covered === 0) { e.skip = 'noImage'; return e; }
            const gap = Uint8Array.from(c.seen, (v) => (v ? 0 : 1));
            const sk = c.skip ? Uint8Array.from(gap, (v, i) => (v || c.skip[i] ? 1 : 0)) : gap;
            e.data = c.bytes; e.runs = runsOfSkip(sk); plannedBytes += runBytes(e.runs, e.data.length);
            break;
          }
          if (c.covered < need) fail('missingImage', { index, op: s.op, address: s.Address, size: s.Size, missing: need - c.covered });
          e.data = c.bytes;
          e.runs = runsOfSkip(c.skip);
          if (values.lcFlavour && s.Address === LC_BLOCK && s.Size === LC_BLOCK_SIZE) e.data = lcFlavour(e.data, values.lcFlavour);
        }
        plannedBytes += runBytes(e.runs, e.data.length);
        break;
      }
      case 'WriteRelMem': {
        const offset = s.Offset ?? 0;
        if (ph?.kind === 'tableData' && ph.table === 'filter') {
          e.data = needValue(index, s.op, 'filterTable', bytesOf(values.filterTable)).subarray(offset);
          e.runs = filterRuns(e.data, clearedBefore(steps, index));
          e.filterCleared = e.runs !== null;
        } else if (ph?.kind === 'tableData') {
          const d = tablePlaceholder(tables, ph)?.data;
          e.data = needValue(index, s.op, 'tableData', d ?? null).subarray(offset);
          if (tph) {
            const range = fillRangeBefore(steps, index);
            if (range) e.masked = { offset, active: null, range: { ...range, to: Number.MAX_SAFE_INTEGER } };
          }
        } else if (s.InlineData !== undefined) {
          e.data = trimInline(inline(s, index), s, index);
        } else if (s.Size === 0) {
          e.skip = 'emptySize'; issues.push({ code: 'writeRelMemEmpty', index, object: s.object?.index ?? s.ObjIdx ?? null });
          return e;
        } else {
          const lsm = s.object?.index ?? s.ObjIdx;
          const seg = segments.find((x) => x.kind === 'RelativeSegment' && x.lsm === lsm && x.bytes && offset >= (x.offset ?? 0) && offset < (x.offset ?? 0) + x.bytes.length);
          if (!seg) fail('missingImage', { index, op: s.op, lsm: lsm ?? null, offset, size: s.Size });
          const local = offset - (seg.offset ?? 0);
          e.data = seg.bytes.subarray(local, Math.min(local + s.Size, seg.bytes.length));
          if (!part) {
            const active = seg.activeOctets && seg.staticOctets && staticImage ? Uint8Array.from(seg.activeOctets, (x, i) => (x || seg.staticOctets[i] ? 1 : 0)) : seg.activeOctets ?? null;
            const range = fillRangeBefore(steps, index);
            if (active || range) e.masked = { offset: local, active, range };
          } else {
            const range = fillRangeBefore(steps, index);
            if (range) e.bridgeOnly = { offset: local, active: null, range };
          }
        }
        plannedBytes += runBytes(e.runs, e.data.length);
        break;
      }
      case 'ReadWriteProp':
        e.data = inline(s, index);
        break;
      case 'InvokeFunctionProp': {
        if (s.InlineData === undefined) { e.skip = 'noData'; break; }
        e.data = inline(s, index);
        break;
      }
      case 'WriteProp': {
        const idKind = identityWrite(s);
        if (idKind && (idKind === 'app' || values.applicationId2 !== undefined)) { s = { ...s, InlineData: hexOf(bytesOf(idKind === 'pei' ? values.applicationId2 : values.applicationId, 5)) }; e.step = s; e.identityKind = idKind; }
        if (PROP_PLACEHOLDER_DATA[ph?.kind] === 'projekt') e.data = appId(s, index);
        else if (PROP_PLACEHOLDER_DATA[ph?.kind] === 'vorgabe') e.data = needValue(index, s.op, ph.kind, fromHex(values.backbone ? ph.backbone : ph.default));
        else if (PROP_PLACEHOLDER_DATA[ph?.kind] === 'parameter') {
          const base = needValue(index, s.op, 'filterTableUse', fromHex(ph.default));
          e.data = filterUse === null ? base : Uint8Array.from({ length: base.length }, (_, i) => (filterUse >> (8 * (base.length - 1 - i))) & 0xff);
        } else {
          const d = propertyStepData(s, index, true);
          const later = loadedBefore(s, d);
          if (later) e.propImage = later;
          e.prop = { raw: d.raw, own: ownImageData(s), elem: d.elem, pdt: planPdt(propDesc, descKey(s), s, true, propertyTypes).pdt };
          const o = s.object;
          if (!d.raw && d.seg && o?.type === 9 && s.PropId === 52 && (d.seg.bytes.length === 0 || (d.seg.mask && d.seg.mask.length && !d.seg.mask.some((b) => b !== 0)))) {
            e.skip = 'emptyImage';
            issues.push({ code: 'writePropNoImage', index, object: objectKey(s), pid: s.PropId });
            return e;
          }
          const empty = !d.r || (!d.inl && d.r.mask && d.r.n > 0 && !d.r.mask.some((b) => b !== 0));
          if (empty && !later) {
            e.skip = d.r ? 'emptyImage' : 'noImage';
            issues.push({ code: 'writePropNoImage', index, object: objectKey(s), pid: s.PropId });
            return e;
          }
          e.data = empty ? new Uint8Array(0) : d.r.data;
          if (empty) e.deferred = true;
          else if (!d.inl) ({ data: e.data, count: e.count } = imageElements(e.data, d.each, d.guessed, s));
        }
        if (ph && !e.prop) e.prop = { pdt: planPdt(propDesc, descKey(s), s, true, propertyTypes).pdt };
        break;
      }
      case 'LoadImageProp':
      case 'LoadImageRelMem':
        if (s.op === 'LoadImageProp') {
          const elem = elementSizeOf(propDesc, descKey(s), s, false, propertyTypes);
          e.loadLoc = { ...propertyLocation(s, elem), elem };
          e.prop = { pdt: planPdt(propDesc, descKey(s), s, false, propertyTypes).pdt };
          imagesSeen.set(`${objectKey(s)}:${s.PropId}`, e.loadLoc.start);
        }
        break;
      case 'CompareProp':
      case 'CompareMem':
      case 'CompareRelMem': {
        if (ph?.kind === 'savedValue') {
          if (!imagesSeen.has(`${objectKey(s)}:${s.PropId}`)) fail('missingValue', { index, op: s.op, name: 'savedValue', object: objectKey(s), pid: s.PropId });
        } else if (s.op === 'CompareProp' && s.Range === undefined) {
          const d = propertyStepData(s, index, false);
          const later = loadedBefore(s, d);
          if (later) e.propImage = { ...later, stepMask: e.mask };
          e.prop = { raw: d.raw, own: false, elem: d.elem, stepMask: e.mask, pdt: planPdt(propDesc, descKey(s), s, false, propertyTypes).pdt };
          if (e.mask && d.inl && e.mask.length > d.inl.length) e.mask = e.mask.subarray(0, d.inl.length);
          if (!d.r) {
            if (later) { e.deferred = true; e.expected = new Uint8Array(0); } else { e.skip = 'noData'; return e; }
          } else {
            e.expected = d.r.data;
            if (!d.inl && d.r.mask) e.mask = andMask(d.r.mask, e.mask);
            if (zeroCompareMask(e.mask, e.expected.length) && !later) { e.skip = 'emptyMask'; return e; }
          }
        } else if (s.InlineData !== undefined) {
          e.expected = inline(s, index);
        } else if (s.Range === undefined) fail('badStep', { index, op: s.op, reason: 'noCompareData' });
        break;
      }
      default: break;
    }
    return e;
  });
  const autoSegmentWrite = true;
  for (const e of entries) if (e.auto && autoSegmentWrite) plannedBytes += runBytes(e.runs, e.auto.length);
  const plan = { entries, plannedBytes, autoSegmentWrite, issues, propDesc, propSegs };
  checkIdentity(plan, { id: identity?.id ?? bytesOf(values.applicationId, 5), memory: identity?.memory === true && !part, id2: values.applicationId2 !== undefined ? bytesOf(values.applicationId2, 5) : null, isPei: isPeiPlace });
  if (apdu !== null) applyMaskedRuns(plan, apdu, apdu, bridgeGaps === true);
  return plan;
}

const IDENT_MEMORY = 0x0104;
function checkIdentity(plan, { id, memory, id2, isPei = (s) => s.ObjIdx === 5 }) {
  if (!id) return;
  const hexList = (b) => hexOf(b);
  for (const e of plan.entries) {
    if (e.skip) continue;
    const s = e.step;
    const want = e.identityKind === 'pei' ? id2 : (id2 && (isPei(s) || s.origin?.pei === 'bim')) ? id2 : id;
    if (s.op === 'TaskSegment' && e.expected && !sameBytes(e.expected, want)) fail('identityMismatch', { index: e.index, op: s.op, target: 'task', expected: hexList(want), actual: hexList(e.expected) });
    if (s.op === 'WriteProp' && s.PropId === 13 && (s.object?.type ?? 3) !== 0 && e.data?.length === 5 && (s.placeholder?.kind === 'applicationId' || s.InlineData !== undefined) && !sameBytes(e.data, want)) {
      fail('identityMismatch', { index: e.index, op: s.op, target: 'property', pid: 13, expected: hexList(want), actual: hexList(e.data) });
    }
    if (!memory) continue;
    const data = s.op === 'WriteMem' ? e.data : s.op === 'AbsSegment' && plan.autoSegmentWrite ? e.auto : null;
    if (!data || !Number.isInteger(s.Address)) continue;
    const written = (i) => !e.runs || e.runs.some(([a, b]) => i >= a && i < b);
    let first = null;
    for (let k = 0; k < 4; k++) {
      const i = IDENT_MEMORY + k - s.Address;
      if (i < 0 || i >= data.length || !written(i)) continue;
      if (data[i] !== id[k + 1]) { first = { address: IDENT_MEMORY + k, expected: id[k + 1], actual: data[i] }; break; }
    }
    if (first) fail('identityMismatch', { index: e.index, op: s.op, target: 'memory', address: first.address, expected: hexOf([first.expected]), actual: hexOf([first.actual]), id: hexList(id.subarray(1)) });
  }
}

export function rangeOk(read, mask, range) {
  const m = /^([[(])(-?\d+)?,(-?\d+)?([)\]])([su])?$/.exec(range);
  if (!m) return false;
  let v = 0n;
  read.forEach((b, i) => { v = (v << 8n) | BigInt(b & (mask?.[i] ?? 0xff)); });
  if (m[5] !== 'u' && read.length && (read[0] & (mask?.[0] ?? 0xff) & 0x80)) v -= 1n << BigInt(8 * read.length);
  const lo = m[2] === undefined ? null : BigInt(m[2]);
  const hi = m[3] === undefined ? null : BigInt(m[3]);
  return (lo === null || (m[1] === '[' ? v >= lo : v > lo)) && (hi === null || (m[4] === ']' ? v <= hi : v < hi));
}
function matches(step, read, expected, mask) {
  let ok;
  if (step.Range !== undefined) ok = rangeOk(read, mask, step.Range);
  else ok = expected.length <= read.length && expected.every((x, i) => ((read[i] ^ x) & (mask?.[i] ?? 0xff)) === 0);
  return step.Invert === true ? !ok : ok;
}

const rec = (event, ...bytes) => Uint8Array.from({ length: 10 }, (_, i) => (i === 0 ? event : bytes[i - 1] ?? 0));

function wrapError(err) {
  if (err instanceof LoadRunError || err?.name === 'AbortError') return err;
  if (err instanceof ProgModeError) {
    const code = { noReply: 'noReply', closed: 'connectionClosed', verify: 'verifyMismatch', refused: 'refused', unsupported: 'unsupported', blockTooLong: 'blockTooLong' }[err.code] ?? 'busError';
    const e = new LoadRunError(code, { detail: err.detail });
    e.cause = err;
    return e;
  }
  if (err?.code === 'targetInUse') {
    const e = new LoadRunError('targetInUse', { detail: err.detail ?? null });
    e.cause = err;
    return e;
  }
  const e = new LoadRunError('busError', { message: err?.message ?? String(err) });
  e.cause = err;
  return e;
}

const CAUSE = { compareMismatch: 'CompareMismatch', resourceNotFound: 'ResourceNotFound' };

const RESTART_WORK_MS = 3000;
const WORK_MIN = 0.01;

export function readDiffOf(c) {
  const autoVerify = c.vars?.EnableMemoryAutoVerify ?? !c.readDiff;
  return !autoVerify && c.vars?.EnableOptimisticWrite !== false;
}

function dataUnits(c, e) {
  let n = 0;
  if (e.op === 'WriteRelMem' && e.data) n = Math.max(0, entryBytes(e));
  else if (e.op === 'WriteMem' && e.data) n = runBytes(e.runs, e.data.length);
  else if (e.op === 'AbsSegment' && e.auto && c.plan.autoSegmentWrite) n = runBytes(e.runs, e.auto.length);
  if (n === 0) return 0;
  const diff = readDiffOf(c) && e.step.AddressSpace !== 'LcFilter' && e.step.placeholder?.table !== 'filter';
  return diff ? 2 * n : n;
}
function dataMs(c, e, units) {
  if (!units) return 0;
  const octets = e.op === 'WriteRelMem' ? Math.max(0, entryBytes(e)) : e.op === 'WriteMem' ? runBytes(e.runs, e.data.length) : runBytes(e.runs, e.auto.length);
  let chunk = 12;
  try { chunk = writeChunkOf(c); } catch { }
  const runs = e.op === 'WriteRelMem' && e.planAdj ? [[0, octets]] : e.runs;
  const k = runsCost(runs, octets, chunk);
  return k.telegrams * WRITE_TELEGRAM_MS + units * WRITE_OCTET_MS;
}

function workOf(c) {
  if (c.work) return c.work;
  let total = 0;
  const data = [];
  const unit = [];
  const weight = [];
  for (const e of c.plan.entries) {
    const u = e.skip ? 0 : dataUnits(c, e);
    const d = e.skip ? 0 : dataMs(c, e, u);
    unit[e.index] = u;
    data[e.index] = d;
    const own = e.op === 'Delay' ? Math.max(WRITE_TELEGRAM_MS, e.step.MilliSeconds ?? 0) : e.op === 'Restart' ? RESTART_WORK_MS : WRITE_TELEGRAM_MS;
    weight[e.index] = e.skip ? 0 : own + d;
    total += weight[e.index];
  }
  c.work = { data, unit, weight, total };
  return c.work;
}

function workState(c) {
  const k = workOf(c);
  if (k.total <= 0) return { done: 0, total: 0 };
  const cur = c.current;
  const u = k.unit[cur?.index] ?? 0;
  const inside = cur && !cur.skip && u > 0 ? (Math.min(c.inner, u) / u) * (k.data[cur.index] ?? 0) : 0;
  let done = Math.min(k.total, c.workBase + inside);
  done = Math.max(done, Math.ceil(k.total * WORK_MIN), Math.ceil(c.workRatio * k.total - 1e-9));
  done = Math.min(done, k.total);
  c.workRatio = done / k.total;
  return { done, total: k.total };
}

const NO_BUS_OPS = new Set(['Connect', 'Disconnect', 'Delay', 'SetControlVariable', 'MapError', 'ProgressText', 'DeclarePropDesc', 'ClearCachedObjectTypes', 'Merge']);
export const stepNeedsConnection = (op) => !NO_BUS_OPS.has(op);
function connectionGap(session, c) {
  const conn = session.conn ?? {};
  if (session.canReconnect?.() === true) return null;
  if (!conn.opened && !conn.closed) return 'never';
  if (conn.closed && conn.closedBy !== 'device' && !c.restarted) return 'closed';
  return null;
}

function reportProcedure(c, emit, phase) {
  const entries = c.plan.entries;
  const changed = phase === 'plan' || phase === 'prefer' || phase === 'full' ? entries : entries.filter((e) => (e.skip ?? null) !== (c.shownSkip?.get(e.index) ?? null));
  c.shownSkip = new Map(entries.map((e) => [e.index, e.skip ?? null]));
  if (!changed.length) return;
  emit({ kind: 'procedure', phase, steps: procedureSteps(changed) });
}

export async function runProcedure(steps, session, options = {}) {
  const { image = null, tables = null, values = {}, secure = false, signal = null, progress = () => {}, expect = {}, wayApdu = null, differential = true, verifyMode = 'auto', authorize = 'auto', beforeConnect = null, m112ControlLength = null, lsmVia = 'auto', sleep = defaultSleep, part = null, readDiff = false, loadedImage = null, prefer = null, toFull = null, tablePolicy = null, standardCheck = false } = options;
  const T = { ...RUN_TIMING, ...(options.timing ?? {}) };
  const propertyTypes = expect.propertyTypes ?? null;
  const sec = expect.secure ? options.secureRun ?? null : null;
  if (expect.secure && !sec) fail('secureUnsupported', { reason: 'notYet' });
  if (sec) steps = withRealSecureSteps(steps, sec, fail, expect.secureLimits ?? null);
  const identity = expect.identityPlaces ? { places: expect.identityPlaces } : null;
  const plan = planProcedure(steps, { image, tables, values, secure, secureConnection: !!sec, part, propertyTypes, identity });
  const planArgs = { image, tables, values, secure, secureConnection: !!sec, part, propertyTypes, identity };
  const planned = plan.entries.map((x) => x.step);
  const expectMask = maskNumber(expect.mask);
  const wait = (ms) => sleep(Math.max(0, Math.round(ms * T.factor)), c.signal);
  const c = {
    session, T, wait, signal, plan, tables, beforeConnect: typeof beforeConnect === 'function' ? beforeConnect : null, assocFormat: null, assocAsked: false, values, m112ControlLength, lsmVia, verifyAuto: verifyMode !== false, memExt: expect.memoryExt === true, part, readDiff: readDiff === true, loadedImage, prefer, toFull: part && !prefer && typeof toFull === 'function' ? toFull : null, standardCheck: standardCheck === true, tableSkip: new Set(tablePolicy?.skipUnchanged ?? []), bridgeGaps: tablePolicy?.bridgeGaps === true, tableDelta: [...(tablePolicy?.delta ?? [])], toFullDone: false, fullRewritten: new Set(), planArgs, preferState: null, work: null, workBase: 0, workRatio: 0, inner: 0, family: null, mask: null, way: null,
    vars: { EnableSegmentWrite: plan.autoSegmentWrite },
    located: new Map(), objCache: newObjectCache(), preLocated: false, extDesc: new Map(), pdtCache: new Map(), propTypes: propertyTypes, propExt: expect.propertyExt === true, errorMap: [], diffObjects: new Set(), saved: new Map(), mcbBefore: new Map(), mcbPre: new Map(), mcbStamp: new Map(), koBase: new Map(), koRewritten: new Set(), koObjects: koDiffObjects(planned, tablePolicy?.delta), stampObjects: stampDiffObjects(planned, !!prefer), baseSame: new Map(), fillObjects: new Set(), written: new Map(), touched: new Set(), preStamp: new Map(), allocMode: new Map(), unchanged: new Set(), unchangedRewritten: new Set(),
    sec, apduRetryPossible: options.apduRetryPossible !== false, deviceApdu: options.deviceApdu ?? null, apduDevice: null, apduAssumed: null, images: [], ignored: [], issues: [...plan.issues], bytes: 0, wrote: false, unloaded: false, lsmSeen: new Map(), completedLsm: new Set(), restarted: false, executed: 0, skipped: 0, current: null,
  };
  const emit = (e) => { try { progress({ ...e, count: plan.entries.length, bytes: { done: c.bytes, total: Math.max(plan.plannedBytes, c.bytes), planned: plan.plannedBytes, known: c.bytesKnown === true || e.kind === 'bytes' }, work: workState(c) }); } catch { } };
  c.handlerOpts = { expect, expectMask, wayApdu, differential, verifyMode, authorize, m112ControlLength, emit };
  reportProcedure(c, emit, 'plan');
  try {
    if (expectMask !== null) familyChecks(c, expectMask, expect);
    if (options.negotiate === true && expectMask !== null) { c.wayApdu = wayApdu; await negotiateApdu(c, expectMask); }
    if (expect.securityCheck === true && !sec && !plan.entries.every((x) => x.skip)) await verifySecurityMode(c);
  } catch (e) {
    if (e instanceof LoadRunError) e.issues = c.issues;
    throw e;
  }

  const result = (extra = {}) => ({
    ...(c.restartPending ? { restartPending: c.restartPending } : {}),
    ...(c.noStamp ? { upToDate: true } : {}),
    ...(c.alreadyCurrent ? { alreadyCurrent: true } : {}),
    ...(c.toFullDone ? { partialToFull: true } : {}),
    ...(c.objFull?.size ? { objectToFull: [...c.objFull] } : {}),
    ok: !extra.aborted, aborted: false, unloaded: c.unloaded, wrote: c.wrote, steps: c.executed, skipped: c.skipped, bytes: c.bytes, mask: c.mask, family: c.family, restarted: c.restarted, linkLost: c.linkLost === true, downloadCounter: c.downloadCounter ?? null, serial: c.serial ?? null, assocFormat: c.assocFormat,
    apdu: { way: normalizeApdu(wayApdu), device: c.apduDevice ?? null, used: session.maxApdu?.() ?? null },
    connected: session.conn.opened && !session.isClosed(), images: c.images, ignored: c.ignored, issues: c.issues, ...extra,
  });

  for (let k = 0; k < plan.entries.length; k++) {
    const entry = plan.entries[k];
    if (signal?.aborted && plan.entries.slice(k).some((x) => !x.skip && !NO_DEVICE_OPS.has(x.op))) return abortResult(c, result);
    c.current = entry;
    c.inner = 0;
    if (entry.skip) {
      c.skipped++;
      emit({ kind: 'step', index: entry.index, op: entry.op, state: 'skipped' });
      continue;
    }
    emit({ kind: 'step', index: entry.index, op: entry.op, state: 'start' });
    if (stepNeedsConnection(entry.op)) {
      const gap = connectionGap(session, c);
      if (gap) {
        c.issues.push({ code: 'implicitConnect', index: entry.index, op: entry.op });
        try { await HANDLERS.Connect(c, { index: entry.index, op: 'Connect', step: { op: 'Connect', origin: { kind: 'inserted' } } }, c.handlerOpts); } catch (raw) {
          const err = withApduUnknown(c, wrapError(raw));
          if (err?.name === 'AbortError') return abortResult(c, result, true);
          Object.assign(err, { stepIndex: entry.index, op: 'Connect', implicit: true, wrote: c.wrote, unloaded: c.unloaded, deviceUnloaded: c.unloaded && deviceIsUnloaded(c), lsmUnloaded: lsmUnloadedOf(c), restarted: c.restarted === true, issues: c.issues });
          throw err;
        }
        reportProcedure(c, emit, c.swapped ? c.swapPhase ?? 'prefer' : 'connect');
        if (c.swapped) { c.swapped = false; k = plan.entries.findIndex((x) => x.op === 'Connect'); continue; }
      }
    }
    if (!c.preLocated && FIRST_WRITE_OPS.has(entry.op)) {
      c.preLocated = true;
      let needing = entry;
      try { await preLocate(c, k, (e) => { needing = e; }); } catch (raw) {
        const err = withApduUnknown(c, wrapError(raw));
        if (err?.name === 'AbortError') return abortResult(c, result, true);
        decorateStepError(err, judgeStepError(needing, err, errorMapBefore(c.plan.entries, needing)));
        err.stepIndex = needing.index;
        err.op = needing.op;
        err.wrote = c.wrote;
        err.unloaded = c.unloaded;
        err.deviceUnloaded = c.unloaded && deviceIsUnloaded(c);
        err.lsmUnloaded = lsmUnloadedOf(c);
        err.restarted = c.restarted === true;
        err.issues = c.issues;
        throw err;
      }
    }
    try {
      if (entry.search && entry.locatedIndex === undefined) { const t = entrySearch(entry); entry.locatedIndex = await locateIndex(c, t.type, t.occurrence, entry.step.PropId); }
      if (c.mcbPre.size) dropStalePre(c, entry);
      await HANDLERS[entry.op](c, entry, { expect, expectMask, wayApdu, differential, verifyMode, authorize, m112ControlLength, emit });
    } catch (raw) {
      const err = withApduUnknown(c, wrapError(raw));
      if (err?.name === 'AbortError') return abortResult(c, result, true);
      const at = err?.judgedAt ?? null;
      const handled = at ? err : handleStepError(c, entry, err);
      if (handled !== true) {
        await cleanupAfterError(c, handled);
        handled.stepIndex = at?.index ?? entry.index;
        handled.op = at?.op ?? entry.op;
        delete handled.judgedAt;
        handled.wrote = c.wrote;
        handled.unloaded = c.unloaded;
        handled.deviceUnloaded = c.unloaded && deviceIsUnloaded(c);
        handled.lsmUnloaded = lsmUnloadedOf(c);
        handled.restarted = c.restarted === true;
        handled.issues = c.issues;
        throw handled;
      }
    }
    if (entry.op === 'Connect') reportProcedure(c, emit, c.swapped ? c.swapPhase ?? 'prefer' : 'connect');
    if (c.swapped) { c.swapped = false; k = Math.max(k, plan.entries.findIndex((x) => x.op === 'Connect')); }
    c.executed++;
    c.workBase += workOf(c).weight[Math.min(entry.index, workOf(c).weight.length - 1)];
    c.inner = 0;
    emit({ kind: 'step', index: entry.index, op: entry.op, state: 'done' });
  }
  return result();
}

function restartLostToSecuredTunnel(c, e, err) {
  if (!c.tunnelSecuring || c.restarted || err?.name === 'AbortError') return false;
  const lost = err instanceof ProgModeError ? ['noReply', 'closed', 'timeout'].includes(err.code) : ['closed', 'timeout', 'status'].includes(err?.code);
  if (!lost) return false;
  c.restartPending = { op: e.op, ...(e.op === 'MasterReset' ? { EraseCode: e.step.EraseCode, ChannelNumber: e.step.ChannelNumber ?? 0 } : {}) };
  c.linkLost = true;
  return true;
}

function handleStepError(c, entry, err, errorMap = c.errorMap) {
  const j = judgeStepError(entry, err, errorMap);
  if (j.by === 'onError') { c.ignored.push({ index: entry.index, op: entry.op, code: err.code, by: 'onError' }); return true; }
  if (j.by === 'mapError') { c.ignored.push({ index: entry.index, op: entry.op, code: err.code, by: 'mapError', mapped: j.mapped }); return true; }
  return decorateStepError(err, j);
}
function judgeStepError(entry, err, errorMap) {
  const cause = CAUSE[err.code];
  const rule = (cause ? (entry.step.onError ?? []).find((r) => r.cause === cause) : null) ?? null;
  if (rule?.ignore) return { by: 'onError', rule, mapped: null };
  const original = etsErrorOf(entry, err);
  if (original !== null && errorMap.length) {
    const mapped = mapEtsError(errorMap, LEGACY_LC_CODE[entry.op] ?? 0, original);
    if (mapped !== original) return { by: isErrorCode(mapped) ? null : 'mapError', rule, mapped };
  }
  return { by: null, rule, mapped: null };
}
function decorateStepError(err, j) {
  if (j.rule) {
    if (j.rule.message !== undefined && j.rule.message !== null) err.params = { ...err.params, message: j.rule.message };
    if (j.rule.messageRef !== undefined) err.params = { ...err.params, messageRef: j.rule.messageRef };
  }
  if (j.mapped !== null) err.params = { ...err.params, mappedError: j.mapped };
  return err;
}
function applyMapError(errorMap, s) {
  const filter = s.LdCtrlFilter ?? 0;
  const out = errorMap.filter((m) => !(m.filter === filter && m.original === s.OriginalError));
  if (s.MappedError !== s.OriginalError) out.push({ filter, original: s.OriginalError, mapped: s.MappedError });
  return out;
}
function errorMapBefore(entries, entry) {
  let map = [];
  for (const e of entries) {
    if (e === entry) break;
    if (!e.skip && e.op === 'MapError') map = applyMapError(map, e.step);
  }
  return map;
}

const isErrorCode = (code) => (code & 0x80000000) !== 0;
const LEGACY_LC_CODE = Object.freeze({ WriteProp: 5 });
function etsErrorOf(entry, err) {
  if (err.code === 'resourceNotFound') {
    if (err.params?.occurrence !== undefined) return ETS_ERROR.notAvailable;
    return /^(Compare|LoadImage)(Prop|Mem|RelMem)$/.test(entry.op) ? ETS_ERROR.readProtected : ETS_ERROR.writeProtected;
  }
  if (err.code === 'verifyMismatch' || err.code === 'compareMismatch') return ETS_ERROR.verifyFailed;
  return null;
}
function mappedError(errorMap, lcCode, original) {
  const hit = errorMap.find((m) => (m.filter === 0 || m.filter === lcCode) && m.original === original);
  return hit ? hit.mapped : original;
}
function mapEtsError(errorMap, lcCode, original) {
  const mapped = mappedError(errorMap, lcCode, original);
  if (mapped !== original) return mapped;
  if (original === ETS_ERROR.writeProtected && (lcCode === 5 || lcCode === 6)) {
    const m = mappedError(errorMap, lcCode, ETS_ERROR.readProtected);
    if (!isErrorCode(m)) return m;
  } else if (original === ETS_ERROR.notAvailable && lcCode === 5) {
    const m = mappedError(errorMap, lcCode, ETS_ERROR.writeProtected);
    if (!isErrorCode(m)) return m;
  }
  return original;
}

async function unloadTouched(c) {
  c.signal = null;
  const cleanup = { unloaded: [], failed: [] };
  if (c.unloaded && c.way && !c.session.isClosed()) {
    for (const lsm of c.touched) {
      try { await lsmEvent(c, lsm, rec(EV.unload), [LSM.unloaded]); cleanup.unloaded.push(lsm); } catch { cleanup.failed.push(lsm); }
    }
  } else if (c.unloaded && c.way) cleanup.failed.push(...c.touched);
  return cleanup;
}

async function abortResult(c, result, midStep = false) {
  const cleanup = await unloadTouched(c);
  return result({ aborted: true, ok: false, cleanup, midStep });
}

const NO_CLEANUP_CODES = new Set(['noReply', 'connectionClosed', 'busError', 'targetInUse']);
const RETURN_LENGTH_EXCEEDS_APDU = 0xf4;

async function cleanupAfterError(c, err) {
  if (!c.unloaded || !c.way || c.restarted || c.touched.size === 0) return;
  if (NO_CLEANUP_CODES.has(err.code)) return;
  if (err.code === 'lsmTimeout' && !(await lsmLeftTransition(c, err))) return;
  if (err.code === 'refused' && (err.cause?.returnCode ?? c.session.lastRefusal?.()?.returnCode) === RETURN_LENGTH_EXCEEDS_APDU
    && c.apduRetryPossible && etsFallbackApdu(c.session.maxApdu(), { secure: !!c.sec }) !== null) return;
  if (c.session.isClosed()) return;
  err.cleanup = await unloadTouched(c);
}

async function lsmLeftTransition(c, err) {
  const lsm = err.params?.lsm;
  if (lsm === undefined || c.session.isClosed()) return false;
  try {
    const state = await readState(c, lsm);
    return state !== LSM.unloading && state !== LSM.completing;
  } catch { return false; }
}

const usableApdu = (c) => (c.sec ? Math.max(APDU_STD, c.session.maxApdu() - SECURE_APDU_OVERHEAD) : c.session.maxApdu());

function familyChecks(c, mask, expect) {
  const family = FAMILY_OF.get(mask);
  if (!family) fail('unsupportedMask', { mask: hex(mask) });
  c.mask = mask;
  c.family = family;
  c.way = family === 'bcu1' || family === 'coupler1' ? null : family === 'm112' && (c.lsmVia === 'memory' || (c.lsmVia !== 'property' && !PROPERTY_LSM.has(mask))) ? 'memory' : 'property';
  for (const e of c.plan.entries) {
    if (e.skip) continue;
    const s = e.step;
    if (e.secureStep) {
      if (c.way !== 'property') fail('unsupportedStep', { index: e.index, op: s.op, reason: 'secure', family });
      if (LSM_OPS.has(s.op)) e.lsmExt = { type: SECURITY_OBJECT_TYPE, instance: 1 };
      continue;
    }
    if (family === 'bcu1' && c.propExt && (s.op === 'WriteProp' || s.op === 'LoadImageProp') && (s.target?.objectType ?? s.object?.type) === IP_OBJECT_TYPE) { e.locate = true; continue; }
    if ((family === 'bcu1' || family === 'coupler1') && (LSM_OPS.has(s.op) || /Prop$|RelMem$/.test(s.op))) fail('unsupportedStep', { index: e.index, op: s.op, reason: 'family', family });
    if (FUNCTION_OPS.has(s.op) && c.propExt && s.object?.type !== undefined) e.ext = { type: s.object.type, instance: (s.object.occurrence ?? 0) + 1 };
    if (s.op !== 'DeclarePropDesc' && (s.target?.objectType !== undefined || s.object?.type !== undefined)) {
      const type = s.target?.objectType ?? s.object?.type;
      const occurrence = s.target?.occurrence ?? s.object?.occurrence ?? 0;
      const viaExt = c.propExt && c.way === 'property' && !NO_PROPERTIES.has(mask);
      if (viaExt && LSM_OPS.has(s.op) && s.target?.objectType !== undefined) e.lsmExt = { type, instance: occurrence + 1 };
      else if (viaExt && EXT_PROP_OPS.has(s.op) && !CLASSIC_PIDS.has(s.PropId)) e.locate = true;
      else if (indexOfType(family, type, occurrence) === undefined) {
        const needsIndex = LSM_OPS.has(s.op) || RELMEM_OPS.has(s.op) || (LOCATE_OPS.has(s.op) && CLASSIC_PIDS.has(s.PropId));
        if (NO_PROPERTIES.has(mask) || (LSM_OPS.has(s.op) && c.way !== 'property') || !(needsIndex || LOCATE_OPS.has(s.op))) fail('unsupportedStep', { index: e.index, op: s.op, reason: 'objectType', type, occurrence });
        if (needsIndex) e.search = true;
        else e.locate = true;
      }
    }
  }
  return expect;
}
export function maskAccepted(found, expected, compatible = []) {
  return expected === null || expected === undefined || found === expected || (compatible ?? []).includes(found);
}

export function stepsUnsupported(steps, mask, expect = {}) {
  const m = maskNumber(mask);
  try {
    const plan = planProcedure(steps, { image: null, tables: null, values: {}, part: null });
    if (m !== null) familyChecks({ plan, lsmVia: 'auto', propExt: expect.propertyExt === true }, m, expect);
    return null;
  } catch (e) {
    if (e instanceof LoadRunError) return e;
    throw e;
  }
}
function indexOf(c, e) {
  if (e.search) {
    if (e.locatedIndex === undefined) throw new Error('Objekt ohne festen Index: erst suchen (Hauptschleife)');
    return e.locatedIndex;
  }
  if (e.locate) throw new Error('Objekt ohne festen Index: locateTarget verwenden');
  const s = e.step;
  const t = s.target ?? s.object;
  if (!t) return 0;
  if (t.lsm !== undefined) return t.lsm;
  if (t.index !== undefined) return t.index;
  return indexOfType(c.family, t.objectType ?? t.type, t.occurrence ?? 0);
}

export function stepObjectIndex(mask, s) {
  const t = s?.target ?? s?.object;
  if (!t) return null;
  if (t.lsm !== undefined) return t.lsm;
  if (t.index !== undefined) return t.index;
  return indexOfType(FAMILY_OF.get(mask), t.objectType ?? t.type, t.occurrence ?? 0) ?? null;
}

function fillKeys(c, e) {
  const keys = new Set([objectKey(e.step)]);
  let index;
  if (e.lsmExt) index = indexOfType(c.family, e.lsmExt.type, e.lsmExt.instance - 1);
  else if (!e.search || e.locatedIndex !== undefined) index = indexOf(c, e);
  if (index !== undefined) keys.add(String(index));
  return keys;
}
const lsmKey = (c, e) => (e.lsmExt ? `x${e.lsmExt.type}.${e.lsmExt.instance}` : indexOf(c, e));
function lsmExtOf(key) {
  const m = typeof key === 'string' ? /^x(\d+)\.(\d+)$/.exec(key) : null;
  return m ? { type: Number(m[1]), instance: Number(m[2]) } : null;
}
async function readState(c, lsm) {
  const ext = lsmExtOf(lsm);
  if (ext) {
    const r = await c.session.readPropExt(ext.type, ext.instance, PID.lsm);
    if (!r?.data?.length) fail('resourceNotFound', { objectType: ext.type, instance: ext.instance, pid: PID.lsm });
    c.lsmSeen.set(lsm, r.data[0]);
    return r.data[0];
  }
  if (c.way === 'memory') {
    const b = await c.session.readMem(M112_STATUS + lsm - 1, 1);
    if (!b) fail('resourceNotFound', { object: lsm, address: M112_STATUS + lsm - 1 });
    c.lsmSeen.set(lsm, b[0]);
    return b[0];
  }
  const b = await c.session.readProp(PID.lsm, lsm);
  if (!b?.length) fail('resourceNotFound', { object: lsm, pid: PID.lsm });
  c.lsmSeen.set(lsm, b[0]);
  return b[0];
}

const STALE_CANDIDATES = Object.freeze({ [EV.unload]: [LSM.loaded, LSM.loading], [EV.load]: [LSM.unloaded, LSM.loaded], [EV.completed]: [LSM.loading] });

function deviceIsUnloaded(c) {
  return c.touched.size > 0 && [...c.touched].every((l) => c.lsmSeen.get(l) === LSM.unloaded);
}

function lsmUnloadedOf(c) {
  return [...c.touched].map((l) => [l, c.lsmSeen.get(l) === LSM.unloaded]);
}

async function lsmEvent(c, lsm, record, wanted) {
  const before = c.lsmSeen.get(lsm);
  const isOld = (state) => (before !== undefined ? state === before : (STALE_CANDIDATES[record[0]] ?? []).includes(state));
  let state;
  if (c.way === 'memory') {
    const len = c.m112ControlLength ?? (c.family === 'm112' ? M112_CONTROL_LENGTH : 12);
    const body = record[0] === EV.alc ? [record[1], 0, ...record.subarray(2)] : [];
    const ctl = Uint8Array.from({ length: len }, (_, i) => (i === 0 ? ((lsm & 15) << 4) | record[0] : body[i - 1] ?? 0));
    await c.session.writeMem(M112_CONTROL, ctl);
    await c.wait(c.T.lsmReadDelayMs);
    state = await readState(c, lsm);
  } else if (lsmExtOf(lsm)) {
    const ext = lsmExtOf(lsm);
    const r = await c.session.functionPropertyExt(ext.type, ext.instance, PID.lsm, record);
    if (r.returnCode !== 0 || !r.data?.length) fail('resourceNotFound', { objectType: ext.type, instance: ext.instance, pid: PID.lsm, returnCode: r.returnCode });
    state = r.data[0];
    c.lsmSeen.set(lsm, state);
  } else {
    const r = await c.session.writeProp(PID.lsm, record, { object: lsm });
    if (!r?.length) fail('resourceNotFound', { object: lsm, pid: PID.lsm });
    state = r[0];
    c.lsmSeen.set(lsm, state);
  }
  const sent = Date.now();
  const deadline = sent + c.T.lsmTimeoutMs * c.T.factor;
  const staleEnd = sent + c.T.lsmStaleMs * c.T.factor;
  const staleFast = sent + c.T.lsmStaleFastUntilMs * c.T.factor;
  for (;;) {
    if (state === LSM.error) fail('lsmError', { lsm, event: record[0], state });
    if (wanted.includes(state)) return state;
    const now = Date.now();
    if (state === LSM.unloading || state === LSM.completing) {
      if (now >= deadline) fail('lsmTimeout', { lsm, event: record[0], state });
      await c.wait(c.T.pollMs);
    } else if (isOld(state)) {
      if (now >= staleEnd) fail('lsmUnexpected', { lsm, event: record[0], state, wanted, stale: true });
      await c.wait(now < staleFast ? c.T.lsmStaleFastMs : c.T.pollMs);
    } else fail('lsmUnexpected', { lsm, event: record[0], state, wanted });
    state = await readState(c, lsm);
  }
}

function splitSpace(address, length, space, wide = false) {
  const end = address + length;
  if (wide) {
    if (end > MEMORY_EXT_END || address < 0) fail('addressRange', { address, size: length });
    return [{ space: 'mem', address, from: 0, to: length }];
  }
  if (end > USER_END || address < 0) fail('addressRange', { address, size: length });
  if (space === 'user') return [{ space: 'user', address, from: 0, to: length }];
  if (end <= MEMORY_END) return [{ space: 'mem', address, from: 0, to: length }];
  if (address >= MEMORY_END) return [{ space: 'user', address, from: 0, to: length }];
  const cut = MEMORY_END - address;
  return [{ space: 'mem', address, from: 0, to: cut }, { space: 'user', address: MEMORY_END, from: cut, to: length }];
}

async function writeData(c, entry, address, data, opts) {
  const runs = entry.runs ?? [[0, data.length]];
  if (readDiffOf(c) && !opts.noDiff && opts.space !== 'filter') return writeDiff(c, entry, address, data, runs, opts);
  const total = runBytes(runs, data.length);
  let before = 0;
  for (const [from, to] of runs) {
    await writeBytes(c, entry, address + from, data.subarray(from, to), { ...opts, total, before, credit: before });
    before += to - from;
    c.inner = before;
  }
}

async function writeDiff(c, entry, address, data, runs, opts) {
  const router = opts.space === 'router';
  const chunk = Math.max(1, router ? c.session.limits().write.router : c.session.limits().read.mem);
  const total = runBytes(runs, data.length);
  let before = 0;
  for (const [from, to] of runs) {
    for (let at = from; at < to; at += chunk) {
      const n = Math.min(chunk, to - at);
      let cur = null;
      try { cur = router ? await readSlave(c, address + at, n) : await readBytes(c, address + at, n); } catch (err) { if (!(err instanceof LoadRunError && err.code === 'refused')) throw err; }
      c.inner = 2 * before + n;
      opts.emit({ kind: 'read', index: entry.index, op: entry.op, address: address + at, size: n });
      let first = 0;
      let last = n - 1;
      if (cur) {
        first = -1;
        for (let i = 0; i < n; i++) if (cur[i] !== data[at + i]) { if (first < 0) first = i; last = i; }
        if (first < 0) { before += n; c.inner = 2 * before; opts.emit({ kind: 'read', index: entry.index, op: entry.op, address: address + at, size: n, same: true }); continue; }
      }
      await writeBytes(c, entry, address + at + first, data.subarray(at + first, at + last + 1), { ...opts, verify: cur ? true : opts.verify, total, before, credit: 2 * before + n });
      before += n;
      c.inner = 2 * before;
    }
  }
}

async function writeBytes(c, entry, address, data, { verify, space, emit, total = data.length, before = 0, credit = before }) {
  c.wrote = true;
  let done = 0;
  const start = c.bytes;
  if (space === 'filter' || space === 'router') {
    await ensureVerifyMode(c);
    await c.session.writeRange({ space, address, data, verify, signal: c.signal, onProgress: (x) => { c.bytes = start + x.done; c.inner = credit + x.done; emit({ kind: 'bytes', index: entry.index, op: entry.op, address, done: before + x.done, total, written: start + x.done }); } });
    c.bytes = start + data.length;
    return;
  }
  const wide = c.memExt === true;
  const parts = splitSpace(address, data.length, space, wide);
  if (parts.some((p) => !(p.space === 'mem' && wide))) await ensureVerifyMode(c);
  for (const p of parts) {
    const sp = p.space === 'mem' && wide ? 'memx' : p.space;
    const run = () => c.session.writeRange({
      space: sp, address: p.address, data: data.subarray(p.from, p.to), verify, signal: c.signal,
      onProgress: (x) => { c.bytes = start + done + x.done; c.inner = credit + done + x.done; emit({ kind: 'bytes', index: entry.index, op: entry.op, address: p.address, done: before + done + x.done, total, written: start + done + x.done }); },
    });
    try { await run(); } catch (err) {
      if (!shortMemoryRetry(c, sp, err)) throw err;
      c.memShort = true;
      c.session.limitMemoryServices(MEMORY_SERVICE_LIMIT);
      c.issues.push({ code: 'memoryServicesShort', index: entry.index, address: p.address, cause: err.code });
      await ensureVerifyMode(c);
      await run();
    }
    done += p.to - p.from;
  }
  c.bytes = start + data.length;
}

function shortMemoryRetry(c, space, err) {
  if ((space !== 'mem' && space !== 'user') || c.memShort || c.signal?.aborted) return false;
  if (!(err instanceof ProgModeError) || (err.code !== 'noReply' && err.code !== 'closed')) return false;
  if (c.session.limits().write[space] <= (space === 'user' ? MEMORY_SERVICE_LIMIT - 1 : MEMORY_SERVICE_LIMIT)) return false;
  return !c.session.isClosed() || c.session.canReconnect?.() === true;
}

async function ensureVerifyMode(c) {
  if (c.verifyAuto === false || c.vars?.EnableMemoryAutoVerify === false || c.verifyRefused || !VERIFY_MODE.has(c.mask) || c.session.verifyMode?.()) return;
  try { await c.session.setVerifyMode(true); } catch (err) {
    if (!(err instanceof ProgModeError && (err.code === 'unsupported' || err.code === 'refused'))) throw err;
    c.verifyRefused = true;
  }
}

async function readBytes(c, address, size, space = null) {
  const out = new Uint8Array(size);
  const lim = c.session.limits();
  const wide = c.memExt === true;
  for (const p of splitSpace(address, size, space, wide)) {
    const step = p.space === 'mem' ? (wide ? lim.read.memx : lim.read.mem) : lim.write.user;
    for (let at = p.from; at < p.to; at += step) {
      if (c.signal?.aborted) throw Object.assign(new Error("Abgebrochen"), { name: "AbortError" });
      const n = Math.min(step, p.to - at);
      const a = p.address + (at - p.from);
      const b = p.space === 'mem' ? await (wide ? c.session.readMemExt(a, n) : c.session.readMem(a, n)) : await c.session.readUserMem(a, n);
      if (!b) fail('refused', { address: a, size: n, reason: 'read' });
      out.set(b, at);
    }
  }
  return out;
}

async function readBase(c, object) {
  const b = await c.session.readProp(PID.base, object);
  if (!b || b.length < 2) return 0;
  return b.reduce((n, x) => n * 256 + x, 0);
}

async function readMcbStep(c, s, object) {
  const r = await readPropInParts(c, PID.mcb, object, s.StartElement ?? 1, s.Count ?? 1, MCB_ELEMENT);
  if (!r?.data?.length) return null;
  try { return mcbFromProperty(r.data); } catch { return null; }
}

const MCB_ELEMENT = 8;
const fitElements = (c, each) => (each > 0 ? Math.max(1, Math.floor((usableApdu(c) - 5) / each)) : PROP_MAX_COUNT);
export async function readPropInParts(c, pid, object, start, count, each = 0) {
  if (count <= PROP_MAX_COUNT && (each <= 0 || count <= fitElements(c, each))) return c.session.readPropRange(pid, object, start, count);
  const per = Math.min(PROP_MAX_COUNT, fitElements(c, each));
  const parts = [];
  let n = 0;
  for (let from = 0; from < count; from += per) {
    const r = await c.session.readPropRange(pid, object, start + from, Math.min(per, count - from));
    if (!r?.data?.length) return null;
    parts.push(...r.data);
    n += r.count;
  }
  return { count: n, data: Uint8Array.from(parts) };
}

async function readMcb(c, object) {
  const head = await c.session.readPropRange(PID.mcb, object, 0, 1);
  if (!head || head.data.length < 2) return null;
  const n = (head.data[0] << 8) | head.data[1];
  const bytes = [];
  for (let i = 1; i <= n; i++) {
    const r = await c.session.readPropRange(PID.mcb, object, i, 1);
    if (!r) return null;
    bytes.push(...r.data);
  }
  try { return mcbFromProperty(bytes); } catch { return null; }
}

export async function readMcbCount(c, object, count) {
  const perRequest = Math.min(PROP_MAX_COUNT, fitElements(c, MCB_ELEMENT));
  const entries = [];
  for (let from = 1; from <= count; from += perRequest) {
    const r = await c.session.readPropRange(PID.mcb, object, from, Math.min(perRequest, count - from + 1));
    if (!r?.data?.length) return null;
    try { entries.push(...mcbFromProperty(r.data)); } catch { return null; }
  }
  return entries;
}

function partialMcbCount(c, object) {
  const li = c.loadedImage;
  const sum = li?.checkSums?.find((x) => x.obj === object)?.entries?.length;
  if (sum > 0) return sum;
  return li?.blocks?.some((b) => b.obj === object) ? 1 : 0;
}

const verifyOf = (c, s) => s.Verify === true || (s.op === 'WriteMem' && c.vars.EnableVerifyOnWriteDirect === true);

const COMPARE_CACHE_SIZE = 3;
function cachedCompareValue(c, key) { return key ? c.compareCache?.find((x) => x.key === key)?.bytes ?? null : null; }
function rememberCompareValue(c, key, bytes) {
  if (!key) return;
  const list = (c.compareCache ??= []).filter((x) => x.key !== key);
  if (list.length >= COMPARE_CACHE_SIZE) list.shift();
  list.push({ key, bytes });
  c.compareCache = list;
}

async function compareWith(c, entry, read, trimToRead = false, key = null) {
  const s = entry.step;
  const deadline = Date.now() + (s.TimeOut ?? 0) * c.T.factor;
  let first = true;
  for (;;) {
    const cached = first && s.AllowCachedValue === true ? cachedCompareValue(c, key) : null;
    first = false;
    const cur = cached ?? await read();
    if (!cached) rememberCompareValue(c, key, cur);
    let expected = entry.expected ?? new Uint8Array(0);
    let mask = entry.mask;
    if (trimToRead && expected.length > cur.length) {
      expected = expected.subarray(0, cur.length);
      if (mask && mask.length > cur.length) mask = mask.subarray(0, cur.length);
    }
    if (matches(s, cur, expected, mask)) return;
    if (Date.now() >= deadline) fail('compareMismatch', { index: entry.index, expected: hexOf(expected), found: hexOf(cur) });
    await c.wait(s.RetryInterval || 100);
  }
}

const NO_DEVICE_OPS = new Set(['Disconnect', 'SetControlVariable', 'MapError', 'DeclarePropDesc']);
const deviceUsedAfter = (c, e) => c.plan.entries.some((x) => x.index > (e?.index ?? Infinity) && !x.skip && !NO_DEVICE_OPS.has(x.op));

const ASSOC_PID = 23;
const ASSOC_PDT_FORMAT = Object.freeze({ 0x12: 0, 0x14: 1 });
const ASSOC_OBJECT = () => indexOfType('systemB', 2) ?? 2;
const writesAssoc = (entries) => entries.some((e) => !e.skip && e.step.placeholder?.table === 'association');
async function assocDescOf(c) {
  if (c.assocDesc !== undefined) return c.assocDesc;
  let desc = null;
  try { desc = await c.session.propDescription(ASSOC_PID, ASSOC_OBJECT()); } catch (err) {
    if (c.session.isClosed() || !(err instanceof ProgModeError) || err.code !== 'noReply') throw err;
  }
  c.assocDesc = desc;
  return desc;
}
function judgeAssocFormat(desc, tables) {
  const object = ASSOC_OBJECT();
  if (!desc) return { problem: { code: 'assocFormatUnknown', params: { object, pid: ASSOC_PID } } };
  const format = ASSOC_PDT_FORMAT[desc.pdt];
  if (format === undefined) return { problem: { code: 'assocFormatUnsupported', params: { object, pid: ASSOC_PID, pdt: desc.pdt } } };
  const alt = tables?.associationFormats?.[format];
  if (!alt) return { problem: { code: 'assocFormatRange', params: { format } } };
  return { format, alt };
}
async function chooseAssocFormat(c) {
  if (c.assocAsked) return;
  c.assocAsked = true;
  const j = judgeAssocFormat(await assocDescOf(c), c.tables);
  if (j.problem) {
    if (writesAssoc(c.plan.entries)) fail(j.problem.code, j.problem.params);
    c.issues.push({ code: j.problem.code, ...j.problem.params });
    return;
  }
  const { format, alt } = j;
  c.assocFormat = format;
  for (const e of c.plan.entries) {
    const ph = e.step.placeholder;
    if (e.skip || ph?.table !== 'association') continue;
    if (e.op === 'RelSegment' && ph.kind === 'tableSize') e.size = alt.size;
    else if (e.op === 'WriteRelMem' && ph.kind === 'tableData') {
      const data = alt.bytes.subarray(e.step.Offset ?? 0);
      c.plan.plannedBytes += data.length - e.data.length;
      e.data = data;
      c.work = null;
    }
  }
}

async function verifySecurityMode(c) {
  const ask = (build, type, test = () => true) => c.session.askUnnumbered(build, (m) => m.type === type && test(m));
  const readProp = (pid) => ask((ia) => individualFrame(ia, APCI.propertyRead, [0, pid, 0x10, 1]), 'property', (m) => m.object === 0 && m.pid === pid);
  await ask((ia) => individualFrame(ia, APCI.deviceDescriptorRead), 'deviceDescriptor');
  await readProp(PID.routeTable);
  await readProp(PID.serial);
  await ask((ia) => individualFrame(ia, APCI.deviceDescriptorRead), 'deviceDescriptor');
  await readProp(PID.routeTable);
  const r = await ask((ia) => functionPropertyExtStateRead(ia, SECURITY_OBJECT_TYPE, 1, PID_SECURITY_MODE, [0, 0]), 'functionExt', (m) => m.objectType === SECURITY_OBJECT_TYPE && m.pid === PID_SECURITY_MODE);
  if (r === null) fail('noReply', { what: 'securityMode' });
  const on = r.m.returnCode === 0 ? r.m.data.length >= 2 && r.m.data[1] !== 0 : r.m.returnCode === 0xfc;
  c.securityMode = on ? 'on' : 'off';
  if (on) fail('secureUnsupported', { reason: 'device' });
}

const LOCATE_OPS = new Set(['WriteProp', 'ReadWriteProp', 'CompareProp', 'LoadImageProp', 'InvokeFunctionProp', 'ReadFunctionProp']);
const EXT_PROP_OPS = new Set(['WriteProp', 'ReadWriteProp', 'CompareProp', 'LoadImageProp']);
const RELMEM_OPS = new Set(['WriteRelMem', 'CompareRelMem', 'LoadImageRelMem']);
const FIRST_WRITE_OPS = new Set([...LSM_OPS, 'WriteProp', 'WriteMem', 'WriteRelMem', 'InvokeFunctionProp', 'ClearLCFilterTable', 'Restart', 'MasterReset']);
const CLASSIC_PIDS = new Set([7, 27]);
const PDT_ELEMENT_SIZE = [0, 1, 1, 2, 2, 2, 3, 3, 4, 4, 4, 8, 10, 3, 5, 8];
const elementSizeOfPdt = (pdt, write = false) => (pdt === 0 ? (write ? 10 : 1) : pdt >= 1 && pdt <= 15 ? PDT_ELEMENT_SIZE[pdt] : pdt >= 17 && pdt <= 36 ? pdt - 16 : pdt === 48 || pdt === 52 ? 2 : pdt === 49 ? 6 : [50, 51, 53, 54].includes(pdt) ? 1 : 0);
async function searchIndex(session, cache, { type, occurrence = 0, start = 0, ioList = false, rememberNoReply = true }) {
  if (ioList) {
    const at = await ioListIndexOf(session, cache, type, occurrence);
    if (at !== null) return at;
    if (cache.ioList?.length) return null;
  }
  let n = 0;
  let empty = 0;
  for (let i = start; i < 256; i++) {
    if (!cache.types.has(i)) {
      let b;
      try { b = await session.readProp(1, i); } catch (err) {
        if (rememberNoReply && err instanceof ProgModeError && err.code === 'noReply') cache.types.set(i, NO_REPLY);
        throw err;
      }
      cache.types.set(i, b && b.length >= 2 ? (b[0] << 8) | b[1] : null);
    }
    const t = cache.types.get(i);
    if (t === NO_REPLY) throw new ProgModeError('noReply', `PID_OBJECT_TYPE an Objekt ${i}: schon einmal ohne Antwort`);
    if (t === null) {
      if (i === 0) { if (type === 0 && n++ === occurrence) return 0; continue; }
      if (++empty >= STOP_AFTER_EMPTY) return null;
      continue;
    }
    empty = 0;
    if (t === type && n++ === occurrence) return i;
  }
  return null;
}
const searchStart = (family, type) => (family === 'm112' && type === IP_OBJECT_TYPE ? FIRST_APP_OBJECT : 0);
const ioListOf = (c) => (c.propExt && c.family !== 'bcu1') || c.family === 'coupler2';
async function locateIndex(c, type, occurrence, pid) {
  const key = `i${type}.${occurrence}`;
  if (c.located.has(key)) return c.located.get(key);
  const at = await searchIndex(c.session, c.objCache, { type, occurrence, start: searchStart(c.family, type), ioList: ioListOf(c) });
  if (at === null) fail('resourceNotFound', { objectType: type, occurrence, pid });
  c.located.set(key, at);
  return at;
}
const entrySearch = (e) => { const t = e.step.object ?? e.step.target; return { type: t.type ?? t.objectType, occurrence: t.occurrence ?? 0 }; };
async function preLocate(c, from, onEntry) {
  const known = new Set(c.objCache.types.keys());
  const entries = c.plan.entries;
  let cleared = false;
  try {
    for (let i = from; i < entries.length; i++) {
      const e = entries[i];
      if (e.skip) continue;
      if (e.op === 'ClearCachedObjectTypes') { cleared = true; continue; }
      if (!(e.search || (e.locate && !c.propExt))) continue;
      const { type, occurrence } = entrySearch(e);
      if (cleared && !PRE_LOAD_TYPES.has(type)) continue;
      if (judgeStepError(e, new LoadRunError('resourceNotFound', { objectType: type, occurrence, pid: e.step.PropId }), errorMapBefore(entries, e)).by) continue;
      onEntry(e);
      await locateIndex(c, type, occurrence, e.step.PropId);
    }
  } finally {
    for (const [i, t] of [...c.objCache.types]) if (t === null && !known.has(i)) c.objCache.types.delete(i);
  }
}
async function locateTarget(c, e) {
  const { type, occurrence } = entrySearch(e);
  const key = `${type}.${occurrence}`;
  if (c.located.has(key)) return c.located.get(key);
  const found = c.propExt && c.family === 'bcu1' ? { index: await locateIndex(c, type, occurrence, e.step.PropId), ext: { type, instance: occurrence + 1 } }
    : c.propExt ? { ext: { type, instance: occurrence + 1 } } : { index: await locateIndex(c, type, occurrence, e.step.PropId) };
  c.located.set(key, found);
  return found;
}
const KNOWN_EXT_PDT = new Map([['11/51', 4], ['11/53', 4], ['11/55', 2], ['11/64', 22], ['11/66', 9], ['11/67', 2], ['11/76', 2], ['11/91', 32], ['11/92', 32], ['11/93', 32], ['11/95', 4], ['11/96', 54], ['11/97', 18], ['6/52', 17], ['6/53', 17], ['6/54', 17], ['6/55', 17], ['6/57', 17]]);
async function extDescription(c, ext, pid) {
  const key = `${ext.type}/${pid}`;
  const known = c.propTypes ? staticPdt(c.propTypes, { object: { type: ext.type }, PropId: pid }) : KNOWN_EXT_PDT.get(`${ext.type}/${pid}`);
  if (known !== undefined && !c.extDesc.has(key)) c.extDesc.set(key, { pdt: known });
  if (!c.extDesc.has(key)) {
    const d = await c.session.propDescriptionExt(ext.type, ext.instance, pid);
    if (!d) fail('resourceNotFound', { objectType: ext.type, instance: ext.instance, pid });
    c.extDesc.set(key, d);
  }
  return c.extDesc.get(key);
}
async function runtimeElementSize(c, e, write) {
  const s = e.step;
  if (s.StartElement === 0) return null;
  if (!c.propTypes) return e.prop?.elem || e.loadLoc?.elem || null;
  if (e.prop?.pdt !== undefined) return elementSizeOfPdt(e.prop.pdt, write) || null;
  let pdt;
  if (e.locate) {
    const loc = await locateTarget(c, e);
    pdt = loc.ext ? (await extDescription(c, loc.ext, s.PropId)).pdt : await indexPdt(c, loc.index, s.PropId);
  } else pdt = await indexPdt(c, indexOf(c, e), s.PropId);
  return elementSizeOfPdt(pdt, write) || null;
}
async function indexPdt(c, index, pid) {
  const key = `${index}/${pid}`;
  if (!c.pdtCache.has(key)) {
    const d = await c.session.propDescription(pid, index);
    if (!d) fail('resourceNotFound', { object: index, pid });
    c.pdtCache.set(key, d.pdt);
  }
  return c.pdtCache.get(key);
}

function recomputeProperty(c, e, elem) {
  const pr = e.prop;
  if (!pr || pr.raw === undefined) return { ...e, writeMask: null };
  const s = e.step;
  const loc = propertyLocation(s, elem);
  const inl = pr.raw ? inlineForSize(pr.raw, loc.size) : null;
  const seg = pr.own ? null : findPropertySegment(c.propImage ?? c.plan.propSegs ?? [], loc);
  const r = propertyData({ inline: inl, loc, segment: seg });
  if (!r) return null;
  if (e.op === 'CompareProp') {
    const step = pr.stepMask && inl && pr.stepMask.length > inl.length ? pr.stepMask.subarray(0, inl.length) : pr.stepMask ?? null;
    const mask = !inl && r.mask ? andMask(r.mask, step) : step;
    if (zeroCompareMask(mask, r.data.length)) return null;
    return { ...e, expected: r.data, mask };
  }
  if (!inl && r.mask && r.n > 0 && !r.mask.some((b) => b !== 0)) return null;
  return { ...e, data: r.data, writeMask: inl ? null : r.mask };
}

const runtimeImage = (c) => (c.propImage ??= [...(c.plan.propSegs ?? [])]);
function mergeIntoImage(c, L, start, bytes) {
  const img = runtimeImage(c);
  const seg = findPropertySegment(img, { object: L.object, pid: L.pid, start });
  const merged = mergeLoadedProperty(seg, { object: L.object, pid: L.pid, start, bytes });
  if (seg) img.splice(img.indexOf(seg), 1, merged);
  else img.push(merged);
}
function imageValueAt(c, L) {
  const seg = findPropertySegment(runtimeImage(c), L);
  if (!seg) return null;
  const off = L.start - seg.start;
  return Uint8Array.from(seg.bytes.subarray(off, off + L.size));
}

function runtimeProperty(c, e) {
  const p = e.propImage;
  if (!p || !c.propImage) return e.deferred ? null : e;
  const s = e.step;
  const seg = findPropertySegment(c.propImage, p.loc);
  if (seg === p.plan) return e.deferred ? null : e;
  const r = propertyData({ inline: p.inline, loc: p.loc, segment: seg });
  if (!r) return e.deferred ? null : e;
  if (e.op === 'CompareProp') {
    const mask = !p.inline && r.mask ? andMask(r.mask, p.stepMask ?? null) : e.mask;
    if (zeroCompareMask(mask, r.data.length)) return null;
    return { ...e, expected: r.data, mask };
  }
  if (!p.inline && r.mask && r.n > 0 && !r.mask.some((b) => b !== 0)) return null;
  if (p.inline) return { ...e, data: r.data };
  const { data, count } = imageElements(r.data, p.each, p.guessed, s);
  return { ...e, data, count };
}

async function loadImagePropAll(c, e) {
  const s = e.step;
  const key = `${objectKey(s)}:${s.PropId}`;
  if (e.locate) {
    const loc = await locateTarget(c, e);
    const count = s.Count ?? 1;
    const start = s.StartElement ?? 1;
    const data = loc.ext && loc.index === undefined ? (await c.session.readPropExt(loc.ext.type, loc.ext.instance, s.PropId, { count, start }))?.data
      : count === 1 && start === 1 ? await c.session.readProp(s.PropId, loc.index) : (await readPropInParts(c, s.PropId, loc.index, start, count))?.data;
    if (!data?.length) fail('resourceNotFound', { objectType: s.object?.type, pid: s.PropId });
    const bytes = Uint8Array.from(data);
    c.saved.set(key, bytes);
    c.images.push({ object: key, pid: s.PropId, bytes });
    return;
  }
  const object = indexOf(c, e);
  if (s.PropId === PID.mcb) {
    const mcb = await readMcbStep(c, s, object);
    const w = c.written.get(object);
    if (w && c.unchanged.has(object) && !c.unchangedRewritten.has(object)) {
      const expected = crc16Mcb(w.data);
      if (!(mcb && mcb.length === 1 && mcb[0].size === w.data.length && mcb[0].crc === expected)) {
        c.unchangedRewritten.add(object);
        c.issues.push({ code: 'unchangedRewrite', index: e.index, object, expected, found: mcb ? mcb.map((x) => x.crc) : null });
        await rewriteObject(c, object, { whole: true });
        return loadImagePropAll(c, e);
      }
    }
    if (!mcb) { c.issues.push({ code: 'noMcb', index: e.index, object }); return; }
    const rec1 = { object, pid: s.PropId, mcb, bytes: Uint8Array.from(mcb.flatMap((x) => [...u32(x.size), x.ctl, x.access, ...u16(x.crc)])) };
    const wider = w && mcb.length === 1 && mcb[0].size > Math.max(c.allocSize?.get(object) ?? 0, w.data.length);
    if (w) {
      try {
        c.issues.push({ code: 'loadCheck', index: e.index, object, mcb: mcb.map((x) => `${x.size.toString(16).toUpperCase()}:${x.crc.toString(16).toUpperCase().padStart(4, '0')}`).join(','),
          data: w.data.length, alloc: c.allocSize?.get(object) ?? null, check: w.offset === 0 && !wider && !c.partialOnly?.has(object) && !c.fillUnknown?.has(object) ? 'yes' : 'no',
          reason: w.offset !== 0 ? 'offset' : wider ? 'mcbWider' : c.partialOnly?.has(object) ? 'partialOnly' : c.fillUnknown?.has(object) ? 'fillUnknown' : null });
      } catch { }
    }
    if (w && w.offset === 0 && !wider && !c.partialOnly?.has(object) && !c.fillUnknown?.has(object)) {
      rec1.crcExpected = crc16Mcb(w.data);
      rec1.crcOk = mcb.length === 1 && mcb[0].size === w.data.length && mcb[0].crc === rec1.crcExpected;
      if (!rec1.crcOk && mcb.length > 1) rec1.crcOk = true;
      const exactMcb = mcb.length === 1 && mcb[0].size === w.data.length && (mcb[0].ctl & 1) === 0;
      if (!rec1.crcOk && c.unchangedRewritten.has(object) && exactMcb) {
        c.issues.push({ code: 'crcMismatch', index: e.index, object, expected: rec1.crcExpected, found: mcb[0].crc });
        c.unloaded = true;
        fail('crcMismatch', { object, expected: rec1.crcExpected, found: mcb[0].crc });
      }
      if (!rec1.crcOk && c.diffObjects.has(object) && c.koObjects.has(object) && !c.koRewritten.has(object)) {
        c.issues.push({ code: 'openknxKoRewrite', index: e.index, object, expected: rec1.crcExpected, found: mcb[0]?.crc ?? null });
        await rewriteKoTable(c, object);
        return loadImagePropAll(c, e);
      }
      const exactFull = (c.toFullDone || c.objFull?.has(object) === true) && mcb.length === 1 && mcb[0].size === w.data.length && (mcb[0].ctl & 1) === 0;
      if (!rec1.crcOk && exactFull && !c.fullRewritten.has(object)) {
        c.fullRewritten.add(object);
        c.issues.push({ code: c.toFullDone ? 'partialToFullRewrite' : 'objectToFullRewrite', index: e.index, object, expected: rec1.crcExpected, found: mcb[0].crc });
        await rewriteObject(c, object, { whole: true });
        return loadImagePropAll(c, e);
      }
      if (!rec1.crcOk) c.issues.push({ code: 'crcMismatch', index: e.index, object, expected: rec1.crcExpected, found: mcb[0]?.crc ?? null });
      if (!rec1.crcOk && exactFull) { c.unloaded = true; fail('crcMismatch', { object, expected: rec1.crcExpected, found: mcb[0].crc }); }
      const checkable = !c.koRewritten.has(object) || exactMcb;
      if (!rec1.crcOk && c.diffObjects.has(object) && checkable) { c.unloaded = true; fail('crcMismatch', { object, expected: rec1.crcExpected, found: mcb[0]?.crc ?? null }); }
    }
    c.images.push(rec1);
    c.saved.set(key, rec1.bytes);
    return;
  }
  const count = s.Count ?? 1;
  const start = s.StartElement ?? 1;
  const data = count === 1 && start === 1 ? await c.session.readProp(s.PropId, object) : (await readPropInParts(c, s.PropId, object, start, count))?.data;
  if (!data?.length) fail('resourceNotFound', { object, pid: s.PropId });
  const bytes = Uint8Array.from(data);
  c.saved.set(key, bytes);
  c.images.push({ object, pid: s.PropId, bytes });
  if (s.PropId === PID.base && c.way === 'property') {
    try {
      if (c.part) {
        const n = partialMcbCount(c, object);
        const pre = c.mcbPre.get(object);
        const entries = n > 0 ? (pre && pre.start === 1 && pre.entries.length >= n ? pre.entries.slice(0, n) : await readMcbCount(c, object, n)) : null;
        if (entries) c.mcbBefore.set(object, { entries, state: LSM.loaded });
      } else {
        const state = await readState(c, object);
        const entries = state === LSM.loaded ? await readMcb(c, object) : null;
        if (entries) c.mcbBefore.set(object, { entries, state });
      }
    } catch (err) { if (c.session.isClosed()) throw err; }
  }
}

async function writePropExt(c, e, ext) {
  const s = e.step;
  const pdt = s.StartElement === 0 ? undefined : e.prop?.pdt ?? (await extDescription(c, ext, s.PropId)).pdt;
  const size = pdt === undefined ? 0 : elementSizeOfPdt(pdt, true);
  const planned = e.count ?? s.Count ?? 1;
  const trimmed = size && e.data.length > planned * size ? e.data.subarray(0, planned * size) : e.data;
  const w = propertyWriteData(trimmed, e.writeMask ?? null, size || null);
  if (w.mode === 'none') { c.issues.push({ code: 'writePropNoImage', index: e.index, object: objectKey(s), pid: s.PropId }); return; }
  const start0 = s.StartElement ?? 1;
  let data = w.data;
  if (w.mode === 'rmw') data = mergeWithDevice(data, w.mask, await readForMerge((start, count) => c.session.readPropExt(ext.type, ext.instance, s.PropId, { count, start }).then((r) => r?.data ?? null), start0, w.count));
  c.wrote = true;
  const total = w.count ?? planned;
  const each = total > 0 ? size || Math.floor(data.length / total) || data.length : 0;
  const perRequest = Math.max(1, Math.min(255, Math.floor((usableApdu(c) - 9) / Math.max(1, each))));
  for (let from = 0; from < total; from += perRequest) {
    const n = Math.min(perRequest, total - from);
    const part = total > perRequest ? data.subarray(from * each, (from + n) * each) : data;
    const r = await c.session.writePropExt(ext.type, ext.instance, s.PropId, part, { count: n, start: start0 + from, confirmed: s.Verify === true });
    if (s.Verify === true && !r.count) fail('resourceNotFound', { objectType: ext.type, instance: ext.instance, pid: s.PropId, returnCode: r.returnCode });
  }
}

function mismatchOctets(s, expected, found) {
  if (s.origin?.secret || s.origin?.kind === 'secure' || s.proxyTable) return { expected: `${expected.length} Oktette`, found: `${found?.length ?? 0} Oktette` };
  return { expected: hexOf(expected), found: hexOf(found) };
}

export async function readForMerge(read, start, count, per = Infinity) {
  const range = async (from, n) => {
    if (n <= per) return read(from, n);
    const parts = [];
    for (let i = 0; i < n; i += per) {
      const d = await read(from + i, Math.min(per, n - i));
      if (!d?.length) return null;
      parts.push(...d);
    }
    return Uint8Array.from(parts);
  };
  const all = await range(start, count);
  if (all?.length) return all;
  if (count <= 1) return null;
  const head = await read(0, 1);
  const n = head && head.length >= 2 ? (head[0] << 8) | head[1] : 0;
  if (n >= start && 1 + n < start + count) return range(start, n - start + 1);
  return null;
}
function mergeWithDevice(data, mask, read) {
  const out = new Uint8Array(data.length);
  if (read) out.set(Uint8Array.from(read).subarray(0, data.length));
  for (let i = 0; i < out.length; i++) out[i] = (out[i] & ~mask[i] & 0xff) | (data[i] & mask[i]);
  return out;
}

const APDU_READ_TRIES = 3;
const PID_MAX_APDU_LENGTH = 56;
async function negotiateApdu(c, found) {
  if (c.family === 'router') c.session.limitMemoryServices(MEMORY_SERVICE_LIMIT);
  c.apduAssumed = null;
  if (c.wayApdu === null || c.wayApdu === undefined || !HAS_APDU.has(found)) return;
  let device = normalizeApdu(c.deviceApdu?.get?.());
  if (device === null) {
    device = await readDeviceApdu(c.session, found);
    for (let n = 1; c.sec && device === null && n < APDU_READ_TRIES; n++) device = await readDeviceApdu(c.session, found);
    if (device !== null) c.deviceApdu?.set?.(device);
  }
  const way = normalizeApdu(c.wayApdu);
  c.apduDevice = device;
  if (device !== null && way !== null) c.session.setMaxApdu(Math.min(device, way));
  if (device === null && way !== null && way > APDU_STD) c.apduAssumed = { way, apdu: c.session.maxApdu() };
}

export function apduUnknownError(c, need, detail = null) {
  if (!c.apduAssumed) return null;
  const params = { pid: PID_MAX_APDU_LENGTH, apdu: c.apduAssumed.apdu, way: c.apduAssumed.way, ...(Number.isInteger(need) ? { need } : {}), ...(detail ? { detail } : {}) };
  c.issues.push({ code: 'apduUnknown', ...params });
  return new LoadRunError('apduUnknown', params);
}
function withApduUnknown(c, err) {
  if (err?.code !== 'blockTooLong' || !(err instanceof LoadRunError)) return err;
  const e = apduUnknownError(c, err.cause?.need ?? null, err.params?.detail ?? null);
  if (!e) return err;
  e.cause = err.cause;
  return e;
}

async function afterConnect(c, o) {
  const { session } = c;
  c.wayApdu = o.wayApdu;
  const found = c.sec ? await secureConnect(c, { fail, negotiate: (mask) => negotiateApdu(c, mask), apduUnknown: (need) => apduUnknownError(c, need) }) : await session.deviceDescriptor();
  if (found === null || found === undefined) fail('noReply', { what: 'deviceDescriptor' });
  if (o.expectMask !== null && !maskAccepted(found, o.expectMask, o.expect.maskCompatible)) fail('maskMismatch', { expected: hex(o.expectMask), found: hex(found) });
  if (c.family === null || c.mask !== found) familyChecks(c, found, o.expect);
  const props = !NO_PROPERTIES.has(found);
  c.wayApdu = o.wayApdu;
  const apduWay = () => negotiateApdu(c, found);
  const checkManufacturer = async () => {
    if (!(props && o.expect.manufacturer !== undefined && o.expect.manufacturer !== null) || o.expect.manufacturerCheck === false) return;
    const b = await session.readProp(PID.manufacturer, 0);
    const raw = b && b.length >= 2 ? (b[0] << 8) | b[1] : null;
    const got = raw === null ? null : MANUFACTURER_MAP.get(raw) ?? raw;
    if (got !== null && got !== o.expect.manufacturer && !(o.expect.manufacturerCompatible ?? []).includes(got)) fail('manufacturerMismatch', { expected: hex(o.expect.manufacturer), found: hex(got) });
  };
  const memoryChecks = async () => {
    for (const x of o.expect.memoryReads ?? []) {
      const b = await session.readMem(x.address, x.length);
      if (x.name !== 'DeviceManufacturerId' || !b || b.length < x.length || !Number.isInteger(o.expect.manufacturer)) continue;
      const got = b.reduce((n, v) => n * 256 + v, 0);
      const mod = 256 ** x.length;
      const same = (m) => m % mod === got;
      if (!same(o.expect.manufacturer) && !(o.expect.manufacturerCompatible ?? []).some(same)) fail('manufacturerMismatch', { expected: hex(o.expect.manufacturer), found: hex(got) });
    }
  };
  const readSerial = async () => {
    const mem = SERIAL_MEMORY.get(found);
    if (!props && mem === undefined) return;
    const b = mem !== undefined ? await session.readMem(mem, 6) : await session.readProp(PID.serial, 0);
    if (b && b.length >= 6) c.serial = hexOf(Uint8Array.from(b).subarray(0, 6));
  };
  const patchManufacturer = async () => {
    const pm = o.expect.patchManufacturer;
    if (!pm) return;
    let b = null;
    if (pm.space === 'SystemProperty' && Number.isInteger(pm.objectRef) && Number.isInteger(pm.propertyId)) b = await session.readProp(pm.propertyId, pm.objectRef);
    else if (pm.space === 'Property' && Number.isInteger(pm.objectRef) && Number.isInteger(pm.propertyId)) {
      const at = await locateTarget(c, { step: { object: { type: pm.objectRef }, PropId: pm.propertyId } });
      b = at.ext ? (await session.readPropExt(at.ext.type, at.ext.instance, pm.propertyId))?.data ?? null : await session.readProp(pm.propertyId, at.index);
    } else if (pm.space === 'StandardMemory' && Number.isInteger(pm.start)) b = await session.readMem(pm.start, pm.length);
    if (!b || b.length !== 5) return;
    const dev = (b[0] << 8) | b[1];
    const man = o.expect.manufacturer;
    const ok = dev === man || (o.expect.manufacturerCompatible ?? []).includes(dev)
      || (pm.original !== 0 && pm.original !== man && (dev === pm.original || (pm.originalCompatible ?? []).includes(dev)));
    if (!ok) fail('incompatibleTargetDevice', { expected: hex(man), found: hex(dev) });
    c.patchedId = Uint8Array.of(b[0], b[1]);
  };
  const checkHardwareType = async (always) => {
    const expected = o.expect.hardwareType !== undefined && o.expect.hardwareType !== null;
    if (!props || !(expected || always)) return;
    const b = await session.readProp(PID.hardwareType, 0);
    const want = expected ? bytesOf(o.expect.hardwareType, 6) : null;
    if (want && b && !sameBytes(Uint8Array.from(b), want)) fail('hardwareTypeMismatch', { expected: hexOf(want), found: hexOf(b) });
  };
  const readOptional = async (pid) => {
    try { await session.readProp(pid, 0); } catch (err) {
      if (session.isClosed() || !(err instanceof ProgModeError && err.code === 'noReply')) throw err;
    }
  };
  const authorize = async () => {
    if (o.authorize !== false && !NO_AUTHORIZE.has(found) && !(c.family === 'router' && o.expect.authorizeLevels === 0)) {
      let level = null;
      try { level = await session.authorize(AUTH_FREE); } catch (err) {
        if (!(err instanceof ProgModeError && err.code === 'noReply' && !session.isClosed())) throw err;
      }
      if (level !== null && level > MAX_AUTH_LEVEL) fail('authorizeDenied', { level });
    }
  };
  if (found === 0x0700 || found === 0x0701) {
    if (found === 0x0701) await readOptional(PID.routeTable);
    await authorize();
    await readSerial();
    await preferCheck(c);
    await patchManufacturer();
  } else if (c.family === 'router') {
    await apduWay();
    await authorize();
    if (o.expect.serialInProject !== false) await readSerial();
    await checkManufacturer();
    await patchManufacturer();
    if (!c.propExt) {
      try {
        const at = await searchIndex(session, c.objCache, { type: ROUTER_OBJECT_TYPE, occurrence: 0, ioList: false, rememberNoReply: false });
        if (at !== null) await session.readProp(PID.routingApdu, at);
      } catch (err) { if (session.isClosed() || !(err instanceof ProgModeError && err.code === 'noReply')) throw err; }
    }
  } else if (ETS_READ_ORDER.has(found)) {
    await apduWay();
    await authorize();
    if (c.family === 'systemB' && c.tables?.associationFormats) await chooseAssocFormat(c);
    await readSerial();
    if (c.family === 'coupler2') {
      try {
        const at = await searchIndex(session, c.objCache, { type: ROUTER_OBJECT_TYPE, occurrence: 1, ioList: true, rememberNoReply: false });
        if (at !== null) await session.readProp(PID.routingApdu, at);
      } catch (err) { if (session.isClosed() || !(err instanceof ProgModeError && err.code === 'noReply')) throw err; }
    }
    if (c.family === 'systemB') await preferCheck(c);
    await checkManufacturer();
    await patchManufacturer();
    if (c.family === 'systemB') await readOptional(PID.version);
    await checkHardwareType(true);
    if (c.family === 'systemB') await readOptional(PID.orderInfo);
    if (c.family === 'm112') await preferCheck(c);
    if (c.family === 'systemB' || c.family === 'm112') await preferStamp(c);
    if (c.family === 'systemB') await partialImageStamp(c);
    if (c.family === 'systemB') await switchPartialToFull(c);
  } else {
    await memoryChecks();
    await checkManufacturer();
    await patchManufacturer();
    await checkHardwareType(false);
    await readSerial();
    await authorize();
    if (c.family === 'systemB' && c.tables?.associationFormats) await chooseAssocFormat(c);
    await apduWay();
  }
  if (!c.wrote && session.hasConflict?.() === true) fail('addressConflict', { mask: hex(found) });
}

const HANDLERS = {
  async Connect(c, e, o) {
    const { session } = c;
    if (!session.conn.opened || session.isClosed()) { await c.beforeConnect?.(); if (c.sec) await secureGap(c.sec); await session.open(); }
    c.filterOpen = false;
    if (!c.wrote) session.resetConflict?.();
    try { await afterConnect(c, o); } catch (err) {
      if (!(err instanceof ProgModeError && err.code === 'closed') || c.wrote || c.sec || c.reconnected === true || !session.isClosed()) throw err;
      c.reconnected = true;
      await c.beforeConnect?.();
      await session.open();
      session.resetConflict?.();
      await afterConnect(c, o);
    }
    applyMaskedRuns(c.plan, session.maxApdu?.() ?? 15, (session.limits?.().write.mem ?? 12) + 3, c.bridgeGaps);
    preferApply(c);
    c.work = null;
    if (!c.waysPlanned && !c.wrote && !c.unloaded) {
      c.waysPlanned = true;
      if (c.part && c.current === e && standardNoStamp(c)) { } else if (c.part) {
        objectsToFull(c, o);
        const ways = planLoadWays(c, o);
        if (c.current === e) await alreadyCurrent(c, e, o, ways);
        if (c.current === e) standardSettle(c, ways);
      }
    }
    c.bytesKnown = true;
  },
  async Disconnect(c) {
    if (c.restartPending) { await c.session.conn.close().catch(() => {}); return; }
    if (c.session.conn.opened && !c.session.isClosed()) {
      if (c.family === 'coupler2' && c.wrote && !c.restarted) {
        try {
          const b = await c.session.readProp(PID.downloadCounter, 0);
          if (b?.length >= 2) c.downloadCounter = (b[0] << 8) | b[1];
        } catch (err) { if (c.session.isClosed()) throw err; }
      }
      await c.session.conn.close();
    }
  },

  async Unload(c, e) { c.unloaded = true; c.completedLsm.delete(lsmKey(c, e)); c.wrote = true; const lsm = lsmKey(c, e); c.touched.add(lsm); await lsmEvent(c, lsm, rec(EV.unload), [LSM.unloaded]); },
  async Load(c, e) { c.unloaded = true; c.completedLsm.delete(lsmKey(c, e)); c.wrote = true; const lsm = lsmKey(c, e); c.touched.add(lsm); await lsmEvent(c, lsm, rec(EV.load), [LSM.loading]); },
  async LoadCompleted(c, e) {
    c.wrote = true;
    const lsm = lsmKey(c, e);
    await lsmEvent(c, lsm, rec(EV.completed), [LSM.loaded]);
    c.completedLsm.add(lsm);
    const planned = c.plan.entries.filter((x) => x.op === 'Load' && !x.skip).map((x) => (x.search && x.locatedIndex === undefined && !x.lsmExt ? null : lsmKey(c, x)));
    if (planned.length > 0 && planned.every((x) => x !== null && c.completedLsm.has(x))) c.unloaded = false;
  },
  async AbsSegment(c, e, o) {
    const s = e.step;
    const lsm = lsmKey(c, e);
    c.wrote = true;
    const a = s.Address;
    const len = s.Size;
    if (s.writeOnly !== true) await lsmEvent(c, lsm, rec(EV.alc, s.SegType === 1 ? 0x01 : 0x00, ...u16(a), ...u16(len), s.Access ?? 0, s.MemType ?? 0, s.SegFlags ?? 0), [LSM.loading]);
    if (e.auto && c.vars.EnableSegmentWrite === true) {
      await writeData(c, e, a, e.auto, { verify: c.vars.EnableMemoryAutoVerify !== false, space: null, emit: o.emit });
    }
  },
  async RelSegment(c, e) {
    const s = e.step;
    const lsm = lsmKey(c, e);
    c.wrote = true;
    await lsmEvent(c, lsm, rec(EV.alc, 0x0b, ...u32(e.size), s.Mode ?? 0, s.Fill ?? 0), [LSM.loading]);
    for (const k of fillKeys(c, e)) { if ((s.Mode ?? 0) === 1) c.fillObjects.add(k); else c.fillObjects.delete(k); }
    (c.allocSize ??= new Map()).set(lsm, e.size);
    c.allocMode.set(lsm, s.Mode ?? 0);
  },
  async TaskSegment(c, e, o) {
    const lsm = lsmKey(c, e);
    c.wrote = true;
    const fromMaster = e.step.origin?.kind === 'master';
    let id = fromMaster ? MASTER_TASK_ID : e.expected;
    const pm = o?.expect?.patchManufacturer;
    if (!fromMaster && c.patchedId && pm && (pm.space === 'SystemProperty' ? e.step.LsmIdx === pm.objectRef : pm.space === 'Property' ? e.step.ObjType === pm.objectRef : false)) {
      id = Uint8Array.of(c.patchedId[0], c.patchedId[1], ...id.subarray(2));
    }
    const pei = fromMaster ? MASTER_TASK_PEI : e.step.origin?.pei === 'bim' ? c.values?.peiType2 ?? 0 : c.values?.peiType ?? 0;
    await lsmEvent(c, lsm, rec(EV.alc, 0x02, ...u16(e.step.Address), pei, ...id), [LSM.loading]);
  },
  async MaxLength(c, e) { c.wrote = true; await lsmEvent(c, lsmKey(c, e), rec(EV.alc, 0x0a, ...u16(e.step.Size ?? 0)), [LSM.loading]); },
  async InvokeFunctionProp(c, e) {
    const s = e.step;
    c.wrote = true;
    const securesTunnelling = s.origin?.what === 'ipSecure' && s.PropId === 94 && String(s.InlineData ?? '').toUpperCase() === '00000401';
    if (securesTunnelling) { c.tunnelSecuring = true; c.session.expectLinkLoss?.(); }
    if (e.ext) {
      const r = await c.session.functionPropertyExt(e.ext.type, e.ext.instance, s.PropId, e.data);
      if (r.returnCode !== 0) fail('functionFailed', { object: e.ext.type, pid: s.PropId, returnCode: r.returnCode });
      return;
    }
    const object = e.locate ? (await locateTarget(c, e)).index : indexOf(c, e);
    const r = await c.session.functionPropertyRaw(object, s.PropId, e.data);
    const returnCode = r.length ? r[0] : null;
    if (returnCode !== 0) fail('functionFailed', { object, pid: s.PropId, returnCode });
  },
  async ReadFunctionProp(c, e) {
    const s = e.step;
    if (e.ext) {
      const r = await c.session.functionPropertyExt(e.ext.type, e.ext.instance, s.PropId, [], { state: true });
      if (r.returnCode !== 0) fail('functionFailed', { object: e.ext.type, pid: s.PropId, returnCode: r.returnCode });
      return;
    }
    const object = e.locate ? (await locateTarget(c, e)).index : indexOf(c, e);
    const r = await c.session.functionProperty(object, s.PropId, 0, [], { state: true });
    if (r.returnCode !== 0) fail('functionFailed', { object, pid: s.PropId, returnCode: r.returnCode });
  },
  async TaskPtr(c, e) { const s = e.step; c.wrote = true; await lsmEvent(c, lsmKey(c, e), rec(EV.alc, 0x03, ...u16(s.InitPtr ?? 0), ...u16(s.SavePtr ?? 0), ...u16(s.SerialPtr ?? 0)), [LSM.loading]); },
  async TaskCtrl1(c, e) { const s = e.step; c.wrote = true; await lsmEvent(c, lsmKey(c, e), rec(EV.alc, 0x04, ...u16(s.Address ?? 0), s.Count ?? 0), [LSM.loading]); },
  async TaskCtrl2(c, e) { const s = e.step; c.wrote = true; await lsmEvent(c, lsmKey(c, e), rec(EV.alc, 0x05, ...u16(s.Callback ?? 0), ...u16(s.Address ?? 0), ...u16(s.Seg0 ?? 0), ...u16(s.Seg1 ?? 0)), [LSM.loading]); },

  async WriteMem(c, e, o) {
    c.unloaded = true;
    const sp = e.step.AddressSpace;
    const viaMemExt = sp === 'LcFilter' && c.memExt === true && c.family === 'router';
    if (sp === 'LcFilter' && !viaMemExt) await openFilter(c);
    await writeData(c, e, e.step.Address, e.data, { verify: verifyOf(c, e.step), space: sp === 'User' ? 'user' : sp === 'LcSlave' ? 'router' : sp === 'LcFilter' && !viaMemExt ? 'filter' : null, emit: o.emit, noDiff: viaMemExt });
  },
  WriteRelMem: writeRelMemCounted,
  async ReadWriteProp(c, e, o) {
    const s = e.step;
    const { session } = c;
    const want = Uint8Array.from(e.data);
    const start = s.StartElement ?? 1;
    const loc = e.locate ? await locateTarget(c, e) : { index: indexOf(c, e) };
    let got = null;
    try {
      got = loc.ext ? (await session.readPropExt(loc.ext.type, loc.ext.instance, s.PropId, { start }))?.data : (await session.readPropRange(s.PropId, loc.index, start, 1))?.data;
    } catch (err) {
      if (!(err instanceof ProgModeError && err.code === 'noReply') || session.isClosed()) throw err;
    }
    if (!got?.length) fail('resourceNotFound', { object: loc.index ?? null, objectType: s.object?.type, pid: s.PropId });
    if (sameBytes(Uint8Array.from(got).subarray(0, want.length), want)) return;
    c.wrote = true;
    if (s.disconnected === true && loc.ext) {
      await session.conn.close();
      let result = null;
      let failure = null;
      try { await c.beforeConnect?.(); result = await session.clWritePropExt(loc.ext.type, loc.ext.instance, s.PropId, want, { count: 1, start }); } catch (err) { failure = err; }
      if (!failure) { try { await c.beforeConnect?.(); } catch (err) { failure = err; } }
      try {
        if (c.sec) await secureGap(c.sec);
        await session.open();
        c.filterOpen = false;
        if (!failure) {
          if (c.sec) await afterConnect(c, o);
          else {
            if ((await session.deviceDescriptor()) === null) fail('noReply', { what: 'deviceDescriptor' });
            await session.readProp(PID.routeTable, 0);
          }
        }
      } catch (err) { failure ??= err; }
      if (failure) throw failure;
      if (result?.returnCode !== undefined && result.returnCode !== 0) fail('rfDisconnectedExt', { objectType: loc.ext.type, pid: s.PropId, returnCode: result.returnCode });
      if (!result?.count) fail('resourceNotFound', { objectType: loc.ext.type, pid: s.PropId, ...(result?.returnCode !== undefined ? { returnCode: result.returnCode } : {}) });
      return;
    }
    if (s.disconnected === true) {
      await session.conn.close();
      let back = null;
      let failure = null;
      try { await c.beforeConnect?.(); back = await session.clWriteProp(s.PropId, want, { object: loc.index, count: 1, start, secured: !!c.sec }); } catch (err) { failure = err; }
      if (!failure) { try { await c.beforeConnect?.(); } catch (err) { failure = err; } }
      try {
        if (c.sec) await secureGap(c.sec);
        await session.open();
        c.filterOpen = false;
        if (!failure) await afterConnect(c, o);
      } catch (err) { failure ??= err; }
      if (failure) throw failure;
      if (!back?.length) fail('resourceNotFound', { object: loc.index, pid: s.PropId });
      if (!sameBytes(Uint8Array.from(back), want)) fail('verifyMismatch', { object: loc.index, pid: s.PropId, ...mismatchOctets(s, want, Uint8Array.from(back)) });
      return;
    }
    const back = loc.ext ? (await session.writePropExt(loc.ext.type, loc.ext.instance, s.PropId, want, { count: 1, start, confirmed: true })).count : await session.writeProp(s.PropId, want, { object: loc.index, count: 1, start });
    if (loc.ext ? !back : !back?.length) fail('resourceNotFound', { object: loc.index ?? null, pid: s.PropId });
    if (!loc.ext && !sameBytes(Uint8Array.from(back), want)) fail('verifyMismatch', { object: loc.index, pid: s.PropId, ...mismatchOctets(s, want, Uint8Array.from(back)) });
  },
  async WriteProp(c, e0) {
    if (e0.secureStep) return writeSecureTable(c, e0, fail);
    const elem = e0.locate && !c.propTypes ? null : await runtimeElementSize(c, e0, true);
    const e = elem ? recomputeProperty(c, e0, elem) : runtimeProperty(c, e0);
    if (!e) { c.issues.push({ code: 'writePropNoImage', index: e0.index, object: objectKey(e0.step), pid: e0.step.PropId }); return; }
    const s = e.step;
    let object;
    if (e.locate) {
      const loc = await locateTarget(c, e);
      if (loc.ext) { await writePropExt(c, e, loc.ext); return; }
      object = loc.index;
    } else object = indexOf(c, e);
    const w = propertyWriteData(e.data, e.writeMask ?? null, elem);
    if (w.mode === 'none') { c.issues.push({ code: 'writePropNoImage', index: e.index, object: objectKey(s), pid: s.PropId }); return; }
    const start0 = s.StartElement ?? 1;
    let data = w.data;
    const total = w.count ?? e.count ?? s.Count ?? 1;
    const each = elem || (total > 0 ? Math.floor(data.length / total) || data.length : 0);
    const perRequest = Math.max(1, Math.min(PROP_MAX_COUNT, Math.floor((usableApdu(c) - 5) / Math.max(1, each))));
    if (w.mode === 'rmw') data = mergeWithDevice(data, w.mask, await readForMerge((start, count) => c.session.readPropRange(s.PropId, object, start, count).then((r) => r?.data ?? null), start0, w.count, perRequest));
    c.wrote = true;
    for (let from = 0; from < total; from += perRequest) {
      const n = Math.min(perRequest, total - from);
      const part = total > perRequest ? data.subarray(from * each, (from + n) * each) : data;
      const back = await c.session.writeProp(s.PropId, part, { object, count: n, start: start0 + from });
      if (!back?.length) fail('resourceNotFound', { object, pid: s.PropId });
      if (s.Verify === true && !sameBytes(Uint8Array.from(back), part)) fail('verifyMismatch', { object, pid: s.PropId, ...mismatchOctets(s, part, back), ...(s.proxyTable ? { ga: s.proxyTable.map((x) => x.ga) } : {}) });
    }
  },

  async CompareProp(c, e0) {
    const elem = c.propTypes && e0.prop?.raw !== undefined ? await runtimeElementSize(c, e0, false) : null;
    const e = elem ? recomputeProperty(c, e0, elem) : runtimeProperty(c, e0);
    if (!e) return;
    const s = e.step;
    let object = null;
    let ext = null;
    if (e.locate) {
      const loc = await locateTarget(c, e);
      ext = loc.ext ?? null;
      object = loc.index;
    } else object = indexOf(c, e);
    const read = async () => {
      if (ext) {
        const x = await c.session.readPropExt(ext.type, ext.instance, s.PropId, { count: s.Count ?? 1, start: s.StartElement ?? 1 });
        if (!x?.data?.length) fail('resourceNotFound', { objectType: ext.type, pid: s.PropId });
        return Uint8Array.from(x.data);
      }
      const r = s.StartElement !== undefined && s.StartElement !== 1 || s.Count !== undefined && s.Count !== 1
        ? (await readPropInParts(c, s.PropId, object, s.StartElement ?? 1, s.Count ?? 1, elem ?? 0))?.data
        : await c.session.readProp(s.PropId, object);
      if (!r?.length) fail('resourceNotFound', { object, pid: s.PropId });
      return Uint8Array.from(r);
    };
    if (e.step.placeholder?.kind === 'savedValue') {
      const cur = await read();
      const saved = c.saved.get(`${objectKey(s)}:${s.PropId}`);
      const same = !!saved && sameBytes(cur, saved);
      if (s.PropId === PID.base && saved && !same && c.objFull?.has(object) === true) noteNow(c, null, { code: 'basePointerMovedFull', object, before: hexOf(saved), after: hexOf(cur) });
      else if (s.PropId === PID.base && saved && !same) fail('basePointerChanged', { object, before: hexOf(saved), after: hexOf(cur) });
      if (s.PropId === PID.base) c.baseSame.set(object, same);
      return;
    }
    await compareWith(c, e, read, true, `prop:${objectKey(s)}:${s.PropId}:${s.StartElement ?? 1}:${s.Count ?? 1}`);
  },
  async LoadImageProp(c, e) {
    const s = e.step;
    const key = `${objectKey(s)}:${s.PropId}`;
    const elem = c.propTypes && e.loadLoc ? await runtimeElementSize(c, e, false) : null;
    const L = elem ? { ...propertyLocation(s, elem), elem } : e.loadLoc;
    const usable = !!L && L.start !== null && L.start !== COUNT_OFFSET;
    const known = usable && L.elem && L.size !== null ? findPropertySegment(runtimeImage(c), L) : null;
    const range = known ? loadImageRange(known, L, L.elem) : null;
    if ((s.Count ?? 1) === 0 && (s.StartElement ?? 1) !== 0) return;
    if (known && !range) { c.saved.set(key, imageValueAt(c, L)); return; }
    if (known && (range.start !== L.start || range.size !== L.size)) {
      const start = 1 + range.start / L.elem;
      const count = Math.ceil(range.size / L.elem);
      const where = e.locate ? await locateTarget(c, e) : { index: indexOf(c, e) };
      const data = where.ext ? (await c.session.readPropExt(where.ext.type, where.ext.instance, s.PropId, { count, start }))?.data : (await readPropInParts(c, s.PropId, where.index, start, count, L.elem))?.data;
      if (!data?.length) fail('resourceNotFound', { objectType: s.object?.type, object: where.index ?? null, pid: s.PropId });
      mergeIntoImage(c, L, range.start, Uint8Array.from(data));
      const value = imageValueAt(c, L);
      c.saved.set(key, value);
      c.images.push({ object: e.locate ? key : where.index, pid: s.PropId, bytes: value });
      return;
    }
    c.saved.delete(key);
    await loadImagePropAll(c, e);
    const got = c.saved.get(key);
    if (got && usable) mergeIntoImage(c, L, L.start, got);
  },
  async CompareMem(c, e) { const s = e.step; await compareWith(c, e, () => readInSpace(c, s.AddressSpace, s.Address, s.Size), true, `mem:${s.AddressSpace ?? 'Standard'}:${s.Address}:${s.Size}`); },
  async LoadImageMem(c, e) {
    const s = e.step;
    const bytes = await readInSpace(c, s.AddressSpace, s.Address, s.Size);
    const space = s.AddressSpace && s.AddressSpace !== 'Standard' ? s.AddressSpace : null;
    c.saved.set(space ? `mem:${space}:${s.Address}` : `mem:${s.Address}`, bytes);
    c.images.push({ space: 'mem', address: s.Address, bytes, ...(space ? { addressSpace: space } : {}) });
  },
  async CompareRelMem(c, e) {
    const s = e.step;
    const base = await readBase(c, indexOf(c, e));
    if (base === 0) fail('baseAddressMissing', { object: indexOf(c, e) });
    await compareWith(c, e, () => readBytes(c, base + (s.Offset ?? 0), s.Size), true, `rel:${indexOf(c, e)}:${s.Offset ?? 0}:${s.Size}`);
  },
  async LoadImageRelMem(c, e) {
    const s = e.step;
    const object = indexOf(c, e);
    const base = await readBase(c, object);
    if (base === 0) fail('baseAddressMissing', { object });
    const bytes = await readBytes(c, base + (s.Offset ?? 0), s.Size);
    c.saved.set(`rel:${object}:${s.Offset ?? 0}`, bytes);
    c.images.push({ space: 'rel', object, offset: s.Offset ?? 0, bytes });
  },

  async Restart(c, e) {
    c.wrote = true;
    try {
      const r = await c.session.restart({ wait: true, next: deviceUsedAfter(c, e) ? 'device' : 'none' });
      if (r?.linkLost === true) { c.restarted = true; c.linkLost = true; c.lsmSeen.clear(); return; }
    } catch (err) {
      if (restartLostToSecuredTunnel(c, e, err)) return;
      if (!(err instanceof ProgModeError) && err?.code === 'closed') { c.restarted = true; c.linkLost = true; return; }
      throw err;
    }
    c.restarted = true;
    c.lsmSeen.clear();
  },
  async MasterReset(c, e) {
    c.wrote = true;
    let r;
    try { r = await c.session.masterReset(e.step.EraseCode, e.step.ChannelNumber ?? 0, { wait: true }); } catch (err) {
      if (restartLostToSecuredTunnel(c, e, err)) return;
      throw err;
    }
    c.restarted = true;
    if (c.session.linkLost?.() === true) c.linkLost = true;
    c.lsmSeen.clear();
    if (r === null) c.issues.push({ code: 'masterResetUnanswered', index: e.index });
    else if (r.errorCode !== 0) fail('masterReset', { error: r.error, errorCode: r.errorCode });
  },
  async Delay(c, e) { await c.wait(e.step.MilliSeconds ?? 0); },
  async SetControlVariable(c, e) {
    c.vars[e.step.Name] = e.step.Value === true;
    if (c.part && e.step.Name === 'EnableVerifyOnWriteDirect' && e.step.Value === false) {
      c.verifyAuto = false;
      if (c.session.verifyMode?.()) {
        try { await c.session.setVerifyMode(false); } catch (err) { if (!(err instanceof ProgModeError && (err.code === 'unsupported' || err.code === 'refused'))) throw err; }
      }
    }
  },
  async MapError(c, e) { c.errorMap = applyMapError(c.errorMap, e.step); },
  async ProgressText(c, e, o) { o.emit({ kind: 'text', index: e.index, op: e.op, textId: e.step.TextId ?? null, messageRef: e.step.MessageRef ?? null }); },
  async ClearLCFilterTable(c, e) {
    c.wrote = true;
    c.unloaded = true;
    if (e.step.UseFunctionProp === true) {
      const occurrence = c.family === 'coupler2' ? 1 : 0;
      const object = await locateIndex(c, ROUTER_OBJECT_TYPE, occurrence, PID.routeTable);
      const r = await c.session.functionProperty(object, PID.routeTable, SRVID_CLEAR_ROUTINGTABLE);
      if (r.returnCode !== 0) fail('clearFilterTable', { object, returnCode: r.returnCode });
      return;
    }
    await clearFilterTestMode(c);
  },
  async DeclarePropDesc() { },
  async ClearCachedObjectTypes(c) { c.located.clear(); c.extDesc.clear(); c.objCache.types.clear(); c.objCache.ioList = null; },
  async Merge() { },
};

async function writeRelMemCounted(c, e, o) {
  const start = c.bytes;
  const prev = e.executedBytes ?? 0;
  await writeRelMemWay(c, e, o);
  e.executedBytes = prev + (c.bytes - start);
  planBytes(c, e, e.executedBytes);
}
async function writeRelMemWay(c, e, o) {
  const s = e.step;
  const object = indexOf(c, e);
  if (!e.data.length) return;
  const base = await readBase(c, object);
  if (base === 0) fail('baseAddressMissing', { object });
  const offset = s.Offset ?? 0;
  const before = c.mcbBefore.get(object);
  const prevBytes = e.executedBytes ?? 0;
  const filled = c.fillObjects.has(String(object)) || c.fillObjects.has(objectKey(s));
  if (e.whole === true) {
    c.fillUnknown?.delete(object);
    planBytes(c, e, prevBytes + e.data.length);
    noteLoadWay(c, e, object, 'full', { reason: 'rewrite', alloc: c.allocSize?.get(object) ?? null });
    c.unloaded = true;
    await writeData(c, e, base + offset, e.data, { verify: verifyOf(c, s), space: null, emit: o.emit });
    c.written.set(object, { offset, data: e.data });
    return;
  }
  if (e.preDiff === true) {
    c.unloaded = true;
    planBytes(c, e, prevBytes + runBytes(e.runs, e.data.length));
    await writeData(c, e, base + offset, e.data, { verify: verifyOf(c, s), space: null, emit: o.emit, noDiff: true });
    c.written.set(object, { offset, data: e.data });
    c.issues.push({ code: 'loadedImageDiff', index: e.index, object, size: e.data.length, written: runBytes(e.runs, e.data.length) });
    noteLoadWay(c, e, object, 'prefer', { written: runBytes(e.runs, e.data.length) });
    if (objectKnownWhole(c, e, filled)) c.diffObjects.add(object);
    return;
  }
  const w = chooseWay(c, e, o, { object, base, filled, offset, before, allocMode: c.allocMode.get(object) });
  for (const n of w.notes) c.issues.push(n);
  if (w.way === 'skip' && w.reason === 'unchanged') {
    planBytes(c, e, prevBytes);
    c.written.set(object, { offset, data: e.data });
    c.unchanged.add(object);
    c.skipped++;
    c.issues.push({ code: 'objectUnchanged', index: e.index, object, size: e.data.length });
    noteLoadWay(c, e, object, 'skip', { reason: 'unchanged' });
    return;
  }
  if (w.way === 'diff') {
    const { known, koTable, stampDiff } = w;
    c.unloaded = true;
    planBytes(c, e, prevBytes + runBytes(known.spans, e.data.length));
    const d = await writeKnownDiff(c, e, base, known.spans, o);
    c.written.set(object, { offset, data: e.data });
    c.issues.push({ code: 'loadedImageDiff', index: e.index, object, size: e.data.length, written: d });
    noteLoadWay(c, e, object, 'diff', { spans: known.spans.length, written: d, exact: known.exact ? 'yes' : 'no', table: koTable ? 'yes' : null, ...(stampDiff ? { stamp: 'yes' } : {}) });
    const size = c.allocSize?.get(object) ?? e.data.length;
    const ref = stampDiff ? c.mcbStamp.get(object) : before;
    if (known.exact && (koTable || (size === e.data.length && ref.entries.length === 1 && ref.entries[0].size === e.data.length))) c.diffObjects.add(object);
    if (!known.exact) (c.partialOnly ??= new Set()).add(object); else c.partialOnly?.delete(object);
    return;
  }
  if (w.way === 'skip') {
    planBytes(c, e, prevBytes);
    c.written.set(object, { offset, data: e.data });
    c.skipped++;
    c.issues.push({ code: 'differential', index: e.index, object, size: e.data.length });
    noteLoadWay(c, e, object, 'skip', { reason: 'crcEqual' });
    return;
  }
  if (w.way === 'params') {
    c.unloaded = true;
    planBytes(c, e, prevBytes + runBytes(w.spans, e.data.length));
    const d = await writeKnownDiff(c, e, base, w.spans, o);
    c.written.set(object, { offset, data: e.data });
    c.issues.push({ code: 'loadedImageParams', index: e.index, object, size: e.data.length, written: d });
    noteLoadWay(c, e, object, 'params', { reason: w.reason, spans: w.spans.length, written: d });
    (c.partialOnly ??= new Set()).add(object);
    return;
  }
  const swapped = c.objFull?.has(object) ? c.objFullEst?.get(object) : null;
  noteLoadWay(c, e, object, 'full', { reason: w.reason, ...(swapped?.estWay ? { fromWay: swapped.estWay } : {}), ...(swapped?.estReason ? { fromReason: swapped.estReason } : {}), alloc: c.allocSize?.get(object) ?? null, ko: s.placeholder?.kind === 'tableData' && (s.placeholder.table === 'groupObject' || c.koObjects.has(object)) ? 'yes' : null });
  c.unloaded = true;
  planBytes(c, e, prevBytes + runBytes(e.runs, e.data.length));
  await writeData(c, e, base + offset, e.writeData ?? e.data, { verify: verifyOf(c, s), space: null, emit: o.emit });
  if (e.objectFull === true && e.whole !== true && !e.deviceData) (c.fillUnknown ??= new Set()).add(object); else c.fillUnknown?.delete(object);
  c.written.set(object, { offset, data: e.deviceData ?? e.data });
}

async function ioListIndexOf(session, cache, type, occurrence) {
  if (!cache.ioList) {
    const list = [];
    try {
      const head = await session.readPropRange(PID.ioList, 0, 0, 1);
      const n = head?.data?.length >= 2 ? (head.data[0] << 8) | head.data[1] : 0;
      const per = Math.min(PROP_MAX_COUNT, Math.max(1, Math.floor((session.maxApdu() - 5) / 2)));
      for (let from = 1; from <= n; from += per) {
        const r = await session.readPropRange(PID.ioList, 0, from, Math.min(per, n - from + 1));
        if (!r?.data?.length) break;
        for (let i = 0; i + 1 < r.data.length; i += 2) list.push((r.data[i] << 8) | r.data[i + 1]);
      }
      if (list.length < n) list.length = 0;
    } catch (err) { if (session.isClosed() || !(err instanceof ProgModeError) || err.code !== 'noReply') throw err; }
    cache.ioList = list;
  }
  let n = 0;
  for (let i = 0; i < cache.ioList.length; i++) if (cache.ioList[i] === type && n++ === occurrence) return i;
  return null;
}

export function findObjectIndex(session, cache, { family = null, type, occurrence = 0, ioList = false }) {
  return searchIndex(session, cache, { type, occurrence, start: searchStart(family, type), ioList });
}
export const newObjectCache = () => ({ types: new Map(), ioList: null });

async function openFilter(c) {
  if (c.filterOpen) return;
  await c.session.filterTableOpen();
  c.filterOpen = true;
}

async function clearFilterTestMode(c) {
  const { session } = c;
  const read1 = async (address) => { const b = await session.readMem(address, 1); if (!b) fail('refused', { address, size: 1, reason: 'read' }); return b[0]; };
  const lkdef = await read1(LC_KDEF);
  if (session.verifyMode?.()) { try { await session.setVerifyMode(false); } catch (err) { if (!(err instanceof ProgModeError && (err.code === 'unsupported' || err.code === 'refused'))) throw err; } }
  const lcMode = await read1(LC_MODE);
  await session.writeMem(LC_MODE, [lcMode & 0xfe]);
  if (!session.verifyMode?.()) await session.readMem(LC_MODE, 1);
  await openFilter(c);
  await session.writeFilterTable(LC_MARKER, [0xff], { verify: true });
  let marker = await restartAndReadMarker(c);
  if (marker !== 0x02 && c.family === 'coupler1') {
    const code = lcConfigAppCode(c.mask);
    if (code) {
      await loadLcConfigApp(c, code);
      marker = await restartAndReadMarker(c);
    }
  }
  if (marker !== 0x02) fail('filterClear', { found: marker, expected: 0x02 });
  await session.writeFilterTable(LC_MARKER, [0x00], { verify: true });
  const now = await read1(LC_KDEF);
  if (now !== lkdef) await session.writeMem(LC_KDEF, [lkdef]);
}

async function restartAndReadMarker(c) {
  const { session } = c;
  await session.restart({ wait: true, next: 'device', keepOpen: true });
  c.restarted = true;
  c.lsmSeen.clear();
  c.filterOpen = false;
  let marker = null;
  for (let attempt = 0; attempt < 5 && marker === null; attempt++) {
    try {
      if (!session.conn.opened || session.isClosed()) await session.open();
      await negotiateApdu(c, c.mask);
      await session.filterTableOpen();
      c.filterOpen = true;
      const b = await session.readFilterTable(LC_MARKER, 1);
      marker = b ? b[0] : -1;
    } catch (err) {
      if (!(err instanceof ProgModeError) || !['noReply', 'closed'].includes(err.code) || attempt === 4) throw err;
      await c.wait(c.T.pollMs);
    }
  }
  return marker;
}

async function readSlave(c, address, size) {
  const out = new Uint8Array(size);
  const step = c.session.limits().write.router;
  for (let at = 0; at < size; at += step) {
    const n = Math.min(step, size - at);
    const b = await c.session.readRouterMemory(address + at, n);
    if (!b) fail('refused', { address: address + at, size: n, reason: 'read' });
    out.set(b, at);
  }
  return out;
}

async function readFilter(c, address, size) {
  await openFilter(c);
  const out = new Uint8Array(size);
  const step = Math.max(1, c.session.limits().write.filter ?? c.session.limits().write.router);
  for (let at = 0; at < size; at += step) {
    const n = Math.min(step, size - at);
    const b = await c.session.readFilterTable(address + at, n);
    if (!b) fail('refused', { address: address + at, size: n, reason: 'read' });
    out.set(b, at);
  }
  return out;
}

async function readInSpace(c, space, address, size) {
  if (space === 'LcSlave') return readSlave(c, address, size);
  if (space === 'LcFilter') return readFilter(c, address, size);
  return readBytes(c, address, size, space === 'User' ? 'user' : null);
}

async function loadLcConfigApp(c, code) {
  const { session } = c;
  c.wrote = true;
  if (c.part) return loadLcConfigAppPart(c, code);
  const lcMode = await session.readMem(LC_APP_LCMODE, 1);
  if (!lcMode) fail('refused', { address: LC_APP_LCMODE, size: 1, reason: 'read' });
  const parts = [...LC_APP_MARKS, ...lcConfigAppScratch(c.mask), { address: LC_APP_CODE_ADDRESS, data: code }];
  for (const space of ['mem', 'router']) {
    for (const p of parts) await session.writeRange({ space, address: p.address, data: p.data, verify: true, signal: null });
  }
  await session.writeRange({ space: 'mem', address: LC_MODE, data: Uint8Array.of(lcMode[0] & 0xfe), verify: true, signal: null });
  await c.wait(5000);
  await session.writeMem(LC_MODE, [lcMode[0] & 0xfe]);
  await openFilter(c);
  await session.writeFilterTable(LC_MARKER, [0xff], { verify: true });
}

async function loadLcConfigAppPart(c, code) {
  const { session } = c;
  const write = (space, address, data) => session.writeRange({ space, address, data, verify: true, signal: null });
  const [scratch10d, scratch116, scratch11a, scratch11d] = lcConfigAppScratch(c.mask);
  for (const p of [...LC_APP_MARKS, scratch10d, scratch116]) for (const space of ['mem', 'router']) await write(space, p.address, p.data);
  for (const space of ['mem', 'router']) {
    const cur = space === 'mem' ? await session.readMem(LC_APP_LCMODE, 1) : await readSlave(c, LC_APP_LCMODE, 1);
    if (!cur) fail('refused', { address: LC_APP_LCMODE, size: 1, reason: 'read' });
    await write(space, LC_APP_LCMODE, Uint8Array.of(space === 'mem' ? cur[0] & 0xfe : 0x00));
    await write(space, scratch11a.address, scratch11a.data);
    await write(space, scratch11d.address, scratch11d.data);
  }
  for (const space of ['mem', 'router']) await write(space, LC_APP_CODE_ADDRESS, code);
  const mode = await session.readMem(LC_APP_LCMODE, 1);
  if (!mode) fail('refused', { address: LC_APP_LCMODE, size: 1, reason: 'read' });
  await write('mem', LC_APP_LCMODE, Uint8Array.of(mode[0] & 0xfe));
  await c.wait(5000);
  await openFilter(c);
  await session.writeFilterTable(LC_MARKER, [0xff], { verify: true });
  return null;
}

async function preferCheck(c) {
  if (!c.prefer) return;
  const report = {};
  const back = await c.prefer.check(c.session, report);
  if (Number.isInteger(report.appLsmState)) c.lsmSeen.set(3, report.appLsmState);
  c.preferState = { ok: !back, checked: !back, reason: back?.reason ?? null, mcb: null, ap2Unloaded: report.ap2Unloaded === true };
  if (back) { c.issues.push({ code: 'preferPartialSkipped', reason: back.reason }); return; }
  if (c.prefer.steps?.length) {
    const part = c.prefer.part ?? c.planArgs.part;
    const alt = planProcedure(c.sec ? withRealSecureSteps(c.prefer.steps, c.sec, fail) : c.prefer.steps, { ...c.planArgs, part, staticImage: false });
    c.part = part;
    Object.assign(c.plan, alt);
    c.vars.EnableSegmentWrite = alt.autoSegmentWrite;
    c.work = null;
    c.swapped = true;
    c.preferSwapped = true;
    c.issues.push({ code: 'preferPartialProcedure' });
  }
}
async function partialImageStamp(c) {
  if (!c.part) return;
  for (const e of c.plan.entries) {
    const s = e.step;
    if (e.skip || e.op !== 'LoadImageProp' || s.PropId !== PID.mcb || e.locate || e.search) continue;
    const t = s.object ?? s.target;
    if (t?.index === undefined && t?.lsm === undefined) continue;
    const object = indexOf(c, e);
    if (c.mcbPre.has(object)) continue;
    if ((object === 1 || object === 2) && !c.tableSkip.has(object) && !c.tableDelta.includes(object)) continue;
    try {
      const mcb = await readMcbStep(c, s, object);
      if (mcb) c.mcbPre.set(object, { entries: mcb, start: s.StartElement ?? 1 });
      if (mcb && !c.unloaded && !c.wrote && !c.preStamp.has(object) && (s.StartElement ?? 1) === 1) c.preStamp.set(object, { entries: mcb });
      const table = c.plan.entries.some((x) => !x.skip && x.op === 'WriteRelMem' && x.step.placeholder?.kind === 'tableData' && (x.step.object?.index ?? x.step.ObjIdx) === object);
      const allowed = (object !== 1 && object !== 2) || c.tableSkip.has(object);
      if (mcb && table && allowed && !c.unloaded && !c.wrote && !c.koBase.has(object) && !c.koObjects.has(object) && (s.StartElement ?? 1) === 1) await readBaseBefore(c, object);
      if (mcb && (c.koObjects.has(object) || c.stampObjects.has(object)) && (s.StartElement ?? 1) === 1) {
        c.mcbStamp.set(object, { entries: mcb, state: LSM.loaded });
        await readBaseBefore(c, object);
      }
    } catch (err) { if (c.session.isClosed() || !(err instanceof ProgModeError && err.code === 'noReply')) throw err; }
  }
}
function chooseWay(c, e, o, at) {
  const s = e.step;
  const { object, base, filled, offset, before, allocMode } = at;
  const notes = [];
  if (unchangedObject(c, e, o, object, base, filled, offset, allocMode)) return { way: 'skip', reason: 'unchanged', notes };
  const why1 = {};
  const may = at.baseSame === true ? o.differential === true && s.dataFrom === 'image' && s.placeholder === undefined : mayDifferential(o, c, s, object);
  let known = !filled && c.part && offset === 0 && before && before.state === LSM.loaded && may ? knownDiff(c, object, before, e, why1) : null;
  let koTable = false;
  let stampDiff = false;
  if (!known && !filled && c.part && offset === 0 && o.differential === true && s.dataFrom === 'image' && s.placeholder === undefined && c.stampObjects.has(object)) {
    why1.stamp = true;
    const stamp = c.mcbStamp.get(object);
    const was = c.koBase.get(object);
    if (!stamp) why1.reason = 'noMcb';
    else if (!Number.isInteger(was) || was === 0 || was !== base) {
      why1.reason = Number.isInteger(was) && was !== 0 ? 'baseMoved' : 'noBase';
      notes.push({ code: 'stampMoved', object, before: Number.isInteger(was) ? was : null, after: base });
    } else if (!stamp.entries.length || stamp.entries.some((x) => (x.ctl & 1) !== 0)) why1.reason = 'crcNotValid';
    else {
      known = knownDiff(c, object, stamp, e, why1);
      stampDiff = !!known;
    }
    if (!known) notes.push({ code: 'stampFull', object, reason: why1.reason ?? 'stampMismatch' });
  }
  if (!known && !filled && c.part && offset === 0 && s.placeholder?.kind === 'tableData' && c.koObjects.has(object) && c.mcbStamp.has(object) && !c.koRewritten.has(object) && (object === 3 || (allocMode === 0 && mcbFollows(c, e, object)))) {
    const was = c.koBase.get(object);
    why1.stamp = true;
    if (!Number.isInteger(was) || was === 0 || was !== base) { why1.reason = Number.isInteger(was) && was !== 0 ? 'baseMoved' : 'noBase'; notes.push({ code: 'openknxKoMoved', object, before: Number.isInteger(was) ? was : null, after: base }); }
    else {
      const why = {};
      const stamp = c.mcbStamp.get(object);
      const anySize = object === 1 || object === 2;
      const oldSize = anySize && stamp?.entries?.length === 1 && stamp.entries[0].size !== e.data.length ? stamp.entries[0].size : null;
      known = knownDiff(c, object, stamp, e, why, { oldSize });
      if (known && !koStampOk(c, object, stamp, e.data.length, { anySize })) { known = null; why.reason = 'crcNotVerifiable'; }
      koTable = !!known;
      if (known) notes.push({ code: 'openknxKoDiff', object });
      else { why1.reason = why.reason ?? 'stampMismatch'; notes.push({ code: 'openknxKoFull', object, reason: why1.reason }); }
    }
  } else if (!known && !filled && c.part && offset === 0 && s.placeholder?.kind === 'tableData' && (object === 1 || object === 2) && c.koObjects.has(object) && c.mcbStamp.has(object) && !c.koRewritten.has(object)) {
    why1.stamp = true; why1.reason = mcbFollows(c, e, object) ? 'noAllocKeep' : 'noMcbAfter';
    notes.push({ code: 'openknxKoFull', object, reason: why1.reason });
  } else if (!known && !filled && c.part && offset === 0 && s.placeholder?.kind === 'tableData' && c.koObjects.has(object) && !c.mcbStamp.has(object) && !c.koRewritten.has(object)) {
    why1.stamp = true; why1.reason = 'noMcb';
    notes.push({ code: 'openknxKoFull', object, reason: 'noMcb' });
  }
  if (known) return { way: 'diff', known, koTable, stampDiff, notes };
  if (!filled && may && before && before.state === LSM.loaded && before.entries.length === 1 && offset === 0
    && before.entries[0].size === e.data.length && before.entries[0].crc === crc16Mcb(e.data)) return { way: 'skip', reason: 'crcEqual', notes };
  const partLike = c.part || c.preferSwapped === true;
  const spans = !filled && partLike && offset === 0 && s.dataFrom === 'image' && s.placeholder === undefined ? paramSpansOf(c, object, e) : null;
  const reason = !c.part && partLike ? [...c.issues].reverse().find((i) => i.code === 'preferPartialSkipped')?.reason ?? 'prefer' : partFullReason(c, filled, offset, before, may, o, s, why1);
  if (spans) return { way: 'params', reason, spans, notes };
  return { way: 'full', reason, notes };
}

function noteNow(c, o, issue) {
  c.issues.push(issue);
  o?.emit?.({ kind: 'issue', issue });
}
function plannedAlloc(c, e, object) {
  let found = null;
  for (const x of c.plan.entries) {
    if (x === e) break;
    if (x.skip || x.op !== 'RelSegment' || x.search || x.lsmExt || x.locate) continue;
    let k;
    try { k = indexOf(c, x); } catch { continue; }
    if (k === object) found = { mode: x.step.Mode ?? 0, size: x.size ?? null };
  }
  return found;
}
const readsBaseInProcedure = (c, object) => c.plan.entries.some((x) => !x.skip && (x.op === 'LoadImageProp' || x.op === 'CompareProp') && x.step.PropId === PID.base && !x.locate && !x.search
  && (x.step.object?.index ?? x.step.target?.lsm ?? x.step.ObjIdx) === object);
function baseShapeOk(c, e, object) {
  const obj = (x) => x.step.object?.index ?? x.step.target?.lsm ?? x.step.ObjIdx;
  const lsm = (x) => { try { return x.search || x.locate || x.lsmExt ? null : indexOf(c, x); } catch { return null; } };
  let read = false;
  let alloc = false;
  for (const x of c.plan.entries) {
    if (x === e) break;
    if (x.skip) continue;
    if (x.op === 'LoadImageProp' && x.step.PropId === PID.base && obj(x) === object && !x.locate && !x.search) { if (!alloc) read = true; continue; }
    if (!read && ['Unload', 'Load', 'RelSegment', 'LoadCompleted', 'WriteRelMem'].includes(x.op) && lsm(x) === object) return false;
    if (x.op === 'RelSegment' && lsm(x) === object) alloc = true;
    if (alloc && x.op === 'CompareProp' && x.step.PropId === PID.base && x.step.placeholder?.kind === 'savedValue' && obj(x) === object) return read;
  }
  return false;
}
function plannedWayOf(c, e, o, assume = false) {
  const object = indexOf(c, e);
  const offset = e.step.Offset ?? 0;
  const alloc = plannedAlloc(c, e, object);
  const filled = alloc?.mode === 1 || c.fillObjects.has(String(object)) || c.fillObjects.has(objectKey(e.step));
  const base = Number.isInteger(c.koBase.get(object)) ? c.koBase.get(object) : null;
  let w;
  let fields;
  if (e.whole === true) { w = { way: 'full', reason: 'rewrite' }; fields = { reason: 'rewrite' }; }
  else if (e.preDiff === true) { w = { way: 'prefer' }; fields = { written: runBytes(e.runs, e.data.length) }; }
  else {
    let assumed = null;
    if (assume && readsBaseInProcedure(c, object) && !c.mcbBefore.has(object) && baseShapeOk(c, e, object)) {
      const n = partialMcbCount(c, object);
      const pre = c.mcbPre.get(object);
      if (n > 0 && pre && pre.start === 1 && pre.entries.length >= n) assumed = { entries: pre.entries.slice(0, n), state: LSM.loaded };
    }
    w = chooseWay(c, e, o, { object, base, filled, offset, before: assumed ?? c.mcbBefore.get(object), allocMode: alloc ? alloc.mode : undefined, baseSame: assumed ? true : undefined });
    if (!assumed && (w.way === 'params' || w.way === 'full') && w.reason === 'noMcbBefore' && readsBaseInProcedure(c, object)) w = { way: 'open', reason: 'procedure' };
    fields = { ...(w.reason ? { reason: w.reason } : {}) };
    if (w.way === 'diff') Object.assign(fields, { spans: w.known.spans.length, written: runBytes(w.known.spans, e.data.length), exact: w.known.exact ? 'yes' : 'no', table: w.koTable ? 'yes' : null, ...(w.stampDiff ? { stamp: 'yes' } : {}) });
    if (w.way === 'params') Object.assign(fields, { spans: w.spans.length, written: runBytes(w.spans, e.data.length) });
  }
  return { object, alloc, filled, w, fields };
}
function planLoadWays(c, o) {
  const out = [];
  for (const e of c.plan.entries) {
    if (e.skip || e.op !== 'WriteRelMem' || !e.data?.length) continue;
    try {
      if (e.search || e.locate) {
        const w = { e, object: null, way: 'open', reason: 'search' };
        out.push(w);
        noteNow(c, o, { code: 'loadWayPlan', index: e.index, object: objectKey(e.step), way: 'open', reason: 'search', size: e.data.length });
        continue;
      }
      const { object, alloc, w, fields } = plannedWayOf(c, e, o);
      const est = c.objFullEst?.get(object);
      if (est) Object.assign(fields, est);
      out.push({ e, object, way: w.way, reason: w.reason ?? null, size: e.data.length, allocSize: alloc?.size ?? null });
      if (!e.whole && !e.preDiff) {
        let wb = w;
        if (w.way === 'open' && w.reason === 'procedure') { try { wb = plannedWayOf(c, e, o, true).w; } catch { wb = w; } }
        if (wb.way === 'skip') planBytes(c, e, 0);
        else if (wb.way === 'diff') planBytes(c, e, runBytes(wb.known.spans, e.data.length));
        else if (wb.way === 'params') planBytes(c, e, runBytes(wb.spans, e.data.length));
      }
      noteNow(c, o, loadWayIssue(c, e, object, w.way, { ...fields, alloc: alloc?.size ?? null }, true));
    } catch { out.push({ e, object: null, way: 'open', reason: 'unknown' }); }
  }
  return out;
}

export const WRITE_TELEGRAM_MS = 118;
export const WRITE_OCTET_MS = 1.5;
export const writeCostMs = ({ telegrams, bytes }) => telegrams * WRITE_TELEGRAM_MS + bytes * WRITE_OCTET_MS;
const OBJECT_FULL_OPS = new Set(['Unload', 'Load', 'RelSegment', 'WriteRelMem', 'LoadCompleted']);
function writeChunkOf(c) {
  const w = c.session.limits?.().write;
  if (!w) return Math.max(1, Math.min(250, usableApdu(c) - 5));
  return Math.max(1, c.memExt === true ? w.memx : w.mem);
}
export function deviceDataAfterFill(entries, e) {
  const r = e.masked?.range;
  if (!r || (e.step.Offset ?? 0) !== 0 || r.to < e.data.length || keptBefore(entries, e)) return null;
  const sent = e.writeData ?? e.data;
  const out = new Uint8Array(e.data.length).fill(r.fill ?? 0);
  for (const [a, b] of e.runs ?? [[0, e.data.length]]) out.set(sent.subarray(a, b), a);
  return out;
}
function objectsToFull(c, o) {
  if (!c.part || !c.bridgeGaps || !c.toFull || c.toFullDone || c.prefer || c.preferSwapped || c.wrote || c.unloaded || c.family !== 'systemB') return;
  if (readDiffOf(c)) return;
  const chunk = writeChunkOf(c);
  const fixed = (x) => { if (x.search || x.locate || x.lsmExt) return null; try { const k = indexOf(c, x); return Number.isInteger(k) ? k : null; } catch { return null; } };
  const isTable = (s) => s.placeholder?.kind === 'tableData' && s.placeholder.table !== 'filter';
  const swappable = (s) => s.dataFrom === 'image' && (s.placeholder === undefined || isTable(s));
  const parts = new Map();
  for (const e of c.plan.entries) {
    if (e.skip || e.op !== 'WriteRelMem' || !e.data?.length) continue;
    const s = e.step;
    const object = fixed(e);
    if (object === null) continue;
    let p = parts.get(object);
    if (!p) parts.set(object, p = { ok: true, telegrams: 0, bytes: 0, writes: false, way: null });
    if (!swappable(s) || e.whole === true || e.preDiff === true) { p.ok = false; continue; }
    let r;
    try { r = plannedWayOf(c, e, o, true); } catch { p.ok = false; continue; }
    const { w, alloc } = r;
    if (!alloc || alloc.mode !== 0 || r.filled || w.way === 'open') { p.ok = false; continue; }
    if (w.way === 'skip') continue;
    const runs = w.way === 'diff' ? w.known.spans : w.way === 'params' ? w.spans : e.runs;
    const k = runsCost(runs, e.data.length, chunk);
    p.telegrams += k.telegrams;
    p.bytes += k.bytes;
    p.writes = true;
    p.way ??= w.way;
    if (p.reason === undefined && (w.way === 'full' || w.way === 'params')) p.reason = w.reason ?? null;
  }
  const candidates = [...parts].filter(([, p]) => p.ok && p.writes);
  if (!candidates.length) return;
  let alt;
  try {
    const full = c.toFull();
    if (!full?.steps?.length) throw new Error('noSteps');
    alt = planProcedure(c.sec ? withRealSecureSteps(full.steps, c.sec, fail) : full.steps, { ...c.planArgs, image: full.image ?? null, tables: full.tables ?? null, values: full.values ?? {}, part: full.part ?? null });
    familyChecks({ ...c, plan: alt }, c.mask, c.handlerOpts.expect);
    const af = c.assocFormat !== null && c.assocFormat !== undefined ? c.tables?.associationFormats?.[c.assocFormat] : null;
    if (af) {
      for (const x of alt.entries) {
        const ph = x.step.placeholder;
        if (x.skip || ph?.table !== 'association') continue;
        if (x.op === 'RelSegment' && ph.kind === 'tableSize') x.size = af.size;
        else if (x.op === 'WriteRelMem' && ph.kind === 'tableData') x.data = af.bytes.subarray(x.step.Offset ?? 0);
      }
    }
    applyMaskedRuns(alt, c.session.maxApdu?.() ?? 15, (c.session.limits?.().write.mem ?? 12) + 3, true);
  } catch (err) {
    c.issues.push({ code: 'objectToFullUnavailable', reason: err?.code ?? 'plan' });
    return;
  }
  const sameSource = (a, b) => {
    if (!swappable(b.step)) return false;
    if (!isTable(a.step) && !isTable(b.step)) return true;
    return isTable(a.step) && isTable(b.step) && a.step.placeholder.table === b.step.placeholder.table && sameBytes(a.data, b.data);
  };
  c.objFullEst = new Map();
  const swaps = [];
  for (const [object, p] of candidates) {
    const estPartMs = Math.round(writeCostMs(p));
    const mine = (list) => list.filter((x) => !x.skip && OBJECT_FULL_OPS.has(x.op) && fixed(x) === object);
    const now = mine(c.plan.entries);
    const next = mine(alt.entries);
    const allocs = next.filter((x) => x.op === 'RelSegment');
    let why = null;
    if (allocs.length !== 1 || (allocs[0].step.Mode ?? 0) !== 1) why = 'noAllocMode1';
    else if (now.length !== next.length || now.some((x, i) => x.op !== next[i].op || (x.op === 'WriteRelMem' && ((x.step.Offset ?? 0) !== (next[i].step.Offset ?? 0) || !next[i].data?.length || !sameSource(x, next[i]))))) why = 'shape';
    if (why) { c.objFullEst.set(object, { estPartMs, estWay: p.way, ...(p.reason ? { estReason: p.reason } : {}), objFull: why }); continue; }
    const f = { telegrams: 0, bytes: 0 };
    for (const x of next) if (x.op === 'WriteRelMem') { const k = runsCost(x.runs, x.data.length, chunk); f.telegrams += k.telegrams; f.bytes += k.bytes; }
    const estFullMs = Math.round(writeCostMs(f));
    const chosen = estFullMs < estPartMs ? 'full' : 'part';
    c.objFullEst.set(object, { estPartMs, estWay: p.way, ...(p.reason ? { estReason: p.reason } : {}), estFullMs, chosen });
    if (chosen === 'full') swaps.push({ object, now, next, p, f, estPartMs, estFullMs });
  }
  if (!swaps.length) return;
  const changed = [];
  for (const { object, now, next, p, f, estPartMs, estFullMs } of swaps) {
    for (const x of next) {
      if (x.op !== 'WriteRelMem') continue;
      const d = deviceDataAfterFill(alt.entries, x);
      if (d) x.deviceData = d;
    }
    now.forEach((old, i) => {
      const x = next[i];
      const at = c.plan.entries.indexOf(old);
      if (old.op === 'WriteRelMem' || x.op === 'WriteRelMem') c.plan.plannedBytes += runBytes(x.runs, x.data?.length ?? 0) - runBytes(old.runs, old.data?.length ?? 0);
      x.index = old.index;
      x.objectFull = true;
      c.plan.entries[at] = x;
      changed.push(x);
    });
    (c.objFull ??= new Set()).add(object);
    noteNow(c, o, { code: 'objectToFull', object, estPartMs, estFullMs, partTelegrams: p.telegrams, partBytes: p.bytes, fullTelegrams: f.telegrams, fullBytes: f.bytes });
  }
  c.work = null;
  o.emit?.({ kind: 'procedure', phase: 'objectFull', steps: procedureSteps(changed) });
}

const READ_ONLY_OPS = new Set(['LoadImageProp', 'LoadImageRelMem', 'LoadImageMem', 'CompareProp', 'CompareRelMem', 'CompareMem', 'ReadFunctionProp']);
const ALTER_OPS = new Set(['Unload', 'Load', 'LoadCompleted', 'RelSegment', 'WriteRelMem', 'WriteProp', 'Restart', 'Delay']);
async function alreadyCurrent(c, e, o, ways) {
  if (!c.part || c.prefer || c.preferSwapped || c.toFullDone || c.wrote || c.unloaded || c.family !== 'systemB' || o.differential !== true) return;
  const at = c.plan.entries.indexOf(e);
  if (at < 0) return;
  const rest = c.plan.entries.slice(at + 1).filter((x) => !x.skip);
  const mine = new Set(rest);
  const writes = ways.filter((w) => mine.has(w.e));
  if (!writes.length || writes.some((w) => w.way !== 'skip' || w.reason !== 'unchanged' || !Number.isInteger(w.object) || !Number.isInteger(w.allocSize) || w.allocSize !== w.size)) return;
  const fixed = (x) => { try { const k = indexOf(c, x); return Number.isInteger(k) ? k : null; } catch { return null; } };
  const lsms = new Set();
  const props = [];
  for (const x of rest) {
    if (NO_BUS_OPS.has(x.op) || READ_ONLY_OPS.has(x.op) || x.op === 'Restart' || x.op === 'WriteRelMem') continue;
    if (['Unload', 'Load', 'LoadCompleted', 'RelSegment'].includes(x.op) && !x.search && !x.lsmExt && !x.locate) {
      if (x.op === 'RelSegment' && (x.step.Mode ?? 0) !== 0) return;
      const k = fixed(x);
      if (k === null) return;
      lsms.add(k);
      continue;
    }
    if (x.op === 'WriteProp' && !x.secureStep && !x.locate && !x.search && !x.ext && x.data?.length && !x.writeMask && x.step.placeholder?.kind !== 'savedValue' && fixed(x) !== null) { props.push(x); continue; }
    return;
  }
  try {
    for (const k of lsms) {
      const st = await c.session.readProp(PID.lsm, k);
      if (!st?.length || st[0] !== LSM.loaded) return;
    }
    for (const x of props) {
      const s = x.step;
      const count = x.count ?? s.Count ?? 1;
      const start = s.StartElement ?? 1;
      const object = indexOf(c, x);
      const got = count === 1 && start === 1 ? await c.session.readProp(s.PropId, object) : (await c.session.readPropRange(s.PropId, object, start, count))?.data;
      if (!got?.length || !sameBytes(Uint8Array.from(got), x.data)) return;
    }
  } catch (err) {
    if (c.session.isClosed() || !(err instanceof ProgModeError && err.code === 'noReply')) throw err;
    return;
  }
  for (const x of rest) if (ALTER_OPS.has(x.op)) x.skip = 'alreadyCurrent';
  c.alreadyCurrent = true;
  c.work = null;
  noteNow(c, o, { code: 'alreadyCurrent', objects: writes.map((w) => w.object).join(','), lsm: [...lsms].join(',') || null, props: props.length });
}

function unchangedObject(c, e, o, object, base, filled, offset, allocMode = c.allocMode.get(object)) {
  if (!c.part || filled || offset !== 0 || o.differential !== true || !e.data?.length || c.unchangedRewritten.has(object)) return false;
  if ((object === 1 || object === 2) && !c.tableSkip.has(object)) return false;
  if (!mcbFollows(c, e, object)) return false;
  const pre = c.preStamp.get(object);
  const one = pre?.entries?.length === 1 ? pre.entries[0] : null;
  if (!one || (one.ctl & 1) !== 0 || one.size !== e.data.length) return false;
  if (allocMode !== 0) return false;
  if (e.step.placeholder?.kind === 'tableData') {
    const was = c.koBase.get(object);
    if (!Number.isInteger(was) || was === 0 || was !== base) return false;
  }
  return one.crc === crc16Mcb(e.data);
}
function mcbFollows(c, e, object) {
  return c.plan.entries.some((x) => !x.skip && x.index > e.index && x.op === 'LoadImageProp' && x.step.PropId === PID.mcb && !x.locate && !x.search && (x.step.object?.index ?? x.step.ObjIdx) === object);
}
async function readBaseBefore(c, object) {
  let b = null;
  try { b = await c.session.readProp(PID.base, object); } catch (err) { if (c.session.isClosed() || !(err instanceof ProgModeError && err.code === 'noReply')) throw err; }
  c.koBase.set(object, b && b.length >= 2 ? b.reduce((n, x) => n * 256 + x, 0) : null);
}
async function switchPartialToFull(c) {
  if (c.toFullChecked) return;
  c.toFullChecked = true;
  if (!c.part || !c.toFull || c.toFullDone || c.prefer || (!c.loadedImage && !c.standardCheck) || c.wrote || c.unloaded) return;
  let hit = null;
  for (const [object, stamp] of c.standardCheck ? [] : c.mcbStamp) {
    if (object === 1 || object === 2) continue;
    if (!stamp.entries?.length || stamp.entries.some((x) => (x.ctl & 1) !== 0)) continue;
    const w = c.plan.entries.find((x) => !x.skip && x.op === 'WriteRelMem' && (x.step.Offset ?? 0) === 0 && x.data && (x.step.object?.index ?? x.step.ObjIdx) === object);
    const why = {};
    knownDiff(c, object, stamp, w ?? { data: new Uint8Array(0) }, why);
    if (why.reason === 'stampMismatch') { hit = object; break; }
  }
  if (hit === null && c.standardCheck) hit = standardMismatch(c);
  if (hit === null) return;
  let alt;
  let args;
  try {
    const full = c.toFull();
    if (!full?.steps?.length) throw new Error('noSteps');
    args = { ...c.planArgs, image: full.image ?? null, tables: full.tables ?? null, values: full.values ?? {}, part: full.part ?? null };
    alt = planProcedure(c.sec ? withRealSecureSteps(full.steps, c.sec, fail) : full.steps, args);
    familyChecks({ ...c, plan: alt }, c.mask, c.handlerOpts.expect);
  } catch (err) {
    c.issues.push({ code: 'partialToFullUnavailable', object: hit, reason: err?.code ?? 'plan' });
    return;
  }
  c.issues.push({ code: 'partialToFull', object: hit, reason: 'stampMismatch' });
  if (args.tables?.associationFormats && writesAssoc(alt.entries)) {
    const j = judgeAssocFormat(await assocDescOf(c), args.tables);
    if (j.problem) fail(j.problem.code, j.problem.params);
  }
  const seen = new Set(c.issues.map((i) => JSON.stringify(i)));
  for (const i of alt.issues ?? []) if (!seen.has(JSON.stringify(i))) c.issues.push(i);
  c.part = args.part;
  c.planArgs = args;
  c.tables = args.tables;
  c.values = args.values;
  Object.assign(c.plan, alt);
  c.vars.EnableSegmentWrite = alt.autoSegmentWrite;
  const planned = alt.entries.map((x) => x.step);
  c.koObjects = koDiffObjects(planned, c.tableDelta);
  c.stampObjects = stampDiffObjects(planned, false);
  c.work = null;
  c.swapped = true;
  c.swapPhase = 'full';
  c.toFullDone = true;
  if (c.tables?.associationFormats) {
    c.assocAsked = false;
    c.assocFormat = null;
    await chooseAssocFormat(c);
  }
}
function standardMismatch(c) {
  for (const [object, stamp] of c.preStamp) {
    if (object < 4 || !stamp.entries?.length || stamp.entries.some((x) => (x.ctl & 1) !== 0)) continue;
    const w = c.plan.entries.find((x) => !x.skip && x.op === 'WriteRelMem' && (x.step.Offset ?? 0) === 0 && x.data && (x.step.object?.index ?? x.step.ObjIdx) === object);
    if (!w) continue;
    const one = stamp.entries.length === 1 ? stamp.entries[0] : null;
    if (one && one.size === w.data.length && one.crc === crc16Mcb(w.data)) continue;
    const sums = c.loadedImage?.checkSums?.find((x) => x.obj === object)?.entries ?? null;
    if (!sums?.length || stamp.entries.length !== sums.length || !stamp.entries.every((x, i) => x.crc === sums[i]?.crc)) return object;
  }
  return null;
}
function standardNoStamp(c) {
  if (!c.standardCheck || !c.part || c.wrote || c.unloaded || c.toFullDone) return false;
  if ([...c.preStamp.values()].some((x) => x.entries?.length)) return false;
  for (const x of c.plan.entries) if (!x.skip && !NO_BUS_OPS.has(x.op) && x.op !== 'Connect') x.skip = 'noStamp';
  c.noStamp = true;
  c.work = null;
  return true;
}
function standardSettle(c, ways) {
  if (!c.standardCheck || !c.part || c.alreadyCurrent || c.noStamp || c.wrote || c.unloaded || c.toFullDone) return false;
  const stamped = (object) => {
    const st = c.preStamp.get(object);
    return !!st?.entries?.length && !st.entries.some((x) => (x.ctl & 1) !== 0);
  };
  for (const w of ways) {
    if (w.way === 'skip' && w.reason === 'unchanged') continue;
    if (Number.isInteger(w.object) && stamped(w.object)) return false;
  }
  for (const x of c.plan.entries) if (!x.skip && !NO_BUS_OPS.has(x.op) && x.op !== 'Connect') x.skip = 'noStamp';
  c.noStamp = true;
  c.work = null;
  return true;
}
const PRE_STALE_OPS = new Set(['Unload', 'Load', 'LoadCompleted', 'AbsSegment', 'RelSegment', 'TaskSegment', 'MaxLength', 'TaskPtr', 'WriteMem', 'WriteRelMem', 'WriteProp', 'ReadWriteProp', 'InvokeFunctionProp', 'MasterReset', 'Restart']);
export function dropStalePre(c, e) {
  const s = e.step;
  if (!(PRE_STALE_OPS.has(e.op) || (e.op === 'LoadImageProp' && s.PropId === PID.mcb))) return;
  let object = null;
  try { if (!e.locate && !e.search && (s.object ?? s.target)) object = indexOf(c, e); } catch { object = null; }
  if (object === null || e.op === 'Restart' || e.op === 'MasterReset') c.mcbPre.clear(); else c.mcbPre.delete(object);
}
async function preferStamp(c) {
  const st = c.preferState;
  const li = c.prefer?.loadedImage;
  if (!st?.ok) return;
  if (!li?.checkSums?.length || !li.blocks?.length) { c.issues.push({ code: 'preferPartialSkipped', reason: 'noLoadedImage' }); st.ok = false; return; }
  const mcb = new Map();
  for (const sum of li.checkSums) {
    const entries = await readMcbCount(c, sum.obj, sum.entries.length);
    if (!entries) { c.issues.push({ code: 'preferPartialSkipped', reason: 'noMcb' }); st.ok = false; return; }
    mcb.set(sum.obj, entries);
    if (entries.length !== sum.entries.length || !entries.every((x, i) => x.crc === sum.entries[i].crc)) { c.issues.push({ code: 'preferPartialSkipped', reason: 'stampMismatch' }); st.ok = false; return; }
  }
  st.mcb = mcb;
}
function runsAgainstBlock(entry, block, { bridge = false, minGap = FILL_RUN_MAX } = {}) {
  const data = entry.data;
  const active = entry.masked?.active ?? null;
  const offset = entry.masked?.offset ?? 0;
  let start = 0;
  if (Number.isInteger(block.offset)) start = block.offset - offset;
  else if (active && block.data.length !== data.length) { const k = Array.from(active).findIndex((x, i) => i >= offset && x); start = k < 0 ? 0 : k - offset; }
  const base = (entry.paramRuns !== undefined ? entry.paramRuns : entry.runs) ?? [[0, data.length]];
  const same = (i) => { const j = i - start; return j >= 0 && j < block.data.length && block.mask[j] === 0xff && block.data[j] === data[i]; };
  const out = [];
  for (const [from, to] of base) {
    let at = -1;
    for (let i = from; i <= to; i++) {
      const known = i < to && same(i);
      if (i < to && !known) { if (at < 0) at = i; } else if (at >= 0) { out.push([at, i]); at = -1; }
    }
  }
  if (!bridge) return out;
  const merged = [];
  for (const r of out) {
    const last = merged.at(-1);
    let gapSame = !!last && r[0] - last[1] < minGap;
    for (let i = last ? last[1] : 0; gapSame && i < r[0]; i++) if (!same(i)) gapSame = false;
    if (gapSame) last[1] = r[1]; else merged.push([...r]);
  }
  return merged;
}
function groupMatchesStand(c, obj, group, blocks) {
  if (!c.planArgs || group.some((e) => !e.data) || !blocks.length || blocks.some((b) => !Number.isInteger(b.offset))) return false;
  const image = c.planArgs.image;
  const segs = (Array.isArray(image) ? image : image?.segments ?? []).filter((x) => x.kind === 'RelativeSegment' && x.lsm === obj);
  if (segs.length > 1 || segs.some((x) => (x.offset ?? 0) !== 0)) return false;
  const end = Math.max(...group.map((e) => (e.step.Offset ?? 0) + e.data.length));
  const val = new Int16Array(end).fill(-1);
  for (const b of blocks) {
    for (let j = 0; j < b.data.length; j++) {
      const i = b.offset + j;
      if (i >= 0 && i < end && (b.mask ? b.mask[j] === 0xff : b.complete !== false)) val[i] = b.data[j];
    }
  }
  const baseOf = (e) => (e.paramRuns !== undefined ? e.paramRuns : e.runs) ?? [[0, e.data.length]];
  const last = new Int32Array(end).fill(-1);
  group.forEach((e, k) => { const o = e.step.Offset ?? 0; for (const [x, y] of baseOf(e)) for (let i = x; i < y; i++) last[o + i] = k; });
  return group.every((e, k) => {
    const o = e.step.Offset ?? 0;
    for (const [x, y] of baseOf(e)) for (let i = x; i < y; i++) if (last[o + i] === k && val[o + i] !== e.data[i]) return false;
    return true;
  });
}
export function preferApply(c) {
  const st = c.preferState;
  if (!st?.checked) return;
  const diff = st.ok && st.mcb ? c.prefer.loadedImage : null;
  const li = diff;
  const keyOf = (s) => { const o = s.object ?? s.target; return o ? (o.index !== undefined ? o.index : o.lsm) : undefined; };
  const prune = new Set();
  const fillMode = new Set(c.plan.entries.filter((e) => !e.skip && e.op === 'RelSegment' && (e.step.Mode ?? 0) === 1).map((e) => keyOf(e.step)));
  const groups = new Map();
  for (const e of diff ? c.plan.entries : []) {
    if (e.skip || e.op !== 'WriteRelMem') continue;
    const k = keyOf(e.step);
    if (k !== undefined) groups.set(k, [...(groups.get(k) ?? []), e]);
  }
  const groupDone = new Set();
  for (const e of diff ? c.plan.entries : []) {
    if (e.skip || e.op !== 'WriteRelMem' || !(e.step.dataFrom === 'image' || (e.step.placeholder?.kind === 'tableData' && e.step.placeholder.table !== 'filter'))) continue;
    const obj = keyOf(e.step);
    const group = groups.get(obj) ?? [];
    if (group.length > 1) {
      if (groupDone.has(obj) || !st.mcb.has(obj)) continue;
      groupDone.add(obj);
      if (groupMatchesStand(c, obj, group, li.blocks.filter((x) => x.obj === obj && x.space !== 'mem' && x.data?.length > 0))) prune.add(obj);
      else if (fillMode.has(obj)) c.issues.push({ code: 'preferPartialFill', object: obj });
      continue;
    }
    const block = li.blocks.find((b) => b.obj === obj);
    if (!st.mcb.has(obj) || !block || (e.step.Offset ?? 0) !== 0) continue;
    const before = runBytes(e.runs, e.data.length);
    const runs = runsAgainstBlock(e, block, { bridge: c.bridgeGaps === true, minGap: minFillRun(c.session?.maxApdu?.() ?? 15) });
    if (!runs.length) { prune.add(obj); continue; }
    if (fillMode.has(obj)) { c.issues.push({ code: 'preferPartialFill', object: obj }); continue; }
    e.runs = runs;
    delete e.writeData;
    e.preDiff = true;
    c.plan.plannedBytes += runBytes(runs, e.data.length) - before;
  }
  for (const obj of diff ? st.mcb.keys() : []) {
    const segs = c.plan.entries.filter((e) => !e.skip && e.op === 'AbsSegment' && keyOf(e.step) === obj);
    const stamped = segs.filter((e) => ((e.step.SegFlags ?? 0) & 0x80) && ((e.step.MemType ?? 0) & 3) === 3);
    const mem = li.blocks.filter((b) => b.space === 'mem');
    if (!stamped.length || !mem.length || c.plan.entries.some((e) => !e.skip && e.op === 'WriteRelMem' && keyOf(e.step) === obj)) continue;
    const others = segs.filter((e) => !stamped.includes(e) && e.auto && (!e.runs || e.runs.length));
    const same = (e) => {
      for (const [a, b] of e.runs ?? [[0, e.auto?.length ?? 0]]) {
        for (let i = a; i < b; i++) {
          const adr = e.step.Address + i;
          const blk = mem.find((x) => adr >= x.offset && adr < x.offset + x.data.length);
          if (!blk || blk.mask[adr - blk.offset] !== 0xff || blk.data[adr - blk.offset] !== e.auto[i]) return false;
        }
      }
      return true;
    };
    if (!others.length && stamped.every(same)) prune.add(obj);
    else c.issues.push({ code: 'preferPartialFill', object: obj });
  }
  const writes5 = c.plan.entries.some((e) => !e.skip && keyOf(e.step) === 5 && /^(WriteRelMem|WriteMem|WriteProp|RelSegment|AbsSegment|TaskSegment)$/.test(e.op));
  if (st.ap2Unloaded && !writes5) prune.add(5);
  for (const e of c.plan.entries) {
    if (e.skip || !prune.has(keyOf(e.step))) continue;
    if (e.op === 'LoadImageProp' && e.step.PropId === PID.mcb) continue;
    if (e.op === 'WriteRelMem') { c.plan.plannedBytes -= entryBytes(e); e.planAdj = -runBytes(e.runs, e.data.length); }
    e.skip = 'identical';
  }
  if (prune.size) c.issues.push({ code: 'preferPartialObjects', objects: [...prune] });
  c.work = null;
}

function objectKnownWhole(c, e, filled) {
  const s = e.step;
  const segments = Array.isArray(c.planArgs.image) ? c.planArgs.image : c.planArgs.image?.segments ?? [];
  const lsm = s.object?.index ?? s.ObjIdx;
  const seg = segments.find((x) => x.kind === 'RelativeSegment' && x.lsm === lsm && x.bytes);
  if (seg) return segmentKnownWhole(seg, { part: c.part, mode: filled ? 1 : 0 });
  return s.placeholder?.kind === 'tableData';
}

export function knownDiff(c, object, before, e, why = null, { oldSize = null } = {}) {
  const data = e.data;
  const blocks = (c.loadedImage?.blocks ?? []).filter((b) => b && b.obj === object && b.space !== 'mem' && b.data?.length > 0);
  if (!blocks.length) { if (why) why.reason = c.loadedImage ? 'noObject' : 'noStand'; return null; }
  const val = new Int16Array(data.length).fill(-1);
  for (const b of blocks) {
    const at0 = b.offset ?? 0;
    for (let j = 0; j < b.data.length; j++) {
      const i = at0 + j;
      if (i >= 0 && i < data.length && (oldSize === null || i < oldSize) && (b.mask ? b.mask[j] === 0xff : b.complete !== false)) val[i] = b.data[j];
    }
  }
  const whole = val.every((x) => x >= 0);
  const entries = Array.isArray(before?.entries) ? before.entries : [];
  const one = entries.length === 1 ? entries[0] : null;
  const crcOfKnown = () => crc16Mcb(Uint8Array.from(val));
  const sums = c.loadedImage?.checkSums?.find((x) => x.obj === object)?.entries ?? null;
  const bad = (reason) => { if (why) why.reason = reason; return null; };
  if (sums?.length) {
    if (entries.length !== sums.length || !entries.every((x, i) => x.crc === sums[i]?.crc)) return bad('stampMismatch');
    if (whole && one && one.size === data.length && one.crc !== crcOfKnown()) return bad('stampMismatch');
  } else if (oldSize !== null) return bad('crcNotVerifiable');
  else if (!whole || !one || one.size !== data.length || one.crc !== crcOfKnown()) return bad('noObject');
  const segments = Array.isArray(c.planArgs?.image) ? c.planArgs.image : c.planArgs?.image?.segments ?? [];
  const seg = segments.find((x) => x.kind === 'RelativeSegment' && x.lsm === object && x.bytes && (x.offset ?? 0) === 0);
  const param = seg?.paramOctets && seg.paramOctets.length >= data.length ? seg.paramOctets : null;
  const same = (i) => val[i] === data[i];
  const minGap = minFillRun(c.session.maxApdu?.() ?? 15);
  if (c.bridgeGaps === true) return diffResult(data, bridgedDiffSpans(e.runs ?? [[0, data.length]], { same, known: (i) => val[i] >= 0, param, minGap }), same);
  const chunk = Math.max(1, c.session.limits().write.memx > c.session.limits().write.mem ? c.session.limits().write.memx : c.session.limits().write.mem);
  const spans = [];
  for (const [from, to] of e.runs ?? [[0, data.length]]) {
    for (let at = Math.floor(from / chunk) * chunk; at < to; at += chunk) {
      const a = Math.max(from, at);
      const b = Math.min(to, at + chunk);
      let first = -1;
      let last = -1;
      for (let i = a; i < b; i++) {
        if (same(i)) continue;
        if (!param || param[i]) {
          if (first >= 0 && i - last - 1 >= minGap) { spans.push([first, last + 1]); first = -1; }
          if (first < 0) first = i;
          last = i;
        } else if (first >= 0) { spans.push([first, last + 1]); first = -1; }
      }
      if (first >= 0) spans.push([first, last + 1]);
    }
  }
  return diffResult(data, spans, same);
}
function diffResult(data, spans, same) {
  const written = new Uint8Array(data.length);
  for (const [a, b] of spans) written.fill(1, a, b);
  const exact = data.every((x, i) => written[i] === 1 || same(i));
  return { spans, exact };
}

function bridgedDiffSpans(runs, { same, known, param, minGap }) {
  const spans = [];
  for (const [from, to] of runs) {
    let first = -1;
    let last = -1;
    for (let i = from; i < to; i++) {
      if (same(i)) continue;
      if (!param || param[i] || known(i)) {
        if (first >= 0 && i - last - 1 >= minGap) { spans.push([first, last + 1]); first = -1; }
        if (first < 0) first = i;
        last = i;
      } else if (first >= 0) { spans.push([first, last + 1]); first = -1; }
    }
    if (first >= 0) spans.push([first, last + 1]);
  }
  return spans;
}
function noteLoadWay(c, e, object, way, fields = {}) {
  try { c.issues.push(loadWayIssue(c, e, object, way, fields)); } catch { }
}
function loadWayIssue(c, e, object, way, fields = {}, plan = false) {
  const list = (x) => (Array.isArray(x) && x.length ? x.map((y) => `${Number.isFinite(y.size) ? y.size.toString(16).toUpperCase() : '-'}:${Number(y.crc).toString(16).toUpperCase().padStart(4, '0')}`).join(',') : null);
  const before = c.mcbBefore.get(object) ?? (c.stampObjects?.has(object) || plan ? c.mcbStamp.get(object) : undefined) ?? (plan ? c.preStamp.get(object) : undefined);
  const sums = c.loadedImage?.checkSums?.find((x) => x.obj === object)?.entries;
  const extra = { ...fields };
  if (way === 'full' || way === 'diff' || way === 'params' || (plan && way === 'skip')) { extra.expected = list(sums); extra.found = list(before?.entries); extra.lsm = before?.state ?? null; }
  return { code: plan ? 'loadWayPlan' : 'loadWay', index: e.index, object, way, size: e.data.length, alloc: plan ? fields.alloc ?? null : c.allocSize?.get(object) ?? null, ...extra };
}
function partFullReason(c, filled, offset, before, may, o, s, why1) {
  if (!c.part) return 'notPartial';
  if (filled) return 'fill';
  if (offset !== 0) return 'offset';
  if (why1.stamp) return why1.reason ?? 'stampMismatch';
  if (!before) return c.loadedImage ? 'noMcbBefore' : 'noStand';
  if (before.state !== LSM.loaded) return 'lsmNotLoaded';
  if (!may) return !o.differential ? 'noDifferential' : s.dataFrom !== 'image' ? 'notImageData' : s.placeholder !== undefined ? 'table' : 'baseMoved';
  return why1.reason ?? 'unknown';
}

export function paramSpansOf(c, object, e) {
  const data = e.data;
  const segments = Array.isArray(c.planArgs?.image) ? c.planArgs.image : c.planArgs?.image?.segments ?? [];
  const seg = segments.find((x) => x.kind === 'RelativeSegment' && x.lsm === object && x.bytes && (x.offset ?? 0) === 0);
  const param = seg?.paramOctets && seg.paramOctets.length >= data.length ? seg.paramOctets : null;
  if (!param) return null;
  const spans = [];
  for (const [from, to] of e.runs ?? [[0, data.length]]) {
    let first = -1;
    for (let i = from; i < to; i++) {
      if (param[i]) { if (first < 0) first = i; } else if (first >= 0) { spans.push([first, i]); first = -1; }
    }
    if (first >= 0) spans.push([first, to]);
  }
  return spans;
}

async function writeKnownDiff(c, e, base, spans, o) {
  if (!spans.length) { c.skipped++; return 0; }
  await writeData(c, { ...e, runs: spans }, base, e.data, { verify: verifyOf(c, e.step), space: null, emit: o.emit, noDiff: true });
  return runBytes(spans, e.data.length);
}

async function rewriteKoTable(c, object) {
  c.koRewritten.add(object);
  await rewriteObject(c, object, { whole: true });
}
async function rewriteObject(c, object, { whole = false } = {}) {
  c.partialOnly?.delete(object);
  const mine = (x) => { const t = x.step.object ?? x.step.target; return t && (t.index ?? t.lsm) === object; };
  let list = c.plan.entries.filter((x) => !x.skip && ['Unload', 'Load', 'RelSegment', 'WriteRelMem', 'LoadCompleted'].includes(x.op) && mine(x));
  if (whole) {
    const all = c.plan.entries;
    const from = all.findIndex((x) => !x.skip && x.op === 'Unload' && mine(x));
    const to = all.findLastIndex((x) => !x.skip && x.op === 'LoadCompleted' && mine(x));
    if (from >= 0 && to > from) list = all.slice(from, to + 1).filter((x) => !x.skip && mine(x) && !(x.op === 'LoadImageProp' && x.step.PropId === PID.mcb));
  }
  for (const x of list) {
    const e = whole && x.op === 'WriteRelMem' ? { ...x, runs: null, masked: undefined, writeData: undefined, whole: true } : x;
    if (e !== x) c.plan.plannedBytes += runBytes(null, x.data?.length ?? 0) - runBytes(x.runs, x.data?.length ?? 0);
    const counts = x.op === 'WriteRelMem';
    const weightBefore = counts ? workOf(c).weight[x.index] ?? 0 : 0;
    const bytesBefore = c.bytes;
    const settle = () => {
      if (!counts) return;
      if (e !== x) { x.executedBytes = e.executedBytes; x.planAdj = (e.executedBytes ?? 0) - runBytes(x.runs, x.data?.length ?? 0); }
      c.workBase += (workOf(c).weight[x.index] ?? 0) - weightBefore;
    };
    try {
      await HANDLERS[x.op](c, e, c.handlerOpts);
      settle();
    } catch (raw) {
      if (counts) { e.executedBytes = (e.executedBytes ?? 0) + (c.bytes - bytesBefore); planBytes(c, e, e.executedBytes); }
      const err = withApduUnknown(c, wrapError(raw));
      if (err?.name === 'AbortError') throw err;
      const handled = handleStepError(c, x, err, errorMapBefore(c.plan.entries, x));
      if (handled === true) { settle(); continue; }
      handled.judgedAt = { index: x.index, op: x.op };
      throw handled;
    }
  }
}

function koDiffObjects(steps, delta = []) {
  const out = new Set();
  const list = steps ?? [];
  for (const obj of [3, ...(delta ?? []).filter((o) => o === 1 || o === 2)]) {
    const name = TABLE_OF_INDEX[obj];
    if (!list.some((s) => s?.placeholder?.kind === 'tableData' && s.placeholder.table === name)) continue;
    if (list.some((s) => s?.op === 'LoadImageProp' && s.PropId === PID.mcb && (s.object?.index ?? s.ObjIdx) === obj)) out.add(obj);
  }
  return out;
}

export function stampDiffObjects(steps, prefer = false) {
  const out = new Set();
  if (prefer) return out;
  const idx = (s) => s?.object?.index ?? s?.target?.lsm ?? s?.ObjIdx;
  const list = steps ?? [];
  const withBase = new Set();
  for (const s of list) {
    if (!['LoadImageProp', 'CompareProp'].includes(s?.op) || s.PropId !== PID.base) continue;
    const i = idx(s);
    const type = s.object?.type ?? s.target?.objectType ?? s.ObjType;
    if (Number.isInteger(i)) withBase.add(i);
    else if (Number.isInteger(type) && Number.isInteger(SYSTEM_B_OBJECT_INDEX[type])) withBase.add(SYSTEM_B_OBJECT_INDEX[type]);
    else return out;
  }
  const withMcb = new Set(list.filter((s) => s?.op === 'LoadImageProp' && s.PropId === PID.mcb).map(idx));
  for (const s of list) {
    const i = idx(s);
    if (s?.op === 'WriteRelMem' && s.dataFrom === 'image' && s.placeholder === undefined && s.InlineData === undefined && Number.isInteger(i) && withMcb.has(i) && !withBase.has(i)) out.add(i);
  }
  return out;
}

function koStampOk(c, object, stamp, length, { anySize = false } = {}) {
  const entries = stamp?.entries ?? [];
  if (entries.length !== 1 || (!anySize && entries[0].size !== length) || (entries[0].ctl & 1) !== 0) return false;
  length = anySize ? entries[0].size : length;
  if (!(length > 0 && length <= 0x10000)) return false;
  const val = new Int16Array(length).fill(-1);
  for (const b of (c.loadedImage?.blocks ?? [])) {
    if (!b || b.obj !== object || b.space === 'mem' || !b.data?.length) continue;
    for (let j = 0; j < b.data.length; j++) {
      const i = (b.offset ?? 0) + j;
      if (i >= 0 && i < length && (b.mask ? b.mask[j] === 0xff : b.complete !== false)) val[i] = b.data[j];
    }
  }
  return val.every((x) => x >= 0) && crc16Mcb(Uint8Array.from(val)) === entries[0].crc;
}

function mayDifferential(o, c, step, object) {
  return o.differential === true && step.dataFrom === 'image' && step.placeholder === undefined && c.baseSame.get(object) === true;
}

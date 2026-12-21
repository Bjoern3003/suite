import { OBJECT_TYPE, P, obj } from './profile-parts.mjs';

const FACTORY = [0xff, 0xff, 0xff, 0xff, 0xff, 0xff];
const R = (apci, bytes) => ({ replies: [{ apci, bytes }] });
const hex = (b) => Array.from(b, (v) => v.toString(16).toUpperCase().padStart(2, '0')).join('');
const unhex = (t) => Uint8Array.from({ length: t.length >> 1 }, (_, i) => parseInt(t.slice(i * 2, i * 2 + 2), 16));
const toBytes = (v) => (typeof v === 'string' ? Uint8Array.from({ length: 6 }, (_, i) => parseInt(v.replace(/[^0-9a-f]/gi, '').slice(i * 2, i * 2 + 2) || 'ff', 16)) : Uint8Array.from({ length: 6 }, (_, i) => v?.[i] ?? 0xff));

const RF_DIAG_MAX = 8;
export const rfRepeatCounterPid = () => P(74, 'rfBytes', 'UNSIGNED_CHAR', 1, { init: [0], write: 2 });
export const RF_SERIAL_TABLE_MAX = 8;
export const rfSerialTablePid = () => P(80, 'rfArray', 'GENERIC_06', 6, { max: RF_SERIAL_TABLE_MAX, write: 3 });
export const rfMediumObject = (index) => obj(index, OBJECT_TYPE.rfMedium, [
  P(51, 'rfBytes', 'GENERIC_01', 1, { init: [0], write: 2 }),
  P(56, 'rfDoa', 'GENERIC_06', 6, { write: 2 }),
  P(57, 'rfBytes', 'BINARY_INFORMATION', 1, { init: [0], write: 2 }),
  P(60, 'rfFunction', 'FUNCTION', 1, { write: 2 }),
  P(61, 'rfArray', 'GENERIC_03', 3, { max: RF_DIAG_MAX, write: 3 }),
  P(62, 'rfQuality', 'GENERIC_04', 4, { max: RF_DIAG_MAX }),
  P(63, 'rfFunction', 'FUNCTION', 1, { write: 2 }),
  P(75, 'rfConst', 'BITSET8', 1, { value: [0x01] }),
]);

export function rfDiagProbe(isCommand, data, side = null) {
  if (!isCommand) return { ok: true, bytes: [0x00, 0x00], broadcasts: [] };
  if (data.length !== 1 || data[0] !== 0x00) return { ok: false, bytes: null, broadcasts: [] };
  return { ok: true, bytes: [0x00, 0x00], broadcasts: [{ apci: 0x3db, bytes: [0x00, OBJECT_TYPE.rfMedium, 63, 0x00, 0x00], ...(side ? { side } : {}) }] };
}
export const rfDiagProbeReply = (isCommand, idx, data, side = null) => {
  const r = rfDiagProbe(isCommand, data, side);
  return r.ok ? { replies: [{ apci: 0x2c9, bytes: [idx, 63, ...r.bytes] }], ...(r.broadcasts.length ? { broadcasts: r.broadcasts } : {}) } : R(0x2c9, [idx, 63]);
};
export const rfDiagProbeExtReply = (isCommand, head, data, side = null) => {
  const r = rfDiagProbe(isCommand, data, side);
  return r.ok ? { replies: [{ apci: 0x1d6, bytes: [...head, ...r.bytes] }], ...(r.broadcasts.length ? { broadcasts: r.broadcasts } : {}) } : R(0x1d6, [...head, 0xfe]);
};

export const LL_TIMEOUTS = [5600, 2600, 14600, 0xffffffff, 0xffffffff].flatMap((v) => [v >>> 24, (v >>> 16) & 0xff, (v >>> 8) & 0xff, v & 0xff]);
const MULTI_PROPS = [
  P(52, 'rfConst', 'BITSET8', 1, { value: [0x0d] }),
  P(53, 'rfBytes', 'GENERIC_01', 1, { init: [0x02], write: 2 }),
  P(76, 'rfArray', 'GENERIC_11', 11, { max: 255, write: 2 }),
  P(77, 'rfArray', 'GENERIC_03', 3, { max: 255, write: 2 }),
  P(88, 'rfBytes', 'BINARY_INFORMATION', 1, { init: [0], write: 2 }),
  P(89, 'rfConst', 'ENUM8', 1, { value: [0x00] }),
  P(92, 'rfBytes', 'BITSET8', 1, { init: [0], write: 3 }),
  P(93, 'rfArray', 'GENERIC_02', 2, { max: 16, write: 2 }),
  P(94, 'rfArray', 'GENERIC_10', 10, { max: 16, write: 2 }),
  P(96, 'rfBytes', 'UNSIGNED_LONG', 4, { max: 5, init: LL_TIMEOUTS, write: 2, fixedCount: true }),
];
const RESET_PIDS = [51, 53, 57, 61, 76, 77, 88, 92, 93, 94, 96];
const RESET_PIDS_02 = [74, 80];
const legacyHex = (k, v) => (typeof v === 'string' && /:92$/.test(k) && v.length === 4 ? v.slice(0, 2) : v);

export function domainService(apci, a, { prog, serial, get, set }) {
  const snOk = (from) => a.length >= from + 6 && serial.every((x, i) => x === a[from + i]);
  const write = (bytes) => { if (bytes.every((x) => x === 0)) return { result: null, changed: false };
    set(Uint8Array.from(bytes)); return { result: null, changed: true }; };
  switch (apci) {
    case 0x3e0: return prog && a.length === 7 ? write(a.subarray(1, 7)) : { result: null, changed: false };
    case 0x3e1: return { result: prog ? { replies: [{ apci: 0x3e2, bytes: [...get()], system: true }] } : null, changed: false };
    case 0x3e3: case 0x3e2: case 0x3ed: return { result: null, changed: false };
    case 0x3ec: return { result: a.length === 7 && snOk(1) ? { replies: [{ apci: 0x3ed, bytes: [...serial, ...get()], system: true }] } : null, changed: false };
    case 0x3ee: return a.length === 13 && snOk(1) ? write(a.subarray(7, 13)) : { result: null, changed: false };
    default: return undefined;
  }
}

export function createRfObject({ touch, opts = {} }) {
  const doa = toBytes(opts.doa ?? FACTORY);
  const store = new Map();
  const arrays = new Map();
  const resets = new Map();
  let rfIndex = null;
  const unidir = !!opts.unidirectional;
  let retransmitBytes = null;
  let limitBytes = null;
  let serialTable = null;

  function bindProp(o, spec, p) {
    switch (spec.kind) {
      case 'rfDoa':
        rfIndex = o.index;
        p.get = () => doa;
        p.set = (b) => { doa.set(b); touch(); return true; };
        return p;
      case 'rfConst': { const v = spec.pid === 75 && opts.rfMulti ? [0x03] : spec.value; p.get = () => Uint8Array.from(v); return p; }
      case 'rfQuality': {
        const k61 = `${o.index}:61`;
        p.count = () => arrays.get(k61)?.n ?? 0;
        p.get = () => new Uint8Array(spec.size * spec.max);
        return p;
      }
      case 'rfBytes': {
        const k = `${o.index}:${spec.pid}`;
        const max = spec.max ?? 1;
        const init = spec.pid === 51 && opts.rfMulti ? [1] : spec.init;
        const full = init?.length === spec.size * max;
        const fresh = () => Uint8Array.from({ length: spec.size * max }, (_, i) => (full ? init[i] : init?.[i % spec.size]) ?? 0);
        const bytes = store.get(k) ?? fresh();
        store.set(k, bytes);
        if (spec.pid === 57 && o.type === OBJECT_TYPE.rfMedium) { retransmitBytes = bytes; if (opts.retransmitter) bytes[0] = 1; }
        if (spec.pid === 74 && o.type === OBJECT_TYPE.device) limitBytes = bytes;
        resets.set(k, () => bytes.set(fresh()));
        p.count = () => max;
        p.get = () => bytes;
        p.set = (b, start) => { bytes.set(b, (start - 1) * spec.size); touch(); return true; };
        return p;
      }
      case 'rfArray': {
        const k = `${o.index}:${spec.pid}`;
        const arr = arrays.get(k) ?? { n: 0, max: spec.max, bytes: new Uint8Array(spec.size * spec.max) };
        arrays.set(k, arr);
        if (spec.pid === 80 && o.type === OBJECT_TYPE.device) {
          serialTable = arr;
          const start = (opts.serialTable ?? []).map(toBytes).slice(0, spec.max);
          start.forEach((b, i) => arr.bytes.set(b, i * spec.size));
          arr.n = start.length;
        }
        resets.set(k, () => { arr.n = 0; arr.bytes.fill(0); });
        p.count = () => arr.n;
        p.get = () => arr.bytes;
        p.set = (b, start) => { arr.bytes.set(b, (start - 1) * spec.size); arr.n = Math.max(arr.n, start - 1 + b.length / spec.size); touch(); return true; };
        p.setLength = (n) => { if (n > spec.max) return false; arr.n = n; arr.bytes.fill(0, n * spec.size); touch(); return true; };
        return p;
      }
      case 'rfFunction': rfIndex = o.index; p.count = () => 0; p.get = () => new Uint8Array(0); return p;
      default: return null;
    }
  }
  function addMultiProps(objects) {
    if (!opts.rfMulti || rfIndex === null) return;
    const o = objects[rfIndex];
    for (const spec of MULTI_PROPS) {
      const p = { spec, pid: spec.pid, size: spec.size, max: spec.max, count: () => 1, get: () => new Uint8Array(spec.size), set: null, control: null };
      o.props.set(spec.pid, bindProp(o, spec, p));
    }
  }

  function bidir(isCommand, data) {
    if (isCommand && data.length !== 1) return [0xff, 0xff, 0xff];
    return [0x00, 0xff, 0xff];
  }
  const api = {};
  function functionProperty(isCommand, a) {
    if (rfIndex === null || a.length < 3 || a[1] !== rfIndex || (a[2] !== 60 && a[2] !== 63)) return undefined;
    if (a[2] === 63) return rfDiagProbeReply(isCommand, a[1], [...a.subarray(3)]);
    return R(0x2c9, [a[1], a[2], ...api.pid60(isCommand, [...a.subarray(3)])]);
  }
  function functionExt(isCommand, a) {
    if (rfIndex === null || a.length < 6) return undefined;
    const type = (a[1] << 8) | a[2];
    const inst = (a[3] << 4) | (a[4] >> 4);
    const pid = ((a[4] & 15) << 8) | a[5];
    if (type !== OBJECT_TYPE.rfMedium || inst !== 1 || (pid !== 60 && pid !== 63)) return undefined;
    if (pid === 63) return rfDiagProbeExtReply(isCommand, a.subarray(1, 6), [...a.subarray(6)]);
    return R(0x1d6, [a[1], a[2], a[3], a[4], a[5], ...api.pid60(isCommand, [...a.subarray(6)])]);
  }
  function systemNetworkWrite(value) { api.pid60(true, [...value]); }

  return Object.assign(api, {
    unidir, bindProp, addMultiProps, functionProperty, functionExt, systemNetworkWrite, pid60: bidir,
    doa: () => doa,
    setDoa(b) { doa.set(b); touch(); },
    retransmitter: () => !!retransmitBytes && (retransmitBytes[0] & 0x01) === 1,
    repeatLimit: () => limitBytes?.[0] ?? 0,
    knowsSerial(sn) {
      if (!serialTable || !sn || sn.length !== 6 || [...sn].every((x) => x === 0)) return false;
      for (let i = 0; i < serialTable.n; i++) if (sn.every((x, j) => serialTable.bytes[i * 6 + j] === x)) return true;
      return false;
    },
    eraseDoa() { doa.set(FACTORY); },
    exportState: () => ({ doa: hex(doa), props: Object.fromEntries([...store].map(([k, v]) => [k, hex(v)])), ...(arrays.size ? { arrays: Object.fromEntries([...arrays].map(([k, v]) => [k, { n: v.n, bytes: hex(v.bytes.subarray(0, v.n * (v.bytes.length / v.max))) }])) } : {}) }),
    restoreState(d, { dryRun = false } = {}) {
      if (d === null || typeof d !== 'object' || Array.isArray(d) || !/^[0-9a-f]{12}$/i.test(String(d.doa)) || (d.props !== undefined && (d.props === null || typeof d.props !== 'object'))) throw new TypeError('RF-Zustand: ungültige Werte');
      if (d.arrays !== undefined && (d.arrays === null || typeof d.arrays !== 'object' || Array.isArray(d.arrays))) throw new TypeError('RF-Zustand: ungültige Werte');
      for (const [k, raw] of Object.entries(d.props ?? {})) { const v = legacyHex(k, raw); if (store.has(k) && (typeof v !== 'string' || /[^0-9a-f]/i.test(v) || v.length !== store.get(k).length * 2)) throw new RangeError(`RF-Zustand: Eigenschaft ${k} passt nicht`); }
      for (const [k, e] of Object.entries(d.arrays ?? {})) {
        const a = arrays.get(k);
        const size = a ? a.bytes.length / a.max : 0;
        if (a && (e === null || typeof e !== 'object' || !Number.isInteger(e.n) || e.n < 0 || e.n > a.max || typeof e.bytes !== 'string' || /[^0-9a-f]/i.test(e.bytes) || e.bytes.length % (size * 2) !== 0
          || e.bytes.length < e.n * size * 2 || e.bytes.length > a.bytes.length * 2)) throw new RangeError(`RF-Zustand: Eigenschaft ${k} passt nicht`);
      }
      if (dryRun) return;
      doa.set(unhex(d.doa));
      for (const [k, raw] of Object.entries(d.props ?? {})) if (store.has(k)) store.get(k).set(unhex(legacyHex(k, raw)));
      for (const [k, e] of Object.entries(d.arrays ?? {})) { const a = arrays.get(k); if (a) { a.n = e.n; a.bytes.fill(0); a.bytes.set(unhex(e.bytes)); } }
    },
    factoryNew() { doa.set(FACTORY); for (const r of resets.values()) r(); },
    eraseDefaults(code = 2) { for (const [k, r] of resets) { const pid = Number(k.split(':')[1]); if (RESET_PIDS.includes(pid) || (code === 2 && RESET_PIDS_02.includes(pid))) r(); } },
    onRestart() {},
  });
}

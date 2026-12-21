import { fdskOf, fdskBytes, serialBytes } from './fdsk.mjs';
import { SEQ_MAX, seqBytes, seqOf, toHexText } from '../../bridge/server-secure.mjs';

export const SECURITY_OBJECT_TYPE = 17;

export const SECURITY_PROPS = [
  { pid: 1, name: 'PID_OBJECT_TYPE', pdt: 'UNSIGNED_INT', size: 2, policy: ['3FF', '0CC'] },
  { pid: 5, name: 'PID_LOAD_STATE_CONTROL', pdt: 'CONTROL', size: 1, policy: ['15F', '04C'], viaLsm: true },
  { pid: 51, name: 'PID_SECURITY_MODE', pdt: 'FUNCTION', size: 1, policy: ['15F', '04C'], fn: true },
  { pid: 52, name: 'PID_P2P_KEY_TABLE', pdt: 'GENERIC_20', size: 20, policy: ['00C', '00C'], array: 'maxP2p' },
  { pid: 53, name: 'PID_GRP_KEY_TABLE', pdt: 'GENERIC_18', size: 18, policy: ['00C', '00C'], array: 'maxGroup' },
  { pid: 54, name: 'PID_SECURITY_INDIVIDUAL_ADDRESS_TABLE', pdt: 'GENERIC_08', size: 8, policy: ['00C', '00C'], array: 'maxIa' },
  { pid: 55, name: 'PID_SECURITY_FAILURES_LOG', pdt: 'FUNCTION', size: 1, policy: ['1FF', '0CC'], fn: true },
  { pid: 56, name: 'PID_TOOL_KEY', pdt: 'GENERIC_16', size: 16, policy: ['008', '008'] },
  { pid: 57, name: 'PID_SECURITY_REPORT', pdt: 'BITSET8', size: 1, policy: ['1FF', '0CC'] },
  { pid: 58, name: 'PID_SECURITY_REPORT_CONTROL', pdt: 'BINARY_INFORMATION', size: 1, policy: ['00C', '00C'] },
  { pid: 59, name: 'PID_SEQUENCE_NUMBER_SENDING', pdt: 'GENERIC_06', size: 6, policy: ['00C', '00C'] },
  { pid: 60, name: 'PID_ZONE_KEY_TABLE', pdt: 'GENERIC_19', size: 19, policy: ['00C', '00C'], array: 'maxZone' },
  { pid: 61, name: 'PID_GO_SECURITY_FLAGS', pdt: 'GENERIC_01', size: 1, policy: ['00C', '00C'], array: 'maxGo' },
];
const PROP = new Map(SECURITY_PROPS.map((p) => [p.pid, p]));
const TABLES = { 52: 'p2p', 53: 'group', 54: 'ia', 60: 'zone', 61: 'goFlags' };

export function allowedByPolicy(code, { securityMode = false, client = 'plain', conf = false } = {}) {
  const plain = client === 'plain';
  const ac = !plain && conf;
  switch (String(code).toUpperCase()) {
    case '3FF': return true;
    case '1FF': return !plain || !securityMode;
    case '0CC': return !securityMode || ac;
    case '04C': return !securityMode || (client === 'tool' && conf);
    case '15F': return !plain && (!securityMode || ac);
    case '00C': return ac;
    case '008': return client === 'tool' && conf;
    default: return false;
  }
}

export class SecurityStateError extends Error {
  constructor(message) { super(message); this.name = 'SecurityStateError'; }
}

export const FACTORY_SEQ = 1;
export const FAILURE_HISTORY = 8;
const COUNTER_MAX = 0xffff;
const ERROR_TYPE = { seq: 0x02, crypto: 0x03, access: 0x04 };
const RESEED_STEP = 20;

const factoryState = (seqInit) => ({
  securityMode: false,
  toolKey: null,
  tables: { p2p: [], group: [], ia: [], zone: [], goFlags: [] },
  seqInit,
  seqSend: seqInit,
  seqExhausted: false,
  toolSeq: 0,
  failures: { seq: 0, crypto: 0, access: 0, last: [] },
  report: 0,
  reportControl: 0,
});

export function createSecurityObject({ serial, fdsk: fdskGiven = null, maxP2p = 0, maxGroup = 0, maxIa = 0, maxZone = 0, maxGo = 0, isLoaded = () => true, initialSeq = FACTORY_SEQ } = {}) {
  const sn = serialBytes(serial);
  let fdsk = fdskGiven ? fdskBytes(fdskGiven) : fdskOf(sn);
  if (!Number.isInteger(initialSeq) || initialSeq < 1 || initialSeq > 255) throw new RangeError('Startwert der Sendesequenznummer: 1…255');
  const limits = { maxP2p, maxGroup, maxIa, maxZone, maxGo };
  let st = factoryState(initialSeq);
  const listeners = new Set();
  const changed = () => { for (const fn of listeners) fn(); };

  const sec = { type: SECURITY_OBJECT_TYPE, serial: sn, limits, props: SECURITY_PROPS };
  sec.onChange = (fn) => { listeners.add(fn); return () => listeners.delete(fn); };

  Object.defineProperties(sec, {
    securityMode: { get: () => st.securityMode },
    fdskActive: { get: () => st.toolKey === null },
    seqSend: { get: () => st.seqSend },
    seqExhausted: { get: () => st.seqExhausted },
    toolSeq: { get: () => st.toolSeq },
    loaded: { get: () => Boolean(isLoaded()) },
    failures: { get: () => ({ ...st.failures, last: st.failures.last.map((e) => ({ ...e })) }) },
    report: { get: () => st.report },
    reportControl: { get: () => st.reportControl },
  });
  sec.toolKeyActive = () => Uint8Array.from(st.toolKey ?? fdsk);
  sec.fdsk = () => Uint8Array.from(fdsk);
  sec.setFdsk = (bytes) => { fdsk = fdskBytes(bytes); };
  sec.setSerial = (value) => { sn.set(serialBytes(value)); };
  sec.setToolSeq = (n) => { if (n !== st.toolSeq) { st.toolSeq = n; changed(); } };
  sec.advanceSeq = () => {
    if (st.seqSend >= SEQ_MAX) st.seqExhausted = true; else st.seqSend += 1;
    changed();
  };
  sec.raiseSeqSend = (n) => { if (n > st.seqSend && n <= SEQ_MAX) { st.seqSend = n; st.seqExhausted = false; changed(); } };

  const table = (name) => (sec.loaded ? st.tables[name] : []);
  const u16 = (e, i) => (e[i] << 8) | e[i + 1];
  sec.iaEntry = (ia) => {
    const list = table('ia');
    for (let i = 0; i < list.length; i++) if (u16(list[i], 0) === ia) return { index: i + 1, ia, lastValid: seqOf(list[i], 2) };
    return null;
  };
  sec.setLastValid = (index, seq) => {
    const e = st.tables.ia[index - 1];
    if (!e) return;
    e.set(seqBytes(seq), 2);
    changed();
  };
  sec.p2pKey = (iaIndex) => { const e = table('p2p').find((x) => u16(x, 0) === iaIndex); return e ? Uint8Array.from(e.subarray(2, 18)) : null; };
  sec.p2pRoles = (iaIndex) => { const e = table('p2p').find((x) => u16(x, 0) === iaIndex); return e ? u16(e, 18) : 0; };
  sec.groupKey = (gaIndex) => { const e = table('group').find((x) => u16(x, 0) === gaIndex); return e ? Uint8Array.from(e.subarray(2, 18)) : null; };
  sec.groupIndexes = () => table('group').map((x) => u16(x, 0));
  sec.p2pPartners = () => table('p2p').map((x) => { const iaIndex = u16(x, 0); const e = table('ia')[iaIndex - 1]; return e ? { ia: u16(e, 0), iaIndex, key: Uint8Array.from(x.subarray(2, 18)) } : null; }).filter(Boolean);
  sec.goFlags = (goIndex) => { const e = st.tables.goFlags[goIndex - 1]; const v = e ? e[0] : 0; return { auth: (v & 0x01) !== 0, conf: (v & 0x02) !== 0, raw: v }; };

  sec.logFailure = (type, { ia = 0, seq = 0, local = false } = {}) => {
    if (!(type in ERROR_TYPE)) throw new TypeError(`unbekannte Fehlerart ${type}`);
    const f = st.failures;
    f[type] = Math.min(COUNTER_MAX, f[type] + 1);
    f.last.unshift(local ? { ia, seq, type: ERROR_TYPE[type], local: true } : { ia, seq, type: ERROR_TYPE[type] });
    f.last.length = Math.min(f.last.length, FAILURE_HISTORY);
    st.report |= 0x01;
    changed();
  };

  const maxOf = (p) => (p.array ? limits[p.array] : 1);
  sec.describe = (pid) => { const p = PROP.get(pid); return p ? { ...p, max: maxOf(p), writable: !p.fn && pid !== 1 && !p.viaLsm } : null; };
  sec.allowed = (pid, { write = false, client = 'plain', conf = false } = {}) => {
    const p = PROP.get(pid);
    return p ? allowedByPolicy(p.policy[write ? 0 : 1], { securityMode: st.securityMode, client, conf }) : false;
  };

  function valueOf(pid) {
    switch (pid) {
      case 1: return [Uint8Array.of(0, SECURITY_OBJECT_TYPE)];
      case 57: return [Uint8Array.of(st.report)];
      case 58: return [Uint8Array.of(st.reportControl)];
      case 59: return [seqBytes(st.seqSend)];
      default: return TABLES[pid] ? st.tables[TABLES[pid]] : null;
    }
  }

  sec.read = (pid, start, count) => {
    const p = PROP.get(pid);
    if (!p || p.fn || p.viaLsm) return { error: 'void' };
    if (pid === 56) return { error: 'denied' };
    const list = valueOf(pid);
    if (start === 0) return count === 1 ? { data: Uint8Array.of(list.length >> 8, list.length & 0xff) } : { error: 'void' };
    if (count < 1 || start < 1 || start - 1 + count > list.length) return { error: 'void' };
    const out = new Uint8Array(count * p.size);
    for (let i = 0; i < count; i++) out.set(list[start - 1 + i], i * p.size);
    return { data: out };
  };

  sec.write = (pid, start, count, data) => {
    const p = PROP.get(pid);
    if (!p || p.fn || p.viaLsm || pid === 1) return { error: 'void' };
    const bytes = Uint8Array.from(data);
    if (TABLES[pid]) {
      const list = st.tables[TABLES[pid]];
      const max = maxOf(p);
      if (start === 0) {
        if (count !== 1 || bytes.length !== 2) return { error: 'type' };
        const n = (bytes[0] << 8) | bytes[1];
        if (n > max) return { error: 'value' };
        while (list.length > n) list.pop();
        while (list.length < n) list.push(new Uint8Array(p.size));
        changed();
        return { ok: true };
      }
      if (count < 1 || start < 1 || start - 1 + count > max) return { error: 'void' };
      if (bytes.length !== count * p.size) return { error: 'type' };
      while (list.length < start - 1) list.push(new Uint8Array(p.size));
      for (let i = 0; i < count; i++) list[start - 1 + i] = bytes.slice(i * p.size, (i + 1) * p.size);
      changed();
      return { ok: true };
    }
    if (start !== 1 || count !== 1) return { error: 'void' };
    if (bytes.length !== p.size) return { error: 'type' };
    switch (pid) {
      case 56: st.toolKey = bytes; break;
      case 57: st.report = bytes[0]; break;
      case 58: if (bytes[0] > 1) return { error: 'value' }; st.reportControl = bytes[0]; break;
      case 59: {
        const n = seqOf(bytes);
        if (n === 0) return { error: 'value' };
        st.seqSend = n;
        st.seqExhausted = false;
        break;
      }
      default: return { error: 'void' };
    }
    changed();
    return { ok: true };
  };

  sec.functionCommand = (pid, bytes) => {
    const b = Array.from(bytes);
    if (pid === 51) {
      if (b.length < 2) return [0xf8, 0x00];
      if (b[1] !== 0x00) return [0xf2, b[1]];
      if (b[0] !== 0x00 || b.length !== 3 || b[2] > 1) return [0xf8, b[1]];
      if (st.securityMode !== (b[2] === 1)) { st.securityMode = b[2] === 1; changed(); }
      return [0x00, 0x00];
    }
    if (pid === 55) {
      if (b.length < 2) return [0xf8, 0x00];
      if (b[1] !== 0x00) return [0xf2, b[1]];
      if (b[0] !== 0x00 || b.length !== 3 || b[2] !== 0x00) return [0xf8, b[1]];
      st.failures = { seq: 0, crypto: 0, access: 0, last: [] };
      changed();
      return [0x00, 0x00];
    }
    return null;
  };

  sec.functionState = (pid, bytes) => {
    const b = Array.from(bytes);
    if (pid === 51) {
      if (b.length < 2) return [0xf8, 0x00];
      if (b[1] !== 0x00) return [0xf2, b[1]];
      if (b[0] !== 0x00 || b.length !== 2) return [0xf8, b[1]];
      return [0x00, 0x00, st.securityMode ? 1 : 0];
    }
    if (pid === 55) {
      if (b.length < 3) return [0xf8, b[1] ?? 0x00];
      if (b[1] !== 0x00 && b[1] !== 0x01) return [0xf2, b[1]];
      if (b[0] !== 0x00 || b.length !== 3) return [0xf8, b[1]];
      const f = st.failures;
      if (b[1] === 0x00) {
        if (b[2] !== 0x00) return [0xf8, 0x00];
        return [0x00, 0x00, 0x00, 0x00, 0x00, f.seq >> 8, f.seq & 0xff, f.crypto >> 8, f.crypto & 0xff, f.access >> 8, f.access & 0xff];
      }
      const e = f.last[b[2]];
      if (!e) return [0xf8, 0x01];
      return [0x00, 0x01, b[2], e.ia >> 8, e.ia & 0xff, 0x00, 0x00, 0x00, ...seqBytes(e.seq), e.type];
    }
    return null;
  };

  sec.masterReset = (code) => {
    const full = code === 2 || code === 'local';
    const without = code === 7;
    if (!full && !without && code !== 6) return false;
    const t = st.tables;
    if (full || without) { t.p2p = []; t.ia = []; st.failures = { seq: 0, crypto: 0, access: 0, last: [] }; st.reportControl = 0; }
    t.group = []; t.zone = []; t.goFlags = []; st.report = 0;
    if (full) {
      st.securityMode = false;
      st.toolKey = null;
      st.toolSeq += RESEED_STEP;
      if (st.seqSend >= 0xff0000000000) {
        st.seqInit = st.seqInit + RESEED_STEP < 0x100000000 ? st.seqInit + RESEED_STEP : FACTORY_SEQ;
        st.seqSend = st.seqInit;
        st.seqExhausted = false;
      }
    }
    changed();
    return true;
  };

  sec.toJSON = () => ({
    version: 1,
    securityMode: st.securityMode,
    toolKey: st.toolKey ? toHexText(st.toolKey).toUpperCase() : null,
    tables: Object.fromEntries(Object.entries(st.tables).map(([k, list]) => [k, list.map((e) => toHexText(e).toUpperCase())])),
    seqInit: st.seqInit,
    seqSend: st.seqSend,
    ...(st.seqExhausted ? { seqExhausted: true } : {}),
    toolSeq: st.toolSeq,
    failures: { seq: st.failures.seq, crypto: st.failures.crypto, access: st.failures.access, last: st.failures.last.map((e) => (e.local ? { ia: e.ia, seq: e.seq, type: e.type, local: true } : { ia: e.ia, seq: e.seq, type: e.type })) },
    report: st.report,
    reportControl: st.reportControl,
  });
  sec.restore = (data) => { st = parseState(data, limits, st.seqInit); changed(); return sec; };
  return sec;
}

const SIZES = { p2p: 20, group: 18, ia: 8, zone: 19, goFlags: 1 };
const LIMIT_OF = { p2p: 'maxP2p', group: 'maxGroup', ia: 'maxIa', zone: 'maxZone', goFlags: 'maxGo' };
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isSeq = (v) => Number.isInteger(v) && v >= 0 && v <= SEQ_MAX;
const hexOf = (text, len, what) => {
  if (typeof text !== 'string' || text.length !== len * 2 || /[^0-9a-f]/i.test(text)) throw new SecurityStateError(`${what}: ${len} Oktette als Hex erwartet`);
  return Uint8Array.from({ length: len }, (_, i) => parseInt(text.slice(i * 2, i * 2 + 2), 16));
};

function parseState(data, limits, seqInit) {
  if (!isObj(data)) throw new SecurityStateError('Security-Zustand ist kein Objekt');
  if (data.version !== undefined && data.version !== 1) throw new SecurityStateError(`Security-Zustand: unbekannte Version ${data.version}`);
  const st = factoryState(seqInit);
  if (data.securityMode !== undefined) { if (typeof data.securityMode !== 'boolean') throw new SecurityStateError('securityMode: true/false erwartet'); st.securityMode = data.securityMode; }
  if (data.toolKey !== undefined && data.toolKey !== null) st.toolKey = hexOf(data.toolKey, 16, 'toolKey');
  if (data.tables !== undefined) {
    if (!isObj(data.tables)) throw new SecurityStateError('tables: Objekt erwartet');
    for (const [k, list] of Object.entries(data.tables)) {
      if (!(k in SIZES)) throw new SecurityStateError(`tables: unbekannte Tabelle ${k}`);
      if (!Array.isArray(list)) throw new SecurityStateError(`tables.${k}: Liste erwartet`);
      if (list.length > limits[LIMIT_OF[k]]) throw new SecurityStateError(`tables.${k}: mehr Einträge als das Gerät hat`);
      st.tables[k] = list.map((h) => hexOf(h, SIZES[k], `tables.${k}`));
    }
  }
  for (const k of ['seqInit', 'seqSend', 'toolSeq']) {
    if (data[k] === undefined) continue;
    if (!isSeq(data[k])) throw new SecurityStateError(`${k}: Zahl 0…2^48-1 erwartet`);
    st[k] = data[k];
  }
  if (data.seqInit !== undefined && data.seqSend === undefined) st.seqSend = st.seqInit;
  if (st.seqSend === 0) throw new SecurityStateError('seqSend darf nicht 0 sein');
  if (data.seqExhausted !== undefined) { if (typeof data.seqExhausted !== 'boolean') throw new SecurityStateError('seqExhausted: true/false erwartet'); st.seqExhausted = data.seqExhausted; }
  if (data.failures !== undefined) {
    const f = data.failures;
    if (!isObj(f)) throw new SecurityStateError('failures: Objekt erwartet');
    for (const k of ['seq', 'crypto', 'access']) {
      if (f[k] === undefined) continue;
      if (!Number.isInteger(f[k]) || f[k] < 0 || f[k] > COUNTER_MAX) throw new SecurityStateError(`failures.${k}: Zähler 0…65535 erwartet`);
      st.failures[k] = f[k];
    }
    if (f.last !== undefined) {
      if (!Array.isArray(f.last) || f.last.length > FAILURE_HISTORY) throw new SecurityStateError('failures.last: Liste erwartet');
      st.failures.last = f.last.map((e) => {
        if (!isObj(e) || !Number.isInteger(e.ia) || e.ia < 0 || e.ia > 0xffff || !isSeq(e.seq) || ![2, 3, 4].includes(e.type)) throw new SecurityStateError('failures.last: Eintrag ungültig');
        if (e.local !== undefined && e.local !== true) throw new SecurityStateError('failures.last: local nur true erlaubt');
        return e.local ? { ia: e.ia, seq: e.seq, type: e.type, local: true } : { ia: e.ia, seq: e.seq, type: e.type };
      });
    }
  }
  for (const k of ['report', 'reportControl']) {
    if (data[k] === undefined) continue;
    if (!Number.isInteger(data[k]) || data[k] < 0 || data[k] > (k === 'report' ? 0xff : 1)) throw new SecurityStateError(`${k}: Wert ungültig`);
    st[k] = data[k];
  }
  return st;
}

export const restoreSecurityObject = (sec, data) => sec.restore(data);

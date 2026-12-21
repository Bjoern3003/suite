import { N_ } from '../bridge/editor-core.mjs';
import { makeError } from './errors.mjs';
import { parseIa, parseGa, parseLine } from '../bus/addresses.mjs';
import { defaultTunnelIas, routerTunnelIas } from '../bus/topology.mjs';
import { COUPLER_TYPE_NAMES } from '../device/profiles-coupler.mjs';
import { RF_INTERFACE_APDU, RF_INTERFACE_TUNNELS } from './rf-interface.mjs';

export const FORMAT = 'openknx-virtual';
export const FORMAT_VERSION = 1;
export const DEFAULT_AREA = 14;
export const KINDS = ['line', 'area', 'segment', 'ipRouter'];
export const PRELOADS = ['loaded', 'factory'];
export const STYLES = ['legacy', 'new'];
export const COUPLER_TYPES_CONFIG = COUPLER_TYPE_NAMES;
export const MEDIA = ['TP', 'RF'];
export const FACTORY_IA = 0xffff;
export const MAX_SEGMENTS = 16;
export const MAX_TUNNELS = 16;

const TOP_KEYS = ['format', 'formatVersion', 'name', 'area', 'sendLimit', 'backboneKey', 'products', 'interface', 'interfaces', 'externPorts', 'lines', 'couplers', 'devices', 'comment'];
export const INTERFACE_KINDS = ['rf'];
const IFACES_KEYS = ['id', 'kind', 'line', 'segment', 'ia', 'serial', 'tunnels', 'endpoint', 'maxApdu', 'name', 'cell', 'comment'];
const EXTERN_PORT_KEYS = ['line', 'segment', 'port', 'active', 'comment'];
const PRODUCTS_KEYS = ['manifest', 'comment'];
const INTERFACE_KEYS = ['host', 'port', 'line', 'ia', 'tunnels', 'maxApdu', 'name', 'comment'];
const LINE_KEYS = ['id', 'segments', 'medium', 'media', 'domain', 'comment'];
const COUPLER_KEYS = ['id', 'kind', 'mask', 'product', 'ia', 'serial', 'fdsk', 'tunnels', 'endpoint', 'preload', 'gas', 'segments', 'line', 'style', 'couplerType', 'maxApdu', 'cell', 'rfTranslation', 'faults', 'comment'];
const DEVICE_KEYS = ['id', 'line', 'segment', 'mask', 'product', 'serial', 'fdsk', 'ia', 'projectIa', 'preload', 'tunnels', 'endpoint', 'maxApdu', 'unidirectional', 'functionTest', 'symbolStore', 'retransmitter', 'cell', 'serialTable', 'groupAddressing', 'switches', 'faults', 'comment'];
const RF_TRANSLATION_KEYS = ['number', 'entries', 'comment'];
const RF_ENTRY_KEYS = ['serial', 'bank', 'index', 'comment'];
export const GROUP_ADDRESSING = ['domain', 'serial'];
export const RF_COUPLER_NUMBER_MAX = 3;
export const RF_INDEX_MAX = 63;
export const RF_BANK_MAX = 0xfff;
export const SERIAL_TABLE_MAX = 8;
const ENDPOINT_KEYS = ['port', 'name', 'mac', 'core', 'tunnelling', 'maxApdu', 'comment'];
const PRODUCT_KEYS = ['file', 'appId', 'productId', 'comment'];

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isInt = (v, min, max) => Number.isInteger(v) && v >= min && v <= max;
export const MAX_APDU_MIN = 15;
export const MAX_APDU_MAX = 254;

function apduField(obj, base, e) {
  const v = obj.maxApdu;
  if (v === undefined || v === null) return null;
  if (!isInt(v, MAX_APDU_MIN, MAX_APDU_MAX)) { e(`${base}.maxApdu`, N_('Die größte APDU muss eine ganze Zahl von {min} bis {max} sein'), { min: MAX_APDU_MIN, max: MAX_APDU_MAX }); return undefined; }
  return v;
}

const legacyEndpointApdu = (own, endpoint) => (own !== null && own !== undefined ? own : isObject(endpoint) && isInt(endpoint.maxApdu, MAX_APDU_MIN, MAX_APDU_MAX) ? endpoint.maxApdu : null);

export function parseMask(v) {
  if (Number.isInteger(v)) return v >= 0 && v <= 0xffff ? v : null;
  const m = /^(?:0x)?([0-9a-f]{1,4})$/i.exec(String(v ?? '').trim());
  return m ? parseInt(m[1], 16) : null;
}

export function normalizeSerial(v) {
  if (typeof v !== 'string') return null;
  const s = v.trim().replace(/[\s:_-]/g, '');
  return /^[0-9a-f]{12}$/i.test(s) ? s.toUpperCase() : null;
}

function domainText(v, path, e) {
  const hex = normalizeSerial(v);
  if (hex === null) { e(path, N_('Die Domänenadresse „{value}“ muss aus 12 Hexziffern bestehen (z. B. 00FA:00000001)'), { value: String(v) }); return undefined; }
  if (!serialUsable(hex)) { e(path, N_('Die Domänenadresse {domain} ist nicht verwendbar: 0000:00000000 ist ungültig, FFFF:FFFFFFFF ist der Werkszustand'), { domain: hex }); return undefined; }
  return hex;
}

export const serialUsable = (hex12) => !/^0+$/.test(hex12) && !/^F+$/i.test(hex12);

export function normalizeLineId(v) {
  if (typeof v !== 'string') return null;
  try { const n = parseLine(v); return `${n >> 12}.${(n >> 8) & 15}`; } catch { return null; }
}

function collector() {
  const errors = [];
  return { errors, e: (path, text, params) => errors.push(makeError(path, text, params)) };
}

function unknownKeys(obj, allowed, base, e) {
  for (const k of Object.keys(obj)) if (!allowed.includes(k)) e(base ? `${base}.${k}` : k, N_('Unbekanntes Feld „{name}“'), { name: k });
}

function str(obj, key, base, e, { required = false } = {}) {
  const v = obj[key];
  const path = `${base}.${key}`;
  if (v === undefined || v === null) { if (required) e(path, N_('Pflichtfeld fehlt')); return undefined; }
  if (typeof v !== 'string') { e(path, N_('Muss ein Text sein')); return undefined; }
  return v;
}

function cellField(obj, base, e) {
  const v = obj.cell;
  if (v === undefined || v === null) return null;
  const path = `${base}.cell`;
  const list = Array.isArray(v) ? v : [v];
  if (!list.length || list.some((x) => typeof x !== 'string' || x.trim() === '')) { e(path, N_('Die Funkzelle ist ein Name oder eine Liste von Namen (nicht leer)')); return null; }
  const names = list.map((x) => x.trim());
  if (new Set(names).size !== names.length) { e(path, N_('Die Funkzelle {cell} steht doppelt in der Liste'), { cell: names.find((x, i) => names.indexOf(x) !== i) }); return null; }
  return names;
}

function serialTableField(obj, base, e) {
  const v = obj.serialTable;
  if (v === undefined || v === null) return null;
  const path = `${base}.serialTable`;
  if (!Array.isArray(v)) { e(path, N_('Die Seriennummertabelle ist eine Liste von Seriennummern (je 12 Hexziffern)')); return undefined; }
  if (v.length > SERIAL_TABLE_MAX) { e(path, N_('Die Seriennummertabelle hat höchstens {max} Einträge'), { max: SERIAL_TABLE_MAX }); return undefined; }
  const out = [];
  let ok = true;
  v.forEach((x, k) => {
    const hex = normalizeSerial(x);
    if (hex === null || !serialUsable(hex)) { e(`${path}[${k}]`, N_('Die Seriennummer „{value}“ muss aus 12 Hexziffern bestehen (nicht nur 0 bzw. F)'), { value: String(x) }); ok = false; return; }
    if (out.includes(hex)) { e(`${path}[${k}]`, N_('Die Seriennummer {serial} steht doppelt in der Seriennummertabelle'), { serial: hex }); ok = false; return; }
    out.push(hex);
  });
  return ok ? out : undefined;
}

const SWITCH_KEYS = ['heapBase', 'mcbCtlValid', 'mcbCrcInvalid', 'mcbWrite', 'mcbRegion', 'allocBase', 'mcbAccess', 'mcbExtra', 'absentObjects'];
const SWITCH_ADDR_MAX = 0xffffff;
const SWITCH_REGION_MAX = 0x1000000;
const isOctets = (v) => Array.isArray(v) && v.every((b) => isInt(b, 0, 255));

export const FAULTS_LIMITS = { swallowFrom: 65535, swallowCount: 255, disconnectAfter: 65535, replyDelayMs: 60000 };
const FAULTS_KEYS = ['swallow', 'disconnectAfter', 'replyDelayMs'];

export function faultsField(obj, base, e) {
  const v = obj.faults;
  if (v === undefined || v === null) return null;
  const path = `${base}.faults`;
  if (!isObject(v)) { e(path, N_('Muss ein Objekt sein')); return undefined; }
  unknownKeys(v, FAULTS_KEYS, path, e);
  const out = {};
  let ok = true;
  const bad = (p, min, max) => { e(p, N_('Muss eine ganze Zahl von {min} bis {max} sein'), { min, max }); ok = false; };
  const scalar = (key, min, max) => {
    if (v[key] === undefined || v[key] === null) return;
    if (isInt(v[key], min, max)) out[key] = v[key]; else bad(`${path}.${key}`, min, max);
  };
  if (v.swallow !== undefined && v.swallow !== null) {
    const p = `${path}.swallow`;
    if (!isObject(v.swallow)) { e(p, N_('Muss ein Objekt sein')); ok = false; } else {
      unknownKeys(v.swallow, ['from', 'count'], p, e);
      const from = v.swallow.from;
      const count = v.swallow.count;
      const fromOk = isInt(from, 1, FAULTS_LIMITS.swallowFrom);
      const countOk = isInt(count, 1, FAULTS_LIMITS.swallowCount);
      if (!fromOk) bad(`${p}.from`, 1, FAULTS_LIMITS.swallowFrom);
      if (!countOk) bad(`${p}.count`, 1, FAULTS_LIMITS.swallowCount);
      if (fromOk && countOk) out.swallow = { from, count };
    }
  }
  scalar('disconnectAfter', 0, FAULTS_LIMITS.disconnectAfter);
  scalar('replyDelayMs', 1, FAULTS_LIMITS.replyDelayMs);
  if (!ok) return undefined;
  return Object.keys(out).length ? out : null;
}

function switchesField(obj, base, e) {
  const v = obj.switches;
  if (v === undefined || v === null) return null;
  const path = `${base}.switches`;
  if (!isObject(v)) { e(path, N_('Muss ein Objekt sein')); return undefined; }
  unknownKeys(v, SWITCH_KEYS, path, e);
  const out = {};
  let ok = true;
  const bad = (p, text, params) => { e(p, text, params); ok = false; };
  const scalar = (key, min, max) => {
    if (v[key] === undefined || v[key] === null) return;
    if (isInt(v[key], min, max)) out[key] = v[key]; else bad(`${path}.${key}`, N_('Muss eine ganze Zahl von {min} bis {max} sein'), { min, max });
  };
  scalar('heapBase', 0, SWITCH_ADDR_MAX); scalar('mcbCtlValid', 0, 255); scalar('mcbCrcInvalid', 0, 0xffff);
  if (v.mcbWrite !== undefined && v.mcbWrite !== null) { if (typeof v.mcbWrite === 'boolean') out.mcbWrite = v.mcbWrite; else bad(`${path}.mcbWrite`, N_('Muss true oder false sein')); }
  if (v.absentObjects !== undefined && v.absentObjects !== null) {
    const p = `${path}.absentObjects`;
    if (!Array.isArray(v.absentObjects)) bad(p, N_('Muss eine Liste sein'));
    else {
      const list = [];
      v.absentObjects.forEach((x, i) => { if (isInt(x, 1, 255)) { if (!list.includes(x)) list.push(x); } else bad(`${p}[${i}]`, N_('Muss eine ganze Zahl von {min} bis {max} sein'), { min: 1, max: 255 }); });
      out.absentObjects = list;
    }
  }
  const perLsm = (key, each) => {
    const m = v[key];
    if (m === undefined || m === null) return;
    const p = `${path}.${key}`;
    if (!isObject(m)) { bad(p, N_('Muss ein Objekt sein')); return; }
    const res = {};
    for (const [k, x] of Object.entries(m)) {
      if (!/^\d+$/.test(k) || !isInt(Number(k), 1, 255)) { bad(`${p}.${k}`, N_('Die LSM-Kennung muss eine ganze Zahl von {min} bis {max} sein'), { min: 1, max: 255 }); continue; }
      const r = each(x, `${p}.${k}`);
      if (r !== undefined) res[k] = r;
    }
    out[key] = res;
  };
  perLsm('allocBase', (x, p) => (isInt(x, 0, SWITCH_ADDR_MAX) ? x : void bad(p, N_('Muss eine ganze Zahl von {min} bis {max} sein'), { min: 0, max: SWITCH_ADDR_MAX })));
  perLsm('mcbAccess', (x, p) => (isInt(x, 0, 255) ? x : void bad(p, N_('Muss eine ganze Zahl von {min} bis {max} sein'), { min: 0, max: 255 })));
  perLsm('mcbRegion', (x, p) => {
    if (!isObject(x)) return void bad(p, N_('Muss ein Objekt sein'));
    unknownKeys(x, ['size', 'tail'], p, e);
    if (!isInt(x.size, 1, SWITCH_REGION_MAX)) return void bad(`${p}.size`, N_('Muss eine ganze Zahl von {min} bis {max} sein'), { min: 1, max: SWITCH_REGION_MAX });
    if (x.tail !== undefined && x.tail !== null && !isOctets(x.tail)) return void bad(`${p}.tail`, N_('Muss eine Liste von Oktetten (0 bis 255) sein'));
    return { size: x.size, ...(x.tail ? { tail: x.tail } : {}) };
  });
  perLsm('mcbExtra', (x, p) => {
    if (!Array.isArray(x)) return void bad(p, N_('Muss eine Liste sein'));
    const list = [];
    x.forEach((y, i) => {
      const q = `${p}[${i}]`;
      if (!isObject(y)) return void bad(q, N_('Muss ein Objekt sein'));
      unknownKeys(y, ['size', 'data', 'access', 'crcCtl', 'at'], q, e);
      if (!isInt(y.size, 1, SWITCH_REGION_MAX)) return void bad(`${q}.size`, N_('Muss eine ganze Zahl von {min} bis {max} sein'), { min: 1, max: SWITCH_REGION_MAX });
      if (y.data !== undefined && y.data !== null && !isOctets(y.data)) return void bad(`${q}.data`, N_('Muss eine Liste von Oktetten (0 bis 255) sein'));
      for (const [key, max] of [['access', 255], ['crcCtl', 255], ['at', 255]]) if (y[key] !== undefined && y[key] !== null && !isInt(y[key], 0, max)) return void bad(`${q}.${key}`, N_('Muss eine ganze Zahl von {min} bis {max} sein'), { min: 0, max });
      list.push(Object.fromEntries(Object.entries(y).filter(([, w]) => w !== null && w !== undefined)));
    });
    return list;
  });
  return ok ? out : undefined;
}

function rfTranslationField(obj, base, e) {
  const v = obj.rfTranslation;
  if (v === undefined || v === null) return null;
  const path = `${base}.rfTranslation`;
  if (!isObject(v)) { e(path, N_('Muss ein Objekt sein')); return undefined; }
  unknownKeys(v, RF_TRANSLATION_KEYS, path, e);
  let ok = true;
  const number = v.number;
  if (number === undefined || number === null) { e(`${path}.number`, N_('Pflichtfeld fehlt')); ok = false; }
  else if (!isInt(number, 0, RF_COUPLER_NUMBER_MAX)) { e(`${path}.number`, N_('Die Kopplernummer muss eine ganze Zahl von 0 bis {max} sein'), { max: RF_COUPLER_NUMBER_MAX }); ok = false; }
  const entries = [];
  if (v.entries !== undefined && v.entries !== null) {
    if (!Array.isArray(v.entries)) { e(`${path}.entries`, N_('Muss eine Liste sein')); return undefined; }
    if (v.entries.length > RF_INDEX_MAX + 1) { e(`${path}.entries`, N_('Die Übersetzungstabelle hat höchstens {max} Einträge'), { max: RF_INDEX_MAX + 1 }); return undefined; }
    v.entries.forEach((x, k) => {
      const p = `${path}.entries[${k}]`;
      if (!isObject(x)) { e(p, N_('Muss ein Objekt sein')); ok = false; return; }
      unknownKeys(x, RF_ENTRY_KEYS, p, e);
      let good = true;
      const serial = normalizeSerial(x.serial);
      if (serial === null || !serialUsable(serial)) { e(`${p}.serial`, N_('Die Seriennummer „{value}“ muss aus 12 Hexziffern bestehen (nicht nur 0 bzw. F)'), { value: String(x.serial) }); good = false; }
      if (!isInt(x.bank, 0, RF_BANK_MAX)) { e(`${p}.bank`, N_('Die Bank muss eine ganze Zahl von 0 bis {max} sein'), { max: RF_BANK_MAX }); good = false; }
      if (!isInt(x.index, 0, RF_INDEX_MAX)) { e(`${p}.index`, N_('Der Index muss eine ganze Zahl von 0 bis {max} sein'), { max: RF_INDEX_MAX }); good = false; }
      if (!good) { ok = false; return; }
      if (entries.some((y) => y.index === x.index)) { e(`${p}.index`, N_('Der Index {index} ist doppelt vergeben'), { index: x.index }); ok = false; return; }
      if (entries.some((y) => y.serial === serial && y.bank === x.bank)) { e(p, N_('Seriennummer {serial} mit Bank {bank} steht doppelt in der Übersetzungstabelle'), { serial, bank: x.bank }); ok = false; return; }
      entries.push({ serial, bank: x.bank, index: x.index });
    });
  }
  return ok ? { number, entries } : undefined;
}

const optTranslation = (obj, base, e) => { const t = rfTranslationField(obj, base, e); return t ? { rfTranslation: t } : {}; };

const optCells = (obj, base, e) => { const c = cellField(obj, base, e); return c ? { cells: c } : {}; };

function iaField(obj, key, base, e, { allowNull = false } = {}) {
  const v = obj[key];
  const path = `${base}.${key}`;
  if (v === undefined || (v === null && allowNull)) return null;
  if (typeof v !== 'string') { e(path, N_('Muss eine Physikalische Adresse als Text sein (z. B. „14.1.5“)')); return undefined; }
  try { return parseIa(v); } catch { e(path, N_('Ungültige Physikalische Adresse „{value}“ (erwartet „Bereich.Linie.Teilnehmer“, z. B. „14.1.5“)'), { value: v }); return undefined; }
}

function lineField(obj, key, base, e, { required = false } = {}) {
  const v = obj[key];
  const path = `${base}.${key}`;
  if (v === undefined || v === null) { if (required) e(path, N_('Pflichtfeld fehlt')); return null; }
  const id = normalizeLineId(v);
  if (id === null) { e(path, N_('Ungültige Linie „{value}“ (erwartet „Bereich.Linie“, z. B. „14.1“)'), { value: String(v) }); return undefined; }
  return id;
}

function maskField(obj, key, base, e) {
  const v = obj[key];
  if (v === undefined || v === null) return null;
  const m = parseMask(v);
  if (m === null) { e(`${base}.${key}`, N_('Ungültige Maske „{value}“ (erwartet vier Hexziffern, z. B. „0912“)'), { value: String(v) }); return undefined; }
  return m;
}

function enumField(obj, key, list, base, e, fallback) {
  const v = obj[key];
  if (v === undefined || v === null) return fallback;
  if (!list.includes(v)) { e(`${base}.${key}`, N_('Ungültiger Wert „{value}“ (erlaubt: {list})'), { value: String(v), list: list.join(', ') }); return undefined; }
  return v;
}

function productField(obj, base, e) {
  const v = obj.product;
  const path = `${base}.product`;
  if (v === undefined || v === null) return null;
  if (typeof v === 'string') {
    if (!v.trim()) { e(path, N_('Der Produktschlüssel ist leer')); return undefined; }
    return { key: v.trim() };
  }
  if (isObject(v)) {
    unknownKeys(v, PRODUCT_KEYS, path, e);
    if (typeof v.file !== 'string' || !v.file.trim()) { e(`${path}.file`, N_('Pflichtfeld fehlt')); return undefined; }
    for (const k of ['appId', 'productId']) if (v[k] !== undefined && v[k] !== null && (typeof v[k] !== 'string' || !v[k].trim())) { e(`${path}.${k}`, N_('„{field}“ muss ein nichtleerer Text sein'), { field: k }); return undefined; }
    return { file: v.file, ...(v.appId ? { appId: v.appId } : {}), ...(v.productId ? { productId: v.productId } : {}) };
  }
  e(path, N_('Das Produkt ist ein Schlüssel des Manifests (Text) oder { "file": "Pfad.knxprod", "appId"?, "productId"? }'));
  return undefined;
}

function tunnelField(obj, base, e, defaults, fallbackCount) {
  const v = obj.tunnels;
  const path = `${base}.tunnels`;
  if (v === undefined || v === null) return defaults(fallbackCount);
  if (Array.isArray(v)) {
    if (v.length > MAX_TUNNELS) { e(path, N_('Höchstens {max} Tunnel'), { max: MAX_TUNNELS }); return undefined; }
    const out = [];
    v.forEach((x, i) => {
      if (typeof x !== 'string') { e(`${path}[${i}]`, N_('Muss eine Physikalische Adresse als Text sein (z. B. „14.1.5“)')); return; }
      try { out.push(parseIa(x)); } catch { e(`${path}[${i}]`, N_('Ungültige Physikalische Adresse „{value}“ (erwartet „Bereich.Linie.Teilnehmer“, z. B. „14.1.5“)'), { value: x }); }
    });
    return out.length === v.length ? out : undefined;
  }
  if (!isInt(v, 0, MAX_TUNNELS)) { e(path, N_('Anzahl der Tunnel (0 bis {max}) oder Liste von Adressen erwartet'), { max: MAX_TUNNELS }); return undefined; }
  return defaults(v);
}

function parseInterface(raw, area, lineIds, e) {
  const base = 'interface';
  const out = { host: '127.0.0.1', port: 0, line: null, ia: null, tunnelIas: null, tunnelsGiven: false, maxApdu: 15 };
  let input = raw;
  if (input === undefined || input === null) input = {};
  else if (!isObject(input)) { e(base, N_('Muss ein Objekt sein')); return out; }
  unknownKeys(input, INTERFACE_KEYS, base, e);
  const host = str(input, 'host', base, e);
  if (host !== undefined) out.host = host;
  const name = str(input, 'name', base, e);
  if (name !== undefined) out.name = name;
  if (input.port !== undefined && input.port !== null) {
    if (isInt(input.port, 0, 65535)) out.port = input.port;
    else e(`${base}.port`, N_('Der Port muss eine ganze Zahl von 0 bis 65535 sein (0 = frei gewählt)'));
  }
  const line = lineField(input, 'line', base, e);
  const ia = iaField(input, 'ia', base, e, { allowNull: true });
  if (input.maxApdu !== undefined && input.maxApdu !== null) {
    if (input.maxApdu === 15 || input.maxApdu === 254) out.maxApdu = input.maxApdu;
    else e(`${base}.maxApdu`, N_('Die größte APDU ist 15 oder 254'));
  }
  out.line = line ?? (lineIds.includes(`${area}.1`) ? `${area}.1` : (lineIds[0] ?? `${area}.0`));
  out.ia = ia ?? (parseLine(out.line) | 250);
  const lineBase = parseLine(out.line);
  out.tunnelsGiven = input.tunnels !== undefined && input.tunnels !== null;
  out.tunnelIas = tunnelField(input, base, e, (n) => defaultTunnelIas(lineBase, n), 4);
  return out;
}

function parseLines(raw, e) {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw)) { e('lines', N_('Muss eine Liste sein')); return []; }
  return raw.map((l, i) => {
    const base = `lines[${i}]`;
    if (!isObject(l)) { e(base, N_('Muss ein Objekt sein')); return null; }
    unknownKeys(l, LINE_KEYS, base, e);
    const id = lineField(l, 'id', base, e, { required: true });
    let segments = 1;
    if (l.segments !== undefined && l.segments !== null) {
      if (isInt(l.segments, 1, MAX_SEGMENTS)) segments = l.segments;
      else e(`${base}.segments`, N_('Die Zahl der Segmente muss eine ganze Zahl von 1 bis {max} sein'), { max: MAX_SEGMENTS });
    }
    const medium = enumField(l, 'medium', MEDIA, base, e, 'TP') ?? 'TP';
    let media = null;
    if (l.media !== undefined && l.media !== null) {
      if (!Array.isArray(l.media) || l.media.length !== segments) e(`${base}.media`, N_('„media“ braucht je Segment ein Medium (Liste mit {count} Einträgen)'), { count: segments });
      else media = l.media.map((m, k) => (MEDIA.includes(m) ? m : (e(`${base}.media[${k}]`, N_('Ungültiger Wert „{value}“ (erlaubt: {list})'), { value: String(m), list: MEDIA.join(', ') }), 'TP')));
    }
    let domain = null;
    if (l.domain !== undefined && l.domain !== null) {
      if (typeof l.domain === 'string') domain = domainText(l.domain, `${base}.domain`, e) ?? null;
      else if (Array.isArray(l.domain) && l.domain.length === segments) domain = l.domain.map((x, k) => (x === null || x === '' ? null : domainText(x, `${base}.domain[${k}]`, e) ?? null));
      else e(`${base}.domain`, N_('„domain“ ist eine Domänenadresse (12 Hexziffern) oder eine Liste mit {count} Einträgen je Segment (null für TP-Segmente)'), { count: segments });
    }
    const domains = Array.isArray(domain) ? domain : Array.from({ length: segments }, () => domain);
    return { id, segments, medium, media: media ?? Array.from({ length: segments }, () => medium), mediaGiven: media !== null, domain, domains };
  });
}

function idField(obj, base, e, fallback) {
  if (obj.id === undefined || obj.id === null) return fallback;
  if (typeof obj.id !== 'string' || !obj.id.trim()) { e(`${base}.id`, N_('Die Kennung muss ein nicht leerer Text sein')); return undefined; }
  return obj.id.trim();
}

export function normalizeFdsk(v) {
  if (typeof v !== 'string') return null;
  const hex = v.replace(/[\s:_-]/g, '');
  return /^[0-9a-f]{32}$/i.test(hex) ? hex.toUpperCase() : null;
}

function fdskField(obj, base, e) {
  const v = obj.fdsk;
  if (v === undefined || v === null || (typeof v === 'string' && v.trim() === '')) return null;
  const hex = normalizeFdsk(v);
  if (hex === null) { e(`${base}.fdsk`, N_('Der FDSK muss ein Text aus 32 Hexziffern sein (z. B. 0713DD5DFF0FAA649179B0D66B46CF57)')); return null; }
  return hex;
}

function serialField(obj, base, e) {
  const v = obj.serial;
  if (v === undefined || v === null) return null;
  if (typeof v !== 'string') { e(`${base}.serial`, N_('Die Seriennummer muss ein Text aus 12 Hexziffern sein')); return null; }
  return v;
}

function parseEndpoint(v, base, e) {
  if (v === undefined || v === null) return null;
  if (!isObject(v)) { e(`${base}.endpoint`, N_('Muss ein Objekt sein')); return null; }
  unknownKeys(v, ENDPOINT_KEYS, `${base}.endpoint`, e);
  const endpoint = {};
  if (v.port !== undefined && v.port !== null) { if (isInt(v.port, 0, 65535)) endpoint.port = v.port; else e(`${base}.endpoint.port`, N_('Der Port muss eine ganze Zahl von 0 bis 65535 sein (0 = frei gewählt)')); }
  if (v.core !== undefined && v.core !== null) { if (v.core === 1 || v.core === 2) endpoint.core = v.core; else e(`${base}.endpoint.core`, N_('Die Core-Version muss 1 (nur UDP) oder 2 (UDP und TCP) sein')); }
  if (v.tunnelling !== undefined && v.tunnelling !== null) { if (v.tunnelling === 1 || v.tunnelling === 2) endpoint.tunnelling = v.tunnelling; else e(`${base}.endpoint.tunnelling`, N_('Die Tunnelling-Version muss 1 oder 2 (Feature Services) sein')); }
  apduField(v, `${base}.endpoint`, e);
  for (const k of ['name', 'mac']) { const t = str(v, k, `${base}.endpoint`, e); if (t !== undefined) endpoint[k] = t; }
  return endpoint;
}

function parseCouplers(raw, e) {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw)) { e('couplers', N_('Muss eine Liste sein')); return []; }
  return raw.map((c, i) => {
    const base = `couplers[${i}]`;
    if (!isObject(c)) { e(base, N_('Muss ein Objekt sein')); return null; }
    unknownKeys(c, COUPLER_KEYS, base, e);
    const kind = c.kind === undefined || c.kind === null ? (e(`${base}.kind`, N_('Pflichtfeld fehlt')), undefined) : enumField(c, 'kind', KINDS, base, e);
    const ia = c.ia === undefined || c.ia === null ? (e(`${base}.ia`, N_('Pflichtfeld fehlt')), undefined) : iaField(c, 'ia', base, e);
    const endpoint = parseEndpoint(c.endpoint, base, e);
    let segments = null;
    if (c.segments !== undefined && c.segments !== null) {
      if (Array.isArray(c.segments) && c.segments.length === 2 && c.segments.every((n) => isInt(n, 0, MAX_SEGMENTS - 1))) segments = [...c.segments];
      else e(`${base}.segments`, N_('Zwei Segmentnummern erwartet, z. B. [0, 1]'));
    }
    let gas = [];
    if (c.gas !== undefined && c.gas !== null) {
      if (!Array.isArray(c.gas)) e(`${base}.gas`, N_('Muss eine Liste von Gruppenadressen sein'));
      else gas = c.gas.map((g, k) => { try { return parseGa(g); } catch { e(`${base}.gas[${k}]`, N_('Ungültige Gruppenadresse „{value}“'), { value: String(g) }); return 0; } });
    }
    const isRouter = kind === 'ipRouter';
    const faults = faultsField(c, base, e);
    return {
      id: idField(c, base, e, null), kind, mask: maskField(c, 'mask', base, e), product: productField(c, base, e), ia, serial: serialField(c, base, e), fdsk: fdskField(c, base, e),
      style: enumField(c, 'style', STYLES, base, e, null), couplerType: enumField(c, 'couplerType', COUPLER_TYPES_CONFIG, base, e, null), preload: enumField(c, 'preload', PRELOADS, base, e, 'factory'), gas, segments,
      line: lineField(c, 'line', base, e), endpoint, maxApdu: legacyEndpointApdu(apduField(c, base, e), c.endpoint), ...optCells(c, base, e), ...(faults ? { faults } : {}),
      ...optTranslation(c, base, e),
      tunnelsGiven: c.tunnels !== undefined && c.tunnels !== null,
      tunnelIas: ia === undefined ? null : tunnelField(c, base, e, (n) => routerTunnelIas(ia ?? 0, n), isRouter ? 4 : 0),
    };
  });
}

function parseDevices(raw, e) {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw)) { e('devices', N_('Muss eine Liste sein')); return []; }
  return raw.map((d, i) => {
    const base = `devices[${i}]`;
    if (!isObject(d)) { e(base, N_('Muss ein Objekt sein')); return null; }
    unknownKeys(d, DEVICE_KEYS, base, e);
    let segment = 0;
    if (d.segment !== undefined && d.segment !== null) {
      if (isInt(d.segment, 0, MAX_SEGMENTS - 1)) segment = d.segment;
      else e(`${base}.segment`, N_('Die Segmentnummer muss eine ganze Zahl von 0 bis {max} sein'), { max: MAX_SEGMENTS - 1 });
    }
    const mask = maskField(d, 'mask', base, e);
    const product = productField(d, base, e);
    if (mask === null && product === null) e(`${base}.mask`, N_('Maske oder Produkt angeben'));
    const tunnels = tunnelField(d, base, e, (n) => ({ count: n }), 1);
    let unidirectional = null;
    if (d.unidirectional !== undefined && d.unidirectional !== null) { if (typeof d.unidirectional === 'boolean') unidirectional = d.unidirectional; else e(`${base}.unidirectional`, N_('Muss true oder false sein')); }
    let functionTest = false;
    if (d.functionTest !== undefined && d.functionTest !== null) { if (typeof d.functionTest === 'boolean') functionTest = d.functionTest; else e(`${base}.functionTest`, N_('Muss true oder false sein')); }
    let symbolStore = false;
    if (d.symbolStore !== undefined && d.symbolStore !== null) { if (typeof d.symbolStore === 'boolean') symbolStore = d.symbolStore; else e(`${base}.symbolStore`, N_('Muss true oder false sein')); }
    let retransmitter = null;
    if (d.retransmitter !== undefined && d.retransmitter !== null) { if (typeof d.retransmitter === 'boolean') retransmitter = d.retransmitter; else e(`${base}.retransmitter`, N_('Muss true oder false sein')); }
    const serialTable = serialTableField(d, base, e);
    const switches = switchesField(d, base, e);
    const faults = faultsField(d, base, e);
    const groupAddressing = enumField(d, 'groupAddressing', GROUP_ADDRESSING, base, e, null);
    return {
      unidirectional, ...(retransmitter !== null ? { retransmitter } : {}), ...optCells(d, base, e), ...(functionTest ? { functionTest } : {}), ...(symbolStore ? { symbolStore } : {}),
      ...(serialTable ? { serialTable } : {}), ...(switches ? { switches } : {}), ...(faults ? { faults } : {}), ...(groupAddressing ? { groupAddressing } : {}),
      id: idField(d, base, e, null), line: lineField(d, 'line', base, e, { required: true }), segment, mask, product, serial: serialField(d, base, e), fdsk: fdskField(d, base, e),
      maxApdu: legacyEndpointApdu(apduField(d, base, e), d.endpoint), ia: iaField(d, 'ia', base, e, { allowNull: true }), projectIa: iaField(d, 'projectIa', base, e, { allowNull: true }), preload: enumField(d, 'preload', PRELOADS, base, e, 'factory'),
      endpoint: parseEndpoint(d.endpoint, base, e), tunnelsGiven: d.tunnels !== undefined && d.tunnels !== null,
      tunnelIas: Array.isArray(tunnels) ? tunnels : null, tunnelCount: Array.isArray(tunnels) ? tunnels.length : tunnels?.count ?? 1,
    };
  });
}

function parseInterfaces(raw, e) {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw)) { e('interfaces', N_('Muss eine Liste sein')); return []; }
  return raw.map((x, i) => {
    const base = `interfaces[${i}]`;
    if (!isObject(x)) { e(base, N_('Muss ein Objekt sein')); return null; }
    unknownKeys(x, IFACES_KEYS, base, e);
    const kind = x.kind === undefined || x.kind === null ? (e(`${base}.kind`, N_('Pflichtfeld fehlt')), undefined) : enumField(x, 'kind', INTERFACE_KINDS, base, e);
    const ia = x.ia === undefined || x.ia === null ? (e(`${base}.ia`, N_('Pflichtfeld fehlt')), undefined) : iaField(x, 'ia', base, e);
    let segment = 0;
    if (x.segment !== undefined && x.segment !== null) {
      if (isInt(x.segment, 0, MAX_SEGMENTS - 1)) segment = x.segment;
      else e(`${base}.segment`, N_('Die Segmentnummer muss eine ganze Zahl von 0 bis {max} sein'), { max: MAX_SEGMENTS - 1 });
    }
    const tunnels = tunnelField(x, base, e, (n) => ({ count: n }), RF_INTERFACE_TUNNELS);
    return {
      id: idField(x, base, e, null), kind, line: lineField(x, 'line', base, e, { required: true }), segment, ia, serial: serialField(x, base, e),
      endpoint: parseEndpoint(x.endpoint, base, e), maxApdu: apduField(x, base, e) ?? RF_INTERFACE_APDU, name: str(x, 'name', base, e) ?? null, ...optCells(x, base, e),
      tunnelsGiven: x.tunnels !== undefined && x.tunnels !== null, tunnelIas: Array.isArray(tunnels) ? tunnels : null, tunnelCount: Array.isArray(tunnels) ? tunnels.length : tunnels?.count ?? RF_INTERFACE_TUNNELS,
    };
  });
}

function parseExternPorts(raw, e) {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw)) { e('externPorts', N_('Muss eine Liste sein')); return []; }
  return raw.map((x, i) => {
    const base = `externPorts[${i}]`;
    if (!isObject(x)) { e(base, N_('Muss ein Objekt sein')); return null; }
    unknownKeys(x, EXTERN_PORT_KEYS, base, e);
    let segment = 0;
    if (x.segment !== undefined && x.segment !== null) {
      if (isInt(x.segment, 0, MAX_SEGMENTS - 1)) segment = x.segment;
      else e(`${base}.segment`, N_('Die Segmentnummer muss eine ganze Zahl von 0 bis {max} sein'), { max: MAX_SEGMENTS - 1 });
    }
    let port;
    if (x.port === undefined || x.port === null) e(`${base}.port`, N_('Pflichtfeld fehlt'));
    else if (!isInt(x.port, 1, 65535)) e(`${base}.port`, N_('Der Port muss eine ganze Zahl von 1 bis 65535 sein'));
    else port = x.port;
    let active = true;
    if (x.active !== undefined && x.active !== null) { if (typeof x.active === 'boolean') active = x.active; else e(`${base}.active`, N_('Muss true oder false sein')); }
    return { line: lineField(x, 'line', base, e, { required: true }), segment, port, active };
  });
}

export function parseConfig(raw) {
  const { errors, e } = collector();
  if (!isObject(raw)) { e('', N_('Die Config muss ein JSON-Objekt sein')); return { config: null, errors }; }
  unknownKeys(raw, TOP_KEYS, '', e);
  if (raw.format !== FORMAT) e('format', N_('Das Feld „format“ muss „{format}“ heißen'), { format: FORMAT });
  else if (raw.formatVersion !== FORMAT_VERSION) e('formatVersion', N_('Unbekannte Version {version} des Formats (unterstützt: {supported})'), { version: String(raw.formatVersion), supported: FORMAT_VERSION });
  let area = DEFAULT_AREA;
  if (raw.area !== undefined && raw.area !== null) {
    if (isInt(raw.area, 0, 15)) area = raw.area;
    else e('area', N_('Der Bereich muss eine ganze Zahl von 0 bis 15 sein (Standard {area})'), { area: DEFAULT_AREA });
  }
  let sendLimit = true;
  if (raw.sendLimit !== undefined && raw.sendLimit !== null) {
    if (typeof raw.sendLimit === 'boolean') sendLimit = raw.sendLimit;
    else e('sendLimit', N_('Die Sendegrenze muss true oder false sein (Standard true)'));
  }
  let backboneKey = null;
  if (raw.backboneKey !== undefined && raw.backboneKey !== null && raw.backboneKey !== '') {
    const hex = typeof raw.backboneKey === 'string' ? raw.backboneKey.replace(/[\s:_-]/g, '').toUpperCase() : '';
    if (/^[0-9A-F]{32}$/.test(hex)) backboneKey = hex;
    else e('backboneKey', N_('Der Backbone Key muss aus 32 Hexziffern bestehen'));
  }
  let name = 'OpenKNX Virtual';
  if (raw.name !== undefined && raw.name !== null) { if (typeof raw.name === 'string') name = raw.name; else e('name', N_('Muss ein Text sein')); }
  const products = { manifest: null };
  if (raw.products !== undefined && raw.products !== null) {
    if (!isObject(raw.products)) e('products', N_('Muss ein Objekt sein'));
    else {
      unknownKeys(raw.products, PRODUCTS_KEYS, 'products', e);
      const m = str(raw.products, 'manifest', 'products', e);
      if (m !== undefined) products.manifest = m;
    }
  }
  const lines = parseLines(raw.lines, e);
  const iface = parseInterface(raw.interface, area, lines.map((l) => l?.id).filter(Boolean), e);
  const couplers = parseCouplers(raw.couplers, e);
  const devices = parseDevices(raw.devices, e);
  const interfaces = parseInterfaces(raw.interfaces, e);
  const externPorts = parseExternPorts(raw.externPorts, e);
  if (errors.length) return { config: null, errors };
  return { config: { format: FORMAT, formatVersion: FORMAT_VERSION, name, area, sendLimit, backboneKey, products, interface: iface, lines, couplers, devices, interfaces, externPorts }, errors };
}

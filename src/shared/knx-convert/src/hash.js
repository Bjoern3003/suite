
import { ConvertError } from './errors.js';

const te = new TextEncoder();
export const concatBytes = (parts) => {
  const total = parts.reduce((n, p) => n + p.length, 0);
  const out = new Uint8Array(total);
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
};
function utf16leBytes(str) {
  const s = String(str);
  const out = new Uint8Array(s.length * 2);
  const dv = new DataView(out.buffer);
  for (let i = 0; i < s.length; i++) dv.setUint16(i * 2, s.charCodeAt(i), true);
  return out;
}

const BASE64_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
export function base64Encode(bytes) {
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const b0 = bytes[i];
    const b1 = i + 1 < bytes.length ? bytes[i + 1] : undefined;
    const b2 = i + 2 < bytes.length ? bytes[i + 2] : undefined;
    out += BASE64_CHARS[b0 >> 2];
    out += BASE64_CHARS[((b0 & 0x03) << 4) | (b1 === undefined ? 0 : b1 >> 4)];
    out += b1 === undefined ? '=' : BASE64_CHARS[((b1 & 0x0f) << 2) | (b2 === undefined ? 0 : b2 >> 6)];
    out += b2 === undefined ? '=' : BASE64_CHARS[b2 & 0x3f];
  }
  return out;
}
export function base64Decode(str) {
  const clean = String(str).replace(/[^A-Za-z0-9+/]/g, '');
  const bytes = [];
  for (let i = 0; i < clean.length; i += 4) {
    const chunk = [0, 1, 2, 3].map((k) => BASE64_CHARS.indexOf(clean[i + k]));
    const n = (chunk[0] << 18) | (chunk[1] << 12) | ((chunk[2] & 0x3f) << 6) | (chunk[3] & 0x3f);
    bytes.push((n >> 16) & 0xff);
    if (chunk[2] >= 0) bytes.push((n >> 8) & 0xff);
    if (chunk[3] >= 0) bytes.push(n & 0xff);
  }
  return new Uint8Array(bytes);
}

function sha1(data) {
  const h = new Int32Array([0x67452301, 0xefcdab89, 0x98badcfe, 0x10325476, 0xc3d2e1f0]);
  const bitLen = data.length * 8;
  const padLen = Math.ceil((data.length + 9) / 64) * 64;
  const msg = new Uint8Array(padLen);
  msg.set(data);
  msg[data.length] = 0x80;
  const dv = new DataView(msg.buffer);
  dv.setUint32(padLen - 4, bitLen >>> 0);
  dv.setUint32(padLen - 8, Math.floor(bitLen / 0x100000000));
  const w = new Int32Array(80);
  for (let o = 0; o < padLen; o += 64) {
    for (let i = 0; i < 16; i++) w[i] = dv.getInt32(o + i * 4);
    for (let i = 16; i < 80; i++) { const x = w[i - 3] ^ w[i - 8] ^ w[i - 14] ^ w[i - 16]; w[i] = (x << 1) | (x >>> 31); }
    let [a, b, c, d, e] = h;
    for (let i = 0; i < 80; i++) {
      const f = i < 20 ? ((b & c) | (~b & d)) + 0x5a827999 : i < 40 ? (b ^ c ^ d) + 0x6ed9eba1 : i < 60 ? ((b & c) | (b & d) | (c & d)) + 0x8f1bbcdc : (b ^ c ^ d) + 0xca62c1d6;
      const t = (((a << 5) | (a >>> 27)) + f + e + w[i]) | 0;
      e = d; d = c; c = (b << 30) | (b >>> 2); b = a; a = t;
    }
    h[0] = (h[0] + a) | 0; h[1] = (h[1] + b) | 0; h[2] = (h[2] + c) | 0; h[3] = (h[3] + d) | 0; h[4] = (h[4] + e) | 0;
  }
  const out = new Uint8Array(20);
  const ov = new DataView(out.buffer);
  for (let i = 0; i < 5; i++) ov.setInt32(i * 4, h[i]);
  return out;
}

export function write7BitString(str) {
  if (typeof str === 'string' && str.length < 128) {
    const n = str.length;
    const out = new Uint8Array(n + 1);
    out[0] = n;
    let i = 0;
    for (; i < n; i++) { const c = str.charCodeAt(i); if (c > 0x7f) break; out[i + 1] = c; }
    if (i === n) return out;
  }
  const bytes = te.encode(str);
  const lenBytes = [];
  let v = bytes.length;
  do {
    let b = v & 0x7f;
    v >>>= 7;
    if (v) b |= 0x80;
    lenBytes.push(b);
  } while (v);
  return concatBytes([Uint8Array.from(lenBytes), bytes]);
}

export function encodeValue(type, resolved) {
  switch (type) {
    case 'StringAttributeInfo':
      return write7BitString(resolved);
    case 'ApplProgIdAttributeInfo': {
      const cut = String(resolved).slice(0, 16);
      return write7BitString(cut);
    }
    case 'BoolAttributeInfo': {
      const b = resolved === 'true' || resolved === '1' ? 1 : 0;
      return Uint8Array.of(b);
    }
    case 'ByteAttributeInfo':
    case 'ExtensionAttributeInfo': {
      const n = Number(resolved) & 0xff;
      return Uint8Array.of(n);
    }
    case 'UInt16AttributeInfo': {
      const b = new Uint8Array(2);
      new DataView(b.buffer).setUint16(0, Number(resolved) & 0xffff, true);
      return b;
    }
    case 'UInt32AttributeInfo': {
      const b = new Uint8Array(4);
      new DataView(b.buffer).setUint32(0, Number(resolved) >>> 0, true);
      return b;
    }
    case 'Int32AttributeInfo': {
      const b = new Uint8Array(4);
      new DataView(b.buffer).setInt32(0, Number(resolved) | 0, true);
      return b;
    }
    case 'Int64AttributeInfo': {
      const b = new Uint8Array(8);
      new DataView(b.buffer).setBigInt64(0, BigInt(resolved), true);
      return b;
    }
    case 'DoubleAttributeInfo': {
      const b = new Uint8Array(8);
      new DataView(b.buffer).setFloat64(0, Number(resolved), true);
      return b;
    }
    case 'Hardware2ProgramAttributeInfo':
      return Uint8Array.of(0);
    default:
      throw new Error(`Unbekannter Attributtyp: ${type}`);
  }
}

export function serializeElement(tableDef, values, { emptyAsNull = false } = {}) {
  const parts = [];
  for (const attr of tableDef.attrs) {
    let v = Object.prototype.hasOwnProperty.call(values, attr.name) ? values[attr.name] : undefined;
    if (emptyAsNull && v === '') v = undefined;
    if (v === undefined || v === null) v = attr.defaultValue;
    parts.push(write7BitString(attr.shortName));
    if (v === undefined || v === null) {
      parts.push(write7BitString(attr.nullString ?? '$<null>$'));
    } else {
      parts.push(encodeValue(attr.type, v));
    }
  }
  return concatBytes(parts);
}

export const HARDWARE_TABLE = {
  short: 'H',
  attrs: [
    { name: 'HasApplicationProgram', type: 'BoolAttributeInfo', shortName: 'HAP', defaultValue: null, nullString: null },
    { name: 'HasApplicationProgram2', type: 'BoolAttributeInfo', shortName: 'HAP2', defaultValue: '0', nullString: null },
    { name: 'HasIndividualAddress', type: 'BoolAttributeInfo', shortName: 'HIA', defaultValue: null, nullString: null },
    { name: 'Id', type: 'StringAttributeInfo', shortName: 'I', defaultValue: null, nullString: null },
    { name: 'IsAccessory', type: 'BoolAttributeInfo', shortName: 'A', defaultValue: '0', nullString: null },
    { name: 'IsCable', type: 'BoolAttributeInfo', shortName: 'CA', defaultValue: '0', nullString: null },
    { name: 'IsChoke', type: 'BoolAttributeInfo', shortName: 'CH', defaultValue: '0', nullString: null },
    { name: 'IsCoupler', type: 'BoolAttributeInfo', shortName: 'CO', defaultValue: '0', nullString: null },
    { name: 'IsIPEnabled', type: 'BoolAttributeInfo', shortName: 'IP', defaultValue: '0', nullString: null },
    { name: 'IsPowerLineRepeater', type: 'BoolAttributeInfo', shortName: 'PR', defaultValue: '0', nullString: null },
    { name: 'IsPowerLineSignalFilter', type: 'BoolAttributeInfo', shortName: 'PF', defaultValue: '0', nullString: null },
    { name: 'IsPowerSupply', type: 'BoolAttributeInfo', shortName: 'PS', defaultValue: '0', nullString: null },
    { name: 'IsRFRetransmitter', type: 'BoolAttributeInfo', shortName: 'RFR', defaultValue: '0', nullString: null },
    { name: 'OriginalManufacturer', type: 'StringAttributeInfo', shortName: 'OM', defaultValue: null, nullString: null },
    { name: 'RFRxCapabilities', type: 'StringAttributeInfo', shortName: 'Rx', defaultValue: null, nullString: null },
    { name: 'RFTxCapabilities', type: 'StringAttributeInfo', shortName: 'Tx', defaultValue: null, nullString: null },
    { name: 'SerialNumber', type: 'StringAttributeInfo', shortName: 'SN', defaultValue: null, nullString: null },
    { name: 'VersionNumber', type: 'UInt32AttributeInfo', shortName: 'VN', defaultValue: null, nullString: null },
  ],
};

const RF_12 = [
  { name: 'RFDeviceMode', type: 'StringAttributeInfo', shortName: 'DM', defaultValue: null, nullString: null },
  { name: 'RuntimeUnidirectional', type: 'BoolAttributeInfo', shortName: 'RU', defaultValue: '0', nullString: null },
];
export const HARDWARE_TABLE_12 = {
  short: 'H',
  attrs: HARDWARE_TABLE.attrs.flatMap((a) => (a.name === 'RFRxCapabilities' ? RF_12 : a.name === 'RFTxCapabilities' ? [] : [a])),
};

export const PRODUCT_TABLE = {
  short: 'Prod',
  attrs: [
    { name: 'Id', type: 'StringAttributeInfo', shortName: 'I', defaultValue: null, nullString: null },
    { name: 'OrderNumber', type: 'StringAttributeInfo', shortName: 'O', defaultValue: null, nullString: null },
  ],
};

export const HARDWARE2PROGRAM_TABLE = {
  short: 'H2P',
  attrs: [
    { name: 'CheckSums', type: 'StringAttributeInfo', shortName: 'C', defaultValue: null, nullString: null },
    { name: 'CouplerCapabilities', type: 'StringAttributeInfo', shortName: 'CC', defaultValue: null, nullString: null },
    { name: 'LoadedImage', type: 'StringAttributeInfo', shortName: 'L', defaultValue: null, nullString: null },
  ],
};

export const HARDWARE2PROGRAM_TABLE_12 = { short: 'H2P', attrs: HARDWARE2PROGRAM_TABLE.attrs.filter((a) => a.name !== 'CouplerCapabilities') };
const RF_11 = new Set(['IsRFRetransmitter', 'RFRxCapabilities', 'RFTxCapabilities']);
export const HARDWARE_TABLE_11 = { short: 'H', attrs: HARDWARE_TABLE.attrs.filter((a) => !RF_11.has(a.name)) };
const HARDWARE_TABLES = { 11: HARDWARE_TABLE_11, 12: HARDWARE_TABLE_12, 13: HARDWARE_TABLE_12, 14: HARDWARE_TABLE_12 };
const HARDWARE2PROGRAM_TABLES = { 11: HARDWARE2PROGRAM_TABLE_12, 12: HARDWARE2PROGRAM_TABLE_12, 13: HARDWARE2PROGRAM_TABLE_12, 14: HARDWARE2PROGRAM_TABLE_12 };
const EMPTY_AS_NULL = new Set([12, 13, 14]);
const serializeOpts = (schema) => ({ emptyAsNull: EMPTY_AS_NULL.has(schema) || !HARDWARE_TABLES[schema] });
const hardwareTable = (schema) => HARDWARE_TABLES[schema] ?? HARDWARE_TABLE;
const hardware2ProgramTable = (schema) => HARDWARE2PROGRAM_TABLES[schema] ?? HARDWARE2PROGRAM_TABLE;

export function computeProductHash(hardwareValues, productValues, { schema = 0 } = {}) {
  const bytes = concatBytes([
    serializeElement(hardwareTable(schema), hardwareValues, serializeOpts(schema)),
    serializeElement(PRODUCT_TABLE, productValues, serializeOpts(schema)),
  ]);
  return base64Encode(sha1(bytes));
}

export function normalizeApplicationProgramRefId(refId) {
  const s = String(refId);
  if (s.length < 21) throw new ConvertError('hashUnsupported', 'Applikations-Id zu kurz für die Hash-Berechnung (mindestens 21 Zeichen).', { refId: s });
  return s.slice(0, 16) + s.slice(21);
}

export function computeHardware2ProgramHash(hardwareValues, hardware2ProgramValues, refs = [], { schema = 0 } = {}) {
  const parts = [serializeElement(hardwareTable(schema), hardwareValues, serializeOpts(schema))];
  for (const r of refs) parts.push(utf16leBytes(r.applicationProgramHash));
  parts.push(serializeElement(hardware2ProgramTable(schema), hardware2ProgramValues, serializeOpts(schema)));
  for (const r of refs) parts.push(concatBytes([write7BitString('R'), write7BitString(normalizeApplicationProgramRefId(r.refId))]));
  return base64Encode(sha1(concatBytes(parts)));
}

export function deriveApplicationProgramFingerprint(hash) {
  const buf = hash instanceof Uint8Array ? hash : base64Decode(hash);
  if (buf.length !== 16) throw new Error('Fingerprint erwartet einen 16-Byte-Hash (MD5)');
  const fp = ((buf[0] << 8) | buf[15]) & 0xffff;
  return fp.toString(16).toUpperCase().padStart(4, '0');
}

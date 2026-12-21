
export const CEMI = { L_DATA_REQ: 0x11, L_DATA_CON: 0x2e, L_DATA_IND: 0x29 };
const KIND = { 0x11: 'req', 0x2e: 'con', 0x29: 'ind' };
export const PRIORITIES = ['system', 'normal', 'urgent', 'low'];
const SERVICES = { 0: 'read', 1: 'response', 2: 'write' };
const SERVICE_CODE = { read: 0, response: 1, write: 2 };
export const ROUTING_SOURCE = 0xfffe;

export function parseCemi(bytes) {
  const b = bytes instanceof Uint8Array ? bytes : Uint8Array.from(bytes ?? []);
  if (b.length < 2) return null;
  const code = b[0];
  if (!(code in KIND)) return null;
  const o = 2 + b[1];
  if (b.length < o + 8) return null;
  const ctrl1 = b[o];
  const ctrl2 = b[o + 1];
  const src = (b[o + 2] << 8) | b[o + 3];
  const dst = (b[o + 4] << 8) | b[o + 5];
  const len = b[o + 6];
  if (b.length < o + 8 + len) return null;
  const tpci = b[o + 7];
  const apdu = b.subarray(o + 8, o + 8 + len);
  const apci = len >= 1 ? (((tpci & 0x03) << 8) | apdu[0]) : null;
  const top = apci === null ? null : apci >> 6;
  const isGroup = !!(ctrl2 & 0x80);
  const service = (isGroup && dst !== 0 && top !== null && SERVICES[top]) || 'other';
  const small = service !== 'other' && len === 1;
  const data = service === 'other' ? [...apdu.subarray(1)] : small ? (service === 'read' ? [] : [apdu[0] & 0x3f]) : [...apdu.subarray(1)];
  return {
    code, kind: KIND[code], src, dst, group: isGroup, tpci, prio: PRIORITIES[(ctrl1 >> 2) & 3], hops: (ctrl2 >> 4) & 7,
    repeat: !(ctrl1 & 0x20), extended: !(ctrl1 & 0x80), service, apci, data, small: small && service !== 'read', raw: [...b],
  };
}

export function buildGroupCemi({ code = CEMI.L_DATA_REQ, src = 0, dst, service = 'write', data = [], small = false, prio = 'low', hops = 6 } = {}) {
  if (!Number.isInteger(dst) || dst < 0 || dst > 0xffff) throw new RangeError(`Ungültige Gruppenadresse: ${dst}`);
  if (!(service in SERVICE_CODE)) throw new RangeError(`Ungültiger Dienst: ${service}`);
  if (!Number.isInteger(hops) || hops < 0 || hops > 7) throw new RangeError(`Ungültiger Hop Count: ${hops}`);
  const bytes = service === 'read' ? [] : [...data];
  if (bytes.some((x) => !Number.isInteger(x) || x < 0 || x > 255)) throw new RangeError('Ungültige Daten');
  if (small && (bytes.length !== 1 || bytes[0] > 0x3f)) throw new RangeError('Kurze Daten: genau ein Wert 0–63');
  const apci = SERVICE_CODE[service] << 6;
  const apdu = service === 'read' ? [apci & 0xff] : small ? [(apci & 0xff) | bytes[0]] : [apci & 0xff, ...bytes];
  if (apdu.length > 254) throw new RangeError('Daten zu lang');
  const ctrl1 = (apdu.length > 15 ? 0x00 : 0x80) | 0x20 | 0x10 | (PRIORITIES.indexOf(prio) << 2);
  const ctrl2 = 0x80 | ((hops & 7) << 4);
  return Uint8Array.from([code, 0, ctrl1, ctrl2, src >> 8, src & 0xff, dst >> 8, dst & 0xff, apdu.length, (apci >> 8) & 0x03, ...apdu]);
}

export function parseGroupAddress(text) {
  const t = String(text ?? '').trim();
  let m = /^(\d{1,2})\/(\d)\/(\d{1,3})$/.exec(t);
  if (m) { const [a, b, c] = m.slice(1).map(Number); return a <= 31 && b <= 7 && c <= 255 ? (a << 11) | (b << 8) | c : null; }
  m = /^(\d{1,2})\/(\d{1,4})$/.exec(t);
  if (m) { const [a, b] = m.slice(1).map(Number); return a <= 31 && b <= 2047 ? (a << 11) | b : null; }
  m = /^\d{1,5}$/.exec(t);
  if (m) { const n = Number(t); return n <= 0xffff ? n : null; }
  return null;
}

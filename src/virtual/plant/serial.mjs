import { parseLine } from '../bus/addresses.mjs';
import { profileOf } from '../device/profiles.mjs';

export const MANUFACTURER = '00FA';

export function hasSerial(mask, style = null, { extObjects = false } = {}) {
  if (mask === null || mask === undefined) return true;
  try { return profileOf(mask, { style: style ?? undefined, extObjects }).features.serial !== false; } catch { return true; }
}

export function wasWithoutSerial(mask, style = null) {
  if (mask === 0x0700) return true;
  if (mask !== 0x0912 && mask !== 0x091a) return false;
  try { return profileOf(mask, { style: style ?? undefined }).coupler?.style === 'legacy'; } catch { return false; }
}

export const keyOfEntry = (entry) => entry.serial ?? entry.id;

export { parseIa as parseIaText } from '../bus/addresses.mjs';
export const lineOfAddress = (ia) => `${ia >> 12}.${(ia >> 8) & 15}`;
const dec = (n, width) => String(n).padStart(width, '0');

export const serialText = (hex12) => (typeof hex12 === 'string' && /^[0-9A-F]{12}$/i.test(hex12) ? `${hex12.slice(0, 4)}:${hex12.slice(4)}`.toUpperCase() : String(hex12 ?? ''));

export const serialFromIa = (ia) => `${MANUFACTURER}0${dec(ia >> 12, 2)}${dec((ia >> 8) & 15, 2)}${dec(ia & 255, 3)}`;

export function serialFromLine(line, n) {
  const base = parseLine(String(line).split('#')[0]);
  return `${MANUFACTURER}0${dec(base >> 12, 2)}${dec((base >> 8) & 15, 2)}${dec(n, 3)}`;
}

export function derivedSerial({ ia = null, line, used = new Set() }) {
  if (ia !== null && ia !== undefined && ia !== 0xffff) {
    const s = serialFromIa(ia);
    if (!used.has(s)) return s;
  }
  let n = 1;
  while (used.has(serialFromLine(line, n))) n++;
  return serialFromLine(line, n);
}

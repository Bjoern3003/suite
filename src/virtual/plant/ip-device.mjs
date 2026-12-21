import { profileOf } from '../device/profiles.mjs';

export const BACKBONE_LINE = '0.0';

export function isIpDevice(mask) {
  if (mask === null || mask === undefined) return false;
  try { const p = profileOf(mask); return p.family !== 'coupler' && !!p.ipMedium; } catch { return false; }
}

export function freeBackboneIa(used, from = 1) {
  for (let n = from; n < 230; n++) if (!used.has(`0.0.${n}`)) return `0.0.${n}`;
  return null;
}

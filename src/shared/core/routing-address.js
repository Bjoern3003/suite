
import { abortError } from './abort.js';

export const BACKBONE_FIRST = 1;
export const BACKBONE_LAST = 255;
export const BACKBONE_PROBES = 8;

const noFree = () => Object.assign(new Error('Keine freie Adresse im Backbone 0.0.x'), { code: 'noFreeAddress' });

function toIa(v) {
  if (Number.isInteger(v)) return v >= 0 && v <= 0xffff ? v : null;
  const m = /^\s*(\d{1,2})\.(\d{1,2})\.(\d{1,3})\s*$/.exec(String(v ?? ''));
  if (!m) return null;
  const [a, l, t] = [Number(m[1]), Number(m[2]), Number(m[3])];
  return a > 15 || l > 15 || t > 255 ? null : (a << 12) | (l << 8) | t;
}

export function backboneOf(list) {
  const items = list instanceof Map ? [...list.keys()] : list ? [...list] : [];
  const out = new Set();
  for (const v of items) {
    const ia = toIa(v);
    if (ia !== null && ia >= BACKBONE_FIRST && ia <= BACKBONE_LAST) out.add(ia);
  }
  return out;
}

export async function pickBackbone({ reserved = null, seen = null, probe, start = BACKBONE_FIRST, max = BACKBONE_PROBES, signal = null } = {}) {
  const taken = new Set([...backboneOf(reserved), ...backboneOf(seen)]);
  const s0 = toIa(start);
  const first = s0 !== null && s0 >= BACKBONE_FIRST && s0 <= BACKBONE_LAST ? s0 : BACKBONE_FIRST;
  const limit = Number.isInteger(max) && max >= 0 ? max : BACKBONE_PROBES;
  const count = BACKBONE_LAST - BACKBONE_FIRST + 1;
  let probes = 0;
  for (let i = 0; i < count; i++) {
    const t = BACKBONE_FIRST + ((first - BACKBONE_FIRST + i) % count);
    if (signal?.aborted) throw abortError();
    if (taken.has(t)) continue;
    if (typeof probe === 'function') {
      if (probes >= limit) break;
      probes++;
      const busy = await probe(t, signal);
      if (signal?.aborted) throw abortError();
      if (busy) continue;
    }
    return t;
  }
  throw noFree();
}

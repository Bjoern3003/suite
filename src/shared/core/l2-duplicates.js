import { hexText } from './hex.js';

export const L2_WINDOW_MS = 1000;
const filters = new WeakMap();

const keyOf = (f) => `${f.dst}:${f.tpci}:${hexText(f.apdu)}`;

export function l2Duplicates(owner, now = () => Date.now()) {
  let flt = filters.get(owner);
  if (flt) return flt;
  const last = new Map();
  flt = {
    note(f) { if (f && f.kind === 'ind' && !f.group) last.set(f.src, { key: keyOf(f), at: now() }); },
    isDuplicate(f, windowMs = L2_WINDOW_MS) {
      if (!f || !f.repeated || f.group) return false;
      const o = last.get(f.src);
      return !!o && o.key === keyOf(f) && now() - o.at <= windowMs;
    },
  };
  filters.set(owner, flt);
  return flt;
}

import { tn } from './i18n.js';
import { dptById } from '../core/group-addresses.js';

export function bitsText(bits) {
  if (!Number.isFinite(bits) || bits <= 0) return '';
  return bits < 8 ? tn(bits, '1 Bit', '{n} Bit') : tn(Math.ceil(bits / 8), '1 Byte', '{n} Byte');
}

export function dptNumbers(dpts, dpt) {
  if (typeof dpt !== 'string' || !dpt.trim()) return '';
  return dpt.trim().split(/\s+/).map((id) => {
    const n = dptById(dpts, id)?.number;
    const main = /^DPT-(\d+)$/.exec(id);
    if (n == null) return main ? `${main[1]}.*` : id;
    return main ? `${n}.*` : n;
  }).join(', ');
}

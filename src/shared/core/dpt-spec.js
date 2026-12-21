import { DPT_ROWS } from './dpt-spec-data.js';

export function dptParse(id) {
  if (Array.isArray(id)) return id.length === 1 || id.length === 2 ? id : null;
  const s = typeof id === 'number' ? String(id) : typeof id === 'string' ? id.trim() : '';
  const m = /^DPST-(\d{1,5})-(\d{1,5})$/.exec(s) ?? /^(\d{1,5})\.(\d{1,5})$/.exec(s);
  if (m) return [Number(m[1]), Number(m[2])];
  const h = /^DPT-(\d{1,5})$/.exec(s) ?? /^(\d{1,5})$/.exec(s);
  return h ? [Number(h[1])] : null;
}

export function normalizeDpt(id, form = 'ets') {
  const p = dptParse(id);
  if (!p) return null;
  if (form === 'number') return p.length === 1 ? String(p[0]) : `${p[0]}.${String(p[1]).padStart(3, '0')}`;
  return p.length === 1 ? `DPT-${p[0]}` : `DPST-${p[0]}-${p[1]}`;
}

const key = (main, sub) => `${main}.${sub}`;

const SUBS = new Map();
const MAINS = new Map();
for (const [number, name, format, bits, min, max, unit, res, use, values] of DPT_ROWS) {
  const [main, sub] = number.split('.').map(Number);
  SUBS.set(key(main, sub), { number, main, sub, name: `DPT_${name}`, format, bits, min, max, unit, resolution: res, use, values });
  if (!MAINS.has(main)) MAINS.set(main, { main, format, bits });
}

export function koSizeOf(bits) {
  if (!Number.isInteger(bits) || bits <= 0) return null;
  if (bits < 8) return `${bits} Bit`;
  if (bits % 8) return null;
  return bits === 8 ? '1 Byte' : `${bits / 8} Bytes`;
}

export function dptInfo(id) {
  const p = dptParse(id);
  if (!p) return null;
  const base = p.length === 2 ? SUBS.get(key(p[0], p[1])) : MAINS.get(p[0]);
  if (!base) return null;
  const sub = p.length === 2;
  return {
    id: normalizeDpt(p), number: normalizeDpt(p, 'number'), main: base.main, sub: sub ? base.sub : null, name: sub ? base.name : null,
    format: base.format, bits: base.bits, size: koSizeOf(base.bits),
    min: sub ? base.min : null, max: sub ? base.max : null, unit: sub ? base.unit : '', resolution: sub ? base.resolution : null,
    use: sub ? base.use : '', values: sub ? base.values : '',
  };
}

export const isKnownDpt = (id) => dptInfo(id) !== null;

export const dptSizeBits = (id) => dptInfo(id)?.bits ?? null;
export const dptKoSize = (id) => dptInfo(id)?.size ?? null;

export function dptsForSize(bits) {
  return DPT_ROWS.filter((r) => r[3] === bits).map((r) => normalizeDpt(r[0]));
}

export const dptMainsForSize = (bits) => [...MAINS.values()].filter((m) => m.bits === bits).map((m) => m.main).sort((a, b) => a - b);

export function dptRelation(a, b) {
  const x = dptParse(a);
  const y = dptParse(b);
  const [ia, ib] = [dptInfo(a), dptInfo(b)];
  if (!x || !y || !ia || !ib) return null;
  if (normalizeDpt(x) === normalizeDpt(y)) return 'same';
  if (x[0] === y[0]) return 'main';
  if (ia.bits === null || ib.bits === null) return null;
  return ia.bits === ib.bits ? 'size' : 'different';
}

const RAW = { U8: [0, 255], V8: [-128, 127], U16: [0, 65535], V16: [-32768, 32767], U32: [0, 4294967295], V32: [-2147483648, 2147483647] };
export const F16_MIN = -671088.64;
export const F16_MAX = 670433.28;

export function dptRange(id) {
  const i = dptInfo(id);
  if (!i || i.sub === null) return null;
  const f = i.format.replace(/ ?Z8$/, '');
  if (f === 'F16') return { min: Math.max(i.min ?? F16_MIN, F16_MIN), max: Math.min(i.max ?? F16_MAX, F16_MAX), unit: i.unit, step: i.resolution ?? 0.01 };
  if (f === 'F32') return { min: null, max: null, unit: i.unit, step: null };
  const raw = RAW[f];
  if (!raw) return null;
  const k = i.resolution ?? 1;
  return { min: i.min ?? raw[0] * k, max: i.max ?? raw[1] * k, unit: i.unit, step: i.resolution };
}

export function specDpts() {
  return DPT_ROWS.map((r) => ({ id: normalizeDpt(r[0]), number: r[0], text: r[1].replace(/_/g, ' '), bits: r[3] }));
}

export function dptFacts(dpt) {
  const first = typeof dpt === 'string' ? dpt.trim().split(/\s+/)[0] : dpt;
  const i = dptInfo(first);
  if (!i) return null;
  const r = dptRange(i.id);
  return {
    format: i.size ? `${i.format} · ${i.size}` : i.format,
    range: r && r.min !== null && r.max !== null ? { min: r.min, max: r.max, unit: i.unit } : null,
    resolution: i.resolution ? { value: i.resolution, unit: i.unit } : null,
  };
}

export function objectSizeBits(size) {
  const m = /^\s*(\d+)\s*(Bits?|Bytes?)\s*$/i.exec(String(size ?? ''));
  if (!m) return null;
  return /^bit/i.test(m[2]) ? Number(m[1]) : Number(m[1]) * 8;
}

export function gaBitsOf(dpt, bitsById = new Map()) {
  if (!dpt) return null;
  const main = dptParse(dpt)?.[0];
  return bitsById.get(dpt) ?? (main === undefined ? null : bitsById.get(`DPT-${main}`)) ?? dptSizeBits(dpt) ?? null;
}

export function dptFitsBits(dpt, bits, bitsById = new Map()) {
  const known = (b) => Number.isFinite(b) && b > 0;
  if (!dpt || !known(bits)) return true;
  const own = gaBitsOf(dpt, bitsById);
  return !known(own) || own === bits;
}

export function gaSizeBits(linkedBits, dpt, bitsById = new Map()) {
  return Number.isFinite(linkedBits) && linkedBits > 0 ? linkedBits : gaBitsOf(dpt, bitsById);
}

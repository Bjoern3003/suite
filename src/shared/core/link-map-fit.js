import { dptInfo, dptParse, normalizeDpt } from './dpt-spec.js';
import { firstDpt, gaBitsOf } from './link-rules.js';

const known = (b) => Number.isFinite(b) && b > 0;

export const dptsOf = (dpt) => (typeof dpt === 'string' ? dpt.trim().split(/\s+/) : []).map((d) => normalizeDpt(d)).filter(Boolean);

export function mapBits(el) {
  if (known(el?.bits)) return el.bits;
  return gaBitsOf(firstDpt(el?.dpt)) ?? null;
}

export function mapFit(a, b) {
  const [ba, bb] = [mapBits(a), mapBits(b)];
  if (known(ba) && known(bb) && ba !== bb) return 'bad';
  const [da, db] = [dptsOf(a?.dpt), dptsOf(b?.dpt)];
  if (!da.length || !db.length || !known(ba) || !known(bb)) {
    if (da.length && db.length) {
      if (da.some((x) => db.includes(x) && dptParse(x).length === 2)) return 'same';
      if (da.some((x) => db.some((y) => dptParse(x)[0] === dptParse(y)[0]))) return 'main';
    }
    return 'unknown';
  }
  if (da.some((x) => db.includes(x) && dptParse(x).length === 2)) return 'same';
  if (da.some((x) => db.some((y) => dptParse(x)[0] === dptParse(y)[0]))) return 'main';
  return 'size';
}

export const FIT_WEIGHT = { same: 1, main: 0.9, unknown: 0.75, size: 0.4, bad: 0 };
export const FIT_SPECIFIC = 0.7;

const unitBase = (u) => String(u ?? '').replace(/^[kMm](?=\S)/, '');

export function fitWeight(a, b, fit) {
  if (fit !== 'main') return FIT_WEIGHT[fit];
  const [pa, pb] = [dptsOf(a?.dpt).map(dptParse), dptsOf(b?.dpt).map(dptParse)];
  if (pa.some((x) => x[0] === 1) && pb.some((x) => x[0] === 1)) {
    const generic = (list) => list.some((x) => x[0] === 1 && (x.length === 1 || x[1] === 1));
    return generic(pa) || generic(pb) ? FIT_WEIGHT.main : FIT_SPECIFIC;
  }
  const ua = dptsOf(a?.dpt).map((d) => unitBase(dptInfo(d)?.unit)).filter(Boolean);
  const ub = dptsOf(b?.dpt).map((d) => unitBase(dptInfo(d)?.unit)).filter(Boolean);
  return ua.length && ub.length && !ua.some((u) => ub.includes(u)) ? FIT_SPECIFIC - 0.1 : FIT_WEIGHT.main;
}

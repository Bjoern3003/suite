
export const BUS_CURRENT_GUESS = 10;

export function busCurrentOf(value) {
  if (value == null || typeof value === 'boolean') return null;
  const s = typeof value === 'string' ? value.trim() : value;
  if (s === '') return null;
  const n = Number(s);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

export function busCurrentText(value, locale) {
  const n = busCurrentOf(value);
  return n == null ? '' : n.toLocaleString(locale, { maximumFractionDigits: 3 });
}

export function busCurrentSum(rows) {
  let mA = 0;
  let supply = 0;
  let estimated = false;
  for (const r of rows) {
    if (r.powerSupply === true) { if (r.busCurrent != null) supply += r.busCurrent; continue; }
    if (r.busCurrent != null) mA += r.busCurrent;
    else if (r.productKnown) { mA += BUS_CURRENT_GUESS; estimated = true; }
  }
  return { mA, supply, estimated };
}

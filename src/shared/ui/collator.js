
export const NATURAL = new Intl.Collator('de', { numeric: true });
export const NATURAL_BASE = new Intl.Collator('de', { numeric: true, sensitivity: 'base' });
export const GERMAN = new Intl.Collator('de');

const gebaut = new Map();
export function collatorFor(locale, options = {}) {
  const key = `${locale ?? ''}|${JSON.stringify(options)}`;
  let c = gebaut.get(key);
  if (!c) { c = new Intl.Collator(locale, options); gebaut.set(key, c); }
  return c;
}

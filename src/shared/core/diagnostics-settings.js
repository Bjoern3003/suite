
export const DIAGNOSTICS_KEYS = ['maxTelegrams'];
export const DEFAULT_MAX_TELEGRAMS = 100000;
export const DIAGNOSTICS_DEFAULTS = Object.freeze({ maxTelegrams: DEFAULT_MAX_TELEGRAMS });
export const DIAGNOSTICS_LIMITS = Object.freeze({ maxTelegrams: [1000, 500000] });

const isInt = (v) => typeof v === 'number' && Number.isInteger(v);

export function isDiagnosticsPatch(v) {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return false;
  return Object.entries(v).every(([k, n]) => DIAGNOSTICS_KEYS.includes(k) && isInt(n) && n >= DIAGNOSTICS_LIMITS[k][0] && n <= DIAGNOSTICS_LIMITS[k][1]);
}

export function normalizeDiagnostics(stored) {
  const out = { ...DIAGNOSTICS_DEFAULTS };
  if (stored && typeof stored === 'object') {
    for (const k of DIAGNOSTICS_KEYS) {
      const n = stored[k];
      if (isInt(n) && n >= DIAGNOSTICS_LIMITS[k][0] && n <= DIAGNOSTICS_LIMITS[k][1]) out[k] = n;
    }
  }
  return out;
}

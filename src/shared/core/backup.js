
export const BACKUP_KEYS = ['checkpoint', 'keepDays', 'keepWeeks'];
export const CHECKPOINT_MINUTES = Object.freeze([0, 5, 10, 15, 30, 60, 120, 180, 360, 720]);
export const BACKUP_DEFAULTS = Object.freeze({ checkpoint: 60, keepDays: 14, keepWeeks: 12 });
export const BACKUP_LIMITS = Object.freeze({ checkpoint: [0, 720], keepDays: [0, 3650], keepWeeks: [0, 520] });
export const CHECKPOINT_KEEP_HOURS = 24;
export const DAMAGED_PRODUCTS = 'damagedProducts';
const LEGACY_LIMITS = Object.freeze({ interval: [0, 1440], hours: [0, 720] });

const isInt = (v) => typeof v === 'number' && Number.isInteger(v);
const inLimits = (k, n, limits = BACKUP_LIMITS) => isInt(n) && n >= limits[k][0] && n <= limits[k][1];

export function isBackupPatch(v) {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return false;
  return Object.entries(v).every(([k, n]) => (k === 'checkpoint' ? CHECKPOINT_MINUTES.includes(n) : BACKUP_KEYS.includes(k) && inLimits(k, n)));
}

export function nearestCheckpointMinutes(minutes) {
  const choices = minutes > 0 ? CHECKPOINT_MINUTES.filter((m) => m > 0) : CHECKPOINT_MINUTES;
  let best = choices[0];
  for (const m of choices) if (Math.abs(m - minutes) < Math.abs(best - minutes)) best = m;
  return best;
}

export function readStoredBackup(stored) {
  if (!stored || typeof stored !== 'object' || Array.isArray(stored)) return undefined;
  const out = {};
  for (const k of BACKUP_KEYS) if (k === 'checkpoint' ? CHECKPOINT_MINUTES.includes(stored[k]) : inLimits(k, stored[k])) out[k] = stored[k];
  for (const k of Object.keys(LEGACY_LIMITS)) if (inLimits(k, stored[k], LEGACY_LIMITS)) out[k] = stored[k];
  return out;
}

export function normalizeBackup(stored) {
  const out = { ...BACKUP_DEFAULTS };
  const s = readStoredBackup(stored);
  if (!s) return out;
  for (const k of ['keepDays', 'keepWeeks']) if (k in s) out[k] = s[k];
  if ('checkpoint' in s) out.checkpoint = s.checkpoint;
  else if ('interval' in s) out.checkpoint = nearestCheckpointMinutes(s.interval);
  return out;
}

const HOUR = 3600e3;
const DAY = 24 * HOUR;
export const dayOf = (t) => Math.floor(t / DAY);
const weekOf = (t) => Math.floor((dayOf(t) + 3) / 7);

export function selectKeep(list, now, cfg) {
  const { keepDays: days, keepWeeks: weeks } = normalizeBackup(cfg);
  const keep = new Set();
  const items = [];
  for (const c of list) {
    const t = Date.parse(c.created);
    if (!Number.isFinite(t)) keep.add(c.id); else items.push({ id: c.id, t });
  }
  items.sort((a, b) => b.t - a.t);
  if (items.length) keep.add(items[0].id);
  const perDay = new Set();
  const perWeek = new Set();
  for (const { id, t } of items) {
    const age = now - t;
    if (age < days * DAY && !perDay.has(dayOf(t))) { perDay.add(dayOf(t)); keep.add(id); }
    if (age < weeks * 7 * DAY && !perWeek.has(weekOf(t))) { perWeek.add(weekOf(t)); keep.add(id); }
  }
  return keep;
}

export function selectCheckpointKeep(list, now) {
  const keep = new Set();
  let newest = null;
  for (const c of list) {
    const t = Date.parse(c.created);
    if (!Number.isFinite(t)) { keep.add(c.id); continue; }
    if (now - t < CHECKPOINT_KEEP_HOURS * HOUR) keep.add(c.id);
    const good = c.reason !== DAMAGED_PRODUCTS;
    if (!newest || (good === newest.good ? t > newest.t : good)) newest = { id: c.id, t, good };
  }
  if (newest) keep.add(newest.id);
  return keep;
}

export const DEFAULT_IDLE_LOCK_MINUTES = 15;
export const IDLE_LOCK_LIMITS = Object.freeze([0, 1440]);

export const isIdleLockMinutes = (v) => typeof v === 'number' && Number.isInteger(v) && v >= IDLE_LOCK_LIMITS[0] && v <= IDLE_LOCK_LIMITS[1];

export const idleLockMinutesOf = (settings) => (isIdleLockMinutes(settings?.idleLockMinutes) ? settings.idleLockMinutes : DEFAULT_IDLE_LOCK_MINUTES);

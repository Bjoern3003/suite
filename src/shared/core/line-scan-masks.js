
export const PID_PROGMODE = 54;
export const PID_LOAD_STATE_CONTROL = 5;
export const PID_RUN_STATE_CONTROL = 6;
export const PROG_MODE_ADDRESS = 0x0060;
export const RUN_ERROR_ADDRESS = 0x010d;

const PROG_PROPERTY = new Set([0x0705, 0x2705, 0x5705, 0x07b0, 0x17b0, 0x27b0, 0x57b0, 0x091a]);
const PROG_MEMORY = new Set([0x0010, 0x0011, 0x0012, 0x0013, 0x1012, 0x1013, 0x3012, 0x4012, 0x0020, 0x0021, 0x0025, 0x0701]);
export const progModeAccess = (mask) => (PROG_PROPERTY.has(mask) ? 'property' : PROG_MEMORY.has(mask) ? 'memory' : null);

const ETS_PROG_MEMORY = new Set([0x0700, 0x0705, 0x2705, 0x5705]);
export const switchProgModeAccess = (mask) => (ETS_PROG_MEMORY.has(mask) ? 'memory' : progModeAccess(mask));

export const COUPLER_MEMORY = new Set([0x0910, 0x0911]);
export const ALL_COUPLER_MASKS = new Set([0x0900, 0x0910, 0x0911, 0x0912, 0x091a, 0x1900, 0x2920]);
export const COUPLER_MASKS = new Set([...ALL_COUPLER_MASKS].filter((m) => m !== 0x0900 && !COUPLER_MEMORY.has(m)));
export function progModeRead(mask) {
  if (COUPLER_MEMORY.has(mask) || PROG_MEMORY.has(mask)) return ['memory'];
  if (mask === 0x0912 || PROG_PROPERTY.has(mask)) return ['property', 'memory'];
  return [];
}

export const LOAD_STATES = ['unloaded', 'loaded', 'loading', 'error', 'unloading', 'completing'];
export const RUN_STATES = ['halted', 'running', 'ready', 'terminated', 'starting', 'shuttingDown'];

export const NO_PROPERTIES = new Set([0x0010, 0x0011, 0x0012, 0x0013, 0x1012, 0x1013, 0x3012, 0x4012]);
export const BCU2 = new Set([0x0020, 0x0021, 0x0025]);

const isEmptyApp = (b) => b.every((x) => x === 0) || b.every((x) => x === 0xff);
export function parseProgramVersion(bytes) {
  const b = Uint8Array.from(bytes ?? []);
  if (b.length < 5) return null;
  return { manufacturer: (b[0] << 8) | b[1], number: (b[2] << 8) | b[3], version: b[4], empty: isEmptyApp(b.subarray(0, 5)) };
}
export function parseMemoryApplication(bytes, { short = false } = {}) {
  const b = Uint8Array.from(bytes ?? []);
  if (!short) return parseProgramVersion(b);
  if (b.length < 4) return null;
  return { manufacturer: b[0], number: (b[1] << 8) | b[2], version: b[3], empty: isEmptyApp(b.subarray(0, 4)) };
}

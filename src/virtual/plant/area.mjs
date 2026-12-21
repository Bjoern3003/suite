
import { COUPLER_PROFILES, PROFILES } from '../device/profiles.mjs';
import { couplerProfile, COUPLER_TYPE_NAMES } from '../device/profiles-coupler.mjs';
import { FORMAT, FORMAT_VERSION, DEFAULT_AREA } from './schema.mjs';

const hex4 = (n) => n.toString(16).toUpperCase().padStart(4, '0');

export const ROUTER_MASKS = [0x091a];
export const LINE_COUPLER_MASKS = [0x0900, 0x0910, 0x0911, 0x0912, 0x2920];
export const SEGMENT_COUPLER_MASKS = [0x0900, 0x0910, 0x0911, 0x0912, 0x091a, 0x2920];

export const COUPLER_TYPES = [0x0900, 0x0910, 0x0911, 0x0912, 0x091a, 0x2920].map((mask) => ({
  mask, name: COUPLER_PROFILES.get(mask).name,
  kinds: [...(ROUTER_MASKS.includes(mask) ? ['ipRouter'] : []), ...(LINE_COUPLER_MASKS.includes(mask) ? ['line'] : []), ...(SEGMENT_COUPLER_MASKS.includes(mask) ? ['segment'] : [])],
}));

export const DEVICE_TYPES = [...PROFILES.values()].map((p) => ({ mask: p.mask, name: p.name, family: p.family }));

export const couplerTypesOf = (kind) => ({ ipRouter: ROUTER_MASKS, line: LINE_COUPLER_MASKS, segment: SEGMENT_COUPLER_MASKS })[kind] ?? [];

export function couplerTypeChoices(mask, style = null) {
  if (!COUPLER_PROFILES.has(mask)) return [];
  const types = couplerProfile(mask, style, { segment: true }).coupler.couplerTypes;
  return types === null ? ['repeater'] : types.map((t) => COUPLER_TYPE_NAMES[t]);
}

export const areaLine = (area) => `${area}.0`;
export const lineOf = (area, y) => `${area}.${y}`;
export const routerIa = (area) => `${area}.0.0`;
export const lineCouplerIa = (area, y) => `${area}.${y}.0`;

export const suggestSerial = (mask, ordinal = 1) => `00FA${hex4(mask)}${hex4(ordinal)}`;

const COUPLER_VARIANTS = {
  af9b: { style: 'new', core: 2, tunnelling: 2 },
  af9a: { style: 'legacy' },
  af94: { style: 'new' }, af90: {}, af91: {}, af92: {}, af93: { style: 'legacy' }, af9f: {},
};

export const stylesOfMask = (mask) => (mask === 0x0912 || mask === 0x091a ? ['new', 'legacy'] : []);

const MEDIA_COUPLER_MASK = 0x2920;
const KIND_NAMES = { line: 'Linienkoppler', area: 'Bereichskoppler', segment: 'Segmentkoppler' };
export function couplerTypeName({ kind, mask, style = null, proxy = false }) {
  const base = kind === 'ipRouter' ? 'KNXnet/IP-Router' : mask === MEDIA_COUPLER_MASK ? (kind === 'segment' ? 'TP/RF-Segmentkoppler' : 'Medienkoppler') : KIND_NAMES[kind] ?? 'Koppler';
  const extra = [stylesOfMask(mask).length && style === 'legacy' ? 'legacy' : null, proxy ? 'Secure-Proxy' : null].filter(Boolean);
  return `${base}${extra.length ? ` (${extra.join(', ')})` : ''} ${hex4(mask)}`;
}

export function couplerVariantOf(key) {
  const c = COUPLER_VARIANTS[key];
  return c ? { style: c.style ?? null, core: c.core ?? 1, tunnelling: c.tunnelling ?? 1 } : null;
}

export function emptyPlant({ area = DEFAULT_AREA, manifest = null, name = 'OpenKNX Virtual' } = {}) {
  return { format: FORMAT, formatVersion: FORMAT_VERSION, name, area, products: manifest ? { manifest } : {}, lines: [], couplers: [], devices: [] };
}

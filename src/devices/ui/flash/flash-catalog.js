import { collatorFor } from '../../../shared/ui/collator.js';
import { buildCatalog, safeUrl } from '../../../shared/core/openknx-catalog-model.js';
import { pickVariant, variantOf } from '../../catalog/model/variant.mjs';

export function catalogOf(state) {
  if (!state || (!state.applications && !state.releases)) return null;
  return buildCatalog({ applications: state.applications, devices: state.devices, releases: state.releases });
}

export function defaultApp(model, firmware) {
  const hit = firmware ? model?.appOf(firmware) : null;
  return hit ? { app: hit.app, prerelease: hit.prerelease, label: hit.label } : null;
}

export const zipAssets = (release) => (release?.assets ?? []).filter((a) => /\.zip$/i.test(a.name ?? '') && safeUrl(a.url)?.startsWith('https://'));

const WANTED = {
  'rp-usb': ['uf2'], 'rp-drive': ['uf2'], knx: ['uf2'], 'esp-usb': ['factory'], ota: ['uf2', 'bin', 'gz'],
};
const variantKinds = (way, chip) => (way?.id === 'esp-usb' ? ['factory', 'bin'] : wantedOf(way, chip));
const wantedOf = (way, chip) => (way?.id === 'ota' && (chip ?? way.chipKnown) === 'esp' ? ['bin'] : WANTED[way?.id] ?? []);

const NUMERIC = collatorFor(undefined, { numeric: true });

export function fileChoices(files = [], way = null, deviceId = null, deviceChip = null) {
  const wanted = wantedOf(way, deviceChip);
  const rank = (f) => { const i = wanted.indexOf(f.kind); return i < 0 ? 99 : i; };
  let shown = files.filter((f) => rank(f) < 99);
  if (way?.id === 'ota') {
    const best = new Map();
    for (const f of shown) { const v = variantOf(f); if (!best.has(v) || rank(f) < best.get(v)) best.set(v, rank(f)); }
    shown = shown.filter((f) => rank(f) === best.get(variantOf(f)));
  }
  const count = new Map();
  for (const f of shown) count.set(f.base, (count.get(f.base) ?? 0) + 1);
  const list = shown.map((f) => ({ name: f.name, label: count.get(f.base) > 1 ? `${f.base} (${variantOf(f)})` : f.base, kind: f.kind, size: f.size, fits: true, variant: variantOf(f) }))
    .sort((a, b) => NUMERIC.compare(a.label, b.label));
  const variant = pickVariant(files.filter((f) => variantKinds(way, deviceChip).includes(f.kind)), deviceId);
  const pool = list.filter((f) => f.fits && (variant.variant === null ? variant.state === 'single' : f.variant === variant.variant));
  const best = [...pool].sort((a, b) => rank(a) - rank(b))[0];
  return { list, preferred: best?.name ?? null, variant };
}

export function deviceChipOf(ways = [], { reported = [], firmwareChip = null } = {}) {
  const seen = new Set();
  for (const w of ways) {
    if (w.id === 'rp-drive' && /^rp2(040|350)$/i.test(String(w.chip ?? ''))) seen.add(String(w.chip).toLowerCase());
    else if (w.id === 'rp-drive' || w.id === 'rp-usb') seen.add('rp');
    else if (w.id === 'esp-usb') seen.add('esp');
    else if (w.id === 'ota' && w.chipKnown) seen.add(w.chipKnown);
  }
  for (const c of reported ?? []) if (CHIPS.has(c)) seen.add(c);
  if (!seen.size) return CHIPS.has(firmwareChip) ? firmwareChip : null;
  const own = combine(seen);
  return own === 'rp' && (firmwareChip === 'rp2040' || firmwareChip === 'rp2350') ? firmwareChip : own;
}
const CHIPS = new Set(['esp', 'rp', 'rp2040', 'rp2350']);
function combine(seen) {
  if (seen.has('esp')) return seen.size === 1 ? 'esp' : null;
  const exact = [...seen].filter((c) => c !== 'rp');
  if (exact.length > 1) return null;
  return exact[0] ?? (seen.has('rp') ? 'rp' : null);
}

export const archChip = (arch) => { const a = String(arch ?? '').toUpperCase(); return a.startsWith('ESP32') ? 'esp' : a === 'RP2040' ? 'rp2040' : a === 'RP2350' ? 'rp2350' : null; };

export function firmwareChipOf(lists = []) {
  if (!lists.every(Array.isArray)) return null;
  const seen = new Set();
  for (const list of lists) for (const a of list) { const c = archChip(a); if (c) seen.add(c); }
  if (seen.has('esp')) return seen.size === 1 ? 'esp' : null;
  return seen.size === 2 ? 'rp' : [...seen][0] ?? null;
}

export const chipName = (chip) => ({ esp: 'ESP32', rp2040: 'RP2040', rp2350: 'RP2350', rp: 'RP2040/RP2350' })[chip] ?? '';

const archFits = (arch, chip) => {
  const c = archChip(arch);
  if (c === 'esp') return chip === 'esp';
  return c !== null && (chip === 'rp' || chip === c);
};

export function zipFits(archs, chip) {
  if (!chip || !Array.isArray(archs)) return null;
  if (archs.some((a) => a && archFits(a, chip))) return true;
  return archs.some((a) => !a) ? null : false;
}

export const appFits = (fits) => (fits.length && fits.every((f) => f === false) ? false : fits.some((f) => f === true) ? true : null);

export function versionText(v) {
  const s = String(v ?? '').trim();
  const m = /^v?(\d+(?:\.\d+)*)(.*)$/i.exec(s);
  if (!m) return s;
  const parts = m[1].split('.');
  while (parts.length < 3) parts.push('0');
  return `${parts.join('.')}${m[2]}`;
}

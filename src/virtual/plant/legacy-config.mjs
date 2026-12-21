import { createDummy } from '../device/device.mjs';
import { profileOf } from '../device/profiles.mjs';
import { COUPLER_TYPE_NAMES } from '../device/profiles-coupler.mjs';
import { DUMMY_FAST } from '../device/switches.mjs';
import { parseIa } from '../bus/addresses.mjs';

const maskOf = (v) => {
  const n = typeof v === 'number' ? v : parseInt(String(v ?? '').replace(/^0x/i, ''), 16);
  if (!Number.isInteger(n)) throw new RangeError(`Ungültige Maske: ${v}`);
  return n;
};
const isDummy = (d) => d && typeof d.attach === 'function' && typeof d.receive === 'function';

export function buildDevice(spec, { clock, resolveApp } = {}) {
  if (isDummy(spec)) return spec;
  if (isDummy(spec?.dummy)) return spec.dummy;
  if (!spec || typeof spec !== 'object') throw new TypeError('Gerät: Dummy, Preset oder Beschreibung erwartet');
  const mask = maskOf(spec.mask);
  const profile = profileOf(mask, { style: spec.style });
  const options = { ...(spec.options ?? {}), ...(clock ? { clock } : {}) };
  const common = { ia: spec.ia, serial: spec.serial, progMode: !!spec.progMode, fast: !!spec.fast, dummy: options, ...(spec.style ? { style: spec.style } : {}) };
  if (spec.app === 'loaded' || spec.app === true) {
    const dummy = resolveApp?.(spec, { mask, profile, common, clock }) ?? null;
    if (!dummy) throw new RangeError(`Keine Test-Applikation für Maske ${mask.toString(16).padStart(4, '0')} (${profile.family}); „loaded“ braucht den Haken resolveApp mit der Applikation der Familie`);
    return dummy;
  }
  const segment = profile.coupler && (spec.kind === 'segment' || (spec.kind === undefined && spec.ia !== undefined && (parseIa(spec.ia) & 0xff) !== 0));
  const type = typeof spec.couplerType === 'string' ? COUPLER_TYPE_NAMES.indexOf(spec.couplerType) : spec.couplerType;
  const dev = createDummy(profile, { ...(spec.ia !== undefined ? { ia: parseIa(spec.ia) } : {}), ...(spec.style ? { style: spec.style } : {}), ...(segment ? { segment: true } : {}), ...(Number.isInteger(type) && type >= 0 ? { couplerType: type } : {}),
    ...(spec.fast ? DUMMY_FAST : {}), ...(spec.serial ? { serial: spec.serial } : {}), ...options });
  if (spec.progMode) dev.setProgMode(true);
  return dev;
}

export function defaultConfig() {
  return {
    host: '127.0.0.1', port: 3671, line: '1.1', tunnels: 4, maxApdu: 15, name: 'OpenKNX Simulator',
    devices: [
      { mask: '0012', ia: '1.1.1', app: 'loaded' },
      { mask: '0021', ia: '1.1.2' },
      { mask: '0705', ia: '1.1.3', app: 'loaded' },
      { mask: '07B0', ia: '1.1.5', app: 'loaded' },
      { mask: '07B0', ia: '1.1.6', progMode: true },
    ],
  };
}

export function loadConfig(text) {
  let cfg;
  try { cfg = JSON.parse(text); } catch (e) { throw new Error(`The config is not valid JSON: ${e.message}`); }
  if (!cfg || typeof cfg !== 'object' || Array.isArray(cfg)) throw new Error('The config must be a JSON object');
  if (cfg.devices !== undefined && !Array.isArray(cfg.devices)) throw new Error('"devices" must be a list');
  if (cfg.lines !== undefined && (typeof cfg.lines !== 'object' || Array.isArray(cfg.lines))) throw new Error('"lines" must be an object { line: [devices] }');
  if (cfg.couplers !== undefined && !Array.isArray(cfg.couplers)) throw new Error('"couplers" must be a list');
  const base = defaultConfig();
  return { ...base, ...cfg, devices: cfg.devices ?? (cfg.lines || cfg.couplers || cfg.topology ? [] : base.devices) };
}

import fs from 'node:fs';
import path from 'node:path';
import { N_ } from '../bridge/editor-core.mjs';
import { createClock, createDummy } from '../device/device.mjs';
import { profileOf, maxApduOf, absentObjectsProblem } from '../device/profiles.mjs';
import { COUPLER_TYPE_NAMES } from '../device/profiles-coupler.mjs';
import { startSim } from './start-sim.mjs';
import { loadConfig as loadLegacyConfig } from './legacy-config.mjs';
import { preload, preloadCoupler } from './preload.mjs';
import { checkConfig } from './validate.mjs';
import { ProductError, orderInfoOf, hardwareTypeBytes, isSecureProduct } from './products.mjs';
import { firmwareOf } from './application.mjs';
import { ConfigError, makeError } from './errors.mjs';
import { parsePlantXml, isXmlText, XmlFileError } from './xml-file.mjs';
import { isIpDevice } from './ip-device.mjs';
import { enEntry } from './console-text.mjs';
import { createRfInterface } from './rf-interface.mjs';

function readError(file, e) {
  return new ConfigError([makeError('', e?.code === 'ENOENT' ? N_('Die Datei „{file}“ wurde nicht gefunden') : N_('Die Datei „{file}“ lässt sich nicht lesen: {reason}'), { file, reason: e?.message ?? String(e) })], { file });
}

function parseText(text, file = null) {
  if (isXmlText(text)) {
    try { const { raw, records } = parsePlantXml(text); return { raw, text, records }; } catch (e) {
      if (e instanceof XmlFileError) throw new ConfigError([makeError('', e.text, e.params)], { file });
      throw e;
    }
  }
  try { return { raw: JSON.parse(text), text }; } catch (e) { throw new ConfigError([makeError('', N_('Die Config ist kein gültiges JSON: {reason}'), { reason: e.message })], { file }); }
}

export function readConfigFile(file, { readFile = fs.readFileSync } = {}) {
  const abs = path.resolve(file);
  let text;
  try { text = String(readFile(abs)); } catch (e) { throw readError(abs, e); }
  return { ...parseText(text, abs), baseDir: path.dirname(abs), file: abs };
}

export function prepare(source, { baseDir, products = null, readFile = fs.readFileSync, migrateIp = false, imported = [], tolerate = null } = {}) {
  let raw; let text; let dir = baseDir ?? process.cwd(); let file = null; let records = null;
  if (typeof source === 'string' && !/^\s*[{[]/.test(source) && !isXmlText(source)) {
    const r = readConfigFile(source, { readFile });
    ({ raw, text, file, records = null } = r);
    dir = baseDir ?? r.baseDir;
  } else if (typeof source === 'string') ({ raw, text, records = null } = parseText(source));
  else { raw = source; text = JSON.stringify(source); }
  if (raw !== null && typeof raw === 'object' && !Array.isArray(raw) && !('format' in raw)) return { legacy: true, raw, text, records, config: null, errors: [], products: null, baseDir: dir, file };
  const { config, errors, moved, warnings } = checkConfig(raw, { products, baseDir: dir, migrateIp, imported, tolerate });
  return { legacy: false, raw, text, records, config, errors, products, baseDir: dir, file, moved, warnings };
}

export function loadPlantConfig(source, options = {}) {
  const p = prepare(source, options);
  if (p.legacy) throw new ConfigError([makeError('format', N_('Das ist eine Config im alten Format des Simulators (ohne „format“); sie lässt sich mit startPlant starten, aber nicht als Anlagen-Config laden'))], { file: p.file });
  if (p.errors.length) throw new ConfigError(p.errors, { file: p.file });
  return { config: p.config, products: p.products, baseDir: p.baseDir };
}

const capabilitiesOf = (info) => String(info?.couplerCapabilities ?? '').split(/\s+/).filter(Boolean);

export function secureOptionsOf(info, profile) {
  if (!isSecureProduct(info)) return null;
  const sizes = info.security && typeof info.security === 'object' ? info.security : {};
  const pick = (k) => (Number.isInteger(sizes[k]) && sizes[k] >= 0 ? { [k]: sizes[k] } : {});
  const proxy = capabilitiesOf(info).includes('SecurityProxy');
  return {
    ...(profile.coupler ? {} : { users: 1, tunnelingUsers: 0 }),
    ...pick('individualAddresses'), ...pick('groupKeys'), ...pick('p2pKeys'), ...pick('users'), ...pick('tunnelingUsers'), ...pick('groupObjects'),
    ...(proxy ? { proxyGroupKeys: Number.isInteger(sizes.proxyGroupKeys) && sizes.proxyGroupKeys >= 0 ? sizes.proxyGroupKeys : 32 } : {}),
  };
}

const hardwareTypeOf = (info) => info?.hardwareType || info?.appHardwareType?.() || null;

export function makeDummy(entry, { clock, coupler = false, dummy: extra = {} }) {
  const info = entry.info ?? null;
  const profile = profileOf(entry.mask, { style: entry.style ?? undefined, ipObject: info?.ipEnabled === true, extObjects: info?.extendedPropertyServices === true });
  const absent = entry.switches?.absentObjects;
  const absentProblem = absent?.length ? absentObjectsProblem(profile, absent) : null;
  if (absentProblem?.code === 'mask') throw new ProductError(N_('Der Schalter absentObjects gilt nur für Geräte der Maske 07B0 (die Maske {mask} verlangt ihre Objekte)'), { mask: entry.mask.toString(16).toUpperCase().padStart(4, '0') });
  if (absentProblem?.code === 'device') throw new ProductError(N_('Der Schalter absentObjects kann das Device Object (Index 0) nicht weglassen'), {});
  if (absentProblem) throw new ProductError(N_('Der Schalter absentObjects nennt Objektindizes, die das Gerät nicht führt: {indices}'), { indices: (absentProblem.indices ?? []).join(', ') });
  const secure = secureOptionsOf(info, profile);
  const apduLimit = maxApduOf(profile);
  const opts = {
    ...(apduLimit > 15 ? { maxApdu: entry.maxApdu ?? apduLimit } : {}),
    ...(secure ? { secure } : {}),
    ...extra, clock, serial: entry.serial, ...(entry.fdsk ? { fdsk: entry.fdsk } : {}), ...(entry.ia !== null ? { ia: entry.ia } : {}),
    ...(info?.orderNumber ? { orderInfo: orderInfoOf(info.orderNumber) } : {}), ...(hardwareTypeOf(info) ? { hardwareType: hardwareTypeBytes(hardwareTypeOf(info)) } : {}),
    ...(Number.isInteger(info?.manufacturer) && info.manufacturer > 0 && info.manufacturer <= 0xffff ? { manufacturer: info.manufacturer } : {}),
    ...(firmwareOf(info) ? { firmware: firmwareOf(info) } : {}),
    ...(entry.style ? { style: entry.style } : {}),
    ...(coupler && (entry.kind === 'segment' || capabilitiesOf(info).includes('SegmentCoupler')) ? { segment: true } : {}),
    ...(coupler && entry.couplerType ? { couplerType: COUPLER_TYPE_NAMES.indexOf(entry.couplerType) } : {}),
    ...(info?.loadProps ? { loadProps: info.loadProps() } : {}),
    ...(entry.doa ? { doa: entry.doa } : {}), ...(entry.rf?.unidirectional ? { unidirectional: true } : {}), ...(entry.rf?.multi ? { rfMulti: true } : {}),
    ...(entry.retransmitterStart ? { retransmitter: true } : {}), ...(entry.cells ? { cell: entry.cells } : {}),
    ...(entry.serialTableStart?.length ? { serialTable: entry.serialTableStart } : {}), ...(entry.groupAddressing ? { groupAddressing: entry.groupAddressing } : {}),
    ...(coupler && entry.rfTranslation ? { rfTranslation: entry.rfTranslation } : {}),
    ...(info?.hasIndividualAddress === false ? { passive: true } : {}),
    ...(entry.switches ?? {}),
    ...(entry.faults ? { faults: { ...extra.faults, ...entry.faults } } : {}),
    ...(entry.symbolStore ? { symbolStore: true } : {}),
    ...(entry.functionTest ? { functionTest: true } : {}),
  };
  if (entry.preload !== 'loaded') return createDummy(profile, opts);
  if (coupler) return preloadCoupler(createDummy(profile, opts), { gas: entry.gas });
  if (info.noApplication) throw new ProductError(N_('Das Produkt „{key}“ hat kein Applikationsprogramm: es lässt sich nichts vorladen'), { key: info.key });
  if (info.number === null) throw new ProductError(N_('Die Applikationskennung „{appId}“ des Produkts ist nicht lesbar'), { appId: info.appId });
  const own = { manufacturer: info.manufacturer, number: info.number, version: info.version };
  const image = info.image({ ia: entry.ia ?? 0xffff });
  if (profile.family === 'bcu1' || profile.family === 'bcu2') {
    const dev = createDummy(profile, { ...opts, memoryImage: image.memory });
    dev.forceLoaded({ app: own });
    return dev;
  }
  return preload(createDummy(profile, opts), { model: info.model(), image, appId: own });
}

export const ipDeviceSpec = (d, dummy) => ({ dummy, tunnels: d.tunnelIas ?? [], endpoint: { maxApdu: dummy.maxApdu, ...(d.endpoint ?? {}) } });

export const rfInterfaceSpec = (x, iface) => ({ iface, bus: x.bus, endpoint: { ...(x.endpoint ?? {}) }, maxApdu: x.maxApdu, name: x.name ?? x.endpoint?.name ?? null });

export const couplerSpec = (c, dummy) => ({
  kind: c.kind, dummy, ...(c.segments ? { segments: c.segments } : {}),
  ...(c.kind === 'ipRouter' || (c.kind === 'segment' && c.mask === 0x091a) ? { tunnels: c.tunnelIas, endpoint: { maxApdu: dummy.maxApdu, ...(c.endpoint ?? {}) } } : {}),
});

export function buildSimOptions(config, { clock = createClock(), dummy = {} } = {}) {
  const errors = [];
  const made = [];
  const build = (entry, base, opts) => {
    try { const made1 = makeDummy(entry, { clock, dummy, ...opts }); made.push(made1); return made1; } catch (err) {
      if (!(err instanceof ProductError)) throw err;
      errors.push(makeError(`${base}.product`, err.text, err.params));
      return null;
    }
  };
  const devices = config.devices.map((d, i) => ({ id: d.id, entry: d, dummy: build(d, `devices[${i}]`, {}) }));
  const couplers = config.couplers.map((c, i) => ({ id: c.id, entry: c, dummy: build(c, `couplers[${i}]`, { coupler: true }) }));
  if (errors.length) { for (const d of made) d.stop(); clock.stop(); throw new ConfigError(errors); }
  const interfaces = (config.interfaces ?? []).map((x) => ({ id: x.id, entry: x, iface: createRfInterface(x) }));

  const lines = {};
  for (const l of config.lines) lines[l.id] = { segments: Array.from({ length: l.segments }, () => []), media: l.media, domains: l.domains };
  for (const d of devices) (lines[d.entry.line] ??= { segments: [[]] }).segments[d.entry.segment].push(d.dummy);
  const iface = config.interface;
  const options = {
    noCentral: true, name: config.name, sendLimit: config.sendLimit, backboneKey: config.backboneKey, clock, host: iface.host, maxApdu: iface.maxApdu, lines,
    couplers: couplers.map(({ entry, dummy }) => couplerSpec(entry, dummy)),
    ipDevices: devices.filter(({ entry }) => isIpDevice(entry.mask)).map(({ entry, dummy }) => ipDeviceSpec(entry, dummy)),
    rfInterfaces: interfaces.map(({ entry, iface }) => rfInterfaceSpec(entry, iface)),
  };
  return { options, plant: { name: config.name, area: config.area, config, devices, couplers, interfaces }, dummies: made };
}

export async function startPlant(source, { baseDir, products, readFile, resolveApp, sim: overrides = {}, log = (entry) => console.warn(`warning: ${enEntry(entry)}`) } = {}) {
  const p = prepare(source, { baseDir, products, readFile, tolerate: 'all' });
  if (p.legacy) return startSim({ ...loadLegacyConfig(p.text), ...(resolveApp ? { resolveApp } : {}), ...overrides });
  if (p.errors.length) throw new ConfigError(p.errors, { file: p.file });
  for (const w of p.warnings ?? []) log({ level: 'warn', text: w.text, params: w.params, msg: w.msg, path: w.path, code: w.code });
  const clock = createClock();
  const { options, plant, dummies } = buildSimOptions(p.config, { clock });
  let sim;
  try { sim = await startSim({ ...options, ...overrides }); } catch (e) { for (const d of dummies) d.stop(); clock.stop(); throw e; }
  sim.plant = plant;
  return sim;
}

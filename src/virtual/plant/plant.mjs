import fs from 'node:fs';
import path from 'node:path';
import { N_, format, iaText, PORTS } from '../bridge/editor-core.mjs';
import { createClock } from '../device/device.mjs';
import { createExternPorts } from './extern-ports.mjs';
import { profileOf, maxApduOf, SECURE_APDU_NEEDED } from '../device/profiles.mjs';
import { readTables } from '../device/tables.mjs';
import { programmedValues } from './programmed.mjs';
import { persist, restore, StateMismatch, PERSIST_VERSION } from '../device/persist.mjs';
import { buildTopology, segmentName, lineOfIa } from '../bus/topology.mjs';
import { parseIa } from '../bus/addresses.mjs';
import { startSim } from './start-sim.mjs';
import { buildDevice } from './legacy-config.mjs';
import { prepare, buildSimOptions, makeDummy, couplerSpec, ipDeviceSpec } from './load.mjs';
import { isIpDevice, freeBackboneIa, BACKBONE_LINE } from './ip-device.mjs';
import { checkConfig, toleranceKey } from './validate.mjs';
import { createProducts, ProductError, isSecureProduct } from './products.mjs';
import { createImportedStore, importedDirFor, reconstructView } from './imported-products.mjs';
import { hardwareOf, sameHardware, resolveApplication, versionTextOf } from './application.mjs';
import { parseProjectApp } from '../bridge/editor-core.mjs';
import { normalizeSerial, normalizeFdsk, serialUsable } from './schema.mjs';
import { serialText, keyOfEntry as keyOf, wasWithoutSerial } from './serial.mjs';
import { ConfigError, PlantError, makeError } from './errors.mjs';
import { createStateFile, stateFileFor, STATE_WRITE_DELAY_MS, EXTERNAL_CHANGE } from './state-file.mjs';
import { createWriteLogFile, writeLogFileFor } from './write-log-file.mjs';
import { plantXml, readXmlFile, asideXmlFile, isXmlText, isXmlPath, XmlFileError } from './xml-file.mjs';
import { writeFileAtomic, readFileSync as readFileRetry } from './fs-atomic.mjs';
import { jsonText } from './json-text.mjs';
import { describeTelegram, createSecureTelegrams } from './telegram.mjs';
import { fdskOf, certificateOf } from '../device/secure/index.mjs';
import { RF_INTERFACE_KIND, RfInterfaceStateError, RF_STATE_TEXT } from './rf-interface.mjs';

const hex4 = (n) => n.toString(16).toUpperCase().padStart(4, '0');
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const DEVICE_KEYS = ['id', 'line', 'segment', 'mask', 'product', 'serial', 'fdsk', 'ia', 'preload', 'comment'];
const LOG_LIMIT = 200;
const ENDPOINT_TEXT = {
  ipRouter: N_('IP-Router {ia}: Port {port} auf {host} lässt sich nicht öffnen ({reason}) – die Schnittstelle bleibt zu, die Anlage läuft weiter'),
  ipDevice: N_('IP-Gerät {ia}: Port {port} auf {host} lässt sich nicht öffnen ({reason}) – die Schnittstelle bleibt zu, die Anlage läuft weiter'),
  rfInterface: N_('RF-Schnittstelle {ia}: Port {port} auf {host} lässt sich nicht öffnen ({reason}) – die Schnittstelle bleibt zu, die Anlage läuft weiter'),
};
const ENDPOINT_FALLBACK_TEXT = {
  ipRouter: N_('IP-Router {ia}: Port {wanted} auf {host} ist belegt ({reason}) – für diese Sitzung gilt der freie Port {port}; der gespeicherte Port bleibt unverändert'),
  ipDevice: N_('IP-Gerät {ia}: Port {wanted} auf {host} ist belegt ({reason}) – für diese Sitzung gilt der freie Port {port}; der gespeicherte Port bleibt unverändert'),
  rfInterface: N_('RF-Schnittstelle {ia}: Port {wanted} auf {host} ist belegt ({reason}) – für diese Sitzung gilt der freie Port {port}; der gespeicherte Port bleibt unverändert'),
};
const endpointReason = (code) => (code === 'EADDRINUSE' ? 'busy' : String(code));

const isFactoryEntry = (entry, kind) => entry.preload !== 'loaded' && (kind === 'coupler' ? !entry.couplerType : entry.ia === null);

export async function createPlant(source, {
  baseDir, products, readFile, stateFile, configFile, xmlFile, recovery = null, reset = false, enabled = true, sim = {}, dummy = {}, log = null, importedProducts = {},
  writeDelayMs = STATE_WRITE_DELAY_MS, maxWaitMs = 5000, exitHook = false, writeLogFile, retryMaxMs, fsImpl = fs, sleep,
} = {}) {
  const xmlSource = typeof source === 'string' && (isXmlText(source) || isXmlPath(source));
  const xmlPath = xmlFile === false ? null : typeof xmlFile === 'string' ? path.resolve(xmlFile) : xmlSource && isXmlPath(source) ? path.resolve(source) : null;
  const retryIo = { ...(sleep ? { sleep } : {}), ...(retryMaxMs !== undefined ? { maxMs: retryMaxMs } : {}) };
  const sourceFile = typeof source === 'string' && !/^\s*[{[]/.test(source) && !isXmlText(source) ? path.resolve(source) : null;
  const anlageFile = xmlPath ?? (configFile ? path.resolve(configFile) : sourceFile);
  const store = createImportedStore({ dir: importedDirFor(anlageFile), fsImpl, onChange: (ev) => emit({ type: 'products', ...ev }), log: (e) => note('warn', e.text, e.params), ...importedProducts });
  await store.load();
  if (products) store.attach(products);
  let src = source;
  let asided = null;
  if (xmlPath && !xmlSource) {
    let found = null;
    try { found = readXmlFile(xmlPath, { fsImpl, ...retryIo }); } catch (e) {
      if (!(e instanceof XmlFileError)) throw e;
      asided = { alt: asideXmlFile(xmlPath, { fsImpl }), reason: e.message };
    }
    if (found) src = xmlPath;
  }
  let p = prepare(src, { baseDir, products, readFile: readFile ?? ((f) => readFileRetry(f, { fsImpl, ...retryIo })), migrateIp: true, imported: store.entries(), tolerate: 'all' });
  const movedIp = [];
  if (!p.legacy && !p.errors.length && p.moved?.length) {
    const raw0 = structuredClone(p.raw);
    const used = new Set([...(raw0.devices ?? []), ...(raw0.couplers ?? [])].map((x) => x?.ia).filter((x) => typeof x === 'string'));
    for (const m of p.moved) {
      const d = raw0.devices[m.index];
      const ia = freeBackboneIa(used);
      used.add(ia);
      d.line = BACKBONE_LINE;
      delete d.segment;
      d.ia = ia;
      movedIp.push({ index: m.index, id: p.config.devices[m.index].id, from: m.from, ia });
    }
    const again = prepare(raw0, { baseDir: p.baseDir, products: p.products ?? products, readFile, imported: store.entries(), tolerate: 'all' });
    p = { ...again, file: p.file, text: p.text, records: p.records };
  }
  if (p.legacy) throw new ConfigError([makeError('format', N_('Das ist eine Config im alten Format des Simulators (ohne „format“); sie lässt sich mit startPlant starten, aber nicht als Anlagen-Config laden'))], { file: p.file });
  if (p.errors.length) { store.dispose(); throw new ConfigError(p.errors, { file: p.file }); }
  const fromXml = src !== source || xmlSource;
  let config = p.config;
  const raw = structuredClone(p.raw);
  const droppedSerials = [];
  for (const k of ['devices', 'couplers']) config[k].forEach((entry, i) => { if (entry.serial === null && isObj(raw[k]?.[i]) && 'serial' in raw[k][i]) { droppedSerials.push({ id: entry.id, serial: raw[k][i].serial }); delete raw[k][i].serial; } });
  for (const k of ['devices', 'couplers', 'interfaces']) (config[k] ?? []).forEach((entry, i) => { if (entry.serial && isObj(raw[k]?.[i]) && !raw[k][i].serial) raw[k][i].serial = entry.serial; });
  for (const k of ['devices', 'couplers']) config[k].forEach((entry, i) => { if (!entry.serial && isObj(raw[k]?.[i]) && (raw[k][i].id === undefined || raw[k][i].id === null || raw[k][i].id === '')) raw[k][i].id = entry.id; });
  config.interfaces.forEach((x, i) => { if (isObj(raw.interfaces?.[i]) && !Array.isArray(raw.interfaces[i].tunnels)) raw.interfaces[i].tunnels = x.tunnelIas.map(iaText); });
  const registry = products ?? createProducts({ manifest: config.products.manifest, baseDir: p.baseDir, imported: store.entries(), ...(readFile ? { readFile } : {}) });
  const legacy = new Map((p.warnings ?? []).map((w) => [toleranceKey(w.key, w.code), w.sig]));
  const legacyKey = (k) => JSON.parse(k)[0];
  const untolerate = (key) => { for (const k of [...legacy.keys()]) if (legacyKey(k) === key) legacy.delete(k); };
  const check = (candidate) => {
    const present = new Set([...config.devices, ...config.couplers].map((x) => keyOf(x)));
    return checkConfig(candidate, { products: registry, baseDir: p.baseDir, tolerate: new Map([...legacy].filter(([k]) => present.has(legacyKey(k)))) });
  };
  store.attach(registry, false);
  const cfgFile = configFile ?? p.file;
  const xmlMode = !!xmlPath;
  const statePath = xmlMode ? xmlPath : stateFile === false ? null : stateFile ?? (cfgFile ? stateFileFor(cfgFile) : null);
  const io = { fsImpl, ...retryIo };

  const logs = [];
  const listeners = new Set();
  const emit = (event) => { for (const fn of [...listeners]) { try { fn(event); } catch { } } };
  const note = (level, text, params = null, nested = null) => {
    const entry = { level, text, params, msg: format(text, params), time: Date.now(), ...(nested ? { nested } : {}) };
    logs.push(entry);
    if (logs.length > LOG_LIMIT) logs.shift();
    try { log?.(entry); } catch { }
    emit({ type: 'log', entry });
  };

  const recoveryView = recovery ? {
    kind: recovery.kind, action: recovery.action, file: recovery.file, name: path.basename(recovery.file), asideFile: recovery.asideFile ?? null, asideName: recovery.asideFile ? path.basename(recovery.asideFile) : null,
    saved: recovery.saved === true, reason: { ...recovery.reason }, ...(recovery.asideError ? { asideError: { ...recovery.asideError } } : {}),
  } : null;
  if (recoveryView) {
    const params = { file: recoveryView.file, aside: recoveryView.asideFile, reason: recoveryView.reason.msg, error: recoveryView.asideError?.msg ?? '' };
    note('warn', recoveryView.action === 'setAside' ? N_('Die Anlagendatei „{file}“ war nicht lesbar ({reason}) und wurde als „{aside}“ beiseitegelegt; die Anlage beginnt leer und wird neu gespeichert')
      : recoveryView.asideError ? N_('Die Anlagendatei „{file}“ ist nicht lesbar ({reason}) und lässt sich nicht beiseitelegen ({error}); sie bleibt unverändert. Die Anlage läuft leer nur im Speicher, NICHTS wird gespeichert')
        : N_('Die Anlagendatei „{file}“ lässt sich gerade nicht lesen ({reason}); sie bleibt unverändert. Die Anlage läuft leer nur im Speicher, NICHTS wird gespeichert'), params, { reason: recoveryView.reason, ...(recoveryView.asideError ? { error: recoveryView.asideError } : {}) });
  }

  const warnTunnelling = (entries) => {
    for (const c of entries) {
      if (c.kind !== 'ipRouter' || c.endpoint?.tunnelling !== 2) continue;
      const core = c.endpoint?.core ?? profileOf(c.mask, { style: c.style ?? undefined }).ipServices?.core ?? 1;
      if (core < 2) note('warn', N_('Router {id} ({ia}): Tunnelling v2 braucht Core v2 – es gilt Tunnelling v1'), { id: c.id, ia: iaText(c.ia) });
    }
  };
  warnTunnelling(config.couplers);
  for (const w of p.warnings ?? []) note('warn', w.text, w.params);
  for (const m of movedIp) note('info', N_('Das IP-Gerät {id} lag auf der TP-Linie {from} und liegt jetzt auf 0.0 IP-Backbone mit der Adresse {ia}'), { id: m.id, from: m.from, ia: m.ia });
  if (droppedSerials.length) note('info', N_('Die Seriennummer von {ids} entfällt: Geräte dieser Maske haben keine und werden über ihre Kennung geführt'), { ids: droppedSerials.map((d) => d.id).join(', ') });

  const programmedCache = new WeakMap();
  const infos = new Map();
  const override = { raw: null };
  const xmlOptions = xmlMode ? { render: (recs) => plantXml({ raw: override.raw ?? raw, records: recs }), keepEmpty: true, checkDisk: true } : {};
  const sf = statePath ? createStateFile(statePath, { collect: (serial) => collect(serial), log: (t, params) => note('warn', t, params), delayMs: writeDelayMs, maxWaitMs, ...xmlOptions, ...io }) : null;
  const wlPath = writeLogFile === false ? null : typeof writeLogFile === 'string' ? path.resolve(writeLogFile) : statePath ? writeLogFileFor(statePath) : null;
  const wl = wlPath ? createWriteLogFile(wlPath, { delayMs: writeDelayMs, fsImpl, log: (t, params) => note('warn', t, params), collect: () => Object.fromEntries([...infos.values()].filter((i) => i.dummy.writeLog?.entries.length).map((i) => [i.serial, { id: i.id, entries: i.dummy.writeLog.entries }])) }) : null;
  const wlRecords = wl ? wl.read() : new Map();
  let records;
  if (xmlMode) {
    if (asided) note('warn', N_('Die Anlagendatei „{file}“ ist unbrauchbar ({reason}) und wurde als „{alt}“ beiseitegelegt; die Anlage wird neu angelegt'), { file: xmlPath, alt: asided.alt, reason: asided.reason });
    if (fromXml) {
      sf.adopt(p.records ?? new Map(), p.file === xmlPath ? p.text : null);
      if (src !== source && !xmlSource) note('info', N_('Die Anlage liegt in „{file}“; die angegebene Quelle bleibt unverändert und wird nicht gelesen'), { file: xmlPath });
    } else {
      const legacyState = stateFile === false ? null : stateFile ?? (p.file ? stateFileFor(p.file) : null);
      const old = legacyState && legacyState !== xmlPath ? createStateFile(legacyState, { log: (t, params) => note('warn', t, params), ...io }).read() : new Map();
      sf.adopt(old, null);
      note('info', N_('Die Anlage wird in „{file}“ (XML) gespeichert; die JSON-Dateien bleiben unverändert'), { file: xmlPath });
    }
    records = sf.records;
  } else records = sf ? sf.read() : new Map(p.records ?? []);
  for (const m of movedIp) {
    const key = keyOf(config.devices[m.index]);
    const rec = records.get(key);
    if (isObj(rec) && typeof rec.ia === 'string' && rec.ia !== '15.15.255') { rec.ia = m.ia; sf?.set(key, rec); }
  }
  if (reset && sf) { sf.clear(); note('info', N_('Zustand zurückgesetzt: alle Geräte starten im Werkszustand')); }

  const all = [...config.devices.map((entry) => ({ entry, kind: 'device' })), ...config.couplers.map((entry) => ({ entry, kind: 'coupler' }))];
  const productOf = (entry) => entry.info?.appId ?? null;
  const label = (entry) => ({ serial: keyOf(entry), id: entry.id });

  function sameProduct(recProduct, entry) {
    const mine = productOf(entry);
    if (recProduct === mine) return true;
    if (recProduct === null || mine === null || !entry.info) return false;
    const old = parseProjectApp(recProduct);
    if (!old) return false;
    const cand = registry.all().find((p) => p.number !== null && p.manufacturer === old.manufacturer && p.number === old.number && p.version === old.version && p.mask === entry.info.mask);
    if (cand) return sameHardware(cand, entry.info);
    return old.manufacturer === entry.info.manufacturer && old.number === entry.info.number;
  }

  function mismatch(entry, kind, rec) {
    if (!isObj(rec)) return { text: N_('Zustand des Geräts {serial} ({id}) verworfen: {reason}'), params: { ...label(entry), reason: 'kein Objekt' } };
    if (Number.isInteger(rec.version) && rec.version > PERSIST_VERSION) return { text: N_('Zustand des Geräts {serial} ({id}) verworfen: er hat die neuere Version {version} (unterstützt: {supported})'), params: { ...label(entry), version: rec.version, supported: PERSIST_VERSION } };
    if (rec.kind !== kind) return { text: N_('Zustand des Geräts {serial} ({id}) verworfen: aus einem Koppler wurde ein Endgerät oder umgekehrt'), params: label(entry) };
    if (rec.mask !== hex4(entry.mask)) return { text: N_('Zustand des Geräts {serial} ({id}) verworfen: die Maske hat sich geändert (Zustand {found}, Config {mask})'), params: { ...label(entry), found: String(rec.mask), mask: hex4(entry.mask) } };
    if (!sameProduct(rec.product ?? null, entry)) return { text: N_('Zustand des Geräts {serial} ({id}) verworfen: das Produkt hat sich geändert (Zustand {found}, Config {product})'), params: { ...label(entry), found: String(rec.product ?? '–'), product: String(productOf(entry) ?? '–') } };
    return null;
  }

  for (const { entry, kind } of all) {
    const key = keyOf(entry);
    if (records.has(key) || (entry.serial !== null && !wasWithoutSerial(entry.mask, entry.style))) continue;
    const old = [...records].find(([k, r]) => k !== key && isObj(r) && r.id === entry.id && r.kind === kind && !all.some((a) => keyOf(a.entry) === k));
    if (!old) continue;
    records.delete(old[0]);
    sf?.delete(old[0]);
    records.set(key, old[1]);
    sf?.set(key, old[1]);
  }
  const known = new Set([...all.map((a) => keyOf(a.entry)), ...config.interfaces.map((x) => x.serial)]);
  for (const serial of [...records.keys()]) {
    if (known.has(serial)) continue;
    note('warn', N_('Zustand des Geräts {serial} ({id}) verworfen: es steht nicht mehr in der Config'), { serial, id: records.get(serial)?.id ?? '–' });
    records.delete(serial);
    sf?.delete(serial);
  }
  const status = new Map();
  for (const { entry, kind } of all) {
    const rec = reset ? null : records.get(keyOf(entry));
    if (!rec) { if (reset && !isFactoryEntry(entry, kind)) status.set(keyOf(entry), 'factory'); continue; }
    const bad = mismatch(entry, kind, rec);
    if (bad) { note('warn', bad.text, bad.params); records.delete(keyOf(entry)); sf?.delete(keyOf(entry)); continue; }
    status.set(keyOf(entry), rec.factory ? 'factory' : 'restore');
  }

  const factory = (serial) => status.get(serial) === 'factory';
  const asBuilt = { ...config, devices: config.devices.map((d) => (factory(keyOf(d)) ? { ...d, preload: 'factory', ia: null } : d)), couplers: config.couplers.map((c) => (factory(keyOf(c)) ? { ...c, preload: 'factory', gas: [], couplerType: null } : c)) };
  const clock = createClock();
  const built = buildSimOptions(asBuilt, { clock, dummy });
  const byEntry = (list, plantList, kind) => list.map((entry, i) => ({ entry, kind, id: plantList[i].id, dummy: plantList[i].dummy }));
  const parts = [...byEntry(config.devices, built.plant.devices, 'device'), ...byEntry(config.couplers, built.plant.couplers, 'coupler')];
  const stopAll = () => { for (const d of built.dummies) d.stop(); clock.stop(); };

  try { for (const part of parts) {
    const { entry, kind, dummy: dev } = part;
    part.product = productOf(entry);
    part.pristine = JSON.stringify(persist(dev));
    part.baseline = null;
    const st = status.get(keyOf(entry));
    if (st === 'factory') part.baseline = isFactoryEntry(entry, kind) ? null : { version: PERSIST_VERSION, id: entry.id, kind, mask: hex4(entry.mask), product: part.product, factory: true };
    if (st !== 'restore') continue;
    const rec = records.get(keyOf(entry));
    try {
      const pin = kind === 'coupler' || !stateIaFits(entry, rec.ia);
      restore(dev, rec, pin ? { ia: entry.ia ?? 0xffff } : {});
      if (kind !== 'coupler' && pin) note('info', N_('Gerät {serial} ({id}): die Adresse {found} im Zustand gehört nicht zur Linie {line}, es gilt die Adresse {ia} der Config'), { ...label(entry), found: rec.ia, line: entry.line, ia: iaText(entry.ia ?? 0xffff) });
      if (kind === 'coupler' && rec.ia !== iaText(entry.ia)) note('info', N_('Koppler {serial} ({id}): die Adresse {found} im Zustand passt nicht zur Topologie, es gilt die Adresse {ia} der Config'), { ...label(entry), found: rec.ia, ia: iaText(entry.ia) });
    } catch (e) {
      if (!(e instanceof StateMismatch)) throw e;
      note('warn', N_('Zustand des Geräts {serial} ({id}) verworfen: {reason}'), { ...label(entry), reason: e.message });
      records.delete(keyOf(entry));
      sf.delete(keyOf(entry));
    }
  } } catch (e) { stopAll(); throw e; }

  const ifaceInfos = new Map();
  for (const { entry, iface } of built.plant.interfaces) {
    const rec = reset ? null : records.get(entry.serial);
    if (rec) {
      try {
        if (!isObj(rec) || rec.kind !== RF_INTERFACE_KIND) throw new RfInterfaceStateError(RF_STATE_TEXT.kind);
        iface.restore(rec);
      } catch (e) {
        if (!(e instanceof RfInterfaceStateError)) throw e;
        note('warn', e.text, { ...e.params, serial: entry.serial, id: entry.id });
        records.delete(entry.serial);
        sf?.delete(entry.serial);
      }
    }
    ifaceInfos.set(entry.serial, { id: entry.id, serial: entry.serial, entry, iface, off: null });
  }

  let net;
  try {
    if (sim === false) {
      const topo = buildTopology(built.options, { buildDevice: (d, o) => buildDevice(d, o) });
      net = { lines: Object.fromEntries(topo.buses), couplers: topo.couplers, routers: [], allDevices: () => [...new Set([...topo.buses.values()].flatMap((l) => l.devices))], stop: async () => topo.stop(),
        addCoupler: async (spec) => { const e = topo.addCoupler(spec); for (const [n, l] of topo.buses) if (!(n in net.lines)) net.lines[n] = l; return e; },
        removeCoupler: async (entry) => { topo.removeCoupler(entry); return 0; },
        removeBus: (n) => { const ok = topo.removeBus(n); delete net.lines[n]; return ok; },
        busOf: (n) => { const b = topo.busOf(n); for (const [k, l] of topo.buses) if (!(k in net.lines)) net.lines[k] = l; return b; } };
    } else net = await startSim({ ...built.options, enabled, ...sim,
      onEndpointError: (x) => note('warn', ENDPOINT_TEXT[x.kind] ?? ENDPOINT_TEXT.ipRouter, { ia: x.ia, host: x.host, port: x.port || 0, reason: endpointReason(x.code) }),
      onEndpointFallback: (x) => note('info', ENDPOINT_FALLBACK_TEXT[x.kind] ?? ENDPOINT_FALLBACK_TEXT.ipRouter, { ia: x.ia, host: x.host, wanted: x.wanted, port: x.port, reason: endpointReason(x.code) }),
      onRebound: () => storeOpenPorts() });
  } catch (e) { stopAll(); throw e; }

  const externMgr = createExternPorts({ busOf: (b) => (net.busOf ? net.busOf(b) : net.lines[b]), onChange: (bus) => emit({ type: 'externPort', bus }), note, now: () => Date.now(), enabled });

  async function storeChosenPorts(entryOf) {
    if (!xmlMode || sim === false) return;
    const placeOf = (list, entry) => { const i = (config[list] ?? []).findIndex((x) => keyOf(x) === keyOf(entry)); return { rawEntry: raw[list]?.[i], own: config[list]?.[i] }; };
    let changedPorts = false;
    [...net.routers.map((r, n) => ({ r, n, list: 'couplers' })), ...(net.ipDevices ?? []).map((r) => ({ r, n: -1, list: 'devices' }))].forEach(({ r, n, list }) => {
      if (r.portPending) return;
      const entry = entryOf(r.dev);
      const { rawEntry } = entry ? placeOf(list, entry) : {};
      if (!rawEntry || entry.endpoint?.port || (n === 0 && sim.routerPort)) return;
      const rest = { ...(isObj(rawEntry.endpoint) ? rawEntry.endpoint : {}) };
      delete rest.port;
      rawEntry.endpoint = { port: r.port, ...rest };
      entry.endpoint = { ...entry.endpoint, port: r.port };
      changedPorts = true;
    });
    for (const r of net.rfInterfaces ?? []) {
      if (r.portPending) continue;
      const entry = r.iface.entry;
      const { rawEntry, own } = placeOf('interfaces', entry);
      if (!rawEntry || own.endpoint?.port) continue;
      rawEntry.endpoint = { port: r.port, ...Object.fromEntries(Object.entries(isObj(rawEntry.endpoint) ? rawEntry.endpoint : {}).filter(([k]) => k !== 'port')) };
      entry.endpoint = { ...entry.endpoint, port: r.port };
      own.endpoint = { ...own.endpoint, port: r.port };
      changedPorts = true;
    }
    if (changedPorts) { try { await sf.save(); } catch (e) { note('warn', N_('Die Ports der IP-Router lassen sich nicht in „{file}“ speichern: {reason}'), { file: xmlPath, reason: e?.message ?? String(e) }); } }
  }
  await storeChosenPorts((dev) => parts.find((x) => x.dummy === dev)?.entry);

  function collect(serial) {
    const rfi = ifaceInfos.get(serial);
    if (rfi) { const data = rfi.iface.persist(); return data ? { id: rfi.id, kind: RF_INTERFACE_KIND, mask: '2311', ...data } : null; }
    const info = infos.get(serial);
    if (!info) return null;
    const data = persist(info.dummy);
    if (JSON.stringify(data) === info.pristine) return info.baseline;
    return { id: info.id, kind: info.kind, product: info.product, ...data };
  }
  const deniedNote = (info, e) => {
    const text = {
      plain: N_('Zugriff verweigert an {device} ({id}): {service}{target} von {source} (Weg {way}, Zugang {client}) – Security Mode ein, nur Tool Key oder Rolle mit Authentisierung und Vertraulichkeit erlaubt'),
      noConf: N_('Zugriff verweigert an {device} ({id}): {service}{target} von {source} (Weg {way}, Zugang {client}) – Security Mode ein, Authentisierung und Vertraulichkeit nötig'),
      policy: N_('Zugriff verweigert an {device} ({id}): {service}{target} von {source} (Weg {way}, Zugang {client}) – die Access Policy der Eigenschaft bzw. Funktion lässt den Zugang nicht zu'),
    }[e.reason];
    const target = e.object !== undefined ? ` Obj ${e.object} PID ${e.pid}` : e.pid !== undefined ? ` PID ${e.pid}` : '';
    note('info', text, { device: e.device, id: info.id, service: e.service, target, source: e.source, way: e.way, client: `${e.client}${e.conf ? '+conf' : ''}` });
  };
  const hook = (info) => {
    const offState = sf ? info.dummy.onChange(() => sf.touch(info.serial)) : () => {};
    const offDenied = info.dummy.onAccessDenied?.((e) => deniedNote(info, e)) ?? (() => {});
    let offWrites = () => {};
    if (wl && info.dummy.writeLog) { if (wlRecords.has(info.serial)) info.dummy.writeLog.load(wlRecords.get(info.serial)); offWrites = info.dummy.writeLog.onAdd(() => wl.touch()); }
    info.dummy.setPaGuard?.((ia) => paFits(info, ia));
    info.off = () => { offState(); offDenied(); offWrites(); };
  };
  for (const part of parts) {
    const info = { id: part.id, serial: keyOf(part.entry), kind: part.kind, entry: part.entry, dummy: part.dummy, product: part.product, pristine: part.pristine, baseline: part.baseline, off: null };
    infos.set(info.serial, info);
  }
  if (sf) {
    for (const info of infos.values()) { if (reset && info.baseline) sf.set(info.serial, info.baseline); hook(info); }
    if (sf.dirty) await sf.flush();
  } else for (const info of infos.values()) hook(info);
  if (sf) for (const x of ifaceInfos.values()) x.off = x.iface.onChange(() => sf.touch(x.serial));
  try { await externMgr.sync(config.externPorts); } catch (e) { await externMgr.close(); stopAll(); throw e; }

  const onExit = () => { sf?.flushSync(); wl?.flushSync(); };
  if (exitHook && sf) process.on('exit', onExit);

  const normSerial = (key) => normalizeSerial(String(key ?? '')) ?? String(key ?? '');
  const infoOf = (serial) => {
    const info = infos.get(normSerial(serial));
    if (!info) throw new PlantError(N_('Kein Gerät mit der Seriennummer oder Kennung {serial} in der Anlage'), { serial: String(serial) });
    return info;
  };
  const catalogFailures = new Map();
  const productRefKey = (entry) => entry.product.key ?? [entry.product.file, entry.product.appId ?? '', entry.product.productId ?? ''].join('|');
  function productView(entry) {
    const v = entry.info?.version;
    return { ...productCatalog(entry), appVersion: Number.isInteger(v) ? v : null, appVersionText: versionTextOf(v) };
  }
  function productCatalog(entry) {
    if (!entry.product) return { productName: null, productOrder: null, productMissing: false };
    const key = productRefKey(entry);
    const order = entry.info?.orderNumber ?? null;
    const failed = catalogFailures.get(key);
    if (failed && failed.until > Date.now()) return { productName: null, productOrder: order, productMissing: true, productError: failed.error };
    try {
      const c = entry.info.catalog();
      catalogFailures.delete(key);
      return { productName: c.name ?? null, productOrder: c.orderNumber ?? order, productMissing: false };
    } catch (e) {
      const error = { text: e.text ?? null, params: e.params ?? null, msg: e.message };
      catalogFailures.set(key, { until: Date.now() + 5000, error });
      return { productName: null, productOrder: order, productMissing: true, productError: error };
    }
  }
  const hardwareCache = new Map();
  function hardwareView(entry) {
    if (!entry.info) return null;
    const key = productRefKey(entry);
    const hit = hardwareCache.get(key);
    if (hit && (hit.value.known || hit.until > Date.now())) return hit.value;
    const value = hardwareOf(entry.info);
    hardwareCache.set(key, { value, until: Date.now() + 5000 });
    return value;
  }
  const applicationCache = new WeakMap();
  function applicationOf(info) {
    const s = info.dummy.snapshot();
    const product = info.entry.info ?? null;
    const stamp = [s.loaded, s.app.bytes, s.app.unchecked ? 1 : 0, product?.key ?? '', registry.all().length].join('|');
    const hit = applicationCache.get(info.dummy);
    if (hit?.stamp === stamp) return hit.result;
    const result = resolveApplication({ app: s.app, loaded: s.loaded, product, registry, short: s.family === 'bcu1' });
    applicationCache.set(info.dummy, { stamp, result });
    return result;
  }
  const endpointOf = (info) => [...(net.routers ?? []), ...(net.ipDevices ?? [])].find((r) => r.dev === info.dummy)?.sim;
  function apduPathOf(info) {
    const own = info.dummy.maxApdu;
    const entry = info.entry;
    const line = info.kind === 'device' ? entry.line : entry.line ?? lineOfIa(entry.ia);
    const couplers = [...infos.values()].filter((i) => i.kind === 'coupler');
    const onLine = (l, kinds) => couplers.filter((c) => kinds.includes(c.entry.kind) && (c.entry.line ?? lineOfIa(c.entry.ia)) === l);
    const chain = [];
    if (info.kind === 'coupler') chain.push(info);
    if (line && line !== BACKBONE_LINE) {
      let seg = info.kind === 'device' ? entry.segment ?? 0 : entry.kind === 'segment' && entry.segments ? entry.segments[0] : 0;
      const seen = new Set();
      while (seg > 0 && !seen.has(seg)) {
        seen.add(seg);
        const sc = onLine(line, ['segment']).find((c) => c.entry.segments?.[1] === seg);
        if (!sc) break;
        if (!chain.includes(sc)) chain.push(sc);
        seg = sc.entry.segments[0];
      }
      if (!/^\d+\.0$/.test(line)) chain.push(...onLine(line, ['line']).filter((c) => !chain.includes(c)));
      const main = `${line.split('.')[0]}.0`;
      chain.push(...onLine(main, ['ipRouter', 'area']).filter((c) => !chain.includes(c)));
    }
    let limiter = null;
    let value = own;
    for (const c of chain) {
      const ri = c.dummy.couplerCore.routeInfo();
      const v = ri.routesExtended ? ri.maxRoutingTo?.sub ?? ri.maxRouting : 15;
      if (v < value) { value = v; limiter = { key: c.serial, iaText: c.dummy.snapshot().iaText, kind: c.entry.kind, value: v }; }
    }
    return { path: value, limiter };
  }
  function apduSecureWarningOf(entry, { path, limiter }) {
    if (!isSecureProduct(entry.info) || path >= SECURE_APDU_NEEDED) return null;
    return { min: SECURE_APDU_NEEDED, path, limiter };
  }
  function endpointErrorOf(owner) {
    const f = net.failedEndpoints?.().find((x) => x.owner === owner);
    if (!f) return {};
    const params = { ia: f.ia, host: f.host, port: f.port || 0, reason: endpointReason(f.code) };
    const text = ENDPOINT_TEXT[f.kind] ?? ENDPOINT_TEXT.ipRouter;
    return { endpointError: { error: endpointReason(f.code), code: f.code, host: f.host, port: f.port || 0, text, params, msg: format(text, params) } };
  }
  function describe(info) {
    const s = info.dummy.snapshot();
    const { entry } = info;
    const apduMax = maxApduOf(info.dummy.profile);
    const apduPath = apduPathOf(info);
    return {
      maxApdu: info.dummy.maxApdu, maxApduMax: apduMax, maxApduSet: entry.maxApdu ?? null, maxApduPath: apduPath.path, maxApduLimiter: apduPath.limiter,
      faults: entry.faults ?? null,
      ...endpointErrorOf(info.dummy),
      apduSecureWarning: apduSecureWarningOf(entry, apduPath),
      ...productView(entry), hardware: hardwareView(entry), application: applicationOf(info).view,
      id: info.id, key: info.serial, serial: entry.serial ?? null, serialText: entry.serial ? serialText(entry.serial) : null, kind: info.kind, mask: hex4(entry.mask), product: entry.info?.source === 'imported' ? entry.info.key : entry.product?.key ?? (entry.product?.file ? entry.product.file : null), appId: info.product,
      productSource: entry.info?.source ?? null, reconstructWarning: reconstructView(entry.info).warn,
      line: info.kind === 'device' ? entry.line : entry.line ?? lineOfIa(entry.ia), segment: info.kind === 'device' ? entry.segment : 0, ia: s.ia, iaText: s.iaText,
      progMode: s.progMode, powered: s.powered, offline: s.offline, loaded: s.loaded, lsm: s.lsm, lsmNames: s.lsmNames, run: s.run, connected: s.connected, comment: entry.comment ?? null,
      ...secureView(info),
      secureState: s.secure ?? null,
      domain: s.rf ? s.rf.doa : null, unidirectional: info.kind === 'device' && s.rf ? !!(info.dummy.rf.semi || s.rf.unidir) : null,
      retransmitter: s.rf ? !!s.rf.retransmitter : null,
      couplerType: info.kind === 'coupler' && entry.kind === 'segment' ? s.coupler?.mode ?? null : null,
    };
  }
  const hexOf = (bytes) => [...bytes].map((b) => b.toString(16).toUpperCase().padStart(2, '0')).join('');
  const secureCache = new WeakMap();
  function secureView(info) {
    const { entry } = info;
    const secure = !!entry.info?.secure;
    if (!secure || !entry.serial) return { secure, fdsk: null, fdskDerived: null, certificate: null };
    const fdsk = hexOf(info.dummy.fdsk?.() ?? fdskOf(entry.serial));
    const key = `${entry.serial}|${fdsk}`;
    const hit = secureCache.get(info);
    if (hit?.key === key) return hit.value;
    const value = { secure, fdsk, fdskDerived: fdsk === hexOf(fdskOf(entry.serial)), certificate: certificateOf(entry.serial, { fdsk }) };
    secureCache.set(info, { key, value });
    return value;
  }

  let tail = Promise.resolve();
  const queue = (fn) => { const run = tail.then(fn); tail = run.catch(() => {}); return run; };
  let diskText = p.text;
  async function writeConfig(candidateRaw) {
    if (xmlMode) {
      override.raw = candidateRaw;
      try { await sf.save(); } catch (e) {
        if (e?.code === EXTERNAL_CHANGE) throw new PlantError(N_('Die Config „{file}“ wurde seit dem Start außerhalb geändert; sie wird nicht überschrieben'), { file: xmlPath });
        throw new PlantError(N_('Die Config „{file}“ lässt sich nicht schreiben: {reason}'), { file: xmlPath, reason: e?.message ?? String(e) });
      } finally { override.raw = null; }
      return;
    }
    if (!cfgFile) return;
    const noteRetry = (text, params) => note('warn', text, params);
    let current = null;
    try { current = String(fsImpl.readFileSync(cfgFile)); } catch (e) { if (e?.code !== 'ENOENT') throw new PlantError(N_('Die Config „{file}“ lässt sich nicht lesen: {reason}'), { file: cfgFile, reason: e?.message ?? String(e) }); }
    if (current !== null && p.file === cfgFile && current !== diskText) throw new PlantError(N_('Die Config „{file}“ wurde seit dem Start außerhalb geändert; sie wird nicht überschrieben'), { file: cfgFile });
    const text = jsonText(candidateRaw);
    try { await writeFileAtomic(cfgFile, text, { ...io, log: noteRetry }); } catch (e) { throw new PlantError(N_('Die Config „{file}“ lässt sich nicht schreiben: {reason}'), { file: cfgFile, reason: e?.message ?? String(e) }); }
    diskText = text;
  }
  const lineBus = (entry) => (net.busOf ? net.busOf(segmentName(entry.line, entry.segment)) : net.lines[segmentName(entry.line, entry.segment)]);

  function rawDevice(spec) {
    const s = Object.fromEntries(Object.entries(spec ?? {}).filter(([, v]) => v !== undefined));
    if (typeof s.mask === 'number') s.mask = hex4(s.mask);
    if (typeof s.ia === 'number') s.ia = iaText(s.ia);
    if (s.ia === undefined) s.ia = null;
    if (s.serial === undefined || (typeof s.serial === 'string' && s.serial.trim() === '')) delete s.serial;
    const out = {};
    for (const k of DEVICE_KEYS) if (k in s) out[k] = s[k];
    for (const k of Object.keys(s)) if (!(k in out)) out[k] = s[k];
    importedRef(out);
    return out;
  }
  function importedRef(entry) {
    const ref = typeof entry.product === 'string' ? registry.importRef(entry.product.trim()) : null;
    if (ref) entry.product = ref;
  }

  function addDevice(spec) {
    return queue(async () => {
      const entryRaw = rawDevice(spec);
      const candidate = structuredClone(raw);
      candidate.devices = [...(candidate.devices ?? []), entryRaw];
      const index = candidate.devices.length - 1;
      const { config: next, errors } = check(candidate);
      if (errors.length) throw new ConfigError(errors, { file: cfgFile });
      const entry = next.devices[index];
      if (entry.ia !== null) {
        const other = [...infos.values()].find((i) => i.dummy.ia === entry.ia);
        if (other) throw new ConfigError([makeError(`devices[${index}].ia`, N_('Die Physikalische Adresse {ia} ist doppelt (auch bei {other})'), { ia: iaText(entry.ia), other: `${other.kind === 'coupler' ? 'couplers' : 'devices'} ${other.serial}` })], { file: cfgFile });
      }
      let dev;
      try { dev = makeDummy(entry, { clock, dummy }); } catch (e) {
        if (e instanceof ProductError) throw new ConfigError([makeError(`devices[${index}].product`, e.text, e.params)], { file: cfgFile });
        throw e;
      }
      entryRaw.id = entry.id;
      if (entry.serial) entryRaw.serial = entry.serial; else delete entryRaw.serial;
      if (entry.fdsk && entry.serial && isSecureProduct(entry.info) && entry.fdsk !== derivedFdsk(entry.serial)) entryRaw.fdsk = entry.fdsk; else delete entryRaw.fdsk;
      const ip = isIpDevice(entry.mask) && net.addIpDevice;
      let ipEntry = null;
      if (ip) {
        lineBus(entry).add(dev);
        try { ipEntry = await net.addIpDevice(ipDeviceSpec(entry, dev)); } catch (e) { lineBus(entry).remove(dev); dev.stop({ clock: false }); if (e && typeof e === 'object' && e.endpoint) e.endpoint = { ...e.endpoint, id: entry.id }; throw e; }
        if (!entry.endpoint?.port && !ipEntry.portPending) { entryRaw.endpoint = { port: ipEntry.port, ...(entryRaw.endpoint ?? {}) }; entry.endpoint = { ...(entry.endpoint ?? {}), port: ipEntry.port }; }
      }
      const nextRaw = { ...raw, devices: candidate.devices };
      try { await writeConfig(nextRaw); } catch (e) { if (ip) { await net.removeIpDevice(dev); lineBus(entry).remove(dev); } dev.stop({ clock: false }); throw e; }
      raw.devices = candidate.devices;
      config = next;
      for (const info of infos.values()) info.entry = [...next.devices, ...next.couplers].find((x) => keyOf(x) === info.serial) ?? info.entry;
      if (!ip) lineBus(entry).add(dev);
      watchNew();
      const info = { id: entry.id, serial: keyOf(entry), kind: 'device', entry, dummy: dev, product: productOf(entry), pristine: JSON.stringify(persist(dev)), baseline: null, off: null };
      infos.set(info.serial, info);
      hook(info);
      emit({ type: 'added', key: info.serial, id: info.id });
      return describe(info);
    });
  }

  const COUPLER_KEYS = ['id', 'kind', 'mask', 'product', 'ia', 'serial', 'fdsk', 'tunnels', 'endpoint', 'preload', 'gas', 'segments', 'line', 'style', 'couplerType', 'comment'];
  const KIND_ID = { ipRouter: 'router', line: 'lk', segment: 'seg', area: 'bk' };
  function rawCoupler(spec, candidate) {
    const s = Object.fromEntries(Object.entries(spec ?? {}).filter(([, v]) => v !== undefined && v !== null && v !== ''));
    if (typeof s.mask === 'number') s.mask = hex4(s.mask);
    if (typeof s.ia === 'number') s.ia = iaText(s.ia);
    if (s.serial === undefined || (typeof s.serial === 'string' && s.serial.trim() === '')) delete s.serial;
    const { core, tunnelling, port, ...rest } = s;
    const out = {};
    const endpoint = { ...(isObj(rest.endpoint) ? rest.endpoint : {}), ...(port !== undefined ? { port } : {}), ...(core !== undefined ? { core } : {}), ...(tunnelling !== undefined ? { tunnelling } : {}) };
    if (Object.keys(endpoint).length) rest.endpoint = endpoint;
    if (rest.id === undefined && typeof rest.ia === 'string') {
      const taken = new Set([...candidate.couplers, ...candidate.devices].map((x) => x.id));
      const base = `${KIND_ID[rest.kind] ?? 'koppler'}-${rest.ia.replaceAll('.', '-')}`;
      let id = base;
      for (let n = 2; taken.has(id); n++) id = `${base}-${n}`;
      rest.id = id;
    }
    for (const k of COUPLER_KEYS) if (k in rest) out[k] = rest[k];
    for (const k of Object.keys(rest)) if (!(k in out)) out[k] = rest[k];
    importedRef(out);
    const m = typeof out.ia === 'string' ? /^(\d{1,2})\.(\d{1,2})\.(\d{1,3})$/.exec(out.ia) : null;
    if (m) {
      const line = `${+m[1]}.${+m[2]}`;
      const entry = candidate.lines.find((l) => l.id === line);
      let need = 1;
      if (out.kind === 'segment') {
        if (!out.segments) {
          const used = config.couplers.filter((c) => c.kind === 'segment' && c.segments && lineOfIa(c.ia) === line).map((c) => c.segments[1]);
          out.segments = [0, Math.max(0, ...used) + 1];
        }
        need = Math.max(...out.segments) + 1;
      }
      if (+m[2] !== 0 || out.kind === 'segment') {
        if (!entry) candidate.lines.push({ id: line, ...(need > 1 ? { segments: need } : {}) });
        else if ((entry.segments ?? 1) < need) {
          entry.segments = need;
          if (Array.isArray(entry.media)) while (entry.media.length < need) entry.media.push('TP');
          if (Array.isArray(entry.domain)) while (entry.domain.length < need) entry.domain.push(null);
        }
      }
    }
    return out;
  }

  function sideMedium(candidate, c, { medium, domain }, index) {
    const base = `couplers[${index}]`;
    const hasMedium = medium !== undefined && medium !== null && medium !== '';
    const hasDomain = domain !== undefined && domain !== null && String(domain).trim() !== '';
    if (!hasMedium && !hasDomain) return null;
    if (hasMedium && medium !== 'TP' && medium !== 'RF') return makeError(`${base}.medium`, N_('Ungültiger Wert „{value}“ (erlaubt: {list})'), { value: String(medium), list: 'TP, RF' });
    if (c.kind !== 'line' && c.kind !== 'segment') return makeError(`${base}.medium`, N_('Medium und Domänenadresse gibt es nur für die Linie hinter einem Linienkoppler bzw. das Segment hinter einem Segmentkoppler'));
    const m = /^(\d{1,2})\.(\d{1,2})\.(\d{1,3})$/.exec(String(c.ia ?? ''));
    const line = m ? `${+m[1]}.${+m[2]}` : null;
    const entry = line ? candidate.lines.find((l) => l.id === line) : null;
    if (!entry) return null;
    const seg = c.kind === 'segment' ? c.segments?.[1] ?? 0 : 0;
    const dom = hasDomain ? String(domain).replace(/[\s:_-]/g, '').toUpperCase() : null;
    const bus = net.lines[segmentName(line, seg)];
    if (bus) {
      const curMedium = bus.medium ?? 'TP';
      const curDomain = config.lines.find((l) => l.id === line)?.domains?.[seg] ?? null;
      if ((hasMedium && medium !== curMedium) || (hasDomain && dom !== curDomain)) {
        return makeError(`${base}.${hasMedium && medium !== curMedium ? 'medium' : 'domain'}`, N_('{bus} gibt es schon (Medium {medium}): Medium und Domänenadresse lassen sich nur für eine neue Linie bzw. ein neues Segment wählen – für ein anderes Medium die leere Linie bzw. das leere Segment zuerst löschen'), { bus: seg ? `${line} #${seg}` : line, medium: curMedium });
      }
      return null;
    }
    const count = entry.segments ?? 1;
    if (c.kind === 'line') {
      if (hasMedium) {
        if (Array.isArray(entry.media)) entry.media = entry.media.map(() => medium);
        else if (medium === 'RF') entry.medium = 'RF';
        else delete entry.medium;
      }
      if (hasDomain) entry.domain = dom;
      return null;
    }
    const media = Array.isArray(entry.media) ? [...entry.media] : Array.from({ length: count }, () => entry.medium ?? 'TP');
    while (media.length < count) media.push('TP');
    const tpDefault = medium === 'TP' && !Array.isArray(entry.media) && (entry.medium ?? 'TP') === 'TP';
    if (hasMedium && !tpDefault) { media[seg] = medium; entry.media = media; delete entry.medium; }
    if (hasDomain) {
      const list = Array.isArray(entry.domain) ? [...entry.domain] : media.map((x) => (x === 'RF' && typeof entry.domain === 'string' ? entry.domain : null));
      while (list.length < count) list.push(null);
      list[seg] = dom;
      entry.domain = list;
    }
    return null;
  }

  function placeTaken(couplers, spec) {
    if (spec?.kind === 'segment') return null;
    let ia;
    try { ia = parseIa(String(spec?.ia ?? '')); } catch { return null; }
    const line = lineOfIa(ia);
    const clash = couplers.find((c) => c.kind !== 'segment' && lineOfIa(c.ia) === line);
    if (!clash) return null;
    const params = { line, ia: iaText(clash.ia) };
    if (/\.0$/.test(line)) return { text: clash.kind === 'ipRouter' ? N_('Auf der Hauptlinie {line} gibt es schon einen Router ({ia}) – je Linie nur einer') : N_('Auf der Hauptlinie {line} gibt es schon einen Koppler ({ia}) – je Linie nur einer'), params };
    return { text: N_('Auf der Linie {line} gibt es schon einen Koppler ({ia}) – je Linie nur einer'), params };
  }

  function addCoupler(spec) { return queue(() => addCouplerNow(spec)); }
  async function addCouplerNow(spec) {
    {
      const candidate = structuredClone(raw);
      candidate.lines ??= [];
      candidate.couplers ??= [];
      const { medium, domain, ...rest } = isObj(spec) ? spec : {};
      const entryRaw = rawCoupler(rest, candidate);
      candidate.couplers.push(entryRaw);
      const index = candidate.couplers.length - 1;
      const taken = placeTaken(config.couplers, spec);
      if (taken) throw new ConfigError([makeError(`couplers[${index}].ia`, taken.text, taken.params)], { file: cfgFile });
      const side = sideMedium(candidate, entryRaw, { medium, domain }, index);
      if (side) throw new ConfigError([side], { file: cfgFile });
      const { config: next, errors } = check(candidate);
      if (errors.length) throw new ConfigError(errors, { file: cfgFile });
      const entry = next.couplers[index];
      const other = [...infos.values()].find((i) => i.dummy.ia === entry.ia);
      if (other) throw new ConfigError([makeError(`couplers[${index}].ia`, N_('Die Physikalische Adresse {ia} ist doppelt (auch bei {other})'), { ia: iaText(entry.ia), other: `${other.kind === 'coupler' ? 'couplers' : 'devices'} ${other.serial}` })], { file: cfgFile });
      let dev;
      try { dev = makeDummy(entry, { clock, coupler: true, dummy }); } catch (e) {
        if (e instanceof ProductError) throw new ConfigError([makeError(`couplers[${index}].product`, e.text, e.params)], { file: cfgFile });
        throw e;
      }
      if (entry.serial) entryRaw.serial = entry.serial; else delete entryRaw.serial;
      if (entry.fdsk && entry.serial && isSecureProduct(entry.info) && entry.fdsk !== derivedFdsk(entry.serial)) entryRaw.fdsk = entry.fdsk; else delete entryRaw.fdsk;
      let simEntry;
      const lineCfg = next.lines.find((l) => l.id === lineOfIa(entry.ia));
      const lineMedia = lineCfg ? { [lineCfg.id]: { media: lineCfg.media, domains: lineCfg.domains } } : {};
      try { simEntry = await net.addCoupler({ ...couplerSpec(entry, dev), lineMedia }); } catch (e) {
        dev.stop({ clock: false });
        if (e && typeof e === 'object' && e.endpoint) e.endpoint = { ...e.endpoint, id: entry.id };
        throw e;
      }
      if (simEntry.router && !entry.endpoint?.port && !simEntry.router.portPending) {
        entryRaw.endpoint = { port: simEntry.router.port, ...(entryRaw.endpoint ?? {}) };
        entry.endpoint = { ...(entry.endpoint ?? {}), port: simEntry.router.port };
      }
      try { await writeConfig({ ...raw, lines: candidate.lines, couplers: candidate.couplers }); } catch (e) { await net.removeCoupler(simEntry); dev.stop({ clock: false }); throw e; }
      raw.lines = candidate.lines;
      raw.couplers = candidate.couplers;
      config = next;
      for (const info of infos.values()) info.entry = [...next.devices, ...next.couplers].find((x) => keyOf(x) === info.serial) ?? info.entry;
      watchNew();
      warnTunnelling([entry]);
      const info = { id: entry.id, serial: keyOf(entry), kind: 'coupler', entry, dummy: dev, product: productOf(entry), pristine: JSON.stringify(persist(dev)), baseline: null, off: null };
      infos.set(info.serial, info);
      hook(info);
      emit({ type: 'added', key: info.serial, id: info.id });
      return describe(info);
    }
  }

  async function dropCoupler(info) {
    const index = config.couplers.findIndex((c) => keyOf(c) === info.serial);
    const couplers = raw.couplers.filter((_, i) => i !== index);
    const { config: next, errors } = check({ ...raw, couplers });
    if (errors.length) throw new ConfigError(errors, { file: cfgFile });
    await writeConfig({ ...raw, couplers });
    raw.couplers = couplers;
    config = next;
    for (const i of infos.values()) i.entry = [...next.devices, ...next.couplers].find((x) => keyOf(x) === i.serial) ?? i.entry;
    info.off?.();
    const simEntry = net.couplers.find((c) => c.dev === info.dummy);
    const disconnected = simEntry ? await net.removeCoupler(simEntry) : 0;
    info.dummy.stop({ clock: false });
    infos.delete(info.serial);
    untolerate(info.serial);
    if (sf) { sf.delete(info.serial); await sf.flush(); }
    emit({ type: 'removed', key: info.serial, id: info.id, disconnected });
  }
  function removeCoupler(key) {
    return queue(async () => {
      const info = infoOf(key);
      if (info.kind !== 'coupler') throw new PlantError(N_('„{serial}“ ist kein Koppler'), { serial: info.serial });
      await dropCoupler(info);
    });
  }

  function shrinkLine(entry, n) {
    if (n <= 1) delete entry.segments; else entry.segments = n;
    if (Array.isArray(entry.media)) {
      const media = entry.media.slice(0, n);
      if (n <= 1) { delete entry.media; if (media[0] === 'RF') entry.medium = 'RF'; } else entry.media = media;
    }
    if (Array.isArray(entry.domain)) {
      const domains = entry.domain.slice(0, n);
      if (n <= 1) { if (domains[0]) entry.domain = domains[0]; else delete entry.domain; } else if (domains.some(Boolean)) entry.domain = domains; else delete entry.domain;
    }
  }

  function removeLine(id, { recursive = false } = {}) {
    return queue(async () => {
      const name = String(id ?? '').trim();
      const m = /^(\d{1,2})\.(\d{1,2})(?:#(\d{1,2}))?$/.exec(name);
      if (!m || !(name in net.lines)) throw new PlantError(N_('Unbekannte Linie {line}'), { line: name });
      const line = `${+m[1]}.${+m[2]}`;
      const seg = m[3] === undefined ? 0 : +m[3];
      const busText = seg ? `${line} #${seg}` : line;
      const k = (raw.lines ?? []).findIndex((l) => l?.id === line);
      const at = k >= 0 ? `lines[${k}]` : 'lines';
      const fail = (where, text, params) => new ConfigError([makeError(where, text, params)], { file: cfgFile });
      const area = +m[2] === 0 && seg === 0 && recursive && line !== '0.0';
      if (+m[2] === 0 && !area) throw fail(at, N_('Die Hauptlinie {line} lässt sich nicht löschen'), { line });
      const count = config.lines.find((l) => l.id === line)?.segments ?? 1;
      if (seg > 0 && seg !== count - 1) throw fail(`${at}.segments`, N_('{bus}: nur das letzte Segment einer Linie lässt sich löschen ({last})'), { bus: busText, last: `${line} #${count - 1}` });
      const names = seg > 0 ? [name] : Object.keys(net.lines).filter((n) => (area ? n.startsWith(`${+m[1]}.`) : n === line || n.startsWith(`${line}#`)));
      const inScope = new Set(names);
      const rfis = config.interfaces.filter((x) => inScope.has(segmentName(x.line, x.segment)));
      const rfi = rfis[0];
      const exts = config.externPorts.filter((x) => inScope.has(segmentName(x.line, x.segment)));
      if (rfi && !recursive) throw fail(at, N_('{bus} lässt sich nicht löschen: die RF-Schnittstelle {ia} liegt darauf – zuerst die Schnittstelle aus der Config entfernen'), { bus: busText, ia: iaText(rfi.ia) });
      const simsIn = net.couplers.filter((c) => inScope.has(c.primary) || inScope.has(c.secondary));
      const dropC = [...infos.values()].filter((i) => i.kind === 'coupler' && simsIn.some((c) => c.dev === i.dummy));
      const dropD = [...infos.values()].filter((i) => i.kind !== 'coupler' && inScope.has(segmentName(i.entry.line, i.entry.segment)));
      if (!recursive) {
        if (simsIn.length) throw fail(at, N_('{bus} lässt sich nicht löschen: der Koppler {ia} hängt daran – zuerst den Koppler löschen'), { bus: busText, ia: iaText(simsIn[0].dev.ia) });
        const onBus = names.reduce((n, b) => n + (net.lines[b]?.devices?.length ?? 0), 0);
        if (dropD.length || onBus) throw fail(at, N_('{bus} lässt sich nicht löschen: es liegen noch {count} Geräte darauf – zuerst die Geräte löschen oder verschieben'), { bus: busText, count: Math.max(dropD.length, onBus) });
      }
      const gone = new Set([...dropC, ...dropD].map((i) => i.serial));
      const goneRf = new Set(rfis.map((x) => x.serial));
      const candidate = structuredClone(raw);
      candidate.lines ??= [];
      candidate.devices = (raw.devices ?? []).filter((_, i) => !gone.has(keyOf(config.devices[i])));
      candidate.couplers = (raw.couplers ?? []).filter((_, i) => !gone.has(keyOf(config.couplers[i])));
      candidate.interfaces = (raw.interfaces ?? []).filter((_, i) => !goneRf.has(config.interfaces[i]?.serial));
      if (exts.length) candidate.externPorts = (raw.externPorts ?? []).filter((_, i) => !inScope.has(segmentName(config.externPorts[i].line, config.externPorts[i].segment)));
      if (area) candidate.lines = candidate.lines.filter((l) => !String(l?.id ?? '').startsWith(`${+m[1]}.`));
      else if (k >= 0) { if (seg === 0) candidate.lines.splice(k, 1); else shrinkLine(candidate.lines[k], count - 1); }
      const { config: next, errors } = check(candidate);
      if (errors.length) throw new ConfigError(errors, { file: cfgFile });
      await writeConfig({ ...raw, lines: candidate.lines, devices: candidate.devices, couplers: candidate.couplers, ...(raw.interfaces ? { interfaces: candidate.interfaces } : {}), ...(exts.length ? { externPorts: candidate.externPorts } : {}) });
      raw.lines = candidate.lines;
      if (raw.interfaces) raw.interfaces = candidate.interfaces;
      if (exts.length) raw.externPorts = candidate.externPorts;
      raw.devices = candidate.devices;
      raw.couplers = candidate.couplers;
      config = next;
      let disconnected = 0;
      for (const info of dropC) {
        info.off?.();
        const simEntry = net.couplers.find((c) => c.dev === info.dummy);
        if (simEntry) disconnected += await net.removeCoupler(simEntry);
        info.dummy.stop({ clock: false });
      }
      for (const info of dropD) {
        info.off?.();
        if (net.removeIpDevice) disconnected += await net.removeIpDevice(info.dummy);
        lineBus(info.entry).remove(info.dummy);
        info.dummy.stop({ clock: false });
      }
      for (const x of rfis) {
        const info = ifaceInfos.get(x.serial);
        info?.off?.();
        if (info && net.removeRfInterface) disconnected += await net.removeRfInterface(info.iface);
        ifaceInfos.delete(x.serial);
        if (sf) sf.delete(x.serial);
      }
      for (const info of [...dropC, ...dropD]) {
        infos.delete(info.serial);
        untolerate(info.serial);
        if (sf) sf.delete(info.serial);
      }
      if (sf && (gone.size || goneRf.size)) await sf.flush();
      for (const i of infos.values()) i.entry = [...next.devices, ...next.couplers].find((x) => keyOf(x) === i.serial) ?? i.entry;
      if (exts.length) await externMgr.sync(config.externPorts);
      for (const n of names) {
        for (const offs of watchers.values()) { offs.get(n)?.(); offs.delete(n); }
        net.removeBus(n);
      }
      for (const info of [...dropC, ...dropD]) emit({ type: 'removed', key: info.serial, id: info.id, ...(disconnected ? { disconnected } : {}) });
      emit({ type: 'lineRemoved', line: name, removed: names });
      return { line: name, removed: names, couplers: dropC.map((i) => i.serial), devices: dropD.map((i) => i.serial), interfaces: rfis.map((x) => x.serial), ...(exts.length ? { externPorts: exts.map((x) => segmentName(x.line, x.segment)) } : {}), ...(disconnected ? { disconnected } : {}) };
    });
  }

  const externPorts = () => externMgr.list(config.externPorts);
  const externBusOf = (bus) => {
    const m = /^(\d{1,2})\.(\d{1,2})(?:#(\d{1,2}))?$/.exec(String(bus ?? '').trim());
    if (!m) throw new PlantError(N_('Unbekannte Linie {line}'), { line: String(bus ?? '') });
    return { line: `${+m[1]}.${+m[2]}`, segment: m[3] === undefined ? 0 : +m[3] };
  };
  const syncEntries = (next) => { for (const i of infos.values()) i.entry = [...next.devices, ...next.couplers].find((x) => keyOf(x) === i.serial) ?? i.entry; };
  function suggestExternPort() {
    const used = new Set(config.externPorts.map((x) => x.port));
    let port = PORTS.virtualExtern;
    while (used.has(port)) port++;
    return port;
  }
  function setExternPort(bus, spec = {}) {
    return queue(async () => {
      const { line, segment } = externBusOf(bus);
      const id = segmentName(line, segment);
      const candidate = structuredClone(raw);
      const list = candidate.externPorts = [...(candidate.externPorts ?? [])];
      const k = list.findIndex((x, i) => { const c = config.externPorts[i]; return c && c.line === line && c.segment === segment; });
      const given = Object.fromEntries(Object.entries({ port: spec?.port, active: spec?.active }).filter(([, v]) => v !== undefined && v !== null));
      if (k >= 0) list[k] = { ...list[k], ...given };
      else list.push({ line, ...(segment ? { segment } : {}), ...given });
      const { config: next, errors } = check(candidate);
      if (errors.length) throw new ConfigError(errors, { file: cfgFile });
      await writeConfig({ ...raw, externPorts: candidate.externPorts });
      raw.externPorts = candidate.externPorts;
      config = next;
      syncEntries(next);
      await externMgr.sync(config.externPorts);
      emit({ type: 'externPort', bus: id });
      return externPorts().find((x) => x.bus === id);
    });
  }
  function removeExternPort(bus) {
    return queue(async () => {
      const { line, segment } = externBusOf(bus);
      const id = segmentName(line, segment);
      const k = config.externPorts.findIndex((x) => x.line === line && x.segment === segment);
      if (k < 0) throw new PlantError(N_('Kein externer Zugang an {bus}'), { bus: id });
      const candidate = structuredClone(raw);
      candidate.externPorts = (raw.externPorts ?? []).filter((_, i) => i !== k);
      const { config: next, errors } = check(candidate);
      if (errors.length) throw new ConfigError(errors, { file: cfgFile });
      await writeConfig({ ...raw, externPorts: candidate.externPorts });
      raw.externPorts = candidate.externPorts;
      config = next;
      syncEntries(next);
      await externMgr.sync(config.externPorts);
      emit({ type: 'externPort', bus: id });
    });
  }

  const pinSerial = (rawEntry, entry) => { if (entry.serial && isObj(rawEntry) && !rawEntry.serial) rawEntry.serial = entry.serial; };
  async function moveDevice(info, text) {
    const index = config.devices.findIndex((d) => keyOf(d) === info.serial);
    const candidate = structuredClone(raw);
    candidate.devices[index].ia = text;
    pinSerial(candidate.devices[index], info.entry);
    const { config: next, errors } = check(candidate);
    if (errors.length) throw new ConfigError(errors, { file: cfgFile });
    const entry = next.devices[index];
    const ia = entry.ia ?? 0xffff;
    const other = ia === 0xffff ? null : [...infos.values()].find((i) => i !== info && i.dummy.ia === ia);
    if (other) throw new ConfigError([makeError(`devices[${index}].ia`, N_('Die Physikalische Adresse {ia} ist doppelt (auch bei {other})'), { ia: iaText(ia), other: `${other.kind === 'coupler' ? 'couplers' : 'devices'} ${other.serial}` })], { file: cfgFile });
    candidate.devices[index].ia = entry.ia === null ? null : text;
    await writeConfig({ ...raw, devices: candidate.devices });
    raw.devices = candidate.devices;
    config = next;
    for (const i of infos.values()) i.entry = [...next.devices, ...next.couplers].find((x) => keyOf(x) === i.serial) ?? i.entry;
    info.dummy.ia = ia;
  }

  function fixedCoupler(info, sub, text) {
    const index = config.couplers.findIndex((c) => keyOf(c) === info.serial);
    return new ConfigError([makeError(`couplers[${index}].${sub}`, text, { ia: iaText(info.entry.ia) })], { file: cfgFile });
  }

  function changeMaxApdu(key, { maxApdu } = {}) {
    return queue(async () => {
      const info = infoOf(key);
      const list = info.kind === 'coupler' ? 'couplers' : 'devices';
      const index = config[list].findIndex((x) => keyOf(x) === info.serial);
      const ep = endpointOf(info);
      const candidate = structuredClone(raw);
      const rawEntry = candidate[list][index];
      pinSerial(rawEntry, info.entry);
      const set = (target, v) => { if (v === null) delete target.maxApdu; else target.maxApdu = v; };
      if (maxApdu !== undefined) set(rawEntry, maxApdu);
      if (isObj(rawEntry.endpoint) && 'maxApdu' in rawEntry.endpoint) {
        const endpoint = { ...rawEntry.endpoint }; delete endpoint.maxApdu;
        if (Object.keys(endpoint).length) rawEntry.endpoint = endpoint; else delete rawEntry.endpoint;
      }
      const { config: next, errors } = check(candidate);
      if (errors.length) throw new ConfigError(errors, { file: cfgFile });
      await writeConfig({ ...raw, [list]: candidate[list] });
      raw[list] = candidate[list];
      config = next;
      for (const i of infos.values()) i.entry = [...next.devices, ...next.couplers].find((x) => keyOf(x) === i.serial) ?? i.entry;
      const entry = next[list][index];
      const limit = maxApduOf(info.dummy.profile);
      if (limit > 15) info.dummy.setMaxApdu(entry.maxApdu ?? limit);
      if (ep) ep.setMaxApdu(info.dummy.maxApdu);
      emit({ type: 'maxApdu', key: info.serial });
      return describe(info);
    });
  }

  function changeFaults(key, faults) {
    return queue(async () => {
      const info = infoOf(key);
      const list = info.kind === 'coupler' ? 'couplers' : 'devices';
      const index = config[list].findIndex((x) => keyOf(x) === info.serial);
      const candidate = structuredClone(raw);
      const rawEntry = candidate[list][index];
      pinSerial(rawEntry, info.entry);
      if (faults === null || faults === undefined) delete rawEntry.faults; else rawEntry.faults = faults;
      const { config: next, errors } = check(candidate);
      if (errors.length) throw new ConfigError(errors, { file: cfgFile });
      if (next[list][index].faults) rawEntry.faults = structuredClone(next[list][index].faults); else delete rawEntry.faults;
      await writeConfig({ ...raw, [list]: candidate[list] });
      raw[list] = candidate[list];
      config = next;
      for (const i of infos.values()) i.entry = [...next.devices, ...next.couplers].find((x) => keyOf(x) === i.serial) ?? i.entry;
      info.dummy.setStoerungen(next[list][index].faults ?? {});
      emit({ type: 'faults', key: info.serial });
      return describe(info);
    });
  }

  function setSendLimit(on) {
    return queue(async () => {
      if (typeof on !== 'boolean') throw new PlantError(N_('Die Sendegrenze muss true oder false sein (Standard true)'));
      if (on === config.sendLimit && raw.sendLimit === on) return on;
      const candidate = structuredClone(raw);
      candidate.sendLimit = on;
      const { config: next, errors } = check(candidate);
      if (errors.length) throw new ConfigError(errors, { file: cfgFile });
      await writeConfig({ ...raw, sendLimit: on });
      raw.sendLimit = on;
      config = next;
      for (const i of infos.values()) i.entry = [...next.devices, ...next.couplers].find((x) => keyOf(x) === i.serial) ?? i.entry;
      net.setSendLimit?.(on);
      emit({ type: 'sendLimit', on });
      return on;
    });
  }

  function changeIa(key, ia) {
    return queue(async () => {
      const info = infoOf(key);
      const text = typeof ia === 'number' ? iaText(ia) : String(ia ?? '').trim();
      if (info.kind === 'coupler') throw fixedCoupler(info, 'ia', N_('Koppler und Router liegen fest: die Adresse {ia} ergibt sich aus ihrer Lage und lässt sich nicht ändern'));
      await moveDevice(info, text);
      emit({ type: 'ia', key: info.serial });
      return describe(info);
    });
  }

  const derivedFdsk = (serial) => hexOf(fdskOf(serial));
  const SERIAL_FORMAT = N_('Die Seriennummer „{value}“ muss aus 12 Hexziffern bestehen (z. B. 00FAAF120001)');
  const FDSK_FORMAT = N_('Der FDSK muss ein Text aus 32 Hexziffern sein (z. B. 0713DD5DFF0FAA649179B0D66B46CF57)');

  function changeSerial(key, value) {
    return queue(async () => {
      const info = infoOf(key);
      const list = info.kind === 'coupler' ? 'couplers' : 'devices';
      const index = config[list].findIndex((x) => keyOf(x) === info.serial);
      const path = `${list}[${index}].serial`;
      const fail = (text, params) => new ConfigError([makeError(path, text, params)], { file: cfgFile });
      if (!info.entry.serial) throw fail(N_('Dieses Gerät hat keine Seriennummer (Maske {mask}): sie lässt sich nicht ändern'), { mask: hex4(info.entry.mask) });
      const given = String(value ?? '').trim();
      const hex = normalizeSerial(given);
      if (hex === null) throw fail(SERIAL_FORMAT, { value: given });
      if (!serialUsable(hex)) throw fail(N_('Die Seriennummer {serial} ist nicht verwendbar: sie darf nicht nur aus 0 bzw. nur aus F bestehen'), { serial: hex });
      if (hex === info.serial) return describe(info);
      const other = [...infos.values()].find((i) => i !== info && (i.serial === hex || i.dummy.serial === hex));
      if (other) throw fail(N_('Die Seriennummer {serial} ist doppelt (auch bei {other})'), { serial: hex, other: `${other.kind === 'coupler' ? 'couplers' : 'devices'} ${other.serial}` });
      const candidate = structuredClone(raw);
      for (const k of ['devices', 'couplers']) config[k].forEach((entry, i) => pinSerial(candidate[k]?.[i], entry));
      const rawEntry = candidate[list][index];
      rawEntry.serial = hex;
      const wasFdsk = info.dummy.fdsk?.() ?? null;
      const followsSerial = !!wasFdsk && !info.entry.fdsk;
      const { config: next, errors } = check(candidate);
      if (errors.length) throw new ConfigError(errors, { file: cfgFile });
      const old = info.serial;
      const wasPristine = JSON.stringify(persist(info.dummy)) === info.pristine;
      const oldPristine = info.pristine;
      const rekey = (from, to) => { infos.delete(from); info.serial = to; infos.set(to, info); };
      if (sf) { const was = collect(old); if (was) sf.set(old, was); }
      info.dummy.setSerial(hex);
      if (followsSerial) info.dummy.setFdsk(fdskOf(hex));
      rekey(old, hex);
      info.pristine = wasPristine ? JSON.stringify(persist(info.dummy)) : JSON.stringify({ ...JSON.parse(oldPristine), serial: hex });
      try {
        if (sf) { const rec = collect(hex); if (rec) sf.set(hex, rec); if (!xmlMode) await sf.flush(); }
        await writeConfig({ ...raw, devices: candidate.devices, couplers: candidate.couplers });
      } catch (e) {
        info.dummy.setSerial(old);
        if (wasFdsk) info.dummy.setFdsk(wasFdsk);
        rekey(hex, old);
        info.pristine = oldPristine;
        if (sf) { sf.delete(hex); sf.touch(old); }
        throw e;
      }
      raw.devices = candidate.devices;
      raw.couplers = candidate.couplers;
      config = next;
      for (const i of infos.values()) i.entry = [...next.devices, ...next.couplers].find((x) => keyOf(x) === i.serial) ?? i.entry;
      if (sf) { sf.delete(old); await sf.flush(); }
      emit({ type: 'serial', key: hex, from: old });
      return describe(info);
    });
  }

  function changeFdsk(key, value) {
    return queue(async () => {
      const info = infoOf(key);
      const list = info.kind === 'coupler' ? 'couplers' : 'devices';
      const index = config[list].findIndex((x) => keyOf(x) === info.serial);
      const path = `${list}[${index}].fdsk`;
      const fail = (text, params) => new ConfigError([makeError(path, text, params)], { file: cfgFile });
      if (!info.dummy.fdsk?.() || !info.entry.serial) throw fail(N_('Dieses Gerät hat kein KNX Secure (oder keine Seriennummer): es hat keinen FDSK'));
      const empty = value === null || value === undefined || (typeof value === 'string' && value.trim() === '');
      const wanted = empty ? null : normalizeFdsk(value);
      if (!empty && wanted === null) throw fail(FDSK_FORMAT);
      const derived = derivedFdsk(info.entry.serial);
      const hex = wanted ?? derived;
      const candidate = structuredClone(raw);
      const rawEntry = candidate[list][index];
      pinSerial(rawEntry, info.entry);
      if (hex === derived) delete rawEntry.fdsk; else rawEntry.fdsk = hex;
      const { config: next, errors } = check(candidate);
      if (errors.length) throw new ConfigError(errors, { file: cfgFile });
      await writeConfig({ ...raw, [list]: candidate[list] });
      raw[list] = candidate[list];
      config = next;
      for (const i of infos.values()) i.entry = [...next.devices, ...next.couplers].find((x) => keyOf(x) === i.serial) ?? i.entry;
      info.dummy.setFdsk(hex);
      emit({ type: 'fdsk', key: info.serial });
      return describe(info);
    });
  }

  function takenIas(except) {
    const used = new Set();
    for (const i of infos.values()) if (i !== except) used.add(iaText(i.dummy.ia));
    for (const e of [...config.devices, ...config.couplers]) {
      if (except && keyOf(e) === except.serial) continue;
      if (e.ia !== null && e.ia !== undefined) used.add(iaText(e.ia));
      for (const t of e.tunnelIas ?? []) used.add(iaText(t));
    }
    return used;
  }
  function freeIaOn(line, used, from = 1) {
    const top = line === BACKBONE_LINE ? 230 : 241;
    for (let n = from; n < top; n++) if (!used.has(`${line}.${n}`)) return `${line}.${n}`;
    for (let n = 1; n < Math.min(from, top); n++) if (!used.has(`${line}.${n}`)) return `${line}.${n}`;
    return null;
  }
  function parseTarget(target) {
    const t = isObj(target) ? target : {};
    const m = /^(\d{1,2})\.(\d{1,2})(?:#(\d+))?$/.exec(String(t.line ?? '').trim());
    if (!m || +m[1] > 15 || +m[2] > 15) throw new PlantError(N_('Die Ziellinie „{line}“ ist ungültig (erwartet z. B. 14.2)'), { line: String(t.line ?? '') });
    const segment = t.segment !== undefined && t.segment !== null ? t.segment : m[3] !== undefined ? Number(m[3]) : 0;
    if (!Number.isInteger(segment) || segment < 0 || segment > 255) throw new PlantError(N_('Das Ziel-Segment „{segment}“ ist ungültig (eine ganze Zahl ab 0)'), { segment: String(t.segment) });
    const ia = typeof t.ia === 'number' ? iaText(t.ia) : typeof t.ia === 'string' && t.ia.trim() !== '' ? t.ia.trim() : null;
    return { line: `${+m[1]}.${+m[2]}`, segment, ia };
  }

  async function relocateDevice(info, to) {
    const index = config.devices.findIndex((d) => keyOf(d) === info.serial);
    const from = { line: info.entry.line, segment: info.entry.segment ?? 0 };
    const sameBus = from.line === to.line && from.segment === to.segment;
    const factoryNow = info.dummy.ia === 0xffff;
    const text = to.ia ?? (factoryNow ? null : sameBus ? iaText(info.dummy.ia) : freeIaOn(to.line, takenIas(info)));
    const candidate = structuredClone(raw);
    const entryRaw = candidate.devices[index];
    entryRaw.line = to.line;
    if (to.segment) entryRaw.segment = to.segment; else delete entryRaw.segment;
    entryRaw.ia = text;
    pinSerial(entryRaw, info.entry);
    const { config: next, errors } = check(candidate);
    if (errors.length) throw new ConfigError(errors, { file: cfgFile });
    const entry = next.devices[index];
    const ia = entry.ia ?? 0xffff;
    const other = ia === 0xffff ? null : [...infos.values()].find((i) => i !== info && i.dummy.ia === ia);
    if (other) throw new ConfigError([makeError(`devices[${index}].ia`, N_('Die Physikalische Adresse {ia} ist doppelt (auch bei {other})'), { ia: iaText(ia), other: `${other.kind === 'coupler' ? 'couplers' : 'devices'} ${other.serial}` })], { file: cfgFile });
    entryRaw.ia = entry.ia === null ? null : iaText(entry.ia);
    const oldBus = lineBus(from);
    const newBus = lineBus({ line: to.line, segment: to.segment });
    if (!sameBus) { oldBus.remove(info.dummy); newBus.add(info.dummy); }
    try { await writeConfig({ ...raw, devices: candidate.devices }); } catch (e) { if (!sameBus) { newBus.remove(info.dummy); oldBus.add(info.dummy); } throw e; }
    raw.devices = candidate.devices;
    config = next;
    for (const i of infos.values()) i.entry = [...next.devices, ...next.couplers].find((x) => keyOf(x) === i.serial) ?? i.entry;
    if (!sameBus) watchNew();
    info.dummy.ia = ia;
  }

  function move(key, target) {
    return queue(async () => {
      const info = infoOf(key);
      const to = parseTarget(target);
      if (info.kind === 'coupler') throw fixedCoupler(info, 'line', N_('Koppler und Router lassen sich nicht verschieben: sie liegen fest (Adresse {ia}); sie lassen sich nur anlegen und löschen'));
      await relocateDevice(info, to);
      emit({ type: 'moved', key: info.serial });
      return describe(info);
    });
  }

  function paFits(info, ia) {
    if (info.kind === 'coupler') return ia === info.entry.ia;
    if ((ia & 0xff) === 0) return false;
    const line = info.entry.line;
    if (lineOfIa(ia) !== line && !(line === BACKBONE_LINE && (ia & 0x0f00) === 0)) return false;
    return ![...infos.values()].some((i) => i !== info && i.dummy.ia === ia);
  }
  function stateIaFits(entry, text) { try { const ia = parseIa(text); return ia === 0xffff || lineOfIa(ia) === entry.line || (entry.line === BACKBONE_LINE && (ia & 0x0f00) === 0); } catch { return false; } }

  function removeDevice(serial) {
    return queue(async () => {
      const info = infoOf(serial);
      if (info.kind === 'coupler') { await dropCoupler(info); return; }
      const index = config.devices.findIndex((d) => keyOf(d) === info.serial);
      const devices = raw.devices.filter((_, i) => i !== index);
      await writeConfig({ ...raw, devices });
      raw.devices = devices;
      config = { ...config, devices: config.devices.filter((_, i) => i !== index) };
      info.off?.();
      const disconnected = net.removeIpDevice ? await net.removeIpDevice(info.dummy) : 0;
      lineBus(info.entry).remove(info.dummy);
      info.dummy.stop({ clock: false });
      infos.delete(info.serial);
      untolerate(info.serial);
      if (sf) { sf.delete(info.serial); await sf.flush(); }
      emit({ type: 'removed', key: info.serial, id: info.id, ...(disconnected ? { disconnected } : {}) });
    });
  }

  function factoryReset(serial) {
    return queue(async () => {
      const info = infoOf(serial);
      info.dummy.factoryNew();
      info.pristine = JSON.stringify(persist(info.dummy));
      info.baseline = isFactoryEntry(info.entry, info.kind) ? null : { version: PERSIST_VERSION, id: info.id, kind: info.kind, mask: hex4(info.entry.mask), product: info.product, factory: true };
      if (sf) { if (info.baseline) sf.set(info.serial, info.baseline); else sf.delete(info.serial); await sf.flush(); }
      emit({ type: 'factory', key: info.serial });
      return describe(info);
    });
  }

  function unload(serial) {
    return queue(async () => {
      const info = infoOf(serial);
      info.dummy.unload();
      if (sf) { sf.touch(info.serial); await sf.flush(); }
      emit({ type: 'unload', key: info.serial });
      return describe(info);
    });
  }

  function power(serial, on) {
    const info = infoOf(serial);
    if (on) info.dummy.powerOn(); else info.dummy.powerOff();
    emit({ type: 'power', key: info.serial, on: !!on });
    return describe(info);
  }
  function progButton(serial) {
    const info = infoOf(serial);
    if (info.dummy.powered) info.dummy.setProgMode(!info.dummy.snapshot().progMode);
    emit({ type: 'prog', key: info.serial, on: info.dummy.snapshot().progMode });
    return describe(info);
  }
  function restart(serial) {
    const info = infoOf(serial);
    info.dummy.restart();
    emit({ type: 'restart', key: info.serial });
    return describe(info);
  }

  const hidden = () => false;
  const mediumOf = (name, line, seg) => (name === '0.0' ? 'IP' : config.lines.find((l) => l.id === line)?.media?.[seg ?? 0] ?? 'TP');
  const busInfo = (name) => {
    const [line, seg] = name.split('#');
    const n = seg !== undefined ? Number(seg) : 0;
    const medium = mediumOf(name, line, n);
    const domain = medium === 'RF' ? config.lines.find((l) => l.id === line)?.domains?.[n] ?? null : null;
    return { id: name, name, kind: seg !== undefined ? 'segment' : name === '0.0' ? 'backbone' : /^\d+\.0$/.test(line) ? 'main' : 'line', medium, domain, line, segment: n, router: null };
  };
  const order = (a, b) => a.line.localeCompare(b.line, 'en', { numeric: true }) || a.segment - b.segment;
  const buses = () => Object.keys(net.lines).filter((n) => !hidden(n)).map(busInfo).sort(order);
  const watchers = new Map();
  const secureTelegrams = createSecureTelegrams(() => [...infos.values()].map((i) => i.dummy));
  const watchBus = (fn, offs, name, bus) => {
    if (hidden(name) || offs.has(name)) return;
    const id = busInfo(name).id;
    offs.set(name, bus.observe((cemi) => {
      const t = describeTelegram(cemi, { secure: secureTelegrams });
      if (t) fn({ time: Date.now(), line: id, ...t });
    }));
  };
  const watchNew = () => { for (const [fn, offs] of watchers) for (const [name, bus] of Object.entries(net.lines)) watchBus(fn, offs, name, bus); };
  function onTelegram(fn) {
    const offs = new Map();
    watchers.set(fn, offs);
    for (const [name, bus] of Object.entries(net.lines)) watchBus(fn, offs, name, bus);
    return () => { for (const off of offs.values()) off(); watchers.delete(fn); };
  }

  let enabledOn = enabled;
  let announced = enabled;
  const storeOpenPorts = async () => { if (!stopped) await queue(() => storeChosenPorts((dev) => [...infos.values()].find((i) => i.dummy === dev)?.entry)); };
  async function setEnabled(on) {
    if (stopped) return enabledOn;
    enabledOn = on === true;
    await Promise.all([net.setEnabled?.(enabledOn), externMgr.setEnabled(enabledOn)]);
    if (enabledOn) await storeOpenPorts();
    if (announced !== enabledOn) { announced = enabledOn; emit({ type: 'enabled', enabled: enabledOn }); }
    return enabledOn;
  }

  async function flush() { await tail; if (sf) await sf.flush(); if (wl) await wl.flush(); }
  let stopped = false;
  async function stop() {
    if (stopped) return;
    stopped = true;
    await tail;
    try { await net.persistNow?.(); } catch { }
    await flush();
    if (exitHook && sf) process.off('exit', onExit);
    sf?.dispose();
    wl?.dispose();
    store.dispose();
    for (const info of infos.values()) info.off?.();
    for (const x of ifaceInfos.values()) x.off?.();
    await externMgr.close();
    await net.stop();
  }

  store.startAnalysis();

  return {
    get name() { return config.name; }, get area() { return config.area; }, get config() { return config; }, get raw() { return raw; },
    sim: net, lines: net.lines, stateFile: statePath, writeLogFile: wlPath, configFile: xmlMode ? xmlPath : cfgFile ?? null, logs,
    devices: () => [...infos.values()].map(describe),
    get enabled() { return enabledOn; }, setEnabled,
    externPorts, setExternPort, removeExternPort, suggestExternPort,
    interfaces: () => [...ifaceInfos.values()].map((x) => ({ ...x.iface.snapshot(), port: net.rfInterfaces?.find((r) => r.iface === x.iface)?.port ?? null, ...endpointErrorOf(x.iface) })),
    get: (serial) => { const info = infos.get(normSerial(serial)); return info ? describe(info) : undefined; },
    writeLog: (serial) => { if (serial !== undefined) return infos.get(normSerial(serial))?.dummy.writeLog?.entries.map((e) => ({ ...e })); return Object.fromEntries([...infos.values()].filter((i) => i.dummy.writeLog?.entries.length).map((i) => [i.serial, { id: i.id, entries: i.dummy.writeLog.entries.map((e) => ({ ...e })) }])); },
    dummyOf: (serial) => infos.get(normSerial(serial))?.dummy,
    tables: (serial) => { const info = infos.get(normSerial(serial)); return info ? readTables(info.dummy) : undefined; },
    programmed: (serial, { lang = null } = {}) => {
      const info = infos.get(normSerial(serial));
      if (!info) return undefined;
      const own = info.entry.product ? info.entry.info ?? null : null;
      const product = applicationOf(info).product ?? own;
      const stamp = [info.dummy.revision, info.dummy.snapshot().loaded, product?.key ?? '', lang ?? ''].join('|');
      const hit = programmedCache.get(info.dummy);
      if (hit?.stamp === stamp) return hit.result;
      const result = programmedValues({ dummy: info.dummy, product, lang });
      programmedCache.set(info.dummy, { stamp, result });
      return result;
    },
    revision: (serial) => infos.get(normSerial(serial))?.dummy.revision,
    derivedFdsk: (serial) => { const hex = normalizeSerial(String(serial ?? '')); return hex && serialUsable(hex) ? derivedFdsk(hex) : null; },
    get sendLimit() { return config.sendLimit; }, setSendLimit,
    get backboneKeySet() { return net.backboneKeySet === true; },
    backboneInfo: () => net.backboneInfo?.() ?? { keySet: false, source: null, keyring: 'none', protected: false, secured: 0, unused: false },
    keyringUnlock: (password) => { if (!net.keyringUnlock) return false; net.keyringUnlock(password); return true; },
    keyringLock: () => { if (!net.keyringLock) return false; net.keyringLock(); return true; },
    backboneConflicts: () => (net.backboneConflicts?.() ?? []).map((c) => {
      const info = [...infos.values()].find((i) => i.dummy === c.dev);
      return info ? { key: info.serial, id: info.id, ia: iaText(c.ia), kind: c.kind } : null;
    }).filter(Boolean),
    get recovery() { return recoveryView; },
    addDevice, removeDevice, addCoupler, removeCoupler, removeLine, changeIa, changeSerial, changeFdsk, changeMaxApdu, changeFaults, move, factoryReset, unload, power, progButton, restart,
    products: registry, imported: store, buses, onTelegram,
    warnings: () => [...(checkConfig(structuredClone(raw), { products: registry, baseDir: p.baseDir, tolerate: 'all' }).warnings ?? []).map((w) => ({ ...w })), ],
    removeImportedFile: (sha8) => queue(async () => {
      const f = store.fileOf(sha8);
      if (!f) return { removed: null, users: [] };
      const users = [...infos.values()].filter((i) => i.entry.info?.source === 'imported' && i.entry.info.fileName === f.fileName).map((i) => ({ key: i.serial, id: i.id, kind: i.kind, product: i.entry.info.key }));
      if (users.length) return { removed: null, users, file: { name: f.name, sha8: f.sha8 } };
      return { removed: await store.remove(sha8), users: [] };
    }),
    ipRouters: () => (net.routers ?? []).filter((entry) => entry.primary === BACKBONE_LINE).map((entry) => {
      const info = [...infos.values()].find((i) => i.dummy === entry.dev);
      return info ? { key: info.serial, id: info.id, iaText: iaText(entry.ia), entry } : null;
    }).filter(Boolean),
    onEvent: (fn) => { listeners.add(fn); return () => listeners.delete(fn); },
    flush, stop,
  };
}

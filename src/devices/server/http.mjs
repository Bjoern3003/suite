import http from 'node:http';
import { EventEmitter } from 'node:events';
import { N_ } from '../../shared/core/i18n.js';
import { randomUUID } from 'node:crypto';
import { createStatic, DEV_RELOAD_DIRS, DEV_RELOAD_ONLY } from './static.mjs';
import { watchDirs } from '../../shared/server/dev-reload.js';
import { createBuiltUi } from '../../shared/server/static-files.js';
import { ManagedError } from '../store/managed-store.mjs';
import { chipKnxSerial } from '../core/chip-info.mjs';
import { normalizeKnxSerial, knxSerialFromHardware } from '../core/identity.mjs';
import { readInfoNode } from '../serial/serial-node.mjs';
import { isAutoAskOn, posixResetRisk, resetRisk, serialHint } from '../usb/usb-ids.mjs';
import { ConnectionError } from '../../shared/server/knxip/connections.js';
import { createConnectionTester, accessCandidatesFor } from '../../shared/server/knxip/connection-test.js';
import { createFlash, crossSite } from './flash.mjs';
import { createConsoleHub } from '../serial/console-session.mjs';
import { createConsoleRoutes } from './console.mjs';
import { createFiles } from './files.mjs';
import { createFlashLog, createFlashSettings } from './flash-log.mjs';
import { createFlashLogRoutes } from './flash-log-routes.mjs';
import { createPing } from './ping.mjs';
import { createInterfaceAddress, createInterfaceAddressRoutes } from './interface-address.mjs';
import { routingKeysWithoutKey } from '../filetransfer/routing-link.mjs';
import { createKeyringRoutes } from './keyring.mjs';
import { isLanguage } from '../../shared/core/ui-language.js';
import { createLocalFiles } from './local-files.mjs';
import { createCatalogRoutes } from './catalog.mjs';
import { createViewRoutes, VIEW_BODY_LIMIT } from './view.mjs';
import { createProjectRoutes } from './projects.mjs';
import { createProjectWatch } from '../projects/project-watch.mjs';
import { createBackbone } from './backbone.mjs';
import { scrubPaths } from '../../shared/server/path-scrub.js';
import { createPasswordGate, refusal } from '../../shared/server/access/password-gate.js';
import { isApiRequest } from '../../shared/server/access/api-path.js';
import { createCatalogAssets } from './catalog-asset.mjs';
import { createCatalogKnxprod } from './catalog-knxprod.mjs';
import { createCatalogImports } from './catalog-import.mjs';
import { createCatalogImages } from './catalog-image.mjs';
import { trackRequests } from '../../shared/server/request-tracker.js';
import { createAssetCache } from '../../shared/server/openknx-catalog/asset-cache.mjs';
import { buildCatalog } from '../../shared/core/openknx-catalog-model.js';
import nodePath from 'node:path';
import { fileURLToPath } from 'node:url';
import { createDevHash, aboutVersion } from '../../shared/server/dev-version.js';

const MAX_BODY = 64 * 1024;

const json = (res, status, body) => {
  const data = Buffer.from(JSON.stringify(body));
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': data.length, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
  res.end(data);
};

const failure = (res, status, code, text, params = null, msg = text, field = null) => json(res, status, { error: { code, text, params, msg, ...(field && { field }) } });

export function hostAllowed(hostHeader, port) {
  const h = String(hostHeader ?? '').toLowerCase();
  return h === `127.0.0.1:${port}` || h === `localhost:${port}` || h === `[::1]:${port}`;
}

const driveSeen = (d) => ({ serial: d.serial, hostname: null, firmware: d.firmwareNumber, version: d.firmwareVersion, address: d.individualAddress, addresses: null, origin: 'usb' });
const text = (v) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, 120) : null);
const SN_FORM = /^00FA:[0-9A-F]{8}$/;
const pick = (v, re) => (typeof v === 'string' && re.test(v.trim()) ? v.trim() : null);
const webSerialSeen = (serial, seen) => (SN_FORM.test(serial) ? {
  serial, name: text(seen?.name), hostname: null, firmware: pick(seen?.firmware, /^[$0-9A-Za-z.\-]{1,16}$/), version: pick(seen?.version, /^[0-9A-Za-z.+\-]{1,32}$/),
  address: pick(seen?.address, /^\d{1,2}\.\d{1,2}\.\d{1,3}$/), addresses: null, origin: 'webserial',
} : null);

const SAME_HOST = /^(localhost|127(\.\d{1,3}){3}|\[::1\])$/i;
const LOOPBACK_ADDR = /^(::1|(::ffff:)?127(\.\d{1,3}){3})$/i;
const forwardedHops = (v) => (Array.isArray(v) ? v.join(',') : String(v ?? '')).split(',').map((x) => x.trim()).filter(Boolean);
export function sameHostOf(req, { viaGateway = false } = {}) {
  if (!SAME_HOST.test(String(req.headers.host ?? '').replace(/:\d+$/, ''))) return false;
  if (!LOOPBACK_ADDR.test(String(req.socket?.remoteAddress ?? ''))) return false;
  if (req.headers.forwarded !== undefined) return false;
  const xff = req.headers['x-forwarded-for'];
  if (!viaGateway) return xff === undefined;
  const hops = forwardedHops(xff);
  return hops.length === 1 && LOOPBACK_ADDR.test(hops[0]);
}

export async function startServer({ discovery, knx = null, language = null, view = null, keyring = null, secureAccess = null, managed = null, drives = null, serialList = null, serialSpawn = null, serialRead = readInfoNode, serialRetryMs = [2500, 6000], flashDeps = {}, flashLogDeps = {}, consoleDeps = {}, filesDeps = {}, pingDeps = {}, interfaceAddressDeps = null, localDeps = {}, projectWatchDeps = {}, dataDir = null, catalog = null, projects = null, assetCache = undefined, importDeps = {}, imageDeps = {}, masterOf = null, knxprodSigner = undefined, port = 0, host = '127.0.0.1', access = null, network = false, password = '', throttle = true, staticRoot, uiDir = null, about = null, behindGateway = false, heartbeatMs = 20000, log = null, dev = false, boot = randomUUID(), watchUi = watchDirs, listen = true } = {}) {
  const devHash = about?.version ? null : createDevHash({ cwd: nodePath.dirname(fileURLToPath(import.meta.url)), live: dev });
  const files = uiDir ? createBuiltUi(uiDir) : createStatic(staticRoot ? { root: staticRoot } : undefined);
  const local = !access;
  const localGate = local && password ? createPasswordGate({ password, throttle }) : null;
  const streams = new Set();
  let rev = 0;
  let boundPort = port;

  const serialInfo = new Map();
  const asking = new Map();
  const retryTimers = new Map();
  const generations = new Map();
  const chipInfos = new Map();
  const identities = new Map();
  const imports = createCatalogImports({ dir: catalog?.dir ?? null, favoriteKeys: (names) => { const s = catalog?.state?.() ?? {}; const m = buildCatalog({ applications: s.applications, devices: s.devices, releases: s.releases }); return names.map((name) => (m.appOfKey(name) ? name : m.appOfRepository(name)?.key ?? name)); }, json, readJson: (req, o) => readBody(req, o), ...importDeps });
  const assets = createCatalogAssets({ source: catalog, imports, cache: assetCache === undefined ? (catalog?.dir ? createAssetCache({ dir: nodePath.join(catalog.dir, 'assets') }) : null) : assetCache, send, json, access });
  const images = catalog?.dir ? createCatalogImages({ source: catalog, dir: nodePath.join(catalog.dir, 'images'), access, log: (t) => log?.(t), ...imageDeps }) : null;
  const knxprod = createCatalogKnxprod({ source: catalog, assets, imports, masterOf, ...(knxprodSigner && { signer: knxprodSigner }), json, readJson: (req) => readBody(req) });
  const flashSettings = createFlashSettings({ file: dataDir ? nodePath.join(dataDir, 'settings.json') : null, bakFile: dataDir ? nodePath.join(dataDir, 'settings.bak.json') : null, log: (t) => log?.(t) });
  const flashLog = dataDir ? createFlashLog({ file: nodePath.join(dataDir, 'flash.log'), telegrams: flashSettings.get, info: () => ({ version: about?.version || null, buildTime: about?.buildTime ?? null, platform: process.platform, node: process.version }), warn: (t) => log?.(t), ...flashLogDeps }) : null;
  let consoles = null;
  const flash = createFlash({
    closeConsole: async (path) => { await consoles?.closeByPath(path, 'flash'); },
    catalogFile: assets.catalogFile,
    discovery, drives, serialList, send, network, access, deps: flashDeps, flashLog,
    usbProbe: async (match, { query = true } = {}) => {
      const port = serialList?.list().find((d) => d.path && d.kind !== 'bootloader' && match(d));
      if (!port) return { present: false };
      if (!query || !isAutoAskOn(port, platformOf()) || consoles?.has(port.path)) return { present: true, port: port.path, asked: false };
      if (asking.has(port.path)) return { present: true, port: port.path, asked: false, busy: true };
      const gen = generation(port.path);
      asking.set(port.path, gen);
      let r = null;
      try { r = await serialRead({ path: port.path, chip: port.chip ?? null, kind: port.kind ?? null, platform: serialList.status().platform, ...(serialSpawn ? { spawnReader: serialSpawn } : {}) }); } catch { r = null; } finally { if (asking.get(port.path) === gen) asking.delete(port.path); }
      const here = serialList.list().find((d) => d.path === port.path);
      const read = Boolean(r?.status === 'ok' && r.info && here && identityOf(here) === identityOf(port));
      if (read) adoptRead(port.path, port, r);
      return { present: true, port: port.path, asked: true, read, version: r?.info?.firmwareVersion ?? null, firmware: r?.info?.firmwareNumber ?? null, sn: r?.info?.serial ?? null };
    },
    usbDone: ({ path, read }) => {
      if (read) return;
      if (!path) { askMissing(); return; }
      if (serialInfo.delete(path)) send('serialinfo', { path, forget: true });
      const here = serialList?.list().find((d) => d.path === path);
      if (here && isAutoAskOn(here, platformOf())) autoAsk(path);
    },
    helpers: { json, readJson: (req) => readBody(req) },
    onChipInfo: ({ path, info }) => {
      const at = Date.now();
      const serial = chipKnxSerial(info);
      const reportedSerial = (path && normalizeKnxSerial(serialInfo.get(path)?.info?.serial)) || null;
      const key = serial ?? (path ? `path:${path}` : null);
      if (!key) return null;
      for (const [k, e] of chipInfos) if (k !== key && path && e.path === path) chipInfos.delete(k);
      const entry = { key, path: path ?? null, serial, reportedSerial, info, at };
      chipInfos.set(key, entry);
      send('chipinfo', entry);
      managed?.recordChip({ serials: [reportedSerial, serial], info, at });
      return entry;
    },
    hasConsole: (path) => consoles?.has(path) === true,
    askBusy: (path) => asking.has(path),
    firmwareOfPort: (path) => serialInfo.get(path)?.info?.firmwareNumber ?? null,
    versionOfPort: (path) => serialInfo.get(path)?.info?.firmwareVersion ?? null,
    deviceIdOfPort: (path) => serialInfo.get(path)?.info?.deviceId ?? null,
    deviceIdOfSerial: (serial) => {
      const s = String(serial ?? '').toUpperCase();
      return (s && portOfSerial(s)?.entry.info?.deviceId) || (s && drives?.list().find((d) => d.kind === 'openknx' && String(d.serial ?? '').toUpperCase() === s)?.board) || null;
    },
    chipOfSerial: (serial) => {
      const s = String(serial ?? '').toUpperCase();
      if (!s) return null;
      const c = String(drives?.list().find((d) => String(d.serial ?? '').toUpperCase() === s && d.chip)?.chip ?? '').toLowerCase();
      if (c === 'rp2040' || c === 'rp2350') return c;
      if (c.startsWith('esp')) return 'esp';
      const m = portOfSerial(s);
      return m ? (m.port.chip === 'esp32' ? 'esp' : m.port.chip === 'rp2040' ? 'rp' : null) : null;
    },
  });
  const flashLogRoutes = flashLog ? createFlashLogRoutes({ log: flashLog, settings: flashSettings, helpers: { json, readJson: (req) => readBody(req) }, network, access, crossSite }) : null;
  const projectRoutes = createProjectRoutes({ projects, send, json, readJson: (req) => readBody(req), network, access });
  const projectWatch = projects?.fingerprints ? createProjectWatch({ read: () => projects.fingerprints(), onChange: (ids) => send('projects', { changed: ids }), ...projectWatchDeps }) : null;
  const catalogRoutes = createCatalogRoutes({ source: catalog, send, json, readJson: (req) => readBody(req) });
  const { idleMs = 10000, ...hubOptions } = consoleDeps;
  consoles = createConsoleHub({
    serialList, send, ...hubOptions,
    conflict: (path) => (asking.has(path) ? { code: 'busy', text: N_('Dieser Anschluss wird gerade abgefragt') } : flash.busyPath(path) ? { code: 'busy', text: N_('Auf dieses Gerät wird gerade Firmware aufgespielt') } : null),
  });
  const consoleRoutes = createConsoleRoutes({ hub: consoles, json, readJson: (req) => readBody(req), network, access });
  const loopback = host === '127.0.0.1' || host === 'localhost' || host === '::1';
  const localFiles = createLocalFiles({ helpers: { json, readJson: (req) => readBody(req) }, restricted: network || Boolean(access) || !loopback, network, access, dataDir, deps: localDeps });
  const backbone = createBackbone({ projects, keyring });
  const backboneKey = () => backbone.key();
  const reservedAddresses = () => {
    const out = [];
    const add = (v) => { if (typeof v === 'string' && v) out.push(v); };
    try {
      for (const d of knx?.monitor?.state?.()?.result?.devices ?? []) {
        add(d.individualAddress);
        for (const x of d.tunnelling?.slots ?? []) add(x.individualAddress);
        for (const x of Array.isArray(d.addresses) ? d.addresses : []) add(x);
      }
    } catch { }
    try { for (const d of discovery?.list?.() ?? []) add(d.address); } catch { }
    try { for (const d of managed?.list?.() ?? []) { add(d.pa); add(d.address); } } catch { }
    try { for (const d of projects?.selection?.()?.devices ?? []) add(d.address); } catch { }
    return out;
  };
  const fileTransfer = createFiles({ knx, maxApdu: knx?.connections?.wayCap ? () => knx.connections.wayCap() : null, send, helpers: { json, readJson: (req) => readBody(req) }, network, access, catalogFile: assets.catalogFile, local: localFiles, secureAccess, flashLog, routingKey: backboneKey, routingOpen: backbone.open, reserved: reservedAddresses, multicast: () => projects?.selection?.()?.ipMulticast ?? null, projectDeviceAt: projects?.deviceAt ? (address) => projects.deviceAt(address) : null, log: (text) => log?.(text), deps: filesDeps });
  const viewRoutes = createViewRoutes({ view, json, readJson: (req) => readBody(req, { limit: VIEW_BODY_LIMIT }), onChange: (c) => send('view', c) });
  const interfaceAddressRoute = knx ? createInterfaceAddressRoutes({ service: createInterfaceAddress({ knx, files: fileTransfer, secureAccess, keyring, log: (name, fields) => log?.(`${name} ${JSON.stringify(fields)}`), refresh: () => knx.monitor.run?.({}, {}), ...(interfaceAddressDeps ?? {}) }), json, readBody: (req) => readBody(req), fail }) : () => false;
  const keyringRoutes = createKeyringRoutes({ keyring, secureAccess, readJson: (req) => readBody(req) });
  let idleTimer = null;
  const checkIdle = () => {
    clearTimeout(idleTimer);
    idleTimer = null;
    if (streams.size === 0 && consoles.snapshot().length) { idleTimer = setTimeout(() => { idleTimer = null; if (streams.size === 0) consoles.closeAll('noClient'); }, idleMs); idleTimer.unref?.(); }
  };
  const generation = (path) => generations.get(path) ?? 0;
  const platformOf = () => serialList?.status().platform ?? process.platform;
  const setInfo = (entry) => { serialInfo.set(entry.path, entry); send('serialinfo', entry); };
  const clearRetry = (path) => { clearTimeout(retryTimers.get(path)); retryTimers.delete(path); };
  const identityOf = (d) => `${d.vendorId}:${d.productId}:${d.usbSerial ?? ''}`;
  function newGeneration(path) {
    generations.set(path, generation(path) + 1);
    asking.delete(path);
    clearRetry(path);
    if (serialInfo.delete(path)) send('serialinfo', { path, forget: true });
  }

  function adoptRead(path, port, r) {
    const hint = serialHint(r.status, r.reason, platformOf());
    const entry = { path, status: r.status, info: r.info ?? null, at: Date.now(), ...(r.reason ? { reason: String(r.reason).slice(0, 40) } : {}), ...(hint ? { hint } : {}) };
    setInfo(entry);
    if (managed && entry.info?.serial) managed.observe({ serial: entry.info.serial, firmware: entry.info.firmwareNumber ?? null, version: entry.info.firmwareVersion ?? null, address: entry.info.individualAddress ?? null, hostname: null, addresses: null, chip: port.chip ?? null, reportedName: entry.info.deviceName ?? null, ...(port.usbSerialOf === 'chip' && text(port.manufacturerSerialCandidate) ? { vendorSerial: text(port.manufacturerSerialCandidate) } : {}) });
    return entry;
  }

  async function askPort(path, { auto = false } = {}) {
    const port = serialList?.list().find((d) => d.path === path);
    if (!port) throw new ManagedError(404, 'unknownPort', N_('Dieser Anschluss ist nicht in der USB-Liste'));
    if (flash.busyPath(path)) { if (auto) return null; throw new ManagedError(409, 'busy', N_('Auf dieses Gerät wird gerade Firmware aufgespielt')); }
    if (consoles.has(path)) { if (auto) return null; throw new ManagedError(409, 'consoleOpen', N_('Konsole ist geöffnet – erst schließen')); }
    if (port.kind === 'bootloader' || !port.path) { if (auto) return null; throw new ManagedError(409, 'bootloader', N_('Ein Gerät im Bootloader hat keine Firmware zum Abfragen')); }
    if (network && !access?.required && !auto && resetRisk(port)) throw new ManagedError(403, 'noPassword', N_('Ohne Passwort im Netzbetrieb nicht erlaubt: Ein ESP32 kann beim Abfragen neu starten. Bitte OPENKNX_PASSWORD setzen.'));
    if (auto && !isAutoAskOn(port, platformOf())) return null;
    if (asking.has(path)) throw new ManagedError(409, 'busy', N_('Dieser Anschluss wird gerade abgefragt'));
    const gen = generation(path);
    asking.set(path, gen);
    clearRetry(path);
    setInfo({ path, status: 'asking', info: null, at: Date.now() });
    let r;
    try { r = await serialRead({ path, chip: port.chip ?? null, kind: port.kind ?? null, platform: serialList.status().platform, ...(serialSpawn ? { spawnReader: serialSpawn } : {}) }); } catch (e) { r = { status: 'open-failed', info: null, reason: e?.message ?? String(e) }; }
    if (asking.get(path) === gen) asking.delete(path);
    const here = serialList.list().find((d) => d.path === path);
    if (generation(path) !== gen || !here || identityOf(here) !== identityOf(port)) throw new ManagedError(409, 'changed', N_('Am Anschluss hängt inzwischen ein anderes Gerät'));
    return adoptRead(path, port, r);
  }

  function autoAsk(path, attempt = 0, gen = generation(path)) {
    askPort(path, { auto: true }).then((entry) => {
      const here0 = serialList.list().find((d) => d.path === path);
      const maxRetries = posixResetRisk(here0, platformOf()) ? Math.min(1, serialRetryMs.length) : serialRetryMs.length;
      if (!entry || generation(path) !== gen || !['no-answer', 'open-failed'].includes(entry.status) || attempt >= maxRetries) return;
      const t = setTimeout(() => {
        retryTimers.delete(path);
        const here = serialList.list().find((d) => d.path === path);
        if (generation(path) === gen && here && isAutoAskOn(here, platformOf())) autoAsk(path, attempt + 1, gen);
      }, serialRetryMs[attempt]);
      t.unref?.();
      retryTimers.set(path, t);
    }, () => {});
  }

  function askMissing() {
    if (!serialList || (network && !access?.required)) return;
    for (const d of serialList.list()) {
      if (!d.path || !isAutoAskOn(d, platformOf()) || serialInfo.has(d.path) || asking.has(d.path) || retryTimers.has(d.path)) continue;
      autoAsk(d.path);
    }
  }

  function portOfSerial(serial) {
    for (const e of serialInfo.values()) {
      if (e.status !== 'ok' || String(e.info?.serial ?? '').toUpperCase() !== serial) continue;
      const port = serialList?.list().find((d) => d.path === e.path);
      if (port) return { entry: e, port };
    }
    return null;
  }
  function portSeen(serial) {
    const m = portOfSerial(serial);
    if (!m) return null;
    const i = m.entry.info;
    return { serial, name: text(i.deviceName), hostname: null, firmware: text(i.firmwareNumber), version: text(i.firmwareVersion), address: text(i.individualAddress), addresses: null, chip: m.port.chip ?? null, origin: 'usb' };
  }
  function derivedPortSeen(serial) {
    for (const port of serialList?.list() ?? []) {
      if (port.kind === 'bootloader' || port.usbSerialOf !== 'chip' || !port.path) continue;
      if (serialInfo.get(port.path)?.info?.serial) continue;
      if (knxSerialFromHardware(port.chip, port.manufacturerSerialCandidate) !== serial) continue;
      return { serial, name: null, hostname: null, firmware: null, version: null, address: null, addresses: null, chip: port.chip ?? null, origin: 'usb', ...(text(port.manufacturerSerialCandidate) ? { vendorSerial: text(port.manufacturerSerialCandidate) } : {}) };
    }
    return null;
  }
  const vendorSerialOf = (serial) => { const m = portOfSerial(serial); return m?.port.usbSerialOf === 'chip' ? text(m.port.manufacturerSerialCandidate) : null; };

  const pingRoutes = createPing({ files: fileTransfer, send, helpers: { json, readJson: (req, o) => readBody(req, o) }, access, managed, ...pingDeps });
  const snapshot = () => ({ devices: discovery.list(), status: discovery.status(), ...(projects ? { project: projectRoutes.snapshot() } : {}), ...(managed ? { managed: managed.list(), storage: managed.status() } : {}), ...(drives ? { drives: drives.list(), driveStatus: drives.status() } : {}), ...(serialList ? { serialPorts: serialList.list(), serialStatus: serialList.status(), serialInfo: [...serialInfo.values()] } : {}), ...(flash.snapshot().length ? { flash: flash.snapshot() } : {}), ...(chipInfos.size ? { chipInfo: [...chipInfos.values()] } : {}), ...(consoles.snapshot().length ? { consoles: consoles.snapshot() } : {}), ...(fileTransfer.snapshot().length ? { files: fileTransfer.snapshot() } : {}), ...(pingRoutes.snapshot().length ? { reachability: pingRoutes.snapshot() } : {}), ...(pingRoutes.runs().length ? { pingRuns: pingRoutes.runs() } : {}), ...(assets.snapshot().length ? { assetLoads: assets.snapshot() } : {}) });
  const offChange = discovery.on('change', (ev) => {
    send('change', ev);
    if (managed && ev.type !== 'removed') managed.observe(ev.device);
  });
  const offDrive = drives ? drives.on('change', (ev) => { send('drive', ev); if (managed && ev.type !== 'removed') managed.observe(driveSeen(ev.device)); }) : () => {};
  const offDriveStatus = drives ? drives.on('status', (st) => send('drivestatus', st)) : () => {};
  const offSerial = serialList ? serialList.on('change', (ev) => {
    send('serial', ev);
    const path = ev.device?.path;
    if (!path) return;
    if (ev.type === 'removed') { identities.delete(path); newGeneration(path); return; }
    if (ev.type === 'added' || identities.get(path) !== identityOf(ev.device)) {
      identities.set(path, identityOf(ev.device));
      newGeneration(path);
      if (isAutoAskOn(ev.device, platformOf())) autoAsk(path);
    }
  }) : () => {};
  const offSerialStatus = serialList ? serialList.on('status', (st) => send('serialstatus', st)) : () => {};
  const offStatus = discovery.on('status', (st) => send('status', st));
  const offManaged = managed ? managed.on((ev) => send('managed', { ...ev, storage: managed.status() })) : () => {};

  function readBody(req, { limit = MAX_BODY } = {}) {
    return new Promise((resolve, reject) => {
      if (!/^application\/json\b/i.test(req.headers['content-type'] ?? '')) return reject(new ManagedError(415, 'contentType', N_('Der Körper muss JSON sein (Content-Type application/json)')));
      const chunks = [];
      let size = 0;
      let over = false;
      req.on('data', (c) => {
        if (over) return;
        size += c.length;
        if (size > limit) { over = true; chunks.length = 0; reject(new ManagedError(413, 'tooLarge', N_('Die Anfrage ist zu groß'))); return; }
        chunks.push(c);
      });
      req.on('end', () => {
        try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')); } catch { reject(new ManagedError(400, 'badJson', N_('Der Körper ist kein gültiges JSON'))); }
      });
      req.on('error', reject);
    });
  }

  function fail(res, e) {
    if (res.headersSent) return;
    if (e instanceof ManagedError || e instanceof ConnectionError) {
      if (e.status === 413) res.setHeader('Connection', 'close');
      failure(res, e.status, e.code ?? e.extra?.code ?? (e.status === 404 ? 'notFound' : 'invalid'), e.text, e.params, e.message, e.extra?.field ?? null);
    } else { log?.(e); const reason = scrubPaths(e?.message ?? String(e)); failure(res, 500, 'internal', N_('Interner Fehler: {reason}'), { reason }, reason); }
  }

  function managedRoute(req, res, route) {
    const m = /^\/api\/managed(?:\/([^/]+))?$/.exec(route);
    if (!m || !managed) return false;
    let id = null;
    try { id = m[1] ? decodeURIComponent(m[1]) : null; } catch { failure(res, 400, 'badAddress', N_('Ungültige Adresse')); return true; }
    const run = async () => {
      if (!id && req.method === 'GET') return json(res, 200, { devices: managed.list(), storage: managed.status() });
      if (!id && req.method === 'POST') return json(res, 201, managed.create(await readBody(req)));
      if (id === 'adopt' && req.method === 'POST') {
        const body = await readBody(req);
        const serial = typeof body?.serial === 'string' ? body.serial.trim().toUpperCase() : '';
        const same = (d) => serial && String(d.serial ?? '').toUpperCase() === serial;
        let found = discovery.list().find(same) ?? drives?.list().filter(same).map(driveSeen)[0] ?? portSeen(serial) ?? derivedPortSeen(serial) ?? null;
        const vendorSerial = found ? vendorSerialOf(serial) : null;
        if (found && vendorSerial && !found.vendorSerial) found = { ...found, vendorSerial };
        if (!found && body?.source === 'webserial') found = webSerialSeen(serial, body.seen);
        if (!found) throw new ManagedError(404, 'notDiscovered', N_('Das Gerät wird gerade nicht erkannt'));
        return json(res, 201, managed.adopt(found));
      }
      if (id && id !== 'adopt' && req.method === 'PATCH') return json(res, 200, managed.update(id, await readBody(req)));
      if (id && id !== 'adopt' && req.method === 'DELETE') { managed.remove(id); return json(res, 200, { ok: true }); }
      throw new ManagedError(405, 'method', N_('Diese Methode ist hier nicht erlaubt'));
    };
    run().catch((e) => fail(res, e));
    return true;
  }

  function serialRoute(req, res, route) {
    if (route !== '/api/serial/ask' || !serialList) return false;
    const run = async () => {
      if (req.method !== 'POST') throw new ManagedError(405, 'method', N_('Diese Methode ist hier nicht erlaubt'));
      const body = await readBody(req);
      const path = typeof body?.path === 'string' ? body.path : '';
      const entry = await askPort(path);
      return entry ? json(res, 200, entry) : failure(res, 404, 'unknownPort', N_('Dieser Anschluss ist nicht in der USB-Liste'));
    };
    run().catch((e) => fail(res, e));
    return true;
  }

  function apduMaxRoute(req, res, route) {
    if (route !== '/api/apdu-max' || !knx?.connections?.setApduMax) return false;
    const run = async () => {
      if (req.method === 'GET') return json(res, 200, { apduMax: knx.connections.apduMax() });
      if (req.method === 'PUT') return json(res, 200, { apduMax: knx.connections.setApduMax((await readBody(req))?.apduMax) });
      throw new ManagedError(405, 'method', N_('Diese Methode ist hier nicht erlaubt'));
    };
    run().catch((e) => fail(res, e));
    return true;
  }

  function languageRoute(req, res, route) {
    if (route !== '/api/language' || !language) return false;
    const run = async () => {
      const both = (lang) => ({ lang, descriptionInName: language.getDescription?.() === true });
      if (req.method === 'GET') return json(res, 200, both(language.get()));
      if (req.method === 'PUT') {
        const body = await readBody(req);
        const lang = body?.lang;
        const hasDesc = body?.descriptionInName !== undefined;
        if (!hasDesc || lang !== undefined) { if (!isLanguage(lang)) throw new ManagedError(400, 'invalid', N_('Ungültige Sprache.')); }
        if (hasDesc && typeof body.descriptionInName !== 'boolean') throw new ManagedError(400, 'invalid', N_('Ungültiger Wert.'));
        try {
          if (lang !== undefined) language.set(lang);
          if (hasDesc) language.setDescription(body.descriptionInName);
          return json(res, 200, both(language.get()));
        } catch (e) { if (e?.name === 'LanguageError') throw new ManagedError(e.status, 'invalid', e.text, e.params); throw e; }
      }
      throw new ManagedError(405, 'method', N_('Diese Methode ist hier nicht erlaubt'));
    };
    run().catch((e) => fail(res, e));
    return true;
  }

  let connectionTester = null;
  function knxRoute(req, res, route) {
    const m = /^\/api\/diagnostics\/(state|active|connections)(?:\/([^/]+))?$/.exec(route);
    if (!m || !knx) return false;
    const [, what, rawId] = m;
    const { connections, monitor } = knx;
    const run = async () => {
      if (what === 'state' && !rawId && req.method === 'GET') {
        const st = monitor.state();
        return json(res, 200, { ...st, busmonitorKey: null, links: {}, link: fileTransfer.linkState?.() ?? 'idle', routingKeyMissing: routingKeysWithoutKey(st.result, backboneKey, backbone.open) });
      }
      if (what === 'active' && !rawId && req.method === 'PUT') {
        const body = await readBody(req);
        return json(res, 200, { active: connections.setActive(body?.key ?? null) });
      }
      if (what === 'connections') {
        let id = null;
        try { id = rawId ? decodeURIComponent(rawId) : null; } catch { throw new ManagedError(400, 'badAddress', N_('Ungültige Adresse')); }
        if (id === 'test' && req.method === 'POST') return json(res, 200, await (knx.connectionTest ?? (connectionTester ??= createConnectionTester({ accessCandidates: accessCandidatesFor({ secureAccess, getResult: () => knx.monitor?.state().result ?? null }) }))).test(await readBody(req)));
        if (!id && req.method === 'GET') return json(res, 200, connections.list());
        if (!id && req.method === 'POST') return json(res, 201, connections.add(await readBody(req)));
        if (id && req.method === 'PUT') return json(res, 200, connections.update(id, await readBody(req)));
        if (id && req.method === 'DELETE') return json(res, 200, connections.remove(id));
      }
      throw new ManagedError(405, 'method', N_('Diese Methode ist hier nicht erlaubt'));
    };
    run().catch((e) => fail(res, e));
    return true;
  }

  function send(event, data) {
    const text = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
    for (const res of [...streams]) { if (res.writableNeedDrain) { streams.delete(res); res.end(); } else res.write(text); }
  }

  function events(req, res) {
    res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-store', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
    res.write('retry: 2000\n\n');
    res.write(`event: hello\ndata: ${JSON.stringify({ boot, dev: Boolean(dev), rev })}\n\n`);
    res.write(`event: snapshot\ndata: ${JSON.stringify(snapshot())}\n\n`);
    streams.add(res);
    projectWatch?.start();
    askMissing();
    clearTimeout(idleTimer);
    const beat = setInterval(() => { if (!res.writableNeedDrain) res.write(': keepalive\n\n'); }, heartbeatMs);
    beat.unref();
    req.on('close', () => { clearInterval(beat); streams.delete(res); if (streams.size === 0) projectWatch?.stop(); checkIdle(); });
  }

  const handle = (req, res) => {
    try {
      if (access) {
        const r = access.check(req);
        if (r?.auth) return json(res, 200, r.auth);
        if (r) {
          if (r.retryAfter) res.setHeader('Retry-After', String(r.retryAfter));
          if (r.status === 401) res.setHeader('WWW-Authenticate', 'Bearer');
          return failure(res, r.status, r.code, r.text, r.params ?? null, r.text);
        }
      } else if (!hostAllowed(req.headers.host, boundPort)) return failure(res, 403, 'forbiddenHost', N_('Unzulässiger Host-Kopf: Der Zugriff ist nur über 127.0.0.1 erlaubt'));
      const url = new URL(req.url ?? '/', `http://${req.headers.host}`);
      const route = url.pathname;
      if (localGate && isApiRequest(req.url, route)) {
        const r = localGate.state(req.socket?.remoteAddress ?? '', req.headers);
        if ((req.method === 'GET' || req.method === 'HEAD') && route === '/api/auth' && r.state !== 'blocked') return json(res, 200, { required: true, ok: r.state === 'ok' });
        if (r.state !== 'ok') {
          const d = refusal(r);
          if (d.retryAfter) res.setHeader('Retry-After', String(d.retryAfter));
          if (d.status === 401) res.setHeader('WWW-Authenticate', 'Bearer');
          return failure(res, d.status, d.code, d.text, d.params ?? null, d.text);
        }
      }
      if (route.startsWith('/api/')) {
        if (network && !access?.required && !(route === '/api/about' && (req.method === 'GET' || req.method === 'HEAD'))) return failure(res, 403, 'noPassword', N_('Ohne Passwort im Netzbetrieb nicht erlaubt: Zugriff auf den OpenKNX Gerätemanager. Bitte OPENKNX_PASSWORD setzen.'));
        if (managedRoute(req, res, route) || serialRoute(req, res, route) || interfaceAddressRoute(req, res, route, url) || knxRoute(req, res, route) || apduMaxRoute(req, res, route) || languageRoute(req, res, route) || viewRoutes.route(req, res, route, fail) || projectRoutes.route(req, res, route, fail) || flashLogRoutes?.route(req, res, url, fail) || flash.route(req, res, url, fail) || consoleRoutes.route(req, res, url, fail) || fileTransfer.route(req, res, url, fail) || pingRoutes.route(req, res, url, fail) || keyringRoutes.route(req, res, url, fail) || localFiles.route(req, res, url, fail) || imports.route(req, res, url, fail) || assets.route(req, res, url, fail) || images?.route(req, res, url, fail) || knxprod.route(req, res, url, fail) || catalogRoutes.route(req, res, route, fail)) return undefined;
        if (local && route === '/api/auth' && (req.method === 'GET' || req.method === 'HEAD')) return json(res, 200, { required: false, ok: true });
        if (req.method !== 'GET' && req.method !== 'HEAD') return failure(res, 405, 'method', N_('Diese Methode ist hier nicht erlaubt'));
        if (route === '/api/discovered') return json(res, 200, snapshot());
        if (route === '/api/events') {
          if (local && crossSite(req)) return failure(res, 403, 'forbiddenOrigin', N_('Anfrage von einer fremden Seite abgelehnt'));
          return events(req, res);
        }
        if (route === '/api/about') return json(res, 200, { ...aboutVersion(about?.version, devHash, about?.shownVersion), buildTime: about?.buildTime ?? null, desktop: Boolean(staticRoot), localUsb: about?.localUsb !== false, sameHost: sameHostOf(req, { viaGateway: behindGateway && Boolean(access) }), askLocked: Boolean(network && !access?.required), espLocal: flash.espLocalAvailable(), suite: about?.suite === true, boot });
        return failure(res, 404, 'notFound', N_('Unbekannte Adresse {path}'), { path: route }, `Unknown address ${route}`);
      }
      if (files.serve(req, res, route)) return undefined;
      return failure(res, 404, 'notFound', N_('Unbekannte Adresse {path}'), { path: route }, `Unknown address ${route}`);
    } catch (e) {
      log?.(e);
      if (!res.headersSent) { const reason = scrubPaths(e?.message ?? String(e)); failure(res, 500, 'internal', N_('Interner Fehler: {reason}'), { reason }, reason); }
      return undefined;
    }
  };

  const server = listen ? http.createServer(handle) : null;
  const requests = server ?? new EventEmitter();
  const tracker = trackRequests(requests);
  if (server) {
    try {
      await new Promise((resolve, reject) => { server.once('error', reject); server.listen(port, host, () => { server.removeListener('error', reject); resolve(); }); });
    } catch (e) {
      offChange(); offStatus(); offManaged(); offDrive(); offDriveStatus(); offSerial(); offSerialStatus(); for (const t of retryTimers.values()) clearTimeout(t); consoles.destroy();
      throw e;
    }
    boundPort = server.address().port;
  } else boundPort = null;
  let uiWatch = null;
  if (dev && !uiDir && !staticRoot) {
    uiWatch = watchUi({ root: files.root, dirs: DEV_RELOAD_DIRS, only: DEV_RELOAD_ONLY, send: (type) => { if (type === 'reload') rev++; send(type, {}); }, log: (text) => log?.(text) });
  }
  const url = server ? `http://${host}:${boundPort}/` : null;

  return {
    host, port: boundPort, url,
    handler: server ? null : (req, res) => { requests.emit('request', req, res); handle(req, res); },
    flashing: () => flash.snapshot().filter((e) => e.running).length + fileTransfer.snapshot().filter((e) => e.running && e.op === 'fwupdate').length,
    get active() { return tracker.active; },
    idle: (opts) => tracker.idle(opts),
    close: () => new Promise((resolve) => {
      offChange(); offStatus(); offManaged(); offDrive(); offDriveStatus(); offSerial(); offSerialStatus(); for (const t of retryTimers.values()) clearTimeout(t);
      uiWatch?.close();
      flash.close();
      fileTransfer.close().catch(() => {});
      clearTimeout(idleTimer);
      projectWatch?.stop();
      consoles.destroy();
      catalogRoutes.close();
      for (const res of streams) res.end();
      streams.clear();
      if (!server) { resolve(); return; }
      server.close(() => resolve());
      server.closeAllConnections?.();
    }),
  };
}

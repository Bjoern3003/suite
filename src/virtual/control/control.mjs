import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { N_, iaText, format } from '../bridge/editor-core.mjs';
import { ControlError } from './control-error.mjs';
import { productsArchive } from '../plant/products-zip.mjs';
import { createEtsPackager, masterOfKnxprod } from './products-ets.mjs';
import { createMasterAdmin } from './master-admin.mjs';
import { modelLang, isSecureProduct, DEFAULT_TUNNELS } from '../plant/products.mjs';
import { reconstructView, displayNameOf } from '../plant/imported-products.mjs';
import { versionTextOf } from '../plant/application.mjs';
import { createSettings } from './settings.mjs';
import { createNetwork } from './network.mjs';
import { COUPLER_TYPES, DEVICE_TYPES, couplerVariantOf, stylesOfMask, couplerTypeChoices, couplerTypeName } from '../plant/area.mjs';
import { isIpDevice } from '../plant/ip-device.mjs';
import { productMedia, deviceFitsBus } from '../plant/medium.mjs';
import { isRfDevice } from '../plant/rf-device.mjs';
import { derivedSerial, parseIaText, lineOfAddress, hasSerial, keyOfEntry, serialText, wasWithoutSerial } from '../plant/serial.mjs';
import { createRings, RING_SIZE } from './ring.mjs';

const hex4 = (n) => n.toString(16).toUpperCase().padStart(4, '0');

export { ControlError };

export function createControl(plant, { ringSize = RING_SIZE, pollMs = 200, settings = createSettings(null), network = createNetwork({ plant, settings }), masterSource = null, onStartReleased = null, saveEnabled = false } = {}) {
  const ets = createEtsPackager({ masterSource });
  const masterAdmin = createMasterAdmin({ masterSource, ets });
  const rings = createRings({ size: ringSize });
  const listeners = new Set();
  const emit = (event) => { for (const fn of [...listeners]) { try { fn(event); } catch { } } };
  const typeNames = new Map([...DEVICE_TYPES, ...COUPLER_TYPES].map((t) => [hex4(t.mask), t.name]));

  const busIds = () => new Map(plant.buses().map((b) => [b.name, b.id]));
  const entryOf = (key) => [...plant.config.devices, ...plant.config.couplers].find((e) => keyOfEntry(e) === key);
  function downloadOf(key) {
    const p = key ? plant.products.get(key) : undefined;
    if (p?.source === 'imported') return { download: true, downloadReason: null, downloadFile: displayNameOf(p.fileName) };
    if (!p || p.source !== 'manifest') return { download: false, downloadReason: 'unknown', downloadFile: null };
    if (p.signed) return { download: false, downloadReason: 'signed', downloadFile: null };
    return { download: true, downloadReason: null, downloadFile: path.basename(p.file) };
  }
  function infoOf(d, ids = busIds()) {
    const entry = entryOf(d.key);
    const productKey = d.product && plant.products.get(d.product) ? d.product : null;
    const base = { ...d, type: typeNames.get(d.mask) ?? null, factory: d.ia === 0xffff, productKey, ...downloadOf(productKey) };
    if (d.kind === 'device') return { ...base, bus: ids.get(d.segment === 0 ? d.line : `${d.line}#${d.segment}`) ?? d.line };
    const dummy = plant.dummyOf(d.key);
    const c = plant.sim.couplers.find((x) => x.dev === dummy);
    const proxy = String(entry?.info?.couplerCapabilities ?? '').split(/\s+/).includes('SecurityProxy');
    const type = entry?.kind ? couplerTypeName({ kind: entry.kind, mask: parseInt(d.mask, 16), style: dummy?.profile?.coupler?.style ?? null, proxy }) : base.type;
    return { ...base, type, couplerKind: entry?.kind ?? null, lines: { primary: ids.get(c?.primary) ?? c?.primary ?? null, secondary: ids.get(c?.secondary) ?? c?.secondary ?? null }, bus: null };
  }
  const devices = () => { const ids = busIds(); return plant.devices().map((d) => infoOf(d, ids)); };
  const needDevice = (key) => {
    const d = plant.get(key);
    if (!d) throw new ControlError('notFound', N_('Kein Gerät mit der Seriennummer oder Kennung {serial} in der Anlage'), { serial: String(key) }, 404);
    return d.key;
  };

  function tables(key) {
    const sn = needDevice(key);
    return { key: sn, ...plant.tables(sn) };
  }

  function params(key, { lang = null } = {}) {
    const sn = needDevice(key);
    return { key: sn, ...plant.programmed(sn, { lang: lang || null }) };
  }

  const modelTexts = new Map();
  function productModel(key, { lang = null } = {}) {
    const p = plant.products.get(key);
    if (!p) throw new ControlError('notFound', N_('Das Produkt „{key}“ gibt es nicht'), { key: String(key) }, 404);
    lang = modelLang(lang);
    const id = `${key}|${lang || ''}`;
    if (!modelTexts.has(id)) {
      let model;
      try { model = p.model(lang || null); } catch (e) {
        if (e?.name === 'ProductError') throw new ControlError('notFound', e.text, e.params, 404);
        throw e;
      }
      const body = JSON.stringify({ key, appId: p.appId, lang: model.lang ?? null, model });
      modelTexts.set(id, { body, etag: `"${crypto.createHash('sha1').update(body).digest('hex')}"` });
    }
    return modelTexts.get(id);
  }

  const deviceModelTexts = new WeakMap();
  function deviceModel(key, { lang = null } = {}) {
    const sn = needDevice(key);
    lang = modelLang(lang);
    const r = plant.programmed(sn, { lang: lang || null });
    const p = r?.state === 'ok' ? plant.products.get(r.product) : null;
    if (!p) throw new ControlError('notFound', N_('Zu diesem Gerät gibt es kein Parametermodell'), {}, 404);
    if (!deviceModelTexts.has(r)) {
      let model;
      try { model = p.deviceModel(lang || null, r.values); } catch (e) {
        if (e?.name === 'ProductError') throw new ControlError('notFound', e.text, e.params, 404);
        throw e;
      }
      const body = JSON.stringify({ key: p.key, appId: p.appId, lang: model.lang ?? null, model });
      deviceModelTexts.set(r, { body, etag: `"${crypto.createHash('sha1').update(body).digest('hex')}"` });
    }
    return deviceModelTexts.get(r);
  }

  function placementOf({ product, mask } = {}) {
    const hasProduct = typeof product === 'string' && product !== '';
    const hasMask = (typeof mask === 'string' && mask !== '') || Number.isInteger(mask);
    if (!hasProduct && !hasMask) return null;
    const info = hasProduct ? plant.products.get(product) : null;
    if (hasProduct && !info) throw new ControlError('notFound', N_('Das Produkt „{key}“ gibt es nicht'), { key: product }, 404);
    const maskNum = hasMask ? (Number.isInteger(mask) ? mask : /^[0-9a-f]{1,4}$/i.test(mask) ? parseInt(mask, 16) : null) : info.mask;
    if (maskNum === null) throw new ControlError('badRequest', N_('„mask“ muss eine Maske aus bis zu vier Hexziffern sein (z. B. 07B0)'));
    return { info, mask: maskNum, key: product ?? null };
  }
  const mediaOf = (target) => { const p = placementOf(target); return p ? productMedia(p.info, p.mask) : null; };
  const lines = ({ stats = true, product, mask } = {}) => {
    const all = devices();
    const place = placementOf({ product, mask });
    return plant.buses().map(({ name: _name, ...b }) => ({
      ...b,
      ...(place ? (() => { const why = deviceFitsBus(place, b); return why ? { fits: false, reason: { code: why.code, text: why.text, params: why.params, msg: format(why.text, why.params) } } : { fits: true }; })() : {}),
      couplers: all.filter((d) => d.kind === 'coupler' && (d.lines.primary === b.id || d.lines.secondary === b.id)).map((d) => d.key),
      devices: all.filter((d) => d.kind === 'device' && d.bus === b.id).map((d) => d.key),
      ...(stats ? { telegrams: rings.stats([b.id]) } : {}),
    }));
  };

  function tunnels() {
    const sim = plant.sim;
    const ids = busIds();
    const transportOf = (e) => ({ transport: e.tcp?.listening || (e.dormant && e.offersTcp) ? 'udp+tcp' : 'udp', ...(e.tcp?.error ? { tcpError: e.tcp.error } : {}) });
    const make = (id, kind, e, extra) => {
      const channels = e.channels();
      const slots = e.slots().map((s) => {
        const ch = channels.find((c) => c.kind === 'tunnel' && c.ia === s.ia);
        return { ia: iaText(s.ia), free: s.free, channel: ch?.channel ?? null, remote: ch?.remote ?? null, layer: ch?.layer ?? null, transport: ch ? (ch.tcp ? 'tcp' : 'udp') : null };
      });
      return {
        id, kind, host: e.host, port: e.port, advertise: e.advertise, ia: iaText(e.ia), maxApdu: e.maxApdu, ...transportOf(e), ...extra,
        total: slots.length, used: slots.filter((s) => !s.free).length, free: slots.filter((s) => s.free).length, slots,
        mgmt: channels.filter((c) => c.kind === 'mgmt').map((c) => ({ channel: c.channel, remote: c.remote })),
      };
    };
    const out = [];
    if (sim.central !== false && typeof sim.channels === 'function') out.push(make('central', 'central', sim, { serial: null, line: ids.get(sim.tunnelLine) ?? sim.tunnelLine ?? null }));
    for (const r of sim.routers) {
      const serial = plant.devices().find((d) => plant.dummyOf(d.key) === r.dev)?.key ?? null;
      out.push(make(serial ?? `router${out.length}`, 'ipRouter', { host: r.host, port: r.port, advertise: r.advertise, ia: r.ia, maxApdu: r.sim.maxApdu, channels: r.sim.channels, slots: r.sim.slots, tcp: r.sim.tcp, dormant: r.sim.dormant, offersTcp: r.sim.offersTcp }, { serial, line: ids.get(r.secondary) ?? r.secondary }));
    }
    for (const r of sim.ipDevices ?? []) {
      const serial = plant.devices().find((d) => plant.dummyOf(d.key) === r.dev)?.key ?? null;
      out.push(make(serial ?? `ipDevice${out.length}`, 'ipDevice', { host: r.host, port: r.port, advertise: r.advertise, ia: r.ia, maxApdu: r.sim.maxApdu, channels: r.sim.channels, slots: r.sim.slots, tcp: r.sim.tcp, dormant: r.sim.dormant, offersTcp: r.sim.offersTcp }, { serial, line: ids.get('0.0') ?? '0.0' }));
    }
    for (const r of sim.rfInterfaces ?? []) out.push(make(r.iface.serial ?? r.id, 'rfInterface', { host: r.host, port: r.port, advertise: r.advertise, ia: r.ia, maxApdu: r.sim.maxApdu, channels: r.sim.channels, slots: r.sim.slots, tcp: r.sim.tcp, dormant: r.sim.dormant, offersTcp: r.sim.offersTcp }, { serial: r.iface.serial ?? null, line: ids.get(r.bus) ?? r.bus }));
    return out;
  }

  function knxipLog({ router = null, since = 0, limit = 1000 } = {}) {
    if (!Number.isInteger(since) || since < 0) throw new ControlError('badRequest', N_('„since“ muss eine ganze Zahl ab 0 sein'));
    if (limit !== undefined && limit !== null && (!Number.isInteger(limit) || limit < 1)) throw new ControlError('badRequest', N_('„limit“ muss eine ganze Zahl ab 1 sein'));
    const sim = plant.sim;
    const all = [];
    if (sim.central !== false && typeof sim.ipLogSince === 'function') all.push({ id: 'central', ia: iaText(sim.ia), port: sim.port, sim });
    for (const r of [...(sim.routers ?? []), ...(sim.ipDevices ?? [])]) all.push({ id: plant.devices().find((d) => plant.dummyOf(d.key) === r.dev)?.key ?? `router${all.length}`, ia: iaText(r.ia), port: r.port, sim: r.sim });
    for (const r of sim.rfInterfaces ?? []) all.push({ id: r.iface.serial ?? r.id, ia: iaText(r.ia), port: r.port, sim: r.sim });
    if (sim.coupling) all.push({ id: 'routing', ia: '0.0', port: sim.coupling.port, sim: sim.coupling });
    const want = router === null || router === '' ? all : all.filter((e) => e.id === router || e.ia === router || String(e.port) === String(router));
    if (router && !want.length) throw new ControlError('notFound', N_('Keine Schnittstelle „{router}“ in der Anlage'), { router: String(router) }, 404);
    return { interfaces: want.map((e) => ({ id: e.id, ia: e.ia, port: e.port, transport: e.sim.tcp?.listening ? 'udp+tcp' : 'udp', ...e.sim.ipLogSince(since, limit) })) };
  }

  const MEDIA_COUPLER = 0x2920;
  function variantOf(key, p) {
    const secureIp = p.secure && p.mask === 0x091a ? { core: 2, tunnelling: 2 } : null;
    const known = couplerVariantOf(key);
    if (known) return { ...known, ...secureIp };
    const styles = stylesOfMask(p.mask);
    return { style: styles.length && (p.secure || p.couplerCapabilities) ? 'new' : null, core: 1, tunnelling: 1, ...secureIp };
  }
  function products() {
    const reg = plant.products;
    const couplerMasks = new Set(COUPLER_TYPES.map((t) => t.mask));
    const err = reg.manifestError;
    return {
      manifest: { loaded: reg.keys().length > 0, error: err ? { text: err.text, params: err.params, msg: err.message } : null },
      products: [...reg.offered().map((p) => {
        const key = p.key;
        let catalog = null;
        let missing = null;
        try { catalog = p.catalog(); } catch (e) { missing = { text: e.text ?? null, params: e.params ?? null, msg: e.message }; }
        const dl = downloadOf(key);
        if (dl.download) { try { p.bytes(); } catch { dl.download = false; dl.downloadReason = 'missing'; dl.downloadFile = null; } }
        const coupler = couplerMasks.has(p.mask);
        const variant = coupler ? variantOf(key, p) : null;
        return {
          key, source: 'manifest', catalogId: null, appVersion: Number.isInteger(p.version) ? p.version : null, appVersionText: versionTextOf(p.version), reconstruct: reconstructView(p), ...dl, mask: hex4(p.mask), type: typeNames.get(hex4(p.mask)) ?? null, name: missing ? null : catalog?.name ?? typeNames.get(hex4(p.mask)) ?? null, missing, orderNumber: catalog?.orderNumber ?? p.orderNumber, kind: coupler ? 'coupler' : 'device', ipMedium: isIpDevice(p.mask), rfMedium: isRfDevice(p.mask), secure: !!p.secure, appId: p.appId, hardwareType: p.hardwareType, serial: p.serial, hasSerial: hasSerial(p.mask, null, { extObjects: p.extendedPropertyServices === true }), family: p.family,
          ...(coupler && p.mask === 0x091a ? { tunnels: { count: p.additionalAddresses ?? DEFAULT_TUNNELS, declared: p.additionalAddresses !== null } } : {}),
          ...(coupler ? { variant, couplerCapabilities: p.couplerCapabilities ?? null, mediaCoupler: p.mask === MEDIA_COUPLER, couplerTypeChoices: couplerTypeChoices(p.mask, variant.style) } : {}),
        };
      }), ...importedProducts()],
      files: importedFiles(), imported: { available: plant.imported.available, pending: plant.imported.pending(), imports: plant.imported.imports().map(({ name, phase, done, total }) => ({ name, phase, done, total })) },
      deviceTypes: DEVICE_TYPES.map((t) => ({ mask: hex4(t.mask), name: t.name, family: t.family, hasSerial: hasSerial(t.mask), ipMedium: isIpDevice(t.mask), rfMedium: isRfDevice(t.mask) })),
      couplerTypes: COUPLER_TYPES.map((t) => ({ mask: hex4(t.mask), name: t.name, kinds: t.kinds, hasSerial: hasSerial(t.mask), styles: stylesOfMask(t.mask), mediaCoupler: t.mask === MEDIA_COUPLER,
        names: Object.fromEntries(t.kinds.map((kind) => [kind, Object.fromEntries((stylesOfMask(t.mask).length ? stylesOfMask(t.mask) : ['']).map((st) => [st, couplerTypeName({ kind, mask: t.mask, style: st || null })]))])),
        couplerTypeChoices: Object.fromEntries((stylesOfMask(t.mask).length ? stylesOfMask(t.mask) : ['']).map((st) => [st, couplerTypeChoices(t.mask, st || null)])) })),
    };
  }

  function importedProducts() {
    const byKey = new Map(plant.imported.entries().map((e) => [e.key, e]));
    return plant.products.imported().map((p) => {
      const e = byKey.get(p.key);
      let present = true;
      try { fs.statSync(p.file); } catch { present = false; }
      const version = Number.isInteger(e?.appVersion) ? e.appVersion : null;
      return {
        key: p.key, source: 'imported', file: { name: displayNameOf(p.fileName), sha8: p.sha8 }, catalogId: p.productId, appName: e?.appName ?? null, appVersion: version, appVersionText: versionTextOf(version),
        hasAp2: p.hasAp2, reconstruct: reconstructView(p),
        download: present, downloadReason: present ? null : 'missing', downloadFile: present ? displayNameOf(p.fileName) : null,
        mask: hex4(p.mask), type: typeNames.get(hex4(p.mask)) ?? null, name: present ? e?.name || typeNames.get(hex4(p.mask)) || null : null,
        missing: present ? null : { text: N_('Die Datei „{file}“ wurde nicht gefunden'), params: { file: p.fileName }, msg: `Die Datei „${p.fileName}“ wurde nicht gefunden` },
        orderNumber: e?.orderNumber ?? null, kind: 'device', ipMedium: isIpDevice(p.mask), rfMedium: isRfDevice(p.mask), secure: !!p.secure, appId: p.appId, hardwareType: null, serial: null,
        hasSerial: hasSerial(p.mask, null, { extObjects: p.extendedPropertyServices === true }), family: p.family,
      };
    });
  }

  function importedFiles() {
    const users = new Map();
    for (const d of plant.devices()) { const p = d.product ? plant.products.get(d.product) : null; if (p?.source === 'imported') users.set(p.fileName, (users.get(p.fileName) ?? 0) + 1); }
    return plant.imported.files().map((f) => ({ name: f.name, sha8: f.sha8, sha1: f.sha1, size: f.size, keys: f.keys, skipped: f.skipped, inUse: users.get(f.fileName) ?? 0, ...(f.error ? { error: f.error } : {}) }));
  }

  async function importProduct(data, name) {
    if (!Buffer.isBuffer(data) && !(data instanceof Uint8Array)) throw new ControlError('badRequest', N_('Die Datei fehlt'));
    if (typeof name !== 'string' || !name.trim()) throw new ControlError('badRequest', N_('Der Dateiname fehlt'));
    const buffer = Buffer.isBuffer(data) ? data : Buffer.from(data.buffer, data.byteOffset, data.byteLength);
    const r = await plant.imported.importFile(buffer, name.trim());
    masterAdmin.adopt(masterOfKnxprod(buffer), { log: (m) => console.warn(m) });
    const keys = new Set(r.entries.map((e) => e.key));
    return { file: r.file, existing: r.existing, products: importedProducts().filter((p) => keys.has(p.key)) };
  }

  async function removeImported(sha8) {
    const id = String(sha8 ?? '').toLowerCase();
    const r = /^[0-9a-f]{8}$/.test(id) ? await plant.removeImportedFile(id) : { removed: null, users: [] };
    if (r.users.length) throw new ControlError('inUse', N_('Die Datei „{name}“ wird von Geräten der Anlage genutzt: {devices}'), { name: r.file.name, devices: r.users.map((u) => u.id).join(', ') }, 409, { devices: r.users });
    if (!r.removed) throw new ControlError('notFound', N_('Es gibt keine eingelesene Datei {sha8}'), { sha8: String(sha8) }, 404);
    return { removed: { name: r.removed.file.name, sha8: r.removed.file.sha8, keys: r.removed.keys } };
  }

  async function productFile(key, { raw = false } = {}) {
    const p = plant.products.get(key);
    if (p?.source === 'imported') {
      try { return { name: displayNameOf(p.fileName), data: p.bytes() }; } catch (e) {
        if (e?.name === 'ProductError') throw new ControlError('notFound', e.text, e.params, 404);
        throw e;
      }
    }
    if (!p || p.source !== 'manifest') throw new ControlError('notFound', N_('Das Produkt „{key}“ gibt es nicht'), { key: String(key) }, 404);
    if (p.signed) throw new ControlError('notFound', N_('Das Produkt „{key}“ liegt nur signiert vor und wird nicht angeboten'), { key: String(key) }, 404);
    let data;
    try { data = p.bytes(); } catch (e) {
      if (e?.name === 'ProductError') throw new ControlError('notFound', e.text, e.params, 404);
      throw e;
    }
    return { name: path.basename(p.file), data: raw ? data : Buffer.from(await ets.pack(data)) };
  }

  async function productsZip({ raw = false } = {}) {
    const masters = new Map();
    const a = await productsArchive(plant.products, raw ? {} : { transform: (bytes) => ets.pack(bytes, { masters }) });
    if (!a.count) throw new ControlError('notFound', N_('Es gibt keine unsignierten Produkte zum Herunterladen'), null, 404);
    return { name: a.name, data: a.data, type: 'application/zip' };
  }

  function suggestSerial({ line, ia, product, mask, style } = {}) {
    let addr = null;
    if (typeof ia === 'string' && ia.trim() !== '') { try { addr = parseIaText(ia); } catch { addr = null; } } else if (Number.isInteger(ia)) addr = ia;
    const lineName = typeof line === 'string' && line ? line : addr !== null ? lineOfAddress(addr) : null;
    if (lineName === null) return null;
    const used = new Set(plant.devices().map((d) => d.serial).filter(Boolean));
    const info = typeof product === 'string' && product ? plant.products.get(product) : undefined;
    const maskNum = Number.isInteger(mask) ? mask : typeof mask === 'string' && /^[0-9a-f]{1,4}$/i.test(mask) ? parseInt(mask, 16) : info?.mask ?? null;
    if (maskNum !== null && wasWithoutSerial(maskNum, style || null)) {
      const offered = plant.derivedFdsk(info?.serial) !== null ? String(info.serial).replace(/[^0-9a-f]/gi, '').toUpperCase() : null;
      if (offered && !used.has(offered)) return offered;
    }
    return derivedSerial({ ia: addr, line: lineName, used });
  }

  function suggestion({ line, ia, serial, product, mask, style } = {}) {
    const given = typeof serial === 'string' && serial.trim() !== '';
    const sn = given ? (plant.derivedFdsk(serial) !== null ? String(serial).replace(/[^0-9a-f]/gi, '').toUpperCase() : null) : suggestSerial({ line, ia, product, mask, style });
    return { serial: sn, serialText: sn ? serialText(sn) : null, fdsk: sn ? plant.derivedFdsk(sn) : null };
  }

  const lineIds = () => new Set(plant.buses().map((b) => b.id));
  function telegrams({ line = null, since = 0, limit, kind = 'all' } = {}) {
    const list = line === null || line === undefined ? null : [].concat(line);
    if (list) { const known = lineIds(); for (const l of list) if (!known.has(l)) throw new ControlError('notFound', N_('Unbekannte Linie {line}'), { line: String(l) }, 404); }
    if (kind !== 'all' && kind !== 'group') throw new ControlError('badRequest', N_('„kind“ muss „all“ oder „group“ sein'));
    if (!Number.isInteger(since) || since < 0) throw new ControlError('badRequest', N_('„since“ muss eine ganze Zahl ab 0 sein'));
    if (limit !== undefined && limit !== null && (!Number.isInteger(limit) || limit < 1)) throw new ControlError('badRequest', N_('„limit“ muss eine ganze Zahl ab 1 sein'));
    return rings.read({ lines: list, since, ...(limit !== undefined ? { limit } : {}), group: kind === 'group' });
  }

  function backboneInfo() {
    const i = plant.backboneInfo?.() ?? {};
    return { keySet: plant.backboneKeySet === true, source: i.source ?? null, keyring: i.keyring ?? 'none', protected: i.protected === true, secured: i.secured ?? 0, unused: i.unused === true, conflicts: plant.backboneConflicts?.() ?? [] };
  }

  function unlockKeyring(body) {
    const password = body && typeof body === 'object' && typeof body.password === 'string' ? body.password : '';
    if (!plant.keyringUnlock?.(password)) throw new ControlError('noKeyring', N_('Es ist kein Schlüsselbund angebunden'), null, 409);
    return backboneInfo();
  }
  function lockKeyring() {
    if (!plant.keyringLock?.()) throw new ControlError('noKeyring', N_('Es ist kein Schlüsselbund angebunden'), null, 409);
    return backboneInfo();
  }

  function coupling() {
    const sim = plant.sim;
    const routers = (plant.ipRouters?.() ?? []).map((r) => ({ key: r.key, id: r.id, ia: r.iaText }));
    const sendLimit = plant.sendLimit !== false;
    const backbone = backboneInfo();
    if (typeof sim.couplingInfo !== 'function') return { available: false, coupled: false, bridge: false, reason: null, env: null, error: null, interface: null, card: null, group: null, port: null, since: null, stats: null, blocked: null, usable: false, sendLimit, routers, backbone };
    const i = sim.couplingInfo();
    const address = i.interface ?? i.card ?? null;
    const known = address ? network.interfaces().find((c) => c.address === address) : null;
    return {
      available: true, coupled: i.coupled, bridge: i.bridge === true, reason: i.reason, env: i.env, error: i.error, interface: i.interface, card: address ? { name: known?.name ?? null, address } : null,
      group: i.group, port: i.port, since: i.since, stats: i.stats, blocked: i.reason === 'tests' ? i.env : null, usable: i.usable, sendLimit, routers, backbone,
    };
  }

  const sendLimit = () => ({ sendLimit: plant.sendLimit !== false });
  async function setSendLimit(body) {
    if (body === null || typeof body !== 'object' || Array.isArray(body) || typeof body.sendLimit !== 'boolean') throw new ControlError('badRequest', N_('„sendLimit“ muss true oder false sein'));
    const before = plant.sendLimit !== false;
    await plant.setSendLimit(body.sendLimit);
    if (typeof plant.sim.onCoupling !== 'function' && before !== body.sendLimit) emit({ type: 'coupling', coupling: coupling(), reason: 'sendLimit' });
    return sendLimit();
  }

  const lastDevice = new Map();
  const lastRevision = new Map();
  const lastTunnel = new Map();
  function poll() {
    const seen = new Set();
    for (const d of devices()) {
      seen.add(d.key);
      const json = JSON.stringify(d);
      const had = lastDevice.has(d.key);
      if (lastDevice.get(d.key) !== json) { lastDevice.set(d.key, json); if (had) emit({ type: 'device', key: d.key, device: d }); }
    }
    for (const s of [...lastDevice.keys()]) if (!seen.has(s)) lastDevice.delete(s);
    for (const d of plant.devices()) {
      const rev = plant.revision(d.key);
      const had = lastRevision.has(d.key);
      if (lastRevision.get(d.key) !== rev) { lastRevision.set(d.key, rev); if (had) emit({ type: 'tables', key: d.key }); }
    }
    for (const s of [...lastRevision.keys()]) if (!seen.has(s)) lastRevision.delete(s);
    for (const t of tunnels()) {
      const json = JSON.stringify(t);
      const had = lastTunnel.has(t.id);
      if (lastTunnel.get(t.id) !== json) { lastTunnel.set(t.id, json); if (had) emit({ type: 'tunnel', interface: t.id, tunnel: t }); }
    }
  }
  poll();

  const run = (serial, fn) => { const sn = needDevice(serial); const d = fn(sn); poll(); return infoOf(d); };
  const progButton = (serial) => run(serial, (sn) => plant.progButton(sn));
  const restart = (serial) => run(serial, (sn) => plant.restart(sn));
  const power = (serial, on) => {
    if (typeof on !== 'boolean') throw new ControlError('badRequest', N_('„on“ muss true oder false sein'));
    return run(serial, (sn) => plant.power(sn, on));
  };
  async function factoryReset(serial) {
    const d = await plant.factoryReset(needDevice(serial));
    poll();
    return infoOf(d);
  }
  async function unload(serial) {
    const d = await plant.unload(needDevice(serial));
    poll();
    return infoOf(d);
  }
  async function unloadAll(keys) {
    let list;
    if (keys === undefined || keys === null) list = plant.devices().map((d) => d.key);
    else if (Array.isArray(keys) && keys.every((k) => typeof k === 'string')) list = [...new Set(keys.map(needDevice))];
    else throw new ControlError('badRequest', N_('„keys“ muss eine Liste von Seriennummern oder Kennungen sein'));
    const out = [];
    for (const key of list) out.push(await plant.unload(key));
    poll();
    const ids = busIds();
    return out.map((d) => infoOf(d, ids));
  }
  async function addDevice(spec) {
    if (spec === null || typeof spec !== 'object' || Array.isArray(spec)) throw new ControlError('badRequest', N_('Das Gerät muss als Objekt angegeben werden'));
    const given = Object.fromEntries(Object.entries(spec).filter(([, v]) => v !== undefined));
    if (typeof given.product === 'string' && given.product.startsWith('imp-')) await plant.imported.prepare(given.product);
    return infoOf(await plant.addDevice(given));
  }
  async function changeIa(serial, ia) {
    const sn = needDevice(serial);
    if (typeof ia !== 'string' || ia.trim() === '') throw new ControlError('badRequest', N_('„ia“ muss die Physikalische Adresse als Text sein (z. B. 14.1.7)'));
    const d = await plant.changeIa(sn, ia);
    poll();
    return infoOf(d);
  }
  async function changeSerial(key, serial) {
    const sn = needDevice(key);
    if (typeof serial !== 'string' || serial.trim() === '') throw new ControlError('badRequest', N_('„serial“ muss die Seriennummer als Text sein (z. B. 00FAAF120001)'));
    const d = await plant.changeSerial(sn, serial);
    poll();
    return infoOf(d);
  }
  async function changeFdsk(key, fdsk) {
    const sn = needDevice(key);
    if (fdsk !== null && fdsk !== undefined && typeof fdsk !== 'string') throw new ControlError('badRequest', N_('„fdsk“ muss der FDSK als Text (32 Hexziffern) oder null sein'));
    const d = await plant.changeFdsk(sn, fdsk ?? null);
    poll();
    return infoOf(d);
  }
  async function changeMaxApdu(serial, body) {
    const sn = needDevice(serial);
    const given = {};
    for (const k of ['maxApdu']) {
      const v = body?.[k];
      if (v === undefined) continue;
      if (v !== null && !Number.isInteger(v)) throw new ControlError('badRequest', N_('„{field}“ muss eine ganze Zahl (15 bis 254) oder null sein'), { field: k });
      given[k] = v;
    }
    if (!Object.keys(given).length) throw new ControlError('badRequest', N_('„maxApdu“ muss angegeben werden'));
    const d = await plant.changeMaxApdu(sn, given);
    poll();
    return infoOf(d);
  }
  async function changeFaults(serial, body) {
    const sn = needDevice(serial);
    const v = body?.faults;
    if (v === undefined || (v !== null && (typeof v !== 'object' || Array.isArray(v)))) throw new ControlError('badRequest', N_('„faults“ muss ein Objekt (swallow, disconnectAfter, replyDelayMs) oder null sein'));
    const d = await plant.changeFaults(sn, v);
    poll();
    return infoOf(d);
  }
  async function move(serial, target) {
    const sn = needDevice(serial);
    if (target === null || typeof target !== 'object' || Array.isArray(target)) throw new ControlError('badRequest', N_('Das Ziel muss als Objekt angegeben werden (line, segment, ia)'));
    if (typeof target.line !== 'string' || target.line.trim() === '') throw new ControlError('badRequest', N_('„line“ muss die Ziellinie als Text sein (z. B. 14.2)'));
    if (target.segment !== undefined && target.segment !== null && !Number.isInteger(target.segment)) throw new ControlError('badRequest', N_('„segment“ muss eine ganze Zahl sein'));
    if (target.ia !== undefined && target.ia !== null && typeof target.ia !== 'string') throw new ControlError('badRequest', N_('„ia“ muss die Physikalische Adresse als Text sein (z. B. 14.1.7)'));
    const d = await plant.move(sn, { line: target.line, segment: target.segment ?? undefined, ia: target.ia ?? undefined });
    poll();
    return infoOf(d);
  }
  async function addCoupler(spec) {
    if (spec === null || typeof spec !== 'object' || Array.isArray(spec)) throw new ControlError('badRequest', N_('Der Koppler muss als Objekt angegeben werden'));
    if (typeof spec.product === 'string' && (spec.product.startsWith('imp-') || plant.products.get(spec.product)?.source === 'imported')) throw new ControlError('badRequest', N_('Koppler und Router werden nur als mitgelieferte Testprodukte nachgebildet, nicht aus eigenen knxprods ({product})'), { product: spec.product });
    const given = Object.fromEntries(Object.entries(spec).filter(([, v]) => v !== undefined && v !== null));
    const prod = typeof given.product === 'string' ? plant.products.get(given.product) : null;
    if ((given.kind === 'ipRouter' || given.mask === 0x091a || String(given.mask).toUpperCase() === '091A' || prod?.mask === 0x091a) && prod && isSecureProduct(prod)) {
      if (given.core === undefined) given.core = 2;
      if (given.tunnelling === undefined) given.tunnelling = 2;
    }
    if (prod && (given.kind === 'ipRouter' || prod.mask === 0x091a)) {
      const count = prod.additionalAddresses ?? DEFAULT_TUNNELS;
      if (typeof given.tunnels === 'number' && !Array.isArray(given.tunnels) && given.tunnels !== count) throw new ControlError('badRequest', N_('Die Zahl der Tunnel legt die knxprod des Produkts fest ({count}), nicht {value}'), { count, value: given.tunnels });
      if (given.tunnels === undefined) given.tunnels = count;
    }
    return infoOf(await plant.addCoupler(given));
  }
  async function removeDevice(serial) {
    const sn = needDevice(serial);
    await plant.removeDevice(sn);
    return { key: sn };
  }
  async function removeLine(id, { recursive = false } = {}) {
    if (typeof id !== 'string' || !lineIds().has(id)) throw new ControlError('notFound', N_('Unbekannte Linie {line}'), { line: String(id) }, 404);
    return plant.removeLine(id, { recursive: recursive === true });
  }

  const externPorts = () => ({ externPorts: plant.externPorts(), suggest: plant.suggestExternPort() });
  async function setExternPort(bus, spec) {
    if (spec === null || typeof spec !== 'object' || Array.isArray(spec)) throw new ControlError('badRequest', N_('Der Zugang muss als Objekt angegeben werden'));
    if (spec.active !== undefined && spec.active !== null && typeof spec.active !== 'boolean') throw new ControlError('badRequest', N_('„active“ muss true oder false sein'));
    return plant.setExternPort(bus, { port: spec.port, active: spec.active });
  }
  async function removeExternPort(bus) {
    if (typeof bus !== 'string' || !plant.externPorts().some((x) => x.bus === bus)) throw new ControlError('notFound', N_('Kein externer Zugang an {bus}'), { bus: String(bus) }, 404);
    await plant.removeExternPort(bus);
    return { bus };
  }

  const offTelegram = plant.onTelegram((t) => { const entry = { seq: 0, ...t }; rings.push(t.line, entry); emit({ type: 'telegram', ...entry }); });
  const offPlant = plant.onEvent((ev) => {
    if (ev.type === 'log') emit({ type: 'log', ...ev.entry });
    else if (ev.type === 'enabled') emit({ type: 'enabled', enabled: ev.enabled });
    else if (ev.type === 'externPort') emit({ type: 'externPort', bus: ev.bus });
    else if (ev.type === 'added') {
      const device = infoOf(plant.get(ev.key));
      lastDevice.set(ev.key, JSON.stringify(device));
      emit({ type: 'plant', action: 'added', key: ev.key, device });
    } else if (ev.type === 'serial') {
      lastDevice.delete(ev.from);
      lastRevision.delete(ev.from);
      const device = infoOf(plant.get(ev.key));
      lastDevice.set(ev.key, JSON.stringify(device));
      emit({ type: 'plant', action: 'rekeyed', from: ev.from, key: ev.key, device });
    } else if (ev.type === 'removed') { lastDevice.delete(ev.key); emit({ type: 'plant', action: 'removed', key: ev.key }); } else if (ev.type === 'lineRemoved') emit({ type: 'plant', action: 'lineRemoved', line: ev.line, removed: ev.removed }); else if (ev.type === 'products') { emit({ type: 'plant', action: 'products', change: ev.action, ...(ev.key ? { key: ev.key } : {}), ...(ev.file ? { file: ev.file } : {}), ...(ev.action === 'progress' ? { phase: ev.phase, done: ev.done, total: ev.total } : {}) }); poll(); } else poll();
  });
  const offCoupling = plant.sim.onCoupling?.((_info, reason) => emit({ type: 'coupling', coupling: coupling(), reason })) ?? (() => {});
  const offSettings = settings.onChange((values) => emit({ type: 'settings', settings: values }));
  const settingsInfo = () => ({ settings: settings.get(), persistent: settings.persistent, file: settings.file });
  async function updateSettings(patch) {
    const next = settings.validate(patch);
    const was = 'network' in next ? network.state().current : null;
    let net = { applied: false, disconnected: 0 };
    if ('network' in next) net = await network.use(next.network);
    try { settings.update(patch); } catch (e) {
      if ('network' in next) await network.restore(net.applied && was?.host ? was : {}).catch(() => {});
      throw e;
    }
    if ('network' in next && !net.overridden) onStartReleased?.({ interface: true });
    if ('routing' in next) {
      onStartReleased?.({ routing: true });
      if (typeof plant.sim?.setBridge === 'function') await plant.sim.setBridge(next.routing);
      return { ...settingsInfo(), network: net, coupling: coupling() };
    }
    return { ...settingsInfo(), network: net };
  }
  const enabledInfo = () => ({ enabled: plant.enabled !== false, persistent: saveEnabled && settings.persistent });
  async function setEnabled(body) {
    if (body === null || typeof body !== 'object' || Array.isArray(body) || typeof body.on !== 'boolean') throw new ControlError('badRequest', N_('„on“ muss true oder false sein'));
    if (saveEnabled) settings.setEnabled(body.on);
    onStartReleased?.({ enabled: body.on });
    await plant.setEnabled(body.on);
    poll();
    return { ...enabledInfo(), coupling: coupling() };
  }
  const timer = pollMs > 0 ? setInterval(poll, pollMs) : null;
  timer?.unref();

  function backboneWarnings() {
    return backboneInfo().conflicts.map((c) => ({
      id: c.id, key: c.key, path: '', code: 'backboneKeyMismatch',
      text: N_('Routet mit einem anderen Backbone Key als dem des IP-Backbones: dieser Teilnehmer erreicht den echten Bus nicht'), params: null, msg: '',
    }));
  }

  function snapshot() {
    const all = devices();
    return {
      version: 1, name: plant.name, area: plant.area, persistent: !!plant.stateFile, enabled: plant.enabled !== false, recovery: plant.recovery ?? null,
      coupling: coupling(), lines: lines({ stats: false }), couplers: all.filter((d) => d.kind === 'coupler'), devices: all.filter((d) => d.kind === 'device'), interfaces: tunnels(), externPorts: plant.externPorts(),
      telegrams: { last: rings.last, size: rings.size },
      warnings: [...(plant.warnings?.() ?? []), ...backboneWarnings()],
    };
  }

  return {
    snapshot, devices, tables, params, productModel, deviceModel, tunnels, knxipLog, lines, mediaOf, products, productFile, productsZip, importProduct, removeImported, masterList: masterAdmin.list, masterPut: masterAdmin.put, masterLoad: masterAdmin.load, masterRemove: masterAdmin.remove, masterRead: masterAdmin.read, suggestSerial, suggestion, telegrams, telegramSeq: () => rings.last, lineIds,
    progButton, restart, power, factoryReset, unload, unloadAll, changeIa, changeSerial, changeFdsk, changeMaxApdu, changeFaults, move, addDevice, addCoupler, removeDevice, removeLine, externPorts, setExternPort, removeExternPort,
    coupling, sendLimit, setSendLimit, backboneKey: backboneInfo, unlockKeyring, lockKeyring,
    enabled: enabledInfo, setEnabled, settings: settingsInfo, updateSettings, network: () => network.state(),
    onEvent: (fn) => { listeners.add(fn); return () => listeners.delete(fn); },
    poll,
    stop() { if (timer) clearInterval(timer); offTelegram(); offPlant(); offSettings(); offCoupling(); listeners.clear(); },
  };
}

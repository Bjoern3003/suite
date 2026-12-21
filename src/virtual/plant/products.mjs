import fs from 'node:fs';
import path from 'node:path';
import { N_, format, readKnxprod, knxprodProducts, localize, appLang, computeMemory, initialValues, parseProjectApp, instantiate, hardwareTypeOfModel } from '../bridge/editor-core.mjs';
import { FAMILIES } from '../device/profiles.mjs';
import { loadPropsOf, loadPropsOfTemplate, hardwareTypeOfLoadProps, hardwareTypeOfLoadPropsTemplate } from './load-props.mjs';

export class ProductError extends Error {
  constructor(text, params = null) {
    super(format(text, params));
    this.name = 'ProductError';
    this.text = text;
    this.params = params;
  }
}

export function isSecureProduct(info) {
  if (!info) return false;
  if (info.secure === true) return true;
  if (info.source === 'imported') return false;
  if (info.source !== 'file') return false;
  try { return (info.template?.() ?? info.model())?.secure === true; } catch { return false; }
}

export function familyOfMask(mask) {
  for (const [family, masks] of Object.entries(FAMILIES)) if (masks.includes(mask)) return family;
  return null;
}

export function orderInfoOf(orderNumber) {
  let s = String(orderNumber ?? '');
  if (s.length > 10 && s.includes('-')) s = s.slice(s.indexOf('-') + 1);
  return Array.from(s.slice(0, 10), (c) => c.charCodeAt(0) & 0xff);
}

export const hardwareTypeBytes = (hex) => Array.from({ length: 6 }, (_, i) => parseInt(String(hex).slice(i * 2, i * 2 + 2), 16));

const MEMORY_BASE = { 1: 0x1000, 2: 0x1400, 3: 0x1800, 4: 0x8000 };

export function memoryImage(model, { ia = 0xffff, values = null } = {}) {
  const family = familyOfMask(maskOfModel(model));
  const computed = computeMemory(model, values ? { ...initialValues(model), ...values } : initialValues(model));
  const objects = family === 'systemB';
  const place = (s) => (objects ? MEMORY_BASE[s.lsm] ?? null : s.address ?? null);
  let size = 0x100;
  for (const s of computed.segments) { const at = place(s); if (at !== null) size = Math.max(size, at + s.bytes.length); }
  const memory = new Uint8Array(size);
  for (const s of computed.segments) { const at = place(s); if (at !== null) memory.set(s.bytes, at); }
  if (objects) return { memory, tables: { address: Uint8Array.from([0, 0]), association: Uint8Array.from([0, 0]) } };
  const tables = { address: Uint8Array.from([1, ia >> 8, ia & 0xff]), association: Uint8Array.from([0]) };
  const at = (t) => { const seg = model.segments?.find((s) => s.id === t?.seg); return seg && seg.address !== null && seg.address !== undefined ? seg.address + (t.offset ?? 0) : null; };
  for (const key of ['address', 'association']) {
    const a = at(model.tables?.[key]);
    if (a !== null && a + tables[key].length <= memory.length) memory.set(tables[key], a);
  }
  return { memory, tables };
}

export function modelLang(lang) {
  const l = String(lang ?? '').toLowerCase();
  return /^en(?![a-z])/.test(l) ? 'en' : /^de(?![a-z])/.test(l) ? 'de' : null;
}

export function maskOfModel(model) {
  const m = /^MV-([0-9A-F]{4})$/i.exec(String(model?.mask ?? ''));
  return m ? parseInt(m[1], 16) : null;
}

export const DEFAULT_TUNNELS = 4;

function makeProduct({ key, source, file = null, signed = false, getBytes = null, mask, appId, noApplication = false, hasIndividualAddress = true, hardwareFlags = [], ipEnabled = false, ipEnabledOfFile = false, extendedPropertyServices = false, extOfFile = false, orderNumber = null, hardwareType = null, serial = null, rfCapabilities = null, secure = false, security = null, couplerCapabilities = null, additionalAddresses = null, mediumTypes = null, prepared = null, getModel, getCatalog = () => ({ name: null, orderNumber, hardware: null }) }) {
  const own = parseProjectApp(appId);
  const cached = new Map();
  const defaults = new Map();
  let catalogCached = null;
  const base = (wish = null) => {
    if (noApplication) throw new ProductError(N_('Das Produkt „{key}“ hat kein Applikationsprogramm'), { key });
    const lang = modelLang(wish); const k = lang || ''; if (!cached.has(k)) cached.set(k, getModel(lang)); return cached.get(k);
  };
  const template = (wish = null) => { const b = base(wish); return b?.template ? b : null; };
  const deviceModel = (wish = null, values = null) => {
    const b = base(wish);
    if (!b?.template) return b;
    if (values) return instantiate(b, values);
    const k = modelLang(wish) || '';
    if (!defaults.has(k)) defaults.set(k, instantiate(b, {}));
    return defaults.get(k);
  };
  const model = (wish = null) => deviceModel(wish);
  const catalog = () => (catalogCached ??= getCatalog());
  let hardwareTypeCached;
  let loadPropsCached = null;
  let hardwareCached = null;
  const hardwareCatalog = () => (hardwareCached ??= getCatalog());
  return {
    key, source, file, signed, superseded: false, bytes: getBytes ?? (() => { throw new ProductError(N_('Die Datei „{file}“ wurde nicht gefunden'), { file: String(file) }); }),
    mask, appId, noApplication, hasIndividualAddress, hardwareFlags,
    get ipEnabled() { if (!ipEnabledOfFile) return ipEnabled; try { return hardwareCatalog()?.ipEnabled === true; } catch { return false; } },
    get hasAp2() { try { const c = hardwareCatalog(); return typeof c?.hasAp2 === 'boolean' ? c.hasAp2 : null; } catch { return null; } },
    get extendedPropertyServices() {
      if (!extOfFile) return extendedPropertyServices;
      if (mask !== 0x0012) return false;
      try { return /^(1|true)$/i.test(String(base()?.options?.SupportsExtendedPropertyServices ?? '')); } catch { return false; }
    },
    number: own?.number ?? null, version: own?.version ?? null, manufacturer: own?.manufacturer ?? null,
    orderNumber, hardwareType, serial, family: familyOfMask(mask),
    appHardwareType: () => {
      if (hardwareType) return hardwareType;
      if (noApplication) return null;
      const pre = prepared?.();
      if (pre) return pre.hardwareType ?? null;
      if (hardwareTypeCached !== undefined) return hardwareTypeCached;
      try { return (hardwareTypeCached = hardwareTypeOfModel(deviceModel()) ?? (template() ? hardwareTypeOfLoadPropsTemplate(template()) : hardwareTypeOfLoadProps(base()))); } catch { return null; }
    },
    rfCapabilities,
    mediumTypes: typeof mediumTypes === 'string' && mediumTypes.trim() ? mediumTypes.trim().split(/\s+/) : null,
    additionalAddresses: Number.isInteger(additionalAddresses) && additionalAddresses >= 0 ? additionalAddresses : null,
    secure: !!secure, couplerCapabilities,
    security: security && typeof security === 'object' ? security : null,
    template, model, deviceModel, catalog, hardwareCatalog,
    loadProps: () => {
      const pre = prepared?.();
      if (pre) return structuredClone(pre.loadProps);
      try { if (!loadPropsCached) { const t = template(); loadPropsCached = t ? loadPropsOfTemplate(t) : loadPropsOf(base()); } return structuredClone(loadPropsCached); } catch { return []; }
    },
    image: ({ ia = 0xffff, values = null } = {}) => memoryImage(deviceModel(null, values), { ia, values }),
  };
}

export function productFromModel({ key, model, mask = maskOfModel(model), appId = model.id, orderNumber = null, hardwareType = null, serial = null, file = null, rfCapabilities = null }) {
  return makeProduct({ key, source: 'model', file, mask, appId, orderNumber, hardwareType, serial, rfCapabilities, getModel: () => model });
}

function defaultReadCatalog(buffer, { appId, orderNumber, productId = null }) {
  const list = knxprodProducts(buffer);
  const hit = productId ? list.find((p) => p.id === productId) : (orderNumber && list.find((p) => p.orderNumber === orderNumber)) || list.find((p) => p.appIds.includes(appId)) || list[0];
  return hit ? { name: hit.text, orderNumber: hit.orderNumber, hardware: hit.hardware, hardwareId: hit.hardwareId, hardwareVersion: hit.hardwareVersion, hardwareSerial: hit.hardwareSerial, ipEnabled: hit.ipEnabled === true, hasAp2: hit.hasAp2 === true, appIds: hit.appIds } : null;
}

function defaultReadModel(buffer, { appId, lang = null }) {
  const apps = readKnxprod(buffer, appId ? { appId } : {});
  const raw = apps.find((a) => a.id === appId) ?? apps[0];
  return localize(raw, appLang(raw, lang || 'de-DE'));
}

function readError(file, e) {
  return e?.code === 'ENOENT' ? new ProductError(N_('Die Datei „{file}“ wurde nicht gefunden'), { file }) : new ProductError(N_('Die Datei „{file}“ lässt sich nicht lesen: {reason}'), { file, reason: e?.message ?? String(e) });
}

export function readManifest(file, readFile = fs.readFileSync) {
  let list;
  try { list = JSON.parse(String(readFile(file))); } catch (e) { throw e instanceof SyntaxError ? new ProductError(N_('Das Manifest „{file}“ ist kein gültiges JSON: {reason}'), { file, reason: e.message }) : readError(file, e); }
  if (!Array.isArray(list)) throw new ProductError(N_('Das Manifest „{file}“ muss eine Liste von Produkten sein'), { file });
  return list;
}

export function createProducts({ manifest = null, baseDir = process.cwd(), readFile = fs.readFileSync, readModel = defaultReadModel, readCatalog = defaultReadCatalog, imported: importedSeed = [] } = {}) {
  const resolve = (p) => path.resolve(baseDir, p);
  const byKey = new Map();
  const byFile = new Map();
  const importedByKey = new Map();
  let manifestError = null;
  const read = (file) => {
    try { return readFile(file); } catch (e) { throw readError(file, e); }
  };
  const modelOf = (file, appId, expectMask) => (lang = null) => {
    let m;
    try { m = readModel(read(file), { appId, ...(lang ? { lang } : {}) }); } catch (e) { if (e instanceof ProductError) throw e; throw new ProductError(N_('Die Produktdatei „{file}“ ist keine lesbare knxprod: {reason}'), { file, reason: e.message }); }
    if (expectMask !== null && maskOfModel(m) !== expectMask) throw new ProductError(N_('Die Maske der Produktdatei „{file}“ ({found}) passt nicht zum Manifest ({mask})'), { file, found: String(m.mask), mask: expectMask.toString(16).toUpperCase().padStart(4, '0') });
    return m;
  };

  const catalogOf = (file, appId, orderNumber, productId = null) => () => {
    const buffer = read(file);
    let c;
    try { c = readCatalog(buffer, { appId, orderNumber, ...(productId ? { productId } : {}) }); } catch (e) { throw new ProductError(N_('Die Produktdatei „{file}“ ist keine lesbare knxprod: {reason}'), { file, reason: e.message }); }
    if (!c) throw new ProductError(N_('Die Produktdatei „{file}“ enthält kein Produkt'), { file });
    return c;
  };

  if (manifest) {
    const manifestFile = resolve(manifest);
    try {
      const dir = path.dirname(manifestFile);
      for (const e of readManifest(manifestFile, readFile)) {
        const mask = parseInt(String(e.mask ?? ''), 16);
        const noApplication = e?.noApplication === true;
        if (!e || typeof e.key !== 'string' || !e.file || !Number.isInteger(mask) || (!noApplication && typeof e.appId !== 'string')) continue;
        const file = path.resolve(dir, e.file);
        byKey.set(e.key, makeProduct({
          key: e.key, source: 'manifest', file, signed: Boolean(e.sign || e.check), getBytes: () => read(file), mask, appId: noApplication ? null : e.appId, noApplication, hasIndividualAddress: e.hasIndividualAddress !== false, hardwareFlags: Array.isArray(e.hardwareFlags) ? e.hardwareFlags.filter((f) => typeof f === 'string') : [], ipEnabled: e.isIPEnabled === true, extendedPropertyServices: e.extendedPropertyServices === true, orderNumber: e.orderNumber ?? null, hardwareType: e.hardwareType ?? null, serial: e.serialNumber ?? null,
          rfCapabilities: e.rfCapabilities && typeof e.rfCapabilities === 'object' ? { rx: e.rfCapabilities.rx ?? null, tx: e.rfCapabilities.tx ?? null } : e.runtimeUnidirectional === true ? { rx: null, tx: 'Ready' } : null,
          secure: e.secure === true, security: e.security ?? null, couplerCapabilities: typeof e.couplerCapabilities === 'string' ? e.couplerCapabilities : null, additionalAddresses: Number.isInteger(e.additionalAddresses) ? e.additionalAddresses : null, mediumTypes: typeof e.medium === 'string' ? e.medium : null,
          getModel: noApplication ? null : modelOf(file, e.appId, mask), getCatalog: catalogOf(file, noApplication ? null : e.appId, e.orderNumber ?? null),
        }));
      }
    } catch (e) { if (e instanceof ProductError) manifestError = e; else throw e; }
    const newest = new Map();
    for (const p of byKey.values()) { if (p.number === null || p.version === null) continue; const id = `${p.manufacturer}|${p.number}`; if (!(newest.get(id) >= p.version)) newest.set(id, p.version); }
    for (const p of byKey.values()) if (p.number !== null && p.version !== null && p.version < newest.get(`${p.manufacturer}|${p.number}`)) p.superseded = true;
  }

  function makeImported(e) {
    const abs = path.resolve(e.file);
    const mask = parseInt(String(e.mask ?? ''), 16);
    const p = makeProduct({
      key: e.key, source: 'imported', file: abs, getBytes: () => read(abs), mask: Number.isInteger(mask) ? mask : null, appId: e.appId, ipEnabledOfFile: true, extOfFile: true, orderNumber: e.orderNumber || null, secure: e.secure === true, mediumTypes: typeof e.mediumTypes === 'string' ? e.mediumTypes : null,
      rfCapabilities: e.rfCapabilities && typeof e.rfCapabilities === 'object' ? { rx: e.rfCapabilities.rx ?? null, tx: e.rfCapabilities.tx ?? null } : null,
      prepared: () => e.prepared ?? null,
      getModel: (lang) => modelOf(abs, e.appId, null)(lang), getCatalog: catalogOf(abs, e.appId, null, e.productId),
    });
    Object.defineProperties(p, {
      productId: { value: e.productId, enumerable: true },
      sha8: { value: e.sha8, enumerable: true },
      fileName: { value: path.basename(abs), enumerable: true },
      hasAp2: { get: () => (typeof e.hasAp2 === 'boolean' ? e.hasAp2 : null), enumerable: true },
      reconstruct: { get: () => e.reconstruct ?? null, enumerable: true },
    });
    return p;
  }
  const addImported = (list) => {
    for (const e of list ?? []) {
      importedByKey.set(e.key, makeImported(e));
      for (const k of [...byFile.keys()]) if (k.startsWith(`${path.resolve(e.file)}|`) || k === path.resolve(e.file)) byFile.delete(k);
    }
  };
  addImported(importedSeed);
  const importedOf = (file, appId, productId) => {
    const parts = String(file ?? '').split(/[\\/]+/).filter(Boolean);
    if (parts.length < 2) return undefined;
    const [folder, name] = parts.slice(-2);
    const same = (a, b) => (process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b);
    return [...importedByKey.values()].find((p) => same(path.basename(p.file), name) && same(path.basename(path.dirname(p.file)), folder) && (!appId || p.appId === appId) && (!productId || p.productId === productId));
  };

  return {
    manifestError,
    keys: () => [...byKey.keys()],
    list: () => [...byKey.values()],
    offered: () => [...byKey.values()].filter((p) => !p.superseded),
    get: (key) => byKey.get(key) ?? importedByKey.get(key),
    all: () => [...byKey.values(), ...importedByKey.values()],
    imported: () => [...importedByKey.values()],
    addImported,
    removeImported(fileName) {
      const name = path.basename(String(fileName));
      for (const [k, p] of [...importedByKey]) {
        if (path.basename(p.file) !== name) continue;
        importedByKey.delete(k);
        for (const slot of [...byFile.keys()]) if (slot === p.file || slot.startsWith(`${p.file}|`)) byFile.delete(slot);
      }
    },
    importRef(key) {
      const p = importedByKey.get(key);
      return p ? { file: `${path.basename(path.dirname(p.file))}/${path.basename(p.file)}`, appId: p.appId, productId: p.productId } : null;
    },
    fromFile(file, { appId = null, productId = null } = {}) {
      const known = importedOf(file, appId, productId);
      if (known) return known;
      const abs = resolve(file);
      const slot = appId || productId ? `${abs}|${appId ?? ''}|${productId ?? ''}` : abs;
      if (byFile.has(slot)) return byFile.get(slot);
      const model = modelOf(abs, appId, null)();
      if (appId && model.id !== appId) throw new ProductError(N_('Die Applikation „{appId}“ steht nicht in der Produktdatei „{file}“'), { appId, file });
      const mask = maskOfModel(model);
      if (mask === null) throw new ProductError(N_('Die Produktdatei „{file}“ hat keine Maskenversion'), { file });
      const p = makeProduct({ key: path.basename(abs), source: 'file', file: abs, mask, appId: model.id, ipEnabledOfFile: true, extOfFile: true, getModel: (lang) => (lang ? modelOf(abs, model.id, null)(lang) : model), getCatalog: catalogOf(abs, model.id, null, productId) });
      byFile.set(slot, p);
      return p;
    },
  };
}

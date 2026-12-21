import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { decodeText } from '../../../../shared/core/knxproj-container.js';
import { effectiveCharset } from '../../../../shared/core/charset.js';
import { isoTime, mapKnxprojStructure } from '../../../../shared/core/knxproj-import.js';
import { deviceOrigin, KnxprojError, ReadMemo, readKnxprojXml } from '../../../../shared/core/knxproj-read.js';
import { flatString } from '../../../../shared/core/detach.js';
import { createInstanceCache } from '../../../../shared/core/instances.js';
import { deviceModelOf } from '../../../../shared/core/knxproj-device-model.js';
import { importDeviceLinks, importDeviceValues, relinkDevice, ValuesVerifyError } from '../../../../shared/core/knxproj-values.js';
import { corruptXmlError, emptyXmlError, hasXmlRoot, StoreError } from './base.js';
import { StepStore } from './derive-steps.js';
import { deferWrite, discardDeferred, flushDeferred, flushDeferredAsync, peekDeferred } from './deferred.js';
import { PLAIN, rawMissingError, rawPath, readBytes, writeAtomicNoSync } from './io.js';

export const READER_VERSION = 13;
export const DERIVE_CODE_VERSION = 8;

export const KO_TREE_VERSION = 2;

export const DERIVE_MODES = ['incremental', 'full', 'verify'];
let deriveMode = DERIVE_MODES.includes(process.env.OPENKNX_DERIVE_MODE) ? process.env.OPENKNX_DERIVE_MODE : 'incremental';
export const getDeriveMode = () => deriveMode;
export function setDeriveMode(mode) {
  if (!DERIVE_MODES.includes(mode)) throw new Error(`Unbekannter Modus der Ableitung: ${mode}`);
  const old = deriveMode;
  deriveMode = mode;
  return old;
}
export class DeriveVerifyError extends Error {
  constructor(message) { super(message); this.name = 'DeriveVerifyError'; }
}
export function assertSameDerived(a, b, what) {
  try {
    assert.deepStrictEqual(a, b);
    if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error('Reihenfolge der Schlüssel weicht ab');
  } catch (e) { throw new DeriveVerifyError(`${what}
${String(e.message).slice(0, 1500)}`); }
}
export const deriveStats = { models: 0, modelsIncremental: 0, structures: 0, verified: 0, deviceMaps: 0, deviceReused: 0, deviceComputed: 0, deviceRelinked: 0, deviceMerged: 0, hits: {}, misses: {} };
export function resetDeriveStats() {
  Object.assign(deriveStats, { models: 0, modelsIncremental: 0, structures: 0, verified: 0, deviceMaps: 0, deviceReused: 0, deviceComputed: 0, deviceRelinked: 0, deviceMerged: 0, hits: {}, misses: {} });
}

const sha = (...parts) => {
  const h = crypto.createHash('sha256');
  for (const p of parts) h.update(String(p)).update('\0');
  return h.digest('hex');
};

export function stableId(kind, etsId, versuch = 0) {
  return crypto.createHash('sha256').update(`${kind}\0${etsId}\0${versuch}`).digest().subarray(0, 8).toString('base64url');
}

function stableNewId(ets = null) {
  let n = 0;
  return (kind, etsId, versuch = 0) => (etsId === undefined || etsId === null ? stableId(kind, `#${n++}`, versuch) : stableId(kind, ets ? ets(String(etsId)) : etsId, versuch));
}

const MAX_INSTALLATIONS = 32;
export function readXmlFiles(box, bytesOut = null) {
  const text = (name) => {
    try {
      const bytes = readBytes(box, rawPath(box, `project/${name}`));
      const t = decodeText(bytes);
      if (!hasXmlRoot(t)) throw emptyXmlError();
      bytesOut?.set(name, bytes);
      return t;
    } catch (e) {
      if (e?.code === 'ENOENT') return null;
      throw e;
    }
  };
  const installations = [];
  for (let i = 0; i < MAX_INSTALLATIONS; i++) {
    const t = text(`${i}.xml`);
    if (t !== null) installations.push({ file: `${i}.xml`, text: t });
  }
  if (!installations.length) return null;
  const projectXml = text('project.xml');
  if (projectXml === null) throw rawMissingError(box);
  return { projectXml, installations };
}

const hashed = new WeakMap();
const hashFiles = (files) => {
  let h = hashed.get(files);
  if (h === undefined) { h = sha(files.projectXml ?? '', ...files.installations.flatMap((f) => [f.file, f.text])); hashed.set(files, h); }
  return h;
};
const xmlKeyOf = (files) => files.docKey ?? hashFiles(files);
const persistKey = (key, files) => (files?.docKey && key.xml !== undefined ? { ...key, xml: hashFiles(files) } : key);
const xmlPartOf = ({ xml, reader, pids }) => ({ xml, reader, pids });
const hashPids = (catalog) => sha(...[...(catalog?.pids ?? [])].sort());

export function projectIdOfFiles(files) {
  const text = files?.projectXml ?? files?.installations?.[0]?.text ?? '';
  return /<Project\s[^>]*\bId="(P-[0-9A-Fa-f]{4})"/.exec(text)?.[1] ?? null;
}
const modifiedOf = new WeakMap();
export function deviceModifiedOf(files) {
  let m = modifiedOf.get(files);
  if (m) return m;
  m = new Map();
  const text = files?.installations?.[0]?.text ?? '';
  for (const tag of text.matchAll(/<DeviceInstance\b[^>]*>/g)) {
    const id = /\bId="([^"]*)"/.exec(tag[0])?.[1];
    const at = isoTime(/\bLastModified="([^"]*)"/.exec(tag[0])?.[1]);
    if (id && at) m.set(flatString(id), at);
  }
  modifiedOf.set(files, m);
  return m;
}

const DEVICE_MAX = 256;
const memory = new Map();
function memOf(box) {
  const dir = box?.dir ?? '';
  let m = memory.get(dir);
  if (m && m.cipher !== (box?.cipher ?? null)) { memory.delete(dir); m = undefined; }
  if (!m) { m = { cipher: box?.cipher ?? null, struct: null, links: null, model: null, inc: null, devices: new Map(), byOrigin: new Map(), steps: new StepStore() }; memory.set(dir, m); while (memory.size > 16) memory.delete(memory.keys().next().value); }
  return m;
}
export function dropDerived(dir, { own = false } = {}) {
  const m = memory.get(dir ?? '');
  if (m && own) { m.struct = null; m.links = null; m.model = null; m.devices.clear(); } else memory.delete(dir ?? '');
  discardDeferred(dir ?? '', 'cache');
}

export function releaseDerived({ keepDirs = new Set() } = {}) {
  let n = 0;
  for (const [dir, m] of memory) {
    if (keepDirs.has(dir)) continue;
    if (m.struct || m.links || m.model || m.inc || m.devices.size || m.byOrigin.size) n++;
    m.struct = null; m.links = null; m.model = null; m.inc = null; m.devices = new Map(); m.byOrigin = new Map();
  }
  return n;
}

export function dropSteps(dir) {
  const m = memory.get(dir ?? '');
  if (m) m.steps = new StepStore();
}

const memoryHooks = new Set();
export function onDropMemory(fn) { memoryHooks.add(fn); return () => memoryHooks.delete(fn); }
export function dropMemory(prj, reason) {
  for (const fn of memoryHooks) { try { fn(prj, reason); } catch { } }
}

const renewHooks = new Set();
export function onCachesRenewed(fn) { renewHooks.add(fn); return () => renewHooks.delete(fn); }
export function cachesRenewed(prj) { for (const fn of renewHooks) { try { fn(prj); } catch { } } }

function treesOf(files) {
  if (typeof files.tree !== 'function') return files;
  return {
    projectXml: files.tree('project.xml') ?? files.projectXml,
    installations: files.installations.map((f) => ({ file: f.file, text: files.tree(f.file) ?? f.text })),
  };
}

const incOf = (mem) => (mem.inc ??= { read: new ReadMemo(), map: {}, norm: {} });
const canIncrement = (files) => deriveMode !== 'full' && typeof files.tree === 'function';
const docIdOf = (files) => (typeof files?.docKey === 'string' ? files.docKey.split(':')[0] : null);
const isWarm = (mem, files) => !!mem.inc && mem.inc.read.old.size > 0 && mem.inc.docId !== undefined && mem.inc.docId === docIdOf(files) && mem.inc.firstKey !== files.docKey;

const MODEL_MS = 30000;
const INC_MS = 5 * 60_000;
function parsedModel(files, xmlKey, box = PLAIN) {
  const mem = memOf(box);
  if (mem.model?.key === xmlKey) return mem.model.model;
  const inc = canIncrement(files) ? incOf(mem) : null;
  let model;
  try { model = readKnxprojXml(treesOf(files), inc ? { memo: inc.read } : undefined); } catch (e) {
    inc?.read.abort();
    if (e instanceof KnxprojError) throw new StoreError(400, e.text, { code: 'format' }, e.params);
    throw corruptXmlError(e);
  }
  deriveStats.models++;
  if (inc) {
    deriveStats.modelsIncremental++;
    for (const [name, n] of Object.entries(inc.read.hits)) deriveStats.hits[name] = (deriveStats.hits[name] ?? 0) + n;
    for (const [name, n] of Object.entries(inc.read.misses)) deriveStats.misses[name] = (deriveStats.misses[name] ?? 0) + n;
    inc.read.hits = {};
    inc.read.misses = {};
    inc.read.commit();
    inc.used = Date.now();
    const docId = docIdOf(files) ?? undefined;
    if (inc.docId !== docId) inc.firstKey = files.docKey;
    inc.docId = docId;
  }
  let full = null;
  if (inc && deriveMode === 'verify') {
    full = readKnxprojXml(treesOf(files));
    assertSameDerived(model, full, 'Inkrementell gelesenes Modell weicht vom vollen ab:');
    deriveStats.verified++;
  }
  mem.model = { key: xmlKey, model, full, at: Date.now() };
  armModelTimer();
  return model;
}
let modelTimer = null;
function armModelTimer() {
  if (modelTimer) return;
  modelTimer = setTimeout(() => {
    modelTimer = null;
    sweepDerived(Date.now());
    if ([...memory.values()].some((m) => m.inc || m.model)) armModelTimer();
  }, MODEL_MS);
  modelTimer.unref?.();
}
export function sweepDerived(t = Date.now()) {
  for (const m of memory.values()) {
    if (m.model && t - (m.model.at ?? 0) >= MODEL_MS) m.model = null;
    if (m.inc && t - (m.inc.used ?? 0) >= INC_MS) m.inc = null;
    if (!m.inc && m.byOrigin.size) m.byOrigin = new Map();
  }
}

const sameKey = (a, b) => !!a && !!b && Object.keys(b).every((k) => a[k] === b[k]) && Object.keys(a).length === Object.keys(b).length;
function readCache(box, file, key, files = null, fits = sameKey) {
  if (!box?.dir) return null;
  const waiting = peekDeferred(file);
  if (waiting) return fits(waiting.key, key) ? waiting.value : null;
  let buf;
  try { buf = readBytes(box, file); } catch { return null; }
  try {
    const j = JSON.parse(buf.toString('utf8'));
    return fits(j?.key, persistKey(key, files)) ? j.value : null;
  } catch { return null; }
}
function writeCache(box, file, key, value, extra = {}, files = null) {
  if (!box?.dir) return;
  const lazy = !!files?.docKey && key.xml !== undefined;
  const ref = lazy ? new WeakRef(files) : null;
  const strong = lazy ? null : files;
  deferWrite(file, box.dir, 'cache', () => {
    const f = lazy ? ref.deref() : strong;
    if (lazy && !f) return;
    fs.mkdirSync(path.dirname(file), { recursive: true });
    writeAtomicNoSync(file, JSON.stringify({ key: persistKey(key, f), value, ...extra }), box, 0o600);
  }, { key, value });
}
export function readDerivedFile(box, name, key) {
  return box?.dir ? readCache(box, cacheFile(box, name), key) : null;
}
export function writeDerivedFile(box, name, key, value) {
  if (!box?.dir) return;
  const file = cacheFile(box, name);
  deferWrite(file, box.dir, 'facts', () => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    writeAtomicNoSync(file, JSON.stringify({ key, value }), box, 0o600);
  }, { key, value });
}
export const flushDerived = (dir) => flushDeferred(dir);
export const flushDerivedAsync = (dir, opts) => flushDeferredAsync(dir, opts);
const cacheFile = (box, name) => path.join(box.dir, 'cache', name);

export function mapStable(model, deviceApp, { memo = null, deviceAppSig = null, ets = null } = {}) {
  const created = isoTime(model.project?.info?.projectStart) ?? '1970-01-01T00:00:00.000Z';
  const s = mapKnxprojStructure(model, { newId: stableNewId(ets), now: () => created, deviceApp: (D) => deviceApp?.(D) ?? {}, memo, deviceAppSig });
  return { ...s, lastModified: isoTime(model.project?.info?.lastModified) };
}

export function deriveStructure({ files, catalog, box = PLAIN, readerVersion = READER_VERSION, shared = false, gemerkt = false } = {}) {
  if (!files) throw new StoreError(409, 'Das Projekt enthält keine Projekt-XML.');
  const xmlKey = xmlKeyOf(files);
  const map = () => catalog?.stamp?.() ?? null;
  catalog?.fresh?.();
  const fits = (stored, wanted) => !!stored && sameKey({ ...stored, map: null }, wanted) && (catalog?.holds ? catalog.holds(stored.map) : !stored.map);
  let key = { xml: xmlKey, reader: readerVersion, pids: hashPids(catalog), map: null };
  const mem = memOf(box);
  if (mem.struct && fits(mem.struct.key, key)) return shared ? mem.struct.value : structuredClone(mem.struct.value);
  const file = box.dir ? cacheFile(box, 'structure.json') : null;
  const cached = file && !isWarm(mem, files) ? readCache(box, file, key, files, fits) : null;
  if (cached) {
    key = { ...key, map: map() };
    const value = { ...cached, gaIds: new Map(cached.gaIds), key };
    mem.struct = { key, value };
    return shared ? value : structuredClone(value);
  }
  if (gemerkt) return null;
  const model = parsedModel(files, xmlKey, box);
  const inc = canIncrement(files) ? incOf(mem) : null;
  const sig = inc ? catalogSig(catalog) : null;
  const s = mapStable(model, (D) => catalog?.deviceApp?.(D), inc && sig !== null ? { memo: inc.map, deviceAppSig: sig } : {});
  deriveStats.structures++;
  const report = { warnings: [...s.report.warnings], notMapped: [...s.report.notMapped], infos: [...s.report.infos] };
  for (const r of model.report) if (r.code !== 'spaceType') (r.code === 'unknownElement' ? report.notMapped : report.warnings).push(r);
  if (inc && sig !== null) { deriveStats.deviceMaps += inc.map.mapped ?? 0; inc.map.mapped = 0; }
  const value = normalizeStructure(s, report, inc && sig !== null ? inc : null);
  if (inc && deriveMode === 'verify') {
    const fullModel = mem.model?.full ?? readKnxprojXml(treesOf(files));
    const fs2 = mapStable(fullModel, (D) => catalog?.deviceApp?.(D));
    const fr = { warnings: [...fs2.report.warnings], notMapped: [...fs2.report.notMapped], infos: [...fs2.report.infos] };
    for (const r of fullModel.report) if (r.code !== 'spaceType') (r.code === 'unknownElement' ? fr.notMapped : fr.warnings).push(r);
    assertSameDerived(value, normalizeStructure(fs2, fr, null), 'Inkrementell abgeleitete Struktur weicht von der vollen ab:');
    deriveStats.verified++;
  }
  key = { ...key, map: map() };
  if (file) writeCache(box, file, key, value, {}, files);
  const result = { ...value, gaIds: new Map(value.gaIds), key };
  mem.struct = { key, value: result };
  return shared ? result : structuredClone(result);
}

export function primeStructure({ files, structure, box, map } = {}) {
  if (!box?.dir) return;
  const { key, ...value } = structure;
  writeCache(box, cacheFile(box, 'structure.json'), { ...key, map }, { ...value, gaIds: [...structure.gaIds] }, {}, files);
}

const catalogSig = (catalog) => (typeof catalog?.sig === 'string' ? catalog.sig : null);

function normalizeStructure(s, report, inc) {
  if (!inc) return JSON.parse(JSON.stringify({ ...s, devices: s.devices.map((x) => x.device), gaIds: [...s.gaIds], report }));
  const norm = inc.norm;
  const copy = (v) => JSON.parse(JSON.stringify(v));
  const out = {};
  for (const [k, v] of Object.entries({ ...s, report })) {
    if (k === 'devices') out.devices = v.map((x) => x.device);
    else if (k === 'gaIds') {
      if (norm.gaIds?.src !== v) norm.gaIds = { src: v, value: [...v] };
      out.gaIds = norm.gaIds.value;
    } else if (k === 'groupAddresses') {
      const n = norm.ga;
      if (!n || n.mains !== v.mains || n.ranges !== v.ranges || n.style !== v.style) norm.ga = { mains: v.mains, ranges: v.ranges, style: v.style, value: copy(v) };
      out.groupAddresses = norm.ga.value;
    } else if (v !== undefined) out[k] = copy(v);
  }
  return out;
}

const deviceModelCache = createInstanceCache({ max: 32 });
export const writerInstanceCache = deviceModelCache;
export const deviceModelFor = (template, D) => deviceModelOf(template, D, deviceModelCache);
export const instanceModelFor = (template, values) => (template?.template ? deviceModelCache.get(template, values ?? {}) : template);
const modelForDevice = (m, D) => (m?.template ? deviceModelFor(m, D) : m);
class NoModel extends Error {}
export class ModelDeferred extends Error {
  constructor() { super('Modell wird hier nicht geladen'); this.name = 'ModelDeferred'; }
}

const fromContent = (s) => typeof s === 'string' && s !== '' && !s.startsWith('!');
export const stampFits = (stored, wanted) => stored === wanted || (!fromContent(wanted) && fromContent(stored));
const keyFits = (stored, wanted) => !!stored && sameKey({ ...stored, stamp: null, stamps: null }, { ...wanted, stamp: null, stamps: null }) && stampFits(stored.stamp ?? null, wanted.stamp ?? null)
  && (!wanted.stamps || (stored.stamps?.length === wanted.stamps.length && wanted.stamps.every((s, i) => stampFits(stored.stamps[i], s))));

const deviceKey = (structure, device, stamp) => ({ ...xmlPartOf(structure.key), pid: device.pid ?? '', app: device.appId, dev: device.ets?.id ?? '', code: DERIVE_CODE_VERSION, stamp: stamp ?? null });
export function deriveDevice({ files, structure, device, model, box = PLAIN, stamp = null, shared = false, relink = null, hold = false } = {}) {
  const out = (v) => (shared ? v : structuredClone(v));
  if (!device?.appId) return { values: {}, links: {}, v: null, l: null };
  const key = deviceKey(structure, device, stamp);
  const mem = memOf(box);
  const hit = mem.devices.get(device.id);
  const deviceOfXml = () => parsedModel(files, structure.key.xml, box).installations[0]?.devices.find((x) => x.id === device.ets?.id);
  const originEntry = (D, gaStamp, value, devval) => ({ origin: deviceOrigin(D), pid: key.pid, app: key.app, charset: structure.charset, gaStamp, stamp, code: DERIVE_CODE_VERSION, value, devval, content: contentOf(D, key, structure.charset, gaStamp, stamp) });
  const holdOrigin = (value) => {
    if (!hold || !canIncrement(files) || mem.byOrigin.get(device.id)?.value === value) return;
    const D = deviceOfXml();
    if (D && deviceOrigin(D)) rememberOrigin(mem, device.id, originEntry(D, gaStampOf(D, structure.gaIds), value, false));
  };
  if (hit && keyFits(hit.key, key)) { holdOrigin(hit.value); return out(hit.value); }
  const file = box.dir ? cacheFile(box, `device-${device.id}.json`) : null;
  const cached = file && !isWarm(mem, files) ? readCache(box, file, key, files, keyFits) : null;
  if (cached) { remember(mem, device.id, key, cached); holdOrigin(cached); return out(cached); }
  const D = deviceOfXml();
  if (!D) throw new StoreError(404, 'Gerät nicht in der Projekt-XML gefunden.');
  const shortcuts = deriveMode !== 'full';
  function computeDevice() {
    const input = inputsOf(D);
    const loaded = typeof model === 'function' ? model() : model;
    deriveStats.deviceComputed++;
    const m = modelForDevice(loaded, input);
    const { charset } = effectiveCharset(m, { project: { charset: structure.charset } });
    let v;
    try { v = importDeviceValues(m, input, { charset, path: deriveMode === 'full' ? 'full' : deriveMode === 'verify' ? 'verify' : 'overlay' }); } catch (e) { throw e instanceof ValuesVerifyError ? new DeriveVerifyError(e.message) : e; }
    const l = importDeviceLinks(m, device.appId, input, structure.gaIds);
    return JSON.parse(JSON.stringify({ values: v.values, links: l.links, v, l }));
  }
  function verifyReuse(value) {
    let fresh;
    try { fresh = computeDevice(); } catch (e) {
      if (e instanceof NoModel || e instanceof ModelDeferred) return;
      throw e;
    }
    assertSameDerived(value, fresh, 'Wiederverwendetes Gerät weicht vom frisch abgeleiteten ab:');
    deriveStats.verified++;
  }
  const origin = shortcuts ? deviceOrigin(D) : null;
  const gaStamp = gaStampOf(D, structure.gaIds);
  const prev = origin ? mem.byOrigin.get(device.id) : null;
  if (prev && prev.origin === origin && prev.pid === key.pid && prev.app === key.app && prev.charset === structure.charset && prev.gaStamp === gaStamp && stampFits(prev.stamp, stamp) && prev.code === DERIVE_CODE_VERSION) {
    if (deriveMode === 'verify') verifyReuse(prev.value);
    deriveStats.deviceReused++;
    if (file && !prev.devval) writeCache(box, file, key, prev.value, {}, files);
    remember(mem, device.id, key, prev.value);
    return out(prev.value);
  }
  const entry = origin ? originEntry(D, gaStamp, null, false) : null;
  const known = () => {
    if (!prev || !entry) return null;
    const same = prev.content() === entry.content();
    const v = same ? prev.value : mem.steps.go(prev.content(), prev.value, entry.content());
    if (!v) return null;
    if (deriveMode === 'verify') verifyReuse(v);
    deriveStats[same ? 'deviceReused' : 'deviceMerged']++;
    return v;
  };
  let value = relink ? null : known();
  const noteStep = (v) => { if (prev && entry) mem.steps.note(prev.content(), prev.value, entry.content(), v); };
  const contentKey = box.dir && shortcuts ? { kind: 'device', reader: key.reader, code: DERIVE_CODE_VERSION, stamp, pid: key.pid, app: key.app, dev: key.dev, h: sha(JSON.stringify(D), structure.charset ?? '', gaStamp) } : null;
  const byContent = contentKey && !value ? readCache(box, cacheFile(box, `devval-${device.id}.json`), contentKey, null, keyFits) : null;
  if (byContent) {
    if (deriveMode === 'verify') verifyReuse(byContent);
    remember(mem, device.id, key, byContent);
    if (!relink) noteStep(byContent);
    if (entry) rememberOrigin(mem, device.id, { ...entry, value: byContent, devval: true });
    deriveStats.deviceReused++;
    return out(byContent);
  }
  const merged = value !== null;
  let relinked = false;
  if (relink && shortcuts && relink.prev?.l?.refKeys && relink.charset === structure.charset) {
    const l = relinkDevice({ refKeys: { ...relink.prev.l.refKeys, ...relink.created }, refKeysW: relink.prev.l.refKeysW }, D, structure.gaIds);
    if (l) {
      value = JSON.parse(JSON.stringify({ values: relink.prev.values, links: l.links, v: relink.prev.v, l }));
      relinked = true;
      deriveStats.deviceRelinked++;
      if (deriveMode === 'verify') verifyReuse(value);
    }
  }
  if (relink) value ??= known();
  value ??= computeDevice();
  if (!relinked && !merged) noteStep(value);
  if (file) writeCache(box, file, key, value, {}, files);
  remember(mem, device.id, key, value);
  if (contentKey) writeDerivedFile(box, `devval-${device.id}.json`, contentKey, value);
  if (entry) rememberOrigin(mem, device.id, { ...entry, value, devval: !!contentKey });
  return out(value);
}
export function xmlDeviceOf({ files, structure, device, box = PLAIN } = {}) {
  return parsedModel(files, structure.key.xml, box).installations[0]?.devices.find((x) => x.id === device.ets?.id) ?? null;
}
export function xmlDevicesOf({ files, structure, box = PLAIN } = {}) {
  return parsedModel(files, structure.key.xml, box).installations[0]?.devices ?? [];
}
export function primeDevices({ files, structure, box, items } = {}) {
  if (!box?.dir) return;
  const ets = new Map(parsedModel(files, structure.key.xml, box).installations[0]?.devices.map((x) => [x.id, x]) ?? []);
  for (const { device, value, stamp } of items) {
    const D = ets.get(device.ets?.id);
    if (!D || !device.appId) continue;
    const key = deviceKey(structure, device, stamp);
    writeCache(box, cacheFile(box, `device-${device.id}.json`), key, value, {}, files);
    const contentKey = { kind: 'device', reader: key.reader, code: DERIVE_CODE_VERSION, stamp, pid: key.pid, app: key.app, dev: key.dev, h: sha(JSON.stringify(D), structure.charset ?? '', gaStampOf(D, structure.gaIds)) };
    writeDerivedFile(box, `devval-${device.id}.json`, contentKey, value);
  }
}
function peekKey(box, file) {
  const waiting = peekDeferred(file);
  if (waiting) return waiting.key ?? null;
  try { return JSON.parse(readBytes(box, file).toString('utf8'))?.key ?? null; } catch { return null; }
}
export function derivedFresh(box, name, extra = {}) {
  if (!box?.dir) return false;
  const k = peekKey(box, cacheFile(box, name));
  return !!k && k.reader === READER_VERSION && Object.entries(extra).every(([f, v]) => k[f] === v);
}
export function deviceDerivedStale({ files, structure, device, box = PLAIN, stamp = null } = {}) {
  if (!device?.appId) return false;
  const key = deviceKey(structure, device, stamp);
  const hit = memOf(box).devices.get(device.id);
  if (hit && keyFits(hit.key, key)) return false;
  if (!box?.dir) return false;
  const k = peekKey(box, cacheFile(box, `devval-${device.id}.json`));
  if (k && k.kind === 'device' && k.reader === key.reader && k.code === DERIVE_CODE_VERSION && stampFits(k.stamp, stamp) && k.pid === key.pid && k.app === key.app && k.dev === key.dev) return false;
  return !readCache(box, cacheFile(box, `device-${device.id}.json`), key, files, keyFits);
}

export function forgetDeviceOrigin(box, id) {
  const e = memOf(box).byOrigin.get(id);
  if (e) e.devval = false;
}
const inputsOf = (D) => ({ id: D.id, parameters: D.parameters, comObjects: D.comObjects });
export function contentOf(D, key, charset, gaStamp, stamp) {
  let h = null;
  const inputs = inputsOf(D);
  return () => (h ??= sha(JSON.stringify(inputs), charset ?? '', gaStamp, key.pid, key.app, key.dev, stamp ?? '', DERIVE_CODE_VERSION));
}
const BY_ORIGIN_MAX = 1024;
function rememberOrigin(mem, id, entry) {
  mem.byOrigin.delete(id);
  mem.byOrigin.set(id, entry);
  while (mem.byOrigin.size > BY_ORIGIN_MAX) mem.byOrigin.delete(mem.byOrigin.keys().next().value);
}
function gaStampOf(D, gaIds) {
  const seen = new Set();
  const parts = [];
  for (const c of D.comObjects ?? []) {
    for (const g of c.send ? [c.send, ...(c.links ?? [])] : c.links ?? []) {
      if (seen.has(g)) continue;
      seen.add(g);
      parts.push(`${g}=${gaIds?.get(g) ?? ''}`);
    }
  }
  return parts.join(',');
}

const usedApps = new WeakMap();
function linksKey(structure, stamp) {
  let u = usedApps.get(structure);
  if (!u) {
    const first = new Map();
    const of = structure.devices.filter((d) => d.appId).map((d) => { const a = `${d.pid ?? ''}|${d.appId}`; if (!first.has(a)) first.set(a, d); return `${d.id}|${a}`; });
    u = { assign: sha(...of), first: [...first.values()] };
    usedApps.set(structure, u);
  }
  return { ...xmlPartOf(structure.key), kind: 'links', code: DERIVE_CODE_VERSION, assign: u.assign, stamps: u.first.map((d) => stamp(d) ?? null) };
}
export function deriveLinks({ files, structure, devices, model, box = PLAIN, stamp = () => null } = {}) {
  const key = linksKey(structure, stamp);
  const mem = memOf(box);
  if (mem.links && keyFits(mem.links.key, key)) return mem.links.value;
  const file = box.dir ? cacheFile(box, 'links.json') : null;
  const cached = file && !isWarm(mem, files) ? readCache(box, file, key, files, keyFits) : null;
  if (cached) { mem.links = { key, value: cached }; return cached; }
  const groups = new Map();
  for (const d of devices) {
    if (!d.appId) continue;
    const g = `${d.pid ?? ''}\0${d.appId}`;
    (groups.get(g) ?? groups.set(g, []).get(g)).push(d);
  }
  const found = new Map();
  let complete = true;
  let ets = null;
  for (const list of groups.values()) {
    let held;
    for (const d of list) {
      let fromModel = false;
      const load = () => {
        fromModel = true;
        if (held === undefined) held = model(d) ?? null;
        if (!held) throw new NoModel();
        return held;
      };
      let links;
      try { links = deriveDevice({ files, structure, device: d, model: load, box, stamp: stamp(d) ?? null, shared: true }).links; } catch (e) {
        if (e instanceof NoModel) { complete = false; continue; }
        if (!fromModel && e instanceof StoreError && e.status === 404) continue;
        if (!held || e instanceof DeriveVerifyError) throw e;
        ets ??= new Map(parsedModel(files, structure.key.xml, box).installations[0]?.devices.map((x) => [x.id, x]) ?? []);
        const E = ets.get(d.ets?.id);
        if (!E) continue;
        links = importDeviceLinks(modelForDevice(held, E), d.appId, E, structure.gaIds).links;
      }
      if (Object.keys(links).length) found.set(d.id, links);
    }
  }
  const out = {};
  for (const d of devices) if (found.has(d.id)) out[d.id] = found.get(d.id);
  const value = JSON.parse(JSON.stringify(out));
  if (file) writeCache(box, file, key, value, complete ? {} : { incomplete: true }, files);
  mem.links = { key, value, ...(!complete && { incomplete: true }) };
  return value;
}
export function primeLinks({ structure, links, box = PLAIN, files = null, stamp = () => null } = {}) {
  const key = linksKey(structure, stamp);
  const value = JSON.parse(JSON.stringify(links));
  if (box.dir) writeCache(box, cacheFile(box, 'links.json'), key, value, {}, files);
  memOf(box).links = { key, value };
  return value;
}

function remember(mem, id, key, value) {
  mem.devices.delete(id);
  mem.devices.set(id, { key, value });
  while (mem.devices.size > DEVICE_MAX) mem.devices.delete(mem.devices.keys().next().value);
}

import crypto from 'node:crypto';
import zlib from 'node:zlib';
import { decodeText } from './container.js';
import { isCp437Name, cp437Encode } from '../../../shared/core/knxproj-container.js';
import { convertKnxprodBuffer } from '../store/knxprod-schema.js';
import { checkMainThreadLift } from '../store/main-lift-guard.js';
import { applyIdMap, schemaOfXml, ConvertError, ETS5_SCHEMA, ETS6_SCHEMA, SCHEMA_MIN, SCHEMA_MIN_PRODUCT } from '../../../shared/knx-convert/src/index.js';
import { StoreError } from '../store/projects.js';
import { productsUnreadable } from '../store/projects/product-folder.js';
import { writeZip } from './zip-write.js';
import { bufferSource, directoryOf, rawEntry, hashEntry, writeZipStreaming, verifyArchive } from './zip-stream.js';
import { withFolderEntries } from '../../../shared/core/zip-write.js';
import { readKnxprod, localize } from '../../../shared/core/knxprod.js';
import { parseXml, child, mergeXmlTree } from '../../../shared/core/xml.js';
import { dropHistoryEntries } from '../../core/knxproj-history.js';
import { randomKey, writeKnxprojXml, writeXml, baselineFromSnapshot, chooseProductRef, hardwareRefs } from '../../../shared/core/knxproj-write.js';
import { resolveObjectPath } from '../../../shared/core/todo-path.js';
import { N_ } from '../../../shared/core/i18n.js';
import { userPasswordHash } from '../../../shared/core/tunnel-security.js';
import { nodeCodec } from './codec.js';
import { buildKeyring, tunnelKeyringData, KEYRING_FILE_PASSWORD_MAX } from '../../../shared/server/knx-secure/keyring.js';
import { tunnelsOf } from '../../../shared/core/tunnels.js';
import { splitComObjectRef } from '../../../shared/core/knxproj-read.js';
import { resolveModelKey } from '../../../shared/core/id-zeros.js';
import { todosBaseline } from '../../../shared/core/knxproj-import.js';
import { liftFailureMessage, mergeIdMaps, productLiftWarnings, liftNoteWarnings } from '../../../shared/core/knxproj-products-lift.js';
import { schemaOf, masterInfo, chooseMaster, otherMaster, masterWarning } from '../../../shared/core/knxproj-master.js';
import { shareProject, SHARE_TIME } from '../../../shared/core/project-share.js';
import { maskShareStates, secretWarning } from '../../../shared/core/share-secrets.js';
import { entryName } from '../../../shared/core/meta.js';
import { carriedApps, restrictShareProducts, isShareProductXml, appIdOfPath, dropWarning } from '../../../shared/core/share-products.js';
import { knxprojFileName, knxprojInfoText, idsFromSeed, shareSeed, PROJECT_ID_SEED } from '../../../shared/core/knxproj-share-write.js';

const tick = () => new Promise((resolve) => setImmediate(resolve));
const MODELS_MAX = 1;
const MERGEABLE = /^M-[0-9A-Fa-f]{4}\/(Catalog|Hardware|Baggages)\.xml$/;
const MANUFACTURER_FILE = /^(M-[0-9A-Fa-f]{4})\//;
const MAKER_ID = /^M-[0-9A-Fa-f]{4}$/;
const changedDuringExport = () => new StoreError(409, 'Das Projekt wurde während des Exports geändert – der Export wurde abgebrochen und nichts erzeugt. Bitte erneut exportieren.', { code: 'projectChanged' });

const parseJson = (buf) => { try { return buf ? JSON.parse(buf.toString('utf8')) : null; } catch { return null; } };

function oneBom(buf) {
  let n = 0;
  while (buf.length >= (n + 1) * 3 && buf[n * 3] === 0xEF && buf[n * 3 + 1] === 0xBB && buf[n * 3 + 2] === 0xBF) n += 1;
  return n > 1 ? buf.subarray(3 * (n - 1)) : buf;
}

export const exportFileName = knxprojFileName;
const infoText = knxprojInfoText;

export { PROJECT_ID_SEED };
const newProjectIds = (prjId) => idsFromSeed(`${PROJECT_ID_SEED}${prjId}`);

function readRaw(paths) {
  const bytes = (name) => {
    const b = paths.readRaw(`project/${name}`);
    if (!b) throw new StoreError(409, 'Rohdatei „{file}“ des Imports fehlt.', { code: 'missing' }, { file: name });
    return b;
  };
  const text = (name) => decodeText(bytes(name));
  const projectXml = text('project.xml');
  const { present } = paths.projectNames();
  const isInstallation = (f) => /^\d+\.xml$/.test(f);
  const installations = present.filter(isInstallation).sort((a, b) => parseInt(a, 10) - parseInt(b, 10));
  const rest = present.filter((f) => !isInstallation(f) && f !== 'project.jpg' && f !== 'project.xml');
  const files = [...installations, ...['project.jpg', 'project.xml'].filter((f) => present.includes(f)), ...rest];
  return { files, bytes, xml: { projectXml, installations: installations.map((f) => ({ file: f, text: text(f) })) } };
}

function projectPicture(paths, raw, warn) {
  const inRaw = !!raw?.files.includes('project.jpg');
  if (paths.coverRemoved?.()) return { drop: inRaw };
  let cover = null;
  try { cover = paths.cover(); } catch { cover = null; }
  if (!cover) return {};
  if (cover.type === 'image/jpeg') return { data: cover.data };
  const original = inRaw ? paths.readRaw('project/project.jpg') : null;
  if (original && Buffer.from(original).equals(Buffer.from(cover.data))) return {};
  warn('coverFormat', N_('Das Projektbild ist kein JPEG – es wurde nicht exportiert.'));
  return { drop: inRaw };
}

export function exportProtection({ zipPassword = null, encrypted = false } = {}) {
  if (!encrypted) return null;
  if (!zipPassword) throw new StoreError(423, 'Das Projekt ist verschlüsselt und gesperrt – bitte mit dem Projektpasswort öffnen.', { code: 'locked' });
  return zipPassword;
}

function spaceUsagesOf(paths) {
  try {
    const text = decodeText(paths.readRaw('outer/knx_master.xml'));
    const list = /<SpaceUsages\b[\s\S]*?<\/SpaceUsages>/.exec(text)?.[0] ?? '';
    return new Set([...list.matchAll(/<SpaceUsage\s[^>]*?\bId="(SU-\d+)"/g)].map((m) => m[1]));
  } catch { return null; }
}

const XML_ENTITIES = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&apos;': "'" };
function dropDeadObjectPaths(text, project) {
  let removed = 0;
  const out = text.replace(/<ToDoItem((?:\s+[\w:.-]+="[^"]*")*)(\s*\/?>)/g, (all, attrs, end) => {
    const m = /\s+ObjectPath="([^"]*)"/.exec(attrs);
    if (!m) return all;
    const path = m[1].replace(/&(?:amp|lt|gt|quot|apos);/g, (e) => XML_ENTITIES[e]);
    if (resolveObjectPath(path, project).ok) return all;
    removed += 1;
    return `<ToDoItem${attrs.replace(m[0], '')}${end}`;
  });
  return { text: out, removed };
}

function directXml(raw, project, ids, snapshot) {
  const bytesOf = (name) => snapshot.get(name) ?? raw.bytes(name);
  const bomOf = (name) => (bytesOf(name).subarray(0, 3).equals(Buffer.from([0xEF, 0xBB, 0xBF])) ? '\uFEFF' : '');
  const file = (name, text) => {
    const cleaned = name === 'project.xml' ? dropDeadObjectPaths(text, project) : { text, removed: 0 };
    const noHistory = name === 'project.xml' ? dropHistoryEntries(cleaned.text) : { text: cleaned.text, removed: 0 };
    cleaned.text = noHistory.text;
    const changed = cleaned.removed > 0 || noHistory.removed > 0;
    return { name, text: changed ? bomOf(name) + cleaned.text : text, changed };
  };
  const files = [...raw.xml.installations.map((i) => file(i.file, i.text)), file('project.xml', raw.xml.projectXml)];
  let projectId = null;
  try { projectId = child(child(parseXml(raw.xml.projectXml), 'KNX'), 'Project')?.attrs?.Id ?? null; } catch { }
  return { projectId: projectId ?? ids.projectId, files, report: { warnings: [] }, counts: { devices: project.devices.length, newDevices: 0, changedDevices: 0, skippedDevices: 0 } };
}

const sha256 = (data) => crypto.createHash('sha256').update(data).digest('hex');
const lazy = (fn) => { let v; let done = false; return () => (done ? v : (done = true, v = fn())); };

function makerFile(e, use) {
  const corrupt = () => new StoreError(400, 'Die Datei ist beschädigt: Prüfsumme von „{entry}“ stimmt nicht.', { code: 'corrupt' }, { entry: e.name });
  const data = () => {
    const r = use((src) => rawEntry(src, e));
    const out = r.method === 0 ? Buffer.from(r.data) : zlib.inflateRawSync(r.data);
    if (out.length !== e.size || zlib.crc32(out) >>> 0 !== (e.crc >>> 0)) throw corrupt();
    return out;
  };
  let sha = null;
  const cp437 = isCp437Name(e);
  return { name: e.name, cp437, zipName: zipNameKey(e.name, cp437), size: e.size, sha: () => (sha ??= sha256(data())), prime: async () => { if (sha === null) { const h = await use((src) => hashEntry(src, e)); if (h.size !== e.size || h.crc !== (e.crc >>> 0)) throw corrupt(); sha = h.sha; } }, raw: () => use((src) => rawEntry(src, e)), data };
}
async function knxprodEntries(src) {
  const out = [];
  const signatures = new Map();
  let master = null;
  const entry = (e) => makerFile(e, (fn) => fn(src));
  for (const e of await directoryOf(src)) {
    if (e.dir) continue;
    const sig = /^(M-[0-9A-Fa-f]{4})\.signature$/.exec(e.name);
    if (e.name === 'knx_master.xml') master = entry(e);
    else if (MANUFACTURER_FILE.test(e.name)) out.push(entry(e));
    else if (sig) signatures.set(sig[1], entry(e).data());
  }
  return { files: out, master, signatures };
}

const zipNameKey = (name, cp437) => Buffer.from((cp437 && cp437Encode(name)) || Buffer.from(name, 'utf8')).toString('hex');
const ownCp437 = (name) => !!cp437Encode(name);
const ASCII = /^[\x00-\x7f]*$/;
const diskTrouble = (err) => (/^E[A-Z0-9]+$/.test(err?.code ?? '') && err.code !== 'ENOENT' && err.code !== 'ENOTDIR' && !(err instanceof StoreError) ? productsUnreadable(err.code) : err);
const orThrowBusy = (err) => { const e = diskTrouble(err); if (e?.extra?.code === 'productsUnreadable') throw e; };
const folderOf = (files, m) => new Map([...files].filter(([n]) => n.startsWith(`${m}/`)));
const sameZipName = (a, b) => typeof a.zipName === 'string' && a.zipName === b.zipName;
function sameFolder(a, b) {
  return a.size === b.size && [...a].every(([n, v]) => { const o = b.get(n); return !!o && o.size === v.size && sameZipName(v, o) && o.sha() === v.sha(); });
}
function folderDiff(ours, orig) {
  const out = [];
  for (const [n, v] of ours) { const o = orig.get(n); if (!o || o.size !== v.size || !sameZipName(v, o) || o.sha() !== v.sha()) out.push(n); }
  for (const n of orig.keys()) if (!ours.has(n)) out.push(n);
  return out.sort();
}

export async function exportKnxproj(opts = {}) {
  if (!opts.xmlOnly) await opts.projects?.ensureProducts?.(opts.prj, { signal: opts.signal ?? null, ...(opts.progress && { progress: (x) => opts.progress({ step: 'read', done: x.done, total: x.total }) }) });
  if (opts.relieve === true) { try { opts.projects?.relieveMemory?.('export', opts.prj); } catch { } }
  const end = opts.projects?.beginExport?.(opts.prj) ?? (() => {});
  const closers = [];
  try { return await exportKnxprojRun({ ...opts, closers }); } finally { for (const c of closers) { try { c(); } catch { } } end(); }
}
const FILES_SHOWN = 5;
const shown = (l) => l.slice(0, FILES_SHOWN).join(', ') + (l.length > FILES_SHOWN ? ', …' : '');

async function exportKnxprojRun({ xmlOnly = false, projects, catalog = null, prj, share = null, masterSource = projects?.masterSource ?? null, now = new Date().toISOString(), salt = null, log = () => {}, writeOuter = null, progress = () => {}, signal, target = {}, t = (s) => s, sink = null, closers = [] } = {}) {
  const started = Date.now();
  const ets6 = target.ets6Schema ?? ETS6_SCHEMA;
  const extraSteps = target.extraSteps ?? null;
  const checkAbort = () => { if (signal?.aborted) throw new StoreError(409, 'Export abgebrochen – es wurde nichts erzeugt.', { code: 'cancelled' }); };
  let last = Date.now();
  const pause = async () => { await tick(); last = Date.now(); checkAbort(); };
  const maybePause = async () => { if (Date.now() - last > 40) await pause(); };
  checkAbort();
  progress({ step: 'read' });
  const paths = projects.exportPaths(prj);
  const direct = !share && !xmlOnly;
  let project = { ...(direct ? paths.bareProject() : projects.getProject(prj)), deviceCertificates: [], devicePasswords: {}, tunnelPasswords: {}, deviceKeys: {}, groupKeys: {}, groupKeysRetired: [], installationKeys: {} };
  const storedProject = project;
  const sourceEtsSchema = project.etsSchema;
  let catalogIndex = paths.catalog();
  const byMaker = paths.productParts();
  const outerFiles = share ? [] : paths.outerNames();
  const makers = [...new Set([...catalogIndex.flatMap((e) => [e.manufacturerId, ...byMaker.makers(e.id)]), ...outerFiles.map((n) => n.slice(0, 6))].filter((m) => MAKER_ID.test(m ?? '')))];
  const makerSignatures = () => new Map(makers.map((m) => [m, byMaker.signature(m)]).filter(([, b]) => b));
  const productStamp = () => [...[...makerSignatures()].map(([m, b]) => `${m} ${sha256(b)}`), ...catalogPids.map((id) => `${id} ${paths.productStamp(id) ?? '-'}`), paths.outerStamp()].join('\n');
  const catalogPids = catalogIndex.map((e) => e.id);
  const signaturesAtStart = makerSignatures();
  const productsAtStart = productStamp();
  const warnings = [];
  const warn = (code, text, params = null) => warnings.push({ code, text, params });
  const shared = share ? shareProject(project, share.devices, { name: share.name, anonymize: share.anonymize }) : null;
  if (shared && !shared.devices.length) throw new StoreError(400, 'Keine Geräte zum Teilen gewählt.', { code: 'noDevices' });
  if (shared) project = shared.project;
  const shareTarget = Number.isInteger(sourceEtsSchema) && sourceEtsSchema >= SCHEMA_MIN ? sourceEtsSchema : ets6;

  const raw = shared ? null : readRaw(paths);
  const zipPassword = shared ? null : exportProtection(paths);
  let baseline = null;
  const xmlSnapshot = new Map();
  const xmlNames = direct ? [...raw.xml.installations.map((i) => i.file), 'project.xml'] : [];
  for (const name of xmlNames) xmlSnapshot.set(name, raw.bytes(name));
  const projectChanged = () => xmlNames.some((name) => { try { return !Buffer.from(paths.readRaw(`project/${name}`) ?? []).equals(Buffer.from(xmlSnapshot.get(name))); } catch { return true; } });
  const rawSchema = raw ? schemaOfXml(raw.xml.installations[0]?.text) : null;
  const projectSchema = Number.isInteger(project.etsSchema) ? project.etsSchema : null;
  const rawMasterBytes = raw ? paths.readRaw('outer/knx_master.xml') : null;
  let states = new Map();
  const changedAt = new Map();
  progress({ step: 'read', done: 0, total: project.devices.length });
  let devicesDone = 0;
  for (const d of direct ? [] : project.devices) {
    await maybePause();
    const st = projects.getDeviceState(prj, d.id, { project: storedProject });
    states.set(d.id, st?.values ?? {});
    if (!shared && st?.changedAt) changedAt.set(d.id, st.changedAt);
    progress({ step: 'read', done: ++devicesDone });
  }
  if (direct) progress({ step: 'read', done: project.devices.length });
  await pause();
  if (raw && !direct) {
    baseline = baselineFromSnapshot({
      project: { name: storedProject.name, description: storedProject.description, charset: storedProject.charset ?? null, todos: todosBaseline(storedProject.todos) },
      topology: storedProject.topology, buildings: storedProject.buildings, trades: storedProject.trades, groupAddresses: storedProject.groupAddresses, devices: storedProject.devices,
      values: Object.fromEntries(states),
    });
  }
  if (!direct) {
    const current = new Map(projects.getProject(prj).devices.map((x) => [x.id, x]));
    const changed = storedProject.devices.some((d) => { const c = current.get(d.id); return !c || (c.appId ?? null) !== (d.appId ?? null) || (c.pid ?? null) !== (d.pid ?? null); });
    if (changed) throw new StoreError(409, 'Das Projekt wurde während des Exports geändert (Applikation gewechselt oder Gerät gelöscht) – der Export wurde abgebrochen und nichts erzeugt. Bitte erneut exportieren.', { code: 'projectChanged' });
  }

  const productSrcs = new Map();
  const productSrc = (pid) => {
    if (!productSrcs.has(pid)) {
      let src;
      try { src = paths.openProduct(pid); } catch (err) { throw diskTrouble(err); }
      productSrcs.set(pid, src);
    }
    return productSrcs.get(pid);
  };
  closers.push(() => { for (const x of productSrcs.values()) x?.close(); });
  const partFiles = new Map();
  const folderFiles = (pid) => {
    const files = [];
    let master = null;
    for (const e of byMaker.files(pid)) {
      const use = (fn) => {
        const src = byMaker.source(pid, e);
        if (!src) throw changedDuringExport();
        let r;
        try { r = fn(src); } catch (err) { src.close(); throw err; }
        if (typeof r?.then === 'function') return r.finally(() => src.close());
        src.close();
        return r;
      };
      if (!partFiles.has(e.name)) partFiles.set(e.name, e.data ? { name: e.name, size: e.size, sha: lazy(() => sha256(e.data())), data: e.data } : makerFile(e, use));
      if (e.name === 'knx_master.xml') master = partFiles.get(e.name); else files.push(partFiles.get(e.name));
    }
    return { files, master, signatures: new Map() };
  };
  const productBuf = (pid, appId) => { try { return paths.appZip(pid, appId); } catch (err) { orThrowBusy(err); return null; } };
  const models = new Map();
  const pids = new Map();
  const pidFor = (dev) => {
    const k = `${dev.pid}/${dev.appId}`;
    if (!pids.has(k)) pids.set(k, paths.pidOfApp(dev.appId, dev.pid) ?? dev.pid);
    return pids.get(k);
  };
  const model = (dev) => {
    const pid = pidFor(dev);
    const key = `${pid}/${dev.appId}`;
    if (models.has(key)) { const m = models.get(key); models.delete(key); models.set(key, m); return m; }
    let m = null;
    try {
      const buf = productBuf(pid, dev.appId);
      const a = buf && readKnxprod(buf, { appId: dev.appId, assets: false }).find((x) => x.id === dev.appId);
      m = a ? localize(a, a.defaultLanguage) : null;
    } catch (e) { orThrowBusy(e); log(`Export: Applikation ${dev.appId} nicht lesbar: ${e?.message ?? e}`); }
    models.set(key, m);
    while (models.size > MODELS_MAX) models.delete(models.keys().next().value);
    return m;
  };
  const hardware = new Map();
  const hardwareRefsOf = (pid) => {
    if (!hardware.has(pid)) {
      const list = [];
      try {
        for (const e of paths.productView(pid).getEntries()) {
          if (!/^M-[0-9A-Fa-f]{4}\/Hardware\.xml$/.test(e.entryName)) continue;
          list.push(...hardwareRefs(decodeText(e.getData())));
        }
      } catch (err) { orThrowBusy(err); }
      hardware.set(pid, list);
    }
    return hardware.get(pid);
  };
  const productRefs = (dev) => {
    if (!dev.pid) return null;
    return chooseProductRef(hardwareRefsOf(dev.pid), dev);
  };
  const fullIndex = catalogIndex;
  if (shared) {
    const need = new Set(project.devices.flatMap((d) => [d.pid, d.appId ? pidFor(d) : null]).filter(Boolean));
    const used = new Set(project.devices.map((d) => d.appId).filter(Boolean));
    const byApp = (appId) => catalogIndex.find((e) => (e.apps ?? []).some((a) => a.id === appId));
    for (let grew = true; grew;) {
      grew = false;
      const h2p = new Map();
      for (const e of catalogIndex.filter((x) => need.has(x.id))) {
        for (const r of hardwareRefsOf(e.id)) if (r.appId) (h2p.get(r.hp) ?? h2p.set(r.hp, new Set()).get(r.hp)).add(r.appId);
      }
      const have = new Set(catalogIndex.filter((x) => need.has(x.id)).flatMap((x) => (x.apps ?? []).map((a) => a.id)));
      for (const appId of carriedApps(used, [...h2p.values()].map((s) => [...s]))) {
        const hit = have.has(appId) ? null : byApp(appId);
        if (hit && !need.has(hit.id)) { need.add(hit.id); grew = true; }
      }
    }
    catalogIndex = catalogIndex.filter((e) => need.has(e.id));
  }

  progress({ step: 'project' });
  await pause();
  const ids = shared ? idsFromSeed(shareSeed(project.id, project.name, now)) : newProjectIds(project.id);
  if (shared) {
    const masked = maskShareStates(project.devices, states, model);
    states = masked.states;
    if (masked.count) { const w = secretWarning(masked.count); warn(w.code, w.text, w.params); }
  }
  const outSchema = shared ? shareTarget : raw ? rawSchema ?? projectSchema : projectSchema;
  const fresh = { devices: {}, groups: {} };
  const toolKey = (dev) => (fresh.devices[dev.id] ??= randomKey());
  const gaKey = (n) => (fresh.groups[n.id] ??= randomKey());
  const xml = direct ? directXml(raw, project, ids, xmlSnapshot) : writeKnxprojXml({ toolKey, gaKey, project, states, changedAt, raw: raw?.xml ?? null, baseline, model, productRefs, ids, now: shared ? SHARE_TIME : now, tool: { createdBy: 'OpenKNX Editor' }, passwordHash: (pw) => userPasswordHash(nodeCodec.pbkdf2, pw), spaceUsages: raw ? spaceUsagesOf(paths) : null, schema: outSchema, ets6Schema: ets6, t });
  warnings.push(...xml.report.warnings);
  if (xmlOnly) return { files: xml.files, model, project };
  const projectId = xml.projectId;
  for (const f of xml.files) if (f.name === 'project.xml') { const d = dropHistoryEntries(f.text); if (d.removed) f.text = d.text; }
  const outFiles = new Map(xml.files.map((f) => [f.name, f]));
  const schema = schemaOf(outFiles.get('project.xml')?.text ?? '') ?? schemaOf(outFiles.get('0.xml')?.text ?? '');
  await pause();

  let innerNames = raw ? [...raw.files] : [];
  for (const f of xml.files) if (!innerNames.includes(f.name)) innerNames.splice(f.name === 'project.xml' ? innerNames.length : 0, 0, f.name);
  const picture = shared ? {} : projectPicture(paths, raw, warn);
  if (picture.drop) innerNames.splice(innerNames.indexOf('project.jpg'), 1);
  const cover = picture.data ? picture : null;
  if (cover && !innerNames.includes('project.jpg')) {
    const at = innerNames.reduce((i, n, k) => (/^\d+\.xml$/.test(n) ? k + 1 : i), 0);
    innerNames.splice(at, 0, 'project.jpg');
  }
  const innerEntries = [];
  const dirs = new Set();
  for (const name of innerNames) {
    const cp437 = ownCp437(name);
    const parts = name.split('/');
    for (let i = 1; i < parts.length; i++) {
      const d = `${parts.slice(0, i).join('/')}/`;
      if (!dirs.has(d)) { dirs.add(d); innerEntries.push({ name: d, ...(cp437 && { cp437 }) }); }
    }
    const out = outFiles.get(name);
    const data = name === 'project.jpg' && cover ? cover.data : out && (out.changed || !raw) ? Buffer.from(out.text, 'utf8') : oneBom(xmlSnapshot.get(name) ?? raw.bytes(name));
    innerEntries.push({ name, data, ...(cp437 && { cp437 }) });
  }
  const ets6Class = schema !== null && schema > ETS5_SCHEMA;
  const folder = !zipPassword;
  const ets6Folder = folder && ets6Class;
  const zipCrypto = !folder && !ets6Class;
  const comment = zipCrypto ? Buffer.from(project.name ?? '', 'utf8') : null;
  const inner = folder ? null : writeZip(innerEntries, { password: zipCrypto ? paths.zipPlain : zipPassword, salt, zipCrypto, comment });
  progress({ step: 'project', done: 1, total: 1, info: { encrypted: !!zipPassword } });
  await pause();

  let productsRewritten = 0;
  let productsLiftFrom = null;
  let productsKept = 0;
  let productsUnknown = 0;
  let productsNewer = 0;
  const liftNotes = [];
  const liftTo = Number.isInteger(schema) ? schema : null;
  const lift = liftTo !== null && !!shared;
  const appIdMap = {};
  const appFilesOf = (ids, selfId) => {
    const found = {};
    for (const id of ids) {
      for (const o of fullIndex) {
        if (o.id === selfId || !(o.apps ?? []).some((a) => a.id === id)) continue;
        let z;
        let any = false;
        try {
          z = paths.productView(o.id);
          for (const ze of z.getEntries()) {
            if (ze.isDirectory || appIdOfPath(ze.entryName) !== id) continue;
            found[ze.entryName] = z.readAsText(ze);
            any = true;
          }
        } catch (err) {
          const e = diskTrouble(err);
          if (z || e instanceof StoreError) throw e;
        }
        if (any) break;
      }
    }
    return found;
  };
  const needsLift = (e) => lift && !(Number.isInteger(e.schema) && e.schema >= liftTo);
  const liftSource = (src, e) => {
    if (!src || !needsLift(e)) return { src, changed: null };
    checkMainThreadLift(src, { file: entryName(e), schema: liftTo });
    let r;
    try { r = convertKnxprodBuffer(src.read(0, src.size), liftTo, { extraSteps, appSource: (ids) => appFilesOf(ids, e.id) }); } catch (err) {
      if (err instanceof ConvertError && err.code === 'schemaTooOld' && liftTo <= ETS5_SCHEMA) { productsKept += 1; return { src, changed: null }; }
      if (err instanceof ConvertError && err.code === 'targetUnsupported' && liftTo > ETS6_SCHEMA) { productsUnknown += 1; return { src, changed: null }; }
      if (err instanceof ConvertError && err.code === 'schemaTooOld') {
        throw new StoreError(409, N_('Die Produktdaten haben Schema {schema} (älter als {min}, ETS4) und lassen sich nicht für ein ETS6-Projekt umwandeln. Sie sind nur in einem ETS5-Projekt verwendbar.'),
          { code: 'productSchemaOld', schema: e.schema }, { schema: e.schema, min: SCHEMA_MIN_PRODUCT });
      }
      if (err instanceof ConvertError) { const m = liftFailureMessage(err, liftTo); throw new StoreError(409, m.text, { code: 'productLiftFailed', convertCode: err.code }, m.params); }
      throw err;
    }
    productsNewer += r.newer;
    if (!r.changed) return { src, changed: null };
    mergeIdMaps(appIdMap, r.appIdMap);
    liftNotes.push(...r.notes);
    productsLiftFrom = productsLiftFrom === null ? r.from : Math.min(productsLiftFrom, r.from);
    return { src: bufferSource(r.buffer), changed: new Set(r.files.map((x) => x.name)) };
  };
  const byPath = new Map();
  const add = (name, src) => (byPath.get(name) ?? byPath.set(name, []).get(name)).push(src);
  const masters = [];
  progress({ step: 'products', done: 0, total: catalogIndex.length });
  let productsDone = 0;
  for (const e of catalogIndex) {
    await maybePause();
    progress({ step: 'products', done: productsDone++ });
    let x = null;
    let unread = null;
    let src = null;
    try { x = folderFiles(e.id); if (needsLift(e)) src = productSrc(e.id); } catch (err) { if (err instanceof StoreError) throw err; unread = err; }
    if (!src && !x && !(unread && unread.code !== 'ENOENT')) { warn('productMissing', N_('Produktdatei „{file}“ fehlt im Projektkatalog – nicht exportiert.'), { file: entryName(e) }); continue; }
    const lf = liftSource(src, e);
    try { if (unread) throw unread; if (!x || lf.changed) x = await knxprodEntries(lf.src); } catch { warn('productUnreadable', N_('Produktdatei „{file}“ ist nicht lesbar – nicht exportiert.'), { file: entryName(e) }); continue; }
    for (const f of x.files) { if (lf.changed?.has(f.name)) f.rewritten = true; add(f.name, f); }
    if (x.master && !masters.includes(x.master)) masters.push(x.master);
  }
  for (const name of outerFiles) {
    const f = MANUFACTURER_FILE.test(name) ? paths.readOuter(name) : null;
    if (f) add(name, { size: f.data.length, cp437: f.cp437, sha: lazy(() => sha256(f.data)), data: () => f.data });
  }
  progress({ step: 'products', done: catalogIndex.length });
  await pause();
  if ((direct && projectChanged()) || productStamp() !== productsAtStart) throw changedDuringExport();
  const productEntries = [];
  const rewrittenNames = new Set();
  const written = new Map();
  const entryOf = (name, src) => ({ name, ...(src.raw ? { raw: src.raw } : { data: src.data() }), ...(src.cp437 && { cp437: true }) });
  const writtenAs = (name, size, sha, src = null) => written.set(name, { size, sha, zipName: zipNameKey(name, !!src?.cp437) });
  const emit = (name, src) => {
    if (src.rewritten) productsRewritten += 1;
    productEntries.push(entryOf(name, src));
    writtenAs(name, src.size, src.sha, src);
  };
  const shareTexts = shared ? new Map() : null;
  const shareRewritten = new Set();
  const shareSource = new Map();
  for (const list of byPath.values()) for (const f of list) if (f.prime && f.size > 1024 * 1024) { await maybePause(); await f.prime(); }
  for (const [name, list] of byPath) {
    await maybePause();
    const first = list[0];
    if (list.some((s) => s.rewritten)) rewrittenNames.add(name);
    if (list.every((s) => s === first || (s.size === first.size && s.sha() === first.sha()))) {
      if (shareTexts && isShareProductXml(name)) { shareTexts.set(name, decodeText(first.data())); shareSource.set(name, first); continue; }
      emit(name, first); continue;
    }
    if (MERGEABLE.test(name)) {
      const docs = list.map((s) => child(parseXml(decodeText(s.data())), 'KNX'));
      for (const d of docs.slice(1)) mergeXmlTree(docs[0], d);
      const mergedText = writeXml(docs[0]);
      if (shareTexts && isShareProductXml(name)) { shareTexts.set(name, mergedText); if (list.some((s) => s.rewritten)) shareRewritten.add(name); continue; }
      const data = Buffer.from(mergedText, 'utf8');
      productEntries.push({ name, data });
      writtenAs(name, data.length, lazy(() => sha256(data)));
      if (list.some((s) => s.rewritten)) productsRewritten += 1;
    } else {
      warn('productConflict', N_('„{file}“ liegt in mehreren Produktdateien mit verschiedenem Inhalt – die erste wird exportiert.'), { file: name });
      emit(name, first);
    }
  }
  if (shareTexts) {
    const apps = new Set([...byPath.keys()].map(appIdOfPath).filter(Boolean));
    const r = restrictShareProducts(shareTexts, (id) => apps.has(id));
    for (const [name, text] of shareTexts) {
      if (!r.texts.has(name) && shareSource.has(name)) { emit(name, shareSource.get(name)); continue; }
      const data = Buffer.from(r.texts.get(name) ?? text, 'utf8');
      productEntries.push({ name, data });
      writtenAs(name, data.length, lazy(() => sha256(data)));
      if (shareRewritten.has(name) || shareSource.get(name)?.rewritten) productsRewritten += 1;
    }
    if (r.refs) { const w = dropWarning(r.refs); warn(w.code, w.text, w.params); }
  }
  for (const w of productLiftWarnings(productsRewritten, { ets6Schema: liftTo ?? ets6, from: productsLiftFrom ?? Math.min(ETS5_SCHEMA, liftTo ?? ETS5_SCHEMA) })) warn(w.code, w.text, w.params);
  for (const w of liftNoteWarnings(liftNotes, { ets6Schema: liftTo ?? ets6 })) warn(w.code, w.text, w.params);
  if (productsNewer) warn('productSchemaNewer', N_('{count} Herstellerdateien der Produktdaten haben ein höheres Schema als das Projekt (Schema {schema}) und bleiben unverändert – sie lassen sich erst nach dem Anheben des Projekts verwenden.'), { count: productsNewer, schema });
  if (productsUnknown) warn('productSchemaUnknownTarget', N_('{count} Herstellerdateien der Produktdaten haben ein älteres Schema als das Projekt (Schema {to}); der Editor kennt Schema {to} noch nicht und kann sie nicht umschreiben – sie bleiben unverändert im Originalschema (ungeprüft).'), { count: productsUnknown, to: liftTo });
  if (productsKept) warn('productSchemaOld', N_('{count} Herstellerdateien der Produktdaten haben ein Schema älter als {min} (ETS4) und bleiben unverändert im Originalschema (ungeprüft).'), { count: productsKept, min: SCHEMA_MIN_PRODUCT });
  productEntries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));

  let master = null;
  let masterSha = null;
  let masterUsed = null;
  if (rawMasterBytes) {
    master = { data: rawMasterBytes }; masterSha = sha256(rawMasterBytes);
    const i = masterInfo(rawMasterBytes);
    masterUsed = { source: 'import', schema: i?.schema ?? null, version: i?.version ?? null };
  } else {
    if (!masters.length && catalog) {
      for (const e of catalog.listProducts?.() ?? []) {
        try {
          const buf = catalog.getFile(e.id);
          const x = buf && (await knxprodEntries(bufferSource(buf))).master;
          if (x) masters.push(x);
        } catch { }
      }
    }
    const candidates = masters.map((m) => ({ m, info: masterInfo(decodeText(m.data().subarray(0, 4 * 6000)).slice(0, 6000)) })).filter((c) => c.info);
    const own = chooseMaster(candidates, schema);
    const official = schema && masterSource ? await masterSource.official(schema) : { master: null, error: 'offline' };
    if (official.master) {
      master = { data: official.master.data }; masterSha = official.master.sha256;
      masterUsed = { source: 'official', schema, version: official.master.version, downloaded: official.master.downloaded };
      if (official.master.downloaded) warnings.push(masterWarning('masterDownloaded', { schema, version: official.master.version }));
    } else if (own) {
      master = own.m.raw ? { raw: own.m.raw } : { data: own.m.data() }; masterSha = own.m.sha();
      masterUsed = { source: 'catalog', schema, version: own.info.version };
      if (masterSource && official.error !== 'offline') warnings.push(masterWarning('masterFallback', { schema, version: own.info.version, reason: official.error ?? '?' }));
    } else {
      const mixed = schema ? otherMaster(candidates, schema) : null;
      if (mixed) {
        master = mixed.m.raw ? { raw: mixed.m.raw } : { data: mixed.m.data() }; masterSha = mixed.m.sha();
        masterUsed = { source: 'catalog', schema: mixed.info.schema, version: mixed.info.version };
      } else if (masters.length) warnings.push(masterWarning('masterSchema', { schema: schema ?? '?' }));
      else warnings.push(masterWarning('masterMissing'));
    }
  }

  const signatures = [];
  const productData = { manufacturers: [] };
  const ours = new Map();
  for (const name of written.keys()) { const mm = MANUFACTURER_FILE.exec(name); if (mm && !ours.has(mm[1])) ours.set(mm[1], folderOf(written, mm[1])); }
  for (const w of written.values()) { await maybePause(); w.sha(); }
  for (const [m, files] of ours) {
    await maybePause();
    const sig = shared ? null : signaturesAtStart.get(m);
    const list = sig && byMaker.signedFiles(m, sig);
    const signed = list && new Map(list.map((f) => [f.name, { size: f.size, sha: () => f.sha256, zipName: zipNameKey(f.name, f.cp437) }]));
    const valid = !!signed && sameFolder(files, signed);
    if (valid) signatures.push({ name: `${m}.signature`, data: sig });
    const state = valid ? 'unchanged' : [...files.keys()].some((n) => rewrittenNames.has(n)) ? 'migrated' : signed ? 'changed' : 'unsigned';
    productData.manufacturers.push({ id: m, state, signature: valid, ...(state === 'changed' && { files: folderDiff(files, signed) }) });
  }

  progress({ step: 'pack' });
  await pause();
  const prjInfo = child(child(child(parseXml(outFiles.get('project.xml').text), 'KNX'), 'Project'), 'ProjectInformation')?.attrs ?? {};
  const outer = [];
  if (master) outer.push({ name: 'knx_master.xml', ...master });
  outer.push(...signatures);
  if (ets6Folder) outer.push(...productEntries);
  const ownInfo = ets6Class ? null : outerFiles.find((n) => /^P-[0-9A-Fa-f]{4}\.info$/.test(n));
  const readInfo = (bytes) => bytes && parseJson(Buffer.from(bytes.toString('utf8').replace(/^\uFEFF/, '')));
  if (ets6Class || (ownInfo && (folder || readInfo(paths.readRaw(`outer/${ownInfo}`))?.IsPasswordProtected))) {
    const name = prjInfo.Name ?? project.name;
    const origInfo = ownInfo === `${projectId}.info` ? paths.readRaw(`outer/${ownInfo}`) : null;
    const old = readInfo(origInfo);
    const keepOrig = old?.ProjectName === name && !old.IsPasswordProtected;
    outer.push({ name: `${projectId}.info`, data: keepOrig ? origInfo : Buffer.from(infoText(prjInfo.Guid ?? ids.guid, name, !!zipPassword), 'utf8') });
  }
  if (folder) {
    if (shared && Object.keys(appIdMap).length) for (const e of innerEntries) if (e.data && /\.xml$/i.test(e.name)) e.data = Buffer.from(applyIdMap(e.data.toString('utf8'), appIdMap), 'utf8');
    for (const e of innerEntries) if (!e.name.endsWith('/') && e.data) outer.push({ name: `${projectId}/${e.name}`, data: e.data, ...(e.cp437 && { cp437: true }) });
  } else {
    outer.push({ name: `${projectId}.zip`, raw: { method: 0, crc: zlib.crc32(inner) >>> 0, size: inner.length, data: inner } });
  }
  if (!ets6Folder) outer.push(...productEntries);
  const named = outer.map((e) => (ASCII.test(e.name) ? { ...e, cp437: true } : e));
  const outerEntries = ets6Folder ? withFolderEntries(named) : named;
  const outerOpts = ets6Folder ? { date: new Date(now) } : undefined;
  const parts = [];
  const out = sink ?? { write: (b) => { parts.push(b); } };
  let outSize = 0;
  const counting = { write: (b) => { outSize += b.length; out.write(b); } };
  if (writeOuter) counting.write(Buffer.from(writeOuter(outerEntries, outerOpts)));
  else await writeZipStreaming(outerEntries, counting, { ...outerOpts, pause: maybePause });
  await pause();
  const expected = new Map();
  for (const [n, w] of written) { await maybePause(); expected.set(n, { size: w.size, sha: w.sha() }); }
  if (master) expected.set('knx_master.xml', { size: null, sha: masterSha });
  for (const sg of signatures) expected.set(sg.name, { size: sg.data.length, sha: sha256(sg.data) });
  if (folder) {
    for (const e of innerEntries) if (!e.name.endsWith('/') && e.data) expected.set(`${projectId}/${e.name}`, { size: e.data.length, sha: sha256(e.data) });
  } else expected.set(`${projectId}.zip`, { size: inner.length, sha: sha256(inner) });
  const buffer = sink ? null : Buffer.concat(parts);
  parts.length = 0;
  const vs = sink ? await sink.verifySource() : bufferSource(buffer);
  let verified;
  try { verified = await verifyArchive(vs, expected, { isProduct: (n) => MANUFACTURER_FILE.test(n) || n === 'knx_master.xml' || /^M-[0-9A-Fa-f]{4}\.signature$/.test(n), pause: maybePause }); } finally { vs.close?.(); }
  const report = { warnings, productData, master: masterUsed, ...(shared && { share: shared.counts }), counts: { ...xml.counts, products: catalogIndex.length, productFiles: productEntries.length, signatures: signatures.length, verifiedFiles: verified } };
  log(`${project.name}: Projekt ${shared ? 'geteilt' : 'exportiert'} – ${xml.counts.devices} Geräte, ${productEntries.length} Produktdateien, ${(outSize / 1e6).toFixed(1)} MB (${Date.now() - started} ms)`);
  return { buffer, size: outSize, fileName: exportFileName(project.name), projectId, report };
}

export function translateExportReport(report, t) {
  const line = (m) => {
    const params = { manufacturer: m.id, files: shown(m.files ?? []) };
    const text = {
      unchanged: N_('Produktdaten von {manufacturer} unverändert – Herstellersignatur übernommen.'),
      changed: N_('Produktdaten von {manufacturer} verändert oder zusammengeführt (Dateien: {files}) – Herstellersignatur entfällt.'),
      unsigned: N_('Produktdaten von {manufacturer} ohne Herstellersignatur: das Original war nicht signiert, oder sie wurden danach im Projekt verändert.'),
    }[m.state];
    return { manufacturer: m.id, state: m.state, signature: !!m.signature, ...(m.files && { files: m.files }), message: text ? t(text, params) : null };
  };
  return {
    counts: report.counts,
    warnings: report.warnings.map(({ code, text, params }) => ({ code, message: t(text, params ?? undefined), ...(params && { params }) })),
    productData: {
      manufacturers: (report.productData?.manufacturers ?? []).map(line),
    },
  };
}

const tunnelAddressOf = (x, s) => {
  const m = /^(\d+\.\d+)\.\d+$/.exec(x.address ?? '');
  return m && Number.isInteger(s.address) ? `${m[1]}.${s.address}` : null;
};
export async function keyringSource({ projects, catalog = null, prj, t = (s) => s } = {}) {
  const project = projects.getProject(prj);
  const owners = project.devices.flatMap((x) => (x.ets?.id ? tunnelsOf(x).map((s, index) => ({ etsId: x.ets.id, ia: tunnelAddressOf(x, s), bus: s.bus, index, device: x.id })).filter((o) => o.ia && o.bus) : []));
  const { files, model, project: exported } = await exportKnxproj({ projects, catalog, prj, t, xmlOnly: true });
  const installation = files.find((f) => /^\d+\.xml$/.test(f.name));
  const byEts = new Map(exported.devices.filter((x) => x.ets?.id).map((x) => [x.ets.id, x]));
  const canSend = (etsId, attrs) => {
    const dv = byEts.get(etsId);
    const flags = dv?.appId ? (() => { const cs = model(dv)?.coms; return cs?.[resolveModelKey(cs, `${dv.appId}_${splitComObjectRef(attrs.RefId).ref}`)]; })()?.flags : null;
    const on = (attr, key) => (attrs[attr] === 'Enabled' ? true : attrs[attr] === 'Disabled' ? false : !!flags?.[key]);
    return on('CommunicationFlag', 'c') && on('TransmitFlag', 't');
  };
  return { project, installation, owners, canSend };
}
export const keyringFileName = (project, suffix) => `${String(project.name ?? 'Projekt').replace(/[\\/:*?"<>|]/g, '_')}${suffix}.knxkeys`;
export const keyringCreated = (now) => new Date(now).toISOString().replace(/\.\d+Z$/, '');

export async function exportTunnelKeyring({ projects, catalog = null, prj, dev, index, password, t = (s) => s, now = new Date(), random } = {}) {
  checkKeyringPassword(password);
  projects.getTunnelPassword(prj, dev, index);
  const { project, installation, owners, canSend } = await keyringSource({ projects, catalog, prj, t });
  const d = project.devices.find((x) => x.id === dev);
  const i = +index;
  const slot = tunnelsOf(d)[i];
  const own = tunnelAddressOf(d, slot);
  if (!own || !d.ets?.id) throw new StoreError(409, N_('Der Tunnel braucht eine physikalische Adresse – ohne sie gibt es keinen Schlüsselbund.'), { code: 'keyringAddress' });
  const userId = projects.tunnelUserOfSlot(prj, dev, i) ?? i + 2;
  const data = tunnelKeyringData(installation.text, { target: { etsId: d.ets.id, ia: own, bus: slot.bus, index: i, userId }, owners, canSend });
  if (data.error) throw new StoreError(409, N_('Der Tunnel braucht eine physikalische Adresse – ohne sie gibt es keinen Schlüsselbund.'), { code: 'keyringAddress' });
  const buffer = buildKeyring({ project: String(project.name ?? '').slice(0, 50), createdBy: 'OpenKNX Editor', ...data }, { password, created: keyringCreated(now), ...(random && { random }) });
  return { buffer, fileName: keyringFileName(project, `-${own}`) };
}
export function checkKeyringPassword(password) {
  if (typeof password !== 'string' || !password.length) throw new StoreError(400, N_('Das Passwort darf nicht leer sein.'));
  if (password.length > KEYRING_FILE_PASSWORD_MAX) throw new StoreError(400, N_('Das Passwort ist zu lang.'));
}

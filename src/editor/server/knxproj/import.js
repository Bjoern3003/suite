import v8 from 'node:v8';
import path from 'node:path';
import crypto from 'node:crypto';
import { openContainer, readModel } from './read.js';
import { decodeText } from './container.js';
import { readProductData, entryHead } from './products.js';
import { hashRaw } from './zip-stream.js';
import { StoreError } from '../store/projects.js';
import { unreadableError } from '../store/read-safe.js';
import { mapStable } from '../store/projects/derive.js';
import { appSummary, productKey, stampOfEntry } from '../store/projects/product-index.js';
import { activeEntries, comEntries, treeField } from '../store/projects/com-facts.js';
import { readKnxprod, localize, appLang } from '../../../shared/core/knxprod.js';
import { initialValues } from '../../../shared/core/logic.js';
import { etsDeviceLabel } from '../../../shared/core/knxproj-import.js';
import { importDeviceValues, importDeviceLinks, paramLabel, repairColorParameters } from '../../../shared/core/knxproj-values.js';
import { deviceModelOf } from '../../../shared/core/knxproj-device-model.js';
import { createInstanceCache } from '../../../shared/core/instances.js';
import { N_ } from '../../../shared/core/i18n.js';
import { ETS5_SCHEMA, ETS6_SCHEMA, upgradeTarget } from '../../../shared/core/schema-caps.js';
import { UNSUPPORTED_MEDIUM, unsupportedMedia, unsupportedMediaList } from '../../../shared/core/topology-media.js';
import { effectiveCharset, charsetLabel } from '../../../shared/core/charset.js';
import { projectEtsApps } from '../../../shared/core/etsapp.js';
import { nodeCodec } from './codec.js';
import { retitleXmlBytes } from './retitle.js';
import { rewriteProjectId } from '../../../shared/core/knxproj-write.js';
import { colorBytesMatch, colorCandidatesByDevice, repairColorBytesByDevice } from './color-repair.js';
import { dropHistoryEntries } from '../../core/knxproj-history.js';
import { checkProductData, hasProjectSignature } from '../../../shared/core/product-check.js';
import { checkModuleInstances } from '../../core/module-instances.js';
import { fullValues } from '../../../shared/core/upgrade.js';
import { isCp437Name } from '../../../shared/core/knxproj-container.js';
import { FIXED_NAMES, namesInXml, renamesInXml, unnamedNote } from '../store/projects/project-names.js';
import { MASTER_MAX_BYTES } from '../../../shared/core/knxproj-master.js';

const tick = () => new Promise((resolve) => setImmediate(resolve));
const YIELD_MS = 40;
const NAME_MAX = 200;
function factsOf(model, values, appId, keys, full, lang) {
  const all = full ?? fullValues(model, values);
  return { coms: comEntries(model, values, appId, keys, all), ...treeField(model, all, appId, lang) };
}
const isDiskError = (e) => /^E[A-Z0-9]+$/.test(e?.code ?? '') || e?.extra?.code === 'productsUnreadable';
async function hashedStreaming(container, name) {
  try {
    const raw = container.raw?.(name);
    if (!raw || (raw.method !== 0 && raw.method !== 8)) return null;
    const sums = await hashRaw(raw);
    return sums.size === raw.size && sums.crc === (raw.crc >>> 0) ? sums : null;
  } catch { return null; }
}
const sha256Of = (data) => crypto.createHash('sha256').update(data).digest('hex');

export function safePath(base, name) {
  if (typeof name !== 'string' || !name || /[\0-\x1f]/.test(name)) return null;
  const parts = name.replace(/\\/g, '/').split('/');
  if (name.startsWith('/') || /^[A-Za-z]:/.test(name) || parts.some((p) => p === '..' || p === '.' || p === '')) return null;
  return path.join(base, ...parts);
}

const dropHistoryEntriesBytes = (bytes) => {
  if (!bytes.includes('<HistoryEntries')) return bytes;
  const { text, removed } = dropHistoryEntries(bytes.toString('utf8'));
  return removed ? Buffer.from(text, 'utf8') : bytes;
};
const writeFile = (stage, sub, name, data) => !!safePath(path.join(stage.rawDir, sub), name) && stage.writeRaw(`${sub}/${name.replace(/\\/g, '/')}`, data);
const writeOuterFile = (stage, name, data, cp437) => stage.writeOuter(name.replace(/\\/g, '/'), data, cp437);

function openOrExplain(buffer, password) {
  try {
    return openContainer(buffer, { password });
  } catch (e) {
    if (e instanceof StoreError && (e.extra?.code === 'notZip' || e.extra?.code === 'noProject')) {
      throw new StoreError(400, 'Keine ETS-Projektdatei (.knxproj): {detail}', { code: e.extra.code }, { detail: { text: e.text, params: e.params } });
    }
    throw e;
  }
}

const XML_ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
export function appNameOf(container, file) {
  try {
    const head = file ? container.text(file).slice(0, 65536) : '';
    const name = /<ApplicationProgram\s[^>]*?\bName="([^"]*)"/.exec(head)?.[1] ?? '';
    return name.replace(/&(amp|lt|gt|quot|apos);/g, (_, e) => XML_ENT[e]);
  } catch {
    return '';
  }
}

const unreadable = () => unreadableError('importFileUnreadable', N_('Eine eben geschriebene Produktdatei ist nicht lesbar – der Import wurde abgebrochen, es wurde kein Projekt angelegt. Bitte später erneut versuchen.'));

export async function importKnxproj({ projects, buffer, upload, password, fileName = 'projekt.knxproj', log = () => {}, progress = () => {}, signal, mode, target, allowSameId = false, factsGuard, allowUnsupportedMedia = false, adoptMaster = true, raiseOld = false, t } = {}) {
  if (!buffer?.length && !upload?.size) throw new StoreError(400, 'Keine Datei empfangen.');
  const started = Date.now();
  const mem = (what) => { const m = process.memoryUsage(); log(`${fileName}: ${what} – rss ${Math.round(m.rss / 1048576)} MiB, heap ${Math.round(m.heapUsed / 1048576)} MiB`); };
  let lastStep = null;
  const stepped = (x) => { if (x?.step && x.step !== lastStep) { lastStep = x.step; mem(`Schritt ${x.step}`); } progress(x); };
  mem('Import gestartet');
  try { projects.relieveMemory?.('import', mode === 'overwrite' ? target : undefined); } catch { }
  const prep = await prepare({ projects, buffer, upload, password, fileName, log, progress: stepped, signal, mode, target, allowSameId, factsGuard, allowUnsupportedMedia });
  const { stage } = prep;
  try {
    mem('Ableiten und Anlegen');
    const result = await stage.commit(prep.summaries, prep.commitOptions).catch((e) => { throw e?.extra?.code === 'productsUnreadable' ? unreadable() : e; });
    log(`${fileName}: Projekt importiert – ${prep.counts.devices} Geräte, ${prep.counts.groupAddresses} Gruppenadressen, ${prep.counts.applications} Applikationen (${Date.now() - started} ms)`);
    mem('Import beendet');
    if (adoptMaster && prep.masterData) projects.adoptMaster?.(prep.masterData, { log });
    const project = raiseOld ? await raiseImported(projects, result, prep.report, { t, log }) : result;
    return { project, report: prep.report };
  } catch (e) {
    stage.abort();
    throw e;
  }
}

async function raiseImported(projects, result, report, { t, log }) {
  const from = result?.etsSchema;
  const to = upgradeTarget(from);
  if (to === null || from === ETS5_SCHEMA || from === ETS6_SCHEMA || !result?.id) return result;
  try {
    await projects.upgradeSchema(result.id, { to, t, checkpoint: false });
    report.infos.push({ code: 'schemaRaised', text: N_('Das Projekt wurde beim Import von Schema {from} auf {to} angehoben. Das Anheben bildet die Umwandlung der ETS nach; dass das Projekt in jedem Punkt identisch arbeitet, ist nicht garantiert. Mit einer lizenzierten ETS angehoben ist vorzuziehen.'), params: { from, to } });
    return await projects.getProject(result.id);
  } catch (e) {
    log(`Anheben beim Import nicht möglich: ${e?.message ?? e}`);
    report.warnings.push({ code: 'schemaRaiseFailed', text: N_('Das Projekt konnte beim Import nicht von Schema {from} auf {to} angehoben werden ({reason}) – es bleibt in Schema {from}; „Schema anheben“ holt das nach.'), params: { from, to, reason: e instanceof StoreError ? e.message : String(e?.message ?? e) } });
    return result;
  }
}

function leanCatalog(deviceApp, builtOk) {
  return { deviceApp: (D) => deviceApp(D, builtOk) };
}

async function prepare(args) {
  const source = args.buffer?.length ? null : args.upload.source();
  try { return await prepareFrom({ ...args, source }); } finally { source?.close(); }
}
async function prepareFrom({ projects, buffer: given, source, password, fileName, log, progress, signal, mode, target, allowSameId, factsGuard, allowUnsupportedMedia }) {
  const check = () => { if (signal?.aborted) throw new StoreError(409, 'Import abgebrochen – es wurde kein Projekt angelegt.', { code: 'cancelled' }); };
  let last = Date.now();
  const pause = async () => { await tick(); last = Date.now(); check(); };
  const soon = () => (Date.now() - last >= YIELD_MS ? pause() : null);
  progress({ step: 'decrypt' });
  await pause();
  const container = openOrExplain(given ?? source, password);
  progress({ step: 'decrypt', info: { encrypted: !!container.projects[0]?.encrypted } });
  progress({ step: 'read' });
  await pause();
  const { project: etsProject, model } = readModel(container);
  if (!etsProject.files.includes('project.xml')) throw new StoreError(400, N_('Die Projektdatei „project.xml“ fehlt in der .knxproj – das Projekt lässt sich nicht importieren.'), { code: 'projectXmlMissing' });
  if (!allowUnsupportedMedia) {
    const bad = unsupportedMedia(model.installations);
    if (bad.length) throw new StoreError(400, UNSUPPORTED_MEDIUM, { code: 'mediumUnsupported' }, { lines: unsupportedMediaList(bad) });
  }
  const etsId = String(model.projectId ?? etsProject.id).toUpperCase();
  const fileEncrypted = !!(container.projects[0]?.encrypted && password);
  const planFor = () => {
    if (allowSameId) return { kind: 'new', matches: [] };
    const p = projects.importPlan({ etsId, mode, target });
    if (p.kind === 'overwrite') projects.assertOverwriteAllowed(p.target, fileEncrypted);
    return p;
  };
  const firstPlan = planFor();
  const pd = readProductData(container);
  progress({ step: 'products', done: 0, total: pd.apps.size });
  await pause();
  const stage = projects.stageImport();
  try {
    stage.setProject(String(model.projectId ?? etsProject.id));
    if (container.projects[0]?.encrypted && password) stage.encrypt(password, firstPlan.kind === 'overwrite' && projects.lockState(firstPlan.target).encrypted ? { like: firstPlan.target } : {});
    const warnings = [];
    const notMapped = [];
    const infos = [];
    const warn = (code, text, params = null) => warnings.push({ code, text, params });
    const keep = (code, text, params = null) => notMapped.push({ code, text, params });
    for (const r of model.report) if (r.code !== 'spaceType') (r.code === 'unknownElement' ? notMapped : warnings).push(r);
    const productCheck = checkProductData({ names: container.names, text: container.text, head: (n, max) => entryHead(container, n, max) }, { signatureInfo: hasProjectSignature(container) });
    warnings.push(...productCheck.warnings);

    const nameOf = (name) => pd.zipNameRepairs?.get(name)?.name ?? name;
    const cp437Of = (name) => !!(pd.zipNameRepairs?.get(name)?.cp437 || isCp437Name(container.entry(name)));
    const built = new Map();
    const inKnxprod = new Set();
    const masterKept = !!container.master && writeOuterFile(stage, container.master, container.read(container.master));
    for (const appId of [...pd.apps.keys()].sort()) {
      const names = await pd.filesFor(appId);
      const files = names.map((from) => ({ from, name: nameOf(from), cp437: cp437Of(from), raw: () => container.raw(from) }));
      const refused = await stage.addProduct({ appId, files, pause: soon });
      built.set(appId, { pid: productKey(appId), files: names.filter((f) => !refused.has(f)) });
      progress({ step: 'products', done: built.size });
      await pause();
    }

    progress({ step: 'structure' });
    await pause();
    const deviceApp = (D) => pd.deviceApp(D, built);
    const earlyCopyId = firstPlan.kind === 'copy' ? projects.newEtsProjectId({ id: '', imported: { projectId: etsId } }) : null;
    const copyFrom = String(model.projectId ?? etsProject.id);
    const s = mapStable(model, deviceApp, earlyCopyId ? { ets: (x) => rewriteProjectId(x, copyFrom, earlyCopyId) } : {});
    warnings.push(...s.report.warnings);
    notMapped.push(...s.report.notMapped);
    infos.push(...s.report.infos);
    progress({ step: 'structure', info: { areas: s.counts.areas ?? 0, lines: s.counts.lines ?? 0, spaces: s.counts.spaces ?? 0, groupAddresses: s.counts.groupAddresses ?? 0 } });

    const summaries = new Map();
    const byApp = new Map();
    for (const x of s.devices) if (x.device.appId) (byApp.get(x.device.appId) ?? byApp.set(x.device.appId, []).get(x.device.appId)).push(x);
    const linksById = {};
    const primed = [];
    const colorPlan = new Map();
    let colorBytes = null;
    const colorBytesOf = () => {
      if (!colorBytes) {
        colorBytes = new Map();
        for (const name of etsProject.files) if (/^\d+\.xml$/.test(name)) for (const [id, list] of colorCandidatesByDevice(etsProject.read(name))) colorBytes.set(id, [...(colorBytes.get(id) ?? []), ...list]);
      }
      return colorBytes;
    };
    const factItems = [];
    const totals = { parameterValues: 0, matchedValues: 0, appliedValues: 0, storedValues: 0, unknownValues: 0, unknownValueDevices: 0, comObjects: 0, linkedComs: 0, links: 0, overrides: 0 };
    const readApps = new Map();
    let devicesDone = s.devices.filter((x) => !x.device.appId).length;
    progress({ step: 'devices', done: devicesDone, total: s.devices.length, info: { values: 0 } });
    await pause();
    const processApp = async (appId, b) => {
      let parsed = null;
      let readable = false;
      const devs = byApp.get(appId) ?? [];
      let src;
      try { src = stage.readProduct(b.pid, appId); } catch { throw unreadable(); }
      try {
        parsed = readKnxprod(src, { assets: false, appId }).find((a) => a.id === appId) ?? null;
        if (!parsed) throw new Error('Applikation nicht in der Produktdatei');
        const { file } = pd.apps.get(appId);
        const refsGiven = pd.refsFound(appId);
        summaries.set(nameOf(file), { stamp: stampOfEntry(container.raw(file)), ...(refsGiven && { refs: [...refsGiven] }), ...appSummary(parsed, model.schema?.version) });
        if (!devs.length) parsed = null;
        else {
          stage.primeParInfluence?.({ pid: b.pid, appId, template: parsed });
        }
        readable = true;
        for (const f of b.files) inKnxprod.add(f);
        readApps.set(appId, { pid: b.pid });
      } catch (e) {
        if (isDiskError(e)) throw unreadable();
        log(`${fileName}: Applikation ${appId} nicht lesbar: ${e?.message ?? e}`);
        stage.dropProduct(b.pid);
      }
      src = null;
      if (!readable) {
        warn('appUnreadable', N_('Applikation „{app}“ konnte nicht gelesen werden – unverändert aufbewahrt, ihre Geräte ohne Applikation übernommen.'),
          { app: appNameOf(container, pd.apps.get(appId)?.file) || devs[0]?.device.product?.text || devs[0]?.device.name || '' });
        for (const { device } of devs) { delete device.pid; delete device.appId; delete device.coms; }
        devicesDone += devs.length;
        progress({ step: 'devices', done: devicesDone });
        await pause();
        return;
      }
      if (!devs.length) { await pause(); return; }
      await soon();
      const m = localize(parsed, parsed.defaultLanguage);
      const wantLang = appLang(parsed, 'de-DE');
      let mf = wantLang === parsed.defaultLanguage ? m : localize(parsed, wantLang);
      const cacheM = createInstanceCache({ max: 8 });
      const cacheF = mf === m ? cacheM : createInstanceCache({ max: 8 });
      const nComs = Object.keys(mf.coms ?? {}).length;
      const withFacts = factsGuard ? !!factsGuard({ appId, coms: nComs }) : process.memoryUsage().heapUsed + nComs * 20_000 < v8.getHeapStatistics().heap_size_limit * 0.4;
      if (!withFacts) mf = null;
      const stamp = stage.appStamp(b.pid, appId);
      parsed = null;
      for (const { device, ets } of devs) {
        let dm = deviceModelOf(m, ets, cacheM);
        const trial = (ets.parameters ?? []).map((p) => ({ ...p }));
        let colorFixed = repairColorParameters(dm, trial);
        if (colorFixed.length) {
          const before = (ets.parameters ?? []).filter((p, i) => p.value !== trial[i].value).map((p) => ({ refId: p.refId, value: p.value }));
          if (colorBytesMatch(colorBytesOf().get(ets.id), before)) {
            (ets.parameters ?? []).forEach((p, i) => { p.value = trial[i].value; });
            colorPlan.set(ets.id, colorFixed);
            dm = deviceModelOf(m, ets, cacheM);
          } else {
            warn('colorValuesKept', N_('Gerät „{device}“: Farbwerte in einer Schreibweise, die die ETS beim Speichern ablehnt, konnten nicht sicher ins Format der ETS gebracht werden und bleiben unverändert.'), { device: etsDeviceLabel(ets, device.name || device.product?.text || '') });
            colorFixed = [];
          }
        }
        const defaults = initialValues(dm);
        const { charset } = effectiveCharset(dm, { project: { charset: s.charset } });
        const label = etsDeviceLabel(ets, device.name || device.product?.text || '');
        const v = importDeviceValues(dm, ets, { defaults, charset });
        const l = importDeviceLinks(dm, appId, ets, s.gaIds);
        if (Object.keys(l.links).length) { device.links = l.links; linksById[device.id] = l.links; }
        let full = null;
        const fullOf = () => (full ??= fullValues(dm, v.values));
        if (stamp) {
          stage.aside(`p-${device.id}`, JSON.stringify({ values: v.values, links: l.links, v, l }));
          primed.push({ id: device.id, stamp });
          let active;
          try { const pm = m?.template ? cacheM.get(m, v.values) : dm; active = activeEntries(pm, v.values, pm === dm ? defaults : undefined); } catch { active = undefined; }
          if (withFacts || active) {
            stage.aside(`f-${device.id}`, JSON.stringify({ id: device.id, pid: b.pid, appId, lang: 'de-DE', values: v.values, ...(active && { active }),
              ...(withFacts && factsOf(mf === m ? dm : deviceModelOf(mf, ets, cacheF), v.values, appId, Object.keys(l.links), mf === m ? fullOf() : undefined, wantLang)) }));
            factItems.push({ id: device.id });
          }
        }
        totals.parameterValues += v.stats.instances;
        totals.matchedValues += v.stats.matched;
        totals.appliedValues += v.stats.applied;
        totals.storedValues += Object.keys(v.values).length;
        totals.comObjects += l.stats.instances;
        totals.linkedComs += l.stats.linkedComs;
        totals.links += l.stats.links;
        totals.overrides += l.stats.overrides;
        if (v.stats.unknown) { totals.unknownValues += v.stats.unknown; totals.unknownValueDevices++; }
        for (const w of v.warnings) {
          warn('textWarnings', N_('Gerät „{device}“: Textwert von „{parameter}“ passt nicht ins Parameterfeld bzw. in den Zeichensatz {charset} – übernommen und markiert, im Speicherabbild gekürzt.'),
            { device: label, parameter: paramLabel(dm, v.values, w.ref), charset: charsetLabel(charset) });
        }
        for (const w of v.outside) {
          const params = { device: label, parameter: paramLabel(dm, v.values, w.ref), value: w.value, reason: w.reason, reasonParams: w.reasonParams ?? null };
          if (w.effective !== undefined) warn('outsideValues', N_('Gerät „{device}“: „{parameter}“ hat den Wert „{value}“, den die Applikation nicht vorsieht ({reason}) – die Applikation setzt stattdessen „{effective}“, der gespeicherte Wert bleibt in der Datei.'), { ...params, effective: w.effective });
          else warn('outsideValues', N_('Gerät „{device}“: „{parameter}“ hat den Wert „{value}“, den die Applikation nicht vorsieht ({reason}) – übernommen wie gespeichert.'), params);
        }
        for (const w of v.invalid) {
          warn('invalidValues', N_('Gerät „{device}“: „{parameter}“ hat den Wert „{value}“, den die Applikation nicht lesen kann ({reason}) – nicht übernommen, unverändert aufbewahrt.'),
            { device: label, parameter: paramLabel(dm, v.values, w.ref), value: w.value, reason: w.reason, reasonParams: w.reasonParams ?? null });
        }
        if (l.stats.unknownCom) {
          warn('unknownComs', l.stats.unknownCom === 1
            ? N_('Gerät „{device}“: 1 Kommunikationsobjekt fehlt in der Applikation – seine Verknüpfungen bleiben unverändert aufbewahrt.')
            : N_('Gerät „{device}“: {count} Kommunikationsobjekte fehlen in der Applikation – ihre Verknüpfungen bleiben unverändert aufbewahrt.'),
          { device: label, count: l.stats.unknownCom });
        }
        if (colorFixed.length) {
          infos.push({ code: 'colorValuesRepaired', text: colorFixed.length === 1
            ? N_('Gerät „{device}“: 1 Farbwert in einer Schreibweise, die die ETS beim Speichern ablehnt, wurde ins Format der ETS gebracht („RRGGBB“).')
            : N_('Gerät „{device}“: {count} Farbwerte in einer Schreibweise, die die ETS beim Speichern ablehnt, wurden ins Format der ETS gebracht („RRGGBB“).'),
          params: { device: label, count: colorFixed.length } });
        }
        const mc = checkModuleInstances(dm, ets);
        if (mc.repacked.length) {
          const count = new Set(mc.repacked.map((x) => x.id)).size;
          infos.push({ code: 'moduleArgumentsRepacked', text: count === 1
            ? N_('Gerät „{device}“: Bei 1 Modul-Instanz weichen die Allocator-Argumente von den gepackten Werten ab – sie werden beim Speichern neu gepackt (wie ETS6), die Werte der Datei bleiben bis dahin unverändert.')
            : N_('Gerät „{device}“: Bei {count} Modul-Instanzen weichen die Allocator-Argumente von den gepackten Werten ab – sie werden beim Speichern neu gepackt (wie ETS6), die Werte der Datei bleiben bis dahin unverändert.'),
          params: { device: label, count } });
        }
        if (mc.mismatched.length) {
          const count = new Set(mc.mismatched.map((x) => x.id)).size;
          warn('moduleInstances', count === 1
            ? N_('Gerät „{device}“: 1 Modul-Instanz weicht von der Berechnung ab (Argumente bzw. vorhandene Instanzen) – es gilt die berechnete, die Werte der Datei bleiben unverändert aufbewahrt.')
            : N_('Gerät „{device}“: {count} Modul-Instanzen weichen von der Berechnung ab (Argumente bzw. vorhandene Instanzen) – es gelten die berechneten, die Werte der Datei bleiben unverändert aufbewahrt.'),
          { device: label, count });
        }
        const ae = dm.allocatorErrors?.[0];
        if (ae) {
          const strip = (id) => (typeof id === 'string' && dm.id && id.startsWith(`${dm.id}_`) ? id.slice(dm.id.length + 1) : String(id));
          warn('allocatorOverflow', N_('Gerät „{device}“: Allocator „{allocator}“ ist überschritten – die Instanz „{instance}“ und weitere passen nicht mehr in den Bereich; die Werte der Datei bleiben unverändert aufbewahrt.'),
            { device: label, allocator: strip(ae.allocator), instance: strip(ae.instance) });
        }
        if (l.stats.missingGa) warn('missingLinks', l.stats.missingGa === 1
          ? N_('Gerät „{device}“: 1 Verknüpfung mit einer nicht übernommenen Gruppenadresse – unverändert aufbewahrt.')
          : N_('Gerät „{device}“: {count} Verknüpfungen mit nicht übernommenen Gruppenadressen – unverändert aufbewahrt.'), { device: label, count: l.stats.missingGa });
        progress({ step: 'devices', done: ++devicesDone, info: { values: totals.appliedValues } });
        await soon();
      }
      await pause();
    };
    for (const [appId, b] of built) await processApp(appId, b);
    for (const { device, ets } of s.devices) {
      if (device.appId) continue;
      totals.parameterValues += ets.parameters.length;
      totals.comObjects += ets.comObjects.length;
    }
    if (totals.unknownValues) {
      keep('unknownParameters', totals.unknownValueDevices === 1
        ? (totals.unknownValues === 1
          ? N_('1 gespeicherter Parameterwert an 1 Gerät gehört zu einem Parameter, den es in seiner Applikation nicht gibt (von der ETS mitgeführte Altwerte, z. B. aus einer früheren Version) – nicht übernommen, unverändert aufbewahrt.')
          : N_('{count} gespeicherte Parameterwerte an 1 Gerät gehören zu Parametern, die es in seiner Applikation nicht gibt (von der ETS mitgeführte Altwerte, z. B. aus einer früheren Version) – nicht übernommen, unverändert aufbewahrt.'))
        : N_('{count} gespeicherte Parameterwerte an {devices} Geräten gehören zu Parametern, die es in deren Applikation nicht gibt (von der ETS mitgeführte Altwerte, z. B. aus einer früheren Version) – nicht übernommen, unverändert aufbewahrt.'),
      { count: totals.unknownValues, devices: totals.unknownValueDevices });
    }

    progress({ step: 'devices', done: s.devices.length });
    check();
    progress({ step: 'save', cancellable: false });
    await tick();

    const named = new Map(etsProject.files.filter((f) => /^(?:project|\d+)\.xml$/.test(f)).flatMap((f) => namesInXml(decodeText(etsProject.read(f)))).map((n) => [n.toLowerCase(), n]));
    const unnamed = etsProject.files.filter((n) => !n.endsWith('/') && !FIXED_NAMES.includes(n.toLowerCase()) && !named.has(n.toLowerCase()));
    if (unnamed.length) log(`${fileName}: ${unnamedNote(unnamed, stage.encrypted)}`);
    const deferred = new Set();
    const storedName = (name) => named.get(name.toLowerCase()) ?? name;
    const rawBytes = (name) => {
      const data = etsProject.read(name);
      if (name === 'project.xml') return dropHistoryEntriesBytes(data);
      if (/^\d+\.xml$/.test(name)) return repairColorBytesByDevice(data, colorPlan).bytes;
      return data;
    };
    for (const name of etsProject.files) {
      const later = (firstPlan.kind === 'copy' && (name === 'project.xml' || /^\d+\.xml$/.test(name))) || storedName(name).includes(copyFrom);
      if (later) {
        if (!safePath(path.join(stage.rawDir, 'project'), storedName(name))) warn('unsafeName', N_('Eintrag „{entry}“ hat einen ungültigen Namen – nicht übernommen.'), { entry: name });
        else deferred.add(name);
        continue;
      }
      const data = rawBytes(name);
      const ok = writeFile(stage, 'project', storedName(name), data);
      if (!ok) warn('unsafeName', N_('Eintrag „{entry}“ hat einen ungültigen Namen – nicht übernommen.'), { entry: name });
      if (ok && name.toLowerCase() === 'project.jpg') stage.writeCover(data);
    }
    const etsApps = projectEtsApps(etsProject.files, (n) => etsProject.read(n), { codec: nodeCodec, idOf: stage.productId });
    for (const file of etsApps.unreadable) keep('etsAppUnreadable', N_('Projektdatei „{file}“ ist keine lesbare ETS App – unverändert aufbewahrt.'), { file });
    const projectEntry = new RegExp(`^${etsProject.id}(\\.zip$|/)`);
    let masterData = null;
    const signed = new Map(container.manufacturers.filter((m) => m.signature).map((m) => [m.id, { file: m.signature, files: [] }]));
    const signatureNames = new Set([...signed.values()].map((s) => s.file));
    for (const name of container.names) {
      if (projectEntry.test(name) || signatureNames.has(name)) continue;
      const list = signed.get(/^(M-[0-9A-Fa-f]{4})\//.exec(name)?.[1])?.files;
      const write = !inKnxprod.has(name);
      const isMaster = name === container.master;
      if (!write && !list && !isMaster) continue;
      if (list && !write && !isMaster) {
        const sums = await hashedStreaming(container, name);
        if (sums) {
          list.push({ name: nameOf(name), size: sums.size, sha256: sums.sha, ...(cp437Of(name) && { cp437: true }) });
          await soon();
          continue;
        }
      }
      let data = container.read(name);
      if (list) list.push({ name: nameOf(name), size: data.length, sha256: sha256Of(data), ...(cp437Of(name) && { cp437: true }) });
      if (isMaster && data.length <= MASTER_MAX_BYTES) masterData = data;
      if (write && !(masterKept && isMaster) && !writeOuterFile(stage, nameOf(name), data, cp437Of(name))) warn('unsafeName', N_('Eintrag „{entry}“ hat einen ungültigen Namen – nicht übernommen.'), { entry: name });
      data = null;
    }
    for (const [m, s] of signed) stage.signed(m, container.read(s.file), s.files);

    const counts = {
      ...s.counts, applications: readApps.size, ...(etsApps.apps.length && { etsApps: etsApps.apps.length }),
      devicesWithoutApplication: s.devices.filter((x) => !x.device.appId).length,
      ...totals,
    };
    const report = { counts, warnings, notMapped, infos, productData: productCheck.info };
    const base = fileName.replace(/\.knxproj$/i, '');
    const name = (s.name || etsProject.info?.ProjectName || base || 'Projekt').trim().slice(0, NAME_MAX) || 'Projekt';
    const now = new Date().toISOString();
    const plan = planFor();
    const copy = plan.kind === 'copy' ? { name: projects.uniqueCopyName(name), etsProjectId: earlyCopyId ?? projects.newEtsProjectId({ id: '', imported: { projectId: etsId } }), guid: crypto.randomUUID() } : null;
    if (copy) {
      stage.setProject(copy.etsProjectId);
      const renames = new Map();
      for (const name of etsProject.files) {
        if (name !== 'project.xml' && !/^\d+\.xml$/.test(name)) continue;
        deferred.delete(name);
        for (const [old, next] of renamesInXml(decodeText(etsProject.read(name)), copyFrom, copy.etsProjectId)) renames.set(old, next);
        const bytes = retitleXmlBytes(name === 'project.xml' ? dropHistoryEntriesBytes(etsProject.read(name)) : repairColorBytesByDevice(etsProject.read(name), colorPlan).bytes, { from: copyFrom, to: copy.etsProjectId, name: copy.name, guid: copy.guid, at: now });
        stage.writeRaw(`project/${name}`, bytes);
      }
      for (const name of deferred) writeFile(stage, 'project', renames.get(storedName(name)) ?? storedName(name), rawBytes(name));
    } else {
      for (const name of deferred) writeFile(stage, 'project', storedName(name), rawBytes(name));
    }
    const catalog = leanCatalog(pd.detach().deviceApp, readApps);
    return { stage, summaries, counts, report, masterData, commitOptions: { log, ...(plan.kind === 'overwrite' && { replace: plan.target }), catalog, ...(copy ? earlyCopyId === copy.etsProjectId : !earlyCopyId) && { links: linksById, primed, facts: factItems } } };
  } catch (e) {
    stage.abort();
    throw e;
  }
}

export function translateReport(report, t) {
  const tr = (list) => list.map(({ code, text, params }) => ({ code, message: t(text, params && 'reason' in params ? { ...params, reason: t(params.reason, params.reasonParams ?? undefined) } : params ?? undefined), ...(params && { params }) }));
  return { counts: report.counts, warnings: tr(report.warnings), notMapped: tr(report.notMapped), ...(report.infos?.length && { infos: tr(report.infos) }), ...(report.productData && { productData: tr(report.productData) }) };
}

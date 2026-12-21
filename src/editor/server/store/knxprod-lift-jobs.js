import fs from 'node:fs';
import AdmZip from '../../../shared/core/adm-zip-namen.js';
import { decodeText } from '../../../shared/core/knxproj-container.js';
import { liftProductPackage } from '../../../shared/core/knxproj-products-lift.js';
import { appIdOfPath } from '../../../shared/core/share-products.js';
import { convertProject, schemaOfXml } from '../../../shared/knx-convert/src/index.js';
import { emptyCounts, isEmptyBaggagesFile, translateInstallation } from '../../core/knxproj-ets6-import.js';
import { deflateRawEts } from '../knxproj/loaded-image.js';
import { applicationFactsOf, assembleKnxprod, baggageIndexOfKnxprod, convertKnxprodBuffer, earlyApplicationFile, liftApplicationFile, planKnxprod } from './knxprod-schema.js';
import { prepareCatalogFile, metaOfFiles, errorToPlain } from './catalog-prepare.js';
import { createZipWriter } from './zip-writer.js';

function writeChunks(file, chunks) {
  const fd = fs.openSync(file, 'w');
  try {
    for (const c of chunks) for (let at = 0; at < c.length;) at += fs.writeSync(fd, c, at, c.length - at);
  } finally { fs.closeSync(fd); }
}

const ZIP_DATE = new Date(2020, 0, 1);
function liftMakerFiles(job, buffer) {
  const lifted = job.apps.filter((a) => a.lifted);
  const applications = new Map(job.apps.map((a) => [a.name, a.lifted ? { ...a.lifted, data: null } : null]));
  const { buffer: result, size: _size, ...meta } = assembleKnxprod(buffer, job.to, { applications, knownApplications: job.known, ownIds: job.ownIds, dropEmptyBaggages: job.dropEmptyBaggages === true });
  if (!meta.changed) return { ...meta, puts: [], gone: [] };
  const filesOf = (b) => new Map(new AdmZip(b).getEntries().map((e) => [e.entryName, e]));
  const [was, now] = [filesOf(buffer), filesOf(result)];
  const puts = [];
  const put = (name, data, from) => {
    const file = `${job.out}.${puts.length}`;
    const w = createZipWriter(file, ZIP_DATE);
    try { w.add(name, data); } catch (e) { w.abort(); throw e; }
    w.finish();
    puts.push({ name, ...(from !== undefined && { was: from }), file });
  };
  for (const [name, e] of now) { const data = e.getData(); if (!was.get(name)?.getData().equals(data)) put(name, data); }
  const files = [...meta.files];
  for (const { name, lifted: a } of lifted) {
    put(a.name, fs.readFileSync(a.out), name);
    fs.rmSync(a.out, { force: true });
    files.push({ name: a.name, ...(a.name !== name && { was: name }), from: a.fromSha, to: a.toSha });
  }
  return { ...meta, files, puts, gone: [...was.keys()].filter((n) => !now.has(n)) };
}

const utf8 = (text) => new TextEncoder().encode(text);

function withPayload(job) {
  if (typeof job.load !== 'function') return job;
  const { load, ...rest } = job;
  return { ...rest, ...load().fields };
}

function appSourceOf(owners) {
  const zips = new Map();
  return (ids) => {
    const found = {};
    for (const id of ids) {
      for (const file of owners?.[id] ?? []) {
        let z = zips.get(file);
        if (z === undefined) { try { z = new AdmZip(fs.readFileSync(file)); } catch { z = null; } zips.set(file, z); if (zips.size > 4) zips.delete(zips.keys().next().value); }
        if (!z) continue;
        let any = false;
        for (const ze of z.getEntries()) {
          if (ze.isDirectory || appIdOfPath(ze.entryName) !== id) continue;
          found[ze.entryName] = z.readAsText(ze);
          any = true;
        }
        if (any) break;
      }
    }
    return found;
  };
}

function writeResult(job, { buffer, ...meta }) {
  if (!meta.changed) return meta;
  if (buffer) fs.writeFileSync(job.out, buffer);
  return { ...meta, size: buffer ? buffer.length : meta.size };
}

function liftOuter({ files, to, known, dropEmptyBaggages }) {
  const texts = {};
  for (const [name, bytes] of Object.entries(files)) texts[name] = decodeText(bytes);
  const r = liftProductPackage({ files: texts, to, deflateRaw: deflateRawEts, knownApplications: known });
  const emptyBaggages = dropEmptyBaggages ? Object.keys(r.files).filter((n) => isEmptyBaggagesFile(n, r.files[n])) : [];
  const data = {};
  for (const name of r.changed) if (!emptyBaggages.includes(name)) data[name] = utf8(r.files[name]);
  return { notes: r.notes, appIdMap: r.appIdMap, removed: r.removed, moves: r.moves, changed: r.changed, emptyBaggages, data };
}

function liftProject({ files, to, head, appIdMap, factsByApp, stamp }) {
  const bom = new Map();
  const texts = {};
  for (const [name, bytes] of Object.entries(files)) { bom.set(name, bytes.length >= 3 && bytes[0] === 0xEF && bytes[1] === 0xBB && bytes[2] === 0xBF); texts[name] = decodeText(bytes); }
  const srcSchema = Object.fromEntries(Object.keys(texts).map((n) => [n, schemaOfXml(texts[n])]));
  if (!Object.values(srcSchema).some((v) => v !== null && v < to) && !Object.keys(appIdMap ?? {}).length) return null;
  const r = convertProject({ files: texts, to, options: { ...(head && { head: null }), appIdMap } });
  const counts = emptyCounts();
  for (const name of Object.keys(r.files)) {
    if (!/^\d+\.xml$/.test(name) || !Number.isFinite(srcSchema[name]) || srcSchema[name] >= to) continue;
    const tr = translateInstallation(r.files[name], { factsOf: (id) => factsByApp?.[id] ?? null, sourceSchema: srcSchema[name], to });
    for (const k of Object.keys(tr.counts)) counts[k] += tr.counts[k];
    if (!tr.changed) continue;
    r.files[name] = tr.text;
    if (!r.changed.includes(name)) r.changed.push(name);
  }
  if (r.files['project.xml'] && stamp) {
    r.files['project.xml'] = r.files['project.xml'].replace(/(<ProjectInformation\b[^>]*?) LastModified="[^"]*"/, `$1 LastModified="${stamp}"`);
    if (!r.changed.includes('project.xml')) r.changed.push('project.xml');
  }
  const data = {};
  for (const name of r.changed) {
    const text = r.files[name].replace(/^\uFEFF+/, '');
    data[name] = utf8(`${bom.get(name) || r.files[name].startsWith('\uFEFF') ? '\uFEFF' : ''}${text}`);
  }
  return { changed: r.changed, data, notes: r.report.notes, dropped: r.report.dropped, counts };
}

export function runLiftJob(given, { onProgress = null } = {}) {
  const job = withPayload(given);
  if (job.kind === 'outer') return liftOuter(job);
  if (job.kind === 'project') return liftProject(job);
  if (job.kind === 'catalogMeta') return metaOfFiles(job.items);
  const buffer = fs.readFileSync(job.file);
  if (job.kind === 'catalogCheck') {
    try { return prepareCatalogFile(buffer); } catch (e) { return { error: errorToPlain(e) }; }
  }
  if (job.kind === 'plan') return planKnxprod(buffer, job.to);
  if (job.kind === 'early') {
    const r = earlyApplicationFile(buffer, job.name, job.to, { treeMaxBytes: job.treeMaxBytes });
    if (!r) return null;
    const { chunks, ...meta } = r;
    writeChunks(job.out, chunks);
    return meta;
  }
  if (job.kind === 'index') return baggageIndexOfKnxprod(buffer, job.to, { apps: job.apps });
  if (job.kind === 'app') {
    const staged = job.staged === true;
    const early = job.early ?? null;
    const { chunks, ...meta } = liftApplicationFile(buffer, job.name, job.to, { treeMaxBytes: job.treeMaxBytes, facts: job.facts === true, staged, baggageIndex: job.baggageIndex ?? null, early, earlyBytes: early ? fs.readFileSync(early.out) : null });
    if (chunks && !job.probe) writeChunks(job.out, chunks);
    return meta;
  }
  if (job.kind === 'facts') return applicationFactsOf(buffer, job.name);
  if (job.kind === 'maker') return liftMakerFiles(job, buffer);
  if (job.kind === 'package') {
    const applications = new Map();
    for (const a of job.apps) applications.set(a.name, a.lifted ? { ...a.lifted, data: null } : null);
    const r = assembleKnxprod(buffer, job.to, { applications, knownApplications: job.known, dropEmptyBaggages: job.dropEmptyBaggages === true, probeOnly: job.probe === true, ownIds: job.ownIds ?? null, outFile: job.probe ? null : job.out, onProgress });
    if (job.probe) { const { buffer: _eingang, ...meta } = r; return meta; }
    return writeResult(job, r);
  }
  if (job.kind === 'whole' && job.probe) {
    const { buffer: _eingang, ...meta } = convertKnxprodBuffer(buffer, job.to, { probeOnly: true, onProgress });
    return meta;
  }
  if (job.kind === 'whole') return writeResult(job, convertKnxprodBuffer(buffer, job.to, { appSource: appSourceOf(job.owners), dropEmptyBaggages: job.dropEmptyBaggages === true }));
  throw new Error(`Unbekannter Lauf: ${job.kind}`);
}

export function transferOf(result) {
  return Object.values(result?.data ?? {}).map((u8) => u8.buffer);
}

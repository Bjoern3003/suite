
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { baselineFromSnapshot, chooseProductRef, hardwareRefs, writeKnxprojXml } from '../../../../shared/core/knxproj-write.js';
import { SharedValuesError } from '../../../../shared/core/knxproj-write-shared.js';
import { createInstanceCache } from '../../../../shared/core/instances.js';
import { decodeText } from '../../../../shared/core/knxproj-container.js';
import { splitComObjectRef } from '../../../../shared/core/knxproj-read.js';
import { todosBaseline } from '../../../../shared/core/knxproj-import.js';
import { idsFromSeed, PROJECT_ID_SEED } from '../../../../shared/core/knxproj-share-write.js';
import { ETS6_SCHEMA } from '../../../../shared/core/schema-caps.js';
import { userPasswordHash } from '../../../../shared/core/tunnel-security.js';
import { adoptIdentities, sameSpanTree } from '../../../../shared/core/xml-splice.js';
import { parseXml } from '../../../../shared/core/xml.js';
import { applyEditsToBytes } from '../../../../shared/server/xml-journal.js';
import { N_ } from '../../../../shared/core/i18n.js';
import { schemaOfXml } from '../../../../shared/knx-convert/src/index.js';
import { nodeCodec } from '../../knxproj/codec.js';
import { afterSave, changedKeys, now, RENAMED, runSteps, StoreError } from './base.js';
import { resetCouplerGroups } from './checks.js';
import { late } from './ctx.js';
import { runInUnit, unitOf } from './unit-scope.js';
import { DeriveVerifyError, deriveDevice, deriveStructure, deviceModifiedOf, dropDerived, ModelDeferred, onDropMemory, primeLinks, projectIdOfFiles, writerInstanceCache, xmlDeviceOf } from './derive.js';
import { runBarrier } from './deferred.js';
import { PLAIN, rawPath, readBytes, readJson, replaceRawFiles, writeJson } from './io.js';
import { appendEntry, crc32, settleJournal } from './journal.js';
import { joinKeys, statKeys } from './xml-doc.js';
import { hashValues, projectOf, rememberTodoIds, uniqueTodoId } from './xml-read.js';
import { deviceSig, paramRestSig } from './links-undo.js';

const STAGED = Symbol('xmlStagedValues');
export function stageValues(p, devId, entry) {
  if (!Object.hasOwn(p, STAGED)) Object.defineProperty(p, STAGED, { value: new Map(), enumerable: false });
  p[STAGED].set(devId, entry);
}

const VIEWS = Symbol('xmlStagedViews');
export function stageView(p, devId, view, opts = {}) {
  if (!Object.hasOwn(p, VIEWS)) Object.defineProperty(p, VIEWS, { value: new Map(), enumerable: false });
  p[VIEWS].set(devId, { view, opts });
}

const SECURE = Symbol('xmlStagedSecure');
const SECURE_MAPS = ['deviceKeys', 'devicePasswords', 'tunnelPasswords'];
export function stageSecure(p, patch) {
  if (!Object.hasOwn(p, SECURE)) Object.defineProperty(p, SECURE, { value: {}, enumerable: false, writable: true });
  const cur = p[SECURE];
  for (const [k, v] of Object.entries(patch)) {
    if (SECURE_MAPS.includes(k)) {
      cur[k] ??= {};
      for (const [id, entry] of Object.entries(v)) {
        cur[k][id] = { ...(cur[k][id] ?? {}), ...entry };
      }
    } else if (k === 'groupKeys') {
      cur.groupKeys = { ...(cur.groupKeys ?? {}), ...v };
      if (cur.groupKeysRetired) cur.groupKeysRetired = cur.groupKeysRetired.filter((id) => !(id in v));
    } else if (k === 'groupKeysRetired') {
      cur.groupKeysRetired = [...new Set([...(cur.groupKeysRetired ?? []), ...v])];
      if (cur.groupKeys) for (const id of v) delete cur.groupKeys[id];
    } else if (k === 'deviceCertificates') {
      const list = (cur.deviceCertificates ?? []).filter((x) => !v.some((y) => y.serialNumber === x.serialNumber));
      cur.deviceCertificates = [...list, ...v];
      if (cur.removedCertificates) cur.removedCertificates = cur.removedCertificates.filter((sn) => !v.some((y) => y.serialNumber === sn));
    } else if (k === 'removedCertificates') {
      cur.removedCertificates = [...new Set([...(cur.removedCertificates ?? []), ...v])];
      if (cur.deviceCertificates) cur.deviceCertificates = cur.deviceCertificates.filter((x) => !v.includes(x.serialNumber));
    } else cur[k] = v;
  }
}
export const securedOf = (p) => (Object.hasOwn(p, SECURE) ? p[SECURE] : {});

const isObj = (x) => !!x && typeof x === 'object';
function sameLinkMap(a, b) {
  a = a ?? {}; b = b ?? {};
  const ka = Object.keys(a);
  if (ka.length !== Object.keys(b).length) return false;
  for (const k of ka) {
    const x = a[k]; const y = b[k];
    if (x === y) continue;
    if (!Array.isArray(x) || !Array.isArray(y) || x.length !== y.length || x.some((v, i) => v !== y[i])) return false;
  }
  return true;
}
function pairArrays(a, b, map, pairsOnly = false) {
  const ets = (x) => x?.ets?.id;
  const byEts = new Map(b.filter((x) => isObj(x) && ets(x)).map((x) => [ets(x), x]));
  const used = new Set();
  const pairs = [];
  const open = [];
  for (const x of a) {
    if (!isObj(x)) continue;
    const y = ets(x) ? byEts.get(ets(x)) : undefined;
    if (y && !used.has(y)) { used.add(y); pairs.push([x, y]); } else open.push(x);
  }
  let rest = b.filter((y) => isObj(y) && !used.has(y));
  const take = (x, test) => { const i = rest.findIndex((y) => test(x, y)); if (i < 0) return false; pairs.push([x, rest[i]]); rest.splice(i, 1); return true; };
  let left = open;
  for (const test of [
    (x, y) => x.address !== undefined && x.address === y.address && (x.name ?? '') === (y.name ?? ''),
    (x, y) => x.address !== undefined && x.address === y.address,
    (x, y) => typeof x.name === 'string' && x.name !== '' && x.name === y.name,
  ]) left = left.filter((x) => !take(x, test));
  for (const x of left) { if (!rest.length) break; pairs.push([x, rest.shift()]); }
  if (pairsOnly) return pairs;
  for (const [x, y] of pairs) reconcile(x, y, map);
}
function reconcileDevices(a, b, map) {
  if (!Array.isArray(a) || !Array.isArray(b)) { reconcile(a, b, map); return; }
  const pairs = pairArrays(a, b, map, true);
  for (const [x, y] of pairs) {
    if (typeof x.id === 'string' && typeof y.id === 'string') { if (x.id !== y.id) map.set(x.id, y.id); x.id = y.id; }
    if (isObj(y.ets)) x.ets = structuredClone(y.ets);
  }
}
function reconcile(a, b, map) {
  if (!isObj(a) || !isObj(b)) return;
  if (Array.isArray(a)) { if (Array.isArray(b)) pairArrays(a, b, map); return; }
  if (typeof a.id === 'string' && typeof b.id === 'string') { if (a.id !== b.id) map.set(a.id, b.id); a.id = b.id; }
  if (isObj(b.ets)) a.ets = structuredClone(b.ets);
  for (const k of Object.keys(a)) if (k !== 'ets' && isObj(a[k]) && isObj(b[k])) reconcile(a[k], b[k], map);
}
function renameRefs(x, map) {
  if (Array.isArray(x)) { for (let i = 0; i < x.length; i++) { if (typeof x[i] === 'string') { if (map.has(x[i])) x[i] = map.get(x[i]); } else renameRefs(x[i], map); } return; }
  if (!isObj(x)) return;
  for (const k of Object.keys(x)) {
    if (typeof x[k] === 'string') { if (k !== 'id' && map.has(x[k])) x[k] = map.get(x[k]); } else renameRefs(x[k], map);
  }
}

export const LOSSY_WARNINGS = new Set(['deviceProduct', 'deviceLine', 'functionType', 'functionGa', 'comMissing', 'comSettingMissing', 'modelMissing', 'usageSchema',
  'projectType', 'projectName', 'tags', 'deviceCertificates', 'secureSchema', 'groupSecuritySchema', 'codePage']);

export const REJECT_TEXTS = {
  deviceProduct: N_('Gerät „{device}“: Das Produkt gibt es nicht in den Produktdaten – nicht gespeichert.'),
  deviceLine: N_('Gerät „{device}“: Die Linie {line} fehlt in der Topologie – nicht gespeichert.'),
  functionType: N_('Funktion „{name}“: Den Funktionstyp gibt es im Schema {schema} nicht – nicht gespeichert.'),
  functionGa: N_('Funktion „{name}“: Die Gruppenadresse wurde nicht gefunden – nicht gespeichert.'),
  comMissing: N_('Gerät „{device}“: Das Kommunikationsobjekt einer Verknüpfung gibt es in der Applikation nicht – nicht gespeichert.'),
  comSettingMissing: N_('Gerät „{device}“: Das Kommunikationsobjekt eigener Einstellungen gibt es in der Applikation nicht – nicht gespeichert.'),
  modelMissing: N_('Gerät „{device}“: Die Applikation ist nicht lesbar – nicht gespeichert.'),
  usageSchema: N_('Ort „{name}“: Die Nutzung gibt es im Schema {schema} nicht – nicht gespeichert.'),
  projectType: N_('Den Projekt-Typ „{type}“ gibt es im Schema {schema} nicht – nicht gespeichert.'),
  projectName: N_('Der Projektname ist zu lang – die ETS erlaubt höchstens {max} Zeichen. Nicht gespeichert.'),
  tags: N_('Tags gibt es im Schema {schema} nicht – nicht gespeichert ({count}).'),
  deviceCertificates: N_('Gerätezertifikate gibt es im Schema {schema} nicht – nicht gespeichert ({count}).'),
  secureSchema: N_('KNX Secure gibt es im Schema {schema} nicht – Angaben zu Geräten nicht gespeichert ({count}).'),
  groupSecuritySchema: N_('Die Sicherheit von Gruppenadressen gibt es im Schema {schema} nicht – nicht gespeichert ({count}).'),
  codePage: N_('Den Zeichensatz „{charset}“ gibt es in der ETS nicht – nicht gespeichert.'),
};

export function createXmlWrite(ctx) {
  const { factsChecked, openProjects, rawCache, infoCache, xmlFiles } = ctx;
  const { parAffected, historyLoadedReset, segmentCouplerIdsOf, adoptDerived, boxOf, dirOf, writeSummaryFast, factsRefOf, factsKeysByRef, factsTextsOf, localizedTemplate, pidOfApp, appStamp, primeXmlFiles, readXmlProject, stateFile, xmlDeviceState, xmlFilesEntry, xmlModelOf, xmlParts, productView } = late(ctx, 'parAffected', 'historyLoadedReset', 'factsRefOf', 'factsKeysByRef', 'factsTextsOf', 'segmentCouplerIdsOf', 'adoptDerived', 'boxOf', 'dirOf', 'localizedTemplate', 'pidOfApp', 'appStamp', 'primeXmlFiles', 'readXmlProject', 'stateFile', 'xmlDeviceState', 'xmlFilesEntry', 'xmlModelOf', 'writeSummaryFast', 'xmlParts', 'productView');

  onDropMemory((prj) => { idMarks.delete(prj); spaceUsagesMemo.delete(prj); });
  const idMarks = new Map();
  let spliceWarned = 0;
  const spaceUsagesMemo = new Map();
  const mergeMarks = (...list) => {
    const out = {};
    for (const m of list) for (const [k, n] of Object.entries(m && typeof m === 'object' ? m : {})) if (Number.isInteger(n) && n > 0) out[k] = Math.max(out[k] ?? 0, n);
    return out;
  };
  function dropRawCaches(prj, { own = false } = {}) {
    xmlFiles.delete(prj);
    for (const c of [rawCache, infoCache]) c.delete(prj);
    dropDerived(dirOf(prj), { own });
  }

  function spliceBytes(prev, f) {
    const pf = prev?.files.get(f.name);
    const edits = f.splice?.edits;
    if (!edits?.length || !pf?.bytes || !pf.normal || f.splice.base !== pf.text) return null;
    let bytes;
    try {
      if (pf.text.length + edits.reduce((n, e) => n + e.ins.length - e.del, 0) + 1 !== f.text.length) return null;
      bytes = applyEditsToBytes(pf.bytes, pf.text, edits);
    } catch { return null; }
    if (ctx.xmlWriteMode === 'verify' && !bytes.equals(Buffer.from(f.text, 'utf8'))) throw new Error(`Bytes von ${f.name} nach dem Splice weichen vom Kodieren des Texts ab`);
    return bytes;
  }
  function replaceRaw(prj, box, files) {
    if (unitOf(ctx, prj)) throw new Error('Schreiben der XML innerhalb einer Einheit des Vorbereitens');
    ctx.productsXmlReady?.(prj, { look: true });
    let prev = xmlFilesEntry(prj, box);
    const data = files.map((f) => ({ rel: `project/${f.name}`, data: f.bytes ?? spliceBytes(prev, f) ?? Buffer.from(f.text, 'utf8') }));
    let items = null;
    if (ctx.historyRecording?.(prj)) {
      items = files.map((f, i) => {
        let before = prev?.bytesOf(f.name) ?? null;
        if (!before) { try { before = readBytes(box, rawPath(box, data[i].rel)); } catch { before = null; } }
        return { name: f.name, before, after: data[i].data, ...(f.splice && { edits: f.splice.edits, base: { version: prev?.version ?? null, length: before?.length ?? null, sha1: before ? crypto.createHash('sha1').update(before).digest('hex') : null } }) };
      });
    }
    let done = false;
    try {
      if (!appendToJournal(prj, box, files, data, prev)) {
        const settled = settleJournal(box, ctx.rawSettled);
        if (settled === 'platte') throw new StoreError(409, 'Das Projekt wurde aus dem Änderungsprotokoll wiederhergestellt – bitte neu laden.', { code: 'journalReplayed' });
        if (settled) prev = xmlFilesEntry(prj, box);
        replaceRawFiles(box, data, { settled: ctx.rawSettled });
      }
      done = true;
      if (items) ctx.historyRecordXml(prj, items);
    } finally { dropRawCaches(prj, { own: done }); }
    if (done && !files.some((f) => f.bytes)) primeXmlFiles(prj, box, prev, files.map((f, i) => ({ name: f.name, text: f.text, data: data[i].data, ...(f.splice && { plain: f.splice.plain, tree: f.splice.tree }) })));
  }
  function appendToJournal(prj, box, files, data, prev) {
    const idleMs = ctx.journalMs;
    if (!(idleMs > 0) || !prev) return false;
    const entries = [];
    for (let i = 0; i < files.length; i++) {
      const f = files[i];
      const pf = prev.files.get(f.name);
      if (f.bytes || !f.splice?.edits?.length || !pf?.bytes || !pf.normal || f.splice.base !== pf.text) return false;
      entries.push({ name: f.name, baseBytes: pf.bytes, length: data[i].data.length, crc: crc32(data[i].data), edits: f.splice.edits });
    }
    if (!entries.length) return false;
    return appendEntry(box, entries, {
      version: prev.version + 1, settled: ctx.rawSettled, idleMs,
      source: (st) => {
        const doc = xmlFiles.get(prj);
        if (!doc || doc.cipher !== st.box.cipher || doc.version !== st.version || doc.key !== joinKeys(statKeys(st.box))) return null;
        return (name) => doc.bytesOf(name);
      },
      onMerged: () => { const doc = xmlFiles.get(prj); if (doc && doc.cipher === box.cipher) doc.rekey(box); },
      onDrop: () => { xmlFiles.delete(prj); dropRawCaches(prj); },
    });
  }
  function restoreRawFiles(prj, files, { prior = null, changedEts = null, stepEts = null, nonLink = null, nonParam = null, deferred = null, earlierEts = null, replace = null } = {}) {
    const box = boxOf(prj);
    runBarrier(box.dir);
    let before = null;
    if (prior && changedEts && stepEts?.size && ctx.linkHints !== false) {
      try { before = relinkBefore(prj, box, prior, stepEts); } catch (e) { if (e instanceof DeriveVerifyError) throw e; before = null; }
    }
    const prev = files.every((f) => Buffer.isBuffer(f.bytes)) ? xmlFilesEntry(prj, box) : null;
    let done = false;
    if (!replace) ctx.productsXmlReady?.(prj, { look: true });
    try { if (replace) replace(files); else replaceRawFiles(box, files.map((f) => ({ rel: `project/${f.name}`, data: f.bytes })), { settled: ctx.rawSettled }); done = true; } finally { dropRawCaches(prj, { own: done && !!prev }); }
    const docError = done && prev ? primeAfterRestoreDoc(prj, box, prev, files) : null;
    openProjects.add(prj); ctx.writtenProjects?.add(prj);
    if (prior && changedEts) {
      let linkOnly = new Set();
      let verifyError = null;
      try { linkOnly = primeAfterRestore(prj, box, prior, changedEts, { before, stepEts, earlierEts }); } catch (e) {
        if (e instanceof DeriveVerifyError) verifyError = e;
      }
      if (deferred && linkOnly.noValues?.size) { deferred.noValues ??= new Set(); for (const id of linkOnly.noValues) deferred.noValues.add(id); }
      if (nonParam && stepEts) for (const id of stepEts) if (!linkOnly.paramOnly?.has(id)) nonParam.add(id);
      if (nonLink && stepEts) for (const id of stepEts) if (!linkOnly.has(id)) nonLink.add(id);
      ctx.refreshSummary?.(prj);
      verifyError ??= docError;
      if (verifyError) { if (deferred) deferred.error ??= verifyError; else throw verifyError; }
      return;
    }
    ctx.refreshSummary?.(prj);
    if (docError) { if (deferred) deferred.error ??= docError; else throw docError; }
  }
  function primeAfterRestoreDoc(prj, box, prev, files) {
    try {
      const written = files.map((f) => ({ name: f.name, data: f.bytes, patch: ctx.xmlWriteMode !== 'full', get text() { return decodeText(this.data); } }));
      const next = prev.next(box, written);
      if (!next) throw new Error('kein Dokument');
      if (ctx.spliceStats) ctx.spliceStats.restorePatched = (ctx.spliceStats.restorePatched ?? 0) + files.filter((f) => next.files.get(f.name)?.viaPatch).length;
      for (const w of written) {
        const o = prev.files.get(w.name);
        const nf = next.files.get(w.name);
        if (nf?.viaPatch) {
          if (ctx.xmlWriteMode === 'verify') {
            const full = decodeText(w.data);
            let same = nf.text === full;
            if (same) { try { same = sameSpanTree(nf.tree, parseXml(full, { spans: true })); } catch { same = false; } }
            if (!same) { const err = new DeriveVerifyError(`Baum von ${w.name} nach dem Zurücksetzen weicht vom vollen Parse ab`); throw err; }
          }
          continue;
        }
        if (o && nf && nf !== o && nf.text) adoptIdentities(o.tree, o.text, nf.tree, nf.text);
      }
      xmlFiles.delete(prj);
      xmlFiles.set(prj, next);
    } catch (e) {
      xmlFiles.delete(prj);
      dropRawCaches(prj);
      if (e instanceof DeriveVerifyError) return e;
    }
    return null;
  }
  function snapshotRawFiles(prj) {
    const box = boxOf(prj);
    runBarrier(box.dir);
    const names = ['project.xml', ...xmlParts(prj).files.installations.map((f) => f.file)];
    return names.map((name) => ({ name, bytes: readBytes(box, rawPath(box, `project/${name}`)) }));
  }
  function rollbackRawFiles(prj, snapshot) {
    const box = boxOf(prj);
    runBarrier(box.dir);
    const items = [];
    for (const f of snapshot) {
      let now = null;
      try { now = readBytes(box, rawPath(box, `project/${f.name}`)); } catch { now = null; }
      if (!now || Buffer.compare(now, f.bytes) !== 0) items.push({ name: f.name, before: now, after: f.bytes });
    }
    if (!items.length) return;
    restoreRawFiles(prj, items.map((i) => ({ name: i.name, bytes: i.after })));
    if (ctx.historyRecording?.(prj)) ctx.historyRecordXml(prj, items);
  }
  function relinkBefore(prj, box, prior, stepEts) {
    const out = new Map();
    const oldByEts = new Map(prior.devices.filter((d) => d.ets?.id).map((d) => [d.ets.id, d]));
    let parts = null;
    let structure = null;
    for (const etsId of stepEts) {
      const old = oldByEts.get(etsId);
      if (!old) continue;
      parts ??= xmlParts(prj);
      structure ??= deriveStructure({ files: parts.files, catalog: parts.catalog, box, shared: true });
      const D = xmlDeviceOf({ files: parts.files, structure, device: old, box });
      if (!D) continue;
      if (!old.appId) { out.set(etsId, { noApp: true, sig: deviceSig(D), rest: paramRestSig(D) }); continue; }
      const sigs = { sig: deviceSig(D), rest: paramRestSig(D), comSig: JSON.stringify(D.comObjects ?? []), pid: old.pid, appId: old.appId, charset: structure.charset };
      let prev;
      try {
        prev = deriveDevice({ files: parts.files, structure, device: old, model: () => { throw new ModelDeferred(); }, box, stamp: appStamp(prj, old.pid, old.appId), shared: true, hold: true });
      } catch (e) {
        if (e instanceof ModelDeferred) { out.set(etsId, { noPrev: true, ...sigs }); continue; }
        if (e instanceof DeriveVerifyError) throw e;
        continue;
      }
      if (!prev?.l?.refKeys) { out.set(etsId, { noPrev: true, ...sigs }); continue; }
      out.set(etsId, { prev, ...sigs, values: prev.values });
    }
    return out;
  }
  function relinkOf(prj, d, x, D1) {
    const known = x.prev.l.refKeys;
    const created = {};
    let byRef;
    for (const c of D1.comObjects ?? []) {
      if (Object.hasOwn(known, c.ref) || Object.hasOwn(created, c.ref)) continue;
      try { byRef ??= factsKeysByRef(prj, d, x.values) ?? new Map(); } catch { byRef = new Map(); }
      const key = byRef.get(c.ref);
      if (typeof key !== 'string') return null;
      created[c.ref] = key;
    }
    return { prev: x.prev, created, charset: x.charset };
  }
  function primeAfterRestore(prj, box, prior, changedEts, { before = null, stepEts = null, earlierEts = null } = {}) {
    const linkOnly = new Set();
    linkOnly.paramOnly = new Set();
    linkOnly.noValues = new Set();
    const parts = xmlParts(prj);
    const structure = deriveStructure({ files: parts.files, catalog: parts.catalog, box, shared: true });
    const p2 = projectOf({ id: prj, s: structuredClone(structure), links: {}, projectId: projectIdOfFiles(parts.files), modified: deviceModifiedOf(parts.files) });
    const oldByEts = new Map(prior.devices.filter((d) => d.ets?.id).map((d) => [d.ets.id, d]));
    const memo = new Map();
    const links = {};
    for (const d of p2.devices) {
      const was = stepEts?.has(d.ets?.id) ? before?.get(d.ets.id) : null;
      if (was) { const D1 = xmlDeviceOf({ files: parts.files, structure, device: d, box }); if (D1 && paramRestSig(D1) === was.rest) linkOnly.paramOnly.add(d.ets.id); }
      if (!d.appId) {
        const n = before?.get(d.ets?.id);
        if (n?.noApp && stepEts?.has(d.ets.id)) { const D1 = xmlDeviceOf({ files: parts.files, structure, device: d, box }); if (D1 && deviceSig(D1) === n.sig) linkOnly.add(d.ets.id); }
        continue;
      }
      const old = oldByEts.get(d.ets?.id);
      let relink = null;
      const x = before?.get(d.ets?.id);
      let kept = null;
      if (x?.noPrev && stepEts?.has(d.ets.id) && x.pid === d.pid && x.appId === d.appId && x.charset === structure.charset) {
        const D1 = xmlDeviceOf({ files: parts.files, structure, device: d, box });
        if (D1 && deviceSig(D1) === x.sig) {
          linkOnly.add(d.ets.id);
          if (old && old.appId === d.appId && !earlierEts?.has(d.ets.id) && JSON.stringify(D1.comObjects ?? []) === x.comSig) { kept = old.links ?? {}; linkOnly.noValues.add(d.ets.id); }
        }
      }
      if (x && !x.noApp && !x.noPrev && stepEts?.has(d.ets.id) && x.pid === d.pid && x.appId === d.appId && x.charset === structure.charset) {
        const D1 = xmlDeviceOf({ files: parts.files, structure, device: d, box });
        if (D1 && deviceSig(D1) === x.sig) { linkOnly.add(d.ets.id); relink = relinkOf(prj, d, x, D1); }
      }
      const l = kept ?? (old && old.appId === d.appId && !changedEts.has(d.ets.id) ? (old.links ?? {}) : deriveDevice({ files: parts.files, structure, device: d, model: () => xmlModelOf(prj, d, memo), box, stamp: appStamp(prj, d.pid, d.appId), relink }).links);
      if (Object.keys(l).length) links[d.id] = l;
    }
    const linksValue = primeLinks({ structure, links, box, files: parts.files, stamp: (d) => appStamp(prj, d.pid, d.appId) });
    if (linksValue) adoptDerived(prj, parts, structure, linksValue, p2);
    return linkOnly;
  }

  function writeView(prj, devId, view, { stamp, savedAt } = {}) {
    const box = boxOf(prj);
    const file = stateFile(prj, devId);
    const old = readJson(file, box) ?? {};
    const { values: _v, valuesSchema: _s, valuesStamp: _t, changedAt: _c, savedAt: _a, restoredFromBackup: _r, ...rest } = view ?? old;
    const valuesStamp = stamp ?? old.valuesStamp;
    const saved = savedAt ?? old.savedAt;
    fs.mkdirSync(path.dirname(file), { recursive: true });
    writeJson(file, { ...rest, ...(saved && { savedAt: saved }), ...(valuesStamp && { valuesStamp }) }, { backup: false, pretty: false, box });
  }

  function writeManage(prj, archived) {
    const file = path.join(dirOf(prj), 'manage.json');
    const cur = readJson(file, PLAIN) ?? {};
    if (archived) cur.archived = true; else delete cur.archived;
    if (Object.keys(cur).length) writeJson(file, cur, { backup: false, pretty: false });
    else fs.rmSync(file, { force: true });
  }

  function writerInputs(prj, box) {
    const hardware = new Map();
    const hardwareRefsOf = (pid) => {
      if (!hardware.has(pid)) {
        const list = [];
        try {
          for (const e of productView(prj, pid).getEntries()) {
            if (/^M-[0-9A-Fa-f]{4}\/Hardware\.xml$/.test(e.entryName)) list.push(...hardwareRefs(decodeText(e.getData())));
          }
        } catch { }
        hardware.set(pid, list);
      }
      return hardware.get(pid);
    };
    const models = new Map();
    const model = (dev) => {
      const pid = pidOfApp(prj, dev.appId, dev.pid) ?? dev.pid;
      const key = `${pid}/${dev.appId}`;
      if (!models.has(key)) {
        let m = null;
        try {
          m = pid ? localizedTemplate(prj, pid, dev.appId, undefined) : null;
        } catch { m = null; }
        models.set(key, m);
      }
      return models.get(key);
    };
    const spaceUsages = (() => {
      try {
        const file = rawPath(box, 'outer/knx_master.xml');
        const st = fs.statSync(file);
        const key = `${st.size}/${st.mtimeMs}/${st.ino}/${st.ctimeMs}`;
        const hit = spaceUsagesMemo.get(prj);
        if (hit && hit.key === key && hit.cipher === box.cipher) return hit.set;
        const text = decodeText(readBytes(box, file));
        const list = /<SpaceUsages\b[\s\S]*?<\/SpaceUsages>/.exec(text)?.[0] ?? '';
        const set = new Set([...list.matchAll(/<SpaceUsage\s[^>]*?\bId="(SU-\d+)"/g)].map((m) => m[1]));
        spaceUsagesMemo.set(prj, { key, cipher: box.cipher, set });
        return set;
      } catch { return null; }
    })();
    return { model, productRefs: (dev) => (dev.pid ? chooseProductRef(hardwareRefsOf(dev.pid), dev) : null), spaceUsages };
  }

  const saveXmlProject = (p, opts) => runSteps(saveXmlSteps(p, opts));
  function* saveXmlSteps(p, { touch = true, userFiles = null, addinData = null, t = null } = {}) {
    const prj = p.id;
    const box = boxOf(prj);
    const parts = xmlParts(prj);
    const before = readXmlProject(prj, { shared: true });
    const resetCouplers = resetCouplerGroups(before, p, { segmentCouplers: (state) => segmentCouplerIdsOf(prj, state) });
    if (resetCouplers.length) historyLoadedReset(prj, resetCouplers);
    const at = touch ? now() : (before.modified ?? now());
    if (touch) p.modified = at;
    openProjects.add(prj); ctx.writtenProjects?.add(prj);

    const staged = Object.hasOwn(p, STAGED) ? p[STAGED] : new Map();
    const beforeById = new Map(before.devices.map((d) => [d.id, d]));
    const states = new Map();
    const changedAt = new Map();
    const baseValues = {};
    const memo = new Map();
    const valuesOf = (bd) => xmlDeviceState(prj, bd, () => xmlModelOf(prj, bd, memo), { hold: true })?.values;
    for (const [devId, st] of staged) {
      if (!p.devices.some((x) => x.id === devId)) continue;
      const bd = beforeById.get(devId);
      if (bd?.appId) baseValues[devId] = valuesOf(bd) ?? {};
      states.set(devId, st.values ?? baseValues[devId] ?? {});
      if (st.changedAt) changedAt.set(devId, st.changedAt);
    }
    const linkOnly = new Map();
    let beforeStructure = null;
    for (const d of p.devices) {
      if (!d.appId || states.has(d.id)) continue;
      const bd = beforeById.get(d.id);
      if (!bd || bd.appId !== d.appId || sameLinkMap(bd.links, d.links)) continue;
      let prev = null;
      try {
        beforeStructure ??= deriveStructure({ files: parts.files, catalog: parts.catalog, box, shared: true });
        prev = deriveDevice({ files: parts.files, structure: beforeStructure, device: bd, model: () => xmlModelOf(prj, bd, memo), box, stamp: appStamp(prj, bd.pid, bd.appId), shared: true });
      } catch (e) {
        if (e instanceof StoreError && e.status === 423) throw e;
        if (e instanceof DeriveVerifyError) throw e;
        prev = null;
      }
      const v = prev?.values ?? valuesOf(bd) ?? {};
      states.set(d.id, v);
      baseValues[d.id] = v;
      if (prev?.l?.refKeys && ctx.linkHints !== false) linkOnly.set(d.id, { prev, created: {}, charset: beforeStructure.charset, values: v });
    }
    const hintsOf = new Map();
    const linkHints = (dev) => {
      const x = linkOnly.get(dev.id);
      if (!x) return null;
      if (!hintsOf.has(dev.id)) {
        const { refKeys, refKeysW } = x.prev.l;
        hintsOf.set(dev.id, {
          keyOf: (ref) => {
            if (Object.hasOwn(x.created, ref)) return x.created[ref];
            if (Object.hasOwn(refKeysW ?? {}, ref)) return refKeysW[ref];
            return Object.hasOwn(refKeys, ref) && refKeys[ref] !== null ? refKeys[ref] : undefined;
          },
          refOf: (key) => { try { return factsRefOf(prj, dev, key, x.values); } catch { return null; } },
          created: (refId, key) => { x.created[splitComObjectRef(refId).ref] = key; },
          textsOf: (refId) => { try { const key = x.created[splitComObjectRef(refId).ref]; return key === undefined ? null : factsTextsOf(prj, dev, key, x.values, refId); } catch { return null; } },
        });
      }
      return hintsOf.get(dev.id);
    };
    const baseline = baselineFromSnapshot({
      project: { name: before.name, description: before.description, charset: before.charset ?? null, todos: todosBaseline(before.todos) },
      topology: before.topology, buildings: before.buildings, trades: before.trades, groupAddresses: before.groupAddresses, devices: before.devices, values: baseValues,
    });
    const marksBefore = mergeMarks(idMarks.get(prj));
    const { model, productRefs, spaceUsages } = writerInputs(prj, box);
    const project = { ...p, deviceCertificates: [], devicePasswords: {}, tunnelPasswords: {}, deviceKeys: {}, groupKeys: {}, groupKeysRetired: [], installationKeys: {}, ...securedOf(p) };
    const raw = ctx.xmlWriteMode === 'full' ? { ...parts.files, held: undefined } : ctx.xmlWriteMode === 'verify' ? { ...parts.files, verify: true } : parts.files;
    const continuing = ctx.historyContinues?.(prj) ?? false;
    const writeWith = (st, more = {}) => writeKnxprojXml({
      project, states: st, changedAt, raw, baseline, model, keepObjectPaths: true, keepProjectModified: !touch, minIds: marksBefore, productRefs, ...(t && { t }), userFiles, addinData, ids: idsFromSeed(`${PROJECT_ID_SEED}${prj}`),
      now: at, tool: { createdBy: 'OpenKNX Editor' }, passwordHash: (pw) => userPasswordHash(nodeCodec.pbkdf2, pw), spaceUsages,
      schema: schemaOfXml(parts.files.installations[0]?.text) ?? p.etsSchema, ets6Schema: ETS6_SCHEMA, stats: ctx.spliceStats ?? null, linkHints, dropDefaultValues: continuing, instanceCache: ctx.xmlWriteMode === 'full' ? null : writerInstanceCache, valuesPath: ctx.xmlWriteMode === 'full' ? 'full' : 'overlay', ...more,
    });
    const xml = writeWith(states);
    yield 'derive';
    for (const f of xml.report.spliceFailures ?? []) if (++spliceWarned <= 3) console.warn(`Splice von ${f.name} gescheitert (${f.error?.message ?? f.error}) – die Datei wird ganz geschrieben.`);
    const lost = xml.report.warnings.find((w) => LOSSY_WARNINGS.has(w.code));
    if (lost) throw new StoreError(409, REJECT_TEXTS[lost.code] ?? lost.text, { code: lost.code }, lost.params);
    const changed = xml.files.filter((f) => f.changed);
    const marksAfter = mergeMarks(marksBefore, xml.maxIds);
    idMarks.set(prj, marksAfter);
    if (changed.length) {
      stageSteps(prj, box, staged, states, changed, writeWith, { project, beforeById, baseValues });
      replaceRaw(prj, box, changed);
    }
    if ((p.archived === true) !== (before.archived === true)) writeManage(prj, p.archived === true);

    let stamps = new Map();
    try { stamps = afterWrite(prj, p, box, beforeById, staged, changed.length > 0, memo, linkOnly) ?? stamps; } catch (e) {
      if (e instanceof StoreError && e.status === 423) throw e;
      if (e instanceof DeriveVerifyError) throw e;
      console.warn(`Projekt ${prj}: Nacharbeit nach dem Speichern fehlgeschlagen (${e?.message ?? e}) – der Stand steht in der XML.`);
    }
    const staged2 = Object.hasOwn(p, VIEWS) ? p[VIEWS] : new Map();
    let viewError = null;
    for (const [devId, { view, opts }] of staged2) {
      const id = afterSave(p, devId);
      try { writeView(prj, id, view, { ...opts, ...(stamps.has(id) && { stamp: stamps.get(id) }) }); stamps.delete(id); } catch (e) { if (opts.strict) viewError ??= e; }
    }
    staged2.clear();
    for (const [devId, stamp] of stamps) { try { writeView(prj, devId, undefined, { stamp }); } catch { } }
    try { writeSummaryFast(box.dir, p, !!box.cipher); factsChecked.add(prj); } catch {
      factsChecked.delete(prj);
      if (!box.cipher) { try { fs.rmSync(path.join(box.dir, 'summary.json'), { force: true }); } catch { } }
    }
    if (Object.hasOwn(p, STAGED)) p[STAGED].clear();
    if (Object.hasOwn(p, SECURE)) p[SECURE] = {};
    if (viewError) throw viewError;
    return p;
  }

  function stageSteps(prj, box, staged, states, changed, writeWith, { project, beforeById, baseValues }) {
    const entry = [...staged].find(([, st]) => st.steps);
    if (!entry || !ctx.historyRecording?.(prj)) return;
    const [devId, { steps }] = entry;
    if (steps.plain) { ctx.historyPlain(prj); return; }
    try {
      const series = ctx.historySplit(prj);
      if (!series) return;
      const prev = xmlFilesEntry(prj, box);
      const names = new Set(changed.map((f) => f.name));
      const before = new Map();
      const oldBytes = (name) => {
        if (!before.has(name)) before.set(name, prev?.bytesOf(name) ?? readBytes(box, rawPath(box, `project/${name}`)));
        if (!before.get(name)) throw new Error(`${name} ohne Stand vor dem Speichern`);
        return before.get(name);
      };
      const was = beforeById.get(devId);
      const withPar = (values) => {
        const on = !!was?.loaded?.parameters && !parAffected(prj, was, changedKeys(baseValues[devId], values));
        return { ...project, devices: project.devices.map((d) => (d.id === devId && d.loaded && !!d.loaded.parameters !== on ? { ...d, loaded: { ...d.loaded, parameters: on } } : d)) };
      };
      const instanceCache = createInstanceCache({ max: 4 });
      for (const values of steps.stages) {
        const x = writeWith(new Map(states).set(devId, values), { stats: null, project: withPar(values), instanceCache });
        const bad = x.report.warnings.find((w) => LOSSY_WARNINGS.has(w.code));
        if (bad) throw new Error(bad.code);
        const other = x.files.find((f) => f.changed && !names.has(f.name));
        if (other) throw new Error(`${other.name} ändert nur der Zwischenstand`);
        series.stage(new Map(x.files.filter((f) => names.has(f.name)).map((f) => [f.name, f.changed ? spliceBytes(prev, f) ?? Buffer.from(f.text, 'utf8') : oldBytes(f.name)])));
      }
      series.done(steps.metas);
    } catch (e) {
      if (e instanceof DeriveVerifyError || e instanceof SharedValuesError) throw e;
      console.warn(`Projekt ${prj}: Zwischenstand einer Bedienung nicht berechenbar (${e?.message ?? e}) – ein gemeinsamer Rückgängig-Schritt.`);
      ctx.historyPlain(prj);
    }
  }

  const afterWrite = (prj, ...args) => (unitOf(ctx, prj) ? afterWriteNow(prj, ...args) : runInUnit(ctx, prj, () => afterWriteNow(prj, ...args)));
  function afterWriteNow(prj, p, box, beforeById, staged, wrote, memo = new Map(), linkOnly = new Map()) {
    const stamps = new Map();
    if (!wrote) {
      return stamps;
    }
    const parts = xmlParts(prj);
    const structure = deriveStructure({ files: parts.files, catalog: parts.catalog, box, shared: true });
    const p2 = projectOf({ id: prj, s: structuredClone(structure), links: {}, projectId: projectIdOfFiles(parts.files), modified: deviceModifiedOf(parts.files) });
    const map = new Map();
    for (const k of ['topology', 'buildings', 'groupAddresses', 'trades']) reconcile(p[k], p2[k], map);
    reconcileDevices(p.devices, p2.devices, map);
    if (Array.isArray(p.todos) && p.todos.length === p2.todos.length) {
      const usedIds = new Set(p.todos.filter((t) => t.id).map((t) => t.id));
      p.todos.forEach((t, i) => {
        if (!t.id) { t.id = uniqueTodoId(p2.todos[i].id, usedIds); usedIds.add(t.id); }
        if (t.objectPath !== undefined && p2.todos[i].objectPath === undefined) delete t.objectPath;
      });
      rememberTodoIds(prj, p2.todos, p.todos.map((t) => t.id));
    } else reconcile(p.todos, p2.todos, map);
    if (map.size) {
      renameRefs(p, map);
      const had = Object.hasOwn(p, RENAMED) ? p[RENAMED] : new Map();
      for (const [a, b] of had) if (map.has(b)) had.set(a, map.get(b));
      for (const [a, b] of map) had.set(a, b);
      Object.defineProperty(p, RENAMED, { value: had, enumerable: false, configurable: true });
    }
    const stagedNow = new Map([...staged].map(([id, v]) => [map.get(id) ?? id, v]));
    const links = {};
    let linksOk = true;
    for (const d of p.devices) {
      if (!d.appId) continue;
      const bd = beforeById.get(d.id);
      const dirty = !bd || bd.appId !== d.appId || !sameLinkMap(bd.links, d.links) || stagedNow.has(d.id);
      let l = d.links ?? {};
      if (dirty) {
        const lo = stagedNow.has(d.id) ? null : linkOnly.get(d.id);
        try { l = deriveDevice({ files: parts.files, structure, device: d, model: () => xmlModelOf(prj, d, memo), box, stamp: appStamp(prj, d.pid, d.appId), shared: true, relink: lo ?? null }).links; } catch (e) {
          if (e instanceof DeriveVerifyError) throw e;
          l = null;
        }
        if (l === null) { linksOk = false; continue; }
      }
      if (Object.keys(l).length) links[d.id] = l;
    }
    const linksValue = linksOk ? primeLinks({ structure, links, box, files: parts.files, stamp: (d) => appStamp(prj, d.pid, d.appId) }) : null;
    for (const [devId, st] of stagedNow) {
      if (!st.changedAt) continue;
      const d = p.devices.find((x) => x.id === devId);
      if (!d?.appId) continue;
      let values;
      try { values = deriveDevice({ files: parts.files, structure, device: d, model: () => xmlModelOf(prj, d, memo), box, stamp: appStamp(prj, d.pid, d.appId), shared: true }).values; } catch { continue; }
      stamps.set(devId, { at: st.changedAt, hash: hashValues(values) });
    }
    if (linksValue) adoptDerived(prj, parts, structure, linksValue, p2);
    return stamps;
  }

  return { restoreRawFiles, snapshotRawFiles, rollbackRawFiles, dropRawCaches, saveXmlProject, saveXmlSteps, writeView, xmlStageValues: stageValues, xmlStageSecure: stageSecure, xmlStageView: stageView };
}

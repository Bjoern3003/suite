
import fs from 'node:fs';
import path from 'node:path';
import { format, N_ } from '../../../../shared/core/i18n.js';
import { decodeText } from '../../../../shared/core/knxproj-container.js';
import { liftNoteWarnings, MANUFACTURER_XML } from '../../../../shared/core/knxproj-products-lift.js';
import { appIdOfHardware2Program, emptyCounts } from '../../../core/knxproj-ets6-import.js';
import { etsTime } from '../../../../shared/core/knxproj-write.js';
import { namespaceOfSchema } from '../../../../shared/core/project-tags.js';
import { ETS5_SCHEMA, etsCaps, upgradeTarget, SCHEMA_MIN, SCHEMA_MIN_PRODUCT } from '../../../../shared/core/schema-caps.js';
import { ConvertError, schemaOfXml } from '../../../../shared/knx-convert/src/index.js';
import { renameSync } from '../../fs-retry.js';
import { liftFailureMessage, mergeIdMaps } from '../../../../shared/core/knxproj-products-lift.js';
import { now, StoreError, UPGRADE, workDir, clearWork } from './base.js';
import { changedCouplersBetween, withSegmentCouplers } from '../../../../shared/core/filter-table.js';
import { KEEP, resetLoaded, validEtsSchema } from './checks.js';
import { late } from './ctx.js';
import { discardDeferred, flushDeferred } from './deferred.js';
import { dropDerived, dropMemory } from './derive.js';
import { commitPlan, rawPath, readBytes, sealFor, SECRET } from './io.js';
import { outerFile, outerNames, outerWriter, readOuter } from './outer-files.js';
import { productKey } from './product-index.js';
import { FIXED_NAMES } from './project-names.js';

function raisedFrom(index, to, ids) {
  const out = new Map();
  for (const e of index) {
    const from = e.derivedFrom ?? (e.schema < to && e.schema >= SCHEMA_MIN_PRODUCT ? { schema: e.schema, id: e.id } : null);
    if (from) for (const id of e.apps.length ? e.apps.map((a) => productKey(ids[a.id] ?? a.id)) : [e.id]) out.set(id, from);
  }
  return out;
}

export function createSchemaRaise(ctx) {
  const { cache, factsChecked, infoCache, masterSource, rawCache, upgradeRun, upgrading, xmlFiles } = ctx;
  const { acquireWork, boxOf, busyCheck, dirOf, productsGuard, exportBusy, finishUpgrade, listFacts, makeCheckpoint, plainFacts, preparePlan, productsBehind, raiseFolders, noteDerivedFrom, readIndexShared, warmProducts, readProject, relOf, runPrepare, saveProject, segmentCouplerIdsOf, tick } = late(ctx, 'productsBehind', 'raiseFolders', 'acquireWork', 'saveProject', 'segmentCouplerIdsOf', 'boxOf', 'busyCheck', 'dirOf', 'productsGuard', 'exportBusy', 'finishUpgrade', 'listFacts', 'makeCheckpoint', 'plainFacts', 'preparePlan', 'noteDerivedFrom', 'readIndexShared', 'warmProducts', 'readProject', 'relOf', 'runPrepare', 'tick');

  const raisePending = ctx.raisePending;
  const resetAfterRaise = new Map();
  const factsAfterRaise = new Map();
  function markFactsAfterRaise(prj) {
    const ids = factsAfterRaise.get(prj);
    factsAfterRaise.delete(prj);
    if (ids?.length) { try { ctx.refreshFacts?.(prj, ids, { markOnly: true }); } catch (err) { console.warn(`KO-Angaben nach dem Anheben nicht vorgemerkt (${err?.message ?? err}).`); } }
  }
  function persistCouplerReset(prj) {
    const ids = resetAfterRaise.get(prj);
    resetAfterRaise.delete(prj);
    if (!ids?.length) return;
    try {
      const p = readProject(prj);
      let any = false;
      for (const d of p.devices ?? []) if (ids.includes(d.id) && resetLoaded(d, 'groups')) any = true;
      if (any) saveProject(p, { touch: false });
    } catch (err) { console.warn(`„Grp“ der Koppler nach dem Anheben nicht zurückgesetzt (${err?.message ?? err}).`); }
  }
  function raiseCheck(prj, target) {
    const r = raiseChecks(prj, target);
    if (raisePending.has(prj)) throw new StoreError(409, N_('Das Schema des Projekts wird gerade angehoben – bitte warten.'), { code: 'upgradeBusy' });
    return r;
  }
  async function prepareAfterRaise(prj) {
    try {
      const plan = await preparePlan(prj);
      if (plan) await runPrepare(prj, plan, { log: () => {} });
    } catch (err) { console.warn(`Abgeleitete Daten nach dem Anheben nicht vorbereitet (${err?.message ?? err}).`); }
  }
  async function raiseSchema(prj, opts = {}) {
    const closeAfter = () => { if (opts.close) { try { ctx.lockProject(prj); } catch (err) { console.warn(`Projekt nach dem Anheben nicht geschlossen (${err?.message ?? err}).`); } } };
    const progress = opts.progress ?? (() => {});
    let to;
    let from;
    let lock;
    try {
      ({ from, to } = raiseCheck(prj, opts.to));
      productsGuard(prj);
      lock = acquireWork(dirOf(prj), UPGRADE);
    } catch (e) {
      if (!raisePending.has(prj)) closeAfter();
      throw e;
    }
    raisePending.add(prj);
    upgrading.add(prj);
    const lockRoot = workDir(dirOf(prj), UPGRADE);
    try {
      progress({ step: 'master', cancellable: false });
      await tick();
      const { master, error } = to === from ? { master: null } : await masterSource.official(to);
      if (!master && to !== from) throw new StoreError(409, N_('Die Stammdaten (knx_master.xml) für Schema {to} sind nicht verfügbar ({reason}) – Anheben nicht möglich. Ohne Internet: die Datei von {url} laden und als {file} im Datenordner ablegen.'), { code: 'masterMissing' }, { to, reason: error ?? '?', ...masterSource.manualHint?.(to) });
      const result = await raiseRun(prj, { ...opts, master, lock });
      persistCouplerReset(prj);
      markFactsAfterRaise(prj);
      await prepareAfterRaise(prj);
      try { flushDeferred(dirOf(prj)); } catch (err) { console.warn(`Aufgeschobene Dateien nach dem Anheben nicht geschrieben (${err?.message ?? err}).`); }
      return result;
    } finally {
      upgrading.delete(prj);
      if (upgradeRun.prj === prj) upgradeRun.prj = null;
      try { lock.discard(lockRoot, { keepCommit: true }); } catch { }
      lock.release();
      raisePending.delete(prj);
      closeAfter();
    }
  }
  function raiseChecks(prj, target) {
    busyCheck(prj);
    const p = readProject(prj);
    if (p.archived) throw new StoreError(409, N_('Ein Projekt im Archiv lässt sich nicht anheben – bitte zuerst aus dem Archiv holen.'), { code: 'archived' });
    exportBusy(prj);
    const box = boxOf(prj);
    const dir = dirOf(prj);
    const from = p.etsSchema;
    const next = validEtsSchema(from) ? upgradeTarget(from) : null;
    const own = from >= ETS5_SCHEMA && (next === null || target === from) && productsBehind(prj, from) ? from : null;
    const to = target === from && own !== null ? own : next ?? own;
    if (to === null) throw new StoreError(409, N_('Das Projekt hat schon das höchste Schema.'), { code: 'schemaLatest' });
    if (target === undefined || target === null) return { p, box, dir, from, to };
    if (target !== to) {
      throw new StoreError(409, N_('Schema {to} ist kein Ziel für dieses Projekt (Schema {from}) – möglich ist nur Schema {only}.'), { code: 'schemaTarget' }, { to: String(target), from, only: String(to) });
    }
    return { p, box, dir, from, to: target };
  }
  async function raiseRun(prj, { t = KEEP, progress = () => {}, to: target, master = null, checkpoint: withCheckpoint = true, lock = null } = {}) {
    upgradeRun.prj = prj;
    const { p, box, dir, from, to } = raiseChecks(prj, target);
    flushDeferred(dir);
    const fail = (e) => {
      if (!(e instanceof ConvertError)) return e;
      return new StoreError(500, N_('Das Projekt lässt sich nicht nach Schema {to} umschreiben (Fehler {code}).'), { code: 'upgradeFailed' }, { code: e.code, to });
    };
    const liftFail = (e) => { const m = liftFailureMessage(e, to); return new StoreError(409, m.text, { code: 'productLiftFailed', convertCode: e.code }, m.params); };
    const root = workDir(dir, UPGRADE);
    const sub = lock?.nonce ?? 'local';
    upgrading.add(prj);
    upgradeRun.prj = prj;
    const pause = async () => { upgradeRun.prj = null; await tick(); upgradeRun.prj = prj; };
    const offThread = async (job) => { upgradeRun.prj = null; try { return await ctx.liftRunner.run(job); } finally { upgradeRun.prj = prj; } };
    let committed = false;
    try {
      clearWork(root);
      fs.mkdirSync(path.join(root, sub, 'files'), { recursive: true });
      const moves = [];
      let n = 0;
      const stage = (file, bytes) => {
        if (bytes === null) { moves.push({ from: relOf(dir, file), to: null, stage: null }); return; }
        const name = `${sub}/files/${n++}`;
        fs.writeFileSync(path.join(root, ...name.split('/')), bytes, { mode: SECRET });
        const rel = relOf(dir, file);
        moves.push({ from: rel, to: rel, stage: name });
      };
      const stageFile = (rel, src) => {
        const name = `${sub}/files/${n++}`;
        const dest = path.join(root, ...name.split('/'));
        renameSync(src, dest);
        fs.chmodSync(dest, SECRET);
        moves.push({ from: rel, to: rel, stage: name });
        return dest;
      };
      const notes = [];
      const dropped = [];
      let rawFiles = 0;
      const factsByApp = new Map();
      const ets6Counts = emptyCounts();
      let rawJob = null;
      const appIdMap = {};
      const rawNames = FIXED_NAMES.filter((x) => x.endsWith('.xml') && fs.existsSync(rawPath(box, `project/${x}`)));
      progress({ step: 'raw', done: 0, total: rawNames.length, cancellable: false });
      await pause();
      const needApps = new Set();
      const readRawProject = (name) => {
        try { return readBytes(box, rawPath(box, `project/${name}`)); } catch (e) {
          if (e instanceof StoreError) throw e;
          throw new StoreError(409, N_('Die Rohdatei „{file}“ des Imports ist nicht lesbar – das Schema wurde nicht angehoben.'), { code: 'rawUnreadable' }, { file: name });
        }
      };
      {
        let behind = false;
        for (const name of rawNames) {
          const text = decodeText(readRawProject(name));
          const v = schemaOfXml(text);
          if (v !== null && v < to) behind = true;
          if (to >= 21 && /^\d+\.xml$/.test(name) && v <= ETS5_SCHEMA) for (const m of text.matchAll(/Hardware2ProgramRefId="([^"]+)"/g)) { const id = appIdOfHardware2Program(m[1]); if (id) needApps.add(id); }
          progress({ step: 'raw', done: rawNames.indexOf(name) + 1, total: rawNames.length });
          await pause();
        }
        rawJob = async () => {
          if (!behind && !Object.keys(appIdMap).length) return;
          const load = () => {
            const files = {};
            const transfer = [];
            for (const name of rawNames) {
              const buf = readRawProject(name);
              const u8 = new Uint8Array(buf.length);
              u8.set(buf);
              files[name] = u8;
              transfer.push(u8.buffer);
            }
            return { fields: { files }, transfer };
          };
          let r;
          try { r = await offThread({ kind: 'project', to, head: to <= ETS5_SCHEMA, appIdMap, factsByApp: Object.fromEntries(factsByApp), stamp: etsTime(now()), load }); } catch (e) {
            if (e instanceof ConvertError && e.code === 'schemaTooOld') {
              throw new StoreError(409, N_('Das Projekt stammt aus einem Schema vor {min} (ETS4) und lässt sich nicht nach Schema {to} umschreiben.'), { code: 'schemaTooOld' }, { min: SCHEMA_MIN, to });
            }
            throw fail(e);
          }
          if (!r) return;
          for (const k of Object.keys(r.counts)) ets6Counts[k] += r.counts[k];
          for (const name of r.changed) {
            stage(rawPath(box, `project/${name}`), sealFor(box, Buffer.from(r.data[name].buffer, r.data[name].byteOffset, r.data[name].length)));
            rawFiles += 1;
          }
          notes.push(...r.notes);
          dropped.push(...r.dropped);
        };
      }
      const index = readIndexShared(prj);
      let kept = 0;
      let rewritten = 0;
      const noteResult = (r) => {
        notes.push(...r.notes);
        mergeIdMaps(appIdMap, r.appIdMap);
        for (const n of r.removed) if (/(^|\/)Baggages\.xml$/.test(n) && to > ETS5_SCHEMA) ets6Counts.baggages++;
      };
      const unreadable = (e) => new StoreError(409, N_('Die Produktdatei „{file}“ im Projektkatalog ist nicht lesbar – das Schema wurde nicht angehoben.'), { code: 'productUnreadable' }, { file: e.file });
      const fileReadable = (e) => !e.readable || e.readable();
      const liftCause = (e, err) => {
        console.error(`Anheben der Produktdatei ${e.file} gescheitert:`, err);
        if (!fileReadable(e)) return unreadable(e);
        return new StoreError(409, N_('Beim Anheben der Produktdatei „{file}“ ist ein Fehler aufgetreten: {detail} – das Schema wurde nicht angehoben.'), { code: 'productLiftError' }, { file: e.file, detail: String(err?.message ?? err) });
      };
      const tooOld = (schema) => new StoreError(409, N_('Die Produktdaten haben Schema {schema} (älter als {min}, ETS4) und lassen sich nicht für ein ETS6-Projekt umwandeln. Sie sind nur in einem ETS5-Projekt verwendbar.'),
        { code: 'productSchemaOld', schema }, { schema, min: SCHEMA_MIN_PRODUCT });
      const liftError = (e, err) => {
        if (err instanceof StoreError) return err;
        if (err instanceof ConvertError && err.code === 'schemaTooOld') {
          if (to <= ETS5_SCHEMA) return true;
          return tooOld(e.schema);
        }
        if (err instanceof ConvertError) return liftFail(err);
        return liftCause(e, err);
      };
      const appLoc = new Map();
      const prodDir = path.join(root, sub, 'products');
      fs.mkdirSync(prodDir, { recursive: true });
      const known = {};
      let seq = 0;
      const exec = async (job, e) => {
        try { return await offThread(job); } catch (err) {
          const x = liftError(e, err);
          if (x === true) throw unreadable(e);
          throw x;
        }
      };
      {
        const r = await raiseFolders(prj, { index, to, run: {
          exec, pause, known, needApps, factsByApp, appLoc, stageFile, note: noteResult, outFor: (ext) => path.join(prodDir, `${seq++}.${ext}`), drop: (rel) => moves.push({ from: rel, to: null, stage: null }),
          step: (done, of) => progress({ step: 'products', done, total: of, cancellable: false }), tooOld: (schema) => { if (to > ETS5_SCHEMA) throw tooOld(schema); },
        } });
        kept += r.kept;
        rewritten += r.rewritten;
      }
      for (const id of needApps) {
        if (factsByApp.has(id) || !appLoc.has(id)) continue;
        await pause();
        try { const f = await offThread({ kind: 'facts', ...appLoc.get(id) }); if (f) factsByApp.set(id, f); } catch { }
      }
      for (const [oldId, k] of Object.entries(known)) if (factsByApp.has(oldId) && k.id !== oldId) factsByApp.set(k.id, factsByApp.get(oldId));
      fs.rmSync(prodDir, { recursive: true, force: true });
      let outerRewritten = 0;
      {
        const names = outerNames(box).filter((n) => MANUFACTURER_XML.test(n));
        const writer = outerWriter(box);
        const byManu = new Map();
        const unreadableOuter = (name) => new StoreError(409, N_('Die Produktdatei „{file}“ im Projektkatalog ist nicht lesbar – das Schema wurde nicht angehoben.'), { code: 'productUnreadable' }, { file: name });
        const readXml = (name) => { try { return readOuter(box, name); } catch (err) { if (err instanceof StoreError) throw err; throw unreadableOuter(name); } };
        for (const name of names.sort()) {
          await pause();
          const buf = readXml(name);
          const fromSchema = schemaOfXml(decodeText(buf.subarray(0, 9000)));
          if (fromSchema === null || fromSchema > to) continue;
          if (fromSchema < SCHEMA_MIN_PRODUCT) {
            if (to <= ETS5_SCHEMA) { kept += 1; continue; }
            throw tooOld(fromSchema);
          }
          const manu = name.split('/')[0];
          if (!byManu.has(manu)) byManu.set(manu, { names: new Set(), behind: false });
          const g = byManu.get(manu);
          g.names.add(name);
          if (fromSchema < to) g.behind = true;
        }
        for (const g of byManu.values()) {
          if (!g.behind) continue;
          await pause();
          const load = () => {
            const files = {};
            const transfer = [];
            for (const name of g.names) {
              const buf = readXml(name);
              const u8 = new Uint8Array(buf.length);
              u8.set(buf);
              files[name] = u8;
              transfer.push(u8.buffer);
            }
            return { fields: { files }, transfer };
          };
          let r;
          try { r = await offThread({ kind: 'outer', to, known, dropEmptyBaggages: to > ETS5_SCHEMA, load }); } catch (err) {
            if (err instanceof ConvertError) throw liftFail(err);
            throw err;
          }
          notes.push(...r.notes);
          mergeIdMaps(appIdMap, r.appIdMap);
          for (const n of r.removed) if (g.names.has(n)) stage(outerFile(box, n), null);
          const byOld = new Map((r.moves ?? []).map((m) => [m.to, m.from]));
          for (const n of r.emptyBaggages) { if (g.names.has(n)) stage(outerFile(box, n), null); ets6Counts.baggages++; }
          for (const name of r.changed.filter((n) => !r.emptyBaggages.includes(n))) {
            const was = byOld.get(name) ?? name;
            const data = Buffer.from(r.data[name].buffer, r.data[name].byteOffset, r.data[name].length);
            const at = writer.place(name);
            stage(at.file, sealFor(box, at.pack(data)));
            if (was !== name) stage(outerFile(box, was), null);
            outerRewritten += 1;
          }
        }
        const masterFile = rawPath(box, 'outer/knx_master.xml');
        if (master?.data) {
          if (fs.existsSync(masterFile)) {
            let old = null;
            try { old = readBytes(box, masterFile); } catch (err) { if (err instanceof StoreError) throw err; }
            const oldSchema = old ? schemaOfXml(decodeText(old)) : null;
            if (old && oldSchema !== null && oldSchema !== to) stage(masterFile, sealFor(box, Buffer.from(master.data)));
          } else {
            stage(masterFile, sealFor(box, Buffer.from(master.data)));
          }
        }
      }
      await rawJob?.();
      progress({ step: 'checkpoint', cancellable: false });
      await pause();
      const checkpoint = withCheckpoint ? makeCheckpoint(prj, box, 'upgradeSchema') : null;
      const next = { ...p, etsSchema: to, namespace: namespaceOfSchema(to), modified: now() };
      fs.writeFileSync(path.join(root, sub, 'summary.clear'), JSON.stringify((box.cipher ? listFacts : plainFacts)({ ...next, id: prj, productsBehind: false }), null, 2));
      moves.push({ from: 'summary.json', to: 'summary.json', stage: `${sub}/summary.clear` });
      progress({ step: 'finish', cancellable: false });
      await pause();
      upgradeRun.prj = null;
      try { await commitPlan(root, { moves }, { tick, check: () => lock?.check() }); } finally { upgradeRun.prj = prj; }
      committed = true;
      finishUpgrade(dir);
      await warmProducts(prj);
      noteDerivedFrom(prj, raisedFrom(index, to, appIdMap));
      const was = { ...p };
      Object.assign(p, next);
      try { const ids = changedCouplersBetween(withSegmentCouplers(was, segmentCouplerIdsOf(prj, was)), withSegmentCouplers(p, segmentCouplerIdsOf(prj, p))); if (ids.length) resetAfterRaise.set(prj, ids); } catch (err) { console.warn(`Filtertabellen der Koppler nach dem Anheben nicht geprüft (${err?.message ?? err}).`); }
      let report;
      try {
      const lines = (p.topology?.areas ?? []).reduce((count, a) => count + (a.lines?.length ?? 0), 0);
      const before = etsCaps(from);
      const after = etsCaps(to);
      const classChange = before.ets5 && !after.ets5;
      const warn = [];
      for (const w of liftNoteWarnings(notes, { ets6Schema: to })) warn.push({ code: w.code, text: format(t(w.text, w.params), w.params ?? {}) });
      const droppedAttrs = dropped;
      if (droppedAttrs.length) {
        const count = droppedAttrs.reduce((c, d) => c + (d.count ?? 1), 0);
        warn.push({ code: 'upgradeDropped', text: format(t(count === 1 ? N_('Beim Umschreiben nach Schema {to} entfällt 1 Attribut, das es dort nicht gibt.') : N_('Beim Umschreiben nach Schema {to} entfallen {count} Attribute, die es dort nicht gibt.'), { to, count }), { to, count }) });
      }
      const c6 = ets6Counts;
      if (c6.spaceTags || c6.allocatorArgs || c6.comTexts || c6.comRefs || c6.security || c6.nodeTexts || c6.baggages) {
        const p = { tags: c6.spaceTags, args: c6.allocatorArgs, texts: c6.comTexts, refs: c6.comRefs, security: c6.security, nodes: c6.nodeTexts, baggages: c6.baggages };
        warn.push({ code: 'ets6Import', text: format(t(N_('Wie beim Einlesen in der ETS6 umgesetzt: {tags} Raumnutzungen als Tag, {args} Modul-Argumente als berechneter Wert, {texts} KO-Texte nach dem Standardtext der Applikation entfernt, {refs} KO-Einträge ohne weitere Angaben entfernt, {security} leere Sicherheitsangaben, {nodes} abgeleitete Namen im Gruppenobjekt-Baum, {baggages} leere Baggage-Dateien.'), p), p) });
      }
      if (c6.comTextsUnknown || c6.allocatorOpen) {
        const p = { texts: c6.comTextsUnknown, args: c6.allocatorOpen };
        warn.push({ code: 'ets6ImportOpen', text: format(t(N_('Nicht wie in der ETS6 umgesetzt, weil die Angaben der Applikation fehlen oder nicht auswertbar sind: {texts} KO-Texte und {args} Modul-Argumente bleiben wie in der ETS5.'), p), p) });
      }
      if (kept) warn.push({ code: 'productSchemaOld', text: format(t(kept === 1 ? N_('1 Herstellerdatei der Produktdaten hat ein Schema älter als {min} (ETS4) und bleibt unverändert im Originalschema (ungeprüft).') : N_('{count} Herstellerdateien der Produktdaten haben ein Schema älter als {min} (ETS4) und bleiben unverändert im Originalschema (ungeprüft).'), { count: kept, min: SCHEMA_MIN_PRODUCT }), { count: kept, min: SCHEMA_MIN_PRODUCT }) });
      if (classChange) warn.push({ code: 'ets5Closed', text: t('Die ETS5 kann dieses Projekt nach dem Anheben nicht mehr öffnen; ein Herabstufen gibt es nicht. Der Zustand davor bleibt als Sicherung („Vor dem Anheben des Schemas“) erhalten.') });
      if (rewritten || outerRewritten) warn.push({ code: 'productSignature', text: t('Die Herstellersignatur (M-XXXX.signature) entfällt, weil die Herstellerdateien umgeschrieben wurden; die Datei muss extern signiert werden.') });
      warn.push({ code: 'signature', text: t('Die Projektdatei muss nach dem Export extern signiert werden, bevor die ETS6 sie öffnet.') });
      report = {
        from, to, classChange, rawFiles, products: rewritten,
        ...(classChange && { segments: { lines, segments: lines } }),
        newlyFree: {
          spaceUsages: after.maxSpaceUsage > before.maxSpaceUsage ? { from: before.maxSpaceUsage + 1, to: after.maxSpaceUsage } : null,
          functionTypes: after.functionTypeMax > before.functionTypeMax ? ['FT-10'] : [],
          projectType: after.projectType && !before.projectType,
        },
        notes: warn,
      };
      } catch (err) {
        console.error('Bericht des Anhebens nicht erstellt:', err?.message ?? err);
        report = { from, to, classChange: false, rawFiles, products: rewritten, newlyFree: { spaceUsages: null, functionTypes: [], projectType: false }, notes: [] };
      }
      dropMemory(prj, 'schema');
      factsAfterRaise.set(prj, (p.devices ?? []).filter((d) => d.appId).map((d) => d.id));
      return { etsSchema: to, from, to, checkpoint, report };
    } catch (e) {
      if (!committed) { if (lock) { if (!lock.discard(root)) throw lock.lost(); } else clearWork(root); }
      if (committed && e && typeof e === 'object') { if (e instanceof StoreError) e.extra = { ...e.extra, committed: true }; else e.upgradeCommitted = true; }
      throw e;
    } finally {
      upgrading.delete(prj);
      upgradeRun.prj = null;
      for (const k of cache.keys()) if (k.startsWith(prj + '/')) cache.delete(k);
      for (const c of [rawCache, infoCache]) c.delete(prj);
      factsChecked.delete(prj);
      xmlFiles.delete(prj);
      dropDerived(dir);
      discardDeferred(dir);
    }
  }
  const upgradeEts6 = raiseSchema;

  return { raiseCheck, raiseSchema, upgradeEts6 };
}

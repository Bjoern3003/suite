
import fs from 'node:fs';
import { renameSync, writeFileDurable } from '../fs-retry.js';
import path from 'node:path';
import crypto from 'node:crypto';
import AdmZip from '../../../shared/core/adm-zip-namen.js';
import { readKnxprod, localize, appLang } from '../../../shared/core/knxprod.js';
import { checkProductSchemaOld } from './product-schema-old.js';
import { checkProductBlocked } from './product-blocked.js';
import {
  readMeta, metaFields, metaStale, ownAppsOnly, rebuiltEntry, findSameVersion, latestStateIndex, movedAt, stateAt, entrySummary, conflictSummary, supersededBy, supersedesFor, remapState,
} from '../../../shared/core/meta.js';
import { forApps } from '../../../shared/core/knxproj-products.js';
import { checkKnxprodFile } from '../knxproj/check.js';
import { checkZipLimits } from '../zip-limits.js';
import { convertKnxprodBuffer } from './knxprod-schema.js';
import { ConvertError, ETS6_SCHEMA } from '../../../shared/knx-convert/src/index.js';
import { liftFailureError, liftNoteWarnings, productRaisedWarning } from '../../../shared/core/knxproj-products-lift.js';
import { StoreError } from './projects.js';
import { format, N_ } from '../../../shared/core/i18n.js';
import { dataLayout } from '../../../shared/repo/data-layout.mjs';
import { readJsonState, unreadableError } from './read-safe.js';

const CACHE_MAX = 4;
const REBUILD_BATCH_BYTES = 3 * 1024 * 1024;
class ProbeNeeded extends Error {}
class PrepareNeeded extends Error {}
const PROBE_QUIET_CODES = new Set(['productHashComputed', 'hardware2ProgramHashComputed', 'hardware2ProgramHashSkipped', 'productHashStale']);

export function createCatalog({ dataDir, stateStore, metaRunner = null, rebuildBatchBytes = REBUILD_BATCH_BYTES }) {
  if (!dataDir) throw new Error('createCatalog: dataDir fehlt');
  const { products: PROD_DIR, catalogIndex: INDEX_FILE, catalogBak: INDEX_BAK } = dataLayout(dataDir).shared;

  fs.mkdirSync(PROD_DIR, { recursive: true });

  const readIndexFile = (file) => readJsonState(file, Array.isArray);

  function loadIndex(log = console.error) {
    const f = readIndexFile(INDEX_FILE);
    if (f.state === 'ok') return { list: f.data, blocked: false };
    if (f.state === 'none') return { list: [], blocked: false, none: true };
    if (f.state === 'io') {
      log(`catalog.json ist gerade nicht lesbar (${f.error?.code ?? 'E/A-Fehler'}) – der Katalog wird nicht verändert.`);
      return { list: [], blocked: true };
    }
    const b = readIndexFile(INDEX_BAK);
    if (b.state === 'ok') { log(`catalog.json ist unlesbar – es gilt die Sicherung ${path.basename(INDEX_BAK)}.`); return { list: b.data, blocked: false }; }
    log('catalog.json ist unlesbar und es gibt keine lesbare Sicherung – der Katalog wird nicht verändert.');
    return { list: [], blocked: true };
  }
  const start = loadIndex();
  let blocked = start.blocked;
  let index = start.list;
  const cache = new Map();
  const DELETE_MARK = /^([0-9a-f]{16})\.knxprod\.delete$/;
  const pendingDelete = new Set();
  function sweepOrphans() {
    if (blocked) return;
    let names;
    try { names = fs.readdirSync(PROD_DIR); } catch { names = []; }
    const marked = new Set([...pendingDelete, ...names.map((n) => DELETE_MARK.exec(n)?.[1]).filter(Boolean)]);
    if (!marked.size) return;
    const disk = readIndexFile(INDEX_FILE);
    if (disk.state !== 'ok') return;
    const known = new Set([...disk.data, ...index].map((p) => p?.id));
    for (const id of marked) {
      const mark = path.join(PROD_DIR, `${id}.knxprod.delete`);
      try {
        if (!known.has(id)) fs.rmSync(path.join(PROD_DIR, `${id}.knxprod`), { force: true });
        fs.rmSync(mark, { force: true });
        pendingDelete.delete(id);
      } catch (e) { console.error('Verwaiste Produktdatei weiterhin nicht gelöscht', id, e?.message ?? e); }
    }
  }
  const ioUnreadable = () => unreadableError('catalogIoUnreadable', N_('Der globale Katalog (catalog.json) ist gerade nicht lesbar – es wurde nichts geändert. Bitte später erneut versuchen.'));

  function refresh() {
    if (!blocked) return;
    const next = loadIndex(() => {});
    if (next.blocked) return;
    if (next.none && fs.existsSync(INDEX_BAK)) return;
    index = next.list;
    cache.clear();
    blocked = false;
  }
  function assertWritable() {
    refresh();
    const f = readIndexFile(INDEX_FILE);
    if (f.state === 'io') throw ioUnreadable();
    if (blocked) throw new StoreError(500, N_('Der globale Katalog (catalog.json) ist unlesbar – es wird nichts gespeichert, um ihn nicht zu überschreiben. Bitte die Datei im Datenordner reparieren oder catalog.bak.json als catalog.json zurückkopieren.'), { code: 'catalogUnreadable' });
  }
  function mutating(fn) {
    const snapshot = structuredClone(index);
    try { return fn(); } catch (e) { index = snapshot; cache.clear(); throw e; }
  }
  function saveIndex(list = index) {
    const before = readIndexFile(INDEX_FILE);
    if (before.state === 'io') throw ioUnreadable();
    writeFileDurable(INDEX_FILE + '.tmp', JSON.stringify(list, null, 2));
    if (before.state === 'ok') fs.copyFileSync(INDEX_FILE, INDEX_BAK);
    renameSync(INDEX_FILE + '.tmp', INDEX_FILE);
  }

  function settleStates(targetPid, toApp, from) {
    if (!stateStore) return;
    const parts = [{ pid: targetPid, app: toApp }, ...from];
    const states = parts.map((x) => stateStore.getState(x.pid, x.app));
    const win = latestStateIndex(states);
    if (win <= 0) return;
    const winner = parts[win];
    const own = states[0];
    if (own && !winner.dropped) return;
    stateStore.putState(targetPid, toApp, remapState(states[win], winner.app, toApp), { at: movedAt(states) });
    if (own) stateStore.putState(winner.pid, winner.app, remapState(own, toApp, winner.app), { at: stateAt(own) });
  }

  function addProduct(buffer, fileName, opts = {}) {
    assertWritable();
    const r = mutating(() => addProductRaw(buffer, fileName, opts));
    sweepOrphans();
    return r;
  }
  async function addProductAsync(buffer, fileName, { probe, prepare, onProbe, ...opts } = {}) {
    let prepared = null;
    let probed = null;
    for (;;) {
      try {
        return addProduct(buffer, fileName, { ...opts, probeAsync: true, ...(prepare && { prepareAsync: true, prepared }), probe: probed });
      } catch (e) {
        if (e instanceof PrepareNeeded) {
          try { prepared = await prepare(buffer); } catch (err) { prepared = { error: err }; }
          continue;
        }
        if (!(e instanceof ProbeNeeded)) throw e;
      }
      onProbe?.();
      try { probed = await probe(buffer); } catch (e) {
        if (!(e instanceof ConvertError)) throw e;
        probed = { error: e };
      }
    }
  }
  function addProductRaw(buffer, fileName, { overwrite = false, onlyOwnApps = false, derivedFrom = null, probeLift = true, probeAsync = false, probe: probed = null, prepareAsync = false, prepared = null } = {}) {
    const id = crypto.createHash('sha1').update(buffer).digest('hex').slice(0, 16);
    const existing = index.find((p) => p.id === id);
    if (existing) {
      if (!overwrite) return { entry: existing, isNew: false, conflict: { identical: true, entries: [entrySummary(existing)] } };
      existing.file = fileName;
      existing.added = new Date().toISOString();
      saveIndex();
      return { entry: existing, isNew: false, replaced: [] };
    }
    const newer = !overwrite && supersededBy(index, id);
    if (newer) return { entry: newer, isNew: false, superseded: { entries: [entrySummary(newer)] } };

    let check, all, zip, apps;
    if (prepared) {
      if (prepared.error) throw prepared.error;
      ({ check, all } = prepared);
    } else if (prepareAsync) {
      throw new PrepareNeeded();
    } else {
      checkProductBlocked(buffer, (text, params) => Object.assign(new Error(format(text, params)), { text, params, code: 'PRODUCT_BLOCKED' }));
      checkZipLimits(buffer);
      check = checkKnxprodFile(buffer);
      zip = new AdmZip(buffer);
      apps = readKnxprod(buffer);
      all = metaFields(readMeta(zip), apps);
    }
    const fields = onlyOwnApps ? forApps(all) : all;
    checkProductSchemaOld(fields.schema);
    const same = findSameVersion(index, fields, id);
    if (same.length && !overwrite) return { entry: null, isNew: false, conflict: { identical: false, entries: same.map(conflictSummary) } };

    if (probeLift && !derivedFrom && fields.schema < ETS6_SCHEMA) {
      let probe = probed;
      if (!probe && probeAsync) throw new ProbeNeeded();
      if (!probe) {
        try { probe = convertKnxprodBuffer(buffer, ETS6_SCHEMA, { probeOnly: true }); } catch (e) { probe = { error: e }; }
      }
      if (probe.error) {
        if (probe.error instanceof ConvertError) throw liftFailureError(probe.error, ETS6_SCHEMA);
        probe = null;
      }
      const notes = (probe?.notes ?? []).filter((n) => !PROBE_QUIET_CODES.has(n.code));
      if (probe) check.info.push(productRaisedWarning(fields.schema, ETS6_SCHEMA));
      if (notes.length) check.warnings.push(...liftNoteWarnings(notes, { ets6Schema: ETS6_SCHEMA }).map(({ code, text, params }) => ({ code, text, params })));
    }

    const prodFile = path.join(PROD_DIR, id + '.knxprod');
    writeFileDurable(prodFile + '.tmp', buffer);
    renameSync(prodFile + '.tmp', prodFile);
    let entry;
    const replaced = [];
    const dropped = [];
    let settleMoves = new Map();
    try {
      entry = { id, file: fileName, size: buffer.length, added: new Date().toISOString(), ...fields, ...(derivedFrom && { derivedFrom }) };
      index.push(entry);
      const moves = new Map();
      for (const { entry: old, pairs, covered } of same) {
        for (const [fromApp, toApp] of pairs) {
          if (!moves.has(toApp)) moves.set(toApp, []);
          moves.get(toApp).push({ pid: old.id, app: fromApp, dropped: !!covered });
        }
        if (!covered) continue;
        index = index.filter((p) => p.id !== old.id);
        cache.delete(old.id);
        replaced.push({ from: old.id, to: id, apps: pairs });
        dropped.push(old);
      }
      const supersedes = supersedesFor(dropped, id);
      if (supersedes) entry.supersedes = supersedes;
      saveIndex();
      settleMoves = moves;
    } catch (e) { fs.rmSync(prodFile, { force: true }); throw e; }
    for (const [toApp, from] of settleMoves) {
      try { settleStates(id, toApp, from); } catch (e) { console.error('Gerätestände nicht umgezogen', id, toApp, e?.message ?? e); }
    }
    for (const old of dropped) {
      try { fs.rmSync(path.join(PROD_DIR, old.id + '.knxprod'), { force: true }); } catch (e) { console.error('Alte Produktdatei nicht gelöscht', old.id, e?.message ?? e); }
    }
    if (apps) remember(id, { apps, zip });
    return { entry, isNew: true, replaced, check };
  }

  function remember(id, parsed) {
    cache.delete(id);
    cache.set(id, parsed);
    while (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value);
  }

  function getProduct(id) {
    refresh();
    if (cache.has(id)) { const p = cache.get(id); remember(id, p); return p; }
    if (!index.some((p) => p.id === id)) return null;
    const file = path.join(PROD_DIR, id + '.knxprod');
    if (!fs.existsSync(file)) return null;
    const buffer = fs.readFileSync(file);
    const parsed = { apps: readKnxprod(buffer), zip: new AdmZip(buffer) };
    remember(id, parsed);
    return parsed;
  }

  function getTemplate(id, appId, lang) {
    const p = getProduct(id);
    if (!p) return null;
    p.localizedTemplates ??= new Map();
    const raw = p.apps.find((a) => a.id === appId);
    if (!raw) return null;
    const l = appLang(raw, lang);
    const key = `${appId}/${l}`;
    let tpl = p.localizedTemplates.get(key);
    if (!tpl) p.localizedTemplates.set(key, tpl = localize(raw, l));
    return tpl;
  }

  function getFile(id) {
    refresh();
    if (!index.some((p) => p.id === id)) return null;
    try { return fs.readFileSync(path.join(PROD_DIR, id + '.knxprod')); } catch { return null; }
  }

  function listProducts() { refresh(); return index; }
  function getEntry(id) { refresh(); return index.find((p) => p.id === id) ?? null; }

  function removeProduct(id) {
    assertWritable();
    const removed = mutating(() => {
      const before = index.length;
      index = index.filter((p) => p.id !== id);
      if (index.length === before) return false;
      saveIndex();
      return true;
    });
    if (!removed) return false;
    cache.delete(id);
    try {
      fs.rmSync(path.join(PROD_DIR, id + '.knxprod'), { force: true });
      sweepOrphans();
    } catch (e) {
      console.error('Produktdatei nicht gelöscht', id, e?.message ?? e);
      pendingDelete.add(id);
      try { fs.writeFileSync(path.join(PROD_DIR, `${id}.knxprod.delete`), ''); } catch { }
    }
    return true;
  }

  const rebuild = { rebuilding: false, done: 0, total: 0, failed: 0 };
  let rebuildRun = null;
  let rebuildStopped = false;
  let rebuildAbort = null;
  const rebuildStatus = () => ({ ...rebuild });

  function rebuildStale({ onProgress = null, log = console.log } = {}) {
    if (!rebuildRun) {
      rebuildStopped = false;
      rebuildAbort = new AbortController();
      rebuildRun = runRebuild(onProgress, log).finally(() => { rebuildRun = null; });
    }
    return rebuildRun;
  }
  function stopRebuild() {
    rebuildStopped = true;
    rebuildAbort?.abort();
    return rebuildRun ?? Promise.resolve(null);
  }

  function rebuildBatches(entries) {
    const groups = [];
    let cur = [];
    let sum = 0;
    for (const e of entries) {
      const size = Number(e.size) || 0;
      if (cur.length && sum + size > rebuildBatchBytes) { groups.push(cur); cur = []; sum = 0; }
      cur.push(e);
      sum += size;
    }
    if (cur.length) groups.push(cur);
    return groups;
  }

  async function runRebuild(onProgress, log) {
    const signal = rebuildAbort.signal;
    refresh();
    const stale = blocked ? [] : index.filter(metaStale).map((e) => e.id);
    Object.assign(rebuild, { rebuilding: stale.length > 0, done: 0, total: stale.length, failed: 0 });
    if (!stale.length) return { ...rebuild, written: false, ms: 0 };
    if (!metaRunner) { rebuild.rebuilding = false; throw new Error('createCatalog: metaRunner fehlt (der Neuaufbau läuft nie im Haupt-Thread)'); }
    const t0 = performance.now();
    let last = 0;
    const report = (force = false) => {
      const now = performance.now();
      if (!onProgress || (!force && now - last < 250)) return;
      last = now;
      try { onProgress(rebuildStatus()); } catch { }
    };
    report(true);
    const fresh = new Map();
    for (const group of rebuildBatches(index.filter(metaStale))) {
      if (rebuildStopped) break;
      const items = group.filter((e) => { const cur = index.find((x) => x.id === e.id); return cur && metaStale(cur); })
        .map((e) => ({ id: e.id, file: path.join(PROD_DIR, e.id + '.knxprod'), own: ownAppsOnly(e) }));
      let results = [];
      if (items.length) {
        try { results = await metaRunner(items, { signal }); } catch (e) {
          if (rebuildStopped) break;
          results = items.map((it) => ({ id: it.id, error: { message: String(e?.message ?? e) } }));
        }
        if (rebuildStopped) break;
      }
      for (const r of results) {
        if (r.fields) fresh.set(r.id, r.fields);
        else {
          rebuild.failed++;
          console.error('Kurzfassung nicht neu abgeleitet, der Eintrag bleibt unverändert', r.id, r.error?.message ?? r.error);
        }
      }
      rebuild.done += group.length;
      report();
    }
    let written = false;
    if (fresh.size && !rebuildStopped) {
      try {
        assertWritable();
        written = mutating(() => {
          let n = 0;
          const next = index.map((e) => {
            const f = fresh.get(e.id);
            if (!f || !metaStale(e)) return e;
            n++;
            return rebuiltEntry(e, f);
          });
          if (!n) return false;
          index = next;
          saveIndex();
          return true;
        });
      } catch (e) {
        console.error('Katalogindex nach dem Neuaufbau nicht gespeichert – alles bleibt wie vorher, der nächste Start versucht es erneut', e?.message ?? e);
      }
    }
    const ms = Math.round(performance.now() - t0);
    rebuild.rebuilding = false;
    report(true);
    if (written) log(`Katalog: ${fresh.size} Kurzfassungen aus den Produktdateien neu abgeleitet (${ms} ms${rebuild.failed ? `, ${rebuild.failed} unverändert` : ''})`);
    return { ...rebuild, written, ms };
  }

  sweepOrphans();

  return { addProduct, addProductAsync, getProduct, getTemplate, getFile, getEntry, listProducts, removeProduct, rebuildStale, rebuildStatus, stopRebuild };
}

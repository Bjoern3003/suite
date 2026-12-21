
import fs from 'node:fs';
import path from 'node:path';
import { DAMAGED_PRODUCTS, normalizeBackup, dayOf } from '../../../../shared/core/backup.js';
import { N_ } from '../../../../shared/core/i18n.js';
import { dropDerived, dropMemory, onDropMemory } from './derive.js';
import { background, damageOf, isDamage, statKeys } from './xml-doc.js';
import { isProductRel } from '../../../../shared/server/product-places.js';
import { isId, RESTORE, StoreError, workDir, clearWork } from './base.js';
import { checkText } from './checks.js';
import { late } from './ctx.js';
import { knxprojProtection } from '../../knxproj/rewrap.js';
import { commitPlan, SECRET } from './io.js';
import { isProjectXml } from './project-names.js';

export function createCheckpoints(ctx) {
  const { appChanging, backup, ROOT, cache, factsChecked, infoCache, openProjects, rawCache, rekeying, restoring, snapshots, upgrading, xmlFiles } = ctx;
  const { acquireWork, foreignWork, boxOf, busyCheck, busyHeavy, dirOf, exists, exportBusy, finishRekey, finishRestore, finishUpgrade, isStateRel, lockedError, lockState, openBox, resume, productsGuard, productsProblem, productsRescue, refreshSummary, tick, xmlFilesEntry, xmlTree } = late(ctx, 'acquireWork', 'foreignWork', 'boxOf', 'busyCheck', 'busyHeavy', 'dirOf', 'exists', 'exportBusy', 'finishRekey', 'finishRestore', 'finishUpgrade', 'isStateRel', 'lockedError', 'lockState', 'openBox', 'resume', 'productsGuard', 'productsProblem', 'productsRescue', 'refreshSummary', 'tick', 'xmlFilesEntry', 'xmlTree');

  let firstRun = true;
  let lastFullPrune = 0;
  const pendingBackups = new Set();
  const backupRetryAt = new Map();
  const productsHeld = new Map();
  const PRODUCTS_TICKS = 5;
  const backupRestoring = new Set();

  onDropMemory((prj) => snapshots.forget(prj));
  const CHECKPOINT_REASON = /^[A-Za-z]{1,40}$/;
  const checkpointFailed = (e) => Object.assign(new StoreError(500, N_('Der Checkpoint konnte nicht angelegt werden – die Aktion wurde nicht ausgeführt: {detail}'),
    { code: 'checkpoint' }, { detail: String(e?.message ?? e) }), { cause: e });

  const pruneQueue = new Set();
  let pruneTimer = null;
  function settlePrune() {
    if (pruneTimer) { clearImmediate(pruneTimer); pruneTimer = null; }
    const busyAgain = new Set();
    for (const prj of [...pruneQueue]) {
      pruneQueue.delete(prj);
      if (!isId(prj) || !exists(prj)) continue;
      if (rekeying.has(prj) || restoring.has(prj) || upgrading.has(prj) || appChanging?.has(prj) || backupRestoring.has(prj) || foreignWork(prj)) { busyAgain.add(prj); continue; }
      try { snapshots.prune(prj, Date.now(), { kind: 'checkpoint' }); } catch (e) {
        if (e?.extra?.code !== 'snapshotUnreadable') snapshots.warnOnce(`prune-later/${prj}`, () => console.warn(`Sicherungen von ${prj}: Aufräumen der Checkpoints fehlgeschlagen: ${e?.message ?? e}`));
      }
    }
    for (const prj of busyAgain) pruneLater(prj);
  }
  function pruneLater(prj) {
    pruneQueue.add(prj);
    if (!pruneTimer) { pruneTimer = setImmediate(settlePrune); pruneTimer.unref?.(); }
  }

  function closeCheckpoint(prj) {
    try {
      if (!ctx.writtenProjects?.has(prj)) return;
      const done = () => ctx.writtenProjects.delete(prj);
      if (!openProjects.has(prj) || isArchived(prj)) { done(); return; }
      if (restoring.has(prj) || rekeying.has(prj) || upgrading.has(prj) || appChanging?.has(prj) || backupRestoring.has(prj) || foreignWork(prj)) return;
      if (normalizeBackup(backup()).checkpoint <= 0) { done(); return; }
      const box = openBox(prj);
      const problem = productsProblem(prj);
      if (problem) throw problem;
      if (xmlProblem(prj, box, { inBackground: true })) return;
      if (snapshots.pendingDigest(prj, box) !== null && snapshots.create(prj, box, { kind: 'checkpoint', reason: 'timer', checked: true, lenient: true })) pruneLater(prj);
      done();
    } catch (e) {
      if (e?.extra?.code !== 'snapshotUnreadable') console.warn(`Sicherungen von ${prj}: Checkpoint beim Schließen fehlgeschlagen: ${e?.message ?? e}`);
    }
  }

  const isProductFile = (rel) => rel.startsWith('catalog/') || isProductRel(rel);
  function makeCheckpoint(prj, box, reason, { prune = true, force = false, rescue = false } = {}) {
    if (!CHECKPOINT_REASON.test(reason)) throw new Error(`Ungültiger Anlass: ${reason}`);
    if (!rescue) productsGuard(prj);
    try {
      const info = snapshots.create(prj, box, { kind: 'checkpoint', reason: rescue ? DAMAGED_PRODUCTS : reason, force: force || rescue, lenient: true, ...(rescue && { mayMiss: isProductFile }) });
      if (prune && info) pruneLater(prj);
      return info;
    } catch (e) {
      if (e instanceof StoreError) throw e;
      throw checkpointFailed(e);
    }
  }
  function checkpointRun(prj, reason) {
    if (!isId(prj) || !exists(prj)) return { done: false, info: null };
    let box;
    try { box = boxOf(prj); } catch (e) { if (e instanceof StoreError) return { done: false, info: null }; throw e; }
    const damaged = xmlProblem(prj, box);
    if (damaged) throw damaged;
    return { done: true, info: makeCheckpoint(prj, box, reason) };
  }
  const checkpoint = (prj, reason) => checkpointRun(prj, reason).info;
  const guarded = (reason, fn) => (prj, ...args) => { checkpoint(prj, reason); return fn(prj, ...args); };
  const guardedSteps = (reason, gen) => function* guardedRun(prj, ...args) { checkpoint(prj, reason); return yield* gen(prj, ...args); };
  const BATCH_RE = /^[A-Za-z0-9_-]{8,64}$/;
  const BATCH_TTL = 10 * 60 * 1000;
  const BATCH_MAX = 100;
  const batches = new Map();
  const guardedBatch = (reason, fn) => (prj, id, { batch } = {}) => {
    const key = typeof batch === 'string' && BATCH_RE.test(batch) ? `${prj}/${batch}` : null;
    const t = Date.now();
    for (const [k, at] of batches) { if (t - at <= BATCH_TTL && batches.size <= BATCH_MAX) break; batches.delete(k); }
    if (!key || !batches.has(key)) {
      const { done } = checkpointRun(prj, reason);
      if (key && done) batches.set(key, t);
    }
    return fn(prj, id);
  };

  onDropMemory((prj, reason) => { if (reason === 'lock' || reason === 'delete') openProjects.delete(prj); });
  const isArchived = (prj) => { try { return JSON.parse(fs.readFileSync(path.join(dirOf(prj), 'manage.json'), 'utf8'))?.archived === true; } catch { return false; } };
  const PRUNE_ALL_MS = 3600e3;
  const BACKUP_RETRY_MS = 15 * 60e3;
  const damagedXml = new Set();
  onDropMemory((prj) => { damagedXml.delete(prj); snapshots.clearWarned(`damaged/${prj}`); });
  const XML_RACY_MS = 2000;
  const xmlChecked = new Map();
  onDropMemory((prj) => { xmlChecked.delete(prj); });
  const XML_CHECKED_MAX = 64;
  const oldEnough = (key) => { const [, mtime, , ctime] = String(key).split('/'); return Date.now() - Math.max(+mtime, +ctime) > XML_RACY_MS; };
  function xmlProblem(prj, box, { inBackground = false } = {}) {
    const marked = damageOf(box);
    if (marked) return marked;
    try {
      const memo = xmlChecked.get(prj);
      const known = memo && memo.cipher === box.cipher ? memo.files : null;
      const keys = known ? statKeys(box) : null;
      if (known && [...keys].every(([n, k]) => (known.get(n) ?? '-') === k)) return null;
      const run = (fn) => (inBackground ? background(fn) : fn());
      let doc = xmlFilesEntry(prj, box);
      if (!doc) { run(() => xmlTree(prj, 'project.xml')); doc = xmlFiles.get(prj); }
      if (doc) {
        const ok = new Map();
        for (const f of doc.files.values()) {
          const key = f.statKey ?? doc.keys.get(f.name);
          if (!(known && key && known.get(f.name) === key)) void f.tree;
          if (key && key !== '-' && oldEnough(key)) ok.set(f.name, key);
        }
        xmlChecked.delete(prj);
        xmlChecked.set(prj, { cipher: box.cipher, files: ok });
        while (xmlChecked.size > XML_CHECKED_MAX) xmlChecked.delete(xmlChecked.keys().next().value);
      }
      return null;
    } catch (e) {
      xmlChecked.delete(prj);
      if (isDamage(e)) return e;
      throw e;
    }
  }
  async function runScheduled({ now = Date.now() } = {}) {
    let cfg;
    try { cfg = normalizeBackup(backup()); } catch (e) { if (e?.extra?.code === 'settingsUnreadable') return { created: [], backups: [], failed: [] }; throw e; }
    const created = [];
    const backups = [];
    const failed = [];
    const all = firstRun || now - lastFullPrune >= PRUNE_ALL_MS;
    firstRun = false;
    if (all) lastFullPrune = now;
    let exports = 0;
    for (const prj of all ? fs.readdirSync(ROOT) : [...new Set([...openProjects, ...pendingBackups])]) {
      if (!isId(prj) || !exists(prj) || rekeying.has(prj) || restoring.has(prj) || upgrading.has(prj) || appChanging?.has(prj) || backupRestoring.has(prj) || foreignWork(prj)) continue;
      if (ctx.preparing?.has(prj)) { pendingBackups.add(prj); continue; }
      const open = openProjects.has(prj) && !isArchived(prj);
      const fail = (e, kind = 'checkpoint') => {
        if (e?.extra?.code === 'snapshotUnreadable') { snapshots.warnOnce(`timer/${prj}`, () => console.warn(`Sicherungen von ${prj}: ein Kopf ist nicht lesbar – es entstehen keine zeitgesteuerten Stände.`)); return; }
        const error = String(e?.message ?? e);
        if (!failed.some((f) => f.prj === prj && f.error === error)) failed.push({ prj, error, kind });
      };
      let skip = false;
      let ok = true;
      let later = false;
      let cpFailed = false;
      try {
        finishRekey(dirOf(prj)); finishRestore(dirOf(prj)); finishUpgrade(dirOf(prj));
        if (!productsReady(prj, now, (e) => fail(e, 'backup'))) continue;
        if (cfg.checkpoint > 0 && open) {
          const last = snapshots.newestCheckpoint(prj);
          const due = !last || !(now - Date.parse(last.created) < cfg.checkpoint * 60000);
          let box = null;
          if (due) { try { box = openBox(prj); } catch (e) { if (!(e instanceof StoreError)) throw e; } }
          if (box) {
            const digest = snapshots.pendingDigest(prj, box);
            if (digest !== null || damagedXml.has(prj)) skip = damageCheck(prj, box);
            if (!skip && digest !== null && snapshots.create(prj, box, { kind: 'checkpoint', reason: 'timer', checked: true })) created.push(prj);
          }
          if (due && box && !skip) openProjects.delete(prj);
        } else if (openProjects.has(prj)) openProjects.delete(prj);
      } catch (e) { ok = false; cpFailed = true; fail(e); }
      try {
        if (!skip && !damagedXml.has(prj)) {
          const r = await dailyBackup(prj, now, exports < 1);
          later = r === 'later';
          if (later) pendingBackups.add(prj); else pendingBackups.delete(prj);
          if (r === true) { backups.push(prj); exports++; }
        }
      } catch (e) { ok = false; fail(e, 'backup'); }
      if (!later && !damagedXml.has(prj)) {
        try { snapshots.prune(prj, now, { kind: 'backup' }); if (!cpFailed) snapshots.prune(prj, now, { kind: 'checkpoint' }); } catch (e) { ok = false; fail(e); }
        if (ok) snapshots.clearWarned(`timer/${prj}`);
      }
      await tick();
    }
    return { created, backups, failed };
  }
  function productsReady(prj, now, fail) {
    const problem = productsProblem(prj);
    if (!problem) { productsHeld.delete(prj); snapshots.clearWarned(`products/${prj}`); return true; }
    if (!problem.extra?.damaged) {
      pendingBackups.add(prj);
      const held = productsHeld.get(prj) ?? { day: dayOf(now), ticks: 0 };
      productsHeld.set(prj, held);
      if (++held.ticks >= PRODUCTS_TICKS || dayOf(now) > held.day) fail(problem);
    } else snapshots.warnOnce(`products/${prj}`, () => console.warn(`Sicherungen von ${prj}: eine Änderung an den Produktdaten ist unvollständig – es entstehen keine zeitgesteuerten Stände und es wird nichts aufgeräumt.`));
    return false;
  }
  function damageCheck(prj, box) {
    if (xmlProblem(prj, box, { inBackground: true })) {
      damagedXml.add(prj);
      snapshots.warnOnce(`damaged/${prj}`, () => console.warn(`Sicherungen von ${prj}: die Projekt-XML ist beschädigt oder fehlt – es entstehen keine zeitgesteuerten Stände und es wird nichts aufgeräumt.`));
      return true;
    }
    damagedXml.delete(prj); snapshots.clearWarned(`damaged/${prj}`);
    return false;
  }
  async function dailyBackup(prj, now, allowExport = true) {
    const last = snapshots.newestAutoBackup(prj);
    const t = last ? Date.parse(last.created) : NaN;
    if (Number.isFinite(t) && dayOf(t) >= dayOf(now)) return false;
    if ((backupRetryAt.get(prj) ?? 0) > now) return false;
    let box;
    try { box = openBox(prj); } catch (e) { if (e instanceof StoreError) return false; throw e; }
    const digest = snapshots.pendingDigest(prj, box, 'backup');
    if (digest === null) return false;
    if (!allowExport) return 'later';
    if (damageCheck(prj, box)) return false;
    const wasOpen = openProjects.has(prj);
    try { return !!(await createBackupHeld(prj, box, { kind: 'backup', auto: true, checked: true })); } catch (e) {
      if (e?.extra?.code === 'projectChanged') { backupRetryAt.set(prj, now + BACKUP_RETRY_MS); return false; }
      throw e;
    } finally { if (!wasOpen) openProjects.delete(prj); }
  }

  const checkBackupText = (text) => (text === undefined || text === null ? undefined : checkText(text).trim() || undefined);

  function openForStands(prj) {
    resume(prj);
    busyCheck(prj);
    return openBox(prj);
  }
  function listSnapshots(prj) {
    return snapshots.list(prj, openForStands(prj));
  }
  async function exportBackup(prj) {
    const { exportKnxproj } = await import('../../knxproj/export.js');
    const offline = { official: async (schema) => { const m = ctx.masterSource?.cached?.(schema) ?? null; return m ? { master: m, error: null } : { master: null, error: 'offline' }; } };
    const r = await exportKnxproj({ projects: ctx.api, catalog: ctx.catalog, prj, masterSource: offline });
    const notes = (r.report?.warnings ?? []).filter((w) => w.code !== 'masterDownloaded').map(({ code, text, params }) => ({ code, text, params }));
    return { buffer: r.buffer, notes };
  }
  ctx.exportBackup = exportBackup;
  ctx.backupRestoring = backupRestoring;
  async function createBackupHeld(prj, box, opts) {
    productsGuard(prj);
    await ctx.api.ensureProducts(prj);
    if (!opts.auto && exists(prj)) ctx.relieve?.('backup', prj);
    const end = ctx.api.beginExport(prj);
    const valid = () => { try { if (boxOf(prj).cipher !== box.cipher) return false; } catch { return false; } return !rekeying.has(prj) && !restoring.has(prj) && !upgrading.has(prj) && !backupRestoring.has(prj) && !foreignWork(prj); };
    try { return await snapshots.create(prj, box, { ...opts, valid }); } finally { end(); }
  }
  async function createBackup(prj, { text } = {}) {
    const box = boxOf(prj);
    const tx = checkBackupText(text);
    try {
      return await createBackupHeld(prj, box, { kind: 'backup', text: tx });
    } catch (e) {
      if (e instanceof StoreError) throw e;
      throw new StoreError(500, N_('Die Sicherung konnte nicht angelegt werden: {detail}'), { code: 'backup' }, { detail: String(e?.message ?? e) });
    }
  }
  function backupFile(prj, id) {
    dirOf(prj);
    const f = snapshots.backupFile(prj, id);
    const ls = lockState(prj);
    if (ls.encrypted && ls.locked && knxprojProtection(fs.readFileSync(f.path)) !== 'encrypted') throw lockedError(prj);
    return f;
  }
  function removeBackup(prj, id) {
    dirOf(prj);
    busyCheck(prj);
    snapshots.remove(prj, 'backup', id);
    return {};
  }
  function removeCheckpoint(prj, id) {
    openForStands(prj);
    snapshots.remove(prj, 'checkpoint', id);
    return {};
  }

  async function restoreSnapshot(prj, { kind, id } = {}, { progress = () => {}, signal } = {}) {
    if (ctx.prepareRunning?.(prj)) {
      exportBusy(prj);
      snapshots.check(prj, kind, id);
      await ctx.stopPrepare(prj);
    }
    busyHeavy(prj, { products: false });
    exportBusy(prj);
    if (kind !== 'backup' && exists(prj)) ctx.relieve?.('restore', prj);
    if (exists(prj)) { finishRekey(dirOf(prj)); finishRestore(dirOf(prj)); finishUpgrade(dirOf(prj)); }
    const rescue = productsRescue(prj);
    if (kind === 'backup') {
      backupRestoring.add(prj);
      try { return await restoreBackup(prj, id, { progress, signal }); } finally { backupRestoring.delete(prj); }
    }
    const lock = acquireWork(dirOf(prj), RESTORE);
    restoring.add(prj);
    let r;
    try { r = await restoreRun(prj, kind, id, { progress, signal, lock, rescue }); } finally { restoring.delete(prj); lock.release(); }
    ctx.refreshFacts?.(prj, null);
    factsChecked.delete(prj);
    refreshSummary(prj);
    return r;
  }
  async function restoreBackup(prj, id, { progress, signal }) {
    progress({ step: 'check' });
    await tick();
    if (!exists(prj)) throw new StoreError(404, 'Projekt nicht gefunden.');
    openBox(prj);
    const f = snapshots.backupFile(prj, id);
    let buffer;
    try { buffer = await fs.promises.readFile(f.path); } catch (e) { throw (e?.code === 'ENOENT' ? new StoreError(404, N_('Sicherungsstand nicht gefunden.')) : e); }
    const { importKnxproj } = await import('../../knxproj/import.js');
    const forward = (e) => {
      if (e.step === 'decrypt' || e.step === 'read') progress({ step: 'check' });
      else if (e.step === 'save') { progress({ step: 'checkpoint' }); progress({ step: 'finish', cancellable: false }); }
      else progress({ step: 'files', ...(e.total !== undefined && { done: e.done ?? 0, total: e.total }) });
    };
    try {
      await importKnxproj({ projects: ctx.api, buffer, password: ctx.keys.get(prj)?.password, fileName: f.file, mode: 'overwrite', target: prj, signal, progress: forward, allowUnsupportedMedia: true, adoptMaster: false });
    } catch (e) {
      if (e instanceof StoreError && e.extra?.code === 'cancelled') throw new StoreError(409, 'Abgebrochen – das Projekt wurde nicht zurückgesetzt.', { code: 'cancelled' });
      throw e;
    }
    pruneLater(prj);
    return { kind: 'backup', id };
  }
  async function restoreRun(prj, kind, id, { progress, signal, lock = null, rescue = false }) {
    const aborted = () => {
      if (signal?.aborted) throw new StoreError(409, 'Abgebrochen – das Projekt wurde nicht zurückgesetzt.', { code: 'cancelled' });
    };
    progress({ step: 'check' });
    await tick();
    if (!exists(prj)) throw new StoreError(404, 'Projekt nicht gefunden.');
    if (kind !== 'checkpoint') throw new StoreError(400, 'Unbekannte Art des Sicherungsstands.');
    const dir = dirOf(prj);
    const box = openBox(prj);
    snapshots.check(prj, kind, id);
    aborted();
    progress({ step: 'checkpoint' });
    await tick();
    makeCheckpoint(prj, box, 'restore', { prune: false, rescue });
    aborted();
    const root = workDir(dir, RESTORE);
    clearWork(root);
    const sub = lock?.nonce ?? 'local';
    fs.mkdirSync(path.join(root, sub, 'files'), { recursive: true });
    let n = 0;
    const put = (bytes) => {
      const name = `${sub}/files/${n++}`;
      const f = path.join(root, ...name.split('/'));
      fs.writeFileSync(f, bytes, { mode: SECRET });
      if (!fs.readFileSync(f).equals(bytes)) throw new StoreError(500, 'Zurücksetzen fehlgeschlagen – das Projekt bleibt unverändert.');
      return name;
    };
    const total = snapshots.restoreWork(prj, kind, id);
    try {
      progress({ step: 'files', done: 0, total });
      const { moves } = await snapshots.planRestore(prj, kind, id, box, { put, progress: (x) => progress({ step: 'files', ...x }), aborted, tick });
      const complete = moves.some((m) => m.stage && isProjectXml(box, m.to)) && !moves.some((m) => m.to === 'project.json' && m.stage);
      if (!complete) throw new StoreError(409, N_('Der Sicherungsstand ist unvollständig.'), { code: 'snapshotBroken' });
      moves.push({ from: 'summary.json', to: null, stage: null });
      aborted();
      progress({ step: 'files', done: total, total });
      progress({ step: 'finish', cancellable: false });
      await tick();
      await commitPlan(root, { moves, products: 'drop' }, { tick, check: () => lock?.check() });
    } catch (e) {
      if (lock) { if (!lock.discard(root)) throw lock.lost(); } else clearWork(root);
      throw e;
    }
    try {
      finishRestore(dir);
      for (const k of cache.keys()) if (k.startsWith(prj + '/')) cache.delete(k);
      for (const c of [rawCache, infoCache, xmlFiles]) c.delete(prj);
      dropDerived(dir);
      dropMemory(prj, 'restore');
      snapshots.forget(prj);
    } catch (e) {
      for (const k of cache.keys()) if (k.startsWith(prj + '/')) cache.delete(k);
      for (const c of [rawCache, infoCache, xmlFiles]) c.delete(prj);
      try { dropDerived(dir); dropMemory(prj, 'restore'); snapshots.forget(prj); } catch { }
      throw new StoreError(500, N_('Das Zurücksetzen wurde übernommen und wird beim nächsten Zugriff auf das Projekt abgeschlossen: {detail}'), { code: 'restoreCommitted', committed: true }, { detail: String(e?.message ?? e) });
    }
    pruneLater(prj);
    return { kind, id };
  }

  function pruneEmptyDirs(dir, rel = '') {
    let list = [];
    try { list = fs.readdirSync(path.join(dir, ...(rel ? rel.split('/') : [])), { withFileTypes: true }); } catch { return; }
    for (const d of list) {
      const r = rel ? `${rel}/${d.name}` : d.name;
      if (!d.isDirectory() || isStateRel(r)) continue;
      pruneEmptyDirs(dir, r);
      try { fs.rmdirSync(path.join(dir, ...r.split('/'))); } catch { }
    }
  }

  return { checkpoint, createBackup, createBackupHeld, backupFile, exportBackup, guarded, guardedSteps, guardedBatch, listSnapshots, makeCheckpoint, pruneEmptyDirs, removeBackup, removeCheckpoint, restoreSnapshot, runScheduled, settlePrune, closeCheckpoint };
}

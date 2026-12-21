
import fs from 'node:fs';
import path from 'node:path';
import { N_ } from '../../../../shared/core/i18n.js';
import { zipPasswordBytes as coreZipPasswordBytes } from '../../../../shared/core/knxproj-container.js';
import { isSealed, openVault, seal, unseal, VaultError } from '../../../../shared/server/vault.js';
import { renameSync, writeFileDurable } from '../../fs-retry.js';
import { nodeCodec } from '../../knxproj/codec.js';
import { folderUnreadable, isMissing } from '../read-safe.js';
import { migrateBackupsDir, STATE_DIRS } from '../snapshots.js';
import { APP_RE, isId, PID_RE, StoreError } from './base.js';
import { late } from './ctx.js';
import { discardDeferred, flushDeferred } from './deferred.js';
import { dropDerived, dropMemory } from './derive.js';
import { clearIn, rawPath, readJson, SECRET } from './io.js';
import { discardJournalState, recoverRaw } from './journal.js';
import { unitOf } from './unit-scope.js';
import { projectFileOf, projectFolder, projectRoot } from '../../../../shared/server/product-places.js';

export function createAccess(ctx) {
  const backupsChecked = (ctx.backupsChecked ??= new Set());
  const rawSettled = (ctx.rawSettled ??= new Map());
  const { ROOT, factsChecked, infoCache, keys, rawCache, xmlFiles } = ctx;
  const { busyCheck, closeCheckpoint, productsRunning, productsXmlReady, refreshSummary, resume, dropEdit } = late(ctx, 'busyCheck', 'closeCheckpoint', 'productsRunning', 'productsXmlReady', 'refreshSummary', 'resume', 'dropEdit');

  function dirOf(prj) {
    if (!isId(prj)) throw new StoreError(400, 'Ungültige Projektkennung.');
    const dir = path.join(ROOT, prj);
    if (!backupsChecked.has(dir) && fs.existsSync(dir) && migrateBackupsDir(dir)) backupsChecked.add(dir);
    return dir;
  }
  const isProjectDir = (dir) => !fs.existsSync(path.join(dir, 'project.json')) && !!projectFolder(dir);
  function stateFile(prj, dev) {
    if (!isId(dev)) throw new StoreError(400, 'Ungültige Gerätekennung.');
    return path.join(dirOf(prj), 'view', dev + '.json');
  }
  function checkPid(pid) {
    if (typeof pid !== 'string' || !PID_RE.test(pid)) throw new StoreError(400, 'Ungültige Produktkennung.');
    return pid;
  }
  function checkAppId(appId) {
    if (typeof appId !== 'string' || !APP_RE.test(appId)) throw new StoreError(400, 'Ungültige Applikationskennung.');
    return appId;
  }

  function exists(prj) {
    return isId(prj) && isProjectDir(dirOf(prj));
  }
  const isSealedDir = (dir) => fs.existsSync(path.join(dir, 'vault.json'));

  function lockState(prj) {
    resume(prj);
    return isSealedDir(dirOf(prj)) ? { encrypted: true, locked: !keys.has(prj) } : { encrypted: false, locked: false };
  }
  function lockedError(prj) {
    const at = ctx.closedAt.get(prj);
    return new StoreError(423, 'Das Projekt ist verschlüsselt und gesperrt – bitte mit dem Projektpasswort öffnen.', { code: 'locked', ...(at !== undefined && { closedAgoMs: Math.max(0, Math.ceil(ctx.closeNow() - at)) }) });
  }
  function boxOf(prj) {
    const sc = unitOf(ctx, prj);
    if (sc?.box) return sc.box;
    resume(prj);
    busyCheck(prj);
    const box = openBox(prj);
    productsXmlReady(prj);
    if (sc) sc.box = box;
    return box;
  }
  function openBox(prj) {
    const dir = dirOf(prj);
    let box;
    if (isSealedDir(dir)) {
      const k = keys.get(prj);
      if (!k) throw lockedError(prj);
      box = { dir, cipher: k.cipher };
    } else {
      box = { dir, cipher: null };
    }
    if (!ctx.guest) recoverRaw(box, rawSettled);
    return box;
  }
  const wrongPassword = () => new StoreError(400, 'Falsches Passwort.', { code: 'wrongPassword' });
  const passwordMismatch = () => new StoreError(409, N_('Das Passwort der Datei weicht vom Passwort des vorhandenen Projekts ab – das Überschreiben ist nicht möglich. Bitte als Kopie importieren.'), { code: 'passwordMismatch' });

  const zipBytes = (password, scheme) => (password ? Buffer.from(coreZipPasswordBytes(password, scheme, nodeCodec)) : null);
  const zipMaterial = (password) => ({ password, zip: zipBytes(password, 'ets6'), plain: zipBytes(password, 'ets5') });

  function unlockProject(prj, { password } = {}) {
    if (!exists(prj)) throw new StoreError(404, 'Projekt nicht gefunden.');
    if (password !== undefined && password !== null && typeof password !== 'string') throw new StoreError(400, 'Ungültiges Passwort.');
    const dir = dirOf(prj);
    resume(prj);
    busyCheck(prj);
    if (!isSealedDir(dir)) return lockState(prj);
    if (!password) throw new StoreError(400, 'Das Projekt ist verschlüsselt – bitte das Projektpasswort angeben.', { code: 'passwordRequired' });
    let meta = null;
    try { meta = JSON.parse(fs.readFileSync(path.join(dir, 'vault.json'), 'utf8')); } catch { }
    let cipher;
    try { cipher = openVault(meta, password); } catch (e) {
      if (e instanceof VaultError) throw new StoreError(409, 'Die Schlüsseldatei des Projekts (vault.json) ist nicht lesbar.', { code: 'vault' });
      throw e;
    }
    if (!cipher) throw wrongPassword();
    const box = { dir, cipher };
    recoverRaw(box, rawSettled);
    sealRemaining(prj, box);
    keys.set(prj, { cipher, ...zipMaterial(password) });
    ctx.openProjects?.add(prj);
    if (typeof readJson(path.join(dir, 'summary.json'))?.etsProjectId !== 'string') refreshSummary(prj);
    factsChecked.delete(prj);
    return lockState(prj);
  }

  function lockProject(prj, { keepKey = false, closed = false } = {}) {
    if (!exists(prj)) throw new StoreError(404, 'Projekt nicht gefunden.');
    busyCheck(prj);
    if (productsRunning(prj)) throw new StoreError(409, N_('Am Projekt läuft gerade ein anderer Vorgang – bitte warten.'), { code: 'workBusy' });
    try { flushDeferred(dirOf(prj)); closeCheckpoint(prj); } catch (e) {
      if (e?.extra?.code !== 'journalIo') throw e;
      console.warn(`Projekt ${prj}: Zusammenschreiben beim Sperren fehlgeschlagen (${e.cause?.message ?? e.message}) – gesperrt, das Änderungsprotokoll bleibt erhalten.`);
      discardJournalState(dirOf(prj));
      discardDeferred(dirOf(prj));
      rawSettled.delete(dirOf(prj));
    }
    ctx.haltPrepare?.(prj);
    if (!keepKey) keys.delete(prj);
    if (closed && isSealedDir(dirOf(prj))) ctx.closedAt.set(prj, ctx.closeNow());
    factsChecked.delete(prj);
    for (const c of [rawCache, infoCache, xmlFiles]) c.delete(prj);
    dropDerived(dirOf(prj));
    dropEdit(prj);
    dropMemory(prj, 'lock');
    return lockState(prj);
  }
  const zipPassword = (prj) => keys.get(prj)?.zip ?? null;

  const isStateRel = (rel) => STATE_DIRS.some((d) => rel === d || rel.startsWith(d + '/'));
  function filesIn(dir) {
    let names;
    try { names = fs.readdirSync(dir, { recursive: true }); } catch (e) { if (isMissing(e)) return []; throw folderUnreadable(dir, e.path ?? dir, e); }
    return names.map((f) => String(f).split(path.sep).join('/')).filter((f) => fs.statSync(path.join(dir, f)).isFile());
  }
  function sealFile(box, src, dst) {
    const buf = fs.readFileSync(src);
    if (isSealed(buf)) return false;
    const tmp = dst + '.seal-tmp';
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    writeFileDurable(tmp, seal(box.cipher, buf), { mode: SECRET });
    let same = false;
    try { same = unseal(box.cipher, fs.readFileSync(tmp)).equals(buf); } catch { same = false; }
    if (!same) {
      fs.rmSync(tmp, { force: true });
      throw new StoreError(500, 'Verschlüsseln fehlgeschlagen – die Datei bleibt unverändert.');
    }
    renameSync(tmp, dst);
    if (dst !== src) fs.rmSync(src);
    return true;
  }
  function sealTree(box, isClear) {
    for (const rel of filesIn(box.dir)) {
      if (isStateRel(rel)) continue;
      const file = path.join(box.dir, ...rel.split('/'));
      if (rel.endsWith('.seal-tmp')) { fs.rmSync(file, { force: true }); continue; }
      if (rel === 'knxproj/journal') continue;
      if (isClear(rel) || isSealedFile(file)) continue;
      const raw = projectFileOf(rel);
      if (raw && /^[0-9a-f]{40}(\.(bak|tmp))?$/.test(raw)) continue;
      sealFile(box, file, raw ? rawPath(box, `project/${raw}`) : file);
    }
    const projDir = projectRoot(box.dir);
    if (fs.existsSync(projDir)) {
      const dirs = fs.readdirSync(projDir, { recursive: true }).map(String).filter((f) => fs.statSync(path.join(projDir, f)).isDirectory());
      for (const d of dirs.sort((a, b) => b.length - a.length)) { try { fs.rmdirSync(path.join(projDir, d)); } catch { } }
    }
  }
  function isSealedFile(file) {
    const fd = fs.openSync(file, 'r');
    try {
      const head = Buffer.alloc(8);
      return fs.readSync(fd, head, 0, 8, 0) === 8 && head.equals(Buffer.from('OKNXENC1', 'latin1'));
    } finally { fs.closeSync(fd); }
  }
  function sealRemaining(prj, box) {
    sealTree(box, (rel) => clearIn(box.dir, rel));
  }

  return { isProjectDir, boxOf, checkAppId, checkPid, dirOf, exists, filesIn, isSealedDir, isStateRel, lockProject, lockState, lockedError, openBox, passwordMismatch, sealRemaining, stateFile, unlockProject, wrongPassword, zipMaterial, zipPassword };
}

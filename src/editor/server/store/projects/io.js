
import fs from 'node:fs';
import path from 'node:path';
import { IMAGE_EXTS, imageType } from '../../../../shared/core/image-type.js';
import { isSealed, SEAL_OVERHEAD, seal, sealedRawName, unseal, VaultError } from '../../../../shared/server/vault.js';
import { fsyncTree, renameSync, rmSync, writeFileDurable } from '../../fs-retry.js';
import { StoreError } from './base.js';
import { cancelDeferred, flushPath, guardWrite, overlayOf } from './deferred.js';
import { N_ } from '../../../../shared/core/i18n.js';
import { isMissing, unreadableError } from '../read-safe.js';
import { FOLDER, isProductRel, projectFolder, rawParts, safeRel } from '../../../../shared/server/product-places.js';

export const PLAIN = Object.freeze({ dir: null, cipher: null });
export const SECRET = 0o600;

export const tamperedError = () => new StoreError(409, 'Eine verschlüsselte Projektdatei ist beschädigt oder wurde verändert – sie wird nicht verwendet.', { code: 'tampered' });
export const rawMissingError = (box) => (box?.cipher ? tamperedError() : new StoreError(409, 'Die Rohdaten des Projekts sind unvollständig: eine Projektdatei fehlt.', { code: 'rawMissing' }));

export function readBytes(box, file) {
  const over = overlayOf(file);
  if (over) return Buffer.from(over);
  flushPath(file);
  const overNow = overlayOf(file);
  if (overNow) return Buffer.from(overNow);
  const buf = fs.readFileSync(file);
  if (!box.cipher) {
    if (isSealed(buf)) throw tamperedError();
    return buf;
  }
  if (!isSealed(buf)) throw tamperedError();
  try { return unseal(box.cipher, buf); } catch (e) { if (e instanceof VaultError) throw tamperedError(); throw e; }
}
export const sealFor = (box, data) => (box.cipher ? seal(box.cipher, data) : data);

let tmpTag = '';
export const setTmpTag = (tag) => { tmpTag = tag ? `.${tag}` : ''; };

export function writeAtomicNoSync(file, data, box = PLAIN, mode = undefined) {
  guardWrite(file);
  cancelDeferred(file);
  fs.writeFileSync(`${file}${tmpTag}.tmp`, sealFor(box, data), mode === undefined ? undefined : { mode });
  renameSync(`${file}${tmpTag}.tmp`, file);
}

export function writeAtomic(file, data, box = PLAIN, mode = undefined) {
  guardWrite(file);
  cancelDeferred(file);
  writeFileDurable(file + '.tmp', sealFor(box, data), { mode });
  renameSync(file + '.tmp', file);
}

export function stageAtomic(file, data, box = PLAIN, mode = undefined) {
  guardWrite(file);
  cancelDeferred(file);
  writeFileDurable(file + '.tmp', sealFor(box, data), { mode });
}
export const commitStaged = (file) => renameSync(file + '.tmp', file);
export const discardStaged = (file) => { try { rmSync(file + '.tmp'); } catch { } };

const RAW_XML_NAMES = ['project.xml', ...Array.from({ length: 32 }, (_, i) => `${i}.xml`)];
const exists = (f) => fs.existsSync(f);

const SYNC_DIR_IGNORED = ['EPERM', 'EISDIR', 'EINVAL', 'EACCES', 'ENOTSUP', 'ENOSYS', 'EBADF'];
export function syncDir(dir) {
  let fd;
  try {
    fd = fs.openSync(dir, 'r');
    fs.fsyncSync(fd);
  } catch (e) {
    if (!SYNC_DIR_IGNORED.includes(e?.code)) throw e;
  } finally {
    if (fd !== undefined) { try { fs.closeSync(fd); } catch { } }
  }
}

export async function commitPlan(root, plan, { tick, check } = {}) {
  try { await fsyncTree(root, { tick }); } catch (e) {
    if (e instanceof StoreError) throw e;
    throw new StoreError(500, N_('Die Dateien konnten nicht dauerhaft gespeichert werden – das Projekt bleibt unverändert: {detail}'), { code: 'syncFailed' }, { detail: e?.code ?? String(e?.message ?? e) });
  }
  check?.();
  writeFileDurable(path.join(root, 'COMMIT.tmp'), JSON.stringify(plan));
  check?.();
  renameSync(path.join(root, 'COMMIT.tmp'), path.join(root, 'COMMIT'));
  try { syncDir(root); } catch { }
}

const syncDirOf = (targets) => { for (const d of new Set(targets.map((f) => path.dirname(f)))) syncDir(d); };

function settleRaw(targets) {
  const tmps = targets.filter((f) => exists(`${f}.tmp`));
  const baks = targets.filter((f) => exists(`${f}.bak`));
  if (tmps.length) {
    for (const f of baks) {
      if (exists(`${f}.tmp`)) continue;
      if (fs.statSync(`${f}.bak`).size === 0) rmSync(f);
      else renameSync(`${f}.bak`, f);
    }
    syncDirOf(targets);
    for (const f of tmps) rmSync(`${f}.tmp`);
    for (const f of targets) rmSync(`${f}.bak`);
    return true;
  }
  for (const f of baks) rmSync(`${f}.bak`);
  return false;
}

export function replaceRawFiles(box, files, { mode = SECRET, settled = new Map() } = {}) {
  const targets = files.map((f) => rawPath(box, f.rel));
  for (const f of targets) guardWrite(f);
  try {
    files.forEach((f, i) => writeFileDurable(`${targets[i]}.tmp`, sealFor(box, f.data), { mode }));
    for (const f of targets) {
      rmSync(`${f}.bak`);
      try { fs.linkSync(f, `${f}.bak`); } catch (e) {
        if (e?.code === 'ENOENT') writeFileDurable(`${f}.bak`, Buffer.alloc(0), { mode });
        else writeFileDurable(`${f}.bak`, fs.readFileSync(f), { mode });
      }
    }
    for (const f of targets) renameSync(`${f}.tmp`, f);
    syncDirOf(targets);
  } catch (e) {
    try { settleRaw(targets); } catch { settled.delete(box.dir); }
    throw e;
  }
  try { for (const f of targets) rmSync(`${f}.bak`); } catch { settled.delete(box.dir); }
}

export function recoverRawFiles(box, settled) {
  if (!box?.dir || settled.get(box.dir) === box.cipher) return;
  if (projectFolder(box.dir)) settleRaw(RAW_XML_NAMES.map((n) => rawPath(box, `project/${n}`)));
  settled.set(box.dir, box.cipher);
  while (settled.size > 256) settled.delete(settled.keys().next().value);
}

export function isReadableJson(file, box = PLAIN) {
  try { JSON.parse(readBytes(box, file).toString('utf8')); return true; } catch { return false; }
}
export function backupReadable(file, box = PLAIN) {
  if (fs.existsSync(file) && isReadableJson(file, box)) fs.copyFileSync(file, file.replace(/\.json$/, '.bak.json'));
}

export function writeJson(file, obj, { backup = true, pretty = true, box = PLAIN } = {}) {
  guardWrite(file);
  cancelDeferred(file);
  writeFileDurable(file + '.tmp', sealFor(box, pretty ? JSON.stringify(obj, null, 2) : JSON.stringify(obj)));
  if (backup) backupReadable(file, box);
  renameSync(file + '.tmp', file);
}

export const backupOf = (file) => (/\.json$/.test(file) ? file.replace(/\.json$/, '.bak.json') : null);
export const fromBackupLogged = new Set();

export function readJsonDetail(file, box = PLAIN) {
  let buf;
  try { buf = readBytes(box, file); } catch (e) { if (e instanceof StoreError) throw e; return isMissing(e) ? { value: null, from: null, damaged: false } : { value: null, from: null, damaged: true, ioError: e }; }
  try {
    const value = JSON.parse(buf.toString('utf8'));
    if (value !== null) { fromBackupLogged.delete(file); return { value, from: 'file', damaged: false }; }
  } catch { }
  const bak = backupOf(file);
  if (bak) {
    try {
      const value = JSON.parse(readBytes(box, bak).toString('utf8'));
      if (value !== null) {
        if (!fromBackupLogged.has(file)) {
          fromBackupLogged.add(file);
          console.warn(`${path.basename(file)} ist nicht lesbar – der Stand aus ${path.basename(bak)} wird verwendet (${path.dirname(file)}).`);
        }
        return { value, from: 'backup', damaged: true };
      }
    } catch (e) {
      if (!(e instanceof StoreError) && !(e instanceof SyntaxError) && !isMissing(e)) return { value: null, from: null, damaged: true, ioError: e };
    }
  }
  return { value: null, from: null, damaged: true };
}

export function readJsonOrThrow(file, box = PLAIN, onIo = projectIndexUnreadable) {
  const d = readJsonDetail(file, box);
  if (d.ioError) throw onIo();
  return d.value;
}

export function readJson(file, box = PLAIN) {
  return readJsonDetail(file, box).value;
}

export function rawPath(box, rel) {
  const parts = rawParts(box.dir, rel, box);
  const at = rel.split('/');
  if (box.cipher && at[0] === 'project' && at.length > 1) return path.join(box.dir, FOLDER, parts[0], sealedRawName(box.cipher, at.slice(1).join('/')));
  return path.join(box.dir, FOLDER, ...parts);
}
export function rawSize(box, rel) {
  try { const n = fs.statSync(rawPath(box, rel)).size; return box.cipher ? Math.max(0, n - SEAL_OVERHEAD) : n; } catch { return null; }
}
export { safeRel };

export const COVER_TYPES = IMAGE_EXTS;
export function coverType(buf) {
  return Buffer.isBuffer(buf) ? imageType(buf) : null;
}
export const COVER_REMOVED = 'cover.none';
const CLEAR_NAME = /^(vault\.json|summary\.json|manage\.json|cover\.[a-z]+|cache\/catalog\.json|catalog\/[^/]+\.knxprod)$/;
export const isClearFile = (rel) => CLEAR_NAME.test(rel) || isProductRel(rel);
export const plainIfClear = (box, file) => (box.cipher && isClearFile(path.relative(box.dir, file).split(path.sep).join('/')) ? { ...box, cipher: null } : box);

export const CATALOG_INDEX = /^catalog(\.bak)?\.json$/;
export const isEntry = (e) => !!e && typeof e === 'object' && !Array.isArray(e) && typeof e.id === 'string';
const fromKnxproj = (e) => !!e.source?.knxproj && typeof e.source.knxproj === 'object';
export const isClearIndex = (v) => Array.isArray(v) && v.every((e) => isEntry(e) && (!fromKnxproj(e) || (!('file' in e) && !('file' in e.source.knxproj))));
export const projectIndexUnreadable = () => unreadableError('projectIndexUnreadable', N_('Das Projekt ist noch nicht umgestellt und seine Produktliste (catalog.json) ist gerade nicht lesbar – es wurde nichts geändert. Bitte später erneut versuchen.'));
export function readClearIndex(box) {
  const file = path.join(box.dir, 'catalog.json');
  const read = (f) => { try { return fs.readFileSync(f); } catch (e) { if (isMissing(e)) return null; throw projectIndexUnreadable(); } };
  const buf = read(file);
  if (buf === null) return [];
  if (isSealed(buf)) return box.cipher ? readJsonOrThrow(file, box) ?? [] : null;
  const parse = (b) => { try { const v = JSON.parse(b.toString('utf8')); return Array.isArray(v) ? v : null; } catch { return null; } };
  const own = parse(buf);
  if (own) return own;
  const bak = read(path.join(box.dir, 'catalog.bak.json'));
  return (bak && !isSealed(bak) ? parse(bak) : null) ?? [];
}
export function clearIn(dir, rel) {
  if (isClearFile(rel)) return true;
  if (!CATALOG_INDEX.test(rel)) return false;
  try {
    const buf = fs.readFileSync(path.join(dir, rel));
    return !isSealed(buf) && isClearIndex(JSON.parse(buf.toString('utf8')));
  } catch { return false; }
}

export function clearBuf(rel, buf) {
  if (isClearFile(rel)) return true;
  if (!CATALOG_INDEX.test(rel)) return false;
  try { return isClearIndex(JSON.parse(buf.toString('utf8'))); } catch { return false; }
}

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { renameSync, writeFileDurable } from '../fs-retry.js';
import { isSealed, unseal, VaultError } from '../../../shared/server/vault.js';
import { N_ } from '../../../shared/core/i18n.js';
import { projectLayout } from '../../../shared/repo/data-layout.mjs';
import { runBarrier } from './projects/deferred.js';
import { folderUnreadable, isMissing, unreadableError } from './read-safe.js';

export const SECRET = 0o600;
export const SUB = (() => { const l = projectLayout('p'); const rel = (x) => x.slice(2); return { checkpoints: rel(l.checkpoints), backups: rel(l.backups), legacyArchive: rel(l.legacyArchive), work: rel(l.work.dir), cache: rel(l.cache) }; })();
export const STATE_DIRS = [SUB.checkpoints, SUB.backups, SUB.legacyArchive, SUB.work];
const SKIP_DIRS = [...STATE_DIRS, SUB.cache];
const SKIP_FILES = /(\.(tmp|seal-tmp|clear-tmp)|^knxproj\/journal(\.konflikt-.*)?)$/;
const SHA_CACHE_MAX = 20000;
const RACY_MS = 2000;

export function migrateBackupsDir(projectDir) {
  const l = projectLayout(projectDir);
  if (!fs.existsSync(l.legacyArchive)) return true;
  if (fs.existsSync(l.backups)) { console.warn(`Sicherungen (${projectDir}): „archive/“ und „backups/“ sind beide vorhanden – „archive/“ bleibt unangetastet liegen.`); return true; }
  try { renameSync(l.legacyArchive, l.backups); return true; } catch (e) { console.warn(`Sicherungen (${projectDir}): „archive/“ lässt sich nicht in „backups/“ umbenennen (${e?.message ?? e}).`); return false; }
}

export const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');
export const safeId = (id) => typeof id === 'string' && /^[A-Za-z0-9_-]{6,32}$/.test(id);

export function skipRel(rel) {
  if (rel === 'vault.json' || rel === 'summary.json') return true;
  if (SKIP_DIRS.some((d) => rel === d || rel.startsWith(d + '/'))) return true;
  return SKIP_FILES.test(rel);
}

export function walk(dir, rel = '', out = []) {
  const folder = path.join(dir, ...(rel ? rel.split('/') : []));
  let list;
  try { list = fs.readdirSync(folder, { withFileTypes: true }); } catch (e) { if (isMissing(e)) return out; throw folderUnreadable(dir, folder, e); }
  for (const d of list) {
    const r = rel ? `${rel}/${d.name}` : d.name;
    if (!rel && SKIP_DIRS.includes(d.name)) continue;
    if (d.isDirectory()) walk(dir, r, out);
    else if (d.isFile()) out.push(r);
  }
  return out;
}

const inView = (e) => e.path === 'view' || e.path.startsWith('view/');
export function digestOf(cipher, entries) {
  const text = [...entries].filter((e) => !inView(e)).sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
    .map((e) => `${e.path}\0${e.sha}\0${e.clear ? 1 : 0}\n`).join('');
  return cipher ? crypto.createHmac('sha256', cipher.key).update(`openknx-digest:${text}`).digest('hex') : sha256(Buffer.from(text, 'utf8'));
}

export const checkPath = (rel) => typeof rel === 'string' && !!rel && !/[\0-\x1f\\]/.test(rel) && !rel.startsWith('/') && !/^[A-Za-z]:/.test(rel)
  && rel.split('/').every((p) => p && p !== '.' && p !== '..');

export function validFileList(files) {
  const seen = new Set();
  return files.every((e) => e && checkPath(e.path) && typeof e.sha === 'string' && !skipRel(e.path) && !seen.has(e.path.toLowerCase()) && seen.add(e.path.toLowerCase()));
}

export const byNewest = (a, b) => String(b.created).localeCompare(String(a.created)) || String(b.id).localeCompare(String(a.id));

export function createCommon({ dirOf, StoreError, tampered, backup = () => ({}), clearBuf = () => false }) {
  const shaCache = new Map();

  const cpStore = (prj) => ({ dir: projectLayout(dirOf(prj)).checkpoints, kind: 'checkpoint', sub: SUB.checkpoints });
  const bkStore = (prj) => ({ dir: projectLayout(dirOf(prj)).backups, kind: 'backup', sub: SUB.backups });
  const broken = () => new StoreError(409, N_('Der Sicherungsstand ist unvollständig.'), { code: 'snapshotBroken' });
  const notFound = () => new StoreError(404, N_('Sicherungsstand nicht gefunden.'));
  const unreadableStand = () => unreadableError('snapshotUnreadable', N_('Ein Sicherungsstand ist gerade nicht lesbar – es wurde nichts geändert. Bitte später erneut versuchen.'));

  function writeFileAtomic(file, data, mode = SECRET) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    writeFileDurable(file + '.tmp', data, { mode });
    renameSync(file + '.tmp', file);
    syncDir(path.dirname(file));
  }
  function syncDir(dir) {
    if (process.platform === 'win32') return;
    let fd;
    try { fd = fs.openSync(dir, 'r'); fs.fsyncSync(fd); } catch { } finally { if (fd !== undefined) try { fs.closeSync(fd); } catch { } }
  }

  function readStored(box, file) {
    const stored = fs.readFileSync(file);
    if (box.cipher && isSealed(stored)) {
      try { return { stored, plain: unseal(box.cipher, stored), clear: false }; } catch (e) { if (e instanceof VaultError) throw tampered(); throw e; }
    }
    return { stored, plain: stored, clear: true };
  }

  function cachedSha(prj, box, rel, st) {
    const key = `${st.size}/${st.mtimeMs}/${st.ctimeMs}/${st.ino}`;
    const hit = shaCache.get(`${prj}/${rel}`);
    return { hit: hit && hit.key === key && hit.enc === !!box.cipher ? hit : null, key };
  }
  function rememberSha(prj, box, rel, st, key, r) {
    const hit = { key, enc: !!box.cipher, sha: sha256(r.plain), size: r.plain.length, clear: r.clear };
    if (Date.now() - Math.max(st.mtimeMs, st.ctimeMs) > RACY_MS) {
      if (shaCache.size >= SHA_CACHE_MAX) shaCache.clear();
      shaCache.set(`${prj}/${rel}`, hit);
    }
    return hit;
  }

  function scan(prj, box) {
    runBarrier(box.dir);
    const entries = [];
    for (const rel of walk(box.dir)) {
      if (skipRel(rel)) continue;
      const file = path.join(box.dir, ...rel.split('/'));
      let st;
      try { st = fs.statSync(file); } catch (e) { if (isMissing(e)) continue; throw e; }
      const c = cachedSha(prj, box, rel, st);
      const hit = c.hit ?? rememberSha(prj, box, rel, st, c.key, readStored(box, file));
      entries.push({ path: rel, sha: hit.sha, size: hit.size, clear: hit.clear });
    }
    return entries.sort((a, b) => (a.path < b.path ? -1 : 1));
  }

  function forget(prj) {
    for (const k of shaCache.keys()) if (k.startsWith(prj + '/')) shaCache.delete(k);
  }

  const warnedHeads = new Set();
  const warnOnce = (key, emit) => { if (!warnedHeads.has(key)) { warnedHeads.add(key); emit(); } };
  const clearWarned = (key) => { warnedHeads.delete(key); };

  return { StoreError, tampered, backup, clearBuf, cpStore, bkStore, broken, notFound, unreadableStand, writeFileAtomic, syncDir, readStored, cachedSha, rememberSha, scan, forget, warnOnce, clearWarned };
}

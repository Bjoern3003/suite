import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { N_ } from '../../../shared/core/i18n.js';
import { renameSync } from '../fs-retry.js';
import { seal, unseal } from '../../../shared/server/vault.js';
import { selectKeep, normalizeBackup } from '../../../shared/core/backup.js';
import { rewrapKnxproj, knxprojProtection } from '../knxproj/rewrap.js';
import { runBarrier } from './projects/deferred.js';
import { isMissing } from './read-safe.js';
import { SECRET, digestOf, byNewest } from './snapshot-common.js';

const EXT = '.knxproj';
const INDEX = 'index.json';
const INDEX_BAK = 'index.bak.json';
const NAME_RE = /^(\d{4})-(\d\d)-(\d\d) (\d\d)-(\d\d) (automatisch|manuell)( \d+)?\.knxproj$/;
const TEXT_MAX = 2000;
const WRITE_CHUNK = 4 * 1024 * 1024;
const pad = (n) => String(n).padStart(2, '0');

export const idOfFile = (file) => crypto.createHash('sha256').update(file).digest('base64url').slice(0, 11);
export const fileNameOf = (date, auto) => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}-${pad(date.getMinutes())} ${auto ? 'automatisch' : 'manuell'}${EXT}`;
export function parseFileName(name) {
  const m = NAME_RE.exec(name);
  if (!m) return null;
  const d = new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]);
  return Number.isNaN(d.getTime()) ? null : { created: d.toISOString(), auto: m[6] === 'automatisch' };
}

const NOTES_MAX = 10;
export const cleanNotes = (list) => (Array.isArray(list) ? list : []).filter((n) => n && typeof n.code === 'string').slice(0, NOTES_MAX)
  .map((n) => ({ code: n.code, ...(typeof n.text === 'string' && { text: n.text }), ...(n.params && typeof n.params === 'object' && { params: n.params }) }));

export function createBackupFiles(c, { exportBackup } = {}) {
  const { StoreError, backup, bkStore, notFound, unreadableStand, writeFileAtomic, syncDir, scan, warnOnce, clearWarned } = c;
  const writing = new Set();
  const legacyDone = new Set();

  const fileOf = (store, name) => path.join(store.dir, name);

  function readIndex(store) {
    const tryFile = (name) => {
      let text;
      try { text = fs.readFileSync(fileOf(store, name), 'utf8'); } catch (e) { if (isMissing(e)) return null; throw unreadableStand(); }
      try { const j = JSON.parse(text); return j && Array.isArray(j.files) ? j.files.filter((f) => f && typeof f.file === 'string') : undefined; } catch { return undefined; }
    };
    const main = tryFile(INDEX);
    if (main) return main;
    return (main === undefined ? tryFile(INDEX_BAK) : null) ?? [];
  }
  function writeIndex(store, files) {
    if (!files.length) { for (const n of [INDEX, INDEX_BAK]) fs.rmSync(fileOf(store, n), { force: true }); return; }
    try { const old = fs.readFileSync(fileOf(store, INDEX), 'utf8'); if (Array.isArray(JSON.parse(old)?.files)) writeFileAtomic(fileOf(store, INDEX_BAK), old); } catch { }
    writeFileAtomic(fileOf(store, INDEX), JSON.stringify({ version: 1, files }, null, 2));
  }
  const notesOf = (e, cipher) => {
    if (Array.isArray(e.notes)) return cleanNotes(e.notes);
    if (e.notesSealed && cipher) { try { return cleanNotes(JSON.parse(unseal(cipher, Buffer.from(e.notesSealed, 'base64')).toString('utf8'))); } catch { return []; } }
    return [];
  };
  const textOf = (e, cipher) => {
    if (typeof e.text === 'string') return e.text;
    if (e.textSealed && cipher) { try { return unseal(cipher, Buffer.from(e.textSealed, 'base64')).toString('utf8'); } catch { return undefined; } }
    return undefined;
  };

  function purgeLegacy(store) {
    let names;
    try { names = fs.readdirSync(store.dir, { withFileTypes: true }); } catch { return; }
    for (const d of names) {
      const old = d.isDirectory() || /\.zip(\.tmp)?$/.test(d.name);
      if (!old) continue;
      try { fs.rmSync(fileOf(store, d.name), { recursive: true, force: true }); } catch { }
    }
  }
  function entriesOf(store, cipher = null) {
    if (!legacyDone.has(store.dir)) { legacyDone.add(store.dir); purgeLegacy(store); }
    let names;
    try { names = fs.readdirSync(store.dir, { withFileTypes: true }); } catch (e) { if (isMissing(e)) return []; throw unreadableStand(); }
    const index = new Map(readIndex(store).map((e) => [e.file, e]));
    const out = [];
    for (const d of names) {
      if (!d.isFile() || !d.name.endsWith(EXT)) continue;
      let st;
      try { st = fs.statSync(fileOf(store, d.name)); } catch (e) { if (isMissing(e)) continue; throw unreadableStand(); }
      const e = index.get(d.name);
      const parsed = parseFileName(d.name);
      const created = typeof e?.created === 'string' && Number.isFinite(Date.parse(e.created)) ? e.created : parsed?.created ?? st.mtime.toISOString();
      const auto = typeof e?.auto === 'boolean' ? e.auto : parsed?.auto ?? false;
      const text = e ? textOf(e, cipher) : undefined;
      const notes = e ? notesOf(e, cipher) : [];
      out.push({ id: idOfFile(d.name), kind: 'backup', file: d.name, created, auto, size: st.size, encrypted: !!e?.encrypted, ...(e?.digest && { digest: e.digest }), ...(text !== undefined && { text }), ...(notes.length && { notes }), indexed: !!e });
    }
    return out.sort(byNewest);
  }
  const publicInfo = (i) => ({ id: i.id, kind: 'backup', file: i.file, ...(i.auto && { auto: true }), created: i.created, size: i.size, encrypted: i.encrypted, ...(i.text !== undefined && { text: i.text }), ...(i.notes && { notes: i.notes }) });
  const list = (prj, box = null) => entriesOf(bkStore(prj), box?.cipher ?? null).map(publicInfo);
  const find = (store, id) => entriesOf(store).find((e) => e.id === id) ?? null;
  function check(prj, id) {
    const e = find(bkStore(prj), id);
    if (!e) throw notFound();
    return e;
  }
  function fileInfo(prj, id) {
    const store = bkStore(prj);
    const e = check(prj, id);
    return { path: fileOf(store, e.file), file: e.file, entry: e };
  }
  const newest = (prj) => entriesOf(bkStore(prj))[0] ?? null;
  const newestAuto = (prj) => entriesOf(bkStore(prj)).find((e) => e.auto) ?? null;
  function pendingDigest(prj, box) {
    const digest = digestOf(box.cipher, scan(prj, box));
    const last = newest(prj);
    return last?.digest === digest ? null : digest;
  }

  function gc(store) {
    let names;
    try { names = fs.readdirSync(store.dir, { withFileTypes: true }); } catch { return; }
    purgeLegacy(store);
    for (const d of names) if (d.isFile() && d.name.endsWith('.tmp') && !writing.has(fileOf(store, d.name))) { try { fs.rmSync(fileOf(store, d.name), { force: true }); } catch { } }
    try { if (!fs.readdirSync(store.dir).some((n) => n.endsWith(EXT))) { for (const n of [INDEX, INDEX_BAK]) fs.rmSync(fileOf(store, n), { force: true }); if (!fs.readdirSync(store.dir).length) fs.rmdirSync(store.dir); } } catch { }
  }
  const sweepUnfinished = (prj) => gc(bkStore(prj));
  function dropEntries(store, entries) {
    const gone = new Set();
    for (const e of entries) { try { fs.rmSync(fileOf(store, e.file), { force: true }); gone.add(e.file); } catch (err) { warnOnce(`drop/${store.dir}/${e.file}`, () => console.warn(`Sicherungen (${store.sub}/${e.file}): lässt sich gerade nicht löschen (${err?.code ?? err}) – der nächste Lauf versucht es erneut.`)); } }
    if (gone.size) writeIndex(store, readIndex(store).filter((e) => !gone.has(e.file)));
    return gone.size;
  }
  function prune(prj, now = Date.now()) {
    const store = bkStore(prj);
    let all;
    try { all = entriesOf(store); } catch (e) { if (e?.extra?.code === 'snapshotUnreadable') { warnOnce(`prune/${store.dir}`, () => console.warn(`Sicherungen (${store.sub}): eine Datei ist nicht lesbar – es wird nichts aufgeräumt.`)); return 0; } throw e; }
    clearWarned(`prune/${store.dir}`);
    const autos = all.filter((e) => e.auto);
    if (!autos.length) { if (all.length) gc(store); return 0; }
    let cfg;
    try { cfg = normalizeBackup(backup()); } catch (e) { if (e?.extra?.code === 'settingsUnreadable') return 0; throw e; }
    const keep = selectKeep(autos, now, cfg);
    const dropped = dropEntries(store, autos.filter((e) => !keep.has(e.id)));
    gc(store);
    return dropped;
  }
  function remove(prj, id) {
    const store = bkStore(prj);
    const e = check(prj, id);
    if (!dropEntries(store, [e])) throw new StoreError(409, N_('Die Sicherung lässt sich gerade nicht löschen (die Datei wird von einem anderen Programm verwendet) – bitte später erneut versuchen.'), { code: 'backupBusy' });
    gc(store);
  }

  async function create(prj, box, { text, auto = false, checked = false, valid = null } = {}) {
    runBarrier(box.dir);
    const store = bkStore(prj);
    const digest = digestOf(box.cipher, scan(prj, box));
    if (auto && !checked && newest(prj)?.digest === digest) return null;
    if (typeof exportBackup !== 'function') throw new Error('createBackupFiles: exportBackup fehlt');
    const out = await exportBackup(prj);
    const buffer = Buffer.isBuffer(out) ? out : out.buffer;
    const notes = Buffer.isBuffer(out) ? [] : cleanNotes(out?.notes);
    const now = new Date();
    const gone = () => { if (auto) return null; throw new StoreError(404, 'Projekt nicht gefunden.'); };
    if (!fs.existsSync(box.dir)) return gone();
    fs.mkdirSync(store.dir, { recursive: true });
    const tmp = fileOf(store, `${crypto.randomBytes(6).toString('hex')}.knxproj.tmp`);
    writing.add(tmp);
    let file;
    try {
      const fh = await fs.promises.open(tmp, 'w', SECRET);
      try {
        for (let at = 0; at < buffer.length; at += WRITE_CHUNK) await fh.write(buffer, at, Math.min(WRITE_CHUNK, buffer.length - at), at);
        try { await fh.sync(); } catch { }
      } finally { await fh.close(); }
      if (!fs.existsSync(box.dir)) { fs.rmSync(tmp, { force: true }); return gone(); }
      if (valid && !valid()) {
        fs.rmSync(tmp, { force: true });
        if (auto) return null;
        throw new StoreError(409, N_('Das Projekt wurde während der Sicherung geändert (Passwort oder Zurücksetzen) – es wurde nichts gesichert. Bitte erneut versuchen.'), { code: 'backupInterrupted' });
      }
      file = fileNameOf(now, auto);
      for (let n = 2; fs.existsSync(fileOf(store, file)); n++) file = fileNameOf(now, auto).replace(EXT, ` ${n}${EXT}`);
      renameSync(tmp, fileOf(store, file));
      syncDir(store.dir);
    } catch (e) {
      try { fs.rmSync(tmp, { force: true }); } catch { }
      if (isMissing(e) && !fs.existsSync(box.dir)) return gone();
      throw e;
    } finally { writing.delete(tmp); }
    const clean = typeof text === 'string' ? text.trim().slice(0, TEXT_MAX) : '';
    const entry = { file, created: now.toISOString(), auto: !!auto, encrypted: !!box.cipher, digest,
      ...(notes.length && (box.cipher ? { notesSealed: seal(box.cipher, Buffer.from(JSON.stringify(notes), 'utf8')).toString('base64') } : { notes })),
      ...(clean && (box.cipher ? { textSealed: seal(box.cipher, Buffer.from(clean, 'utf8')).toString('base64') } : { text: clean })) };
    try { writeIndex(store, [...readIndex(store).filter((e) => e.file !== file), entry]); } catch (e) { if (e?.extra?.code !== 'snapshotUnreadable') throw e; }
    return publicInfo({ ...entriesOf(store, box.cipher).find((e) => e.file === file) });
  }

  const rekeyWork = (prj) => { try { return entriesOf(bkStore(prj)).length + readIndex(bkStore(prj)).length; } catch { return 0; } };
  async function planRekey(prj, oldCipher, newCipher, { put, step, oldZip = null, newZip = null, oldPlain = null, newPlain = null }) {
    const store = bkStore(prj);
    const files = readIndex(store);
    const moves = [];
    const enc = new Map();
    for (const e of entriesOf(store)) {
      await step();
      let data;
      try { data = fs.readFileSync(fileOf(store, e.file)); } catch (err) { if (isMissing(err)) continue; throw unreadableStand(); }
      const state = knxprojProtection(data);
      enc.set(e.file, state === 'encrypted' ? true : state === 'plain' ? false : undefined);
      if (!state || (state === 'plain' && !newCipher)) continue;
      if (state === 'encrypted' && !oldCipher) continue;
      const out = rewrapKnxproj(data, state === 'encrypted' ? oldZip : null, newCipher ? newZip : null, { oldPlain: state === 'encrypted' ? oldPlain : null, newPlain: newCipher ? newPlain : null });
      if (!out) continue;
      if (newCipher && !out.encrypted) continue;
      moves.push({ from: `${store.sub}/${e.file}`, to: `${store.sub}/${e.file}`, stage: put(out.buffer) });
      enc.set(e.file, out.encrypted);
    }
    if (!files.length) return moves;
    const next = [];
    for (const e of files) {
      await step();
      const { text: plain, textSealed, notes: plainNotes, notesSealed, ...rest } = e;
      let t = typeof plain === 'string' ? plain : undefined;
      let keepOld = false;
      if (t === undefined && textSealed) {
        if (oldCipher) { try { t = unseal(oldCipher, Buffer.from(textSealed, 'base64')).toString('utf8'); } catch { keepOld = true; } } else keepOld = true;
      }
      let nt = Array.isArray(plainNotes) ? plainNotes : undefined;
      let keepNotes = false;
      if (nt === undefined && notesSealed) {
        if (oldCipher) { try { nt = JSON.parse(unseal(oldCipher, Buffer.from(notesSealed, 'base64')).toString('utf8')); } catch { keepNotes = true; } } else keepNotes = true;
      }
      const notesPart = keepNotes ? { notesSealed } : nt !== undefined ? (newCipher ? { notesSealed: seal(newCipher, Buffer.from(JSON.stringify(nt), 'utf8')).toString('base64') } : { notes: nt }) : {};
      next.push({ ...rest, ...notesPart, encrypted: enc.get(e.file) ?? !!e.encrypted,
        ...(keepOld ? { textSealed } : t !== undefined ? (newCipher ? { textSealed: seal(newCipher, Buffer.from(t, 'utf8')).toString('base64') } : { text: t }) : {}) });
    }
    const buf = Buffer.from(JSON.stringify({ version: 1, files: next }, null, 2), 'utf8');
    return [...moves, ...[INDEX, INDEX_BAK].map((n) => ({ from: `${store.sub}/${n}`, to: `${store.sub}/${n}`, stage: put(buf) }))];
  }

  return { list, newest, newestAuto, pendingDigest, check, fileInfo, create, remove, prune, sweepUnfinished, rekeyWork, planRekey };
}

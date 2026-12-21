import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { isSealed, seal, unseal, VaultError } from '../../../shared/server/vault.js';
import { selectCheckpointKeep, CHECKPOINT_KEEP_HOURS } from '../../../shared/core/backup.js';
import { N_ } from '../../../shared/core/i18n.js';
import { runBarrier } from './projects/deferred.js';
import { isMissing } from './read-safe.js';
import { skipRel, walk, sha256, safeId, digestOf, validFileList, byNewest } from './snapshot-common.js';

const PLAIN_CACHE_MAX = 64 * 1024 * 1024;

export const blobName = (cipher, { sha, clear }) => (clear || !cipher ? `c-${sha}`
  : `e-${crypto.createHmac('sha256', cipher.key).update(`openknx-snap:${sha}`).digest('hex')}`);

export function createCheckpointFiles(c) {
  const { StoreError, tampered, clearBuf, cpStore, broken, notFound, unreadableStand, writeFileAtomic, readStored, cachedSha, rememberSha, scan, warnOnce, clearWarned } = c;
  const legacyDone = new Set();

  const blobFile = (store, name) => path.join(store.dir, 'blobs', name);

  function headOf(store, id) {
    let text;
    try { text = fs.readFileSync(path.join(store.dir, id, 'info.json'), 'utf8'); } catch (e) { return { state: isMissing(e) ? 'missing' : 'io' }; }
    try {
      const i = JSON.parse(text);
      return i && typeof i === 'object' && i.id === id && i.kind === 'checkpoint' ? { state: 'ok', info: i } : { state: 'broken' };
    } catch { return { state: 'broken' }; }
  }

  function readManifest(store, id, cipher) {
    const file = path.join(store.dir, id, 'manifest.json');
    let buf;
    try { buf = fs.readFileSync(file); } catch { throw broken(); }
    let plain = buf;
    if (isSealed(buf)) {
      if (!cipher) throw tampered();
      try { plain = unseal(cipher, buf); } catch (e) { if (e instanceof VaultError) throw tampered(); throw e; }
    } else if (cipher) throw tampered();
    let m;
    try { m = JSON.parse(plain.toString('utf8')); } catch { throw broken(); }
    if (!m || !Array.isArray(m.files)) throw broken();
    return m;
  }

  function dirIds(store) {
    if (!legacyDone.has(store.dir)) { legacyDone.add(store.dir); purgeLegacy(store); }
    let names;
    try { names = fs.readdirSync(store.dir, { withFileTypes: true }); } catch (e) { if (isMissing(e)) return []; throw unreadableStand(); }
    return names.filter((d) => d.isDirectory() && safeId(d.name)).map((d) => d.name);
  }
  function purgeLegacy(store) {
    let names;
    try { names = fs.readdirSync(store.dir, { withFileTypes: true }); } catch { return; }
    for (const d of names) {
      if (!d.isFile() || !/\.zip(\.tmp)?$/.test(d.name)) continue;
      try { fs.rmSync(path.join(store.dir, d.name), { force: true }); } catch { }
    }
  }
  const readHeads = (store) => dirIds(store).map((name) => ({ name, ...headOf(store, name) }));
  function infosFrom(heads) {
    if (heads.some((h) => h.state === 'io')) throw unreadableStand();
    return heads.filter((h) => h.state === 'ok').map((h) => h.info).sort(byNewest);
  }
  const infosOf = (store) => infosFrom(readHeads(store));
  const publicInfo = (i) => ({ id: i.id, kind: 'checkpoint', ...(i.reason && { reason: i.reason }), created: i.created, size: i.size, files: i.files, encrypted: !!i.encrypted, ...(Array.isArray(i.missing) && { missing: i.missing }) });

  const list = (prj) => infosOf(cpStore(prj)).map(publicInfo);
  function listWithUsage(prj) {
    const store = cpStore(prj);
    const infos = infosOf(store);
    const sizes = new Map();
    const sizeOf = (n) => {
      if (!sizes.has(n)) { let v = 0; try { v = fs.statSync(blobFile(store, n)).size; } catch { } sizes.set(n, v); }
      return sizes.get(n);
    };
    const seen = new Set();
    const added = new Map();
    let used = 0;
    for (const i of [...infos].reverse()) {
      let a = 0;
      for (const n of new Set(Array.isArray(i.blobs) ? i.blobs.filter((x) => typeof x === 'string' && /^[ce]-[0-9a-f]+$/.test(x)) : [])) {
        if (seen.has(n)) continue;
        seen.add(n);
        const v = sizeOf(n);
        a += v; used += v;
      }
      added.set(i.id, a);
    }
    return { checkpoints: infos.map((i) => ({ ...publicInfo(i), added: added.get(i.id) })), used };
  }
  function check(prj, id) {
    const store = cpStore(prj);
    const s = safeId(id) ? headOf(store, id) : { state: 'missing' };
    if (s.state === 'io') throw unreadableStand();
    if (s.state !== 'ok') throw notFound();
  }
  const newest = (prj, { lenient = false } = {}) => { try { return infosOf(cpStore(prj))[0] ?? null; } catch (e) { if (lenient && e?.extra?.code === 'snapshotUnreadable') return null; throw e; } };
  function pendingDigest(prj, box) {
    const digest = digestOf(box.cipher, scan(prj, box));
    const last = newest(prj);
    return last && last.digest === digest ? null : digest;
  }

  function gc(store, known = null) {
    let heads = known;
    if (!heads) {
      let entries;
      try { entries = fs.readdirSync(store.dir, { withFileTypes: true }); } catch { return; }
      purgeLegacy(store);
      heads = entries.filter((d) => d.isDirectory() && safeId(d.name)).map((d) => ({ name: d.name, ...headOf(store, d.name) }));
    }
    const doubtful = heads.filter((h) => h.state === 'io');
    for (const h of doubtful) warnOnce(`${store.dir}/${h.name}/${h.state}`, () => console.warn(`Sicherungen (${store.sub}/${h.name}): der Kopf ist gerade nicht lesbar – die Blobs werden nicht aufgeräumt.`));
    for (const h of heads) if (h.state === 'missing') { try { fs.rmSync(path.join(store.dir, h.name), { recursive: true, force: true }); } catch { } }
    if (doubtful.length) return;
    const used = new Set(heads.filter((h) => h.state === 'ok').flatMap((h) => h.info.blobs ?? []));
    const dir = path.join(store.dir, 'blobs');
    let names = [];
    try { names = fs.readdirSync(dir); } catch { }
    for (const n of names) if (!used.has(n)) { try { fs.rmSync(path.join(dir, n), { force: true }); } catch { } }
  }

  function sweepUnfinished(prj) {
    const store = cpStore(prj);
    let heads;
    try { heads = readHeads(store); } catch { return; }
    if (!heads.some((h) => h.state === 'io' || h.state === 'broken')) { gc(store, heads); return; }
    for (const h of heads) if (h.state === 'missing') { try { fs.rmSync(path.join(store.dir, h.name), { recursive: true, force: true }); } catch { } }
  }

  function prune(prj, now = Date.now()) {
    const store = cpStore(prj);
    let heads;
    let infos;
    try { heads = readHeads(store); infos = infosFrom(heads); } catch (e) { if (e?.extra?.code === 'snapshotUnreadable') { warnOnce(`prune/${store.dir}`, () => console.warn(`Sicherungen (${store.sub}): ein Kopf ist nicht lesbar – es wird nichts aufgeräumt.`)); return 0; } throw e; }
    clearWarned(`prune/${store.dir}`);
    const keep = selectCheckpointKeep(infos, now);
    let dropped = 0;
    const gone = new Set();
    for (const i of infos) {
      if (keep.has(i.id)) continue;
      try { fs.rmSync(path.join(store.dir, i.id), { recursive: true, force: true }); dropped++; gone.add(i.id); } catch (e) { warnOnce(`drop/${store.dir}/${i.id}`, () => console.warn(`Sicherungen (${store.sub}/${i.id}): lässt sich gerade nicht löschen (${e?.code ?? e}) – der nächste Lauf versucht es erneut.`)); }
    }
    for (const h of heads) {
      if (h.state !== 'broken') continue;
      try {
        if (now - fs.statSync(path.join(store.dir, h.name)).mtimeMs >= CHECKPOINT_KEEP_HOURS * 3600e3) { fs.rmSync(path.join(store.dir, h.name), { recursive: true, force: true }); dropped++; gone.add(h.name); }
      } catch { }
    }
    if (dropped || infos.length) gc(store, heads.filter((h) => !gone.has(h.name)));
    return dropped;
  }

  function remove(prj, id) {
    const store = cpStore(prj);
    const h = safeId(id) ? headOf(store, id) : null;
    if (h?.state === 'io') throw unreadableStand();
    if (!h || h.state === 'missing') throw notFound();
    fs.rmSync(path.join(store.dir, id), { recursive: true, force: true });
    gc(store);
  }

  function create(prj, box, { reason, project = {}, force = false, lenient = false, checked = false, mayMiss = () => false }) {
    runBarrier(box.dir);
    const store = cpStore(prj);
    const have = new Set();
    try { for (const n of fs.readdirSync(path.join(store.dir, 'blobs'))) have.add(n); } catch { }
    const entries = [];
    const names = new Set();
    const missing = [];
    for (const rel of walk(box.dir)) {
      if (skipRel(rel)) continue;
      const file = path.join(box.dir, ...rel.split('/'));
      let st;
      const skip = (e) => { if (e.code === 'ENOENT') return; if (e.code !== 'EIO' || !mayMiss(rel)) throw e; missing.push(rel); };
      try { st = fs.statSync(file); } catch (e) { skip(e); continue; }
      const ch = cachedSha(prj, box, rel, st);
      if (ch.hit) {
        const entry = { path: rel, sha: ch.hit.sha, size: ch.hit.size, clear: ch.hit.clear };
        const bn = blobName(box.cipher, entry);
        if (have.has(bn)) { names.add(bn); entries.push(entry); continue; }
      }
      let r;
      try { r = readStored(box, file); } catch (e) { skip(e); continue; }
      const hit = rememberSha(prj, box, rel, st, ch.key, r);
      const entry = { path: rel, sha: hit.sha, size: hit.size, clear: hit.clear };
      const bn = blobName(box.cipher, entry);
      names.add(bn);
      if (!have.has(bn)) { writeFileAtomic(blobFile(store, bn), r.stored); have.add(bn); }
      entries.push(entry);
    }
    entries.sort((a, b) => (a.path < b.path ? -1 : 1));
    const digest = digestOf(box.cipher, entries);
    if (!force && !checked) {
      const last = newest(prj, { lenient });
      if (last && last.digest === digest) return null;
    }
    let id;
    do id = crypto.randomBytes(8).toString('base64url'); while (fs.existsSync(path.join(store.dir, id)));
    const created = new Date().toISOString();
    const manifest = { version: 1, id, kind: 'checkpoint', created, project: { id: prj, name: project.name ?? '' }, files: entries };
    const json = JSON.stringify(manifest);
    writeFileAtomic(path.join(store.dir, id, 'manifest.json'), box.cipher ? seal(box.cipher, json) : json);
    const info = { version: 1, id, kind: 'checkpoint', ...(reason && { reason }), created,
      size: entries.reduce((n, e) => n + e.size, 0), files: entries.length, encrypted: !!box.cipher, digest, ...(missing.length && { missing }), blobs: [...names], project: { id: prj, name: project.name ?? '' } };
    writeFileAtomic(path.join(store.dir, id, 'info.json'), JSON.stringify(info, null, 2), 0o644);
    if (missing.length) console.warn(`Sicherungen (${store.sub}/${id}): nicht lesbar und daher nicht gesichert: ${missing.join(', ')}`);
    return publicInfo(info);
  }

  function readEntry(store, entry, cipher) {
    let stored;
    try { stored = fs.readFileSync(blobFile(store, blobName(cipher, entry))); } catch { throw broken(); }
    let plain = stored;
    if (!entry.clear) {
      if (!cipher) throw tampered();
      try { plain = unseal(cipher, stored); } catch (e) { if (e instanceof VaultError) throw tampered(); throw e; }
    }
    if (sha256(plain) !== entry.sha) throw tampered();
    return stored;
  }
  function load(prj, id, cipher) {
    const store = cpStore(prj);
    if (!safeId(id)) throw notFound();
    const s = headOf(store, id);
    if (s.state === 'io') throw unreadableStand();
    if (s.state !== 'ok') throw notFound();
    if (!!s.info.encrypted !== !!cipher) throw new StoreError(409, N_('Der Sicherungsstand passt nicht zum Passwort des Projekts.'), { code: 'snapshotKey' });
    const manifest = readManifest(store, id, cipher);
    if (!validFileList(manifest.files)) throw broken();
    return { store, info: s.info, manifest };
  }

  async function planRestore(prj, id, box, { put, step = async () => {} }) {
    const { store, manifest } = load(prj, id, box.cipher);
    const moves = [];
    const keep = new Set();
    for (const e of manifest.files) {
      await step();
      const stage = put(readEntry(store, e, box.cipher));
      moves.push({ from: e.path, to: e.path, stage });
      keep.add(e.path);
    }
    for (const rel of walk(box.dir)) if (!skipRel(rel) && !keep.has(rel)) moves.push({ from: rel, to: null, stage: null });
    return { moves, files: manifest.files.length };
  }
  const restoreWork = (prj, id) => { const s = safeId(id) ? headOf(cpStore(prj), id) : null; return s && s.state === 'ok' ? s.info.files ?? 0 : 0; };

  const rekeyWork = (prj) => infosOf(cpStore(prj)).reduce((n, i) => n + (i.files ?? 0), 0);
  async function planRekey(prj, oldCipher, newCipher, { put, renamer, step }) {
    const store = cpStore(prj);
    const moves = [];
    const infos = infosOf(store);
    if (!infos.length) return moves;
    const at = (p) => (p === null ? null : `${store.sub}/${p}`);
    const move = (from, to, stage) => moves.push({ from: at(from), to: at(to), stage });
    let oldBlobs = new Set();
    try { oldBlobs = new Set(fs.readdirSync(path.join(store.dir, 'blobs'))); } catch (e) { if (!isMissing(e)) throw unreadableStand(); }
    const needed = new Set();
    const staged = new Set();
    const done = new Map();
    const plains = new Map();
    let plainBytes = 0;
    const plainOf = (e) => {
      const name = blobName(oldCipher, e);
      const hit = plains.get(name);
      if (hit) return hit;
      const stored = readEntry(store, e, oldCipher);
      const plain = e.clear ? stored : unseal(oldCipher, stored);
      if (plainBytes + plain.length <= PLAIN_CACHE_MAX) { plains.set(name, plain); plainBytes += plain.length; }
      return plain;
    };
    for (const info of infos) {
      const manifest = readManifest(store, info.id, oldCipher);
      const next = new Map();
      for (const e of renamer ? [...manifest.files].sort((a, b) => renamer.first(b.path) - renamer.first(a.path)) : manifest.files) {
        await step();
        const memoKey = `${blobName(oldCipher, e)}|${e.path}`;
        if (done.has(memoKey)) {
          const again = done.get(memoKey);
          if (again) next.set(e, again);
          if (renamer?.first(e.path)) renamer.path(e.path, plainOf(e));
          continue;
        }
        const plain = plainOf(e);
        const mapped = renamer ? renamer.path(e.path, plain) : { path: e.path, known: true };
        if (!mapped) { done.set(memoKey, null); continue; }
        const clear = !newCipher || clearBuf(mapped.path, plain);
        const nextEntry = { path: mapped.path, sha: sha256(plain), size: plain.length, clear };
        if (mapped.known) done.set(memoKey, nextEntry);
        const newName = blobName(newCipher, nextEntry);
        needed.add(newName);
        if (!oldBlobs.has(newName) && !staged.has(newName)) {
          const bytes = clear ? plain : seal(newCipher, plain);
          let ok = false;
          try { ok = (clear ? bytes : unseal(newCipher, bytes)).equals(plain); } catch { ok = false; }
          if (!ok) throw new StoreError(500, N_('Umschlüsseln fehlgeschlagen – das Projekt bleibt unverändert.'));
          staged.add(newName);
          move(null, `blobs/${newName}`, put(bytes));
        }
        next.set(e, nextEntry);
      }
      const files = manifest.files.map((e) => next.get(e)).filter(Boolean);
      const json = JSON.stringify({ ...manifest, files });
      move(`${info.id}/manifest.json`, `${info.id}/manifest.json`, put(newCipher ? seal(newCipher, json) : Buffer.from(json, 'utf8')));
      const nextInfo = { ...info, encrypted: !!newCipher, files: files.length, size: files.reduce((n, f) => n + f.size, 0), digest: digestOf(newCipher, files), blobs: [...new Set(files.map((f) => blobName(newCipher, f)))] };
      move(`${info.id}/info.json`, `${info.id}/info.json`, put(Buffer.from(JSON.stringify(nextInfo, null, 2), 'utf8')));
    }
    const oldUsed = new Set(infos.flatMap((i) => i.blobs ?? []));
    for (const n of oldBlobs) if (oldUsed.has(n) && !needed.has(n)) move(`blobs/${n}`, null, null);
    return moves;
  }

  return { list, listWithUsage, newest, pendingDigest, check, create, remove, prune, sweepUnfinished, planRestore, restoreWork, rekeyWork, planRekey };
}

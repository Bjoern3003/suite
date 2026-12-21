import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { N_ } from '../../shared/core/i18n.js';
import { ManagedError } from '../store/managed-store.mjs';
import { writeFileAtomicDurable } from '../../shared/server/durable-write.js';
import { renameRetrySync } from '../../shared/server/rename-retry.mjs';
import { readReleaseInfo } from '../../shared/server/openknx-catalog/release-knxprod.js';
import { ZipError } from '../../shared/server/openknx-catalog/zip-reader.mjs';

export const MAX_IMPORT_BYTES = 128 * 1024 * 1024;
export const MAX_FAVORITES = 1000;
const FAVORITES_BODY_LIMIT = 1024 * 1024;
const SHA = /^[0-9a-f]{64}$/;
const ZIP_TYPE = /^application\/(zip|octet-stream)\b/i;

export function cleanFilename(raw) {
  let text = String(raw ?? '');
  try { text = decodeURIComponent(text); } catch { }
  const base = text.split(/[\\/]/).pop().replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 200);
  return base && base !== '.' && base !== '..' ? base : 'import.zip';
}

export function createCatalogImports({ dir = null, favoriteKeys = null, json, readJson, fsImpl = fs, now = Date.now, rename = null, maxBytes = MAX_IMPORT_BYTES } = {}) {
  const importsDir = dir ? path.join(dir, 'imports') : null;
  const indexFile = importsDir ? path.join(importsDir, 'index.json') : null;
  const favoritesFile = dir ? path.join(dir, 'favorites.json') : null;
  const move = rename ?? renameRetrySync((from, to) => fsImpl.renameSync(from, to));
  const sha256Of = (buf) => crypto.createHash('sha256').update(buf).digest('hex');
  const noStore = () => { throw new ManagedError(503, 'noStore', N_('Der Katalogordner ist nicht verfügbar')); };

  const busy = () => new ManagedError(503, 'storeBusy', N_('Die Ablage ist gerade nicht lesbar (gesperrt?) – bitte gleich noch einmal versuchen'));
  function readText(file) {
    try { return fsImpl.readFileSync(file, 'utf8'); } catch (e) { if (e?.code === 'ENOENT') return null; throw busy(); }
  }
  function setAside(file, dest) {
    try { fsImpl.renameSync(file, dest); } catch (e) { if (e?.code !== 'ENOENT') throw busy(); }
  }
  function zipIds() {
    try { return fsImpl.readdirSync(importsDir).map((f) => /^([0-9a-f]{64})\.zip$/.exec(f)?.[1]).filter(Boolean); } catch (e) { if (e?.code === 'ENOENT') return []; throw busy(); }
  }
  function entryFromFile(id, names) {
    let buffer;
    try { buffer = fsImpl.readFileSync(zipFile(id)); } catch { throw busy(); }
    let info = { hasApp: false, hasFirmware: false, name: null, version: null, appIds: [] };
    try { info = readReleaseInfo(buffer); } catch { }
    let importedAt = now();
    try { importedAt = Math.round(fsImpl.statSync(zipFile(id)).mtimeMs); } catch { }
    return { id, name: names.get(id) ?? 'import.zip', size: buffer.length, sha256: id, importedAt, version: info.version, appName: info.name, appIds: info.appIds, hasFirmware: info.hasFirmware, hasApp: info.hasApp };
  }
  function readIndex() {
    const text = readText(indexFile);
    let parsed = null;
    if (text !== null) { try { const j = JSON.parse(text); if (Array.isArray(j?.imports)) parsed = j.imports.filter((e) => e && typeof e === 'object'); } catch { } }
    if (parsed) {
      const valid = parsed.filter((e) => SHA.test(String(e.id ?? '')));
      const have = new Set(valid.map((e) => e.id));
      const missing = zipIds().filter((id) => !have.has(id));
      if (!missing.length && valid.length === parsed.length) return valid;
      const names = new Map(parsed.map((e) => [String(e.id ?? e.sha256 ?? ''), typeof e.name === 'string' && e.name ? e.name : null]).filter(([, n]) => n));
      const list = [...valid, ...missing.map((id) => entryFromFile(id, names))];
      if (valid.length !== parsed.length) setAside(indexFile, path.join(importsDir, `index.defekt.${now()}.json`));
      writeIndex(list);
      return list;
    }
    const ids = zipIds();
    if (text === null && !ids.length) return [];
    const names = new Map();
    if (text !== null) {
      try { for (const e of JSON.parse(text)?.imports ?? []) if (typeof e?.name === 'string' && e.name) names.set(String(e.id ?? e.sha256), e.name); } catch { }
      setAside(indexFile, path.join(importsDir, `index.defekt.${now()}.json`));
    }
    const list = ids.map((id) => entryFromFile(id, names));
    if (list.length) writeIndex(list);
    return list;
  }
  function writeAtomic(file, data) {
    fsImpl.mkdirSync(path.dirname(file), { recursive: true });
    writeFileAtomicDurable(file, data, { fsImpl, rename: move, tmp: `${file}.${process.pid}.${now()}.tmp` });
  }
  const writeIndex = (list) => writeAtomic(indexFile, JSON.stringify({ format: 1, imports: list }, null, 2));
  const newestFirst = (list) => [...list].sort((a, b) => (b.importedAt ?? 0) - (a.importedAt ?? 0));
  const zipFile = (id) => path.join(importsDir, `${id}.zip`);

  function resolve(id) {
    if (!importsDir) noStore();
    const key = String(id ?? '').toLowerCase();
    const entry = SHA.test(key) ? readIndex().find((e) => e.id === key) : null;
    if (!entry) throw new ManagedError(404, 'unknownImport', N_('Dieser Import ist nicht vorhanden'));
    let buffer;
    try { buffer = fsImpl.readFileSync(zipFile(entry.id)); } catch (e) { throw e?.code === 'ENOENT' ? new ManagedError(404, 'unknownImport', N_('Dieser Import ist nicht vorhanden')) : busy(); }
    if (sha256Of(buffer) !== entry.sha256) throw new ManagedError(409, 'sha-mismatch', N_('Die Prüfsumme (SHA-256) der Datei stimmt nicht mit dem Import überein – bitte das Zip neu importieren'));
    return { entry, buffer };
  }

  function readZipBody(req) {
    return new Promise((resolveBody, reject) => {
      if (!ZIP_TYPE.test(req.headers['content-type'] ?? '')) { req.resume(); return reject(new ManagedError(415, 'contentType', N_('Der Körper muss ein Zip sein (Content-Type application/zip oder application/octet-stream)'))); }
      const declared = Number(req.headers['content-length']);
      const tooLarge = () => new ManagedError(413, 'tooLarge', N_('Die Datei ist zu groß (höchstens {mb} MiB)'), { mb: Math.round(maxBytes / 1048576) });
      if (Number.isFinite(declared) && declared > maxBytes) { req.resume(); return reject(tooLarge()); }
      const chunks = [];
      let size = 0;
      let over = false;
      req.on('data', (c) => {
        if (over) return;
        size += c.length;
        if (size > maxBytes) { over = true; chunks.length = 0; reject(tooLarge()); return; }
        chunks.push(c);
      });
      req.on('end', () => { if (!over) resolveBody(Buffer.concat(chunks)); });
      req.on('error', reject);
    });
  }

  async function importZip(req, res) {
    if (!importsDir) { req.resume(); noStore(); }
    const bytes = await readZipBody(req);
    let info;
    try { info = readReleaseInfo(bytes); } catch (e) {
      if (e instanceof ZipError) throw new ManagedError(422, 'badZip', N_('Das Zip lässt sich nicht lesen ({reason})'), { reason: e.code });
      throw e;
    }
    if (!info.hasFirmware && !info.hasApp) throw new ManagedError(422, 'noContent', N_('Das Zip enthält weder Firmware noch eine Applikationsdatei'));
    const sha = sha256Of(bytes);
    const list = readIndex();
    const known = list.find((e) => e.id === sha);
    if (known) {
      let intact = false;
      try { intact = sha256Of(fsImpl.readFileSync(zipFile(sha))) === sha; } catch { intact = false; }
      if (!intact) writeAtomic(zipFile(sha), bytes);
      return json(res, 200, { import: known });
    }
    const entry = {
      id: sha, name: cleanFilename(req.headers['x-openknx-filename']), size: bytes.length, sha256: sha, importedAt: now(),
      version: info.version, appName: info.name, appIds: info.appIds, hasFirmware: info.hasFirmware, hasApp: info.hasApp,
    };
    writeAtomic(zipFile(sha), bytes);
    writeIndex([...list, entry]);
    return json(res, 201, { import: entry });
  }

  function remove(id) {
    if (!importsDir) noStore();
    const key = String(id ?? '').toLowerCase();
    const list = readIndex();
    if (!SHA.test(key) || !list.some((e) => e.id === key)) throw new ManagedError(404, 'unknownImport', N_('Dieser Import ist nicht vorhanden'));
    writeIndex(list.filter((e) => e.id !== key));
    try { fsImpl.rmSync(zipFile(key), { force: true }); } catch { }
  }

  function readFavorites() {
    const text = readText(favoritesFile);
    if (text === null) return [];
    let strings = null;
    try {
      const j = JSON.parse(text);
      const list = Array.isArray(j) ? j : j?.favorites;
      if (Array.isArray(list)) strings = list.filter((x) => typeof x === 'string');
    } catch { }
    if (strings) {
      if (!favoriteKeys) return strings;
      let mapped;
      try { mapped = [...new Set(favoriteKeys(strings))]; } catch { return strings; }
      if (mapped.length !== strings.length || mapped.some((x, i) => x !== strings[i])) {
        try { writeAtomic(favoritesFile, JSON.stringify({ format: 1, favorites: mapped }, null, 2)); } catch { }
      }
      return mapped;
    }
    setAside(favoritesFile, path.join(dir, `favorites.defekt.${now()}.json`));
    return [];
  }
  function validFavorites(body) {
    const list = body?.favorites;
    const bad = () => new ManagedError(400, 'badRequest', N_('Ungültige Favoritenliste'));
    if (!Array.isArray(list) || list.length > MAX_FAVORITES) throw bad();
    for (const x of list) if (typeof x !== 'string' || x.length < 1 || x.length > 200) throw bad();
    return [...new Set(list)];
  }

  function route(req, res, url, fail) {
    const p = url.pathname;
    const del = /^\/api\/catalog\/import\/([^/]+)$/.exec(p);
    if (p !== '/api/catalog/imports' && p !== '/api/catalog/import' && p !== '/api/catalog/favorites' && !del) return false;
    const notAllowed = () => new ManagedError(405, 'method', N_('Diese Methode ist hier nicht erlaubt'));
    const run = async () => {
      if (p === '/api/catalog/imports') {
        if (req.method !== 'GET') throw notAllowed();
        if (!importsDir) noStore();
        return json(res, 200, { imports: newestFirst(readIndex()) });
      }
      if (p === '/api/catalog/import') {
        if (req.method !== 'POST') throw notAllowed();
        return importZip(req, res);
      }
      if (del) {
        if (req.method !== 'DELETE') throw notAllowed();
        let id;
        try { id = decodeURIComponent(del[1]); } catch { id = ''; }
        remove(id);
        res.writeHead(204);
        return res.end();
      }
      if (!favoritesFile) { req.resume(); noStore(); }
      if (req.method === 'GET') return json(res, 200, { favorites: readFavorites() });
      if (req.method === 'PUT') {
        const favorites = validFavorites(await readJson(req, { limit: FAVORITES_BODY_LIMIT }));
        readFavorites();
        writeAtomic(favoritesFile, JSON.stringify({ format: 1, favorites }, null, 2));
        return json(res, 200, { favorites });
      }
      throw notAllowed();
    };
    run().catch((e) => fail(res, e));
    return true;
  }

  function list() {
    if (!importsDir) return [];
    try { return readIndex(); } catch { return []; }
  }

  return { route, resolve, list, close() {} };
}

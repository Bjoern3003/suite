import fs from 'node:fs';
import nodeOs from 'node:os';
import nodePath from 'node:path';
import { N_ } from '../../shared/core/i18n.js';
import { ManagedError } from '../store/managed-store.mjs';
import { crossSite } from './flash.mjs';
import { networkDriveLetters } from '../drives/drive-watch.mjs';
import { createCrc32Cksum } from '../checksum/crc.mjs';

export const MAX_ENTRIES = 5000;
const ROUTE = /^\/api\/local\/(roots|list|mkdir|rename|delete|info)$/;
const MUTATING = new Set(['mkdir', 'rename', 'delete']);
const ROOTS_CACHE_MS = 10_000;

const bad = () => new ManagedError(400, 'badPath', N_('Ungültiger Pfad'));
const modOf = (platform) => (platform === 'win32' ? nodePath.win32 : nodePath.posix);

export function normalizeLocal(value, { platform = process.platform } = {}) {
  const p = modOf(platform);
  if (typeof value !== 'string' || !value || value.length > 4096 || value.includes('\0')) throw bad();
  if (platform === 'win32') {
    if (/^[\\/]{2}[.?][\\/]/.test(value)) throw bad();
    const drive = /^[A-Za-z]:[\\/]/.test(value);
    const unc = /^[\\/]{2}[^\\/]+[\\/]+[^\\/]+/.test(value);
    if (!drive && !unc) throw bad();
    if (drive && value.slice(2).includes(':')) throw bad();
  } else if (!p.isAbsolute(value)) throw bad();
  const n = p.normalize(value);
  const root = p.parse(n).root;
  return n.length > root.length ? n.replace(/[\\/]+$/, '') : n;
}

export function isInside(root, target, platform = process.platform) {
  const p = modOf(platform);
  const rel = p.relative(root, target);
  const up = rel === '..' || rel.startsWith(`..${p.sep}`) || rel.startsWith('../');
  return rel === '' || (!up && !p.isAbsolute(rel));
}

export function fsError(e) {
  if (e instanceof ManagedError) return e;
  switch (e?.code) {
    case 'ENOENT': return new ManagedError(404, 'notFound', N_('Nicht gefunden'));
    case 'ENOTDIR': return new ManagedError(400, 'notDir', N_('Das ist kein Ordner'));
    case 'EACCES': case 'EPERM': return new ManagedError(403, 'denied', N_('Kein Zugriff'));
    case 'EEXIST': return new ManagedError(409, 'exists', N_('Es gibt schon eine Datei oder einen Ordner mit diesem Namen'));
    case 'ENOTEMPTY': return new ManagedError(409, 'notEmpty', N_('Der Ordner ist nicht leer'));
    case 'EBUSY': return new ManagedError(409, 'inUse', N_('Wird gerade verwendet'));
    case 'ENOSPC': return new ManagedError(507, 'diskFull', N_('Der Datenträger ist voll'));
    case 'EISDIR': return new ManagedError(409, 'isDir', N_('Das ist ein Ordner'));
    default: return new ManagedError(500, 'fsError', N_('Dateifehler: {reason}'), { reason: e?.code ?? e?.message ?? String(e) });
  }
}

function withTimeout(promise, ms) {
  let id;
  const limit = new Promise((_, reject) => { id = setTimeout(() => reject(new ManagedError(504, 'timeout', N_('Zeitüberschreitung beim Zugriff auf das Dateisystem'))), ms); });
  return Promise.race([promise, limit]).finally(() => clearTimeout(id));
}

export function createLocalFiles({ helpers, restricted = false, access = null, network = false, dataDir = null, deps = {} } = {}) {
  const {
    fsImpl = fs, platform = process.platform, homedir = () => nodeOs.homedir(), run = undefined, listMs = 8000, probeMs = 1500, now = () => Date.now(),
    tmpName = () => `${process.pid}-${Math.random().toString(36).slice(2, 10)}`,
  } = deps;
  const { json, readJson } = helpers;
  const p = modOf(platform);
  const fsp = fsImpl.promises;
  const filesDir = dataDir ? p.join(nodePath.resolve(dataDir), 'files') : null;
  let rootsCache = null;

  const noRoot = () => new ManagedError(409, 'noDataDir', N_('Für den Netzbetrieb ist kein Datenordner eingerichtet'));

  async function resolve(value) {
    const n = normalizeLocal(value, { platform });
    if (!restricted) return n;
    if (!filesDir) throw noRoot();
    await fsp.mkdir(filesDir, { recursive: true });
    if (!isInside(filesDir, n, platform)) throw new ManagedError(403, 'outsideRoot', N_('Außerhalb des freigegebenen Ordners'));
    const realRoot = await fsp.realpath(filesDir);
    let probe = n;
    for (;;) {
      try { const real = await fsp.realpath(probe); if (!isInside(realRoot, real, platform)) throw new ManagedError(403, 'outsideRoot', N_('Außerhalb des freigegebenen Ordners')); break; } catch (e) {
        if (e instanceof ManagedError) throw e;
        const up = p.dirname(probe);
        if (up === probe) break;
        probe = up;
      }
    }
    return n;
  }

  async function buildRoots() {
    if (restricted) {
      if (!filesDir) throw noRoot();
      await fsp.mkdir(filesDir, { recursive: true });
      return { roots: [{ kind: 'data', name: null, path: filesDir }], start: filesDir };
    }
    const roots = [];
    const home = homedir();
    if (home) roots.push({ kind: 'home', name: null, path: p.normalize(home) });
    if (dataDir) roots.push({ kind: 'data', name: null, path: nodePath.resolve(dataDir) });
    if (platform === 'win32') {
      const netLetters = await networkDriveLetters(run).catch(() => new Set());
      const letters = Array.from({ length: 24 }, (_, i) => String.fromCharCode(67 + i));
      const found = await Promise.all(letters.map(async (l) => {
        const path = `${l}:\\`;
        if (netLetters.has(l)) return { kind: 'network', name: `${l}:`, path };
        try { await withTimeout(fsp.stat(path), probeMs); return { kind: 'drive', name: `${l}:`, path }; } catch { return null; }
      }));
      roots.push(...found.filter(Boolean));
    } else {
      roots.push({ kind: 'root', name: null, path: '/' });
      if (platform === 'darwin') {
        try { for (const d of await withTimeout(fsp.readdir('/Volumes', { withFileTypes: true }), probeMs)) if (!d.name.startsWith('.')) roots.push({ kind: 'volume', name: d.name, path: `/Volumes/${d.name}` }); } catch { }
      }
    }
    return { roots, start: roots[0]?.path ?? p.parse(process.cwd()).root };
  }
  async function roots() {
    const t = now();
    if (!rootsCache || t - rootsCache.at > ROOTS_CACHE_MS) rootsCache = { at: t, value: await buildRoots() };
    return { restricted, sep: p.sep, ...rootsCache.value };
  }

  const crumbsOf = (dir) => {
    const root = p.parse(dir).root;
    const out = [{ name: root, path: root }];
    let cur = root;
    for (const seg of dir.slice(root.length).split(/[\\/]+/).filter(Boolean)) { cur = p.join(cur, seg); out.push({ name: seg, path: cur }); }
    return restricted && filesDir ? out.filter((c) => isInside(filesDir, c.path, platform)).map((c, i) => (i === 0 ? { ...c, name: p.basename(filesDir) } : c)) : out;
  };

  async function list(value, hidden) {
    const dir = await resolve(value);
    const dirents = await withTimeout(fsp.readdir(dir, { withFileTypes: true }), listMs).catch((e) => { throw fsError(e); });
    const entries = [];
    let truncated = false;
    const todo = [];
    for (const d of dirents) {
      if (!hidden && d.name.startsWith('.')) continue;
      if (todo.length >= MAX_ENTRIES) { truncated = true; break; }
      todo.push(d);
    }
    for (let i = 0; i < todo.length; i += 64) {
      const part = await Promise.all(todo.slice(i, i + 64).map(async (d) => {
        const full = p.join(dir, d.name);
        let st = null;
        try { st = await fsp.stat(full); } catch { }
        const type = st ? (st.isDirectory() ? 'dir' : st.isFile() ? 'file' : null) : d.isDirectory() ? 'dir' : d.isFile() ? 'file' : null;
        return type ? { type, name: d.name, path: full, size: type === 'file' && st ? st.size : null, mtime: st ? Math.round(st.mtimeMs) : null } : null;
      }));
      entries.push(...part.filter(Boolean));
    }
    const crumbs = crumbsOf(dir);
    const up = p.dirname(dir);
    const parent = up !== dir && (!restricted || !filesDir || isInside(filesDir, up, platform)) ? up : null;
    return { path: dir, parent, sep: p.sep, crumbs, entries, truncated };
  }

  async function mkdir(value) {
    const dir = await resolve(value);
    await fsp.mkdir(dir).catch((e) => { throw fsError(e); });
    return { ok: true, path: dir };
  }
  const exists = (full) => fsp.lstat(full).then(() => true, (e) => (e?.code === 'ENOENT' ? false : Promise.reject(e)));
  async function sameEntry(x, y) {
    try {
      const [sx, sy] = await Promise.all([fsp.lstat(x, { bigint: true }), fsp.lstat(y, { bigint: true })]);
      return sx.ino !== 0n && sx.ino === sy.ino && sx.dev === sy.dev;
    } catch { return false; }
  }
  async function rename(from, to) {
    const a = await resolve(from);
    const b = await resolve(to);
    if (a === b) return { ok: true, path: b };
    if (p.parse(a).root === a) throw bad();
    const same = a !== b && await sameEntry(a, b);
    if (!same && await exists(b).catch((e) => { throw fsError(e); })) throw new ManagedError(409, 'exists', N_('Es gibt schon eine Datei oder einen Ordner mit diesem Namen'));
    await fsp.rename(a, b).catch((e) => { throw fsError(e); });
    return { ok: true, path: b };
  }
  async function remove(value) {
    const full = await resolve(value);
    if (p.parse(full).root === full) throw bad();
    let st;
    try { st = await fsp.lstat(full); } catch (e) { throw fsError(e); }
    try { if (st.isDirectory()) await fsp.rmdir(full); else await fsp.unlink(full); } catch (e) { throw fsError(e); }
    return { ok: true, path: full };
  }

  async function fileInfo(value, prefix) {
    const full = await resolve(value);
    let st;
    try { st = await fsp.stat(full); } catch (e) { throw fsError(e); }
    if (!st.isFile()) throw new ManagedError(400, 'notFile', N_('Das ist keine Datei'));
    const want = prefix === undefined || prefix === null ? st.size : prefix;
    if (!Number.isInteger(want) || want < 0) throw bad();
    const limit = Math.min(want, st.size);
    const crc = createCrc32Cksum();
    let handle;
    try { handle = await fsp.open(full, 'r'); } catch (e) { throw fsError(e); }
    try {
      const buf = Buffer.alloc(64 * 1024);
      while (crc.length < limit) {
        const { bytesRead } = await handle.read(buf, 0, Math.min(buf.length, limit - crc.length), null);
        if (bytesRead === 0) break;
        crc.update(buf.subarray(0, bytesRead));
      }
    } catch (e) { throw fsError(e); } finally { await handle.close().catch(() => {}); }
    const crc32 = crc.digest();
    return { path: full, size: st.size, covered: crc.length, crc32, crc32Hex: crc32.toString(16).toUpperCase().padStart(8, '0') };
  }

  async function readFile(value, maxBytes) {
    const full = await resolve(value);
    let st;
    try { st = await fsp.stat(full); } catch (e) { throw fsError(e); }
    if (!st.isFile()) throw new ManagedError(400, 'notFile', N_('Das ist keine Datei'));
    if (st.size > maxBytes) throw new ManagedError(413, 'tooLarge', N_('Die Datei ist zu groß (höchstens {mb} MiB)'), { mb: Math.round(maxBytes / 1048576) });
    const data = await fsp.readFile(full).catch((e) => { throw fsError(e); });
    return { path: full, data };
  }

  async function writer(value, { overwrite = false } = {}) {
    const full = await resolve(value);
    const dir = p.dirname(full);
    try {
      const d = await fsp.stat(dir);
      if (!d.isDirectory()) throw new ManagedError(400, 'notDir', N_('Das ist kein Ordner'));
    } catch (e) { throw fsError(e); }
    let cur = null;
    try { cur = await fsp.lstat(full); } catch (e) { if (e?.code !== 'ENOENT') throw fsError(e); }
    if (cur?.isDirectory()) throw new ManagedError(409, 'isDir', N_('Das ist ein Ordner'));
    if (cur && !overwrite) throw new ManagedError(409, 'exists', N_('Es gibt schon eine Datei oder einen Ordner mit diesem Namen'));
    const tmp = p.join(dir, `.${p.basename(full)}.${tmpName()}.openknx-tmp`);
    let handle;
    try { handle = await fsp.open(tmp, 'wx'); } catch (e) { throw fsError(e); }
    let done = false;
    let pos = 0;
    const closeHandle = async () => { try { await handle.close(); } catch { } };
    return {
      path: full, tmp, size: cur?.isFile() ? cur.size : null,
      get pos() { return pos; },
      async write(chunk) { try { await handle.write(chunk, 0, chunk.length, pos); pos += chunk.length; } catch (e) { throw fsError(e); } },
      async keep(from) {
        if (pos === 0 && from > 0) { await this.seed(from); return; }
        if (pos !== from) { try { await handle.truncate(from); pos = from; } catch (e) { throw fsError(e); } }
      },
      async seed(bytes) {
        if (!cur || !cur.isFile() || !(bytes > 0)) return 0;
        let src;
        try { src = await fsp.open(full, 'r'); } catch (e) { throw fsError(e); }
        let copied = 0;
        try {
          const buf = Buffer.alloc(64 * 1024);
          while (copied < bytes) {
            const { bytesRead } = await src.read(buf, 0, Math.min(buf.length, bytes - copied), null);
            if (bytesRead === 0) break;
            await handle.write(buf, 0, bytesRead, pos + copied);
            copied += bytesRead;
          }
        } catch (e) { throw fsError(e); } finally { await src.close().catch(() => {}); }
        pos += copied;
        return copied;
      },
      async check() {
        const crc = createCrc32Cksum();
        const src = await fsp.open(tmp, 'r');
        try {
          const buf = Buffer.alloc(64 * 1024);
          for (;;) { const { bytesRead } = await src.read(buf, 0, buf.length, null); if (bytesRead === 0) break; crc.update(buf.subarray(0, bytesRead)); }
        } finally { await src.close().catch(() => {}); }
        return { size: crc.length, crc32: crc.digest() };
      },
      async commit() {
        if (done) return;
        done = true;
        await closeHandle();
        try {
          if (!overwrite && await exists(full)) throw new ManagedError(409, 'exists', N_('Es gibt schon eine Datei oder einen Ordner mit diesem Namen'));
          await fsp.rename(tmp, full);
        } catch (e) { await fsp.unlink(tmp).catch(() => {}); throw fsError(e); }
      },
      async abort() {
        if (done) return;
        done = true;
        await closeHandle();
        await fsp.unlink(tmp).catch(() => {});
      },
    };
  }

  async function handle(op, req, res) {
    const body = await readJson(req);
    if (op === 'roots') return json(res, 200, await roots());
    if (op === 'list') return json(res, 200, await list(body?.path, body?.hidden === true));
    if (op === 'mkdir') return json(res, 200, await mkdir(body?.path));
    if (op === 'rename') return json(res, 200, await rename(body?.from, body?.to));
    if (op === 'info') return json(res, 200, await fileInfo(body?.path, body?.prefix));
    return json(res, 200, await remove(body?.path));
  }

  function route(req, res, url, fail) {
    const m = ROUTE.exec(url.pathname);
    if (!m) return false;
    const op = m[1];
    const run1 = async () => {
      if (req.method !== 'POST') throw new ManagedError(405, 'method', N_('Diese Methode ist hier nicht erlaubt'));
      if (network && !access?.required && MUTATING.has(op)) throw new ManagedError(403, 'noPassword', N_('Ohne Passwort im Netzbetrieb nicht erlaubt: Dateien auf dem Rechner ändern. Bitte OPENKNX_PASSWORD setzen.'));
      if (!access && crossSite(req)) throw new ManagedError(403, 'forbiddenOrigin', N_('Anfrage von einer fremden Seite abgelehnt'));
      return handle(op, req, res);
    };
    run1().catch((e) => fail(res, fsError(e)));
    return true;
  }

  return { route, resolve, readFile, writer, roots, restricted };
}

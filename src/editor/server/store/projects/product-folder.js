import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import { isAppEntry } from '../../../../shared/core/knxprod.js';
import { resolveBaggageRef } from '../../../../shared/core/baggage-ref.js';
import { baggagePathsOf, baggageRefIndexOf, collectBaggageRefs } from '../../../../shared/core/knxproj-products.js';
import { normPath } from '../../../../shared/core/zip-path.js';
import { readZipDirectory, readZipEntry } from '../../knxproj/container.js';
import { bufferSource, fileSource } from '../../knxproj/zip-stream.js';
import { createRefScan } from '../../knxproj/products.js';
import { N_ } from '../../../../shared/core/i18n.js';
import { unreadableError } from '../read-safe.js';
import { readBytes } from './io.js';
import { FOLDER, MASTER_NAME, LIST_NAMES, MAKER_FILE, isLegacy, isListFile, diskName, rawParts } from '../../../../shared/server/product-places.js';

export { FOLDER, MASTER_NAME, isListFile, diskName };
const masterFile = (dir) => path.join(dir, FOLDER, ...rawParts(dir, `outer/${MASTER_NAME}`));
export const SMALL_MAX = 64 * 1024;
const RECORDS_MAX = 8192;
const SCAN_CHUNK = 256 * 1024;
const REFS_MAX = 2048;
export function baggageRefsInBytes(buf) {
  const { refs, add } = createRefScan();
  for (let o = 0; o < buf.length; o += SCAN_CHUNK) add(buf.subarray(o, Math.min(o + SCAN_CHUNK, buf.length)));
  return refs;
}
export function baggageRefsIn(text) {
  const refs = new Set();
  collectBaggageRefs(text, refs, (t) => Buffer.from(t, 'latin1').toString('utf8'));
  return refs;
}
export function baggageFilesOf(maker, refs, list) {
  const paths = baggagePathsOf(maker, list);
  const index = baggageRefIndexOf(list);
  return [...new Set([...refs].map((ref) => paths.get(resolveBaggageRef(ref, maker, (id) => paths.has(id), index))).filter(Boolean))];
}
const sha1 = (x) => crypto.createHash('sha1').update(x).digest('hex');
const sha256 = (x) => crypto.createHash('sha256').update(x).digest('hex');
export const signedName = (maker) => `${maker}.signature.json`;
export const signedList = (sig, files) => Buffer.from(JSON.stringify({ signature: sha256(sig), files }));
const ioCode = (e) => /^E[A-Z0-9]+$/.test(e?.code ?? '');

export const productsUnreadable = (detail) => unreadableError('productsUnreadable', N_('Die Produktdaten des Projekts sind gerade nicht lesbar ({detail}) – es wurde nichts geändert. Bitte später erneut versuchen.'), { detail });
export function statIf(file) {
  try { return fs.statSync(file, { throwIfNoEntry: false }) ?? null; } catch (e) { if (e?.code === 'ENOENT' || e?.code === 'ENOTDIR') return null; throw e; }
}
const orBusy = (fn) => { try { return fn(); } catch (e) { throw productsUnreadable(e?.code ?? String(e?.message ?? e)); } };
const statOf = (file) => { try { return statIf(file); } catch (e) { throw productsUnreadable(e?.code ?? String(e?.message ?? e)); } };

const SETTLED_MS = 100;
export function folderTimes(dirs) {
  const out = [];
  for (const d of dirs) {
    try {
      const st = fs.statSync(d);
      if (!(Date.now() - Math.max(st.mtimeMs, st.ctimeMs) > SETTLED_MS)) return null;
      out.push(`${st.mtimeMs}/${st.ctimeMs}`);
    } catch { return null; }
  }
  return out.join('|');
}

export function createProductFolders(writes, { unit = null } = {}) {
  const formats = new Map();
  const stands = new Map();
  const records = new Map();
  const fileAt = (dir, rel) => writes.locate(dir, rel);
  const fileOf = (dir, name) => { if (name === MASTER_NAME) return masterFile(dir); const rel = diskName(name); return rel && fileAt(dir, rel); };
  function isFolder(dir) {
    writes.ready(dir);
    const epoch = writes.epoch(dir);
    const hit = epoch === null ? null : formats.get(dir);
    if (hit?.epoch === epoch) return hit.folder;
    const folder = !isLegacy(dir);
    formats.delete(dir);
    if (epoch !== null) formats.set(dir, { epoch, folder });
    while (formats.size > 256) formats.delete(formats.keys().next().value);
    return folder;
  }
  function legacy(dir) {
    const fr = unit?.(dir);
    if (!fr) return isLegacy(dir);
    return (fr.legacy ??= isLegacy(dir));
  }
  function again(dir) { writes.recheck(dir); return isFolder(dir); }

  function record(file, name, st, keep) {
    const state = `${st.size}/${st.mtimeMs}/${st.ctimeMs}`;
    let r = records.get(file);
    if (r?.state !== state || r.retry) {
      r = { state, entry: null, retry: false };
      let src = null;
      try {
        src = fileSource(file);
        const all = keep && src.size <= SMALL_MAX && src.size === st.size && src.mtimeMs === st.mtimeMs ? src.read(0, src.size) : null;
        const list = readZipDirectory(all ? bufferSource(all) : src).filter((e) => !e.dir);
        if (list.length === 1 && normPath(list[0].name) === name) r.entry = { ...list[0], path: normPath(list[0].name), file, fileSize: st.size, mtimeMs: st.mtimeMs };
        if (all && r.entry) keep(r.entry, all);
      } catch (e) { r.retry = ioCode(e); } finally { src?.close(); }
    }
    records.delete(file);
    records.set(file, r);
    while (records.size > RECORDS_MAX) records.delete(records.keys().next().value);
    return r;
  }

  const inside = new Map();
  function nameIn(file) {
    const st = statOf(file);
    if (!st) return null;
    const state = `${st.size}/${st.mtimeMs}/${st.ctimeMs}`;
    if (inside.get(file)?.state !== state) {
      let name = null;
      try { const src = fileSource(file); try { const l = readZipDirectory(src).filter((e) => !e.dir); if (l.length === 1) name = normPath(l[0].name); } finally { src.close(); } } catch (e) { if (ioCode(e)) throw productsUnreadable(e.code); }
      inside.delete(file);
      inside.set(file, { state, name });
      while (inside.size > REFS_MAX) inside.delete(inside.keys().next().value);
    }
    return inside.get(file).name;
  }

  function projectMaster(file, st, box) {
    const state = `${st.size}/${st.mtimeMs}/${st.ctimeMs}`;
    let r = records.get(file);
    if (r?.state !== state || r.retry) {
      r = { state, sums: null, retry: false };
      try { const data = readBytes(box, file); r.sums = { crc: zlib.crc32(data) >>> 0, size: data.length, compressedSize: data.length }; } catch (e) { r.retry = ioCode(e); }
    }
    records.delete(file);
    records.set(file, r);
    return { entry: r.sums && { name: MASTER_NAME, path: MASTER_NAME, file, method: 0, ...r.sums, data: () => readBytes(box, file) } };
  }

  const named = new Map();
  function refsOf(e, read = bytesOf) {
    const key = `${e.path}|${e.crc >>> 0}|${e.size}`;
    const refs = named.get(key) ?? baggageRefsInBytes(read(e));
    named.delete(key);
    named.set(key, refs);
    while (named.size > REFS_MAX) named.delete(named.keys().next().value);
    return refs;
  }
  function bytesOf(e) { const src = fileSource(e.file); try { return readZipEntry(src, e); } finally { src.close(); } }

  const makersOf = (item, names) => [...new Set([...names.map((n) => n.slice(0, 6)), item.manufacturerId, ...(Array.isArray(item.makers) ? item.makers : [])].filter((m) => /^M-[0-9A-Fa-f]{4}$/.test(m ?? '')))];

  function placeKey(dir) {
    const root = path.join(dir, FOLDER);
    const state = (st) => (st ? `${st.size}/${st.mtimeMs}/${st.ctimeMs}` : '-');
    const plan = orBusy(() => writes.planStamp(dir));
    const places = [plan, state(statOf(path.join(root, MASTER_NAME))), ...[...writes.waiting(dir)].map(([rel, from]) => `${rel}<${from}`)];
    const fresh = [];
    let makers = [];
    try { makers = fs.readdirSync(root, { withFileTypes: true }).filter((e) => e.isDirectory() && /^M-[0-9A-Fa-f]{4}$/.test(e.name)).map((e) => e.name); } catch (e) { if (e?.code !== 'ENOENT') throw productsUnreadable(e?.code ?? String(e)); }
    for (const m of makers) {
      const folder = path.join(root, m);
      const st = statOf(folder);
      places.push(`${m}:${st?.mtimeMs}/${st?.ctimeMs}`);
      if (st && !(Date.now() - Math.max(st.mtimeMs, st.ctimeMs) > SETTLED_MS)) {
        let names = [];
        try { names = fs.readdirSync(folder); } catch (e) { throw productsUnreadable(e?.code ?? String(e)); }
        for (const n of names) fresh.push(`${n}:${state(statOf(path.join(folder, n)))}`);
      }
    }
    return { fresh: fresh.length > 0, places: places.join('|'), key: [...places, ...fresh].join('|') };
  }
  function stand(dir) {
    const fr = unit?.(dir);
    if (fr?.place) return fr.place;
    let r;
    for (let i = 0; ; i++) {
      writes.ready(dir);
      r = placeKey(dir);
      if (!writes.indexSeen(dir, r.places) || i === 3) break;
    }
    const hit = stands.get(dir);
    const cross = !r.fresh && !writes.pending(dir);
    const same = cross && hit?.cross && hit.places === r.places;
    const now = { key: r.key, places: r.places, fresh: r.fresh, cross, bags: same ? hit.bags : new Map(), stats: same && fr ? hit.stats : new Map(), files: same && fr ? hit.files : new Map(), masterFile: undefined };
    stands.delete(dir);
    stands.set(dir, now);
    while (stands.size > 256) stands.delete(stands.keys().next().value);
    if (fr) fr.place = now;
    return now;
  }
  function statAt(at, file) {
    if (!at.stats.has(file)) at.stats.set(file, statOf(file));
    return at.stats.get(file);
  }
  function bagSums(at, item, make) {
    if (!at.cross) return make();
    const hit = at.bags.get(item.id);
    if (hit?.item === item) return hit.value;
    const value = make();
    at.bags.set(item.id, { item, value });
    return value;
  }
  const shapes = new WeakMap();
  function shapeOf(item) {
    let x = shapes.get(item);
    if (!x) {
      const files = item.files.filter((n) => diskName(n) && MAKER_FILE.test(n) && !isListFile(n));
      const apps = files.filter((n) => isAppEntry(n) && n.split('/').length === 2);
      const makers = makersOf(item, files);
      x = { apps, bags: files.filter((n) => !apps.includes(n)), makers, main: [MASTER_NAME, ...makers.flatMap((m) => LIST_NAMES.map((n) => `${m}/${n}`)), ...apps] };
      shapes.set(item, x);
    }
    return x;
  }
  function open(dir, item, box = () => ({ dir, cipher: null }), keep = null) {
    if (!item) return null;
    const { apps, bags, makers, main } = shapeOf(item);
    const seen = new Map();
    const at = stand(dir);
    const look = (name) => {
      if (name === MASTER_NAME) seen.set(name, lookProjectMaster());
      else if (!seen.has(name)) {
        const file = at.files.has(name) ? at.files.get(name) : at.files.set(name, fileOf(dir, name)).get(name);
        const st = file ? statAt(at, file) : null;
        seen.set(name, st?.isFile() ? { file, st, name } : null);
      }
      return seen.get(name);
    };
    const lookProjectMaster = () => {
      const file = (at.masterFile ??= masterFile(dir));
      const st = statAt(at, file);
      const own = st?.isFile() ? box() : null;
      return own && { file, st, name: MASTER_NAME, own };
    };
    const entryOf = (name) => { const x = look(name); const r = x && (x.own ? projectMaster(x.file, x.st, x.own) : record(x.file, name, x.st, keep)); return r && r.entry; };
    if (!makers.length || !makers.every((m) => item.noHardware || look(`${m}/Hardware.xml`)) || (item.apps?.length && !apps.some(look))) return null;
    const names = () => [...main, ...bags].filter(look);
    const sumOf = (list) => {
      const there = list.filter(look).map((n) => ({ n, st: look(n).st }));
      const sum = (fn) => sha1(there.map(({ n, st }) => `${n}:${fn(st)}`).join('|'));
      return { stamp: sum((st) => `${st.size}/${st.mtimeMs}`), state: sum((st) => `${st.size}/${st.mtimeMs}/${st.ctimeMs}`), size: there.reduce((n, x) => n + x.st.size, 0) };
    };
    let sums = null;
    const sum = () => (sums ??= [sumOf(main), bagSums(at, item, () => sumOf(bags))]);
    const both = (key) => sha1(sum().map((x) => x[key]).join('|')).slice(0, 20);
    let stamp = null;
    let state = null;
    return {
      names,
      gone: () => !apps.every(look),
      get stamp() { return (stamp ??= both('stamp')); },
      get state() { return (state ??= both('state')); },
      get size() { return sum().reduce((n, x) => n + x.size, 0); },
      makers,
      owns: new Map(),
      assets: new Map(),
      pick(test) { const list = main.filter((n) => test(n) && look(n)).map(entryOf); return list.includes(null) ? null : list; },
      find: (p) => entryOf(p) ?? entryOf(names().find((n) => n.toLowerCase() === p.toLowerCase()) ?? '') ?? null,
      entry: entryOf,
      has: (p) => !!look(p),
    };
  }

  function placeTimes(dir) {
    try { const at = stand(dir); return at.fresh || writes.pending(dir) ? null : at.places; } catch { return null; }
  }
  function signature(dir, maker) {
    const file = fileAt(dir, `${maker}.signature`);
    if (!file || !statOf(file)) return null;
    try { return fs.readFileSync(file); } catch (e) { throw productsUnreadable(e?.code ?? String(e?.message ?? e)); }
  }
  function signedFiles(dir, maker, sig) {
    const file = fileAt(dir, signedName(maker));
    if (!file || !statOf(file)) return null;
    let text;
    try { text = fs.readFileSync(file, 'utf8'); } catch (e) { throw productsUnreadable(e?.code ?? String(e?.message ?? e)); }
    try {
      const { signature: of, files } = JSON.parse(text);
      return of === sha256(sig) && Array.isArray(files) && files.length ? files : null;
    } catch { return null; }
  }
  return { isFolder, legacy, again, stand, open, fileOf, placeTimes, signature, signedFiles, refsOf, nameIn };
}

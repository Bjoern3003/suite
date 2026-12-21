import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import AdmZip from '../../../../shared/core/adm-zip-namen.js';
import { N_ } from '../../../../shared/core/i18n.js';
import { assetFiles, isAppEntry, readBaggages } from '../../../../shared/core/knxprod.js';
import { isCp437Name } from '../../../../shared/core/knxproj-container.js';
import { hardwareNoPluginAppIds } from '../../../../shared/core/meta.js';
import { normPath } from '../../../../shared/core/zip-path.js';
import { readZipEntry } from '../../knxproj/container.js';
import { bufferSource, entryHead, fileSource, rawEntry, rawRange } from '../../knxproj/zip-stream.js';
import { writeZip } from '../../knxproj/zip-write.js';
import { StoreError } from './base.js';
import { late } from './ctx.js';
import { onCachesRenewed, onDropMemory } from './derive.js';
import { entryXmlSizes } from './model-cache.js';
import { createProductIndex } from './product-index.js';
import { isLegacy, isTrying } from '../../../../shared/server/product-places.js';
import { createProductFolders, folderTimes, MASTER_NAME, productsUnreadable, SMALL_MAX, statIf } from './product-folder.js';
import { createProductWrites, workBusy } from './product-write.js';
import { unitOf } from './unit-scope.js';

export { folderTimes };

const DIRS_MAX = 512;
const HEAD_BYTES = 4096;
const CHUNK = 256 * 1024;
const APP_TAG = '<ApplicationProgram';
const TAG_BYTES = 1 << 16;
const LISTS = /(^|\/)(Hardware|Catalog|Baggages)\.xml$/i;
const BAGGAGE_LIST = /(^|\/)Baggages\.xml$/i;
const MAP = /(^|\/)(Hardware|knx_master)\.xml$/i;
const MASTER = /(^|\/)knx_master\.xml$/i;
export function applicationStart(bytes) {
  for (let at = bytes.indexOf(APP_TAG); at >= 0; at = bytes.indexOf(APP_TAG, at + 1)) if (/\s/.test(String.fromCharCode(bytes[at + APP_TAG.length]))) return bytes.subarray(at, at + TAG_BYTES);
  return null;
}
const sha1 = (x) => crypto.createHash('sha1').update(x).digest('hex');
const baseOf = (name) => name.split('/').pop();

export function zipView(buffer) {
  const zip = new AdmZip(buffer);
  return Object.freeze({
    getEntries: () => zip.getEntries(),
    getEntry: (name) => zip.getEntry(name),
    readAsText: (entry) => zip.readAsText(entry),
    readFile: (entry) => zip.readFile(entry),
  });
}

export function createStampMemo(max = 2048) {
  const map = new Map();
  return {
    has: (key, stamp) => map.get(key)?.stamp === stamp && map.has(key),
    get(key, stamp) {
      const e = map.get(key);
      if (!e || e.stamp !== stamp) return undefined;
      map.delete(key);
      map.set(key, e);
      return e.value;
    },
    set(key, stamp, value) {
      map.delete(key);
      map.set(key, { stamp, value });
      while (map.size > max) map.delete(map.keys().next().value);
      return value;
    },
  };
}

const isListEntry = (p) => LISTS.test(p);
const withSource = (e, fn) => { const src = fileSource(e.file); try { return fn(src); } finally { src.close(); } };
const stampOf = (dir, list) => {
  if (!dir) return null;
  if (!list) return `!${dir.state}`;
  return sha1(list.map((e) => `${baseOf(e.path)}:${(e.crc >>> 0).toString(16)}/${e.size}`).join('|')).slice(0, 20);
};
const stampFor = (test) => { const known = new WeakMap(); return (dir) => { if (dir && !known.has(dir)) known.set(dir, stampOf(dir, dir.pick(test))); return dir ? known.get(dir) : null; }; };

const firstIds = new WeakMap();
function firstAppId(e) {
  if (!firstIds.has(e)) { const id = readFirstAppId(e); if (id === undefined) return null; firstIds.set(e, id); }
  return firstIds.get(e);
}
function readFirstAppId(e) {
  try {
    return withSource(e, (src) => {
      const { start, end } = rawRange(src, e);
      const raw = src.read(start, Math.min(end, start + HEAD_BYTES));
      const head = e.method === 0 ? raw : zlib.inflateRawSync(raw, { finishFlush: zlib.constants.Z_SYNC_FLUSH, maxOutputLength: 4 * 1048576 });
      return /<ApplicationProgram\s(?:[^>]*\s)?Id="([^"]*)"/.exec(head.toString('utf8'))?.[1] ?? null;
    });
  } catch (err) { return /^E[A-Z0-9]+$/.test(err?.code ?? '') ? undefined : null; }
}
const named = (e, appId) => baseOf(e.path).toLowerCase() === `${appId}.xml`.toLowerCase();
function isGone(dir, appId) {
  if (!dir.gone?.()) return false;
  const all = dir.pick(isAppEntry);
  return !!all && !all.some((e) => named(e, appId) || firstAppId(e) === appId);
}
const having = (dir, appId) => (dir && !isGone(dir, appId) ? dir : null);
function entriesOfApp(dir, appId) {
  let own = dir.owns.get(appId);
  if (own === undefined) {
    const all = dir.pick(isAppEntry);
    const hits = (all ?? []).filter((e) => named(e, appId));
    own = hits.length === 1 && (all.length === 1 || firstAppId(hits[0]) === appId) ? hits : all;
    dir.owns.set(appId, own);
  }
  return own;
}

const hashes = new WeakMap();
function hashOf(e) {
  if (!hashes.has(e)) {
    hashes.set(e, withSource(e, (src) => {
      const h = crypto.createHash('sha1').update(`${baseOf(e.path)}\0${e.method}\0`);
      const { start, end } = rawRange(src, e);
      for (let o = start; o < end; o += CHUNK) h.update(src.read(o, Math.min(o + CHUNK, end)));
      return h.digest('hex');
    }));
  }
  return hashes.get(e);
}

function entriesView(list) {
  const entries = list.map((e) => ({ entryName: e.name, isDirectory: false, getData: () => withSource(e, (src) => readZipEntry(src, e)) }));
  return { getEntries: () => entries, getEntry: (n) => entries.find((x) => x.entryName === n) ?? null, readAsText: (x) => x.getData().toString('utf8'), readFile: (x) => x.getData() };
}

const baggageTables = new WeakMap();
function baggagesOf(dir) {
  const list = dir.pick((p) => BAGGAGE_LIST.test(p)) ?? [];
  for (const e of list) if (!baggageTables.has(e)) baggageTables.set(e, structuredClone(readBaggages(entriesView([e]))));
  const all = list.map((e) => baggageTables.get(e));
  return all.length === 1 ? all[0] : { paths: Object.assign({}, ...all.map((t) => t.paths)), refs: new Map(all.flatMap((t) => [...t.refs])) };
}

const facts = {
  appStamp: (dir, appId) => having(dir, appId) && stampOf(dir, entriesOfApp(dir, appId)),
  appsStamp: stampFor(isAppEntry),
  listStamp: stampFor(isListEntry),
  mapStamp: stampFor((p) => MAP.test(p)),
  masterStamp: stampFor((p) => MASTER.test(p)),
  appFiles: (dir) => dir?.pick(isAppEntry)?.map(fileOf) ?? null,
  appFilesOf: (dir, appId) => (having(dir, appId) && entriesOfApp(dir, appId)?.map(fileOf)) ?? null,
  appHash: (dir, file) => hashOf(file.entry),
  appContent(dir, appId) {
    const list = having(dir, appId) && entriesOfApp(dir, appId);
    if (!list?.length) return null;
    return { hash: list.length === 1 ? hashOf(list[0]) : sha1(list.map(hashOf).join('|')), size: list.reduce((n, e) => n + e.size, 0) };
  },
  assetsOf(dir, refs) {
    if (!dir) return null;
    if (!dir.pick((p) => BAGGAGE_LIST.test(p))) return { stamp: `!${dir.state}`, hash: () => null };
    const key = JSON.stringify(refs);
    let a = dir.assets.get(key);
    if (!a) {
      const list = assetFiles(refs, baggagesOf(dir), dir.names()).map((x) => ({ ...x, entry: dir.find(normPath(x.path)) }));
      let hash = null;
      a = {
        stamp: sha1(JSON.stringify(list.map((x) => [x.as, x.path, x.entry ? `${x.entry.crc >>> 0}/${x.entry.size}` : null]))).slice(0, 20),
        hash: () => (hash ??= sha1(JSON.stringify(list.map((x) => [x.as, x.path, x.entry ? hashOf(x.entry) : null])))),
      };
      dir.assets.set(key, a);
    }
    return a;
  },
  xmlSizes: (dir) => entryXmlSizes((dir?.pick(isAppEntry) ?? []).map((e) => ({ name: e.path, size: e.size })), dir?.size ?? 0),
  pluginOnly(dir, appId, memo, key) {
    const list = dir?.pick(isListEntry);
    if (!list) throw new Error('Produktdatei nicht lesbar');
    const stamp = facts.listStamp(dir);
    const ids = memo.get(key, stamp) ?? memo.set(key, stamp, new Set(JSON.parse(JSON.stringify([...hardwareNoPluginAppIds(entriesView(list))]))));
    return ids.has(appId);
  },
};
const fileOf = (e) => ({ name: e.path, key: baseOf(e.path).replace(/\.xml$/i, ''), stamp: `${(e.crc >>> 0).toString(16)}/${e.size}`, size: Math.max(e.compressedSize, Math.round(e.size / 12)), entry: e });

function unconverted(dir) {
  if (isLegacy(dir)) throw new StoreError(409, N_('Die Produktdaten des Projekts müssen zuerst umgestellt werden ({detail}). Bitte das Projekt öffnen oder „Projekt vorbereiten“ ausführen.'), { code: 'productsOld' }, { detail: 'catalog' });
  return null;
}

const missing = (dir, pid) => Object.assign(new Error(`ENOENT: Produktdaten ${pid} fehlen in ${dir}`), { code: 'ENOENT' });

function folderAccess(dir, folders, pid, open) {
  const now = () => open() ?? (() => { throw missing(dir, pid); })();
  const entryNow = (name) => {
    const e = now().entry(name);
    if (!e) throw statIf(folders.fileOf(dir, name)) ? unreadable(folders, dir, name) : missing(dir, `${pid} (${name})`);
    return e;
  };
  const data = (name) => { const e = entryNow(name); return e.data ? e.data() : withSource(e, (src) => readZipEntry(src, e)); };
  const build = () => writeZip(now().names().map((name) => { const e = entryNow(name); return e.data ? { name: e.path, data: e.data() } : { name: e.path, raw: () => withSource(e, (src) => rawEntry(src, e)), ...(isCp437Name(e) && { cp437: true }) }; }));
  const view = () => {
    const at = now();
    let entries = null;
    const entry = (name) => ({ entryName: name, isDirectory: false, getData: () => data(name) });
    const nameOf = (x) => (typeof x === 'string' ? x : x?.entryName);
    return Object.freeze({
      getEntries: () => (entries ??= at.names().map(entry)),
      getEntry: (name) => (at.has(name) ? entry(name) : null),
      readAsText: (x) => data(nameOf(x)).toString('utf8'),
      readFile: (x) => data(nameOf(x)),
    });
  };
  return { build, view };
}

const KEEP_MAX = 16 * 1024 * 1024;
const isGoneError = (e) => e?.code === 'ENOENT' || e?.code === 'ENOTDIR';
const openIf = (file) => { try { return fileSource(file); } catch (e) { if (isGoneError(e)) return null; throw productsUnreadable(e?.code ?? String(e?.message ?? e)); } };
function unreadable(folders, dir, name) {
  openIf(folders.fileOf(dir, name))?.close();
  return Object.assign(new Error(`Produktdatei ${name} nicht lesbar`), { code: 'productDamaged', text: N_('Die Produktdatei „{product}“ ist beschädigt.'), params: { product: name } });
}
export const contentOf = (e) => {
  if (e.data) return e.data();
  const src = openIf(e.file);
  if (!src) throw productsUnreadable('ENOENT');
  try { return readZipEntry(src, e); } finally { src.close(); }
};
const APP_HEAD = 16 * 1024;
const headOf = (e) => {
  const src = openIf(e.file);
  if (!src) throw productsUnreadable('ENOENT');
  try { return entryHead(src, e, APP_HEAD); } finally { src.close(); }
};
function folderParts(dir, folders, open) {
  const kept = new Map();
  let room = KEEP_MAX;
  const keep = (e, bytes) => { if (!kept.has(e) && bytes.length <= room) { room -= bytes.length; kept.set(e, bytes); } };
  const same = (file, e) => {
    const src = file && openIf(file);
    if (!src || (src.size === e.fileSize && src.mtimeMs === e.mtimeMs)) return src || null;
    src.close();
    return null;
  };
  return {
    files(pid) {
      const at = open(pid, keep);
      if (!at) throw missing(dir, pid);
      const list = at.names().map((name) => {
        const e = at.entry(name);
        if (e) return e;
        throw unreadable(folders, dir, name);
      });
      return list;
    },
    source(pid, e) {
      if (kept.has(e)) return bufferSource(kept.get(e));
      const src = same(e.file, e) ?? same(open(pid)?.entry(e.path)?.file, e);
      if (!src || src.size > SMALL_MAX) return src;
      let bytes;
      try { bytes = src.read(0, src.size); } finally { src.close(); }
      keep(e, bytes);
      return bufferSource(bytes);
    },
    makers: (pid) => open(pid)?.makers ?? [],
    signature: (maker) => folders.signature(dir, maker),
    signedFiles: (maker, sig) => folders.signedFiles(dir, maker, sig),
  };
}

function access(dir, folders, entryOf, box) {
  const open = (pid, keep) => folders.open(dir, entryOf(pid), box, keep);
  const find = (pid, folder) => (folder ? open(pid) : unconverted(dir));
  function look(pid) {
    const folder = folders.isFolder(dir);
    const hit = find(pid, folder);
    if (hit) return hit;
    const now = folders.again(dir);
    return now === folder ? null : find(pid, now);
  }
  const of = (pid) => { look(pid); return folders.isFolder(dir) ? folderAccess(dir, folders, pid, () => open(pid)) : null; };
  const must = (pid) => of(pid) ?? (() => { throw missing(dir, pid); })();
  return {
    parts: () => (folders.isFolder(dir) ? folderParts(dir, folders, open) : unconverted(dir)),
    look,
    has: (pid) => !!look(pid),
    view: (pid) => must(pid).view(),
    open: (pid) => bufferSource(must(pid).build()),
    bytes: (pid) => must(pid).build(),
    * appZips(pid, files) { for (const f of files) yield { buffer: fs.readFileSync(f.entry.file), names: [f.name] }; },
    place: () => (folders.isFolder(dir) ? folders.placeTimes(dir) : null),
  };
}

export function productsAt(dir, { entryOf, box = undefined }) {
  const writes = createProductWrites({ readOnly: true });
  const folders = createProductFolders(writes);
  const at = access(dir, folders, entryOf, box);
  const directory = (pid) => at.look(pid);
  return {
    appZips: at.appZips, appFilesOf: (pid, appId) => facts.appFilesOf(directory(pid), appId),
    has: at.has, view: at.view, open: at.open, bytes: at.bytes, place: at.place,
    stamp: (pid) => at.look(pid)?.stamp ?? null,
    state: (pid) => at.look(pid)?.state ?? null,
    appStamp: (pid, appId) => facts.appStamp(directory(pid), appId),
    appsStamp: (pid) => facts.appsStamp(directory(pid)),
    listStamp: (pid) => facts.listStamp(directory(pid)),
    mapStamp: (pid) => facts.mapStamp(directory(pid)),
    masterStamp: (pid) => facts.masterStamp(directory(pid)),
    appContent: (pid, appId) => facts.appContent(directory(pid), appId),
    async list(apps) {
      const index = createProductIndex({ writes, folders, boxFor: () => box, contentOf });
      index.prime(dir, apps);
      await index.warm(dir);
      return index.list(dir);
    },
  };
}

export function createProductStore(ctx) {
  const { dirOf } = late(ctx, 'dirOf');
  const writes = createProductWrites({ token: (ctx.ownerToken ??= crypto.randomUUID()), ...ctx.productWriteOpts });
  const folders = createProductFolders(writes, { unit: (dir) => unitOf(ctx, path.basename(dir)) });
  const sealed = (prj, dir) => { const fr = unitOf(ctx, prj); if (fr && fr.sealed !== undefined) return fr.sealed; const v = !!statIf(path.join(dir, 'vault.json')); if (fr) fr.sealed = v; return v; };
  const boxFor = (prj, dir) => () => { const cipher = ctx.keys?.get(prj)?.cipher ?? null; return cipher || !sealed(prj, dir) ? { dir, cipher } : null; };
  const list = createProductIndex({ writes, folders, boxFor: (dir) => boxFor(path.basename(dir), dir), contentOf });
  const of = (prj) => { const dir = dirOf(prj); return access(dir, folders, (pid) => list.entry(dir, pid), boxFor(prj, dir)); };
  const plugins = createStampMemo(DIRS_MAX);
  const writesRef = new WeakRef(writes);
  const listRef = new WeakRef(list);
  onCachesRenewed((prj) => { listRef.deref()?.forget(dirOf(prj)); });
  onDropMemory((prj) => { try { const dir = dirOf(prj); writesRef.deref()?.forget(dir); listRef.deref()?.forget(dir); } catch { } });

  function look(prj, pid) {
    const sc = unitOf(ctx, prj);
    if (sc?.stamps.has(pid)) return sc.stamps.get(pid);
    const v = of(prj).look(pid);
    sc?.stamps.set(pid, v);
    return v;
  }
  const directory = look;
  const bound = (name) => (prj, pid, ...args) => facts[name](directory(prj, pid), ...args);
  return {
    hasProduct: (prj, pid) => of(prj).has(pid),
    productView: (prj, pid) => of(prj).view(pid),
    openProduct: (prj, pid) => of(prj).open(pid),
    buildKnxprod: (prj, pid) => of(prj).bytes(pid),
    appZips: (prj, pid, files) => of(prj).appZips(pid, files),
    productParts: (prj) => of(prj).parts(),
    appZip(prj, pid, appId) { for (const z of of(prj).appZips(pid, facts.appFilesOf(directory(prj, pid), appId) ?? [])) return z.buffer; return null; },
    productSource(prj, pid) {
      const dir = dirOf(prj);
      const at = of(prj).look(pid);
      if (!at) throw missing(dir, pid);
      const entry = (name) => at.entry(name) ?? (() => { throw unreadable(folders, dir, name); })();
      return { dir: at.names().map((name) => (LISTS.test(name) ? entry(name) : { name })), read: (e) => contentOf(entry(e.name)), refs: (e) => folders.refsOf(entry(e.name), contentOf), close: () => {} };
    },
    folderFiles(prj) {
      const dir = dirOf(prj);
      const box = boxFor(prj, dir);
      const at = folders.open(dir, { id: '', manufacturerId: 'M-0000', noHardware: true, apps: [], files: [] }, box);
      const entry = (name) => { if (!at.has(name)) return null; const e = at.entry(name); if (!e) throw name === MASTER_NAME ? productsUnreadable(MASTER_NAME) : unreadable(folders, dir, name); return e; };
      return {
        has: at.has, entry,
        read(name) { const e = entry(name); return e && contentOf(e); },
        raw(name) { const e = entry(name); const src = openIf(e.file); if (!src) throw productsUnreadable('ENOENT'); try { return rawEntry(src, e); } finally { src.close(); } },
        head(name) { const e = entry(name); return e && headOf(e); },
        refs(name) { const e = entry(name); return e && folders.refsOf(e, contentOf); },
      };
    },
    productsPending: (prj) => writes.pending(dirOf(prj)),
    productSignature(prj, maker) { const dir = dirOf(prj); const bytes = folders.signature(dir, maker); return bytes && { bytes, files: folders.signedFiles(dir, maker, bytes) }; },
    beginProducts: (prj, opts) => writes.begin(dirOf(prj), opts),
    productList: (prj) => list.list(dirOf(prj)),
    warmProducts: (prj, opts) => list.warm(dirOf(prj), opts),
    productListReady: (prj) => list.ready(dirOf(prj)),
    primeProducts: (prj, apps) => list.prime(dirOf(prj), apps),
    noteDerivedFrom: (prj, map) => { if (map.size) list.derived(dirOf(prj), map); },
    productsGuard: (prj, opts) => writes.guard(dirOf(prj), opts),
    productsState: (prj) => writes.state(dirOf(prj)),
    productsProblem: (prj) => writes.problem(dirOf(prj)),
    productsRescue: (prj) => writes.rescue(dirOf(prj)),
    productsRunning: (prj) => writes.running(dirOf(prj)),
    productsXmlReady(prj, opts) {
      if (opts?.look && isTrying(dirOf(prj))) throw workBusy();
      writes.xmlReady(dirOf(prj), opts);
    },
    productsDrop: (prj) => writes.drop(dirOf(prj)),
    productWritesAt: (dir) => ({ fill: () => writes.fill(dir), begin: (opts) => writes.begin(dir, opts), settled: () => writes.settled(dir), forget: () => writes.forget(dir), drop: () => writes.drop(dir), tidy: () => writes.tidy(dir) }),
    productsOld: (prj) => !folders.isFolder(dirOf(prj)),
    productStamp: (prj, pid) => look(prj, pid)?.stamp ?? null,
    placeStamp: (prj) => of(prj).place(),
    productState: (prj, pid) => look(prj, pid)?.state ?? null,
    appStamp: (prj, pid, appId) => (pid && appId ? facts.appStamp(directory(prj, pid), appId) : null),
    ...Object.fromEntries(['appsStamp', 'listStamp', 'mapStamp', 'masterStamp', 'appFiles', 'appFilesOf', 'appHash', 'appContent', 'assetsOf', 'xmlSizes'].map((n) => [n, bound(n)])),
    pluginOnly: (prj, pid, appId) => facts.pluginOnly(directory(prj, pid), appId, plugins, `${prj}/${pid}`),
  };
}

import { N_ } from '../../shared/core/i18n.js';
import { firmwaresOf } from '../../shared/core/openknx-catalog-model.js';
import { ManagedError } from '../store/managed-store.mjs';
import { AssetError, parseDigest } from '../../shared/server/openknx-catalog/asset-cache.mjs';
import { listZip, firmwareFiles, readZipFile, ZipError } from '../../shared/server/openknx-catalog/zip-reader.mjs';
import zlib from 'node:zlib';
import { variantOf, variantLabel, withCatalogIds } from '../catalog/model/variant.mjs';
import { archOf } from '../flash/arch.mjs';
import { crossSite } from './flash.mjs';

const HEAD_BYTES = 0x2100;
function zipHead(zip, entry) {
  try {
    const o = entry.offset;
    if (o + 30 > zip.length || zip.readUInt32LE(o) !== 0x04034b50) return null;
    const start = o + 30 + zip.readUInt16LE(o + 26) + zip.readUInt16LE(o + 28);
    if (entry.method === 0) return zip.subarray(start, start + Math.min(entry.csize, HEAD_BYTES));
    const part = zip.subarray(start, Math.min(start + entry.csize, start + 24 * 1024));
    return zlib.inflateRawSync(part, { finishFlush: zlib.constants.Z_SYNC_FLUSH, maxOutputLength: 8 * 1024 * 1024 }).subarray(0, HEAD_BYTES);
  } catch { return null; }
}
export function firmwareFilesWithArch(zip) {
  const entries = listZip(zip);
  const byName = new Map(entries.map((e) => [e.name, e]));
  return firmwareFiles(entries).map((f) => ({ ...f, arch: f.kind === 'gz' ? archOf(null, variantLabel(f)) : archOf(zipHead(zip, byName.get(f.name)), variantLabel(f)) }));
}

const pause = () => new Promise((resolve) => setImmediate(resolve));

const STATUS = { busy: 409, 'remove-failed': 500, 'bad-url': 400, 'download-failed': 502, timeout: 504, 'too-large': 413, 'sha-mismatch': 409, aborted: 499 };

function* zipEntries(releases) {
  const apps = releases?.data && typeof releases.data === 'object' ? releases.data : {};
  for (const app of Object.values(apps)) for (const e of Array.isArray(app?.releases) ? app.releases : []) if (e && typeof e.url === 'string' && e.url.startsWith('https://')) yield e;
}
const zipName = (url) => { try { return decodeURIComponent(new URL(url).pathname.split('/').pop() ?? ''); } catch { return ''; } };

export function zipAssetsOf(releases) {
  return [...zipEntries(releases)].filter((e) => /\.zip$/i.test(zipName(e.url))).map((e) => ({ url: e.url, digest: parseDigest(e.digest) }));
}

export function findAsset(releases, url) {
  if (typeof url !== 'string' || !url.startsWith('https://')) return null;
  for (const e of zipEntries(releases)) if (e.url === url) return { name: zipName(url), size: null, digest: parseDigest(e.digest), binaries: firmwaresOf(e) };
  return null;
}

export function createCatalogAssets({ source, cache, imports = null, send = () => {}, json, access = null }) {
  const archMemo = new Map();
  const importArchMemo = new Map();
  const archsOf = (buffer) => firmwareFilesWithArch(buffer).map((f) => f.arch ?? null);
  async function cachedArchs(url, digest) {
    if (archMemo.has(url)) return archMemo.get(url);
    await pause();
    const hit = cache?.peek({ url, sha256: digest });
    if (!hit) return null;
    let archs = null;
    try { archs = archsOf(hit.buffer); } catch { archs = null; }
    archMemo.set(url, archs);
    return archs;
  }
  async function importArchs() {
    const out = {};
    for (const e of imports?.list?.() ?? []) {
      if (!e?.hasFirmware || !e.sha256) continue;
      if (!importArchMemo.has(e.sha256)) {
        await pause();
        let archs = null;
        try { archs = archsOf(imports.resolve(e.sha256).buffer); } catch { archs = null; }
        if (archs) importArchMemo.set(e.sha256, archs);
        else continue;
      }
      out[e.sha256] = importArchMemo.get(e.sha256);
    }
    return out;
  }
  const running = new Map();
  const lookup = (url) => {
    const a = findAsset(source?.state().releases, url);
    if (!a) throw new ManagedError(404, 'unknownAsset', N_('Diese Adresse steht nicht im Katalog'));
    return a;
  };

  async function load(url, sha256Param) {
    const a = lookup(url);
    if (sha256Param && a.digest && parseDigest(sha256Param) !== a.digest) throw new ManagedError(409, 'sha-mismatch', N_('Die Prüfsumme passt nicht zum Katalog'));
    if (!cache) throw new ManagedError(503, 'noCache', N_('Der Zwischenspeicher für Assets ist nicht verfügbar'));
    archMemo.delete(url);
    try {
      const r = await cache.load({ url, size: a.size, sha256: a.digest, onProgress: (p) => { running.set(url, { url, phase: p.phase, done: p.done, total: p.total }); send('assetload', { url, ...p }); } });
      running.delete(url);
      send('assetload', { url, phase: 'done', done: r.size, total: r.size });
      return { ...r, name: a.name, binaries: a.binaries };
    } catch (e) {
      running.delete(url);
      send('assetload', { url, phase: 'error', error: e?.code ?? 'internal', ...(e instanceof AssetError ? { text: e.text, params: e.params } : {}) });
      if (e instanceof AssetError) throw new ManagedError(STATUS[e.code] ?? 502, e.code, e.text, e.params);
      throw e;
    }
  }

  const zipError = (e) => { throw e instanceof ZipError ? new ManagedError(422, 'badZip', N_('Das Zip lässt sich nicht lesen ({reason})'), { reason: e.code }) : e; };

  const GROUP = { uf2: ['uf2'], bin: ['bin', 'factory'], factory: ['bin', 'factory'], gz: ['gz'] };

  function fileOfZip(zip, file, binaries = []) {
    try {
      const entry = listZip(zip).find((x) => x.name === file);
      if (!entry || !firmwareFiles([entry]).length) throw new ManagedError(404, 'noFile', N_('Diese Datei steht nicht im Zip'));
      const all = withCatalogIds(firmwareFiles(listZip(zip)), binaries);
      const chosen = all.find((f) => f.name === file);
      const group = all.filter((f) => GROUP[chosen.kind].includes(f.kind));
      const variants = [...new Set(group.map(variantOf))];
      return { buffer: readZipFile(zip, entry), chosen, variant: variantOf(chosen), variants, files: group };
    } catch (e) { return zipError(e); }
  }

  function importOf(id) {
    if (!imports) throw new ManagedError(404, 'unknownImport', N_('Dieser Import ist nicht vorhanden'));
    return imports.resolve(id);
  }

  function peekCached(url, sha256) {
    const a = lookup(url);
    if (!cache) throw new ManagedError(503, 'noCache', N_('Der Zwischenspeicher für Assets ist nicht verfügbar'));
    const pinned = parseDigest(sha256);
    if (pinned && a.digest && pinned !== a.digest) throw new ManagedError(409, 'assetChanged', N_('Der Katalog nennt inzwischen eine andere Prüfsumme – bitte das Paket neu laden'));
    const r = cache.peek({ url, sha256: pinned ?? a.digest });
    if (!r) {
      if (a.digest && cache.status?.({ url, sha256: pinned ?? a.digest }) === 'mismatch') throw new ManagedError(409, 'sha-mismatch', N_('Die Prüfsumme (SHA-256) der Datei stimmt nicht mit dem Katalog überein – bitte das Paket neu laden'));
      throw new ManagedError(409, 'assetNotLoaded', N_('Das Paket ist nicht (mehr) geladen – bitte erneut laden'));
    }
    return { a, r };
  }

  async function catalogFile({ url, sha256, file, import: importId = null }) {
    if (importId) return fileOfZip(importOf(importId).buffer, file);
    const { a, r } = peekCached(url, sha256);
    return fileOfZip(r.buffer, file, a.binaries);
  }

  function route(req, res, url, fail) {
    const p = url.pathname;
    if (p !== '/api/catalog/asset' && p !== '/api/catalog/asset-state' && p !== '/api/catalog/asset-file' && p !== '/api/catalog/asset-states') return false;
    const run = async () => {
      if (req.method === 'DELETE' && p === '/api/catalog/asset') {
        if (!access && crossSite(req)) throw new ManagedError(403, 'forbiddenOrigin', N_('Anfrage von einer fremden Seite abgelehnt'));
        const a = lookup(url.searchParams.get('url') ?? '');
        if (!cache) throw new ManagedError(503, 'noCache', N_('Der Zwischenspeicher für Assets ist nicht verfügbar'));
        try {
          archMemo.delete(url.searchParams.get('url'));
          const removed = await cache.remove({ url: url.searchParams.get('url'), sha256: a.digest });
          if (removed) send('assetload', { url: url.searchParams.get('url'), phase: 'removed', done: 0, total: 0 });
          return json(res, 200, { removed });
        } catch (e) { if (e instanceof AssetError) throw new ManagedError(STATUS[e.code] ?? 500, e.code, e.text, e.params); throw e; }
      }
      if (req.method !== 'GET') throw new ManagedError(405, 'method', N_('Diese Methode ist hier nicht erlaubt'));
      if (!access && crossSite(req)) throw new ManagedError(403, 'forbiddenOrigin', N_('Anfrage von einer fremden Seite abgelehnt'));
      const target = url.searchParams.get('url') ?? '';
      const importId = url.searchParams.get('import');
      if (importId && p === '/api/catalog/asset-state') throw new ManagedError(400, 'badRequest', N_('Für Importe gibt es keinen Ladezustand'));
      if (importId && p === '/api/catalog/asset') {
        const { entry, buffer } = importOf(importId);
        try { return json(res, 200, { url: null, import: entry.id, name: entry.name, sha256: entry.sha256, verified: true, size: buffer.length, cached: true, files: withCatalogIds(firmwareFilesWithArch(buffer), []) }); } catch (e) { return zipError(e); }
      }
      if (p === '/api/catalog/asset-file') {
        const { buffer: data } = await catalogFile({ url: target, sha256: url.searchParams.get('sha256'), file: url.searchParams.get('file') ?? '', import: importId });
        res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': data.length, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
        return res.end(data);
      }
      if (p === '/api/catalog/asset-states') {
        const hits = zipAssetsOf(source?.state().releases).filter((a) => cache?.cached({ url: a.url, sha256: a.digest }));
        const cached = [...new Set(hits.map((a) => a.url))];
        if (url.searchParams.get('archs') !== '1') return json(res, 200, { cached });
        const archs = {};
        for (const a of hits) { const list = await cachedArchs(a.url, a.digest); if (list) archs[a.url] = list; }
        return json(res, 200, { cached, archs, importArchs: await importArchs() });
      }
      if (p === '/api/catalog/asset-state') {
        const a = lookup(target);
        return json(res, 200, { cached: Boolean(cache?.cached({ url: target, sha256: a.digest })) });
      }
      if (url.searchParams.get('cachedOnly') === '1') {
        const { a, r: hit } = peekCached(target, url.searchParams.get('sha256'));
        try { return json(res, 200, { url: target, name: a.name, sha256: hit.sha256, verified: a.digest !== null, size: hit.buffer.length, cached: true, files: withCatalogIds(firmwareFilesWithArch(hit.buffer), a.binaries) }); } catch (e) { return zipError(e); }
      }
      const r = await load(target, url.searchParams.get('sha256'));
      try {
        const files = withCatalogIds(firmwareFilesWithArch(r.buffer), r.binaries);
        return json(res, 200, { url: target, name: r.name, sha256: r.sha256, verified: r.verified, size: r.size, cached: r.cached, files });
      } catch (e) { return zipError(e); }
    };
    run().catch((e) => fail(res, e));
    return true;
  }

  return { route, catalogFile, load, snapshot: () => [...running.values()].map((e) => ({ ...e })), close() {} };
}

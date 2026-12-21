import { readKnxprod, localize, appLang, iconOf, zipEntry, mime, importErrorText, checkProductFileName } from '../../shared/core/knxprod.js';
import {
  metaFields, readMeta, metaStale, ownAppsOnly, rebuiltEntry, findSameVersion, latestStateIndex, movedAt, stateAt, entrySummary, conflictSummary, supersededBy, supersedesFor,
  remapState, replacesInZip,
} from '../../shared/core/meta.js';
import AdmZip from './adm-zip.js';
import { attachmentHeader } from '../../shared/core/download.js';
import { createI18n, uiLangOfHeaders } from '../../shared/core/i18n.js';
import { dptLang } from '../../shared/core/dpt.js';
import { KnxprojError } from '../../shared/core/knxproj-read.js';
import { KnxprojFileError } from '../../shared/core/knxproj-container.js';
import { openProjectSession, SessionError } from './project-session.js';
import { jobKey } from '../../shared/core/calc/inline.js';
import { createBrowserCodec } from './knxproj-codec.js';
import { createImportJobs } from '../../shared/core/import-jobs.js';
import { etsAppFile } from '../../shared/core/etsapp.js';
import { listFunctions, functionView, isElementId, emptyTrades, findTrade } from '../../shared/core/functions.js';
import { forApps } from '../../shared/core/knxproj-products.js';
import { checkKnxprod, translateProductCheck } from '../../shared/core/product-check.js';
import { SHARE_NAME, shareFullName } from '../../shared/core/project-share.js';
import { projectCounts } from '../../shared/core/project-info.js';

export const DB_NAME = 'openknx-viewer';
export const STORES = ['products', 'index', 'state', 'statebak'];
const CACHE_MAX = 4;

export function sha1(u8) {
  const rotl = (x, n) => (x << n) | (x >>> (32 - n));
  const len = u8.length, padded = new Uint8Array(((len + 8) >> 6 << 6) + 64);
  padded.set(u8); padded[len] = 0x80;
  const dv = new DataView(padded.buffer);
  dv.setUint32(padded.length - 8, Math.floor(len / 0x20000000));
  dv.setUint32(padded.length - 4, (len << 3) >>> 0);
  let h0 = 0x67452301, h1 = 0xefcdab89, h2 = 0x98badcfe, h3 = 0x10325476, h4 = 0xc3d2e1f0;
  const w = new Int32Array(80);
  for (let o = 0; o < padded.length; o += 64) {
    for (let i = 0; i < 16; i++) w[i] = dv.getInt32(o + i * 4);
    for (let i = 16; i < 80; i++) w[i] = rotl(w[i - 3] ^ w[i - 8] ^ w[i - 14] ^ w[i - 16], 1);
    let a = h0, b = h1, c = h2, d = h3, e = h4;
    for (let i = 0; i < 80; i++) {
      const [f, k] = i < 20 ? [(b & c) | (~b & d), 0x5a827999] : i < 40 ? [b ^ c ^ d, 0x6ed9eba1] : i < 60 ? [(b & c) | (b & d) | (c & d), 0x8f1bbcdc] : [b ^ c ^ d, 0xca62c1d6];
      const t = (rotl(a, 5) + f + e + k + w[i]) | 0;
      e = d; d = c; c = rotl(b, 30); b = a; a = t;
    }
    h0 = (h0 + a) | 0; h1 = (h1 + b) | 0; h2 = (h2 + c) | 0; h3 = (h3 + d) | 0; h4 = (h4 + e) | 0;
  }
  return new Uint8Array([h0, h1, h2, h3, h4].flatMap((v) => [v >>> 24, (v >>> 16) & 255, (v >>> 8) & 255, v & 255]));
}

const builtAbout = () => ({
  version: typeof OPENKNX_VERSION === 'string' && OPENKNX_VERSION ? OPENKNX_VERSION : null,
  hash: typeof OPENKNX_DEV_HASH === 'string' ? OPENKNX_DEV_HASH : null,
  buildTime: typeof OPENKNX_BUILD_TIME === 'string' ? OPENKNX_BUILD_TIME : null,
});
export function createEngine({ indexedDB = globalThis.indexedDB, crypto = globalThis.crypto, storage = globalThis.navigator?.storage, about = builtAbout() } = {}) {
  let dbPromise;
  function db() {
    if (dbPromise) return dbPromise;
    const p = new Promise((resolve, reject) => {
      const r = indexedDB.open(DB_NAME, 1);
      r.onupgradeneeded = () => { for (const s of STORES) r.result.createObjectStore(s); };
      r.onsuccess = () => {
        const d = r.result;
        watchVersion(d);
        resolve(d);
      };
      r.onerror = () => reject(r.error);
    });
    dbPromise = p;
    p.catch(() => { if (dbPromise === p) dbPromise = undefined; });
    return p;
  }
  function watchVersion(d) {
    d.onversionchange = () => { d.close(); dbPromise = undefined; };
  }
  const dropDb = (name) => new Promise((resolve, reject) => {
    const r = indexedDB.deleteDatabase(name);
    r.onsuccess = resolve;
    r.onerror = () => reject(r.error);
    r.onblocked = resolve;
  });
  async function tx(store, mode, fn) {
    const d = await db();
    return new Promise((resolve, reject) => {
      const t = d.transaction(store, mode);
      const req = fn(t.objectStore(store));
      t.oncomplete = () => resolve(req?.result);
      t.onerror = (ev) => reject(ev?.target?.error ?? t.error ?? new Error('IndexedDB-Anfrage fehlgeschlagen'));
      t.onabort = () => reject(t.error ?? new Error('IndexedDB-Transaktion abgebrochen'));
    });
  }
  const get = (store, key) => tx(store, 'readonly', (s) => s.get(key));
  const put = (store, key, value) => tx(store, 'readwrite', (s) => s.put(value, key));
  const del = (store, key) => tx(store, 'readwrite', (s) => s.delete(key));
  const keys = (store) => tx(store, 'readonly', (s) => s.getAllKeys());
  async function updateState(key, decide) {
    const d = await db();
    return new Promise((resolve, reject) => {
      const t = d.transaction(['state', 'statebak'], 'readwrite');
      let result;
      const rq = t.objectStore('state').get(key);
      rq.onsuccess = () => {
        try {
          result = decide(rq.result);
          if (result.stale) return;
          if (result.old) t.objectStore('statebak').put(result.old, key);
          t.objectStore('state').put(result.data, key);
        } catch (e) { reject(e); try { t.abort(); } catch { } }
      };
      t.oncomplete = () => resolve(result);
      t.onerror = (ev) => reject(ev?.target?.error ?? t.error ?? new Error('IndexedDB-Anfrage fehlgeschlagen'));
      t.onabort = () => reject(t.error ?? new Error('IndexedDB-Transaktion abgebrochen'));
    });
  }

  async function multiTx(stores, body) {
    const d = await db();
    return new Promise((resolve, reject) => {
      const t = d.transaction(stores, 'readwrite');
      let result;
      const fail = (e) => { reject(e); try { t.abort(); } catch { } };
      t.oncomplete = () => resolve(result);
      t.onerror = (ev) => reject(ev?.target?.error ?? t.error ?? new Error('IndexedDB-Anfrage fehlgeschlagen'));
      t.onabort = () => reject(t.error ?? new Error('IndexedDB-Transaktion abgebrochen'));
      try { body(t, (v) => { result = v; }, fail); } catch (e) { fail(e); }
    });
  }
  const commitIndex = (mutate, writes = []) => multiTx(['index', 'state', 'statebak'], (t, setResult, fail) => {
    const rq = t.objectStore('index').get('catalog');
    rq.onsuccess = () => {
      try {
        for (const w of writes) t.objectStore(w.store).put(w.value, w.key);
        const next = mutate(rq.result ?? []);
        t.objectStore('index').put(next, 'catalog');
        setResult(next);
      } catch (e) { fail(e); }
    };
  });

  const cache = new Map();
  const sessions = new Map();

  async function wipeAll() {
    wipeGen++;
    rebuildRun = null;
    sessions.clear();
    openJobs.cancelAll();
    if (dbPromise) { try { (await dbPromise).close(); } catch { } }
    dbPromise = undefined;
    cache.clear();
    await dropDb(DB_NAME);
  }

  const remember = (id, parsed) => { cache.delete(id); cache.set(id, parsed); while (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value); };

  let chain = Promise.resolve();
  function locked(fn) {
    const locks = globalThis.navigator?.locks;
    const run = chain.then(() => (locks?.request ? locks.request('openknx-viewer-index', fn) : fn()));
    chain = run.catch(() => {});
    return run;
  }

  const readIndex = async () => (await get('index', 'catalog')) ?? [];
  const loadIndex = () => { rebuildStale(); return readIndex(); };

  const rebuild = { rebuilding: false, done: 0, total: 0, failed: 0 };
  let rebuildRun = null;
  let rebuildPlanned = null;
  let wipeGen = 0;
  function rebuildStale() {
    if (!rebuildRun) {
      let planned;
      rebuildPlanned = new Promise((resolve) => { planned = resolve; });
      rebuildRun = runRebuild(planned).catch(() => ({ ...rebuild, written: false })).finally(() => planned());
    }
    return rebuildRun;
  }
  async function runRebuild(planned = () => {}) {
    const gen = wipeGen;
    const stale = (await readIndex()).filter(metaStale).map((e) => e.id);
    Object.assign(rebuild, { rebuilding: stale.length > 0, done: 0, total: stale.length, failed: 0 });
    planned();
    const fresh = new Map();
    try {
      for (const id of stale) {
        await new Promise((resolve) => { setTimeout(resolve, 0); });
        if (gen !== wipeGen) break;
        try {
          const cur = (await readIndex()).find((e) => e.id === id);
          if (cur && metaStale(cur)) {
            const buf = await get('products', id);
            if (!buf) throw new Error('Produktdatei fehlt');
            const u8 = new Uint8Array(buf);
            const all = metaFields(readMeta(new AdmZip(u8)), readKnxprod(u8, { assets: false }));
            fresh.set(id, ownAppsOnly(cur) ? forApps(all) : all);
          }
        } catch { rebuild.failed++; }
        rebuild.done++;
      }
      if (!fresh.size || gen !== wipeGen) return { ...rebuild, written: false };
      await commitIndex((idx) => {
        if (gen !== wipeGen) throw new Error('Daten gelöscht');
        return idx.map((e) => (fresh.has(e.id) && metaStale(e) ? rebuiltEntry(e, fresh.get(e.id)) : e));
      });
      return { ...rebuild, written: true };
    } finally { rebuild.rebuilding = false; }
  }
  async function settleStates(targetPid, toApp, from, writes) {
    const read = async (store, k) => { const w = writes.findLast((x) => x.store === store && x.key === k); return w ? w.value : get(store, k); };
    const parts = [{ pid: targetPid, app: toApp }, ...from];
    const keys = parts.map((x) => stateKey(x.pid, x.app));
    if (!keys[0]) return;
    const states = [];
    for (const k of keys) states.push(k ? await read('state', k) : null);
    const win = latestStateIndex(states);
    if (win <= 0) return;
    const winner = parts[win];
    const own = states[0];
    if (own && !winner.dropped) return;
    const at = movedAt(states);
    const moved = remapState(states[win], winner.app, toApp);
    if (own) writes.push({ store: 'statebak', key: keys[0], value: own });
    writes.push({ store: 'state', key: keys[0], value: { ...moved, savedAt: at, changedAt: at } });
    if (own && keys[win]) writes.push({ store: 'state', key: keys[win], value: { ...remapState(own, toApp, winner.app), savedAt: stateAt(own), changedAt: stateAt(own) } });
  }

  async function sha1Id(u8) {
    const h = crypto?.subtle ? new Uint8Array(await crypto.subtle.digest('SHA-1', u8)) : sha1(u8);
    return [...h].map((b) => b.toString(16).padStart(2, '0')).join('').slice(0, 16);
  }

  async function addProduct(u8, fileName, opts = {}) {
    const id = await sha1Id(u8);
    return locked(() => addProductLocked(u8, id, fileName, opts));
  }
  async function addProductLocked(u8, id, fileName, { overwrite = false, onlyOwnApps = false } = {}) {
    const index = await readIndex();
    const existing = index.find((p) => p.id === id);
    if (existing) {
      if (!overwrite) return { entry: existing, isNew: false, conflict: { identical: true, entries: [entrySummary(existing)] } };
      existing.file = fileName;
      existing.added = new Date().toISOString();
      const { file, added } = existing;
      await commitIndex((idx) => idx.map((p) => (p.id === id ? { ...p, file, added } : p)));
      return { entry: existing, isNew: false, replaced: [] };
    }
    const newer = !overwrite && supersededBy(index, id);
    if (newer) return { entry: newer, isNew: false, superseded: { entries: [entrySummary(newer)] } };
    const check = checkKnxprod(u8, { codec });
    const apps = readKnxprod(u8);
    const zip = new AdmZip(u8);
    const all = metaFields(readMeta(zip), apps);
    const fields = onlyOwnApps ? forApps(all) : all;
    const same = findSameVersion(index, fields, id);
    if (same.length && !overwrite) return { entry: null, isNew: false, conflict: { identical: false, entries: same.map(conflictSummary) } };

    const entry = { id, file: fileName, size: u8.length, added: new Date().toISOString(), ...fields };
    await put('products', id, u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength));
    const replaced = [];
    const dropped = [];
    const moves = new Map();
    for (const { entry: old, pairs, covered } of same) {
      for (const [fromApp, toApp] of pairs) {
        if (!moves.has(toApp)) moves.set(toApp, []);
        moves.get(toApp).push({ pid: old.id, app: fromApp, dropped: !!covered });
      }
      if (!covered) continue;
      replaced.push({ from: old.id, to: id, apps: pairs });
      dropped.push(old);
    }
    const writes = [];
    for (const [toApp, from] of moves) await settleStates(id, toApp, from, writes);
    const supersedes = supersedesFor(dropped, id);
    if (supersedes) entry.supersedes = supersedes;
    const droppedIds = new Set(dropped.map((o) => o.id));
    try { await commitIndex((idx) => [...idx.filter((p) => p.id !== id && !droppedIds.has(p.id)), entry], writes); } catch (e) {
      try { await del('products', id); } catch { }
      throw e;
    }
    for (const old of dropped) { await del('products', old.id); cache.delete(old.id); }
    remember(id, { apps, zip, buf: u8 });
    return { entry, isNew: true, replaced, check };
  }

  async function getProduct(id) {
    if (cache.has(id)) { const p = cache.get(id); remember(id, p); return p; }
    const buf = await get('products', id);
    if (!buf) return null;
    const u8 = new Uint8Array(buf);
    const parsed = { apps: readKnxprod(u8), zip: new AdmZip(u8), buf: u8 };
    remember(id, parsed);
    return parsed;
  }

  const codec = createBrowserCodec({ crypto });
  function etsAppIconAnswer(e, bytes) {
    const data = e?.icon && bytes ? etsAppFile(bytes, e.icon.path, { codec }) : null;
    return data ? new Response(data, { headers: { 'Content-Type': e.icon.type, 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'max-age=86400' } }) : null;
  }
  const isQuota = (e) => e?.name === 'QuotaExceededError';
  const quotaResult = (t, file) => ({ ok: false, file, error: t('Der Speicher des Browsers ist voll – nichts wurde gespeichert.'), code: 'quota' });
  const resultsStatus = (results, okAlso = () => false) => (results.some((x) => x.ok || okAlso(x)) ? 200 : results.some((x) => x.code === 'quota') ? 507 : 422);
  const stateKey = (pid, appId) => (/^[0-9a-f]{8,64}$/.test(pid) && /^[A-Za-z0-9_.-]{1,200}$/.test(appId) ? `${pid}__${appId}` : null);

  const json = (obj, status = 200) => new Response(JSON.stringify(obj), { status, headers: { 'Content-Type': 'application/json; charset=utf-8' } });
  const status = (code) => new Response(null, { status: code });
  const file = (data, type) => new Response(data, { headers: { 'Content-Type': type, 'Cache-Control': 'max-age=86400' } });

  async function findApp(pid, appId) {
    const p = await getProduct(pid);
    const a = p?.apps.find((x) => x.id === appId);
    return a ? { p, a } : null;
  }

  const newId = () => {
    const b = crypto?.getRandomValues ? crypto.getRandomValues(new Uint8Array(8)) : Uint8Array.from({ length: 8 }, () => Math.floor(Math.random() * 256));
    return btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  };
  const projectSummary = (p, s) => ({ id: p.id, name: p.name, description: p.description, created: p.created, modified: p.modified, devices: p.devices.length, counts: projectCounts(p), ...(p.etsSchema && { etsSchema: p.etsSchema }), ...(p.charset && { charset: p.charset }),
    ...Object.fromEntries(['projectStart', 'projectNumber', 'contractNumber', 'projectType', 'status'].filter((k) => p[k] !== undefined && p[k] !== '').map((k) => [k, p[k]])),
    ...(p.tags?.length && { tags: p.tags }), ...(p.namespace && { namespace: p.namespace }),
    ...(s?.coverTag() && { cover: true, coverTag: s.coverTag() }) });
  const reportOut = (report, t) => {
    const tr = (list) => list.map(({ code, text, params }) => ({ code, message: t(text, params ?? undefined), ...(params && { params }) }));
    return { counts: report.counts, warnings: tr(report.warnings), notMapped: tr(report.notMapped), ...(report.infos?.length && { infos: tr(report.infos) }), ...(report.productData && { productData: tr(report.productData) }) };
  };
  const openError = (e, t) => {
    if (e instanceof KnxprojFileError) {
      const msg = t(e.text, e.params ?? undefined);
      if (e.code === 'cancelled') return { status: 409, error: msg, code: e.code };
      if (e.code === 'tooLarge') return { status: 413, error: msg, code: e.code };
      return { status: 400, error: e.code === 'notZip' || e.code === 'noProject' ? t('Keine ETS-Projektdatei (.knxproj): {detail}', { detail: msg }) : msg, code: e.code };
    }
    if (e instanceof KnxprojError) return { status: 400, error: t(e.text, e.params ?? undefined), code: 'format' };
    return null;
  };
  const openInput = async (req) => {
    let form;
    try { form = await req.formData(); } catch { form = null; }
    const file = form?.get('file');
    if (!file || typeof file === 'string') return null;
    return { bytes: new Uint8Array(await file.arrayBuffer()), password: form.get('password') || undefined, fileName: file.name || 'projekt.knxproj' };
  };
  const openSession = (input, extra) => openProjectSession(input.bytes, { password: input.password, fileName: input.fileName, codec: createBrowserCodec({ crypto }), newId, ...extra });
  const openJobs = createImportJobs({ newId });

  const jobOut = (job, t) => {
    const v = openJobs.view(job);
    if (job.state === 'done') return { ...v, project: job.result.project, report: reportOut(job.result.report, t) };
    if (job.state === 'error' || job.state === 'cancelled') {
      const e = openError(job.error, t);
      return { ...v, ...(e ?? { status: 500, error: String(job.error?.message ?? job.error) }) };
    }
    return v;
  };
  const shareJobs = createImportJobs({ newId });
  async function shareJobRoute(req, session, rest, m, t) {
    const x = /^share\/jobs(?:\/([^/]+?)(\/file)?)?$/.exec(rest);
    if (!x[1]) {
      if (m !== 'POST') return status(405);
      let body;
      try { body = await req.json(); } catch { return json({ error: t('Ungültiges JSON.') }, 400); }
      const devices = Array.isArray(body?.devices) ? body.devices.filter((d) => typeof d === 'string') : [];
      if (!devices.length) return json({ error: t('Keine Geräte zum Teilen gewählt.'), code: 'noDevices' }, 400);
      const name = shareFullName(body?.name, t(SHARE_NAME));
      const anonymize = { names: body?.omitNames === true, renumber: body?.renumber === true };
      const job = shareJobs.start(async ({ progress, signal }) => {
        progress({ step: 'read' });
        await Promise.resolve();
        if (signal.aborted) throw Object.assign(new Error('cancelled'), { status: 409, code: 'cancelled' });
        progress({ step: 'project' });
        let out;
        try { out = session.share(devices, { name, anonymize }); } catch (e) { console.error('Teilen', e); throw e; }
        if (!out) throw Object.assign(new Error('noDevices'), { status: 400, code: 'noDevices' });
        progress({ step: 'pack' });
        return { bytes: out.bytes, fileName: out.fileName, size: out.bytes.length,
          report: { ...out.report.counts, warnings: out.report.warnings.slice(0, 30).map((w) => t(w.text, w.params ?? undefined)) } };
      });
      job.prj = session.project.id;
      return json(shareJobs.view(job), 202);
    }
    const job = shareJobs.get(decodeURIComponent(x[1]));
    if (!job || job.prj !== session.project.id) return json({ error: t('Auftrag nicht gefunden – möglicherweise wurde der Server neu gestartet.'), code: 'jobNotFound' }, 404);
    if (x[2]) {
      if (m !== 'GET') return status(405);
      if (job.state !== 'done') return json({ error: t('Die Datei ist noch nicht fertig.'), code: 'notReady' }, 409);
      const { bytes, fileName } = job.result;
      if (!bytes) return json({ error: t('Die Datei wurde schon abgeholt.'), code: 'fileGone' }, 404);
      job.result.bytes = null;
      return new Response(bytes, { headers: { 'Content-Type': 'application/octet-stream', 'Content-Disposition': attachmentHeader(fileName), 'Cache-Control': 'no-store' } });
    }
    const out = () => {
      const v = shareJobs.view(job);
      if (job.state === 'done') return { ...v, fileName: job.result.fileName, size: job.result.size, report: job.result.report };
      if (job.state === 'error' || job.state === 'cancelled') {
        const e = job.error;
        if (e?.code === 'cancelled') return { ...v, status: e.status ?? 409, error: t('Export abgebrochen – es wurde nichts erzeugt.'), code: e.code };
        if (e?.code === 'noDevices') return { ...v, status: e.status ?? 400, error: t('Keine Geräte zum Teilen gewählt.'), code: e.code };
        return { ...v, status: 500, error: t('Die Datei konnte nicht erzeugt werden.'), code: 'internal' };
      }
      return v;
    };
    if (m === 'GET') return json(out());
    if (m === 'DELETE') {
      shareJobs.cancel(job.id);
      if (job.state !== 'running' && job.result) job.result.bytes = null;
      return json(out(), job.state === 'running' ? 202 : 200);
    }
    return status(405);
  }
  async function jobRoute(req, path, m, t) {
    if (path === 'projects/import/jobs') {
      if (m !== 'POST') return status(405);
      const input = await openInput(req);
      if (!input) return json({ error: t('Keine Datei empfangen.') }, 400);
      const job = openJobs.start(async ({ progress, signal }) => {
        const next = await openSession(input, { t, progress, signal });
        sessions.set(next.project.id, next);
        return { project: next.project, report: next.report };
      });
      return json(openJobs.view(job), 202);
    }
    const job = openJobs.get(decodeURIComponent(path.slice('projects/import/jobs/'.length)));
    if (!job) return json({ error: t('Import nicht gefunden – möglicherweise wurde der Server neu gestartet.'), code: 'jobNotFound' }, 404);
    if (m === 'GET') return json(jobOut(job, t));
    if (m === 'DELETE') {
      openJobs.cancel(job.id);
      return json(jobOut(job, t), job.state === 'running' ? 202 : 200);
    }
    return status(405);
  }

  async function projectRoute(req, path, m, t) {
    if (path === 'projects' && m === 'GET') return json([...sessions.values()].map((x) => projectSummary(x.project, x)));
    if (path === 'projects/import/jobs' || path.startsWith('projects/import/jobs/')) return jobRoute(req, path, m, t);
    if (path === 'projects/import' && m === 'POST') {
      const input = await openInput(req);
      if (!input) return json({ error: t('Keine Datei empfangen.') }, 400);
      try {
        const next = await openSession(input, { t });
        sessions.set(next.project.id, next);
        return json({ project: next.project, report: reportOut(next.report, t) }, 201);
      } catch (e) {
        const err = openError(e, t);
        if (err) return json({ error: err.error, code: err.code }, err.status);
        throw e;
      }
    }
    const r = /^projects\/([^/]+)(?:\/(.*))?$/.exec(path);
    const session = r ? sessions.get(decodeURIComponent(r[1])) : null;
    if (!session) return json({ error: t('Projekt nicht gefunden.') }, 404);
    const rest = r[2] ?? '';
    const readonly = () => json({ error: t('Im OpenKNX Viewer ist das Projekt nur lesbar.') }, 405);
    let x;
    if (rest === '') {
      if (m === 'GET') return json(session.project);
      if (m === 'DELETE') { sessions.delete(session.project.id); return status(204); }
      return readonly();
    }
    if (rest === 'cover') {
      if (m !== 'GET') return readonly();
      const c = session.cover();
      if (!c) return json({ error: t('Das Projekt hat kein Projektbild.') }, 404);
      return new Response(c.data, { headers: { 'Content-Type': c.type, 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff' } });
    }
    if (m === 'POST' && (rest === 'unlock' || rest === 'lock')) return json({ encrypted: false, locked: false });
    if (/^password(\/|$)/.test(rest)) return readonly();
    if (/^(snapshots|backups|checkpoints|restore)(\/|$)/.test(rest)) return readonly();
    if (rest === 'upgrade-schema' || rest === 'upgrade-ets6') return readonly();
    if (rest === 'duplicate') return readonly();
    if (m === 'POST' && (x = /^catalog\/([^/]+)\/global$/.exec(rest))) return toGlobalRoute(session, decodeURIComponent(x[1]), t);
    if (/^devices\/[^/]+\/duplicate$/.test(rest)) return readonly();
    if (m === 'POST' && (x = /^devices\/([^/]+)\/application$/.exec(rest))) return editRoute(req, session, decodeURIComponent(x[1]), 'application', t);
    if (m === 'POST' && (x = /^devices\/([^/]+)\/application\/check$/.exec(rest))) return editRoute(req, session, decodeURIComponent(x[1]), 'application/check', t);
    if (/^devices\/[^/]+\/application\/(check\/)?jobs(\/|$)/.test(rest)) return status(405);
    if ((x = /^todos(?:\/([^/]+))?$/.exec(rest))) return todoRoute(req, session, x[1] === undefined ? null : decodeURIComponent(x[1]), m, t);
    if (/^share\/jobs(\/|$)/.test(rest)) return shareJobRoute(req, session, rest, m, t);
    if (rest === 'share') {
      if (m !== 'POST') return readonly();
      let body;
      try { body = await req.json(); } catch { return json({ error: t('Ungültiges JSON.') }, 400); }
      const devices = Array.isArray(body?.devices) ? body.devices.filter((d) => typeof d === 'string') : [];
      const out = session.share(devices, { name: shareFullName(body?.name, t(SHARE_NAME)), anonymize: { names: body?.omitNames === true, renumber: body?.renumber === true } });
      if (!out) return json({ error: t('Keine Geräte zum Teilen gewählt.'), code: 'noDevices' }, 400);
      const info = { ...out.report.counts, warnings: out.report.warnings.slice(0, 30).map((w) => t(w.text, w.params ?? undefined)) };
      return new Response(out.bytes, { headers: { 'Content-Type': 'application/octet-stream', 'Content-Disposition': attachmentHeader(out.fileName),
        'Cache-Control': 'no-store', 'X-OpenKNX-Share-Report': encodeURIComponent(JSON.stringify(info)) } });
    }
    if ((x = /^devices\/([^/]+)\/undo-state(\/read)?$/.exec(rest))) return undoRoute(req, session, decodeURIComponent(x[1]), m, t, readonly, !!x[2]);
    if (m !== 'GET' && !(m === 'PUT' && /^devices\/[^/]+\/state$/.test(rest))) return readonly();
    if (rest === 'catalog') return json(session.entries());
    if (rest === 'devices') return json(session.project.devices);
    if (rest === 'topology') return json(session.project.topology);
    if (rest === 'buildings') return json(session.project.buildings);
    if (rest === 'functions') return json(session.titledFunctions(listFunctions(session.project.buildings)));
    if ((x = /^functions\/([^/]+)$/.exec(rest))) {
      const id = decodeURIComponent(x[1]);
      if (!isElementId(id)) return json({ error: t('Ungültige Kennung der Funktion.') }, 400);
      const f = functionView(session.project.buildings, id);
      return f ? json(session.titledFunctions(f)) : json({ error: t('Funktion nicht gefunden.') }, 404);
    }
    if (rest === 'trades') return json(session.project.trades ?? emptyTrades());
    if ((x = /^trades\/([^/]+)$/.exec(rest))) {
      const id = decodeURIComponent(x[1]);
      if (!isElementId(id)) return json({ error: t('Ungültige Kennung des Gewerks.') }, 400);
      const tr = findTrade(session.project.trades, id)?.trade;
      return tr ? json(tr) : json({ error: t('Gewerk nicht gefunden.') }, 404);
    }
    if (rest === 'group-addresses') return json(session.project.groupAddresses);
    if (rest === 'dpts') return json(session.dpts(dptLang(uiLangOfHeaders((h) => req.headers.get(h)))));
    if ((x = /^devices\/([^/]+)$/.exec(rest))) {
      const d = session.project.devices.find((v) => v.id === decodeURIComponent(x[1]));
      return d ? json(d) : json({ error: t('Gerät nicht gefunden.') }, 404);
    }
    if ((x = /^devices\/([^/]+)\/state$/.exec(rest))) {
      const dev = decodeURIComponent(x[1]);
      if (m === 'GET') { const st = session.state(dev); return st ? json(st) : json({ error: t('Gerät nicht gefunden.') }, 404); }
      let body;
      try { body = await req.json(); } catch { return json({ error: t('Ungültiges JSON.') }, 400); }
      const st = session.putState(dev, body);
      return st ? json({ savedAt: st.savedAt, loaded: st.loaded, ...(st.removed ? { links: st.links, removed: st.removed } : {}) }) : json({ error: t('Gerät nicht gefunden.') }, 404);
    }
    if ((x = /^group-addresses\/([^/]+)\/associations$/.exec(rest))) return json(session.associations(decodeURIComponent(x[1])));
    if (rest === 'group-addresses/lengths') {
      const q = new URL(req.url).searchParams.getAll('gas');
      if (!q.length) return json(session.gaLengths());
      const gas = q.length === 1 ? q[0].split(',') : [];
      if (!gas.length || gas.length > 100 || !gas.every(isElementId)) return json({ error: t('Ungültige Kennung der Gruppenadresse.') }, 400);
      return json(session.gaLengths(gas));
    }
    if (rest === 'etsapps') return json(session.etsApps());
    if (rest === 'attachments') return json(session.attachments());
    if (m === 'GET' && (x = /^attachments\/([^/]+)$/.exec(rest))) {
      let name = null;
      try { name = decodeURIComponent(x[1]); } catch { name = null; }
      const bytes = name !== null ? session.attachmentBytes(name) : null;
      if (!bytes) return json({ error: t('Anhang nicht gefunden.') }, 404);
      return new Response(bytes, { headers: { 'Content-Type': 'application/octet-stream', 'Content-Disposition': attachmentHeader(name), 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' } });
    }
    if ((x = /^etsapps\/([^/]+)\/icon$/.exec(rest))) {
      const id = decodeURIComponent(x[1]);
      const e = session.etsApps().find((a) => a.id === id);
      return etsAppIconAnswer(e, e ? session.etsAppBytes(id) : null) ?? json({ error: t('ETS App nicht gefunden.') }, 404);
    }
    if ((x = /^(model|icon|baggage|help)\/([^/]+)\/([^/]+)(?:\/(.+))?$/.exec(rest))) {
      const [, kind, pid, appId, more = ''] = x;
      const hit = session.app(pid, decodeURIComponent(appId));
      if (!hit) return json({ error: t('Produkt oder Applikation nicht im Projekt.') }, 404);
      return productAnswer(req, kind, { p: { zip: hit.zip, buf: hit.buffer }, a: hit.app }, decodeURIComponent(more));
    }
    return status(404);
  }

  async function toGlobalRoute(session, pid, t) {
    if (!/^[0-9a-f]{8,64}$/.test(pid)) return json({ error: t('Ungültige Produktkennung.') }, 400);
    const e = session.entries().find((x) => x.id === pid);
    if (!e) return json({ error: t('Produkt nicht im Projektkatalog.') }, 404);
    if (e.source?.kind !== 'knxproj') {
      const g = (await loadIndex()).find((x) => x.id === pid);
      return json({ status: 'present', ...(g && { entry: g }) });
    }
    const f = session.productFile(pid);
    if (!f) return json({ error: t('Produkt nicht im Projektkatalog.') }, 404);
    let r;
    try { r = await addProduct(f.buffer, f.fileName, { onlyOwnApps: true }); } catch (err) {
      if (typeof DOMException !== 'undefined' && err instanceof DOMException) throw err;
      return json({ error: importErrorText(err, t) }, 400);
    }
    if (r.isNew) return json({ status: 'added', entry: r.entry });
    const id = r.conflict?.entries?.[0]?.id;
    const present = r.entry ?? (id ? (await loadIndex()).find((x) => x.id === id) : null);
    return json({ status: 'present', ...(present && { entry: present }) });
  }

  const replacesCache = new Map();
  async function catalogVersions(session, device) {
    const head = device?.appId ? session.entries().find((e) => e.id === device.pid) : null;
    const app = head?.apps.find((a) => a.id === device.appId);
    if (!app) return [];
    const out = [];
    for (const e of await loadIndex()) {
      if (e.manufacturerId !== head.manufacturerId) continue;
      for (const a of e.apps ?? []) {
        if (String(a.number) !== String(app.number)) continue;
        let replaces = a.replaces;
        if (!Array.isArray(replaces)) {
          if (!replacesCache.has(e.id)) {
            let m = {};
            try { const buf = await get('products', e.id); if (buf) m = replacesInZip(new AdmZip(new Uint8Array(buf))); } catch { }
            replacesCache.set(e.id, m);
          }
          replaces = replacesCache.get(e.id)[a.id] ?? [];
        }
        out.push({ id: a.id, number: a.number, version: a.version, replaces });
      }
    }
    return out;
  }

  async function todoRoute(req, session, id, m, t) {
    try {
      if (id === 'restore' && m === 'POST') return json(session.restoreTodos(await bodyOf(req)), 201);
      if (id === null && m === 'POST') return json(session.addTodo(await bodyOf(req)), 201);
      if (id !== null && m === 'PATCH') return json(session.updateTodo(id, await bodyOf(req)));
      if (id !== null && m === 'DELETE') return json(session.removeTodo(id));
      return json({ error: t('Im OpenKNX Viewer ist das Projekt nur lesbar.') }, 405);
    } catch (e) {
      if (e instanceof SessionError) return json({ error: t(e.text, e.params ?? undefined) }, e.status);
      if (e instanceof SyntaxError) return json({ error: t('Ungültiges JSON.') }, 400);
      throw e;
    }
  }
  const bodyOf = async (req) => { const b = await req.json(); return b && typeof b === 'object' && !Array.isArray(b) ? b : {}; };

  const CALC_ROUNDS = 8;
  async function editRoute(req, session, dev, kind, t) {
    try {
      let body;
      try { body = await req.json(); } catch { return json({ error: t('Ungültiges JSON.') }, 400); }
      body = body && typeof body === 'object' ? body : {};
      if (kind === 'application') return await ticketRoute(req, session, dev, body);
      let external = null;
      if (body.global === true) {
        const entry = (await loadIndex()).find((e) => e.id === body.pid);
        const f = entry ? await findApp(body.pid, String(body.appId ?? '')) : null;
        if (!entry) return json({ error: t('Produkt nicht im Katalog.') }, 404);
        if (!f) return json({ error: t('Applikation nicht im Produkt.') }, 404);
        const tpl = templateOf(f);
        if (!tpl) return json({ error: t('Applikation nicht im Produkt.') }, 404);
        external = { entry, app: tpl, zip: f.p.zip, buffer: f.p.buf };
      }
      const known = await catalogVersions(session, session.project.devices.find((d) => d.id === dev));
      const lang = new URL(req.url).searchParams.get('lang') || undefined;
      const opts = { external, t, known, lang };
      const results = body.calcResults && typeof body.calcResults === 'object' && !Array.isArray(body.calcResults) ? body.calcResults : null;
      const round = Number.isInteger(body.calcRound) ? body.calcRound : 0;
      const missing = new Map();
      const exec = (job) => {
        const k = jobKey(job);
        if (results && Object.hasOwn(results, k)) { const r = results[k]; return Array.isArray(r) ? r : r === null ? null : undefined; }
        missing.set(k, job);
        return undefined;
      };
      if (kind === 'application/check') {
        const r = session.checkApplication(dev, body, { ...opts, calc: exec, more: () => missing.size > 0 && round < CALC_ROUNDS });
        if (r.more) return json({ calcJobs: [...missing].map(([key, job]) => ({ key, job })), calcScript: r.plan.newModel?.script ?? '' });
        return json(r);
      }
    } catch (e) {
      if (e instanceof SessionError) return json({ error: t(e.text, e.params ?? undefined), ...e.extra }, e.status);
      throw e;
    }
  }

  async function ticketRoute(req, session, dev, body) {
    const info = session.ticketInfo(body.ticket, dev);
    let external = null;
    if (info?.global) {
      const entry = (await loadIndex()).find((e) => e.id === info.to.pid);
      const f = entry ? await findApp(info.to.pid, info.to.appId) : null;
      const tpl = f ? templateOf(f) : null;
      if (tpl) external = { entry, app: tpl, zip: f.p.zip, buffer: f.p.buf };
    }
    const known = await catalogVersions(session, session.project.devices.find((d) => d.id === dev));
    const lang = new URL(req.url).searchParams.get('lang') || undefined;
    const r = session.changeWithTicket(dev, { ticket: body.ticket, variant: body.variant }, { external, known, lang });
    return json({ device: r.d, mapped: r.mapped.length, dropped: r.dropped, warnings: r.warnings, coms: r.coms, comSettings: r.comSettings, unlinked: r.unlinked, compat: r.compat, migrate: r.migrate });
  }

  async function undoRoute(req, session, dev, m, t, readonly, readVariant) {
    const NOT_IN_VIEWER = ['fields', 'gaDpts', 'nodes', 'place', 'tunnels'];
    try {
      if (readVariant) {
        if (m !== 'POST') return readonly();
        let b;
        try { b = await req.json(); } catch { return json({ error: t('Ungültiges JSON.') }, 400); }
        const parts = Array.isArray(b?.parts) ? b.parts : String(b?.parts ?? '').split(',').filter(Boolean);
        if (parts.some((x) => NOT_IN_VIEWER.includes(x)) || b?.gas?.length || b?.nodes?.length) return readonly();
        return json(session.undoState(dev, parts));
      }
      if (m === 'GET') {
        const q = new URL(req.url).searchParams;
        const parts = (q.get('parts') ?? '').split(',').filter(Boolean);
        if (parts.some((x) => NOT_IN_VIEWER.includes(x)) || q.get('gas') || q.get('nodes')) return readonly();
        return json(session.undoState(dev, parts));
      }
      if (m !== 'POST') return readonly();
      let body;
      try { body = await req.json(); } catch { return json({ error: t('Ungültiges JSON.') }, 400); }
      const parts = [...new Set([...Object.keys(body?.expect ?? {}), ...Object.keys(body?.target ?? {})])];
      if (parts.some((x) => NOT_IN_VIEWER.includes(x))) return readonly();
      return json(session.restoreUndo(dev, body));
    } catch (e) {
      if (e instanceof SessionError) return json({ error: t(e.text, e.params ?? undefined), ...(e.extra ?? {}) }, e.status);
      throw e;
    }
  }

  function templateOf(f) {
    if (f.a.template) return f.a;
    if (f.a.tplRaw !== undefined) return f.a.tplRaw;
    const buf = f.p.buf;
    const raw = buf ? readKnxprod(buf, { appId: f.a.id }).find((x) => x.id === f.a.id) ?? null : null;
    Object.defineProperty(f.a, 'tplRaw', { value: raw, enumerable: false });
    return raw;
  }

  function productAnswer(req, kind, f, arg) {
    const query = new URL(req.url).searchParams.get('lang');
    if (kind === 'model') {
      const tpl = templateOf(f);
      return tpl ? json(localize(tpl, appLang(tpl, query || f.a.defaultLanguage))) : status(404);
    }
    if (kind === 'icon') { const ic = iconOf(f.a, arg, query || ''); return ic ? file(ic.data, ic.type) : status(404); }
    if (kind === 'baggage') { const e = zipEntry(f.p.zip, f.a.baggages[arg]); return e ? file(e.getData(), mime(e.entryName)) : status(404); }
    const [lang, ctx] = arg.split('/'); const h = f.a.help[lang]?.[ctx]; return h ? json(h) : status(404);
  }

  async function handle(req, path) {
    if (req.method !== 'HEAD') return answer(req, path, req.method);
    const res = await answer(req, path, 'GET');
    return new Response(null, { status: res.status, headers: res.headers });
  }

  async function answer(req, path, m) {
    const { t } = createI18n(uiLangOfHeaders((h) => req.headers.get(h)));
    let r;
    if (path === 'catalog' && m === 'GET') return json(await loadIndex());
    if (path === 'catalog' && m === 'POST') {
      let form;
      try { form = await req.formData(); } catch { form = null; }
      if (!form?.getAll('file').length) return json({ error: t('Keine Datei empfangen.') }, 400);
      const overwrite = form.get('overwrite') === '1';
      const results = [];
      for (const f of form.getAll('file')) {
        try {
          checkProductFileName(f.name);
          const { entry, isNew, conflict, superseded, replaced, check } = await addProduct(new Uint8Array(await f.arrayBuffer()), f.name, { overwrite });
          results.push(conflict ? { ok: false, conflict, file: f.name } : superseded ? { ok: false, superseded, file: f.name } : { ok: true, isNew, entry, replaced, ...(check && { report: translateProductCheck(check, t) }) });
        } catch (e) {
          if (isQuota(e)) { results.push(quotaResult(t, f.name)); continue; }
          results.push({ ok: false, file: f.name, error: importErrorText(e, t), ...(e.code === 'NO_APPLICATION' && { reason: e.code, products: e.products }) });
        }
      }
      return json(results, resultsStatus(results, (x) => x.conflict || x.superseded));
    }
    if (path === 'projects' || path.startsWith('projects/')) return projectRoute(req, path, m, t);
    if (path === 'backups' || path.startsWith('backups/')) return json({ error: t('Im OpenKNX Viewer gibt es keine Sicherungen.') }, 405);
    if (path === 'data' && m === 'DELETE') { await wipeAll(); return status(204); }
    if (path === 'about' && m === 'GET') {
      if (rebuildPlanned) await rebuildPlanned;
      return json({ version: about?.version ?? null, hash: about?.version ? null : about?.hash ?? null, buildTime: about?.buildTime ?? null, dev: false, ...(rebuild.total && { catalogRebuild: { ...rebuild } }) });
    }
    if (path === 'storage' && m === 'GET') {
      const est = await storage?.estimate?.();
      return json({ usage: est?.usage ?? null, quota: est?.quota ?? null, indexedDB: est?.usageDetails?.indexedDB ?? null,
        products: (await loadIndex()).length, states: (await keys('state')).length,
        projects: [...sessions.values()].map((x) => ({ id: x.project.id, name: x.project.name, ...x.stats() })) });
    }
    if ((r = /^catalog\/([^/]+)\/file$/.exec(path)) && m === 'GET') {
      const entry = (await loadIndex()).find((p) => p.id === r[1]);
      const buf = entry && await get('products', entry.id);
      if (!buf) return json({ error: t('Produkt nicht im Katalog.') }, 404);
      return new Response(buf, { headers: { 'Content-Type': 'application/octet-stream', 'Content-Disposition': attachmentHeader(entry.file), 'Cache-Control': 'no-store' } });
    }
    if ((r = /^catalog\/([^/]+)$/.exec(path)) && m === 'DELETE') {
      const found = await locked(() => multiTx(['index', 'products', 'state', 'statebak'], (t, setResult, fail) => {
        const rq = t.objectStore('index').get('catalog');
        rq.onsuccess = () => {
          try {
            const index = rq.result ?? [];
            const next = index.filter((p) => p.id !== r[1]);
            if (next.length === index.length) { setResult(false); return; }
            t.objectStore('index').put(next, 'catalog');
            t.objectStore('products').delete(r[1]);
            for (const store of ['state', 'statebak']) {
              const ks = t.objectStore(store).getAllKeys();
              ks.onsuccess = () => {
                try { for (const k of ks.result) if (String(k).startsWith(r[1] + '__')) t.objectStore(store).delete(k); } catch (e) { fail(e); }
              };
            }
            setResult(true);
          } catch (e) { fail(e); }
        };
      }));
      if (!found) return status(404);
      cache.delete(r[1]);
      return status(204);
    }
    if ((r = /^state\/([^/]+)\/([^/]+)$/.exec(path))) {
      const key = stateKey(r[1], decodeURIComponent(r[2]));
      if (m === 'GET') return json((key && await get('state', key)) ?? {});
      if (m === 'PUT') {
        if (!(await loadIndex()).some((p) => p.id === r[1])) return json({ error: t('Produkt nicht im Katalog.') }, 404);
        if (!key) return json({ error: t('Ungültige Kennung') }, 400);
        let body;
        try { body = await req.json(); } catch { return json({ error: t('Ungültiges JSON.') }, 400); }
        const base = req.headers.get('x-openknx-base');
        const canon = (v) => (Array.isArray(v) ? `[${v.map(canon).join(',')}]` : v && typeof v === 'object'
          ? `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canon(v[k])}`).join(',')}}` : JSON.stringify(v));
        const answer = await updateState(key, (old) => {
          if (base !== null && (old?.changedAt ?? 'none') !== (base || 'none')) return { stale: true };
          const { changedAt: _ignored, ...rest } = body && typeof body === 'object' ? body : {};
          const nowMs = Date.now();
          const newest = Math.max(nowMs - 1, ...[old?.savedAt, old?.changedAt].map((o) => (o ? Date.parse(o) : NaN)).filter(Number.isFinite));
          const at = new Date(Math.max(nowMs, newest + 1)).toISOString();
          const changed = old ? canon(old.values ?? {}) !== canon(rest.values ?? {}) : Object.keys(rest.values ?? {}).length > 0;
          const changedAt = changed ? at : old?.changedAt;
          return { old, data: { ...rest, savedAt: at, ...(changedAt ? { changedAt } : {}) } };
        });
        if (answer.stale) {
          return json({ error: t('Der Stand wurde inzwischen an anderer Stelle geändert – bitte neu laden. Dieser Stand wurde nicht gespeichert.'), code: 'stale' }, 409);
        }
        const { data } = answer;
        return json({ savedAt: data.savedAt, ...(data.changedAt ? { changedAt: data.changedAt } : {}) });
      }
    }
    if ((r = /^(model|icon|baggage|help)\/([^/]+)\/([^/]+)(?:\/(.+))?$/.exec(path)) && m === 'GET') {
      const [, kind, pid, appId, rest = ''] = r;
      const f = await findApp(pid, decodeURIComponent(appId));
      if (!f) return json({ error: t('Produkt oder Applikation nicht im Katalog.') }, 404);
      return productAnswer(req, kind, f, decodeURIComponent(rest));
    }
    return status(404);
  }

  async function route(req, path) {
    try {
      const res = await handle(req, path);
      return res;
    } catch (e) {
      if (e?.name === 'QuotaExceededError') {
        const { t } = createI18n(uiLangOfHeaders((h) => req.headers.get(h)));
        return json({ error: t('Der Speicher des Browsers ist voll – nichts wurde gespeichert.'), code: 'quota' }, 507);
      }
      console.error(e);
      const { t } = createI18n(uiLangOfHeaders((h) => req.headers.get(h)));
      return json({ error: t('Interner Fehler: {detail}', { detail: String(e?.message ?? e) }) }, 500);
    }
  }

  return { handle, route, rebuildStale, rebuildStatus: () => ({ ...rebuild }) };
}

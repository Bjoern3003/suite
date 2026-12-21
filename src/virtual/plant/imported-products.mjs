import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { N_ } from '../bridge/editor-core.mjs';
import { ProductError } from './products.mjs';
import { writeFileAtomic, removeFile } from './fs-atomic.mjs';
import { CORE_STAMP, checkFileName } from './knxprod-read.mjs';
import { knxprodJobs, toShared } from './knxprod-jobs.mjs';

export { checkFileName, describeKnxprod, analyzeApp, CORE_STAMP } from './knxprod-read.mjs';
export const INDEX_FILE = 'index.json';
const INDEX_VERSION = 4;
const HASH_STEP = 4 << 20;

async function sha1Async(buffer) {
  const h = createHash('sha1');
  for (let o = 0; o < buffer.length; o += HASH_STEP) {
    h.update(buffer.subarray(o, o + HASH_STEP));
    if (o + HASH_STEP < buffer.length) await new Promise((resolve) => { setImmediate(resolve); });
  }
  return h.digest('hex');
}

export function importedDirFor(file) {
  if (!file) return null;
  return String(file).replace(/(\.state)?\.(json|xml)$/i, '') + '.products';
}

export function reconstructView(product) {
  const none = { ergebnis: null, hersteller: null, warn: false, pending: false, error: false };
  if (product?.source !== 'imported') return none;
  const r = product.reconstruct;
  if (!r) return { ...none, pending: true };
  if (r.error) return { ...none, warn: true, error: true };
  return { ergebnis: r.ergebnis ?? null, hersteller: r.hersteller ?? null, warn: r.ergebnis !== 'garantiert' || r.hersteller === 'no', pending: false, error: false, zahlen: { parameterBetroffen: r.zahlen?.parameterBetroffen ?? 0, kosBetroffen: r.zahlen?.kosBetroffen ?? 0, nichtLesbar: r.zahlen?.nichtLesbar ?? 0 } };
}

export function fileNameFor(sha1, name) {
  const clean = path.basename(String(name ?? '').replace(/\\/g, '/')).replace(/\.knxprod$/i, '').replace(/[^\p{L}\p{N}._ -]/gu, '_').replace(/^[. ]+|[. ]+$/g, '');
  const base = [...clean].slice(0, 80).join('').replace(/[. ]+$/g, '') || 'produkt';
  return `${sha1.slice(0, 8)}-${base}.knxprod`;
}
export const displayNameOf = (fileName) => String(fileName).replace(/^[0-9a-f]{8}-/i, '');

export function createImportedStore({ dir = null, registry: registry0 = null, fsImpl = fs, describe = null, analyze = null, prepare = null, workerFile = null, schedule = (fn) => setImmediate(fn), onChange = () => {}, log = null } = {}) {
  let registry = registry0;
  let jobs = null;
  const worker = () => (jobs ??= knxprodJobs(workerFile ? { workerFile } : {}));
  const describeOf = describe ?? ((x) => worker().describe(x));
  const analyzeOf = analyze ?? ((x) => worker().analyze(x));
  const prepareOf = prepare ?? ((x) => worker().prepare(x));
  const files = new Map();
  const queue = [];
  let running = false;
  let dirty = false;
  let disposed = false;
  let idleWaiters = [];
  let tail = Promise.resolve();
  const serial = (fn) => { const run = tail.then(fn); tail = run.catch(() => {}); return run; };
  const abs = (fileName) => path.join(dir, fileName);
  const failed = (err) => ({ error: true, message: String(err?.message ?? err), coreStamp: CORE_STAMP });
  const runtime = (rec, fileName, e) => ({
    key: e.key, sha1: rec.sha1, sha8: rec.sha1.slice(0, 8), fileName, file: abs(fileName), productId: e.productId, orderNumber: e.orderNumber ?? null, name: e.name ?? '', appId: e.appId, appName: e.appName ?? '',
    appVersion: e.appVersion ?? null, mediumTypes: typeof e.mediumTypes === 'string' ? e.mediumTypes : null, rfCapabilities: e.rfCapabilities ?? null, mask: e.mask, hasAp2: e.hasAp2 === true, secure: e.secure === true, mediumTypes: typeof e.mediumTypes === 'string' ? e.mediumTypes : null,
    reconstruct: e.reconstruct && e.reconstruct.coreStamp === CORE_STAMP ? e.reconstruct : null,
  });
  const keyOf = (sha1, i) => `imp-${sha1.slice(0, 8)}-${i}`;
  const record = (sha1, size, name, desc, mtimeMs = null) => ({ sha1, size, mtimeMs, name, entries: desc.entries.map((e) => ({ ...e, key: keyOf(sha1, e.i) })), skipped: desc.skipped });
  const mtimeOf = (fileName) => { try { return fsImpl.statSync(abs(fileName)).mtimeMs; } catch { return null; } };
  const errorEntry = (fileName, err) => {
    files.set(fileName, { name: displayNameOf(fileName), fileName, sha1: null, sha8: null, size: null, mtimeMs: null, skipped: [], entries: [], error: { text: err.text, params: err.params, msg: err.message } });
    log?.(err);
  };
  const dropDir = (created) => { if (!created) return; try { fsImpl.rmdirSync(dir); } catch { } };

  function readIndex() {
    try {
      const j = JSON.parse(String(fsImpl.readFileSync(path.join(dir, INDEX_FILE))));
      if (j && j.version === INDEX_VERSION && j.files && typeof j.files === 'object') return j.files;
    } catch { }
    return {};
  }
  function indexText() {
    const out = {};
    for (const [fileName, f] of files) {
      if (f.error) continue;
      out[fileName] = { sha1: f.sha1, size: f.size, mtimeMs: f.mtimeMs, name: f.name, skipped: f.skipped, entries: f.entries.map((e) => ({
        key: e.key, i: Number(e.key.split('-').pop()), productId: e.productId, orderNumber: e.orderNumber, name: e.name, appId: e.appId, appName: e.appName, appVersion: e.appVersion, rfCapabilities: e.rfCapabilities, mask: e.mask, hasAp2: e.hasAp2, secure: e.secure, mediumTypes: e.mediumTypes ?? null, reconstruct: e.reconstruct,
      })) };
    }
    return `${JSON.stringify({ version: INDEX_VERSION, files: out }, null, 1)}\n`;
  }
  const saveIndex = async () => { dirty = false; await writeFileAtomic(path.join(dir, INDEX_FILE), indexText(), { fsImpl }); };

  function adopt(fileName, rec) {
    const f = { name: rec.name, fileName, sha1: rec.sha1, sha8: rec.sha1.slice(0, 8), size: rec.size, mtimeMs: rec.mtimeMs ?? null, skipped: rec.skipped ?? [], entries: rec.entries.map((e) => runtime(rec, fileName, e)) };
    files.set(fileName, f);
    registry?.addImported(f.entries);
    return f;
  }

  const indexValid = (known, st) => !!known && known.size === st.size && typeof known.mtimeMs === 'number' && known.mtimeMs === st.mtimeMs && /^[0-9a-f]{40}$/.test(known.sha1 ?? '')
    && Array.isArray(known.entries) && known.entries.every((e) => e && typeof e.key === 'string' && typeof e.appId === 'string' && (typeof e.mediumTypes === 'string' || e.mediumTypes === null));

  async function load() {
    if (!dir) return;
    let names = [];
    try { names = fsImpl.readdirSync(dir).filter((n) => /\.knxprod$/i.test(n)).sort(); } catch { return; }
    const index = readIndex();
    for (const fileName of names) {
      try {
        const st = fsImpl.statSync(abs(fileName));
        const known = index[fileName];
        let rec;
        if (indexValid(known, st)) rec = known;
        else {
          const d = await describeOf({ file: abs(fileName) });
          rec = record(d.sha1, d.size ?? st.size, displayNameOf(fileName), d, d.mtimeMs ?? st.mtimeMs);
          if (known?.sha1 === rec.sha1 && Array.isArray(known.entries)) {
            for (const e of rec.entries) { const old = known.entries.find((k) => k?.key === e.key); if (old?.reconstruct) e.reconstruct = old.reconstruct; }
          }
          dirty = true;
        }
        const twin = [...files.values()].find((f) => f.sha1 && f.sha1 === rec.sha1);
        if (twin) { errorEntry(fileName, new ProductError(N_('Die Datei „{file}“ hat denselben Inhalt wie „{other}“ und wird ausgelassen'), { file: fileName, other: twin.fileName })); continue; }
        adopt(fileName, rec);
      } catch (e) {
        errorEntry(fileName, e instanceof ProductError ? e : new ProductError(N_('Die Datei „{file}“ lässt sich nicht lesen: {reason}'), { file: fileName, reason: e?.message ?? String(e) }));
      }
    }
    for (const f of files.values()) for (const e of f.entries) if (!e.reconstruct) queue.push(e);
  }

  function settle() { if (!running && !queue.length) { const w = idleWaiters; idleWaiters = []; for (const fn of w) fn(); } }
  async function step() {
    if (disposed) return;
    const e = queue.shift();
    if (e && files.get(e.fileName)?.entries.includes(e) && !e.reconstruct) {
      let r;
      try { r = await analyzeOf({ file: e.file, appId: e.appId, hasAp2: e.hasAp2 }); } catch (err) { r = failed(err); }
      if (disposed) return;
      if (files.get(e.fileName)?.entries.includes(e) && !e.reconstruct) {
        e.reconstruct = r;
        dirty = true;
        onChange({ action: 'analysis', key: e.key });
      }
    }
    if (queue.length) { schedule(step); return; }
    running = false;
    (dirty && dir ? saveIndex().catch(() => {}) : Promise.resolve()).then(settle);
  }
  const startAnalysis = () => { if (!running && (queue.length || dirty)) { running = true; schedule(step); } };
  const idle = () => new Promise((resolve) => { if (!running && !queue.length) resolve(); else idleWaiters.push(resolve); });

  const importing = new Map();
  let importSeq = 0;
  const progress = (job, patch) => { Object.assign(job, patch); onChange({ action: 'progress', file: job.name, phase: job.phase, done: job.done, total: job.total }); };
  const preparing = new Map();
  function prepareEntry(key) {
    const e = [...files.values()].flatMap((f) => f.entries).find((x) => x.key === key);
    if (!e || e.prepared || disposed) return Promise.resolve();
    if (!preparing.has(key)) {
      const run = (async () => {
        try { e.prepared = await prepareOf({ file: e.file, appId: e.appId }); } catch { }
      })().finally(() => preparing.delete(key));
      preparing.set(key, run);
    }
    return preparing.get(key);
  }

  const noDir = () => new ProductError(N_('Die Anlage hat keine Datei: eingelesene Produkte brauchen den Ordner neben der Anlagendatei'));
  const saveError = (e) => new ProductError(N_('Die Datei lässt sich nicht speichern: {reason}'), { reason: e?.message ?? String(e) });

  function importFile(buffer, name) {
    return serial(async () => {
      if (!dir) throw noDir();
      checkFileName(name);
      if (!buffer?.length) throw new ProductError(N_('Die Datei ist leer'));
      const data = toShared(buffer);
      const sha1 = await sha1Async(data);
      const same = [...files.values()].find((f) => f.sha1 === sha1);
      if (same) return { file: { name: same.name, sha1: same.sha1, size: same.size }, existing: true, entries: same.entries };
      const job = { id: ++importSeq, name: displayNameOf(fileNameFor(sha1, name)), phase: 'reading', done: 0, total: 0 };
      importing.set(job.id, job);
      try {
        progress(job, {});
        const desc = await describeOf({ buffer: data });
        const fileName = fileNameFor(sha1, name);
        const rec = record(sha1, data.length, displayNameOf(fileName), desc);
        const entries = rec.entries.map((e) => runtime(rec, fileName, e));
        progress(job, { phase: 'saving', total: entries.length });
        const created = !fsImpl.existsSync(dir);
        try {
          fsImpl.mkdirSync(dir, { recursive: true });
          await writeFileAtomic(abs(fileName), data, { fsImpl });
        } catch (e) { dropDir(created); throw saveError(e); }
        const f = { name: rec.name, fileName, sha1, sha8: sha1.slice(0, 8), size: data.length, mtimeMs: mtimeOf(fileName), skipped: rec.skipped, entries };
        files.set(fileName, f);
        try { await saveIndex(); } catch (e) {
          files.delete(fileName);
          await removeFile(abs(fileName), { fsImpl }).catch(() => {});
          dropDir(created);
          throw saveError(e);
        }
        registry?.addImported(entries);
        onChange({ action: 'imported', file: fileName });
        progress(job, { phase: 'analyzing', done: 0, total: entries.length });
        for (const e of entries) {
          try { e.reconstruct = await analyzeOf({ buffer: data, appId: e.appId, hasAp2: e.hasAp2 }); } catch (err) { e.reconstruct = failed(err); }
          dirty = true;
          if (disposed) break;
          job.done++;
          onChange({ action: 'analysis', key: e.key });
          progress(job, {});
          await new Promise((resolve) => { setImmediate(resolve); });
        }
        if (dirty) { try { await saveIndex(); } catch { dirty = true; } }
        for (const e of entries) void prepareEntry(e.key);
        return { file: { name: f.name, sha1, size: f.size }, existing: false, entries };
      } finally {
        importing.delete(job.id);
        onChange({ action: 'progress', file: job.name, phase: 'done', done: job.done, total: job.total });
      }
    });
  }

  function remove(sha8) {
    return serial(async () => {
      const f = [...files.values()].find((x) => x.sha8 === sha8);
      if (!f) return null;
      files.delete(f.fileName);
      const waiting = queue.filter((e) => e.fileName === f.fileName);
      for (let n = queue.length - 1; n >= 0; n--) if (queue[n].fileName === f.fileName) queue.splice(n, 1);
      try { await removeFile(abs(f.fileName), { fsImpl }); } catch (e) {
        files.set(f.fileName, f);
        queue.push(...waiting);
        throw new ProductError(N_('Die Datei lässt sich nicht entfernen: {reason}'), { reason: e?.message ?? String(e) });
      }
      try { await saveIndex(); } catch { dirty = true; }
      registry?.removeImported(f.fileName);
      onChange({ action: 'removed', file: f.fileName });
      return { file: { name: f.name, sha8: f.sha8 }, keys: f.entries.map((e) => e.key) };
    });
  }

  return {
    dir, available: !!dir, load,
    attach(next, add = true) { registry = next; if (registry && add) registry.addImported([...files.values()].flatMap((f) => f.entries)); },
    dispose() { disposed = true; queue.length = 0; running = false; for (const fn of idleWaiters.splice(0)) fn(); }, startAnalysis, idle, importFile, remove, prepare: prepareEntry, imports: () => [...importing.values()].map((j) => ({ ...j })),
    entries: () => [...files.values()].flatMap((f) => f.entries),
    files: () => [...files.values()].map((f) => ({ name: f.name, fileName: f.fileName, sha1: f.sha1, sha8: f.sha8, size: f.size, keys: f.entries.map((e) => e.key), skipped: f.skipped, ...(f.error ? { error: f.error } : {}) })),
    fileOf: (sha8) => [...files.values()].find((f) => f.sha8 === sha8),
    pending: () => queue.length,
  };
}

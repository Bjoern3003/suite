import { createImportJobs } from '../../../shared/core/import-jobs.js';
import { importErrorText, checkProductFileName } from '../../../shared/core/knxprod.js';
import { ETS6_SCHEMA } from '../../../shared/knx-convert/src/index.js';
import { translateProductCheck } from '../knxproj/check.js';
import { StoreError } from '../store/projects.js';
import express from 'express';
import { jobRoutes, NOT_FOUND } from './jobs.js';
import { jobTag, jobWish } from './kit.js';

export async function importCatalogFiles({ catalog, projects, probePool, files, overwrite, t, onFile = () => {}, signal }) {
  const names = files.map((f) => Buffer.from(f.originalname, 'latin1').toString('utf8'));
  const results = [];
  let storeFailure = null;
  const ahead = new Map();
  const probeOf = (i) => {
    if (!ahead.has(i)) {
      const p = probePool.probe(files[i].buffer, ETS6_SCHEMA, { file: names[i], signal, onProgress: (stage) => onFile(i, { stage }) });
      p.catch(() => {});
      ahead.set(i, p);
    }
    return ahead.get(i);
  };
  const lookahead = Math.max(0, probePool.stats().size - 1);
  for (let i = 0; i < files.length; i++) {
    const name = names[i];
    if (signal?.aborted) {
      results.push({ ok: false, file: name, cancelled: true, error: t('Import abgebrochen – die Datei wurde nicht aufgenommen.') });
      onFile(i, { state: 'done', ok: false });
      continue;
    }
    onFile(i, { state: 'checking' });
    try {
      const t0 = Date.now();
      checkProductFileName(name);
      const { entry, isNew, conflict, superseded, replaced, check } = await catalog.addProductAsync(files[i].buffer, name, {
        overwrite,
        prepare: () => probePool.prepare(files[i].buffer, { file: names[i], signal }),
        probe: () => { for (let k = 1; k <= lookahead && i + k < files.length; k++) probeOf(i + k); return probeOf(i); },
      });
      console.log(`${name}: ${conflict ? 'gleiche Version vorhanden (Rückfrage)' : superseded ? 'bereits ersetzt' : replaced?.length ? 'ersetzt' : isNew ? 'neu' : 'überschrieben'} (${Date.now() - t0} ms)`);
      if (!conflict && !superseded) projects.adoptKnxprodMaster(files[i].buffer);
      results.push(conflict ? { ok: false, conflict, file: name } : superseded ? { ok: false, superseded, file: name } : { ok: true, isNew, entry, replaced, ...(check && { report: translateProductCheck(check, t) }) });
    } catch (e) {
      if (e?.name === 'AbortError') {
        results.push({ ok: false, file: name, cancelled: true, error: t('Import abgebrochen – die Datei wurde nicht aufgenommen.') });
      } else if (e instanceof StoreError) {
        storeFailure ??= e;
        results.push({ ok: false, file: name, error: e.translate(t), ...e.extra });
      } else {
        if (e.code === 'NO_APPLICATION' || e.code === 'ZIP_FILE' || e.code === 'CORRUPT' || e.code === 'SCHEMA_OLD') console.log(`${name}: ${e.message}`);
        else console.error(name, e);
        results.push({ ok: false, file: name, error: importErrorText(e, t), ...(e.code === 'NO_APPLICATION' && { reason: e.code, products: e.products }) });
      }
    }
    ahead.delete(i);
    const r = results[results.length - 1];
    onFile(i, { state: 'done', ok: !!r.ok, ...(r.conflict && { conflict: true }), ...(r.superseded && { superseded: true }), ...(r.cancelled && { cancelled: true }) });
  }
  const status = results.some((r) => r.ok || r.conflict || r.superseded) ? 200 : storeFailure ? storeFailure.status : 422;
  return { results, status };
}

export const HELD_MS = 10 * 60 * 1000;

function freeHeld(job) {
  if (job.heldTimer) clearTimeout(job.heldTimer);
  job.heldTimer = null;
  const held = job.held;
  job.held = null;
  for (const h of held ?? []) h.upload.remove();
}

export function catalogImportRoutes(app, { catalog, projects, upload, uploadStore, operations, probePool, newId, serverId }) {
  const jobs = createImportJobs({ newId });
  const withFiles = { ...jobs, view: (job) => ({ ...jobs.view(job), files: job.files }) };
  const facade = {
    list: () => jobs.list(),
    view: (job) => withFiles.view(job),
    ack(id) {
      const job = jobs.ack(id);
      if (job) freeHeld(job);
      return job;
    },
  };
  operations?.register('catalogImport', facade, { path: (j) => `catalog/import/jobs/${encodeURIComponent(j.id)}` });

  function holdConflicts(job, files, names, results) {
    if (!uploadStore) return;
    const held = [];
    try {
      results.forEach((r, i) => {
        if (!r.conflict) return;
        const w = uploadStore.writer();
        try { w.write(files[i].buffer); held.push({ name: names[i], upload: w.end() }); } catch (e) { w.abort(); throw e; }
      });
    } catch (e) {
      console.error('Katalog-Import: Datei nicht gehalten', e);
      for (const h of held) h.upload.remove();
      return;
    }
    if (!held.length) return;
    job.held = held;
    job.heldTimer = setTimeout(() => freeHeld(job), HELD_MS);
    job.heldTimer.unref?.();
  }

  function startImport({ files, overwrite, t, id, tagOf }) {
    const names = files.map((f) => Buffer.from(f.originalname, 'latin1').toString('utf8'));
    const list = names.map((name) => ({ name, state: 'waiting' }));
    const job = jobs.start(async ({ progress, signal }) => {
      progress({ step: 'files', done: 0, total: files.length });
      const { results } = await importCatalogFiles({
        catalog, projects, probePool, files, overwrite, t, signal,
        onFile: (i, patch) => {
          Object.assign(list[i], patch);
          if (patch.state === 'done') progress({ step: 'files', done: list.filter((f) => f.state === 'done').length });
        },
      });
      holdConflicts(job, files, names, results);
      return { results };
    }, { id, tag: tagOf(names) });
    job.files = list;
    job.step ??= 'files';
    job.steps.files ??= { done: 0, total: files.length };
    return job;
  }
  const startedBody = (job) => ({ ...withFiles.view(job), server: serverId });

  app.post('/api/catalog', upload.array('file', 50), async (req, res) => {
    if (!req.files?.length) return res.status(400).json({ error: req.t('Keine Datei empfangen.') });
    const overwrite = req.body?.overwrite === '1';
    const files = req.files;
    const t = req.t;
    if (req.body?.async !== '1') {
      try {
        const { results, status } = await importCatalogFiles({ catalog, projects, probePool, files, overwrite, t });
        return res.status(status).json(results);
      } catch (e) {
        console.error('Katalog-Import', e);
        return res.status(500).json({ error: t('Interner Fehler: {detail}', { detail: String(e?.message ?? e) }) });
      }
    }
    const job = startImport({ files, overwrite, t, id: jobWish(req), tagOf: (names) => jobTag(req, { scope: 'window', meta: { names } }) });
    res.status(202).set('Cache-Control', 'no-store').json(startedBody(job));
  });

  app.post('/api/catalog/import/jobs/:job/overwrite', express.json({ limit: '64kb', type: 'application/json' }), (req, res) => {
    const old = jobs.get(req.params.job);
    if (!old) return res.status(404).json({ error: req.t(NOT_FOUND), code: 'jobNotFound', server: serverId });
    const held = old.held;
    const gone = () => res.status(409).json({ error: req.t('Die Dateien werden nicht mehr gehalten – bitte noch einmal auswählen.'), code: 'filesGone' });
    if (!held?.length) return gone();
    let files;
    try {
      files = held.map((h) => ({ originalname: Buffer.from(h.name, 'utf8').toString('latin1'), buffer: h.upload.read() }));
    } catch (e) {
      console.error('Katalog-Import: gehaltene Datei nicht lesbar', e);
      freeHeld(old);
      return gone();
    }
    freeHeld(old);
    const job = startImport({ files, overwrite: true, t: req.t, id: jobWish(req), tagOf: (names) => jobTag(req, { scope: 'window', meta: { names } }) });
    return res.status(202).set('Cache-Control', 'no-store').json(startedBody(job));
  });

  jobRoutes(app, {
    path: '/api/catalog/import/jobs', jobs: withFiles, match: () => true, serverId,
    done: (v, job) => ({ ...v, ...job.result }),
  });
  return { jobs };
}

import { pipeline } from 'node:stream';
import { handle, sendError, windowOf, jobTag, jobWish } from './kit.js';
import { jobRoutes } from './jobs.js';
import { StoreError } from '../store/projects.js';
import { N_ } from '../../../shared/core/i18n.js';
import { attachmentHeader } from '../../../shared/core/download.js';
import { importKnxproj, translateReport } from '../knxproj/import.js';
import { exportKnxproj, translateExportReport } from '../knxproj/export.js';
import { SHARE_NAME, shareFullName } from '../../../shared/core/project-share.js';

export function deliverFile(res, out, { keep = false } = {}) {
  if (!out.file) return res.send(out.buffer);
  res.set('Content-Length', String(out.size));
  const s = out.file.stream();
  res.on('close', () => { s.destroy(); if (!keep) out.file.remove(); });
  pipeline(s, res, (e) => { if (e) res.destroy(); });
  return undefined;
}

function freeExportResult(job) {
  if (!job.result) return;
  job.result.buffer = null;
  job.result.file?.remove();
  job.result.file = null;
}

export function exportOperationJobs(exportJobs) {
  return {
    list: () => exportJobs.list(),
    view: (job) => exportJobs.view(job),
    ack(id) {
      const job = exportJobs.ack(id);
      if (job) freeExportResult(job);
      return job;
    },
  };
}

export function lifecycleRoutes({ app, json, P, projects, catalog, upload, diskUpload = upload, exportFiles, serverId, importJobs, exportJobs, imports, projectBusy, writesRunning, exportLock }) {
  app.post(`${P}/:prj/lock`, handle(async (req, res) => { await projects.stopPrepare?.(req.params.prj); const out = projects.lockProject(req.params.prj); app.locals.projectConnections?.forget(req.params.prj); res.json(out); }));
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  app.post(`${P}/:prj/close`, async (req, res) => {
    try {
      const prj = req.params.prj;
      if (projectBusy?.(prj)) throw new StoreError(409, N_('Eine Online-Funktion läuft gerade'), { code: 'onlineBusy' });
      const grace = app.locals.closeGraceMs ?? 1500;
      const max = app.locals.closeMaxMs ?? 3000;
      const holder = projects.editHolder(prj);
      const started = Date.now();
      if (holder && holder.win !== windowOf(req)) await sleep(grace);
      while (writesRunning?.(prj) > 0 && Date.now() - started < max) await sleep(25);
      if (projectBusy?.(prj)) throw new StoreError(409, N_('Eine Online-Funktion läuft gerade'), { code: 'onlineBusy' });
      await projects.stopPrepare?.(prj);
      const win = projects.editHolder(prj)?.win;
      const state = projects.lockProject(prj, { closed: true });
      if (win) projects.noteClosed(prj, win);
      app.locals.projectConnections?.forget(prj);
      app.locals.events?.send('projectClosed', { prj });
      res.json(state);
    } catch (e) { sendError(req, res, e); }
  });
  app.post(P, json, async (req, res) => {
    try {
      const created = projects.createProject(req.body ?? {}, { t: req.t, etsSchema: req.body?.etsSchema });
      await projects.ensureMaster(created.id);
      res.status(201).json(created);
    } catch (e) { sendError(req, res, e); }
  });

  const importChoice = (body) => ({
    ...(typeof body?.mode === 'string' && body.mode !== '' && { mode: body.mode }),
    ...(typeof body?.target === 'string' && body.target !== '' && { target: body.target }),
  });
  const guardOverwrite = (req) => {
    const c = importChoice(req.body);
    if (c.mode === 'overwrite' && c.target && projects.exists(c.target)) projects.guardEdit(c.target, windowOf(req));
  };
  const sourceOf = (file) => (file.upload ? { upload: file.upload } : { buffer: file.buffer });
  app.post(`${P}/import`, diskUpload.single('file'), async (req, res) => {
    try {
      if (!req.file) throw new StoreError(400, 'Keine Datei empfangen.');
      guardOverwrite(req);
      const fileName = Buffer.from(req.file.originalname, 'latin1').toString('utf8');
      const password = typeof req.body?.password === 'string' && req.body.password !== '' ? req.body.password : undefined;
      const release = imports.acquire();
      if (!release) throw new StoreError(409, 'Es laufen bereits zwei Importe – bitte warten, bis einer fertig ist.', { code: 'importBusy' });
      let done;
      try {
        done = await importKnxproj({ projects, ...sourceOf(req.file), password, fileName, t: req.t, raiseOld: true, log: (m) => console.log(m), ...importChoice(req.body) });
      } finally { release(); }
      res.status(201).json({ project: done.project, report: translateReport(done.report, req.t) });
    } catch (e) {
      sendError(req, res, e);
    } finally {
      req.file?.upload?.remove();
    }
  });
  app.post(`${P}/import/jobs`, diskUpload.single('file'), handle((req, res) => {
    if (!req.file) throw new StoreError(400, 'Keine Datei empfangen.');
    const source = sourceOf(req.file);
    let started = false;
    try {
      guardOverwrite(req);
      const fileName = Buffer.from(req.file.originalname, 'latin1').toString('utf8');
      const password = typeof req.body?.password === 'string' && req.body.password !== '' ? req.body.password : undefined;
      const t = req.t;
      const choice = importChoice(req.body);
      const release = imports.acquire();
      if (!release) throw new StoreError(409, 'Es laufen bereits zwei Importe – bitte warten, bis einer fertig ist.', { code: 'importBusy' });
      const job = importJobs.start(({ progress, signal }) => importKnxproj({ projects, ...source, password, fileName, t, raiseOld: true, progress, signal, log: (m) => console.log(m), ...choice })
        .catch((e) => { if (!(e instanceof StoreError)) console.error(e); throw e; })
        .finally(() => { release(); source.upload?.remove(); }),
      { id: jobWish(req), tag: jobTag(req, { scope: 'window', meta: { fileName, size: req.file.size, mode: choice.mode ?? null, target: choice.target ?? null } }) });
      started = true;
      res.status(202).json({ ...importJobs.view(job), server: serverId });
    } finally {
      if (!started) source.upload?.remove();
    }
  }));
  jobRoutes(app, { path: `${P}/import/jobs`, jobs: importJobs, match: () => true, serverId, notFound: N_('Import nicht gefunden – möglicherweise wurde der Server neu gestartet.'),
    done: (v, job, req) => (job.result ? { ...v, project: job.result.project, report: translateReport(job.result.report, req.t) } : v),
    busy: N_('Das Projekt wird bereits gespeichert – Abbrechen ist nicht mehr möglich.') });
  const exportToFile = async (opts) => {
    const w = exportFiles?.writer();
    try {
      const out = await exportKnxproj({ ...opts, relieve: true, ...(w && { sink: w }) });
      const file = w ? w.end() : null;
      if (file) setTimeout(() => file.remove(), 15 * 60 * 1000).unref?.();
      return { ...out, file };
    } catch (e) { w?.abort(); throw e; }
  };
  const deliver = deliverFile;
  app.post(`${P}/:prj/export`, json, async (req, res) => {
    let release = null;
    try {
      release = exportLock?.hold(req.params.prj);
      const out = await exportToFile({ projects, catalog, prj: req.params.prj, t: req.t, log: (m) => console.log(m) });
      release?.(); release = null;
      const { fileName, report } = out;
      const pd = translateExportReport(report, req.t).productData;
      const lines = [...pd.manufacturers, ...(pd.master ? [pd.master] : [])].slice(0, 30).map(({ state, message }) => ({ state, message }));
      res.set({ 'Content-Type': 'application/octet-stream', 'Content-Disposition': attachmentHeader(fileName), 'Cache-Control': 'no-store', 'X-OpenKNX-Export-Report': encodeURIComponent(JSON.stringify(lines)) });
      deliver(res, out);
    } catch (e) {
      sendError(req, res, e);
    } finally { release?.(); }
  });
  app.post(`${P}/:prj/share`, json, async (req, res) => {
    try {
      const body = req.body ?? {};
      const devices = Array.isArray(body.devices) ? body.devices.filter((d) => typeof d === 'string') : [];
      const stamped = shareFullName(body.name, req.t(SHARE_NAME));
      const out = await exportToFile({ projects, catalog, prj: req.params.prj, share: { devices, name: stamped, anonymize: { names: body.omitNames === true, renumber: body.renumber === true } }, t: req.t, log: (m) => console.log(m) });
      const { fileName, report } = out;
      const tr = translateExportReport(report, req.t);
      const info = { ...report.share, warnings: tr.warnings.slice(0, 30).map((w) => w.message) };
      res.set({ 'Content-Type': 'application/octet-stream', 'Content-Disposition': attachmentHeader(fileName), 'Cache-Control': 'no-store', 'X-OpenKNX-Share-Report': encodeURIComponent(JSON.stringify(info)) });
      deliver(res, out);
    } catch (e) {
      sendError(req, res, e);
    }
  });
  const exportOptions = {
    done: (v, job, req) => ({ ...v, fileName: job.result.fileName, size: job.result.size, report: job.result.reportOf(req.t) }),
    internal: (req) => ({ status: 500, error: req.t('Die Datei konnte nicht erzeugt werden.'), code: 'internal' }),
  };
  const exportReportOf = (report) => (t) => {
    const pd = translateExportReport(report, t).productData;
    return [...pd.manufacturers, ...(pd.master ? [pd.master] : [])].filter((x) => x.message).slice(0, 30).map(({ state, message }) => ({ state, message }));
  };
  const shareReportOf = (report) => (t) => ({ ...report.share, warnings: translateExportReport(report, t).warnings.slice(0, 30).map((w) => w.message) });
  for (const kind of ['export', 'share']) {
    app.post(`${P}/:prj/${kind}/jobs`, json, handle((req, res) => {
      const prj = req.params.prj;
      projects.getProject(prj);
      const body = req.body ?? {};
      const t = req.t;
      const share = kind === 'share'
        ? { devices: Array.isArray(body.devices) ? body.devices.filter((d) => typeof d === 'string') : [], name: shareFullName(body.name, t(SHARE_NAME)), anonymize: { names: body.omitNames === true, renumber: body.renumber === true } }
        : null;
      if (share && !share.devices.length) throw new StoreError(400, 'Keine Geräte zum Teilen gewählt.', { code: 'noDevices' });
      const release = kind === 'export' ? exportLock?.hold(prj) : null;
      const job = exportJobs.start(async ({ progress, signal }) => {
        const out = await exportToFile({ projects, catalog, prj, share, progress, signal, t, log: (m) => console.log(m) }).catch((e) => { if (!(e instanceof StoreError)) console.error(e); throw e; });
        return { buffer: out.buffer, file: out.file, fileName: out.fileName, size: out.size, reportOf: (kind === 'share' ? shareReportOf : exportReportOf)(out.report) };
      }, { id: jobWish(req), tag: jobTag(req, { scope: 'window', project: prj, meta: { purpose: kind } }) });
      job.settled.finally(() => release?.());
      job.kind = kind;
      job.prj = prj;
      res.status(202).json(exportJobs.view(job));
    }));
    jobRoutes(app, {
      path: `${P}/:prj/${kind}/jobs`, jobs: exportJobs, match: (job, req) => job.kind === kind && job.prj === req.params.prj, ...exportOptions,
      afterGet: (findExportJob) => {
        app.get(`${P}/:prj/${kind}/jobs/:job/file`, (req, res) => {
          const job = findExportJob(req, res);
          if (!job) return;
          if (job.state !== 'done') return res.status(409).json({ error: req.t('Die Datei ist noch nicht fertig.'), code: 'notReady' });
          const { buffer, file, fileName, size } = job.result;
          if (!buffer && !file) return res.status(404).json({ error: req.t('Die Datei wurde schon abgeholt.'), code: 'fileGone' });
          res.set({ 'Content-Type': 'application/octet-stream', 'Content-Disposition': attachmentHeader(fileName), 'Cache-Control': 'no-store' });
          deliver(res, { buffer, file, size }, { keep: true });
        });
      },
      onDelete: (req, res, job, out) => {
        exportJobs.cancel(job.id);
        if (job.state !== 'running') freeExportResult(job);
        res.status(job.state === 'running' ? 202 : 200).json(out(req, job));
      },
    });
  }
}

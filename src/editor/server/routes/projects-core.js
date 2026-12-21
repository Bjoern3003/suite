import express from 'express';
import { handle, sendError, sendConditionalJson, pageOf, CONTENT_HEADERS, NO_CACHE, jobTag } from './kit.js';
import { StoreError } from '../store/projects.js';
import { COVER_MAX, COVER_UPLOAD_EXTS } from '../../../shared/core/image-type.js';
import { jobOut, jobRoutes } from './jobs.js';

export function coreRoutes({ app, json, P, projects, upload, lastValues, startOut, prepareJobs }) {
  const withBackboneKeyed = (prj, p) => ({ ...p, backboneKeyed: !!projects.backboneKeyOf(prj) });
  app.get(`${P}/:prj/cover`, handle((req, res) => {
    const c = projects.getCover(req.params.prj);
    if (!c) return res.status(404).json({ error: req.t('Das Projekt hat kein Projektbild.') });
    res.set({ 'Cache-Control': NO_CACHE, ...CONTENT_HEADERS }).type(c.type).send(c.data);
  }));
  const coverBody = express.raw({ type: () => true, limit: COVER_MAX });
  app.put(`${P}/:prj/cover`, (req, res, next) => coverBody(req, res, (e) => {
    if (!e) return next();
    if (e.type === 'entity.too.large') return res.status(413).json({ error: req.t('Das Projektbild ist zu groß (höchstens 20 MiB).') });
    return res.status(400).json({ error: req.t('Keine Datei empfangen.') });
  }), handle((req, res) => {
    const prj = req.params.prj;
    const body = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
    const cover = projects.setCover(prj, body, { touch: true, types: COVER_UPLOAD_EXTS });
    res.json({ cover, coverTag: projects.coverTag(prj) });
  }));
  app.delete(`${P}/:prj/cover`, handle((req, res) => {
    projects.setCover(req.params.prj, null, { touch: true });
    res.json({ cover: null, coverTag: null });
  }));
  app.get(`${P}/:prj`, handle((req, res) => {
    const p = projects.getProject(req.params.prj);
    sendConditionalJson(req, res, withBackboneKeyed(req.params.prj, p));
  }));
  app.get(`${P}/:prj/view`, handle((req, res) => res.json(projects.getProjectView(req.params.prj))));
  app.put(`${P}/:prj/view`, express.json({ limit: '300kb', type: () => true }), handle((req, res) => res.json(projects.putProjectView(req.params.prj, req.body))));
  const PREPARE_WAIT_MS = 1500;
  const preparing = new Map();
  if (prepareJobs) {
    const prepareOut = jobOut(prepareJobs);
    const planning = new Map();
    app.post(`${P}/:prj/prepare`, handle(async (req, res) => {
      const prj = req.params.prj;
      const running = preparing.get(prj);
      if (running?.state === 'running') return res.set('Cache-Control', 'no-store').json(prepareOut(req, running));
      let p = planning.get(prj);
      const own = !p;
      if (own) { p = projects.preparePlan(prj); planning.set(prj, p); }
      let plan;
      try { plan = await p; } finally { if (own) planning.delete(prj); }
      const now = preparing.get(prj);
      if (now?.state === 'running') return res.set('Cache-Control', 'no-store').json(prepareOut(req, now));
      if (!plan) return res.set('Cache-Control', 'no-store').json({ state: 'ready' });
      const job = startOut(prepareJobs, ({ progress, signal }) => projects.runPrepare(prj, plan, { progress, signal }), { tag: jobTag(req, { scope: 'project', project: prj }) });
      job.prj = prj;
      preparing.set(prj, job);
      job.settled.finally(() => { if (preparing.get(prj) === job) preparing.delete(prj); });
      app.locals.events?.send('projectPrepare', { prj, job: job.id, from: pageOf(req) });
      let timer;
      await Promise.race([job.settled.catch(() => {}), new Promise((resolve) => { timer = setTimeout(resolve, app.locals.prepareWaitMs ?? PREPARE_WAIT_MS); })]);
      clearTimeout(timer);
      if (job.state === 'running') return res.status(202).set('Cache-Control', 'no-store').json(prepareOut(req, job));
      res.set('Cache-Control', 'no-store').json(prepareOut(req, job));
    }));
    jobRoutes(app, { path: `${P}/:prj/prepare/jobs`, jobs: prepareJobs });
  }
  app.patch(`${P}/:prj`, json, handle((req, res) => { const out = withBackboneKeyed(req.params.prj, projects.updateProject(req.params.prj, req.body ?? {})); if (req.body?.archived === true) lastValues.drop(req.params.prj); res.json(out); }));
  const WAIT_PREPARE_MS = 5000;
  app.delete(`${P}/:prj`, handle(async (req, res) => {
    const job = preparing.get(req.params.prj);
    if (job?.state === 'running') {
      prepareJobs.cancel(job.id);
      await projects.stopPrepare?.(req.params.prj);
      let timer;
      await Promise.race([job.settled.catch(() => {}), new Promise((resolve) => { timer = setTimeout(resolve, WAIT_PREPARE_MS); })]);
      clearTimeout(timer);
    }
    await projects.stopPrepare?.(req.params.prj);
    const out = projects.removeProject(req.params.prj); lastValues.drop(req.params.prj); app.locals.projectConnections?.forget(req.params.prj); res.json(out); }));
  app.get(`${P}/:prj/last-values`, handle((req, res) => { if (req.query.watch === '1') lastValues.watch(req.params.prj); res.json(lastValues.get(req.params.prj, req.query.since === undefined ? null : req.query.since, req.query.epoch === undefined ? null : String(req.query.epoch))); }));
  app.delete(`${P}/:prj/last-values`, handle((req, res) => res.json({ cleared: lastValues.clear(req.params.prj) })));
  app.post(`${P}/:prj/duplicate`, json, async (req, res) => {
    try { res.status(201).json(await projects.duplicateProject(req.params.prj, req.body ?? {})); } catch (e) { sendError(req, res, e); }
  });

  app.get(`${P}/:prj/catalog`, handle((req, res) => sendConditionalJson(req, res, projects.listCatalog(req.params.prj))));
  app.post(`${P}/:prj/catalog`, upload.single('file'), express.json({ limit: '1mb' }), handle((req, res) => {
    const body = req.body ?? {};
    const replace = body.replace === true || body.replace === '1' || body.replace === 'true';
    const text = (v) => (typeof v === 'string' && v ? v : null);
    let r;
    if (req.file) {
      const fileName = Buffer.from(req.file.originalname, 'latin1').toString('utf8');
      r = projects.addToCatalog(req.params.prj, { buffer: req.file.buffer, fileName, replace, t: req.t });
      if (r.isNew) projects.adoptKnxprodMaster(req.file.buffer);
    } else if (body.pid !== undefined) {
      r = projects.addToCatalog(req.params.prj, { pid: body.pid, appId: text(body.appId), item: text(body.item), replace, t: req.t });
    } else {
      throw new StoreError(400, 'Keine Datei und keine Produktkennung (pid) empfangen.');
    }
    res.status(r.isNew ? 201 : 200).json(r);
  }));
  app.post(`${P}/:prj/catalog/cleanup`, handle((req, res) => res.json(projects.cleanupCatalog(req.params.prj))));
  app.delete(`${P}/:prj/catalog/:pid`, handle((req, res) => res.json(projects.removeFromCatalog(req.params.prj, req.params.pid, { batch: req.get('X-OpenKNX-Batch') ?? undefined }))));
  app.get(`${P}/:prj/catalog/:pid/hardware`, handle((req, res) => res.json(projects.catalogHardware(req.params.prj, req.params.pid, String(req.query.appId ?? '')))));
  app.post(`${P}/:prj/catalog/:pid/global`, handle((req, res) => res.json(projects.catalogToGlobal(req.params.prj, req.params.pid))));
}

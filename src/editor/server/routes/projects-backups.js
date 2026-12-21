import path from 'node:path';
import { handle, windowOf, CONTENT_HEADERS, jobTag, jobWish } from './kit.js';
import { attachmentHeader } from '../../../shared/core/download.js';
import { jobRoutes, internalFailure } from './jobs.js';
import { StoreError, ID_RE } from '../store/projects.js';
import { N_ } from '../../../shared/core/i18n.js';

export function backupRoutes({ app, json, P, projects, startOut, restoreJobs, upgradeJobs, projectBusy, writesRunning }) {
  const withMessages = (list, t) => ({ ...list, backups: list.backups.map((b) => (b.notes ? { ...b, notes: b.notes.map((n) => ({ ...n, message: n.text ? t(n.text, n.params ?? undefined) : null })) } : b)) });
  app.get(`${P}/:prj/snapshots`, handle((req, res) => res.json(withMessages(projects.listSnapshots(req.params.prj), req.t))));
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const startUpgrade = handle(async (req, res) => {
    const prj = req.params.prj;
    const to = req.body?.to ?? undefined;
    const { to: target } = projects.upgradeCheck(prj, to);
    const opts = { id: jobWish(req), tag: jobTag(req, { scope: 'window', project: prj, meta: { to: target } }) };
    if (projectBusy?.(prj)) throw new StoreError(409, N_('Eine Online-Funktion läuft gerade'), { code: 'onlineBusy' });
    const started = Date.now();
    const max = app.locals.closeMaxMs ?? 3000;
    while ((writesRunning?.(prj) ?? 0) > 1 && Date.now() - started < max) await sleep(25);
    await projects.stopPrepare?.(prj);
    projects.upgradeCheck(prj, to);
    if (projectBusy?.(prj)) throw new StoreError(409, N_('Eine Online-Funktion läuft gerade'), { code: 'onlineBusy' });
    const win = projects.editHolder(prj)?.win;
    projects.lockProject(prj, { keepKey: true });
    if (win) projects.noteClosed(prj, win);
    app.locals.projectConnections?.forget(prj);
    const t = req.t;
    const events = app.locals.events;
    const dropIfLocked = () => { try { if (projects.lockState(prj).locked) app.locals.programQueue?.dropProject(prj); } catch { } };
    const job = startOut(upgradeJobs, ({ progress }) => {
      const run = projects.upgradeSchema(prj, { t, progress, to, close: true });
      events?.send('projectUpgrade', { prj, state: 'start' });
      return run.then((r) => { dropIfLocked(); events?.send('projectUpgrade', { prj, state: 'end', ok: true }); return r; })
        .catch((e) => { dropIfLocked(); events?.send('projectUpgrade', { prj, state: 'end', ok: !!(e?.upgradeCommitted || e?.extra?.committed) }); if (!(e instanceof StoreError)) console.error(e); throw e; });
    }, opts);
    job.prj = prj;
    job.cancellable = false;
    res.status(202).json(upgradeJobs.view(job));
  });
  app.post(`${P}/:prj/upgrade-schema`, json, startUpgrade);
  app.post(`${P}/:prj/upgrade-ets6`, json, startUpgrade);
  jobRoutes(app, { path: `${P}/:prj/upgrade/jobs`, jobs: upgradeJobs, cancel: false, busy: N_('Das Schema wird bereits angehoben – Abbrechen ist nicht möglich.'),
    internal: (req, e) => ({ ...internalFailure(req, e), ...(e?.upgradeCommitted && { committed: true }) }) });
  app.post(`${P}/:prj/backups`, json, handle(async (req, res) => res.status(201).json(await projects.createBackup(req.params.prj, req.body ?? {}))));
  app.delete(`${P}/:prj/checkpoints/:id`, handle((req, res) => res.json(projects.removeCheckpoint(req.params.prj, req.params.id))));
  app.post(`${P}/:prj/snapshots/:kind/:id/restore/jobs`, json, handle((req, res) => {
    const { prj, kind, id } = req.params;
    const job = startOut(restoreJobs, ({ progress, signal }) => projects.restoreSnapshot(prj, { kind, id }, { progress, signal })
      .catch((e) => { if (!(e instanceof StoreError)) console.error(e); throw e; }), { id: jobWish(req), tag: jobTag(req, { scope: 'window', project: prj, meta: { kind, id } }) });
    job.prj = prj;
    res.status(202).json(restoreJobs.view(job));
  }));
  jobRoutes(app, { path: `${P}/:prj/restore/jobs`, jobs: restoreJobs, busy: N_('Das Projekt wird bereits zurückgesetzt – Abbrechen ist nicht mehr möglich.') });
  const guardBackup = (req) => { if (ID_RE.test(req.params.aprj) && projects.exists(req.params.aprj)) projects.guardEdit(req.params.aprj, windowOf(req)); };
  app.get('/api/backups/:aprj/:id/file', handle((req, res) => {
    const f = projects.backupFile(req.params.aprj, req.params.id);
    res.set({ 'Content-Type': 'application/octet-stream', 'Content-Disposition': attachmentHeader(f.file), 'Cache-Control': 'no-store', ...CONTENT_HEADERS })
      .sendFile(path.basename(f.path), { root: path.dirname(f.path), dotfiles: 'allow' });
  }));
  app.delete('/api/backups/:aprj/:id', handle((req, res) => guardBackup(req) ?? res.json(projects.removeBackup(req.params.aprj, req.params.id))));
}

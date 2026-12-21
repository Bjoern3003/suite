import { StoreError } from '../store/projects.js';
import { N_ } from '../../../shared/core/i18n.js';

export const NOT_FOUND = N_('Auftrag nicht gefunden – möglicherweise wurde der Server neu gestartet.');

export const internalFailure = (req, e) => ({ status: 500, error: req.t('Interner Fehler: {detail}', { detail: String(e?.message ?? e) }) });

export function jobOut(jobs, { done = (v, job) => ({ ...v, ...job.result }), internal = internalFailure } = {}) {
  return (req, job) => {
    const v = jobs.view(job);
    if (job.state === 'done') return done(v, job, req);
    if (job.state === 'error' || job.state === 'cancelled') {
      const e = job.error;
      if (e instanceof StoreError) return { ...v, status: e.status, error: e.translate(req.t), ...e.extra };
      return { ...v, ...internal(req, e) };
    }
    return v;
  };
}

export function jobRoutes(app, { path, jobs, match = (job, req) => job.prj === req.params.prj, notFound = NOT_FOUND, done, internal, busy, cancel = true, onDelete, afterGet, serverId }) {
  const out0 = jobOut(jobs, { done, internal });
  const out = serverId ? (req, job) => ({ ...out0(req, job), server: serverId }) : out0;
  const find = (req, res) => {
    const job = jobs.get(req.params.job);
    if (!job || !match(job, req)) {
      res.status(404).json({ error: req.t(notFound), code: 'jobNotFound', ...(serverId && { server: serverId }) });
      return null;
    }
    return job;
  };
  app.get(`${path}/:job`, (req, res) => {
    const job = find(req, res);
    if (job) res.set('Cache-Control', 'no-store').json(out(req, job));
  });
  afterGet?.(find, out);
  app.delete(`${path}/:job`, (req, res) => {
    const job = find(req, res);
    if (!job) return;
    if (onDelete) return onDelete(req, res, job, out);
    if (job.state === 'running' && (!cancel || !job.cancellable)) {
      return res.status(409).json({ error: req.t(busy), code: 'notCancellable' });
    }
    if (!cancel) return res.json(out(req, job));
    jobs.cancel(job.id);
    res.status(job.state === 'running' ? 202 : 200).json(out(req, job));
  });
}

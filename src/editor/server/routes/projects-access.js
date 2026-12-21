import fs from 'node:fs';
import path from 'node:path';
import { handle, sendError, jobTag, jobWish } from './kit.js';
import { jobRoutes } from './jobs.js';
import { StoreError } from '../store/projects.js';
import { N_ } from '../../../shared/core/i18n.js';
import { createAttemptLimiter } from '../../../shared/server/access/attempt-limiter.js';
import { refusal } from '../../../shared/server/access/password-gate.js';
import { openVaultAsync, VaultError } from '../../../shared/server/vault.js';
import { dataLayout } from '../../../shared/repo/data-layout.mjs';

export function accessRoutes({ app, json, P, projects, startOut, passwordJobs, dataDir, authNow }) {
  const pwLimit = createAttemptLimiter({ now: authNow });
  const pwBusy = new Set();
  const throttled = (ms) => {
    const f = refusal({ state: 'blocked', retryMs: ms });
    return new StoreError(429, f.text, { code: f.code, retryAfter: f.retryAfter }, f.params);
  };
  async function withPasswordLimit(prj, password, run) {
    if (typeof password !== 'string' || password === '') return run();
    const wait = pwLimit.retryMs(prj);
    if (wait > 0) throw throttled(wait);
    if (pwBusy.has(prj)) throw throttled(1000);
    pwBusy.add(prj);
    let meta = null;
    try {
      try { meta = JSON.parse(await fs.promises.readFile(path.join(dataLayout(dataDir).editor.projects, prj, 'vault.json'), 'utf8')); } catch { }
      if (meta) {
        let cipher = null;
        try { cipher = await openVaultAsync(meta, password); } catch (e) { if (!(e instanceof VaultError)) throw e; meta = null; }
        if (meta && !cipher) { pwLimit.fail(prj); throw new StoreError(400, 'Falsches Passwort.', { code: 'wrongPassword' }); }
        if (meta) pwLimit.reset(prj);
      }
    } finally { if (meta) pwBusy.delete(prj); }
    if (meta) return run();
    try {
      const r = await run();
      pwLimit.reset(prj);
      return r;
    } catch (e) {
      if (e instanceof StoreError && e.extra?.code === 'wrongPassword') pwLimit.fail(prj);
      throw e;
    } finally { pwBusy.delete(prj); }
  }
  const sendPwError = (req, res, e) => {
    if (e instanceof StoreError && e.extra?.retryAfter) res.set('Retry-After', String(e.extra.retryAfter));
    return sendError(req, res, e);
  };
  app.get(P, handle((req, res) => res.json(projects.listProjects())));

  app.post(`${P}/:prj/unlock`, json, async (req, res) => {
    try {
      const { password } = req.body ?? {};
      res.json(await withPasswordLimit(req.params.prj, password, () => projects.unlockProject(req.params.prj, { password })));
    } catch (e) { sendPwError(req, res, e); }
  });
  const dropIfLocked = (prj) => { try { if (projects.lockState(prj).locked) app.locals.programQueue?.dropProject(prj); } catch { } };
  app.post(`${P}/:prj/password`, json, async (req, res) => {
    try {
      const { password, newPassword } = req.body ?? {};
      res.json(await withPasswordLimit(req.params.prj, password, () => projects.setPassword(req.params.prj, { password: password ?? undefined, newPassword: newPassword ?? undefined })));
    } catch (e) { dropIfLocked(req.params.prj); sendPwError(req, res, e); }
  });
  app.post(`${P}/:prj/password/jobs`, json, handle((req, res) => {
    const { password, newPassword } = req.body ?? {};
    const prj = req.params.prj;
    const args = { password: password ?? undefined, newPassword: newPassword ?? undefined };
    const job = startOut(passwordJobs, ({ progress, signal }) => {
      progress({ step: 'check' });
      return withPasswordLimit(prj, password, () => projects.setPassword(prj, args, { progress, signal }))
        .catch((e) => { dropIfLocked(prj); if (!(e instanceof StoreError)) console.error(e); throw e; });
    }, { id: jobWish(req), tag: jobTag(req, { scope: 'window', project: prj, meta: { mode: args.newPassword ? (args.password ? 'change' : 'set') : 'remove' } }) });
    job.prj = prj;
    res.status(202).json(passwordJobs.view(job));
  }));
  jobRoutes(app, { path: `${P}/:prj/password/jobs`, jobs: passwordJobs, busy: N_('Das Passwort wird bereits umgestellt – Abbrechen ist nicht mehr möglich.') });
}

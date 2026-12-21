import express from 'express';
import { N_ } from '../../../shared/core/i18n.js';
import { ViewError, VIEW_LIMITS, viewChangeOf } from '../../../shared/server/view-store.js';
import { sendError } from './kit.js';

const BODY_LIMIT = VIEW_LIMITS.bytes * 2;

export function viewRoutes(app, { store, onChange = () => {} }) {
  const notify = (change) => { try { onChange(change); } catch { } };
  const json = express.json({ limit: BODY_LIMIT, type: 'application/json' });
  const run = (fn) => (req, res) => {
    try { fn(req, res); } catch (e) {
      if (e instanceof ViewError) return res.status(e.status).json({ error: e.translate(req.t), code: e.code });
      return sendError(req, res, e);
    }
  };
  app.get('/api/view', run((req, res) => {
    res.set('Cache-Control', 'no-store');
    if (!store.ensureLoaded()) throw new ViewError(503, N_('Die Ansicht konnte nicht gelesen werden'), 'notRead');
    res.json({ entries: store.entries(), adopted: store.adopted });
  }));
  app.patch('/api/view', json, run((req, res) => {
    const body = req.body;
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new ViewError(400, N_('Die Anfrage muss ein JSON-Objekt sein'));
    const delta = store.patch({ set: body.set ?? {}, remove: body.remove ?? [], from: body.from, supersedes: body.supersedes });
    if (delta) notify(viewChangeOf(body, delta));
    res.json({ ok: true });
  }));
  app.post('/api/view/adopt', json, run((req, res) => {
    const r = store.adopt(req.body?.entries);
    if (r.changed) notify({ set: r.added });
    res.json({ entries: r.entries, adopted: r.adopted });
  }));
}

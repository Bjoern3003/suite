import express from 'express';
import { InterfaceAddressError } from '../../../shared/server/knxip/interface-address.js';
import { windowOf } from '../routes/kit.js';

export function interfaceAddressRoutes(app, { service }) {
  const json = express.json({ limit: '16kb', type: 'application/json' });
  const fail = (req, res, e) => {
    if (e instanceof InterfaceAddressError) return res.status(e.status).json({ error: e.translate(req.t), ...e.extra });
    if (e?.status && e.translate) return res.status(e.status).json({ error: e.translate(req.t), ...(e.extra ?? {}) });
    return res.status(500).json({ error: req.t('Interner Fehler: {detail}', { detail: String(e?.message ?? e) }) });
  };
  app.get('/api/diagnostics/interface-address', async (req, res) => {
    const project = typeof req.query.project === 'string' && req.query.project && req.query.project.length <= 200 ? req.query.project : null;
    try { res.json(await service.read({ key: req.query.key, project, window: windowOf(req) })); } catch (e) { fail(req, res, e); }
  });
  app.put('/api/diagnostics/interface-address', json, async (req, res) => {
    try { res.json(await service.write(req.body, { window: windowOf(req) })); } catch (e) { fail(req, res, e); }
  });
}

import { windowOf } from './kit.js';
import { NOT_FOUND } from './jobs.js';

export function operationRoutes(app, { operations, serverId }) {
  app.get('/api/operations', (req, res) => {
    res.set('Cache-Control', 'no-store').json({ server: serverId, operations: operations.list({ window: windowOf(req) }) });
  });
  app.post('/api/operations/:kind/:job/ack', (req, res) => {
    if (!operations.ack(req.params.kind, req.params.job, { window: windowOf(req) })) {
      return res.status(404).json({ error: req.t(NOT_FOUND), code: 'jobNotFound' });
    }
    res.status(204).end();
  });
}

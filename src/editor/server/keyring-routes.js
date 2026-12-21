import express from 'express';
import { attachmentHeader } from '../../shared/core/download.js';
import { KEYRING_ROUTES, KEYRING_BODY_LIMIT, keyringFailure } from '../../shared/server/knx-secure/keyring-http.js';

export function keyringRoutes(app, api) {
  app.use('/api/keyring', (req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });
  const json = express.json({ limit: KEYRING_BODY_LIMIT, type: 'application/json' });
  for (const r of KEYRING_ROUTES) {
    const handler = (req, res) => {
      res.set('Cache-Control', 'no-store');
      try {
        const out = r.run(api, req.body, req.params);
        if (r.file) {
          res.set({ 'Content-Type': 'application/octet-stream', 'Content-Disposition': attachmentHeader(out.filename) });
          res.send(out.bytes);
        } else res.status(r.status).json(out);
      } catch (e) {
        const f = keyringFailure(e, req.t);
        if (f.headers) res.set(f.headers);
        res.status(f.status).json(f.body);
      }
    };
    app[r.method.toLowerCase()](r.path, ...(r.body ? [json] : []), handler);
  }
}

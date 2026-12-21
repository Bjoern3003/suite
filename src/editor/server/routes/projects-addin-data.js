import express from 'express';
import { handle } from './kit.js';
import { StoreError } from '../store/projects.js';
import { N_ } from '../../../shared/core/i18n.js';
import { ADDIN_APP_MAX_BYTES, ADDIN_APP_MAX_ENTRIES, ADDIN_ENTRY_MAX_BYTES } from '../../../shared/core/addin-data.js';

const B64 = /^[A-Za-z0-9+/]*={0,2}$/;
function bytesOf(text) {
  if (typeof text !== 'string' || text.length > Math.ceil(ADDIN_ENTRY_MAX_BYTES / 3) * 4 || text.length % 4 || !B64.test(text)) throw new StoreError(400, N_('Ungültige Daten.'), { code: 'invalid' });
  return Buffer.from(text, 'base64');
}

export function addinDataRoutes({ app, P, projects }) {
  const base = `${P}/:prj/addin-data/:addinId`;
  const entryBody = express.json({ limit: Math.ceil(ADDIN_ENTRY_MAX_BYTES * 1.4) + 4096, type: 'application/json' });
  const batchBody = express.json({ limit: Math.ceil(ADDIN_APP_MAX_BYTES * 1.4) + 65536, type: 'application/json' });
  const noStore = (res) => res.set('Cache-Control', 'no-store');

  app.get(base, handle((req, res) => noStore(res).json(projects.listAddinData(req.params.prj, req.params.addinId))));
  app.get(`${base}/:name`, handle((req, res) => {
    const bytes = projects.getAddinData(req.params.prj, req.params.addinId, req.params.name);
    if (!bytes) throw new StoreError(404, N_('Eintrag nicht gefunden.'), { code: 'notFound' });
    noStore(res).json({ data: Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('base64') });
  }));
  app.put(`${base}/:name`, entryBody, handle((req, res) => {
    res.json(projects.setAddinData(req.params.prj, req.params.addinId, req.params.name, bytesOf(req.body?.data)));
  }));
  app.delete(`${base}/:name`, handle((req, res) => res.json({ ok: true, deleted: projects.deleteAddinData(req.params.prj, req.params.addinId, req.params.name) })));
  app.post(base, batchBody, handle((req, res) => {
    const ops = req.body?.ops;
    if (!Array.isArray(ops) || !ops.length || ops.length > ADDIN_APP_MAX_ENTRIES) throw new StoreError(400, N_('Ungültige Daten.'), { code: 'invalid' });
    const list = ops.map((o) => {
      if (o?.delete === true) return { name: o.name, delete: true };
      return { name: o.name, data: bytesOf(o.data) };
    });
    res.json(projects.batchAddinData(req.params.prj, req.params.addinId, list));
  }));
}

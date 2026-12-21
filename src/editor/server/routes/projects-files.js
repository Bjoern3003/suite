import { handle, CONTENT_HEADERS } from './kit.js';
import { productRoutes } from './products.js';
import { StoreError } from '../store/projects.js';
import { N_ } from '../../../shared/core/i18n.js';
import { attachmentHeader } from '../../../shared/core/download.js';

export function fileRoutes({ app, json, P, projects, upload }) {
  app.get(`${P}/:prj/etsapps`, handle((req, res) => res.json(projects.listEtsApps(req.params.prj))));
  app.get(`${P}/:prj/attachments`, handle((req, res) => res.set('Cache-Control', 'no-store').json(projects.listAttachments(req.params.prj))));
  app.get(`${P}/:prj/attachments/:name`, handle((req, res) => {
    const f = projects.attachmentFile(req.params.prj, req.params.name);
    if (!f) return res.status(404).json({ error: req.t('Anhang nicht gefunden.') });
    res.set({ 'Content-Type': 'application/octet-stream', 'Content-Disposition': attachmentHeader(f.name), 'Cache-Control': 'no-store', ...CONTENT_HEADERS })
      .send(Buffer.from(f.data.buffer, f.data.byteOffset, f.data.byteLength));
  }));
  app.post(`${P}/:prj/attachments`, upload.single('file'), handle((req, res) => {
    if (!req.file) throw new StoreError(400, 'Keine Datei empfangen.');
    const name = Buffer.from(req.file.originalname, 'latin1').toString('utf8');
    const overwrite = ['1', 'true'].includes(String(req.body?.overwrite ?? ''));
    const r = projects.addAttachment(req.params.prj, { name, data: req.file.buffer, overwrite });
    res.status(r.replaced ? 200 : 201).json(r);
  }));
  app.patch(`${P}/:prj/attachments/:name`, json, handle((req, res) => res.json(projects.setAttachmentComment(req.params.prj, req.params.name, req.body?.comment))));
  app.delete(`${P}/:prj/attachments/:name`, handle((req, res) => res.json(projects.removeAttachment(req.params.prj, req.params.name))));

  app.get(`${P}/:prj/etsapps/:id/icon`, handle((req, res) => {
    const f = /^[0-9a-f]{16}$/.test(req.params.id) ? projects.etsAppIcon(req.params.prj, req.params.id) : null;
    if (!f) return res.status(404).json({ error: req.t('ETS App nicht gefunden.') });
    res.set({ 'Content-Type': f.type, 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'max-age=86400' }).send(Buffer.from(f.data.buffer, f.data.byteOffset, f.data.byteLength));
  }));

  productRoutes(app, `${P}/:prj`, (req) => projects.getProduct(req.params.prj, req.params.pid, { appId: req.params.appId }), N_('Produkt oder Applikation nicht im Projektkatalog.'),
    (req, appId, lang) => projects.localizedTemplate(req.params.prj, req.params.pid, appId, lang), { templateOnly: true,
      ahead: (req, appId, lang) => projects.templatesAhead(req.params.prj, [{ pid: req.params.pid, appId, lang: typeof lang === 'string' && lang ? lang : undefined }]) });
}

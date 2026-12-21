import { iconOf, zipEntry, mime } from '../../../shared/core/knxprod.js';
import { sendError, CONTENT_HEADERS } from './kit.js';

export function productRoutes(app, base, load, missing, template, { templateOnly = false, ahead = null } = {}) {
  function findApp(req, res) {
    let p;
    try { p = load(req); } catch (e) { sendError(req, res, e); return null; }
    const a = p && p.apps.find((x) => x.id === req.params.appId);
    if (!a) { res.status(404).json({ error: req.t(missing) }); return null; }
    return { p, a };
  }

  function sendModel(req, res, f, held = null) {
    let tpl;
    try { tpl = template(req, req.params.appId, req.query.lang || f?.a.defaultLanguage); } catch (e) { return sendError(req, res, e); }
    if (!tpl) return res.status(404).json({ error: req.t(missing) });
    res.json(tpl);
    return held;
  }
  app.get(`${base}/model/:pid/:appId`, (req, res) => {
    const f = templateOnly ? null : findApp(req, res);
    if (!f && !templateOnly) return;
    let wait = null;
    try { wait = ahead?.(req, req.params.appId, req.query.lang || f?.a.defaultLanguage) ?? null; } catch { wait = null; }
    if (!wait) return sendModel(req, res, f);
    wait.then((held) => sendModel(req, res, f, held), () => sendModel(req, res, f)).catch((e) => { if (!res.headersSent) sendError(req, res, e); else console.error(e); });
  });

  app.get(`${base}/icon/:pid/:appId/:name`, (req, res) => {
    const f = findApp(req, res);
    if (!f) return;
    const ic = iconOf(f.a, req.params.name, typeof req.query.lang === 'string' ? req.query.lang : '');
    if (!ic) return res.sendStatus(404);
    res.type(ic.type).set({ 'Cache-Control': 'max-age=86400', ...CONTENT_HEADERS }).send(ic.data);
  });

  app.get(`${base}/baggage/:pid/:appId/:id`, (req, res) => {
    const f = findApp(req, res);
    if (!f) return;
    const e = zipEntry(f.p.zip, f.a.baggages[req.params.id]);
    if (!e) return res.sendStatus(404);
    res.type(mime(e.entryName)).set({ 'Cache-Control': 'max-age=86400', ...CONTENT_HEADERS }).send(e.getData());
  });

  app.get(`${base}/help/:pid/:appId/:lang/:ctx`, (req, res) => {
    const f = findApp(req, res);
    if (!f) return;
    const h = f.a.help[req.params.lang]?.[req.params.ctx];
    if (!h) return res.sendStatus(404);
    res.json(h);
  });
}

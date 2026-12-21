import { N_ } from '../../shared/core/i18n.js';
import { ViewError, VIEW_LIMITS, viewChangeOf } from '../../shared/server/view-store.js';
import { ManagedError } from '../store/managed-store.mjs';

export const VIEW_BODY_LIMIT = VIEW_LIMITS.bytes * 2;

const asManaged = (e) => (e instanceof ViewError ? new ManagedError(e.status, e.code, e.text) : e);

export function createViewRoutes({ view = null, json, readJson, onChange = () => {} } = {}) {
  const notify = (change) => { try { onChange(change); } catch { } };
  function route(req, res, path, fail) {
    if (!view || (path !== '/api/view' && path !== '/api/view/adopt')) return false;
    const run = async () => {
      try {
        if (path === '/api/view' && (req.method === 'GET' || req.method === 'HEAD')) {
          if (!view.ensureLoaded()) throw new ManagedError(503, 'notRead', N_('Die Ansicht konnte nicht gelesen werden'));
          return json(res, 200, { entries: view.entries(), adopted: view.adopted });
        }
        if (path === '/api/view' && req.method === 'PATCH') {
          const body = await readJson(req);
          if (!body || typeof body !== 'object' || Array.isArray(body)) throw new ManagedError(400, 'invalid', N_('Die Anfrage muss ein JSON-Objekt sein'));
          const delta = view.patch({ set: body.set ?? {}, remove: body.remove ?? [], from: body.from, supersedes: body.supersedes });
          if (delta) notify(viewChangeOf(body, delta));
          return json(res, 200, { ok: true });
        }
        if (path === '/api/view/adopt' && req.method === 'POST') {
          const r = view.adopt((await readJson(req))?.entries);
          if (r.changed) notify({ set: r.added });
          return json(res, 200, { entries: r.entries, adopted: r.adopted });
        }
      } catch (e) { throw asManaged(e); }
      throw new ManagedError(405, 'method', N_('Diese Methode ist hier nicht erlaubt'));
    };
    run().catch((e) => fail(res, e));
    return true;
  }
  return { route };
}

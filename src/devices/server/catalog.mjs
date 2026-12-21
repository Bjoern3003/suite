import { N_ } from '../../shared/core/i18n.js';
import { ManagedError } from '../store/managed-store.mjs';

export function createCatalogRoutes({ source, send, json, readJson }) {
  const now = source?.now ?? Date.now;
  const payload = (s) => ({ ...s, now: now(), ageMs: s.updatedAt === null ? null : Math.max(0, now() - s.updatedAt) });
  let sentDataRevision = source ? source.state().dataRevision : null;
  const off = source ? source.on((s) => {
    const include = !s.refreshing && s.dataRevision !== sentDataRevision;
    if (include) sentDataRevision = s.dataRevision;
    send('catalog', include ? { ...payload(s), dataIncluded: true } : { ...payload({ ...s, applications: null, devices: null, releases: null }), dataIncluded: false });
  }) : () => {};

  function route(req, res, path, fail) {
    if (!source || (path !== '/api/catalog' && path !== '/api/catalog/refresh')) return false;
    const run = async () => {
      if (path === '/api/catalog' && req.method === 'GET') return json(res, 200, payload(source.state()));
      if (path === '/api/catalog/refresh' && req.method === 'POST') {
        const body = await readJson(req);
        return json(res, 200, payload(await source.refresh({ force: body?.force === true })));
      }
      throw new ManagedError(405, 'method', N_('Diese Methode ist hier nicht erlaubt'));
    };
    run().catch((e) => fail(res, e));
    return true;
  }
  return { route, close: off };
}

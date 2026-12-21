import { N_ } from '../../shared/core/i18n.js';
import { ManagedError } from '../store/managed-store.mjs';
import { crossSite } from './flash.mjs';

export function createConsoleRoutes({ hub, json, readJson, network = false, access = null }) {
  function route(req, res, url, fail) {
    const m = /^\/api\/console\/(open|keys|close)$/.exec(url.pathname);
    if (!m) return false;
    const run = async () => {
      if (network && !access?.required) throw new ManagedError(403, 'noPassword', N_('Ohne Passwort im Netzbetrieb nicht erlaubt: Konsole öffnen. Bitte OPENKNX_PASSWORD setzen.'));
      if (req.method !== 'POST') throw new ManagedError(405, 'method', N_('Diese Methode ist hier nicht erlaubt'));
      if (!access && crossSite(req)) throw new ManagedError(403, 'forbiddenOrigin', N_('Anfrage von einer fremden Seite abgelehnt'));
      const body = await readJson(req);
      if (m[1] === 'open') return json(res, 200, await hub.open(typeof body?.path === 'string' ? body.path : ''));
      const id = typeof body?.id === 'string' ? body.id : '';
      if (m[1] === 'keys') { await hub.keys(id, body?.data); return json(res, 200, { ok: true }); }
      await hub.close(id, body?.reason === 'flash' ? 'flash' : 'client');
      return json(res, 200, { ok: true });
    };
    run().catch((e) => fail(res, e));
    return true;
  }
  return { route };
}

import { N_ } from '../../shared/core/i18n.js';
import { ManagedError } from '../store/managed-store.mjs';
import { ProjectError } from '../projects/editor-projects.mjs';

export function createProjectRoutes({ projects, send, json, readJson, network = false, access = null }) {
  const encryptedAllowed = !network || Boolean(access?.required);
  function route(req, res, path, fail) {
    if (!projects || (path !== '/api/projects' && path !== '/api/projects/select')) return false;
    const run = async () => {
      if (path === '/api/projects' && req.method === 'GET') {
        const selected = projects.selection();
        const rid = projects.remembered();
        const l = projects.list();
        return json(res, 200, { ...l, selected, remembered: rid, rememberedEncrypted: Boolean(rid && l.projects.find((p) => p.id === rid)?.encrypted) });
      }
      if (path === '/api/projects/select' && req.method === 'POST') {
        const body = await readJson(req);
        const id = typeof body?.id === 'string' ? body.id : null;
        const password = typeof body?.password === 'string' ? body.password : undefined;
        if (id && password !== undefined && !encryptedAllowed) throw new ManagedError(403, 'noPassword', N_('Ohne Passwort im Netzbetrieb nicht erlaubt: Das Projektpasswort würde ungeschützt übertragen. Bitte OPENKNX_PASSWORD setzen.'));
        const selected = await (projects.selectChecked ?? projects.select)(id, password);
        send('project', selected);
        return json(res, 200, { selected });
      }
      throw new ManagedError(405, 'method', N_('Diese Methode ist hier nicht erlaubt'));
    };
    run().catch((e) => fail(res, e instanceof ProjectError ? new ManagedError(e.status, e.code, e.text, e.params) : e));
    return true;
  }
  return { route, snapshot: () => (projects ? projects.selection() : null) };
}

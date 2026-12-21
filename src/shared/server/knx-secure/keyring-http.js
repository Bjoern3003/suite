import { N_, format } from '../../core/i18n.js';

const INTERNAL = N_('Interner Fehler: {detail}');
export const KEYRING_BODY_LIMIT = 2 * 1024 * 1024;

export const KEYRING_ROUTES = [
  { method: 'GET', path: '/api/keyring', body: false, status: 200, run: (api) => api.state() },
  { method: 'POST', path: '/api/keyring/unlock', body: true, status: 200, run: (api, b) => api.unlock(b) },
  { method: 'POST', path: '/api/keyring/lock', body: true, status: 200, run: (api) => api.lock() },
  { method: 'PUT', path: '/api/keyring/password', body: true, status: 200, run: (api, b) => api.setPassword(b) },
  { method: 'POST', path: '/api/keyring/interfaces', body: true, status: 201, run: (api, b) => api.addInterface(b) },
  { method: 'POST', path: '/api/keyring/management', body: true, status: 201, run: (api, b) => api.addManagement(b) },
  { method: 'PUT', path: '/api/keyring/backbone', body: true, status: 200, run: (api, b) => api.setBackbone(b) },
  { method: 'DELETE', path: '/api/keyring/entries/:id', body: false, status: 200, run: (api, b, p) => api.remove(p.id) },
  { method: 'POST', path: '/api/keyring/import', body: true, status: 200, run: (api, b) => api.importKnxkeys(b) },
  { method: 'POST', path: '/api/keyring/reset', body: true, status: 200, run: (api) => api.reset() },
  { method: 'POST', path: '/api/keyring/export', body: true, status: 200, file: true, run: (api, b) => api.exportKnxkeys(b) },
];

const compiled = KEYRING_ROUTES.map((route) => ({ route, names: [...route.path.matchAll(/:(\w+)/g)].map((m) => m[1]), re: new RegExp(`^${route.path.replace(/:\w+/g, '([^/]+)')}$`) }));
const decode = (v) => { try { return decodeURIComponent(v); } catch { return ''; } };

export function findKeyringRoute(method, pathname) {
  for (const c of compiled) {
    if (c.route.method !== method) continue;
    const m = c.re.exec(pathname);
    if (m) return { route: c.route, params: Object.fromEntries(c.names.map((n, i) => [n, decode(m[i + 1])])) };
  }
  return null;
}

export const keyringPathKnown = (pathname) => compiled.some((c) => c.re.test(pathname));

export function keyringFailure(e, t = null) {
  if (e?.name === 'KeyringError') {
    return { status: e.status, body: { error: t ? e.translate(t) : e.message, code: e.code, ...(e.field && { field: e.field }), ...(e.retryAfter && { retryAfter: e.retryAfter }), ...(!t && { text: e.text, ...(e.params && { params: e.params }) }) }, ...(e.retryAfter && { headers: { 'Retry-After': String(e.retryAfter) } }) };
  }
  const detail = String(e?.message ?? e);
  return { status: 500, body: t ? { error: t(INTERNAL, { detail }) } : { error: format(INTERNAL, { detail }), text: INTERNAL, params: { detail } } };
}

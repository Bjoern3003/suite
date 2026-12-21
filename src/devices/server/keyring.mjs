import { N_ } from '../../shared/core/i18n.js';
import { attachmentHeader } from '../../shared/core/download.js';
import { KeyringError } from '../../shared/server/knx-secure/keyring-store.js';
import { createKeyringApi } from '../../shared/server/knx-secure/keyring-api.js';
import { KEYRING_BODY_LIMIT, findKeyringRoute, keyringPathKnown, keyringFailure } from '../../shared/server/knx-secure/keyring-http.js';
import { createSecureAccessSessionApi } from '../../shared/server/knxip/secure-access-session-api.js';

const HEADERS = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' };

function send(res, status, body, headers = {}) {
  const data = Buffer.isBuffer(body) ? body : Buffer.from(JSON.stringify(body));
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': data.length, ...HEADERS, ...headers });
  res.end(data);
}

function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    if (!/^application\/json\b/i.test(req.headers['content-type'] ?? '')) return reject(new KeyringError(415, N_('Der Körper muss JSON sein (Content-Type application/json)'), 'contentType'));
    const chunks = [];
    let size = 0;
    let over = false;
    req.on('data', (c) => {
      if (over) return;
      size += c.length;
      if (size > limit) { over = true; chunks.length = 0; reject(new KeyringError(413, N_('Die Anfrage ist zu groß'), 'tooLarge')); return; }
      chunks.push(c);
    });
    req.on('end', () => {
      try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')); } catch { reject(new KeyringError(400, N_('Der Körper ist kein gültiges JSON'), 'badJson')); }
    });
    req.on('error', reject);
  });
}

export function createKeyringRoutes({ keyring = null, secureAccess = null, readJson } = {}) {
  const api = keyring ? createKeyringApi(keyring) : null;
  const session = secureAccess?.ram ? createSecureAccessSessionApi({ ram: secureAccess.ram, keyring }) : null;

  function keyringRoute(req, res, path, fail) {
    const run = async () => {
      const hit = findKeyringRoute(req.method, path);
      if (!hit) throw new KeyringError(keyringPathKnown(path) ? 405 : 404, keyringPathKnown(path) ? N_('Diese Methode ist hier nicht erlaubt') : N_('Unbekannte Adresse {path}'), keyringPathKnown(path) ? 'method' : 'notFound', keyringPathKnown(path) ? null : { path });
      const body = hit.route.body ? await readBody(req, KEYRING_BODY_LIMIT) : undefined;
      const out = hit.route.run(api, body, hit.params);
      if (hit.route.file) return send(res, 200, out.bytes, { 'Content-Type': 'application/octet-stream', 'Content-Disposition': attachmentHeader(out.filename) });
      return send(res, hit.route.status, out);
    };
    run().catch((e) => {
      if (res.headersSent) return;
      if (e?.name !== 'KeyringError') return fail(res, e);
      if (e.status === 413) res.setHeader('Connection', 'close');
      const f = keyringFailure(e);
      send(res, f.status, f.body, f.headers);
    });
    return true;
  }

  function sessionRoute(req, res, url, fail) {
    const path = url.pathname;
    let op = null;
    if (path === '/api/diagnostics/secure-access/session/pending' && req.method === 'GET') op = async () => session.pending();
    else if (path === '/api/diagnostics/secure-access/session') {
      if (req.method === 'GET') op = async () => session.list();
      else if (req.method === 'PUT') op = async () => session.put(await readJson(req));
      else if (req.method === 'DELETE') op = async () => session.remove(Object.fromEntries(url.searchParams));
    }
    if (!op) return false;
    op().then((r) => send(res, 200, r)).catch((e) => fail(res, e));
    return true;
  }

  function route(req, res, url, fail) {
    const path = url.pathname;
    if (api && (path === '/api/keyring' || path.startsWith('/api/keyring/'))) return keyringRoute(req, res, path, fail);
    if (session) return sessionRoute(req, res, url, fail);
    return false;
  }
  return { route };
}

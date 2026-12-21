
import { N_ } from '../../shared/core/i18n.js';
import { checkHostAndOrigin, hostAllowed, parseAllowedHosts as parseHosts } from '../../shared/server/access/host-guard.js';
import { isOnlineCapCall } from './online-cap-path.js';

export { hostAllowed };

export function parseAllowedHosts(value = process.env.OPENKNX_ALLOWED_HOSTS) {
  return parseHosts(value);
}

function deny(res) {
  res.status(403).type('text/plain').send('Forbidden');
}

const JSON_TYPE = /^application\/json\s*(;|$)/i;
const MULTIPART = /^multipart\/form-data\s*;/i;
const COVER_PATH = /^\/api\/projects\/[^/?]+\/cover(\?|$)/;

export function createApiGuard({ allowedHosts = parseAllowedHosts(), ownPort } = {}) {
  return (req, res, next) => {
    if (isOnlineCapCall(req)) return checkHostAndOrigin('GET', req.headers, allowedHosts, ownPort) ? deny(res) : next();
    if (checkHostAndOrigin(req.method, req.headers, allowedHosts, ownPort)) return deny(res);
    if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
    const len = Number(req.headers['content-length'] ?? 0);
    const hasBody = len > 0 || req.headers['transfer-encoding'] !== undefined;
    if (hasBody) {
      const type = String(req.headers['content-type'] ?? '');
      const ok = JSON_TYPE.test(type) || MULTIPART.test(type) || (req.method === 'PUT' && COVER_PATH.test(req.originalUrl));
      if (!ok) return res.status(415).json({ error: req.t(N_('Nur JSON (Content-Type application/json) wird angenommen.')) });
    }
    next();
  };
}

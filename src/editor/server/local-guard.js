import { isOnlineCapCall } from './online-cap-path.js';

const LOCAL_HOST = /^(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/i;
const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

function deny(res) {
  res.status(403).type('text/plain').send('Forbidden');
}

export function createLocalOnlyGuard() {
  return (req, res, next) => {
    if (isOnlineCapCall(req)) return LOCAL_HOST.test(String(req.headers.host ?? '')) ? next() : deny(res);
    localOnlyGuard(req, res, next);
  };
}

export function localOnlyGuard(req, res, next) {
  const host = req.headers.host;
  if (typeof host !== 'string' || !LOCAL_HOST.test(host)) return deny(res);
  if (SAFE_METHODS.has(req.method)) return next();
  const origin = req.headers.origin;
  if (origin !== undefined) {
    if (origin.toLowerCase() !== `http://${host.toLowerCase()}`) return deny(res);
  } else {
    const site = String(req.headers['sec-fetch-site'] ?? '').toLowerCase();
    if (site === 'cross-site' || site === 'same-site') return deny(res);
  }
  next();
}

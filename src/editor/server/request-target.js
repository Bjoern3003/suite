import { isApiRequest } from '../../shared/server/access/api-path.js';

export const isOriginForm = (url) => typeof url === 'string' && url.startsWith('/');

export function isApiTarget(req) {
  const raw = String(req?.originalUrl ?? req?.url ?? '');
  let pathname = '';
  try { pathname = new URL(raw, 'http://localhost').pathname; } catch { return true; }
  return isApiRequest(raw, pathname);
}

export function createRequestTargetGuard() {
  return (req, res, next) => {
    if (isOriginForm(req.url)) return next();
    res.status(400).type('text/plain').send('Bad Request');
  };
}

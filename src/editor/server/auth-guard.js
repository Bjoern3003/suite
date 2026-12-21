import { createPasswordGate, givenOf as givenOfHeaders, refusal, passwordMatches, AUTH_HEADER, ALT_HEADER, MAX_DELAY_MS, MAX_ENTRIES } from '../../shared/server/access/password-gate.js';
import { trustProxyFromEnv as trustFromEnv } from '../../shared/server/access/access.js';
import { isOnlineCapCall } from './online-cap-path.js';

export { AUTH_HEADER, ALT_HEADER, MAX_DELAY_MS, MAX_ENTRIES, passwordMatches };

export function givenOf(req) {
  return givenOfHeaders(req.headers);
}

export function passwordFromEnv(env = process.env) {
  const p = env.OPENKNX_PASSWORD;
  return typeof p === 'string' && p !== '' ? p : '';
}

export function trustProxyFromEnv(env = process.env) {
  return trustFromEnv(env);
}

export function createAuthGuard({ password = '', now = () => Date.now(), maxEntries = MAX_ENTRIES, throttle = true, gatewaySecret = '', passwordByGateway = false } = {}) {
  const byGateway = Boolean(passwordByGateway && gatewaySecret);
  const gate = createPasswordGate({ password: byGateway ? '' : password, now, maxEntries, throttle });
  const required = gate.required;

  const deny = (req, res, r) => {
    const f = refusal(r);
    if (r.state === 'blocked') {
      res.set('Retry-After', String(f.retryAfter));
      return res.status(429).json({ error: req.t(f.text, f.params), code: f.code, retryAfter: f.retryAfter });
    }
    res.set('WWW-Authenticate', 'Bearer');
    return res.status(401).json({ error: req.t(f.text), code: f.code });
  };

  const middleware = (req, res, next) => {
    if (isOnlineCapCall(req)) return next();
    const r = gate.state(req.ip ?? req.socket?.remoteAddress ?? '', req.headers);
    if ((req.method === 'GET' || req.method === 'HEAD') && req.path === '/auth') {
      if (r.state === 'blocked') return deny(req, res, r);
      return res.set('Cache-Control', 'no-store').json({ required, ok: !required || r.state === 'ok' });
    }
    if (r.state === 'open' || r.state === 'ok') return next();
    return deny(req, res, r);
  };
  return { required, middleware };
}

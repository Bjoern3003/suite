import { checkHostAndOrigin } from './host-guard.js';
import { createPasswordGate, refusal, MAX_ENTRIES } from './password-gate.js';
import { gatewaySecretOk, gatewayRefusal } from './gateway.js';

export function trustProxyFromEnv(env = {}) {
  const v = String(env.OPENKNX_TRUST_PROXY ?? '').trim().toLowerCase();
  if (v === 'true') return true;
  return /^\d+$/.test(v) && Number(v) > 0 ? Number(v) : false;
}

export function clientAddress(remoteAddress, headers, trustProxy = false) {
  const own = remoteAddress ?? '';
  if (!trustProxy) return own;
  const xff = headers['x-forwarded-for'];
  const hops = (Array.isArray(xff) ? xff.join(',') : String(xff ?? '')).split(',').map((s) => s.trim()).filter(Boolean);
  if (!hops.length) return own;
  const all = [...hops, own];
  return trustProxy === true ? all[0] : all[Math.max(0, all.length - 1 - trustProxy)];
}

export function createAccess({ password = '', allowedHosts = [], now, maxEntries = MAX_ENTRIES, trustProxy = false, ownPort, gatewaySecret = '', throttle = true, passwordByGateway = false } = {}) {
  const byGateway = Boolean(passwordByGateway && gatewaySecret);
  const gate = createPasswordGate({ password: byGateway ? '' : password, now, maxEntries, throttle });

  function check(method, path, headers, remoteAddress) {
    if (gatewaySecret && !gatewaySecretOk(headers, gatewaySecret)) return gatewayRefusal();
    const refused = checkHostAndOrigin(method, headers, allowedHosts, ownPort);
    if (refused) return refused;
    const url = String(path ?? '/').split('?')[0];
    if (!url.startsWith('/api/')) return null;
    const isAuth = (method === 'GET' || method === 'HEAD') && url === '/api/auth';
    if (!gate.required) return isAuth ? { auth: { required: false, ok: true } } : null;
    const r = gate.state(clientAddress(remoteAddress, headers, trustProxy), headers);
    if (isAuth) return r.state === 'blocked' ? refusal(r) : { auth: { required: true, ok: r.state === 'ok' } };
    return r.state === 'ok' ? null : refusal(r);
  }

  return { required: gate.required, check };
}

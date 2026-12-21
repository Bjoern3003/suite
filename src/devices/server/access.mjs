import { createAccess as createCoreAccess, trustProxyFromEnv } from '../../shared/server/access/access.js';
import { behindGatewayFromEnv, publicPortFromEnv, gatewayConfigError, gatewaySecretFromEnv, GATEWAY_TRUST_PROXY } from '../../shared/server/access/gateway.js';
import { insecureFromEnv, passwordGivenFromEnv, randomFromEnv, randomPassword } from '../../shared/server/access/password-source.js';
import { hostAllowed, parseAllowedHosts } from '../../shared/server/access/host-guard.js';
import { MAX_DELAY_MS, MAX_ENTRIES } from '../../shared/server/access/password-gate.js';

export { MAX_DELAY_MS, MAX_ENTRIES, parseAllowedHosts, randomPassword };
export const networkHostAllowed = hostAllowed;

export function isLoopbackHost(host) {
  const h = String(host ?? '').trim().toLowerCase();
  return h === 'localhost' || h === '::1' || h === '[::1]' || /^127(\.\d{1,3}){3}$/.test(h);
}

export function serverModeFromEnv(env = {}) {
  const host = typeof env.OPENKNX_DEVICES_HOST === 'string' && env.OPENKNX_DEVICES_HOST.trim() !== '' ? env.OPENKNX_DEVICES_HOST.trim() : '127.0.0.1';
  let port = null;
  let error = null;
  if (typeof env.OPENKNX_DEVICES_PORT === 'string' && env.OPENKNX_DEVICES_PORT.trim() !== '') {
    const n = Number(env.OPENKNX_DEVICES_PORT);
    if (!Number.isInteger(n) || n < 0 || n > 65535) error = `Invalid OPENKNX_DEVICES_PORT ${env.OPENKNX_DEVICES_PORT} (0 to 65535 expected)`;
    else port = n;
  }
  const behindGateway = behindGatewayFromEnv(env);
  const publicPort = behindGateway ? publicPortFromEnv(env) : '';
  const gatewaySecret = behindGateway ? gatewaySecretFromEnv(env) : '';
  const gatewayError = behindGateway ? gatewayConfigError({ host, publicPort, secret: gatewaySecret }) : null;
  const network = behindGateway || !isLoopbackHost(host);
  const password = passwordGivenFromEnv(env);
  const insecure = password === '' && insecureFromEnv(env);
  const random = password !== '' && randomFromEnv(env);
  const trustProxy = behindGateway ? GATEWAY_TRUST_PROXY : network ? trustProxyFromEnv(env) : false;
  return { host, port, password, insecure, random, allowedHosts: parseAllowedHosts(env.OPENKNX_ALLOWED_HOSTS), network, trustProxy, remote: env.OPENKNX_DEVICES_REMOTE === '1', ...(behindGateway ? { behindGateway, publicPort: publicPort ?? '', gatewaySecret } : {}), ...(gatewayError ? { gatewayError } : {}), ...(error ? { error } : {}) };
}

export function createAccess({ password = '', allowedHosts = [], now, maxEntries, trustProxy = false, ownPort, gatewaySecret = '', throttle = true, passwordByGateway = false } = {}) {
  const core = createCoreAccess({ password, allowedHosts, now, maxEntries, trustProxy, ownPort, gatewaySecret, throttle, passwordByGateway });
  return {
    required: core.required || Boolean(passwordByGateway && gatewaySecret),
    check: (req) => core.check(req.method ?? 'GET', req.url, req.headers, req.socket?.remoteAddress),
  };
}

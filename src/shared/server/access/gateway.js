import { timingSafeEqual, createHash } from 'node:crypto';
import { N_ } from '../../core/i18n.js';

export const GATEWAY_ENV = 'OPENKNX_BEHIND_GATEWAY';
export const PUBLIC_PORT_ENV = 'OPENKNX_PUBLIC_PORT';
export const GATEWAY_SECRET_ENV = 'OPENKNX_GATEWAY_SECRET';
export const GATEWAY_HEADER = 'x-openknx-gateway';
export const GATEWAY_SECRET_MIN = 32;
export const GATEWAY_TRUST_PROXY = 1;
export const GATEWAY_HOST = '127.0.0.1';

const PREFIX = /^(?:\/[A-Za-z0-9_-]+){1,8}$/;

export function behindGatewayFromEnv(env = {}) {
  return /^(1|true|yes)$/i.test(String(env[GATEWAY_ENV] ?? '').trim());
}

export function publicPortOf(value) {
  const v = String(value ?? '').trim();
  if (v === '') return '';
  if (!/^\d{1,5}$/.test(v)) return null;
  const n = Number(v);
  return n >= 1 && n <= 65535 ? String(n) : null;
}

export function publicPortFromEnv(env = {}) {
  return publicPortOf(env[PUBLIC_PORT_ENV]);
}

export function gatewayHostError(host) {
  const h = String(host ?? '').trim();
  return h === '' || h === GATEWAY_HOST ? null : `Behind the gateway (${GATEWAY_ENV}) the server listens on ${GATEWAY_HOST} only, not on ${h}`;
}

const lastOf = (value) => {
  const list = (Array.isArray(value) ? value.join(',') : String(value ?? '')).split(',').map((s) => s.trim()).filter(Boolean);
  return list.length ? list[list.length - 1] : '';
};

export function forwardedPrefix(headers = {}) {
  const raw = headers['x-forwarded-prefix'];
  if (raw === undefined || Array.isArray(raw)) return '';
  const v = String(raw).trim();
  return v.length <= 100 && PREFIX.test(v) ? v : '';
}

export function forwardedProto(headers = {}) {
  const v = lastOf(headers['x-forwarded-proto']).toLowerCase();
  return v === 'http' || v === 'https' ? v : '';
}

export function gatewaySecretFromEnv(env = {}) {
  return typeof env[GATEWAY_SECRET_ENV] === 'string' ? env[GATEWAY_SECRET_ENV] : '';
}

export function gatewaySecretError(secret) {
  return typeof secret === 'string' && secret.length >= GATEWAY_SECRET_MIN ? null : `The gateway mode needs a secret of at least ${GATEWAY_SECRET_MIN} characters (${GATEWAY_SECRET_ENV})`;
}

const digest = (v) => createHash('sha256').update(String(v)).digest();

export function gatewaySecretOk(headers = {}, secret = '') {
  const got = headers[GATEWAY_HEADER];
  if (typeof secret !== 'string' || secret === '' || typeof got !== 'string') return false;
  return timingSafeEqual(digest(got), digest(secret));
}

export function gatewayRefusal() {
  return { status: 403, code: 'forbiddenGateway', text: N_('Zugriff nur über den vorgeschalteten Server') };
}

export function gatewayConfigError({ host, publicPort, secret } = {}) {
  return gatewayHostError(host)
    ?? (publicPort === '' || publicPort === undefined ? `${PUBLIC_PORT_ENV} is required behind the gateway (${GATEWAY_ENV})` : publicPort === null ? `Invalid ${PUBLIC_PORT_ENV} (1 to 65535 expected)` : null)
    ?? gatewaySecretError(secret);
}

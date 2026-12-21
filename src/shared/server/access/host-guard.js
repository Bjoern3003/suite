import { N_ } from '../../core/i18n.js';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);
const IPV4 = /^\d{1,3}(\.\d{1,3}){3}$/;
const IPV6 = /^\[[0-9a-f:.]+\]$/i;

export function splitHost(host) {
  const h = String(host ?? '').trim().toLowerCase();
  const m = /^(\[[^\]]*\]|[^:]*)(?::(\d+))?$/.exec(h);
  return m ? { name: m[1], port: m[2] ?? '' } : null;
}

export function parseAllowedHosts(value) {
  return String(value ?? '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
}

export function hostAllowed(host, allowed = []) {
  const h = splitHost(host);
  if (!h || !h.name) return false;
  if (h.name === 'localhost' || IPV4.test(h.name) || IPV6.test(h.name)) return true;
  const full = h.port ? `${h.name}:${h.port}` : h.name;
  return allowed.includes(h.name) || allowed.includes(full);
}

export function originAllowed(originHost, hostHeader, allowed = [], ownPort = undefined) {
  const o = splitHost(originHost);
  if (!o || !o.name) return false;
  if (o.port && allowed.includes(`${o.name}:${o.port}`)) return true;
  const own = ownPort === undefined || ownPort === null ? (splitHost(hostHeader)?.port ?? '') : (ownPort === '80' || ownPort === '443' ? '' : String(ownPort));
  return allowed.includes(o.name) && o.port === own;
}

export function checkHostAndOrigin(method, headers, allowedHosts = [], ownPort = undefined) {
  const host = headers.host;
  if (allowedHosts.length > 0 && (typeof host !== 'string' || !hostAllowed(host, allowedHosts))) return { status: 403, code: 'forbiddenHost', text: N_('Unzulässiger Host-Kopf: Dieser Name ist nicht freigegeben (OPENKNX_ALLOWED_HOSTS)') };
  if (SAFE_METHODS.has(method ?? 'GET')) return null;
  const cross = { status: 403, code: 'forbiddenOrigin', text: N_('Unzulässiger Ursprung der Anfrage') };
  const origin = headers.origin;
  if (origin !== undefined) {
    let oh;
    try { oh = new URL(origin).host.toLowerCase(); } catch { return cross; }
    if (oh !== String(host ?? '').toLowerCase() && !originAllowed(oh, host, allowedHosts, ownPort)) return cross;
  }
  if (String(headers['sec-fetch-site'] ?? '').toLowerCase() === 'cross-site') return cross;
  return null;
}

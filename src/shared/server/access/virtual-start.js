import { nimmOption } from './passwort-arg.js';

export const ROUTING_ENV = 'OPENKNX_VIRTUAL_ROUTING';
export const INTERFACE_ENV = 'OPENKNX_VIRTUAL_INTERFACE';
export const ISOLATED_ENV = 'OPENKNX_VIRTUAL_ISOLATED';
export const ENABLED_ENV = 'OPENKNX_VIRTUAL_ENABLED';

const IPV4 = /^(?:(?:25[0-5]|2[0-4]\d|1?\d?\d)\.){3}(?:25[0-5]|2[0-4]\d|1?\d?\d)$/;
export const isIpv4 = (s) => typeof s === 'string' && IPV4.test(s);

const text = (v) => (typeof v === 'string' && v.trim() !== '' ? v.trim() : null);

function boolFromEnv(env, name) {
  const v = text(env[name]);
  if (v === null) return { value: undefined };
  if (/^(1|true|yes)$/i.test(v)) return { value: true };
  if (/^(0|false|no)$/i.test(v)) return { value: false };
  return { value: undefined, error: `Invalid ${name} ${env[name]} (1, true, yes, 0, false or no expected)` };
}
export const routingFromEnv = (env = {}) => boolFromEnv(env, ROUTING_ENV);
export const enabledFromEnv = (env = {}) => boolFromEnv(env, ENABLED_ENV);

export function interfaceFromEnv(env = {}) {
  const v = text(env[INTERFACE_ENV]);
  if (v === null) return { value: undefined };
  if (!isIpv4(v)) return { value: undefined, error: `Invalid ${INTERFACE_ENV} ${env[INTERFACE_ENV]} (an IPv4 address of a network card expected, e.g. 192.168.1.10)` };
  return { value: v };
}

export function nimmRouting(extra) {
  const rest = [];
  let wert;
  for (const a of extra) {
    if (a !== '--routing' && a !== '--no-routing') { rest.push(a); continue; }
    const w = a === '--routing';
    if (wert !== undefined && wert !== w) return { rest, fehler: '--routing and --no-routing exclude each other' };
    wert = w;
  }
  return { wert, rest };
}

export function nimmInterface(extra) {
  const r = nimmOption(extra, 'interface');
  if (r.fehler) return r;
  if (r.wert !== undefined && !isIpv4(r.wert)) return { rest: r.rest, fehler: `Invalid IP address ${r.wert} for --interface (an IPv4 address of a network card expected, e.g. 192.168.1.10)` };
  return r;
}

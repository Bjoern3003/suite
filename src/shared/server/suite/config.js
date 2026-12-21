
import { PORTS } from '../../core/ports.js';
import { resolvePassword, insecureFromEnv, randomPassword } from '../access/password-source.js';
import { routingFromEnv, interfaceFromEnv } from '../access/virtual-start.js';
import { parseProxies } from './trusted-proxy.js';
import { parsePeers, isDefaultPeers } from './peer-filter.js';

export const ALL_APPS = ['editor', 'devices', 'virtual'];
export const DEFAULT_HOST = '0.0.0.0';
export const DEFAULT_DATA = '/data';
const INTERNAL_HOST = '127.0.0.1';
const LABELS = { editor: 'OpenKNX Editor', devices: 'OpenKNX Devices', virtual: 'OpenKNX Virtual' };

export const isLoopbackHost = (h) => { const v = String(h ?? '').trim().toLowerCase(); return v === 'localhost' || v === '::1' || v === '[::1]' || /^127(\.\d{1,3}){3}$/.test(v); };
export const truthy = (v) => typeof v === 'string' && /^(1|true|yes)$/i.test(v.trim());
export function probeHost(host) {
  const h = String(host ?? '').trim();
  if (h === '' || h === '0.0.0.0' || h === '::' || h === '[::]') return '127.0.0.1';
  return h.includes(':') && !h.startsWith('[') ? `[${h}]` : h;
}

const text = (v) => (typeof v === 'string' && v.trim() !== '' ? v.trim() : null);

export function publicPortOf(env, errors = []) {
  const v = text(env.OPENKNX_PORT);
  if (v === null) return PORTS.suite;
  const n = Number(v);
  if (!/^[0-9]+$/.test(v) || n < 1 || n > 65535) { errors.push(`Invalid OPENKNX_PORT ${env.OPENKNX_PORT} (a port from 1 to 65535 expected)`); return null; }
  return n;
}

function ignoredNotes(env) {
  const notes = [];
  if (insecureFromEnv(env) && typeof env.OPENKNX_PASSWORD === 'string' && env.OPENKNX_PASSWORD !== '') notes.push('OPENKNX_INSECURE is ignored: OPENKNX_PASSWORD is set');
  return notes;
}

export function localModeOf(env, local) {
  if (local !== 'local' && local !== 'dev') return null;
  if (text(env.OPENKNX_HOST) !== null) return null;
  return local;
}

export function suiteConfig(env = {}, { data = DEFAULT_DATA, local = null, generate = randomPassword } = {}) {
  const errors = [];
  const warnings = [];
  const port = publicPortOf(env, errors);
  const localMode = localModeOf(env, local);
  const host = localMode ? INTERNAL_HOST : (text(env.OPENKNX_HOST) ?? DEFAULT_HOST);
  const { password: resolved, source: passwordSource } = resolvePassword({ given: typeof env.OPENKNX_PASSWORD === 'string' ? env.OPENKNX_PASSWORD : '', insecure: insecureFromEnv(env), dev: localMode === 'dev', generate });
  const password = resolved === '' ? null : resolved;
  const insecure = passwordSource === 'insecure' || passwordSource === 'dev';
  if (passwordSource === 'insecure') warnings.push('The tools run WITHOUT a password (OPENKNX_INSECURE)');
  const { nets: peers, errors: peerErrors } = parsePeers(env.OPENKNX_ALLOWED_PEERS);
  errors.push(...peerErrors);
  const peersCustom = !isDefaultPeers(peers);
  const { nets: allowedProxies, errors: proxyErrors } = parseProxies(env.OPENKNX_ALLOWED_PROXIES);
  errors.push(...proxyErrors);
  if (allowedProxies.some((n) => n.prefix === 0)) warnings.push('OPENKNX_ALLOWED_PROXIES trusts every address');
  const apps = [];
  for (const name of ALL_APPS) {
    const app = { name, label: LABELS[name], prefix: `/${name}`, password, insecure, random: passwordSource === 'random', data, hosts: text(env.OPENKNX_ALLOWED_HOSTS) };
    if (name === 'virtual') {
      app.isolated = truthy(env.OPENKNX_VIRTUAL_ISOLATED);
      const r = routingFromEnv(env);
      const i = interfaceFromEnv(env);
      if (r.error) errors.push(r.error);
      if (i.error) errors.push(i.error);
      app.routing = r.value ?? null;
      app.interface = i.value ?? null;
    }
    apps.push(app);
  }
  return { port, host, localMode, probeHost: probeHost(host), password, passwordSource, allowedProxies, peers, peersCustom, apps, errors, warnings, notes: ignoredNotes(env) };
}

export const SOURCES = {
  editor: { watch: ['src/editor/server', 'src/editor/core', 'src/shared/core', 'src/shared/server', 'src/shared/knx-convert/src', 'src/shared/repo'] },
  devices: { watch: [...['bin', 'catalog', 'checksum', 'core', 'desktop', 'discovery', 'drives', 'filetransfer', 'flash', 'flash-web', 'projects', 'serial', 'server', 'store', 'system', 'usb', 'usb-list'].map((d) => `src/devices/${d}`), 'src/shared/core', 'src/shared/server'] },
  virtual: {
    watch: ['bin', 'bridge', 'bus', 'control', 'device', 'knxip', 'plant', 'products', 'i18n'].map((d) => `src/virtual/${d}`).concat(['src/shared/core', 'src/shared/server']),
  },
};
export const DEV_WATCH = [...new Set([...Object.values(SOURCES).flatMap((s) => s.watch), 'src/suite/server', 'src/shared/server/suite'])];

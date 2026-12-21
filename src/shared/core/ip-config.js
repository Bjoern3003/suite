import { N_ } from './i18n.js';

export const IP_ASSIGN = Object.freeze(['Auto', 'Fixed']);
export const IP_MULTICAST_DEFAULT = [224, 0, 23, 12].join('.');

export function isIPv4(s) {
  if (typeof s !== 'string') return false;
  const p = s.split('.');
  return p.length === 4 && p.every((x) => /^(0|[1-9]\d{0,2})$/.test(x) && +x <= 255);
}

export function isNetmask(s) {
  if (!isIPv4(s)) return false;
  const n = s.split('.').reduce((acc, x) => acc * 256 + Number(x), 0);
  const inv = (~n) >>> 0;
  return (inv & (inv + 1)) === 0 || inv === 0xFFFFFFFF;
}

export function ipConfigOf(attrs) {
  if (!attrs || typeof attrs !== 'object') return undefined;
  const out = { assign: attrs.Assign === 'Fixed' ? 'Fixed' : 'Auto' };
  if (attrs.IPAddress) out.ip = String(attrs.IPAddress);
  if (attrs.SubnetMask) out.mask = String(attrs.SubnetMask);
  if (attrs.DefaultGateway) out.gateway = String(attrs.DefaultGateway);
  if (attrs.MACAddress) out.mac = String(attrs.MACAddress);
  return out;
}

export function ipConfigAttrs(cfg) {
  const a = {};
  if (cfg?.assign === 'Fixed') a.Assign = 'Fixed';
  if (cfg?.ip) a.IPAddress = cfg.ip;
  if (cfg?.mask) a.SubnetMask = cfg.mask;
  if (cfg?.gateway) a.DefaultGateway = cfg.gateway;
  if (cfg?.mac) a.MACAddress = cfg.mac;
  return a;
}

const FIELD_NAMES = { ip: N_('Zugewiesene IP-Adresse'), mask: N_('Subnetzmaske'), gateway: N_('Standardgateway') };
export function applyIpConfig(cur, patch) {
  if (patch === null || typeof patch !== 'object' || Array.isArray(patch)) return { error: { text: N_('Ungültige IP-Konfiguration.'), params: {} } };
  const next = { assign: cur?.assign === 'Fixed' ? 'Fixed' : 'Auto', ...(cur?.ip && { ip: cur.ip }), ...(cur?.mask && { mask: cur.mask }),
    ...(cur?.gateway && { gateway: cur.gateway }), ...(cur?.mac && { mac: cur.mac }) };
  for (const k of Object.keys(patch)) {
    const v = patch[k];
    if (k === 'assign') {
      if (!IP_ASSIGN.includes(v)) return { error: { text: N_('Ungültige IP-Adressvergabe (Auto oder Fixed erwartet).'), params: {} } };
      if (v === 'Auto' && next.assign === 'Fixed' && !('ip' in patch)) delete next.ip;
      next.assign = v;
    } else if (k in FIELD_NAMES) {
      if (v === null || v === '') delete next[k];
      else if (!isIPv4(v)) return { error: { text: N_('Ungültige IPv4-Adresse für „{field}“ (z. B. 192.168.1.10).'), params: { field: FIELD_NAMES[k] } } };
      else if (k === 'mask' && !isNetmask(v)) return { error: { text: N_('Ungültige Subnetzmaske (z. B. 255.255.255.0).'), params: {} } };
      else next[k] = v;
    } else return { error: { text: N_('Unbekanntes Feld „{field}“ der IP-Konfiguration.'), params: { field: k } } };
  }
  return { config: next };
}

const IP_DEVICE_MASKS = Object.freeze([0x091a, 0x5705, 0x57b0]);
const maskNumber = (m) => {
  if (Number.isInteger(m)) return m;
  const x = /^(?:MV-)?([0-9A-F]{4})/i.exec(String(m ?? ''));
  return x ? Number.parseInt(x[1], 16) : null;
};

export function ipToolManaged({ mask = null, ipEnabled = false, ipConfig = null, hasConfig = false } = {}) {
  if (ipConfig === 'Custom') return false;
  if (hasConfig) return true;
  return ipEnabled === true || IP_DEVICE_MASKS.includes(maskNumber(mask));
}

export function ipTabVisible(device, product) {
  return !!device && (!!product?.ipEnabled || !!device.ipConfig);
}

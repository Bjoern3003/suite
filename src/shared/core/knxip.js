import { N_ } from './i18n.js';
import { usbIdOf, usbKey } from './usb-connect.js';
import { hex } from './hex.js';

export const KNXIP_PORT = 3671;
export const KNXIP_MULTICAST = '224.0.23.12';
export const routingBindAddress = (group, platform = globalThis.process?.platform) => (platform === 'linux' && group ? group : '0.0.0.0');
export const HEADER_SIZE = 6;
export const KNXIP_VERSION = 0x10;

export const SERVICE = {
  SEARCH_REQUEST: 0x0201, SEARCH_RESPONSE: 0x0202, DESCRIPTION_REQUEST: 0x0203, DESCRIPTION_RESPONSE: 0x0204,
  SEARCH_REQUEST_EXTENDED: 0x020b, SEARCH_RESPONSE_EXTENDED: 0x020c,
};

export const DIB = {
  DEVICE_INFO: 0x01, SUPP_SVC_FAMILIES: 0x02, IP_CONFIG: 0x03, IP_CUR_CONFIG: 0x04, KNX_ADDRESSES: 0x05,
  SECURED_SERVICES: 0x06, TUNNELLING_INFO: 0x07, EXTENDED_DEVICE_INFO: 0x08, MFR_DATA: 0xfe,
};

export const FAMILY = { CORE: 0x02, DEVICE_MGMT: 0x03, TUNNELLING: 0x04, ROUTING: 0x05, REMOTE_LOGGING: 0x06, REMOTE_CONFIG: 0x07, OBJECT_SERVER: 0x08, SECURITY: 0x09 };
export const FAMILY_NAMES = {
  [FAMILY.CORE]: N_('Core'), [FAMILY.DEVICE_MGMT]: N_('Device Management'), [FAMILY.TUNNELLING]: N_('Tunnelling'),
  [FAMILY.ROUTING]: N_('Routing'), [FAMILY.REMOTE_LOGGING]: N_('Remote Logging'), [FAMILY.REMOTE_CONFIG]: N_('Remote Configuration'),
  [FAMILY.OBJECT_SERVER]: N_('Object Server'), [FAMILY.SECURITY]: N_('Security'),
};

export const MEDIA = { 0x02: 'TP1', 0x04: 'PL110', 0x10: 'RF', 0x20: 'IP' };
export const MEDIUM_NAMES = { TP1: 'TP1', PL110: 'PL110', RF: 'RF', IP: 'KNX IP' };

export const ipText = (b, o = 0) => `${b[o]}.${b[o + 1]}.${b[o + 2]}.${b[o + 3]}`;
export const macText = (b, o = 0) => [...b.slice(o, o + 6)].map((x) => x.toString(16).padStart(2, '0')).join(':').toUpperCase();
export const iaText = (v) => `${(v >> 12) & 0xf}.${(v >> 8) & 0xf}.${v & 0xff}`;
export const serialText = (b, o = 0) => `${hex((b[o] << 8) | b[o + 1], 4)}:${[...b.slice(o + 2, o + 6)].map((x) => hex(x, 2)).join('')}`;
export const projectInstallation = (v) => ({ project: v >> 4, installation: v & 0xf });
const u16 = (b, o) => (b[o] << 8) | b[o + 1];
const latin1 = (b, o, n) => { let s = ''; for (let i = 0; i < n && b[o + i]; i++) s += String.fromCharCode(b[o + i]); return s; };

export function buildHpai(ip = '0.0.0.0', port = 0) {
  const parts = String(ip).split('.').map(Number);
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) throw new RangeError(`Ungültige IPv4-Adresse: ${ip}`);
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new RangeError(`Ungültiger Port: ${port}`);
  return Uint8Array.from([0x08, 0x01, ...parts, port >> 8, port & 0xff]);
}

function frame(service, ...bodies) {
  const len = bodies.reduce((n, b) => n + b.length, HEADER_SIZE);
  const out = new Uint8Array(len);
  out.set([HEADER_SIZE, KNXIP_VERSION, service >> 8, service & 0xff, len >> 8, len & 0xff]);
  let o = HEADER_SIZE;
  for (const b of bodies) { out.set(b, o); o += b.length; }
  return out;
}

export const buildFrame = frame;

export const buildSearchRequest = (ip, port) => frame(SERVICE.SEARCH_REQUEST, buildHpai(ip, port));

export function buildSearchRequestExtended(ip, port, { dibs = [], programmingMode = false, mac = null, service = null } = {}) {
  const srps = [];
  if (programmingMode) srps.push(Uint8Array.from([0x02, 0x01]));
  if (mac) {
    const m = String(mac).split(/[:-]/).map((x) => parseInt(x, 16));
    if (m.length !== 6 || m.some((n) => !(n >= 0 && n <= 255))) throw new RangeError(`Ungültige MAC-Adresse: ${mac}`);
    srps.push(Uint8Array.from([0x08, 0x02, ...m]));
  }
  if (service) srps.push(Uint8Array.from([0x04, 0x03, service.family, service.minVersion ?? 1]));
  if (dibs.length) {
    const list = [...dibs]; if (list.length % 2) list.push(0);
    srps.push(Uint8Array.from([2 + list.length, 0x04, ...list]));
  }
  return frame(SERVICE.SEARCH_REQUEST_EXTENDED, buildHpai(ip, port), ...srps);
}

export const buildDescriptionRequest = (ip, port) => frame(SERVICE.DESCRIPTION_REQUEST, buildHpai(ip, port));

export function parseFrame(buf) {
  const b = buf instanceof Uint8Array ? buf : new Uint8Array(buf ?? 0);
  if (b.length < HEADER_SIZE || b[0] !== HEADER_SIZE || b[1] !== KNXIP_VERSION) return null;
  const total = u16(b, 4);
  if (total < HEADER_SIZE || total > b.length) return null;
  return { service: u16(b, 2), body: b.subarray(HEADER_SIZE, total) };
}

export function parseHpai(b, o = 0) {
  if (!b || b.length < o + 8 || b[o] !== 8) return null;
  const ip = ipText(b, o + 2);
  const port = u16(b, o + 6);
  return { protocol: b[o + 1], ip, port, routeBack: ip === '0.0.0.0' && port === 0 };
}

export function splitDibs(b, o = 0) {
  const out = [];
  while (o + 2 <= b.length) {
    const len = b[o];
    if (len < 2 || o + len > b.length) break;
    out.push({ type: b[o + 1], data: b.subarray(o + 2, o + len) });
    o += len;
  }
  return out;
}

function readDeviceInfo(d) {
  if (d.length < 52) return null;
  const medium = MEDIA[d[0]] ?? null;
  const pi = projectInstallation(u16(d, 4));
  const multicast = ipText(d, 12);
  return {
    mediumCode: d[0], medium, programmingMode: !!(d[1] & 1), individualAddress: iaText(u16(d, 2)),
    project: pi.project, installation: pi.installation, serial: serialText(d, 6),
    multicast: multicast === '0.0.0.0' ? null : multicast, mac: macText(d, 16), name: latin1(d, 22, 30),
  };
}

function readFamilies(d) {
  const out = [];
  for (let i = 0; i + 2 <= d.length; i += 2) out.push({ id: d[i], version: d[i + 1] });
  return out;
}

function readTunnelling(d) {
  if (d.length < 2) return null;
  const slots = [];
  for (let i = 2; i + 4 <= d.length; i += 4) {
    const st = u16(d, i + 2);
    slots.push({ individualAddress: iaText(u16(d, i)), free: !!(st & 1), authorised: !!(st & 2), usable: !!(st & 4) });
  }
  return { maxApdu: u16(d, 0), slots };
}

function readExtended(d) {
  if (d.length < 6) return null;
  return { mediumStatus: d[0], maxLocalApdu: u16(d, 2), mask: `0x${hex(u16(d, 4), 4)}` };
}

const readIpConfig = (d) => (d.length >= 14 ? { ip: ipText(d, 0), mask: ipText(d, 4), gateway: ipText(d, 8), capabilities: d[12], assignment: d[13] } : null);
const readIpCurConfig = (d) => (d.length >= 17 ? { ip: ipText(d, 0), mask: ipText(d, 4), gateway: ipText(d, 8), dhcpServer: ipText(d, 12), assignment: d[16] } : null);
const readAddresses = (d) => { const l = []; for (let i = 0; i + 2 <= d.length; i += 2) l.push(iaText(u16(d, i))); return l; };

export function readDibs(list) {
  const r = {};
  for (const { type, data } of list) {
    switch (type) {
      case DIB.DEVICE_INFO: r.device = readDeviceInfo(data) ?? r.device; break;
      case DIB.SUPP_SVC_FAMILIES: r.families = readFamilies(data); break;
      case DIB.SECURED_SERVICES: r.secured = readFamilies(data); break;
      case DIB.TUNNELLING_INFO: r.tunnelling = readTunnelling(data) ?? r.tunnelling; break;
      case DIB.EXTENDED_DEVICE_INFO: r.extended = readExtended(data) ?? r.extended; break;
      case DIB.IP_CONFIG: r.ipConfig = readIpConfig(data) ?? r.ipConfig; break;
      case DIB.IP_CUR_CONFIG: r.ipCurConfig = readIpCurConfig(data) ?? r.ipCurConfig; break;
      case DIB.KNX_ADDRESSES: r.addresses = readAddresses(data); break;
      case DIB.MFR_DATA: if (data.length >= 2) r.manufacturer = { id: u16(data, 0), data: [...data.subarray(2)].map((x) => hex(x, 2)).join('') }; break;
      default: break;
    }
  }
  return r;
}

export function parseResponse(buf) {
  const f = parseFrame(buf);
  if (!f) return null;
  const { service, body } = f;
  if (service === SERVICE.DESCRIPTION_RESPONSE) return { service, control: null, ...readDibs(splitDibs(body)) };
  if (service !== SERVICE.SEARCH_RESPONSE && service !== SERVICE.SEARCH_RESPONSE_EXTENDED) return null;
  const hpai = parseHpai(body, 0);
  if (!hpai) return null;
  return { service, control: { ip: hpai.ip, port: hpai.port, routeBack: hpai.routeBack, protocol: hpai.protocol }, ...readDibs(splitDibs(body, 8)) };
}

export function classify(families = []) {
  const ids = new Set(families.map((f) => f.id));
  const routing = ids.has(FAMILY.ROUTING);
  const tunnelling = ids.has(FAMILY.TUNNELLING);
  return routing && tunnelling ? 'both' : routing ? 'router' : tunnelling ? 'interface' : 'other';
}

export const familyName = (id) => FAMILY_NAMES[id] ?? `0x${hex(id, 2)}`;

export function mergeDevice(prev, resp, via = null) {
  const dev = prev ?? { found: [], families: [], secured: [], tunnelling: null, extended: null };
  const d = resp.device;
  if (d) Object.assign(dev, d);
  if (resp.control) dev.control = { ip: resp.control.ip, port: resp.control.port };
  if (resp.families?.length) dev.families = resp.families;
  if (resp.secured?.length) dev.secured = resp.secured;
  for (const k of ['tunnelling', 'extended', 'ipConfig', 'ipCurConfig', 'addresses', 'manufacturer']) if (resp[k]) dev[k] = resp[k];
  if (via && !dev.found.includes(via)) dev.found.push(via);
  dev.kind = classify(dev.families);
  dev.secure = dev.families.some((f) => f.id === FAMILY.SECURITY) || dev.secured.length > 0;
  return dev;
}

export function tunnelCapabilities(dev) {
  const fam = (dev?.families ?? []).find((f) => f.id === FAMILY.TUNNELLING);
  if (!fam) return null;
  if ((dev?.secured ?? []).some((f) => f.id === FAMILY.TUNNELLING && f.version > 0)) return { secure: true, udp: false, tcp: true };
  return { secure: false, udp: true, tcp: fam.version >= 2 };
}

export const buildNatHpai = () => buildHpai('0.0.0.0', 0);
export const buildDescriptionRequestNat = () => buildDescriptionRequest('0.0.0.0', 0);

export const MAX_TARGETS = 1024;

const OCTET = /^(0|[1-9]\d{0,2})$/;
const ipToNum = (s) => {
  const p = String(s).split('.');
  if (p.length !== 4 || !p.every((x) => OCTET.test(x) && Number(x) <= 255)) return null;
  return p.reduce((n, x) => n * 256 + Number(x), 0);
};
const numToIp = (n) => [Math.floor(n / 16777216), Math.floor(n / 65536) % 256, Math.floor(n / 256) % 256, n % 256].join('.');
const LOOPBACK = [0x7f000000, 0x7fffffff];

export function parseTargets(text, { max = MAX_TARGETS, allowLoopback = false } = {}) {
  if (typeof text !== 'string') return { ok: false, code: 'syntax', detail: '' };
  const tokens = text.split(/[\s,;]+/).filter(Boolean);
  if (!tokens.length) return { ok: false, code: 'syntax', detail: '' };
  const ranges = [];
  for (const tok of tokens) {
    let lo; let hi;
    const cidr = /^([\d.]+)\/(0|[1-9]\d?)$/.exec(tok);
    const range = /^([\d.]+)-([\d.]+)$/.exec(tok);
    if (cidr) {
      const base = ipToNum(cidr[1]); const bits = Number(cidr[2]);
      if (base === null || bits > 32) return { ok: false, code: 'syntax', detail: tok };
      const size = 2 ** (32 - bits);
      lo = Math.floor(base / size) * size; hi = lo + size - 1;
      if (bits <= 30) { lo += 1; hi -= 1; }
    } else if (range) {
      lo = ipToNum(range[1]);
      hi = lo !== null && OCTET.test(range[2]) ? (Number(range[2]) <= 255 ? Math.floor(lo / 256) * 256 + Number(range[2]) : null) : ipToNum(range[2]);
      if (lo === null || hi === null || hi < lo) return { ok: false, code: 'syntax', detail: tok };
    } else {
      lo = hi = ipToNum(tok);
      if (lo === null) return { ok: false, code: 'syntax', detail: tok };
    }
    if (lo < 0x01000000 || hi >= 0xe0000000 || (!allowLoopback && lo <= LOOPBACK[1] && hi >= LOOPBACK[0])) return { ok: false, code: 'forbidden', detail: tok };
    ranges.push([lo, hi]);
  }
  ranges.sort((a, b) => a[0] - b[0]);
  const merged = [];
  for (const r of ranges) {
    const last = merged[merged.length - 1];
    if (last && r[0] <= last[1] + 1) last[1] = Math.max(last[1], r[1]); else merged.push([...r]);
  }
  const count = merged.reduce((n, [a, b]) => n + (b - a + 1), 0);
  if (count > max) return { ok: false, code: 'limit', detail: String(count), max };
  const addresses = [];
  for (const [a, b] of merged) for (let n = a; n <= b; n++) addresses.push(numToIp(n));
  return { ok: true, addresses };
}

export const isTunnel = (d) => !!d && (!!d.manual || !!d.tunnelling || d.kind === 'interface' || d.kind === 'both' || (d.families ?? []).some((f) => f.id === 4));

export const hasRouting = (d) => (d?.families ?? []).some((f) => f.id === FAMILY.ROUTING);

export function routingSecuredBySearch(result, i, group = null) {
  return (result?.devices ?? []).some((d) => hasRouting(d) && (!group || (d.multicast || KNXIP_MULTICAST) === group) && (d.secured ?? []).some((f) => f.id === FAMILY.ROUTING && f.version > 0)
    && ((d.found ?? []).includes(i?.address) || (d.via ?? []).some((v) => v.address === i?.address || v.name === i?.name)));
}

export function routingInterfaces(result) {
  const devices = result?.devices ?? [];
  return (result?.interfaces ?? []).filter((i) => {
    if (!i.usable) return false;
    if (typeof i.routers === 'number') return i.routers > 0;
    return devices.some((d) => hasRouting(d) && ((d.found ?? []).includes(i.address) || (d.via ?? []).some((v) => v.address === i.address || v.name === i.name)));
  });
}

export const CONNECTION_AUTO = 'auto';

const ipOrder = (ip) => String(ip ?? '').split('.').reduce((n, x) => n * 256 + (Number(x) || 0), 0);

function splitIa(ia) {
  if (Number.isInteger(ia) && ia >= 0 && ia <= 0xffff) return { b: ia >> 12, l: (ia >> 8) & 0xf, d: ia & 0xff };
  const m = /^(\d{1,2})\.(\d{1,2})\.(\d{1,3})$/.exec(typeof ia === 'string' ? ia.trim() : '');
  return m ? { b: Number(m[1]), l: Number(m[2]), d: Number(m[3]) } : null;
}

export const isRfTunnel = (d) => String(d?.medium ?? d?.device?.medium ?? '').toUpperCase() === 'RF';

const couplersBetween = (x, t) => (x.b === t.b && x.l === t.l ? 0 : x.b === t.b ? (x.l !== 0 ? 1 : 0) + (t.l !== 0 ? 1 : 0) : (x.l !== 0 ? 1 : 0) + 2 + (t.l !== 0 ? 1 : 0));
const couplersFromBackbone = (t) => (t.b !== 0 ? 1 : 0) + (t.l !== 0 ? 1 : 0);

export function rankConnections(result, { target = null, fixed = null, avoid = [], exclude = [] } = {}) {
  const skip = new Set((Array.isArray(avoid) ? avoid : []).filter((k) => typeof k === 'string'));
  const ban = new Set((Array.isArray(exclude) ? exclude : []).filter((k) => typeof k === 'string'));
  const fixedOk = !!fixed && usbIdOf(fixed) === null && !ban.has(fixed) && connectionAvailable(result, fixed);
  const keyOf = (d) => `tunnel:${d.control.ip}:${d.control.port}`;
  const tunnels = (result?.devices ?? []).filter((d) => isTunnel(d) && d.control && !d.unreachable && !ban.has(keyOf(d)))
    .sort((a, b) => ipOrder(a.control.ip) - ipOrder(b.control.ip) || a.control.port - b.control.port);
  const t = splitIa(target);
  const LAST = 1e6;
  const list = [];
  tunnels.forEach((d, i) => {
    const x = splitIa(d.individualAddress);
    const rf = isRfTunnel(d);
    let stage;
    if (!t) stage = rf ? LAST : 0;
    else {
      const c = x ? couplersBetween(x, t) : null;
      stage = rf ? (c === 0 ? 0 : LAST) : c === null ? LAST - 1 : c;
    }
    list.push({ key: keyOf(d), stage, tie: 1, n: i });
  });
  routingInterfaces(result).forEach((iface, i) => {
    const key = `routing:${iface.name}`;
    if (ban.has(key)) return;
    list.push({ key, stage: t ? couplersFromBackbone(t) : 1, tie: 0, n: i });
  });
  list.sort((a, b) => a.stage - b.stage || a.tie - b.tie || a.n - b.n);
  const ranked = list.map((x) => x.key);
  const out = [];
  if (fixedOk && !skip.has(fixed)) out.push(fixed);
  out.push(...ranked.filter((k) => !skip.has(k)));
  if (fixedOk && skip.has(fixed)) out.push(fixed);
  out.push(...ranked.filter((k) => skip.has(k)));
  return [...new Set(out)];
}

export function pickConnection(result, opts = {}) {
  return rankConnections(result, opts)[0] ?? null;
}

export function tunnelSlotsState(tunnelling, { secured = false } = {}) {
  const slots = tunnelling?.slots;
  if (!Array.isArray(slots) || !slots.length) return 'unknown';
  return slots.some((s) => s?.free && s?.usable && (secured || s?.authorised)) ? 'free' : 'busy';
}

export const foundSerial = (d) => String(d?.serial ?? '').replace(/[^0-9a-f]/gi, '').toUpperCase();

export function pickOwn(devices, interfaces, { target = null, avoid = [], exclude = [] } = {}) {
  const t = splitIa(target);
  const line = (d) => { const a = splitIa(d.individualAddress); return !!a && !!t && a.b === t.b && a.l === t.l; };
  return pickConnection({ devices: devices.filter((d) => !isRfTunnel(d) || line(d)), interfaces: (interfaces ?? []).map(({ routers: _r, ...i }) => i) }, { target, avoid, exclude });
}

export function pickCloud(list, target = null) {
  const order = (c) => { const a = splitIa(c.individualAddress); return a ? (a.b << 12) | (a.l << 8) | a.d : Infinity; };
  const all = [...(list ?? [])].sort((a, b) => { const x = order(a); const y = order(b); return x === y ? 0 : x - y; });
  const t = splitIa(target);
  const near = (c, line) => { const a = splitIa(c.individualAddress); return !!a && !!t && a.b === t.b && (!line || a.l === t.l); };
  return (all.find((c) => near(c, true)) ?? all.find((c) => near(c, false)) ?? all[0])?.key ?? null;
}

export function isRouterTunnel(result, key) {
  const m = /^tunnel:([\d.]+):(\d+)$/.exec(typeof key === 'string' ? key : '');
  if (!m) return false;
  const d = (result?.devices ?? []).find((x) => x.control?.ip === m[1] && x.control?.port === Number(m[2]));
  return !!d && ['router', 'both'].includes(classify(d.families ?? []));
}

export function connectionAvailable(result, key) {
  if (typeof key !== 'string') return false;
  if (key.startsWith('cloud:')) return (result?.cloud ?? []).some((c) => c.key === key);
  if (usbIdOf(key)) return (result?.usb ?? []).some((d) => usbKey(d.id) === key);
  if (key.startsWith('routing:')) return routingInterfaces(result).some((i) => `routing:${i.name}` === key);
  return (result?.devices ?? []).some((d) => isTunnel(d) && d.control && !d.unreachable && `tunnel:${d.control.ip}:${d.control.port}` === key);
}

export function effectiveConnection(result, chosen) {
  if (chosen && connectionAvailable(result, chosen)) return { active: chosen, auto: false };
  return { active: pickConnection(result), auto: true };
}

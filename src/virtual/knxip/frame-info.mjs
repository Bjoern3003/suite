import { parseHpai } from '../bridge/editor-core.mjs';

export const SERVICE_NAMES = new Map([
  [0x0201, 'SEARCH_REQUEST'], [0x0202, 'SEARCH_RESPONSE'], [0x0203, 'DESCRIPTION_REQUEST'], [0x0204, 'DESCRIPTION_RESPONSE'], [0x020b, 'SEARCH_REQUEST_EXTENDED'], [0x020c, 'SEARCH_RESPONSE_EXTENDED'],
  [0x0205, 'CONNECT_REQUEST'], [0x0206, 'CONNECT_RESPONSE'], [0x0207, 'CONNECTIONSTATE_REQUEST'], [0x0208, 'CONNECTIONSTATE_RESPONSE'], [0x0209, 'DISCONNECT_REQUEST'], [0x020a, 'DISCONNECT_RESPONSE'],
  [0x0310, 'CONFIGURATION_REQUEST'], [0x0311, 'CONFIGURATION_ACK'], [0x0420, 'TUNNELING_REQUEST'], [0x0421, 'TUNNELING_ACK'],
  [0x0422, 'TUNNELING_FEATURE_GET'], [0x0423, 'TUNNELING_FEATURE_RESPONSE'], [0x0424, 'TUNNELING_FEATURE_SET'], [0x0425, 'TUNNELING_FEATURE_INFO'],
  [0x0530, 'ROUTING_INDICATION'], [0x0531, 'ROUTING_LOST_MESSAGE'], [0x0532, 'ROUTING_BUSY'], [0x0533, 'ROUTING_SYSTEM_BROADCAST'],
  [0x0950, 'SECURE_WRAPPER'], [0x0951, 'SESSION_REQUEST'], [0x0952, 'SESSION_RESPONSE'], [0x0953, 'SESSION_AUTHENTICATE'], [0x0954, 'SESSION_STATUS'], [0x0955, 'TIMER_NOTIFY'],
]);
export const serviceNameOf = (service) => SERVICE_NAMES.get(service) ?? `0x${service.toString(16).padStart(4, '0')}`;

export const FEATURE_SERVICES = new Set([0x0422, 0x0424]);

export const BASE_SUPPORTED = new Set([0x0201, 0x0203, 0x020b, 0x0205, 0x0207, 0x0209, 0x020a, 0x0420, 0x0421, 0x0310, 0x0311]);
export const SECURE_SERVICES = new Set([0x0950, 0x0951]);
export const SECURE_SESSION_SERVICES = new Set([0x0953, 0x0954]);

const STATUS = new Map([
  [0x00, 'E_NO_ERROR'], [0x01, 'E_HOST_PROTOCOL_TYPE'], [0x02, 'E_VERSION_NOT_SUPPORTED'], [0x04, 'E_SEQUENCE_NUMBER'], [0x21, 'E_CONNECTION_ID'], [0x22, 'E_CONNECTION_TYPE'], [0x23, 'E_CONNECTION_OPTION'],
  [0x24, 'E_NO_MORE_CONNECTIONS'], [0x25, 'E_NO_MORE_UNIQUE_CONNECTIONS'], [0x26, 'E_DATA_CONNECTION'], [0x27, 'E_KNX_CONNECTION'], [0x28, 'E_AUTHORISATION_ERROR'], [0x29, 'E_TUNNELLING_LAYER'],
  [0x2d, 'E_NO_TUNNELLING_ADDRESS'], [0x2e, 'E_CONNECTION_IN_USE'],
]);
const hex2 = (n) => n.toString(16).padStart(2, '0');
export const statusText = (code) => `${hex2(code)}h ${STATUS.get(code) ?? 'unknown'}`;

const CEMI_CODES = new Map([
  [0x11, 'L_Data.req'], [0x2e, 'L_Data.con'], [0x29, 'L_Data.ind'], [0x2b, 'L_Busmon.ind'], [0x10, 'L_Raw.req'], [0x2d, 'L_Raw.ind'], [0x2f, 'L_Raw.con'],
  [0xfc, 'M_PropRead.req'], [0xfb, 'M_PropRead.con'], [0xf6, 'M_PropWrite.req'], [0xf5, 'M_PropWrite.con'], [0xf7, 'M_PropInfo.ind'], [0xf8, 'M_FuncPropCommand.req'], [0xf9, 'M_FuncPropStateRead.req'],
  [0xfa, 'M_FuncPropCommand.con'], [0xf1, 'M_Reset.req'], [0xf0, 'M_Reset.ind'],
]);
const cemiText = (c) => (c.length ? (CEMI_CODES.get(c[0]) ?? `cEMI ${hex2(c[0])}h`) + (c.length > 1 ? ` (${c.length} B)` : '') : 'no cEMI');

const hpaiText = (b, o) => {
  const h = parseHpai(b, o);
  if (!h) return 'HPAI invalid';
  const proto = h.protocol === 1 ? 'udp' : h.protocol === 2 ? 'tcp' : `proto ${hex2(h.protocol)}h`;
  return `${proto} ${h.routeBack ? 'Route Back' : `${h.ip}:${h.port}`}`;
};

const FEATURES = new Map([[1, 'Supported EMI type'], [2, 'Device Descriptor Type 0'], [3, 'Bus connection status'], [4, 'KNX Manufacturer Code'], [5, 'Active EMI type'], [6, 'Interface Individual Address'], [7, 'Max APDU Length'], [8, 'Interface Feature Info service Enable']]);
export const featureName = (id) => FEATURES.get(id) ?? `Feature ${hex2(id)}h`;
const RETURN_CODES = new Map([[0x00, 'E_SUCCESS'], [0xf6, 'E_DATA_MIN'], [0xf7, 'E_DATA_MAX'], [0xf8, 'E_DATA_VOID'], [0xfb, 'E_ACCESS_READ_ONLY'], [0xfc, 'E_ACCESS_DENIED'], [0xfd, 'E_ADDRESS_VOID'], [0xfe, 'E_DATA_TYPE_CONFLICT']]);
export const returnCodeText = (c) => `${hex2(c)}h ${RETURN_CODES.get(c) ?? 'unknown'}`;
const iaOf = (b, o) => `${b[o] >> 4}.${b[o] & 0xf}.${b[o + 1]}`;
const SESSION_STATUS_NAMES = new Map([[0, 'AUTHENTICATION_SUCCESS'], [1, 'AUTHENTICATION_FAILED'], [2, 'UNAUTHENTICATED'], [3, 'TIMEOUT'], [4, 'KEEPALIVE'], [5, 'CLOSE']]);
const n48 = (b, o) => { let v = 0; for (let i = 0; i < 6; i++) v = v * 256 + b[o + i]; return v; };
const serialText = (b, o) => `${[...b.subarray(o, o + 2)].map(hex2).join('').toUpperCase()}:${[...b.subarray(o + 2, o + 6)].map(hex2).join('').toUpperCase()}`;
function secureText(service, body) {
  switch (service) {
    case 0x0950: return body.length >= 32 ? `session ${(body[0] << 8) | body[1]}, ${body[0] || body[1] ? 'seq' : 'timer'} ${n48(body, 2)}, serial ${serialText(body, 8)}, tag ${hex2(body[14])}${hex2(body[15])}h, ${body.length - 32} B encrypted` : 'body too short';
    case 0x0951: return body.length >= 8 ? `HPAI ${hpaiText(body, 0)}, public key ${body.length - 8} B` : 'body too short';
    case 0x0952: return body.length >= 2 ? `session ${(body[0] << 8) | body[1]}, public key ${Math.max(0, body.length - 18)} B` : 'body too short';
    case 0x0953: return body.length >= 2 ? `user ${hex2(body[1])}h${body[0] ? `, reserved ${hex2(body[0])}h` : ''}` : 'body too short';
    case 0x0954: return body.length >= 1 ? `status ${hex2(body[0])}h ${SESSION_STATUS_NAMES.get(body[0]) ?? 'unknown'}` : 'body too short';
    case 0x0955: return body.length >= 14 ? `timer ${n48(body, 0)}, serial ${serialText(body, 6)}, tag ${hex2(body[12])}${hex2(body[13])}h` : 'body too short';
    default: return '';
  }
}

const gaOf = (v) => `${v >> 11}/${(v >> 8) & 7}/${v & 0xff}`;
function routingText(body) {
  const o = 2 + (body[1] ?? 0);
  if (body.length < o + 8) return 'cEMI too short';
  const group = !!(body[o + 1] & 0x80);
  const dst = (body[o + 4] << 8) | body[o + 5];
  const kind = !group ? 'individual' : dst === 0 ? 'Broadcast' : 'group';
  return `${cemiText(body)}, ${iaOf(body, o + 2)} → ${group && dst !== 0 ? gaOf(dst) : iaOf(body, o + 4)} (${kind}), Hop Count ${(body[o + 1] >> 4) & 7}`;
}

function bodyInfo(service, body) {
  const ch = (o = 0) => `channel ${body[o]}`;
  switch (service) {
    case 0x0201: case 0x020b: case 0x0203: return `HPAI ${hpaiText(body, 0)}`;
    case 0x0205: {
      const cri = body.subarray(16);
      const kind = cri[1] === 4 ? `Tunnel ${cri[2] === 2 ? 'Link-Layer' : cri[2] === 0x80 ? 'Busmonitor' : cri[2] === 4 ? 'Raw' : `layer ${hex2(cri[2] ?? 0)}h`}${cri.length > 4 ? `, extended CRI (${cri.length} B)` : ''}` : cri[1] === 3 ? 'Device Management' : `connection type ${hex2(cri[1] ?? 0)}h`;
      return `Control ${hpaiText(body, 0)}, Data ${hpaiText(body, 8)}, ${kind}`;
    }
    case 0x0206: {
      if (body[1] !== 0) return `${ch()}, status ${statusText(body[1])}`;
      const crd = body.subarray(10);
      return `${ch()}, status 00h E_NO_ERROR, Data ${hpaiText(body, 2)}${crd[1] === 4 && crd.length >= 4 ? `, tunnel address ${iaOf(crd, 2)}` : crd[1] === 3 ? ', Device Management' : ''}`;
    }
    case 0x0207: case 0x0209: return `${ch()}, HPAI ${hpaiText(body, 2)}`;
    case 0x0208: case 0x020a: return `${ch()}, status ${statusText(body[1])}`;
    case 0x0420: case 0x0310: return `${ch(1)}, counter ${body[2]}, ${cemiText(body.subarray(4))}`;
    case 0x0421: case 0x0311: return `${ch(1)}, counter ${body[2]}, status ${statusText(body[3])}`;
    case 0x0422: case 0x0424: case 0x0425: case 0x0423: {
      const id = body[4];
      const base = `${ch(1)}, counter ${body[2]}, ${featureName(id)} (${hex2(id)}h)`;
      if (service === 0x0422) return base;
      const value = (v) => (id === 6 && v.length === 2 ? `value ${iaOf(v, 0)}` : `value ${[...v].map(hex2).join('')}`);
      if (service === 0x0423) return `${base}, ${returnCodeText(body[5])}${body.length > 6 ? `, ${value(body.subarray(6))}` : ''}`;
      return `${base}, ${value(body.subarray(6))}`;
    }
    case 0x0530: case 0x0533: return routingText(body);
    case 0x0532: return body.length >= 4 ? `wait time ${(body[2] << 8) | body[3]} ms` : 'body too short';
    case 0x0531: return body.length >= 4 ? `${(body[2] << 8) | body[3]} frames lost` : 'body too short';
    case 0x0202: case 0x020c: return `Control ${hpaiText(body, 0)}`;
    case 0x0204: return `${body.length} B`;
    case 0x0950: case 0x0951: case 0x0952: case 0x0953: case 0x0954: case 0x0955: return secureText(service, body);
    default: return '';
  }
}

export function describeFrame(buf, supportedExtra = null) {
  const b = buf instanceof Uint8Array ? buf : new Uint8Array(buf ?? 0);
  const total = b.length >= 6 ? (b[4] << 8) | b[5] : 0;
  if (b.length < 6 || b[0] !== 6 || b[1] !== 0x10 || total < 6 || total > b.length) {
    return { service: 0, name: 'INVALID', supported: false, info: `invalid frame (${b.length} B): ${[...b.subarray(0, 8)].map(hex2).join(' ')}` };
  }
  const service = (b[2] << 8) | b[3];
  const body = b.subarray(6, total);
  const supported = BASE_SUPPORTED.has(service) || !!supportedExtra?.has(service);
  let info = '';
  try { info = bodyInfo(service, body); } catch { info = 'body not readable'; }
  return { service, name: serviceNameOf(service), supported, info: SERVICE_NAMES.has(service) ? info : `unknown service, body ${body.length} B` };
}

export function formatLogLine(e, label = '') {
  const t = new Date(e.time ?? Date.now()).toISOString().slice(11, 23);
  const head = `${t}${label ? ` [${label}]` : ''}`;
  if (e.dir === 'event') return `${head} ${e.proto ?? ''} ${e.name} ${e.remote ?? ''} ${e.info ?? ''}`.replace(/\s+/g, ' ').trim();
  const arrow = e.dir === 'rx' ? '<-' : '->';
  const flag = e.dir === 'rx' && e.supported === false ? '  *** NOT SUPPORTED ***' : '';
  return `${head} ${arrow} ${e.proto ?? 'udp'} ${e.remote ?? ''} ${e.name} (${e.len ?? '?'} B) ${e.info ?? ''}${e.note ? ` – ${e.note}` : ''}${flag}`.replace(/\s+/g, ' ').trim();
}

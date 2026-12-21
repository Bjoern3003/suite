import { buildFrame, buildHpai, parseHpai } from './knxip.js';

export const TUNNEL_SERVICE = {
  CONNECT_REQUEST: 0x0205, CONNECT_RESPONSE: 0x0206, CONNECTIONSTATE_REQUEST: 0x0207, CONNECTIONSTATE_RESPONSE: 0x0208,
  DISCONNECT_REQUEST: 0x0209, DISCONNECT_RESPONSE: 0x020a, TUNNELING_REQUEST: 0x0420, TUNNELING_ACK: 0x0421,
  TUNNELING_FEATURE_GET: 0x0422, TUNNELING_FEATURE_RESPONSE: 0x0423, TUNNELING_FEATURE_INFO: 0x0425, ROUTING_INDICATION: 0x0530, ROUTING_SYSTEM_BROADCAST: 0x0533,
};
export const CONNECT_STATUS = {
  0x00: 'E_NO_ERROR', 0x0f: 'E_ERROR', 0x21: 'E_CONNECTION_ID', 0x22: 'E_CONNECTION_TYPE', 0x23: 'E_CONNECTION_OPTION', 0x24: 'E_NO_MORE_CONNECTIONS',
  0x25: 'E_NO_MORE_UNIQUE_CONNECTIONS', 0x26: 'E_DATA_CONNECTION', 0x27: 'E_KNX_CONNECTION', 0x28: 'E_AUTHORISATION_ERROR', 0x29: 'E_TUNNELLING_LAYER',
  0x2d: 'E_NO_TUNNELLING_ADDRESS', 0x2e: 'E_CONNECTION_IN_USE',
};
export const TUNNEL_LAYER = { LINK: 0x02, RAW: 0x04, BUSMONITOR: 0x80 };
export const LAYER_REFUSED = new Set([0x29, 0x23]);
export const NO_MORE_CONNECTIONS = 0x24;

export const buildConnectRequest = (ctrl, data, layer = TUNNEL_LAYER.LINK) => buildFrame(TUNNEL_SERVICE.CONNECT_REQUEST, ctrl, data, Uint8Array.from([0x04, 0x04, layer, 0x00]));

export function parseConnectResponse(body) {
  if (!body || body.length < 2) return null;
  const status = body[1];
  if (status !== 0) return { channel: body[0], status, data: null, ia: null };
  const data = parseHpai(body, 2);
  const crd = body.subarray(10);
  const ia = crd.length >= 4 && crd[0] === 4 && crd[1] === 4 ? (crd[2] << 8) | crd[3] : null;
  return { channel: body[0], status, data, ia };
}

export const buildConnectionStateRequest = (channel, ctrl) => buildFrame(TUNNEL_SERVICE.CONNECTIONSTATE_REQUEST, Uint8Array.from([channel, 0]), ctrl);
export const buildDisconnectRequest = (channel, ctrl) => buildFrame(TUNNEL_SERVICE.DISCONNECT_REQUEST, Uint8Array.from([channel, 0]), ctrl);
export const buildDisconnectResponse = (channel, status = 0) => buildFrame(TUNNEL_SERVICE.DISCONNECT_RESPONSE, Uint8Array.from([channel, status]));

export const parseChannelStatus = (body) => (body && body.length >= 2 ? { channel: body[0], status: body[1] } : null);

export const buildTunnelingRequest = (channel, seq, cemi) => buildFrame(TUNNEL_SERVICE.TUNNELING_REQUEST, Uint8Array.from([4, channel, seq & 0xff, 0]), cemi);
export const buildTunnelingAck = (channel, seq, status = 0) => buildFrame(TUNNEL_SERVICE.TUNNELING_ACK, Uint8Array.from([4, channel, seq & 0xff, status]));

export const TUNNEL_FEATURE = { MAX_APDU_LENGTH: 0x07 };
export const buildFeatureGet = (channel, seq, id) => buildFrame(TUNNEL_SERVICE.TUNNELING_FEATURE_GET, Uint8Array.from([4, channel, seq & 0xff, 0]), Uint8Array.from([id, 0]));
export function parseFeatureData(data) {
  if (!data || data.length < 2) return null;
  return { id: data[0], code: data[1], value: data.subarray(2) };
}

export function parseTunnelingRequest(body) {
  if (!body || body.length < 4 || body[0] !== 4) return null;
  return { channel: body[1], seq: body[2], cemi: body.subarray(4) };
}
export function parseTunnelingAck(body) {
  if (!body || body.length < 4 || body[0] !== 4) return null;
  return { channel: body[1], seq: body[2], status: body[3] };
}

export const buildRoutingIndication = (cemi) => buildFrame(TUNNEL_SERVICE.ROUTING_INDICATION, cemi);
export const buildRoutingSystemBroadcast = (cemi) => buildFrame(TUNNEL_SERVICE.ROUTING_SYSTEM_BROADCAST, cemi);

export const tunnelHpai = (local, port, nat) => (nat || !local ? buildHpai('0.0.0.0', 0) : buildHpai(local, port));

import { buildFrame } from './knxip.js';

export const MGMT_SERVICE = { CONFIGURATION_REQUEST: 0x0310, CONFIGURATION_ACK: 0x0311 };
export const DEVICE_MGMT_CONNECTION = 0x03;
export const CEMI_MC = { PROP_READ_REQ: 0xfc, PROP_READ_CON: 0xfb, PROP_WRITE_REQ: 0xf6, PROP_WRITE_CON: 0xf5 };
export const OBJECT_TYPE = { DEVICE: 0, CEMI_SERVER: 8, KNXNETIP_PARAMETER: 11 };
export const PID = { MAX_APDU_LENGTH: 56, MAX_INTERFACE_APDU_LENGTH: 68, KNX_INDIVIDUAL_ADDRESS: 52, ADDITIONAL_INDIVIDUAL_ADDRESSES: 53 };

export const buildMgmtConnectRequest = (ctrl, data) => buildFrame(0x0205, ctrl, data, Uint8Array.from([0x02, DEVICE_MGMT_CONNECTION]));

export const buildConfigRequest = (channel, seq, cemi) => buildFrame(MGMT_SERVICE.CONFIGURATION_REQUEST, Uint8Array.from([4, channel, seq & 0xff, 0]), Uint8Array.from(cemi));
export const buildConfigAck = (channel, seq, status = 0) => buildFrame(MGMT_SERVICE.CONFIGURATION_ACK, Uint8Array.from([4, channel, seq & 0xff, status]));

export function parseConfigRequest(body) {
  if (!body || body.length < 4 || body[0] !== 4) return null;
  return { channel: body[1], seq: body[2], cemi: body.subarray(4) };
}
export function parseConfigAck(body) {
  if (!body || body.length < 4 || body[0] !== 4) return null;
  return { channel: body[1], seq: body[2], status: body[3] };
}

export function buildPropRead({ objectType, instance = 1, pid, count = 1, start = 1 }) {
  return Uint8Array.from([CEMI_MC.PROP_READ_REQ, objectType >> 8, objectType & 0xff, instance, pid, ((count & 0xf) << 4) | ((start >> 8) & 0xf), start & 0xff]);
}

export function parsePropCon(cemi) {
  if (!cemi || cemi.length < 7 || cemi[0] !== CEMI_MC.PROP_READ_CON) return null;
  const count = cemi[5] >> 4;
  const data = cemi.subarray(7);
  return { objectType: (cemi[1] << 8) | cemi[2], instance: cemi[3], pid: cemi[4], count, start: ((cemi[5] & 0xf) << 8) | cemi[6], data, error: count === 0 ? (data.length ? data[0] : 0xff) : null };
}

export function buildPropWrite({ objectType, instance = 1, pid, start = 1, count = 1, data }) {
  return Uint8Array.from([CEMI_MC.PROP_WRITE_REQ, objectType >> 8, objectType & 0xff, instance, pid, ((count & 0xf) << 4) | ((start >> 8) & 0xf), start & 0xff, ...data]);
}

export function parsePropWriteCon(cemi) {
  if (!cemi || cemi.length < 7 || cemi[0] !== CEMI_MC.PROP_WRITE_CON) return null;
  return parsePropCon(Uint8Array.from([CEMI_MC.PROP_READ_CON, ...cemi.subarray(1)]));
}

import { PROTOCOL } from './hid-frame.js';

export const FEATURE = { SUPPORTED_EMI: 0x01, DEVICE_DESCRIPTOR: 0x02, BUS_STATUS: 0x03, MANUFACTURER: 0x04, ACTIVE_EMI: 0x05 };
export const FEATURE_SERVICE = { GET: 0x01, RESPONSE: 0x02, SET: 0x03, INFO: 0x04 };

export const featureGet = (id) => ({ protocol: PROTOCOL.FEATURE, sub: FEATURE_SERVICE.GET, body: Uint8Array.of(id) });
export const featureSet = (id, data) => ({ protocol: PROTOCOL.FEATURE, sub: FEATURE_SERVICE.SET, body: Uint8Array.from([id, ...data]) });

export function parseFeature({ protocol, sub, body }) {
  if (protocol !== PROTOCOL.FEATURE || (sub !== FEATURE_SERVICE.RESPONSE && sub !== FEATURE_SERVICE.INFO) || body.length < 2) return null;
  return { service: sub, id: body[0], data: body.subarray(1) };
}

export function supportedEmis(data) {
  const bits = ((data[0] << 8) | data[1]) & 0x07;
  return { cemi: (bits & 0x04) !== 0, several: (bits & (bits - 1)) !== 0 };
}

export const connectedOf = (data) => (data[0] === 0 ? false : data[0] === 1 ? true : null);

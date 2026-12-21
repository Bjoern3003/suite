export const FEATURE = Object.freeze({ SUPPORTED_EMI_TYPE: 1, DEVICE_DESCRIPTOR: 2, BUS_CONNECTION_STATUS: 3, MANUFACTURER_CODE: 4, ACTIVE_EMI_TYPE: 5, INDIVIDUAL_ADDRESS: 6, MAX_APDU_LENGTH: 7, INFO_SERVICE_ENABLE: 8 });
export const RETURN = Object.freeze({ SUCCESS: 0x00, DATA_MIN: 0xf6, DATA_MAX: 0xf7, DATA_VOID: 0xf8, ACCESS_READ_ONLY: 0xfb, ACCESS_DENIED: 0xfc, ADDRESS_VOID: 0xfd, DATA_TYPE_CONFLICT: 0xfe });
export const FEATURE_SERVICE = Object.freeze({ GET: 0x0422, RESPONSE: 0x0423, SET: 0x0424, INFO: 0x0425 });

export const EMI_CEMI_BIT = 0x0004;
export const EMI_CEMI_ACTIVE = 0x03;

const be16 = (n) => Uint8Array.from([(n >> 8) & 0xff, n & 0xff]);
const bit = (b) => Uint8Array.from([b ? 1 : 0]);
const KNOWN = new Set(Object.values(FEATURE));
const SETTABLE = new Set([FEATURE.INDIVIDUAL_ADDRESS, FEATURE.INFO_SERVICE_ENABLE]);

export function featureValue(host, id) {
  switch (id) {
    case FEATURE.SUPPORTED_EMI_TYPE: return be16(EMI_CEMI_BIT);
    case FEATURE.DEVICE_DESCRIPTOR: return be16(host.deviceDescriptor);
    case FEATURE.BUS_CONNECTION_STATUS: return bit(host.busConnected());
    case FEATURE.MANUFACTURER_CODE: return be16(host.manufacturer);
    case FEATURE.ACTIVE_EMI_TYPE: return Uint8Array.from([EMI_CEMI_ACTIVE]);
    case FEATURE.INDIVIDUAL_ADDRESS: return be16(host.ia());
    case FEATURE.MAX_APDU_LENGTH: return be16(host.maxApdu);
    case FEATURE.INFO_SERVICE_ENABLE: return bit(host.infoEnabled());
    default: return null;
  }
}

export function featureGet(host, id) {
  const value = featureValue(host, id);
  if (!value) return { id, code: RETURN.ADDRESS_VOID, value: null };
  return { id, code: RETURN.SUCCESS, value };
}

export function featureSet(host, id, raw) {
  const sent = Uint8Array.from(raw ?? []);
  if (!KNOWN.has(id)) return { id, code: RETURN.ADDRESS_VOID, value: null, info: [] };
  if (!SETTABLE.has(id)) return { id, code: RETURN.ACCESS_READ_ONLY, value: sent, info: [] };
  if (id === FEATURE.INFO_SERVICE_ENABLE) {
    if (sent.length !== 1) return { id, code: RETURN.DATA_TYPE_CONFLICT, value: sent, info: [] };
    if (sent[0] > 1) return { id, code: RETURN.DATA_VOID, value: sent, info: [] };
    host.setInfoEnabled(sent[0] === 1);
    return { id, code: RETURN.SUCCESS, value: sent, info: [] };
  }
  if (sent.length !== 2) return { id, code: RETURN.DATA_TYPE_CONFLICT, value: sent, info: [] };
  const code = host.setIa((sent[0] << 8) | sent[1]);
  return { id, code, value: sent, info: code === RETURN.SUCCESS ? [FEATURE.INDIVIDUAL_ADDRESS] : [] };
}

export const featureResponseBody = ({ id, code, value }) => Uint8Array.from([id, code, ...(value ?? [])]);
export const featureInfoBody = (id, value) => Uint8Array.from([id, 0, ...value]);

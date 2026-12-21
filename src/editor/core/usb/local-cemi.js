import { CEMI_MC, parsePropCon } from '../../../shared/core/knxip-mgmt.js';

export const M_RESET_IND = 0xf0;
export const COMM_MODE = { LINK: 0x00, BUSMONITOR: 0x01 };
export const PROP_MISSING = 0x07;

export const PROP = {
  SERIAL_NUMBER: [0, 11], MAX_APDU_LENGTH: [0, 56], SUBNET_ADDR: [0, 57], DEVICE_ADDR: [0, 58],
  MEDIUM_TYPE: [8, 51], COMM_MODE: [8, 52], COMM_MODES_SUPPORTED: [8, 64],
};

export function buildPropWrite({ objectType, pid, instance = 1, start = 1, data }) {
  return Uint8Array.from([CEMI_MC.PROP_WRITE_REQ, objectType >> 8, objectType & 0xff, instance, pid, 0x10 | (start >> 8), start & 0xff, ...data]);
}

export function parseLocalCon(cemi) {
  const write = cemi[0] === CEMI_MC.PROP_WRITE_CON;
  const con = parsePropCon(write ? Uint8Array.from([CEMI_MC.PROP_READ_CON, ...cemi.subarray(1)]) : cemi);
  return con && { write, ...con };
}

const MEDIA = { 0x0002: 'TP1', 0x0004: 'PL110', 0x0010: 'RF', 0x0020: 'IP' };
export const mediumOf = (data) => (data.length === 2 ? MEDIA[(data[0] << 8) | data[1]] ?? null : null);

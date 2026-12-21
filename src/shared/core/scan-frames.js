import { PRIORITIES } from './cemi.js';
import { APDU_STD, APDU_MAX, MEM_READ_MAX, MEMX_READ_MAX } from './apdu.js';

const CODE = { 0x29: 'ind', 0x2e: 'con', 0x11: 'req' };
export const TPCI_CONNECT = 0x80;
export const TPCI_DISCONNECT = 0x81;
export const TPCI_ACK = 0xc2;
export const TPCI_NAK = 0xc3;
export const APCI_DD_READ = 0x300;
export const APCI_DD_RESPONSE = 0x340;
export const APCI_PROP_READ = 0x3d5;
export const APCI_PROP_RESPONSE = 0x3d6;
export const APCI_MEM_READ = 0x200;
export const APCI_MEM_RESPONSE = 0x240;
export const APCI_PROP_WRITE = 0x3d7;
export const APCI_MEM_WRITE = 0x280;
export const APCI_MEMX_READ = 0x1fd;

export function buildLData({ dst, tpci, apdu = [], prio, hops = 6, code = 0x11, group = false }) {
  prio ??= group && dst !== 0 ? 'low' : 'system';
  if (!Number.isInteger(dst) || dst < 0 || dst > 0xffff) throw new RangeError(`Ungültige Adresse: ${dst}`);
  if (apdu.length > APDU_MAX) throw new RangeError(`APDU zu lang: ${apdu.length}`);
  if (!Number.isInteger(hops) || hops < 0 || hops > 7) throw new RangeError(`Ungültiger Hop Count: ${hops}`);
  const standard = apdu.length <= APDU_STD;
  const ackRequest = group && dst !== 0 ? 0x02 : 0;
  const ctrl1 = (standard ? 0x80 : 0x00) | 0x20 | 0x10 | (PRIORITIES.indexOf(prio) << 2) | ackRequest;
  const ctrl2 = (group ? 0x80 : 0) | ((hops & 7) << 4);
  return Uint8Array.from([code, 0, ctrl1, ctrl2, 0, 0, dst >> 8, dst & 0xff, apdu.length, tpci, ...apdu]);
}
const dataTpci = (seq, apci) => 0x40 | ((seq & 15) << 2) | ((apci >> 8) & 3);

export const linkFrames = {
  connect: (dst) => buildLData({ dst, tpci: TPCI_CONNECT, prio: 'system' }),
  disconnect: (dst) => buildLData({ dst, tpci: TPCI_DISCONNECT, prio: 'system' }),
  ack: (dst, seq) => buildLData({ dst, tpci: TPCI_ACK | ((seq & 15) << 2), prio: 'system' }),
  nak: (dst, seq) => buildLData({ dst, tpci: TPCI_NAK | ((seq & 15) << 2), prio: 'system' }),
  deviceDescriptorRead: (dst, seq, type = 0) => buildLData({ dst, tpci: dataTpci(seq, APCI_DD_READ), apdu: [APCI_DD_READ & 0xff | (type & 0x3f)] }),
  propertyRead: (dst, seq, object, pid, count = 1, start = 1) => {
    if (!Number.isInteger(count) || count < 1 || count > 15) throw new RangeError(`Ungültige Anzahl: ${count}`);
    if (!Number.isInteger(start) || start < 0 || start > 0xfff) throw new RangeError(`Ungültiger Startindex: ${start}`);
    return buildLData({ dst, tpci: dataTpci(seq, APCI_PROP_READ), apdu: [APCI_PROP_READ & 0xff, object, pid, (count << 4) | ((start >> 8) & 15), start & 0xff] });
  },
  individualAddressRead: (hops = 6) => Uint8Array.from([0x11, 0, 0xb0, 0x80 | ((hops & 7) << 4), 0, 0, 0, 0, 1, 0x01, 0x00]),
  propertyWrite: (dst, seq, object, pid, data) => buildLData({ dst, tpci: dataTpci(seq, APCI_PROP_WRITE),
    apdu: [APCI_PROP_WRITE & 0xff, object, pid, 0x10, 0x01, ...data] }),
  memoryWrite: (dst, seq, address, data) => buildLData({ dst, tpci: dataTpci(seq, APCI_MEM_WRITE),
    apdu: [(APCI_MEM_WRITE & 0xff) | data.length, (address >> 8) & 0xff, address & 0xff, ...data] }),
  memoryExtendedRead: (dst, seq, address, count) => {
    if (!Number.isInteger(count) || count < 1 || count > MEMX_READ_MAX) throw new RangeError(`Ungültige Länge: ${count}`);
    if (!Number.isInteger(address) || address < 0 || address > 0xffffff) throw new RangeError(`Ungültige Speicheradresse: ${address}`);
    return buildLData({ dst, tpci: dataTpci(seq, APCI_MEMX_READ), apdu: [APCI_MEMX_READ & 0xff, count, (address >> 16) & 0xff, (address >> 8) & 0xff, address & 0xff] });
  },
  memoryRead: (dst, seq, address, count) => {
    if (!Number.isInteger(count) || count < 1 || count > MEM_READ_MAX) throw new RangeError(`Ungültige Länge: ${count}`);
    if (!Number.isInteger(address) || address < 0 || address > 0xffff) throw new RangeError(`Ungültige Speicheradresse: ${address}`);
    return buildLData({ dst, tpci: dataTpci(seq, APCI_MEM_READ), apdu: [(APCI_MEM_READ & 0xff) | count, address >> 8, address & 0xff] });
  },
};

export function parseLData(bytes) {
  const b = bytes instanceof Uint8Array ? bytes : Uint8Array.from(bytes ?? []);
  if (b.length < 2 || !(b[0] in CODE)) return null;
  const o = 2 + b[1];
  if (b.length < o + 8) return null;
  const len = b[o + 6];
  if (b.length < o + 8 + len) return null;
  const kind = CODE[b[0]];
  return { kind, src: (b[o + 2] << 8) | b[o + 3], dst: (b[o + 4] << 8) | b[o + 5], group: !!(b[o + 1] & 0x80), ok: kind === 'con' ? !(b[o] & 0x01) : null,
    extended: !(b[o] & 0x80), repeated: kind === 'ind' && !(b[o] & 0x20), tpci: b[o + 7], apdu: b.subarray(o + 8, o + 8 + len) };
}

export function classify(f) {
  const { tpci, apdu } = f;
  if (tpci & 0x80) {
    const code = tpci & 0xc3;
    const type = { 0x80: 'connect', 0x81: 'disconnect', 0xc2: 'ack', 0xc3: 'nak' }[code] ?? 'unnumbered';
    return { type, seq: code === 0xc2 || code === 0xc3 ? (tpci >> 2) & 15 : null, apci: null };
  }
  const apci = apdu.length ? ((tpci & 3) << 8) | apdu[0] : null;
  return { type: tpci & 0x40 ? 'data' : 'unnumbered', seq: tpci & 0x40 ? (tpci >> 2) & 15 : null, apci };
}

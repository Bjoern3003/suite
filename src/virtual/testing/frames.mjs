import { buildLData, linkFrames } from '../bridge/editor-core.mjs';

const tpci = (seq, apci) => 0x40 | ((seq & 15) << 2) | ((apci >> 8) & 3);
const data = (dst, seq, apci, bytes = []) => buildLData({ dst, tpci: tpci(seq, apci), apdu: [apci & 0xff, ...bytes] });
const unnumbered = (dst, apci, bytes = []) => buildLData({ dst, tpci: (apci >> 8) & 3, apdu: [apci & 0xff, ...bytes] });
const broadcast = (apci, bytes = [], hops = 6, system = false) => Uint8Array.from([0x11, 0, system ? 0xa0 : 0xb0, 0x80 | ((hops & 7) << 4), 0, 0, 0, 0, 1 + bytes.length, (apci >> 8) & 3, apci & 0xff, ...bytes]);
const u32 = (n) => [(n >>> 24) & 0xff, (n >> 16) & 0xff, (n >> 8) & 0xff, n & 0xff];
const extAddr = (type, inst, pid) => [type >> 8, type & 0xff, (inst >> 4) & 0xff, ((inst & 15) << 4) | ((pid >> 8) & 15), pid & 0xff];
const sn = (s) => (typeof s === 'string' ? Array.from({ length: 6 }, (_, i) => parseInt(s.slice(i * 2, i * 2 + 2), 16)) : [...s]);

export const frames = {
  connect: linkFrames.connect, disconnect: linkFrames.disconnect, ack: linkFrames.ack, nak: linkFrames.nak,
  deviceDescriptorRead: linkFrames.deviceDescriptorRead,
  deviceDescriptorReadConnectionless: (dst, type = 0) => unnumbered(dst, 0x300 | type),
  memoryRead: linkFrames.memoryRead,
  memoryWrite: (dst, seq, address, bytes) => data(dst, seq, 0x280 | bytes.length, [address >> 8, address & 0xff, ...bytes]),
  memoryBitWrite: (dst, seq, address, and, xor) => data(dst, seq, 0x3d0, [and.length, address >> 8, address & 0xff, ...and, ...xor]),
  memoryExtendedRead: linkFrames.memoryExtendedRead,
  memoryExtendedWrite: (dst, seq, address, bytes) => data(dst, seq, 0x1fb, [bytes.length, (address >> 16) & 0xff, (address >> 8) & 0xff, address & 0xff, ...bytes]),
  userMemoryRead: (dst, seq, address, n) => data(dst, seq, 0x2c0, [((address >> 16) & 15) << 4 | n, (address >> 8) & 0xff, address & 0xff]),
  userMemoryWrite: (dst, seq, address, bytes) => data(dst, seq, 0x2c2, [((address >> 16) & 15) << 4 | bytes.length, (address >> 8) & 0xff, address & 0xff, ...bytes]),
  propertyRead: linkFrames.propertyRead,
  propertyWrite: (dst, seq, object, pid, bytes, count = 1, start = 1) => data(dst, seq, 0x3d7, [object, pid, ((count & 15) << 4) | ((start >> 8) & 15), start & 0xff, ...bytes]),
  propertyDescriptionRead: (dst, seq, object, pid, index = 0) => data(dst, seq, 0x3d8, [object, pid, index]),
  extPropertyRead: (dst, seq, type, inst, pid, count = 1, start = 1) => data(dst, seq, 0x1cc, [...extAddr(type, inst, pid), count, start >> 8, start & 0xff]),
  extPropertyWrite: (dst, seq, type, inst, pid, bytes, count = 1, start = 1, { confirmed = true } = {}) => data(dst, seq, confirmed ? 0x1ce : 0x1d0, [...extAddr(type, inst, pid), count, start >> 8, start & 0xff, ...bytes]),
  extPropertyDescriptionRead: (dst, seq, type, inst, pid, index = 0) => data(dst, seq, 0x1d2, [...extAddr(type, inst, pid), 0, index]),
  functionPropertyExt: (dst, seq, type, inst, pid, bytes = [], { read = false } = {}) => data(dst, seq, read ? 0x1d5 : 0x1d4, [...extAddr(type, inst, pid), ...bytes]),
  loadEvent: (dst, seq, object, bytes) => data(dst, seq, 0x3d7, [object, 5, 0x10, 0x01, ...Array.from({ length: 10 }, (_, i) => bytes[i] ?? 0)]),
  runEvent: (dst, seq, object, bytes) => data(dst, seq, 0x3d7, [object, 6, 0x10, 0x01, ...Array.from({ length: 10 }, (_, i) => bytes[i] ?? 0)]),
  authorizeRequest: (dst, seq, key) => data(dst, seq, 0x3d1, [0x00, ...u32(key)]),
  keyWrite: (dst, seq, level, key) => data(dst, seq, 0x3d3, [level, ...u32(key)]),
  adcRead: (dst, seq, channel, count = 1) => data(dst, seq, 0x180 | channel, [count]),
  restart: (dst, seq) => data(dst, seq, 0x380),
  masterReset: (dst, seq, eraseCode, channel = 0) => data(dst, seq, 0x381, [eraseCode, channel]),
  filterTableOpen: (dst, seq) => data(dst, seq, 0x3c0),
  filterTableRead: (dst, seq, address, n) => data(dst, seq, 0x3c1, [n, address >> 8, address & 0xff]),
  filterTableWrite: (dst, seq, address, bytes, n = bytes.length) => data(dst, seq, 0x3c3, [n, address >> 8, address & 0xff, ...bytes]),
  routerMemoryRead: (dst, seq, address, n) => data(dst, seq, 0x3c8, [n, address >> 8, address & 0xff]),
  routerMemoryWrite: (dst, seq, address, bytes, n = bytes.length) => data(dst, seq, 0x3ca, [n, address >> 8, address & 0xff, ...bytes]),
  routerStatusRead: (dst, seq) => data(dst, seq, 0x3cd, [0x00]),
  routerStatusWrite: (dst, seq, fn) => data(dst, seq, 0x3cf, [fn]),
  functionPropertyCommand: (dst, seq, object, pid, service, info = []) => data(dst, seq, 0x2c7, [object, pid, 0x00, service, ...info]),
  functionPropertyStateRead: (dst, seq, object, pid, service, info = []) => data(dst, seq, 0x2c8, [object, pid, 0x00, service, ...info]),
  functionPropertyRaw: (dst, seq, object, pid, bytes = [], { read = false } = {}) => data(dst, seq, read ? 0x2c8 : 0x2c7, [object, pid, ...bytes]),
  functionPropertyConnectionless: (dst, object, pid, bytes = [], { read = false } = {}) => unnumbered(dst, read ? 0x2c8 : 0x2c7, [object, pid, ...bytes]),
  systemNetworkParameterRead: (objectType, pid, testInfo = 1, { system = false, hops = 6 } = {}) => broadcast(0x1c8, [objectType >> 8, objectType & 0xff, pid >> 4, (pid & 15) << 4, ...(Array.isArray(testInfo) ? testInfo : [testInfo])], hops, system),
  networkParameterRead: (objectType, pid, testInfo = 0, hops = 6) => broadcast(0x3da, [objectType >> 8, objectType & 0xff, pid, ...(Array.isArray(testInfo) ? testInfo : [testInfo])], hops),
  individualAddressRead: (hops) => broadcast(0x100, [], hops),
  individualAddressWrite: (newIa) => broadcast(0x0c0, [newIa >> 8, newIa & 0xff]),
  individualAddressSerialNumberRead: (serial) => broadcast(0x3dc, sn(serial)),
  individualAddressSerialNumberWrite: (serial, newIa) => broadcast(0x3de, [...sn(serial), newIa >> 8, newIa & 0xff, 0, 0, 0, 0]),
  domainAddressWrite: (doa, { system = true } = {}) => broadcast(0x3e0, sn(doa), 6, system),
  domainAddressRead: ({ system = true } = {}) => broadcast(0x3e1, [], 6, system),
  domainAddressSelectiveRead: (bytes = [], { system = true } = {}) => broadcast(0x3e3, bytes, 6, system),
  domainAddressSerialNumberRead: (serial, { system = true } = {}) => broadcast(0x3ec, sn(serial), 6, system),
  domainAddressSerialNumberWrite: (serial, doa, { system = true } = {}) => broadcast(0x3ee, [...sn(serial), ...sn(doa)], 6, system),
};

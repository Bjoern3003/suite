import { buildLData, linkFrames, classify } from './line-scan.js';
import { hexText as hex } from './hex.js';
import { MEM_READ_MAX, MEMX_READ_MAX, USERMEM_MAX, COUPLER_MEM_MAX, APDU_MAX } from './apdu.js';

export const APCI = {
  individualAddressWrite: 0x0c0, individualAddressRead: 0x100, individualAddressResponse: 0x140,
  adcRead: 0x180, adcResponse: 0x1c0,
  memoryExtendedWrite: 0x1fb, memoryExtendedWriteResponse: 0x1fc, memoryExtendedRead: 0x1fd, memoryExtendedReadResponse: 0x1fe,
  memoryRead: 0x200, memoryResponse: 0x240, memoryWrite: 0x280,
  userMemoryRead: 0x2c0, userMemoryResponse: 0x2c1, userMemoryWrite: 0x2c2,
  functionPropertyCommand: 0x2c7, functionPropertyStateRead: 0x2c8, functionPropertyStateResponse: 0x2c9,
  deviceDescriptorRead: 0x300, deviceDescriptorResponse: 0x340, restart: 0x380,
  propertyExtRead: 0x1cc, propertyExtResponse: 0x1cd, propertyExtWriteCon: 0x1ce, propertyExtWriteConRes: 0x1cf, propertyExtWriteUnCon: 0x1d0,
  propertyExtDescriptionRead: 0x1d2, propertyExtDescriptionResponse: 0x1d3, functionPropertyExtCommand: 0x1d4, functionPropertyExtStateRead: 0x1d5, functionPropertyExtStateResponse: 0x1d6,
  filterTableOpen: 0x3c0, filterTableRead: 0x3c1, filterTableResponse: 0x3c2, filterTableWrite: 0x3c3,
  routerMemoryRead: 0x3c8, routerMemoryResponse: 0x3c9, routerMemoryWrite: 0x3ca,
  authorizeRequest: 0x3d1, authorizeResponse: 0x3d2, keyWrite: 0x3d3, keyResponse: 0x3d4,
  propertyRead: 0x3d5, propertyResponse: 0x3d6, propertyWrite: 0x3d7, propertyDescriptionRead: 0x3d8, propertyDescriptionResponse: 0x3d9,
  networkParameterRead: 0x3da, networkParameterResponse: 0x3db, systemNetworkParameterRead: 0x1c8, systemNetworkParameterResponse: 0x1c9,
  serialNumberRead: 0x3dc, serialNumberResponse: 0x3dd, serialNumberWrite: 0x3de,
  domainAddressWrite: 0x3e0, domainAddressRead: 0x3e1, domainAddressResponse: 0x3e2,
  domainAddressSerialNumberRead: 0x3ec, domainAddressSerialNumberResponse: 0x3ed, domainAddressSerialNumberWrite: 0x3ee,
};

export const ERASE = {
  confirmedRestart: 0x01, factoryReset: 0x02, resetIa: 0x03, resetApplication: 0x04, resetParameters: 0x05, resetLinks: 0x06, factoryResetKeepIa: 0x07, resetPersistent: 0x08,
};
export const RESET_ERROR = { 0x00: 'ok', 0x01: 'accessDenied', 0x02: 'unsupportedEraseCode', 0x03: 'invalidChannel' };
export const resetErrorName = (code) => RESET_ERROR[code] ?? 'unknown';
export const RETURN_CODE = {
  0x00: 'E_SUCCESS', 0x01: 'E_SUCCESS_WITH_CRC', 0xf1: 'E_MEMORY_ERROR', 0xf2: 'E_COMMAND_INVALID', 0xf3: 'E_COMMAND_IMPOSSIBLE', 0xf4: 'E_LENGTH_EXCEEDS_MAX_APDU_LENGTH', 0xf5: 'E_DATA_OVERFLOW',
  0xf6: 'E_DATA_MIN', 0xf7: 'E_DATA_MAX', 0xf8: 'E_DATA_VOID', 0xf9: 'E_TEMPORARILY_NOT_AVAILABLE', 0xfa: 'E_ACCESS_WRITE_ONLY', 0xfb: 'E_ACCESS_READ_ONLY', 0xfc: 'E_ACCESS_DENIED',
  0xfd: 'E_ADDRESS_VOID', 0xfe: 'E_DATA_TYPE_CONFLICT', 0xff: 'E_ERROR',
};
export const returnCodeName = (code) => RETURN_CODE[code] ?? `0x${Number(code).toString(16).toUpperCase().padStart(2, '0')}`;

const int = (name, v, min, max) => {
  if (!Number.isInteger(v) || v < min || v > max) throw new RangeError(`Ungültiger Wert für ${name}: ${v}`);
  return v;
};
const octets = (name, bytes, min, max) => {
  const b = Array.from(bytes ?? []);
  if (b.length < min || b.length > max || b.some((x) => !Number.isInteger(x) || x < 0 || x > 255)) throw new RangeError(`Ungültige Daten für ${name}: ${b.length} Oktette`);
  return b;
};
const key32 = (key) => {
  const k = typeof key === 'string' ? parseInt(key, 16) : key;
  if (!Number.isInteger(k) || k < 0 || k > 0xffffffff) throw new RangeError(`Ungültiger Schlüssel: ${key}`);
  return [(k >>> 24) & 0xff, (k >> 16) & 0xff, (k >> 8) & 0xff, k & 0xff];
};
export function serialBytes(serial) {
  if (typeof serial === 'string') {
    const h = serial.replace(/[^0-9a-fA-F]/g, '');
    if (h.length !== 12) throw new RangeError(`Ungültige Seriennummer: ${serial}`);
    return Array.from({ length: 6 }, (_, i) => parseInt(h.slice(i * 2, i * 2 + 2), 16));
  }
  return octets('serial', serial, 6, 6);
}

export const doaBytes = (doa) => serialBytes(doa);

export function crc16Ccitt(bytes, init = 0x1d0f) {
  let crc = init;
  for (const b of bytes) {
    crc ^= (b & 0xff) << 8;
    for (let i = 0; i < 8; i++) crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
  }
  return crc;
}

const tpciOf = (seq, apci) => 0x40 | ((seq & 15) << 2) | ((apci >> 8) & 3);
const connected = (dst, seq, apci, bytes = []) => buildLData({ dst, tpci: tpciOf(seq, apci), apdu: [apci & 0xff, ...bytes] });
const broadcast = (apci, bytes = [], hops = 6) => buildLData({ dst: 0, group: true, tpci: (apci >> 8) & 3, apdu: [apci & 0xff, ...bytes], prio: 'system', hops });
export function asSystemBroadcast(cemi) {
  const b = Uint8Array.from(cemi);
  const o = 2 + b[1];
  if (b.length > o + 7 && b[o + 1] & 0x80 && b[o + 4] === 0 && b[o + 5] === 0) b[o] &= ~0x10;
  return b;
}
export function isSystemBroadcast(cemi) {
  const b = cemi;
  if (!b || b.length < 4) return false;
  const o = 2 + b[1];
  return b.length > o + 7 && (b[o] & 0x10) === 0 && (b[o + 1] & 0x80) !== 0 && b[o + 4] === 0 && b[o + 5] === 0;
}
export const individualFrame = (dst, apci, bytes = []) => buildLData({ dst, tpci: (apci >> 8) & 3, apdu: [apci & 0xff, ...bytes] });
export const extAddress = (objectType, instance, pid) => [objectType >> 8, objectType & 0xff, instance >> 4, ((instance & 15) << 4) | (pid >> 8), pid & 0xff];
export const functionPropertyExtStateRead = (dst, objectType, instance, pid, data = [], seq = null) => (seq === null
  ? individualFrame(dst, APCI.functionPropertyExtStateRead, [...extAddress(objectType, instance, pid), ...data])
  : connected(dst, seq, APCI.functionPropertyExtStateRead, [...extAddress(objectType, instance, pid), ...data]));
export const functionPropertyExtCommand = (dst, objectType, instance, pid, data = [], seq = null) => (seq === null
  ? individualFrame(dst, APCI.functionPropertyExtCommand, [...extAddress(objectType, instance, pid), ...data])
  : connected(dst, seq, APCI.functionPropertyExtCommand, [...extAddress(objectType, instance, pid), ...data]));
const addr16 = (name, a) => { int(name, a, 0, 0xffff); return [a >> 8, a & 0xff]; };

export const mgmtFrames = {
  ...linkFrames,
  memoryWrite: (dst, seq, address, bytes) => {
    const b = octets('A_Memory_Write', bytes, 1, MEM_READ_MAX);
    return connected(dst, seq, APCI.memoryWrite | b.length, [...addr16('address', address), ...b]);
  },
  memoryExtendedWrite: (dst, seq, address, bytes) => {
    const b = octets('A_MemoryExtended_Write', bytes, 1, MEMX_READ_MAX);
    int('address', address, 0, 0xffffff);
    return connected(dst, seq, APCI.memoryExtendedWrite, [b.length, (address >> 16) & 0xff, (address >> 8) & 0xff, address & 0xff, ...b]);
  },
  userMemoryRead: (dst, seq, address, count) => {
    int('address', address, 0, 0xfffff);
    int('count', count, 1, USERMEM_MAX);
    return connected(dst, seq, APCI.userMemoryRead, [((address >> 16) & 15) << 4 | count, (address >> 8) & 0xff, address & 0xff]);
  },
  userMemoryWrite: (dst, seq, address, bytes) => {
    int('address', address, 0, 0xfffff);
    const b = octets('A_UserMemory_Write', bytes, 1, USERMEM_MAX);
    return connected(dst, seq, APCI.userMemoryWrite, [((address >> 16) & 15) << 4 | b.length, (address >> 8) & 0xff, address & 0xff, ...b]);
  },
  propertyWrite: (dst, seq, object, pid, bytes, count = 1, start = 1) => {
    int('object', object, 0, 255); int('pid', pid, 0, 255); int('count', count, 1, 15); int('start', start, 0, 4095);
    return connected(dst, seq, APCI.propertyWrite, [object, pid, (count << 4) | ((start >> 8) & 15), start & 0xff, ...octets('A_PropertyValue_Write', bytes, 0, 250)]);
  },
  propertyExtRead: (dst, seq, objectType, instance, pid, count = 1, start = 1) => {
    int('objectType', objectType, 0, 0xffff); int('instance', instance, 0, 0xfff); int('pid', pid, 0, 0xfff); int('count', count, 1, 255); int('start', start, 0, 0xffff);
    return connected(dst, seq, APCI.propertyExtRead, [objectType >> 8, objectType & 0xff, instance >> 4, ((instance & 15) << 4) | (pid >> 8), pid & 0xff, count, start >> 8, start & 0xff]);
  },
  propertyExtWrite: (dst, seq, objectType, instance, pid, bytes, count = 1, start = 1, confirmed = true) => {
    int('objectType', objectType, 0, 0xffff); int('instance', instance, 0, 0xfff); int('pid', pid, 0, 0xfff); int('count', count, 1, 255); int('start', start, 0, 0xffff);
    const apci = confirmed ? APCI.propertyExtWriteCon : APCI.propertyExtWriteUnCon;
    const body = [objectType >> 8, objectType & 0xff, instance >> 4, ((instance & 15) << 4) | (pid >> 8), pid & 0xff, count, start >> 8, start & 0xff, ...octets('A_PropertyExtValue_Write', bytes, 0, 250)];
    return seq === null ? individualFrame(dst, apci, body) : connected(dst, seq, apci, body);
  },
  propertyExtDescriptionRead: (dst, seq, objectType, instance, pid, index = 0) => {
    int('objectType', objectType, 0, 0xffff); int('instance', instance, 0, 0xfff); int('pid', pid, 0, 0xfff); int('index', index, 0, 255);
    return connected(dst, seq, APCI.propertyExtDescriptionRead, [objectType >> 8, objectType & 0xff, instance >> 4, ((instance & 15) << 4) | (pid >> 8), pid & 0xff, 0, index]);
  },
  propertyDescriptionRead: (dst, seq, object, pid, index = 0) => connected(dst, seq, APCI.propertyDescriptionRead, [int('object', object, 0, 255), int('pid', pid, 0, 255), int('index', index, 0, 255)]),
  restart: (dst, seq) => connected(dst, seq, APCI.restart),
  masterReset: (dst, seq, eraseCode, channel = 0) => connected(dst, seq, APCI.restart | 0x01, [int('eraseCode', eraseCode, 0, 255), int('channel', channel, 0, 255)]),
  authorizeRequest: (dst, seq, key) => connected(dst, seq, APCI.authorizeRequest, [0x00, ...key32(key)]),
  keyWrite: (dst, seq, level, key) => connected(dst, seq, APCI.keyWrite, [int('level', level, 0, 255), ...key32(key)]),
  adcRead: (dst, seq, channel, count = 1) => connected(dst, seq, APCI.adcRead | int('channel', channel, 0, 63), [int('count', count, 1, 255)]),
  functionPropertyCommand: (dst, seq, object, pid, service, info = []) => connected(dst, seq, APCI.functionPropertyCommand, [int('object', object, 0, 255), int('pid', pid, 0, 255), 0x00, int('service', service, 0, 255), ...octets('info', info, 0, 240)]),
  functionPropertyRaw: (dst, seq, object, pid, data = []) => connected(dst, seq, APCI.functionPropertyCommand, [int('object', object, 0, 255), int('pid', pid, 0, 255), ...octets('data', data, 0, APDU_MAX - 3)]),
  functionPropertyStateReadRaw: (dst, seq, object, pid, data = []) => connected(dst, seq, APCI.functionPropertyStateRead, [int('object', object, 0, 255), int('pid', pid, 0, 255), ...octets('data', data, 0, APDU_MAX - 3)]),
  functionPropertyStateRead: (dst, seq, object, pid, service, info = []) => connected(dst, seq, APCI.functionPropertyStateRead, [int('object', object, 0, 255), int('pid', pid, 0, 255), 0x00, int('service', service, 0, 255), ...octets('info', info, 0, 240)]),
  filterTableOpen: (dst, seq) => connected(dst, seq, APCI.filterTableOpen),
  filterTableRead: (dst, seq, address, count) => connected(dst, seq, APCI.filterTableRead, [int('count', count, 1, COUPLER_MEM_MAX), ...addr16('address', address)]),
  filterTableWrite: (dst, seq, address, bytes) => { const b = octets('A_FilterTable_Write', bytes, 1, COUPLER_MEM_MAX); return connected(dst, seq, APCI.filterTableWrite, [b.length, ...addr16('address', address), ...b]); },
  routerMemoryRead: (dst, seq, address, count) => connected(dst, seq, APCI.routerMemoryRead, [int('count', count, 1, COUPLER_MEM_MAX), ...addr16('address', address)]),
  routerMemoryWrite: (dst, seq, address, bytes) => { const b = octets('A_RouterMemory_Write', bytes, 1, COUPLER_MEM_MAX); return connected(dst, seq, APCI.routerMemoryWrite, [b.length, ...addr16('address', address), ...b]); },
  individualAddressRead: (hops = 6) => broadcast(APCI.individualAddressRead, [], hops),
  individualAddressWrite: (newIa) => broadcast(APCI.individualAddressWrite, addr16('ia', newIa)),
  individualAddressSerialNumberRead: (serial) => broadcast(APCI.serialNumberRead, serialBytes(serial)),
  individualAddressSerialNumberWrite: (serial, newIa) => broadcast(APCI.serialNumberWrite, [...serialBytes(serial), ...addr16('ia', newIa), 0, 0, 0, 0]),
  domainAddressWrite: (doa) => broadcast(APCI.domainAddressWrite, doaBytes(doa)),
  domainAddressRead: (hops = 6) => broadcast(APCI.domainAddressRead, [], hops),
  domainAddressSerialNumberRead: (serial) => broadcast(APCI.domainAddressSerialNumberRead, serialBytes(serial)),
  domainAddressSerialNumberWrite: (serial, doa) => broadcast(APCI.domainAddressSerialNumberWrite, [...serialBytes(serial), ...doaBytes(doa)]),
  networkParameterRead: (objectType, pid, testInfo = 0, hops = 6) => broadcast(APCI.networkParameterRead, [int('objectType', objectType, 0, 0xffff) >> 8, objectType & 0xff, int('pid', pid, 0, 255), int('test_info', testInfo, 0, 255)], hops),
  systemNetworkParameterRead: (objectType, pid, operand, hops = 6) => broadcast(APCI.systemNetworkParameterRead, [int('objectType', objectType, 0, 0xffff) >> 8, objectType & 0xff, int('pid', pid, 0, 0xfff) >> 4, (pid & 0x0f) << 4, int('operand', operand, 0, 255)], hops),
};

export function parseMgmt(f) {
  if (!f?.apdu?.length) return null;
  const c = classify(f);
  if (c.apci === null || (c.type !== 'data' && c.type !== 'unnumbered')) return null;
  const a = f.apdu;
  const apci = c.apci;
  switch (apci) {
    case APCI.memoryExtendedReadResponse: return a.length >= 5 ? { type: 'memoryExtRead', returnCode: a[1], address: (a[2] << 16) | (a[3] << 8) | a[4], data: a.subarray(5) } : null;
    case APCI.memoryExtendedWriteResponse: return a.length >= 5 ? { type: 'memoryExtWrite', returnCode: a[1], address: (a[2] << 16) | (a[3] << 8) | a[4], crc: a.length >= 7 ? (a[5] << 8) | a[6] : null } : null;
    case APCI.userMemoryResponse: return a.length >= 4 ? { type: 'userMemory', count: a[1] & 15, address: ((a[1] >> 4) << 16) | (a[2] << 8) | a[3], data: a.subarray(4) } : null;
    case APCI.propertyResponse: return a.length >= 5 ? { type: 'property', object: a[1], pid: a[2], count: a[3] >> 4, start: ((a[3] & 15) << 8) | a[4], data: a.subarray(5) } : null;
    case APCI.propertyExtResponse:
      return a.length >= 9 ? { type: 'propertyExt', objectType: (a[1] << 8) | a[2], instance: (a[3] << 4) | (a[4] >> 4), pid: ((a[4] & 15) << 8) | a[5], count: a[6], start: (a[7] << 8) | a[8], data: a.subarray(9), returnCode: a[6] === 0 && a.length > 9 ? a[9] : null } : null;
    case APCI.propertyExtWriteConRes:
      return a.length >= 10 ? { type: 'propertyExtWrite', objectType: (a[1] << 8) | a[2], instance: (a[3] << 4) | (a[4] >> 4), pid: ((a[4] & 15) << 8) | a[5], count: a[6], start: (a[7] << 8) | a[8], returnCode: a[9] } : null;
    case APCI.propertyExtDescriptionResponse:
      return a.length >= 16 ? { type: 'propertyExtDescription', objectType: (a[1] << 8) | a[2], instance: (a[3] << 4) | (a[4] >> 4), pid: ((a[4] & 15) << 8) | a[5], index: a[7], writable: !!(a[12] & 0x80), pdt: a[12] & 0x3f, max: (a[13] << 8) | a[14], readLevel: a[15] >> 4, writeLevel: a[15] & 15 } : null;
    case APCI.functionPropertyExtStateResponse:
      return a.length >= 7 ? { type: 'functionExt', objectType: (a[1] << 8) | a[2], instance: (a[3] << 4) | (a[4] >> 4), pid: ((a[4] & 15) << 8) | a[5], returnCode: a[6], data: a.subarray(7) } : null;
    case APCI.propertyDescriptionResponse:
      return a.length >= 8 ? { type: 'propertyDescription', object: a[1], pid: a[2], index: a[3], writable: !!(a[4] & 0x80), pdt: a[4] & 0x3f, max: ((a[5] << 8) | a[6]) & 0x0fff, readLevel: a[7] >> 4, writeLevel: a[7] & 15 } : null;
    case APCI.authorizeResponse: return a.length >= 2 ? { type: 'authorize', level: a[1] } : null;
    case APCI.keyResponse: return a.length >= 2 ? { type: 'key', level: a[1] } : null;
    case APCI.functionPropertyStateResponse: return a.length >= 3 ? { type: 'function', object: a[1], pid: a[2], returnCode: a.length >= 4 ? a[3] : null, service: a.length >= 5 ? a[4] : null, info: a.subarray(5) } : null;
    case APCI.filterTableResponse: return a.length >= 4 ? { type: 'filterTable', count: a[1], address: (a[2] << 8) | a[3], data: a.subarray(4) } : null;
    case APCI.routerMemoryResponse: return a.length >= 4 ? { type: 'routerMemory', count: a[1], address: (a[2] << 8) | a[3], data: a.subarray(4) } : null;
    case APCI.domainAddressResponse: return a.length >= 3 ? { type: 'domainAddress', doa: a.length === 7 ? hex(a.subarray(1)) : null, octets: a.length - 1 } : null;
    case APCI.domainAddressSerialNumberResponse: return a.length >= 9 ? { type: 'domainAddressSerialNumber', serial: hex(a.subarray(1, 7)), doa: a.length === 13 ? hex(a.subarray(7)) : null, octets: a.length - 7 } : null;
    case APCI.individualAddressResponse: return { type: 'individualAddress', ia: f.src };
    case APCI.serialNumberResponse: return a.length >= 9 ? { type: 'serialNumber', serial: hex(a.subarray(1, 7)), domain: (a[7] << 8) | a[8] } : null;
    case APCI.systemNetworkParameterResponse: return a.length >= 6 ? { type: 'systemNetworkParameter', objectType: (a[1] << 8) | a[2], pid: (a[3] << 4) | (a[4] >> 4), operand: a[5], result: a.subarray(6) } : null;
    case APCI.networkParameterResponse: return a.length >= 7 ? { type: 'networkParameter', objectType: (a[1] << 8) | a[2], pid: a[3], testInfo: a[4], result: (a[5] << 8) | a[6] } : null;
    default: break;
  }
  const hi = apci & 0x3c0;
  if (hi === APCI.deviceDescriptorResponse) return { type: 'deviceDescriptor', descriptorType: a[0] & 0x3f, mask: a.length >= 3 ? (a[1] << 8) | a[2] : null };
  if (hi === APCI.memoryResponse && a.length >= 3) return { type: 'memory', count: a[0] & 0x3f, address: (a[1] << 8) | a[2], data: a.subarray(3) };
  if (hi === APCI.adcResponse && !(apci >= 0x1c8 && apci <= 0x1d6) && a.length >= 4) return { type: 'adc', channel: a[0] & 0x3f, count: a[1], sum: (a[2] << 8) | a[3] };
  if (hi === APCI.restart && (a[0] & 0x20) && a.length >= 4) {
    const o = a.length === 5 && a[1] === 0 ? 2 : 1;
    return { type: 'restart', errorCode: a[o], error: resetErrorName(a[o]), processTime: (a[o + 1] << 8) | a[o + 2] };
  }
  return null;
}

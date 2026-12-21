import { PRIORITIES, CEMI } from './cemi.js';

export const CEMI_BUSMON = 0x2b;
export const ACK_CODES = { 0xcc: 'ack', 0x0c: 'nak', 0xc0: 'busy' };

const APCI_EXACT = new Map([
  [0x0c0, 'IndividualAddress_Write'], [0x100, 'IndividualAddress_Read'], [0x140, 'IndividualAddress_Response'],
  [0x1c8, 'SystemNetworkParameter_Read'], [0x1c9, 'SystemNetworkParameter_Response'], [0x1ca, 'SystemNetworkParameter_Write'],
  [0x1cc, 'PropertyExtValue_Read'], [0x1cd, 'PropertyExtValue_Response'], [0x1ce, 'PropertyExtValue_WriteCon'], [0x1cf, 'PropertyExtValue_WriteConRes'],
  [0x1d0, 'PropertyExtValue_WriteUnCon'], [0x1d1, 'PropertyExtValue_InfoReport'], [0x1d2, 'PropertyExtDescription_Read'],
  [0x1d3, 'PropertyExtDescription_Response'], [0x1d4, 'FunctionPropertyExtCommand'], [0x1d5, 'FunctionPropertyExtState_Read'],
  [0x1d6, 'FunctionPropertyExtState_Response'],
  [0x1fb, 'MemoryExtended_Write'], [0x1fc, 'MemoryExtended_WriteResponse'], [0x1fd, 'MemoryExtended_Read'], [0x1fe, 'MemoryExtended_ReadResponse'],
  [0x2c0, 'UserMemory_Read'], [0x2c1, 'UserMemory_Response'], [0x2c2, 'UserMemory_Write'], [0x2c4, 'UserMemoryBit_Write'],
  [0x2c5, 'UserManufacturerInfo_Read'], [0x2c6, 'UserManufacturerInfo_Response'], [0x2c7, 'FunctionPropertyCommand'],
  [0x2c8, 'FunctionPropertyState_Read'], [0x2c9, 'FunctionPropertyState_Response'],
  [0x380, 'Restart'], [0x381, 'ConfirmedRestart'], [0x3a1, 'ConfirmedRestart_Response'],
  [0x3c0, 'RoutingTable_Open'], [0x3c1, 'RoutingTable_Read'], [0x3c2, 'RoutingTable_Response'], [0x3c3, 'RoutingTable_Write'],
  [0x3c8, 'RouterMemory_Read'], [0x3c9, 'RouterMemory_Response'], [0x3ca, 'RouterMemory_Write'],
  [0x3cd, 'RouterStatus_Read'], [0x3ce, 'RouterStatus_Response'], [0x3cf, 'RouterStatus_Write'],
  [0x3d0, 'MemoryBit_Write'], [0x3d1, 'Authorize_Request'], [0x3d2, 'Authorize_Response'], [0x3d3, 'Key_Write'], [0x3d4, 'Key_Response'],
  [0x3d5, 'PropertyValue_Read'], [0x3d6, 'PropertyValue_Response'], [0x3d7, 'PropertyValue_Write'],
  [0x3d8, 'PropertyDescription_Read'], [0x3d9, 'PropertyDescription_Response'],
  [0x3da, 'NetworkParameter_Read'], [0x3db, 'NetworkParameter_Response'],
  [0x3dc, 'IndividualAddressSerialNumber_Read'], [0x3dd, 'IndividualAddressSerialNumber_Response'], [0x3de, 'IndividualAddressSerialNumber_Write'],
  [0x3e0, 'DomainAddress_Write'], [0x3e1, 'DomainAddress_Read'], [0x3e2, 'DomainAddress_Response'], [0x3e3, 'DomainAddressSelective_Read'],
  [0x3e4, 'NetworkParameter_Write'], [0x3e5, 'Link_Read'], [0x3e6, 'Link_Response'], [0x3e7, 'Link_Write'],
  [0x3e8, 'GroupPropValue_Read'], [0x3e9, 'GroupPropValue_Response'], [0x3ea, 'GroupPropValue_Write'], [0x3eb, 'GroupPropValue_InfoReport'],
  [0x3ec, 'DomainAddressSerialNumber_Read'], [0x3ed, 'DomainAddressSerialNumber_Response'], [0x3ee, 'DomainAddressSerialNumber_Write'],
  [0x3f0, 'FileStream_InfoReport'], [0x3f1, 'SecureData'],
]);
const APCI_SHORT = new Map([
  [0x000, 'GroupValue_Read'], [0x040, 'GroupValue_Response'], [0x080, 'GroupValue_Write'],
  [0x180, 'ADC_Read'], [0x1c0, 'ADC_Response'],
  [0x200, 'Memory_Read'], [0x240, 'Memory_Response'], [0x280, 'Memory_Write'],
  [0x300, 'DeviceDescriptor_Read'], [0x340, 'DeviceDescriptor_Response'],
]);
const GROUP_SERVICE = { 0x000: 'read', 0x040: 'response', 0x080: 'write' };

export function apciName(apci) {
  if (!Number.isInteger(apci)) return null;
  const exact = APCI_EXACT.get(apci);
  if (exact) return { name: exact, inline: false };
  const short = APCI_SHORT.get(apci & 0x3c0);
  return short ? { name: short, inline: true } : null;
}

const PROPERTY_NAMES = ['OBJECT_TYPE', 'OBJECT_NAME', 'SEMAPHOR', 'GROUP_OBJECT_REFERENCE', 'LOAD_STATE_CONTROL', 'RUN_STATE_CONTROL', 'TABLE_REFERENCE', 'SERVICE_CONTROL',
  'FIRMWARE_REVISION', 'SERVICES_SUPPORTED', 'SERIAL_NUMBER', 'MANUFACTURER_ID', 'PROGRAM_VERSION', 'DEVICE_CONTROL', 'ORDER_INFO', 'PEI_TYPE', 'PORT_CONFIGURATION',
  'POLL_GROUP_SETTINGS', 'MANUFACTURER_DATA'];
const PROPERTY_NAMES_HIGH = { 23: 'ENABLE', 24: 'DESCRIPTION', 25: 'FILE', 26: 'TABLE', 27: 'ENROL', 28: 'VERSION', 29: 'GROUP_OBJECT_LINK', 30: 'MCB_TABLE', 31: 'ERROR_CODE', 32: 'OBJECT_INDEX', 33: 'DOWNLOAD_COUNTER' };
const TYPED_NAMES = {
  0: { 51: 'ROUTING_COUNT', 52: 'MAX_RETRY_COUNT', 53: 'ERROR_FLAGS', 54: 'PROGMODE', 55: 'PRODUCT_ID', 56: 'MAX_APDULENGTH', 57: 'SUBNET_ADDR', 58: 'DEVICE_ADDR', 59: 'PB_CONFIG',
    60: 'ADDR_REPORT', 61: 'ADDR_CHECK', 62: 'OBJECT_VALUE', 63: 'OBJECTLINK', 64: 'APPLICATION', 65: 'PARAMETER', 66: 'OBJECTADDRESS', 67: 'PSU_TYPE', 68: 'PSU_STATUS', 69: 'PSU_ENABLE',
    70: 'DOMAIN_ADDRESS', 71: 'IO_LIST' },
  11: { 51: 'PROJECT_INSTALLATION_ID', 52: 'KNX_INDIVIDUAL_ADDRESS', 53: 'ADDITIONAL_INDIVIDUAL_ADDRESSES', 54: 'CURRENT_IP_ASSIGNMENT_METHOD', 55: 'IP_ASSIGNMENT_METHOD', 56: 'IP_CAPABILITIES',
    57: 'CURRENT_IP_ADDRESS', 58: 'CURRENT_SUBNET_MASK', 59: 'CURRENT_DEFAULT_GATEWAY', 60: 'IP_ADDRESS', 61: 'SUBNET_MASK', 62: 'DEFAULT_GATEWAY', 63: 'DHCP_BOOTP_SERVER', 64: 'MAC_ADDRESS' },
  17: { 51: 'SECURITY_MODE', 52: 'P2P_KEY_TABLE', 53: 'GRP_KEY_TABLE', 54: 'SECURITY_INDIVIDUAL_ADDRESS_TABLE', 55: 'SECURITY_FAILURES_LOG', 56: 'TOOL_KEY', 57: 'SECURITY_REPORT', 58: 'SECURITY_REPORT_CONTROL',
    59: 'SEQUENCE_NUMBER_SENDING', 60: 'ZONE_KEY_TABLE', 61: 'GO_SECURITY_FLAGS' },
};
export function propertyName(pid, objectType = null) {
  if (!Number.isInteger(pid) || pid < 1) return '';
  const n = pid <= 33 ? PROPERTY_NAMES[pid - 1] ?? PROPERTY_NAMES_HIGH[pid] : TYPED_NAMES[objectType]?.[pid];
  return n ? `PID_${n}` : '';
}

export function transportSeq(tpci, group = false) {
  if (!Number.isInteger(tpci)) return null;
  if (tpci & 0x80) { const c = tpci & 0xc3; return c === 0xc2 || c === 0xc3 ? (tpci >> 2) & 0x0f : null; }
  return !group && (tpci & 0x40) ? (tpci >> 2) & 0x0f : null;
}

const ERASE_CODES = { 1: 'ConfirmedRestart' };
const RESTART_ERRORS = { 0: 'NoError', 1: 'AccessDenied', 2: 'UnsupportedEraseCode', 3: 'InvalidChannelNumber' };
const clock = (s) => [Math.floor(s / 3600), Math.floor(s / 60) % 60, s % 60].map((x) => String(x).padStart(2, '0')).join(':');
const hexU = (b) => [...b].map((x) => x.toString(16).padStart(2, '0')).join('').toUpperCase();
const hexL = (b) => hexU(b).toLowerCase();
const word = (d, i) => (d[i] << 8) | d[i + 1];
const addrText = (n) => `$${n.toString(16).toUpperCase().padStart(4, '0')}`;
const serialText = (d) => `${hexU(d.slice(0, 2))}:${hexU(d.slice(2, 6))}`;
const hex2 = (n) => n.toString(16).toUpperCase().padStart(2, '0');
const RETURN_CODES = { 0x00: 'E_SUCCESS', 0xf1: 'E_MEMORY_ERROR', 0xf4: 'E_LENGTH_EXCEEDS_MAX_APDU_LENGTH', 0xf5: 'E_DATA_OVERFLOW', 0xf6: 'E_DATA_MIN', 0xf7: 'E_DATA_MAX', 0xf8: 'E_DATA_VOID',
  0xf9: 'E_TEMPORARILY_NOT_AVAILABLE', 0xfa: 'E_ACCESS_WRITE_ONLY', 0xfb: 'E_ACCESS_READ_ONLY', 0xfc: 'E_ACCESS_DENIED', 0xfd: 'E_ADDRESS_VOID', 0xfe: 'E_DATA_TYPE_CONFLICT', 0xff: 'E_ERROR' };
const returnText = (c) => RETURN_CODES[c] ?? (c === 0x01 ? 'E_SUCCESS_WITH_CRC' : hex2(c));
const PDT_NAMES = new Map([[0x00, 'PDT_CONTROL'], [0x01, 'PDT_CHAR'], [0x02, 'PDT_UNSIGNED_CHAR'], [0x03, 'PDT_INT'], [0x04, 'PDT_UNSIGNED_INT'], [0x05, 'PDT_KNX_FLOAT'], [0x06, 'PDT_DATE'], [0x07, 'PDT_TIME'],
  [0x08, 'PDT_LONG'], [0x09, 'PDT_UNSIGNED_LONG'], [0x0a, 'PDT_FLOAT'], [0x0b, 'PDT_DOUBLE'], [0x0c, 'PDT_CHAR_BLOCK'], [0x0d, 'PDT_POLL_GROUP_SETTINGS'], [0x0e, 'PDT_SHORT_CHAR_BLOCK'],
  [0x0f, 'PDT_DATE_TIME'], [0x10, 'PDT_VARIABLE_LENGTH'], [0x25, 'PDT_REFERENCE'], [0x2f, 'PDT_UTF-8'], [0x30, 'PDT_VERSION'], [0x31, 'PDT_ALARM_INFO'], [0x32, 'PDT_BINARY_INFORMATION'],
  [0x33, 'PDT_BITSET8'], [0x34, 'PDT_BITSET16'], [0x35, 'PDT_ENUM8'], [0x36, 'PDT_SCALING'], [0x3c, 'PDT_NE_VL'], [0x3d, 'PDT_NE_FL'], [0x3e, 'PDT_FUNCTION'], [0x3f, 'PDT_ESCAPE'],
  ...Array.from({ length: 20 }, (_, i) => [0x11 + i, `PDT_GENERIC_${String(i + 1).padStart(2, '0')}`])]);
const OBJECT_TYPES = { 0: 'OT_DEVICE', 17: 'OT_SECURITY' };
export const objectTypeName = (type) => OBJECT_TYPES[type] ?? '';
const isSecret = (objectType, pid) => objectType === 17 && (pid === 56 || pid === 53);

function elementsText(body, count) {
  if (!body.length) return '';
  const size = count > 1 && body.length % count === 0 ? body.length / count : body.length;
  const parts = [];
  for (let i = 0; i < body.length; i += size) parts.push(hexU(body.slice(i, i + size)));
  return parts.join(' ');
}
const pairsText = (pairs) => pairs.filter(([, v]) => v !== null && v !== undefined && v !== '').map(([k, v]) => `${k}=${v}`).join(' ');
const detail = (info, rows = []) => ({ info: Array.isArray(info) ? pairsText(info) : info, rows });

const memoryService = (nibble, withData) => (d) => {
  if (d.length < 3) return null;
  const count = nibble ? d[0] & 0x0f : d[0];
  const address = addrText(word(d, 1));
  const body = withData ? d.slice(3) : [];
  const data = body.length ? hexU(body) : null;
  return detail([['Address', address], ['Count', count], ['Data', data]], [['Address', address], ['Count', count], ['MemoryData', data]]);
};
const extAddress = (d, i) => addrText((d[i] << 16) | (d[i + 1] << 8) | d[i + 2]);
const extMemoryService = (withData) => (d) => {
  if (d.length < 4) return null;
  const address = extAddress(d, 1);
  const body = withData ? d.slice(4) : [];
  const data = body.length ? hexU(body) : null;
  return detail([['Address', address], ['Count', d[0]], ['Data', data]], [['Address', address], ['Count', d[0]], ['MemoryData', data]]);
};
const extMemoryResponse = (withData) => (d) => {
  if (d.length < 4) return null;
  const address = extAddress(d, 1);
  const result = returnText(d[0]);
  const body = withData && d[0] === 0 ? d.slice(4) : [];
  const data = body.length ? hexU(body) : null;
  return detail([['Address', address], ['ResultCode', result], ['Data', data]], [['Address', address], ['ResultCode', result], ['MemoryData', data]]);
};
const propertyService = (d, objectType) => {
  if (d.length < 4) return null;
  const pid = d[1];
  const count = d[2] >> 4;
  const start = ((d[2] & 0x0f) << 8) | d[3];
  const body = d.slice(4);
  const shown = body.length ? elementsText(body, count) : '';
  const masked = body.length && isSecret(objectType, pid) ? '*'.repeat(hexU(body).length) : shown;
  return detail([['ObjectIndex', d[0]], ['PID', pid], ['NumberOfElements', count], ['StartIndex', start], ['Data', masked]],
    [['ObjectIndex', d[0]], ['PropertyId', pid], ['PropertyName', propertyName(pid, objectType)], ['NumberOfElements', count], ['StartIndex', start], ['PropertyData', shown]]);
};
const extId = (d) => ({ type: word(d, 0), instance: (d[2] << 4) | (d[3] >> 4), pid: ((d[3] & 0x0f) << 8) | d[4] });
const propertyExtService = (kind) => (d) => {
  if (d.length < 8) return null;
  const { type, instance, pid } = extId(d);
  const count = d[5];
  const start = word(d, 6);
  const head = [['ObjectType', type], ['Instance', instance], ['PID', pid], ['NumberOfElements', count], ['StartIndex', start]];
  const name = propertyName(pid, type);
  const rowsHead = [['ObjectType', type], ['ObjectName', objectTypeName(type)], ['Instance', instance], ['PropertyId', pid], ['PropertyName', name]];
  if (kind === 'result') {
    if (d.length < 9) return null;
    return detail([...head, ['ResultCode', returnText(d[8])]], [...rowsHead, ['ResultCode', returnText(d[8])]]);
  }
  const body = kind === 'data' ? d.slice(8) : [];
  const shown = body.length ? elementsText(body, count) : '';
  const masked = body.length && isSecret(type, pid) ? '*'.repeat(hexU(body).length) : shown;
  return detail([...head, ['Data', masked]], [...rowsHead, ['StartIndex', start], ['NumberOfElements', count], ['PropertyData', shown]]);
};
const functionExtService = (kind) => (d) => {
  if (d.length < 5) return null;
  const { type, instance, pid } = extId(d);
  const head = [['ObjectType', type], ['Instance', instance], ['PID', pid]];
  const rowsHead = [['ObjectType', type], ['ObjectTypeName', objectTypeName(type)], ['Instance', instance], ['PropertyId', pid], ['PropertyName', propertyName(pid, type)]];
  const rest = d.slice(5);
  if (kind === 'response') {
    if (!rest.length) return null;
    const data = rest.length > 1 ? hexU(rest.slice(1)) : null;
    return detail([...head, ['ResultCode', hex2(rest[0])], ['Data', data]], [...rowsHead, ['ResultCode', rest[0]], ['CommandData', data]]);
  }
  const command = rest.length ? hexU(rest) : null;
  return detail([...head, ['Command', command]], [...rowsHead, ['Command', command]]);
};

const SERVICES = {
  Memory_Read: memoryService(true, false), Memory_Response: memoryService(true, true), Memory_Write: memoryService(true, true),
  RouterMemory_Read: memoryService(false, false), RouterMemory_Response: memoryService(false, true), RouterMemory_Write: memoryService(false, true),
  RoutingTable_Read: memoryService(false, false), RoutingTable_Response: memoryService(false, true), RoutingTable_Write: memoryService(false, true),
  RoutingTable_Open: () => detail(''), Restart: () => detail(''),
  MemoryExtended_Read: extMemoryService(false), MemoryExtended_Write: extMemoryService(true),
  MemoryExtended_WriteResponse: extMemoryResponse(false), MemoryExtended_ReadResponse: extMemoryResponse(true),
  PropertyValue_Read: propertyService, PropertyValue_Response: propertyService, PropertyValue_Write: propertyService,
  PropertyExtValue_Read: propertyExtService('read'), PropertyExtValue_Response: propertyExtService('data'), PropertyExtValue_WriteCon: propertyExtService('data'),
  PropertyExtValue_WriteUnCon: propertyExtService('data'), PropertyExtValue_InfoReport: propertyExtService('data'), PropertyExtValue_WriteConRes: propertyExtService('result'),
  FunctionPropertyExtCommand: functionExtService('command'), FunctionPropertyExtState_Read: functionExtService('command'), FunctionPropertyExtState_Response: functionExtService('response'),
  DeviceDescriptor_Read: (d) => (d.length >= 1 ? detail([['Type', d[0] & 0x3f]], [['DescriptorType', d[0] & 0x3f]]) : null),
  DeviceDescriptor_Response: (d) => {
    if (d.length < 1) return null;
    const type = d[0] & 0x3f;
    return detail(`DeviceDescriptor#${type}=${hexU(d.slice(1))}`, [['DescriptorType', type], ['DescriptorData', hexU(d.slice(1))]]);
  },
  Authorize_Request: (d) => (d.length >= 5 ? detail([['Key', hexU(d.slice(1, 5))]], [['Key', hexU(d.slice(1, 5))]]) : null),
  Authorize_Response: (d) => (d.length >= 1 ? detail([['Level', d[0]]], [['Level', d[0]]]) : null),
  PropertyDescription_Read: (d, objectType) => (d.length >= 3 ? detail([['ObjectIndex', d[0]], ['PID', d[1]], ['PropertyIndex', d[2]]],
    [['ObjectIndex', d[0]], ['PropertyId', d[1]], ['PropertyName', propertyName(d[1], objectType)], ['PropertyIndex', d[2]]]) : null),
  PropertyDescription_Response: (d, objectType) => {
    if (d.length < 6) return null;
    const type = PDT_NAMES.get(d[3] & 0x3f) ?? `PDT_${hex2(d[3] & 0x3f)}`;
    const size = word(d, 4);
    return detail([['ObjectIndex', d[0]], ['PID', d[1]], ['PropertyIndex', d[2]], ['DataType', type], ['MaxSize', size]],
      [['ObjectIndex', d[0]], ['PropertyId', d[1]], ['PropertyName', propertyName(d[1], objectType)], ['PropertyIndex', d[2]], ['DataType', type], ['MaxSize', size]]);
  },
  IndividualAddressSerialNumber_Read: (d) => (d.length >= 6 ? detail([['SNo', serialText(d)]], [['SerialNumber', serialText(d)]]) : null),
  IndividualAddressSerialNumber_Response: (d) => (d.length >= 6 ? detail([['SNo', serialText(d)]], [['SerialNumber', serialText(d)]]) : null),
  DomainAddress_Write: (d) => (d.length >= 6 ? detail([['DoA', serialText(d)]], [['DomainAddress', serialText(d)]]) : null),
  DomainAddress_Response: (d) => (d.length >= 6 ? detail([['DoA', serialText(d)]], [['DomainAddress', serialText(d)]]) : null),
  DomainAddressSerialNumber_Read: (d) => (d.length >= 6 ? detail([['SNo', serialText(d)]], [['SerialNumber', serialText(d)]]) : null),
  DomainAddressSerialNumber_Response: (d) => (d.length >= 12 ? detail([['SNo', serialText(d)], ['DoA', serialText(d.slice(6))]], [['SerialNumber', serialText(d)], ['DomainAddress', serialText(d.slice(6))]]) : null),
  DomainAddressSerialNumber_Write: (d) => (d.length >= 12 ? detail([['SNo', serialText(d)], ['DoA', serialText(d.slice(6))]], [['SerialNumber', serialText(d)], ['DomainAddress', serialText(d.slice(6))]]) : null),
  SystemNetworkParameter_Read: (d) => {
    if (d.length < 4) return null;
    const type = word(d, 0);
    const pid = (d[2] << 4) | (d[3] >> 4);
    const test = d.length > 4 ? hexU(d.slice(4)) : null;
    return detail([['ObjectType', type], ['PID', pid], ['TestInfo', test]], [['ObjectType', type], ['PropertyId', pid], ['TestInfo', test]]);
  },
  ConfirmedRestart: (d) => {
    if (d.length < 2) return null;
    const erase = ERASE_CODES[d[0]] ?? d[0];
    return detail([['EraseCode', erase], ['ChannelNumber', d[1]]], [['EraseCode', erase], ['ChannelNumber', d[1]]]);
  },
  ConfirmedRestart_Response: (d) => {
    if (d.length < 3) return null;
    const error = RESTART_ERRORS[d[0]] ?? d[0];
    const time = clock(word(d, 1));
    return detail([['Error', error], ['ProcessTime', time]], [['Error', error], ['ProcessTime', time]]);
  },
};

export function serviceDetail(tg, { objectType = null } = {}) {
  if (!tg || !Number.isInteger(tg.apci)) return null;
  const name = tg.serviceName ?? apciName(tg.apci)?.name;
  const handler = name ? SERVICES[name] : null;
  if (!handler) return null;
  let d = Array.isArray(tg.data) ? tg.data : [];
  if (apciName(tg.apci)?.inline && tg.fields === undefined) d = [tg.apci & 0x3f, ...d];
  return handler(d, objectType);
}

export function serviceInfo(tg) {
  return serviceDetail(tg)?.info ?? null;
}

export function syncDetail(secure) {
  if (!secure) return null;
  const seqHex = (n) => n.toString(16).padStart(12, '0');
  if (secure.kind === 'syncReq' && Number.isFinite(secure.seq)) {
    return { info: `${pairsText([['SyncReq SourceSeqNr', seqHex(secure.seq)], ['TargetSerNo', secure.serial ?? null]])} (encrypted)`, rows: [['SourceSeqNr', secure.seq], ['TargetSerialNumber', secure.serial ?? null]] };
  }
  if (secure.kind === 'syncRes' && secure.status === 'ok' && Number.isFinite(secure.seq) && Number.isFinite(secure.targetSeq) && secure.challenge) {
    return { info: `SyncRes SourceSeqNr=${seqHex(secure.seq)} TargetSeqNr=${seqHex(secure.targetSeq)} Challenge=${secure.challenge} (encrypted)`,
      rows: [['SourceSeqNr', secure.seq], ['TargetSeqNr', secure.targetSeq], ['Challenge', secure.challenge]] };
  }
  return null;
}
export const hexLower = hexL;

export function parseStatus(b) {
  return { frameError: !!(b & 0x80), bitError: !!(b & 0x40), parityError: !!(b & 0x20), overflow: !!(b & 0x10), lost: !!(b & 0x08), seq: b & 0x07 };
}

export function parseBusmon(bytes) {
  const b = bytes instanceof Uint8Array ? bytes : Uint8Array.from(bytes ?? []);
  if (b.length < 3 || b[0] !== CEMI_BUSMON) return null;
  const addLen = b[1];
  if (addLen === 0xff || b.length < 2 + addLen + 1) return null;
  let status = null;
  let timestamp = null;
  let timestamp32 = null;
  for (let o = 2; o < 2 + addLen;) {
    if (o + 2 > 2 + addLen) return null;
    const type = b[o];
    const len = b[o + 1];
    if (o + 2 + len > 2 + addLen) return null;
    const d = b.subarray(o + 2, o + 2 + len);
    if (type === 0x03 && len === 1) status = parseStatus(d[0]);
    else if (type === 0x04 && len === 2) timestamp = (d[0] << 8) | d[1];
    else if (type === 0x06 && len === 4) timestamp32 = ((d[0] << 24) | (d[1] << 16) | (d[2] << 8) | d[3]) >>> 0;
    o += 2 + len;
  }
  return { status, timestamp, timestamp32, frame: [...b.subarray(2 + addLen)], raw: [...b] };
}

export function fcsOk(octets) {
  if (octets.length < 2) return false;
  let x = 0;
  for (let i = 0; i < octets.length - 1; i++) x ^= octets[i];
  return ((~x) & 0xff) === octets[octets.length - 1];
}

export function serviceLabel(tpci, apci) {
  if (tpci & 0x80) return { 0x80: 'T_Connect', 0x81: 'T_Disconnect', 0xc2: 'T_ACK', 0xc3: 'T_NAK' }[tpci & 0xc3] ?? null;
  return apciName(apci)?.name ?? null;
}

const MEMORY = new Set(['Memory_Read', 'Memory_Response', 'Memory_Write']);
const PROPERTY = new Set(['PropertyValue_Read', 'PropertyValue_Response', 'PropertyValue_Write']);
export function serviceFields(name, apdu) {
  if (MEMORY.has(name) && apdu.length >= 3) return { count: apdu[0] & 0x0f, address: (apdu[1] << 8) | apdu[2] };
  if (name === 'DeviceDescriptor_Read' || name === 'DeviceDescriptor_Response') return { descriptorType: apdu[0] & 0x3f };
  if (PROPERTY.has(name) && apdu.length >= 5) return { objectIndex: apdu[1], propertyId: apdu[2], count: apdu[3] >> 4, start: ((apdu[3] & 0x0f) << 8) | apdu[4] };
  if (name === 'PropertyDescription_Read' && apdu.length >= 4) return { objectIndex: apdu[1], propertyId: apdu[2], propertyIndex: apdu[3] };
  if (name === 'IndividualAddress_Write' && apdu.length >= 3) return { newAddress: (apdu[1] << 8) | apdu[2] };
  if (name === 'Restart') return { restartType: 0 };
  if (name === 'ConfirmedRestart') return apdu.length >= 3 ? { restartType: 1, eraseCode: apdu[1], channel: apdu[2] } : { restartType: 1 };
  if (name === 'ConfirmedRestart_Response' && apdu.length >= 4) return { errorCode: apdu[1], processTime: (apdu[2] << 8) | apdu[3] };
  return {};
}

export function decodeTransport({ tpci, apdu, group, dst }) {
  const out = { transport: null, seq: null, apci: null, serviceName: null, service: 'other', data: [], small: false, fields: {} };
  if (tpci & 0x80) {
    const code = tpci & 0xc3;
    const name = { 0x80: 'T_Connect', 0x81: 'T_Disconnect', 0xc2: 'T_ACK', 0xc3: 'T_NAK' }[code] ?? null;
    out.transport = name;
    out.serviceName = name;
    if (code === 0xc2 || code === 0xc3) out.seq = (tpci >> 2) & 0x0f;
    return out;
  }
  const broadcast = group && dst === 0;
  out.transport = group ? (broadcast ? 'T_Data_Broadcast' : 'T_Data_Group') : (tpci & 0x40 ? 'T_Data_Connected' : 'T_Data_Individual');
  if (!group && tpci & 0x40) out.seq = (tpci >> 2) & 0x0f;
  if (!apdu.length) { out.serviceName = out.transport; return out; }
  const apci = ((tpci & 0x03) << 8) | apdu[0];
  out.apci = apci;
  const svc = apciName(apci);
  out.serviceName = svc?.name ?? null;
  const groupSvc = group && !broadcast ? GROUP_SERVICE[apci & 0x3c0] : undefined;
  if (groupSvc) {
    const small = apdu.length === 1;
    out.service = groupSvc;
    out.small = small && groupSvc !== 'read';
    out.data = small ? (groupSvc === 'read' ? [] : [apdu[0] & 0x3f]) : [...apdu.subarray(1)];
    return out;
  }
  out.data = svc?.inline ? [apdu[0] & 0x3f, ...apdu.subarray(1)] : [...apdu.subarray(1)];
  if (svc) out.fields = serviceFields(svc.name, apdu);
  return out;
}

export function decodeLpdu(bytes) {
  const b = bytes instanceof Uint8Array ? bytes : Uint8Array.from(bytes ?? []);
  if (b.length === 1) return ACK_CODES[b[0]] ? { type: 'ack', ack: ACK_CODES[b[0]] } : { type: 'unknown' };
  if (b.length < 2) return { type: 'unknown' };
  const ctrl = b[0];
  const fcs = fcsOk(b);
  if (ctrl === 0xf0 && b.length === 7) {
    return { type: 'poll', format: 'poll', src: (b[1] << 8) | b[2], dst: (b[3] << 8) | b[4], group: true, expected: b[5] & 0x0f, fcsOk: fcs, lengthOk: true };
  }
  const extended = (ctrl & 0xd3) === 0x10;
  const standard = (ctrl & 0xd3) === 0x90;
  if (!extended && !standard) return { type: 'unknown', fcsOk: fcs };
  const head = extended ? 8 : 7;
  if (b.length < head + 1) return { type: 'unknown', format: extended ? 'extended' : 'standard', fcsOk: fcs };
  const ctrl2 = extended ? b[1] : b[5];
  const o = extended ? 2 : 1;
  const src = (b[o] << 8) | b[o + 1];
  const dst = (b[o + 2] << 8) | b[o + 3];
  const lg = extended ? b[6] : b[5] & 0x0f;
  const tpci = b[head - 1];
  const group = !!(ctrl2 & 0x80);
  const apdu = b.subarray(head, Math.min(b.length - 1, head + lg));
  const base = {
    type: 'frame', format: extended ? 'extended' : 'standard', src, dst, group, prio: PRIORITIES[(ctrl >> 2) & 3], hops: (ctrl2 >> 4) & 7,
    repeat: !(ctrl & 0x20), length: lg, tpci, fcsOk: fcs, lengthOk: b.length === head + lg + 1,
  };
  if (extended) base.eff = ctrl2 & 0x0f;
  return { ...base, ...decodeTransport({ tpci, apdu, group, dst }) };
}

export function busmonFlags(tg) {
  const s = tg?.status;
  return [tg?.repeat && 'W', s?.frameError && 'F', s?.bitError && 'B', s?.parityError && 'P', s?.overflow && 'O', s?.lost && 'L',
    tg?.fcsOk === false && 'C', tg?.lengthOk === false && 'N', tg?.secure && 'E'].filter(Boolean).join('');
}

const hex = (b) => [...b].map((x) => x.toString(16).padStart(2, '0')).join(' ');

export function busmonTelegram(cemi) {
  const p = parseBusmon(cemi);
  if (!p) return null;
  const f = decodeLpdu(p.frame);
  return {
    kind: 'busmon', frameKind: f.type, ack: f.ack ?? null, src: f.src, dst: f.dst, group: !!f.group, broadcast: !!f.group && f.dst === 0,
    tpci: f.tpci ?? null, prio: f.prio ?? null, hops: f.hops ?? null, repeat: !!f.repeat, service: f.service ?? 'other', serviceName: f.serviceName ?? null, apci: f.apci ?? null,
    transport: f.transport ?? null, seq: f.seq ?? null, format: f.format ?? null, fields: f.fields ?? {}, data: f.data ?? [], small: !!f.small,
    expected: f.expected ?? null, fcsOk: f.fcsOk ?? null, lengthOk: f.lengthOk ?? null, status: p.status, timestamp: p.timestamp, timestamp32: p.timestamp32,
    frame: hex(p.frame), raw: hex(p.raw),
  };
}

export function busmonFromCemi(cemi) {
  const b = cemi instanceof Uint8Array ? cemi : Uint8Array.from(cemi ?? []);
  if (b.length < 2 || b[0] !== CEMI.L_DATA_IND) return null;
  const o = 2 + b[1];
  if (b.length < o + 8) return null;
  const ctrl1 = b[o];
  const ctrl2 = b[o + 1];
  const lg = b[o + 6];
  if (b.length < o + 8 + lg) return null;
  const tpci = b[o + 7];
  const apdu = b.subarray(o + 8, o + 8 + lg);
  const src = (b[o + 2] << 8) | b[o + 3];
  const dst = (b[o + 4] << 8) | b[o + 5];
  const group = !!(ctrl2 & 0x80);
  const d = decodeTransport({ tpci, apdu, group, dst });
  return {
    kind: 'busmon', via: 'routing', frameKind: 'frame', ack: null, src, dst, group, broadcast: group && dst === 0, tpci, prio: PRIORITIES[(ctrl1 >> 2) & 3], hops: (ctrl2 >> 4) & 7,
    repeat: !(ctrl1 & 0x20), service: d.service, serviceName: d.serviceName, apci: d.apci, transport: d.transport, seq: d.seq, format: ctrl1 & 0x80 ? 'standard' : 'extended',
    fields: d.fields, data: d.data, small: d.small, expected: null, fcsOk: null, lengthOk: null, status: null, timestamp: null, timestamp32: null, frame: '', raw: hex(b),
  };
}

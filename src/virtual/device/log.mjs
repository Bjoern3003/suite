import { parseLData, classify } from '../bridge/editor-core.mjs';
import { iaText } from '../bridge/editor-core.mjs';

const hx = (b, sep = '') => [...b].map((x) => x.toString(16).toUpperCase().padStart(2, '0')).join(sep);
const hex4 = (n) => `0x${n.toString(16).toUpperCase().padStart(4, '0')}`;

const NAMES = new Map([
  [0x100, 'A_IndividualAddress_Read'], [0x140, 'A_IndividualAddress_Response'], [0x0c0, 'A_IndividualAddress_Write'],
  [0x3dc, 'A_IndividualAddressSerialNumber_Read'], [0x3dd, 'A_IndividualAddressSerialNumber_Response'], [0x3de, 'A_IndividualAddressSerialNumber_Write'],
  [0x1fd, 'A_MemoryExtended_Read'], [0x1fe, 'A_MemoryExtended_ReadResponse'], [0x1fb, 'A_MemoryExtended_Write'], [0x1fc, 'A_MemoryExtended_WriteResponse'],
  [0x2c0, 'A_UserMemory_Read'], [0x2c1, 'A_UserMemory_Response'], [0x2c2, 'A_UserMemory_Write'], [0x3d0, 'A_MemoryBit_Write'],
  [0x3d1, 'A_Authorize_Request'], [0x3d2, 'A_Authorize_Response'], [0x3d3, 'A_Key_Write'], [0x3d4, 'A_Key_Response'],
  [0x2c7, 'A_FunctionPropertyCommand'], [0x2c8, 'A_FunctionPropertyState_Read'], [0x2c9, 'A_FunctionPropertyState_Response'],
  [0x3c0, 'A_FilterTable_Open'], [0x3c1, 'A_FilterTable_Read'], [0x3c2, 'A_FilterTable_Response'], [0x3c3, 'A_FilterTable_Write'],
  [0x3c8, 'A_RouterMemory_Read'], [0x3c9, 'A_RouterMemory_Response'], [0x3ca, 'A_RouterMemory_Write'], [0x3cd, 'A_RouterStatus_Read'], [0x3ce, 'A_RouterStatus_Response'], [0x3cf, 'A_RouterStatus_Write'],
  [0x3da, 'A_NetworkParameter_Read'], [0x3db, 'A_NetworkParameter_Response'],
  [0x3e0, 'A_DomainAddress_Write'], [0x3e1, 'A_DomainAddress_Read'], [0x3e2, 'A_DomainAddress_Response'], [0x3e3, 'A_DomainAddressSelective_Read'],
  [0x3ec, 'A_DomainAddressSerialNumber_Read'], [0x3ed, 'A_DomainAddressSerialNumber_Response'], [0x3ee, 'A_DomainAddressSerialNumber_Write'],
  [0x1c8, 'A_SystemNetworkParameter_Read'], [0x1c9, 'A_SystemNetworkParameter_Response'], [0x1ca, 'A_SystemNetworkParameter_Write'],
  [0x3d5, 'A_PropertyValue_Read'], [0x3d6, 'A_PropertyValue_Response'], [0x3d7, 'A_PropertyValue_Write'], [0x3d8, 'A_PropertyDescription_Read'], [0x3d9, 'A_PropertyDescription_Response'],
  [0x1cc, 'A_PropertyExtValue_Read'], [0x1cd, 'A_PropertyExtValue_Response'], [0x1ce, 'A_PropertyExtValue_WriteCon'], [0x1cf, 'A_PropertyExtValue_WriteConResponse'], [0x1d0, 'A_PropertyExtValue_WriteUnCon'], [0x1d2, 'A_PropertyExtDescription_Read'], [0x1d4, 'A_FunctionPropertyExtCommand'], [0x1d5, 'A_FunctionPropertyExtState_Read'], [0x1d6, 'A_FunctionPropertyExtState_Response'], [0x1d3, 'A_PropertyExtDescription_Response'],
]);
const MASKED = [[0x3c0, 0x300, 'A_DeviceDescriptor_Read'], [0x3c0, 0x340, 'A_DeviceDescriptor_Response'], [0x3c0, 0x200, 'A_Memory_Read'], [0x3c0, 0x240, 'A_Memory_Response'],
  [0x3c0, 0x280, 'A_Memory_Write'], [0x3c0, 0x180, 'A_ADC_Read'], [0x3c0, 0x1c0, 'A_ADC_Response'], [0x3c0, 0x380, 'A_Restart']];

export function serviceName(apci) {
  if (NAMES.has(apci)) return NAMES.get(apci);
  for (const [mask, value, name] of MASKED) if ((apci & mask) === value) return name;
  return `APCI_${apci.toString(16).toUpperCase().padStart(3, '0')}`;
}

function detail(apci, a) {
  const d = {};
  if ([0x3c1, 0x3c2, 0x3c3, 0x3c8, 0x3c9, 0x3ca].includes(apci)) {
    d.n = a[1]; d.address = (a[2] << 8) | a[3]; d.data = [...a.subarray(4)];
  } else if (apci === 0x2c7 || apci === 0x2c8 || apci === 0x2c9) {
    d.object = a[1]; d.pid = a[2]; d.data = [...a.subarray(3)];
  } else if (apci === 0x3da || apci === 0x3db || apci === 0x3cd || apci === 0x3ce || apci === 0x3cf) {
    d.data = [...a.subarray(1)];
  } else if ((apci & 0x3c0) === 0x200 || (apci & 0x3c0) === 0x240 || (apci & 0x3c0) === 0x280) {
    d.n = apci & 0x3f;
    if (a.length >= 3) { d.address = (a[1] << 8) | a[2]; d.data = [...a.subarray(3)]; }
  } else if (apci === 0x1fd || apci === 0x1fb) {
    d.n = a[1]; d.address = (a[2] << 16) | (a[3] << 8) | a[4]; d.data = [...a.subarray(5)];
  } else if (apci === 0x1fe || apci === 0x1fc) {
    d.returnCode = a[1]; d.address = (a[2] << 16) | (a[3] << 8) | a[4]; d.data = [...a.subarray(5)];
  } else if (apci === 0x2c0 || apci === 0x2c1 || apci === 0x2c2) {
    d.n = a[1] & 15; d.address = ((a[1] >> 4) << 16) | (a[2] << 8) | a[3]; d.data = [...a.subarray(4)];
  } else if (apci === 0x3d0) {
    d.n = a[1]; d.address = (a[2] << 8) | a[3]; d.data = [...a.subarray(4)];
  } else if (apci === 0x3d5 || apci === 0x3d6 || apci === 0x3d7) {
    d.object = a[1]; d.pid = a[2]; d.count = a[3] >> 4; d.start = ((a[3] & 15) << 8) | a[4]; d.data = [...a.subarray(5)];
  } else if ((apci >= 0x1cc && apci <= 0x1d0) || (apci >= 0x1d2 && apci <= 0x1d5)) {
    d.objectType = (a[1] << 8) | a[2]; d.instance = (a[3] << 4) | (a[4] >> 4); d.pid = ((a[4] & 15) << 8) | a[5]; d.data = [...a.subarray(6)];
  } else if (apci === 0x3d8 || apci === 0x3d9) {
    d.object = a[1]; d.pid = a[2]; d.index = a[3]; d.data = [...a.subarray(4)];
  } else if ((apci & 0x3c0) === 0x380) {
    const b = a[0];
    if (b & 0x20) { d.restartType = 'response'; d.errorCode = a[1]; d.processTime = (a[2] << 8) | a[3]; } else if (b & 1) { d.restartType = 'masterReset'; d.eraseCode = a[1]; d.channel = a[2]; } else d.restartType = 'basic';
  } else if (apci === 0x3d1) { d.key = hx(a.subarray(2, 6)); } else if (apci === 0x3d3) { d.level = a[1]; d.key = hx(a.subarray(2, 6)); } else if (apci === 0x3d2 || apci === 0x3d4) { d.level = a[1]; } else if ((apci & 0x3c0) === 0x180 || (apci & 0x3c0) === 0x1c0) {
    d.channelNo = apci & 0x3f; d.count = a[1]; if (a.length >= 4) d.sum = (a[2] << 8) | a[3];
  } else if ((apci & 0x3c0) === 0x300 || (apci & 0x3c0) === 0x340) {
    d.type = apci & 0x3f; if (a.length >= 3) d.mask = (a[1] << 8) | a[2];
  } else if (apci === 0x0c0) { d.ia = (a[1] << 8) | a[2]; } else if (apci === 0x3dc || apci === 0x3dd) { d.serial = hx(a.subarray(1, 7)); } else if (apci === 0x3de) { d.serial = hx(a.subarray(1, 7)); d.ia = (a[7] << 8) | a[8]; }
  return d;
}

export function describeService(apci, a) {
  return { apci, service: serviceName(apci), ...detail(apci, a ?? new Uint8Array(0)) };
}

const GROUP_VALUE = new Map([[0x000, 'GroupValue_Read'], [0x040, 'GroupValue_Response'], [0x080, 'GroupValue_Write']]);
const TL = { connect: 'T_Connect', disconnect: 'T_Disconnect', ack: 'T_ACK', nak: 'T_NAK' };

export function decodeFrame(cemi) {
  const f = parseLData(cemi);
  if (!f) return null;
  const c = classify(f);
  const e = { kind: f.kind, src: f.src, dst: f.dst, group: f.group, transport: c.type, seq: c.seq, apci: c.apci, hex: hx(cemi), service: null, summary: '' };
  const dstText = f.group ? (f.dst === 0 ? 'Broadcast' : `${f.dst >> 11}/${(f.dst >> 8) & 7}/${f.dst & 255}`) : iaText(f.dst);
  const route = `${f.kind} ${iaText(f.src)}→${dstText}`;
  if (c.apci !== null) {
    e.service = f.group && GROUP_VALUE.has(c.apci & 0x3c0) ? GROUP_VALUE.get(c.apci & 0x3c0) : serviceName(c.apci);
    Object.assign(e, detail(c.apci, f.apdu));
    const bits = [];
    if (e.address !== undefined) bits.push(hex4(e.address));
    if (e.object !== undefined) bits.push(`Obj ${e.object} PID ${e.pid}`);
    if (e.n !== undefined) bits.push(`n=${e.n}`);
    if (e.data?.length) bits.push(hx(e.data, ' '));
    if (e.eraseCode !== undefined) bits.push(`Erase ${e.eraseCode}`);
    e.summary = `${route} ${e.service}${c.seq !== null ? ` #${c.seq}` : ''} ${bits.join(' ')}`.trim();
  } else e.summary = `${route} ${TL[c.type] ?? c.type}${c.seq !== null ? ` #${c.seq}` : ''}`;
  return e;
}

export const RECORD_MAX = 20000;

function checkMax(n) {
  if (n !== Infinity && !(Number.isInteger(n) && n >= 1)) throw new RangeError(`Mitschrift: max muss eine ganze Zahl ab 1 oder Infinity sein, nicht ${n}`);
  return n;
}

export function createRecorder({ now = () => Date.now(), max = Infinity } = {}) {
  const t0 = now();
  const entries = [];
  let limit = checkMax(max);
  let total = 0;
  let discarded = 0;
  const trim = () => {
    const over = entries.length - limit;
    if (over <= 0) return;
    if (over === 1) entries.shift(); else entries.splice(0, over);
    discarded += over;
  };
  const rec = {
    entries,
    add(dir, cemi, extra = {}) {
      const e = decodeFrame(cemi);
      if (!e) return null;
      const entry = { t: now() - t0, dir, ...extra, ...e };
      entries.push(entry);
      total++;
      trim();
      return entry;
    },
    note(dir, extra = {}) {
      const entry = { t: now() - t0, dir, ...extra };
      entries.push(entry);
      return entry;
    },
    clear() { entries.length = 0; },
    get max() { return limit; },
    setMax(n) { limit = checkMax(n); trim(); },
    get total() { return total; },
    get discarded() { return discarded; },
    of: (name) => entries.filter((e) => e.service === name),
    where: (fn) => entries.filter(fn),
    text: () => entries.map((e) => `+${String(e.t).padStart(5)}ms ${e.dir.padEnd(3)} ${e.device ? `[${e.device}] ` : ''}${e.dropped ? '(verloren) ' : ''}${e.summary}`).join('\n'),
  };
  return rec;
}

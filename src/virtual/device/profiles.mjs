
import { PDT, OBJECT_TYPE, P, serviceControlPid, serialPid, manufacturerPid, orderInfoPid, hardwareTypePid, firmwarePid, deviceControlPid, progModePid, maxApduPid, ioListPid, lsmPid, runPid, tableRefPid, mcbPid, appIdPid, obj, lsmIds, SUBTYPES_ABS, tablePid, ipParameterObject } from './profile-parts.mjs';
import { COUPLER_MASKS, COUPLER_PROFILES, couplerProfile } from './profiles-coupler.mjs';
import { rfMediumObject, rfRepeatCounterPid, rfSerialTablePid } from './rf-object.mjs';
export { PDT, OBJECT_TYPE, COUPLER_MASKS, COUPLER_PROFILES, couplerProfile };

const IP_DEVICE_SERVICES = Object.freeze({ core: 1, deviceManagement: 1, tunnelling: 1, routing: 0 });
const IP_DEVICE_SERVICES_V2 = Object.freeze({ ...IP_DEVICE_SERVICES, core: 2 });

function bcu1(mask) {
  return {
    mask, family: 'bcu1', name: `BCU 1 ${mask.toString(16).padStart(4, '0')}`, ipMedium: false, maxApdu: 15,
    authorize: { levels: 0, default: false },
    features: { properties: false, verifyMode: false, memoryExtended: false, userMemory: false, snServices: false, serial: false , bitWrite: false, adc: { 1: 'bus', 4: 'pei' }, masterReset: 'ignore81' },
    progMode: 'memory',
    lsm: null,
    run: { ids: [], memory: {} },
    memory: {
      size: 0x10000, iaMirror: 0x0117, idMem: { 3: { addr: 0x0104, len: 4, short: true } }, checksum: true,
      regions: [
        { name: 'ram', from: 0x0050, to: 0x005d, type: 'ram' },
        { name: 'progMode', from: 0x0060, to: 0x0061, type: 'ram', when: 'progMem' },
        { name: 'userRam', from: 0x00ce, to: 0x00e0, type: 'ram' },
        { name: 'eeprom', from: 0x0100, to: 0x0200, type: 'eeprom' },
      ],
      identity: [{ addr: 0x0104, what: 'manufacturerByte' }],
      factory: [[0x010d, [0x00]], [0x010e, [0x60]], [0x0116, [0x01]]],
    },
    objects: [],
  };
}

function bcu2(mask) {
  const hex = mask.toString(16).padStart(4, '0');
  return {
    mask, family: 'bcu2', name: `BCU 2 ${hex}`, ipMedium: false, maxApdu: 15,
    authorize: { levels: 4, default: true },
    features: { properties: true, verifyMode: true, memoryExtended: false, userMemory: false, snServices: true , serial: true , bitWrite: true, adc: { 1: 'bus' }, masterReset: 'ignore81' },
    progMode: 'memory',
    lsm: { via: 'property', ids: lsmIds([[1, 1, 'addressTable'], [2, 2, 'associationTable'], [3, 3, 'application', true]]), subtypes: SUBTYPES_ABS, heap: null, mcb: false, pid7: 'u16', appLsm: 3 },
    run: { ids: [3], memory: {} },
    memory: {
      size: 0x10000, iaMirror: 0x0117, idMem: { 3: { addr: 0x0103, len: 5, short: false } }, checksum: false,
      regions: [
        { name: 'rom', from: 0x004e, to: 0x0050, type: 'rom' },
        { name: 'progMode', from: 0x0060, to: 0x0061, type: 'ram', when: 'progMem' },
        { name: 'ram', from: 0x00bd, to: 0x00e0, type: 'ram' },
        { name: 'eeprom', from: 0x0100, to: 0x0470, type: 'eeprom' },
        { name: 'systemEeprom', from: 0x0470, to: 0x04e0, type: 'eeprom', read: 1, write: 1 },
        { name: 'ram2', from: 0x0972, to: 0x098a, type: 'ram' },
      ],
      identity: [{ addr: 0x004e, what: 'maskVersion' }, { addr: 0x0101, what: 'manufacturer' }],
      factory: [[0x010d, [0x00]], [0x010e, [0x60]], [0x0116, [0x01]]],
    },
    objects: [
      obj(0, OBJECT_TYPE.device, [serviceControlPid(), serialPid(), manufacturerPid(mask === 0x0020 ? null : 1), orderInfoPid(), P(16, 'peiType', 'UNSIGNED_CHAR', 1), P(17, 'hwConfig', 'UNSIGNED_CHAR', 1, { write: 1 }),
        P(18, 'const', 'POLL_GROUP_SETTINGS', 3, { value: [0, 0, 0] }), ...(mask === 0x0025 ? [hardwareTypePid()] : []), deviceControlPid(), maxApduPid()]),
      obj(1, OBJECT_TYPE.addressTable, [lsmPid(), tableRefPid(2)]),
      obj(2, OBJECT_TYPE.associationTable, [lsmPid(), tableRefPid(2)]),
      obj(3, OBJECT_TYPE.application, [lsmPid(), tableRefPid(2), appIdPid(), runPid()]),
    ],
  };
}

const BIM_REGIONS = [
  { name: 'progMode', from: 0x0060, to: 0x0061, type: 'ram', when: 'progMem' },
  { name: 'loadControl', from: 0x0100, to: 0x0110, type: 'ram', when: 'lsmMem' },
  { name: 'ram', from: 0x0700, to: 0x0800, type: 'ram' },
  { name: 'eeprom', from: 0x4000, to: 0x6000, type: 'eeprom' },
  { name: 'eeprom2', from: 0x6000, to: 0xb600, type: 'eeprom' },
  { name: 'system', from: 0xb600, to: 0xb800, type: 'rom' },
  { name: 'eeprom3', from: 0xb800, to: 0xc000, type: 'eeprom' },
];
function bim(mask) {
  const hex = mask.toString(16).padStart(4, '0');
  const m0700 = mask === 0x0700;
  const rf = mask === 0x2705;
  const stamp = mask === 0x0705 || mask === 0x5705 || rf;
  const lsm = { via: stamp ? 'both' : 'memory', ids: lsmIds([[1, 1, 'addressTable'], [2, 2, 'associationTable'], [3, 3, 'application', true], [4, 4, 'peiProgram', true]]), subtypes: SUBTYPES_ABS, heap: null, mcb: stamp, pid7: m0700 ? null : 'u16', appLsm: 3,
    mem: { control: 0x0104, status: 0xb6ea, controlLen: 12 } };
  return {
    mask, family: 'bim', name: `BIM M112 ${rf ? 'RF ' : ''}${hex}`, ipMedium: mask === 0x5705, rfMedium: rf, maxApdu: 15,
    ipServices: mask === 0x5705 ? IP_DEVICE_SERVICES : null,
    authorize: { levels: 16, default: true },
    features: { properties: !m0700, verifyMode: stamp, memoryExtended: rf , userMemory: false, snServices: true , serial: true , propertyExt: rf , bitWrite: !m0700, adc: { 1: 'bus' }, masterReset: rf ? 'basic' : 'ignore81' },
    progMode: stamp ? 'both' : 'memory',
    lsm,
    run: { ids: [3, 4], memory: { 3: 0x0101, 4: 0x0102 } },
    memory: {
      size: 0x10000,
      iaMirror: 0x4001,
      idMem: m0700 ? { 3: { addr: 0xb6e5, len: 5, short: false }, 4: { addr: 0xb6e0, len: 5, short: false } } : {},
      checksum: false,
      regions: BIM_REGIONS,
      identity: m0700 ? [{ addr: 0xb61a, what: 'serial' }, { addr: 0xb607, what: 'order9' }] : [],
      assocPtrMem: m0700 ? 0xb6f8 : null,
      factory: [],
    },
    objects: m0700 ? [] : [
      obj(0, OBJECT_TYPE.device, [serialPid(), orderInfoPid(), manufacturerPid(stamp ? 1 : null), ...(stamp ? [hardwareTypePid(), firmwarePid()] : []), deviceControlPid(), progModePid(), maxApduPid(), ...(rf ? [rfRepeatCounterPid(), rfSerialTablePid()] : [])]),
      obj(1, OBJECT_TYPE.addressTable, [lsmPid('lsmProp'), ...(stamp ? [mcbPid()] : [tableRefPid(2)])]),
      obj(2, OBJECT_TYPE.associationTable, [lsmPid('lsmProp'), tableRefPid(2), ...(stamp ? [mcbPid()] : [])]),
      obj(3, OBJECT_TYPE.application, [lsmPid('lsmProp'), appIdPid(), runPid(), ...(stamp ? [mcbPid()] : [])]),
      obj(4, OBJECT_TYPE.peiProgram, [lsmPid('lsmProp'), appIdPid(), runPid(), ...(stamp ? [mcbPid()] : [])]),
      ...(mask === 0x5705 ? [ipParameterObject(5)] : []),
      ...(rf ? [rfMediumObject(5)] : []),
    ],
  };
}

function systemB(mask) {
  const hex = mask.toString(16).padStart(4, '0');
  const rf = mask === 0x27b0;
  const lsmObj = (index, type, extra = []) => obj(index, type, [lsmPid(), tableRefPid(4), mcbPid(), ...extra]);
  const tableObj = (index, type) => lsmObj(index, type, [tablePid()]);
  return {
    mask, family: 'systemB', name: `System B ${rf ? 'RF ' : ''}${hex}`, ipMedium: mask === 0x57b0, rfMedium: rf, maxApdu: 15,
    ipServices: mask === 0x57b0 ? IP_DEVICE_SERVICES_V2 : null,
    authorize: { levels: 4, default: true },
    features: { properties: true, verifyMode: true, memoryExtended: true, userMemory: true, snServices: true, serial: true , propertyExt: true , bitWrite: true, adc: mask === 0x07b0 ? { 1: 'bus' } : {}, masterReset: true },
    progMode: 'property',
    lsm: { via: 'property', ids: lsmIds([[1, 1, 'addressTable'], [2, 2, 'associationTable'], [3, 9, 'groupObjectTable'], [4, 3, 'application', true], [5, 4, 'peiProgram', true]]), subtypes: [0x0b], heap: { base: 0x1000, limit: 0x100000, align: 0x100 }, mcb: true, pid7: 'u32', appLsm: 4, clearIdOnUnload: true },
    run: { ids: [4, 5], memory: {} },
    memory: { size: 0x100000, iaMirror: null, idMem: {}, checksum: false, regions: [], identity: [], factory: [] },
    objects: [
      obj(0, OBJECT_TYPE.device, [serialPid(), manufacturerPid(1), orderInfoPid(1), hardwareTypePid(), firmwarePid(), progModePid(), deviceControlPid(), maxApduPid(), ioListPid(), ...(rf ? [rfRepeatCounterPid(), rfSerialTablePid()] : [])]),
      tableObj(1, OBJECT_TYPE.addressTable),
      tableObj(2, OBJECT_TYPE.associationTable),
      tableObj(3, OBJECT_TYPE.groupObjectTable),
      lsmObj(4, OBJECT_TYPE.application, [appIdPid(), runPid()]),
      lsmObj(5, OBJECT_TYPE.peiProgram, [appIdPid(), runPid()]),
      ...(mask === 0x57b0 ? [ipParameterObject(6)] : []),
      ...(rf ? [rfMediumObject(6)] : []),
    ],
  };
}

const BUILDERS = [[[0x0010, 0x0011, 0x0012, 0x0013], bcu1], [[0x0020, 0x0021, 0x0025], bcu2], [[0x0700, 0x0701, 0x0705, 0x5705, 0x2705], bim], [[0x07b0, 0x57b0, 0x27b0], systemB]];

export const RF_APDU_MAX = 238;
export const MAX_APDU_LIMIT = Object.freeze({ 0x0912: 254, 0x091a: 254, 0x2920: 254, 0x07b0: 254, 0x57b0: 254, 0x0705: 47, 0x2705: RF_APDU_MAX, 0x27b0: RF_APDU_MAX });
export const maxApduLimit = (mask) => MAX_APDU_LIMIT[mask] ?? 15;
export const SECURE_APDU_NEEDED = 34;
const hasPid56 = (profile) => !!profile.objects?.some((o) => o.type === OBJECT_TYPE.device && o.props.some((p) => p.pid === 56));
export function maxApduOf(profile) {
  return hasPid56(profile) ? maxApduLimit(profile.mask) : 15;
}

export const PROFILES = new Map(BUILDERS.flatMap(([masks, build]) => masks.map((m) => [m, build(m)])));
export const FAMILIES = { bcu1: [0x0010, 0x0011, 0x0012, 0x0013], bcu2: [0x0020, 0x0021, 0x0025], bim: [0x0700, 0x0701, 0x0705, 0x5705, 0x2705], systemB: [0x07b0, 0x57b0, 0x27b0] };
export const RF_MASKS = [0x2705, 0x27b0];
export const MASKS = [...PROFILES.keys()];

function shiftedBim5705() {
  const std = PROFILES.get(0x5705);
  return { ...std, objects: [...std.objects.filter((o) => o.type !== OBJECT_TYPE.ipParameter), obj(5, 8, []), ipParameterObject(6)] };
}
let systemBIp = null;
function systemBWithIpObject() {
  systemBIp ??= { ...PROFILES.get(0x07b0), objects: [...PROFILES.get(0x07b0).objects, ipParameterObject(6)] };
  return systemBIp;
}
let bcu1Ext = null;
function bcu1WithExtObjects() {
  const base = PROFILES.get(0x0012);
  bcu1Ext ??= {
    ...base, name: `${base.name} (Ext, ANNAHME Interface-Objekte)`, extObjects: true,
    features: { ...base.features, properties: true, serial: true , propertyExt: true },
    objects: [obj(0, OBJECT_TYPE.device, [serialPid(), manufacturerPid(), orderInfoPid(), hardwareTypePid(), maxApduPid(), ioListPid()]), ipParameterObject(1)],
  };
  return bcu1Ext;
}
export function absentObjectsProblem(profile, list) {
  if (!Array.isArray(list) || !list.every((i) => Number.isInteger(i) && i >= 0 && i <= 255)) return { code: 'list' };
  if (!list.length) return null;
  if (profile.coupler || profile.mask !== 0x07b0) return { code: 'mask' };
  if (list.includes(0)) return { code: 'device' };
  const have = new Set(profile.objects.map((o) => o.index));
  const unknown = list.filter((i) => !have.has(i));
  if (unknown.length) return { code: 'unknown', indices: unknown };
  return null;
}

export function withoutObjects(profile, list) {
  const problem = absentObjectsProblem(profile, list);
  if (problem) throw new RangeError(`absentObjects: ${problem.code}${problem.indices ? ` ${problem.indices.join(',')}` : ''}`);
  if (!list.length) return profile;
  const gone = new Set(list);
  return {
    ...profile,
    objects: profile.objects.filter((o) => !gone.has(o.index)),
    lsm: profile.lsm ? { ...profile.lsm, ids: profile.lsm.ids.filter((d) => !gone.has(d.id)), removed: [...gone] } : profile.lsm,
  };
}

export function profileOf(mask, { style = null, layout = null, ipObject = false, extObjects = false } = {}) {
  if (extObjects && mask === 0x0012 && layout === null) return bcu1WithExtObjects();
  if (ipObject && mask === 0x07b0 && layout === null) return systemBWithIpObject();
  if (layout !== null && layout !== 'shifted') throw new RangeError(`Ungültige Objektlage: ${layout}`);
  if (layout === 'shifted') {
    if (mask === 0x5705) return shiftedBim5705();
    if (COUPLER_PROFILES.has(mask)) return couplerProfile(mask, style, { layout });
    throw new RangeError(`Keine verschobene Objektlage für Maske ${mask.toString(16).padStart(4, '0')}`);
  }
  const p = PROFILES.get(mask);
  if (p) return p;
  if (COUPLER_PROFILES.has(mask)) return style ? couplerProfile(mask, style) : COUPLER_PROFILES.get(mask);
  throw new RangeError(`Kein Gerätedummy für Maske ${mask.toString(16).padStart(4, '0')}`);
}

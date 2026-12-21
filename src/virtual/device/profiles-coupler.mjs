import { LL_TIMEOUTS } from './rf-object.mjs';
import { OBJECT_TYPE, P, serialPid, manufacturerPid, orderInfoPid, hardwareTypePid, firmwarePid, deviceControlPid, progModePid, lsmPid, ioListPid, tableRefPid, mcbPid, appIdPid, obj, lsmIds, cplState, cplBytes } from './profile-parts.mjs';

const hex4 = (m) => m.toString(16).padStart(4, '0');

const routeCount = () => cplState(51, 'routeCount', 'UNSIGNED_CHAR', 1, { read: 3 });
const maxApduAlways = () => P(56, 'maxApdu', 'UNSIGNED_INT', 2);
const runErrorPid = () => P(53, 'const', 'UNSIGNED_CHAR', 1, { value: [0xff], read: 2 });
const lcProps = () => [cplState(52, 'mainCfg', 'GENERIC_01', 1, { write: 2 }), cplState(53, 'subCfg', 'GENERIC_01', 1, { write: 2 }), cplState(54, 'mainGrp', 'GENERIC_01', 1, { write: 2 }), cplState(55, 'subGrp', 'GENERIC_01', 1, { write: 2 })];
const routeFunction = () => P(56, 'cplFunction', 'FUNCTION', 1, { write: 2 });
const couplServ = () => cplState(57, 'couplServ', 'BITSET8', 1, { write: 2 });
const maxRouting = () => cplState(58, 'maxRouting', 'UNSIGNED_INT', 2);
const couplerType = () => cplState(59, 'couplerType', 'ENUM8', 1, { write: 2 });
const daFilterTable = () => cplBytes(68, 'BITSET8', 1, 32, null, { fixedCount: true });
const tempDaControl = () => P(69, 'cplFunction', 'FUNCTION', 1, { write: 2 });
const segmentStatus = () => P(70, 'const', 'GENERIC_01', 1, { value: [0x00] });
const rfSbcControl = () => P(112, 'cplFunction', 'FUNCTION', 1, { write: 2 });
const ipSbcControl = () => P(120, 'cplFunction', 'FUNCTION', 1, { read: 2, write: 2 });
const rfMultiControl = (pid) => P(pid, 'cplFunctionStored', 'FUNCTION', 1, { write: 2, stored: 1, init: [0x24] });
const rfMultiRxReady = () => cplBytes(88, 'BINARY_INFORMATION', 1, 1, [0]);
const rfMultiCouplerProps = () => [
  P(82, 'cplArray', 'GENERIC_11', 11, { max: 255, write: 2 }),
  P(83, 'cplArray', 'GENERIC_03', 3, { max: 255, write: 2 }),
  cplBytes(92, 'BITSET8', 1, 1, [0], { write: 3 }),
  P(93, 'cplArray', 'GENERIC_02', 2, { max: 64, write: 2 }),
  P(94, 'cplArray', 'GENERIC_10', 10, { max: 255, write: 2 }),
];
const ipObject = (index) => obj(index, OBJECT_TYPE.ipParameter, [
  cplBytes(51, 'UNSIGNED_INT', 2, 1, [0, 0]),
  P(52, 'ipIa', 'UNSIGNED_INT', 2, { write: 2 }),
  P(53, 'cplArray', 'UNSIGNED_INT', 2, { max: 8, write: 2 }),
  P(54, 'ipMethod', 'UNSIGNED_CHAR', 1),
  cplBytes(55, 'UNSIGNED_CHAR', 1, 1, [4]),
  P(56, 'ipConst', 'BITSET8', 1, { value: [0x07] }),
  P(57, 'ipCurrent', 'UNSIGNED_LONG', 4, { field: 'ip' }), P(58, 'ipCurrent', 'UNSIGNED_LONG', 4, { field: 'mask' }), P(59, 'ipCurrent', 'UNSIGNED_LONG', 4, { field: 'gateway' }),
  cplBytes(60, 'UNSIGNED_LONG', 4, 1, [0, 0, 0, 0]), cplBytes(61, 'UNSIGNED_LONG', 4, 1, [0, 0, 0, 0]), cplBytes(62, 'UNSIGNED_LONG', 4, 1, [0, 0, 0, 0]),
  P(63, 'ipConst', 'UNSIGNED_LONG', 4, { value: [0, 0, 0, 0] }),
  P(64, 'ipMac', 'GENERIC_06', 6),
  P(65, 'ipConst', 'UNSIGNED_LONG', 4, { value: [224, 0, 23, 12] }),
  cplBytes(66, 'UNSIGNED_LONG', 4, 1, [224, 0, 23, 12]),
  cplBytes(67, 'UNSIGNED_CHAR', 1, 1, [16]),
  P(68, 'ipConst', 'UNSIGNED_INT', 2, { value: ({ capabilities }) => [0, capabilities()] }),
  P(69, 'ipConst', 'UNSIGNED_CHAR', 1, { value: [0] }),
  P(70, 'ipConst', 'UNSIGNED_CHAR', 1, { value: [0] }),
  cplBytes(71, 'BINARY_INFORMATION', 1, 1, [0]),
  P(72, 'cplBytes', 'UNSIGNED_INT', 2, { counter: 'overflowToIp' }), P(73, 'cplBytes', 'UNSIGNED_INT', 2, { counter: 'overflowToKnx' }),
  P(74, 'cplBytes', 'UNSIGNED_LONG', 4, { counter: 'transmitToIp' }), cplBytes(75, 'UNSIGNED_LONG', 4, 1, [0, 0, 0, 0]),
  cplBytes(76, 'UNSIGNED_CHAR', 1, 30, null),
  cplBytes(78, 'UNSIGNED_INT', 2, 1, [0, 100]),
  cplBytes(201, 'UNSIGNED_CHAR', 1, 16, null), cplBytes(202, 'UNSIGNED_CHAR', 1, 16, null),
]);

const BCU1_REGIONS = [
  { name: 'progMode', from: 0x0060, to: 0x0061, type: 'ram', when: 'progMem' },
  { name: 'eeprom', from: 0x0100, to: 0x0200, type: 'eeprom' },
];

const legacyMemory = (lkdef, { checksum = true, iaMirror = 0x0117 } = {}) => ({
  size: 0x10000, iaMirror, idMem: {}, checksum, regions: BCU1_REGIONS, identity: [],
  factory: [[0x010d, [0x00]], [0x010e, [0x60]], [0x0116, [0x01]], [0x011a, [0xff]], [0x011b, [lkdef]], [0x011c, [0x33]]],
});
const ROUTER_AUTHORIZE = { levels: 4, default: true, proForma: true };
const FILTER_1 = { type: 1, from: 0x0200, to: 0x1000, size: 3584 };
const FILTER_2 = { type: 2, from: 0x0200, to: 0x2200, size: 8192 };

const base = (mask, name, extra) => ({
  mask, family: 'coupler', name: `${name} ${hex4(mask)}`, ipMedium: mask === 0x091a, maxApdu: 15,
  ipServices: mask === 0x091a ? { core: 1, deviceManagement: 1, tunnelling: 1, routing: 0 } : null,
  authorize: { levels: 0, default: false },
  features: { properties: false, verifyMode: false, memoryExtended: false, userMemory: false, snServices: false, serial: false , bitWrite: false, adc: {}, masterReset: 'ignore81' },
  progMode: 'memory', lsm: null, run: { ids: [], memory: {} }, objects: [],
  ...extra,
});

function bcu1Coupler(mask) {
  return base(mask, mask === 0x0900 ? 'Koppler (BCU 1)' : 'Linienkoppler', {
    memory: legacyMemory(mask === 0x0911 ? 0xd3 : 0x13),
    coupler: { style: 'legacy', filter: FILTER_1, routerObject: null, primaryObject: null, routerLsm: null, deviceLsm: null, slave: true, filterServices: true, functionProp: false, lcFromMemory: true, lcProps: false,
      syncProps: false, routesExtended: false, couplerType: null, lkdef: mask === 0x0911 ? 'lkdef2' : 'lkdef1', testModeClear: 'app', couplerTypes: null, segment: null },
  });
}

function legacyRouter(mask, layout = null) {
  const ip = mask === 0x091a;
  const ipAt = layout === 'shifted' ? 3 : 2;
  return base(mask, ip ? 'KNXnet/IP-Router (legacy)' : 'Linienkoppler (legacy)', {
    authorize: ROUTER_AUTHORIZE,
    features: { properties: true, verifyMode: true, memoryExtended: false, userMemory: false, snServices: true, serial: true, bitWrite: false, adc: {}, masterReset: 'ignore81' },
    lsm: { via: 'property', ids: lsmIds([[1, OBJECT_TYPE.router, 'router', false, []]]), subtypes: [], heap: null, mcb: false, pid7: null, appLsm: 1 },
    memory: legacyMemory(0xd3),
    objects: [
      obj(0, OBJECT_TYPE.device, [serialPid(), manufacturerPid(), routeCount(), deviceControlPid(), ...(ip ? [hardwareTypePid()] : []), ioListPid()]),
      obj(1, OBJECT_TYPE.router, [lsmPid(), ...lcProps(), maxRouting()]),
      ...(ip && ipAt !== 2 ? [obj(2, 7, [])] : []),
      ...(ip ? [ipObject(ipAt)] : []),
    ],
    coupler: { style: 'legacy', filter: FILTER_1, routerObject: 1, primaryObject: null, routerLsm: 1, deviceLsm: null, slave: true, filterServices: true, functionProp: false, lcFromMemory: true, lcProps: true,
      syncProps: true, routesExtended: false, couplerType: mask === 0x0912 ? 1 : null, lkdef: 'lkdef2', testModeClear: true, couplerTypes: null , segment: null },
  });
}

function newRouter(mask, { segment = false, proxy = false, layout = null } = {}) {
  const ip = mask === 0x091a;
  const seg = ip ? segment : segment || proxy;
  const shifted = layout === 'shifted';
  const routerAt = shifted && !ip ? 2 : 1;
  const prog = { name: 'progMode', from: 0x0060, to: 0x0061, type: 'ram', when: 'progMem' };
  const lcFilter = { name: 'lcFilter', from: 0x0200, to: 0x2200, type: 'eeprom', when: 'cplFilterMem' };
  const memory = { size: 0x10000, iaMirror: null, idMem: {}, checksum: false, regions: ip ? [prog, { name: 'eeprom', from: 0x0100, to: 0x0200, type: 'eeprom' }, lcFilter] : [prog, lcFilter], identity: [], factory: [] };
  return base(mask, ip ? 'KNXnet/IP-Router' : 'Linienkoppler', {
    ...(ip ? { ipServices: { core: 2, deviceManagement: 1, tunnelling: 1, routing: 0 } } : {}),
    authorize: ip ? ROUTER_AUTHORIZE : { levels: 4, default: true },
    features: { properties: true, verifyMode: true, memoryExtended: true, userMemory: false, snServices: true , serial: true, bitWrite: false, adc: {},
      masterReset: seg ? true : 'ignore81' },
    progMode: 'both',
    lsm: { via: 'property', ids: lsmIds([[routerAt, OBJECT_TYPE.router, 'router', false, []], ...(seg ? [[2, OBJECT_TYPE.router, 'router2', false, []]] : [])]), subtypes: [], heap: null, mcb: false, pid7: null, appLsm: routerAt, ...(seg ? { addedLater: [2] } : {}) },
    memory,
    objects: [
      obj(0, OBJECT_TYPE.device, [progModePid(), serialPid(), manufacturerPid(), deviceControlPid(), routeCount(), maxApduAlways(), runErrorPid(), ...(ip || seg ? [hardwareTypePid()] : []), shifted && ip ? P(71, 'cplIoList', 'UNSIGNED_INT', 2, { max: 8 }) : ioListPid()]),
      ...(shifted && !ip ? [obj(1, 17, [])] : []),
      obj(routerAt, OBJECT_TYPE.router, [lsmPid(), ...lcProps(), routeFunction(), couplServ(), maxRouting(), ...(ip ? [ipSbcControl()] : []), ...(!ip || seg ? [couplerType()] : []), ...(seg ? [segmentStatus()] : [])]),
      ...(shifted && ip ? [obj(2, 7, []), obj(3, 8, []), ipObject(4), obj(5, 17, []), obj(6, 50001, [])] : ip && !seg ? [ipObject(2)] : []),
      ...(seg ? [obj(2, OBJECT_TYPE.router, [lsmPid(), daFilterTable(), tempDaControl(), segmentStatus()])] : []),
      ...(ip && seg ? [ipObject(3)] : []),
    ],
    coupler: { style: 'new', filter: ip ? { ...FILTER_2, type: 3 } : FILTER_2, routerObject: routerAt, primaryObject: null, routerLsm: routerAt, deviceLsm: null, slave: false, filterServices: true, functionProp: true, lcFromMemory: false, lcProps: true,
      syncProps: false, routesExtended: true, couplerType: ip ? (seg ? 2 : null) : 1, lkdef: null, ipSbc: ip ,
      couplerTypes: ip ? (seg ? [2] : null) : seg ? [0, 1, 2] : [0, 1],
      segment: seg ? { primaryObject: 1, secondaryObject: 2, secondaryLsm: 2 } : null, proxy: !!proxy && !ip, primaryLsm: null },
  });
}

const objectIndexPid = (index) => P(29, 'const', 'UNSIGNED_CHAR', 1, { value: [index] });
const rf2920Object = (index) => obj(index, OBJECT_TYPE.rfMedium, [cplBytes(51, 'GENERIC_01', 1, 1, [0]),
  P(52, 'const', 'BITSET8', 1, { value: [0x0d] }), cplBytes(53, 'GENERIC_01', 1, 1, [0x02]), P(61, 'cplArray', 'GENERIC_03', 3, { max: 8, write: 2 }), P(62, 'cplQuality', 'GENERIC_04', 4, { max: 8 }), P(63, 'cplFunction', 'FUNCTION', 1, { write: 2 }),
  P(89, 'const', 'ENUM8', 1, { value: [0x00] }), cplBytes(96, 'UNSIGNED_LONG', 4, 5, LL_TIMEOUTS, { fixedCount: true }), cplBytes(56, 'GENERIC_06', 6, 1, [0xff, 0xff, 0xff, 0xff, 0xff, 0xff]), cplBytes(57, 'BINARY_INFORMATION', 1, 1, [0]), cplBytes(78, 'GENERIC_01', 1, 1, [0], { read: 2, allowed: [0, 1, 3] }), rfMultiRxReady(), ...rfMultiCouplerProps()]);

function coupler2920(mask, { segment: seg = false, proxy = false, layout = null } = {}) {
  const segment = seg || proxy;
  const sh = layout === 'shifted';
  const [primary, secondary] = sh ? [2, 3] : [1, 2];
  const rfAt = sh ? 1 : 3;
  const lteLsm = 5;
  return base(mask, 'Medienkoppler (Coupler 2.0)', {
    authorize: { levels: 4, default: true },
    features: { properties: true, verifyMode: true, memoryExtended: true, userMemory: true, snServices: true, serial: true , bitWrite: true, adc: {}, masterReset: true },
    progMode: 'property',
    lsm: { via: 'property', ids: lsmIds([[0, OBJECT_TYPE.device, 'device', true, []], ...(proxy ? [[primary, OBJECT_TYPE.router, 'routerPrimary', false, []]] : []), [secondary, OBJECT_TYPE.router, 'router', false], [lteLsm, OBJECT_TYPE.lteFilter, 'lte', false, []]]), subtypes: [0x0b],
      heap: { base: 0x1000, limit: 0x100000, align: 0x100 }, mcb: true, pid7: 'u32', appLsm: 0, clearIdOnUnload: true, addedLater: [...(proxy ? [primary] : []), lteLsm] },
    memory: { size: 0x100000, iaMirror: null, idMem: {}, checksum: false, regions: [], identity: [], factory: [] },
    objects: [
      obj(0, OBJECT_TYPE.device, [lsmPid(), serialPid(), manufacturerPid(), appIdPid(), deviceControlPid(), orderInfoPid(), firmwarePid(), cplState(30, 'downloadCounter', 'UNSIGNED_INT', 2), routeCount(), progModePid(), maxApduAlways(),
        cplState(57, 'subnetAddr', 'UNSIGNED_CHAR', 1), cplState(58, 'deviceAddr', 'UNSIGNED_CHAR', 1), P(71, 'cplIoList', 'UNSIGNED_INT', 2, { max: 8 }), hardwareTypePid(),
        P(19, 'const', 'GENERIC_04', 4, { value: [0, 0, 0, 0] }), P(83, 'const', 'GENERIC_02', 2, { value: [mask >> 8, mask & 0xff] })]),
      ...(sh ? [rf2920Object(rfAt)] : []),
      obj(primary, OBJECT_TYPE.router, [...(proxy ? [lsmPid()] : []), objectIndexPid(primary), cplState(51, 'mediumStatus', 'GENERIC_01', 1), maxRouting(), couplerType(), cplState(61, 'hopCount', 'UNSIGNED_INT', 2, { write: 2 }), cplState(63, 'medium', 'ENUM8', 1), ...(segment ? [segmentStatus()] : [])]),
      obj(secondary, OBJECT_TYPE.router, [lsmPid(), tableRefPid(4), objectIndexPid(secondary), mcbPid(), cplState(51, 'mediumStatus', 'GENERIC_01', 1), routeFunction(), couplServ(), maxRouting(), cplState(63, 'medium', 'ENUM8', 1), cplState(67, 'filterUse', 'BINARY_INFORMATION', 1, { write: 2 }),
        ...(segment ? [daFilterTable(), tempDaControl(), segmentStatus()] : []), rfMultiControl(79), rfSbcControl(), rfMultiControl(114)]),
      ...(sh ? [] : [rf2920Object(rfAt)]),
    ],
    coupler: { style: 'new', filter: { type: 3, base: 'alloc', size: 8192 }, routerObject: secondary, primaryObject: primary, routerLsm: secondary, deviceLsm: 0, slave: false, filterServices: false, functionProp: true, lcFromMemory: false, lcProps: false,
      syncProps: false, routesExtended: true, couplerType: 2, lkdef: null, couplerTypes: segment ? [2] : [], segment: segment ? { primaryObject: primary, secondaryObject: secondary, secondaryLsm: secondary } : null, rf: { object: rfAt }, lte: { lsm: lteLsm },
      proxy: !!proxy, primaryLsm: proxy ? primary : null },
  });
}

export const COUPLER_TYPE_NAMES = ['bridge', 'repeater', 'segment'];

export const COUPLER_MASKS = [0x0900, 0x0910, 0x0911, 0x0912, 0x091a, 0x2920];
export const COUPLER_DEFAULT_STYLE = { 0x0900: 'legacy', 0x0910: 'legacy', 0x0911: 'legacy', 0x0912: 'legacy', 0x091a: 'new', 0x2920: 'new' };

export function couplerProfile(mask, style = null, { segment = false, proxy = false, layout = null } = {}) {
  const s = style ?? COUPLER_DEFAULT_STYLE[mask];
  if (s === undefined) throw new RangeError(`Kein Koppler-Gerätedummy für Maske ${hex4(mask)}`);
  if (s !== 'legacy' && s !== 'new') throw new RangeError(`Ungültiger Koppler-Stil: ${style}`);
  if (layout !== null && layout !== 'shifted') throw new RangeError(`Ungültige Objektlage: ${layout}`);
  if (layout === 'shifted' && (segment || proxy) && s === 'new' && (mask === 0x0912 || (mask === 0x091a && segment))) throw new RangeError('Segmentkoppler und verschobene Objektlage sind nicht kombinierbar');
  if (layout === 'shifted' && (mask === 0x0900 || mask === 0x0910 || mask === 0x0911 || (s === 'legacy' && mask !== 0x091a))) throw new RangeError(`Keine verschobene Objektlage für Maske ${hex4(mask)} im Stil ${s}`);
  if (mask === 0x0900 || mask === 0x0910 || mask === 0x0911) return bcu1Coupler(mask);
  const p = mask === 0x2920 ? coupler2920(mask, { segment, proxy, layout }) : s === 'legacy' ? legacyRouter(mask, layout) : newRouter(mask, { segment, proxy, layout });
  return layout ? { ...p, coupler: { ...p.coupler, layout } } : p;
}

export const COUPLER_PROFILES = new Map(COUPLER_MASKS.map((m) => [m, couplerProfile(m)]));

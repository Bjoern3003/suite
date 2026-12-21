export const PDT = { CONTROL: 0x00, UNSIGNED_CHAR: 0x02, UNSIGNED_INT: 0x04, UNSIGNED_LONG: 0x09, POLL_GROUP_SETTINGS: 0x0d, GENERIC_01: 0x11, GENERIC_02: 0x12, GENERIC_03: 0x13, GENERIC_04: 0x14, GENERIC_05: 0x15, GENERIC_06: 0x16, GENERIC_08: 0x18, GENERIC_10: 0x1a, GENERIC_30: 0x2e, VERSION: 0x30, BITSET8: 0x33, BINARY_INFORMATION: 0x32, ENUM8: 0x35, SCALING: 0x36, FUNCTION: 0x3e };
for (let n = 1; n <= 20; n++) PDT[`GENERIC_${String(n).padStart(2, '0')}`] ??= 0x10 + n;
for (const [name, code] of Object.entries({ CHAR: 0x01, INT: 0x03, KNX_FLOAT: 0x05, DATE: 0x06, TIME: 0x07, LONG: 0x08, FLOAT: 0x0a, DOUBLE: 0x0b, CHAR_BLOCK: 0x0c, SHORT_CHAR_BLOCK: 0x0e, DATE_TIME: 0x0f, ALARM_INFO: 0x31, BITSET16: 0x34 })) PDT[name] ??= code;
export const OBJECT_TYPE = { device: 0, addressTable: 1, associationTable: 2, application: 3, peiProgram: 4, router: 6, lteFilter: 7, groupObjectTable: 9, ipParameter: 11, rfMedium: 19 };

export const P = (pid, kind, pdt, size, extra = {}) => ({ pid, kind, pdt, size, max: 1, read: 3, write: null, ...extra });
export const objectType = (t) => P(1, 'const', 'UNSIGNED_INT', 2, { value: [t >> 8, t & 0xff] });
export const serialPid = () => P(11, 'serial', 'GENERIC_06', 6);
export const manufacturerPid = (write = null) => P(12, 'manufacturer', 'UNSIGNED_INT', 2, { write });
export const orderInfoPid = (write = null) => P(15, 'orderInfo', 'GENERIC_10', 10, { write });
export const hardwareTypePid = () => P(78, 'hardwareType', 'GENERIC_06', 6);
export const firmwarePid = () => P(25, 'firmware', 'VERSION', 2);
export const deviceControlPid = () => P(14, 'deviceControl', 'BITSET8', 1, { write: 3, when: 'verify' });
export const serviceControlPid = () => P(8, 'serviceControl', 'UNSIGNED_INT', 2, { write: 0 });
export const progModePid =() => P(54, 'progMode', 'BITSET8', 1, { write: 2, when: 'progProp' });
export const maxApduPid = () => P(56, 'maxApdu', 'UNSIGNED_INT', 2, { when: 'pid56' });
export const ioListPid = () => P(71, 'ioList', 'UNSIGNED_INT', 2, { max: 16, when: 'ext' });
export const lsmPid = (when = null) => P(5, 'lsm', 'CONTROL', 1, { write: 2, ...(when ? { when } : {}) });
export const runPid = () => P(6, 'run', 'CONTROL', 1, { write: 2 });
export const tableRefPid = (size) => P(7, 'tableRef', size === 4 ? 'UNSIGNED_LONG' : 'UNSIGNED_INT', size);
export const mcbPid = (when = null) => P(27, 'mcb', 'GENERIC_08', 8, { max: 16, ...(when ? { when } : {}) });
export const appIdPid = (write = 2) => P(13, 'appId', 'GENERIC_05', 5, { write });
export const obj = (index, type, props) => ({ index, type, props: [objectType(type), ...props] });

export const lsmIds = (spec) => spec.map(([id, type, name, carriesId = false, subtypes]) => ({ id, type, name, carriesId, ...(subtypes ? { subtypes } : {}) }));
export const SUBTYPES_ABS = [0x00, 0x01, 0x02, 0x03, 0x04, 0x05];

export const cplState = (pid, key, pdt, size, extra = {}) => P(pid, 'cplState', pdt, size, { key, ...extra });
export const cplBytes = (pid, pdt, size, max, init = null, extra = {}) => P(pid, 'cplBytes', pdt, size, { max, init, write: 2, ...extra });

export const tablePid = () => P(23, 'table', 'GENERIC_02', 2, { max: 0xffff, write: 2 });

export const ipParameterObject = (index) => obj(index, OBJECT_TYPE.ipParameter, [
  P(51, 'ipBytes', 'UNSIGNED_INT', 2, { init: [0, 0], write: 2 }),
  P(52, 'ipIa', 'UNSIGNED_INT', 2, { write: 2 }),
  P(53, 'ipArray', 'UNSIGNED_INT', 2, { max: 8, write: 2 }),
  P(54, 'ipMethod', 'UNSIGNED_CHAR', 1),
  P(55, 'ipBytes', 'UNSIGNED_CHAR', 1, { init: [4], write: 2 }),
  P(56, 'ipConst', 'BITSET8', 1, { value: [0x07] }),
  P(57, 'ipCurrent', 'UNSIGNED_LONG', 4, { field: 'ip' }), P(58, 'ipCurrent', 'UNSIGNED_LONG', 4, { field: 'mask' }), P(59, 'ipCurrent', 'UNSIGNED_LONG', 4, { field: 'gateway' }),
  P(60, 'ipBytes', 'UNSIGNED_LONG', 4, { init: [0, 0, 0, 0], write: 2 }), P(61, 'ipBytes', 'UNSIGNED_LONG', 4, { init: [0, 0, 0, 0], write: 2 }), P(62, 'ipBytes', 'UNSIGNED_LONG', 4, { init: [0, 0, 0, 0], write: 2 }),
  P(63, 'ipConst', 'UNSIGNED_LONG', 4, { value: [0, 0, 0, 0] }),
  P(64, 'ipMac', 'GENERIC_06', 6),
  P(65, 'ipConst', 'UNSIGNED_LONG', 4, { value: [224, 0, 23, 12] }),
  P(66, 'ipBytes', 'UNSIGNED_LONG', 4, { init: [224, 0, 23, 12], write: 2 }),
  P(67, 'ipBytes', 'UNSIGNED_CHAR', 1, { init: [16], write: 2 }),
  P(68, 'ipConst', 'UNSIGNED_INT', 2, { value: ({ capabilities }) => [0, capabilities()] }),
  P(69, 'ipConst', 'UNSIGNED_CHAR', 1, { value: [0] }),
  P(76, 'ipBytes', 'UNSIGNED_CHAR', 1, { max: 30, init: null, write: 2 }),
]);

export const lteObject = (index, lsmId) => obj(index, OBJECT_TYPE.lteFilter, [{ ...lsmPid(), lsmId }, cplBytes(51, 'BITSET8', 1, 1, [0x33], { write: 0 }), P(52, 'cplArray', 'GENERIC_05', 5, { max: 32, write: 0 })]);

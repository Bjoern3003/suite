import { iaText } from '../bridge/editor-core.mjs';
import { crc16Ccitt, xorSum } from './crc.mjs';
import { resolveSwitches, resolveTiming } from './switches.mjs';
import { createLsmSet, LSM_STATE } from './lsm.mjs';
import { createRecorder, describeService } from './log.mjs';
import { createWriteLog, describeWrite } from './write-log.mjs';
import { createTransport } from './transport.mjs';
import { PDT, withoutObjects } from './profiles.mjs';
import { OBJECT_TYPE, lteObject } from './profile-parts.mjs';
import { couplerProfile } from './profiles-coupler.mjs';
import { createCouplerCore } from './coupler.mjs';
import { createIpObject } from './ip-object.mjs';
import { createExtraProps } from './extra-props.mjs';
import { createSymbolStore, symbolStoreSpec } from './symbol-store.mjs';
import { createRfObject, domainService } from './rf-object.mjs';
import { createRfTranslation } from './rf-translate.mjs';
import { createSerialScan } from './snp-serial.mjs';
import { createFunctionTest } from './function-test.mjs';
import { createAppFunctions } from './app-function.mjs';
import { createSecureCore } from './secure-core.mjs';
import { readTables } from './tables.mjs';

const KEY_FREE = 0xffffffff;
const cellList = (c) => (c === null || c === undefined ? null : (Array.isArray(c) ? c : [c]).map(String));

export function createClock() {
  const timers = new Set();
  return {
    now: () => Date.now(),
    later(fn, ms) {
      const t = setTimeout(() => { timers.delete(t); fn(); }, ms);
      t.unref?.();
      timers.add(t);
      return t;
    },
    cancel(t) { clearTimeout(t); timers.delete(t); },
    pending: () => timers.size,
    stop() { for (const t of timers) clearTimeout(t); timers.clear(); },
  };
}

const bytesOf = (v, len, fallback = 0) => {
  if (typeof v === 'string') return Uint8Array.from({ length: len }, (_, i) => parseInt(v.replace(/[^0-9a-f]/gi, '').slice(i * 2, i * 2 + 2) || '0', 16));
  return Uint8Array.from({ length: len }, (_, i) => v?.[i] ?? fallback);
};
const oddParity = (v) => { let n = 0; for (let b = v & 0xff; b; b >>= 1) n += b & 1; return n % 2 === 1; };
const u32bytes = (n) => [(n >>> 24) & 0xff, (n >> 16) & 0xff, (n >> 8) & 0xff, n & 0xff];
const hex = (b) => [...b].map((x) => x.toString(16).toUpperCase().padStart(2, '0')).join('');
const R = (apci, bytes) => ({ replies: [{ apci, bytes }] });
const ERASE_VALID = new Set([1, 2, 3, 4, 5, 6, 7, 8]);

export function createDummy(profile, opts = {}) {
  if (profile.coupler) {
    const style = opts.style || profile.coupler.style;
    const segment = opts.segment !== undefined ? !!opts.segment : !!profile.coupler.segment;
    const proxy = !!profile.coupler.proxy || (typeof opts.secure === 'object' && opts.secure !== null && opts.secure.proxyGroupKeys > 0);
    if (style !== profile.coupler.style || segment !== !!profile.coupler.segment || proxy !== !!profile.coupler.proxy) profile = couplerProfile(profile.mask, style, { segment, proxy, layout: profile.coupler.layout ?? null });
  }
  if (opts.absentObjects?.length) profile = withoutObjects(profile, opts.absentObjects);
  const clock = opts.clock ?? createClock();
  const T = resolveTiming(opts, profile);
  const sw = resolveSwitches(profile, opts);
  const feat = profile.features;
  const memEnd = Math.max(profile.memory.size, ...Object.entries(sw.allocBase).map(([id, a]) => a + (sw.mcbRegion[id]?.size ?? 0x100000)));
  const mem = new Uint8Array(memEnd);
  const nLevels = profile.authorize.levels || 4;
  let maxApdu = opts.maxApdu ?? profile.maxApdu;
  let apduGiven = opts.maxApdu !== undefined;
  const nv = {
    serial: bytesOf(opts.serial ?? [0x00, 0xfa, profile.mask >> 8, profile.mask & 0xff, (opts.ia ?? 0xffff) >> 8, (opts.ia ?? 0xffff) & 0xff], 6),
    manufacturer: opts.manufacturer ?? 0x00fa,
    orderInfo: bytesOf(opts.orderInfo ?? [0x44, 0x55, 0x4d, 0x4d, 0x59], 10),
    hardwareType: bytesOf(opts.hardwareType, 6),
    firmware: bytesOf(opts.firmware ?? [0x00, 0x01], 2),
    peiType: opts.peiType ?? 0,
    serviceControl: 0x0000,
    ia: sw.defaultIa,
    keys: Array.from({ length: nLevels }, (_, i) => (opts.keys?.[i] ?? KEY_FREE) >>> 0),
    ids: {},
  };
  const initialNv = { manufacturer: nv.manufacturer, orderInfo: Uint8Array.from(nv.orderInfo) };
  const vol = { prog: false, userStopped: false, iaDup: false, progTimer: null };
  const access = { bus: { auth: 0, verify: false }, local: { auth: 0, verify: false } };
  const slot = () => (cur?.local ? access.local : access.bus);
  Object.defineProperties(vol, {
    authLevel: { enumerable: true, get: () => slot().auth, set: (v) => { slot().auth = v; } },
    verify: { enumerable: true, get: () => slot().verify, set: (v) => { slot().verify = v; } },
  });
  const changeHooks = new Set();
  let revision = 0;
  const touch = () => { revision++; for (const fn of [...changeHooks]) { try { fn(); } catch { } } };
  const dev = {
    profile, switches: sw, T, clock, mask: profile.mask, family: profile.family, faults: { ...opts.faults, ...(opts.passive ? { silent: true } : {}) }, passive: !!opts.passive,
    offline: false, powered: true, restarts: 0, restartHooks: [], eraseLog: [], eraseEffects: [], lsmUnknownLog: [], runErrorLatched: false, port: null, offlineTimer: null,
  };
  dev.log = createRecorder({ now: clock.now });
  dev.writeLog = createWriteLog({ now: clock.now });
  Object.defineProperty(dev, 'maxApdu', { get: () => maxApdu, enumerable: true });
  Object.defineProperty(dev, 'maxApduGiven', { get: () => apduGiven, enumerable: true });
  dev.setMaxApdu = (n) => {
    if (n === null || n === undefined) { maxApdu = profile.maxApdu; apduGiven = false; } else {
      if (!Number.isInteger(n) || n < 15 || n > 254) throw new RangeError(`Max APDU ${n}: erlaubt sind 15 bis 254`);
      maxApdu = n; apduGiven = true;
    }
    syncPid56();
  };
  function syncPid56() {
    const o = profile.objects?.find((x) => x.index === 0);
    const spec = o?.props.find((x) => x.pid === 56 && x.when === 'pid56');
    const live = objects?.[0];
    if (!spec || !live) return;
    if (whenOk('pid56')) { if (!live.props.has(56)) { const p = bindProp(o, spec); if (p) live.props.set(56, p); } } else live.props.delete(56);
  }
  const progMemActive = sw.progMode !== 'property' && profile.memory.regions.some((r) => r.name === 'progMode');
  const lsmMemActive = sw.lsmVia === 'memory' || sw.lsmVia === 'both';
  const lsmPropActive = sw.lsmVia === 'property' || sw.lsmVia === 'both';

  const freeLevel = () => { const i = nv.keys.findIndex((k) => k === KEY_FREE); return i < 0 ? nLevels - 1 : i; };
  const resetAccess = () => { for (const a of [access.bus, access.local]) { a.auth = freeLevel(); a.verify = false; } };
  resetAccess();
  let cur = null;
  const can = (level) => { if (cur?.deny) { cur.denied = true; return false; } return !sw.authorize || vol.authLevel <= level; };

  const idSpec = (id) => profile.memory.idMem[id];
  function setId(id, b) {
    const s = idSpec(id);
    if (!s) { nv.ids[id] = Uint8Array.from(b); return; }
    mem.set(s.short ? Uint8Array.from(b).subarray(1, 5) : Uint8Array.from(b), s.addr);
  }
  function getId(id) {
    const s = idSpec(id);
    if (!s) return nv.ids[id] ?? new Uint8Array(5);
    return s.short ? Uint8Array.from([0, ...mem.subarray(s.addr, s.addr + 4)]) : Uint8Array.from(mem.subarray(s.addr, s.addr + 5));
  }
  const appLsmId = profile.lsm?.appLsm ?? 3;
  const idEmpty = (b) => b.every((x) => x === 0) || b.every((x) => x === 0xff);

  const iaMirror = sw.iaMirror || null;
  const getIa = () => (iaMirror ? (mem[iaMirror] << 8) | mem[iaMirror + 1] : nv.ia);
  function setIa(ia) { if (iaMirror) { mem[iaMirror] = ia >> 8; mem[iaMirror + 1] = ia & 0xff; } else nv.ia = ia & 0xffff; refreshChecksum(); touch(); }
  Object.defineProperty(dev, 'ia', { get: getIa, set: setIa, enumerable: true });
  let paGuard = null;
  dev.setPaGuard = (fn) => { paGuard = fn; };
  const acceptIa = (ia) => { if (paGuard && ia !== sw.defaultIa && !paGuard(ia)) return false; setIa(ia); return true; };
  Object.defineProperty(dev, 'serial', { get: () => hex(nv.serial), enumerable: true });
  Object.defineProperty(dev, 'serialBytes', { get: () => nv.serial });
  dev.label = () => iaText(getIa());

  const checksumOf = () => xorSum(mem.subarray(0x100, 0x1ff)) ^ 0xff;
  function refreshChecksum() { if (profile.memory.checksum) mem[0x1ff] = checksumOf(); }

  function syncMirrors() {
    const m = profile.lsm?.mem;
    if (m) for (const id of lsm.ids) mem[m.status + id - 1] = lsm.state(id);
    for (const [id, addr] of Object.entries(profile.run.memory)) if (lsm.hasRun(Number(id))) mem[addr] = lsm.runState(Number(id));
    if (profile.memory.assocPtrMem) { const p = lsm.ptr(2); mem[profile.memory.assocPtrMem] = p >> 8; mem[profile.memory.assocPtrMem + 1] = p & 0xff; }
  }
  let appPrevState = LSM_STATE.UNLOADED;
  function appLoadCompleted() {
    if (profile.family !== 'bcu2') return;
    const now = lsm.state(appLsmId);
    const done = now === LSM_STATE.LOADED && (appPrevState === LSM_STATE.LOADING || appPrevState === LSM_STATE.COMPLETING);
    appPrevState = now;
    if (done) { mem[0x010d] = 0xff; dev.runErrorLatched = false; }
  }
  const lsm = createLsmSet({ profile, sw, T, clock, mem, onChange: () => { appLoadCompleted(); syncMirrors(); touch(); }, setId });
  const cpl = profile.coupler ? createCouplerCore({ dev, profile, sw, mem, lsm, can, getIa, setIa, getObjects: () => objects, idOf: getId, clock, opts, partnerOf: () => (cur?.local ? 'local' : 'bus') }) : null;
  if (cpl) { dev.couplerCore = cpl; dev.coupler = cpl.helpers; }
  dev.hopCount = () => (cpl ? cpl.ownHops() : profile.family === 'bcu1' || profile.family === 'bcu2' ? (mem[0x010e] >> 4) & 7 : 6);
  const ipo = profile.objects.some((o) => o.type === 11) ? createIpObject({ getIa, setIa: acceptIa, touch, services: { ...profile.ipServices, ...(profile.coupler ? { routing: 1 } : {}) }, storedByte: cpl ? (pid) => cpl.helpers.stored(pid)?.[0] : null }) : null;
  if (ipo) { dev.ipCore = ipo; dev.ipObject = ipo.helpers; }
  const rfo = profile.rfMedium ? createRfObject({ touch, opts }) : null;
  if (rfo) dev.rfCore = rfo;
  const fnTest = opts.functionTest ? createFunctionTest({ maxApdu: () => maxApdu }) : null;
  let appFn = null;
  const snScan = rfo ? createSerialScan({
    clock, factor: opts.timeFactor ?? 1, random: opts.random ?? Math.random, serial: () => nv.serial,
    isFactory: () => rfo.doa().every((x) => x === 0xff) && getIa() === sw.defaultIa,
    send: (r) => dev.transport.sendLoose(r),
    active: () => dev.powered && !dev.offline && !dev.faults.silent,
  }) : null;
  const doaPort = rfo ? { get: rfo.doa, set: rfo.setDoa } : cpl?.rf ? { get: cpl.rf.doa, set: cpl.rf.setDoa } : null;
  dev.rf = doaPort ? { doa: doaPort.get, serial: () => nv.serial, unidir: !!rfo?.unidir, groupAet: rfo && opts.groupAddressing === 'serial' ? 0 : 1, knowsSerial: rfo ? rfo.knowsSerial : () => false,
    retransmitter: rfo ? rfo.retransmitter : cpl?.rf?.retransmitter ?? (() => false), repeatLimit: rfo ? rfo.repeatLimit : () => 0, cell: cellList(opts.cell) } : null;
  dev.rfTranslate = cpl?.rf && opts.rfTranslation ? createRfTranslation({ number: opts.rfTranslation.number, entries: opts.rfTranslation.entries ?? [], touch }) : null;
  const secSpec = opts.secure ? { ...(opts.secure === true ? {} : opts.secure), ...(sw.securityMode ? { securityMode: sw.securityMode } : {}) } : sw.securityMode ? { securityMode: sw.securityMode } : null;
  const sc = secSpec ? createSecureCore({ spec: secSpec, dev, serial: nv.serial, fdsk: opts.fdsk ?? null, getIa, touch, clock, profile, lsm, ipo }) : null;
  if (sc) { dev.secureCore = sc; dev.ipSecure = sc.ipSecure; dev.secureProxy = sc.proxy; }
  if (sc?.ipSecure) ipo.setSecure(true);
  if (opts.secure && opts.propertyExt === undefined) sw.propertyExt = true;
  if (sc && opts.masterReset === undefined && sw.masterReset === 'ignore81') sw.masterReset = true;
  if (opts.masterReset === undefined && sw.masterReset === 'ignore81' && (opts.loadProps ?? []).some((x) => x.op === 'masterReset')) sw.masterReset = true;
  if (ipo) dev.routingDomain = () => sc?.ipSecure?.routingDomain() ?? null;

  function applyIdentity() {
    for (const e of profile.memory.identity) {
      if (e.what === 'maskVersion') mem.set([profile.mask >> 8, profile.mask & 0xff], e.addr);
      else if (e.what === 'serial') mem.set(nv.serial, e.addr);
      else if (e.what === 'order9') mem.set(nv.orderInfo.subarray(0, 9), e.addr);
    }
    mirrorManufacturer(false);
  }
  function mirrorSerial() { for (const e of profile.memory.identity) if (e.what === 'serial') mem.set(nv.serial, e.addr); }
  function mirrorManufacturer(onlyEmpty) {
    for (const e of profile.memory.identity) {
      if (e.what !== 'manufacturer' && e.what !== 'manufacturerByte') continue;
      const bytes = e.what === 'manufacturer' ? [nv.manufacturer >> 8, nv.manufacturer & 0xff] : [nv.manufacturer & 0xff];
      if (!onlyEmpty || mem.subarray(e.addr, e.addr + bytes.length).every((x) => x === 0)) mem.set(bytes, e.addr);
    }
  }
  function healManufacturer() {
    if (nv.manufacturer !== 0x00fa || initialNv.manufacturer === 0x00fa) return;
    nv.manufacturer = initialNv.manufacturer;
    for (const e of profile.memory.identity) {
      if (e.what !== 'manufacturer' && e.what !== 'manufacturerByte') continue;
      const old = e.what === 'manufacturer' ? [0x00, 0xfa] : [0xfa];
      const now = e.what === 'manufacturer' ? [nv.manufacturer >> 8, nv.manufacturer & 0xff] : [nv.manufacturer & 0xff];
      if (old.every((b, i) => mem[e.addr + i] === b)) mem.set(now, e.addr);
    }
  }
  function healRouteCnt() {
    if ((profile.family !== 'bcu1' && profile.family !== 'bcu2') || mem[0x010d] !== 0 || mem[0x010e] !== 0) return;
    mem[0x010e] = 0x60;
    refreshChecksum();
  }
  function factoryMemory(keepIa, fill = opts.fill ?? 0) {
    const ia = getIa();
    mem.fill(fill);
    applyIdentity();
    for (const [addr, b] of profile.memory.factory) mem.set(b, addr);
    setIa(keepIa ? ia : sw.defaultIa);
    nv.ids = {};
    refreshChecksum();
  }
  factoryMemory(false);
  if (opts.ia !== undefined) setIa(opts.ia);
  if (opts.memoryImage) {
    mem.set(opts.memoryImage.subarray(0, mem.length));
    if (profile.family === 'bcu1' || profile.family === 'bcu2') { if (mem[0x010e] === 0) mem[0x010e] = 0x60; }
  }
  for (const [addr, b] of Object.entries(opts.memory ?? {})) mem.set(b, Number(addr));
  mirrorManufacturer(true);
  refreshChecksum();
  cpl?.init();
  syncMirrors();

  function setProg(on) {
    if (dev.passive) return;
    const was = vol.prog;
    vol.prog = !!on;
    if (!vol.prog) { clock.cancel(vol.progTimer); vol.progTimer = null; return; }
    if (was && vol.progTimer) return;
    clock.cancel(vol.progTimer);
    if (T.progModeTimeoutMs > 0) vol.progTimer = clock.later(() => { vol.progTimer = null; vol.prog = false; }, T.progModeTimeoutMs);
  }
  const appRunning = () => {
    const loaded = profile.lsm ? lsm.state(appLsmId) === LSM_STATE.LOADED : cpl ? cpl.appLoaded() : !idEmpty(getId(appLsmId));
    const bcu = profile.family === 'bcu1' || profile.family === 'bcu2';
    return loaded && (!bcu || mem[0x010d] === 0xff);
  };
  function sysByte() {
    let v = 0x0e | (appRunning() ? 0x20 : 0) | (vol.prog ? 1 : 0);
    if (oddParity(v)) v |= 0x80;
    return v;
  }
  const readByte = (a) => (a === 0x60 && progMemActive ? sysByte() : cpl?.readByte(a) ?? mem[a]);
  const readMem = (addr, n) => Uint8Array.from({ length: n }, (_, i) => readByte(addr + i));

  const staticRegions = profile.memory.regions.filter((r) => (r.when === 'progMem' ? progMemActive : r.when === 'lsmMem' ? lsmMemActive : r.when === 'cplFilterMem' ? sw.filterAccess.includes('memoryExtended') : true));
  const regions = () => (profile.lsm?.heap ? lsm.regions() : staticRegions);
  const levelOf = (r, mode) => sw.levels.regions?.[r.name]?.[mode] ?? r[mode] ?? (mode === 'read' ? sw.levels.memRead : sw.levels.memWrite);
  function check(addr, n, mode) {
    if (addr < 0 || addr + n > mem.length) return 'void';
    const regs = regions();
    const end = addr + n;
    for (let a = addr; a < end;) {
      const r = regs.find((x) => a >= x.from && a < x.to);
      if (!r) return 'void';
      if (mode === 'write' && r.type === 'rom') return 'ro';
      if (!can(levelOf(r, mode))) return 'level';
      a = r.to;
    }
    return 'ok';
  }
  const typeAt = (a) => regions().find((x) => a >= x.from && a < x.to)?.type;

  function applyWrite(addr, data) {
    let delayMs = 0;
    const m = profile.lsm?.mem;
    if (m && lsmMemActive && addr >= m.control && addr < m.control + 0x0c) {
      mem.set(data, addr);
      const okLen = sw.m112CtrlLen === 'both' ? data.length === 11 || data.length === 12 : data.length === sw.m112CtrlLen;
      if (addr === m.control && okLen) {
        const id = data[0] >> 4;
        const ev = data[0] & 15;
        if (lsm.has(id)) lsm.event(id, ev === 3 ? [3, data[1], ...data.subarray(3, 11)] : [ev]);
      }
      return { delayMs };
    }
    if (lsmMemActive && Object.keys(profile.run.memory).length && addr === sw.m112RunControlAddr && data.length === 1) {
      lsm.runEvent(((data[0] >> 4) & 15) === 2 ? 4 : 3, data[0] & 15);
      return { delayMs };
    }
    for (let i = 0; i < data.length; i++) {
      const a = addr + i;
      const v = data[i];
      if (a === 0x60 && progMemActive) {
        if (sw.progParity === 'enforce' && oddParity(v)) continue;
        setProg(v & 1);
        continue;
      }
      if (a === 0x010d && profile.family === 'bcu2') {
        if (v === 0) { dev.runErrorLatched = false; delayMs = Math.max(delayMs, T.runErrorDelayMs); mem[a] = 0; } else if (!dev.runErrorLatched) mem[a] = v;
        continue;
      }
      mem[a] = v;
    }
    if (typeAt(addr) === 'eeprom') delayMs = Math.max(delayMs, T.programWaitMs);
    if (profile.memory.checksum && addr < 0x200 && addr + data.length > 0x100) refreshChecksum();
    cpl?.onMemoryWrite(addr, data.length);
    return { delayMs };
  }

  const whenOk = (w) => !w || (w === 'progProp' ? sw.progMode !== 'memory' : w === 'lsmProp' ? lsmPropActive : w === 'verify' ? sw.verifyMode : w === 'pid56' ? (opts.pid56 ?? apduGiven) : w === 'ext' ? !!sw.propertyExt : true);
  const tableRef = (o) => {
    if (profile.family === 'systemB' || profile.family === 'bim' || profile.family === 'coupler') return lsm.ptr(o.index);
    if (sw.bcu2Pid7 === 'reloc') return lsm.ptr(o.index);
    if (profile.mask === 0x0025 && o.index <= 2) return lsm.ptr(o.index);
    const own = { 1: 0x0116, 2: 0x0100 + mem[0x0111], 3: 0x0100 + mem[0x0112] }[o.index] ?? 0;
    return own;
  };
  function bindProp(o, spec) {
    const p = { spec, pid: spec.pid, size: spec.size, max: spec.max, count: () => 1, get: () => new Uint8Array(spec.size), set: null, control: null };
    const fixed = (fn) => { p.get = () => Uint8Array.from(fn()); };
    switch (spec.kind) {
      case 'const': fixed(() => spec.value); break;
      case 'serial': fixed(() => nv.serial); break;
      case 'serviceControl': fixed(() => [nv.serviceControl >> 8, nv.serviceControl & 0xff]); p.set = (b) => { nv.serviceControl = (b[0] << 8) | b[1]; touch(); return true; }; break;
      case 'manufacturer': fixed(() => [nv.manufacturer >> 8, nv.manufacturer & 0xff]); p.set = (b) => { nv.manufacturer = (b[0] << 8) | b[1]; mirrorManufacturer(false); return true; }; break;
      case 'orderInfo': fixed(() => nv.orderInfo); p.set = (b) => { nv.orderInfo = Uint8Array.from(b); return true; }; break;
      case 'hardwareType': fixed(() => nv.hardwareType); break;
      case 'firmware': fixed(() => nv.firmware); break;
      case 'deviceControl':
        fixed(() => [(vol.verify ? 4 : 0) | (vol.iaDup ? 2 : 0) | (vol.userStopped ? 1 : 0)]);
        p.set = (b, _start, _count, src) => { vol.verify = !!(b[0] & 4) && (cur?.local ? dev.transport.localOpen : dev.transport.connected && src === dev.transport.peer); if (!(b[0] & 2)) vol.iaDup = false; return true; };
        break;
      case 'progMode': fixed(() => [vol.prog ? 1 : 0]); p.set = (b) => { if (b[0] & 0xfe) return false; setProg(b[0] & 1); return true; }; break;
      case 'maxApdu': fixed(() => [maxApdu >> 8, maxApdu & 0xff]); break;
      case 'ioList': p.count = () => objects.filter(Boolean).length; fixed(() => objects.filter(Boolean).flatMap((x) => [x.type >> 8, x.type & 0xff])); break;
      case 'peiType': fixed(() => [nv.peiType]); break;
      case 'hwConfig': fixed(() => [mem[0x010c]]); p.set = (b) => { mem[0x010c] = b[0]; return true; }; break;
      case 'tableRef': fixed(() => (spec.size === 4 ? u32bytes(tableRef(o)) : [tableRef(o) >> 8, tableRef(o) & 0xff])); break;
      case 'mcb':
        p.count = () => lsm.mcb(o.index).length; p.get = () => Uint8Array.from(lsm.mcb(o.index).flatMap((e) => [...e]));
        if (sw.mcbWrite) p.set = () => true;
        break;
      case 'appId':
        fixed(() => getId(o.index));
        p.set = (b) => { if (lsm.state(o.index) !== LSM_STATE.LOADING) return false; setId(o.index, b); return true; };
        break;
      case 'table': {
        const base = () => lsm.ptr(o.index);
        if (o.index === 2 && sw.assocFormat === 1) p.pdt = 'GENERIC_04';
        const room = () => { const a = lsm.get(o.index)?.alloc; return a ? Math.max(0, Math.floor((a.size - 2) / 2)) : 0; };
        const len = () => (base() ? Math.min((mem[base()] << 8) | mem[base() + 1], room()) : 0);
        p.count = len;
        p.get = () => (base() ? Uint8Array.from(mem.subarray(base() + 2, base() + 2 + 2 * room())) : new Uint8Array(0));
        p.set = (b, start) => {
          if (!base() || lsm.state(o.index) !== LSM_STATE.LOADING || start - 1 + b.length / 2 > room()) return false;
          mem.set(b, base() + 2 * start);
          touch();
          return true;
        };
        p.setLength = (n) => {
          if (!base() || lsm.state(o.index) !== LSM_STATE.LOADING || n > room()) return false;
          mem[base()] = n >> 8; mem[base() + 1] = n & 0xff;
          touch();
          return true;
        };
        break;
      }
      case 'lsm': { const id = spec.lsmId ?? o.index; fixed(() => [lsm.state(id)]); p.control = (b) => (cpl ? cpl.guardEvent(id, b, () => lsm.event(id, b)) : lsm.event(id, b)); break; }
      case 'run':
        fixed(() => [lsm.runState(o.index) ?? 0]);
        p.control = (b) => lsm.runEvent(o.index, b[0]);
        if (sw.runPid6 === 'uchar' && (profile.family === 'bcu2' || profile.mask === 0x0701)) { p.pdt = 'UNSIGNED_CHAR'; p.controlLen = 1; }
        break;
      default: return (ipo ? ipo.bindProp(o, spec, p) : null) ?? (rfo ? rfo.bindProp(o, spec, p) : null) ?? (cpl ? cpl.bindProp(o, spec, p) : null);
    }
    return p;
  }
  const objects = [];
  const addObject = (o) => {
    const props = new Map();
    for (const spec of o.props) {
      if (!whenOk(spec.when)) continue;
      if (spec.kind === 'mcb' && !sw.mcb) continue;
      if (spec.pid === 1 && opts.noObjectType?.includes(o.index)) continue;
      if ((spec.kind === 'run' || spec.kind === 'lsm') && !(spec.kind === 'run' ? lsm.hasRun(o.index) : lsm.has(spec.lsmId ?? o.index))) continue;
      const p = bindProp(o, spec);
      if (p) props.set(spec.pid, p);
    }
    objects[o.index] = { index: o.index, type: o.type, props };
  };
  for (const o of profile.objects) addObject(o);
  sc?.addObjects(objects);
  for (const [oi, byPid] of Object.entries(opts.props ?? {})) {
    const o = (objects[Number(oi)] ??= { index: Number(oi), type: 0, props: new Map() });
    for (const [pid, b] of Object.entries(byPid)) {
      const old = o.props.get(Number(pid));
      const value = Uint8Array.from(b);
      if (old) old.get = () => value; else o.props.set(Number(pid), { spec: { pid: Number(pid), kind: 'const', pdt: 'GENERIC_01', read: 3, write: null }, pid: Number(pid), size: value.length, max: 1, count: () => 1, get: () => value, set: null, control: null });
    }
  }

  const xprops = feat.properties ? createExtraProps({ objects, touch }) : null;
  if (xprops) { xprops.apply(opts.loadProps); dev.extraCore = xprops; }
  const symStore = opts.symbolStore && xprops ? createSymbolStore({ spec: symbolStoreSpec(opts.symbolStore), objects, touch, clock, register: xprops.register }) : null;
  if (symStore) dev.symbolStore = symStore.api;
  const appFnList = [...(opts.appFunctions ?? []), ...(opts.loadProps ?? []).filter((x) => x.op === 'function').map((x) => ({ ...(x.objIdx !== undefined ? { object: x.objIdx } : { objType: x.objType, occurrence: x.occurrence }), pid: x.pid }))];
  if (appFnList.length) {
    for (const x of appFnList) if (x.object !== undefined) objects[x.object] ??= { index: x.object, type: 0xffff, props: new Map([[1, { spec: { pid: 1, kind: 'const', pdt: 'UNSIGNED_INT', read: 3, write: null }, pid: 1, size: 2, max: 1, count: () => 1, get: () => Uint8Array.from([0xff, 0xff]), set: null, control: null }]]) };
    appFn = createAppFunctions({ list: appFnList, objects, maxApdu: () => maxApdu });
    dev.appFunctions = appFn;
  }
  cpl?.addExtraProps(objects);
  rfo?.addMultiProps(objects);
  if (profile.coupler?.lte) { addObject(lteObject(objects.length, profile.coupler.lte.lsm)); sc?.proxy?.addLteProps(objects); }
  if (cpl?.rf && opts.doa !== undefined && opts.doa !== null) cpl.rf.setDoa(opts.doa, { start: true });

  const readLevel = (o, p) => sw.levels.pids?.[`${o}:${p.pid}`]?.read ?? (p.spec.read === 3 || p.spec.read === undefined ? sw.runtimeLevel : p.spec.read);
  const writeLevel = (o, p) => {
    const s = sw.levels.pids?.[`${o}:${p.pid}`]?.write;
    if (s !== undefined) return s;
    if (p.spec.kind === 'lsm') return sw.levels.lsmWrite;
    if (p.spec.kind === 'run') return sw.levels.runWrite;
    if (p.spec.kind === 'mcb' && sw.mcbWrite) return sw.levels.propWrite;
    return p.spec.write === 2 ? sw.levels.propWrite : p.spec.write;
  };
  function canProp(oi, p, write) {
    const v = sc && cur ? sc.propAccess(oi, objects[oi]?.type, p.pid, write, cur) : null;
    if (v === false) { cur.denied = true; return false; }
    if (v === true) return true;
    return can(write ? writeLevel(oi, p) : readLevel(oi, p));
  }
  const descDenied = (oi, p) => !!sc && !!cur && sc.propAccess(oi, objects[oi]?.type, p.pid, false, cur) === false && sc.propAccess(oi, objects[oi]?.type, p.pid, true, cur) === false;

  const ddRead = (type) => {
    if (cur?.deny) { cur.denied = true; return type === 0 ? R(0x340, [0xff, 0xff]) : R(0x340 | 0x3f, []); }
    return type === 0 ? R(0x340, [profile.mask >> 8, profile.mask & 0xff]) : R(0x340 | 0x3f, []);
  };

  function memRead(n, a) {
    if (a.length !== 3) return null;
    const addr = (a[1] << 8) | a[2];
    const fail = R(0x240, [a[1], a[2]]);
    if (n < 1 || n > 63 || n > maxApdu - 3 || check(addr, n, 'read') !== 'ok') return fail;
    return R(0x240 | n, [a[1], a[2], ...readMem(addr, n)]);
  }
  const readBack = (addr, n) => {
    const back = [...readMem(addr, n)];
    const mm = dev.faults.verifyMismatch;
    if (mm && (mm === true || (addr < mm.to && addr + n > mm.from))) back[0] ^= 0xff;
    return back;
  };
  function unknownLsmWrite(addr, data) {
    const m = profile.lsm?.mem;
    if (!m || !lsmMemActive || addr !== m.control) return false;
    const okLen = sw.m112CtrlLen === 'both' ? data.length === 11 || data.length === 12 : data.length === sw.m112CtrlLen;
    if (!okLen || lsm.has(data[0] >> 4)) return false;
    dev.lsmUnknownLog.push({ lsm: data[0] >> 4, event: data[0] & 15, via: 'memory' });
    return true;
  }
  function memWrite(n, a) {
    const addr = (a[1] << 8) | a[2];
    const data = a.subarray(3);
    if (a.length < 3 || n < 1 || data.length !== n || n > maxApdu - 3) return null;
    const verify = vol.verify && sw.verifyMode;
    if (unknownLsmWrite(addr, data) && sw.unknownLsm === 'error') return verify ? R(0x240, [a[1], a[2]]) : null;
    if (check(addr, n, 'write') !== 'ok') return verify ? R(0x240, [a[1], a[2]]) : null;
    const w = applyWrite(addr, data);
    const res = { delayMs: w.delayMs };
    if (verify) res.replies = [{ apci: 0x240 | n, bytes: [a[1], a[2], ...readBack(addr, n)] }];
    return res;
  }
  function memBitWrite(a) {
    const n = a[1];
    if (!feat.bitWrite || n < 1 || n > 5 || a.length !== 4 + 2 * n) return null;
    const addr = (a[2] << 8) | a[3];
    const verify = vol.verify && sw.verifyMode;
    const fail = verify ? R(0x240, [a[2], a[3]]) : null;
    if (check(addr, n, 'write') !== 'ok' || check(addr, n, 'read') !== 'ok') return fail;
    const old = readMem(addr, n);
    const out = Uint8Array.from({ length: n }, (_, i) => (old[i] & a[4 + i]) ^ a[4 + n + i]);
    applyWrite(addr, out);
    return verify ? R(0x240 | n, [a[2], a[3], ...readMem(addr, n)]) : {};
  }
  function memExRead(a) {
    if (!sw.memoryExtended || a.length !== 5) return null;
    const n = a[1];
    const addr = (a[2] << 16) | (a[3] << 8) | a[4];
    const user = userMem && inUserMem(addr, n);
    const code = n < 1 || n > 250 ? 0xff : n > maxApdu - sw.memExLimit ? 0xf4 : user ? (can(sw.levels.memRead) ? 0 : 0xfc) : { void: 0xfd, level: 0xfc, ro: 0xfb, ok: 0 }[check(addr, n, 'read')];
    if (code) return R(0x1fe, [code, a[2], a[3], a[4]]);
    return R(0x1fe, [0x00, a[2], a[3], a[4], ...(user ? userMem.subarray(addr, addr + n) : readMem(addr, n))]);
  }
  function memExWrite(a) {
    if (!sw.memoryExtended || a.length < 5) return null;
    const n = a[1];
    const addr = (a[2] << 16) | (a[3] << 8) | a[4];
    const data = a.subarray(5);
    if (n < 1 || data.length !== n) return null;
    const user = userMem && inUserMem(addr, n);
    const code = n > maxApdu - sw.memExLimit ? 0xf4 : user ? (can(sw.levels.memWrite) ? 0 : 0xfc) : { void: 0xfd, level: 0xfc, ro: 0xfb, ok: 0 }[check(addr, n, 'write')];
    if (code) return R(0x1fc, [code, a[2], a[3], a[4]]);
    let w = { delayMs: 0 };
    if (user) userMem.set(data, addr); else w = applyWrite(addr, data);
    const crc = crc16Ccitt(a.subarray(1), sw.crcInit);
    const reply = sw.memExtWriteCrc ? [0x01, a[2], a[3], a[4], crc >> 8, crc & 0xff] : [0x00, a[2], a[3], a[4]];
    return { replies: [{ apci: 0x1fc, bytes: reply }], delayMs: w.delayMs };
  }
  const extObject = (type, inst) => { let n = 0; return inst < 1 ? null : objects.filter(Boolean).find((o) => o.type === type && ++n === inst) ?? null; };
  const extOf = (a) => ({ type: (a[1] << 8) | a[2], inst: (a[3] << 4) | (a[4] >> 4), pid: ((a[4] & 15) << 8) | a[5], head: [a[1], a[2], a[3], a[4], a[5]] });
  function extRead(a) {
    if (a.length !== 9) return null;
    const x = extOf(a);
    if (!sw.propertyExt && !(cpl && x.type === 6)) return null;
    const noe = a[6];
    const start = (a[7] << 8) | a[8];
    const err = (rc) => R(0x1cd, [...x.head, 0, a[7], a[8], rc]);
    const o = extObject(x.type, x.inst);
    const p = o?.props.get(x.pid);
    if (!p) return err(0xfd);
    if (!canProp(o.index, p, false)) return err(0xfc);
    const total = p.count();
    if (start === 0) return R(0x1cd, [...x.head, 1, 0, 0, total >> 8, total & 0xff]);
    if (noe === 0 || start - 1 + noe > total) return err(0xfd);
    const data = p.get().subarray((start - 1) * p.size, (start - 1 + noe) * p.size);
    if (9 + data.length > maxApdu) return err(0xf4);
    return R(0x1cd, [...x.head, noe, a[7], a[8], ...data]);
  }
  function extWrite(a, src, confirmed) {
    if (!sw.propertyExt || a.length < 9) return null;
    const x = extOf(a);
    const noe = a[6];
    const start = (a[7] << 8) | a[8];
    const data = a.subarray(9);
    const res = (n, rc) => (confirmed ? R(0x1cf, [...x.head, n, a[7], a[8], rc]) : {});
    const o = extObject(x.type, x.inst);
    const p = o?.props.get(x.pid);
    if (!p) return res(0, 0xfd);
    const lv = writeLevel(o.index, p);
    if (lv === null || lv === undefined) return res(0, 0xfb);
    if (!canProp(o.index, p, true)) return res(0, 0xfc);
    if (p.control) return res(0, 0xfe);
    if (start === 0 && p.setLength) return noe === 1 && data.length === 2 && p.setLength((data[0] << 8) | data[1]) ? res(1, 0) : res(0, 0xfe);
    if (start === 0 && p.spec.fixedCount) return res(0, 0xfb);
    if (!p.set) return res(0, 0xfb);
    if (noe < 1 || start < 1 || start - 1 + noe > p.max) return res(0, 0xfd);
    if (data.length !== noe * p.size) return res(0, 0xfe);
    return p.set(data, start, noe, src) ? res(noe, 0) : res(0, 0xf8);
  }
  function fnExt(isCommand, a) {
    if (a.length < 6) return null;
    const x = extOf(a);
    const o = extObject(x.type, x.inst);
    const p = o?.props.get(x.pid);
    if (p?.control) return controlExt(isCommand, o, p, a.subarray(6), x.head);
    const rf = rfo?.functionExt(isCommand, a);
    if (rf) return rf;
    if (cpl && (isCommand || x.type === 6 || x.type === 19)) return cpl.functionExt(isCommand, a) ?? R(0x1d6, [...x.head, 0xfd]);
    return R(0x1d6, [...x.head, 0xfd]);
  }
  function controlExt(isCommand, o, p, data, head) {
    const out = (bytes) => R(0x1d6, [...head, ...bytes]);
    if ((p.pdt ?? p.spec.pdt) !== 'CONTROL') return out([0xfe]);
    if (isCommand) {
      const lv = writeLevel(o.index, p);
      if (lv === null || lv === undefined || !canProp(o.index, p, true)) return out([0xfc]);
      if (data.length !== (p.controlLen ?? 10)) return out([0xf8]);
      return out([0x00, p.control(Uint8Array.from(data))]);
    }
    if (!canProp(o.index, p, false)) return out([0xfc]);
    return out([0x00, p.get()[0] ?? 0]);
  }
  function extDesc(a) {
    if (!sw.propertyExt || a.length !== 8) return null;
    const x = extOf(a);
    const o = extObject(x.type, x.inst);
    const list = o ? [...o.props.values()] : [];
    const i = x.pid !== 0 ? list.findIndex((q) => q.pid === x.pid) : a[7];
    const p = i >= 0 ? list[i] : undefined;
    if (!p || descDenied(o.index, p)) return R(0x1d3, [...x.head, 0, a[7], 0, 0, 0, 0, 0, 0, 0, 0]);
    const wl = writeLevel(o.index, p);
    const head = [a[1], a[2], a[3], (a[4] & 0xf0) | (p.pid >> 8), p.pid & 0xff];
    return R(0x1d3, [...head, 0, i, 0, 0, 0, 0, (wl === null || wl === undefined ? 0 : 0x80) | (PDT[p.pdt ?? p.spec.pdt] ?? 0), p.max >> 8, p.max & 0xff, (readLevel(o.index, p) << 4) | (wl ?? 0)]);
  }
  const userRegs = sw.userMemory ? (opts.loadProps ?? []).filter((x) => x.op === 'userMem') : [];
  const userMem = userRegs.length ? new Uint8Array(0x100000) : null;
  dev.userMemory = userMem;
  const inUserMem = (addr, n) => userRegs.some((r) => addr >= r.address && addr + n <= r.address + r.size);
  function userMemRead(a) {
    if (!sw.userMemory || a.length !== 4) return null;
    const ext = a[1] >> 4;
    const n = a[1] & 15;
    const addr = (ext << 16) | (a[2] << 8) | a[3];
    const un = a[1] & 15;
    if (userMem && un >= 1 && inUserMem(((a[1] >> 4) << 16) | (a[2] << 8) | a[3], un) && un <= maxApdu - 4) {
      const ua = ((a[1] >> 4) << 16) | (a[2] << 8) | a[3];
      return can(sw.levels.memRead) ? R(0x2c1, [(a[1] >> 4) << 4 | un, a[2], a[3], ...userMem.subarray(ua, ua + un)]) : R(0x2c1, [(a[1] >> 4) << 4, a[2], a[3]]);
    }
    if (n < 1 || n > maxApdu - 4 || check(addr, n, 'read') !== 'ok') return R(0x2c1, [ext << 4, a[2], a[3]]);
    return R(0x2c1, [(ext << 4) | n, a[2], a[3], ...readMem(addr, n)]);
  }
  function userMemWrite(a) {
    if (!sw.userMemory || a.length < 4) return null;
    const ext = a[1] >> 4;
    const n = a[1] & 15;
    const addr = (ext << 16) | (a[2] << 8) | a[3];
    const data = a.subarray(4);
    const verify = vol.verify && sw.verifyMode;
    if (userMem && n >= 1 && data.length === n && n <= maxApdu - 4 && inUserMem(addr, n)) {
      if (!can(sw.levels.memWrite)) return verify ? R(0x2c1, [ext << 4, a[2], a[3]]) : null;
      userMem.set(data, addr);
      return { delayMs: 0, ...(verify && { replies: [{ apci: 0x2c1, bytes: [(ext << 4) | n, a[2], a[3], ...userMem.subarray(addr, addr + n)] }] }) };
    }
    if (n < 1 || data.length !== n || n > maxApdu - 4 || check(addr, n, 'write') !== 'ok') return verify && n >= 1 ? R(0x2c1, [ext << 4, a[2], a[3]]) : null;
    const w = applyWrite(addr, data);
    return { delayMs: w.delayMs, ...(verify && { replies: [{ apci: 0x2c1, bytes: [(ext << 4) | n, a[2], a[3], ...readBack(addr, n)] }] }) };
  }

  const pReply = (o, pid, count, start, data = []) => R(0x3d6, [o, pid, (count << 4) | ((start >> 8) & 15), start & 0xff, ...data]);
  function propRead(a) {
    if (!feat.properties || a.length !== 5) return null;
    const [, o, pid] = a;
    const count = a[3] >> 4;
    const start = ((a[3] & 15) << 8) | a[4];
    const p = objects[o]?.props.get(pid);
    if (!p || !canProp(o, p, false)) return pReply(o, pid, 0, start);
    const total = p.count();
    if (start === 0) return pReply(o, pid, 1, 0, [total >> 8, total & 0xff]);
    const n = count;
    if (count === 0 || start - 1 + n > total) return pReply(o, pid, 0, start);
    const data = p.get().subarray((start - 1) * p.size, (start - 1 + n) * p.size);
    if (5 + data.length > maxApdu) return pReply(o, pid, 0, start);
    return pReply(o, pid, n, start, [...data]);
  }
  function propWrite(a, src) {
    if (!feat.properties || a.length < 5) return null;
    const [, o, pid] = a;
    const count = a[3] >> 4;
    const start = ((a[3] & 15) << 8) | a[4];
    const data = a.subarray(5);
    const p = objects[o]?.props.get(pid);
    const fail = pReply(o, pid, 0, start);
    if (!p && pid === 5) dev.lsmUnknownLog.push({ lsm: o, event: data[0] ?? 0, via: 'property' });
    const lv = p ? writeLevel(o, p) : null;
    if (!p || lv === null || lv === undefined || !canProp(o, p, true)) return fail;
    if (p.control) {
      if (start !== 1 || count !== 1 || data.length !== (p.controlLen ?? 10)) return fail;
      return pReply(o, pid, 1, 1, [p.control(data)]);
    }
    if (start === 0 && p.setLength) {
      if (count !== 1 || data.length !== 2 || !p.setLength((data[0] << 8) | data[1])) return fail;
      return pReply(o, pid, 1, 0, [data[0], data[1]]);
    }
    if (!p.set || count < 1 || start < 1 || start - 1 + count > p.max || data.length !== count * p.size) return fail;
    if (!p.set(data, start, count, src)) return fail;
    return pReply(o, pid, count, start, [...p.get().subarray((start - 1) * p.size, (start - 1 + count) * p.size)]);
  }
  const propDesc = (a) => {
    if (!feat.properties || a.length !== 4) return null;
    const [, o, pid, idx] = a;
    const obj = objects[o];
    const list = obj ? [...obj.props.values()] : [];
    const i = pid !== 0 ? list.findIndex((x) => x.pid === pid) : idx;
    const p = i >= 0 ? list[i] : undefined;
    if (!p || descDenied(o, p)) return R(0x3d9, [o, pid, idx, 0, 0, 0, 0]);
    const wl = writeLevel(o, p);
    return R(0x3d9, [o, p.pid, i, (wl === null || wl === undefined ? 0 : 0x80) | (PDT[p.pdt ?? p.spec.pdt] ?? 0), p.max >> 8, p.max & 0xff, (readLevel(o, p) << 4) | (wl ?? 0)]);
  };

  function authorize(a) {
    if (!sw.authorize || a.length !== 6) return null;
    const key = ((a[2] << 24) | (a[3] << 16) | (a[4] << 8) | a[5]) >>> 0;
    if (profile.authorize.proForma) vol.authLevel = 0;
    else if (key === KEY_FREE) vol.authLevel = freeLevel();
    else { const i = nv.keys.findIndex((k) => k === key); vol.authLevel = i < 0 ? nLevels - 1 : i; }
    return R(0x3d2, [vol.authLevel]);
  }
  function keyWrite(a) {
    if (!sw.authorize || a.length !== 6) return null;
    if (cur?.deny) { cur.denied = true; return null; }
    const level = a[1];
    if (level >= nLevels || vol.authLevel > level) return R(0x3d4, [0xff]);
    nv.keys[level] = ((a[2] << 24) | (a[3] << 16) | (a[4] << 8) | a[5]) >>> 0;
    return R(0x3d4, [level]);
  }

  function adcRead(ch, a) {
    if (cur?.deny) { cur.denied = true; return null; }
    const kind = feat.adc[ch];
    const count = a[1];
    if (!kind || !count) return R(0x1c0 | ch, [0, 0, 0]);
    const raw = kind === 'bus' ? 0xb0 : Math.max(0, Math.round((128 * nv.peiType - 60) / 10));
    const sum = Math.min(0xffff, raw * count);
    return R(0x1c0 | ch, [count, sum >> 8, sum & 0xff]);
  }

  function resetVolatile() {
    setProg(false);
    vol.iaDup = false;
    resetAccess();
    for (const r of staticRegions) if (r.type === 'ram') mem.fill(0, r.from, r.to);
    lsm.restart();
    cpl?.onRestart();
    rfo?.onRestart();
    snScan?.onRestart();
    symStore?.onRestart();
    sc?.onRestart();
    if (profile.memory.checksum && mem[0x1ff] !== checksumOf()) mem[0x10d] &= ~0x10;
    syncMirrors();
  }
  function restart() {
    if (!dev.powered) return;
    dev.restarts++;
    for (const h of dev.restartHooks) h({ power: false });
    dev.transport.closeAll({ disconnect: sw.restartDisconnect });
    resetVolatile();
    if (T.restartMs > 0) {
      dev.offline = true;
      clock.cancel(dev.offlineTimer);
      dev.offlineTimer = clock.later(() => { if (dev.powered) dev.offline = false; }, T.restartMs);
    }
    touch();
  }
  function powerOff() {
    if (!dev.powered) return;
    dev.powered = false;
    dev.offline = true;
    clock.cancel(dev.offlineTimer);
    for (const h of dev.restartHooks) h({ power: true });
    dev.transport.closeAll({ disconnect: false });
    resetVolatile();
  }
  function powerOn() {
    if (dev.powered) return;
    dev.powered = true;
    dev.offline = false;
    snScan?.onPowerOn();
    restart();
  }
  function factoryNew(keepIa = false) {
    dev.transport.closeAll({ disconnect: false });
    setProg(false);
    factoryMemory(keepIa, opts.fill ?? 0);
    nv.manufacturer = initialNv.manufacturer;
    nv.orderInfo = Uint8Array.from(initialNv.orderInfo);
    nv.serviceControl = 0;
    nv.keys.fill(KEY_FREE);
    lsm.reset();
    cpl?.factoryNew();
    ipo?.factoryNew();
    rfo?.factoryNew();
    dev.rfTranslate?.clearLearned();
    xprops?.factoryNew();
    symStore?.onRestart();
    sc?.factoryNew();
    resetAccess();
    syncMirrors();
    touch();
  }
  function factoryReset(keepIa, level) {
    factoryMemory(keepIa, 0);
    lsm.reset();
    syncMirrors();
    for (let i = level; i < nv.keys.length; i++) nv.keys[i] = KEY_FREE;
  }
  function erase(code, channel = 0) {
    dev.eraseLog.push(code);
    sc?.masterReset(code);
    const level = vol.authLevel;
    if (code === 2 || code === 7) dev.rfTranslate?.clearLearned();
    if (cpl) { cpl.erase(code, { factoryReset, level }); return; }
    const effects = [];
    if (code === 2 || code === 7) { factoryReset(code === 7, level); effects.push({ kind: 'factory', ia: code === 2 }); }
    else if (code === 3) { setIa(0xffff); effects.push({ kind: 'ia' }); }
    if (code === 2 || code === 7) rfo?.eraseDefaults(code);
    if (code === 2) rfo?.eraseDoa();
    else if (code === 4) { const ids = lsm.ids.filter((id) => lsm.get(id).carriesId); for (const id of ids) lsm.event(id, [4]); effects.push({ kind: 'application', lsm: ids }); }
    else if (code === 5) {
      const l = lsm.get(appLsmId);
      const areas = (l?.segments ?? []).filter((x) => x.kind === 'abs' && x.memType === 3).map((x) => ({ from: x.start, to: x.start + x.length }));
      for (const a of areas) mem.fill(0, a.from, a.to);
      if (areas.length) { lsm.refreshCrc(appLsmId); refreshChecksum(); touch(); }
      effects.push({ kind: 'parameters', areas });
    } else if (code === 6) { const ids = lsm.ids.filter((id) => !lsm.get(id).carriesId); for (const id of ids) lsm.event(id, [4]); effects.push({ kind: 'links', lsm: ids }); }
    else if (code === 8) effects.push({ kind: 'persistent' });
    dev.eraseEffects.push({ code, channel, effects });
  }
  function restartService(a) {
    const b = a[0];
    if (b & 0x7e) return null;
    if (b === 0x80) { if (cur?.deny) { cur.denied = true; return null; } return { after: restart }; }
    if (a.length !== 3) return null;
    if (!sw.masterReset) return null;
    if (sw.masterReset === 'ignore81') return { after: restart };
    const code = a[1];
    const channel = a[2];
    let err = 0;
    if (!can(code === 1 ? sw.levels.masterResetConfirmed : sw.levels.masterReset)) err = 1;
    else if (!ERASE_VALID.has(code) || (sw.masterReset === 'basic' && code !== 1)) err = 2;
    else if (channel !== 0) err = 3;
    const pt = err ? 0 : sw.processTime ?? Math.max(1, Math.ceil(T.restartMs / 1000));
    const bytes = sw.restartErrorOctet === 9 ? [0x00, err, pt >> 8, pt & 0xff] : [err, pt >> 8, pt & 0xff];
    const res = { replies: [{ apci: 0x3a1, bytes }] };
    if (!err) res.after = () => { erase(code, channel); restart(); };
    return res;
  }

  dev.serve = ({ apci, apdu: a, connected, src }) => {
    const hi = apci & 0x3c0;
    const fp = sc?.functionService(apci, a, cur, objects);
    if (fp) return fp;
    if (hi === 0x300) return ddRead(apci & 0x3f);
    if (apci === 0x3d5) return propRead(a);
    if (apci === 0x3d7) return propWrite(a, src);
    if (apci === 0x3d8) return propDesc(a);
    if (apci === 0x1cc) return extRead(a);
    if (apci === 0x1ce) return extWrite(a, src, true);
    if (apci === 0x1d0) return extWrite(a, src, false);
    if (apci === 0x1d2) return extDesc(a);
    if (apci === 0x1d4 || apci === 0x1d5) return fnExt(apci === 0x1d4, a);
    if (apci === 0x2c7 || apci === 0x2c8) {
      const test = fnTest?.serve(apci === 0x2c7, a);
      if (test) return test;
      if (rfo) return rfo.functionProperty(apci === 0x2c7, a) ?? R(0x2c9, [a[1] ?? 0, a[2] ?? 0]);
      const c = cpl?.serve(apci, a, vol.verify && sw.verifyMode) ?? null;
      if (c || !appFn) return c;
      return appFn.serve(a, apci === 0x2c7);
    }
    if (hi === 0x380 && !connected && cur?.client !== 'plain' && cur?.client !== undefined) return restartService(a);
    if (!connected) return null;
    if (hi === 0x200) return memRead(apci & 0x3f, a);
    if (hi === 0x280) return memWrite(apci & 0x3f, a);
    if (hi === 0x180) return adcRead(apci & 0x3f, a);
    if (hi === 0x380) return restartService(a);
    switch (apci) {
      case 0x3d0: return memBitWrite(a);
      case 0x1fd: return memExRead(a);
      case 0x1fb: return memExWrite(a);
      case 0x2c0: return userMemRead(a);
      case 0x2c2: return userMemWrite(a);
      case 0x3d1: return authorize(a);
      case 0x3d3: return keyWrite(a);
      default:
        return cpl?.serve(apci, a, vol.verify && sw.verifyMode) ?? null;
    }
  };
  const READ_APCI = new Set([0x3d5, 0x3d8, 0x1cc, 0x1d2, 0x1d5, 0x1fd, 0x2c0, 0x3d1, 0x3c1, 0x3c8, 0x3cd, 0x2c8]);
  const isRead = (apci) => { const hi = apci & 0x3c0; return hi === 0x300 || hi === 0x200 || hi === 0x180 || READ_APCI.has(apci); };
  const serveInner = dev.serve;
  const denyListeners = new Set();
  function reportDenied(req) {
    const way = req.local ? `local-${req.way === 'connected' ? 'connected' : 'individual'}` : req.way ?? (req.connected ? 'connected' : 'individual');
    const d = describeService(req.apci, req.apdu);
    const secured = cur.client !== 'plain';
    const reason = cur.deny ? (secured ? 'noConf' : 'plain') : 'policy';
    const source = req.local ? 'local' : iaText(req.src ?? 0);
    const target = d.object !== undefined ? ` Obj ${d.object} PID ${d.pid}` : d.pid !== undefined ? ` PID ${d.pid}` : '';
    const text = { plain: 'Security Mode on, plain access', noConf: 'Security Mode on, secured without confidentiality', policy: 'access policy of the property/function' }[reason];
    const event = { device: dev.label(), way, source, src: req.src ?? 0, client: cur.client, conf: cur.conf, reason, securityMode: !!sc?.sec.securityMode, ...d,
      summary: `deny ${source} ${d.service}${target} [${way}, ${cur.client}${cur.conf ? '+conf' : ''}] ${text}` };
    dev.log.note('deny', event);
    for (const fn of [...denyListeners]) { try { fn(event); } catch { } }
  }
  dev.onAccessDenied = (fn) => { denyListeners.add(fn); return () => denyListeners.delete(fn); };
  function withContext(req, fn) {
    const prev = cur;
    cur = { client: req.client ?? 'plain', conf: !!req.conf, deny: false, denied: false, local: !!req.local };
    cur.deny = !!sc && sc.denies(cur);
    try { return fn(); } finally {
      if (cur.denied && sc) {
        sc.sec.logFailure('access', { ia: req.src ?? 0, local: !!req.local });
        reportDenied(req);
      }
      cur = prev;
    }
  }
  function recordWrite(req, r) {
    const w = describeWrite(req.apci, req.apdu ?? new Uint8Array(0), objects);
    if (!w) return;
    const b = r?.replies?.[0]?.bytes;
    let ok = !!r && !cur.denied;
    if (ok && req.apci === 0x3d7 && b) ok = (b[2] >> 4) > 0;
    else if (ok && req.apci === 0x1ce && b) ok = b[b.length - 1] === 0;
    dev.writeLog.add({ ...w, src: iaText(req.src ?? 0), way: req.way ?? (req.connected ? 'connected' : 'individual'), secure: (cur.client ?? 'plain') !== 'plain', client: cur.client ?? 'plain', conf: !!cur.conf, ok, denied: !!cur.denied });
  }
  dev.serve = (req) => {
    const res = withContext(req, () => { const r = serveInner(req); recordWrite(req, r); return r; });
    if (res && !isRead(req.apci)) {
      touch();
      if (res.after) { const after = res.after; res.after = (...a) => { const v = after(...a); touch(); return v; }; }
    }
    return res;
  };
  const snMatch = (a, from) => a.length >= from + 6 && nv.serial.every((x, i) => x === a[from + i]);
  dev.serveBroadcast = (apci, a, req = {}) => withContext({ way: 'broadcast', ...req, apci, apdu: a }, () => serveBroadcastInner(apci, a));
  const BC_WRITE = new Set([0x0c0, 0x3de, 0x3e0, 0x3ee]);
  function serveBroadcastInner(apci, a) {
    if (cur?.deny && BC_WRITE.has(apci)) {
      const meant = apci === 0x0c0 ? vol.prog && a.length === 3
        : apci === 0x3e0 ? !!doaPort && vol.prog && a.length === 7
          : apci === 0x3de ? sw.snServices && a.length === 13 && snMatch(a, 1)
            : !!doaPort && a.length === 13 && snMatch(a, 1);
      if (meant) cur.denied = true;
      return null;
    }
    if (doaPort) {
      const r = domainService(apci, a, { prog: vol.prog, serial: nv.serial, get: doaPort.get, set: doaPort.set });
      if (r) { if (r.changed) touch(); return r.result; }
    }
    if (apci === 0x1c8 && (rfo || ipo || cpl?.rf)) {
      if (snScan && a.length === 7 && a[1] === 0 && a[2] === 0 && a[3] === 0x00 && (a[4] & 0xf0) === 0xb0 && (a[5] === 0x02 || a[5] === 0x03)) return snScan.handle(a[5], a[6]);
      const ok = a.length === 6 && a[1] === 0 && a[2] === 0 && a[3] === 0x00 && (a[4] & 0xf0) === 0xb0 && a[5] === 0x01;
      return ok && vol.prog ? { replies: [{ apci: 0x1c9, bytes: [0, 0, 0x00, 0xb0, 0x01, ...nv.serial], system: true }] } : null;
    }
    if (apci === 0x1ca && rfo) {
      if (a.length === 6 && a[1] === 0x00 && a[2] === OBJECT_TYPE.rfMedium && ((a[3] << 4) | (a[4] >> 4)) === 60) rfo.systemNetworkWrite(a.subarray(5));
      return null;
    }
    if (apci === 0x100) return vol.prog ? { replies: [{ apci: 0x140, bytes: [] }] } : null;
    if (apci === 0x0c0) { if (vol.prog && a.length === 3) acceptIa((a[1] << 8) | a[2]); return null; }
    if (apci === 0x3dc) return sw.snServices && snMatch(a, 1) ? { replies: [{ apci: 0x3dd, bytes: [...nv.serial, 0, 0, 0, 0] }] } : null;
    if (cpl) { const r = cpl.broadcast(apci, a); if (r !== undefined) return r; }
    if (apci === 0x3de) { if (sw.snServices && a.length === 13 && snMatch(a, 1)) acceptIa((a[7] << 8) | a[8]); return null; }
    return null;
  }
  dev.onConnect = () => {};
  dev.onDisconnect = ({ local = false } = {}) => {
    const a = local ? access.local : access.bus;
    a.verify = false; a.auth = freeLevel();
    cpl?.onDisconnect({ local });
  };
  dev.transport = createTransport(dev, { emit: (cemi, o) => dev.port?.emit(cemi, o) });
  dev.receive = (cemi) => dev.transport.receive(cemi);
  dev.setStoerungen = (f) => dev.transport.setStoerungen(f);
  dev.wantsGroup = (ga) => {
    if (!dev.powered || dev.offline) return false;
    const t = readTables(dev).addressTable;
    return !!t?.present && t.entries.some((e) => e.ga === ga);
  };
  dev.openLocal = (o) => dev.transport.openLocal(o);
  dev.noteOwnSource = () => { vol.iaDup = true; };
  dev.attach = (port) => { dev.port = port; return dev; };
  dev.restart = restart;
  dev.sendGroup = (ga, data, o) => dev.transport.sendGroup(ga, data, o);
  dev.setProgMode = setProg;
  dev.powerOff = powerOff;
  dev.powerOn = powerOn;
  dev.factoryNew = () => factoryNew(false);
  dev.unload = () => factoryNew(true);
  Object.defineProperty(dev, 'revision', { get: () => revision, enumerable: false });
  dev.onChange = (fn) => { changeHooks.add(fn); return () => changeHooks.delete(fn); };
  dev.internals = {
    nv, mem, fill: opts.fill ?? 0, setIa, KEY_FREE,
    ramRanges: () => profile.memory.regions.filter((r) => r.type === 'ram').map((r) => [r.from, r.to]),
    finishRestore() { healManufacturer(); mirrorManufacturer(true); mirrorSerial(); healRouteCnt(); resetVolatile(); },
  };
  dev.stop = ({ clock: stopClock = true } = {}) => { dev.transport.stop(); clock.cancel(dev.offlineTimer); clock.cancel(vol.progTimer); snScan?.stop(); dev.rfBidir?.stop(); lsm.stop(); if (stopClock) clock.stop?.(); };
  dev.injectRunError = (mask) => { mem[0x010d] &= ~mask; dev.runErrorLatched = true; };

  const unchecked = !idSpec(appLsmId) && profile.coupler?.style === 'legacy';
  const appInfo = () => { const b = getId(appLsmId); return { bytes: hex(b), manufacturer: (b[0] << 8) | b[1], number: (b[2] << 8) | b[3], version: b[4], empty: idEmpty(idSpec(appLsmId)?.short ? b.subarray(2) : b), ...(unchecked ? { unchecked: true } : {}) }; };
  dev.readMemory = (addr, n) => Uint8Array.from(readMem(addr, n));
  dev.writeMemory = (addr, bytes, { raw = false } = {}) => { mem.set(bytes, addr); if (!raw) refreshChecksum(); syncMirrors(); touch(); };
  dev.lsmStates = () => lsm.states();
  dev.lsm = lsm;
  dev.objects = objects;
  dev.snapshot = () => ({
    mask: profile.mask, family: profile.family, ia: getIa(), iaText: iaText(getIa()), serial: hex(nv.serial), progMode: vol.prog, authLevel: vol.authLevel, verifyMode: vol.verify, iaDuplication: vol.iaDup,
    connected: dev.transport.connected, offline: dev.offline, powered: dev.powered, restarts: dev.restarts, erased: [...dev.eraseLog], lsm: Object.fromEntries(Object.entries(lsm.states()).filter(([id]) => Number(id) !== profile.coupler?.lte?.lsm)),
     run: lsm.runStates(), lsmNames: Object.fromEntries(lsm.ids.filter((id) => id !== profile.coupler?.lte?.lsm).map((id) => [id, lsm.get(id).name])), app: appInfo(),
    keys: nv.keys.map((k) => k.toString(16).toUpperCase().padStart(8, '0')), runError: profile.family === 'bcu1' || profile.family === 'bcu2' ? mem[0x010d] : null,
    checksumOk: profile.memory.checksum ? mem[0x1ff] === checksumOf() : null, loaded: appRunning(),
    ...(cpl ? { coupler: cpl.snapshot() } : {}),
    ...(dev.rf ? { rf: { doa: hex(dev.rf.doa()), unidir: dev.rf.unidir, retransmitter: !!dev.rf.retransmitter() } } : {}),
    ...(sc ? { secure: sc.describe() } : {}),
  });
  dev.describeSecure = () => sc?.describe() ?? null;
  dev.setSerial = (value) => { nv.serial.set(bytesOf(value, 6)); mirrorSerial(); sc?.setSerial(nv.serial); };
  dev.setFdsk = (value) => { if (!sc) throw new TypeError('Das Gerät hat kein KNX Secure'); sc.setFdsk(value); };
  dev.fdsk = () => sc?.fdsk() ?? null;
  dev.forceLoaded = ({ app = { manufacturer: 0x00fa, number: 0x0101, version: 1 } } = {}) => {
    const id = [app.manufacturer >> 8, app.manufacturer & 0xff, app.number >> 8, app.number & 0xff, app.version];
    setId(appLsmId, id);
    lsm.forceLoaded();
    if (profile.family === 'bcu1' || profile.family === 'bcu2') mem[0x010d] = 0xff;
    refreshChecksum();
    syncMirrors();
    touch();
  };
  return dev;
}

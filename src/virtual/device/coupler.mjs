import { LSM_STATE } from './lsm.mjs';
import { lcConfigAppPresent } from './lc-config-app.mjs';
import { RF_APDU_MAX } from './profiles.mjs';
import { rfDiagProbeReply, rfDiagProbeExtReply } from './rf-object.mjs';

const RF_MULTI_RESET_PIDS = [53, 57, 61, 82, 83, 88, 92, 93, 94, 96];
const TEST_MARKER = 0x0424;
const R = (apci, bytes) => ({ replies: [{ apci, bytes }] });
const u16 = (n) => [(n >> 8) & 0xff, n & 0xff];
const ROUTER_STATUS = new Set([0x33, 0x22, 0x11, 0x03, 0x02, 0x01, 0x30, 0x20, 0x10]);
const rst = (v) => (((v >> 5) & 7) >= 2 || (v & 7) >= 2 ? 1 : 0);

export function createCouplerCore({ dev, profile, sw, mem, lsm, can, getIa, setIa, getObjects, idOf, clock, opts, partnerOf = null }) {
  const spec = profile.coupler;
  const f = spec.filter;
  const slave = new Uint8Array(0x100);
  const store = new Map();
  const resets = new Map();
  const legacyStored = new Map();
  const flags = { opened: 0, sessions: { bus: false, local: false }, syncTimer: null, armed: false };
  const partner = () => (partnerOf?.() === 'local' ? 'local' : 'bus');
  const router = { value: 0x33 };
  const st = {};
  const memoryOnly = spec.lcFromMemory && !spec.syncProps;
  function resetState({ keepCounter = true, keepType = false } = {}) {
    const counter = keepCounter ? st.downloadCounter ?? 0 : 0;
    const type = keepType ? st.couplerType : sw.couplerTypeDefault ?? 0;
    Object.assign(st, { mainCfg: 0x77, subCfg: 0x77, mainGrp: 0x17, subGrp: 0x17, maxRouting: sw.maxRoutingApdu, couplServ: 0x08, couplerType: type, hopCount: 5, medium: profile.mask === 0x091a && sw.primary === 'ip' ? 5 : 0, mediumStatus: 0, mediumStatusSub: 0, filterUse: 1, downloadCounter: counter });
    if (!memoryOnly) st.routeCount = 0x60;
  }
  resetState({ keepCounter: false });
  if (Number.isInteger(opts.couplerType)) st.couplerType = opts.couplerType & 0xff;
  router.value = 0x33;

  const rfSpec = spec.rf ?? null;
  const sbc = { mode: 0, timer: null };
  function setSbc(mode) {
    clock.cancel(sbc.timer);
    sbc.timer = null;
    sbc.mode = mode;
    if (mode) sbc.timer = clock.later(() => { sbc.timer = null; sbc.mode = 0; }, dev.T.rfSbcTimeoutMs);
  }
  function sbcFunction(isCommand, a) {
    const [, obj, pid] = a;
    const data = [...a.subarray(3)];
    const reply = (rc) => R(0x2c9, [obj, pid, rc, sbc.mode]);
    if (!isCommand) return reply(0x00);
    if (!can(sw.levels.propWrite)) return reply(0x03);
    if (data.length !== 1 || data[0] > 2) return reply(0x02);
    setSbc(data[0]);
    return reply(0x00);
  }
  function multiFunction(isCommand, a) {
    const [, obj, pid] = a;
    const b = store.get(`${obj}:${pid}`);
    if (!b) return R(0x2c9, [obj, pid]);
    const body = [...a.subarray(3)];
    const svc = body[1];
    const reply = (rc, tail = []) => R(0x2c9, svc === undefined ? [obj, pid, rc] : [obj, pid, rc, svc, ...tail]);
    if (!can(sw.levels.propWrite)) return reply(0xff);
    if (body.length < 2 || body[0] !== 0) return reply(0xf8);
    if (svc !== 0x00) return reply(0xf2);
    if (!isCommand) return body.length === 2 ? reply(0x00, [b[0]]) : reply(0xf8);
    if (body.length !== 3 || (body[2] & 0xc0) !== 0) return reply(0xf8);
    b[0] = body[2];
    return reply(0x00);
  }
  const doaKey = rfSpec ? `${rfSpec.object}:56` : null;
  const rf = rfSpec ? {
    doa: () => store.get(doaKey),
    setDoa(v) { const b = typeof v === 'string' ? Uint8Array.from({ length: 6 }, (_, i) => parseInt(v.replace(/[^0-9a-f]/gi, '').slice(i * 2, i * 2 + 2) || 'ff', 16)) : Uint8Array.from(v); store.get(doaKey)?.set(b.subarray(0, 6)); },
    sbc: () => sbc.mode,
    setSbc,
    retransmitter: () => ((store.get(`${rfSpec.object}:57`)?.[0] ?? 0) & 0x01) === 1,
  } : null;

  const ipSbcSpec = !!spec.ipSbc;
  const ipSbc = { on: false, timer: null };
  function setIpSbc(on) {
    clock.cancel(ipSbc.timer);
    ipSbc.timer = null;
    ipSbc.on = on;
    if (on) ipSbc.timer = clock.later(() => { ipSbc.timer = null; ipSbc.on = false; }, dev.T.ipSbcTimeoutMs ?? 20000);
  }
  function ipSbcFunction(isCommand, a) {
    const [, obj, pid] = a;
    const body = [...a.subarray(3)];
    const svc = body[1];
    const reply = (rc, tail = []) => R(0x2c9, svc === undefined ? [obj, pid, rc] : [obj, pid, rc, svc, ...tail]);
    if (!can(sw.levels.propWrite)) return reply(0xff);
    if (body.length < 2 || body[0] !== 0) return reply(0xf8);
    if (svc !== 0x00) return reply(0xf2);
    if (!isCommand) return body.length === 2 ? reply(0x00, [ipSbc.on ? 1 : 0]) : reply(0xf8);
    if (body.length !== 3 || body[2] > 1) return reply(0xf8);
    setIpSbc(body[2] === 1);
    return reply(0x00);
  }

  const seg = spec.segment ?? null;
  const temp = { da: 0, timer: null };
  function clearTemp() { clock.cancel(temp.timer); temp.timer = null; temp.da = 0; }
  function setTemp(da) {
    clearTemp();
    temp.da = da;
    temp.timer = clock.later(() => { temp.timer = null; temp.da = 0; }, dev.T.tempDaMs);
  }
  const daBytes = () => (seg ? store.get(`${seg.secondaryObject}:68`) ?? null : null);
  const daBit = (d) => { const b = daBytes(); return !!b && !!(b[d >> 3] & (1 << (d & 7))); };
  function daFilter(dst, dir) {
    if (!seg || lsm.state(seg.secondaryLsm) !== LSM_STATE.LOADED) return false;
    return dir === 'p2s' ? daBit(dst & 0xff) : !daBit(dst & 0xff);
  }
  function tempFilter(dst, dir) {
    const hit = temp.da !== 0 && (dst & 0xff) === temp.da && dst >> 8 === getIa() >> 8;
    return dir === 'p2s' ? hit : !hit;
  }
  function tempDaFunction(isCommand, a) {
    const [, obj, pid] = a;
    const body = [...a.subarray(3)];
    const reply = (rc, svc) => R(0x2c9, svc === undefined ? [obj, pid, rc] : [obj, pid, rc, svc]);
    if (!isCommand) return reply(0xf2, body[1]);
    if (!can(sw.levels.propWrite)) return reply(0xff, body[1]);
    if (body.length < 2) return reply(0xf8);
    const [reserved, svc] = body;
    if (reserved !== 0) return reply(0xf8, svc);
    if (svc === 0x00) {
      if (body.length !== 3 || body[2] === 0) return reply(0xf8, svc);
      setTemp(body[2]);
      return reply(0x00, svc);
    }
    if (svc === 0x01) {
      if (body.length !== 2) return reply(0xf8, svc);
      clearTemp();
      return reply(0x00, svc);
    }
    return reply(0xf2, svc);
  }
  function couplerMode() {
    if ((getIa() & 0xff) === 0) return 'router';
    const t = st.couplerType;
    if (!spec.couplerTypes?.includes(t)) return 'repeater';
    return t === 0 ? 'bridge' : t === 1 ? 'repeater' : 'segment';
  }

  function fromMemory() {
    const def = mem[0x011b];
    const grp = mem[0x011c];
    const lkdef2 = spec.lkdef === 'lkdef2';
    const g7000 = def & 0x10 ? 0x04 : 0x08;
    const iack = (b) => (b ? 0x60 : 0x80);
    return {
      mainCfg: (lkdef2 ? (def & 0x80 ? 3 : 1) : 3) | (rst(mem[0x0112]) << 2) | (rst(mem[0x0113]) << 4) | iack(lkdef2 ? def & 0x08 : true),
      subCfg: (lkdef2 ? (def & 0x40 ? 3 : 1) : 3) | (rst(mem[0x0114]) << 2) | (rst(mem[0x0115]) << 4) | iack(lkdef2 ? def & 0x04 : true),
      mainGrp: (grp & 3) | g7000 | (rst(mem[0x0113]) << 4),
      subGrp: ((grp >> 4) & 3) | g7000 | (rst(mem[0x0115]) << 4),
      routeCount: mem[0x010e],
    };
  }
  function syncNow() { if (spec.syncProps) Object.assign(st, fromMemory()); }
  const ownHops = () => (((memoryOnly ? mem[0x010e] : st.routeCount) >> 4) & 7);
  function scheduleSync() {
    clock.cancel(flags.syncTimer);
    if (sw.syncDelayMs > 0) flags.syncTimer = clock.later(syncNow, sw.syncDelayMs); else syncNow();
  }
  const sideOf = (cfg, grp) => ({ phys: cfg & 3, bcastLock: !!(cfg & 8), g6fff: grp & 3, g7000: (grp >> 2) & 3 });
  const noGroupParams = !spec.lcProps && !spec.lcFromMemory;
  function config() {
    const c = spec.lcFromMemory && !spec.syncProps ? fromMemory() : st;
    const main = sideOf(c.mainCfg, c.mainGrp);
    const sub = sideOf(c.subCfg, c.subGrp);
    if (noGroupParams) for (const s of [main, sub]) { s.g6fff = 3; s.g7000 = 3; }
    return { main, sub };
  }

  const routerState = () => (spec.routerLsm === null ? LSM_STATE.LOADED : lsm.state(spec.routerLsm));
  function tableRange() {
    if (f.base === 'alloc') { const a = lsm.get(spec.routerLsm)?.alloc; return a ? { base: a.base, size: Math.min(f.size, a.size) } : null; }
    return { base: f.from, size: f.to - f.from };
  }
  function tableBit(ga) {
    if (f.type === 1 && ga >= 0x7000) return false;
    const t = tableRange();
    if (!t || (ga >> 3) >= t.size) return false;
    return !!(mem[t.base + (ga >> 3)] & (1 << (ga & 7)));
  }
  function tableOk(ga) {
    if (spec.deviceLsm !== null && lsm.state(spec.deviceLsm) !== LSM_STATE.LOADED) return false;
    if (routerState() !== LSM_STATE.LOADED) return false;
    if (f.base === 'alloc' && !st.filterUse) return false;
    if (ga >= 0x7000 && f.type !== 1 && sw.filterHigh === 'omit') return false;
    return tableBit(ga);
  }
  function clearTable(value = 0) { const t = tableRange(); if (t) mem.fill(value, t.base, t.base + t.size); }
  function setGas(gas, on = true) {
    const t = tableRange();
    if (!t) throw new Error('Filtertabelle nicht belegt (2920: erst die Router-LSM laden und 0Bh anfordern)');
    for (const ga of gas) { if ((ga >> 3) >= t.size || (f.type === 1 && ga >= 0x7000)) continue; if (on) mem[t.base + (ga >> 3)] |= 1 << (ga & 7); else mem[t.base + (ga >> 3)] &= ~(1 << (ga & 7)); }
  }

  const routingApdu = () => (dev.maxApduGiven ? dev.maxApdu : st.maxRouting);
  const media = { main: 'TP', sub: 'TP' };
  const apduOf = (side) => (media[side] === 'RF' ? Math.min(routingApdu(), RF_APDU_MAX) : routingApdu());
  const primaryMedium = profile.mask === 0x091a && sw.primary === 'ip' ? 5 : 0;
  const mediumOf = (side) => (media[side] === 'RF' ? 2 : side === 'main' ? primaryMedium : 0);
  const numBytes = (v, size) => Uint8Array.from({ length: size }, (_, i) => (v >>> (8 * (size - 1 - i))) & 0xff);
  const keyOf = (o, pid) => (o.type === 7 ? `lte:${pid}` : `${o.index}:${pid}`);
  function bindProp(o, spec2, p) {
    const key = spec2.key;
    switch (spec2.kind) {
      case 'cplState': {
        const side = o.index === spec.primaryObject ? 'main' : 'sub';
        const get = () => (key === 'subnetAddr' ? getIa() >> 8 : key === 'deviceAddr' ? getIa() & 0xff : key === 'maxRouting' ? apduOf(side) : key === 'medium' ? mediumOf(side) : key === 'mediumStatus' && side === 'sub' ? st.mediumStatusSub : st[key]);
        p.get = () => numBytes(get(), spec2.size);
        if (spec2.write !== null && spec2.write !== undefined) {
          p.set = (b) => { const v = b.reduce((x, y) => x * 256 + y, 0); st[key] = key === 'filterUse' ? v & 1 : v; return true; };
        }
        return p;
      }
      case 'cplBytes': {
        const k = keyOf(o, spec2.pid);
        const full = spec2.init?.length === spec2.size * spec2.max;
        const fresh = () => Uint8Array.from({ length: spec2.size * spec2.max }, (_, i) => (full ? spec2.init[i] : spec2.init?.[i % spec2.size]) ?? 0);
        const bytes = store.get(k) ?? fresh();
        store.set(k, bytes);
        resets.set(k, () => bytes.set(fresh()));
        p.count = () => spec2.max;
        p.get = () => bytes;
        p.set = (b, start) => { if (spec2.allowed && !spec2.allowed.includes(b[0])) return true; bytes.set(b, (start - 1) * spec2.size); return true; };
        return p;
      }
      case 'cplArray': {
        const k = keyOf(o, spec2.pid);
        const arr = store.get(k) ?? { n: 0, bytes: new Uint8Array(spec2.size * spec2.max) };
        store.set(k, arr);
        resets.set(k, () => { arr.n = 0; arr.bytes.fill(0); });
        p.count = () => arr.n;
        p.get = () => arr.bytes;
        p.set = (b, start) => { arr.bytes.set(b, (start - 1) * spec2.size); arr.n = Math.max(arr.n, start - 1 + b.length / spec2.size); return true; };
        p.setLength = (n) => { if (n > spec2.max) return false; arr.n = n; arr.bytes.fill(0, n * spec2.size); return true; };
        return p;
      }
      case 'cplQuality': {
        const k61 = `${o.index}:61`;
        p.count = () => store.get(k61)?.n ?? 0;
        p.get = () => new Uint8Array(spec2.size * spec2.max);
        return p;
      }
      case 'cplFunction': p.count = () => 0; p.get = () => new Uint8Array(0); return p;
      case 'cplFunctionStored': {
        const k = keyOf(o, spec2.pid);
        const bytes = store.get(k) ?? Uint8Array.from(spec2.init ?? new Uint8Array(spec2.stored ?? 1));
        store.set(k, bytes);
        resets.set(k, () => bytes.set(spec2.init ?? new Uint8Array(bytes.length)));
        if (spec2.init) legacyStored.set(k, spec2.init[0]);
        p.count = () => 0; p.get = () => new Uint8Array(0);
        return p;
      }
      case 'cplIoList': p.count = () => getObjects().filter(Boolean).length; p.get = () => Uint8Array.from(getObjects().filter(Boolean).flatMap((x) => u16(x.type))); return p;
      default: return null;
    }
  }
  function addExtraProps(objects) {
    for (const x of opts.extraProps ?? []) {
      const o = (objects[x.object] ??= { index: x.object, type: x.type ?? 0, props: new Map() });
      const spec2 = { pid: x.pid, kind: 'cplBytes', pdt: x.pdt ?? 'GENERIC_01', size: x.size ?? 1, max: x.max ?? 1, read: 3, write: x.write === undefined ? 2 : x.write, init: x.init ?? null };
      const p = { spec: spec2, pid: spec2.pid, size: spec2.size, max: spec2.max, count: () => 1, get: () => new Uint8Array(spec2.size), set: null, control: null };
      o.props.set(x.pid, bindProp(o, spec2, p));
    }
  }

  const readBack = (addr, n, bytes) => {
    const back = [...bytes];
    const mm = dev.faults.verifyMismatch;
    if (mm && (mm === true || (addr < mm.to && addr + n > mm.from))) back[0] ^= 0xff;
    return back;
  };
  function area(which, addr, n) {
    if (which === 'slave') return spec.slave && addr >= 0x0100 && addr + n <= 0x0200 ? { get: () => slave.subarray(addr - 0x100, addr - 0x100 + n), set: (d) => slave.set(d, addr - 0x100) } : null;
    if (!spec.filterServices || (spec.style === 'new' && !sw.filterAccess.includes('filterTable'))) return null;
    if (sw.filterOpenRequired && !flags.sessions[partner()]) return null;
    return addr >= f.from && addr + n <= f.to ? { get: () => mem.subarray(addr, addr + n), set: (d) => mem.set(d, addr) } : null;
  }
  function serviceRead(which, a) {
    if (a.length !== 4) return null;
    const apci = which === 'filter' ? 0x3c2 : 0x3c9;
    const n = a[1];
    const addr = (a[2] << 8) | a[3];
    const ar = n >= 1 && n <= dev.maxApdu - 4 && can(sw.levels.memRead) ? area(which, addr, n) : null;
    return ar ? R(apci, [n, a[2], a[3], ...ar.get()]) : R(apci, [0, a[2], a[3]]);
  }
  function serviceWrite(which, a, verify) {
    if (a.length < 4) return null;
    const apci = which === 'filter' ? 0x3c2 : 0x3c9;
    const n = a[1];
    const addr = (a[2] << 8) | a[3];
    const data = a.subarray(4);
    if (n < 1 || data.length !== n || n > dev.maxApdu - 4) return null;
    const ar = can(sw.levels.memWrite) ? area(which, addr, n) : null;
    if (!ar) return verify ? R(apci, [0, a[2], a[3]]) : null;
    ar.set(data);
    if (which === 'filter' && addr <= TEST_MARKER && addr + n > TEST_MARKER) flags.armed = n === 1 && data[0] === 0xff && (mem[0x0119] & 1) === 0 && mem[0x0119] !== 0;
    return verify ? R(apci, [n, a[2], a[3], ...readBack(addr, n, ar.get())]) : {};
  }
  function filterOpen() {
    if (!spec.filterServices) return null;
    flags.opened++;
    flags.sessions[partner()] = true;
    if (sw.filterOpenLoads && profile.mask === 0x0912 && spec.routerLsm !== null) lsm.force(spec.routerLsm, LSM_STATE.LOADED);
    if (sw.legacyClear === 'zeros' && spec.style === 'legacy') mem.fill(0, f.from, f.to);
    return {};
  }
  function routerStatusService(apci, a, verify) {
    if (!spec.slave || !spec.filterServices) return null;
    if (apci === 0x3cd) return R(0x3ce, [router.value]);
    if (a.length < 2 || !ROUTER_STATUS.has(a[1]) || !can(sw.levels.memWrite)) return null;
    const v = a[1];
    router.value = !(v & 0xf0) ? (router.value & 0xf0) | v : !(v & 0x0f) ? (router.value & 0x0f) | v : v;
    if (v === 0x22 && sw.legacyClear === 'routerStatus') mem.fill(0, f.from, f.to);
    return verify ? R(0x3ce, [router.value]) : {};
  }

  function functionProperty(isCommand, a) {
    if (seg && a.length >= 3 && a[1] === seg.secondaryObject && a[2] === 69) return tempDaFunction(isCommand, a);
    if (rfSpec && a.length >= 3 && a[1] === rfSpec.object && a[2] === 63) return rfDiagProbeReply(isCommand, a[1], [...a.subarray(3)], 'rf');
    if (rfSpec && a.length >= 3 && a[1] === spec.routerObject && a[2] === 112) return sbcFunction(isCommand, a);
    if (rfSpec && a.length >= 3 && a[1] === spec.routerObject && (a[2] === 79 || a[2] === 114)) return multiFunction(isCommand, a);
    if (ipSbcSpec && a.length >= 3 && a[1] === spec.routerObject && a[2] === 120) return ipSbcFunction(isCommand, a);
    if (!spec.functionProp || a.length < 5) return null;
    const [, obj, pid] = a;
    const svc = a[4];
    const reply = (rc, tail = []) => R(0x2c9, [obj, pid, rc, svc, ...tail]);
    if (obj !== spec.routerObject || pid !== 56) return R(0x2c9, [obj, pid]);
    const t = tableRange();
    if (isCommand && !can(sw.levels.propWrite)) return reply(0xff);
    if (!t) return reply(svc === 1 ? 0 : 0xff);
    const bytes = () => mem.subarray(t.base, t.base + t.size);
    if (svc === 1 || svc === 2) {
      const v = svc === 1 ? 0x00 : 0xff;
      if (isCommand) { mem.fill(v, t.base, t.base + t.size); return reply(0); }
      return reply(bytes().every((b) => b === v) ? 0 : 0xff);
    }
    if (svc === 3 || svc === 4) {
      if (a.length < 9) return reply(0xff);
      const start = (a[5] << 8) | a[6];
      const end = (a[7] << 8) | a[8];
      const tail = [a[5], a[6], a[7], a[8]];
      if (start > end || (end >> 3) >= t.size || (f.type === 1 && end >= 0x7000)) return reply(0xff, tail);
      const bit = svc === 4;
      if (isCommand) { setGas(Array.from({ length: end - start + 1 }, (_, i) => start + i), bit); return reply(0, tail); }
      for (let ga = start; ga <= end; ga++) if (!!(mem[t.base + (ga >> 3)] & (1 << (ga & 7))) !== bit) return reply(0xff, tail);
      return reply(0, tail);
    }
    return reply(0xff);
  }

  function functionExt(isCommand, a) {
    if (!spec.functionProp || a.length < 6) return null;
    const head = [a[1], a[2], a[3], a[4], a[5]];
    const type = (a[1] << 8) | a[2];
    const inst = (a[3] << 4) | (a[4] >> 4);
    const pid = ((a[4] & 15) << 8) | a[5];
    const ext = (r) => { const std = r?.replies?.[0]?.bytes; return std ? R(0x1d6, std.length < 3 ? [...head, 0xfe] : [...head, ...std.slice(2)]) : r ?? null; };
    if (rfSpec && type === 19 && inst === 1 && pid === 63) return rfDiagProbeExtReply(isCommand, head, [...a.subarray(6)], 'rf');
    if (seg && type === 6 && inst === 2 && pid === 69) return ext(tempDaFunction(isCommand, Uint8Array.from([a[0], seg.secondaryObject, 69, ...a.subarray(6)])));
    if (rfSpec && type === 6 && inst === 2 && (pid === 112 || pid === 79 || pid === 114)) {
      const std = Uint8Array.from([a[0], spec.routerObject, pid, ...a.subarray(6)]);
      return ext(pid === 112 ? sbcFunction(isCommand, std) : multiFunction(isCommand, std));
    }
    if (ipSbcSpec && type === 6 && inst === 1 && pid === 120) return ext(ipSbcFunction(isCommand, Uint8Array.from([a[0], spec.routerObject, 120, ...a.subarray(6)])));
    if (spec.routerObject === null || type !== 6 || inst !== 1) return R(0x1d6, [...head, 0xfd]);
    if (pid !== 56) return R(0x1d6, [...head, 0xfd]);
    const body = [...a.subarray(6)];
    while (body.length < 2) body.push(0);
    const r = functionProperty(isCommand, Uint8Array.from([a[0], spec.routerObject, 56, ...body]));
    const std = r?.replies?.[0]?.bytes;
    if (!std) return r ?? null;
    return R(0x1d6, std.length < 3 ? [...head, 0xfe] : [...head, ...std.slice(2)]);
  }

  function serve(apci, a, verify) {
    if (apci >= 0x3c0 && apci <= 0x3cf && !spec.filterServices) return null;
    if (apci >= 0x3c8 && apci <= 0x3ca && !spec.slave) return null;
    switch (apci) {
      case 0x3c0: return filterOpen();
      case 0x3c1: return serviceRead('filter', a);
      case 0x3c3: return serviceWrite('filter', a, verify);
      case 0x3c8: return serviceRead('slave', a);
      case 0x3ca: return serviceWrite('slave', a, verify);
      case 0x3cd: case 0x3cf: return routerStatusService(apci, a, verify);
      case 0x2c7: return functionProperty(true, a);
      case 0x2c8: return functionProperty(false, a);
      default: return undefined;
    }
  }
  function broadcast(apci, a) {
    if (apci !== 0x3da || spec.routerObject === null) return undefined;
    if (a.length === 5 && a[1] === 0 && a[2] === 6 && a[3] === 1 && a[4] === 0) return R(0x3db, [0, 6, 1, 0, 0, 6]);
    if (seg && sw.couplerRouting && a.length === 7 && a[1] === 0 && a[2] === 6 && a[3] === 1 && a[4] === 1 && (a[6] & 0xfe) === 0) {
      return { replies: [{ apci: 0x3db, bytes: [0, 6, 1, 1, a[5], a[6], seg.primaryObject, seg.secondaryObject, st.couplerType, cpl.rxSide === 'sub' ? 2 : 1], ...(a[6] ? {} : { hops: 0 }) }] };
    }
    return null;
  }

  function init() {
    if (sw.routerLsmInitial === 'loaded' && spec.routerLsm !== null) lsm.force(spec.routerLsm, LSM_STATE.LOADED);
    if (sw.routerLsmInitial === 'loaded' && seg) lsm.force(seg.secondaryLsm, LSM_STATE.LOADED);
    if (sw.routerLsmInitial === 'loaded' && spec.primaryLsm !== null && spec.primaryLsm !== undefined) lsm.force(spec.primaryLsm, LSM_STATE.LOADED);
    ltInit();
    syncNow();
  }
  function ltInit() { if (spec.lte) lsm.force(spec.lte.lsm, LSM_STATE.LOADED); }
  function clearDaTable() { daBytes()?.fill(0); }
  function erase(code, { factoryReset, level }) {
    clearTemp();
    if ([2, 5, 6, 7].includes(code)) st.downloadCounter = (st.downloadCounter + 1) & 0xffff;
    if (code === 3) { setIa(sw.defaultIa); return; }
    if ((code === 2 || code === 7) && rfSpec) setSbc(0);
    if ((code === 2 || code === 7) && rfSpec) for (const pid of RF_MULTI_RESET_PIDS) resets.get(`${rfSpec.object}:${pid}`)?.();
    if ((code === 2 || code === 7) && spec.lte) for (const pid of [51, 52]) resets.get(`lte:${pid}`)?.();
    if (code === 2 && rfSpec) for (const pid of [79, 114]) resets.get(`${spec.routerObject}:${pid}`)?.();
    if (code === 2 && doaKey) resets.get(doaKey)?.();
    if (code === 5) { resetState({ keepType: true }); clearTable(); return; }
    if (code !== 2 && code !== 7) return;
    const restore = code === 7 && sw.afterReset07 === 'keep' ? [...new Set([spec.deviceLsm, spec.routerLsm, seg?.secondaryLsm, spec.primaryLsm])].filter((x) => x !== null && x !== undefined).map((id) => lsm.keep(id)) : [];
    const use = st.filterUse;
    factoryReset(code === 7, level);
    resetState({ keepType: code === 7 });
    clearDaTable();
    if (code === 7 && restore.length) { for (const r of restore) r(); st.filterUse = use; }
    else if (code === 7 && f.base === 'alloc') st.filterUse = 0;
    else init();
    ltInit();
    syncNow();
  }
  const appLoaded = () => mem[0x0100] === 0xff && mem[0x0108] === 0xfd;
  function testModeClear() {
    if (!flags.armed || !spec.filterServices || spec.style !== 'legacy' || !sw.testModeClear) return;
    if (sw.testModeClear === 'app' && !(appLoaded() && lcConfigAppPresent(profile.mask, mem))) return;
    flags.armed = false;
    clearTable(0);
    mem[TEST_MARKER] = 0x02;
  }
  function onRestart() { clock.cancel(flags.syncTimer); clearTemp(); if (rfSpec) setSbc(0); if (ipSbcSpec) setIpSbc(false); testModeClear(); syncNow(); }
  function factoryNew() {
    clock.cancel(flags.syncTimer);
    clearTemp();
    if (rfSpec) setSbc(0);
    if (ipSbcSpec) setIpSbc(false);
    resetState({ keepCounter: false });
    router.value = 0x33;
    slave.fill(0);
    for (const reset of resets.values()) reset();
    flags.sessions = { bus: false, local: false };
    init();
  }
  const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
  function exportState() {
    const props = {};
    for (const [k, v] of store) props[k] = v instanceof Uint8Array ? { bytes: Uint8Array.from(v) } : { n: v.n, bytes: Uint8Array.from(v.bytes) };
    return { state: { ...st }, router: router.value, slave: spec.slave ? Uint8Array.from(slave) : null, props };
  }
  function legacyLteKeys(props) {
    const out = {};
    for (const [k, v] of Object.entries(props)) { const m = /^\d+:(51|52)$/.exec(k); out[!store.has(k) && m && store.has(`lte:${m[1]}`) && !(`lte:${m[1]}` in props) ? `lte:${m[1]}` : k] = v; }
    return out;
  }
  function restoreState(d, { dryRun = false } = {}) {
    if (!isObj(d) || !isObj(d.state) || !Number.isInteger(d.router) || !isObj(d.props)) throw new TypeError('Koppler-Zustand: ungültige Werte');
    if (spec.lte) d = { ...d, props: legacyLteKeys(d.props) };
    const got = Object.keys(d.props).sort();
    if (got.some((k) => !store.has(k) && !/:(72|73|74)$/.test(k))) throw new RangeError(`Koppler-Zustand: Eigenschaften ${got.join(',')} statt ${[...store.keys()].sort().join(',')}`);
    if (spec.slave && !(d.slave instanceof Uint8Array && d.slave.length === slave.length)) throw new RangeError('Koppler-Zustand: Slave-Speicher passt nicht');
    for (const k of Object.keys(st)) if (!Number.isInteger(d.state[k]) && k !== 'mediumStatusSub') throw new TypeError(`Koppler-Zustand: ${k} fehlt`);
    const entryOf = (k) => { const e = d.props[k]; return legacyStored.has(k) && e?.bytes instanceof Uint8Array && e.bytes.length === 3 ? { bytes: Uint8Array.of(e.bytes[2] || legacyStored.get(k)) } : e; };
    for (const [k, v] of store) {
      const e = entryOf(k);
      if (e === undefined) continue;
      const bytes = v instanceof Uint8Array ? v : v.bytes;
      if (!(e?.bytes instanceof Uint8Array) || e.bytes.length !== bytes.length || (!(v instanceof Uint8Array) && !Number.isInteger(e.n))) throw new RangeError(`Koppler-Zustand: Eigenschaft ${k} passt nicht`);
    }
    if (dryRun) return;
    for (const k of Object.keys(st)) if (Number.isInteger(d.state[k])) st[k] = d.state[k];
    if (!Number.isInteger(d.state.mediumStatusSub)) st.mediumStatusSub = 0;
    router.value = d.router;
    if (spec.slave) slave.set(d.slave);
    for (const [k, v] of store) {
      const e = entryOf(k);
      if (e === undefined) continue;
      if (v instanceof Uint8Array) v.set(e.bytes); else { v.bytes.set(e.bytes); v.n = e.n; }
    }
  }
  function onDisconnect({ local = false } = {}) { flags.sessions[local ? 'local' : 'bus'] = false; }
  function onMemoryWrite(addr, n) { if (spec.syncProps && addr < 0x0200 && addr + n > 0x0100) scheduleSync(); }
  function readByte(addr) { return spec.lcFromMemory && addr === 0x0119 && mem[0x0119] === 0 ? ((getIa() & 0xff) === 0 ? 0x0b : 0x0d) : undefined; }
  function guardEvent(id, bytes, run) {
    if (sw.strictCoupler2 && id === spec.deviceLsm && bytes[0] === 2 && lsm.state(id) === LSM_STATE.LOADING && idOf(id).every((b) => b === 0)) return lsm.force(id, LSM_STATE.ERROR);
    return run();
  }

  const helpers = {
    table: () => { const t = tableRange(); return t ? Uint8Array.from(mem.subarray(t.base, t.base + t.size)) : new Uint8Array(0); },
    hasGa: (ga) => tableBit(ga),
    gas: () => { const t = tableRange(); const out = []; if (t) for (let i = 0; i < t.size * 8; i++) if (mem[t.base + (i >> 3)] & (1 << (i & 7))) out.push(i); return out; },
    setGas, clearTable,
    loadTable(bytes) { const t = tableRange(); if (!t) throw new Error('Filtertabelle nicht belegt'); mem.set(Uint8Array.from(bytes).subarray(0, t.size), t.base); },
    state: () => ({ ...st, ...(memoryOnly ? { routeCount: mem[0x010e] } : {}), routerStatus: router.value }),
    additionalAddresses: () => { const e = [...store].find(([k, v]) => k.endsWith(':53') && 'n' in v)?.[1]; return e ? Array.from({ length: e.n }, (_, i) => (e.bytes[2 * i] << 8) | e.bytes[2 * i + 1]) : []; },
    stored: (pid) => { const e = [...store].find(([k, v]) => k.endsWith(`:${pid}`) && v instanceof Uint8Array)?.[1]; return e ? Uint8Array.from(e) : undefined; },
    friendlyName: () => {
      const e = [...store].find(([k, v]) => k.endsWith(':76') && v instanceof Uint8Array)?.[1];
      if (!e) return null;
      const end = e.indexOf(0);
      const text = String.fromCharCode(...e.subarray(0, end < 0 ? e.length : end)).trim();
      return text || null;
    },
    config, tableRange,
    effective: () => (spec.deviceLsm === null || lsm.state(spec.deviceLsm) === LSM_STATE.LOADED) && routerState() === LSM_STATE.LOADED && !(f.base === 'alloc' && !st.filterUse),
    slave: () => Uint8Array.from(slave),
    get opens() { return flags.opened; },
    mode: couplerMode,
    daFilter: () => { const b = daBytes(); const out = []; if (b) for (let d = 0; d < 256; d++) if (b[d >> 3] & (1 << (d & 7))) out.push(d); return out; },
    setDaFilter(das, on = true) { const b = daBytes(); if (!b) throw new Error('Kein Segmentkoppler: PID 68 fehlt'); for (const d of das) { if (on) b[(d & 0xff) >> 3] |= 1 << (d & 7); else b[(d & 0xff) >> 3] &= ~(1 << (d & 7)); } },
    tempDa: () => (temp.da ? (getIa() & 0xff00) | temp.da : null),
  };

  const cpl = {
    spec, bindProp, addExtraProps, appLoaded, serve, functionExt, broadcast, erase, init, onRestart, factoryNew, exportState, restoreState, onDisconnect, onMemoryWrite, readByte, guardEvent, helpers, config, tableOk, syncNow, ownHops, rf,
    rxSide: 'main',
    media,
    ipSbc: () => ipSbcSpec && ipSbc.on,
    setIpSbc: (on) => { if (ipSbcSpec) setIpSbc(!!on); },
    routeInfo: () => ({ ia: getIa(), mode: couplerMode(), enabled: sw.couplerRouting, cfg: config(), tableOk, daFilter, tempFilter, proxy: dev.secureProxy ?? null, routesExtended: spec.routesExtended || dev.maxApduGiven, status: router.value, maxRouting: routingApdu(),
      sbc: sbc.mode, hopCount: st.hopCount, maxRoutingTo: { main: apduOf('main'), sub: apduOf('sub') } }),
    snapshot: () => ({ style: spec.style, mode: couplerMode(), filterType: f.type, filterOpens: flags.opened, ...helpers.state(), config: config(), ...(seg ? { daFilter: helpers.daFilter(), tempDa: helpers.tempDa() } : {}),
      ...(rfSpec ? { sbc: sbc.mode } : {}), ...(ipSbcSpec ? { ipSbc: ipSbc.on } : {}) }),
  };
  return cpl;
}

import { createDeviceSession, ProgModeError } from './prog-mode.js';
import { NO_PROPERTIES } from './line-scan.js';
import { ALL_COUPLER_MASKS } from './line-scan-masks.js';
import { apduOfBytes, normalizeApdu, couplersOnPath, effectiveApdu, apduRecord, etsInterfaceApdu, ETS_MAX_COMMUNICATION_APDU, wayCap, APDU_STD, APDU_MAX } from './apdu.js';
import { iaText } from './knxip.js';

const PID_OBJECT_TYPE = 1;
const PID_MAX_APDU_LENGTH = 56;
const PID_ROUTER_MAX_APDU_LENGTH = 58;
const OBJECT_TYPE_ROUTER = 6;
const ROUTER_INSTANCE = 1;
const MAX_OBJECTS = 16;
const MAX_ROUTER_OBJECTS = 2;
const NO_EXTENDED = new Set([0x0900, 0x0910, 0x0911]);
export const COUPLER_MASKS = ALL_COUPLER_MASKS;
const abortError = () => Object.assign(new Error('Abgebrochen'), { name: 'AbortError' });

export function routerApduOfBytes(b) {
  if (!b || b.length < 1) return null;
  const v = b.length === 1 ? b[0] : (b[0] << 8) | b[1];
  return Math.min(APDU_MAX, Math.max(APDU_STD, v));
}

export async function readDeviceApdu(session, mask) {
  if (!Number.isInteger(mask) || NO_PROPERTIES.has(mask)) return null;
  try {
    return apduOfBytes(await session.readProp(PID_MAX_APDU_LENGTH, 0));
  } catch (e) {
    if (e instanceof ProgModeError && e.code === 'noReply') return null;
    throw e;
  }
}

export async function readCouplerApdu({ link, ia, timing = {}, signal = null }) {
  const result = (mask, apdu, reason) => ({ ia, address: iaText(ia), mask, apdu, reason });
  const session = createDeviceSession({ link, ia, timing, repeats: 1 });
  const check = () => { if (signal?.aborted) throw abortError(); };
  let mask = null;
  try {
    check();
    await session.open();
    mask = await session.deviceDescriptor();
    if (NO_EXTENDED.has(mask)) return result(mask, null, 'noExtended');
    const isCoupler = COUPLER_MASKS.has(mask);
    if (!Number.isInteger(mask) || NO_PROPERTIES.has(mask)) return result(mask, null, isCoupler ? 'ok' : 'notCoupler');
    const values = [];
    let routers = 0;
    for (let object = 1; object < MAX_OBJECTS && values.length < MAX_ROUTER_OBJECTS; object++) {
      check();
      const type = await session.readProp(PID_OBJECT_TYPE, object);
      if (!type || type.length < 2) break;
      if (((type[0] << 8) | type[1]) === OBJECT_TYPE_ROUTER) routers++;
      if (((type[0] << 8) | type[1]) === OBJECT_TYPE_ROUTER) values.push(apduOfBytes(await session.readProp(PID_ROUTER_MAX_APDU_LENGTH, object)));
    }
    check();
    if (session.hasConflict()) return result(mask, null, 'conflict');
    if (!isCoupler && !routers) return result(mask, null, 'notCoupler');
    let device = null;
    if (!values.length || values.some((v) => v === null)) device = apduOfBytes(await session.readProp(PID_MAX_APDU_LENGTH, 0));
    const each = values.length ? values.map((v) => v ?? device) : [device];
    const apdu = each.every((v) => v !== null) ? Math.min(...each) : null;
    return session.hasConflict() ? result(mask, null, 'conflict') : result(mask, apdu, 'ok');
  } catch (e) {
    if (e instanceof ProgModeError && (e.code === 'noReply' || e.code === 'closed')) return result(mask, null, e.code);
    throw e;
  } finally {
    await session.close().catch(() => {});
  }
}

export async function readRouterApdu({ link, ia, timing = {}, signal = null }) {
  const result = (mask, apdu, reason, device = null) => ({ ia, address: iaText(ia), mask, apdu, device, reason, connected: Number.isInteger(mask) });
  const session = createDeviceSession({ link, ia, timing, repeats: 1 });
  const check = () => { if (signal?.aborted) throw abortError(); };
  let mask = null;
  try {
    check();
    await session.open();
    mask = await session.deviceDescriptor();
    if (NO_EXTENDED.has(mask)) return result(mask, null, 'noExtended');
    const isCoupler = COUPLER_MASKS.has(mask);
    if (!isCoupler) return result(mask, null, 'notCoupler');
    if (NO_PROPERTIES.has(mask)) return result(mask, null, 'ok');
    check();
    let device = null;
    try {
      device = apduOfBytes(await session.readProp(PID_MAX_APDU_LENGTH, 0));
    } catch (e) {
      if (!(e instanceof ProgModeError && e.code === 'noReply') || session.isClosed()) throw e;
    }
    check();
    const r = await session.readPropExt(OBJECT_TYPE_ROUTER, ROUTER_INSTANCE, PID_ROUTER_MAX_APDU_LENGTH);
    if (session.hasConflict()) return result(mask, null, 'conflict', device);
    const apdu = r ? routerApduOfBytes(r.data) : device;
    return { ...result(mask, apdu, apdu === null ? 'noProperty' : 'ok', device), ...(!r && apdu !== null && { fromDevice: true }) };
  } catch (e) {
    if (e instanceof ProgModeError && (e.code === 'noReply' || e.code === 'closed')) return result(mask, null, e.code);
    throw e;
  } finally {
    await session.close().catch(() => {});
  }
}

export async function learnCouplerApdu({ link, ia, mask, cache = null, timing = {}, signal = null }) {
  if (!cache || !Number.isInteger(ia) || !COUPLER_MASKS.has(mask) || NO_EXTENDED.has(mask)) return null;
  const key = `coupler:${ia}`;
  if (cache.get(key) !== undefined) return null;
  const r = await readCouplerApdu({ link, ia, timing, signal });
  if (r.reason === 'ok') cache.set(key, r);
  return r;
}

export async function discoverPath({ link, ia, cache = null, timing = {}, signal = null, ets = null, sourceKnown = null, segmentCouplers = null, projectCouplers = null }) {
  let iface = normalizeApdu(link.maxApdu);
  const routers = Array.isArray(link.routers) ? link.routers.filter(Number.isInteger) : [];
  let noSegment = false;
  const list = couplersOnPath(link.ia, ia, { skip: Number.isInteger(link.interfaceIa) ? link.interfaceIa : null, routers, segmentCouplers });
  let interfaceVia = iface === null ? null : link.routing === true || link.maxApduVia === 'ip' ? 'ip' : ['mgmt', 'feature', 'usb'].includes(link.maxApduVia) ? link.maxApduVia : 'dib';
  if (iface === null && (link.routing === true || link.confirms === false)) { iface = APDU_MAX; interfaceVia = 'ip'; }
  const interfaceAddress = Number.isInteger(link.interfaceIa) ? iaText(link.interfaceIa) : null;
  if (list === null) return { interface: iface, interfaceVia, interfaceAddress, couplers: [], pathKnown: false };
  if (typeof projectCouplers === 'function') for (let k = list.length - 1; k >= 0; k--) if ((list[k] & 0xff) === 0 && list[k] !== link.interfaceIa && projectCouplers(list[k]) === false) list.splice(k, 1);
  if (sourceKnown === false && Number.isInteger(link.ia)) {
    const a = link.ia >> 12; const l = (link.ia >> 8) & 15; const A = ia >> 12;
    const sourceSide = new Set([...(l !== 0 ? [(a << 12) | (l << 8)] : []), ...(a !== A ? [a << 12] : [])]);
    for (let k = list.length - 1; k >= 0; k--) if (sourceSide.has(list[k])) list.splice(k, 1);
    noSegment = true;
  }
  const couplers = [];
  for (const cia of list) {
    const key = `coupler:${cia}`;
    let r = cache?.get(key);
    const projectRecord = (v) => ({ ia: cia, address: iaText(cia), mask: null, apdu: v, device: null, reason: 'ok', source: 'project' });
    if (r === undefined && ets) {
      const v = normalizeApdu(ets.stored?.(cia));
      if (v !== null) { r = projectRecord(v); cache?.set(key, r); }
    }
    if (r === undefined) {
      r = await (ets ? readRouterApdu : readCouplerApdu)({ link, ia: cia, timing, signal });
      if (ets && r.reason === 'ok' && r.fromDevice !== true && normalizeApdu(r.apdu) !== null) { try { ets.remember?.(cia, r.apdu); } catch { } }
      if (ets && r.reason !== 'noExtended' && !(r.reason === 'ok' && r.fromDevice !== true && normalizeApdu(r.apdu) !== null)) {
        const old = normalizeApdu(ets.last?.(cia));
        if (old !== null) r = projectRecord(old);
      }
      cache?.set(key, r);
    }
    if (r.apdu === null && ets && r.reason !== 'noExtended') {
      if (r.connected === false) r = { ...r, ignored: true };
      else if (r.reason === 'notCoupler') r = { ...r, ignored: true, ignoredReason: 'notCoupler' };
    }
    couplers.push(r);
  }
  return { interface: iface, interfaceVia, interfaceAddress, couplers, pathKnown: true, ...(noSegment && { pathVia: 'noSegment' }) };
}

function wayLimiterOf(path, maxWay = ETS_MAX_COMMUNICATION_APDU) {
  const parts = [];
  const iface = normalizeApdu(path.interface);
  if (iface !== null) parts.push({ value: iface, kind: 'interface' });
  if (path.pathKnown) {
    for (const c of path.couplers) {
      const v = normalizeApdu(c.apdu) ?? (c.reason === 'noExtended' ? APDU_STD : null);
      if (v !== null) parts.push({ value: v, kind: 'coupler', address: c.address, c });
    }
  }
  if (!parts.length) return null;
  const min = Math.min(...parts.map((p) => p.value));
  return parts.find((p) => p.value === min && min < maxWay) ?? null;
}

function waySourceOf(path, lim) {
  if (!lim) return 'standard';
  if (lim.kind === 'interface') return 'reported';
  return normalizeApdu(lim.c.apdu) === null ? 'standard' : 'reported';
}

export const NO_ETS = Object.freeze({ stored: () => null, remember: () => {}, last: () => null });
export function discoverWayPath({ link, ia, cache = null, timing = {}, signal = null, ets = null, sourceKnown = null, segmentCouplers = null, projectCouplers = null }) {
  return discoverPath({ link, ia, cache, timing, signal, ets: ets ?? NO_ETS, sourceKnown, segmentCouplers, projectCouplers });
}

export function createApduWay({ link, cache = null, timing = {}, signal = null, now = () => Date.now(), maxWay = ETS_MAX_COMMUNICATION_APDU, ets = null, sourceKnown = null, segmentCouplers = null, projectCouplers = null }) {
  return async (dev) => {
    const cap = wayCap(typeof maxWay === 'function' ? maxWay() : maxWay);
    const path = await discoverWayPath({ link, ia: dev.ia, cache, timing, signal, ets, sourceKnown, segmentCouplers, projectCouplers });
    let device = dev.apduDevice;
    let deviceVia = null;
    if (normalizeApdu(device) === null && !dev.apduFixed && COUPLER_MASKS.has(dev.mask) && Number.isInteger(dev.ia)) {
      const key = `coupler:${dev.ia}`;
      let r = cache?.get(key);
      if (r === undefined) { r = await readRouterApdu({ link, ia: dev.ia, timing, signal }); cache?.set(key, r); }
      const v = r.source === 'project' || r.fromDevice === true ? null : r.reason === 'ok' ? normalizeApdu(r.apdu) : r.reason === 'noExtended' ? APDU_STD : null;
      if (v !== null) { device = v; deviceVia = 'coupler'; }
    }
    const eff = effectiveApdu({ interface: etsInterfaceApdu(path.interface, link.routing === true), device, couplers: path.couplers.filter((c) => c.ignored !== true), pathKnown: path.pathKnown, deviceFixed: !!dev.apduFixed, maxWay: cap });
    const couplers = path.couplers.map((c) => ({ address: c.address, apdu: c.apdu, reason: c.reason, ...(c.ignored === true && { ignored: true }), ...(c.source && { source: c.source }) }));
    const info = { device: eff.device, ...(deviceVia && { deviceVia }), interface: eff.interface, interfaceVia: path.interfaceVia, interfaceAddress: path.interfaceAddress, cap, way: eff.way, wayKnown: eff.wayKnown, limit: eff.limit, limiter: eff.limiter,
      probe: false, used: null, couplers };
    const rec = apduRecord(info, new Date(now()).toISOString());
    if (!rec) return null;
    const lim = wayLimiterOf(path, cap);
    return { ...rec, ...(deviceVia && { deviceVia }), wayLimiter: lim ? { kind: lim.kind, ...(lim.address && { address: lim.address }) } : null, waySource: waySourceOf(path, lim), pathKnown: path.pathKnown, deviceFixed: !!dev.apduFixed };
  };
}

export function projectCouplersOf(deviceAt, project, link) {
  if (typeof deviceAt !== 'function' || !project || link?.routing === true) return null;
  let probe;
  try { probe = deviceAt(project, '0.0.0'); } catch { return null; }
  if (typeof probe !== 'boolean') return null;
  const memo = new Map();
  return (ia) => {
    if (!memo.has(ia)) { let r; try { r = deviceAt(project, iaText(ia)); } catch { r = null; } memo.set(ia, r !== false); }
    return memo.get(ia);
  };
}

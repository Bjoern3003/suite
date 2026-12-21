import { createSecurityObject, SECURITY_PROPS, SECURITY_OBJECT_TYPE } from './secure/security-object.mjs';
import { createSecureAl } from './secure/al.mjs';
import { isSecureTpdu, parseScf } from '../bridge/server-secure.mjs';
import { sendGroupValue, acceptGroupValue } from './secure/group.mjs';
import { createIpSecureConfig, PID_IP_SECURE } from './ip-secure-config.mjs';
import { createSecurityProxy } from './security-proxy.mjs';
import { readTables } from './tables.mjs';
import { LSM_STATE } from './lsm.mjs';

export const SECURE_DEFAULTS = Object.freeze({ individualAddresses: 32, groupKeys: 64, p2pKeys: 0, groupObjects: 255, users: 5, tunnelingUsers: 4, proxyGroupKeys: 0 });
const PDT_NAME = { 0x04: 'UNSIGNED_INT', 0x12: 'GENERIC_02', 0x20: 'GENERIC_16', 0x36: 'SCALING', 0x3e: 'FUNCTION' };
const IP_SECURE_PIDS = Object.values(PID_IP_SECURE);
const E_ACCESS_DENIED = 0xfc;
const GO_DIAGNOSTICS_PID = 66;
const R = (apci, bytes) => ({ replies: [{ apci, bytes }] });

export function createSecureCore({ spec: raw, dev, serial, fdsk = null, getIa, touch, clock, profile, lsm, ipo = null }) {
  const spec = { ...SECURE_DEFAULTS, ...raw };
  let lsmState = LSM_STATE.UNLOADED;
  const sec = createSecurityObject({
    serial, fdsk, maxP2p: spec.p2pKeys, maxGroup: spec.groupKeys, maxIa: spec.individualAddresses, maxZone: 0, maxGo: spec.groupObjects, isLoaded: () => lsmState === LSM_STATE.LOADED,
  });
  const startMode = () => { if (spec.securityMode === 'on') sec.functionCommand(51, [0, 0, 1]); };
  startMode();
  sec.onChange(touch);

  const tables = () => { try { return readTables(dev); } catch { return null; } };
  const gaOfIndex = (i) => tables()?.addressTable?.entries.find((e) => e.tsap === i)?.ga ?? null;
  function gaInfo(ga) {
    const t = tables();
    const e = t?.addressTable?.present ? t.addressTable.entries.find((x) => x.ga === ga) : null;
    if (!e) return null;
    return { gaIndex: e.tsap, kos: (t.associations ?? []).filter((a) => a.ga === ga && !a.unused).map((a) => a.asap) };
  }
  const sal = createSecureAl({ object: sec, ia: getIa, gaIndexOf: (ga) => gaInfo(ga)?.gaIndex ?? 0, now: () => clock.now(), syncHoldMs: dev.T?.syncHoldMs });

  const isRouter = !!profile.coupler;
  const families = [0x03, ...(profile.ipServices?.tunnelling || isRouter ? [0x04] : []), ...(ipo ? [0x05] : [])];
  const ipSecure = ipo ? createIpSecureConfig({ fdsk: () => sec.fdsk(), maxUsers: spec.users, maxTunnelUsers: spec.tunnelingUsers, families, onChange: touch }) : null;
  let objectsRef = [];
  const routerObjects = () => objectsRef.filter((o) => o?.type === 6).map((o) => o.index);
  const primaryLoaded = () => { const i = routerObjects()[0]; const id = lsm.has(i) ? i : profile.coupler?.routerLsm; return id === null || id === undefined || lsm.state(id) === LSM_STATE.LOADED; };
  const sideOpen = (occ) => { const m = dev.couplerCore?.media; return (occ === 0 ? m?.main : m?.sub) === 'RF' || (occ === 0 && typeof dev.routingDomain === 'function' && dev.switches?.primary !== 'tp'); };
  const proxy = isRouter && spec.proxyGroupKeys > 0 ? createSecurityProxy({ sec, getIa, routerObjects, primaryLoaded, maxEntries: spec.proxyGroupKeys, touch, now: () => clock.now(), sideOpen }) : null;

  function lsmEvent(b) {
    const ev = b[0];
    if (ev === 1) lsmState = LSM_STATE.LOADING;
    else if (ev === 2 && lsmState === LSM_STATE.LOADING) lsmState = LSM_STATE.LOADED;
    else if (ev === 4) lsmState = LSM_STATE.UNLOADED;
    else if (ev === 3) lsmState = LSM_STATE.ERROR;
    touch();
    return lsmState;
  }
  function secProp(d) {
    const desc = sec.describe(d.pid);
    const p = { spec: { pid: d.pid, kind: 'secure', pdt: d.pdt, read: 3, write: desc.writable || d.viaLsm ? 2 : null }, pid: d.pid, size: d.size, max: desc.max || 1, count: () => 1, get: () => new Uint8Array(d.size), set: null, control: null };
    if (d.viaLsm) { p.get = () => Uint8Array.of(lsmState); p.control = lsmEvent; return p; }
    if (d.fn) { p.count = () => 0; p.get = () => new Uint8Array(0); p.fn = true; return p; }
    if (d.pid === 56) { p.get = () => new Uint8Array(16); } else {
      p.count = () => { const r = sec.read(d.pid, 0, 1); return r.data ? (r.data[0] << 8) | r.data[1] : 0; };
      p.get = () => { const n = p.count(); return n ? sec.read(d.pid, 1, n).data : new Uint8Array(0); };
    }
    if (desc.writable) p.set = (b, start, count) => !!sec.write(d.pid, start, count ?? b.length / d.size, b).ok;
    if (d.array) p.setLength = (n) => !!sec.write(d.pid, 0, 1, [n >> 8, n & 0xff]).ok;
    return p;
  }
  function ipProp(pid) {
    const d = ipSecure.describe(pid);
    const opt = { secured: true };
    const count = () => { const r = ipSecure.read(pid, 0, 1, opt); return r.ok ? (r.data[0] << 8) | r.data[1] : 0; };
    const p = { spec: { pid, kind: 'ipSecure', pdt: PDT_NAME[d.pdt], read: 3, write: d.func ? null : 2 }, pid, size: d.size, max: d.max, count, control: null };
    p.get = () => { const n = count(); return Uint8Array.from(n ? ipSecure.read(pid, 1, n, opt).data : []); };
    p.set = d.func ? null : (b, start, n) => ipSecure.write(pid, start, n ?? b.length / d.size, b, opt).ok;
    if (pid === 93 || pid === 97) p.setLength = (n) => ipSecure.write(pid, 0, 1, [n >> 8, n & 0xff], opt).ok;
    if (d.func) p.fn = true;
    return p;
  }
  let objectIndex = null;
  function addObjects(objects) {
    objectsRef = objects;
    objectIndex = objects.length;
    objects[objectIndex] = { index: objectIndex, type: SECURITY_OBJECT_TYPE, props: new Map(SECURITY_PROPS.map((d) => [d.pid, secProp(d)])) };
    if (ipSecure) { const o = objects.find((x) => x?.type === 11); if (o) for (const pid of IP_SECURE_PIDS) o.props.set(pid, ipProp(pid)); }
    proxy?.addProps(objects);
    const goTable = objects.find((x) => x?.type === 9);
    if (goTable && !goTable.props.has(GO_DIAGNOSTICS_PID)) {
      goTable.props.set(GO_DIAGNOSTICS_PID, { spec: { pid: GO_DIAGNOSTICS_PID, kind: 'goDiagnostics', pdt: 'FUNCTION', read: 3, write: 3 }, pid: GO_DIAGNOSTICS_PID, size: 1, max: 1, count: () => 0, get: () => new Uint8Array(0), set: null, control: null, fn: true });
    }
  }

  const goValues = new Map();
  const valueOctets = (d) => (d.length === 1 ? [d[0] & 0x3f] : d.slice(1));
  function goStatusValue(data, ctx) {
    if (data.length < 2 || data[0] !== 0) return [0xff];
    const svc = data[1];
    if (svc !== 0x01) return [0xf2, svc];
    if (denies(ctx)) { ctx.denied = true; return [E_ACCESS_DENIED, svc]; }
    if (data.length < 4) return [0xff, svc];
    const ko = (data[2] << 8) | data[3];
    if (!(tables()?.associations ?? []).some((a) => a.asap === ko && !a.unused)) return [0xa1, svc];
    return [0x21, svc, data[2], data[3], 0x00, ...(goValues.get(ko) ?? [0])];
  }
  function goDiagnostics(command, data, ctx) {
    if (!command) return goStatusValue(data, ctx);
    if (data.length < 2 || data[0] !== 0) return [0xff];
    const svc = data[1];
    if (svc !== 0x01 && svc !== 0x03) return [0xf2, svc];
    if (denies(ctx)) { ctx.denied = true; return [E_ACCESS_DENIED, svc]; }
    const read = svc === 0x03;
    if (data.length < (read ? 5 : 6)) return [0xf8, svc];
    const flags = data[2];
    const ga = (data[3] << 8) | data[4];
    const value = data.subarray(5);
    if ((flags & 0x7c) !== 0 || (flags & 0x03) === 0x02) return [0xf8, svc];
    if (read && (flags & 0x80)) return [0xf8, svc];
    const info = gaInfo(ga);
    if (!info) return [0xf8, svc];
    const need = info.kos.reduce((m, ko) => m | sec.goFlags(ko).raw, 0);
    if (((need & 1) && ctx.client === 'plain') || ((need & 2) && !ctx.conf)) { ctx.denied = true; return [E_ACCESS_DENIED, svc]; }
    const small = !read && !(flags & 0x80) && value.length === 1 && value[0] < 0x40;
    let tpdu = Uint8Array.from(read ? [0x00, 0x00] : [0x00, ...(small ? [0x80 | value[0]] : [0x80, ...value])]);
    if (flags & 0x01) {
      const r = sal.send({ src: getIa(), dst: ga, group: true, mode: 'group', tpdu, conf: !!(flags & 0x02) });
      if (r.error) return [0xf8, svc];
      tpdu = r.tpdu;
    }
    if (!dev.transport?.sendGroupTpdu(ga, tpdu)) return [0xff, svc];
    if (!read) for (const ko of info.kos) if ((sec.goFlags(ko).raw & 3) === (flags & 3)) goValues.set(ko, small ? [value[0]] : [...value]);
    return [0x00, svc];
  }

  const strong = (ctx) => ctx.client !== 'plain' && ctx.conf;
  const denies = (ctx) => sec.securityMode && !strong(ctx);
  function propAccess(objIndex, objType, pid, write, ctx) {
    if (objIndex === objectIndex) {
      if (pid === 56 && !write) return false;
      return sec.allowed(pid, { write, client: ctx.client, conf: ctx.conf });
    }
    if (ipSecure && objType === 11 && IP_SECURE_PIDS.includes(pid)) {
      const secured = ctx.client === 'tool' && ctx.conf;
      return write ? secured : pid === 95 || pid === 96 ? secured || !sec.securityMode : secured;
    }
    const p = proxy?.access(objIndex, pid, write, ctx.client, ctx.conf);
    if (p !== null && p !== undefined) return p;
    if (!write && ((objType === 0 && pid === 56) || (objType === 6 && pid === 58))) return true;
    return denies(ctx) ? false : null;
  }

  function functionService(apci, a, ctx, objects) {
    const ext = apci === 0x1d4 || apci === 0x1d5;
    const command = apci === 0x2c7 || apci === 0x1d4;
    if (!ext && apci !== 0x2c7 && apci !== 0x2c8) return null;
    if (a.length < (ext ? 6 : 3)) return null;
    let o; let pid; let head; let data;
    if (ext) {
      const type = (a[1] << 8) | a[2];
      const inst = (a[3] << 4) | (a[4] >> 4);
      let n = 0;
      o = inst < 1 ? null : objects.filter(Boolean).find((x) => x.type === type && ++n === inst) ?? null;
      pid = ((a[4] & 15) << 8) | a[5];
      head = [a[1], a[2], a[3], a[4], a[5]];
      data = a.subarray(6);
    } else { o = objects[a[1]] ?? null; pid = a[2]; head = [a[1], a[2]]; data = a.subarray(3); }
    const out = (bytes) => R(ext ? 0x1d6 : 0x2c9, [...head, ...bytes]);
    if (o && o.index === objectIndex && (pid === 51 || pid === 55)) {
      if (!sec.allowed(pid, { write: command, client: ctx.client, conf: ctx.conf })) { ctx.denied = true; return out([E_ACCESS_DENIED]); }
      return out(command ? sec.functionCommand(pid, data) : sec.functionState(pid, data));
    }
    if (o && proxy && pid === 83 && o.index === routerObjects()[0]) {
      if (!proxy.access(o.index, 83, command, ctx.client, ctx.conf)) { ctx.denied = true; return out([E_ACCESS_DENIED]); }
      return out(proxy.whiteFunction(command, data));
    }
    if (o && proxy && pid === 84 && routerObjects().includes(o.index)) {
      if (!proxy.access(o.index, 84, command, ctx.client, ctx.conf)) { ctx.denied = true; return out([E_ACCESS_DENIED]); }
      return out(proxy.bcTempFunction(routerObjects().indexOf(o.index), command, data));
    }
    if (o && o.type === 9 && pid === GO_DIAGNOSTICS_PID) return out(goDiagnostics(command, data, ctx));
    if (o && ipSecure && o.type === 11 && pid === 94) {
      const secured = ctx.client === 'tool' && ctx.conf;
      const r = command ? ipSecure.functionCommand(94, data, { secured }) : ipSecure.functionState(94, data, { secured });
      if (!r) { ctx.denied = true; return out([E_ACCESS_DENIED]); }
      return out([...r]);
    }
    return null;
  }

  function unwrap({ src, dst, mode, tpdu, eff = 0, local = false }) {
    if (profile.rfMedium && mode === 'systemBroadcast' && isSecureTpdu(tpdu) && tpdu.length > 2 && !parseScf(tpdu[2]).sbc) return { kind: 'drop', reason: 'sbc' };
    const r = sal.receive({ src, dst, group: mode === 'broadcast' || mode === 'systemBroadcast', mode, tpdu, eff, local });
    if (r.kind === 'plain') return { kind: 'plain' };
    if (r.kind === 'data') return { kind: 'data', tpdu: r.tpdu, client: r.key === 'p2p' ? 'role' : 'tool', conf: r.conf, how: { tool: r.tool, conf: r.conf, sbc: r.sbc } };
    if (r.kind === 'syncReq') return { kind: 'sync', reply: r.reply };
    return { kind: 'drop', reason: r.reason };
  }
  function seal({ src = getIa(), dst, mode, tpdu, how }) {
    const r = sal.send({ src, dst, mode, group: mode === 'broadcast' || mode === 'systemBroadcast', tpdu, tool: how.tool, conf: how.conf, sbc: how.sbc });
    return r.error ? null : r.tpdu;
  }

  const received = [];
  function receiveGroup({ src, dst, tpdu, eff = 0 }) {
    const info = gaInfo(dst);
    if (!info || !info.kos.length) return false;
    const r = sal.receive({ src, dst, group: true, mode: 'group', tpdu, eff });
    if (r.kind !== 'plain' && r.kind !== 'data') return true;
    const plain = r.tpdu;
    for (const ko of info.kos) {
      if (!acceptGroupValue({ object: sec, goIndex: ko, result: r, src })) continue;
      const apci = ((plain[0] & 3) << 8) | (plain[1] ?? 0);
      received.unshift({ ga: dst, ko, src, apci, data: Array.from(plain.subarray(1)), secured: r.kind === 'data', conf: !!r.conf, time: clock.now() });
      if ((apci & 0x3c0) === 0x040 || (apci & 0x3c0) === 0x080) goValues.set(ko, valueOctets(Array.from(plain.subarray(1))));
      received.length = Math.min(received.length, 64);
    }
    return true;
  }
  function sealGroup(ga, tpdu) {
    const ko = gaInfo(ga)?.kos[0];
    if (!ko) return { tpdu, secured: false };
    const r = sendGroupValue({ sal, src: getIa(), ga, goIndex: ko, tpdu });
    return r.error ? null : r;
  }

  function masterReset(code) {
    sec.masterReset(code);
    if (code === 2 || code === 7 || code === 'local') sal.resetVolatile();
    if (code === 2 || code === 7 || code === 'local') { lsmState = LSM_STATE.UNLOADED; ipSecure?.factoryReset(); }
    proxy?.masterReset(code);
    touch();
  }
  function factoryNew() { masterReset('local'); proxy?.factoryNew(); startMode(); }
  const exportState = () => ({ ...sec.toJSON(), lsm: lsmState, ...(proxy ? { proxy: proxy.exportState() } : {}) });
  function restoreState(d, { dryRun = false } = {}) {
    if (!d || typeof d !== 'object' || Array.isArray(d)) throw new TypeError('Security-Zustand: Objekt erwartet');
    const { lsm: l = LSM_STATE.UNLOADED, proxy: px, ...rest } = d;
    if (!Number.isInteger(l) || l < 0 || l > 5) throw new RangeError('Security-Zustand: Ladezustand ungültig');
    const probe = createSecurityObject({ serial: sec.serial, maxP2p: spec.p2pKeys, maxGroup: spec.groupKeys, maxIa: spec.individualAddresses, maxZone: 0, maxGo: spec.groupObjects });
    probe.restore(rest);
    if (px !== undefined) { if (!proxy) throw new RangeError('Security-Zustand: Proxy-Daten an einem Gerät ohne Security Proxy'); proxy.restoreState(px, { dryRun: true }); }
    if (dryRun) return;
    sec.restore(rest);
    lsmState = l;
    if (px !== undefined) proxy.restoreState(px);
  }
  const describe = () => ({
    securityMode: sec.securityMode, toolKey: sec.fdskActive ? 'fdsk' : 'set', loaded: lsmState === LSM_STATE.LOADED, seqSend: sec.seqSend,
    failures: (({ seq, crypto, access }) => ({ seq, crypto, access }))(sec.failures),
    ...(ipSecure ? { ip: { factoryNew: ipSecure.factoryNew, securedFamilies: ipSecure.securedFamilies().map(([f]) => f) } } : {}),
    ...(proxy ? { proxy: proxy.describe() } : {}),
  });
  return {
    sec, sal, ipSecure, proxy, spec,
    get objectIndex() { return objectIndex; },
    get lsmState() { return lsmState; },
    onRestart: () => sal.resetVolatile(), addObjects, denies, propAccess, functionService, unwrap, seal, receiveGroup, sealGroup, masterReset, factoryNew, exportState, restoreState, describe,
    groupValues: () => received.map((e) => ({ ...e, data: [...e.data] })),
    view: () => ({ ia: getIa(), serial: sec.serial, object: sec, gaOfIndex }),
    setSerial: (value) => sec.setSerial(value), setFdsk: (value) => sec.setFdsk(value), fdsk: () => sec.fdsk(),
  };
}

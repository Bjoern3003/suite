import { applicationIdOf, familyOfMask, findObjectIndex, newObjectCache } from './load-run.js';

const ROUTER_OBJECT_TYPE = 6;

const SYSTEM_B = new Set([0x07b0, 0x27b0, 0x57b0]);
const PID = { lsm: 5, appId: 13, downloadCounter: 30 };
const LSM_UNLOADED = 0;
const LSM_LOADED = 1;
const hexOf = (b) => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
const isTrue = (v) => /^(1|true)$/i.test(String(v ?? ''));

export function partialDeviceCheck(model, mask, { plan = null, downloadCounter = null, lean = false } = {}) {
  const family = familyOfMask(mask);
  if (family === 'router') {
    return (plan?.steps ?? []).some((s) => s.op === 'Load' && s.target?.objectType === ROUTER_OBJECT_TYPE) ? { kind: 'router', routerOccurrence: 0, ioList: plan?.expect?.propertyExt === true } : null;
  }
  if (family === 'coupler2') {
    const id = applicationIdOf(model);
    return { kind: 'coupler2', deviceObject: 0, routerOccurrence: 1, ioList: true, programVersion: id ? hexOf(id) : null, downloadCounter: Number.isInteger(downloadCounter) ? downloadCounter : null };
  }
  const id0 = applicationIdOf(model);
  if (family === 'bcu1') return id0 ? { kind: 'bcu1', appId4: hexOf(id0.subarray(1)) } : null;
  if (family === 'bcu2') return id0 ? { kind: 'bcu2', applicationId: hexOf(id0), managementStyle: mask === 0x0020 || mask === 0x0021 } : null;
  if (family === 'm112') return id0 ? { kind: 'bim', via: mask === 0x0705 || mask === 0x2705 || mask === 0x5705 || (lean && mask === 0x0701) ? 'property' : 'memory', applicationId: hexOf(id0), ...(lean ? { lean: true } : {}) } : null;
  if (!SYSTEM_B.has(mask)) return null;
  const id = applicationIdOf(model);
  if (!id) return null;
  const id2 = plan?.runValues?.applicationId2;
  const ap2 = id2 && id2.length === 5 ? hexOf(id2) : null;
  return { kind: 'systemB', applicationId: hexOf(id), ...(ap2 ? { applicationId2: ap2 } : {}), allowAp2Mismatch: isTrue(model?.options?.LegacyAllowPartialDownloadIfAp2Mismatch) };
}

const rollback = (reason) => ({ requested: 'partial', used: 'all', reason });

export async function checkDeviceForPartial({ session, check, signal = null, report = null } = {}) {
  if (!check) return null;
  try {
    if (!session.conn.opened || session.isClosed()) await session.open();
    if (check.kind === 'router' || check.kind === 'coupler2') return await checkCoupler(session, check, report);
    if (check.kind === 'bcu1' || check.kind === 'bcu2' || check.kind === 'bim') return await checkMemoryFamily(session, check, report);
    const read = async (object) => {
      const lsm = await session.readProp(PID.lsm, object);
      if (!lsm?.length) return null;
      if (lsm[0] !== LSM_LOADED) return { state: lsm[0], loaded: false, id: null };
      const id = await session.readProp(PID.appId, object);
      return { state: lsm[0], loaded: lsm[0] === LSM_LOADED, id: id?.length ? hexOf(id) : null };
    };
    const ap1 = await read(4);
    if (!ap1) return rollback('deviceCheckFailed');
    if (report) report.found = { state: ap1.state, id: ap1.id };
    if (!ap1.loaded) return rollback('deviceNotLoaded');
    if (ap1.id !== check.applicationId) return rollback('deviceAppMismatch');
    const ap2 = await read(5);
    if (report) report.ap2Unloaded = ap2?.state === LSM_UNLOADED;
    if (check.applicationId2 && !check.allowAp2Mismatch) {
      if (!ap2) return rollback('deviceCheckFailed');
      if (ap2.loaded && ap2.id === check.applicationId2) return null;
      if (report) report.found = { state: ap2.state, id: ap2.id };
      return rollback(ap2.loaded ? 'deviceAp2Mismatch' : 'deviceNotLoaded');
    }
    if (ap2 && ap2.state !== LSM_UNLOADED && !check.allowAp2Mismatch) {
      if (report) report.found = { state: ap2.state, id: ap2.id };
      if (!ap2.loaded) return rollback('deviceNotLoaded');
      if (ap2.id !== check.applicationId) return rollback('deviceAppMismatch');
    }
    return null;
  } catch (e) {
    if (signal?.aborted || e?.name === 'AbortError') throw e;
    return rollback('deviceCheckFailed');
  }
}

async function checkCoupler(session, check, report = null) {
  const state = async (object) => { if (object === null) return null; const b = await session.readProp(PID.lsm, object); return b?.length ? b[0] : null; };
  const findRouter = () => findObjectIndex(session, newObjectCache(), { type: ROUTER_OBJECT_TYPE, occurrence: check.routerOccurrence ?? 0, ioList: check.ioList === true });
  if (check.kind === 'router') {
    const st = await state(await findRouter());
    if (st === null) return rollback('deviceCheckFailed');
    return st === LSM_LOADED ? null : rollback('deviceNotLoaded');
  }
  const device = await state(check.deviceObject);
  const router = await state(await findRouter());
  if (device === null || router === null) return rollback('deviceCheckFailed');
  if (device !== LSM_LOADED || router !== LSM_LOADED) return rollback('deviceNotLoaded');
  const version = await session.readProp(PID.appId, check.deviceObject);
  if (version?.length && version.some((x) => x !== 0) && check.programVersion && hexOf(version) !== check.programVersion) {
    if (report) report.found = { state: LSM_LOADED, id: hexOf(version) };
    return rollback('deviceAppMismatch');
  }
  const counter = await session.readProp(PID.downloadCounter, check.deviceObject);
  if (!counter || counter.length < 2) return rollback('deviceCheckFailed');
  if (check.downloadCounter === null) return rollback('downloadCounterUnknown');
  return ((counter[0] << 8) | counter[1]) === check.downloadCounter ? null : rollback('downloadCounterMismatch');
}

const allSame = (b, v) => b.length > 0 && Array.from(b).every((x) => x === v);
async function checkMemoryFamily(session, check, report = null) {
  const mem = async (address, n) => { const b = await session.readMem(address, n); if (!b) throw new Error('read'); return b; };
  const prop = async (pid, object) => session.readProp(pid, object);
  const judge = (id, want, loadedState) => {
    const found = (state, hex) => { if (report) report.found = { state, id: hex }; };
    if (loadedState !== null && loadedState !== LSM_LOADED) { found(loadedState, null); return rollback('deviceNotLoaded'); }
    if (!id?.length) return rollback('deviceCheckFailed');
    if (allSame(id, 0) || allSame(id, 0xff)) { found(LSM_UNLOADED, null); return rollback('deviceNotLoaded'); }
    found(LSM_LOADED, hexOf(id));
    return hexOf(id) === want ? null : rollback('deviceAppMismatch');
  };
  try {
    if (check.kind === 'bcu1') {
      const id = await mem(0x0104, 4);
      await mem(0x010c, 1); await mem(0x010d, 1);
      return judge(id, check.appId4, null);
    }
    if (check.kind === 'bcu2') {
      if (check.managementStyle) await mem(0x0115, 1);
      const lsm = await prop(PID.lsm, 3);
      const id = await prop(PID.appId, 3);
      await prop(12, 0); await prop(17, 0);
      if (!check.managementStyle) await prop(78, 0);
      if (!lsm?.length) return rollback('deviceCheckFailed');
      if (report) report.appLsmState = lsm[0];
      return judge(id, check.applicationId, lsm[0]);
    }
    if (check.via === 'property') {
      const state = await mem(0xb6ec, 1);
      if (report) report.appLsmState = state[0];
      const id = check.lean && state[0] !== LSM_LOADED ? null : await prop(PID.appId, 3);
      if (!check.lean) { await prop(12, 0); await prop(78, 0); }
      return judge(id, check.applicationId, state[0]);
    }
    if (check.lean) {
      const state = await mem(0xb6ec, 1);
      if (report) report.appLsmState = state[0];
      const id = state[0] !== LSM_LOADED ? null : await mem(0xb6e5, 5);
      return judge(id, check.applicationId, state[0]);
    }
    await mem(0xb61a, 6);
    const state = await mem(0xb6ec, 1);
    if (report) report.appLsmState = state[0];
    const id = await mem(0xb6e5, 5);
    await mem(0xb6ed, 1);
    return judge(id, check.applicationId, state[0]);
  } catch (e) {
    if (e?.name === 'AbortError') throw e;
    return rollback('deviceCheckFailed');
  }
}

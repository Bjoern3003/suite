import { createDeviceSession, ProgModeError, RF_MULTI_MODE } from '../../../shared/core/prog-mode.js';
import { secureLink } from './secure-link.js';

export const PID_IO_LIST = 71;
export const PID_OBJECT_TYPE = 1;
export const PID_RF_SYSTEM_BROADCAST = 112;
export const PID_RF_DOMAIN_ADDRESS = 56;
export const PID_RF_MULTI_UNICAST = 79;
export const PID_RF_MULTI_BROADCAST = 114;
export const OBJECT_TYPE_ROUTER = 6;
export const OBJECT_TYPE_RF_MEDIUM = 0x13;
export const RF_COUPLER_MODE = Object.freeze({ closed: 0, open: 1, systemBroadcast: 2 });

export { RF_MULTI_MODE };

export class RfCouplerError extends Error {
  constructor(code, params = {}) { super(code); this.name = 'RfCouplerError'; this.code = code; this.params = params; }
}

const noReply = (ia, step) => new RfCouplerError('rfCouplerNoReply', { ia: ia ?? null, step });
async function guarded(ia, step, fn) {
  try { return await fn(); } catch (e) { if (e instanceof ProgModeError && e.code === 'noReply') throw noReply(ia, step); throw e; }
}

export async function objectTypesOf(conn, { couplerIa = null } = {}) {
  const head = await guarded(couplerIa, 'objectList', () => conn.clReadPropRange(PID_IO_LIST, 0, 0, 1));
  const n = head?.data?.length >= 2 ? (head.data[0] << 8) | head.data[1] : 0;
  if (n > 0) {
    const types = [0];
    const per = 7;
    let complete = true;
    for (let from = 2; from <= n; from += per) {
      const r = await guarded(couplerIa, 'objectList', () => conn.clReadPropRange(PID_IO_LIST, 0, from, Math.min(per, n - from + 1)));
      if (!r?.data?.length) { complete = false; break; }
      for (let i = 0; i + 1 < r.data.length; i += 2) types.push((r.data[i] << 8) | r.data[i + 1]);
    }
    if (complete && types.length >= n) return types;
  }
  const types = [];
  let empty = 0;
  for (let i = 0; i < 256 && empty < 3; i++) {
    const b = await guarded(couplerIa, 'objectList', () => conn.clReadProp(PID_OBJECT_TYPE, i));
    if (!b || b.length < 2) { if (i > 0) empty++; types.push(0); continue; }
    empty = 0;
    types.push((b[0] << 8) | b[1]);
  }
  return types;
}
const indexOfType = (types, type, occurrence = 0) => {
  let seen = 0;
  for (let i = 0; i < types.length; i++) if (types[i] === type && seen++ === occurrence) return i;
  return null;
};

export async function routerIndexOfRfSide(conn, { couplerIa = null, occurrence = 1 } = {}) {
  return indexOfType(await objectTypesOf(conn, { couplerIa }), OBJECT_TYPE_ROUTER, occurrence);
}

export async function readCouplerDoa(conn, objectIndex, { couplerIa = null } = {}) {
  const b = await guarded(couplerIa, 'objectList', () => conn.clReadProp(PID_RF_DOMAIN_ADDRESS, objectIndex));
  return b && b.length === 6 ? Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('').toUpperCase() : null;
}

export async function setRfCouplerFunction(conn, objectIndex, pid, data, { couplerIa = null } = {}) {
  const answer = await guarded(couplerIa, 'function', () => conn.clFunctionProperty(objectIndex, pid, data));
  const returnCode = answer.length ? answer[0] : null;
  if (returnCode !== 0) throw new RfCouplerError('rfCouplerRefused', { ia: couplerIa, returnCode, mode: data.at(-1) ?? null, pid });
  return answer.subarray(1);
}

export async function setRfMultiMode(conn, objectIndex, mode, { unicast = true, broadcast = false, couplerIa = null } = {}) {
  if (unicast) await setRfCouplerFunction(conn, objectIndex, PID_RF_MULTI_UNICAST, [0, 0, mode], { couplerIa });
  if (broadcast) await setRfCouplerFunction(conn, objectIndex, PID_RF_MULTI_BROADCAST, [0, 0, mode], { couplerIa });
}

export async function openRfCoupler(conn, { couplerIa = null, mode = RF_COUPLER_MODE.systemBroadcast, expectDoa = null, onSent = () => {} } = {}) {
  const mask = await guarded(couplerIa, 'deviceDescriptor', () => conn.clDeviceDescriptor());
  if (mask === null || mask === undefined) throw noReply(couplerIa, 'deviceDescriptor');
  await guarded(couplerIa, 'deviceDescriptor', () => conn.clReadProp(56, 0));
  const types = await objectTypesOf(conn, { couplerIa });
  const objectIndex = indexOfType(types, OBJECT_TYPE_ROUTER, 1);
  if (objectIndex === null) throw new RfCouplerError('rfCouplerNoRouter', { ia: couplerIa });
  if (expectDoa) {
    const have = await readCouplerDoa(conn, indexOfType(types, OBJECT_TYPE_RF_MEDIUM) ?? objectIndex, { couplerIa });
    const want = String(expectDoa).replace(/[:\s-]/g, '').toUpperCase();
    if (have !== null && have !== want) throw new RfCouplerError('rfCouplerDoaMismatch', { ia: couplerIa, have, want });
  }
  onSent({ objectIndex });
  const back = await setRfCouplerFunction(conn, objectIndex, PID_RF_SYSTEM_BROADCAST, [mode], { couplerIa });
  if (back.length && back[0] !== mode) throw new RfCouplerError('rfCouplerRefused', { ia: couplerIa, returnCode: 0, mode, got: back[0] });
  return { objectIndex, mask };
}

export async function closeRfCoupler(conn, { couplerIa = null, objectIndex = null } = {}) {
  let index = objectIndex;
  if (index === null || index === undefined) {
    index = await routerIndexOfRfSide(conn, { couplerIa });
    if (index === null) throw new RfCouplerError('rfCouplerNoRouter', { ia: couplerIa });
  }
  await setRfCouplerFunction(conn, index, PID_RF_SYSTEM_BROADCAST, [RF_COUPLER_MODE.closed], { couplerIa });
}

export function createRfCouplerAccess({ link, couplerIa, timing = {}, signal = null, sleep, mode = RF_COUPLER_MODE.systemBroadcast, doa = null, checkDoa = false, factory = createDeviceSession, secure = null }) {
  const ia = couplerIa;
  let conn = null;
  let sent = false;
  let objectIndex = null;
  let closed = false;
  let listening = false;
  const provOf = new Map();
  const finishers = [];
  const make = (sig) => {
    const s = typeof secure === 'function' ? secure() : secure;
    if (!s?.access) return factory({ link, ia, own: link.ia, timing, maxApdu: 15, signal: sig, sleep });
    const sl = secureLink(link, { ia, access: { keys: s.access.keys, sequence: () => s.access.sequence(), persist: s.access.persist }, timing: s.timing ?? {}, maxWay: s.maxWay ?? null });
    const prov = sl.link.secureFor(ia);
    const l = { ...sl.link, secureFor: () => prov };
    const c = factory({ link: l, ia, own: l.ia, timing, maxApdu: 15, signal: sig, sleep });
    const w = {
      ...c,
      clDeviceDescriptor: (o) => c.clDeviceDescriptor({ secured: true, ...o }),
      clReadProp: (pid, object, o) => c.clReadProp(pid, object, { secured: true, ...o }),
      clReadPropRange: (pid, object, start, count, o) => c.clReadPropRange(pid, object, start, count, { secured: true, ...o }),
      clFunctionProperty: (object, pid, data, o) => c.clFunctionProperty(object, pid, data, { secured: true, ...o }),
    };
    provOf.set(w, { prov, raw: c });
    finishers.push(() => sl.finish());
    return w;
  };
  const openCl = async (c) => { const x = provOf.get(c); if (x) await x.prov.attachCl(x.raw); else c.openConnectionless(); };
  const session = () => (conn ??= make(signal));
  return {
    couplerIa: ia,
    async open() {
      if (closed) { closed = false; sent = false; objectIndex = null; conn = null; listening = false; }
      const c = session();
      if (!listening) { await openCl(c); listening = true; }
      const r = await openRfCoupler(c, { couplerIa: ia, mode, expectDoa: checkDoa ? doa : null, onSent: (x) => { sent = true; objectIndex = x.objectIndex; } });
      objectIndex = r.objectIndex;
      return r;
    },
    async reopen() {
      if (closed || objectIndex === null || !conn) return this.open();
      await setRfCouplerFunction(session(), objectIndex, PID_RF_SYSTEM_BROADCAST, [mode], { couplerIa: ia });
      sent = true;
      return { objectIndex };
    },
    async setMode(modus, { unicast = true, broadcast = false } = {}) {
      const c = session();
      if (!listening) { await openCl(c); listening = true; }
      if (objectIndex === null) {
        if ((await guarded(ia, 'deviceDescriptor', () => c.clDeviceDescriptor())) === null) throw noReply(ia, 'deviceDescriptor');
        await guarded(ia, 'deviceDescriptor', () => c.clReadProp(56, 0));
        objectIndex = await routerIndexOfRfSide(c, { couplerIa: ia });
        if (objectIndex === null) throw new RfCouplerError('rfCouplerNoRouter', { ia });
      }
      await setRfMultiMode(c, objectIndex, modus, { unicast, broadcast, couplerIa: ia });
    },
    async release() { await conn?.close().catch(() => {}); conn = null; objectIndex = null; listening = false; },
    async close() {
      if (closed) return;
      closed = true;
      let own = null;
      try {
        if (sent) {
          if (signal?.aborted) { own = make(null); await openCl(own); }
          await closeRfCoupler(own ?? session(), { couplerIa: ia, objectIndex });
        }
      } finally {
        await own?.close().catch(() => {});
        await conn?.close().catch(() => {});
        conn = null;
        listening = false;
        for (const f of finishers.splice(0)) f();
      }
    },
  };
}

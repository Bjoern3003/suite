import { createSendQueue } from '../../../shared/core/scan-transport.js';
import { createDeviceSession, PROG_TIMING } from '../../../shared/core/prog-mode.js';
import { DeviceResetError } from '../../../shared/core/device-reset.js';
import { couplersOnPath } from '../../../shared/core/apdu.js';
import { secureLink } from './secure-link.js';

const ROUTER = 6;
const PID_PTP_TEMP = 83;
const PID_BC_TEMP = 84;
const hi = (n) => (n >> 8) & 0xff;
const lo = (n) => n & 0xff;
const NOOP = Object.freeze({ proxies: [], skipped: [], close: async () => {} });
const KEEP_MS = 45000;
const E_COMMAND_INVALID = 0xf2;
const REVOKE_MS = 10000;

export function proxiesOnPath(own, target, proxies, segmentCouplers = null) {
  if (!Array.isArray(proxies) || !proxies.length || !Number.isInteger(own) || !Number.isInteger(target)) return [];
  const path = couplersOnPath(own, target, { skip: (own & 0xff) === 0 ? own : null, segmentCouplers }) ?? [];
  return path.map((ia) => proxies.find((p) => p.ia === ia)).filter((p) => p && p.ia !== target);
}

export async function openProxyWhiteList({ link, target, proxies, signal = null, timing = {}, sleep, maxWay = null, segmentCouplers = null, broadcast = true, sbc = true, setTimer = setInterval, clearTimer = clearInterval }) {
  const own = link?.ia;
  const hit = proxiesOnPath(own, target, proxies, segmentCouplers);
  if (!hit.length) return NOOP;
  const T = { ...PROG_TIMING, repeats: 3, revokeMs: REVOKE_MS, keepMs: KEEP_MS, ...timing };
  const opened = [];
  const skipped = [];
  const sbcOf = (px, inst) => sbc && px.sbc?.[inst - 1] === true;
  const bcSides = broadcast === false ? [] : [1, 2];
  const steps = (px) => [
    ['add', 1, PID_PTP_TEMP, [0, 0, hi(own), lo(own), hi(target), lo(target), 0, 1]],
    ...bcSides.map((inst) => ['broadcast', inst, PID_BC_TEMP, [0, 0, 1]]),
    ...bcSides.filter((inst) => sbcOf(px, inst)).map((inst) => ['sbc', inst, PID_BC_TEMP, [0, 1, 1]]),
  ];
  const apply = async (o) => {
    for (const [name, inst, pid, data] of steps(o.px)) {
      const r = await o.session.functionPropertyExt(ROUTER, inst, pid, data);
      if (name === 'sbc' && r.returnCode === E_COMMAND_INVALID) continue;
      if (r.returnCode !== 0) throw new DeviceResetError('proxyWhiteList', { address: o.px.address, step: name, returnCode: r.returnCode });
    }
  };
  const revoke = async (session, px) => {
    await session.functionPropertyExt(ROUTER, 1, PID_PTP_TEMP, [0, 1, hi(own), lo(own)]);
    for (const inst of bcSides) {
      await session.functionPropertyExt(ROUTER, inst, PID_BC_TEMP, [0, 0, 0]);
      if (sbcOf(px, inst)) await session.functionPropertyExt(ROUTER, inst, PID_BC_TEMP, [0, 1, 0]);
    }
  };
  const revokeInJob = async (o) => {
    if (signal?.aborted) return false;
    try { await revoke(o.session, o.px); return true; } catch { if (signal?.aborted) return false; }
    try { await o.session.open(); await revoke(o.session, o.px); return true; } catch (e) { if (signal?.aborted) return false; throw e; }
  };
  const revokeAfterAbort = async (o) => {
    try { await o.session.close(); } catch { }
    const limit = AbortSignal.timeout(T.revokeMs);
    const queue = createSendQueue({ link: o.link, conMs: T.conMs, signal: limit });
    const session = createDeviceSession({ link: o.link, ia: o.px.ia, own: o.link.ia, timing: T, maxApdu: 15, signal: limit, sleep, queue });
    try {
      await session.open();
      await revoke(session, o.px);
    } finally {
      try { await session.close(); } catch { }
      queue.dispose();
    }
  };
  const closeOne = async (o) => {
    let error = null;
    try {
      if (!(await revokeInJob(o))) await revokeAfterAbort(o);
    } catch (e) { error = e; }
    try { await o.session.close(); } catch { }
    o.queue.dispose();
    o.sec?.finish();
    return error;
  };
  let chain = Promise.resolve();
  let timer = null;
  const refresh = async () => {
    for (const o of opened) {
      if (signal?.aborted) return;
      try { await apply(o); } catch {
        if (signal?.aborted) return;
        try { await o.session.open(); await apply(o); } catch { }
      }
    }
  };
  const closeAll = async () => {
    if (timer !== null) { clearTimer(timer); timer = null; }
    await chain.catch(() => {});
    const errors = [];
    for (const o of opened.splice(0).reverse()) {
      const e = await closeOne(o);
      if (e) errors.push(e);
    }
    return errors;
  };
  const makeOne = (px, plain) => {
    let sec = null;
    let l = { ...link, secureFor: () => null };
    if (!plain) {
      sec = secureLink(link, { ia: px.ia, access: { keys: px.access.keys, sequence: () => px.access.sequence(), persist: px.access.persist }, timing: { secureSyncMs: timing.secureSyncMs, secureSyncGapMs: timing.secureSyncGapMs, secureNow: timing.secureNow }, maxWay });
      const prov = sec.link.secureFor(px.ia);
      l = { ...sec.link, secureFor: () => prov };
    }
    const queue = createSendQueue({ link: l, conMs: T.conMs, signal });
    const session = createDeviceSession({ link: l, ia: px.ia, own: l.ia, timing: T, maxApdu: 15, signal, sleep, queue });
    return { px, sec, link: l, queue, session };
  };
  try {
    for (const px of hit) {
      const tentative = px.known === false;
      let lastError = null;
      let done = false;
      for (const plain of tentative ? [true, false] : [false]) {
        const o = makeOne(px, plain);
        opened.push(o);
        try {
          await o.session.open();
          await apply(o);
          done = true;
          break;
        } catch (e) {
          if (signal?.aborted || !tentative) throw e;
          lastError = e;
          opened.splice(opened.indexOf(o), 1);
          await closeOne(o);
        }
      }
      if (!done) skipped.push({ address: px.address, error: lastError });
    }
  } catch (e) {
    await closeAll();
    throw e;
  }
  if (opened.length && T.keepMs > 0) {
    timer = setTimer(() => { chain = chain.then(refresh); }, T.keepMs);
    timer?.unref?.();
  }
  return { proxies: hit, skipped, close: closeAll };
}

import { createRfCouplerAccess, RfCouplerError } from './rf-coupler.js';
import { defaultSleep } from '../../../shared/core/abort.js';
import { createDeviceSession, ProgModeError, RF_MULTI_MODE, setRfBidirTimeout, RF_BIDIR_TIMEOUT } from '../../../shared/core/prog-mode.js';
import { parseAddress } from '../../../shared/core/line-scan.js';
import { APDU_STD } from '../../../shared/core/apdu.js';
import { isRfMultiPath, rfContextOf } from '../../core/rf-path.js';
import { LoadRunError } from '../../core/load-run.js';
import { rfRouteOf } from './program-target.js';
import { findLine, lineOf } from '../../../shared/core/topology.js';

export const RF_PRESS = Object.freeze({ waitMs: 120000, everyMs: 500 });
export const RF_BIDIR_REPLY_MS = 2000;

export function rfOnlineContextOf({ projects, project, address, local = null }) {
  try {
    if (!project || !address || typeof projects?.programInputs !== 'function') return null;
    const d = projects.readProjectShared(project)?.devices?.find((x) => x.address === address);
    if (!d) return null;
    const x = projects.programInputs(project, d.id);
    const route = rfRouteOf(x, local);
    if (!route) return null;
    const ctx = rfContextOf({ address, device: x.device, mask: null, ...route, requireDoa: false });
    if (!ctx.rf || ctx.self) return null;
    if (ctx.coupler?.id && typeof projects.secureCouplerAccess === 'function') return { ...ctx, couplerSecure: () => { try { return projects.secureCouplerAccess(project, ctx.coupler.id); } catch { return null; } } };
    return ctx;
  } catch { return null; }
}

export function couplerSecureOf(ctx, { timing = {}, maxWay = null } = {}) {
  if (typeof ctx?.couplerSecure !== 'function') return null;
  return () => { const s = ctx.couplerSecure(); return s ? { ...s, timing: { secureSyncMs: timing.secureSyncMs, secureSyncGapMs: timing.secureSyncGapMs, secureNow: timing.secureNow }, maxWay } : null; };
}

export function secureBidirOf({ securedLink, ia, timing = {}, signal = null, sleep = defaultSleep, deviceFactory = createDeviceSession }) {
  return async (seconds, { optional = false, replyMs } = {}) => {
    const sl = typeof securedLink === 'function' ? securedLink() : securedLink;
    if (!sl?.secureFor) throw new ProgModeError('closed');
    const prov = sl.secureFor(ia);
    const s = deviceFactory({ link: { ...sl, secureFor: () => prov }, ia, own: sl.ia, timing: { ...timing, replyMs: replyMs ?? timing.bidirReplyMs ?? RF_BIDIR_REPLY_MS, appRetries: 0 }, maxApdu: APDU_STD, signal, sleep });
    try {
      try { await prov.attachCl(s); } catch (e) { if (optional && e instanceof ProgModeError && !signal?.aborted) return null; throw e; }
      return await setRfBidirTimeout(s, seconds, { optional });
    } finally { await s.close().catch(() => {}); }
  };
}

export function createRfOnline({ link, ctx, ia, timing = {}, signal = null, sleep = defaultSleep, factory, deviceFactory = createDeviceSession, couplerSecure = null, bidir: bidirOverride = null }) {
  if (!ctx?.rf || ctx.self) return null;
  const multi = isRfMultiPath(ctx);
  const slow = multi && ctx.slow === true;
  const readyDev = !multi && ctx.coupler?.multi === true && ctx.direct !== true;
  const modeSwitch = multi || readyDev;
  const wait = ctx.semi === true || ctx.slow === true;
  const couplerIa = modeSwitch ? parseAddress(ctx.coupler.ia) : null;
  const access = modeSwitch ? createRfCouplerAccess({ link, couplerIa, timing, signal, sleep, ...(factory && { factory }), ...(typeof couplerSecure === 'function' ? { secure: couplerSecure } : {}) }) : null;
  let ready = false;

  const bidir = bidirOverride ?? (async (seconds, { optional = false, replyMs } = {}) => {
    const s = deviceFactory({ link, ia, own: link.ia, timing: { ...timing, replyMs: replyMs ?? timing.bidirReplyMs ?? RF_BIDIR_REPLY_MS, appRetries: 0 }, maxApdu: APDU_STD, signal, sleep });
    try { s.openConnectionless(); return await setRfBidirTimeout(s, seconds, { optional }); } finally { await s.close().catch(() => {}); }
  });
  const mapped = async (fn) => {
    try { return await fn(); } catch (e) {
      if (e instanceof RfCouplerError) throw new LoadRunError(e.code, e.params);
      if (e instanceof ProgModeError) throw new LoadRunError('rfCouplerNoReply', { ia: couplerIa, step: 'function' });
      throw e;
    }
  };
  const self = {
    multi, wait, slow, modeSwitch,
    get ready() { return ready; },
    async beforeConnect() {
      if (!modeSwitch) return;
      await mapped(async () => {
        if (ready || readyDev) { await access.setMode(RF_MULTI_MODE.ready, { unicast: true }); return; }
        if (slow) {
          await access.setMode(RF_MULTI_MODE.slowTx, { unicast: true });
          await access.setMode(RF_MULTI_MODE.fast, { unicast: true });
          let r;
          try { r = await bidir(RF_BIDIR_TIMEOUT.programming); } catch (e) {
            if (e instanceof ProgModeError && !signal?.aborted) throw new LoadRunError('rfSlowTimeoutFailed', { ia, reason: e.code });
            throw e;
          }
          if (r.returnCode !== 0) throw new LoadRunError('rfSlowTimeoutFailed', { ia, reason: 'refused', returnCode: r.returnCode });
        }
        await access.setMode(RF_MULTI_MODE.fast, { unicast: true });
      });
    },
    async fallback() {
      if (!multi || ready || slow) return false;
      try { await access.setMode(RF_MULTI_MODE.ready, { unicast: true }); } catch (e) { if (signal?.aborted) throw e; return false; }
      ready = true;
      return true;
    },
    async connect({ onPress, strict = false, patient = true, secure = false } = {}) {
      if (!modeSwitch && !wait) return { mode: null, connected: true };
      const aborted = (e) => signal?.aborted || e?.name === 'AbortError';
      const modeText = () => (modeSwitch ? (ready || readyDev ? 'ready' : 'fast') : null);
      let slowFailure = null;
      const prepare = async () => {
        try { await self.beforeConnect(); slowFailure = null; return true; } catch (e) {
          if (aborted(e)) throw e;
          if (e instanceof LoadRunError && e.code === 'rfSlowTimeoutFailed') { slowFailure = e; return true; }
          if (strict) throw e;
          return false;
        }
      };
      const probe = async () => {
        const s = deviceFactory({ link, ia, own: link.ia, timing, maxApdu: APDU_STD, signal, sleep });
        try { await s.open({ attach: false }); return (await s.deviceDescriptor()) !== null; } catch (e) { if (aborted(e)) throw e; return false; } finally { await s.close().catch(() => {}); }
      };
      const prepared = await prepare();
      if (secure) return { mode: modeText(), connected: prepared };
      if (!prepared && !wait) return { mode: modeText(), connected: false };
      let ok = prepared && await probe();
      if (!ok && wait && patient) {
        const total = timing.pressWaitMs ?? RF_PRESS.waitMs;
        const every = timing.pressEveryMs ?? RF_PRESS.everyMs;
        const end = Date.now() + total;
        onPress?.(true);
        try {
          for (let n = 0; !ok && n < Math.ceil(total / every) && Date.now() < end; n++) {
            await sleep(every, signal);
            ok = await probe();
          }
        } finally { onPress?.(false); }
        if (ok && slow) await prepare();
      }
      if (!ok && prepared && await self.fallback()) ok = await probe();
      if (strict && slowFailure) throw slowFailure;
      return { mode: modeText(), connected: ok };
    },
    async end() {
      if (!slow) return;
      try { await bidir(RF_BIDIR_TIMEOUT.normal, { optional: true, replyMs: timing.bidirEndMs ?? 1000 }); } catch (e) { if (signal?.aborted || e?.name === 'AbortError') throw e; }
    },
    async release() { await access?.release(); },
  };
  return self;
}

const SCAN_RANK = (state) => (state === 'read' ? 3 : state === 'heard' || state === 'reading' ? 2 : 1);
export const RF_SCAN_MODES = Object.freeze({ ready: RF_MULTI_MODE.ready, fast: RF_MULTI_MODE.fast, slow: RF_MULTI_MODE.slowTx });

export function rfLineScanOf({ projects, project, line, local = null }) {
  try {
    if (!project || typeof projects?.programInputs !== 'function') return null;
    const p = projects.readProjectShared(project);
    const ln = findLine(p?.topology, line);
    if (!ln || String(ln.medium ?? '').toUpperCase() !== 'RF') return null;
    if (String(local?.medium ?? '').toUpperCase() === 'RF' && local.address && lineOf(local.address) === line) return null;
    const coupler = (p.devices ?? []).find((d) => d.address === `${line}.0`);
    if (!coupler) return null;
    const inputs = projects.programInputs(project, coupler.id);
    const caps = inputs.rfCatalog?.(coupler)?.rf?.coupler;
    if (!caps || !(caps.multiFast || caps.multiSlow)) return null;
    const slow = (p.devices ?? []).some((d) => d.address && lineOf(d.address) === line && d.address !== coupler.address && inputs.rfCatalog?.(d)?.rf?.rx?.includes?.('Slow'));
    return { couplerIa: coupler.address, modes: ['ready', 'fast', ...(slow ? ['slow'] : [])] };
  } catch { return null; }
}

export async function scanRfModes({ link, rfScan, scan, timing = {}, signal = null, sleep, onFound = () => {}, progress = () => {}, onMode = () => {}, factory }) {
  const access = createRfCouplerAccess({ link, couplerIa: parseAddress(rfScan.couplerIa), timing, signal, sleep, ...(factory && { factory }) });
  const merged = new Map();
  const progDevs = new Set();
  const take = (d, mode) => { const had = merged.get(d.ia); if (!had || SCAN_RANK(d.state) > SCAN_RANK(had.state)) merged.set(d.ia, { ...d, rfMode: mode }); };
  let index = 0;
  let line = null;
  let durationMs = 0;
  let firstError = null;
  let done = 0;
  try {
    for (const mode of rfScan.modes) {
      onMode(mode);
      index = rfScan.modes.indexOf(mode);
      try { await access.setMode(RF_SCAN_MODES[mode], { unicast: true, broadcast: true }); } catch (e) {
        if (signal?.aborted || e?.name === 'AbortError') throw e;
        firstError ??= e;
        continue;
      }
      done++;
      const r = await scan({ progress: (p) => {
        if (p.info?.found) { for (const d of p.info.found) take(d, mode); onFound([...merged.values()]); }
        const n = rfScan.modes.length;
        progress({ ...p, rfMode: mode, ...(p.total > 0 ? { done: Math.round(((index + Math.min(1, (p.done ?? 0) / p.total)) / n) * p.total), total: p.total } : {}) });
      } });
      line = r.line ?? line;
      durationMs += r.durationMs ?? 0;
      for (const d of r.found ?? []) take(d, mode);
      for (const a of r.progModeDevices ?? []) progDevs.add(a);
      onFound([...merged.values()]);
    }
    if (done && rfScan.modes.at(-1) !== 'ready') { try { await access.setMode(RF_SCAN_MODES.ready, { unicast: true, broadcast: true }); } catch (e) { if (signal?.aborted || e?.name === 'AbortError') throw e; } }
    if (!done) throw firstError instanceof RfCouplerError ? new LoadRunError(firstError.code, firstError.params) : firstError ?? new Error('rfScan');
  } finally { await access.release().catch(() => {}); }
  return { line, found: [...merged.values()].sort((a, b) => a.ia - b.ia), durationMs, progModeDevices: [...progDevs] };
}

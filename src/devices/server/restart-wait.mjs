import { compareVersion } from '../../shared/core/openknx-catalog-model.js';

export const RESTART_TIMEOUT_MS = 120000;
export const RESTART_POLL_MS = 1000;

const same = (a, b) => String(a ?? '').toUpperCase() === String(b ?? '').toUpperCase();

export async function waitRestart({ probe, probeDefault = null, prev = {}, target = {}, timeoutMs = RESTART_TIMEOUT_MS, pollMs = RESTART_POLL_MS, now = () => Date.now(), timers = { setTimeout, clearTimeout }, signal: outerSignal = null } = {}) {
  const t0 = now();
  const stop = new AbortController();
  const signal = outerSignal ? AbortSignal.any([outerSignal, stop.signal]) : stop.signal;
  let sawAbsent = false;
  let other = null;
  let pending = false;
  let stale = null;
  const sleep = (ms) => new Promise((resolve) => {
    if (signal?.aborted) return resolve();
    const done = () => { timers.clearTimeout(id); signal?.removeEventListener('abort', done); resolve(); };
    const id = timers.setTimeout(done, ms);
    signal?.addEventListener('abort', done, { once: true });
  });
  let stopped = false;
  const skipped = () => ({ state: 'skipped', version: null, firmware: null, sawAbsent });
  const defaultResult = (d) => {
    const version = d.version ?? null;
    const firmware = d.firmware ?? null;
    let state = 'back';
    if (target.firmware && firmware && !same(firmware, target.firmware)) state = 'other';
    else if (version && target.version) { const c = compareVersion(version, target.version); state = c === null ? 'back' : c === 0 ? 'ok' : 'other'; }
    return { state, version, firmware, sawAbsent, defaultIa: true };
  };
  async function defaultLoop() {
    while (!stopped && !signal?.aborted && now() - t0 < timeoutMs) {
      let d = null;
      try { d = await probeDefault(signal); } catch { d = null; }
      if (d) return d;
      if (stopped) return null;
      await sleep(pollMs);
    }
    return null;
  }
  async function mainLoop() {
  for (;;) {
    if (stopped || signal?.aborted) return skipped();
    let r = null;
    try { r = await probe(signal); } catch { r = null; }
    if (stopped || signal?.aborted) return skipped();
    if (r?.present === false) {
      sawAbsent = true;
      stale = null;
    }
    else if (r?.present === true && r.pending) pending = true;
    else if (r?.present === true) {
      const version = r.version ?? null;
      const firmware = r.firmware ?? null;
      const changed = (version && prev.version && !same(version, prev.version)) || (firmware && prev.firmware && !same(firmware, prev.firmware));
      const unreadable = !version && !firmware && now() - t0 >= pollMs;
      const fresh = r.fresh === false ? false : r.fresh === true || sawAbsent || Boolean(changed) || unreadable;
      if (fresh) {
        if (target.firmware && firmware && !same(firmware, target.firmware)) return { state: 'other', version, firmware, sawAbsent };
        if (!version || !target.version) return { state: 'back', version, firmware, sawAbsent };
        const c = compareVersion(version, target.version);
        if (c === null) return { state: 'back', version, firmware, sawAbsent };
        if (c === 0) return { state: 'ok', version, firmware, sawAbsent };
        other = { version, firmware };
      } else stale = { version, firmware, explicit: r.fresh === false };
    }
    if (now() - t0 >= timeoutMs) {
      if (!other && stale && !stale.explicit && target.version && stale.version && compareVersion(stale.version, target.version) === 0 && !(target.firmware && stale.firmware && !same(stale.firmware, target.firmware))) return { state: 'back', version: stale.version, firmware: stale.firmware, sawAbsent };
      if (other || stale) { const o = other ?? stale; return { state: 'other', version: o.version, firmware: o.firmware, sawAbsent }; }
      return pending ? { state: 'back', version: null, firmware: null, sawAbsent } : { state: 'timeout', version: null, firmware: null, sawAbsent };
    }
    await sleep(pollMs);
  }
  }
  const mainP = mainLoop();
  if (!probeDefault) return mainP;
  const defP = defaultLoop();
  const settle = async (result) => { stopped = true; stop.abort(); await Promise.allSettled([mainP, defP]); return result; };
  const first = await Promise.race([mainP.then((r) => ({ r })), defP.then((d) => ({ d }))]);
  if (first.d) return settle(defaultResult(first.d));
  if (first.r) return settle(first.r);
  return mainP;
}

export function targetOfKnx(knx) {
  if (!knx) return {};
  const v = knx.applicationVersion;
  const r = knx.firmwareRevision;
  return {
    version: Number.isInteger(v) && Number.isInteger(r) ? `${(v & 0xf0) >> 4}.${v & 0x0f}.${r & 0x1f}` : null,
    firmware: Number.isInteger(knx.firmwareNumber) ? `$${(knx.firmwareNumber & 0xffff).toString(16).toUpperCase().padStart(4, '0')}` : null,
  };
}

import { buildTimerNotify, openTimerNotify } from './secure-crypto.mjs';
import { createMcTimer, wrapRouting, unwrapRouting } from './secure-routing.mjs';

const MAX_DELAY_INITIAL_MS = 10000;
const MIN_DELAY_KEEPER_PERIODIC_MS = 10000;
const MIN_DELAY_KEEPER_UPDATE_MS = 100;
const OWN_MS = 2000;
const OWN_MAX = 256;
const hex = (b) => Buffer.from(b).toString('hex');

export function syncParams({ latency = 2000, fraction = 0x1a } = {}) {
  const lat = Math.max(0, Number(latency) || 0);
  const sync = Math.floor((lat * (Number(fraction) || 0)) / 255);
  const keeperPeriodic = [MIN_DELAY_KEEPER_PERIODIC_MS, MIN_DELAY_KEEPER_PERIODIC_MS + 3 * sync];
  const followerPeriodic = [keeperPeriodic[1] + sync, keeperPeriodic[1] + sync + 10 * sync];
  const keeperUpdate = [MIN_DELAY_KEEPER_UPDATE_MS, MIN_DELAY_KEEPER_UPDATE_MS + sync];
  const followerUpdate = [keeperUpdate[1] + sync, keeperUpdate[1] + sync + 10 * sync];
  return { latency: lat, sync, initial: [0, MAX_DELAY_INITIAL_MS], keeperPeriodic, followerPeriodic, keeperUpdate, followerUpdate };
}

export function createSecureDomain({
  id, key, serial = () => new Uint8Array(6), params = () => ({}), send, now = () => Date.now(), timers = { setTimeout, clearTimeout }, random = Math.random, resume = null, powerUp = true, check = null, onTimer = null,
}) {
  const backboneKey = Uint8Array.from(key);
  const timer = createMcTimer({ now, marginMs: 0 });
  if (resume && Number.isFinite(resume.value)) timer.fromJSON({ mcTimer: resume.value + Math.max(0, now() - (resume.at ?? now())) });
  let state = 'periodic';
  let keeper = false;
  let remembered = null;
  let handle = null;
  let initialPending = false;
  let dead = false;
  let last = { timer: -1, tag: 0 };
  const own = [];
  const arm = (fn, ms) => { const h = timers.setTimeout(fn, Math.max(0, Math.round(ms))); h?.unref?.(); return h; };
  const rnd = ([a, b]) => a + random() * (b - a);
  const p = () => syncParams(params() ?? {});
  const persist = (v) => { try { onTimer?.(v); } catch { } };

  function schedule(ms) { if (handle) timers.clearTimeout(handle); handle = arm(expire, ms); }
  function schedulePeriodic() { initialPending = false; const q = p(); schedule(rnd(keeper ? q.keeperPeriodic : q.followerPeriodic)); }
  function markOwn(buf) {
    own.push({ h: hex(buf), ts: now() });
    if (own.length > OWN_MAX) own.splice(0, own.length - OWN_MAX);
  }
  function nextTag(t) {
    const tag = t === last.timer ? (last.tag + 1) & 0xffff : Math.floor(random() * 0x10000) & 0xffff;
    last = { timer: t, tag };
    return tag;
  }
  function notify(s, tag) {
    const t = timer.value();
    persist(t);
    const buf = buildTimerNotify({ key: backboneKey, timer: t, serial: s, tag: tag ?? nextTag(t) });
    markOwn(buf);
    send(buf);
  }
  function expire() {
    handle = null;
    try { check?.(); } catch { }
    if (dead) return;
    if (state === 'update' && remembered) notify(remembered.serial, remembered.tag); else notify(serial());
    remembered = null;
    state = 'periodic';
    keeper = true;
    schedulePeriodic();
  }
  function classify(v) {
    const t = timer.value();
    const q = p();
    if (v > t) return 1;
    if (v > t - q.sync) return 2;
    if (v > t - q.latency) return 3;
    return 4;
  }
  function outdated(s, tag) {
    if (state !== 'periodic') return;
    state = 'update';
    remembered = { serial: Uint8Array.from(s), tag };
    initialPending = false;
    const q = p();
    schedule(rnd(keeper ? q.keeperUpdate : q.followerUpdate));
  }

  return {
    id,
    start() { dead = false; initialPending = true; schedule(powerUp ? rnd(p().initial) : 0); },
    stop() { dead = true; if (handle) timers.clearTimeout(handle); handle = null; },
    wrap(frame, s = serial()) {
      if (initialPending && !dead) { if (handle) timers.clearTimeout(handle); handle = null; expire(); }
      const t = timer.value();
      persist(t);
      const buf = wrapRouting({ backboneKey, timer: t, serial: s, tag: nextTag(t), frame });
      markOwn(buf);
      if (state === 'periodic') schedulePeriodic();
      return buf;
    },
    receiveWrapper(buf) {
      const u = unwrapRouting(buf, backboneKey);
      if (!u) return null;
      const e = classify(u.timer);
      if (e === 4) { outdated(u.serial, u.tag); persist(timer.value()); return { drop: 'outdated', event: 'E08' }; }
      if (e === 1) timer.update(u.timer);
      persist(timer.value());
      if (e <= 2 && state === 'periodic') schedulePeriodic();
      return { frame: u.frame, event: `E0${e + 4}` };
    },
    receiveNotify(buf) {
      const n = openTimerNotify(buf, backboneKey);
      if (!n) return null;
      const e = classify(n.timer);
      if (e === 1) timer.update(n.timer);
      persist(timer.value());
      if (e <= 2) { keeper = false; remembered = null; state = 'periodic'; schedulePeriodic(); }
      if (e === 4) outdated(n.serial, n.tag);
      return { event: `E0${e}`, timer: n.timer };
    },
    isOwn(buf) {
      const h = hex(buf);
      const t = now();
      const i = own.findIndex((x) => x.h === h && t - x.ts <= OWN_MS);
      if (i < 0) return false;
      own.splice(i, 1);
      return true;
    },
    info: () => ({ id, timer: timer.value(), state: state === 'periodic' ? 'SCHED_PERIODIC' : 'SCHED_UPDATE', keeper }),
    save: () => ({ value: timer.value(), at: now() }),
  };
}

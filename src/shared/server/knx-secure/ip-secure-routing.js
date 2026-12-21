import { randomBytes } from 'node:crypto';
import { ccmEncrypt, ccmDecrypt, buildWrapper as buildWrapperCommon, parseWrapper, openWrapper, WRAPPER_MIN, SEQ_MAX, be16, be48, read48, bytes, header } from './ip-secure-ccm.js';

export const SERVICE = Object.freeze({ WRAPPER: 0x0950, TIMER_NOTIFY: 0x0955 });
export { WRAPPER_MIN, SEQ_MAX };
const MAX_DELAY_INITIAL_MS = 10000;
const MIN_DELAY_KEEPER_PERIODIC_MS = 10000;
const MIN_DELAY_KEEPER_UPDATE_MS = 100;
const OWN_MS = 2000;
const OWN_MAX = 256;

const hex = (b) => Buffer.from(b).toString('hex');

export const buildWrapper = ({ key, seq, serial, tag = 0, inner }) => buildWrapperCommon({ key, sessionId: 0, seq, serial, tag, inner });
export { parseWrapper, openWrapper };

const timerNotifyMac = (key, timer, serial, tag) => ccmEncrypt({ key, seq: timer, serial, tag, a: header(SERVICE.TIMER_NOTIFY, 0x24) }).mac;
export const buildTimerNotify = ({ key, timer, serial, tag }) => Uint8Array.from([...header(SERVICE.TIMER_NOTIFY, 0x24), ...be48(timer), ...bytes(serial), ...be16(tag), ...timerNotifyMac(key, timer, serial, tag)]);
export function openTimerNotify(buf, key) {
  const b = bytes(buf);
  if (b.length !== 0x24 || ((b[2] << 8) | b[3]) !== SERVICE.TIMER_NOTIFY || ((b[4] << 8) | b[5]) !== 0x24) return null;
  const timer = read48(b, 6);
  const serial = b.slice(12, 18);
  const tag = (b[18] << 8) | b[19];
  return ccmDecrypt({ key, seq: timer, serial, tag, a: b.subarray(0, 6), mac: b.subarray(20, 36) }) ? { timer, serial, tag } : null;
}

export function createMcTimer({ now = Date.now } = {}) {
  let base = 0;
  let t0 = now();
  const value = () => Math.min(SEQ_MAX, base + Math.max(0, now() - t0));
  return { value, update(received) { if (!(received > value())) return false; base = Math.min(SEQ_MAX, received); t0 = now(); return true; } };
}
export function syncParams({ latency = 2000, fraction = 0x1a } = {}) {
  const lat = Math.max(0, Number(latency) || 0);
  const sync = Math.floor((lat * (Number(fraction) || 0)) / 255);
  const keeperPeriodic = [MIN_DELAY_KEEPER_PERIODIC_MS, MIN_DELAY_KEEPER_PERIODIC_MS + 3 * sync];
  const followerPeriodic = [keeperPeriodic[1] + sync, keeperPeriodic[1] + sync + 10 * sync];
  const keeperUpdate = [MIN_DELAY_KEEPER_UPDATE_MS, MIN_DELAY_KEEPER_UPDATE_MS + sync];
  const followerUpdate = [keeperUpdate[1] + sync, keeperUpdate[1] + sync + 10 * sync];
  return { latency: lat, sync, initial: [0, MAX_DELAY_INITIAL_MS], keeperPeriodic, followerPeriodic, keeperUpdate, followerUpdate };
}

export function createSecureRouting({ key, serial = randomBytes(6), send, params = () => ({}), now = () => Date.now(), timers = { setTimeout, clearTimeout }, random = Math.random, powerUp = false }) {
  const backboneKey = Uint8Array.from(key);
  if (backboneKey.length !== 16) throw new RangeError('Backbone Key: 16 Oktette erwartet');
  const timer = createMcTimer({ now });
  const me = Uint8Array.from(serial);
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
  const schedule = (ms) => { if (handle) timers.clearTimeout(handle); handle = arm(expire, ms); };
  const schedulePeriodic = () => { initialPending = false; const q = p(); schedule(rnd(keeper ? q.keeperPeriodic : q.followerPeriodic)); };
  const markOwn = (buf) => { own.push({ h: hex(buf), ts: now() }); if (own.length > OWN_MAX) own.splice(0, own.length - OWN_MAX); };
  const nextTag = (t) => { const tag = t === last.timer ? (last.tag + 1) & 0xffff : Math.floor(random() * 0x10000) & 0xffff; last = { timer: t, tag }; return tag; };
  function notify(s, tag) {
    const t = timer.value();
    const buf = buildTimerNotify({ key: backboneKey, timer: t, serial: s, tag: tag ?? nextTag(t) });
    markOwn(buf);
    send(buf);
  }
  function expire() {
    handle = null;
    if (dead) return;
    if (state === 'update' && remembered) notify(remembered.serial, remembered.tag); else notify(me);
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
    start() { dead = false; initialPending = true; schedule(powerUp ? rnd(p().initial) : 0); },
    stop() { dead = true; if (handle) timers.clearTimeout(handle); handle = null; },
    wrap(frame) {
      if (initialPending && !dead) { if (handle) timers.clearTimeout(handle); handle = null; expire(); }
      const t = timer.value();
      const buf = buildWrapper({ key: backboneKey, seq: t, serial: me, tag: nextTag(t), inner: frame });
      markOwn(buf);
      if (state === 'periodic') schedulePeriodic();
      return buf;
    },
    receive(buf) {
      const b = bytes(buf);
      const service = b.length >= 4 ? (b[2] << 8) | b[3] : 0;
      if (service === SERVICE.WRAPPER) {
        const w = parseWrapper(b);
        if (!w || w.sessionId !== 0) return { kind: 'drop', reason: 'format' };
        const inner = openWrapper(w, backboneKey);
        if (!inner) return { kind: 'drop', reason: 'mac' };
        if (inner[2] !== 0x05) return { kind: 'drop', reason: 'format' };
        const e = classify(w.seq);
        if (e === 4) { outdated(w.serial, w.tag); return { kind: 'drop', reason: 'outdated', event: 'E08' }; }
        if (e === 1) timer.update(w.seq);
        if (e <= 2 && state === 'periodic') schedulePeriodic();
        return { kind: 'frame', frame: inner, event: `E0${e + 4}` };
      }
      if (service === SERVICE.TIMER_NOTIFY) {
        const n = openTimerNotify(b, backboneKey);
        if (!n) return { kind: 'drop', reason: 'mac' };
        const e = classify(n.timer);
        if (e === 1) timer.update(n.timer);
        if (e <= 2) { keeper = false; remembered = null; state = 'periodic'; schedulePeriodic(); }
        if (e === 4) outdated(n.serial, n.tag);
        return { kind: 'notify', event: `E0${e}` };
      }
      return { kind: 'drop', reason: 'format' };
    },
    isOwn(buf) {
      const h = hex(buf);
      const t = now();
      const i = own.findIndex((x) => x.h === h && t - x.ts <= OWN_MS);
      if (i < 0) return false;
      own.splice(i, 1);
      return true;
    },
    info: () => ({ timer: timer.value(), state: state === 'periodic' ? 'SCHED_PERIODIC' : 'SCHED_UPDATE', keeper }),
  };
}

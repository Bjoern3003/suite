import crypto from 'node:crypto';
import { createRfOnline, couplerSecureOf, secureBidirOf } from './rf-online.js';
import { openProxyWhiteList, proxiesOnPath } from './proxy-white.js';
import { isRfMultiPath } from '../../core/rf-path.js';
import { localOfLink } from './program-target.js';
import { createDeviceSession, PROGRAM_SESSION_TIMING, ProgModeError } from '../../../shared/core/prog-mode.js';
import { createApduCache, effectiveApdu, etsInterfaceApdu, wayCap, APDU_STD, APDU_MAX } from '../../../shared/core/apdu.js';
import { discoverWayPath, readDeviceApdu } from '../../../shared/core/apdu-discover.js';
import { maskHasLongApdu } from '../../core/load-run.js';
import { parseAddress } from '../../../shared/core/line-scan.js';
import { BusError } from './bus.js';
import { openToolLink, guardLink, forTarget } from './tool-link.js';
import { secureLink } from './secure-link.js';
import { etsWayInfo } from './program.js';
import { createRouterEts, sourceSegmentKnown, projectCouplersOf } from './router-ets.js';
import { segmentCouplersOf } from './segment-couplers.js';

export class OnlineError extends Error {
  constructor(status, code, extra = {}) { super(code); this.status = status; this.code = code; this.extra = extra; }
}

export const OBJECT_TYPE_PID = 1;
export const SYSTEM_OBJECT_TYPE_MAX = 99;
export const ALLOWED_SYSTEM_OBJECT_TYPES = Object.freeze(new Set([13]));
export const isForbiddenObjectType = (type) => type <= SYSTEM_OBJECT_TYPE_MAX && !ALLOWED_SYSTEM_OBJECT_TYPES.has(type);
const NO_INTERFACE_OBJECT = -1;
export const DEVICE_OBJECT_INDEX = 0;
const DATA_MAX = APDU_MAX - 3;
export const TOKEN_BYTES = 24;
export const ONLINE_MODES = Object.freeze(['ConnectionOriented', 'ConnectionLess']);
export const HEARTBEAT_MS = 1500;
export const ONLINE_LIMITS = Object.freeze({ callsPerSecond: 100, calls: 100000, connectsPerSecond: 5, effects: 20000 });
export const EFFECT_WAIT_MS = 45000;
export const TTL_MS = 15000;
const END_WAIT_MS = 3000;
const SECURE_CODES = new Set(['secureNoSync', 'secureApduTooSmall']);
const BUS_OPS = new Set(['connect', 'disconnect', 'invokeFunctionProperty', 'readFunctionProperty']);
const LOCAL_OPS = new Set(['getMaxApduLength', 'isCanceled', 'writeEffect']);
const DEFERRED_OPS = new Set(['readProperty', 'writeProperty']);

const hashOf = (token) => crypto.createHash('sha256').update(String(token)).digest('hex');
const upTo = (p, ms) => new Promise((resolve) => { const t = setTimeout(resolve, ms); t.unref?.(); Promise.resolve(p).then(() => { clearTimeout(t); resolve(); }, () => { clearTimeout(t); resolve(); }); });
const isByte = (v) => Number.isInteger(v) && v >= 0 && v <= 255;

export function createOnlineService({ bus, timing = {}, newId = () => crypto.randomBytes(12).toString('base64url'), ttlMs = TTL_MS, watchMs = 1000, now = () => Date.now(), reserved = null, fixedOf = null, multicastOf = null, telegramLog = null,
  secureOf = null, interfaceLink = null, routerApdu = null, routerEts: sharedRouterEts = null, lineKnown = null, deviceAt = null, segmentCouplers = null, rememberApdu = null, limits = {}, maxWay = null, rfOf = null, proxiesOf = null } = {}) {
  const busOf = typeof bus === 'function' ? bus : () => bus;
  const L = { ...ONLINE_LIMITS, ...limits };
  const sessions = new Map();
  const byToken = new Map();
  const apduCaches = new Map();
  const apduCache = (key) => { if (!apduCaches.has(key)) apduCaches.set(key, createApduCache({ now })); return apduCaches.get(key); };
  const busy = () => sessions.size > 0;
  const within = (s, fn) => (s.action?.within ? s.action.within(fn) : fn());

  function gate(address = null, forIa = address) {
    if (busy()) throw new OnlineError(409, 'busy');
    const b = busOf(null, forIa);
    const target = b.status(undefined, { forIa }).target;
    if (!target) throw new OnlineError(409, 'none');
    return b;
  }

  async function start({ project = null, address, mode = 'ConnectionOriented', mask = null } = {}) {
    if (!ONLINE_MODES.includes(mode)) throw new OnlineError(400, 'invalid');
    if (mode === 'ConnectionLess') throw new OnlineError(409, 'connectionLessUnsupported');
    const ia = parseAddress(address);
    if (ia === null) throw new OnlineError(400, 'invalid');
    const forIa = forTarget(address, fixedOf?.(typeof project === 'string' && project ? project : null) ?? null, multicastOf?.(typeof project === 'string' && project ? project : null) ?? null, typeof project === 'string' && project ? project : null);
    const b = gate(address, forIa);
    let id;
    do id = newId(); while (sessions.has(id));
    const token = crypto.randomBytes(TOKEN_BYTES).toString('base64url');
    const s = { id, hash: hashOf(token), project: typeof project === 'string' ? project : null, address, ia, mode, mask: Number.isInteger(mask) ? mask : null, b, state: 'running', ac: new AbortController(), connectStamps: [], ended: false, canceled: false, failed: null, seen: now(), startedAt: new Date().toISOString(),
      lease: null, guard: null, link: null, source: null, session: null, secure: false, sec: null, action: null, watch: null, chain: Promise.resolve(), objectTypes: new Map(), stamps: [], total: 0, apdu: null, ending: null,
      effects: { taken: 0, ready: null, wait: null } };
    sessions.set(id, s);
    byToken.set(s.hash, s);
    try {
      s.action = telegramLog ? telegramLog.begin({ kind: 'online-function', device: address, project: s.project, mode }) : null;
      await within(s, async () => {
        s.lease = await b.acquire({ forIa, signal: s.ac.signal });
        const opened = await openToolLink(b, { reserved, project: s.project });
        s.source = opened.source;
        s.guard = guardLink(opened.link, s.ac.signal);
        s.link = interfaceLink ? await interfaceLink(opened.link, s.guard.signal).catch((e) => { if (s.guard.signal.aborted) throw e; return opened.link; }) : opened.link;
      });
      if (s.ended) throw new OnlineError(409, 'ended');
      s.watch = setInterval(() => watchSession(s), watchMs);
      s.watch.unref?.();
    } catch (e) {
      await end(s, 'failed', e);
      throw e;
    }
    return { id: s.id, token, source: s.source };
  }

  function watchSession(s) {
    if (s.ended) return;
    if (now() - s.seen > ttlMs) { end(s, 'expired').catch(() => {}); return; }
    if (s.guard?.failure() && !s.failed) lose(s, s.guard.failure());
  }
  function lose(s, err) {
    s.failed = { code: err instanceof BusError ? err.code : 'closed', detail: err?.detail ?? '' };
    s.state = 'lost';
    s.action?.result({ result: 'error', error: err });
    const session = s.session;
    s.session = null;
    s.apdu = null;
    session?.close().catch(() => {});
  }

  function end(s, reason = 'ended', error = null) {
    if (s.ending) return s.ending;
    s.ended = true;
    s.state = 'ended';
    sessions.delete(s.id);
    byToken.delete(s.hash);
    clearInterval(s.watch);
    s.effects.wait?.reject(new OnlineError(410, 'ended'));
    s.effects.ready = null;
    s.ending = within(s, async () => {
      s.ac.abort();
      await upTo(s.chain, END_WAIT_MS);
      try { await s.session?.close(); } catch { }
      s.session = null;
      try { await s.rf?.release(); } catch { }
      if (s.white) { const w = s.white; s.white = null; await w.close().catch(() => {}); }
      try { s.sec?.finish(); } catch { }
      s.guard?.stop();
      s.lease?.release();
      try {
        if (reason === 'failed' && error) s.action?.end({ result: 'error', error });
        else s.action?.end(s.failed ? undefined : { result: reason === 'expired' ? 'cancelled' : 'ok' });
      } catch { }
    });
    return s.ending;
  }

  const routerEts = sharedRouterEts ?? createRouterEts({ routerApdu });

  async function discoverWay(s) {
    const link = s.link;
    try {
      const sourceKnown = sourceSegmentKnown(link, s.project, lineKnown);
      const path = await discoverWayPath({ link, ia: s.ia, cache: apduCache(s.b.status().target?.key ?? ''), timing: timing.session ?? {}, signal: s.guard.signal, ets: routerEts(s.project), sourceKnown, segmentCouplers: segmentCouplersOf(segmentCouplers, s.project), projectCouplers: projectCouplersOf(deviceAt, s.project, link) });
      const cap = wayCap(typeof maxWay === 'function' ? maxWay() : maxWay);
      const { way, info } = etsWayInfo(path, link, cap);
      const eff = effectiveApdu({ interface: info.interface, device: null, couplers: path.couplers.filter((c) => c.ignored !== true), pathKnown: path.pathKnown, maxWay: cap });
      return { offer: way, info: { ...info, pathVia: path.pathVia ?? null, limiter: eff.limiter } };
    } catch (e) {
      if (s.guard.signal.aborted || e?.name === 'AbortError' || e?.code === 'closed') throw e;
      return { offer: APDU_STD, info: { way: null, wayKnown: false, interface: null, interfaceVia: null, limiter: null, couplers: [] } };
    }
  }

  async function proxyWhite(s) {
    if (typeof proxiesOf !== 'function' || !s.project) return null;
    let proxies = [];
    try { proxies = proxiesOf(s.project) ?? []; } catch { proxies = []; }
    const segments = segmentCouplersOf(segmentCouplers, s.project);
    if (!proxiesOnPath(s.link?.ia, s.ia, proxies, segments).length) return null;
    let l = s.link;
    if (typeof interfaceLink === 'function') { try { l = await interfaceLink(s.link, s.guard.signal); } catch (e) { if (s.guard.signal.aborted) throw e; } }
    try {
      return await openProxyWhiteList({ link: l, target: s.ia, proxies, segmentCouplers: segments, broadcast: false, signal: s.guard.signal, maxWay,
        timing: { ...(timing.session ?? {}), secureSyncMs: timing.secureSyncMs, secureSyncGapMs: timing.secureSyncGapMs, secureNow: timing.secureNow } });
    } catch (e) { if (s.guard.signal.aborted || e?.name === 'AbortError') throw e; return null; }
  }

  const sessionTiming = () => ({ ...PROGRAM_SESSION_TIMING, ...(timing.session ?? {}) });
  const reportedApdu = (s) => s.session.maxApdu();

  async function connect(s) {
    if (s.session && !s.session.isClosed()) return { maxApdu: reportedApdu(s) };
    if (s.session) { const old = s.session; s.session = null; await old.close().catch(() => {}); }
    bumpConnect(s);
    const way = await discoverWay(s);
    if (s.ended) throw new OnlineError(410, 'ended');
    const access = secureOf && s.project ? secureOf(s.project, s.address) : null;
    if (access) {
      const wayLink = { ...s.link, maxApdu: Math.min(way.offer, etsInterfaceApdu(s.link.maxApdu, s.link.routing === true) ?? way.offer) };
      s.sec = secureLink(wayLink, { ia: s.ia, access: access.access, timing: { secureSyncMs: timing.secureSyncMs, secureSyncGapMs: timing.secureSyncGapMs, secureNow: timing.secureNow }, maxWay });
    }
    if (!s.white) s.white = await proxyWhite(s);
    if (s.rf === undefined) {
      let ctx = null;
      try { ctx = typeof rfOf === 'function' && s.project ? rfOf(s.project, s.address, localOfLink(s.link)) : null; } catch { ctx = null; }
      const slow = isRfMultiPath(ctx) && ctx.slow === true;
      s.rf = createRfOnline({ link: s.link, ctx, ia: s.ia, timing: sessionTiming(), signal: s.guard.signal, couplerSecure: couplerSecureOf(ctx, { timing, maxWay }),
        ...(access && slow ? { bidir: secureBidirOf({ securedLink: () => s.sec?.link, ia: s.ia, timing: { ...sessionTiming(), ...timing }, signal: s.guard.signal }) } : {}) });
    }
    if (s.rf) await s.rf.connect({ secure: !!access, onPress: (on) => { s.waitPress = on; } });
    let session;
    let device = null;
    try {
      if (access) {
        session = createDeviceSession({ link: s.sec.link, ia: s.ia, own: s.sec.link.ia, timing: sessionTiming(), repeats: 3, signal: s.guard.signal });
        await session.open();
        if (s.ended) throw new OnlineError(410, 'ended');
        s.secure = true;
      } else {
        session = createDeviceSession({ link: s.link, ia: s.ia, own: s.link.ia, timing: sessionTiming(), maxApdu: APDU_STD, repeats: 3, signal: s.guard.signal });
        await session.open();
        const mask = await session.deviceDescriptor();
        if (s.ended) throw new OnlineError(410, 'ended');
        if (mask === null || mask === undefined) throw new ProgModeError('noReply');
        if (mask === 0xffff) throw new OnlineError(409, 'secureUnsupported');
        if (s.mask !== null && mask !== s.mask) throw new OnlineError(409, 'wrongDevice', { found: mask.toString(16).toUpperCase().padStart(4, '0'), expected: s.mask.toString(16).toUpperCase().padStart(4, '0') });
        device = maskHasLongApdu(mask) ? await readDeviceApdu(session, mask) : null;
        if (s.ended) throw new OnlineError(410, 'ended');
        if (device !== null) session.setMaxApdu(Math.min(device, way.offer));
        s.secure = false;
      }
    } catch (e) {
      try { await session?.close(); } catch { }
      s.sec?.finish();
      s.sec = null;
      throw e instanceof ProgModeError && !access ? await secureHint(s, e) : e;
    }
    if (s.ended) { await session.close().catch(() => {}); throw new OnlineError(410, 'ended'); }
    s.session = session;
    s.objectTypes.clear();
    s.apdu = { device, used: session.maxApdu() };
    s.lastApdu = s.apdu.used;
    s.action?.device('apdu', { device: s.address, interface: way.info.interface ?? 'unknown', interfaceVia: way.info.interfaceVia ?? '-', way: way.info.way ?? 'unknown', wayKnown: way.info.wayKnown ? 1 : 0,
      pathVia: way.info.pathVia ?? 'address',
      couplers: way.info.couplers.length ? way.info.couplers.map((c) => `${c.address}=${c.ignored ? 'ignored' : `${c.apdu ?? 'unknown'}${c.source === 'standard' ? 'std' : c.source === 'device' ? 'dev' : ''}`}`).join(',') : '-', ignored: way.info.ignored?.length ? way.info.ignored.map((c) => c.address).join(',') : '-', offer: way.offer, used: session.maxApdu(), secure: s.secure ? 1 : 0 });
    if (!access && rememberApdu && s.project) { try { rememberApdu(s.project, s.address, { ...way.info, device, used: session.maxApdu() }); } catch { } }
    return { maxApdu: reportedApdu(s) };
  }

  async function secureHint(s, err) {
    if (!['noReply', 'refused', 'closed'].includes(err.code) || s.ended || s.guard?.failure()) return err;
    const probe = createDeviceSession({ link: s.link, ia: s.ia, own: s.link.ia, timing: sessionTiming(), repeats: 1, signal: s.guard.signal });
    try { await probe.open(); return (await probe.deviceDescriptor()) === 0xffff ? new OnlineError(409, 'secureUnsupported') : err; } catch { return err; } finally { await probe.close().catch(() => {}); }
  }

  function bumpConnect(s) {
    const t = now();
    s.connectStamps = s.connectStamps.filter((x) => t - x < 1000);
    if (s.connectStamps.length >= L.connectsPerSecond) throw new OnlineError(429, 'rateLimit');
    s.connectStamps.push(t);
  }

  async function disconnect(s) {
    if (s.session) bumpConnect(s);
    const session = s.session;
    s.session = null;
    s.apdu = null;
    if (session) { try { await session.close(); } catch { } }
    if (session && s.sec && s.rf) { try { await s.rf.end(); } catch { } }
    if (s.white) { const w = s.white; s.white = null; await w.close().catch(() => {}); }
    s.sec?.finish();
    s.sec = null;
    s.secure = false;
    return {};
  }

  function failure(s, e) {
    if (e instanceof OnlineError) return e;
    if (s.guard?.failure() && !s.failed) lose(s, s.guard.failure());
    if (s.failed) return new OnlineError(502, 'connectionLost', { detail: s.failed.code });
    if (s.ended) return new OnlineError(410, 'ended');
    if (e instanceof ProgModeError) {
      if (s.session?.isClosed()) { const old = s.session; s.session = null; s.apdu = null; old.close().catch(() => {}); }
      switch (e.code) {
        case 'noReply': return new OnlineError(504, 'noReply');
        case 'closed': return new OnlineError(502, 'closed');
        case 'blockTooLong': return new OnlineError(400, 'frameTooLong', { max: DATA_MAX });
        case 'unsupported': case 'refused': case 'verify': return new OnlineError(502, 'refused');
        default: return SECURE_CODES.has(e.code) ? new OnlineError(409, e.code, e.params ?? {}) : new OnlineError(502, 'busError', { detail: e.code });
      }
    }
    if (e instanceof BusError) return new OnlineError(e.code === 'timeout' ? 504 : 502, 'busError', { detail: e.code });
    if (e?.name === 'AbortError') return new OnlineError(502, 'connectionLost');
    return new OnlineError(500, 'internal');
  }

  function serial(s, fn) {
    const p = s.chain.then(async () => {
      if (s.ended) throw new OnlineError(410, 'ended');
      if (s.guard?.failure() && !s.failed) lose(s, s.guard.failure());
      if (s.failed) throw new OnlineError(502, 'connectionLost', { detail: s.failed.code });
      try { return await fn(); } catch (e) { throw failure(s, e); }
    });
    s.chain = p.catch(() => {});
    return p;
  }

  function bump(s) {
    const t = now();
    s.stamps = s.stamps.filter((x) => t - x < 1000);
    if (s.stamps.length >= L.callsPerSecond || s.total >= L.calls) throw new OnlineError(429, 'rateLimit');
    s.stamps.push(t);
    s.total++;
  }

  async function checkTarget(s, object, pid) {
    if (object === DEVICE_OBJECT_INDEX) throw new OnlineError(403, 'forbiddenTarget', { object, pid, reason: 'type', type: 0 });
    let type = s.objectTypes.get(object);
    if (type === undefined) {
      const raw = await s.session.readProp(OBJECT_TYPE_PID, object);
      type = raw === null ? NO_INTERFACE_OBJECT : raw.length >= 2 ? (raw[0] << 8) | raw[1] : null;
      s.objectTypes.set(object, type);
    }
    if (type === null) throw new OnlineError(403, 'forbiddenTarget', { object, pid, reason: 'objectType' });
    if (type !== NO_INTERFACE_OBJECT && isForbiddenObjectType(type)) throw new OnlineError(403, 'forbiddenTarget', { object, pid, reason: 'type', type });
  }

  async function functionProperty(s, state, args) {
    if (!Array.isArray(args) || args.length !== 3) throw new OnlineError(400, 'invalid');
    const [object, pid, data] = args;
    if (!isByte(object) || !isByte(pid) || !Array.isArray(data) || !data.every(isByte)) throw new OnlineError(400, 'invalid');
    if (!s.session) throw new OnlineError(409, 'notConnected');
    bump(s);
    if (data.length > DATA_MAX) throw new OnlineError(400, 'frameTooLong', { max: DATA_MAX });
    await checkTarget(s, object, pid);
    const out = await s.session.functionPropertyRaw(object, pid, data, { state, reply: 'required', noApduCheck: true, ...(timing.replyMs !== undefined && { replyMs: timing.replyMs }) });
    if (out === null) throw new ProgModeError('noReply');
    return { bytes: [...out] };
  }

  function takeEffect(s, args) {
    const f = s.effects;
    if (args?.length !== 1 || !Number.isInteger(args[0]) || args[0] < 1) throw new OnlineError(400, 'invalid');
    if (args[0] !== f.taken + 1 || f.wait) throw new OnlineError(409, 'effectNumber');
    if (args[0] > L.effects) throw new OnlineError(429, 'rateLimit');
    if (f.ready) { const r = f.ready; f.ready = null; f.taken++; return r; }
    return new Promise((resolve, reject) => {
      const done = (fn) => (v) => { clearTimeout(timer); f.wait = null; fn(v); };
      const timer = setTimeout(() => { end(s, 'expired').catch(() => {}); }, timing.effectWaitMs ?? EFFECT_WAIT_MS);
      timer.unref?.();
      f.wait = { resolve: done(resolve), reject: done(reject) };
    });
  }
  function putEffect(s, n, effect) {
    const f = s.effects;
    if (n !== f.taken + 1 || f.ready) throw new OnlineError(409, 'effectNumber');
    s.seen = now();
    if (f.wait) { f.taken++; f.wait.resolve({ effect }); } else f.ready = { effect };
  }

  async function logged(s, op, args, fn) {
    const f = Array.isArray(args) ? { object: args[0], pid: args[1], bytes: Array.isArray(args[2]) ? args[2].length : undefined } : {};
    try {
      const r = await fn();
      s.action?.device('online-call', { op, ...f, reply: r.bytes?.length });
      return r;
    } catch (e) {
      s.action?.device('online-call', { op, ...f, error: e instanceof OnlineError ? e.code : e?.code ?? 'error' });
      throw e;
    }
  }

  async function call(token, op, args) {
    const s = typeof token === 'string' && token ? byToken.get(hashOf(token)) : null;
    if (!s || s.ended) throw new OnlineError(401, 'unauthorized');
    s.seen = now();
    if (typeof op !== 'string') throw new OnlineError(400, 'invalid');
    if (DEFERRED_OPS.has(op)) throw new OnlineError(400, 'unsupported');
    if (LOCAL_OPS.has(op)) {
      if (op === 'isCanceled') return { canceled: s.canceled };
      if (op === 'writeEffect') return takeEffect(s, args);
      if (s.guard?.failure() && !s.failed) lose(s, s.guard.failure());
      if (s.failed) throw new OnlineError(502, 'connectionLost', { detail: s.failed.code });
      if (!s.session) throw new OnlineError(409, 'notConnected');
      return { maxApdu: reportedApdu(s) };
    }
    if (!BUS_OPS.has(op)) throw new OnlineError(403, 'forbiddenOp');
    switch (op) {
      case 'connect': return serial(s, () => within(s, () => connect(s)));
      case 'disconnect': return serial(s, () => within(s, () => disconnect(s)));
      case 'invokeFunctionProperty': return serial(s, () => within(s, () => logged(s, op, args, () => functionProperty(s, false, args))));
      default: return serial(s, () => within(s, () => logged(s, op, args, () => functionProperty(s, true, args))));
    }
  }

  const get = (id) => (typeof id === 'string' ? sessions.get(id) ?? null : null);
  const view = (s) => ({ id: s.id, state: s.state, address: s.address, mode: s.mode, connected: !!s.session, waitPress: s.waitPress === true, canceled: s.canceled, startedAt: s.startedAt, source: s.source, maxApdu: s.session ? reportedApdu(s) : (s.lastApdu ?? null), ...(s.failed && { error: s.failed }) });

  return {
    start, get, view, call, busy,
    busyFor: (prj) => [...sessions.values()].some((s) => s.project === prj),
    knows: (token) => typeof token === 'string' && byToken.has(hashOf(token)),
    heartbeat(id) { const s = get(id); if (s) s.seen = now(); return s; },
    cancel(id) { const s = get(id); if (s) s.canceled = true; return s; },
    effect(id, n, effect) { const s = get(id); if (s) putEffect(s, n, effect); return s; },
    end: (id) => { const s = get(id); return s ? end(s, 'ended').then(() => s) : Promise.resolve(null); },
    cancelAll: () => Promise.all([...sessions.values()].map((s) => end(s, 'ended'))),
    timing: { ttlMs, watchMs, heartbeatMs: HEARTBEAT_MS },
  };
}

import crypto from 'node:crypto';
import { createImportJobs } from '../../../shared/core/import-jobs.js';
import { scanLine, switchProgModeAccess, parseAddress } from '../../../shared/core/line-scan.js';
import { blinkProgMode, setProgMode as setProgModeOnce, createDeviceSession, PROG_TIMING, isSecureError } from '../../../shared/core/prog-mode.js';
import { readCurrentIp } from '../../core/ip-read.js';
import { readDeviceImage } from '../../core/device-read.js';
import { createApduCache } from '../../../shared/core/apdu.js';
import { createApduWay } from '../../../shared/core/apdu-discover.js';
import { createRouterEts, sourceSegmentKnown, projectCouplersOf } from './router-ets.js';
import { segmentCouplersOf } from './segment-couplers.js';
import { extrasOnScanConnection, compareGroupLinks } from '../../../shared/core/device-info.js';
import { decodeImageTables } from '../../../shared/core/reconstruct-memory.js';
import { gaAddressText } from '../../core/group-monitor.js';
import { etsVersion } from '../../../shared/core/format.js';
import { DeviceReadError } from '../../../shared/core/reconstruct-memory.js';
import { BusError } from './bus.js';
import { createOperationLinks } from './operation-links.js';
import { openToolLink, guardLink, forTarget } from './tool-link.js';
import { TUNNEL_FEATURE } from '../../../shared/core/knxip-tunnel.js';
import { normalizeApdu } from '../../../shared/core/apdu.js';
import { secureLink, SecureOpenError } from './secure-link.js';
import { createRfOnline, couplerSecureOf, secureBidirOf } from './rf-online.js';
import { openProxyWhiteList, proxiesOnPath } from './proxy-white.js';
import { isRfMultiPath } from '../../core/rf-path.js';
import { localOfLink } from './program-target.js';
import { createInterfaceLast, interfaceIds } from './interface-apdu-last.js';

export class DeviceError extends Error {
  constructor(status, code) { super(code); this.status = status; this.code = code; }
}

export { parseAddress };

export const INTERFACE_LIMIT_MS = 5000;
export const FEATURE_LIMIT_MS = 3500;
export const FEATURE_BUDGET_MS = 6000;
const FEATURE_MAX_APDU = TUNNEL_FEATURE.MAX_APDU_LENGTH;
export const BLINK_TIMING = { ...PROG_TIMING, restoreTries: 6, restoreWaitMs: 1500 };
export const QUIET_WAIT_MS = 3000;
export function createDeviceService({ bus, buses = null, chosenKey = null, ignoreProgMode = null, timing = {}, newId = () => crypto.randomBytes(12).toString('base64url'), ttlMs = 6000, watchMs = 1000, now = () => Date.now(), interfaceProbe = null, interfaceSecure = null, interfaceLast = null, reserved = null, telegramLog = null, secureOf = null, maxWay = null, routerApdu = null, routerEts: sharedRouterEts = null, lineKnown = null, deviceAt = null, segmentCouplers = null, fixedOf = null, multicastOf = null, rfOf = null, proxiesOf = null } = {}) {
  const segmentsFor = (project) => segmentCouplersOf(segmentCouplers, project);
  const logged = (meta, fn) => (telegramLog ? telegramLog.run(meta, fn) : fn(null));
  const fnOf = (x) => (typeof x === 'function' ? x : () => x);
  const operations = createOperationLinks({ now });
  const busOf = fnOf(bus);
  const busFor = (from) => (typeof from === 'string' && buses && Object.hasOwn(buses, from) && buses[from] ? fnOf(buses[from]) : busOf);
  const jobs = createImportJobs({ newId });
  const apduCaches = new Map();
  const routerEts = sharedRouterEts ?? createRouterEts({ routerApdu });
  const apduCache = (key) => { if (!apduCaches.has(key)) apduCaches.set(key, createApduCache({ now })); return apduCaches.get(key); };
  let last = null;
  let lastRead = null;
  let lastInfo = null;
  let short = 0;
  const blinking = () => !!last && last.state === 'running';
  const blinkingIas = () => (blinking() ? [last.meta.ia].filter(Number.isInteger) : []);
  let quietCount = 0;
  async function quiet(fn) {
    if (!blinking()) return fn();
    if (quietCount++ === 0) last.meta.held = false;
    try {
      const until = now() + QUIET_WAIT_MS;
      while (blinking() && last.meta.held !== true && now() < until) await new Promise((r) => { setTimeout(r, 5); });
      return await fn();
    } finally { quietCount--; }
  }
  const progModeIgnored = () => { try { return typeof ignoreProgMode === 'function' ? [...(ignoreProgMode() ?? [])] : blinkingIas(); } catch { return blinkingIas(); } };
  const reading = () => !!lastRead && lastRead.state === 'running';
  const infoRunning = () => !!lastInfo && lastInfo.state === 'running';
  const busy = () => blinking() || reading() || infoRunning() || short > 0;

  function gate(address, project = null, from = null, key = null) {
    const ia = parseAddress(address);
    if (ia === null) throw new DeviceError(400, 'invalid');
    if (busy()) throw new DeviceError(409, 'busy');
    const forIa = forTarget(address, fixedOf?.(project) ?? null, multicastOf?.(project) ?? null, project);
    const b = busFor(from)(key, forIa);
    const target = key ?? b.status(undefined, { forIa }).target;
    if (!target) throw new DeviceError(409, 'none');
    return { ia, b, forIa };
  }

  async function readState(link, ia, address, { application = false, search = true, signal = null, secure = false } = {}) {
    const r = await scanLine({ line: '0.0', targets: [ia], link, status: true, application, details: true, progModeSearch: search, ignoreProgMode: progModeIgnored, timing, signal });
    const d = r.found[0];
    const reachable = d.state === 'read';
    if (reachable && d.mask === 0xffff && !secure) throw new DeviceError(409, 'secureUnsupported');
    return { address, reachable, mask: d.mask, manufacturer: d.manufacturer, serial: d.serial, access: d.mask === null ? null : switchProgModeAccess(d.mask),
      progMode: d.progMode, loadState: d.loadState, loadSource: d.loadSource ?? null, runState: d.runState, systemState: d.systemState ?? null, memoryApp: d.memoryApp ?? null, error: d.error,
      conflict: d.conflict ?? null, progModeDevices: r.progModeDevices ?? [],
      ...(application && { application: d.application ?? null, orderInfo: d.orderInfo ?? null, hardwareType: d.hardwareType ?? null }) };
  }

  async function withLease(b, project, fn, logMeta = { kind: 'device' }) {
    short++;
    try {
      return await logged({ ...logMeta, project }, async () => {
        let lease = null;
        let guard = null;
        try {
          lease = await b.acquire({ forIa: forTarget(logMeta.device ?? null, fixedOf?.(project) ?? null, multicastOf?.(project) ?? null, project) });
          const opened = await openToolLink(b, { reserved, project });
          guard = guardLink(opened.link);
          try { const r = await fn(opened.link, guard.signal, opened.source); if (guard.failure()) throw guard.failure(); return { ...r, source: opened.source }; } catch (e) { throw guard.failure() ?? e; }
        } finally {
          guard?.stop();
          lease?.release();
        }
      });
    } finally {
      short--;
    }
  }

  async function securedBase(link, project, address, ia, signal) {
    const t = project && address ? secureOf?.(project, address) : null;
    if (!t) return { link, over: (l) => l, finish() {}, reset: false };
    let l = link;
    try { l = await linkWithInterface(link, signal, { quick: true }); } catch (e) { if (signal?.aborted) throw e; }
    const sec = secureLink(l, { ia, access: t.access, timing: { secureSyncMs: timing.secureSyncMs, secureSyncGapMs: timing.secureSyncGapMs, secureNow: timing.secureNow }, maxWay });
    const over = sec.over;
    sec.over = (next) => over({ ...next, maxApdu: l.maxApdu ?? next.maxApdu, maxApduVia: l.maxApduVia ?? next.maxApduVia });
    return sec;
  }
  async function rfPrepare(link, project, address, ia, signal, onPress, { short = false, secure = false, securedLink = null } = {}) {
    if (typeof rfOf !== 'function' || !project || !address) return null;
    let ctx = null;
    try { ctx = rfOf(project, address, localOfLink(link)); } catch { ctx = null; }
    const slow = isRfMultiPath(ctx) && ctx.slow === true;
    const rf = createRfOnline({ link, ctx, ia, timing, signal, couplerSecure: couplerSecureOf(ctx, { timing, maxWay }), ...(secure && slow && securedLink ? { bidir: secureBidirOf({ securedLink, ia, timing, signal }) } : {}) });
    if (!rf) return null;
    try {
      const r = await rf.connect({ onPress, patient: !short, secure });
      if (short && rf.wait && !r.connected && !secure) throw new DeviceError(409, 'rfSemiUnreachable');
    } catch (e) { await rf.release().catch(() => {}); throw e; }
    return rf;
  }
  async function proxyWhite(link, project, ia, signal) {
    if (typeof proxiesOf !== 'function' || !project) return null;
    let proxies = [];
    try { proxies = proxiesOf(project) ?? []; } catch { proxies = []; }
    const segments = segmentsFor(project);
    if (!proxiesOnPath(link?.ia, ia, proxies, segments).length) return null;
    let l = link;
    try { l = await linkWithInterface(link, signal, { quick: true }); } catch (e) { if (signal?.aborted) throw e; }
    try {
      return await openProxyWhiteList({ link: l, target: ia, proxies, segmentCouplers: segments, broadcast: false, signal, maxWay,
        timing: { ...(timing.session ?? {}), secureSyncMs: timing.secureSyncMs, secureSyncGapMs: timing.secureSyncGapMs, secureNow: timing.secureNow } });
    } catch (e) { if (signal?.aborted || e?.name === 'AbortError') throw e; return null; }
  }
  async function secured(link, project, address, ia, signal, onPress, opts = {}) {
    const sec = await securedBase(link, project, address, ia, signal);
    const secureOn = sec.link !== link;
    let rf = null;
    let white = null;
    try {
      white = await proxyWhite(link, project, ia, signal);
      rf = await rfPrepare(link, project, address, ia, signal, onPress, { ...opts, secure: !!(project && address && secureOf?.(project, address)), securedLink: secureOn ? sec.link : null });
    } catch (e) { await white?.close().catch(() => {}); sec.finish(); throw e; }
    const done = sec.finish;
    sec.finish = async () => {
      if (rf && secureOn) { try { await rf.end(); } catch { } }
      if (rf) await rf.release().catch(() => {});
      if (white) await white.close().catch(() => {});
      done.call(sec);
    };
    return sec;
  }
  async function secureHint(link, ia, err) {
    if (err?.code === 'unsupported' && String(err.detail).toUpperCase() === 'FFFF') return new DeviceError(409, 'secureUnsupported');
    if (!(err && ['noReply', 'refused', 'closed'].includes(err.code) && !(err instanceof SecureOpenError))) return err;
    const s = createDeviceSession({ link, ia, timing, repeats: 1 });
    try { await s.open(); return (await s.deviceDescriptor()) === 0xffff ? new DeviceError(409, 'secureUnsupported') : err; } catch { return err; } finally { await s.close().catch(() => {}); }
  }

  function check(address, { application = false, project = null, from = null } = {}) {
    const { ia, b } = gate(address, project, from);
    return withLease(b, project, async (link, signal) => {
      const sec = await secured(link, project, address, ia, signal, undefined, { short: true });
      try { return await readState(sec.link, ia, address, { application: !!application, signal, secure: sec.link !== link }); } finally { await sec.finish(); }
    }, { kind: application ? 'check-app' : 'check', device: address });
  }

  async function negotiateApdu(session, link, project, address, ia, b, signal, apduMax) {
    let n = 15;
    try {
      const mask = await session.deviceDescriptor();
      const fixed = Number.isInteger(mask) && mask < 0x0700;
      const pid = fixed ? null : await session.readProp(56, 0).catch(() => null);
      const dev = pid?.length === 2 ? normalizeApdu((pid[0] << 8) | pid[1]) : null;
      if (dev !== null) {
        const way = createApduWay({ link, cache: apduCache(b.status().target?.key ?? ''), timing, signal, now, maxWay, ets: routerEts.forRead(project), sourceKnown: sourceSegmentKnown(link, project, lineKnown), segmentCouplers: segmentsFor(project), projectCouplers: projectCouplersOf(deviceAt, project, link) });
        const rec = await way({ ia, mask, apduDevice: dev, apduFixed: false });
        n = Math.max(15, Math.min(rec?.way ?? 15, dev));
      }
    } catch (e) { if (signal?.aborted) throw e; n = 15; }
    if (Number.isInteger(apduMax)) n = Math.max(15, Math.min(n, apduMax));
    session.setMaxApdu(n);
  }
  function openSession(address, { project = null, from = null, apduMax = null } = {}) {
    const { ia, b } = gate(address, project, from);
    return new Promise((resolve, reject) => {
      let release = () => {};
      const stop = new Promise((r) => { release = r; });
      let handle = null;
      let opened = false;
      const done = withLease(b, project, async (link, signal, source) => {
        let plain = link;
        try { plain = await linkWithInterface(link, signal); } catch (e) { if (signal?.aborted) throw e; }
        const sec = await secured(plain, project, address, ia, signal, undefined, { short: true });
        const session = createDeviceSession({ link: sec.link, ia, timing, repeats: 1 });
        try {
          try { await session.open(); } catch (e) { throw sec.link !== plain ? e : await secureHint(plain, ia, e); }
          await negotiateApdu(session, sec.link, project, address, ia, b, signal, apduMax);
          let failure = null;
          handle = { session, ia, address, source: source ?? null, secure: sec.link !== plain, failure: () => failure, close: async () => { release(); await done.catch(() => {}); } };
          opened = true;
          resolve(handle);
          await Promise.race([stop, new Promise((r) => { signal?.addEventListener?.('abort', () => { failure = new DeviceError(502, 'closed'); r(); }, { once: true }); })]);
        } finally { await session.close().catch(() => {}); await sec.finish(); }
        return {};
      }, { kind: 'device-bus', device: address });
      done.then(() => { if (!opened) reject(new DeviceError(502, 'closed')); }, (e) => { if (!opened) reject(e); });
      done.catch(() => {});
    });
  }

  function readIp(address, { project = null, ext, index = null, from = null } = {}) {
    const { ia, b } = gate(address, project, from);
    return withLease(b, project, async (link, signal) => {
      const sec = await secured(link, project, address, ia, signal, undefined, { short: true });
      const session = createDeviceSession({ link: sec.link, ia, timing, repeats: 1 });
      try {
        await session.open();
        return { address, ip: await readCurrentIp(session, { ext, index }) };
      } catch (e) {
        throw sec.link !== link ? e : await secureHint(link, ia, e);
      } finally { await session.close().catch(() => {}); await sec.finish(); }
    }, { kind: 'read-ip', device: address });
  }

  function setProgMode(address, on, { project = null, from = null } = {}) {
    const { ia, b } = gate(address, project, from);
    return withLease(b, project, async (link, signal) => {
      const sec = await secured(link, project, address, ia, signal, undefined, { short: true });
      const secureOn = sec.link !== link;
      try {
        try { await setProgModeOnce({ ia, link: sec.link, on: !!on, timing }); } catch (e) { throw secureOn ? e : await secureHint(link, ia, e); }
        return await readState(sec.link, ia, address, { search: false, signal, secure: secureOn });
      } finally { await sec.finish(); }
    }, { kind: on ? 'progmode-on' : 'progmode-off', device: address });
  }

  function startBlink(address, { project = null, from = null } = {}) {
    const { ia, b, forIa } = gate(address, project, from);
    const meta = { address, ia, waitPress: false, phase: 'connecting', lit: null, original: null, restored: null, mask: null, access: null, startedAt: new Date().toISOString(), source: null, failure: null, seen: now() };
    const job = jobs.start(({ signal }) => logged({ id: job.id, kind: 'blink', device: address, project }, () => body(signal)));
    async function body(signal) {
      let lease = null;
      let watch = null;
      let sec = null;
      let first0 = null;
      let secureOn = false;
      try {
        lease = await b.acquire({ forIa, signal });
        const first = await openToolLink(b, { reserved, signal, project });
        first0 = first.link;
        meta.source = first.source;
        sec = await secured(first.link, project, address, ia, signal, (on) => { meta.waitPress = on; });
        secureOn = sec.link !== first.link;
        watch = setInterval(() => { if (now() - meta.seen > ttlMs) job.abort(); }, watchMs);
        watch.unref?.();
        return await blinkProgMode({
          ia, link: async () => { const l = (await openToolLink(b, { reserved, project })).link; return sec.over(l); }, signal, timing: { ...BLINK_TIMING, ...timing },
          hold: () => quietCount > 0,
          onState: (s) => {
            meta.phase = s.phase;
            meta.held = s.held === true;
            if ('lit' in s) meta.lit = s.lit;
            if (s.mask !== null && s.mask !== undefined) meta.mask = s.mask;
            if (s.access) meta.access = s.access;
            if (s.original !== null && s.original !== undefined) meta.original = s.original;
            if ('restored' in s) meta.restored = s.restored;
          },
        });
      } catch (err) {
        const e = first0 && !secureOn ? await secureHint(first0, ia, err) : err;
        if (!signal.aborted || (e && e.name !== 'AbortError')) {
          meta.failure = e instanceof BusError ? { code: e.code, detail: e.detail, ...(e.params && { params: e.params }) } : { code: e?.code ?? 'connect', detail: String(e?.detail ?? e?.message ?? e) };
        }
        if (e && 'restored' in e) meta.restored = e.restored;
        throw e;
      } finally {
        clearInterval(watch);
        await sec?.finish();
        lease?.release();
      }
    }
    job.meta = meta;
    last = job;
    return job;
  }

  const ifaceLast = interfaceLast ?? createInterfaceLast({ now });
  async function linkWithInterface(link, signal, { quick = false } = {}) {
    if (!link || link.interfaceChecked) return link;
    if (Number.isInteger(link.maxApdu) && link.maxApdu > 0) return link.maxApduVia ? link : { ...link, maxApduVia: 'dib' };
    if (!link.endpoint) return link;
    const key = link.endpoint.key ?? '';
    const cache = apduCache(key);
    const hit = cache.get('interface');
    if (hit !== undefined) return hit.apdu === null ? { ...link, interfaceChecked: true } : { ...link, maxApdu: hit.apdu, maxApduVia: hit.via, interfaceChecked: true };
    if (quick) return link;
    const ac = new AbortController();
    const onAbort = () => ac.abort();
    if (signal?.aborted) ac.abort(); else signal?.addEventListener('abort', onAbort, { once: true });
    const aborted = new Promise((resolve) => { if (ac.signal.aborted) resolve(null); else ac.signal.addEventListener('abort', () => resolve(null), { once: true }); });
    const step = async (make, ms) => {
      let timer;
      let late = false;
      const limit = new Promise((resolve) => { timer = setTimeout(() => { late = true; resolve(null); }, ms); timer.unref?.(); });
      try {
        const value = await Promise.race([Promise.resolve().then(make).catch(() => null), limit, aborted]);
        return { value, late };
      } finally { clearTimeout(timer); }
    };
    let found = null;
    let definitive = false;
    let late = false;
    let featureMute = false;
    let absent = false;
    let attempted = false;
    try {
      if (typeof link.feature === 'function' && link.tunnelVersion >= 2 && !ac.signal.aborted) {
        const fc = new AbortController();
        const stop = () => fc.abort();
        ac.signal.addEventListener('abort', stop, { once: true });
        attempted = true;
        const f = await step(() => link.feature(FEATURE_MAX_APDU, timing.featureMs ?? FEATURE_LIMIT_MS, { signal: fc.signal }), timing.featureBudgetMs ?? FEATURE_BUDGET_MS);
        fc.abort();
        ac.signal.removeEventListener('abort', stop);
        const r = f.value;
        featureMute = !r || f.late;
        const n = r && r.code === 0 && r.value?.length === 2 ? normalizeApdu((r.value[0] << 8) | r.value[1]) : null;
        if (n !== null) { found = { apdu: n, via: 'feature' }; definitive = true; } else if (f.late) late = true;
      }
      if (!found && interfaceProbe && !link.endpoint.cloud && !ac.signal.aborted) {
        attempted = true;
        const m = await step(async () => interfaceProbe(link.endpoint, { signal: ac.signal, ...(interfaceSecure && { secure: interfaceSecure(link.endpoint) }) }), timing.interfaceMs ?? INTERFACE_LIMIT_MS);
        const v = m.value;
        late = late || m.late;
        if (v && Number.isInteger(v.apdu)) { found = { apdu: v.apdu, via: 'mgmt' }; definitive = true; } else if (v && (v.reason === 'noProperty' || v.reason === 'refused') && !featureMute) { definitive = true; absent = v.reason === 'noProperty'; }
      }
    } finally {
      signal?.removeEventListener('abort', onAbort);
      if (late) ac.abort();
    }
    const stopped = signal?.aborted === true;
    const ids = interfaceIds(link.endpoint);
    if (!stopped && found) { cache.set('interface', found); ifaceLast.set(ids, found); }
    else if (!stopped && definitive) { cache.set('interface', { apdu: null }); if (absent) ifaceLast.forget(ids); }
    const out = { ...link, interfaceChecked: true, ...(late && { interfaceTimedOut: true }) };
    if (found) return { ...out, maxApdu: found.apdu, maxApduVia: found.via };
    if (stopped || definitive || !attempted) return out;
    const old = ifaceLast.get(ids);
    return old ? { ...out, maxApdu: old.apdu, maxApduVia: old.via, interfaceLast: true } : { ...out, interfaceSilent: true };
  }

  function startRead(address, model, { params = true, project = null, from = null, op = null, job: wish = null } = {}) {
    const id = op ? `${project ?? ''}|${op}` : null;
    const choice = id ? chosenKey?.(project, from) ?? null : null;
    const bound = operations.keyOf(id, choice);
    const { ia, b, forIa } = gate(address, project, from, bound);
    const first = id && !bound && b.autoFor?.({ forIa }) === true ? null : id ? bound ?? b.status(undefined, { forIa }).target?.key ?? null : null;
    const meta = { address, appId: model?.id ?? null, params: params !== false, startedAt: new Date().toISOString(), source: null, failure: null, from: busFor(from) !== busOf ? from : null };
    const job = jobs.start(({ progress, signal }) => logged({ id: job.id, kind: 'read-memory', device: address, app: model ? `${model.name ?? ''} ${etsVersion(model.version)}`.trim() : null, project, params: params !== false ? 1 : 0 }, () => body(progress, signal)), wish ?? {});
    async function body(progress, signal) {
      let lease = null;
      let guard = null;
      let sec = null;
      let plainLink = null;
      let secureOn = false;
      try {
        operations.bind(id, first, { choice, connected: operations.connected(id), active: true });
        lease = await b.acquire({ ...(first && { key: first }), forIa, signal });
        const opened = await openToolLink(b, { reserved, signal, project });
        meta.source = opened.source;
        operations.bind(id, first ?? b.holds?.(), { choice, active: true });
        guard = guardLink(opened.link, signal);
        plainLink = opened.link;
        const plain = await linkWithInterface(opened.link, guard.signal);
        sec = await secured(plain, project, address, ia, guard.signal, (on) => { meta.waitPress = on; });
        secureOn = sec.link !== plain;
        const link = sec.link;
        const image = await readDeviceImage({ ia, link, model, timing, progress, signal: guard.signal, params: params !== false, apdu: { cache: apduCache(b.status().target?.key ?? ''), maxWay, ets: routerEts.forRead(project), sourceKnown: sourceSegmentKnown(link, project, lineKnown), segmentCouplers: segmentsFor(project), projectCouplers: projectCouplersOf(deviceAt, project, link) } });
        if (guard.failure()) throw guard.failure();
        return image;
      } catch (err) {
        let e = guard?.failure() ?? err;
        if (plainLink && !secureOn && !guard?.failure()) e = await secureHint(plainLink, ia, e);
        if (!signal.aborted || (e && e.name !== 'AbortError')) {
          meta.failure = e instanceof DeviceReadError ? { code: e.code, detail: e.detail, params: e.params }
            : e instanceof BusError ? { code: e.code, detail: e.detail, ...(e.params && { params: e.params }) } : e instanceof DeviceError ? { code: e.code, detail: '' } : { code: e?.code === 'ownAddress' ? 'closed' : 'connect', detail: String(e?.detail ?? e?.message ?? e) };
        }
        throw e;
      } finally {
        try { await sec?.finish(); } finally {
          guard?.stop();
          lease?.release();
          operations.done(id);
        }
      }
    }
    job.meta = meta;
    lastRead = job;
    return job;
  }
  function startInfo(address, { model = null, groups = false, groupsOnly = false, projectGroups = null, describe = null, project = null, from = null, job: wish = null } = {}) {
    const { ia, b, forIa } = gate(address, project, from);
    const only = groupsOnly === true;
    const meta = { info: true, address, groups: groups === true || only, groupsOnly: only, project: describe, startedAt: new Date().toISOString(), source: null, failure: null, from: busFor(from) !== busOf ? from : null };
    const job = jobs.start(({ progress, signal }) => logged({ id: job.id, kind: only ? 'info-groups' : 'info', device: address, app: model ? `${model.name ?? ''} ${etsVersion(model.version)}`.trim() : null, project }, () => body(progress, signal)), wish ?? {});
    async function body(progress, signal) {
      let lease = null;
      let guard = null;
      let sec = null;
      let plainLink = null;
      let secureOn = false;
      try {
        lease = await b.acquire({ forIa, signal });
        const opened = await openToolLink(b, { reserved, signal, project });
        meta.source = opened.source;
        guard = guardLink(opened.link, signal);
        const gsig = guard.signal;
        progress({ step: 'state', done: 0, total: 1 });
        const key = b.status().target?.key ?? '';
        let link = opened.link;
        try { link = await linkWithInterface(link, gsig); } catch (e) { if (gsig.aborted) throw e; }
        plainLink = link;
        sec = await secured(link, project, address, ia, gsig, (on) => { meta.waitPress = on; });
        secureOn = sec.link !== link;
        link = sec.link;
        const way = createApduWay({ link, cache: apduCache(key), timing, signal: gsig, now, maxWay, ets: routerEts.forRead(project), sourceKnown: sourceSegmentKnown(link, project, lineKnown), segmentCouplers: segmentsFor(project), projectCouplers: projectCouplersOf(deviceAt, project, link) });
        const scanInfo = async () => {
          const ex = extrasOnScanConnection();
          const r = await scanLine({ line: '0.0', targets: [ia], link, status: true, application: true, details: true, apdu: true, apduWay: way, progModeSearch: true, ignoreProgMode: progModeIgnored, timing, signal: gsig, inConnection: (c) => { progress({ step: 'extras', done: 0, total: 1 }); return ex.hook(c); } });
          const d = r.found[0];
          const out = { address, reachable: d.state === 'read', mask: d.mask, manufacturer: d.manufacturer, serial: d.serial, application: d.application ?? null, orderInfo: d.orderInfo ?? null, hardwareType: d.hardwareType ?? null,
            progMode: d.progMode, loadState: d.loadState, loadSource: d.loadSource ?? null, runState: d.runState, systemState: d.systemState ?? null, memoryApp: d.memoryApp ?? null, error: d.error, conflict: d.conflict ?? null, progModeDevices: r.progModeDevices ?? [],
            apduDevice: d.apduDevice ?? null, apdu: d.apdu ?? null, firmware: null, tables: null };
          if (!out.reachable) return out;
          out.firmware = ex.result.firmware;
          out.tables = ex.result.tables;
          return out;
        };
        const info = only ? { address, groupsOnly: true } : await scanInfo();
        if (guard.failure()) throw guard.failure();
        if (!info.reachable && !only) return info;
        if (meta.groups) {
          info.groups = null;
          try {
            if (!model) throw new DeviceReadError('noApplication');
            const image = await readDeviceImage({ ia, link, model, timing, progress, signal: gsig, params: false, apdu: { cache: apduCache(key), maxWay, ets: routerEts.forRead(project), sourceKnown: sourceSegmentKnown(link, project, lineKnown), segmentCouplers: segmentsFor(project), projectCouplers: projectCouplersOf(deviceAt, project, link) } });
            if (image.apdu) info.imageApdu = image.apdu;
            const tbl = decodeImageTables(image);
            if (!tbl) throw new DeviceReadError(image.tablesSkipped ? 'noTables' : (image.errors.find((x) => x.part === 'tables')?.code ?? 'noTables'));
            const pg = projectGroups?.() ?? null;
            const style = pg?.style ?? 'ThreeLevel';
            const rows = compareGroupLinks(tbl.links, pg?.links ?? []).map((x) => ({ ...x, text: gaAddressText(x.ga, style), name: pg?.gaName?.(x.ga) ?? '', ko: pg?.koName?.(x.asap) ?? '' }));
            info.groups = { issues: tbl.issues, gas: tbl.gas.length, links: tbl.links.length, rows, hasProject: !!pg };
          } catch (e) {
            if (gsig.aborted) throw guard.failure() ?? e;
            info.groupsError = e instanceof DeviceReadError ? { code: e.code, detail: e.detail, params: e.params } : e instanceof BusError ? { code: e.code, detail: e.detail } : { code: e?.code === 'ownAddress' ? 'closed' : 'connect', detail: String(e?.detail ?? e?.message ?? e) };
          }
        }
        if (guard.failure()) throw guard.failure();
        return info;
      } catch (err) {
        let e = guard?.failure() ?? err;
        if (plainLink && !secureOn && !guard?.failure()) e = await secureHint(plainLink, ia, e);
        if (!signal.aborted || (e && e.name !== 'AbortError')) meta.failure = e instanceof BusError ? { code: e.code, detail: e.detail, ...(e.params && { params: e.params }) } : isSecureError(e) || e instanceof DeviceError ? { code: e.code, detail: '' } : { code: e?.code === 'ownAddress' ? 'closed' : 'connect', detail: String(e?.detail ?? e?.message ?? e) };
        throw e;
      } finally {
        await sec?.finish();
        guard?.stop();
        lease?.release();
      }
    }
    job.meta = meta;
    lastInfo = job;
    return job;
  }
  const infoView = (job) => ({
    ...jobs.view(job), waitPress: job.meta.waitPress === true, address: job.meta.address, groups: job.meta.groups, groupsOnly: job.meta.groupsOnly, startedAt: job.meta.startedAt, source: job.meta.source, project: job.meta.project, ...(job.meta.from && { from: job.meta.from }),
    ...(job.state === 'done' && { info: job.result }), ...(job.meta.failure && { error: job.meta.failure }),
  });

  const readView = (job) => ({
    ...jobs.view(job), waitPress: job.meta.waitPress === true, address: job.meta.address, appId: job.meta.appId, params: job.meta.params, startedAt: job.meta.startedAt, source: job.meta.source, ...(job.meta.from && { from: job.meta.from }),
    ...(job.state === 'done' && { image: job.result }), ...(job.meta.failure && { error: job.meta.failure }),
  });

  const isInfoJob = (j) => !!j?.meta?.info;
  const isReadJob = (j) => !!j?.meta && 'appId' in j.meta;
  const facade = (own, viewOf) => ({
    list: () => jobs.list().filter((j) => j.tag && own(j)),
    ack: (id) => { const j = jobs.get(id); return j && own(j) ? jobs.ack(id) : null; },
    view: viewOf,
  });
  const infoJobs = facade(isInfoJob, infoView);
  const readJobs = facade(isReadJob, readView);

  const view = (job) => ({
    ...jobs.view(job), waitPress: job.meta.waitPress === true, address: job.meta.address, phase: job.meta.phase, lit: job.meta.lit, original: job.meta.original, restored: job.meta.restored,
    mask: job.meta.mask, access: job.meta.access, startedAt: job.meta.startedAt, source: job.meta.source, ...(job.meta.failure && { error: job.meta.failure }),
  });

  return {
    check, readIp, openSession, setProgMode, startBlink, startRead, startInfo, view, readView, infoView, infoJobs, readJobs, busy, blinkingIas, quiet, linkWithInterface, timing: { ...BLINK_TIMING, ...timing },
    get: (id) => { const j = jobs.get(id); if (j?.meta) j.meta.seen = now(); return j; },
    cancel: (id) => jobs.cancel(id),
    latest: () => { if (last?.meta) last.meta.seen = now(); return last; },
    latestRead: () => lastRead,
    latestInfo: () => lastInfo,
    touch: () => { if (last?.meta) last.meta.seen = now(); },
    cancelAll: () => jobs.cancelAll(),
  };
}

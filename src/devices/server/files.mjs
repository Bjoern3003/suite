import { N_ } from '../../shared/core/i18n.js';
import { ManagedError } from '../store/managed-store.mjs';
import { crossSite } from './flash.mjs';
import { parseAddress } from '../../shared/core/line-scan.js';
import { iaText, connectionAvailable } from '../../shared/core/knxip.js';
import { connectionTargetOf, TunnelError } from '../filetransfer/tunnel-link.mjs';
import { isMulticastAddress } from '../../shared/core/backbone-security.js';
import { openLink } from '../filetransfer/link.mjs';
import { pingAddress, createPingQueue, serialText, sameSerial, PID_SERIAL_NUMBER } from '../filetransfer/ping.mjs';
import { drained } from '../../shared/server/drain.mjs';
import { readInterfaceApdu } from '../../shared/server/knxip/interface-apdu.js';
import { createFileTransport, FILE_SESSION_TIMING } from '../filetransfer/session.mjs';
import { discoverWayPath, projectCouplersOf } from '../../shared/core/apdu-discover.js';
import { createApduCache } from '../../shared/core/apdu.js';
import { createFileTransferClient, FILE_TIMING, normalizeTreePath } from '../filetransfer/client.mjs';
import { FileTransferError } from '../filetransfer/protocol.mjs';
import { fileCrc32 } from '../checksum/crc.mjs';
import { prepareFirmware, readDeviceFirmware, readOpenKnxFirmware, compareFirmware, firmwareNumberText, firmwareVersionText, FIRMWARE_PATH } from '../filetransfer/firmware.mjs';
import { waitRestart, targetOfKnx, RESTART_TIMEOUT_MS, RESTART_POLL_MS } from './restart-wait.mjs';
import { sha256Of } from './flash-log.mjs';
import { windowOf } from './window.mjs';
import { describeCemi } from '../../shared/core/cemi-describe.js';

export const MAX_UPLOAD = 16 * 1024 * 1024;
const MUTATING = new Set(['upload', 'upload-local', 'download-local', 'delete', 'rename', 'mkdir', 'rmdir', 'rmtree', 'format', 'fwupdate']);
const ROUTE = /^\/api\/files\/(version|features|list|exists|info|download|upload|upload-local|download-local|delete|rename|mkdir|rmdir|rmtree|format|fwupdate|cancel|retry-now|firmware|ack)$/;
export const ACK_KEEP_MS = 600000;
export const RETRY_WAITS_MS = [2000, 5000, 10000];
export const RETRY_LONG_MS = 30000;
export const STALL_MS = 300000;
const RETRYABLE = new Set(['noReply', 'unreachable', 'closed', 'tooManyErrors', 'heartbeat', 'fileNotOpen']);
export const SHORT_TIMEOUT_MS = 30000;
export const HUB_OPEN_MS = 15000;
export const CLOSE_MS = 3000;
export const PING_SLOTS = 5;
export const DEFAULT_PING_MS = 25000;
export const DEFAULT_IA = 0xFFFF;
export const INFO_RESERVE_MS = 5000;
const hex32 = (n) => n.toString(16).toUpperCase().padStart(8, '0');

const STATUS = { noReply: 504, unreachable: 504, noFileTransfer: 409, closed: 502, badResponse: 502, crc: 502, sequence: 502, tooManyErrors: 504, aborted: 409, heartbeat: 504, apduTooSmall: 409, pathInvalid: 400, pathTooLong: 400, tooLarge: 413, noUpdateSupport: 409, versionIncompatible: 409, sizeMismatch: 502, firmwareCrcMismatch: 502, tooDeep: 409 };

export function asManaged(e) {
  if (e instanceof ManagedError) return e;
  if (e instanceof TunnelError) {
    if (e.code === 'none') return new ManagedError(409, 'noConnection', N_('Es ist keine KNX-Verbindung gewählt'));
    if (e.code === 'routingKeyMissing') return new ManagedError(409, 'routingKeyMissing', N_('Der Backbone ist gesichert (KNX IP Secure) – im Schlüsselbund fehlt der Backbone Key.'));
    if (e.code === 'noFreeAddress') return new ManagedError(409, 'noFreeAddress', N_('Im Backbone 0.0.x ist keine freie Absenderadresse zu finden.'));
    if (e.code === 'addressInUse') return new ManagedError(502, 'addressInUse', N_('Die Absenderadresse {address} wird von einem anderen Teilnehmer auf dem Bus genutzt.'), { address: e.detail || '?' });
    if (e.code === 'secureNoAccess') return new ManagedError(409, 'secureNoAccess', N_('Die Schnittstelle ist gesichert (KNX IP Secure) – für sie sind keine Zugangsdaten hinterlegt.'));
    if (e.code === 'secureNeedsTcp') return new ManagedError(409, 'secureNeedsTcp', N_('Der Tunnel ist gesichert (KNX IP Secure) und geht nur über TCP – Protokoll auf TCP oder Automatisch stellen.'));
    if (e.code === 'secureLogin') return new ManagedError(409, 'secureLogin', N_('Anmeldung an der gesicherten Schnittstelle fehlgeschlagen – Benutzer oder Passwort stimmen nicht.'));
    if (e.code === 'secureServer') return new ManagedError(409, 'secureServer', N_('Die Schnittstelle weist sich nicht mit dem hinterlegten Authentifizierungscode aus – der Code oder das Gerät stimmt nicht.'));
    if (e.code === 'secureSession') return new ManagedError(502, 'secureSession', N_('Die gesicherte Sitzung mit der Schnittstelle konnte nicht aufgebaut werden ({detail}).'), { detail: e.detail || '?' });
    return new ManagedError(502, 'tunnel', N_('Die Tunnelverbindung zur KNX-Schnittstelle ist fehlgeschlagen ({reason})'), { reason: e.detail || e.code });
  }
  if (e instanceof FileTransferError) return new ManagedError(STATUS[e.code] ?? (e.device !== null ? 422 : 502), e.code, e.text, e.params);
  if (e?.name === 'AbortError') return new ManagedError(409, 'aborted', N_('Abgebrochen'));
  return e;
}
const errorOf = (m) => ({ code: m.code, text: m.text, params: m.params, ...(m.status === 422 && { device: true }) });

export function createFiles({ knx = null, maxApdu = null, send = () => {}, helpers, network = false, access = null, catalogFile = null, local = null, secureAccess = null, flashLog = null, routingKey = null, routingOpen = null, reserved = null, multicast = null, projectDeviceAt = null, log = () => {}, deps = {} } = {}) {
  const {
    openTunnel = (target, { signal = null } = {}) => openLink({ target, secureAccess, routingKey, routingOpen, reserved, ...link, signal }), createTransport = createFileTransport, createClient = createFileTransferClient,
    apduProbe = (endpoint) => (endpoint?.secured ? null : readInterfaceApdu(endpoint)), idleMs = 5000, progressMs = 200, now = () => Date.now(), timers = { setTimeout, clearTimeout },
    discoverWay = discoverWayPath, wayTiming = {}, wayMaxMs = 120000, wayKeepMs = 1000, link = {}, maxBytes = MAX_UPLOAD, clientTiming = {}, sessionTiming = {}, retryWaitsMs = RETRY_WAITS_MS, retryLongMs = RETRY_LONG_MS, stallMs = STALL_MS, restartTimeoutMs = RESTART_TIMEOUT_MS, restartPollMs = RESTART_POLL_MS, restartSettleMs = 0, restartAskMs = 5000, restartSilentMs = 30000, ackKeepMs = ACK_KEEP_MS, shortTimeoutMs = SHORT_TIMEOUT_MS, defaultPingMs = DEFAULT_PING_MS, hubOpenMs = HUB_OPEN_MS, closeMs = CLOSE_MS, infoReserveMs = INFO_RESERVE_MS, ping: pingDep = pingAddress, pingTiming = {}, pingSlots = PING_SLOTS,
  } = deps;
  const { json, readJson } = helpers;
  const infoTimeoutMs = deps.infoTimeoutMs ?? (clientTiming.infoReplyMs ?? FILE_TIMING.infoReplyMs) * ((sessionTiming.appRetries ?? FILE_SESSION_TIMING.appRetries) + 1) + infoReserveMs;
  const limitOf = (op) => (op === 'info' ? Math.max(infoTimeoutMs, shortTimeoutMs) : shortTimeoutMs);
  const jobs = new Map();
  const last = new Map();
  const ackTimers = new Map();
  let runs = 0;
  let hub = null;
  let hubOpening = null;
  let hubOpeningKey = null;
  const hubWaiters = [];
  let closed = false;
  let pingTimer = null;
  const pingRuns = new Map();
  const pingWaiting = [];
  let pingActive = 0;
  let pinging = 0;
  let busyUntil = 0;

  const tapFrame = (dir, cemi) => {
    try {
      let d = null;
      for (const [ia, j] of jobs) {
        if (!j.entry) continue;
        d ??= describeCemi(cemi);
        const t = iaText(ia);
        if (d.src === t || d.dst === t) j.entry.frame(dir, cemi);
      }
    } catch { }
  };
  const tapLink = (l) => {
    if (!flashLog) return l;
    const out = Object.create(l);
    out.send = (cemi, ...a) => { tapFrame('out', cemi); return l.send(cemi, ...a); };
    return out;
  };

  const within = (p, ms) => new Promise((resolve) => {
    const id = timers.setTimeout(resolve, ms);
    id.unref?.();
    Promise.resolve(p).then(() => { timers.clearTimeout(id); resolve(); }, () => { timers.clearTimeout(id); resolve(); });
  });
  async function closeSession(sess) {
    if (!sess || !sess.hub) return;
    timers.clearTimeout(sess.timer);
    sess.hub.sessions.delete(sess.ia);
    sess.hub = null;
    await within(sess.transport.close(), closeMs);
  }
  async function closeHub() {
    const h = hub;
    hub = null;
    if (!h) return;
    h.pingQueue?.dispose();
    for (const s of [...h.sessions.values()]) await closeSession(s);
    await within(h.close(), closeMs);
  }
  const wakeHubWaiters = () => { for (const w of hubWaiters.splice(0)) w(); };
  const othersUseHub = (ia) => [...jobs].some(([k, j]) => k !== ia && !j.waiting && !j.paused);
  async function withoutHub(job, fn) {
    job.paused = true;
    wakeHubWaiters();
    try { return await fn(); } finally { job.paused = false; }
  }
  let pendingKey = null;
  let pendingOwner = null;
  const waitForHub = (signal, budget) => new Promise((resolve, reject) => {
    const timeout = () => new ManagedError(504, 'timeout', N_('Zeitüberschreitung: Das Gerät hat nicht rechtzeitig geantwortet'));
    if (signal?.aborted) return reject(new FileTransferError('aborted'));
    if (budget && budget.ms <= 0) return reject(timeout());
    const t0 = now();
    let timer = null;
    let done = false;
    const finish = (fn) => {
      if (done) return;
      done = true;
      const i = hubWaiters.indexOf(wake);
      if (i >= 0) hubWaiters.splice(i, 1);
      if (timer) timers.clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      if (budget) budget.ms -= now() - t0;
      fn();
    };
    const wake = () => finish(resolve);
    const onAbort = () => finish(() => reject(new FileTransferError('aborted')));
    if (budget) { timer = timers.setTimeout(() => finish(() => reject(timeout())), budget.ms); timer.unref?.(); }
    signal?.addEventListener('abort', onAbort, { once: true });
    hubWaiters.push(wake);
  });
  async function getHub(ia, { signal = null, budget = null, forPing = false } = {}) {
    if (!knx?.monitor) throw new TunnelError('none');
    const token = {};
    try {
      for (;;) {
        if (signal?.aborted) throw new FileTransferError('aborted');
        const st = { forPing, key: null };
        const h = await tryHub(ia, st);
        if (h) return h;
        if (pendingKey === null && st.key !== null) { pendingKey = st.key; pendingOwner = token; }
        const job = jobs.get(ia);
        if (job) job.waiting = (job.waiting ?? 0) + 1;
        try { await waitForHub(signal, budget); } finally { if (job) job.waiting -= 1; }
        if (closed) throw new ManagedError(503, 'closing', N_('Der Server wird beendet'));
      }
    } finally {
      if (pendingOwner === token) { pendingKey = null; pendingOwner = null; wakeHubWaiters(); }
    }
  }
  async function tryHub(ia, st = {}) {
    const state = knx.monitor.state();
    const target = connectionTargetOf(state, { ia });
    if (pendingKey !== null && ((hub && hub.key === pendingKey) || (hubOpening && hubOpeningKey === pendingKey))) { pendingKey = null; pendingOwner = null; }
    if (target && pendingKey !== null && target.key !== pendingKey) { st.key = target.key; return null; }
    if (!st.forPing && hub && (state.automatic || state.auto) && hub.sessions.size > 0 && connectionAvailable(state.result, hub.key)) return hub;
    if (target?.kind === 'routing') { let m = null; try { m = multicast?.() ?? null; } catch { m = null; } if (isMulticastAddress(m)) target.multicast = m; }
    if (!target) throw new TunnelError('none');
    if (hub && hub.key !== target.key) {
      st.key = target.key;
      if (othersUseHub(ia)) return null;
      await closeHub();
      if (hub) return null;
    }
    if (hub) return hub;
    if (hubOpening && hubOpeningKey !== target.key) { st.key = target.key; return null; }
    if (!hubOpening) {
      hubOpeningKey = target.key;
      let abandoned = false;
      const ac = new AbortController();
      const opening = (async () => {
        const t = await openTunnel(target, { signal: ac.signal });
        if (abandoned) { await within(t.close?.(), closeMs); throw new TunnelError('closed'); }
        const h = { key: target.key, link: tapLink(t.link), close: t.close, sessions: new Map() };
        t.link.listen(flashLog ? (cemi) => tapFrame('in', cemi) : () => {}, () => { if (hub === h) { hub = null; h.pingQueue?.dispose(); for (const s of [...h.sessions.values()]) closeSession(s); } });
        hub = h;
        return h;
      })();
      opening.catch(() => {});
      const guarded = new Promise((resolve, reject) => {
        const timer = timers.setTimeout(() => { abandoned = true; ac.abort(); reject(new TunnelError('timeout')); }, hubOpenMs);
        timer.unref?.();
        opening.then((h) => { timers.clearTimeout(timer); resolve(h); }, (e) => { timers.clearTimeout(timer); reject(e); });
      });
      hubOpening = guarded;
      const reset = () => { if (hubOpening === guarded) hubOpening = null; wakeHubWaiters(); };
      guarded.then(reset, reset);
    }
    return hubOpening;
  }
  const wayCaches = new Map();
  const wayChains = new Map();
  const logged = new Map();
  const staysForever = (r) => !!r && (r.reason === 'noExtended' || r.reason === 'notCoupler' || (r.reason === 'ok' && r.fromDevice !== true && r.apdu !== null && r.apdu !== undefined) || (r.connected === false && r.reason === 'noReply'));
  function wayCacheOf(key) {
    if (!wayCaches.has(key)) wayCaches.set(key, { forever: createApduCache({ ttlMs: Infinity, now }), short: createApduCache({ now }) });
    const c = wayCaches.get(key);
    return { get: (k) => c.forever.get(k) ?? c.short.get(k), set: (k, v) => { (staysForever(v) ? c.forever : c.short).set(k, v); return v; }, forget: (k) => { c.forever.forget(k); c.short.forget(k); } };
  }
  const abortError = () => Object.assign(new Error('Abgebrochen'), { name: 'AbortError' });
  const untilOrAbort = (promise, signal) => new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(abortError());
    const onAbort = () => reject(abortError());
    signal?.addEventListener('abort', onAbort, { once: true });
    promise.then(() => { signal?.removeEventListener('abort', onAbort); resolve(); }, () => { signal?.removeEventListener('abort', onAbort); resolve(); });
  });
  function wayOf(h, { link: l, ia, signal = null, sess = null }) {
    let inProject = false;
    try { inProject = projectDeviceAt?.(iaText(ia)) === true; } catch { }
    const projectCouplers = inProject ? projectCouplersOf((_, address) => projectDeviceAt(address), 'selection', l) : null;
    const prev = wayChains.get(h.key) ?? Promise.resolve();
    const mine = (async () => {
      await untilOrAbort(prev, signal);
      const since = now();
      let timer = null;
      const keep = () => { if (sess && now() - since < wayMaxMs) { sess.seen = now(); timer = timers.setTimeout(keep, wayKeepMs); timer.unref?.(); } };
      keep();
      try {
        const path = await discoverWay({ link: l, ia, cache: wayCacheOf(h.key), timing: wayTiming, signal, projectCouplers });
        if (signal?.aborted) throw abortError();
        return path;
      } finally { timers.clearTimeout(timer); if (sess) sess.seen = now(); }
    })();
    wayChains.set(h.key, Promise.all([prev.catch(() => {}), mine.catch(() => {})]));
    return mine;
  }
  async function acquire(ia, opts) {
    if (closed) throw new ManagedError(503, 'closing', N_('Der Server wird beendet'));
    const h = await getHub(ia, opts);
    let sess = h.sessions.get(ia);
    if (!sess) {
      const quiet = (m) => { const k = `${h.key}|${ia}`; if (logged.get(k) !== m) { logged.set(k, m); log(m); } };
      const transport = createTransport({ link: h.link, ia, apduProbe, wayOf: (o) => wayOf(h, { ...o, signal: sess.signal, sess }), timing: sessionTiming, maxApdu, log: quiet });
      sess = { ia, hub: h, transport, client: null, timer: null, seen: now(), signal: null };
      const invoke = transport.invoke.bind(transport);
      transport.invoke = async (...a) => { sess.seen = now(); try { return await invoke(...a); } finally { sess.seen = now(); } };
      sess.client = createClient({ transport, timing: clientTiming, log: (m) => log(`${iaText(ia)}: ${m}`) });
      h.sessions.set(ia, sess);
    }
    sess.signal = opts?.signal ?? null;
    timers.clearTimeout(sess.timer);
    sess.timer = null;
    return sess;
  }
  function release(sess) {
    if (!sess?.hub) return;
    timers.clearTimeout(sess.timer);
    sess.timer = timers.setTimeout(async () => {
      const h = sess.hub;
      await closeSession(sess);
      if (h && hub === h && h.sessions.size === 0 && pinging === 0) await closeHub();
    }, idleMs);
    sess.timer.unref?.();
  }

  function ping(ia) {
    const run = async () => {
      if (closed) throw new ManagedError(503, 'closing', N_('Der Server wird beendet'));
      let job;
      try { job = begin(ia, 'ping', { quiet: true }); } catch (e) { if (e instanceof ManagedError && e.code === 'busy') return { reachable: true, firmware: null }; throw e; }
      pinging += 1;
      timers.clearTimeout(pingTimer);
      try {
        const h = await getHub(ia, { signal: job.ac.signal, forPing: true });
        const idle = h.sessions.get(ia);
        if (idle) await closeSession(idle);
        h.pingQueue ??= createPingQueue({ link: h.link, timing: pingTiming });
        const r = await pingDep({ link: h.link, ia, timing: pingTiming, signal: job.ac.signal, queue: h.pingQueue });
        return typeof r === 'boolean' ? { reachable: r, firmware: null } : { reachable: Boolean(r?.reachable), firmware: r?.firmware ?? null };
      } catch (e) {
        throw asManaged(e);
      } finally {
        pinging -= 1;
        end(job);
        if (pinging === 0) {
          pingTimer = timers.setTimeout(() => { if (pinging === 0 && hub && hub.sessions.size === 0 && jobs.size === 0) closeHub().catch(() => {}); }, idleMs);
          pingTimer.unref?.();
        }
      }
    };
    const running = pingRuns.get(ia);
    if (running) return running;
    const slot = () => (pingActive < pingSlots ? (pingActive += 1, Promise.resolve()) : new Promise((resolve) => pingWaiting.push(resolve)));
    const free = () => { const next = pingWaiting.shift(); if (next) next(); else pingActive -= 1; };
    const p = (async () => { await slot(); try { return await run(); } finally { free(); } })();
    pingRuns.set(ia, p);
    const forget = () => { if (pingRuns.get(ia) === p) pingRuns.delete(ia); };
    p.then(forget, forget);
    return p;
  }

  function pingDefaultOn(h, signal) {
    if (!h.defaultRun) {
      h.pingQueue ??= createPingQueue({ link: h.link, timing: pingTiming });
      const ac = new AbortController();
      const timer = timers.setTimeout(() => ac.abort(), defaultPingMs);
      timer.unref?.();
      const limit = new Promise((_, reject) => { ac.signal.addEventListener('abort', () => reject(abortError()), { once: true }); });
      limit.catch(() => {});
      const run = Promise.race([(async () => pingDep({ link: h.link, ia: DEFAULT_IA, timing: pingTiming, signal: ac.signal, queue: h.pingQueue, serial: true }))(), limit])
        .finally(() => { timers.clearTimeout(timer); if (h.defaultRun === run) h.defaultRun = null; });
      run.catch(() => {});
      h.defaultRun = run;
    }
    const shared = h.defaultRun;
    return new Promise((resolve, reject) => {
      if (signal?.aborted) return reject(abortError());
      const onAbort = () => reject(abortError());
      signal?.addEventListener('abort', onAbort, { once: true });
      shared.then((v) => { signal?.removeEventListener('abort', onAbort); resolve(v); }, (e) => { signal?.removeEventListener('abort', onAbort); reject(e); });
    });
  }

  const clearAck = (target) => { const t = ackTimers.get(target); if (t) { timers.clearTimeout(t); ackTimers.delete(target); } };
  const markSeen = (target, run) => {
    const e = last.get(target);
    if (!e || e.run !== run || e.seen !== false) return;
    const event = { ...e, seen: true };
    last.set(target, event);
    send('files', event);
  };
  const armAck = (event) => {
    const target = event.target;
    if (event.seen !== false) return;
    clearAck(target);
    const t = timers.setTimeout(() => { ackTimers.delete(target); markSeen(target, event.run); }, ackKeepMs);
    t?.unref?.();
    ackTimers.set(target, t);
  };

  function begin(ia, op, { quiet = false, owner = null } = {}) {
    if (jobs.has(ia)) throw new ManagedError(409, 'busy', N_('Auf dieses Gerät läuft gerade ein Dateivorgang'));
    runs += 1;
    busyUntil = now() + 1200;
    const job = { id: `f${runs}`, run: runs, ia, op, ac: new AbortController(), event: null, quiet };
    job.event = { id: job.id, run: job.run, target: iaText(ia), op, running: true, phase: 'connect', ...(op === 'fwupdate' && { owner, seen: owner === null }) };
    if (!quiet) {
      const old = last.get(job.event.target);
      job.replaced = old?.op === 'fwupdate' && old.seen === false ? old : null;
      clearAck(job.event.target);
    }
    jobs.set(ia, job);
    return job;
  }
  function end(job) {
    if (jobs.get(job.ia) === job) jobs.delete(job.ia);
    wakeHubWaiters();
    if (!job.quiet) {
      if (job.preStart && job.replaced) armAck(job.replaced);
      else { last.set(job.event.target, job.event); armAck(job.event); }
    }
  }
  const emit = (job, patch) => {
    job.event = { ...job.event, ...patch };
    send('files', job.event);
    if (job.entry && patch.phase && patch.phase !== 'done') {
      if (patch.phase === 'retry') job.entry.note('retry', { n: patch.retry?.n, of: patch.retry?.of, waitS: patch.retry?.waitS });
      job.entry.step(patch.phase, { done: patch.done, total: patch.total });
    }
  };
  function progressOf(job) {
    let at = 0;
    return (p) => {
      const t = now();
      if (t - at < progressMs && p.done < p.total) return;
      at = t;
      emit(job, { phase: p.phase, done: p.done, total: p.total, rate: p.rate, etaS: p.etaS, retry: undefined });
    };
  }
  const statsOf = (job) => {
    const s = job.stats;
    if (!s) return {};
    const bytes = (job.best ?? s.from) - s.from;
    const ms = (job.lastProgress ?? s.at) - s.at;
    return { ...(s.pkg && { pkg: s.pkg }), ...(bytes > 0 && ms > 0 && { rate: Math.round((bytes * 1000) / ms) }) };
  };
  function finishOk(job, patch = {}) {
    emit(job, { running: false, ok: true, phase: 'done', ...patch });
    const v = patch.verify;
    if (v) job.entry?.note('verify', v);
    job.entry?.end({ result: v && (v.state === 'other' || v.state === 'timeout' || v.defaultIa === true) ? 'warning' : 'ok', bytes: patch.bytes ?? null, verify: v?.state ?? null, version: v?.version ?? null, firmware: v?.firmware ?? null, ...statsOf(job), ...(v && { restartSeen: v.sawAbsent === true ? 'yes' : 'no' }), ...(v?.defaultIa === true && { defaultIa: 'yes' }) });
    end(job);
  }
  const failedLine = (job, e) => `${iaText(job.ia)}: ${job.op} failed: ${e?.code ?? asManaged(e)?.code ?? e?.name ?? 'error'}${e?.cause?.code ? ` (cause ${e.cause.code})` : ''}`;
  const QUESTIONS = new Set(['firmwareMismatch', 'firmwareUnchecked', 'versionIncompatible', 'defaultIaOccupied']);
  function finishError(job, e, extra = {}) {
    const m = asManaged(e);
    if (!job.quiet && m?.code !== 'aborted' && !QUESTIONS.has(m?.code)) log(failedLine(job, e));
    if (!(m instanceof ManagedError)) { emit(job, { running: false, ok: false, error: { code: 'internal', text: N_('Interner Fehler: {reason}'), params: { reason: e?.message ?? String(e) } }, ...extra }); job.entry?.end({ result: 'error', code: 'internal', error: e, ...statsOf(job) }); end(job); return m; }
    emit(job, { running: false, ok: false, error: errorOf(m), ...extra });
    job.entry?.end({ result: m?.code === 'aborted' ? 'cancelled' : 'error', code: m?.code ?? null, error: m, ...statsOf(job) });
    end(job);
    return m;
  }

  const NOT_RETRYABLE_TUNNEL = new Set(['none', 'secureNoAccess', 'secureNeedsTcp', 'secureLogin', 'secureServer', 'routingKeyMissing', 'noFreeAddress']);
  const retryable = (e) => (e instanceof TunnelError ? !NOT_RETRYABLE_TUNNEL.has(e.code) : e instanceof FileTransferError && RETRYABLE.has(e.code));
  const pause = (ms, signal) => new Promise((resolve, reject) => {
    if (signal.aborted) return reject(new FileTransferError('aborted'));
    const id = timers.setTimeout(() => { signal.removeEventListener('abort', onAbort); resolve(); }, ms);
    const onAbort = () => { timers.clearTimeout(id); reject(new FileTransferError('aborted')); };
    signal.addEventListener('abort', onAbort, { once: true });
  });
  async function attempts(job, ia, run, { mayRetry = async () => true, endless = false } = {}) {
    if (endless) return attemptsEndless(job, ia, run, { mayRetry });
    const waits = retryWaitsMs;
    for (let n = 0; ; n += 1) {
      let sess = null;
      let wait = null;
      let lastError = null;
      try {
        sess = await acquire(ia, { signal: job.ac.signal });
        return await run(sess, n);
      } catch (e) {
        lastError = e;
        if (n >= waits.length || job.ac.signal.aborted || !retryable(e) || !(await mayRetry(sess).catch(() => false))) throw e;
        wait = waits[n];
      } finally { release(sess); }
      log(`${failedLine(job, lastError)}, retry ${n + 1}/${waits.length} in ${wait / 1000} s`);
      emit(job, { phase: 'retry', retry: { n: n + 1, of: waits.length, waitS: wait / 1000 }, rate: undefined, etaS: undefined });
      await withoutHub(job, () => pause(wait, job.ac.signal));
    }
  }
  const pauseWakeable = (job, ms) => new Promise((resolve, reject) => {
    const signal = job.ac.signal;
    if (signal.aborted) return reject(new FileTransferError('aborted'));
    const done = (fn) => { timers.clearTimeout(id); signal.removeEventListener('abort', onAbort); job.wake = null; fn(); };
    const id = timers.setTimeout(() => done(resolve), ms);
    const onAbort = () => done(() => reject(new FileTransferError('aborted')));
    job.wake = () => done(resolve);
    signal.addEventListener('abort', onAbort, { once: true });
  });
  async function attemptsEndless(job, ia, run, { mayRetry }) {
    const waits = retryWaitsMs;
    job.lastProgress = now();
    let n = 0;
    let seen = job.best ?? 0;
    for (let attempt = 0; ; attempt += 1) {
      let sess = null;
      let lastError = null;
      try {
        sess = await acquire(ia, { signal: job.ac.signal });
        return await run(sess, attempt);
      } catch (e) {
        lastError = e;
        if (job.ac.signal.aborted || !retryable(e) || !(await mayRetry(sess).catch(() => false))) throw e;
        if ((job.best ?? 0) > seen) { seen = job.best; n = 0; }
        if (now() - job.lastProgress >= stallMs) throw e;
      } finally {
        if (sess && lastError) {
          await closeSession(sess);
          if (hub && hub.sessions.size === 0 && pinging === 0) await closeHub();
        } else release(sess);
      }
      const wait = n < waits.length ? waits[n] : retryLongMs;
      n += 1;
      log(`${failedLine(job, lastError)}, retry ${n} in ${wait / 1000} s`);
      emit(job, { phase: 'retry', retry: { n, waitS: wait / 1000 }, rate: undefined, etaS: undefined });
      await withoutHub(job, () => pauseWakeable(job, wait));
    }
  }

  const targetOf = (v) => {
    const ia = parseAddress(v);
    if (ia === null || ia === 0) throw new ManagedError(400, 'badTarget', N_('Ungültige Physikalische Adresse des Geräts'));
    return ia;
  };
  const pathOf = (v) => (typeof v === 'string' ? v : '');

  async function short(ia, op, fn, { res = null } = {}) {
    const job = begin(ia, op, { quiet: true });
    const onClose = () => { if (!res.writableEnded) job.ac.abort(); };
    res?.on('close', onClose);
    let sess = null;
    let timedOut = false;
    let timer = null;
    let fire = null;
    const limit = new Promise((_, reject) => { fire = reject; });
    limit.catch(() => {});
    const arm = () => {
      const lim = limitOf(op);
      timer = timers.setTimeout(() => {
        if (now() - sess.seen < lim) { arm(); return; }
        timedOut = true;
        job.ac.abort();
        fire(new ManagedError(504, 'timeout', N_('Zeitüberschreitung: Das Gerät hat nicht rechtzeitig geantwortet')));
      }, Math.max(1, sess.seen + lim - now()));
      timer.unref?.();
    };
    const work = (async () => {
      sess = await acquire(ia, { signal: job.ac.signal, budget: { ms: limitOf(op) } });
      sess.seen = now();
      arm();
      return fn(sess, job.ac.signal);
    })();
    work.catch(() => {});
    try {
      return await Promise.race([work, limit]);
    } catch (e) {
      throw asManaged(e);
    } finally {
      timers.clearTimeout(timer);
      res?.off('close', onClose);
      if (timedOut) { if (sess) closeSession(sess).catch(() => {}); } else release(sess);
      end(job);
    }
  }

  function readOctets(req) {
    return new Promise((resolve, reject) => {
      if (!/^application\/octet-stream\b/i.test(req.headers['content-type'] ?? '')) { req.resume(); return reject(new ManagedError(415, 'contentType', N_('Die Datei muss als application/octet-stream gesendet werden'))); }
      const tooLarge = () => new ManagedError(413, 'tooLarge', N_('Die Datei ist zu groß (höchstens {mb} MiB)'), { mb: Math.round(maxBytes / 1048576) });
      const declared = Number(req.headers['content-length']);
      if (Number.isFinite(declared) && declared > maxBytes) { req.resume(); return reject(tooLarge()); }
      const chunks = [];
      let size = 0;
      let over = false;
      req.on('data', (c) => {
        if (over) return;
        size += c.length;
        if (size > maxBytes) { over = true; chunks.length = 0; reject(tooLarge()); return; }
        chunks.push(c);
      });
      req.on('end', () => { if (!over) resolve(Buffer.concat(chunks)); });
      req.on('error', reject);
    });
  }

  async function bodyFile(req, q) {
    if (q.get('source') !== 'catalog') return readOctets(req);
    req.resume();
    if (!catalogFile) throw new ManagedError(404, 'unknownAsset', N_('Der Katalog ist hier nicht verfügbar'));
    const info = await catalogFile({ url: q.get('url') ?? '', sha256: q.get('sha256'), file: q.get('file') ?? '', import: q.get('import') });
    if (info.buffer.length > maxBytes) throw new ManagedError(413, 'tooLarge', N_('Die Datei ist zu groß (höchstens {mb} MiB)'), { mb: Math.round(maxBytes / 1048576) });
    return info.buffer;
  }

  async function handle(op, req, res, url, fail) {
    const q = url.searchParams;
    const body = req.method === 'POST' && op !== 'upload' && op !== 'fwupdate' ? await readJson(req) : {};
    const get = (k) => body?.[k] ?? q.get(k);
    const ia = targetOf(get('target'));
    const pkg = Number.isInteger(Number(get('pkg'))) && Number(get('pkg')) > 0 ? Number(get('pkg')) : undefined;

    if (op === 'version' || op === 'features') {
      return json(res, 200, await short(ia, op, async ({ client, transport }) => {
        const { version, features } = await client.probe();
        return { version, features, apdu: transport.info() };
      }));
    }
    if (op === 'firmware') {
      return json(res, 200, await short(ia, op, async ({ transport }, signal) => {
        let onAbort;
        const aborted = new Promise((_, reject) => { onAbort = () => reject(new FileTransferError('aborted')); if (signal.aborted) onAbort(); else signal.addEventListener('abort', onAbort, { once: true }); });
        aborted.catch(() => {});
        let r;
        try { r = await Promise.race([readOpenKnxFirmware((pid) => transport.readProperty(pid)), aborted]); } finally { signal.removeEventListener('abort', onAbort); }
        if (signal.aborted) throw new FileTransferError('aborted');
        if (r === null) throw new ManagedError(504, 'firmwareUnreadable', N_('Die Firmware des Geräts ist nicht lesbar'));
        if (r === 'foreign') throw new ManagedError(409, 'notOpenKnx', N_('Das Gerät ist kein OpenKNX-Gerät'));
        return r;
      }, { res }));
    }
    if (op === 'list') return json(res, 200, await short(ia, op, async ({ client }, signal) => ({ entries: await client.list(pathOf(get('path')), { signal }) })));
    if (op === 'exists') return json(res, 200, await short(ia, op, async ({ client }) => ({ exists: await client.exists(pathOf(get('path'))) })));
    if (op === 'info') return json(res, 200, await short(ia, op, async ({ client }) => { const i = await client.info(pathOf(get('path'))); return { ...i, crc32Hex: hex32(i.crc32) }; }));
    if (op === 'delete') return json(res, 200, await short(ia, op, async ({ client }) => { await client.remove(pathOf(get('path'))); return { ok: true }; }));
    if (op === 'mkdir') return json(res, 200, await short(ia, op, async ({ client }) => { await client.mkdir(pathOf(get('path'))); return { ok: true }; }));
    if (op === 'rmdir') return json(res, 200, await short(ia, op, async ({ client }) => { await client.rmdir(pathOf(get('path'))); return { ok: true }; }));
    if (op === 'rmtree') return removeTree(ia, pathOf(get('path')), res);
    if (op === 'rename') return json(res, 200, await short(ia, op, async ({ client }) => { await client.rename(pathOf(get('from')), pathOf(get('to'))); return { ok: true }; }));
    if (op === 'format') {
      if (body?.confirm !== true) throw new ManagedError(400, 'confirmRequired', N_('Formatieren löscht alle Dateien im Gerät und braucht eine ausdrückliche Bestätigung'));
      return json(res, 200, await short(ia, op, async ({ client }) => { await client.format(); return { ok: true }; }));
    }
    if (op === 'cancel') {
      const job = jobs.get(ia);
      if (!job) return json(res, 200, { ok: true, running: false });
      if (job.waitAc) { job.waitAc.abort(); return json(res, 200, { ok: true, running: true }); }
      job.ac.abort();
      return json(res, 200, { ok: true, running: true });
    }
    if (op === 'ack') {
      const live = jobs.get(ia);
      if (live?.op === 'fwupdate' && live.run === body?.run) throw new ManagedError(409, 'running', N_('Der Vorgang läuft noch'));
      const e = last.get(iaText(ia));
      if (!e || e.op !== 'fwupdate' || e.run !== body?.run) throw new ManagedError(404, 'unknownJob', N_('Es läuft kein solcher Vorgang'));
      if (e.owner !== null && windowOf(req) !== e.owner) throw new ManagedError(403, 'notOwner', N_('Das Ergebnis gehört dem Fenster, das den Vorgang gestartet hat'));
      clearAck(e.target);
      markSeen(e.target, e.run);
      res.writeHead(204);
      return res.end();
    }
    if (op === 'retry-now') {
      const job = jobs.get(ia);
      if (!job?.wake) throw new ManagedError(409, 'notWaiting', N_('Das Gerät wartet gerade nicht auf einen neuen Versuch'));
      job.wake();
      return json(res, 200, { ok: true });
    }
    if (op === 'download') return download(ia, pathOf(get('path')), pkg, req, res, fail);
    if (op === 'upload') return upload(ia, pathOf(q.get('path')), pkg, q.get('resume') !== '0', req, res);
    if (op === 'upload-local') return uploadLocal(ia, pathOf(body?.path), pkg, body?.resume !== false && body?.resume !== 0 && body?.resume !== '0', pathOf(body?.localPath), res);
    if (op === 'download-local') return downloadLocal(ia, pathOf(body?.path), pkg, pathOf(body?.localPath), body?.overwrite === true, body?.resume === true, res);
    return fwupdate(ia, q, req, res);
  }

  async function download(ia, path, pkg, req, res, fail) {
    const job = begin(ia, 'download');
    emit(job, { path });
    let sess = null;
    const onClose = () => { if (!res.writableEnded) job.ac.abort(); };
    res.on('close', onClose);
    try {
      sess = await acquire(ia, { signal: job.ac.signal });
      const r = await sess.client.download(path, {
        pkg, signal: job.ac.signal, onProgress: progressOf(job),
        onStart: ({ size }) => {
          const name = encodeURIComponent(path.split('/').pop() || 'file');
          res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': size, 'Content-Disposition': `attachment; filename*=UTF-8''${name}`, 'Cache-Control': 'no-store' });
          emit(job, { total: size, done: 0 });
        },
        sink: async (chunk) => {
          if (res.destroyed) throw new FileTransferError('aborted');
          if (!res.write(Buffer.from(chunk))) await drained(res);
        },
      });
      res.end();
      finishOk(job, { bytes: r.bytes, path });
    } catch (e) {
      const m = finishError(job, e);
      if (res.headersSent) res.destroy(); else fail(res, m);
    } finally {
      res.off('close', onClose);
      release(sess);
    }
    return undefined;
  }

  function removeTree(ia, rawPath, res) {
    const path = normalizeTreePath(rawPath);
    if (path === null || path === '/') throw new ManagedError(400, 'pathInvalid', N_('Das Wurzelverzeichnis lässt sich nicht so löschen (dafür gibt es Formatieren)'));
    const job = begin(ia, 'rmtree');
    emit(job, { path });
    (async () => {
      let sess = null;
      try {
        sess = await acquire(ia, { signal: job.ac.signal });
        let at = 0;
        const r = await sess.client.removeTree(path, { signal: job.ac.signal, onProgress: (p) => { const t = now(); if (t - at < progressMs && p.done < p.total) return; at = t; emit(job, { phase: 'remove', done: p.done, total: p.total, path: p.path }); } });
        finishOk(job, { path, removed: r.removed, files: r.files, dirs: r.dirs });
      } catch (e) { finishError(job, e); } finally { release(sess); }
    })();
    return json(res, 202, { id: job.id, run: job.run, target: iaText(ia), path });
  }

  async function upload(ia, path, pkg, resume, req, res) {
    return startUpload(ia, path, pkg, resume, await readOctets(req), res, {});
  }

  async function uploadLocal(ia, path, pkg, resume, localPath, res) {
    if (!local) throw new ManagedError(404, 'noLocal', N_('Der Zugriff auf das Dateisystem des Rechners ist hier nicht verfügbar'));
    const file = await local.readFile(localPath, maxBytes);
    return startUpload(ia, path, pkg, resume, file.data, res, { localPath: file.path });
  }

  const onUploadStart = (job) => ({ from, total }) => emit(job, { phase: 'transfer', done: from, total, resumedFrom: from > 0 ? from : undefined, retry: undefined });

  function startUpload(ia, path, pkg, resume, data, res, extra) {
    const job = begin(ia, 'upload');
    emit(job, { path, total: data.length, ...extra });
    const t0 = now();
    (async () => {
      try {
        let canResume = false;
        const r = await attempts(job, ia, async (sess, n) => {
          canResume = (await sess.client.features()).resume === true;
          return sess.client.upload(path, data, { pkg, resume: n > 0 ? true : resume, signal: job.ac.signal, onProgress: progressOf(job), onStart: onUploadStart(job) });
        }, { mayRetry: async () => canResume });
        finishOk(job, { bytes: r.bytes, path, resumedFrom: r.resumedFrom, skipped: r.skipped, crcOk: r.crcOk, deviceSize: r.device?.size ?? null, deviceCrc32: r.device ? hex32(r.device.crc32) : null, seconds: Math.round((now() - t0) / 1000) });
      } catch (e) { finishError(job, e); }
    })();
    return json(res, 202, { id: job.id, run: job.run, target: iaText(ia), bytes: data.length, ...extra });
  }

  async function downloadLocal(ia, path, pkg, localPath, overwrite, resume, res) {
    if (!local) throw new ManagedError(404, 'noLocal', N_('Der Zugriff auf das Dateisystem des Rechners ist hier nicht verfügbar'));
    let target = await local.writer(localPath, { overwrite: overwrite || resume });
    let job;
    try { job = begin(ia, 'download'); } catch (e) { await target.abort(); throw e; }
    emit(job, { path, localPath: target.path });
    (async () => {
      try {
        let have = resume && target.size > 0 ? target.size : 0;
        let r;
        for (;;) {
          const start = have;
          r = await attempts(job, ia, (sess, n) => sess.client.download(path, {
            pkg, have: n > 0 && target.pos > 0 ? target.pos : start, signal: job.ac.signal, onProgress: progressOf(job),
            onStart: async ({ size, from }) => { await target.keep(from); emit(job, { total: size, done: from, retry: undefined, ...(from > 0 && { resumedFrom: from }) }); },
            sink: (chunk) => target.write(chunk),
          }));
          if (!(r.from > 0)) break;
          const sess = await acquire(ia, { signal: job.ac.signal });
          let dev;
          try { dev = await sess.client.info(path); } finally { release(sess); }
          const mine = await target.check();
          if (mine.size === dev.size && mine.crc32 === dev.crc32) break;
          await target.abort();
          target = await local.writer(localPath, { overwrite: true });
          have = 0;
          emit(job, { done: 0, resumedFrom: undefined });
        }
        await target.commit();
        finishOk(job, { bytes: r.bytes, path, localPath: target.path, ...(r.from > 0 && { resumedFrom: r.from }) });
      } catch (e) { await target.abort(); finishError(job, e); }
    })();
    return json(res, 202, { id: job.id, run: job.run, target: iaText(ia), localPath: target.path });
  }

  async function verifyRestart(job, ia, current, { prev, target, sn = null }) {
    job.waitAc = new AbortController();
    emit(job, { phase: 'restart-wait', done: undefined, total: undefined, rate: undefined, etaS: undefined });
    const signal = AbortSignal.any([job.waitAc.signal, job.ac.signal]);
    try {
      await closeSession(current);
      const t0 = now();
      let firstSilent = null;
      let lastRead = null;
      const probeOnce = async (signal) => {
        if (now() - t0 < restartSettleMs) return null;
        const left = Math.max(1, restartTimeoutMs - (now() - t0));
        const h = await getHub(ia, { signal, budget: { ms: left } });
        h.pingQueue ??= createPingQueue({ link: h.link, timing: pingTiming });
        const pr = await pingDep({ link: h.link, ia, timing: pingTiming, signal, queue: h.pingQueue });
        if (!(typeof pr === 'boolean' ? pr : pr?.reachable)) return { present: false };
        if (firstSilent !== null && now() - firstSilent >= restartSilentMs) return { present: true, version: null, firmware: null };
        if (lastRead !== null && now() - lastRead < restartAskMs) return { present: true, pending: true };
        let s = null;
        try {
          s = await acquire(ia, { signal, budget: { ms: left } });
          const fw = await readOpenKnxFirmware((pid) => s.transport.readProperty(pid));
          if (fw === null) { lastRead = now(); firstSilent ??= now(); return { present: true, pending: true }; }
          lastRead = null; firstSilent = null;
          return { present: true, version: fw !== 'foreign' ? fw.version : null, firmware: fw !== 'foreign' ? fw.firmware : null };
        } catch (e) { if (signal.aborted) throw e; lastRead = now(); firstSilent ??= now(); return { present: true, pending: true }; } finally { await closeSession(s); }
      };
      const probeDefaultOnce = async (signal) => {
        if (!sn || ia === DEFAULT_IA || now() - t0 < restartSettleMs) return null;
        const left = Math.max(1, restartTimeoutMs - (now() - t0));
        const h = await getHub(ia, { signal, budget: { ms: left }, forPing: true });
        const pr = await pingDefaultOn(h, signal);
        if (typeof pr === 'boolean' || !pr?.reachable || !sameSerial(pr.serial, sn)) return null;
        return { version: pr.firmware?.version ?? null, firmware: pr.firmware?.firmware ?? null };
      };
      let active = 0;
      const using = async (fn) => { active += 1; job.paused = false; try { return await fn(); } finally { active -= 1; if (active === 0) { job.paused = true; wakeHubWaiters(); } } };
      job.paused = true;
      wakeHubWaiters();
      const v = await waitRestart({
        signal, prev, target, timeoutMs: restartTimeoutMs, pollMs: restartPollMs, now, timers,
        probe: (sig) => using(() => probeOnce(sig)),
        probeDefault: sn ? (sig) => using(() => probeDefaultOnce(sig)) : null,
      });
      return v;
    } catch { return { state: 'skipped', version: null, firmware: null, sawAbsent: false }; } finally { job.waitAc = null; job.paused = false; }
  }

  async function fwupdate(ia, q, req, res) {
    const file = await bodyFile(req, q);
    const name = String(q.get('name') ?? q.get('file') ?? '').replace(/[\u0000-\u001f\u007f]/g, '').split(/[\\/]/).pop().slice(0, 120);
    const confirmed = new Set(String(q.get('confirm') ?? '').split(',').filter(Boolean));
    const prep = prepareFirmware({ file, name });
    if (!prep.ok) throw new ManagedError(400, 'invalidFirmware', N_('Die Datei ist keine passende Firmware für den Update über den Bus: {reason}'), { reason: prep.message });
    const job = begin(ia, 'fwupdate', { owner: windowOf(req) });
    const target = { version: q.get('targetVersion') || targetOfKnx(prep.knx).version || null, firmware: q.get('targetFirmware') || targetOfKnx(prep.knx).firmware || null };
    const beginEntry = () => {
      if (!flashLog || job.entry) return;
      try {
        job.entry = flashLog.begin({ way: 'knx', mode: 'fwupdate', device: q.get('deviceName') || null, sn: q.get('deviceSn') || null, target: iaText(ia), file: name || null, size: file.length, sha256: sha256Of(file), source: q.get('source') === 'catalog' ? (q.get('import') ? 'import' : 'catalog') : 'local', release: q.get('release') || null, version: target.version, firmware: target.firmware, prev: device ? firmwareVersionText(device) : null, apdu: apduInfo?.apdu ?? null });
        job.event = { ...job.event, logId: job.entry.id };
      } catch { job.entry = null; }
    };
    emit(job, { path: FIRMWARE_PATH, name, total: prep.payload.length, done: 0 });
    let sess = null;
    let device = null;
    let issues = [];
    let canResume = false;
    let versionOk = false;
    let checked = null;
    let key = null;
    let sn = q.get('deviceSn') || null;
    let apduInfo = null;
    try {
      sess = await acquire(ia, { signal: job.ac.signal });
      const feats = await sess.client.features();
      canResume = feats.resume === true;
      checked = feats;
      key = sess.hub?.key ?? null;
      if (!feats.update) throw new FileTransferError('noUpdateSupport');
      let version = null;
      try { version = await sess.client.version(); } catch (e) { if (!(e instanceof FileTransferError) || e.code !== 'noReply') throw e; }
      versionOk = !!version && (version.major > 0 || version.minor > 1 || (version.minor === 1 && version.revision >= 5));
      if (version && !version.compatible && q.get('force') !== '1') throw new FileTransferError('versionIncompatible', { params: { version: version.text } });
      device = await readDeviceFirmware((pid) => sess.transport.readProperty(pid));
      apduInfo = sess.transport.info?.() ?? null;
      try { sn = serialText(await sess.transport.readProperty(PID_SERIAL_NUMBER)) ?? sn; } catch (e) { if (e?.name === 'AbortError') throw e; }
      issues = compareFirmware(prep.knx, device);
      if (issues.length && !confirmed.has('mismatch')) throw new ManagedError(409, 'firmwareMismatch', N_('Die Firmware passt nicht zur Firmware im Gerät (anderes Gerät, ältere oder gleiche Version)'), { issues: issues.join(',') });
      if ((!prep.knx || !device) && !confirmed.has('unchecked')) throw new ManagedError(409, 'firmwareUnchecked', N_('Ob die Firmware zum Gerät passt, lässt sich nicht prüfen'), { issues: !prep.knx ? 'noTag' : 'noDevice' });
      if (ia !== DEFAULT_IA && !confirmed.has('defaultIa')) {
        let occupied = false;
        try { const pr = sess?.hub ? await pingDefaultOn(sess.hub, job.ac.signal) : null; occupied = typeof pr === 'boolean' ? pr : pr?.reachable === true; } catch (e) { if (job.ac.signal.aborted) throw e; }
        if (occupied) throw new ManagedError(409, 'defaultIaOccupied', N_('Unter der Standardadresse 15.15.255 antwortet bereits ein Gerät'));
      }
    } catch (e) {
      release(sess);
      if (!QUESTIONS.has(asManaged(e)?.code)) beginEntry();
      job.preStart = true;
      throw finishError(job, e, { seen: true });
    }
    beginEntry();
    release(sess);
    const sameWay = (s) => { if (!s || s.hub?.key !== key) throw new ManagedError(409, 'connectionChanged', N_('Die KNX-Verbindung wurde gewechselt; das Gerät wird nicht mehr beschrieben und die Firmware nicht eingespielt. Bitte das Update erneut starten.')); };
    (async () => {
      let current = null;
      try {
        let used = null;
        const r = await attempts(job, ia, async (s) => {
          sameWay(s);
          const f = await s.client.features();
          if (f.legacy && !checked.legacy) { s.client.forgetFeatures(); throw new FileTransferError('noReply'); }
          sameWay(s);
          const res = await s.client.upload(FIRMWARE_PATH, prep.payload, { resume: versionOk, verify: true, signal: job.ac.signal, onProgress: (p) => { if (p.done > (job.best ?? 0)) { job.best = p.done; job.lastProgress = now(); } progressOf(job)(p); }, onStart: (x) => { sameWay(s); job.stats ??= { at: now(), from: x.from, pkg: x.pkg }; job.stats.pkg = x.pkg; onUploadStart(job)(x); } });
          used = s;
          return res;
        }, { mayRetry: async () => canResume, endless: true });
        current = await acquire(ia, { signal: job.ac.signal });
        sameWay(current);
        let crcOk = r.crcOk === true;
        if (crcOk && current !== used) {
          const dev = await current.client.info(FIRMWARE_PATH);
          crcOk = dev.size === prep.payload.length && dev.crc32 === fileCrc32(prep.payload);
        }
        if (!crcOk) {
          sameWay(current);
          try { await current.client.remove(FIRMWARE_PATH); } catch { }
          throw new FileTransferError('firmwareCrcMismatch');
        }
        emit(job, { phase: 'start' });
        sameWay(current);
        await current.client.fwUpdate(FIRMWARE_PATH, { signal: job.ac.signal });
        const verify = await verifyRestart(job, ia, current, { prev: device ? { version: firmwareVersionText(device), firmware: firmwareNumberText(device) } : {}, target, sn });
        finishOk(job, { bytes: r.bytes, path: FIRMWARE_PATH, crcOk: true, restarting: true, verify });
      } catch (e) { finishError(job, e); } finally {
        await closeSession(current ?? hub?.sessions.get(ia));
        if (hub && hub.sessions.size === 0 && pinging === 0) await closeHub();
      }
    })();
    return json(res, 202, { id: job.id, run: job.run, target: iaText(ia), bytes: prep.payload.length, issues, device, knx: prep.knx });
  }

  function route(req, res, url, fail) {
    const m = ROUTE.exec(url.pathname);
    if (!m) return false;
    const op = m[1];
    const run = async () => {
      const isGet = req.method === 'GET' && op === 'download';
      if (req.method !== 'POST' && !isGet) throw new ManagedError(405, 'method', N_('Diese Methode ist hier nicht erlaubt'));
      if (network && !access?.required && MUTATING.has(op)) throw new ManagedError(403, 'noPassword', N_('Ohne Passwort im Netzbetrieb nicht erlaubt: Dateien auf dem Gerät ändern. Bitte OPENKNX_PASSWORD setzen.'));
      if (!access && crossSite(req)) throw new ManagedError(403, 'forbiddenOrigin', N_('Anfrage von einer fremden Seite abgelehnt'));
      return handle(op === 'features' ? 'version' : op, req, res, url, fail);
    };
    run().catch((e) => fail(res, e));
    return true;
  }

  const busyNow = () => jobs.size > 0 || pinging > 0 || pingWaiting.length > 0 || Boolean(hubOpening) || now() < busyUntil;
  const usesKey = (key) => busyNow() && ((hub !== null && hub.key === key) || (Boolean(hubOpening) && hubOpeningKey === key));
  async function closeIdle(key) {
    if (usesKey(key)) return false;
    if (hub !== null && hub.key === key) await closeHub();
    return true;
  }

  async function checkAddresses(key, addresses, { signal = null } = {}) {
    let state;
    try { state = { ...(knx?.monitor?.state?.() ?? {}), active: key, automatic: false, auto: false }; } catch { return null; }
    const target = connectionTargetOf(state, {});
    if (!target || target.kind === 'routing') return null;
    let conn;
    try { conn = await openTunnel(target, { signal }); } catch { return null; }
    const out = {};
    try {
      for (const a of addresses) {
        const ia = Number(a);
        if (!Number.isInteger(ia)) { out[a] = null; continue; }
        try { const r = await pingDep({ link: conn.link, ia, timing: pingTiming, signal }); out[a] = typeof r === 'boolean' ? r : Boolean(r?.reachable); } catch { out[a] = null; }
      }
    } finally { try { await conn.close(); } catch { } }
    return out;
  }

  return {
    route,
    ping,
    usesKey,
    closeIdle,
    checkAddresses,
    linkState: () => (jobs.size > 0 || pinging > 0 || pingWaiting.length > 0 || hubOpening || now() < busyUntil ? 'busy' : hub ? 'open' : 'idle'),
    snapshot: () => [...[...jobs.values()].filter((j) => !j.quiet).map((j) => j.event), ...last.values()].filter((e, i, a) => a.findIndex((x) => x.target === e.target) === i),
    async close() {
      closed = true;
      wakeHubWaiters();
      for (const j of jobs.values()) j.ac.abort();
      for (const target of [...ackTimers.keys()]) clearAck(target);
      await closeHub();
    },
  };
}

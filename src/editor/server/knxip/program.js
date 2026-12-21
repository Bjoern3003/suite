import crypto from 'node:crypto';
import { createImportJobs } from '../../../shared/core/import-jobs.js';
import { scanLine } from '../../../shared/core/line-scan.js';
import { createDeviceSession, PROGRAM_SESSION_TIMING, PROGRAM_RECONNECT_MS, switchProgModeOff, setRfBidirTimeout, setProgMode, RF_BIDIR_TIMEOUT, ProgModeError } from '../../../shared/core/prog-mode.js';
import { createSecureSession, etsSequence } from '../../../shared/server/knx-secure/session.js';
import { withSecureIa } from './ia-secure.js';
import { runProcedure, LoadRunError, maskHasLongApdu, stepsUnsupported, maskAccepted } from '../../core/load-run.js';
import { checkDeviceForPartial } from '../../core/partial-check.js';
import { readCurrentIp } from '../../core/ip-read.js';
import { askUser as askUserNow, askView, answerPending } from './program-ask.js';
import { createApduCache, effectiveApdu, normalizeApdu, etsInterfaceApdu, etsFallbackApdu, wayCap, ETS_MAX_COMMUNICATION_APDU, APDU_STD } from '../../../shared/core/apdu.js';
import { discoverWayPath, learnCouplerApdu, readDeviceApdu } from '../../../shared/core/apdu-discover.js';
import { iaText } from '../../../shared/core/knxip.js';
import { isRfMultiPath, sameRfTool } from '../../core/rf-path.js';
import { localOfLink, isCouplerItem, couplersFirst, startOrder } from './program-target.js';
import { createRfCouplerAccess, RfCouplerError, RF_COUPLER_MODE } from './rf-coupler.js';
import { createRfOnline, secureBidirOf, RF_BIDIR_REPLY_MS } from './rf-online.js';
import { parseAddress } from '../../../shared/core/line-scan.js';
import { createCouplerGate, isCouplerAddress } from '../../../shared/core/coupler-ready.js';
import { programIaByButton, programIaBySerial, overwriteIa, unloadIa, waitRfProgMode, IaProgramError, serialUsable, serialHex } from '../../../shared/core/ia-program.js';
import { factoryReset, restartDevice, DeviceResetError } from '../../../shared/core/device-reset.js';
import { ProgramError } from '../../core/program-plan.js';
import { BusError } from './bus.js';
import { openToolLink, guardLink, forTarget } from './tool-link.js';
import { secureLink, SecureOpenError } from './secure-link.js';
import { attachSecure, attachSecureCl, secureGap } from '../../core/load-secure.js';
import { deactivateOnDevice } from './secure-off.js';
import { openProxyWhiteList } from './proxy-white.js';
import { createOperationLinks } from './operation-links.js';
import { CLOUD_FINAL } from '../../../shared/core/cloud-connect.js';
import { USB_FINAL } from '../../../shared/core/usb-connect.js';
import { isUniqueError } from './tunnel-unique.js';
import { DeviceError } from './device.js';

const RECONNECT_WAIT_MS = 30000;
const RECONNECT_EVERY_MS = 1000;
const LOSS_WAIT_MS = 3500;
const PENDING_RESTART_MS = 60000;
export const PROGRAM_KINDS = Object.freeze(['ia', 'full', 'partial', 'unloadApp', 'unloadIa', 'unloadAll', 'factoryReset', 'restart']);
const fail = (status, code) => { throw new DeviceError(status, code); };

export function rfOptionsOf(r, { link, timing, signal, secureTiming = {}, maxWay = null }, { checkDoa = false, mode } = {}) {
  if (!r?.rf || (checkDoa && !r.doa)) return {};
  const access = r.coupler && !r.direct ? createRfCouplerAccess({ link, couplerIa: parseAddress(r.coupler.ia), timing, signal, doa: r.doa, checkDoa, ...(mode !== undefined && { mode }), ...(typeof r.couplerSecure === 'function' ? { secure: () => { const s = r.couplerSecure(); return s ? { ...s, timing: secureTiming, maxWay } : null; } } : {}) }) : {};
  const multi = isRfMultiPath(r);
  const viaCoupler = !!(r.coupler && !r.direct);
  return { rf: { doa: r.doa ?? null, systemBroadcast: r.direct === true && r.rfInterface === true, ...access, ...(multi ? { multi: true } : {}), ...(r.slow === true ? { slow: true } : {}), ...(viaCoupler && (r.semi === true || r.slow === true) ? { snp: true } : {}) } };
}

const toolText = (l) => (l?.medium ? `${l.medium}${l.address ? ` ${l.address}` : ''}` : '–');

export const isRfSlowLoad = (rfp) => !!(rfp?.rf === true && rfp.slow === true && rfp.coupler && rfp.direct !== true && isRfMultiPath(rfp));

function errorOf(e) {
  const r = errorBase(e);
  return e?.addressSet === true ? { ...r, addressSet: true, ipConfig: true } : r;
}
function markIpFailure(e) {
  const err = e instanceof Error ? e : Object.assign(new Error(String(e?.message ?? e)), { code: e?.code });
  err.addressSet = true;
  return err;
}
function errorBase(e) {
  if (e instanceof LoadRunError) return { code: e.code, params: e.params, stepIndex: e.stepIndex, op: e.op, wrote: e.wrote, unloaded: e.unloaded, deviceUnloaded: e.deviceUnloaded };
  if (e instanceof IaProgramError || e instanceof RfCouplerError || e instanceof DeviceResetError || e instanceof ProgramError) return { code: e.code, params: e.params };
  if (e instanceof BusError) return { code: e.code, detail: e.detail, ...(e.params && { params: e.params }) };
  return { code: e?.code === 'ownAddress' ? 'closed' : 'connect', detail: String(e?.detail ?? e?.message ?? e) };
}

function settleSilent(ctx, apdu) {
  if (!apdu?.interfaceUnreported || apdu.interfaceSilent) return apdu;
  const device = normalizeApdu(apdu.device);
  if (device === null || device <= APDU_STD || apdu.used !== APDU_STD) return apdu;
  collectIssues(ctx, [{ code: 'apduInterfaceSilent', apdu: APDU_STD }]);
  return { ...apdu, interfaceSilent: true };
}
function logApdu(ctx, spec, info, way) {
  if (info.ignored?.length) collectIssues(ctx, [{ code: 'apduCouplerIgnored', couplers: info.ignored.map((c) => c.address).join(','), reason: info.ignored.some((c) => c.reason === 'notCoupler') ? 'noConnection,notCoupler' : 'noConnection' }]);
  ctx.action?.device('apdu', { device: spec.address ?? null, interface: info.interface ?? 'unknown', interfaceVia: info.interfaceVia ?? '-', way: info.way ?? 'unknown', wayKnown: info.wayKnown ? 1 : 0, pathVia: info.pathVia ?? 'address', couplers: info.couplers.length ? info.couplers.map((c) => `${c.address}=${c.ignored ? 'ignored' : `${c.apdu ?? 'unknown'}${c.source === 'standard' ? 'std' : c.source === 'device' ? 'dev' : ''}`}`).join(',') : '-', ignored: info.ignored?.length ? info.ignored.map((c) => c.address).join(',') : '-', offer: way });
}

function collectIssues(ctx, list) {
  if (!ctx.issues || !Array.isArray(list)) return;
  for (const i of list) {
    if (!i || typeof i !== 'object') continue;
    let key;
    try { key = JSON.stringify(i); } catch { key = String(i?.code); }
    if (!ctx.issueKeys.has(key)) { ctx.issueKeys.add(key); ctx.issues.push(i); }
  }
}
const VISIBLE_ISSUES = new Set(['associationNotPlaced', 'ipConfigSkipped']);
const visibleIssue = (i) => VISIBLE_ISSUES.has(i?.code) && (i.code !== 'ipConfigSkipped' || i.reason === 'unsupported');
const visibleNotes = (issues) => (issues ?? []).filter(visibleIssue).map(({ code, links, reason }) => ({ code, ...(Number.isInteger(links) ? { links } : {}), ...(code === 'ipConfigSkipped' ? { reason } : {}) }));
function logIssues(action, item, ctx) {
  if (!action?.note || !ctx.issues?.length) return;
  for (const i of ctx.issues) {
    if (ctx.issueLogged?.has(i)) continue;
    const { code, ...rest } = i;
    try { action.note('issue', { device: item.address ?? item.name ?? null, code: code ?? 'unknown', ...rest }); } catch { }
  }
}
function logIssueNow(action, spec, ctx, issue) {
  if (!issue || typeof issue !== 'object' || !ctx.issues) return;
  const n = ctx.issues.length;
  collectIssues(ctx, [issue]);
  if (ctx.issues.length === n) return;
  (ctx.issueLogged ??= new Set()).add(ctx.issues[n]);
  if (!action?.note) return;
  const { code, ...rest } = issue;
  try { action.note('issue', { device: spec.address ?? spec.name ?? null, code: code ?? 'unknown', ...rest }); } catch { }
}

function logProcedureHead(action, spec, plan, kind, offer) {
  if (!action?.note) return;
  try {
    action.note('procedure', { device: spec.address ?? null, kind, style: plan.style ?? null, requested: plan.fallback?.requested ?? (kind === 'full' ? 'all' : plan.sub ?? null), sub: plan.sub ?? null, procedure: plan.procedure ?? null,
      part: plan.part ?? null, fallback: plan.fallback?.reason ?? null, derived: plan.derived?.reason ?? null, prefer: plan.preferPartial ? 1 : null, steps: plan.steps?.length ?? 0, first: plan.steps?.[0]?.op ?? null, apdu: offer ?? null,
      fragments: Array.isArray(plan.fragments) ? plan.fragments.length : null, plain: Array.isArray(plan.fragments) ? plan.fragments.filter((m) => m === null).length : null,
      merges: Array.isArray(plan.fragments) && plan.fragments.some((m) => m !== null) ? plan.fragments.filter((m) => m !== null).join(',') : null,
      planIssues: [...new Set((plan.issues ?? []).map((i) => i?.code).filter(Boolean))].join(',') || null });
  } catch { }
}
function logProcedureSteps(action, spec, e) {
  if (!action?.note) return;
  for (const x of e.steps ?? []) {
    try { action.note('procedure-step', { device: spec.address ?? null, phase: e.phase, ...x }); } catch { }
  }
}

export { isCouplerItem, couplersFirst };

const APDU_RETRY = new Set(['noReply', 'refused', 'connectionClosed']);
const APDU_NO_RETRY_OPS = new Set(['Restart', 'MasterReset']);
export const RETURN_LENGTH_EXCEEDS_APDU = 0xf4;
export function apduRetryReason(e, session) {
  if (!(e instanceof LoadRunError) || !APDU_RETRY.has(e.code)) return false;
  if (e.code === 'refused') return (e.cause?.returnCode ?? session?.lastRefusal?.()?.returnCode) === RETURN_LENGTH_EXCEEDS_APDU;
  const failed = e.cause?.apduLength;
  if (!Number.isInteger(failed)) return true;
  return failed > Math.max(session?.confirmedApdu?.() ?? 0, APDU_STD);
}

export function etsWayInfo(path, link, maxWay = ETS_MAX_COMMUNICATION_APDU) {
  const iface = etsInterfaceApdu(path.interface, link.routing === true);
  const ignored = path.couplers.filter((c) => c.ignored === true).map((c) => ({ address: c.address, reason: c.ignoredReason ?? 'noConnection' }));
  const substituted = path.couplers.some((c) => c.ignored !== true && (c.source === 'standard' || c.fromDevice === true));
  const eff = effectiveApdu({ interface: iface, device: null, couplers: path.couplers.filter((c) => c.ignored !== true), pathKnown: path.pathKnown, maxWay });
  const wayMax = eff.wayKnown ? eff.way : null;
  return { way: wayMax ?? APDU_STD, info: { way: wayMax, wayKnown: eff.wayKnown && !substituted, interface: iface, interfaceVia: path.interfaceVia ?? null, interfaceAddress: path.interfaceAddress ?? null,
    ...(link.interfaceSilent === true && iface === null && normalizeApdu(maxWay) > APDU_STD && path.couplers.every((c) => c.ignored === true || normalizeApdu(c.apdu) > APDU_STD) && { interfaceUnreported: true }),
    couplers: path.couplers.map((c) => ({ address: c.address, apdu: normalizeApdu(c.apdu), ...(c.ignored === true && { ignored: true }), ...((c.source === 'knxprod' || c.source === 'standard') && { source: c.source }), ...(c.fromDevice === true && { source: 'device' }) })), ...(ignored.length && { ignored }) } };
}

export { sourceSegmentKnown } from './router-ets.js';
import { sourceSegmentKnown, projectCouplersOf, createRouterEts } from './router-ets.js';
import { segmentCouplersOf } from './segment-couplers.js';

export function createProgramService({ fixedOf = null, multicastOf = null, bus, timing = {}, newId = () => crypto.randomBytes(12).toString('base64url'), reserved = null, now = () => Date.now(), interfaceLink = null, routerApdu = null, routerEts: sharedRouterEts = null, lineKnown = null, deviceAt = null, segmentCouplers = null, telegramLog = null, chosenKey = null, maxWay = null, ignoreProgMode = null, quietBlink = null } = {}) {
  const segmentCache = new WeakMap();
  const segmentsOf = (meta) => {
    if (!segmentCache.has(meta)) { segmentCache.set(meta, segmentCouplersOf(segmentCouplers, meta.project, [])); }
    return segmentCache.get(meta);
  };
  const wayCapNow = () => wayCap(typeof maxWay === 'function' ? maxWay() : maxWay);
  const busOf = typeof bus === 'function' ? bus : () => bus;
  const jobs = createImportJobs({ newId });
  const COUPLER_FRESH_MS = 60 * 1000;
  const BATCH_KEEP_MS = 10 * 60 * 1000;
  const couplerGate = createCouplerGate({ now, freshMs: COUPLER_FRESH_MS, keepMs: BATCH_KEEP_MS });
  let jobSeq = 0;
  const IFACE_FIELDS = ['maxApdu', 'maxApduVia', 'interfaceChecked', 'interfaceTimedOut', 'interfaceSilent', 'interfaceLast'];
  async function ifLink(ctx, link, signal) {
    if (!link || link.interfaceChecked || !link.endpoint) return interfaceLink(link, signal);
    const key = link.endpoint.key ?? '';
    const memo = ctx.ifaceMemo?.get(key);
    if (memo) {
      const q = await interfaceLink(link, signal, { quick: true });
      if (q?.interfaceChecked || q?.maxApdu > 0) return q;
      return { ...link, ...memo };
    }
    const out = await interfaceLink(link, signal);
    if (out?.interfaceChecked && !signal?.aborted) (ctx.ifaceMemo ??= new Map()).set(key, Object.fromEntries(IFACE_FIELDS.filter((f) => out[f] !== undefined).map((f) => [f, out[f]])));
    return out;
  }
  const lostLinks = new Map();
  const linkKey = (b) => { try { return b.status().target?.key ?? ''; } catch { return ''; } };
  const reconnectTiming = () => ({ waitMs: timing.reconnect?.waitMs ?? RECONNECT_WAIT_MS, everyMs: timing.reconnect?.everyMs ?? RECONNECT_EVERY_MS, lossMs: timing.reconnect?.lossMs ?? LOSS_WAIT_MS, pendingMs: timing.reconnect?.pendingMs ?? PENDING_RESTART_MS });
  const pendingRestarts = new Map();
  const restartPending = (b) => { const m = pendingRestarts.get(linkKey(b)); return !!m && now() - m.at < reconnectTiming().pendingMs; };
  const pause = (ms, signal) => new Promise((resolve) => {
    const done = () => { clearTimeout(t); signal?.removeEventListener('abort', done); resolve(); };
    const t = setTimeout(done, ms);
    t.unref?.();
    signal?.addEventListener('abort', done, { once: true });
  });
  async function whileLost(b, signal, fn, { consume = true, key: fixed = null, hold = false } = {}) {
    const key = fixed ?? linkKey(b);
    const R = reconnectTiming();
    const since = now();
    for (;;) {
      try { const r = await fn(); if (consume) lostLinks.delete(key); return r; } catch (e) {
        const m = lostLinks.get(key) ?? (hold ? { at: since } : null);
        if (!m || CLOUD_FINAL.has(e?.code) || USB_FINAL.has(e?.code) || isUniqueError(e) || e?.name === 'AbortError' || signal?.aborted || now() - m.at >= R.waitMs) throw e;
        try { b.reconcile?.(); } catch { }
        await pause(R.everyMs, signal);
      }
    }
  }
  const gateTag = (batch, jobTag) => (typeof batch === 'string' && batch ? `batch:${batch}` : jobTag);
  const batchLinks = createOperationLinks({ now, keepMs: BATCH_KEEP_MS });
  const batchFails = new Map();
  const choiceFor = (project) => { try { return chosenKey?.(project) ?? null; } catch { return null; } };
  async function acquireFor(b, batch, project, opts) {
    const known = typeof batch === 'string' && batch ? batchFails.get(batch) : null;
    if (known && known.chosen === choiceFor(project) && now() - known.at <= BATCH_KEEP_MS) throw known.error;
    try { return await b.acquire(opts); } catch (e) {
      if (CLOUD_FINAL.has(e?.code) && typeof batch === 'string' && batch) {
        for (const [k, m] of batchFails) if (now() - m.at > BATCH_KEEP_MS) batchFails.delete(k);
        batchFails.set(batch, { error: e, chosen: choiceFor(project), at: now() });
      }
      throw e;
    }
  }
  const deviceMemory = new Map();
  const routerEts = sharedRouterEts ?? createRouterEts({ routerApdu });
  const routerKey = (project, ia) => `${project ?? ''}|${iaText(ia)}`;
  const deviceApduOf = (project, ia) => ({
    get: () => deviceMemory.get(routerKey(project, ia)) ?? null,
    set: (v) => { if (normalizeApdu(v) !== null) deviceMemory.set(routerKey(project, ia), v); },
  });
  let last = null;
  const running = () => !!last && last.state === 'running';
  const busy = () => running();

  function gate(bound = null, forIa = null) {
    if (busy()) fail(409, 'busy');
    const b = busOf(bound, bound ? null : forIa);
    const target = bound ? (b.targetFor?.(bound) ?? b.status().target) : b.status(undefined, { forIa }).target;
    if (!target) fail(409, 'none');
    return b;
  }

  async function readSerial(link, ia, signal) {
    try {
      const r = await scanLine({ line: '0.0', targets: [ia], link, status: false, application: false, details: true, progModeSearch: false, timing: timing.scan ?? {}, signal });
      const s = serialHex(r.found[0]?.serial);
      return s && serialUsable(s) ? s : null;
    } catch { return null; }
  }

  async function negotiate(spec, ctx, signal, meta) {
    const std = { way: APDU_STD, info: { way: null, wayKnown: false, interface: null, interfaceVia: null, pathVia: null, device: null, used: null, adapted: false, couplers: [] } };
    if (!Number.isInteger(spec.ia)) return std;
    if (Number.isInteger(spec.mask) && !maskHasLongApdu(spec.mask)) return std;
    try {
      const ets = routerEts(meta.project);
      if (ets.session(spec.ia) === null) {
        const learned = await learnCouplerApdu({ link: ctx.link, ia: spec.ia, mask: spec.mask, cache: ctx.cache, timing: timing.session ?? {}, signal });
        if (learned?.reason === 'ok' && normalizeApdu(learned.apdu) !== null) { try { ets.remember(spec.ia, learned.apdu); } catch { } }
      }
      const sourceKnown = sourceSegmentKnown(ctx.link, meta.project, lineKnown);
      const path = await discoverWayPath({ link: ctx.link, ia: spec.ia, cache: ctx.cache, timing: timing.session ?? {}, signal, ets, sourceKnown, segmentCouplers: segmentsOf(meta), projectCouplers: projectCouplersOf(deviceAt, meta.project, ctx.link) });
      const { way, info } = etsWayInfo(path, ctx.link, wayCapNow());
      return { way, info: { ...info, pathVia: path.pathVia ?? null, device: null, used: null, adapted: false } };
    } catch (e) {
      if (signal?.aborted || e?.name === 'AbortError' || e?.code === 'closed') throw e;
      return std;
    }
  }

  const askUser = (meta, item, question, signal) => askUserNow({ meta, item, question, signal, now, prompt: timing.prompt });

  async function overwriteRfSecure({ spec, item, ctx, signal, opts, secured, rfOf, couplerSecure }) {
    const T = timing;
    const link = ctx.link;
    const oldIa = spec.oldIa;
    const newIa = spec.ia;
    const access = { keys: spec.secure.keys, sequence: () => spec.secure.sequence, persist: spec.secure.onSecure };
    const secTiming = { secureSyncMs: T.secureSyncMs, secureSyncGapMs: T.secureSyncGapMs, secureNow: T.secureNow };
    const sl = await ifLink(ctx, link, signal).catch((e) => { if (signal?.aborted) throw e; return link; });
    const slow = spec.rf.slow === true;
    const onPress = (on) => { if (on) item.phase = 'pressButton'; else if (item.phase === 'pressButton') item.phase = null; };
    const atAddress = async (target, fn) => {
      const sec = secureLink(sl, { ia: target, access, timing: secTiming, maxWay });
      const white = await ctx.openWhite?.(target, { broadcast: false });
      const rfOn = createRfOnline({ link, ctx: spec.rf, ia: target, timing: { ...T.session, ...T.reset }, signal, couplerSecure, ...(slow ? { bidir: secureBidirOf({ securedLink: sec.link, ia: target, timing: { ...T.session, ...secTiming }, signal }) } : {}) });
      try {
        await rfOn?.connect({ strict: true, secure: true, onPress });
        return await fn(sec.link);
      } finally {
        sec.finish();
        await rfOn?.release();
        await white?.close();
      }
    };
    item.phase = 'progModeOn';
    try {
      await atAddress(oldIa, (l) => setProgMode({ ia: oldIa, link: l, on: true, timing: { ...T.session } }));
    } catch (e) {
      if (e instanceof ProgModeError && ['noReply', 'closed', 'refused'].includes(e.code) && !(e instanceof SecureOpenError)) throw new IaProgramError('oldIaNoReply', { oldIa });
      throw e;
    }
    item.phase = null;
    const white = await ctx.openWhite?.(newIa, {});
    let r;
    try {
      r = await secured((secure) => programIaByButton({ ...opts, secure, serial: spec.serial ?? spec.secure.serial ?? null, ...rfOf({ checkDoa: true }) }));
    } finally { await white?.close(); }
    item.phase = 'restarting';
    const rs = await atAddress(newIa, (l) => restartDevice({ link: l, ia: newIa, signal, timing: { ...T.session, ...T.reset } }));
    item.phase = null;
    return { ...r, via: 'overwrite', oldIa, restarted: true, ...(rs?.linkLost && { linkLost: true }) };
  }

  async function runItem(spec, item, ctx, signal, meta) {
    const link = ctx.link;
    const T = timing;
    const ia = spec.ia;
    const phase = (p) => { item.phase = p; };
    const couplerSecureOf = (sp) => (typeof sp?.rfCouplerSecure === 'function' ? () => { const s = sp.rfCouplerSecure(); return s ? { ...s, timing: { secureSyncMs: T.secureSyncMs, secureSyncGapMs: T.secureSyncGapMs, secureNow: T.secureNow }, maxWay } : null; } : null);
    const rfOf = (opts = {}) => rfOptionsOf(spec.rf, { link, timing: { ...T.session, ...T.ia }, signal, secureTiming: { secureSyncMs: T.secureSyncMs, secureSyncGapMs: T.secureSyncGapMs, secureNow: T.secureNow }, maxWay }, opts);
    if ((spec.rf?.rf === true || spec.plan?.rf?.rf === true || spec.rfOnline?.rf === true) && 'local' in spec) {
      const used = localOfLink(link);
      if (!sameRfTool(spec.local, used)) throw new ProgramError('rfConnectionMismatch', { address: spec.address ?? '–', planned: toolText(spec.local), used: toolText(used) });
    }
    const viaReset = meta.kind === 'unloadIa' && spec.unloadViaReset === true && !!spec.secureOps;
    const appViaReset = meta.kind === 'unloadApp' && spec.unloadAppViaReset === true && !!spec.secureOps;
    switch (viaReset || appViaReset ? 'factoryReset' : meta.kind) {
      case 'ia': {
        const opts = { link, ia, signal, timing: { ...T.session, ...T.ia }, ignoreIas: ignoreProgMode, quiet: quietBlink, onState: (s) => { phase(s.phase); if (s.round) item.round = s.round; item.progModeCount = s.phase === 'multipleProgMode' || s.phase === 'foreignProgMode' ? s.count : null; } };
        if (spec.maskExpect && meta.mode === 'button' && !spec.secure) {
          const me = spec.maskExpect;
          opts.maskCheck = { accepts: (m) => maskAccepted(m, me.mask, me.compatible), expected: me.expected };
        }
        const secured = (fn) => withSecureIa({ link, secure: spec.secure, signal, timing: T, now: T.secureNow, ia }, fn);
        const ipSkip = (reason, e = null) => collectIssues(ctx, [{ code: 'ipConfigSkipped', reason, ...(e ? { cause: e.code, ...(e.params?.op ? { op: e.params.op } : {}), ...(e.params?.family ? { family: e.params.family } : {}) } : {}) }]);
        let ipConfigDone = false;
        if (spec.ipConfig?.skipped) ipSkip(spec.ipConfig.skipped, spec.ipConfig.code ? { code: spec.ipConfig.code, params: spec.ipConfig.params } : null);
        if (spec.ipConfig?.steps?.length && !spec.secure) {
          const { way, info } = await negotiate(spec, ctx, signal, meta);
          item.apdu = info;
          logApdu(ctx, spec, info, way);
          opts.beforeRestart = async (session, { mask }) => {
            const bad = stepsUnsupported(spec.ipConfig.steps, mask, spec.ipConfig.expect);
            if (bad) { ipSkip('unsupported', bad); return; }
            collectIssues(ctx, spec.ipConfig.issues ?? []);
            let offer = way;
            let fellBack = false;
            for (;;) {
              try {
                const r = await runProcedure(spec.ipConfig.steps, session, { expect: { ...spec.ipConfig.expect, mask }, signal, timing: T.run, wayApdu: offer, negotiate: true, deviceApdu: deviceApduOf(meta.project, ia), apduRetryPossible: !fellBack });
                collectIssues(ctx, r.issues);
                item.apdu = settleSilent(ctx, { ...item.apdu, device: r.apdu?.device ?? null, used: r.apdu?.used ?? null });
                if (r.aborted) throw Object.assign(new Error('aborted'), { name: 'AbortError' });
                ctx.action?.device('ip-config', { device: spec.address ?? null, steps: r.steps, bytes: r.bytes, apdu: r.apdu?.used ?? '' });
                ipConfigDone = true;
                return;
              } catch (e) {
                if (e?.name === 'AbortError') throw e;
                collectIssues(ctx, e?.issues);
                const used = session.maxApdu();
                item.apdu = { ...item.apdu, used };
                if (e instanceof LoadRunError && !fellBack && apduRetryReason(e, session) && e.stepIndex !== undefined && etsFallbackApdu(used) !== null && !signal?.aborted) {
                  fellBack = true;
                  offer = etsFallbackApdu(used);
                  item.apdu = { ...item.apdu, adapted: true, from: used };
                  try {
                    if (session.isClosed()) { await session.open(); await session.deviceDescriptor(); }
                  } catch (e2) { throw markIpFailure(e2); }
                  continue;
                }
                throw markIpFailure(e);
              }
            }
          };
        }
        if (spec.secure && meta.mode === 'overwrite' && isRfMultiPath(spec.rf)) {
          const r = await overwriteRfSecure({ spec, item, ctx, signal, opts, secured, rfOf, couplerSecure: couplerSecureOf({ rfCouplerSecure: spec.rfCouplerSecure ?? spec.rf.couplerSecure }) });
          return { ...r, serial: r.serial ?? spec.serial ?? spec.secure.serial ?? null };
        }
        const r = spec.secure ? await secured((secure) => (meta.mode === 'button'
          ? programIaByButton({ ...opts, secure, ...(spec.systemBroadcast?.systemBroadcast === true ? { serialInProgMode: { systemBroadcast: true } } : {}), ...rfOf({ checkDoa: true }) })
          : programIaBySerial({ ...opts, secure, serial: spec.serial ?? spec.secure.serial, ...(meta.mode === 'overwrite' ? { expectPrevious: spec.oldIa } : rfOf({ checkDoa: true })) })))
          : meta.mode === 'serial' ? await programIaBySerial({ ...opts, serial: spec.serial, ...(spec.couplerDoa ? { couplerDoa: spec.couplerDoa } : {}), ...rfOf({ checkDoa: true }) })
            : meta.mode === 'overwrite' ? await overwriteIa({ ...opts, oldIa: spec.oldIa })
              : await programIaByButton({ ...opts, ...(spec.systemBroadcast?.systemBroadcast === true ? { serialInProgMode: { systemBroadcast: true } } : {}), ...(spec.couplerSnp === true ? { couplerSnp: { doa: spec.couplerDoa ?? null } } : {}), ...rfOf({ checkDoa: true }) });
        if (r.linkLost && r.via !== 'serial' && !(r.serial && serialUsable(r.serial))) ctx.action?.device('serial-skipped', { device: spec.address ?? null, reason: 'linkLost' });
        const serial = r.via === 'serial' ? r.serial : (r.serial && serialUsable(r.serial) ? r.serial : null) ?? (r.linkLost ? null : await readSerial(link, ia, signal));
        return { ...r, serial, configLoaded: !spec.ipConfig || ipConfigDone };
      }
      case 'unloadIa': {
        const opts = { link, signal, timing: { ...T.session, ...T.ia }, ignoreIas: ignoreProgMode, quiet: quietBlink, onState: (s) => phase(s.phase) };
        const unloadedIa = spec.unloadedIa ?? 0xffff;
        if (spec.secure) return withSecureIa({ link, secure: spec.secure, signal, timing: T, now: T.secureNow }, (secure) => unloadIa({ ...opts, unloadedIa, secure, serial: spec.serial ?? spec.secure.serial }));
        return meta.mode === 'serial' ? unloadIa({ ...opts, unloadedIa, serial: spec.serial, ...rfOf({ mode: RF_COUPLER_MODE.open }) }) : unloadIa({ ...opts, unloadedIa, ...rfOf({ mode: RF_COUPLER_MODE.open }) });
      }
      case 'factoryReset':
      case 'restart': {
        let sec = null;
        const secTiming = { secureSyncMs: T.secureSyncMs, secureSyncGapMs: T.secureSyncGapMs, secureNow: T.secureNow };
        if (spec.secureOps) {
          const sl = await ifLink(ctx, link, signal).catch((e) => { if (signal?.aborted) throw e; return link; });
          sec = secureLink(sl, { ia, access: { keys: spec.secureOps.keys, sequence: () => spec.secureOps.sequence, persist: spec.secureOps.onSecure }, timing: secTiming, maxWay });
        }
        const slowSecure = !!sec && isRfMultiPath(spec.rfOnline) && spec.rfOnline.slow === true;
        const rfOn = createRfOnline({ link, ctx: spec.rfOnline, ia, timing: { ...T.session, ...T.reset }, signal, couplerSecure: couplerSecureOf(spec), ...(slowSecure ? { bidir: secureBidirOf({ securedLink: sec.link, ia, timing: { ...T.session, ...secTiming }, signal }) } : {}) });
        try {
          if (viaReset && isRfMultiPath(spec.rfOnline)) {
            const rfw = rfOptionsOf({ ...spec.rfOnline, couplerSecure: spec.rfCouplerSecure }, { link, timing: { ...T.session, ...T.ia }, signal, secureTiming: secTiming, maxWay }, { mode: RF_COUPLER_MODE.open });
            if (rfw.rf?.open) await waitRfProgMode({ link, ia, rf: rfw.rf, signal, timing: { ...T.session, ...T.ia }, onState: (s) => { phase(s.phase === 'waitProgMode' ? 'pressButton' : s.phase); if (s.round) item.round = s.round; } });
            phase(null);
          }
          if (rfOn) { await rfOn.connect({ strict: true, secure: !!spec.secureOps, onPress: (on) => { if (on) phase('pressButton'); else if (item.phase === 'pressButton') phase(null); } }); }
          if (meta.kind === 'restart') return await restartDevice({ link: sec?.link ?? link, ia, signal, timing: { ...T.session, ...T.reset } });
          const r = await factoryReset({ link: sec?.link ?? link, ia, mask: spec.mask ?? undefined, keepIa: appViaReset || (!viaReset && meta.keepIa === true), signal, timing: { ...T.session, ...T.reset } });
          if (sec?.reset) spec.secureOps.onSecure({ kind: 'factory', renewToolKey: true, eraseCode: 2 });
          return r;
        } finally {
          sec?.finish();
          await rfOn?.release();
        }
      }
      default: {
        const sessionTiming = { ...PROGRAM_SESSION_TIMING, reconnectMs: PROGRAM_RECONNECT_MS, ...(T.session ?? {}) };
        const rfp = spec.plan?.rf;
        const slowLoad = isRfSlowLoad(rfp);
        const secureLoad = (spec.plan?.expect?.secure && spec.secure) ? spec.secure : null;
        let ssShared = null;
        const ssOf = () => (ssShared ??= createSecureSession({ seq: secureLoad.sequence ?? 0, now: T.secureNow }));
        const bidirHooks = [];
        const bidirTimeout = async (seconds, { optional = false, replyMs } = {}) => {
          const hook = secureLoad ? ssOf().bind({ src: link.ia, key: new Uint8Array(16) }) : null;
          if (hook) bidirHooks.push(hook);
          const s = createDeviceSession({ link, ia, own: link.ia, timing: { ...sessionTiming, ...(replyMs !== undefined ? { replyMs, appRetries: 0 } : {}) }, maxApdu: APDU_STD, signal, ...(hook ? { secure: hook } : {}) });
          try {
            if (hook) {
              const run = { commissioning: secureLoad.commissioning, own: link.ia, ia, ss: ssOf(), hook, keys: secureLoad.keys, syncMs: T.secureSyncMs, syncGapMs: T.secureSyncGapMs, toJSON: () => '[secure]' };
              const wayApdu = Math.min(etsInterfaceApdu(link.maxApdu, link.routing === true) ?? APDU_STD, wayCapNow());
              try {
                await attachSecureCl({ session: s, sec: run, wayApdu, issues: [] }, { fail: (code) => { throw new ProgModeError(code); }, order: secureLoad.keys().loaded ? 'toolKey' : secureLoad.commissioning });
              } catch (e) { if (optional && e instanceof ProgModeError && !signal?.aborted) return null; throw e; }
            } else s.openConnectionless();
            return await setRfBidirTimeout(s, seconds, { optional });
          } finally { await s.close().catch(() => {}); }
        };
        const rfOn = createRfOnline({ link, ctx: rfp, ia, timing: sessionTiming, signal, couplerSecure: couplerSecureOf(spec), ...(secureLoad && slowLoad ? { bidir: (seconds, o) => bidirTimeout(seconds, { ...o, replyMs: sessionTiming.bidirReplyMs ?? RF_BIDIR_REPLY_MS }) } : {}) });
        let rfProbed = false;
        const fastMode = rfOn && (rfOn.multi || rfOn.wait) ? async () => {
          if (!rfProbed) { rfProbed = true; await rfOn.connect({ strict: true, secure: !!(spec?.secure || spec?.plan?.expect?.secure), onPress: (on) => { if (on) phase('pressButton'); else if (item.phase === 'pressButton') phase(null); } }); } else await rfOn.beforeConnect();
        } : null;
        try {
        if (Number.isInteger(spec.ia) && !spec.plan.upToDate) {
          if (ctx.gate.pending(ctx.tag).length) item.phase = 'waitCoupler';
          const { waited } = await ctx.gate.wait({ link, target: spec.ia, timing: timing.session ?? {}, signal, tag: ctx.tag, segmentCouplers: segmentsOf(meta) });
          if (item.phase === 'waitCoupler') item.phase = null;
          if (waited.length) item.couplerWait = waited;
        }
        if (spec.deviceCheck && spec.replanFull && !spec.plan.upToDate) {
          await fastMode?.();
          const chk = createDeviceSession({ link, ia, own: link.ia, timing: sessionTiming, maxApdu: T.apdu ?? APDU_STD, repeats: 3 });
          const report = {};
          let back;
          try {
            back = await checkDeviceForPartial({ session: chk, check: spec.deviceCheck, signal, report });
            if (chk.hasConflict?.() === true) throw new LoadRunError('addressConflict');
          } finally { await chk.close().catch(() => {}); }
          if (back?.reason === 'deviceAppMismatch') {
            const want = spec.deviceCheck;
            throw new LoadRunError('differentProgramLoaded', { found: report.found?.id ?? null, expected: want.applicationId ?? want.appId4 ?? want.programVersion ?? null });
          }
          if (back?.reason === 'deviceAp2Mismatch') throw new LoadRunError('ap2ProgramMismatch', { found: report.found?.id ?? null, expected: spec.deviceCheck.applicationId2 ?? null });
          if (back?.reason === 'deviceCheckFailed' && spec.plan.standardCheck === true) { item.upToDate = true; return { upToDate: true }; }
          if (back) spec.plan = { ...spec.replanFull(), fallback: back };
          spec.deviceCheck = null;
        }
        let plan = spec.plan;
        collectIssues(ctx, plan.issues);
        item.sub = plan.sub;
        item.fallback = plan.fallback;
        item.upToDate = plan.upToDate === true;
        if (plan.upToDate) return { upToDate: true };
        if (spec.promptCheck) {
          const check = spec.promptCheck;
          spec.promptCheck = null;
          await fastMode?.();
          const chk = createDeviceSession({ link, ia, own: link.ia, timing: sessionTiming, maxApdu: T.apdu ?? APDU_STD, repeats: 3 });
          const report = {};
          let back;
          try {
            back = await checkDeviceForPartial({ session: chk, check, signal, report });
            if (chk.hasConflict?.() === true) throw new LoadRunError('addressConflict');
          } finally { await chk.close().catch(() => {}); }
          if (back && (back.reason === 'deviceNotLoaded' || back.reason === 'deviceAppMismatch')) {
            if (!(await askUser(meta, item, { kind: 'fullDownload', reason: back.reason, found: report.found ?? null, project: spec.promptApp ?? null }, signal))) throw Object.assign(new Error('Abgebrochen'), { name: 'AbortError' });
          }
        }
        const { way, info } = await negotiate(spec, ctx, signal, meta);
        item.apdu = info;
        logApdu(ctx, spec, info, way);
        let offer = way;
        let fellBack = false;
        let touched = false;
        let wrote = false;
        let deviceUnloaded = null;
        const lsmLast = new Map();
        const secure = plan.expect?.secure && spec.secure ? spec.secure : null;
        const ss = secure ? (ssShared ??= createSecureSession({ seq: secure.sequence ?? 0, now: T.secureNow })) : null;
        const hooksUsed = [];
        const openOnLink = async (rl) => {
          await fastMode?.();
          if (!secure) {
            const rs = createDeviceSession({ link: rl, ia, own: rl.ia, timing: sessionTiming, maxApdu: T.apdu ?? APDU_STD, repeats: 3 });
            await rs.open();
            return rs;
          }
          const nh = ss.bind({ src: rl.ia, key: new Uint8Array(16) });
          hooksUsed.push(nh);
          const rs = createDeviceSession({ link: rl, ia, own: rl.ia, timing: sessionTiming, maxApdu: T.apdu ?? APDU_STD, repeats: 3, secure: nh });
          const run = { commissioning: 'toolKey', own: rl.ia, ia, ss, hook: nh, keys: secure.keys, syncMs: T.secureSyncMs, syncGapMs: T.secureSyncGapMs, toJSON: () => '[secure]' };
          const wayApdu = Math.min(etsInterfaceApdu(rl.maxApdu, rl.routing === true) ?? APDU_STD, wayCapNow());
          try {
            await secureGap(run);
            await rs.open();
            await attachSecure({ session: rs, sec: run, wayApdu, issues: [] }, {
              fail: (code, params) => { throw new LoadRunError(code, params); },
              order: 'toolKey',
              negotiate: async (mask) => {
                const device = await readDeviceApdu(rs, mask);
                const w = normalizeApdu(wayApdu);
                if (device !== null && w !== null) rs.setMaxApdu(Math.min(device, w));
                else if (w !== null) rs.setMaxApdu(w);
              },
            });
          } catch (e) { await rs.close().catch(() => {}); throw e; }
          return rs;
        };
        let fullPlan = null;
        const fullOf = () => (fullPlan ??= { ...spec.replanFull(), fallback: { requested: 'partial', used: 'all', reason: 'stampMismatch' } });
        const toFullPlan = () => {
          if (!fullPlan) return;
          spec.plan = fullPlan;
          plan = fullPlan;
          item.sub = fullPlan.sub;
          item.fallback = fullPlan.fallback;
        };
        const ranFull = (x) => x?.partialToFull === true || (x?.issues ?? []).some((i) => i?.code === 'partialToFull');
        for (;;) {
          delete spec.objectFullPlan;
          const hook = secure ? ss.bind({ src: link.ia, key: new Uint8Array(16) }) : null;
          const session = createDeviceSession({ link, ia, own: link.ia, timing: sessionTiming, maxApdu: T.apdu ?? APDU_STD, repeats: 3, ...(hook ? { secure: hook } : {}) });
          const secureRun = secure ? { commissioning: secure.commissioning, own: link.ia, ia, ss, hook, keys: secure.keys, tables: secure.tables, proxyKeys: secure.proxyKeys, ipSecure: secure.ipSecure, stamp: () => etsSequence(T.secureNow?.()), onSecure: secure.onSecure, syncMs: T.secureSyncMs, syncGapMs: T.secureSyncGapMs, toJSON: () => '[secure]' } : null;
          try {
            logProcedureHead(ctx.action, spec, plan, meta.kind, offer);
            const r = await runProcedure(plan.steps, session, {
              secureRun, deviceApdu: deviceApduOf(meta.project, ia), apduRetryPossible: !fellBack, ...(fastMode ? { beforeConnect: fastMode } : {}),
              image: plan.image, tables: plan.tables, values: plan.runValues, expect: plan.expect, signal, part: plan.part ?? null, readDiff: plan.readDiff === true, loadedImage: plan.loadedImage ?? null, timing: T.run,
              standardCheck: plan.standardCheck === true,
              tablePolicy: plan.tablePolicy ?? null,
              toFull: plan.part && typeof spec.replanFull === 'function' ? () => { const f = fullOf(); return { steps: f.steps, image: f.image, tables: f.tables, values: f.runValues, part: f.part ?? null }; } : null,
              prefer: plan.preferPartial && spec.preferCheck ? { check: (s, report) => checkDeviceForPartial({ session: s, check: spec.preferCheck, signal, report }), loadedImage: plan.preferImage ?? null, steps: plan.preferSteps ?? null, part: plan.preferPart ?? null } : null, wayApdu: offer,
              progress: (e) => {
                item.bytes = e.bytes;
                item.work = e.work;
                if (e.kind === 'step') item.step = { index: e.index, count: e.count, op: e.op, state: e.state };
                else if (e.kind === 'procedure') logProcedureSteps(ctx.action, spec, e);
                else if (e.kind === 'issue') logIssueNow(ctx.action, spec, ctx, e.issue);
              },
            });
            collectIssues(ctx, r.issues);
            if ((r.alreadyCurrent === true || r.upToDate === true) && !r.aborted) item.upToDate = true;
            if (!r.aborted && Array.isArray(r.objectToFull) && r.objectToFull.length && typeof spec.replanFull === 'function') spec.objectFullPlan = fullOf(); else delete spec.objectFullPlan;
            if (ranFull(r) && (!r.aborted || r.wrote === true || r.unloaded === true)) toFullPlan();
            if (secure && plan.ipSecure && !r.aborted) { try { secure.onSecure({ kind: 'ipSecure' }); } catch { } }
            let relinked = null;
            if (r.restartPending && !r.aborted) {
              const fresh = ctx.relink ? await ctx.relink() : null;
              const rl = fresh ?? link;
              relinked = fresh;
              await session.close().catch(() => {});
              ctx.action?.device('restart-after-relink', { device: spec.address ?? null, op: r.restartPending.op });
              const rs = await openOnLink(rl);
              try {
                if (r.restartPending.op === 'MasterReset') {
                  const m = await rs.masterReset(r.restartPending.EraseCode, r.restartPending.ChannelNumber ?? 0, { wait: true });
                  if (m && m.errorCode !== 0) throw new LoadRunError('masterReset', { error: m.error, errorCode: m.errorCode });
                } else await rs.restart({ wait: true, next: 'none' });
              } finally { await rs.close().catch(() => {}); }
              r.restarted = true;
              r.linkLost = rs.linkLost?.() === true;
            }
            let bidirEnd = null;
            if (slowLoad && !r.aborted) {
              try {
                const r = await bidirTimeout(RF_BIDIR_TIMEOUT.normal, { optional: true, replyMs: T.rfBidirEndMs ?? 1000 });
                bidirEnd = r === null ? 'noReply' : r.returnCode === 0 ? 'ok' : 'failed';
              } catch {
                bidirEnd = 'failed';
              }
            }
            const { images, ...rest } = r;
            if (bidirEnd) rest.rfBidirTimeout = bidirEnd;
            if (r.aborted && touched && !(r.wrote === true && r.unloaded === false)) rest.unloaded = true;
            item.apdu = settleSilent(ctx, { ...item.apdu, device: r.apdu.device, used: r.apdu.used });
            if (meta.kind === 'unloadApp' && meta.keepProgMode !== true && !r.aborted && Number.isInteger(r.mask)) {
              phase('progModeOff');
              try {
                if (!r.connected || session.isClosed() || !session.conn.opened) { await fastMode?.(); await session.open(); }
                rest.progModeOff = (await switchProgModeOff(session, r.mask)).off;
              } catch {
                rest.progModeOff = false;
              }
            }
            if (plan.readIp && !r.aborted && !signal?.aborted) {
              try {
                let rs = session;
                let fresh = (ctx.relink ? await ctx.relink() : null) ?? relinked;
                if (!fresh && r.restarted === true) {
                  try {
                    let off = null;
                    const stop = new Promise((_, rej) => { off = () => rej(Object.assign(new Error('aborted'), { name: 'AbortError' })); signal?.addEventListener('abort', off, { once: true }); });
                    stop.catch(() => {});
                    try { await Promise.race([session.waitReady(false, signal), stop]); } finally { signal?.removeEventListener('abort', off); }
                  } catch (e) {
                    if (signal?.aborted) { await session.close().catch(() => {}); throw e; }
                    fresh = ctx.relink ? await ctx.relink() : null;
                    if (!fresh) throw e;
                  }
                }
                if (fresh) {
                  await session.close().catch(() => {});
                  rs = null;
                }
                let ip;
                try {
                  if (!rs) rs = await openOnLink(fresh);
                  else if (!r.connected || rs.isClosed() || !rs.conn.opened) await rs.open();
                  ip = await readCurrentIp(rs, plan.readIp);
                } finally { if (rs !== session) await rs?.close().catch(() => {}); }
                rest.ip = ip;
                item.ipRead = ip ? 'ok' : 'none';
              } catch {
                item.ipRead = 'failed';
              }
            }
            rest.mcb = images.filter((i) => i.pid === 27 && Array.isArray(i.mcb)).map((i) => ({ object: i.object, entries: i.mcb.map((x) => ({ size: x.size, ctl: x.ctl, crc: x.crc })) }));
            return rest;
          } catch (e) {
            if (e instanceof LoadRunError) {
              if (e.wrote === true && e.unloaded === false) { touched = false; lsmLast.clear(); deviceUnloaded = null; }
              touched ||= e.unloaded === true;
              wrote ||= e.wrote === true;
              if (e.unloaded === true && Array.isArray(e.lsmUnloaded)) for (const [l, u] of e.lsmUnloaded) lsmLast.set(l, u);
              else if (e.unloaded === true) deviceUnloaded = (deviceUnloaded ?? true) && e.deviceUnloaded === true;
            }
            collectIssues(ctx, e?.issues);
            if (ranFull(e) && (e.wrote === true || e.unloaded === true)) toFullPlan();
            const used = session.maxApdu();
            item.apdu = { ...item.apdu, used };
            const afterRestart = e instanceof LoadRunError && (e.restarted === true || APDU_NO_RETRY_OPS.has(e.op));
            if (e instanceof LoadRunError && !fellBack && !afterRestart && apduRetryReason(e, session) && e.stepIndex !== undefined && etsFallbackApdu(used, { secure: !!secure }) !== null && !signal?.aborted) {
              fellBack = true;
              offer = etsFallbackApdu(used, { secure: !!secure });
              item.apdu = { ...item.apdu, adapted: true, from: used };
              item.step = null;
              continue;
            }
            if (e instanceof LoadRunError) { e.unloaded = touched; e.wrote = wrote; e.deviceUnloaded = touched && deviceUnloaded !== false && (lsmLast.size ? [...lsmLast.values()].every(Boolean) : deviceUnloaded === true); }
            throw e;
          } finally {
            await session.close().catch(() => {});
            await rfOn?.release();
            if (secure) { try { secure.onSecure({ kind: 'sequence', sequence: Math.max(ss.seq, hook.remote() ?? 0, ...hooksUsed.map((h) => h.remote() ?? 0), ...bidirHooks.map((h) => h.remote() ?? 0)) }); } catch { } }
          }
        }
        } finally {
          await rfOn?.release();
          if (secureLoad && ssShared && bidirHooks.length) { try { secureLoad.onSecure({ kind: 'sequence', sequence: Math.max(ssShared.seq, ...bidirHooks.map((h) => h.remote() ?? 0)) }); } catch { } }
        }
      }
    }
  }

  async function reconnect(b, { reserved: res, signal, project }, action, device) {
    const opened = await whileLost(b, signal, () => openToolLink(b, { reserved: res, signal, project }));
    action?.device('reconnected', { device, ia: opened.source.ia });
    return opened;
  }

  function startOf(given, receivedAt) {
    const v = typeof given === 'string' ? Date.parse(given) : NaN;
    return new Date(Number.isFinite(v) && v <= receivedAt ? v : receivedAt).toISOString();
  }

  function start({ kind, project = null, items, mode = 'button', keepIa = false, keepProgMode = false, onDevice = null, batch = null, startedAt = null, receivedAt = Date.now(), job: wish = null } = {}) {
    if (!PROGRAM_KINDS.includes(kind)) fail(400, 'invalid');
    if (!Array.isArray(items) || !items.length) fail(400, 'invalid');
    items = startOrder(kind, items);
    const choice = choiceFor(project);
    const bound = batchLinks.keyOf(batch, choice);
    const forIa = forTarget(items[0]?.address ?? null, fixedOf?.(typeof project === 'string' && project ? project : null) ?? null, multicastOf?.(typeof project === 'string' && project ? project : null) ?? null, typeof project === 'string' && project ? project : null);
    const b = gate(bound, forIa);
    const auto = !bound && b.autoFor?.({ forIa }) === true;
    const first = bound ?? (auto ? null : b.status(undefined, { forIa }).target?.key ?? null);
    const hold = !!bound && batchLinks.connected(batch);
    const meta = {
      kind, project, mode, keepIa: keepIa === true, keepProgMode: keepProgMode === true, startedAt: startOf(startedAt, receivedAt), finishedAt: null, source: null, failure: null, current: -1,
      items: items.map((i) => ({ id: i.id, address: i.address ?? null, name: i.name ?? '', state: 'pending', startedAt: null, finishedAt: null, phase: null, step: null, bytes: null, work: null, sub: null, fallback: null, upToDate: false, result: null, error: null, projectError: null, apdu: null, ask: null })),
      pending: null,
    };
    const uniq = (list) => [...new Set(list.filter(Boolean))].join(',');
    const logMeta = () => ({ id: job.id, kind, mode: kind === 'ia' || kind === 'unloadIa' || kind === 'unloadAll' ? mode : null, project, devices: items.length, device: uniq(items.map((i) => i.address ?? i.name)),
      product: uniq(items.map((i) => i.product)), app: uniq(items.map((i) => (i.app ? `${i.app.name} ${i.app.version}` : null))), batch });
    const job = jobs.start(({ signal }) => (telegramLog ? telegramLog.run(logMeta(), (action) => body(signal, action)) : body(signal, null)), wish ?? {});
    async function body(signal, action) {
      let lease;
      if (!hold) batchLinks.bind(batch, first, { choice, connected: false });
      try { lease = await whileLost(b, signal, () => acquireFor(b, batch, project, { ...(first && { key: first }), forIa, signal }), { consume: false, key: first, hold }); } catch (e) {
        if (e?.name !== 'AbortError') meta.failure = errorOf(e);
        meta.finishedAt = new Date().toISOString();
        throw e;
      }
      let guard = null;
      try {
        const opened = await whileLost(b, signal, () => openToolLink(b, { reserved, signal, project }), { key: first, hold });
        const used = first ?? linkKey(b);
        batchLinks.bind(batch, used, { active: true });
        const named = b.status().target;
        let chosen = null;
        try { chosen = chosenKey?.(project) ?? null; } catch { chosen = null; }
        meta.source = { ...opened.source, ...(used && { key: used }), ...(named?.key === used && named?.name && { name: named.name }), ...(chosen && used && chosen !== used && { chosen }) };
        guard = guardLink(opened.link, signal, { onLoss: () => lostLinks.set(linkKey(b), { at: now() }) });
        if (restartPending(b) && opened.link?.routing !== true) guard.tolerateLoss();
        const ctx = { action, link: opened.link, cache: createApduCache({ now }), gate: couplerGate, tag: gateTag(batch, `job:${++jobSeq}`) };
        const prepare = async (raw) => {
          let l = raw;
          action?.note('prepare', { phase: 'begin' });
          if (interfaceLink && items.some((i) => i.plan || (kind === 'ia' && i.ipConfig?.steps?.length && !i.secure))) {
            const t0 = now();
            try { l = await ifLink(ctx, raw, guard.signal); } catch (e) { if (guard.signal.aborted) throw e; }
            action?.note('interface-apdu', { ms: now() - t0, apdu: l.maxApdu ?? '', via: l.maxApduVia ?? (Number.isInteger(l.maxApdu) ? 'dib' : 'standard'), ...(l.interfaceTimedOut && { timeout: 1 }), ...(l.interfaceLast && { last: 1 }) });
          }
          action?.note('prepare', { phase: 'end' });
          return { ...l, restartConfirmed: (o) => { if (o?.unacked && !mayBeInterface(current?.ia)) return false; guard.expectLoss(); return true; } };
        };
        let current = null;
        const mayBeInterface = (ia) => ctx.link?.routing !== true && (Number.isInteger(ctx.link?.interfaceIa) ? ctx.link.interfaceIa === ia : true);
        const reconnectLink = async (address) => {
          const fresh = await reconnect(b, { reserved, signal: guard.signal, project }, action, address);
          ctx.link = await prepare(fresh.link);
          guard.rearm(ctx.link);
          return fresh;
        };
        ctx.link = await prepare(opened.link);
        ctx.relink = async () => {
          if (guard.failure() || guard.signal.aborted || !guard.expected()) return null;
          let seen = guard.lost() !== null;
          if (!seen && mayBeInterface(current?.ia)) seen = await guard.awaitLoss(reconnectTiming().lossMs);
          if (!seen) return null;
          lostLinks.set(linkKey(b), { at: now() });
          action?.device('link-lost-after-restart', { device: current?.address });
          const fresh = await reconnectLink(current?.address);
          meta.source = fresh.source;
          ctx.relinked = true;
          return ctx.link;
        };
        const all = items.map((_, n) => n);
        const phases = kind === 'unloadAll'
          ? [...(items.some((i) => i.appStep) ? [{ kind: 'unloadApp', keepProgMode: true, idx: all.filter((n) => items[n].appStep), of: (n) => items[n].appStep }] : []), { kind: 'unloadIa', idx: all, of: (n) => items[n] }]
          : [{ kind, keepProgMode: meta.keepProgMode, idx: all, of: (n) => items[n] }];
        const total = phases.reduce((a, ph) => a + ph.idx.length, 0);
        let pos = -1;
        for (const phase of phases) for (const n of phase.idx) {
          pos += 1;
          const item = phase.of(n);
          current = item;
          const view = meta.items[n];
          if (guard.signal.aborted) { view.state = guard.failure() ? 'skipped' : 'cancelled'; continue; }
          if (phase !== phases[0] && ['error', 'cancelled', 'skipped'].includes(view.state)) continue;
          meta.current = n;
          meta.kind = phase.kind;
          meta.keepProgMode = phase.keepProgMode === true;
          const mine = phases.filter((ph) => ph.idx.includes(n));
          view.part = mine.length > 1 ? { index: mine.indexOf(phase), count: mine.length } : null;
          view.state = 'running';
          view.startedAt = new Date().toISOString();
          action?.device('device-begin', { device: item.address, name: item.name, product: item.product, app: item.app ? `${item.app.name} ${item.app.version}` : null });
          let result = null;
          let error = null;
          let aborted = false;
          let retried = false;
          for (;;) {
            result = null;
            error = null;
            aborted = false;
            let untouched = false;
            const tolerant = restartPending(b) && ctx.link.routing !== true;
            if (tolerant) guard.tolerateLoss();
            const wasTolerant = tolerant || guard.tolerating();
            ctx.issues = [];
            ctx.issueKeys = new Set();
            ctx.issueLogged = new Set();
            try {
              if (item.secureOff && !item.secureOff.done && (meta.kind === 'full' || meta.kind === 'partial')) {
                const sl = (interfaceLink ? await ifLink(ctx, ctx.link, guard.signal).catch((e) => { if (guard.signal.aborted) throw e; return ctx.link; }) : ctx.link);
                action?.device('secure-off', { device: item.address });
                const off = await deactivateOnDevice({ link: sl, ia: item.ia, mask: item.mask, secure: item.secureOff, signal: guard.signal, timing: { ...(timing.session ?? {}), ...(timing.reset ?? {}), secureSyncMs: timing.secureSyncMs, secureSyncGapMs: timing.secureSyncGapMs, secureNow: timing.secureNow }, maxWay });
                item.secureOff.done = true;
                if (off?.alreadyPlain) collectIssues(ctx, [{ code: 'secureAlreadyPlain', via: off.via }]);
                if (off?.restarted !== false && guard.expected() && !guard.failure() && !guard.signal.aborted) {
                  let seen = guard.lost() !== null || off?.linkLost === true;
                  if (!seen && mayBeInterface(item.ia)) seen = await guard.awaitLoss(reconnectTiming().lossMs);
                  if (seen) {
                    lostLinks.set(linkKey(b), { at: now() });
                    action?.device('link-lost-after-restart', { device: item.address });
                    const fresh = await reconnectLink(item.address);
                    meta.source = { ...meta.source, ...fresh.source };
                  } else guard.clearExpect();
                }
              }
              ctx.relinked = false;
              const proxies = typeof item.proxiesNow === 'function' ? (() => { try { return item.proxiesNow(); } catch { return item.proxies; } })() : item.proxies;
              const openWhite = async (target, o = {}) => (proxies?.length ? openProxyWhiteList({ link: interfaceLink ? await ifLink(ctx, ctx.link, guard.signal).catch((e) => { if (guard.signal.aborted) throw e; return ctx.link; }) : ctx.link, target, proxies, segmentCouplers: segmentsOf(meta), signal: guard.signal, timing: { ...(timing.session ?? {}), secureSyncMs: timing.secureSyncMs, secureSyncGapMs: timing.secureSyncGapMs, secureNow: timing.secureNow }, maxWay, ...o }) : null);
              const ownWhite = meta.kind === 'ia' && meta.mode === 'overwrite' && !!item.secure && isRfMultiPath(item.rf);
              ctx.openWhite = ownWhite ? openWhite : null;
              const whiteOpts = ['restart', 'factoryReset', 'unloadApp'].includes(meta.kind) ? { broadcast: false } : meta.kind === 'unloadIa' ? { sbc: false } : {};
              const white = ownWhite ? null : await openWhite(item.ia, whiteOpts);
              try { result = await runItem(item, view, ctx, guard.signal, meta); } finally { await white?.close(); }
              if (ctx.relinked && result) result.linkLostAfterRestart = true;
              collectIssues(ctx, result?.issues);
              if (result) { const notes = visibleNotes(ctx.issues); if (notes.length) result.notes = notes; }
              if (result && !result.upToDate && !result.aborted && (result.restarted === true || ['restart', 'factoryReset', 'unloadApp'].includes(meta.kind) || item.unloadViaReset === true)) ctx.gate.mark(item.ia, ctx.tag, { segmentCoupler: segmentsOf(meta).some((c) => c.ia === item.ia) });
              if ((isCouplerAddress(item.ia) || segmentsOf(meta).some((c) => c.ia === item.ia)) && result && !result.upToDate && ['full', 'partial', 'unloadApp', 'factoryReset', 'restart'].includes(meta.kind)) {
                const old = normalizeApdu(routerEts(meta.project).last(item.ia));
                if (old !== null && ctx.cache.get(`coupler:${item.ia}`) === undefined) ctx.cache.set(`coupler:${item.ia}`, { ia: item.ia, address: iaText(item.ia), mask: null, apdu: old, device: null, reason: 'ok', source: 'project' });
                routerEts.markStale(meta.project, item.ia);
              }
            } catch (e) {
              collectIssues(ctx, e?.issues);
              if (guard.failure()) {
                error = errorOf(guard.failure());
                if (e instanceof LoadRunError) Object.assign(error, { wrote: e.wrote, unloaded: e.unloaded, stepIndex: e.stepIndex, op: e.op, deviceUnloaded: e.deviceUnloaded });
                if (e?.addressSet === true) Object.assign(error, { addressSet: true, ipConfig: true });
              } else if (e?.name === 'AbortError') aborted = true;
              else { error = errorOf(e); untouched = !(e instanceof LoadRunError && (e.wrote === true || e.unloaded === true)); }
            }
            const secureRestartLost = error?.code === 'secureRestartLinkLost' && !retried && !guard.failure() && !guard.signal.aborted && guard.expected()
              && (guard.lost() !== null || await guard.awaitLoss(reconnectTiming().lossMs));
            if (error && !retried && ((wasTolerant && untouched) || secureRestartLost) && !guard.failure() && guard.lost() !== null && !guard.signal.aborted) {
              retried = true;
              pendingRestarts.delete(linkKey(b));
              action?.device('retry-after-restart', { device: item.address, code: error.code });
              try {
                const fresh = await reconnectLink(item.address);
                meta.source = { ...meta.source, ...fresh.source };
                continue;
              } catch (e) { if (!guard.signal.aborted) guard.fail(e); }
            }
            break;
          }
          let lossSeen = false;
          if (guard.expected() && !guard.failure() && !guard.signal.aborted) {
            const itemMayBeInterface = mayBeInterface(item.ia);
            lossSeen = guard.lost() !== null || result?.linkLost === true;
            if (!lossSeen && itemMayBeInterface) lossSeen = await guard.awaitLoss(reconnectTiming().lossMs);
            if (lossSeen) {
              lostLinks.set(linkKey(b), { at: now() });
              if (result && !error) result.linkLostAfterRestart = true;
              action?.device('link-lost-after-restart', { device: item.address });
            } else {
              if (itemMayBeInterface && !result?.aborted) pendingRestarts.set(linkKey(b), { at: now() });
              if (pos < total - 1) guard.clearExpect();
            }
          }
          if (!lossSeen && guard.tolerating() && guard.lost() !== null && !guard.failure()) lossSeen = true;
          if (guard.lost() !== null) pendingRestarts.delete(linkKey(b));
          const cancelled = aborted || result?.aborted === true;
          view.finishedAt = new Date().toISOString();
          if (error) { view.state = 'error'; view.error = error; } else if (cancelled) { view.state = 'cancelled'; view.result = result; } else { view.state = 'done'; view.result = result; }
          logIssues(action, item, ctx);
          action?.device('device-end', { device: item.address, state: view.state, ...(result?.linkLostAfterRestart && { linkLostAfterRestart: 1 }), ...(error && { code: error.code, error }), ...(result?.upToDate && { upToDate: 1 }), ...(result?.alreadyCurrent && { alreadyCurrent: 1 }), ...(view.apdu && { apdu: view.apdu.used, apduDevice: view.apdu.device ?? 'unknown' }) });
          if (error) action?.result({ result: 'error', code: error.code, error, failedDevices: meta.items.filter((x) => x.state === 'error').length });
          if (onDevice && (result || error || cancelled)) {
            try { await onDevice({ item, kind: phase.kind, result, error, cancelled }); } catch (e) { view.projectError = { code: e?.code ?? 'project', detail: String(e?.message ?? e) }; }
          }
          if (guard.failure()) { meta.failure = errorOf(guard.failure()); }
          if (lossSeen && pos < total - 1 && !guard.failure() && !guard.signal.aborted) {
            try { const fresh = await reconnectLink(item.address); meta.source = { ...meta.source, ...fresh.source }; } catch (e) {
              if (!guard.signal.aborted) guard.fail(e);
            }
          }
        }
        if (guard.failure()) throw guard.failure();
        if (signal.aborted) throw Object.assign(new Error('Abgebrochen'), { name: 'AbortError' });
        return meta.items;
      } catch (err) {
        if (!signal.aborted || (err && err.name !== 'AbortError')) meta.failure ??= errorOf(guard?.failure() ?? err);
        if (err?.name === 'AbortError' && !signal.aborted && guard?.failure()) throw guard.failure();
        throw err;
      } finally {
        meta.kind = kind;
        meta.keepProgMode = keepProgMode === true;
        meta.finishedAt ??= new Date().toISOString();
        batchLinks.done(batch);
        guard?.stop();
        lease.release();
      }
    }
    job.meta = meta;
    last = job;
    return job;
  }

  const view = (job) => ({
    ...jobs.view(job), kind: job.meta.kind, project: job.meta.project, mode: job.meta.mode, startedAt: job.meta.startedAt, finishedAt: job.meta.finishedAt ?? null, source: job.meta.source, current: job.meta.current,
    items: job.meta.items.map((i) => ({ ...i, step: i.step && { ...i.step }, bytes: i.bytes && { ...i.bytes }, work: i.work && { ...i.work }, ask: askView(i.ask, now) })), ...(job.meta.failure && { error: job.meta.failure }),
  });

  return {
    start, view, busy, timing,
    jobs: { list: jobs.list, ack: jobs.ack, view },
    get: (id) => jobs.get(id),
    cancel: (id) => jobs.cancel(id),
    answer: (id, yes) => answerPending(jobs.get(id)?.meta, yes),
    asksDevice: (id) => !!jobs.get(id)?.meta?.pending,
    latest: () => last,
    cancelAll: () => jobs.cancelAll(),
    plannedTarget({ project = null, address = null, batch = null } = {}) {
      try {
        const bound = batchLinks.keyOf(batch, choiceFor(project));
        if (bound) return busOf(bound, null).targetFor?.(bound) ?? null;
        const prj = typeof project === 'string' && project ? project : null;
        const forIa = forTarget(address ?? null, fixedOf?.(prj) ?? null, multicastOf?.(prj) ?? null, prj);
        return busOf(null, forIa).status(undefined, { forIa }).target ?? null;
      } catch { return null; }
    },
  };
}

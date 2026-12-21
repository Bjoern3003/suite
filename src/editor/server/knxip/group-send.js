import { createDeviceSession, PROGRAM_SESSION_TIMING, ProgModeError } from '../../../shared/core/prog-mode.js';
import { createSecureSession } from '../../../shared/server/knx-secure/session.js';
import { returnCodeName } from '../../../shared/core/mgmt-frames.js';
import { etsInterfaceApdu, wayCap, SECURE_APDU_MIN, APDU_STD } from '../../../shared/core/apdu.js';
import { openToolLink, guardLink, forTarget } from './tool-link.js';
import { openProxyWhiteList } from './proxy-white.js';
import { segmentCouplersOf } from './segment-couplers.js';
import { DeviceResetError } from '../../../shared/core/device-reset.js';

export class GroupSendError extends Error {
  constructor(status, code, extra = {}) { super(code); this.status = status; this.code = code; this.extra = extra; }
}

const OBJECT_GROUP_TABLE = 9;
const PID_GO_DIAGNOSTICS = 66;
const SERVICE_SEND_WRITE = 0x01;
const SERVICE_SEND_READ = 0x03;
const READ_GO_VALUE = 0x01;
const RC_GO_STATUS_VALUE = 0x21;
const SYNC_MS = 6000;
const SYNC_HOLD_MS = 1050;

export function sendWriteCommand(ga, data, small) {
  return [0x00, SERVICE_SEND_WRITE, small ? 0x03 : 0x83, (ga >> 8) & 0xff, ga & 0xff, ...data];
}

export function sendReadCommand(ga) {
  return [0x00, SERVICE_SEND_READ, 0x03, (ga >> 8) & 0xff, ga & 0xff];
}

export function localValueRequest(go) {
  return [0x00, READ_GO_VALUE, (go >> 8) & 0xff, go & 0xff];
}

export const wait = (ms, signal) => new Promise((resolve) => {
  if (signal?.aborted) { resolve(); return; }
  const onAbort = () => { clearTimeout(h); resolve(); };
  const h = setTimeout(() => { signal?.removeEventListener('abort', onAbort); resolve(); }, ms);
  signal?.addEventListener('abort', onAbort, { once: true });
});

export function createGroupSendService({ bus, timing = {}, reserved = null, telegramLog = null, interfaceLink = null, maxWay = null, fixedOf = null, multicastOf = null, proxiesOf = null, segmentCouplers = null } = {}) {
  const busOf = typeof bus === 'function' ? bus : () => bus;
  let running = 0;
  const busy = () => running > 0;

  function gate(forIa = null, key = null) {
    if (busy()) throw new GroupSendError(409, 'busy');
    const b = busOf(key, forIa);
    const target = key ?? b.status(undefined, { forIa }).target;
    if (!target) throw new GroupSendError(409, 'none');
    return b;
  }

  const lastSync = new Map();

  async function readLocalValue(session, gos, signal) {
    let last = null;
    for (let attempt = 0; attempt < 3; attempt++) {
      await wait(attempt === 0 ? timing.readFirstMs ?? 100 : timing.readRetryMs ?? 1000, signal);
      if (signal?.aborted) return last;
      let busyState = false;
      for (const go of gos) {
        const r = await session.functionPropertyExt(OBJECT_GROUP_TABLE, 1, PID_GO_DIAGNOSTICS, localValueRequest(go), { state: true });
        if (r.returnCode !== RC_GO_STATUS_VALUE || r.data.length < 5) continue;
        const status = r.data[3] & 0x03;
        const octets = r.data.slice(4);
        if (status >= 2) busyState = true;
        else if (octets.length) { last = { data: octets, small: octets.length === 1 && octets[0] <= 0x3f }; if (octets.some((o) => o !== 0)) return last; }
      }
      if (!busyState && last && attempt >= 1) return last;
    }
    return last;
  }

  async function tryDevice(t, { link, guard, way, command, gos = null }) {
    const pause = (lastSync.get(t.ia) ?? -Infinity) + (timing.syncHoldMs ?? SYNC_HOLD_MS) - Date.now();
    if (pause > 0) await wait(pause, guard.signal);
    if (guard.signal.aborted) throw Object.assign(new Error('Abgebrochen'), { name: 'AbortError' });
    lastSync.set(t.ia, Date.now());
    const key = t.access.keys().loaded;
    if (!key) return { state: 'noSync' };
    const ss = createSecureSession({ seq: t.access.sequence(), now: timing.secureNow });
    const hook = ss.bind({ src: link.ia, key: new Uint8Array(16) });
    const session = createDeviceSession({ link, ia: t.ia, own: link.ia, timing: { ...PROGRAM_SESSION_TIMING, ...(timing.session ?? {}) }, maxApdu: way, repeats: 3, signal: guard.signal, secure: hook });
    try {
      await session.open();
      const got = await ss.syncP2P(session.conn, { own: link.ia, dst: t.ia, key, replyMs: timing.secureSyncMs ?? SYNC_MS });
      if (!got) return { state: 'noSync' };
      hook.setKey(key);
      hook.setRemote(got.remote);
      const r = await session.functionPropertyExt(OBJECT_GROUP_TABLE, 1, PID_GO_DIAGNOSTICS, command);
      if (r.returnCode !== 0) return { state: 'rejected', returnCode: r.returnCode };
      return gos ? { state: 'ok', value: gos.length ? await readLocalValue(session, gos, guard.signal) : null } : { state: 'ok' };
    } catch (e) {
      if (e instanceof ProgModeError) {
        if (e.code === 'blockTooLong') throw new GroupSendError(409, 'secureApduTooSmall', { apdu: way, minimum: SECURE_APDU_MIN });
        if (process.env.GS_DEBUG) console.error('GS', e.code, e.message);
        if (e.code === 'noReply' || e.code === 'closed' || e.code === 'refused' || e.code === 'verify') return { state: 'noReply' };
      }
      throw e;
    } finally {
      lastSync.set(t.ia, Date.now());
      await session.close().catch(() => {});
      try { t.access.persist({ kind: 'sequence', sequence: Math.max(ss.seq, hook.remote() ?? 0) }); } catch { }
    }
  }

  async function behindProxies(t, { link, guard, proxies, segments }, run) {
    const list = proxies.filter((q) => q.id !== t.id && q.ia !== t.ia);
    let white = null;
    if (list.length) {
      try {
        white = await openProxyWhiteList({ link, target: t.ia, proxies: list, segmentCouplers: segments, broadcast: false, signal: guard.signal, maxWay,
          timing: { ...(timing.session ?? {}), secureSyncMs: timing.secureSyncMs, secureSyncGapMs: timing.secureSyncGapMs, secureNow: timing.secureNow } });
      } catch (e) {
        if (guard.signal.aborted || guard.failure()) throw e;
        if (e instanceof DeviceResetError && e.code === 'proxyWhiteList') return { state: 'proxyRejected', device: e.params?.address ?? null, returnCode: e.params?.returnCode ?? null };
        if (e instanceof ProgModeError) return { state: 'noReply' };
        throw e;
      }
    }
    try { return await run(); } finally { await white?.close(); }
  }

  const send = ({ project = null, ga, text = '', data = [], small = false, targets = [], key = null, group = null } = {}) => order({ project, text, targets, key, group, command: sendWriteCommand(ga, data, small === true) });
  const read = ({ project = null, ga, text = '', targets = [], key = null, group = null, objectsOf = () => [] } = {}) => order({ project, text, targets, key, group, command: sendReadCommand(ga), objectsOf });

  async function order({ project, text, targets, key, group = null, command, objectsOf = null }) {
    if (!targets.length) throw new GroupSendError(409, 'noDevice', { ga: text });
    const prj = typeof project === 'string' && project ? project : null;
    const forIa = forTarget(targets[0]?.address ?? null, fixedOf?.(prj) ?? null, group ?? multicastOf?.(prj) ?? null, prj);
    let proxies = [];
    if (prj && typeof proxiesOf === 'function') { try { proxies = proxiesOf(prj) ?? []; } catch { proxies = []; } }
    const segments = proxies.length ? segmentCouplersOf(segmentCouplers, prj, []) : [];
    const b = gate(forIa, key);
    running++;
    try {
      const run = async () => {
        let lease = null;
        let guard = null;
        try {
          lease = await b.acquire({ key, forIa });
          const opened = await openToolLink(b, { reserved, project });
          const used = b.holds?.() ?? key;
          guard = guardLink(opened.link);
          let link = opened.link;
          if (interfaceLink) { try { link = await interfaceLink(link, guard.signal); } catch (e) { if (guard.signal.aborted) throw e; } }
          const way = Math.min(etsInterfaceApdu(link.maxApdu, link.routing === true) ?? APDU_STD, wayCap(typeof maxWay === 'function' ? maxWay() : maxWay));
          if (way < SECURE_APDU_MIN) throw new GroupSendError(409, 'secureApduTooSmall', { apdu: way, minimum: SECURE_APDU_MIN });
          let rejected = null;
          const silent = [];
          try {
            for (const t of targets) {
              const r = await behindProxies(t, { link, guard, proxies, segments }, () => tryDevice(t, { link, guard, way, command, gos: objectsOf ? objectsOf(t) : null }));
              if (r.state === 'ok') return { ok: true, device: t.address, ia: t.ia, key: used, source: opened.source, ...(objectsOf && { value: r.value ?? null }) };
              if (r.state === 'rejected') rejected = { device: t.address, returnCode: r.returnCode };
              else if (r.state === 'proxyRejected') rejected ??= { device: r.device ?? t.address, returnCode: r.returnCode };
              else silent.push(t.address);
            }
          } catch (e) { throw guard.failure() ?? e; }
          if (guard.failure()) throw guard.failure();
          if (rejected) throw new GroupSendError(502, 'rejected', { ga: text, device: rejected.device, returnCode: rejected.returnCode, returnName: returnCodeName(rejected.returnCode) });
          throw new GroupSendError(504, 'unreachable', { ga: text, devices: silent });
        } finally {
          guard?.stop();
          lease?.release();
        }
      };
      const meta = { kind: objectsOf ? 'group-read' : 'group-send', device: targets[0].address, project, ga: text };
      return await (telegramLog ? telegramLog.run(meta, run) : run());
    } finally {
      running--;
    }
  }

  return { send, read, busy };
}

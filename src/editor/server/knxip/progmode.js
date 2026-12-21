import crypto from 'node:crypto';
import { createImportJobs } from '../../../shared/core/import-jobs.js';
import { isReadOnlyFrame } from '../../../shared/core/line-scan.js';
import { createSendQueue } from '../../../shared/core/scan-transport.js';
import { createBroadcast } from '../../../shared/core/mgmt-broadcast.js';
import { searchProgModeRound, mergeProgModeRound, progModeDeviceCount, PROGMODE_SEARCH_TIMING } from '../../core/progmode-search.js';
import { iaText } from '../../../shared/core/knxip.js';
import { BusError } from './bus.js';
import { openToolLink, guardLink, forTarget } from './tool-link.js';

export class ProgModeSearchError extends Error {
  constructor(status, code) { super(code); this.status = status; this.code = code; }
}

export function createProgModeSearch({ bus, timing = {}, newId = () => crypto.randomBytes(12).toString('base64url'), now = () => Date.now(), reserved = null, telegramLog = null, ignoreProgMode = null, fixedOf = null, multicastOf = null } = {}) {
  const logged = (meta, fn) => (telegramLog ? telegramLog.run(meta, fn) : fn(null));
  const busOf = typeof bus === 'function' ? bus : () => bus;
  const jobs = createImportJobs({ newId });
  const roundMs = Number.isFinite(timing.roundMs) && timing.roundMs > 0 ? timing.roundMs : PROGMODE_SEARCH_TIMING.roundMs;
  const idleMs = Number.isFinite(timing.idleMs) && timing.idleMs > 0 ? timing.idleMs : PROGMODE_SEARCH_TIMING.idleMs;
  let last = null;
  const running = () => !!last && last.state === 'running';

  function start({ project = null, job: wish = null } = {}) {
    if (project !== null && project !== undefined && (typeof project !== 'string' || project.length > 200)) throw new ProgModeSearchError(400, 'invalid');
    const prj = project || null;
    if (running()) throw new ProgModeSearchError(409, 'busy');
    const forIa = forTarget(null, fixedOf?.(prj) ?? null, multicastOf?.(prj) ?? null, prj);
    const b = busOf(null, forIa);
    if (!b.status(undefined, { forIa }).target) throw new ProgModeSearchError(409, 'none');
    const meta = { startedAt: new Date(now()).toISOString(), source: null, rounds: 0, lastRound: null, devices: [], failure: null, seenAt: now(), expired: false };
    const ignored = () => {
      let list = [];
      try { list = typeof ignoreProgMode === 'function' ? [...(ignoreProgMode() ?? [])] : []; } catch { list = []; }
      return new Set(list.filter((x) => Number.isInteger(x)));
    };
    const onAnswer = (ia) => {
      if (meta.devices.some((d) => d.ia === ia)) return;
      meta.devices = [...meta.devices, { ia, since: new Date(now()).toISOString(), count: 1 }].sort((a, c) => a.ia - c.ia);
    };
    const job = jobs.start(({ signal }) => logged({ id: job.id, kind: 'progmode-search', project: prj }, () => body(signal)), wish ?? {});
    async function body(signal) {
      let lease = null;
      let guard = null;
      let queue = null;
      try {
        lease = await b.acquire({ forIa, signal });
        const opened = await openToolLink(b, { reserved, signal, project: prj });
        meta.source = opened.source;
        guard = guardLink(opened.link, signal);
        queue = createSendQueue({ link: opened.link, allow: isReadOnlyFrame, conMs: timing.conMs, signal: guard.signal });
        const broadcast = createBroadcast({ link: opened.link, timing, signal: guard.signal, queue });
        while (!guard.signal.aborted) {
          const round = await searchProgModeRound(broadcast, { waitMs: roundMs, onAnswer, ignored });
          if (guard.failure()) throw guard.failure();
          if (guard.signal.aborted) break;
          meta.devices = mergeProgModeRound(meta.devices, round, new Date(now()).toISOString());
          meta.rounds++;
          meta.lastRound = new Date(now()).toISOString();
          if (now() - meta.seenAt >= idleMs) { meta.expired = true; break; }
        }
        if (guard.failure()) throw guard.failure();
        return { rounds: meta.rounds };
      } catch (e) {
        const err = guard?.failure() ?? e;
        if (!signal.aborted) meta.failure = err instanceof BusError ? { code: err.code, detail: err.detail, ...(err.params && { params: err.params }) } : { code: err?.code === 'ownAddress' ? 'closed' : 'connect', detail: String(err?.detail ?? err?.message ?? err) };
        throw err;
      } finally {
        guard?.stop();
        queue?.dispose();
        lease?.release();
      }
    }
    job.meta = meta;
    last = job;
    return job;
  }

  const view = (job) => ({
    ...jobs.view(job), startedAt: job.meta.startedAt, source: job.meta.source, intervalMs: roundMs, rounds: job.meta.rounds, lastRound: job.meta.lastRound,
    devices: job.meta.devices.map((d) => ({ address: iaText(d.ia), ia: d.ia, since: d.since, count: d.count })), multiple: progModeDeviceCount(job.meta.devices) > 1,
    ...(job.meta.expired && { reason: 'expired', idleMs }),
    ...(job.meta.failure && { error: job.meta.failure }),
  });

  return {
    start, view, busy: running, timing: { roundMs },
    jobs: { list: jobs.list, ack: jobs.ack, view },
    get: (id) => jobs.get(id),
    seen: (id) => { const job = jobs.get(id); if (job && job.state === 'running') job.meta.seenAt = now(); return job; },
    cancel: (id) => jobs.cancel(id),
    latest: () => last,
    cancelAll: () => jobs.cancelAll(),
  };
}

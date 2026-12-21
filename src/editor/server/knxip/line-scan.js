import crypto from 'node:crypto';
import { createImportJobs } from '../../../shared/core/import-jobs.js';
import { isProjectBusy } from '../../../shared/core/busy-codes.js';
import { scanLine, parseLine, parseAddress, SCAN_TIMING } from '../../../shared/core/line-scan.js';
import { SCAN_TRANSPORT_TIMING } from '../../../shared/core/scan-transport-timing.js';
import { createApduWay } from '../../../shared/core/apdu-discover.js';
import { sourceSegmentKnown, projectCouplersOf } from './router-ets.js';
import { segmentCouplersOf } from './segment-couplers.js';
import { createApduCache } from '../../../shared/core/apdu.js';
import { BusError } from './bus.js';
import { openToolLink, guardLink, forTarget } from './tool-link.js';
import { scanRfModes } from './rf-online.js';
import { localOfLink } from './program-target.js';

export class LineScanError extends Error {
  constructor(status, code) { super(code); this.status = status; this.code = code; }
}

export function createLineScan({ bus, timing = {}, newId = () => crypto.randomBytes(12).toString('base64url'), interfaceLink = null, rememberApdus = null, routerEts = null, lineKnown = null, deviceAt = null, segmentCouplers = null, reserved = null, now = () => Date.now(), telegramLog = null, maxWay = null, fixedOf = null, multicastOf = null, rfScanOf = null, ignoreProgMode = null } = {}) {
  const REMEMBER_RETRY_MS = 200;
  const REMEMBER_TRIES = 300;
  const remember = (prj, list, tries = 0) => {
    try { rememberApdus(prj, list); } catch (e) {
      if (isProjectBusy(e) && tries < REMEMBER_TRIES) setTimeout(() => remember(prj, list, tries + 1), REMEMBER_RETRY_MS).unref?.();
    }
  };
  const segmentsFor = (project) => segmentCouplersOf(segmentCouplers, project);
  const logged = (meta, fn) => (telegramLog ? telegramLog.run(meta, fn) : fn(null));
  const busOf = typeof bus === 'function' ? bus : () => bus;
  const jobs = createImportJobs({ newId });
  let last = null;

  let short = 0;
  const busy = () => (!!last && last.state === 'running') || short > 0;

  async function recheck(address, { project = null } = {}) {
    const ia = parseAddress(address);
    if (ia === null) throw new LineScanError(400, 'invalid');
    if (busy()) throw new LineScanError(409, 'busy');
    const prj = typeof project === 'string' && project.length <= 200 && project ? project : null;
    const forIa = forTarget(address, fixedOf?.(prj) ?? null, multicastOf?.(prj) ?? null, prj);
    const b = busOf(null, forIa);
    const target = b.status(undefined, { forIa }).target;
    if (!target) throw new LineScanError(409, 'none');
    short++;
    try {
      return await logged({ kind: 'line-recheck', device: address, project: prj }, async () => {
        let lease = null;
        let guard = null;
        try {
          lease = await b.acquire({ forIa });
          const opened = await openToolLink(b, { reserved, project: prj });
          let link = opened.link;
          guard = guardLink(link);
        try {
          if (interfaceLink) { try { link = await interfaceLink(link, guard.signal); } catch (e) { if (guard.signal.aborted) throw e; } }
          const way = createApduWay({ link, cache: createApduCache({ now }), timing, signal: guard.signal, now, maxWay, ets: routerEts?.forRead(prj) ?? null, sourceKnown: sourceSegmentKnown(link, prj, lineKnown), segmentCouplers: segmentsFor(prj), projectCouplers: projectCouplersOf(deviceAt, prj, link) });
          const r = await scanLine({ line: '0.0', targets: [ia], link, details: true, application: true, status: true, apdu: true, apduWay: way, progModeSearch: false, timing: { ackMs: SCAN_TRANSPORT_TIMING.ackMs, ...timing }, signal: guard.signal });
          if (guard.failure()) throw guard.failure();
          const d = r.found[0];
          const device = d.state === 'read' ? d : { ...d, state: 'missing' };
          if (device.state === 'read' && prj && rememberApdus && device.apdu) remember(prj, [{ address: device.address, apdu: device.apdu }]);
          if (last) {
            const put = (list) => [...(list ?? []).filter((x) => x.ia !== ia), device];
            last.meta.found = put(last.meta.found);
            if (last.result) last.result = { ...last.result, found: put(last.result.found) };
          }
          return { ...device, source: opened.source };
        } catch (e) { throw guard.failure() ?? e; }
        } finally {
          guard?.stop();
          lease?.release();
        }
      });
    } finally {
      short--;
    }
  }

  function start({ line, details = true, application = true, status = false, apdu = false, project = null, expect = null, page = null, job: wish = null } = {}) {
    const ln = parseLine(line);
    if (!ln) throw new LineScanError(400, 'invalid');
    const expected = (Array.isArray(expect) ? expect.slice(0, 256) : []).map((a) => parseAddress(a)).filter((ia) => ia !== null && (ia >> 8) === ln.id);
    if (busy()) throw new LineScanError(409, 'busy');
    const prj = typeof project === 'string' && project.length <= 200 ? project : '';
    const forIa = forTarget(null, fixedOf?.(prj || null) ?? null, multicastOf?.(prj || null) ?? null, prj || null);
    const b = busOf(null, forIa);
    const target = b.status(undefined, { forIa }).target;
    if (!target) throw new LineScanError(409, 'none');
    const meta = { line: `${ln.b}.${ln.l}`, page: page === 'scan' || page === 'reconstruction' ? page : (application ? 'reconstruction' : 'scan'), application: !!application, status: !!status, apdu: !!apdu, startedAt: new Date().toISOString(), source: null, found: [], progModeDevices: [], failure: null };
    const job = jobs.start(({ progress, signal }) => logged({ id: job.id, kind: 'line-scan', device: meta.line, project: prj || null, page: meta.page, application: application ? 1 : 0, status: status ? 1 : 0 }, () => body(progress, signal)), wish ?? {});
    async function body(progress, signal) {
      let lease = null;
      let guard = null;
      try {
        lease = await b.acquire({ forIa, signal });
        const opened = await openToolLink(b, { reserved, signal, project: prj || null });
        let link = opened.link;
        meta.source = opened.source;
        guard = guardLink(link, signal);
        if (apdu && interfaceLink) { try { link = await interfaceLink(link, signal); } catch (e) { if (signal.aborted) throw e; } }
        const way = apdu ? createApduWay({ link, cache: createApduCache({ now }), timing, signal: guard.signal, now, maxWay, ets: routerEts?.forRead(prj) ?? null, sourceKnown: sourceSegmentKnown(link, prj, lineKnown), segmentCouplers: segmentsFor(prj), projectCouplers: projectCouplersOf(deviceAt, prj, link) }) : null;
        let rfScan = null;
        try { rfScan = typeof rfScanOf === 'function' ? rfScanOf(prj || null, meta.line, localOfLink(link)) : null; } catch { rfScan = null; }
        const scanArgs = { line: meta.line, link, details: !!details, application: !!application, status: !!status, apdu: !!apdu, apduWay: way, progModeSearch: !!status, ignoreProgMode, expect: expected, timing, signal: guard.signal };
        const result = rfScan
          ? await scanRfModes({ link, rfScan, scan: (extra) => scanLine({ ...scanArgs, ...extra }), timing, signal: guard.signal, onFound: (list) => { meta.found = list; }, progress, onMode: (m) => { meta.rfMode = m; } })
          : await scanLine({ ...scanArgs, progress: (p) => { if (p.info?.found) meta.found = p.info.found; progress(p); } });
        if (guard.failure()) throw guard.failure();
        meta.progModeDevices = result.progModeDevices ?? [];
        if (prj && rememberApdus) {
          const list = result.found.filter((d) => d.apdu).map((d) => ({ address: d.address, apdu: d.apdu }));
          if (list.length) remember(prj, list);
        }
        return result;
      } catch (e) {
        const err = guard?.failure() ?? e;
        if (!signal.aborted) meta.failure = err instanceof BusError ? { code: err.code, detail: err.detail, ...(err.params && { params: err.params }) } : { code: err?.code === 'ownAddress' ? 'closed' : 'connect', detail: String(err?.message ?? err) };
        throw err;
      } finally {
        guard?.stop();
        lease?.release();
      }
    }
    job.meta = meta;
    last = job;
    return job;
  }

  const view = (job) => ({
    ...jobs.view(job), line: job.meta.line, page: job.meta.page, application: job.meta.application, status: job.meta.status, apdu: job.meta.apdu, startedAt: job.meta.startedAt, source: job.meta.source, found: job.meta.found, progModeDevices: job.meta.progModeDevices,
    ...(job.result && { found: job.result.found, durationMs: job.result.durationMs }),
    ...(job.meta.rfMode && { rfMode: job.meta.rfMode }),
    ...(job.meta.failure && { error: job.meta.failure }),
  });

  return {
    start, recheck, view, busy, timing: { ...SCAN_TIMING, ...timing },
    jobs: { list: jobs.list, ack: jobs.ack, view },
    get: (id) => jobs.get(id),
    cancel: (id) => jobs.cancel(id),
    latest: () => last,
    cancelAll: () => jobs.cancelAll(),
  };
}

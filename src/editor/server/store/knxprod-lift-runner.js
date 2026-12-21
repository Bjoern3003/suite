import { Worker } from 'node:worker_threads';
import { ConvertError } from '../../../shared/knx-convert/src/index.js';
import { N_ } from '../../../shared/core/i18n.js';
import { StoreError } from './projects/base.js';
import { DEFAULT_WORKER, workerHeapMb, effectiveHeapMb } from './knxprod-probe.js';
import { createHeavyGate, zipUncompressedBytes, wholeHeapMb, entryBytesOf, entryJobHeaps, entryModelOf, treeMaxBytes, PART_HEAP_MB } from './memory-budget.js';
import { runLiftJob } from './knxprod-lift-jobs.js';

export const LIFT_HEAP_MB = PART_HEAP_MB;
export const LIFT_TIMEOUT_MS = 30 * 60 * 1000;

export function createLiftRunner({ workerFile = DEFAULT_WORKER, bigHeapMb = workerHeapMb(), heapMb = Math.min(LIFT_HEAP_MB, bigHeapMb), timeoutMs = LIFT_TIMEOUT_MS, inline = false, WorkerClass = Worker, gate = createHeavyGate() } = {}) {
  let nextId = 1;
  const memory = (job, mb) => new StoreError(409, N_('Das Umwandeln der Produktdaten braucht mehr Arbeitsspeicher, als dafür vorgesehen ist ({mb} MB) – das Schema wurde nicht angehoben.'), { code: 'liftMemory' }, { mb: effectiveHeapMb(mb) });
  const failed = (reason) => new StoreError(500, N_('Das Umwandeln der Produktdaten ist abgebrochen ({reason}) – das Schema wurde nicht angehoben.'), { code: 'liftFailed' }, { reason });

  function once(job, mb) {
    return new Promise((resolve, reject) => {
      const id = nextId++;
      const worker = new WorkerClass(workerFile, { resourceLimits: { maxOldGenerationSizeMb: mb } });
      let over = false;
      const end = (fn) => {
        if (over) return;
        over = true;
        clearTimeout(timer);
        worker.removeAllListeners();
        worker.on('error', () => {});
        Promise.resolve(worker.terminate()).catch(() => {}).then(fn);
      };
      const timer = setTimeout(() => end(() => reject(failed('timeout'))), timeoutMs);
      timer.unref?.();
      worker.on('message', (m) => {
        if (m?.id !== id) return;
        if (m.progress) return;
        if (m.error) {
          const e = m.error;
          return end(() => reject(e.name === 'ConvertError' ? new ConvertError(e.code, e.message, e.details ?? {}) : Object.assign(new Error(e.message), { code: e.code ?? undefined })));
        }
        end(() => resolve(m.result));
      });
      const died = (why) => end(() => reject(why === 'ERR_WORKER_OUT_OF_MEMORY' ? Object.assign(new Error('Speichergrenze'), { oom: true }) : failed(why)));
      worker.on('error', (e) => died(e?.code ?? e?.message ?? 'error'));
      worker.on('exit', (code) => died(`exit ${code}`));
      try {
        const { load, ...plain } = job;
        const payload = typeof load === 'function' ? load() : null;
        worker.postMessage({ id, job: { ...plain, ...payload?.fields } }, payload?.transfer ?? []);
      } catch (e) {
        end(() => reject(e));
      }
    });
  }

  async function run(job) {
    if (inline) return runLiftJob(job);
    const release = await gate.acquire();
    try {
      if (job.kind === 'whole' && job.file) {
        const whole = wholeHeapMb(zipUncompressedBytes(job.file), effectiveHeapMb(bigHeapMb));
        if (whole === null) throw memory(job, bigHeapMb);
        try { return await once(job, whole); } catch (e) { throw e?.oom ? memory(job, whole) : e; }
      }
      const bytes = entryBytesOf(job);
      const fit = bytes === null ? undefined : entryJobHeaps(bytes, { workerMaxMb: effectiveHeapMb(bigHeapMb), partMb: effectiveHeapMb(heapMb), model: entryModelOf(job) });
      if (fit === null) throw memory(job, bigHeapMb);
      if (bytes !== null) job = { ...job, treeMaxBytes: treeMaxBytes(job, { workerMaxMb: effectiveHeapMb(bigHeapMb) }) };
      const first = fit ? fit.first : heapMb;
      const second = fit ? fit.second : (effectiveHeapMb(bigHeapMb) > effectiveHeapMb(heapMb) ? Math.max(bigHeapMb, heapMb) : null);
      const treeFail = (e) => (e?.code === 'treeMemory' ? memory(job, bigHeapMb) : e);
      try { return await once(job, first); } catch (e) {
        if (!e?.oom) throw treeFail(e);
        if (second === null) throw memory(job, first);
      }
      try { return await once(job, second); } catch (e) {
        if (e?.oom) throw memory(job, second);
        throw treeFail(e);
      }
    } finally { release(); }
  }
  return { run };
}

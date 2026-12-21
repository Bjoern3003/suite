import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import v8 from 'node:v8';
import { fileURLToPath } from 'node:url';
import { Worker } from 'node:worker_threads';
import { ConvertError } from '../../../shared/knx-convert/src/index.js';
import { N_ } from '../../../shared/core/i18n.js';
import { StoreError } from './projects/base.js';
import { liftApplicationJobs, liftApplications } from './knxprod-lift-parts.js';
import { plainToError } from './catalog-prepare.js';
import { memoryBudget, createHeavyGate, zipUncompressedBytes, zipDirectory, wholeHeapMb, entryBytesOf, entryJobHeaps, entryModelOf, treeMaxBytes, ENTRY_MODELS, PART_HEAP_MB as PART_MB } from './memory-budget.js';

export const DEFAULT_WORKER = fileURLToPath(new URL('./knxprod-probe-worker.mjs', String(import.meta.url)));
export const PROBE_TIMEOUT_MS = 15 * 60 * 1000;
export const PART_HEAP_MB = PART_MB;
export const workerHeapMb = (totalBytes = undefined, opts = {}) => memoryBudget({ ...(totalBytes !== undefined && { totalBytes }), ...opts }).workerMaxMb;

export function effectiveHeapMb(mb, { execArgv = process.execArgv, nodeOptions = process.env.NODE_OPTIONS ?? '', limitMb = Math.floor(v8.getHeapStatistics().heap_size_limit / 1048576) } = {}) {
  const flagged = [...execArgv, ...nodeOptions.split(/\s+/)].some((a) => /^--max[-_]old[-_]space[-_]size/.test(a));
  return flagged ? Math.min(mb, limitMb) : mb;
}

export const STALE_AFTER_MS = 24 * 60 * 60 * 1000;
const WORK_FILE_RE = /^(\d+)-\d+\.knxprod(\.\d+\.xml)?$/;
const pidAlive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e?.code === 'EPERM'; } };
export function sweepWorkDir(dir, { pid = process.pid, now = Date.now(), maxAgeMs = STALE_AFTER_MS, alive = pidAlive } = {}) {
  const removed = [];
  try {
    for (const n of fs.readdirSync(dir)) {
      const m = WORK_FILE_RE.exec(n);
      if (!m) continue;
      const file = path.join(dir, n);
      try {
        if (now - fs.statSync(file).mtimeMs <= maxAgeMs) continue;
        if (Number(m[1]) !== pid && alive(Number(m[1]))) continue;
        fs.rmSync(file, { force: true });
        removed.push(n);
      } catch { }
    }
  } catch { }
  return removed;
}

export const defaultPoolSize = () => 1;

export function createProbePool({ workerFile = DEFAULT_WORKER, size = defaultPoolSize(), timeoutMs = PROBE_TIMEOUT_MS, WorkerClass = Worker, heapMb = workerHeapMb(), partHeapMb = Math.min(PART_HEAP_MB, heapMb), workDir = null, gate = createHeavyGate() } = {}) {
  const slots = [];
  const queue = [];
  let closed = false;
  let nextId = 1;
  let nextFile = 1;
  let ownDir = null;

  if (workDir) sweepWorkDir(workDir);

  const failure = (code, text, params) => new StoreError(500, text, { code }, params);
  const aborted = () => Object.assign(new Error('Abgebrochen'), { name: 'AbortError', code: 'ABORT_ERR' });
  const closedFailure = (file) => failure('probeFailed', N_('Die Prüfung der Datei „{file}“ ist abgebrochen ({reason}) – nichts wurde gespeichert.'), { file, reason: 'closed' });

  function finish(slot, fn) {
    const task = slot.task;
    if (!task) return;
    slot.task = null;
    clearTimeout(task.timer);
    task.signal?.removeEventListener('abort', task.onAbort);
    retire(slot);
    fn(task);
    pump();
  }

  function retire(slot) {
    const i = slots.indexOf(slot);
    if (i >= 0) slots.splice(i, 1);
    if (!slot.worker) return;
    slot.worker.removeAllListeners();
    slot.worker.on('error', () => {});
    Promise.resolve(slot.worker.terminate()).catch(() => {}).then(() => slot.release?.());
  }

  function start(task) {
    const slot = { worker: null, task, release: null };
    slots.push(slot);
    task.onAbort = () => finish(slot, (t) => t.reject(aborted()));
    task.signal?.addEventListener('abort', task.onAbort, { once: true });
    const go = (release) => {
      if (slot.task !== task) { release(); return; }
      slot.release = release;
      try { startWorker(slot, task); } catch (e) {
        finish(slot, (t) => t.reject(failure('probeFailed', N_('Die Prüfung der Datei „{file}“ ist abgebrochen ({reason}) – nichts wurde gespeichert.'), { file: t.file, reason: e?.code ?? e?.message ?? 'start' })));
        if (!slot.worker) release();
      }
    };
    const now = gate.tryAcquire();
    if (now) go(now); else gate.acquire().then(go);
  }

  function startWorker(slot, task) {
    const limit = task.heapMb ?? heapMb;
    slot.worker = new WorkerClass(workerFile, { resourceLimits: { maxOldGenerationSizeMb: limit } });
    task.timer = setTimeout(() => {
      finish(slot, (t) => t.reject(failure('probeTimeout', N_('Die Prüfung der Datei „{file}“ dauerte zu lange und wurde abgebrochen – nichts wurde gespeichert.'), { file: t.file })));
    }, timeoutMs);
    task.timer.unref?.();
    slot.worker.on('message', (m) => {
      if (!slot.task || m?.id !== task.id) return;
      if (m.progress) { try { task.onProgress?.(m.progress); } catch { } return; }
      if (m.error) {
        const e = m.error;
        const err = e.name === 'ConvertError' ? new ConvertError(e.code, e.message, e.details ?? {}) : Object.assign(new Error(e.message), { code: e.code ?? undefined });
        return finish(slot, (t) => t.reject(err));
      }
      finish(slot, (t) => t.resolve(t.job ? m.result : { buffer: t.buffer, changed: false, notes: [], from: null, files: [], removed: [], appIdMap: {}, newer: 0, ...m.result }));
    });
    const died = (why) => {
      if (why === 'ERR_WORKER_OUT_OF_MEMORY') return finish(slot, (t) => t.reject(failure('probeMemory', N_('Die Prüfung der Datei „{file}“ braucht mehr Arbeitsspeicher, als dafür vorgesehen ist ({mb} MB) – nichts wurde gespeichert. Die Grenze richtet sich nach dem Arbeitsspeicher des Rechners (Standard höchstens 2048 MB) und lässt sich über OPENKNX_MEMORY_MB ändern.'), { file: t.file, mb: effectiveHeapMb(limit) })));
      finish(slot, (t) => t.reject(failure('probeFailed', N_('Die Prüfung der Datei „{file}“ ist abgebrochen ({reason}) – nichts wurde gespeichert.'), { file: t.file, reason: why })));
    };
    slot.worker.on('error', (e) => died(e?.code ?? e?.message ?? 'error'));
    slot.worker.on('exit', (code) => died(`exit ${code}`));
    if (task.job) slot.worker.postMessage({ id: task.id, job: task.job });
    else {
      const copy = new Uint8Array(task.buffer.byteLength);
      copy.set(task.buffer);
      slot.worker.postMessage({ id: task.id, buffer: copy.buffer, to: task.to }, [copy.buffer]);
    }
  }

  function pump() {
    while (queue.length && !closed && slots.length < size) start(queue.shift());
  }

  function submit(spec, { onProgress, signal, file = '', heapMb: own } = {}) {
    if (closed) return Promise.reject(closedFailure(file));
    if (signal?.aborted) return Promise.reject(aborted());
    return new Promise((resolve, reject) => {
      const task = { id: nextId++, ...spec, file, onProgress, signal, heapMb: own, resolve, reject, timer: null, onAbort: null };
      queue.push(task);
      signal?.addEventListener('abort', () => {
        const i = queue.indexOf(task);
        if (i >= 0) { queue.splice(i, 1); reject(aborted()); }
      }, { once: true });
      pump();
    });
  }

  const run = (buffer, to, opts) => submit({ buffer, to }, { ...opts, heapMb: undefined });
  const exec = (job, opts) => submit({ job }, opts);

  async function heavy(job, opts) {
    const bytes = entryBytesOf(job);
    const fit = bytes === null ? undefined : entryJobHeaps(bytes, { workerMaxMb: effectiveHeapMb(heapMb), partMb: effectiveHeapMb(partHeapMb), model: entryModelOf(job) });
    if (fit === null) throw failure('probeMemory', N_('Die Prüfung der Datei „{file}“ braucht mehr Arbeitsspeicher, als dafür vorgesehen ist ({mb} MB) – nichts wurde gespeichert. Die Grenze richtet sich nach dem Arbeitsspeicher des Rechners (Standard höchstens 2048 MB) und lässt sich über OPENKNX_MEMORY_MB ändern.'), { file: opts?.file ?? '', mb: effectiveHeapMb(heapMb) });
    if (bytes !== null) job = { ...job, treeMaxBytes: treeMaxBytes(job, { workerMaxMb: effectiveHeapMb(heapMb) }) };
    const first = fit ? fit.first : partHeapMb;
    const second = fit ? fit.second : (effectiveHeapMb(heapMb) > effectiveHeapMb(partHeapMb) ? heapMb : null);
    const treeFail = (e) => (e?.code === 'treeMemory' ? failure('probeMemory', N_('Die Prüfung der Datei „{file}“ braucht mehr Arbeitsspeicher, als dafür vorgesehen ist ({mb} MB) – nichts wurde gespeichert. Die Grenze richtet sich nach dem Arbeitsspeicher des Rechners (Standard höchstens 2048 MB) und lässt sich über OPENKNX_MEMORY_MB ändern.'), { file: opts?.file ?? '', mb: effectiveHeapMb(heapMb) }) : e);
    try { return await exec(job, { ...opts, heapMb: first }); } catch (e0) {
      const e = treeFail(e0);
      if (e !== e0) throw e;
      if (e?.extra?.code !== 'probeMemory' || second === null) throw e;
    }
    return exec(job, { ...opts, heapMb: second }).catch((e) => { throw treeFail(e); });
  }

  async function withFile(buffer, fn) {
    let dir = workDir;
    if (!dir) { ownDir ??= fs.mkdtempSync(path.join(os.tmpdir(), 'openknx-probe-')); dir = ownDir; }
    await fs.promises.mkdir(dir, { recursive: true });
    const file = path.join(dir, `${process.pid}-${nextFile++}.knxprod`);
    await fs.promises.writeFile(file, buffer);
    try { return await fn(file); } finally { await fs.promises.rm(file, { force: true }); }
  }

  async function prepare(buffer, { signal, file = '' } = {}) {
    const r = await withFile(buffer, (path) => heavy({ kind: 'catalogCheck', file: path }, { signal, file }));
    if (r.error) throw plainToError(r.error);
    return r;
  }

  async function meta(items, { signal } = {}) {
    if (closed) throw closedFailure(items[0]?.file ?? '');
    try { return await heavy({ kind: 'catalogMeta', items }, { signal, file: path.basename(items[0]?.file ?? '') }); } catch (e) {
      if (e?.name === 'AbortError' || signal?.aborted || closed) throw e;
      if (items.length === 1) return [{ id: items[0].id, error: { name: e?.name ?? 'Error', message: String(e?.message ?? e), props: e?.extra?.code ? { code: e.extra.code } : {} } }];
      const out = [];
      for (const it of items) out.push(...await meta([it], { signal }));
      return out;
    }
  }

  async function probe(buffer, to, { onProgress, signal, file = '' } = {}) {
    return withFile(buffer, async (path) => {
      const base = { signal, file };
      const result = (r) => ({ buffer, changed: false, notes: [], from: null, files: [], removed: [], appIdMap: {}, newer: 0, ...r });
      const plan = await heavy({ kind: 'plan', file: path, to }, base);
      if (!plan.behind) return result({ newer: plan.newer });
      if (!plan.splittable) {
        const whole = wholeHeapMb(zipUncompressedBytes(path), effectiveHeapMb(heapMb));
        if (whole === null) throw failure('probeMemory', N_('Die Prüfung der Datei „{file}“ braucht mehr Arbeitsspeicher, als dafür vorgesehen ist ({mb} MB) – nichts wurde gespeichert. Die Grenze richtet sich nach dem Arbeitsspeicher des Rechners (Standard höchstens 2048 MB) und lässt sich über OPENKNX_MEMORY_MB ändern.'), { file, mb: effectiveHeapMb(heapMb) });
        return result(await exec({ kind: 'whole', file: path, to, probe: true }, { ...base, heapMb: whole, onProgress }));
      }
      const sizes = zipDirectory(path);
      const mem = { workerMaxMb: effectiveHeapMb(heapMb), partMb: effectiveHeapMb(partHeapMb), model: plan.staged ? ENTRY_MODELS.staged : ENTRY_MODELS.light };
      if (sizes && plan.apps.some((a) => a.schema < to && sizes.has(a.name) && entryJobHeaps(sizes.get(a.name), mem) === null)) {
        throw failure('probeMemory', N_('Die Prüfung der Datei „{file}“ braucht mehr Arbeitsspeicher, als dafür vorgesehen ist ({mb} MB) – nichts wurde gespeichert. Die Grenze richtet sich nach dem Arbeitsspeicher des Rechners (Standard höchstens 2048 MB) und lässt sich über OPENKNX_MEMORY_MB ändern.'), { file, mb: effectiveHeapMb(heapMb) });
      }
      const total = liftApplicationJobs(plan, to) + 1;
      let step = 0;
      const report = () => { try { onProgress?.({ stage: to, step, total }); } catch { } };
      report();
      const known = {};
      let n = 0;
      const lifted = await liftApplications({
        plan, file: path, to, known, probe: true,
        exec: (job) => heavy(job, base),
        outFor: (ext) => `${path}.${n++}.${ext}`,
        afterJob: () => { step += 1; report(); },
      });
      const r = await heavy({ kind: 'package', file: path, to, apps: plan.apps.map((a) => ({ name: a.name, lifted: lifted.get(a.name) ?? null })), known, ownIds: plan.apps.map((a) => a.id), probe: true }, base);
      step += 1;
      report();
      return result(r);
    });
  }

  async function close() {
    closed = true;
    for (const t of queue.splice(0)) t.reject(closedFailure(t.file));
    await Promise.all([...slots].map(async (slot) => {
      const task = slot.task;
      slot.task = null;
      if (task) { clearTimeout(task.timer); task.signal?.removeEventListener('abort', task.onAbort); task.reject(closedFailure(task.file)); }
      slots.splice(slots.indexOf(slot), 1);
      if (!slot.worker) return;
      slot.worker.removeAllListeners();
      slot.worker.on('error', () => {});
      await slot.worker.terminate().catch(() => {});
      slot.release?.();
    }));
    if (ownDir) { fs.rmSync(ownDir, { recursive: true, force: true }); ownDir = null; }
  }

  return { run, exec, probe, prepare, meta, close, size, stats: () => ({ size, workers: slots.length, busy: slots.filter((s) => s.task).length, queued: queue.length }) };
}

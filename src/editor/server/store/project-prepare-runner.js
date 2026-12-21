import { Worker } from 'node:worker_threads';
import { N_ } from '../../../shared/core/i18n.js';
import { StoreError } from './projects/base.js';
import { DEFAULT_WORKER, effectiveHeapMb, workerHeapMb } from './knxprod-probe.js';
import { createHeavyGate } from './memory-budget.js';

export const SILENT_MS = 30 * 60 * 1000;

export function createPrepareRunner({ workerFile = DEFAULT_WORKER, gate = createHeavyGate(), heapMb = workerHeapMb(), silentMs = SILENT_MS, WorkerClass = Worker } = {}) {
  let nextId = 1;
  const failed = (reason) => new StoreError(500, N_('Das Vorbereiten des Projekts ist abgebrochen ({reason}). Beim nächsten Öffnen wird es erneut versucht.'), { code: 'prepareFailed' }, { reason });
  const memory = () => new StoreError(409, N_('Das Vorbereiten des Projekts braucht mehr Arbeitsspeicher, als dafür vorgesehen ist ({mb} MB).'), { code: 'prepareMemory' }, { mb: effectiveHeapMb(heapMb) });
  const errorOf = (e) => (Number.isInteger(e.status) ? new StoreError(e.status, e.text, e.extra ?? {}, e.params ?? null) : failed(e.message));

  function keyMessage(key) {
    if (!key) return { key: null, transfer: [] };
    const out = { kdf: { ...key.kdf } };
    const transfer = [];
    for (const n of ['key', 'salt', 'zip', 'plain']) {
      if (!key[n]) { out[n] = null; continue; }
      out[n] = Uint8Array.from(key[n]);
      transfer.push(out[n].buffer);
    }
    return { key: out, transfer };
  }

  function start(job, key, on = {}) {
    const stop = new Int32Array(new SharedArrayBuffer(4));
    const id = nextId++;
    let leave = () => {};
    let over = false;
    let waiting = true;
    let waited = false;

    const once = () => new Promise((resolve, reject) => {
      const worker = new WorkerClass(workerFile, { resourceLimits: { maxOldGenerationSizeMb: heapMb } });
      let ended = false;
      let timer = null;
      const end = (fn) => {
        if (ended) return;
        ended = true;
        clearTimeout(timer);
        worker.removeAllListeners();
        worker.on('error', () => {});
        Promise.resolve(worker.terminate()).catch(() => {}).then(fn);
      };
      const alive = () => { clearTimeout(timer); timer = setTimeout(() => end(() => reject(failed('timeout'))), silentMs); timer.unref?.(); };
      leave = () => end(() => resolve({ stopped: true }));
      worker.on('message', (m) => {
        if (m?.id !== id || ended) return;
        alive();
        if (m.progress) return on.progress?.(m.progress);
        if (m.planned) return on.planned?.(m.planned);
        if (m.log !== undefined) return on.log?.(m.log);
        if (m.console) return on.console?.(m.console.level, m.console.text);
        if (m.release) return on.release?.();
        if (m.hold) {
          Promise.resolve(on.hold?.() ?? true).catch(() => false).then((ok) => { if (!ended) worker.postMessage({ id, hold: ok === true }); });
          return undefined;
        }
        if (m.error) return end(() => reject(errorOf(m.error)));
        return end(() => resolve(m.done));
      });
      worker.on('error', (e) => end(() => reject(e?.code === 'ERR_WORKER_OUT_OF_MEMORY' ? memory() : failed(e?.code ?? e?.message ?? 'error'))));
      worker.on('exit', (code) => end(() => reject(failed(`exit ${code}`))));
      waiting = false;
      if (waited) on.started?.();
      on.worker?.(worker);
      alive();
      const { key: secret, transfer } = keyMessage(key);
      try { worker.postMessage({ id, prepare: job, key: secret, stop }, transfer); } catch (e) { end(() => reject(e)); }
    });

    async function go() {
      const kind = { light: !!on.light };
      let free = gate.tryAcquire(kind);
      if (!free) {
        waited = true;
        on.waiting?.();
        const wanted = gate.acquire(kind);
        free = await Promise.race([wanted, new Promise((resolve) => { leave = () => resolve(null); if (Atomics.load(stop, 0)) resolve(null); })]);
        if (!free) { wanted.then((f) => f()); return { stopped: true }; }
      }
      try { return Atomics.load(stop, 0) ? { stopped: true } : await once(); } finally { free(); }
    }
    const done = go().finally(() => { over = true; });
    return {
      done,
      halt(n) { if (over) return; if (Atomics.load(stop, 0) < n) Atomics.store(stop, 0, n); if (waiting) leave(); },
      kill() { if (!over) { Atomics.store(stop, 0, 2); leave(); } },
    };
  }
  return { start };
}

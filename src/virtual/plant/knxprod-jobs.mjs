import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Worker } from 'node:worker_threads';
import { N_ } from '../bridge/editor-core.mjs';
import { ProductError } from './products.mjs';
import { CORE_STAMP } from './knxprod-read.mjs';

export const DEFAULT_WORKER = path.join(path.dirname(fileURLToPath(String(import.meta.url))), 'knxprod-worker.mjs');
const IDLE_MS = 15000;
const pools = new Map();
const stats = { started: 0, describe: 0, analyze: 0, prepare: 0 };

export const knxprodWorkerStats = () => ({ ...stats });

export function toShared(buffer) {
  if (buffer?.buffer instanceof SharedArrayBuffer) return buffer;
  const out = Buffer.from(new SharedArrayBuffer(buffer.byteLength));
  out.set(buffer);
  return out;
}

function revive(error) {
  if (error?.product) return new ProductError(error.text, error.params);
  const e = new Error(error?.message ?? 'Fehler im Worker');
  if (error?.code) e.code = error.code;
  return e;
}

function pool(file) {
  const key = String(file);
  if (pools.has(key)) return pools.get(key);
  let worker = null;
  let seq = 0;
  let idle = null;
  const pending = new Map();
  const crashed = (reason) => new ProductError(N_('Die knxprod ließ sich nicht verarbeiten: der Hintergrundprozess endete unerwartet ({reason})'), { reason: String(reason?.message ?? reason) });
  const fail = (reason) => { worker = null; const jobs = [...pending.values()]; pending.clear(); for (const j of jobs) j.reject(crashed(reason)); };
  const settle = () => {
    clearTimeout(idle);
    if (pending.size || !worker) return;
    worker.unref();
    idle = setTimeout(() => { const w = worker; worker = null; w?.terminate().catch(() => {}); }, IDLE_MS);
    idle.unref?.();
  };
  const start = () => {
    const w = new Worker(/^file:/i.test(String(file)) ? fileURLToPath(String(file)) : path.resolve(String(file)));
    stats.started++;
    w.on('message', (m) => {
      const job = pending.get(m?.id);
      if (!job) return;
      pending.delete(m.id);
      if (m.ok) { if (m.inWorker) stats[job.op]++; job.resolve(m.result); } else job.reject(revive(m.error));
      settle();
    });
    w.on('error', (e) => { if (worker === w) fail(e); });
    w.on('exit', (code) => { if (worker === w) fail(`exit ${code}`); });
    worker = w;
  };
  const p = {
    call(op, payload) {
      return new Promise((resolve, reject) => {
        clearTimeout(idle);
        if (!worker) {
          try { start(); } catch (e) { reject(crashed(e)); return; }
        }
        worker.ref();
        const id = ++seq;
        pending.set(id, { op, resolve, reject });
        try { worker.postMessage({ id, op, ...payload }); } catch (e) { pending.delete(id); reject(crashed(e)); settle(); }
      });
    },
    async stop() { clearTimeout(idle); const w = worker; worker = null; fail('stopped'); if (w) await w.terminate(); },
  };
  pools.set(key, p);
  return p;
}

const input = ({ buffer, file }) => (buffer ? { buffer: toShared(buffer) } : { file: path.resolve(String(file)) });

export function knxprodJobs({ workerFile = DEFAULT_WORKER } = {}) {
  const p = pool(workerFile ?? DEFAULT_WORKER);
  return {
    describe: (x) => p.call('describe', input(x)),
    prepare: (x) => p.call('prepare', { ...input(x), appId: x.appId }),
    analyze: async (x) => ({ ...(await p.call('analyze', { ...input(x), appId: x.appId, hasAp2: x.hasAp2 ?? null })), coreStamp: CORE_STAMP }),
  };
}

export async function stopKnxprodWorkers() {
  const all = [...pools.values()];
  pools.clear();
  await Promise.all(all.map((p) => p.stop()));
}

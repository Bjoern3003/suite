import { Buffer } from 'node:buffer';
import { parentPort } from 'node:worker_threads';
import { convertProducts } from '../../../shared/knx-convert/src/index.js';
import { convertKnxprodBuffer } from './knxprod-schema.js';
import { runLiftJob, transferOf } from './knxprod-lift-jobs.js';

parentPort.on('message', ({ id, buffer, to, job, prepare, key, stop, hold }) => {
  if (hold !== undefined) return;
  if (prepare) {
    import('./project-prepare-job.js').then((m) => m.runPrepareJob({ id, prepare, key, stop, port: parentPort }))
      .catch((e) => parentPort.postMessage({ id, error: { message: String(e?.message ?? e) } }));
    return;
  }
  let out;
  if (job) {
    try { out = { id, result: runLiftJob(job, { onProgress: (progress) => parentPort.postMessage({ id, progress }) }) }; } catch (e) {
      out = { id, error: { name: e?.name ?? 'Error', code: e?.code ?? null, message: String(e?.message ?? e), details: e?.details ?? null } };
    }
    try { parentPort.postMessage(out, transferOf(out.result)); } catch (e) { parentPort.postMessage({ id, error: { name: 'Error', code: out.error?.code ?? null, message: String(out.error?.message ?? e?.message ?? e), details: null } }); }
    return;
  }
  try {
    try { let first = null; convertProducts({ files: {}, to, options: { onProgress: (p) => { first ??= p; } } }); if (first) parentPort.postMessage({ id, progress: first }); } catch { }
    const { buffer: _eingang, ...result } = convertKnxprodBuffer(Buffer.from(buffer), to, {
      probeOnly: true,
      onProgress: (progress) => parentPort.postMessage({ id, progress }),
    });
    out = { id, result };
  } catch (e) {
    out = { id, error: { name: e?.name ?? 'Error', code: e?.code ?? null, message: String(e?.message ?? e), details: e?.details ?? null } };
  }
  try { parentPort.postMessage(out); } catch (e) {
    parentPort.postMessage({ id, error: { name: 'Error', code: out.error?.code ?? null, message: String(out.error?.message ?? e?.message ?? e), details: null } });
  }
});

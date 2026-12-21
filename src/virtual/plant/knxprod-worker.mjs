import fs from 'node:fs';
import { parentPort, isMainThread } from 'node:worker_threads';
import { describeKnxprod, analyzeApp, prepareApp, sha1Of } from './knxprod-read.mjs';
import { ProductError } from './products.mjs';

function run({ op, buffer, file, appId, hasAp2 }) {
  let data;
  let meta = null;
  if (buffer) data = Buffer.from(buffer.buffer, buffer.byteOffset, buffer.byteLength);
  else {
    const st = fs.statSync(file);
    data = fs.readFileSync(file);
    meta = { sha1: sha1Of(data), size: data.length, mtimeMs: st.mtimeMs };
  }
  if (op === 'describe') return { ...describeKnxprod(data), ...(meta ?? {}) };
  if (op === 'analyze') return analyzeApp({ buffer: data, appId, hasAp2 });
  if (op === 'prepare') return prepareApp({ buffer: data, appId });
  throw new Error(`Unbekannte Aufgabe ${op}`);
}

if (!isMainThread && parentPort) {
  parentPort.on('message', (msg) => {
    try {
      parentPort.postMessage({ id: msg.id, ok: true, result: run(msg), inWorker: !isMainThread });
    } catch (e) {
      const product = e instanceof ProductError;
      parentPort.postMessage({ id: msg.id, ok: false, error: { product, text: product ? e.text : null, params: product ? e.params : null, message: String(e?.message ?? e), code: e?.code ?? null } });
    }
  });
}

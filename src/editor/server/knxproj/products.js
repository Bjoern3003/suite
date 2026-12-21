import zlib from 'node:zlib';
import { decodeText } from '../../../shared/core/knxproj-container.js';
import { readProductData as coreRead, collectBaggageRefs } from '../../../shared/core/knxproj-products.js';
import { StoreError } from '../store/projects.js';
import { inflateRawChunks } from './zip-stream.js';

const OVERLAP = 2048;

export function createRefScan() {
  const refs = new Set();
  let tail = '';
  return {
    refs,
    add(chunk) {
      const text = tail + chunk.toString('latin1');
      const last = collectBaggageRefs(text, refs, (t) => Buffer.from(t, 'latin1').toString('utf8'));
      tail = text.slice(Math.max(last, text.length - OVERLAP));
    },
  };
}
export async function baggageRefsStreaming(raw) {
  const { refs, add } = createRefScan();
  await inflateRawChunks(raw, add);
  return refs;
}

export function entryHead(container, name, max) {
  const raw = container.raw(name);
  if (raw.method !== 0 && raw.method !== 8) throw new StoreError(400, 'Nicht unterstütztes Kompressionsverfahren ({method}) in „{entry}“.', { code: 'unsupported' }, { entry: name, method: raw.method });
  let out;
  if (raw.method === 0) out = raw.data.subarray(0, max);
  else {
    let n = 8 * 1024;
    for (;;) {
      const part = raw.data.subarray(0, n);
      out = zlib.inflateRawSync(part, { finishFlush: zlib.constants.Z_SYNC_FLUSH, maxOutputLength: 64 * 1024 * 1024 });
      if (out.length >= max || n >= raw.data.length) break;
      n *= 2;
    }
  }
  return decodeText(out.subarray(0, max));
}

export function readProductData(container) {
  const pd = coreRead(container);
  const build = (appId) => {
    const b = pd.build(appId);
    return b && { ...b, buffer: Buffer.from(b.buffer.buffer, b.buffer.byteOffset, b.buffer.byteLength) };
  };
  const found = new Map();
  async function filesFor(appId) {
    const app = pd.appEntry(appId);
    if (!app) return null;
    const refs = await baggageRefsStreaming(container.raw(app.file));
    found.set(appId, refs);
    return pd.filesOf(appId, refs);
  }
  return { ...pd, build, filesFor, refsFound: (appId) => found.get(appId) ?? null };
}

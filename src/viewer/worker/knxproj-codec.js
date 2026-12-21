import { inflateSync, deflateSync } from 'fflate';
import { createJsCodec } from '../../shared/core/zip-crypto.js';

export function createBrowserCodec({ crypto = globalThis.crypto } = {}) {
  return createJsCodec({
    inflateRaw: (data, size) => (size === undefined ? inflateSync(data) : inflateSync(data, { out: new Uint8Array(size) })),
    deflateRaw: (data) => deflateSync(data, { level: 6 }),
    randomBytes: (n) => crypto.getRandomValues(new Uint8Array(n)),
  });
}

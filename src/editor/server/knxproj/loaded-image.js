import zlib from 'node:zlib';
import { deflateRaw as pakoDeflateRaw } from 'pako';
import { parseCheckSums, parseLoadedImage, blockIsComplete } from '../../../shared/core/knxproj-loaded-image.js';

export const deflateRawEts = (bytes) => pakoDeflateRaw(bytes, { level: 6, memLevel: 8, strategy: 0 });
export const INFLATE_MAX = 16 * 1024 * 1024;
export const inflateRaw = (bytes) => new Uint8Array(zlib.inflateRawSync(Buffer.from(bytes), { maxOutputLength: INFLATE_MAX }));

const hex = (b) => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');

export function writtenView(image) {
  if (!image || (!image.loadedImage && !image.checkSums)) return null;
  try {
    return {
      checkSums: image.checkSums ? parseCheckSums(image.checkSums) : [],
      blocks: image.loadedImage ? parseLoadedImage(image.loadedImage, inflateRaw).map((b) => ({ obj: b.obj, offset: b.offset, space: b.space, len: b.len, complete: blockIsComplete(b), data: hex(b.data), mask: hex(b.mask) })) : [],
    };
  } catch { return null; }
}

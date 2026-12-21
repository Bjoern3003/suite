import path from 'node:path';
import zlib from 'node:zlib';
import { createHash } from 'node:crypto';
import { writeZip } from '../bridge/editor-core.mjs';

export const PRODUCTS_ZIP_NAME = 'openknx-virtual-testprodukte.zip';

const codec = { deflateRaw: (b) => zlib.deflateRawSync(b), crc32: (b) => zlib.crc32(b) };

export async function productsArchive(registry, { date = null, transform = null } = {}) {
  const files = [];
  const list = [];
  for (const p of registry.offered()) {
    const key = p.key;
    if (p.source !== 'manifest' || p.signed) continue;
    let data;
    try { data = p.bytes(); } catch { continue; }
    const name = path.basename(p.file);
    if (files.some((f) => f.name === name)) continue;
    if (transform) data = Buffer.from(await transform(data));
    files.push({ name, raw: { method: 0, crc: zlib.crc32(data) >>> 0, size: data.length, data } });
    list.push({ key, file: name, mask: p.mask.toString(16).toUpperCase().padStart(4, '0'), appId: p.appId, orderNumber: p.orderNumber, hardwareType: p.hardwareType, serialNumber: p.serial, size: data.length, sha1: createHash('sha1').update(data).digest('hex') });
  }
  if (!files.length) return { name: PRODUCTS_ZIP_NAME, data: null, count: 0 };
  files.push({ name: 'manifest.json', data: Buffer.from(`${JSON.stringify(list, null, 2)}\n`) });
  return { name: PRODUCTS_ZIP_NAME, data: Buffer.from(writeZip(files, { codec, date })), count: list.length };
}

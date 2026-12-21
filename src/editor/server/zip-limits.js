import { N_ } from '../../shared/core/i18n.js';

export const ZIP_UNPACKED_MAX = 2 * 1024 * 1024 * 1024;
export const ZIP_RATIO_MAX = 1000;

const TEXT_BOMB = N_('Die Datei enthält unplausibel große Daten (entpackt zu groß oder extrem hoch komprimiert) und wird nicht gelesen.');
const TEXT_BAD = N_('Die Datei ist beschädigt (ungültiges ZIP-Verzeichnis).');
const fail = (text) => Object.assign(new Error(text), { code: 'CORRUPT', text, params: null });

export function zipSizes(buffer) {
  const dv = new DataView(buffer.buffer, buffer.byteOffset, buffer.byteLength);
  const len = buffer.length;
  let end = -1;
  for (let i = len - 22; i >= Math.max(0, len - 22 - 0xFFFF); i--) {
    if (dv.getUint32(i, true) === 0x06054b50) { end = i; break; }
  }
  if (end < 0) return null;
  let count = dv.getUint16(end + 10, true);
  let p = dv.getUint32(end + 16, true);
  if (count === 0xFFFF || p === 0xFFFFFFFF) {
    const loc = end - 20;
    if (loc < 0 || dv.getUint32(loc, true) !== 0x07064b50) throw fail(TEXT_BAD);
    const rec = Number(dv.getBigUint64(loc + 8, true));
    if (rec < 0 || rec + 56 > len || dv.getUint32(rec, true) !== 0x06064b50) throw fail(TEXT_BAD);
    count = Number(dv.getBigUint64(rec + 32, true));
    p = Number(dv.getBigUint64(rec + 48, true));
  }
  let size = 0;
  let packed = 0;
  for (let n = 0; n < count; n++) {
    if (p + 46 > len || dv.getUint32(p, true) !== 0x02014b50) throw fail(TEXT_BAD);
    let comp = dv.getUint32(p + 20, true);
    let unc = dv.getUint32(p + 24, true);
    const nameLen = dv.getUint16(p + 28, true);
    const extraLen = dv.getUint16(p + 30, true);
    const commentLen = dv.getUint16(p + 32, true);
    if (unc === 0xFFFFFFFF || comp === 0xFFFFFFFF) {
      let q = p + 46 + nameLen;
      const stop = q + extraLen;
      let found = false;
      while (q + 4 <= stop && q + 4 <= len) {
        const id = dv.getUint16(q, true);
        const sz = dv.getUint16(q + 2, true);
        if (id === 0x0001) {
          let r = q + 4;
          const take = () => { if (r + 8 > q + 4 + sz) throw fail(TEXT_BAD); const v = Number(dv.getBigUint64(r, true)); r += 8; return v; };
          if (unc === 0xFFFFFFFF) unc = take();
          if (comp === 0xFFFFFFFF) comp = take();
          found = true;
          break;
        }
        q += 4 + sz;
      }
      if (!found) throw fail(TEXT_BAD);
    }
    packed += comp;
    size += unc;
    p += 46 + nameLen + extraLen + commentLen;
  }
  return { size, packed };
}

export function checkZipLimits(buffer, { maxUnpacked = ZIP_UNPACKED_MAX, maxRatio = ZIP_RATIO_MAX } = {}) {
  const sizes = zipSizes(buffer);
  if (!sizes) return;
  const { size, packed } = sizes;
  if (size > maxUnpacked || (size > 1024 * 1024 && size / Math.max(1, packed) > maxRatio)) throw fail(TEXT_BOMB);
}

import { dimensionOf, formatBits, versionBits, functionMask, maskTest, blockLayout } from './qr-tables.js';
import { rsCorrect } from './qr-rs.js';

const popcount = (v) => { let n = 0; for (let x = v; x; x &= x - 1) n++; return n; };

const FORMATS = (() => {
  const out = [];
  for (let level = 0; level < 4; level++) for (let mask = 0; mask < 8; mask++) out.push({ level, mask, bits: formatBits(level, mask) });
  return out;
})();
const VERSIONS = (() => {
  const out = [];
  for (let v = 7; v <= 40; v++) out.push({ version: v, bits: versionBits(v) });
  return out;
})();

function formatCopies(dim) {
  const c1 = [];
  const c2 = [];
  for (let i = 0; i < 15; i++) {
    if (i < 6) c1.push([8, i]);
    else if (i === 6) c1.push([8, 7]);
    else if (i === 7) c1.push([8, 8]);
    else if (i === 8) c1.push([7, 8]);
    else c1.push([14 - i, 8]);
    c2.push(i < 8 ? [dim - 1 - i, 8] : [8, dim - 15 + i]);
  }
  return [c1, c2];
}

function nearest(table, word) {
  let best = null;
  for (const entry of table) {
    const d = popcount(entry.bits ^ word);
    if (!best || d < best.errors) best = { ...entry, errors: d };
  }
  return best && best.errors <= 3 ? best : null;
}

export function readFormat(matrix, dim) {
  const found = [];
  for (const copy of formatCopies(dim)) {
    let word = 0;
    copy.forEach(([x, y], i) => { word |= matrix[y * dim + x] << i; });
    const hit = nearest(FORMATS, word);
    if (hit && !found.some((f) => f.level === hit.level && f.mask === hit.mask)) found.push({ level: hit.level, mask: hit.mask, errors: hit.errors });
  }
  return found.sort((a, b) => a.errors - b.errors);
}

export function readVersion(matrix, dim) {
  if (dim < 45) return 0;
  const words = [0, 0];
  for (let i = 0; i < 18; i++) {
    const a = dim - 11 + (i % 3);
    const b = Math.floor(i / 3);
    words[0] |= matrix[b * dim + a] << i;
    words[1] |= matrix[a * dim + b] << i;
  }
  const hits = words.map((w) => nearest(VERSIONS, w)).filter(Boolean).sort((x, y) => x.errors - y.errors);
  return hits.length ? hits[0].version : 0;
}

export function extractData(matrix, version, level, mask) {
  const dim = dimensionOf(version);
  if (matrix.length !== dim * dim) return null;
  const isFunction = functionMask(version);
  const layout = blockLayout(version, level);
  const raw = new Uint8Array(layout.total);
  let bit = 0;
  for (let right = dim - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    const upward = ((right + 1) & 2) === 0;
    for (let vert = 0; vert < dim; vert++) {
      const y = upward ? dim - 1 - vert : vert;
      for (let j = 0; j < 2; j++) {
        const x = right - j;
        if (isFunction[y * dim + x] || bit >= layout.total * 8) continue;
        const dark = matrix[y * dim + x] ^ (maskTest(mask, x, y) ? 1 : 0);
        raw[bit >> 3] |= dark << (7 - (bit & 7));
        bit++;
      }
    }
  }
  if (bit < layout.total * 8) return null;
  const { blocks, shortBlocks, shortLen, eccLen } = layout;
  const full = Array.from({ length: blocks }, () => new Uint8Array(shortLen + 1));
  let k = 0;
  for (let i = 0; i <= shortLen; i++) {
    for (let b = 0; b < blocks; b++) {
      if (i === shortLen - eccLen && b < shortBlocks) continue;
      full[b][i] = raw[k++];
    }
  }
  const data = new Uint8Array(layout.dataLen);
  let pos = 0;
  for (let b = 0; b < blocks; b++) {
    const n = shortLen - eccLen + (b < shortBlocks ? 0 : 1);
    const block = new Uint8Array(n + eccLen);
    block.set(full[b].subarray(0, n));
    block.set(full[b].subarray(shortLen + 1 - eccLen), n);
    if (rsCorrect(block, eccLen) < 0) return null;
    data.set(block.subarray(0, n), pos);
    pos += n;
  }
  return data;
}

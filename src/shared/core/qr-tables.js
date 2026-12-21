
export const QR_LEVELS = Object.freeze(['L', 'M', 'Q', 'H']);
export const QR_MIN_VERSION = 1;
export const QR_MAX_VERSION = 40;

const ECC_PER_BLOCK = Object.freeze([
  [-1, 7, 10, 15, 20, 26, 18, 20, 24, 30, 18, 20, 24, 26, 30, 22, 24, 28, 30, 28, 28, 28, 28, 30, 30, 26, 28, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30],
  [-1, 10, 16, 26, 18, 24, 16, 18, 22, 22, 26, 30, 22, 22, 24, 24, 28, 28, 26, 26, 26, 26, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28],
  [-1, 13, 22, 18, 26, 18, 24, 18, 22, 20, 24, 28, 26, 24, 20, 30, 24, 28, 28, 26, 30, 28, 30, 30, 30, 30, 28, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30],
  [-1, 17, 28, 22, 16, 22, 28, 26, 26, 24, 28, 24, 28, 22, 24, 24, 30, 28, 28, 26, 28, 30, 24, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30],
]);
const NUM_BLOCKS = Object.freeze([
  [-1, 1, 1, 1, 1, 1, 2, 2, 2, 2, 4, 4, 4, 4, 4, 6, 6, 6, 6, 7, 8, 8, 9, 9, 10, 12, 12, 12, 13, 14, 15, 16, 17, 18, 19, 19, 20, 21, 22, 24, 25],
  [-1, 1, 1, 1, 2, 2, 4, 4, 4, 5, 5, 5, 8, 9, 9, 10, 10, 11, 13, 14, 16, 17, 17, 18, 20, 21, 23, 25, 26, 28, 29, 31, 33, 35, 37, 38, 40, 43, 45, 47, 49],
  [-1, 1, 1, 2, 2, 4, 4, 6, 6, 8, 8, 8, 10, 12, 16, 12, 17, 16, 18, 21, 20, 23, 23, 25, 27, 29, 34, 34, 35, 38, 40, 43, 45, 48, 51, 53, 56, 59, 62, 65, 68],
  [-1, 1, 1, 2, 4, 4, 4, 5, 6, 8, 8, 11, 11, 16, 16, 18, 16, 19, 21, 25, 25, 25, 34, 30, 32, 35, 37, 40, 42, 45, 48, 51, 54, 57, 60, 63, 66, 70, 74, 77, 81],
]);
const LEVEL_FORMAT_BITS = Object.freeze([1, 0, 3, 2]);

export const dimensionOf = (version) => 17 + 4 * version;

export function alignmentPositions(version) {
  if (version < 2) return [];
  const count = Math.floor(version / 7) + 2;
  const size = dimensionOf(version);
  const step = version === 32 ? 26 : Math.ceil((version * 4 + 4) / (count * 2 - 2)) * 2;
  const out = [6];
  for (let pos = size - 7; out.length < count; pos -= step) out.splice(1, 0, pos);
  return out;
}

export function rawCodewords(version) {
  let modules = (16 * version + 128) * version + 64;
  if (version >= 2) {
    const count = Math.floor(version / 7) + 2;
    modules -= (25 * count - 10) * count - 55;
    if (version >= 7) modules -= 36;
  }
  return Math.floor(modules / 8);
}

export function blockLayout(version, level) {
  const total = rawCodewords(version);
  const eccLen = ECC_PER_BLOCK[level][version];
  const blocks = NUM_BLOCKS[level][version];
  const shortBlocks = blocks - (total % blocks);
  const shortLen = Math.floor(total / blocks);
  return { total, eccLen, blocks, shortBlocks, shortLen, dataLen: total - eccLen * blocks };
}

function bchRemainder(value, generator, genBits) {
  let rem = value;
  for (let i = 0; i < genBits - 1; i++) rem = (rem << 1) ^ ((rem >>> (genBits - 2)) * generator);
  return rem;
}

export function formatBits(level, mask) {
  const data = (LEVEL_FORMAT_BITS[level] << 3) | mask;
  return ((data << 10) | bchRemainder(data, 0x537, 11)) ^ 0x5412;
}

export function versionBits(version) {
  return (version << 12) | bchRemainder(version, 0x1F25, 13);
}

export function functionMask(version) {
  const dim = dimensionOf(version);
  const m = new Uint8Array(dim * dim);
  const fill = (x0, y0, x1, y1) => { for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) m[y * dim + x] = 1; };
  fill(0, 0, 8, 8);
  fill(dim - 8, 0, dim - 1, 8);
  fill(0, dim - 8, 8, dim - 1);
  fill(8, 6, dim - 9, 6);
  fill(6, 8, 6, dim - 9);
  const pos = alignmentPositions(version);
  for (const cy of pos) {
    for (const cx of pos) {
      const onFinder = (cx === 6 && cy === 6) || (cx === 6 && cy === pos.at(-1)) || (cx === pos.at(-1) && cy === 6);
      if (!onFinder) fill(cx - 2, cy - 2, cx + 2, cy + 2);
    }
  }
  if (version >= 7) {
    fill(dim - 11, 0, dim - 9, 5);
    fill(0, dim - 11, 5, dim - 9);
  }
  return m;
}

const MASK_TESTS = Object.freeze([
  (x, y) => (x + y) % 2 === 0,
  (x, y) => y % 2 === 0,
  (x) => x % 3 === 0,
  (x, y) => (x + y) % 3 === 0,
  (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0,
  (x, y) => ((x * y) % 2) + ((x * y) % 3) === 0,
  (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2 === 0,
  (x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2 === 0,
]);
export const maskTest = (mask, x, y) => MASK_TESTS[mask](x, y);

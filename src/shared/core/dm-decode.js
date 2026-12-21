import { DM_SIZES, dmLogicalSize, dmPlacement } from './dm-tables.js';
import { galoisField, rsCorrectWords } from './rs-generic.js';
import { decodeBytes } from './qr-bits.js';

const FIELD = galoisField(8, 0x12D);

const PLACEMENTS = new Map();
function placementOf(rows, cols) {
  const key = `${rows}x${cols}`;
  if (!PLACEMENTS.has(key)) PLACEMENTS.set(key, dmPlacement(rows, cols));
  return PLACEMENTS.get(key);
}

export function dmCodewords(matrix, size) {
  const { rows, cols } = dmLogicalSize(size);
  const logical = new Uint8Array(rows * cols);
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const sr = Math.floor(r / size.regionRows) * (size.regionRows + 2) + 1 + (r % size.regionRows);
      const sc = Math.floor(c / size.regionCols) * (size.regionCols + 2) + 1 + (c % size.regionCols);
      logical[r * cols + c] = matrix[sr * size.cols + sc];
    }
  }
  const { words } = placementOf(rows, cols);
  if (words.length !== size.total) return null;
  const raw = words.map((bits) => bits.reduce((v, [r, c]) => (v << 1) | logical[r * cols + c], 0));
  const counts = size.blocks.flatMap(([n, d]) => Array.from({ length: n }, () => d));
  const nb = counts.length;
  const blocks = counts.map((d) => ({ data: new Array(d).fill(0), ecc: new Array(size.ecc).fill(0), nd: 0, ne: 0 }));
  for (let k = 0; k < raw.length; k++) {
    const b = blocks[k % nb];
    if (k < size.data) b.data[b.nd++] = raw[k]; else b.ecc[b.ne++] = raw[k];
  }
  const out = new Uint8Array(size.data);
  let at = 0;
  for (const b of blocks) {
    const word = [...b.data, ...b.ecc];
    if (rsCorrectWords(word, size.ecc, FIELD, 1) < 0) return null;
    out.set(word.slice(0, b.data.length), at);
    at += b.data.length;
  }
  return out;
}

const C40_SHIFT2 = '!"#$%&\'()*+,-./:;<=>?@[\\]^_';
const C40_BASIC = '   ' + ' 0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';
const TEXT_BASIC = '   ' + ' 0123456789abcdefghijklmnopqrstuvwxyz';
const TEXT_SHIFT3 = '`ABCDEFGHIJKLMNOPQRSTUVWXYZ{|}~\x7f';

class Bits {
  constructor(bytes) { this.bytes = bytes; this.pos = 0; }
  available() { return this.bytes.length * 8 - this.pos; }
  read(n) {
    let v = 0;
    for (let i = 0; i < n; i++, this.pos++) v = (v << 1) | ((this.bytes[this.pos >> 3] >> (7 - (this.pos & 7))) & 1);
    return v;
  }
}

const unrandom255 = (value, position) => {
  const t = value - ((149 * position) % 255 + 1);
  return t >= 0 ? t : t + 256;
};

function decodeC40(bits, textMode, out) {
  let shift = 0;
  let upper = false;
  const basic = textMode ? TEXT_BASIC : C40_BASIC;
  const put = (code) => { out.push(upper ? code + 128 : code); upper = false; };
  do {
    if (bits.available() === 8) return true;
    const first = bits.read(8);
    if (first === 254) return true;
    let full = first * 256 + bits.read(8) - 1;
    const c0 = Math.floor(full / 1600);
    full -= c0 * 1600;
    const c1 = Math.floor(full / 40);
    const values = [c0, c1, full - c1 * 40];
    for (const v of values) {
      if (shift === 0) {
        if (v < 3) shift = v + 1;
        else if (v < basic.length) put(basic.charCodeAt(v));
        else return false;
      } else if (shift === 1) { put(v); shift = 0; }
      else if (shift === 2) {
        if (v < C40_SHIFT2.length) put(C40_SHIFT2.charCodeAt(v));
        else if (v === 27) put(29);
        else if (v === 30) upper = true;
        else return false;
        shift = 0;
      } else {
        if (textMode) { if (v < TEXT_SHIFT3.length) put(TEXT_SHIFT3.charCodeAt(v)); else return false; } else put(v + 96);
        shift = 0;
      }
    }
  } while (bits.available() > 0);
  return true;
}

function decodeX12(bits, out) {
  do {
    if (bits.available() === 8) return true;
    const first = bits.read(8);
    if (first === 254) return true;
    let full = first * 256 + bits.read(8) - 1;
    const c0 = Math.floor(full / 1600);
    full -= c0 * 1600;
    const c1 = Math.floor(full / 40);
    for (const v of [c0, c1, full - c1 * 40]) {
      if (v === 0) out.push(13); else if (v === 1) out.push(42); else if (v === 2) out.push(62); else if (v === 3) out.push(32);
      else if (v < 14) out.push(48 + v - 4); else if (v < 40) out.push(65 + v - 14); else return false;
    }
  } while (bits.available() > 0);
  return true;
}

function decodeEdifact(bits, out) {
  do {
    if (bits.available() <= 16) return true;
    for (let i = 0; i < 4; i++) {
      let v = bits.read(6);
      if (v === 0x1F) {
        const left = 8 - (bits.pos & 7);
        if (left !== 8) bits.read(left);
        return true;
      }
      if ((v & 32) === 0) v |= 64;
      out.push(v);
    }
  } while (bits.available() > 0);
  return true;
}

function decodeBase256(bits, out) {
  let position = 1 + (bits.pos >> 3);
  const d1 = unrandom255(bits.read(8), position++);
  let count;
  if (d1 === 0) count = bits.available() >> 3;
  else if (d1 < 250) count = d1;
  else count = 250 * (d1 - 249) + unrandom255(bits.read(8), position++);
  if (count < 0 || bits.available() < count * 8) return false;
  for (let i = 0; i < count; i++) out.push(unrandom255(bits.read(8), position++));
  return true;
}

export function dmText(codewords) {
  const bits = new Bits(codewords);
  const out = [];
  let upper = false;
  let macroTail = false;
  while (bits.available() > 0) {
    const cw = bits.read(8);
    if (cw === 0) return null;
    if (cw <= 128) { out.push(upper ? cw - 1 + 128 : cw - 1); upper = false; }
    else if (cw === 129) break;
    else if (cw <= 229) { const d = cw - 130; out.push(48 + Math.floor(d / 10), 48 + (d % 10)); }
    else if (cw === 230) { if (!decodeC40(bits, false, out)) return null; }
    else if (cw === 231) { if (!decodeBase256(bits, out)) return null; }
    else if (cw === 232) out.push(29);
    else if (cw === 233) { if (bits.available() < 16) return null; bits.read(16); }
    else if (cw === 234) { }
    else if (cw === 235) upper = true;
    else if (cw === 236 || cw === 237) { out.push(...[91, 41, 62, 30, 48, cw === 236 ? 53 : 54, 29]); macroTail = true; }
    else if (cw === 238) { if (!decodeX12(bits, out)) return null; }
    else if (cw === 239) { if (!decodeC40(bits, true, out)) return null; }
    else if (cw === 240) { if (!decodeEdifact(bits, out)) return null; }
    else if (cw === 241) {
      const a = bits.read(8);
      if (a > 127) bits.read(a > 191 ? 16 : 8);
    } else return null;
  }
  if (macroTail) out.push(30, 4);
  return decodeBytes(Uint8Array.from(out), null);
}

export function decodeDataMatrixGrid(matrix, size) {
  const cw = dmCodewords(matrix, size);
  return cw ? dmText(cw) : null;
}

export { DM_SIZES };

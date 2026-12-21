import { galoisField, rsCorrectWords } from './rs-generic.js';
import { decodeBytes } from './qr-bits.js';

export const aztecWordSize = (layers) => (layers <= 2 ? 6 : layers <= 8 ? 8 : layers <= 22 ? 10 : 12);
const baseSize = (layers, compact) => (compact ? 11 : 14) + 4 * layers;
export const aztecMatrixSize = (layers, compact) => {
  const base = baseSize(layers, compact);
  return compact ? base : base + 1 + 2 * Math.floor((Math.floor(base / 2) - 1) / 15);
};
export const aztecTotalBits = (layers, compact) => ((compact ? 88 : 112) + 16 * layers) * layers;

const FIELDS = new Map([[4, [0x13]], [6, [0x43]], [8, [0x12D]], [10, [0x409]], [12, [0x1069]]]);
const fieldCache = new Map();
const fieldOf = (bits) => {
  if (!fieldCache.has(bits)) fieldCache.set(bits, galoisField(bits, FIELDS.get(bits)[0]));
  return fieldCache.get(bits);
};

export function modeMessagePositions(compact) {
  const out = [];
  if (compact) {
    for (let i = 0; i < 7; i++) out[i] = [-3 + i, -5];
    for (let i = 0; i < 7; i++) out[7 + i] = [5, -3 + i];
    for (let i = 0; i < 7; i++) out[20 - i] = [-3 + i, 5];
    for (let i = 0; i < 7; i++) out[27 - i] = [-5, -3 + i];
  } else {
    const off = (i) => -5 + i + Math.floor(i / 5);
    for (let i = 0; i < 10; i++) out[i] = [off(i), -7];
    for (let i = 0; i < 10; i++) out[10 + i] = [7, off(i)];
    for (let i = 0; i < 10; i++) out[29 - i] = [off(i), 7];
    for (let i = 0; i < 10; i++) out[39 - i] = [-7, off(i)];
  }
  return out;
}

export function orientationMarks(compact) {
  const s = compact ? 5 : 7;
  return {
    dark: [[-s, -s], [-s + 1, -s], [-s, -s + 1], [s, -s], [s, -s + 1], [s, s - 1]],
    light: [[s - 1, -s], [s, s], [s - 1, s], [-s, s], [-s + 1, s], [-s, s - 1]],
  };
}

export function parseModeMessage(bits, compact) {
  const words = [];
  for (let i = 0; i < bits.length; i += 4) words.push((bits[i] << 3) | (bits[i + 1] << 2) | (bits[i + 2] << 1) | bits[i + 3]);
  const eccLen = compact ? 5 : 6;
  if (rsCorrectWords(words, eccLen, fieldOf(4), 1) < 0) return null;
  const dataCount = compact ? 2 : 4;
  let value = 0;
  for (let i = 0; i < dataCount; i++) value = (value << 4) | words[i];
  return compact ? { layers: (value >> 6) + 1, dataWords: (value & 0x3F) + 1 } : { layers: (value >> 11) + 1, dataWords: (value & 0x7FF) + 1 };
}

function alignmentMap(layers, compact) {
  const base = baseSize(layers, compact);
  const map = new Array(base);
  if (compact) { for (let i = 0; i < base; i++) map[i] = i; return map; }
  const size = aztecMatrixSize(layers, compact);
  const origCenter = base >> 1;
  const center = size >> 1;
  for (let i = 0; i < origCenter; i++) {
    const offset = i + Math.floor(i / 15);
    map[origCenter - i - 1] = center - offset - 1;
    map[origCenter + i] = center + offset + 1;
  }
  return map;
}

export function aztecDataBits(matrix, size, layers, compact, dataWords) {
  if (aztecMatrixSize(layers, compact) !== size) return null;
  const base = baseSize(layers, compact);
  const map = alignmentMap(layers, compact);
  const total = aztecTotalBits(layers, compact);
  const raw = new Uint8Array(total);
  const at = (x, y) => matrix[y * size + x];
  let rowOffset = 0;
  for (let i = 0; i < layers; i++) {
    const rowSize = (layers - i) * 4 + (compact ? 9 : 12);
    const low = i * 2;
    const high = base - 1 - low;
    for (let j = 0; j < rowSize; j++) {
      const col = j * 2;
      for (let k = 0; k < 2; k++) {
        raw[rowOffset + col + k] = at(map[low + k], map[low + j]);
        raw[rowOffset + 2 * rowSize + col + k] = at(map[low + j], map[high - k]);
        raw[rowOffset + 4 * rowSize + col + k] = at(map[high - k], map[high - j]);
        raw[rowOffset + 6 * rowSize + col + k] = at(map[high - j], map[low + k]);
      }
    }
    rowOffset += rowSize * 8;
  }
  const wordSize = aztecWordSize(layers);
  const numWords = Math.floor(total / wordSize);
  if (dataWords > numWords) return null;
  const words = new Array(numWords);
  for (let i = 0, offset = total % wordSize; i < numWords; i++, offset += wordSize) {
    let v = 0;
    for (let b = 0; b < wordSize; b++) v = (v << 1) | raw[offset + b];
    words[i] = v;
  }
  if (rsCorrectWords(words, numWords - dataWords, fieldOf(wordSize), 1) < 0) return null;
  const mask = (1 << wordSize) - 1;
  const out = [];
  for (let i = 0; i < dataWords; i++) {
    const w = words[i];
    if (w === 0 || w === mask) return null;
    if (w === 1 || w === mask - 1) { for (let b = 0; b < wordSize - 1; b++) out.push(w > 1 ? 1 : 0); }
    else for (let b = wordSize - 1; b >= 0; b--) out.push((w >> b) & 1);
  }
  return out;
}

const UPPER = ['P/S', ' ', ...'ABCDEFGHIJKLMNOPQRSTUVWXYZ', 'L/L', 'M/L', 'D/L', 'B/S'];
const LOWER = ['P/S', ' ', ...'abcdefghijklmnopqrstuvwxyz', 'U/S', 'M/L', 'D/L', 'B/S'];
const MIXED = ['P/S', ' ', '\x01', '\x02', '\x03', '\x04', '\x05', '\x06', '\x07', '\b', '\t', '\n', '\x0b', '\f', '\r', '\x1b', '\x1c', '\x1d', '\x1e', '\x1f', '@', '\\', '^', '_', '`', '|', '~', '\x7f', 'L/L', 'U/L', 'P/L', 'B/S'];
const PUNCT = ['FLG', '\r', '\r\n', '. ', ', ', ': ', '!', '"', '#', '$', '%', '&', '\'', '(', ')', '*', '+', ',', '-', '.', '/', ':', ';', '<', '=', '>', '?', '[', ']', '{', '}', 'U/L'];
const DIGIT = ['P/S', ' ', ...'0123456789', ',', '.', 'U/L', 'U/S'];
const TABLES = { U: UPPER, L: LOWER, M: MIXED, P: PUNCT, D: DIGIT };

export function aztecText(bits) {
  let at = 0;
  const end = bits.length;
  const read = (n) => { let v = 0; for (let i = 0; i < n; i++) v = (v << 1) | bits[at++]; return v; };
  let latch = 'U';
  let shift = 'U';
  let text = '';
  while (at < end) {
    if (shift === 'B') {
      if (end - at < 5) break;
      let len = read(5);
      if (len === 0) { if (end - at < 11) break; len = read(11) + 31; }
      if (end - at < len * 8) return null;
      const bytes = new Uint8Array(len);
      for (let i = 0; i < len; i++) bytes[i] = read(8);
      text += decodeBytes(bytes, null);
      shift = latch;
      continue;
    }
    const size = shift === 'D' ? 4 : 5;
    if (end - at < size) break;
    const entry = TABLES[shift][read(size)];
    if (entry === undefined) return null;
    if (entry === 'FLG') {
      if (end - at < 3) break;
      const n = read(3);
      if (n === 0) text += '\x1d';
      else if (n === 7) return null;
      else { for (let i = 0; i < n && end - at >= 4; i++) read(4); }
      shift = latch;
    } else if (entry.length === 3 && entry[1] === '/') {
      const target = entry[0] === 'P' ? 'P' : entry[0];
      shift = target === 'B' ? 'B' : target;
      if (entry[2] === 'L') latch = shift;
    } else { text += entry; shift = latch; }
  }
  return text;
}

export function decodeAztecGrid(matrix, size, layers, compact, dataWords) {
  const bits = aztecDataBits(matrix, size, layers, compact, dataWords);
  return bits ? aztecText(bits) : null;
}

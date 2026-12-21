
export const SIZE = 64;
export const BANDS = SIZE / 8;
export const DATA_BYTES = 512;
export const SYMBOL_BYTES = 514;
export const BMP_HEADER = 54;
export const BMP_BYTES = BMP_HEADER + SIZE * SIZE * 3;

export class SymbolFormatError extends Error {
  constructor(code, detail) {
    super(detail ? `${code}: ${detail}` : code);
    this.name = 'SymbolFormatError';
    this.code = code;
  }
}

export function crcOf(data) {
  if (!data || data.length < DATA_BYTES) throw new SymbolFormatError('size', '512 Byte erwartet');
  let crc = 0;
  for (let i = 0; i < DATA_BYTES / 2; i++) {
    const w = (data[2 * i] << 8) | data[2 * i + 1];
    for (let b = 0; b < 16; b++) {
      const fb = ((crc >> 15) & 1) ^ ((w >> b) & 1);
      crc = (crc << 1) & 0xffff;
      if (fb) crc ^= 0x1021;
    }
  }
  return crc;
}

export function toDeviceData(gray) {
  if (!gray || gray.length !== SIZE * SIZE) throw new SymbolFormatError('size', '4096 Pixel erwartet');
  const out = new Uint8Array(DATA_BYTES);
  for (let x = 0; x < SIZE; x++) {
    for (let band = 0; band < BANDS; band++) {
      let v = 0;
      for (let k = 0; k < 8; k++) if (gray[(band * 8 + k) * SIZE + x] < 128) v |= 1 << k;
      out[x * BANDS + band] = v;
    }
  }
  return out;
}

export function toGray(data) {
  if (!data || data.length < DATA_BYTES) throw new SymbolFormatError('size', '512 Byte erwartet');
  const gray = new Uint8Array(SIZE * SIZE).fill(255);
  for (let x = 0; x < SIZE; x++) {
    for (let band = 0; band < BANDS; band++) {
      const v = data[x * BANDS + band];
      for (let k = 0; k < 8; k++) if ((v >> k) & 1) gray[(band * 8 + k) * SIZE + x] = 0;
    }
  }
  return gray;
}

export function withCrc(data) {
  const out = new Uint8Array(SYMBOL_BYTES);
  out.set(data.subarray(0, DATA_BYTES));
  const crc = crcOf(out);
  out[DATA_BYTES] = crc >> 8;
  out[DATA_BYTES + 1] = crc & 0xff;
  return out;
}

export function crcMatches(symbol) {
  return !!symbol && symbol.length === SYMBOL_BYTES && crcOf(symbol) === ((symbol[DATA_BYTES] << 8) | symbol[DATA_BYTES + 1]);
}

export function crcFromProperty(bytes, offset = 0) {
  if (!bytes || bytes.length < offset + 2) throw new SymbolFormatError('size', '2 Byte erwartet');
  return bytes[offset] | (bytes[offset + 1] << 8);
}

export function invertSymbol(symbol) {
  const out = new Uint8Array(DATA_BYTES);
  for (let i = 0; i < DATA_BYTES; i++) out[i] = ~symbol[i] & 0xff;
  return withCrc(out);
}

export function isReady(gray, width, height) {
  if (width !== SIZE || height !== SIZE) return false;
  for (let i = 0; i < gray.length; i++) if (gray[i] !== 0 && gray[i] !== 255) return false;
  return true;
}

export function bmpFromGray(gray) {
  if (!gray || gray.length !== SIZE * SIZE) throw new SymbolFormatError('size', '4096 Pixel erwartet');
  const out = new Uint8Array(BMP_BYTES);
  const dv = new DataView(out.buffer);
  out[0] = 0x42; out[1] = 0x4d;
  dv.setUint32(2, BMP_BYTES, true);
  dv.setUint32(10, BMP_HEADER, true);
  dv.setUint32(14, 40, true);
  dv.setInt32(18, SIZE, true);
  dv.setInt32(22, SIZE, true);
  dv.setUint16(26, 1, true);
  dv.setUint16(28, 24, true);
  dv.setUint32(34, SIZE * SIZE * 3, true);
  dv.setInt32(38, 2835, true);
  dv.setInt32(42, 2835, true);
  for (let y = 0; y < SIZE; y++) {
    const base = BMP_HEADER + (SIZE - 1 - y) * SIZE * 3;
    for (let x = 0; x < SIZE; x++) {
      const v = gray[y * SIZE + x] < 128 ? 0 : 255;
      out[base + x * 3] = v; out[base + x * 3 + 1] = v; out[base + x * 3 + 2] = v;
    }
  }
  return out;
}

export function grayFromBmp(bytes) {
  if (!(bytes instanceof Uint8Array) || bytes.length < BMP_HEADER || bytes[0] !== 0x42 || bytes[1] !== 0x4d) throw new SymbolFormatError('bmp', 'keine BM-Kennung');
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const offset = dv.getUint32(10, true);
  const w = dv.getInt32(18, true);
  const rawH = dv.getInt32(22, true);
  const bpp = dv.getUint16(28, true);
  const h = Math.abs(rawH);
  if (w !== SIZE || h !== SIZE) throw new SymbolFormatError('bmp', `${w}x${h}`);
  if ((bpp !== 24 && bpp !== 32) || dv.getUint32(30, true) !== 0) throw new SymbolFormatError('bmp', 'nur 24/32 Bit ohne Kompression');
  const rowBytes = Math.ceil((w * bpp) / 32) * 4;
  if (offset + rowBytes * h > bytes.length) throw new SymbolFormatError('bmp', 'abgeschnitten');
  const step = bpp / 8;
  const gray = new Uint8Array(SIZE * SIZE);
  for (let y = 0; y < SIZE; y++) {
    const base = offset + (rawH < 0 ? y : SIZE - 1 - y) * rowBytes;
    for (let x = 0; x < SIZE; x++) {
      const o = base + x * step;
      gray[y * SIZE + x] = Math.round((bytes[o] + bytes[o + 1] + bytes[o + 2]) / 3) < 128 ? 0 : 255;
    }
  }
  return gray;
}


export const TP1_MAX_FRAME = 263;

const xorAll = (bytes) => bytes.reduce((x, y) => x ^ y, 0);

export function rawFrame(ind) {
  const o = 2 + ind[1];
  const c1 = ind[o];
  const c2 = ind[o + 1];
  const len = ind[o + 6];
  const tpdu = ind.subarray(o + 7, o + 8 + len);
  const tail = ind.subarray(o + 2, o + 6);
  const raw = c1 & 0x80
    ? [0x90 | (c1 & 0x2c), ...tail, (c2 & 0xf0) | len, ...tpdu]
    : [0x10 | (c1 & 0x2c), c2, ...tail, len, ...tpdu];
  return Uint8Array.from([...raw, (~xorAll(raw)) & 0xff]);
}

export function tp1ToCemi(bytes) {
  if (!(bytes instanceof Uint8Array) && !Array.isArray(bytes)) return null;
  const b = Uint8Array.from(bytes);
  if (b.length < 8 || b.length > TP1_MAX_FRAME) return null;
  const ctrl = b[0];
  const standard = (ctrl & 0xd3) === 0x90;
  const extended = (ctrl & 0xd3) === 0x10;
  if (!standard && !extended) return null;
  if (((~xorAll(b.subarray(0, b.length - 1))) & 0xff) !== b[b.length - 1]) return null;
  const c1 = (standard ? 0x80 : 0x00) | 0x10 | (ctrl & 0x2c);
  let c2;
  let len;
  let addr;
  let tpdu;
  if (standard) {
    len = b[5] & 0x0f;
    if (b.length !== 8 + len) return null;
    c2 = b[5] & 0xf0;
    addr = b.subarray(1, 5);
    tpdu = b.subarray(6, 7 + len);
  } else {
    if (b.length < 9) return null;
    len = b[6];
    if (b.length !== 9 + len) return null;
    c2 = b[1];
    addr = b.subarray(2, 6);
    tpdu = b.subarray(7, 8 + len);
  }
  return Uint8Array.from([0x29, 0x00, c1, c2, ...addr, len, ...tpdu]);
}

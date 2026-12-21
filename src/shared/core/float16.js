
export function roundHalfEven(x) {
  const f = Math.floor(x);
  const d = x - f;
  if (d < 0.5) return f;
  if (d > 0.5) return f + 1;
  return f % 2 === 0 ? f : f + 1;
}

export function encodeF16(value) {
  const n = Math.fround(100 * Math.fround(Number(value)));
  if (Number.isNaN(n)) return 0x7fff;
  const neg = n < 0;
  const a = Math.abs(n);
  let e = a > 0 ? Math.max(0, Math.trunc(Math.log(a) / Math.log(2)) - 10) : 0;
  let m = a / 2 ** e;
  const limit = neg ? 2048 : 2047;
  while (m > limit && e <= 15) { m /= 2; e++; }
  if (e > 15) return neg ? 0xf800 : 0x7fff;
  let r;
  if (neg && m === 1024 && e > 0) { e--; r = 2048; } else r = roundHalfEven(m);
  if (r === 0) return 0;
  if (!neg && r > 2047) return 0x7fff;
  return ((neg ? 0x8000 : 0) | (e << 11) | ((neg ? -r : r) & 0x7ff)) >>> 0;
}

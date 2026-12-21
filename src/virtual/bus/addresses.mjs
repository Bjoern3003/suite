
export function parseIa(v) {
  if (Number.isInteger(v)) return v & 0xffff;
  const m = /^(\d{1,2})\.(\d{1,2})\.(\d{1,3})$/.exec(String(v ?? '').trim());
  if (!m || Number(m[1]) > 15 || Number(m[2]) > 15 || Number(m[3]) > 255) throw new RangeError(`Ungültige Individualadresse: ${v}`);
  return (Number(m[1]) << 12) | (Number(m[2]) << 8) | Number(m[3]);
}

export function parseGa(v) {
  if (Number.isInteger(v)) return v & 0xffff;
  const p = String(v ?? '').trim().split('/').map(Number);
  if (p.length === 3 && p.every(Number.isInteger)) return (p[0] << 11) | (p[1] << 8) | p[2];
  if (p.length === 2 && p.every(Number.isInteger)) return (p[0] << 11) | p[1];
  throw new RangeError(`Ungültige Gruppenadresse: ${v}`);
}

export function parseLine(v) {
  const m = /^(\d{1,2})\.(\d{1,2})$/.exec(String(v ?? '1.1').trim());
  if (!m || Number(m[1]) > 15 || Number(m[2]) > 15) throw new RangeError(`Ungültige Linie: ${v}`);
  return (Number(m[1]) << 12) | (Number(m[2]) << 8);
}

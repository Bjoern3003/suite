
export const filterLimitFor = (size) => Math.min(0x10000, size * 8);

export function filterTableSize(steps) {
  for (const s of steps ?? []) {
    if (s?.op === 'WriteMem' && s.AddressSpace === 'LcFilter' && Number.isInteger(s.Size)) return s.Size;
    if (s?.op === 'WriteRelMem' && s.placeholder?.kind === 'tableData' && s.placeholder.table === 'filter' && Number.isInteger(s.Size)) return s.Size;
  }
  return null;
}

export function filterTableBytes(result, size) {
  const out = new Uint8Array(size);
  for (const e of result?.entries ?? []) {
    const n = e?.ga?.number;
    if (Number.isInteger(n) && n >= 0 && (n >> 3) < size) out[n >> 3] |= 1 << (n & 7);
  }
  return out;
}

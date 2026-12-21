
function parseHex(text) {
  if (text instanceof Uint8Array) return { bytes: text, bad: null };
  const s = String(text ?? '');
  const bytes = new Uint8Array(s.length >> 1);
  let bad = null;
  for (let i = 0; i < bytes.length; i++) {
    const pair = s.slice(i * 2, i * 2 + 2);
    if (/^[0-9a-fA-F]{2}$/.test(pair)) bytes[i] = parseInt(pair, 16);
    else (bad ??= new Set()).add(i);
  }
  return { bytes, bad };
}

export function hexBytes(text) {
  return parseHex(text).bytes;
}

export function diffWritten(current, block) {
  const { bytes: data, bad } = parseHex(block?.data);
  const known = !!block;
  const mask = block?.mask == null ? null : hexBytes(block.mask);
  const changed = new Map();
  for (let i = 0; i < current.length; i++) {
    if (!known || i >= data.length || bad?.has(i) || (mask && mask[i] !== 0xff)) changed.set(i, null);
    else if (current[i] !== data[i]) changed.set(i, data[i]);
  }
  return { changed };
}

export function entriesTouching(entries, changed) {
  const out = new Set();
  if (!changed.size) return out;
  for (const e of entries) {
    const from = e.bit >> 3;
    const to = (e.bit + Math.max(e.size, 1) - 1) >> 3;
    for (let b = from; b <= to; b++) if (changed.has(b)) { out.add(e.pid); break; }
  }
  return out;
}

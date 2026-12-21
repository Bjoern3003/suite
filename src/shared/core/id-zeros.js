const APP_PREFIX = /^(M-[0-9A-Fa-f]{4}_A-[^_]+_)(.*)$/s;
const HEX_HEAD = /^(?:M-[0-9A-Fa-f]{4}|P-[0-9A-Fa-f]{4}-\d+)$/;
const stripZeros = (t) => t.split('_').map((seg, i) => (i === 0 && HEX_HEAD.test(seg) ? seg : seg.replace(/(?<=-)0+(?=\d+(?:-|$))/g, ''))).join('_');
const HAS_PAD = /-0\d/;
export function unpadIds(id) {
  const s = String(id ?? '');
  const m = APP_PREFIX.exec(s);
  if (!HAS_PAD.test(m ? m[2] : s)) return s;
  return m ? m[1] + stripZeros(m[2]) : stripZeros(s);
}

const zeroIndexes = new WeakMap();
const AMBIGUOUS = Symbol('mehrdeutig');
export function resolveModelKey(dict, key) {
  if (!dict || key == null) return undefined;
  if (Object.hasOwn(dict, key)) return key;
  let idx = zeroIndexes.get(dict);
  if (!idx) {
    idx = new Map();
    for (const k of Object.keys(dict)) { const n = unpadIds(k); idx.set(n, idx.has(n) ? AMBIGUOUS : k); }
    zeroIndexes.set(dict, idx);
  }
  const hit = idx.get(unpadIds(key));
  return hit === AMBIGUOUS ? undefined : hit;
}

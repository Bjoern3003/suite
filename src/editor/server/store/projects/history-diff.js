
const ANCHOR = 32;
const BLOCK = 4096;
const MAX_RATIO = 0.25;
const MIN_LIMIT = 256;
const MAX_WORK = 48e6;
const MAX_MS = 400;
const cpuMs = () => { const c = process.cpuUsage(); return (c.user + c.system) / 1000; };
const MAX_HUNKS = 20000;
const P = 0x01000193;
let PK = 1;
for (let i = 0; i < ANCHOR; i++) PK = Math.imul(PK, P);

function commonLen(a, ai, b, bi, max) {
  let n = 0;
  let chunk = 512;
  while (n < max) {
    const c = Math.min(chunk, max - n);
    if (a.compare(b, bi + n, bi + n + c, ai + n, ai + n + c) === 0) { n += c; if (chunk < 65536) chunk *= 2; continue; }
    if (c > 256) { chunk = 256; continue; }
    let k = 0;
    while (a[ai + n + k] === b[bi + n + k]) k++;
    return n + k;
  }
  return n;
}
function commonBack(a, aEnd, b, bEnd, max) {
  let n = 0;
  let chunk = 512;
  while (n < max) {
    const c = Math.min(chunk, max - n);
    if (a.compare(b, bEnd - n - c, bEnd - n, aEnd - n - c, aEnd - n) === 0) { n += c; if (chunk < 65536) chunk *= 2; continue; }
    if (c > 256) { chunk = 256; continue; }
    let k = 0;
    while (a[aEnd - n - 1 - k] === b[bEnd - n - 1 - k]) k++;
    return n + k;
  }
  return n;
}
const sampled = (h) => (Math.imul(h, 0x9e3779b1) >>> 28) === 0;

function findAnchor(a, i, aEnd, b, j, bEnd, w) {
  let win = BLOCK;
  for (;;) {
    if (cpuMs() - w.t0 > MAX_MS) return null;
    const oHi = Math.min(aEnd, i + win);
    const nHi = Math.min(bEnd, j + win);
    if (oHi - i < ANCHOR || nHi - j < ANCHOR) return null;
    w.n += (oHi - i) + (nHi - j);
    if (w.n > MAX_WORK) return null;
    const table = new Map();
    let h = 0;
    for (let t = 0; t < ANCHOR; t++) h = (Math.imul(h, P) + a[i + t]) | 0;
    for (let p = i; ; p++) {
      if (sampled(h) && !table.has(h)) table.set(h, p);
      if (p + ANCHOR >= oHi) break;
      h = (Math.imul(h, P) + a[p + ANCHOR] - Math.imul(a[p], PK)) | 0;
    }
    if (table.size) {
      h = 0;
      for (let t = 0; t < ANCHOR; t++) h = (Math.imul(h, P) + b[j + t]) | 0;
      for (let q = j; ; q++) {
        if (sampled(h)) {
          const p = table.get(h);
          if (p !== undefined && a.compare(b, q, q + ANCHOR, p, p + ANCHOR) === 0) {
            let pp = p;
            let qq = q;
            while (pp > i && qq > j && a[pp - 1] === b[qq - 1]) { pp--; qq--; }
            return { p: pp, q: qq };
          }
        }
        if (q + ANCHOR >= nHi) break;
        h = (Math.imul(h, P) + b[q + ANCHOR] - Math.imul(b[q], PK)) | 0;
      }
    }
    if (oHi === aEnd && nHi === bEnd) return null;
    win *= 4;
  }
}

export function diffBytes(a, b, { maxRatio = MAX_RATIO } = {}) {
  const t0 = cpuMs();
  const n1 = a.length;
  const n2 = b.length;
  const pre = commonLen(a, 0, b, 0, Math.min(n1, n2));
  if (pre === n1 && pre === n2) return { list: [], data: Buffer.alloc(0) };
  const suf = commonBack(a, n1, b, n2, Math.min(n1, n2) - pre);
  const oEnd = n1 - suf;
  const nEnd = n2 - suf;
  const limit = Math.max(Math.max(n1, n2) * maxRatio, MIN_LIMIT);
  if (Math.abs(n1 - n2) > limit) return null;
  const hunks = [];
  let total = 0;
  const push = (i, p, j, q) => { if (p > i || q > j) { hunks.push([i, p, j, q]); total += (p - i) + (q - j); } };
  const w = { n: 0, t0 };
  let i = pre;
  let j = pre;
  for (;;) {
    if (i >= oEnd || j >= nEnd) { push(i, oEnd, j, nEnd); break; }
    const hit = findAnchor(a, i, oEnd, b, j, nEnd, w);
    if (!hit) { push(i, oEnd, j, nEnd); break; }
    push(i, hit.p, j, hit.q);
    const run = commonLen(a, hit.p, b, hit.q, Math.min(oEnd - hit.p, nEnd - hit.q));
    i = hit.p + run;
    j = hit.q + run;
    if (i === oEnd && j === nEnd) break;
    if (total > limit || hunks.length > MAX_HUNKS || cpuMs() - t0 > MAX_MS) return null;
  }
  if (total > limit || hunks.length > MAX_HUNKS) return null;
  const parts = [];
  const list = [];
  for (const [i0, p, j0, q] of hunks) {
    list.push([i0, p - i0, q - j0]);
    parts.push(a.subarray(i0, p), b.subarray(j0, q));
  }
  return { list, data: Buffer.concat(parts) };
}

export function applyHunks(base, list, data, forward) {
  const parts = [];
  let pos = 0;
  let off = 0;
  let shift = 0;
  for (const [a, dl, il] of list) {
    const at = forward ? a : a + shift;
    if (at < pos || at > base.length) throw new Error('Hunk liegt außerhalb des Stands');
    parts.push(base.subarray(pos, at));
    const del = data.subarray(off, off + dl);
    const ins = data.subarray(off + dl, off + dl + il);
    parts.push(forward ? ins : del);
    pos = at + (forward ? dl : il);
    off += dl + il;
    shift += il - dl;
  }
  if (pos > base.length) throw new Error('Hunk liegt außerhalb des Stands');
  parts.push(base.subarray(pos));
  return Buffer.concat(parts);
}

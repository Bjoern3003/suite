export const ELLIPSIS = '…';

const space = (c) => /\s/u.test(c);

export function fitMiddleRange(name, suffix, maxWidth, measure) {
  const text = String(name ?? '');
  const tail = String(suffix ?? '');
  if (measure(text + tail) <= maxWidth) return null;
  const chars = Array.from(text);
  const n = chars.length;
  const off = [0];
  for (const c of chars) off.push(off[off.length - 1] + c.length);
  const make = (a0, b0) => {
    let a = a0;
    let b = b0;
    while (a > 0 && space(chars[a - 1])) a--;
    while (b < n && space(chars[b])) b++;
    return { a, b };
  };
  const shown = ({ a, b }) => text.slice(0, off[a]) + ELLIPSIS + text.slice(off[b]) + tail;
  const fits = (r) => measure(shown(r)) <= maxWidth;
  const out = ({ a, b }) => ({ a: off[a], b: off[b] });
  let e = n;
  while (e > 0 && space(chars[e - 1])) e--;
  let last = e;
  while (last > 0 && !space(chars[last - 1])) last--;
  let front = last;
  while (front > 0 && space(chars[front - 1])) front--;
  if (last > 0 && front > 0) {
    const k = largest(front, (x) => fits(make(x, last)));
    if (k >= 1) return out(make(k, last));
  }
  const mid = (c) => make(Math.ceil(c / 2), n - Math.floor(c / 2));
  const c = largest(n - 1, (x) => fits(mid(x)));
  return out(c >= 1 ? mid(c) : { a: 0, b: n });
}

export function fitMiddle(name, suffix, maxWidth, measure) {
  const text = String(name ?? '');
  const tail = String(suffix ?? '');
  const r = fitMiddleRange(text, tail, maxWidth, measure);
  return r ? text.slice(0, r.a) + ELLIPSIS + text.slice(r.b) + tail : text + tail;
}

function largest(max, ok) {
  let lo = 0;
  let hi = max;
  while (lo < hi) {
    const m = Math.ceil((lo + hi) / 2);
    if (ok(m)) lo = m; else hi = m - 1;
  }
  return lo;
}

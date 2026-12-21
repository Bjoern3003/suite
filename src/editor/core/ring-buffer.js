
const sane = (n) => (Number.isInteger(n) && n >= 1 ? n : 1);

export function createRing(capacity) {
  let cap = sane(capacity);
  let buf = [];
  let start = 0;
  let dropped = 0;

  const slot = (i) => (start + i) % cap;

  const ring = {
    get capacity() { return cap; },
    get length() { return buf.length; },
    get dropped() { return dropped; },
    push(x) {
      if (buf.length < cap) { buf.push(x); return undefined; }
      const old = buf[start];
      buf[start] = x;
      start = (start + 1) % cap;
      dropped++;
      return old;
    },
    at(i) { return i >= 0 && i < buf.length ? buf[slot(i)] : undefined; },
    clear() { buf = []; start = 0; dropped = 0; },
    resize(n) {
      const next = sane(n);
      if (next === cap) return;
      const all = ring.toArray();
      const keep = all.length > next ? all.slice(all.length - next) : all;
      dropped += all.length - keep.length;
      buf = keep;
      start = 0;
      cap = next;
    },
    toArray() { return start === 0 ? buf.slice() : [...buf.slice(start), ...buf.slice(0, start)]; },
    forEach(fn) { for (let i = 0; i < buf.length; i++) fn(buf[slot(i)], i); },
    count(pred) { let n = 0; for (let i = 0; i < buf.length; i++) if (pred(buf[slot(i)])) n++; return n; },
    find(pred) { for (let i = 0; i < buf.length; i++) { const x = buf[slot(i)]; if (pred(x)) return x; } return undefined; },
    indexWhere(pred) {
      let lo = 0;
      let hi = buf.length;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (pred(buf[slot(mid)])) hi = mid; else lo = mid + 1;
      }
      return lo;
    },
    [Symbol.iterator]() {
      let i = 0;
      return { next: () => (i < buf.length ? { value: buf[slot(i++)], done: false } : { value: undefined, done: true }) };
    },
  };
  return ring;
}

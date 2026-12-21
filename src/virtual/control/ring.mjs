export const RING_SIZE = 10000;
const DEFAULT_LIMIT = 1000;

function createRing(size) {
  const items = [];
  let start = 0;
  let total = 0;
  let discarded = 0;
  let lastDiscardedSeq = 0;
  const at = (i) => items[(start + i) % items.length];
  return {
    push(entry) {
      total++;
      if (items.length < size) items.push(entry);
      else { lastDiscardedSeq = items[start].seq; discarded++; items[start] = entry; start = (start + 1) % size; }
    },
    get count() { return items.length; },
    get total() { return total; },
    get discarded() { return discarded; },
    get lastDiscardedSeq() { return lastDiscardedSeq; },
    firstAfter(since) {
      let lo = 0;
      let hi = items.length;
      while (lo < hi) { const mid = (lo + hi) >> 1; if (at(mid).seq > since) hi = mid; else lo = mid + 1; }
      return lo;
    },
    at,
  };
}

export function createRings({ size = RING_SIZE } = {}) {
  const rings = new Map();
  let seq = 0;
  const pick = (lines) => (lines ? lines.map((l) => rings.get(l)).filter(Boolean) : [...rings.values()]);
  return {
    get size() { return size; },
    get last() { return seq; },
    push(line, entry) {
      entry.seq = ++seq;
      let ring = rings.get(line);
      if (!ring) rings.set(line, (ring = createRing(size)));
      ring.push(entry);
      return entry;
    },
    stats(lines = null) {
      const list = pick(lines);
      return { total: list.reduce((n, r) => n + r.total, 0), discarded: list.reduce((n, r) => n + r.discarded, 0), size };
    },
    read({ lines = null, since = 0, limit = DEFAULT_LIMIT, group = false } = {}) {
      const cap = Math.max(1, Math.min(size, limit));
      const list = pick(lines);
      let picked = [];
      let more = false;
      for (const ring of list) {
        let n = 0;
        for (let i = ring.firstAfter(since); i < ring.count; i++) {
          const e = ring.at(i);
          if (group && e.dstType !== 'group') continue;
          if (n === cap) { more = true; break; }
          picked.push(e);
          n++;
        }
      }
      if (list.length > 1) picked.sort((a, b) => a.seq - b.seq);
      if (picked.length > cap) { picked = picked.slice(0, cap); more = true; }
      const stats = this.stats(lines);
      return {
        items: picked, next: picked.length ? picked.at(-1).seq : since, last: seq, more,
        gap: list.some((r) => r.lastDiscardedSeq > since), ...stats,
      };
    },
    clear() { rings.clear(); },
  };
}

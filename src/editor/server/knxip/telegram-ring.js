
const MIN_ALLOC = 64;
const sane = (n) => (Number.isInteger(n) && n >= 1 ? n : 1);

export function createTelegramRing({ capacity, slotBytes = 32 } = {}) {
  let cap = sane(capacity);
  const slot = sane(slotBytes);
  let alloc = 0;
  let times = new Float64Array(0);
  let tags = new Uint8Array(0);
  let lens = new Uint16Array(0);
  let data = new Uint8Array(0);
  let long = new Map();
  let start = 0;
  let length = 0;
  let nextId = 1;
  let received = 0;
  let dropped = 0;

  function allocate(n) {
    const t = new Float64Array(n);
    const g = new Uint8Array(n);
    const l = new Uint16Array(n);
    const d = new Uint8Array(n * slot);
    t.set(times.subarray(0, Math.min(alloc, n)));
    g.set(tags.subarray(0, Math.min(alloc, n)));
    l.set(lens.subarray(0, Math.min(alloc, n)));
    d.set(data.subarray(0, Math.min(alloc, n) * slot));
    times = t; tags = g; lens = l; data = d;
    alloc = n;
  }
  const place = (i) => (start + i) % alloc;
  function write(p, time, tag, bytes) {
    times[p] = time;
    tags[p] = tag;
    lens[p] = bytes.length;
    long.delete(p);
    if (bytes.length <= slot) data.set(bytes, p * slot); else long.set(p, Uint8Array.from(bytes));
  }
  function read(p) {
    return lens[p] <= slot ? data.slice(p * slot, p * slot + lens[p]) : long.get(p).slice();
  }
  function relayout(n, keep) {
    const items = [];
    for (let i = length - keep; i < length; i++) { const p = place(i); items.push({ time: times[p], tag: tags[p], bytes: read(p) }); }
    dropped += length - keep;
    times = new Float64Array(0); tags = new Uint8Array(0); lens = new Uint16Array(0); data = new Uint8Array(0); long = new Map(); alloc = 0; start = 0; length = 0;
    allocate(n);
    for (const it of items) write(length++, it.time, it.tag, it.bytes);
  }

  return {
    get capacity() { return cap; },
    get length() { return length; },
    get lastId() { return nextId - 1; },
    get received() { return received; },
    get dropped() { return dropped; },
    push(time, tag, bytes) {
      let p;
      if (length < cap) {
        if (length === alloc) allocate(Math.min(cap, Math.max(MIN_ALLOC, alloc * 2)));
        p = length++;
      } else {
        p = start;
        start = (start + 1) % alloc;
        dropped++;
      }
      write(p, time, tag, bytes);
      received++;
      return nextId++;
    },
    since(id, limit = Infinity) {
      const first = nextId - length;
      const from = Math.max(0, (Number.isFinite(id) ? Math.floor(id) : 0) + 1 - first);
      const out = [];
      for (let i = from; i < length && out.length < limit; i++) {
        const p = place(i);
        out.push({ id: first + i, time: times[p], tag: tags[p], bytes: read(p) });
      }
      return out;
    },
    clear() {
      times = new Float64Array(0); tags = new Uint8Array(0); lens = new Uint16Array(0); data = new Uint8Array(0); long = new Map();
      alloc = 0; start = 0; length = 0; received = 0; dropped = 0;
    },
    resize(n) {
      const next = sane(n);
      if (next === cap) return;
      cap = next;
      const keep = Math.min(length, cap);
      if (!alloc) return;
      relayout(Math.min(cap, Math.max(MIN_ALLOC, keep)), keep);
    },
  };
}

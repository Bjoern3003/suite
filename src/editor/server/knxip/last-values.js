const WATCH_TTL_MS = 30000;
const READ_TTL_MS = 5000;
const isSecure = (t) => t?.apci === 0x3f1;
export function createLastValues({ now = () => Date.now() } = {}) {
  let selected = null;
  let counter = 0;
  const epoch = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
  const reads = new Map();
  function pruneReads(ga) {
    const w = reads.get(ga);
    if (!w) return null;
    for (const [id, until] of w) if (now() > until) w.delete(id);
    if (!w.size) { reads.delete(ga); return null; }
    return w;
  }
  const watched = new Map();
  const byProject = new Map();
  function put(target, t, dir) {
    let p = byProject.get(target);
    if (!p) byProject.set(target, p = { rev: 0, floor: 0, values: new Map() });
    p.values.set(t.dst, { data: [...t.data], small: !!t.small, service: t.service, src: t.src, time: new Date().toISOString(), dir: dir === 'out' ? 'out' : 'in', rev: ++counter });
    p.rev = counter;
  }

  return {
    select(id) { selected = typeof id === 'string' && id ? id : null; return selected; },
    selected: () => selected,
    record(t, dir, open = null, bound = []) {
      if (!t?.group || !Number.isInteger(t.dst)) return;
      const sec = !!open && isSecure(t);
      if (!sec && t.service !== 'write' && t.service !== 'response') return;
      const base = new Set(selected ? [selected] : []);
      for (const id of bound) if (typeof id === 'string' && id) base.add(id);
      for (const [id, until] of watched) { if (now() > until) watched.delete(id); else base.add(id); }
      const waiting = pruneReads(t.dst);
      if (!sec) {
        const toWaiting = !!waiting && t.service === 'response' && dir !== 'out';
        if (toWaiting) reads.delete(t.dst);
        for (const target of toWaiting ? waiting.keys() : base) put(target, t, dir);
        return;
      }
      let answered = false;
      for (const target of new Set([...base, ...(waiting?.keys() ?? [])])) {
        let plain = null;
        try { plain = open(target, t); } catch { }
        if (!plain || (plain.service !== 'write' && plain.service !== 'response')) continue;
        const toWaiting = !!waiting && plain.service === 'response' && dir !== 'out';
        if (toWaiting ? !waiting.has(target) : !base.has(target)) continue;
        put(target, plain, dir);
        if (toWaiting) answered = true;
      }
      if (answered) reads.delete(t.dst);
    },
    setFor(id, t) {
      if (typeof id !== 'string' || !id || !t || !Number.isInteger(t.dst) || !Array.isArray(t.data)) return false;
      put(id, { ...t, service: 'write' }, 'out');
      return true;
    },
    receive(id, t, dir = 'in', open = null) {
      if (typeof id !== 'string' || !id) return;
      let plain = t;
      if (open && isSecure(t)) { try { plain = open(id, t); } catch { plain = null; } }
      if (plain && (plain.service === 'write' || plain.service === 'response')) put(id, plain, dir);
    },
    watch(id) { if (typeof id === 'string' && id) watched.set(id, now() + WATCH_TTL_MS); },
    get(id, since = null, clientEpoch = null) {
      const p = byProject.get(id);
      const rev = p?.rev ?? 0;
      const n = since === null || since === undefined || since === '' ? NaN : Number(since);
      const head = { rev, epoch, selected };
      if (Number.isInteger(n) && n === rev && clientEpoch === epoch) return head;
      if (!Number.isInteger(n) || n < 0 || n > rev || n < (p?.floor ?? 0) || clientEpoch !== epoch) return { ...head, full: true, values: Object.fromEntries(p?.values ?? []) };
      return { ...head, values: Object.fromEntries([...(p?.values ?? [])].filter(([, e]) => e.rev > n)) };
    },
    expectRead(id, ga) {
      if (typeof id !== 'string' || !id || !Number.isInteger(ga)) return;
      const w = pruneReads(ga) ?? new Map();
      w.set(id, now() + READ_TTL_MS);
      reads.set(ga, w);
    },
    cancelRead(id, ga) { const w = reads.get(ga); if (w?.delete(id) && !w.size) reads.delete(ga); },
    clear(id) {
      const p = byProject.get(id);
      if (!p?.values.size) return false;
      p.values = new Map();
      p.rev = p.floor = ++counter;
      return true;
    },
    drop(id) {
      for (const [ga, w] of reads) { w.delete(id); if (!w.size) reads.delete(ga); }
      byProject.delete(id);
      watched.delete(id);
      if (selected === id) selected = null;
    },
  };
}

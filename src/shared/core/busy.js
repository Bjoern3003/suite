export function createBusy({ enabled = () => true } = {}) {
  const open = new Set();
  const subs = new Set();
  let offline = false;
  const labelOf = () => { let l; for (const e of open) if (e.label) l = e.label; return l; };
  const kinds = () => { let read = 0; let write = 0; for (const e of open) if (e.kind === 'read') read++; else write++; return { read, write, offline }; };
  const fire = () => { for (const f of subs) { try { f(open.size, labelOf(), kinds()); } catch { } } };
  return {
    get count() { return open.size; },
    get label() { return labelOf(); },
    get kinds() { return kinds(); },
    subscribe(fn) { subs.add(fn); return () => subs.delete(fn); },
    begin(label, kind = 'write') {
      if (!enabled()) return () => {};
      const e = { label, kind };
      open.add(e);
      fire();
      return () => { if (open.delete(e)) fire(); };
    },
    reached(ok) { if (offline === !ok) return; offline = !ok; fire(); },
  };
}

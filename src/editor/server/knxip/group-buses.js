export function createToolsBusPool({ toolBus, create, diagGroup = () => null, defaultGroup, idleMs = 30000, now = () => Date.now() }) {
  const extra = new Map();
  function sweep() {
    for (const [g, e] of [...extra]) {
      if (e.bus.jobs() === 0 && now() - e.used > idleMs) { extra.delete(g); try { e.bus.close('idle'); } catch { } }
    }
  }
  function pick(key = null, forIa = null) {
    sweep();
    const k = key ?? toolBus.key(undefined, { forIa });
    const wanted = k?.startsWith('routing:') ? (forIa?.group ?? diagGroup() ?? defaultGroup) : null;
    if (!wanted || toolBus.jobs() === 0 || toolBus.routingGroup() === wanted) return toolBus;
    let e = extra.get(wanted);
    if (!e) { e = { bus: create(wanted), used: now() }; extra.set(wanted, e); }
    e.used = now();
    return e.bus;
  }
  return {
    pick,
    all: () => [...extra.values()].map((e) => e.bus),
    sweep,
    closeAll() {
      const alle = [...extra.values()].map((e) => e.bus);
      extra.clear();
      for (const b of alle) { try { b.close(); } catch { } }
      return Promise.all(alle.map((b) => Promise.resolve(b.settled?.()).catch(() => {})));
    },
  };
}

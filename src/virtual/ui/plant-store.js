
export const PENDING_POLL = 1500;

export function createPlantStore(api) {
  const state = { name: '', area: null, persistent: false, coupling: null, enabled: null, lines: [], interfaces: [], warnings: [], externPorts: [], recovery: null, products: null, entries: new Map(), connection: 'connecting', loaded: false, error: null, boot: null };
  const listeners = new Set();
  const emit = (ev) => { for (const fn of [...listeners]) fn(ev); };
  let events = null;
  let hellos = 0;
  let productsSeq = 0;
  let loadSeq = 0;
  let stopped = false;
  let pendingTimer = null;

  function load() {
    const mine = ++loadSeq;
    const productsAt = productsSeq;
    return (async () => {
      const [snap, fetched] = await Promise.all([api.snapshot(), state.products ? Promise.resolve(state.products) : api.products().catch(() => null)]);
      if (stopped || mine !== loadSeq) return;
      const products = productsAt === productsSeq ? fetched : state.products;
      Object.assign(state, { name: snap.name, area: snap.area, persistent: snap.persistent, coupling: snap.coupling ?? null, enabled: typeof snap.enabled === 'boolean' ? snap.enabled : null, lines: snap.lines, interfaces: snap.interfaces, warnings: snap.warnings ?? [], externPorts: snap.externPorts ?? [], recovery: snap.recovery ?? null, products, loaded: true, error: null });
      state.entries = new Map([...snap.couplers, ...snap.devices].map((d) => [d.key, d]));
      emit({ kind: 'load' });
    })().catch((e) => { if (!stopped && mine === loadSeq) { state.error = e; emit({ kind: 'load' }); } });
  }

  let productsLatest = Promise.resolve();
  function refreshProducts() {
    const mine = ++productsSeq;
    const run = (async () => {
      try {
        const products = await api.products();
        if (stopped) return;
        if (mine !== productsSeq) { await productsLatest; return; }
        state.products = products;
        emit({ kind: 'products' });
        clearTimeout(pendingTimer); pendingTimer = null;
        if ((products?.products ?? []).some((p) => p.reconstruct?.pending)) pendingTimer = setTimeout(() => { pendingTimer = null; if (!stopped) refreshProducts(); }, PENDING_POLL);
      } catch { }
    })();
    productsLatest = run;
    return run;
  }

  let externSeq = 0;
  async function refreshExternPorts() {
    const mine = ++externSeq;
    try {
      const r = await api.externPorts();
      if (stopped || mine !== externSeq) return;
      state.externPorts = r.externPorts ?? [];
      emit({ kind: 'externPort' });
    } catch { }
  }

  function setConnection(connection) {
    if (state.connection === connection) return;
    state.connection = connection;
    emit({ kind: 'connection' });
  }

  function onBatch({ events: list }) {
    for (const ev of list) {
      if (ev.type === 'hello') {
        if (ev.boot) { if (state.boot && state.boot !== ev.boot) emit({ kind: 'restarted' }); state.boot = ev.boot; }
        emit({ kind: 'hello', event: { boot: ev.boot, rev: ev.rev, dev: ev.dev } });
        if (++hellos > 1 || !state.loaded) load();
        continue;
      }
      if (ev.type === 'reload') { emit({ kind: 'reload' }); continue; }
      if (ev.type === 'device' && ev.device) {
        state.entries.set(ev.key, ev.device);
        emit({ kind: 'device', key: ev.key });
      } else if (ev.type === 'tables' && ev.key) {
        emit({ kind: 'tables', key: ev.key });
      } else if (ev.type === 'tunnel' && ev.tunnel) {
        const i = state.interfaces.findIndex((x) => x.id === ev.interface);
        if (i >= 0) state.interfaces[i] = ev.tunnel; else state.interfaces.push(ev.tunnel);
        emit({ kind: 'tunnel' });
      } else if (ev.type === 'coupling' && ev.coupling) {
        state.coupling = ev.coupling;
        emit({ kind: 'coupling' });
      } else if (ev.type === 'enabled' && typeof ev.enabled === 'boolean') {
        state.enabled = ev.enabled;
        emit({ kind: 'enabled' });
      } else if (ev.type === 'externPort') {
        refreshExternPorts();
      } else if (ev.type === 'settings' && ev.settings) {
        emit({ kind: 'settings', settings: ev.settings });
      } else if (ev.type === 'plant' && ev.action === 'products') {
        refreshProducts();
      } else if (ev.type === 'plant') {
        if (ev.action === 'removed') state.entries.delete(ev.key);
        else if (ev.action === 'rekeyed') { state.entries.delete(ev.from); if (ev.device) state.entries.set(ev.key, ev.device); emit({ kind: 'rekeyed', from: ev.from, key: ev.key }); } else if (ev.device) state.entries.set(ev.key, ev.device);
        emit({ kind: 'plant', key: ev.key, action: ev.action });
        load();
      }
    }
  }

  return {
    state,
    entry: (key) => state.entries.get(key) ?? null,
    entries: () => [...state.entries.values()],
    on(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    async start() {
      await load();
      if (stopped) return;
      events = api.openEvents({ telegrams: false }, { onBatch, onState: setConnection });
    },
    rekey(from, device) {
      if (!device?.key) return;
      state.entries.delete(from);
      state.entries.set(device.key, device);
      emit({ kind: 'rekeyed', from, key: device.key });
    },
    apply(device) {
      if (!device?.key) return;
      state.entries.set(device.key, device);
      emit({ kind: 'device', key: device.key });
    },
    applyExternPort(ep, bus = ep?.bus) {
      const list = state.externPorts.filter((x) => x.bus !== bus);
      state.externPorts = ep ? [...list, ep] : list;
      emit({ kind: 'externPort', bus });
    },
    refreshProducts,
    stop() { stopped = true; clearTimeout(pendingTimer); events?.close(); listeners.clear(); },
    reload: () => load(),
  };
}

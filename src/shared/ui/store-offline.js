import { createServerOffline } from './server-offline.js';

export const OFFLINE_AFTER_MS = 2000;

export function probeVia(call) {
  return async () => {
    try { await call(); return true; } catch (e) { return !(e?.code === 'network' || e?.status === 0 || [502, 503, 504].includes(e?.status)); }
  };
}

export function wireStoreOffline({ store, probe, reload, busy = () => false, afterMs = OFFLINE_AFTER_MS, win = globalThis, offline = createServerOffline({ probe, reload }), setTimer = (fn, ms) => setTimeout(fn, ms), clearTimer = (id) => clearTimeout(id) }) {
  let timer = null;
  const arm = () => { timer = setTimer(() => { timer = null; if (store.state.connection !== 'retry') return; if (busy()) arm(); else offline.show(); }, afterMs); };
  const clear = () => { if (timer !== null) { clearTimer(timer); timer = null; } };
  const off = store.on((ev) => {
    if (ev.kind !== 'connection') return;
    if (store.state.connection === 'retry') { if (timer === null) arm(); } else clear();
  });
  const ac = new AbortController();
  win.addEventListener?.('beforeunload', () => offline.quiet(3000), { signal: ac.signal });
  win.addEventListener?.('pagehide', () => offline.quiet(Infinity), { signal: ac.signal });
  win.addEventListener?.('pageshow', () => offline.quiet(0), { signal: ac.signal });
  return { offline, destroy() { clear(); off(); ac.abort(); offline.destroy(); } };
}

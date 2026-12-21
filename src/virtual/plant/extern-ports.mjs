import { N_ } from '../bridge/editor-core.mjs';
import { createExternal } from '../bus/external.mjs';
import { segmentName } from '../bus/topology.mjs';
import { startExternServer } from '../knxip/extern-server.mjs';

export function createExternPorts({ busOf, onChange = () => {}, note = () => {}, listen = startExternServer, host = '127.0.0.1', now = Date.now, log = () => {}, enabled = true } = {}) {
  const states = new Map();
  let seq = 0;
  let closed = false;
  let current = [];
  let tail = Promise.resolve();
  const queued = (fn) => { const run = tail.then(fn); tail = run.then(() => {}, () => {}); return run; };

  function release(state, ext) {
    if (!state.conns.delete(ext.id)) return;
    state.offs.get(ext.id)?.();
    state.offs.delete(ext.id);
    ext.close();
    try { busOf(state.bus)?.detachExternal(ext); } catch { }
    onChange(state.bus);
  }

  function accept(state, conn, remote) {
    if (closed || !enabled || state.server === null && !state.opening) return null;
    const ext = createExternal({ id: ++seq, remote, conn, now, onDrop: (x) => note('warn', N_('Externer Zugang {bus}: Gegenstelle {remote} liest nicht schnell genug – Telegramme an diese Verbindung werden verworfen'), { bus: state.bus, remote: x.remote ?? String(x.id) }) });
    const link = busOf(state.bus);
    if (!link) return null;
    link.attachExternal(ext);
    state.conns.set(ext.id, ext);
    state.offs.set(ext.id, ext.onChange(() => { if (ext.online) onChange(state.bus); }));
    ext.start();
    onChange(state.bus);
    return ext;
  }

  async function shutdown(state) {
    for (const ext of [...state.conns.values()]) release(state, ext);
    const server = state.server;
    state.server = null;
    state.listening = false;
    state.error = null;
    await server?.close();
  }

  async function open(state) {
    state.opening = true;
    try {
      state.server = await listen({ host, port: state.entry.port, open: ({ conn, remote }) => accept(state, conn, remote), closed: (ext) => release(state, ext), log });
      state.listening = true;
      state.error = null;
    } catch (e) {
      if (!e || typeof e !== 'object' || !('code' in e)) throw e;
      state.server = null;
      state.listening = false;
      state.error = e.code === 'EADDRINUSE' ? 'busy' : String(e.code);
      if (state.error === 'busy') note('warn', N_('Externer Zugang {bus}: Port {port} ist belegt – der Zugang bleibt zu'), { bus: state.bus, port: state.entry.port });
      else note('warn', N_('Externer Zugang {bus}: Port {port} lässt sich nicht öffnen ({reason})'), { bus: state.bus, port: state.entry.port, reason: state.error });
    } finally { state.opening = false; }
  }

  async function apply() {
    if (closed) return;
    const want = new Map((enabled ? current : []).map((x) => [segmentName(x.line, x.segment), x]));
    for (const [bus, state] of [...states]) {
      const x = want.get(bus);
      if (!x || !x.active || x.port !== state.entry.port) { await shutdown(state); states.delete(bus); onChange(bus); }
    }
    for (const [bus, x] of want) {
      let state = states.get(bus);
      if (state) { state.entry = x; if (state.listening) continue; }
      if (!x.active) continue;
      if (!state) { state = { bus, entry: x, server: null, listening: false, error: null, opening: false, conns: new Map(), offs: new Map() }; states.set(bus, state); }
      await open(state);
      onChange(bus);
    }
  }

  return {
    sync(entries = []) { current = entries; return queued(apply); },
    setEnabled(on) { enabled = on === true; return queued(apply); },
    list(entries = []) {
      return entries.map((x) => {
        const bus = segmentName(x.line, x.segment);
        const state = states.get(bus);
        const connections = state ? [...state.conns.values()].map((ext) => { const s = ext.snapshot(); return { id: s.id, name: s.name, remote: s.remote, since: s.since, counters: { rx: s.rx, tx: s.tx, invalid: s.invalid, ignored: s.ignored, dropped: s.dropped } }; }) : [];
        return { bus, line: x.line, segment: x.segment, port: x.port, active: x.active, listening: !!state?.listening, error: state?.error ?? null, connections };
      });
    },
    close() {
      closed = true;
      return queued(async () => {
        for (const state of [...states.values()]) await shutdown(state);
        states.clear();
      });
    },
  };
}

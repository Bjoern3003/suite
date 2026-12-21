import { MSG, encode, encodeBusVoltage, decodeHello } from './extern-protocol.mjs';
import { rawFrame, tp1ToCemi } from './tp1-frame.mjs';

export function createExternal({ id, remote = null, conn, now = Date.now, onDrop = () => {} } = {}) {
  let open = true;
  let name = null;
  let toLine = null;
  const since = now();
  const listeners = new Set();
  const counts = { rx: 0, tx: 0, invalid: 0, ignored: 0, dropped: 0 };

  const send = (bytes, opts) => { try { return conn?.send(bytes, opts) === false ? 'dropped' : 'ok'; } catch { return 'dead'; } };
  const changed = () => { const s = ext.snapshot(); for (const fn of [...listeners]) { try { fn(s); } catch { } } };

  const ext = {
    id, remote, since, counts,
    get name() { return name; },
    get online() { return open; },
    get attached() { return open; },
    attach(fn) { toLine = typeof fn === 'function' ? fn : null; },
    start() { send(encodeBusVoltage(true)); },
    end() {
      if (!open) return;
      open = false;
      changed();
    },
    close() {
      if (!open) return;
      open = false;
      try { conn?.close(); } catch { }
      changed();
    },
    deliver(cemi) {
      if (!open) return false;
      const r = send(encode(MSG.TELEGRAM, rawFrame(cemi)), { droppable: true });
      if (r === 'dropped') {
        if (counts.dropped++ === 0) { try { onDrop(ext); } catch { } }
        return false;
      }
      if (r !== 'ok') return false;
      counts.rx++;
      return true;
    },
    receive(type, payload) {
      if (type === MSG.HELLO) {
        const n = name === null ? decodeHello(payload) : null;
        if (n === null) { counts.ignored++; return; }
        name = n;
        changed();
        return;
      }
      if (type !== MSG.TELEGRAM) { counts.ignored++; return; }
      const cemi = tp1ToCemi(payload);
      if (!cemi) { counts.invalid++; return; }
      if (!open) { counts.ignored++; return; }
      counts.tx++;
      toLine?.(cemi);
    },
    snapshot: () => ({ id, remote, since, name, online: open, ...counts }),
    onChange(fn) { listeners.add(fn); return () => listeners.delete(fn); },
  };
  return ext;
}

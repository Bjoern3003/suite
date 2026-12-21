import { signalPlan, CONSOLE_BAUD } from './usb-session.mjs';
import { checkKeys } from './console-text.mjs';

const FATAL = new Set(['NetworkError']);
const MAX_RELINKS = 25;
const RELINK_TRIES = 10;
const BACKOFF_MIN_MS = 25;
const BACKOFF_MAX_MS = 500;
export const endBackoffMs = (ends) => (ends <= 1 ? 0 : Math.min(BACKOFF_MIN_MS * 2 ** (ends - 2), BACKOFF_MAX_MS));

export async function openConsoleWeb({ port, ident, onData = () => {}, onEnd = () => {}, pause = (ms) => new Promise((r) => setTimeout(r, ms)) } = {}) {
  await port.open({ baudRate: CONSOLE_BAUD });
  for (const s of signalPlan(ident)) {
    if (typeof port.setSignals !== 'function') break;
    try { await port.setSignals(s); } catch { }
  }
  let gone = null;
  const onDisconnect = () => { gone = 'device disconnected'; };
  port.addEventListener?.('disconnect', onDisconnect);
  let reader = port.readable.getReader();
  const writer = port.writable.getWriter();
  let closed = false;
  const release = async () => {
    port.removeEventListener?.('disconnect', onDisconnect);
    try { reader.releaseLock(); } catch { }
    try { writer.releaseLock(); } catch { }
    try { await port.close(); } catch { }
  };
  (async () => {
    let relinks = 0;
    let ends = 0;
    let reason = 'closed';
    try {
      for (;;) {
        let failure = null;
        try {
          const { value, done } = await reader.read();
          if (!done) {
            if (value?.length) { relinks = 0; ends = 0; onData(value); }
            continue;
          }
        } catch (e) { failure = e; }
        if (closed) break;
        if (failure && FATAL.has(failure?.name)) throw failure;
        if (gone) throw new Error(gone);
        if (failure && (relinks += 1) > MAX_RELINKS) throw failure;
        try { reader.releaseLock(); } catch { }
        if (!failure) {
          const wait = endBackoffMs((ends += 1));
          if (wait) await pause(wait);
          if (closed) break;
          if (gone) throw new Error(gone);
        }
        let next = null;
        for (let i = 0; i < RELINK_TRIES && !next && !gone && !closed; i += 1) {
          if (port.readable) next = port.readable.getReader(); else await pause(25);
        }
        if (closed) break;
        if (!next) throw failure ?? new Error(gone ?? 'read stream ended');
        reader = next;
      }
    } catch (e) { reason = String(e?.message ?? e).slice(0, 120) || 'lost'; }
    if (closed) return;
    closed = true;
    await release();
    onEnd(reason);
  })();
  const encoder = new TextEncoder();
  return {
    write(data) {
      const r = checkKeys(data);
      if (!r.ok) return Promise.reject(Object.assign(new Error('bad-keys'), { code: 'badText' }));
      return writer.write(encoder.encode(r.data));
    },
    async close() {
      closed = true;
      port.removeEventListener?.('disconnect', onDisconnect);
      try { await reader.cancel(); } catch { }
      try { reader.releaseLock(); } catch { }
      try { writer.releaseLock(); } catch { }
      try { await port.close(); } catch { }
    },
  };
}

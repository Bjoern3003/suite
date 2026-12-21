import { openConsoleWeb } from '../../usb/console-web.mjs';
import { checkKeys } from '../../usb/console-text.mjs';
import { busyText } from '../devices-found.js';

const isBusyOpen = (e) => e?.name === 'NetworkError' || e?.name === 'InvalidStateError';
const busyError = (text, cause) => Object.assign(new Error(text), { code: 'portBusy', cause });

export function createConsoleSession({ kind = 'server', store, path = null, port = null, ident = null, usbId = null, pairedPaths = [], pairedWeb = false, openWeb = openConsoleWeb } = {}) {
  let state = 'idle';
  let id = null;
  let link = null;
  let off = null;
  let alive = true;
  let resetRisk = false;
  const listeners = new Set();
  const emit = (ev) => { for (const fn of [...listeners]) fn(ev); };
  const setState = (next, extra = {}) => { state = next; emit({ kind: 'state', state: next, ...extra }); };
  const released = () => { unhold(); if (kind === 'web' && usbId) store?.releasedUsb?.(usbId); };
  let held = false;
  const hold = () => { if (!held) { held = true; store?.setWorking?.(true); } };
  const unhold = () => { if (held) { held = false; store?.setWorking?.(false); } };
  const badText = () => Object.assign(new Error('bad-text'), { code: 'badText' });

  function onStore(ev) {
    if (ev.kind === 'loaded') {
      if (id && state !== 'closed' && !store.state.consoles.has(id)) { off?.(); off = null; id = null; setState('closed', { reason: 'server' }); }
      return;
    }
    if (ev.kind !== 'console' || !id || ev.event.id !== id) return;
    const e = ev.event;
    if (e.type === 'data') { emit({ kind: 'data', text: e.text, ...(e.dropped ? { dropped: e.dropped } : {}) }); return; }
    if (e.state === 'closed') { off?.(); off = null; id = null; setState('closed', { reason: e.reason }); } else setState(e.state === 'busy' ? 'busy' : e.state, { reason: e.reason, reconnected: Boolean(e.reconnected) });
  }

  async function connect() {
    if (!alive || state === 'open' || state === 'connecting') return false;
    setState('connecting');
    try {
      if (kind === 'web') {
        const decoder = new TextDecoder();
        link = await openWeb({
          port, ident,
          onData: (bytes) => emit({ kind: 'data', text: decoder.decode(bytes, { stream: true }) }),
          onEnd: (reason) => { link = null; released(); if (alive && state !== 'closed') setState('closed', { reason: 'lost', detail: reason }); },
        });
        hold();
      } else {
        const r = await store.consoleOpen(path);
        id = r.id;
        resetRisk = r.resetRisk === true;
        off = store.on(onStore);
      }
    } catch (err) {
      link = null; id = null;
      let error = err;
      if (kind === 'web' && isBusyOpen(err)) error = busyError(busyText({ paths: pairedPaths }), err);
      else if (kind !== 'web' && err?.code === 'portBusy' && pairedWeb) error = busyError(busyText({ web: true }), err);
      setState('error', { error });
      return false;
    }
    if (!alive) { await disconnect(); return false; }
    setState('open');
    return true;
  }

  async function disconnect() {
    const l = link; const i = id;
    link = null; id = null;
    off?.(); off = null;
    try { await l?.close(); } catch { }
    if (l) released();
    if (i) { try { await store.consoleClose(i); } catch { } }
    if (state !== 'closed' && state !== 'idle') setState('closed', { reason: 'client' });
  }

  async function closeForFlash() {
    if (state === 'closed' || state === 'idle') return;
    const l = link; const i = id;
    link = null; id = null;
    off?.(); off = null;
    try { await l?.close(); } catch { }
    unhold();
    if (i) { try { await store.consoleClose(i, 'flash'); } catch { } }
    setState('closed', { reason: 'flash' });
  }

  async function keys(data) {
    const r = checkKeys(data);
    if (!r.ok) throw badText();
    if (state !== 'open') throw Object.assign(new Error('not-connected'), { code: 'notConnected' });
    if (kind === 'web') await link.write(r.data);
    else await store.consoleKeys(id, r.data);
  }

  return {
    kind,
    get state() { return state; },
    get resetRisk() { return resetRisk; },
    connect, disconnect, closeForFlash, keys,
    on(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    async destroy() { if (!alive) return; alive = false; await disconnect(); listeners.clear(); },
  };
}

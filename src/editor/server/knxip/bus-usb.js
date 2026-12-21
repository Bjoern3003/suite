import { iaText } from '../../../shared/core/knxip.js';
import { BusError } from './bus-util.js';

const busError = (e) => (e instanceof BusError ? e : new BusError(e?.code ?? 'connect', e?.detail ?? String(e?.message ?? e)));
const OWN_LINES = new Set(['opened', 'closed']);

export function createUsbLink({ openUsb, makerName = null, logConn, logFrame, onFrame, drop, attach, detach, trackClosing }) {
  const infos = new Map();

  async function open(tg, busmon) {
    if (tg.missing) throw new BusError('usbGone');
    if (!openUsb) throw new BusError('none');
    const { signal } = tg;
    const c = { ...tg, ready: false, channel: null, ia: null, session: null, listeners: new Set(), errListeners: new Set() };
    const take = (session) => { const name = makerName?.(session.manufacturer); const info = name ? { ...session, makerName: name } : session; infos.set(tg.key, info); Object.assign(c, { ia: info.ia, deviceIa: info.ia, apdu: info.maxApdu, medium: info.medium, usb: info }); };
    attach(c);
    let onAbort = null;
    try {
      const opened = openUsb({
        device: tg.device, busmon, signal,
        onFrame: (cemi) => onFrame(c, cemi),
        onLoss: (code, detail) => drop(c, code, detail),
        onStatus: (info) => { take(info); logConn('usb-bus', c, { connected: info.busConnected ? 1 : 0 }); },
        onEvent: (name, fields) => { if (!OWN_LINES.has(name)) logConn(`usb-${name}`, c, fields); },
      });
      const stopped = new Promise((_, reject) => {
        onAbort = () => { trackClosing(tg.key, opened.then((s) => s.close(), () => {})); reject(new BusError('closed')); };
      });
      if (signal?.aborted) onAbort(); else signal?.addEventListener('abort', onAbort, { once: true });
      c.session = await Promise.race([opened, stopped]);
    } catch (e) {
      detach(c);
      throw busError(e);
    } finally { signal?.removeEventListener('abort', onAbort); }
    take(c.session.info);
    c.ready = true;
    logConn('opened', c, { ia: Number.isInteger(c.ia) ? iaText(c.ia) : null, apdu: c.usb.maxApdu });
  }

  const send = (c, cemi, log = false) => c.session.send(cemi, { onStart: log ? (frame) => logFrame(c, 'out', frame) : undefined }).catch((e) => { throw busError(e); });

  return { open, send, close: (c) => { if (c.session) trackClosing(c.key, c.session.close()); }, info: (key) => infos.get(key) ?? null,
    updateInfo: (key, patch) => { const x = infos.get(key); if (x) infos.set(key, { ...x, ...patch }); } };
}

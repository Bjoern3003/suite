import { usbError } from './usb-error.mjs';

export const REPORT_LENGTH = 64;
const MAX_EARLY = 4096;

export function createReportPort({ transmit, shutdown }) {
  const reportListeners = new Set();
  const lostListeners = new Set();
  let early = [];
  let ended = null;
  let lostError = null;
  let release = null;
  let chain = Promise.resolve();
  let rejectWaiting;
  const waitEnd = new Promise((_, reject) => { rejectWaiting = reject; });
  waitEnd.catch(() => {});

  const call = (fn, arg) => { try { fn(arg); } catch { } };
  const free = () => { release ??= Promise.resolve().then(shutdown).catch(() => {}); return release; };
  const end = (error) => { ended = error; rejectWaiting(error); };

  function flushEarly() {
    if (!early || !reportListeners.size) return;
    const list = early;
    early = null;
    for (const r of list) for (const l of [...reportListeners]) call(l.fn, r);
  }

  const port = {
    write(report) {
      if (!(report instanceof Uint8Array) || report.length !== REPORT_LENGTH) return Promise.reject(new RangeError(`HID-Report braucht ${REPORT_LENGTH} Oktette`));
      if (ended) return Promise.reject(ended);
      const bytes = Uint8Array.from(report);
      const run = chain.then(async () => {
        if (ended) throw ended;
        await Promise.race([transmit(bytes), waitEnd]);
      });
      chain = run.catch(() => {});
      return run;
    },
    onReport(fn) {
      const entry = { fn };
      reportListeners.add(entry);
      if (early) queueMicrotask(flushEarly);
      return () => { reportListeners.delete(entry); };
    },
    onLost(fn) {
      const entry = { fn, off: false };
      if (lostError) queueMicrotask(() => { if (!entry.off) call(fn, lostError); });
      else lostListeners.add(entry);
      return () => { entry.off = true; lostListeners.delete(entry); };
    },
    close() {
      if (!ended) end(usbError('usbGone', 'closed'));
      lostListeners.clear();
      return free();
    },
  };

  return {
    port,
    deliver(report) {
      if (ended) return;
      if (early) { if (early.push(report) > MAX_EARLY) early.shift(); return; }
      for (const l of [...reportListeners]) call(l.fn, report);
    },
    lost(detail, code = 'usbGone') {
      if (ended) return;
      lostError = usbError(code, detail);
      end(lostError);
      free();
      const list = [...lostListeners];
      lostListeners.clear();
      for (const l of list) call(l.fn, lostError);
    },
  };
}

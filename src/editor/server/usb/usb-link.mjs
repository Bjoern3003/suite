import { buildReports, createAssembler } from '../../core/usb/hid-frame.js';
import { usbError } from './usb-error.mjs';

export async function within(promise, ms) {
  let timer;
  try {
    return await Promise.race([promise, new Promise((resolve) => { timer = setTimeout(() => resolve(null), ms); })]);
  } finally { clearTimeout(timer); }
}

export function createUsbLink({ port, writeMs, onMessage, onDrop = () => {}, onLost = () => {} }) {
  const waiters = new Set();
  const assembler = createAssembler({ onDrop });
  let ended = null;

  function stop(error) {
    if (ended) return;
    ended = error;
    offReport();
    offLost();
    for (const w of [...waiters]) w.fail(error);
  }

  function wait(match) {
    let off;
    const promise = new Promise((resolve, reject) => {
      const waiter = {
        take(message) {
          const value = match(message);
          if (value === null) return false;
          off();
          resolve(value);
          return true;
        },
        fail(error) { off(); reject(error); },
      };
      off = () => waiters.delete(waiter);
      waiters.add(waiter);
    });
    promise.catch(() => {});
    return { promise, off };
  }

  async function send(message) {
    if (ended) throw ended;
    const written = Promise.all(buildReports(message).map((report) => port.write(report))).then(() => true, (e) => {
      throw ended ?? (e?.code ? e : usbError('usbWrite', String(e?.message ?? e)));
    });
    if (!await within(written, writeMs)) throw usbError('usbWrite', 'timeout');
  }

  async function request(message, match, { waits, gapMs = 0 }) {
    const answer = wait(match);
    let failure = null;
    try {
      for (const [i, ms] of waits.entries()) {
        if (i > 0) {
          const late = await within(answer.promise, gapMs);
          if (late !== null) return late;
        }
        failure = await send(message).then(() => null, (e) => e);
        if (ended) throw ended;
        const value = failure ? null : await within(answer.promise, ms);
        if (value !== null) return value;
      }
      if (failure) throw failure;
      return null;
    } finally { answer.off(); }
  }

  async function pause(ms) {
    if (ended) throw ended;
    const loss = wait(() => null);
    try { await within(loss.promise, ms); } finally { loss.off(); }
  }

  const offReport = port.onReport((report) => {
    const message = assembler.push(report);
    if (!message) return;
    for (const w of [...waiters]) if (w.take(message)) return;
    onMessage(message);
  });
  const offLost = port.onLost((e) => {
    const error = e?.code ? e : usbError('usbGone');
    stop(error);
    onLost(error);
  });

  return { send, request, pause, stop, get ended() { return ended; } };
}

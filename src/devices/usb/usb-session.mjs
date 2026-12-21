import { parseConsoleInfo } from './console-info.mjs';
import { needsDtr } from './usb-ids.mjs';

export const CONSOLE_BAUD = 115200;
export const INFO_COMMAND = 'info\r\n';
export const DEFAULTS = Object.freeze({ totalMs: 3000, quietMs: 300, closeMs: 1000 });
const MAX_TEXT = 64 * 1024;
const EXPIRED = Symbol('expired');

export function signalPlan(ident) {
  return needsDtr(ident?.chip, ident?.kind)
    ? [{ requestToSend: false }, { dataTerminalReady: true }]
    : [{ requestToSend: false }, { dataTerminalReady: false }];
}

const isLost = (e) => /NetworkError|device has been lost|disconnected/i.test(`${e?.name ?? ''} ${e?.message ?? ''}`);
const isBusyOrDenied = (e) => /InvalidStateError|NetworkError|SecurityError|NotAllowedError|in use|busy|denied|access/i.test(`${e?.name ?? ''} ${e?.message ?? ''}`);

export async function readInfo({
  port, ident, setTimer = setTimeout, clearTimer = clearTimeout,
  totalMs = DEFAULTS.totalMs, quietMs = DEFAULTS.quietMs, closeMs = DEFAULTS.closeMs, baudRate = CONSOLE_BAUD,
} = {}) {
  let reader = null;
  let writer = null;
  let text = '';
  let info = null;
  let status = 'no-answer';
  let reason = null;
  let expired = false;
  let onExpire = null;
  const timers = new Set();
  const timer = (fn, ms) => { const h = setTimer(fn, ms); timers.add(h); return h; };
  const untimer = (h) => { clearTimer(h); timers.delete(h); };
  let expire;
  const deadline = new Promise((resolve) => { expire = resolve; });
  timer(() => { expired = true; expire(EXPIRED); if (onExpire) onExpire(); }, totalMs);
  const step = (promise) => Promise.race([Promise.resolve(promise), deadline]).then((v) => { if (v === EXPIRED) throw Object.assign(new Error('timeout'), { name: 'TimeoutError' }); return v; });

  let opened = false;
  let openPromise = null;
  try {
    try {
      openPromise = Promise.resolve(port.open({ baudRate }));
      await step(openPromise);
      opened = true;
    } catch (e) {
      for (const h of [...timers]) untimer(h);
      if (e?.name === 'TimeoutError') openPromise?.then(() => port.close()).catch(() => {});
      if (e?.name === 'TimeoutError') return { status: 'no-answer', info: null, text: '', reason: 'timeout' };
      return { status: isBusyOrDenied(e) ? 'busy-or-denied' : 'open-failed', info: null, text: '', reason: String(e?.message ?? e) };
    }

    for (const s of signalPlan(ident)) {
      try { await step(port.setSignals(s)); } catch (e) { if (e?.name === 'TimeoutError') throw e; }
    }
    writer = port.writable.getWriter();
    await step(writer.write(new TextEncoder().encode(INFO_COMMAND)));
    reader = port.readable.getReader();
    const decoder = new TextDecoder();
    let stop = false;
    const finish = () => { if (!stop) { stop = true; reader.cancel().catch(() => {}); } };
    onExpire = finish;
    if (expired) finish();
    let quiet = null;
    while (!stop) {
      const { value, done } = await reader.read();
      if (done) break;
      text += decoder.decode(value, { stream: true });
      if (text.length > MAX_TEXT) text = text.slice(-MAX_TEXT);
      info = parseConsoleInfo(text);
      if (quiet !== null) { untimer(quiet); quiet = null; }
      if (info.complete) finish();
      else if (info.ok) quiet = timer(finish, quietMs);
    }
  } catch (e) {
    reason = String(e?.message ?? e);
    status = e?.name === 'TimeoutError' ? 'no-answer' : (isLost(e) ? 'lost' : 'open-failed');
  }
  for (const h of [...timers]) untimer(h);

  try { reader?.releaseLock(); } catch { }
  try { writer?.releaseLock(); } catch { }
  if (opened) {
    let closeTimer;
    await Promise.race([
      Promise.resolve().then(() => port.close()).catch(() => {}),
      new Promise((resolve) => { closeTimer = setTimer(resolve, closeMs); }),
    ]);
    clearTimer(closeTimer);
  }

  if (status === 'no-answer' || (status === 'open-failed' && info?.ok)) {
    if (info?.ok) status = 'ok';
    else if (text.trim()) status = 'not-openknx';
    else status = 'no-answer';
  }
  return { status, info: info?.ok ? info : null, text, reason };
}

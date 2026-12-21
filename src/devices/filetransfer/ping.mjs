import { createDeviceSession, PROG_TIMING, ProgModeError } from '../../shared/core/prog-mode.js';
import { createSendQueue } from '../../shared/core/scan-transport.js';
import { readOpenKnxFirmware } from './firmware.mjs';

export const PING_TIMING = Object.freeze({ ...PROG_TIMING, ackMs: 3000, replyMs: 3000, repeats: 0, appRetries: 0 });
export const PING_ATTEMPTS = 2;

export function createPingQueue({ link, timing = {} } = {}) {
  return createSendQueue({ link, conMs: { ...PING_TIMING, ...timing }.conMs });
}

async function attempt({ link, ia, createSession, timing, signal, queue, serial: wantSerial }) {
  const session = createSession({ link, ia, own: link.ia, timing, maxApdu: 15, repeats: 0, signal, ...(queue ? { queue } : {}) });
  try {
    try {
      await session.open();
    } catch (e) {
      if (e instanceof ProgModeError && e.code === 'noReply') return { r: 'free', firmware: null, serial: null };
      if (e instanceof ProgModeError && e.code === 'closed') return { r: 'yes', firmware: null, serial: null };
      throw e;
    }
    try {
      await session.deviceDescriptor();
    } catch (e) {
      if (!(e instanceof ProgModeError)) throw e;
      if (e.code === 'closed') return { r: 'yes', firmware: null, serial: null };
      if (e.code === 'noReply') return { r: e.acked ? 'yes' : 'no', firmware: null, serial: null };
      throw e;
    }
    let firmware = null;
    try {
      const fw = await readOpenKnxFirmware((pid) => session.readProp(pid, 0));
      if (fw && fw !== 'foreign') firmware = fw;
    } catch (e) {
      if (e?.name === 'AbortError') throw e;
    }
    let serial = null;
    if (wantSerial) {
      try { serial = serialText(await session.readProp(PID_SERIAL_NUMBER, 0)); } catch (e) { if (e?.name === 'AbortError') throw e; }
    }
    return { r: 'yes', firmware, serial };
  } finally {
    await session.close().catch(() => {});
  }
}

export const PID_SERIAL_NUMBER = 11;
export function serialText(d) {
  if (!d || d.length < 6) return null;
  const h = (a) => [...a].map((b) => b.toString(16).toUpperCase().padStart(2, '0')).join('');
  return `${h(d.subarray(0, 2))}:${h(d.subarray(2, 6))}`;
}
export const sameSerial = (a, b) => { const n = (x) => String(x ?? '').replace(/[^0-9a-f]/gi, '').toUpperCase(); return n(a) !== '' && n(a) === n(b); };

export async function pingAddress({ link, ia, createSession = createDeviceSession, timing = {}, signal = null, queue = null, serial = false } = {}) {
  const T = { ...PING_TIMING, ...timing };
  for (let n = 0; n < PING_ATTEMPTS; n += 1) {
    const { r, firmware, serial: sn } = await attempt({ link, ia, createSession, timing: T, signal, queue, serial });
    if (r === 'yes') return { reachable: true, firmware, ...(serial && { serial: sn }) };
    if (r === 'free') return { reachable: false, firmware: null };
  }
  return { reachable: false, firmware: null };
}

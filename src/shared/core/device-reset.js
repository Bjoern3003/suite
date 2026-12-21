import { createSendQueue } from './scan-transport.js';
import { createDeviceSession, ProgModeError, PROG_TIMING } from './prog-mode.js';
import { ERASE } from './mgmt-frames.js';

export class DeviceResetError extends Error {
  constructor(code, params = {}) { super(code); this.name = 'DeviceResetError'; this.code = code; this.params = params; }
}

const SUPPORTED = new Set([0x07b0, 0x17b0, 0x27b0, 0x57b0, 0x2920]);
const UNKNOWN = new Set([0x0912, 0x091a]);
export function masterResetSupport(mask) {
  if (SUPPORTED.has(mask)) return 'yes';
  if (UNKNOWN.has(mask)) return 'unknown';
  return 'no';
}
const KEEPS_IA = new Set([ERASE.confirmedRestart, ERASE.resetApplication, ERASE.resetParameters, ERASE.resetLinks, ERASE.factoryResetKeepIa, ERASE.resetPersistent]);

async function withSession({ link, ia, timing = {}, signal = null, maxApdu = 15, sleep }, work) {
  const T = { ...PROG_TIMING, repeats: 3, ...timing };
  const queue = createSendQueue({ link, conMs: T.conMs, signal });
  const session = createDeviceSession({ link, ia, own: link.ia, timing: T, maxApdu, signal, sleep, queue });
  const wrap = (e) => (e instanceof ProgModeError ? new DeviceResetError(e.code, { ia, detail: e.detail }) : e);
  try {
    try { await session.open(); } catch (e) { throw wrap(e); }
    try { return await work(session); } catch (e) { throw wrap(e); }
  } finally {
    await session.close().catch(() => {});
    queue.dispose();
  }
}

const isLinkLoss = (e) => !!e && !(e instanceof DeviceResetError) && e.name !== 'AbortError' && ['closed', 'timeout', 'status'].includes(e.code);
async function checkAlive(opts) {
  try { return { up: (await reachable(opts)) !== null, linkLost: false }; } catch (e) { if (isLinkLoss(e)) return { up: null, linkLost: true }; throw e; }
}

async function reachable(opts) {
  try { return await withSession(opts, (s) => s.deviceDescriptor()); } catch (e) { if (e instanceof DeviceResetError) return null; throw e; }
}

export async function masterResetDevice(opts) {
  const { ia, eraseCode, channel = 0, verify = true, wait = true } = opts;
  if (!Object.values(ERASE).includes(eraseCode)) throw new DeviceResetError('invalidEraseCode', { eraseCode });
  const done = await withSession(opts, async (s) => {
    const mask = opts.mask ?? (await s.deviceDescriptor());
    const support = masterResetSupport(mask);
    if (support === 'no') throw new DeviceResetError('masterResetUnsupported', { ia, mask });
    const r = await s.masterReset(eraseCode, channel, { wait });
    if (!r) throw new DeviceResetError('masterResetNoReply', { ia, mask, support });
    if (r.errorCode !== 0) throw new DeviceResetError(r.error, { ia, mask, eraseCode, channel, errorCode: r.errorCode });
    return { eraseCode, channel, mask, processTime: r.processTime, processTimeCapped: r.processTimeCapped, ...(s.linkLost?.() && { linkLost: true }) };
  });
  const check = verify && wait && !done.linkLost && KEEPS_IA.has(eraseCode) ? await checkAlive(opts) : null;
  return { ...done, verified: check?.up ?? null, ...(check?.linkLost && { linkLost: true }) };
}
export const factoryReset = (opts) => masterResetDevice({ ...opts, eraseCode: opts.keepIa ? ERASE.factoryResetKeepIa : ERASE.factoryReset });

export async function restartDevice(opts) {
  const { verify = true, wait = true } = opts;
  const r = await withSession(opts, (s) => s.restart({ wait }));
  const check = verify && wait && !r.linkLost ? (await checkAlive(opts)) : null;
  return { confirmed: r.confirmed, alive: check?.up ?? null, ...((r.linkLost || check?.linkLost) && { linkLost: true }) };
}

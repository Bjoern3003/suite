import { BusError } from './bus-util.js';
import { PID } from '../../../shared/core/knxip-mgmt.js';
import { iaText } from '../../../shared/core/knxip.js';
import { MgmtError } from '../../../shared/server/knxip/interface-mgmt.js';
import { readAddresses, readOwnIa } from '../../../shared/server/knxip/interface-address.js';

export { readAddresses };

export const UNIQUE_STATUS = 0x25;
export const UNIQUE_NAME = 'E_NO_MORE_UNIQUE_CONNECTIONS';
export const UNIQUE_TIMING = Object.freeze({ chunk: 15, totalMs: 6000 });
export const UNIQUE_MGMT_TIMING = Object.freeze({ connectMs: 1500, ackMs: 2000, ackRepeats: 1, replyMs: 1500 });
const NONE = 0xffff;

export const isUniqueError = (e) => e instanceof BusError && e.code === 'status' && e.detail === UNIQUE_NAME;

export function analyze(list, deviceIa) {
  const byValue = new Map();
  list.forEach((v, i) => { if (v !== NONE) byValue.set(v, [...(byValue.get(v) ?? []), i + 1]); });
  const duplicates = [...byValue].filter(([, idx]) => idx.length > 1).map(([address, indexes]) => ({ address, indexes })).sort((a, b) => a.indexes[0] - b.indexes[0]);
  const own = Number.isInteger(deviceIa) && deviceIa !== NONE ? list.map((v, i) => (v === deviceIa ? i + 1 : 0)).filter(Boolean) : [];
  const empty = list.map((v, i) => (v === NONE ? i + 1 : 0)).filter(Boolean);
  return { duplicates, own, empty, deviceNone: deviceIa === NONE };
}

const unreadable = (detail) => ({ state: 'unreadable', detail });
const mgmtDetail = (e) => (e instanceof MgmtError ? { noReply: 'mgmtNoReply', refused: 'mgmtRefused', busy: 'mgmtBusy' }[e.code] ?? 'mgmtError' : 'mgmtError');

export async function readTunnels({ openMgmt, log = () => {}, timing = {} }) {
  const T = { ...UNIQUE_TIMING, ...timing };
  let session;
  try { session = await openMgmt(); } catch (e) {
    if (e?.name === 'AbortError') throw e;
    const detail = mgmtDetail(e);
    log('unique-unreadable', { detail });
    return unreadable(detail);
  }
  log('unique-mgmt', { channel: session.channel });
  try {
    const list = await readAddresses(session, T.chunk);
    if (!list) { log('unique-unreadable', { detail: 'readFailed' }); return unreadable('readFailed'); }
    log('unique-read', { pid: PID.ADDITIONAL_INDIVIDUAL_ADDRESSES, count: list.length, list: list.map(iaText).join(',') || '-' });
    const deviceIa = await readOwnIa(session);
    if (deviceIa === null) { log('unique-unreadable', { detail: 'readFailed' }); return unreadable('readFailed'); }
    log('unique-read', { pid: PID.KNX_INDIVIDUAL_ADDRESS, ia: iaText(deviceIa) });
    const a = analyze(list, deviceIa);
    log('unique-reason', {
      duplicates: a.duplicates.map((d) => `${iaText(d.address)}@${d.indexes.join('=')}`).join(',') || '-',
      own: a.own.join(',') || '-', empty: a.empty.join(',') || '-', deviceNone: a.deviceNone ? 'yes' : 'no',
    });
    return { state: 'ok', list, deviceIa, ...a };
  } catch (e) {
    if (e?.name === 'AbortError') throw e;
    const detail = mgmtDetail(e);
    log('unique-unreadable', { detail });
    return unreadable(detail);
  } finally { await session.close(); }
}

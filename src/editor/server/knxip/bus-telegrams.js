import { parseCemi, CEMI } from '../../../shared/core/cemi.js';
import { APCI_SECURE } from '../../../shared/server/knx-secure/apdu.js';
import { busmonTelegram, busmonFromCemi } from '../../core/busmonitor.js';
import { openSecureTelegram } from './secure-monitor.js';
import { hex } from './bus-util.js';

export const SYNC_LOOKBACK = 64;

export function confirmFailed(t) {
  return t.kind === 'con' && Array.isArray(t.raw) && t.raw.length > 2 + t.raw[1] && (t.raw[2 + t.raw[1]] & 1) === 1;
}
export const TAG = { in: 0, out: 1, event: 2 };
export const EVENTS = ['stop'];

export function createTelegramView({ ring, busmon }) {
  function secured(tg, keysOf, earlier) {
    if (tg.apci !== APCI_SECURE) return tg;
    let keys = null;
    try { keys = keysOf(); } catch { }
    try { return openSecureTelegram(tg, keys, earlier); } catch { return tg; }
  }

  function plainTelegramOf(e) {
    const time = new Date(e.time).toISOString();
    if (e.tag >= TAG.event) return { id: e.id, time, dir: 'event', event: EVENTS[e.tag - TAG.event], kind: 'event', data: [], raw: '' };
    if (busmon) { const b = e.bytes[0] === CEMI.L_DATA_IND ? busmonFromCemi(e.bytes) : busmonTelegram(e.bytes); return b && { id: e.id, time, dir: 'in', ...b }; }
    const t = parseCemi(e.bytes);
    return t && { id: e.id, time, dir: e.tag === TAG.out ? 'out' : 'in', kind: t.kind, src: t.src, dst: t.dst, group: t.group, tpci: t.tpci, prio: t.prio, hops: t.hops,
      extended: t.extended, repeat: t.repeat, service: t.service, apci: t.apci, data: t.data, small: t.small, raw: hex(t.raw) };
  }
  function telegramOf(e, keysOf = () => null) {
    const tg = plainTelegramOf(e);
    return tg && secured(tg, keysOf, () => ring.since(Math.max(0, e.id - 1 - SYNC_LOOKBACK), SYNC_LOOKBACK).filter((x) => x.id < e.id).reverse().map(plainTelegramOf).filter(Boolean));
  }
  return { telegramOf };
}

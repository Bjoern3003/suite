import { RC_READY } from './rf-link.mjs';

export const SBC_APCI = new Set([0x3e0, 0x3e1, 0x3e2, 0x3e3, 0x3ec, 0x3ed, 0x3ee, 0x1c8, 0x1c9, 0x1ca]);
const SECURE_APCI = 0x3f1;
const SCF_SBC = 0x08;

export function isSbcService(apci, apdu) {
  if (SBC_APCI.has(apci)) return true;
  return apci === SECURE_APCI && !!apdu && apdu.length > 1 && (apdu[1] & SCF_SBC) !== 0;
}

const snpSerial = (apdu) => apdu.length >= 6 && apdu[1] === 0 && apdu[2] === 0 && apdu[3] === 0x00 && (apdu[4] & 0xf0) === 0xb0 && apdu[5] === 0x01;
const scfOf = (apci, apdu) => (apci === SECURE_APCI && apdu?.length > 1 ? apdu[1] : null);
export function ipSbcToIp(apci, apdu) {
  if (!apdu) return false;
  if (apci === 0x1c8) return snpSerial(apdu);
  if (apci === 0x3ee) return apdu.length === 1 + 6 + 4;
  const scf = scfOf(apci, apdu);
  if (scf === null) return false;
  return (scf & 0x8f) === 0x8a || scf === 0x98;
}
export function ipSbcToTp(apci, apdu) {
  if (!apdu) return false;
  if (apci === 0x1c9) return snpSerial(apdu);
  const scf = scfOf(apci, apdu);
  return scf !== null && (scf & 0x8f) === 0x8b;
}
export const isSystemBroadcastCemi = (c) => c.length > 9 && (c[2 + c[1]] & 0x10) === 0 && (c[3 + c[1]] & 0x80) !== 0 && c[6 + c[1]] === 0 && c[7 + c[1]] === 0;

export const hopsOf = (cemi) => (cemi[2 + cemi[1] + 1] >> 4) & 7;

const unfiltered = (info) => info.mode === 'repeater' || info.mode === 'bridge';

function groupPass(info, side, ga, from) {
  let mode = ga < 0x7000 ? side.g6fff : side.g7000;
  if (mode === 0) mode = 3;
  if (unfiltered(info) && mode === 3) mode = 1;
  const nibble = from === 'main' ? info.status & 0x0f : (info.status >> 4) & 0x0f;
  if (nibble === 2) return false;
  if (nibble === 1) return true;
  return mode === 1 ? true : mode === 2 ? false : info.tableOk(ga);
}

function physicalPass(info, side, f, from) {
  const phys = side.phys === 0 ? 3 : side.phys;
  if (phys === 2) return false;
  if (phys === 1 || unfiltered(info)) return true;
  const area = (info.ia & 0x0fff) === 0;
  const dstZone = area ? f.dst >> 12 : f.dst >> 8;
  const ownZone = area ? info.ia >> 12 : info.ia >> 8;
  return from === 'main' ? dstZone === ownZone : dstZone !== ownZone;
}

function segmentPhysical(info, side, f, from) {
  const phys = side.phys === 0 ? 3 : side.phys;
  if (phys === 2) return 'none';
  if (phys === 1) return 'route';
  const foreign = f.dst >> 8 !== info.ia >> 8;
  if (from === 'main') return !foreign && (info.daFilter(f.dst, 'p2s') || info.tempFilter(f.dst, 'p2s')) ? 'route' : 'none';
  return foreign || (info.daFilter(f.dst, 's2p') && info.tempFilter(f.dst, 's2p')) ? 'route' : 'none';
}

export function decide(info, f, from) {
  const none = { forward: false, ack: false };
  if (!info.enabled) return none;
  const to = from === 'main' ? 'sub' : 'main';
  if (f.extended && (!info.routesExtended || (f.apduLength ?? 0) > (info.maxRoutingTo?.[to] ?? info.maxRouting ?? 254))) return none;
  const side = info.cfg[from];
  const fromRf = info.media?.[from] === 'RF';
  const toRf = info.media?.[from === 'main' ? 'sub' : 'main'] === 'RF';
  const sbc = (fromRf || toRf) && f.group && f.dst === 0 && !!f.sbc;
  if (info.ipSide && f.group && f.dst === 0) {
    const fromIp = from === info.ipSide;
    const step = (extra) => (f.hops > 0 ? { forward: true, ack: true, hops: f.hops === 7 ? 7 : f.hops - 1, ...extra } : { forward: false, ack: true });
    if (fromIp && f.ipSystem) return info.ipSbc && f.ipSbcMatch ? step({ sb: 1 }) : { forward: false, ack: true };
    if (!fromIp && info.ipSbc && f.ipSbcMatch) return step({ sb: 0 });
  }
  if (sbc) {
    if (!info.sbc) return { forward: false, ack: true };
  } else if (info.mode === 'segment' && !f.group) {
    if (segmentPhysical(info, side, f, from) === 'none') return none;
    if (info.proxy?.unicastBlocked?.(f, from)) return { forward: false, ack: true };
  } else {
    const pass = f.group ? (f.dst === 0 ? !side.bcastLock : groupPass(info, side, f.dst, from)) : physicalPass(info, side, f, from);
    if (!pass) return none;
    if (!f.group && info.proxy?.unicastBlocked?.(f, from)) return { forward: false, ack: true };
  }
  if (f.group && f.dst === 0 && info.proxy?.broadcastBlocked?.(f, from)) return { forward: false, ack: true };
  if (fromRf) return f.routeLast ? { forward: false, ack: true } : { forward: true, ack: true, hops: Math.min(7, info.hopCount ?? 7), routeLast: false };
  if (toRf) return f.hops > 0 ? { forward: true, ack: true, hops: RC_READY, routeLast: true, rfMode: sbc && info.sbc === 2 ? 'system' : 'domain' } : { forward: false, ack: true };
  if (info.mode === 'bridge') return { forward: true, ack: true, hops: f.hops };
  if (f.hops === 0) return { forward: false, ack: true };
  if (info.mode === 'segment') return { forward: true, ack: true, hops: f.hops - 1 };
  return { forward: true, ack: true, hops: f.hops === 7 ? 7 : f.hops - 1 };
}

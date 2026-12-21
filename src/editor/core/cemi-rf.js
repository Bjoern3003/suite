import { asSystemBroadcast, isSystemBroadcast } from '../../shared/core/mgmt-frames.js';
import { hexText } from '../../shared/core/hex.js';

export const RF_ADDINFO = 0x02;
const RF_LEN = 8;

function infos(b) {
  const out = [];
  const end = 2 + b[1];
  for (let i = 2; i + 1 < end;) {
    const len = b[i + 1];
    if (i + 2 + len > end) break;
    out.push({ type: b[i], at: i + 2, len });
    i += 2 + len;
  }
  return out;
}

export function withRfInfo(cemi, { systemBroadcast = false, battery = true, lfn = 0xff, addr = null } = {}) {
  const b = Uint8Array.from(cemi);
  const rest = infos(b).filter((x) => x.type !== RF_ADDINFO).flatMap((x) => [x.type, x.len, ...b.subarray(x.at, x.at + x.len)]);
  const doa = addr ? Array.from(addr) : [0, 0, 0, 0, 0, 0];
  const info = (battery ? 0x02 : 0);
  const add = [RF_ADDINFO, RF_LEN, info, ...doa, lfn & 0xff, ...rest];
  const body = b.subarray(2 + b[1]);
  const out = Uint8Array.from([b[0], add.length, ...add, ...body]);
  return systemBroadcast ? asSystemBroadcast(out) : out;
}

export function rfInfoOf(cemi) {
  const b = cemi instanceof Uint8Array ? cemi : Uint8Array.from(cemi ?? []);
  if (b.length < 3) return null;
  const x = infos(b).find((i) => i.type === RF_ADDINFO && i.len === RF_LEN);
  if (!x) return null;
  const info = b[x.at];
  return { routeLast: !!(info & 0x80), unidir: !!(info & 0x01), battery: !!(info & 0x02), rss: (info >> 2) & 3, addr: hexText(b.subarray(x.at + 1, x.at + 7)), lfn: b[x.at + 7], systemBroadcast: isSystemBroadcast(b) };
}

const SBC_APCI = new Set([0x3e0, 0x3e1, 0x3e2, 0x3e3, 0x3ec, 0x3ed, 0x3ee, 0x1c8, 0x1c9, 0x1ca]);
const SECURE_APCI = 0x3f1;
const SCF_SBC = 0x08;
const L_DATA_REQ = 0x11;

export function isSbcFrame(cemi) {
  const b = cemi instanceof Uint8Array ? cemi : Uint8Array.from(cemi ?? []);
  if (b.length < 2) return false;
  const o = 2 + b[1];
  if (b.length < o + 9) return false;
  const group = (b[o + 1] & 0x80) !== 0;
  if (!group || b[o + 4] !== 0 || b[o + 5] !== 0 || b[o + 6] < 1) return false;
  const apci = ((b[o + 7] & 3) << 8) | b[o + 8];
  if (SBC_APCI.has(apci)) return true;
  return apci === SECURE_APCI && b.length > o + 9 && (b[o + 9] & SCF_SBC) !== 0;
}

export function rfLinkFrame(cemi) {
  const b = cemi instanceof Uint8Array ? cemi : Uint8Array.from(cemi ?? []);
  if (b.length < 2 || b[0] !== L_DATA_REQ) return b;
  return withRfInfo(b, { systemBroadcast: isSbcFrame(b) });
}

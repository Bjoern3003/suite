import { parseLData } from '../bridge/editor-core.mjs';
import { senderKey } from '../device/rf-link.mjs';

export const RF_ADDINFO = 0x02;
export const DOA_VOID = Object.freeze([0xff, 0xff, 0xff, 0xff, 0xff, 0xff]);
const SN_VOID = [0, 0, 0, 0, 0, 0];
const SB = 0x10;

export const sameAddr = (a, b) => !!a && !!b && a.length === 6 && b.length === 6 && a.every((x, i) => x === b[i]);
export function doaBytes(v) {
  if (v === null || v === undefined) return Uint8Array.from(DOA_VOID);
  if (typeof v === 'string') { const h = v.replace(/[^0-9a-f]/gi, ''); return Uint8Array.from({ length: 6 }, (_, i) => parseInt(h.slice(i * 2, i * 2 + 2) || 'ff', 16)); }
  return Uint8Array.from({ length: 6 }, (_, i) => v[i] ?? 0xff);
}

function rfAt(b) {
  const end = 2 + b[1];
  for (let i = 2; i + 1 < end;) {
    const len = b[i + 1];
    if (b[i] === RF_ADDINFO && len === 8 && i + 2 + 8 <= end) return i + 2;
    i += 2 + len;
  }
  return -1;
}

export function rfOf(cemi) {
  const b = cemi instanceof Uint8Array ? cemi : Uint8Array.from(cemi ?? []);
  if (b.length < 3) return null;
  const at = rfAt(b);
  if (at < 0) return null;
  const info = b[at];
  return { routeLast: !!(info & 0x80), unidir: !!(info & 0x01), battery: !!(info & 0x02), rss: (info >> 2) & 3, addr: b.slice(at + 1, at + 7), aet: b[2 + b[1]] & SB ? 1 : 0, lfn: b[at + 7] };
}

export function withRf(cemi, { routeLast = false, unidir = false, battery = true, rss = 0, addr = DOA_VOID, aet = 1, lfn = 0 } = {}) {
  const b = Uint8Array.from(cemi);
  const body = b.subarray(2 + b[1]);
  const info = (routeLast ? 0x80 : 0) | ((rss & 3) << 2) | (battery ? 0x02 : 0) | (unidir ? 0x01 : 0);
  const out = Uint8Array.from([b[0], 10, RF_ADDINFO, 8, info, ...doaBytes(addr), lfn & 0x07, ...body]);
  out[12] = aet ? out[12] | SB : out[12] & ~SB;
  return out;
}

export function stripRf(cemi) {
  const b = Uint8Array.from(cemi);
  const out = Uint8Array.from([b[0], 0, ...b.subarray(2 + b[1])]);
  out[2] |= SB;
  return out;
}

export function rfStamp(cemi, { sender = null, lfn = 0, fallbackDoa = DOA_VOID } = {}) {
  const f = parseLData(cemi);
  if (!f) return cemi;
  const ctrl1 = cemi[2 + cemi[1]];
  const system = f.group && f.dst === 0 && !(ctrl1 & SB);
  const aet = system ? 0 : f.group && f.dst !== 0 && sender?.groupAet === 0 ? 0 : 1;
  const addr = aet ? sender?.doa() ?? fallbackDoa : sender?.serial() ?? SN_VOID;
  return withRf(cemi, { unidir: !!sender?.unidir, addr, aet, lfn });
}

export function rfAccepts(rf, f, receiver) {
  if (!rf || !receiver || receiver.unidir) return false;
  const same = sameAddr(rf.addr, receiver.doa());
  if (f.group && f.dst === 0) return rf.aet === 0 || same;
  if (f.group && rf.aet === 0) return !!receiver.knowsSerial?.(rf.addr);
  return rf.aet === 1 && same;
}

export const RF_CEMI_L_VOID = false;
const CEMI_L_DATA = new Set([0x11, 0x29, 0x2e]);

export function rfFromClient(cemi) {
  const b = Uint8Array.from(cemi);
  if (b.length < 2 || !CEMI_L_DATA.has(b[0])) return b;
  const o = 2 + b[1];
  const len = b.length - (o + 8);
  if (len >= 0 && len <= 255) b[o + 6] = len;
  return b;
}

export function rfToClient(cemi, { lVoid = RF_CEMI_L_VOID } = {}) {
  const b = Uint8Array.from(cemi);
  if (!lVoid || !CEMI_L_DATA.has(b[0]) || !rfOf(b)) return b;
  const o = 2 + b[1];
  if (b.length < o + 8) return b;
  b[o] &= 0x7f;
  b[o + 6] = 0;
  return b;
}

const isVoid = (a) => !a || [...a].every((x) => x === 0);

export function rfServerRequest(cemi, { serial = SN_VOID, doa = DOA_VOID, nextLfn = () => 0 } = {}) {
  const b = rfFromClient(cemi);
  if (b.length < 3 || !parseLData(b)) return null;
  const given = rfOf(b);
  const aet = b[2 + b[1]] & SB ? 1 : 0;
  const lfnIn = given ? given.lfn : 0xff;
  if (lfnIn >= 8 && lfnIn <= 254) return null;
  const own = aet ? doaBytes(doa) : Uint8Array.from({ length: 6 }, (_, i) => serial?.[i] ?? 0);
  const addr = given && !isVoid(given.addr) ? given.addr : own;
  const lfn = lfnIn === 0xff ? nextLfn(senderKey({ aet, addr }, parseLData(b).src)) & 7 : lfnIn;
  return withRf(b, { routeLast: !!given?.routeLast, unidir: !!given?.unidir, battery: given ? given.battery : true, rss: given?.rss ?? 0, addr, aet, lfn });
}

export function rfServerSees(cemi, doa, { passAllDoa = false } = {}) {
  const rf = rfOf(cemi);
  if (!rf) return true;
  if (rf.aet === 1) return passAllDoa || sameAddr(rf.addr, doaBytes(doa));
  const f = parseLData(cemi);
  return !!f && f.group && f.dst === 0;
}

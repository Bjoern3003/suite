import { iaText } from '../bridge/editor-core.mjs';
import { decodeFrame } from '../device/log.mjs';
import { createTelegramDecoder } from '../device/secure/group.mjs';
import { rfOf } from '../bus/rf-frame.mjs';

export function createSecureTelegrams(devices) {
  return createTelegramDecoder(() => (devices() ?? []).filter((d) => d?.secureCore).map((d) => d.secureCore.view()));
}

const PRIO = ['system', 'normal', 'urgent', 'low'];
const GROUP_SERVICES = new Map([[0x000, 'GroupValue_Read'], [0x040, 'GroupValue_Response'], [0x080, 'GroupValue_Write']]);
const hx = (b) => [...b].map((x) => x.toString(16).toUpperCase().padStart(2, '0')).join('');

export const gaText = (ga) => `${ga >> 11}/${(ga >> 8) & 7}/${ga & 255}`;

export function describeTelegram(cemi, { secure = null } = {}) {
  const e = decodeFrame(cemi);
  if (!e) return null;
  const b = cemi instanceof Uint8Array ? cemi : Uint8Array.from(cemi);
  const o = 2 + b[1];
  const ctrl1 = b[o];
  const ctrl2 = b[o + 1];
  const broadcast = e.group && e.dst === 0;
  const dstType = broadcast ? 'broadcast' : e.group ? 'group' : 'individual';
  const out = {
    frame: e.kind, src: iaText(e.src), dst: e.group ? gaText(e.dst) : iaText(e.dst), dstType,
    prio: PRIO[(ctrl1 >> 2) & 3], hops: (ctrl2 >> 4) & 7, repeat: !(ctrl1 & 0x20), ack: !!(ctrl1 & 0x02),
    transport: e.transport, tseq: e.seq, apci: e.apci, service: e.service, summary: e.summary, hex: e.hex,
  };
  const rf = rfOf(b);
  if (rf) out.rf = { aet: rf.aet, [rf.aet ? 'doa' : 'sn']: hx(rf.addr), routeLast: rf.routeLast, unidir: rf.unidir, lfn: rf.lfn, rc: out.hops };
  if (e.apci === SECURE_APCI && b[o + 6] >= 2) {
    out.secure = secureInfo(b, o, secure);
    out.summary = secureSummary(out, e.summary);
    return out;
  }
  if (dstType === 'group' && e.apci !== null && GROUP_SERVICES.has(e.apci & 0x3c0)) {
    const apdu = b.subarray(o + 8, o + 8 + b[o + 6]);
    out.service = GROUP_SERVICES.get(e.apci & 0x3c0);
    out.value = out.service === 'GroupValue_Read' ? null : apdu.length <= 1 ? hx([apdu[0] & 0x3f]) : hx(apdu.subarray(1));
    out.size = apdu.length <= 1 ? 'small' : apdu.length - 1;
    out.dpt = null;
  }
  return out;
}

const SECURE_APCI = 0x3f1;
const SECURE_NAMES = { data: null, syncReq: 'SyncRequest', syncRes: 'SyncResponse' };
function secureSummary(out, plainSummary) {
  const s = out.secure;
  const route = String(plainSummary).replace(/^(\S+\s+\S+→\S+).*$/, '$1');
  const inner = s.service === 'data' ? (s.known && s.plain?.service ? s.plain.service : '?') : (SECURE_NAMES[s.service] ?? '?');
  return `${route} Secure(${inner}) ${s.conf ? 'A+C' : 'A'}`;
}
function secureInfo(b, o, decoder) {
  const tpdu = b.subarray(o + 7, o + 8 + b[o + 6]);
  const src = (b[o + 2] << 8) | b[o + 3];
  const dst = (b[o + 4] << 8) | b[o + 5];
  let info = null;
  try { info = decoder?.decode({ src, dst, group: !!(b[o + 1] & 0x80), tpdu, eff: b[o + 1] & 0x0f }) ?? null; } catch { info = null; }
  const scf = tpdu[2] ?? 0;
  const service = info?.service ?? ({ 0: 'data', 2: 'syncReq', 3: 'syncRes' }[scf & 7] ?? 'unknown');
  const out = { service, tool: !!(scf & 0x80), conf: ((scf >> 4) & 7) === 1, sbc: !!(scf & 0x08), seq: info?.seq ?? null, known: !!info?.known };
  if (info?.known && info.tpdu?.length) {
    const t = info.tpdu;
    const c = new Uint8Array(o + 7 + t.length);
    c.set(b.subarray(0, o + 6));
    c[o] = t.length - 1 > 15 ? c[o] & 0x7f : c[o] | 0x80;
    c[o + 6] = t.length - 1;
    c.set(t, o + 7);
    const inner = describeTelegram(c);
    if (inner) out.plain = { apci: inner.apci, service: inner.service, summary: inner.summary, ...(inner.value !== undefined ? { value: inner.value, size: inner.size } : {}) };
  }
  return out;
}

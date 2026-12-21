import { APCI_SECURE, SAL, openData, openSyncReq, openSyncRes, peekSecure } from '../../../shared/server/knx-secure/apdu.js';
import { decodeTransport, hexLower } from '../../core/busmonitor.js';

const SERVICE_OF = { [SAL.DATA]: 'data', [SAL.SYNC_REQ]: 'syncReq', [SAL.SYNC_RES]: 'syncRes' };

const hexOf = (b) => [...b].map((x) => x.toString(16).padStart(2, '0')).join('').toUpperCase();
const serialText = (d) => `${hexOf(d.subarray(0, 2))}:${hexOf(d.subarray(2, 6))}`;

function plainCemi(raw, tpdu) {
  if (typeof raw !== 'string') return null;
  const b = raw.split(' ').filter(Boolean).map((x) => parseInt(x, 16));
  if (![0x11, 0x29, 0x2e].includes(b[0]) || b.some((x) => !Number.isInteger(x))) return null;
  const o = 2 + b[1];
  if (b.length < o + 8) return null;
  return [...b.slice(0, o + 6), tpdu.length - 1, ...tpdu].map((x) => x.toString(16).padStart(2, '0')).join(' ');
}
const seq6 = (n) => { const out = []; let v = n; for (let i = 0; i < 6; i++) { out.unshift(v % 256); v = Math.floor(v / 256); } return out; };

function syncChallenges(tg, candidates, earlier) {
  const out = [];
  const broadcast = !!tg.group && tg.dst === 0;
  for (const p of earlier?.(tg) ?? []) {
    if (p.apci !== APCI_SECURE || !Array.isArray(p.data) || !Number.isInteger(p.tpci)) continue;
    const reqBroadcast = !!p.group && p.dst === 0;
    if (broadcast ? !reqBroadcast : p.src !== tg.dst || !(p.dst === tg.src || reqBroadcast)) continue;
    const tpdu = Uint8Array.from([p.tpci, 0xf1, ...p.data]);
    const h = peekSecure(tpdu);
    if (!h?.scf.valid || h.scf.service !== SAL.SYNC_REQ) continue;
    for (const key of candidates) {
      const r = openSyncReq({ key, src: p.src, dst: p.dst, group: !!p.group, eff: 0, tpdu });
      if (r.ok) { out.push(r.challenge); break; }
    }
  }
  return out;
}

export function openSecureTelegram(tg, keys, earlier = null) {
  if (!tg || tg.apci !== APCI_SECURE || !Number.isInteger(tg.tpci) || !Array.isArray(tg.data) || tg.kind === 'event') return tg;
  const tpdu = Uint8Array.from([tg.tpci, 0xf1, ...tg.data]);
  const head = peekSecure(tpdu);
  if (!head) return tg;
  const kind = SERVICE_OF[head.scf.service] ?? 'data';
  const secure = { status: 'noKey', kind, seq: head.seq ?? null, conf: head.scf.conf, tool: head.scf.tool };
  if (kind === 'syncReq' && head.serial?.some((x) => x)) secure.serial = serialText(head.serial);
  if (!head.scf.valid) return { ...tg, secure: { ...secure, status: 'error' } };
  const broadcast = !!tg.group && tg.dst === 0;
  const candidates = broadcast
    ? [...(keys?.tools.get(tg.src) ?? []), ...(kind === 'syncReq' ? [...(keys?.tools.values() ?? [])].flat() : [])]
    : tg.group
      ? (tg.dst && keys?.groups.get(tg.dst) ? [keys.groups.get(tg.dst)] : [])
      : [...(keys?.tools.get(tg.dst) ?? []), ...(keys?.tools.get(tg.src) ?? [])];
  if (!candidates.length) return { ...tg, secure };
  const base = { src: tg.src, dst: tg.dst, group: !!tg.group, eff: 0, tpdu };
  if (kind === 'syncRes') {
    for (const challenge of syncChallenges(tg, candidates, earlier)) {
      for (const key of candidates) {
        const r = openSyncRes({ key, ...base, challenge });
        if (r.ok) {
          const plain = plainCemi(tg.raw, [...tpdu.subarray(0, 3), ...challenge, ...seq6(r.remote), ...seq6(r.local), 0, 0, 0, 0]);
          return { ...tg, secure: { ...secure, status: 'ok', seq: r.remote, targetSeq: r.local, challenge: hexLower(challenge), ...(plain && { plain }) } };
        }
      }
    }
    return { ...tg, secure: { ...secure, status: 'unverified' } };
  }
  if (kind === 'syncReq') {
    let opened = null;
    for (const key of candidates) { const r = openSyncReq({ key, ...base }); if (r.ok) { opened = r; break; } }
    const plain = opened && plainCemi(tg.raw, [...tpdu.subarray(0, 3), ...seq6(opened.seq), ...opened.serial, ...opened.challenge, 0, 0, 0, 0]);
    return { ...tg, serviceName: opened ? 'SyncRequest' : tg.serviceName, secure: { ...secure, status: opened ? 'ok' : 'error', ...(plain && { plain }) } };
  }
  for (const key of candidates) {
    const r = openData({ key, ...base });
    if (!r.ok) continue;
    if (!r.padOk || !r.plainTpdu.length) return { ...tg, secure: { ...secure, status: 'error', seq: r.seq } };
    const plain = r.plainTpdu;
    const d = decodeTransport({ tpci: plain[0], apdu: plain.subarray(1), group: !!tg.group, dst: tg.dst });
    const plainFrame = plainCemi(tg.raw, plain);
    return {
      ...tg, tpci: plain[0], apci: d.apci, service: d.service, serviceName: d.serviceName, transport: tg.transport ?? d.transport, fields: d.fields, data: d.data, small: d.small,
      secure: { ...secure, status: 'ok', seq: r.seq, ...(plainFrame && { plain: plainFrame }) },
    };
  }
  return { ...tg, secure: { ...secure, status: 'error' } };
}

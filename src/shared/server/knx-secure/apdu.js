import { ccmEncrypt, ccmDecrypt, seqBytes, seqOf } from './crypto.js';

export const APCI_SECURE = 0x3f1;
export const SAL = { DATA: 0, SYNC_REQ: 2, SYNC_RES: 3 };
export const SYNC_ASDU_LENGTH = 1 + 6 + 6 + 6 + 4;
export const DATA_ASDU_MIN = 12;

export function parseScf(b) {
  const tool = (b & 0x80) !== 0;
  const sai = (b >> 4) & 0x07;
  const sbc = (b & 0x08) !== 0;
  const service = b & 0x07;
  const known = sai <= 1 && (service === SAL.DATA || service === SAL.SYNC_REQ || service === SAL.SYNC_RES);
  const valid = known && !(service !== SAL.DATA && sai !== 1);
  return { tool, sai, conf: sai === 1, sbc, service, valid };
}

export const makeScf = ({ tool = false, conf = true, sbc = false, service = SAL.DATA }) => (tool ? 0x80 : 0) | (conf ? 0x10 : 0) | (sbc ? 0x08 : 0) | (service & 0x07);

export const isSecureTpdu = (tpdu) => tpdu.length >= 2 && (tpdu[0] & 0x03) === 0x03 && tpdu[1] === 0xf1;
export const plainOf = (tpdu) => { const p = Uint8Array.from(tpdu); p[0] &= 0x03; return p; };
export const tpduOf = (tpci, p) => { const t = Uint8Array.from(p); t[0] = (tpci & 0xfc) | (p[0] & 0x03); return t; };
export const tpciApciOf = (tpci) => ((tpci & 0xfc) << 8) | APCI_SECURE;
export const atOf = ({ group = false, eff = 0 }) => (group ? 0x80 : 0) | (eff & 0x0f);

const secureHead = (tpci) => [(tpci & 0xfc) | 0x03, 0xf1];
const concat = (...parts) => { const n = parts.reduce((s, p) => s + p.length, 0); const out = new Uint8Array(n); let i = 0; for (const p of parts) { out.set(p, i); i += p.length; } return out; };

export function sealData({ key, seq, src, dst, group = false, eff = 0, tool = false, conf = true, sbc = false, plainTpdu }) {
  const tpci = plainTpdu[0] & 0xfc;
  const scf = makeScf({ tool, conf, sbc, service: SAL.DATA });
  const p = plainOf(plainTpdu);
  const nonce = seqBytes(seq);
  const base = { key, nonce, src, dst, at: atOf({ group, eff }), tpciApci: tpciApciOf(tpci) };
  if (conf) {
    const { c, mac } = ccmEncrypt({ ...base, a: Uint8Array.of(scf), p });
    return concat(secureHead(tpci), [scf], nonce, c, mac);
  }
  const { mac } = ccmEncrypt({ ...base, a: concat([scf], p) });
  return concat(secureHead(tpci), [scf], nonce, p, mac);
}

export function openData({ key, src, dst, group = false, eff = 0, tpdu }) {
  const asdu = tpdu.subarray(2);
  if (asdu.length < DATA_ASDU_MIN) return { ok: false, reason: 'length' };
  const scf = parseScf(asdu[0]);
  const tpci = tpdu[0] & 0xfc;
  const nonce = asdu.subarray(1, 7);
  const body = asdu.subarray(7, asdu.length - 4);
  const mac = asdu.subarray(asdu.length - 4);
  const base = { key, nonce, src, dst, at: atOf({ group, eff }), tpciApci: tpciApciOf(tpci) };
  const p = scf.conf ? ccmDecrypt({ ...base, a: Uint8Array.of(asdu[0]), c: body, mac }) : (ccmDecrypt({ ...base, a: concat([asdu[0]], body), mac }) && Uint8Array.from(body));
  if (!p) return { ok: false, reason: 'mac', seq: seqOf(nonce) };
  const padOk = p.length >= 1 && (p[0] & 0xfc) === 0;
  return { ok: true, scf, seq: seqOf(nonce), padOk, plainTpdu: p.length ? tpduOf(tpci, p) : new Uint8Array(0) };
}

export function sealSyncReq({ key, seq, src, dst, group = false, eff = 0, tpci = 0, tool = true, sbc = false, serial, challenge }) {
  const scf = makeScf({ tool, conf: true, sbc, service: SAL.SYNC_REQ });
  const nonce = seqBytes(seq);
  const { c, mac } = ccmEncrypt({ key, nonce, src, dst, at: atOf({ group, eff }), tpciApci: tpciApciOf(tpci), a: concat([scf], serial), p: challenge });
  return concat(secureHead(tpci), [scf], nonce, serial, c, mac);
}

export function openSyncReq({ key, src, dst, group = false, eff = 0, tpdu }) {
  const asdu = tpdu.subarray(2);
  if (asdu.length !== SYNC_ASDU_LENGTH) return { ok: false, reason: 'length' };
  const nonce = asdu.subarray(1, 7);
  const serial = Uint8Array.from(asdu.subarray(7, 13));
  const challenge = ccmDecrypt({ key, nonce, src, dst, at: atOf({ group, eff }), tpciApci: tpciApciOf(tpdu[0]), a: concat([asdu[0]], serial), c: asdu.subarray(13, 19), mac: asdu.subarray(19, 23) });
  if (!challenge) return { ok: false, reason: 'mac', seq: seqOf(nonce) };
  return { ok: true, scf: parseScf(asdu[0]), seq: seqOf(nonce), serial, challenge };
}

export function sealSyncRes({ key, random, src, dst, group = false, eff = 0, tpci = 0, tool = true, sbc = false, challenge, remote, local }) {
  const scf = makeScf({ tool, conf: true, sbc, service: SAL.SYNC_RES });
  const { c, mac } = ccmEncrypt({ key, nonce: random, src, dst, at: atOf({ group, eff }), tpciApci: tpciApciOf(tpci), a: Uint8Array.of(scf), p: concat(seqBytes(remote), seqBytes(local)) });
  const masked = Uint8Array.from(random, (r, i) => r ^ challenge[i]);
  return concat(secureHead(tpci), [scf], masked, c, mac);
}

export function openSyncRes({ key, src, dst, group = false, eff = 0, tpdu, challenge }) {
  const asdu = tpdu.subarray(2);
  if (asdu.length !== SYNC_ASDU_LENGTH) return { ok: false, reason: 'length' };
  const random = Uint8Array.from(asdu.subarray(1, 7), (x, i) => x ^ challenge[i]);
  const p = ccmDecrypt({ key, nonce: random, src, dst, at: atOf({ group, eff }), tpciApci: tpciApciOf(tpdu[0]), a: Uint8Array.of(asdu[0]), c: asdu.subarray(7, 19), mac: asdu.subarray(19, 23) });
  if (!p) return { ok: false, reason: 'mac' };
  return { ok: true, scf: parseScf(asdu[0]), random, remote: seqOf(p, 0), local: seqOf(p, 6) };
}

export function peekSecure(tpdu) {
  if (!isSecureTpdu(tpdu) || tpdu.length < 3) return null;
  const asdu = tpdu.subarray(2);
  const scf = parseScf(asdu[0]);
  const out = { scf };
  if (scf.service !== SAL.SYNC_RES && asdu.length >= 7) out.seq = seqOf(asdu, 1);
  if (scf.service === SAL.SYNC_REQ && asdu.length >= 13) out.serial = Uint8Array.from(asdu.subarray(7, 13));
  return out;
}

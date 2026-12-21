import { SAL, peekSecure, openData, openSyncReq, openSyncRes } from '../../bridge/server-secure.mjs';
import { fdskOf } from './fdsk.mjs';

export function goSecurity(object, goIndex) {
  const { raw } = object.goFlags(goIndex);
  if (raw === 0) return 'plain';
  if (raw === 0x01) return 'auth';
  if (raw === 0x03) return 'conf';
  return 'invalid';
}

export function sendGroupValue({ sal, src, ga, goIndex, tpdu, eff = 0 }) {
  const sec = goSecurity(sal.object, goIndex);
  if (sec === 'plain') return { tpdu: Uint8Array.from(tpdu), secured: false };
  if (sec === 'invalid') return { error: 'flags' };
  const r = sal.send({ src, dst: ga, group: true, mode: 'group', tpdu, conf: sec === 'conf', eff });
  return r.error ? r : { tpdu: r.tpdu, secured: true };
}

export function acceptGroupValue({ object, goIndex, result, src }) {
  if (result.kind !== 'plain' && result.kind !== 'data') return false;
  const got = result.kind === 'data' ? 0x01 | (result.conf ? 0x02 : 0) : 0;
  if (got === object.goFlags(goIndex).raw) return true;
  object.logFailure('access', { ia: src, seq: result.seq ?? 0 });
  return false;
}

export function createTelegramDecoder(devices) {
  const challenges = new Map();
  const list = () => devices() ?? [];
  const byIa = (ia) => list().filter((d) => d.ia === ia);

  function groupKeys(ga) {
    const keys = [];
    for (const d of list()) for (const i of d.object.groupIndexes()) if (d.gaOfIndex?.(i) === ga) keys.push(d.object.groupKey(i));
    return keys;
  }
  const toolKeysOf = (d) => [d.object.toolKeyActive(), d.object.fdsk?.() ?? fdskOf(d.object.serial)];
  function toolKeys({ src, dst, serial }) {
    let ds = [...byIa(dst), ...byIa(src)];
    if (serial && serial.some((b) => b !== 0)) ds = list().filter((d) => d.object.serial.every((b, i) => b === serial[i]));
    if (!ds.length) ds = list();
    return ds.flatMap(toolKeysOf);
  }
  function p2pKeys({ src, dst }) {
    const keys = [];
    for (const [me, peer] of [[dst, src], [src, dst]]) for (const d of byIa(me)) for (const p of d.object.p2pPartners()) if (p.ia === peer) keys.push(p.key);
    return keys;
  }

  function decode({ src, dst, group = false, tpdu, eff = 0 }) {
    const head = peekSecure(tpdu);
    if (!head) return null;
    const { scf } = head;
    const base = { secure: true, service: scf.service === SAL.DATA ? 'data' : scf.service === SAL.SYNC_REQ ? 'syncReq' : scf.service === SAL.SYNC_RES ? 'syncRes' : 'unknown', tool: scf.tool, conf: scf.conf, sbc: scf.sbc, seq: head.seq, known: false };
    if (!scf.valid) return base;
    if (scf.service === SAL.DATA) {
      const keys = group ? (scf.tool ? [] : groupKeys(dst)) : scf.tool ? toolKeys({ src, dst }) : p2pKeys({ src, dst });
      for (const key of keys) {
        const r = openData({ key, src, dst, group, eff, tpdu });
        if (r.ok) return { ...base, known: true, tpdu: r.plainTpdu };
      }
      return base;
    }
    if (scf.service === SAL.SYNC_REQ) {
      const keys = scf.tool ? toolKeys({ src, dst, serial: head.serial }) : p2pKeys({ src, dst });
      for (const key of keys) {
        const r = openSyncReq({ key, src, dst, group, eff, tpdu });
        if (!r.ok) continue;
        challenges.set(src, [{ challenge: r.challenge, key }, ...(challenges.get(src) ?? [])].slice(0, 8));
        return { ...base, known: true };
      }
      return base;
    }
    for (const { challenge, key } of dst === 0 ? [...challenges.values()].flat() : challenges.get(dst) ?? []) {
      const r = openSyncRes({ key, src, dst, group, eff, tpdu, challenge });
      if (r.ok) return { ...base, known: true, remote: r.remote, local: r.local };
    }
    return base;
  }
  return { decode };
}

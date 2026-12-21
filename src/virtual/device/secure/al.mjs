import { randomOctets, seqOf, SEQ_MAX } from '../../bridge/server-secure.mjs';
import { SAL, parseScf, isSecureTpdu, sealData, openData, sealSyncReq, openSyncReq, sealSyncRes, openSyncRes, SYNC_ASDU_LENGTH } from '../../bridge/server-secure.mjs';

export const SYNC_HOLD_MS = 1000;
export const SYNC_TIMEOUT_MS = 6000;
const P2P_MODES = new Set(['individual', 'connected']);
const GROUP_MODES = new Set(['group', 'tagGroup']);
const BROADCAST_MODES = new Set(['broadcast', 'systemBroadcast']);
const ZERO6 = new Uint8Array(6);
const frameGroup = (mode, group = false) => (mode ? GROUP_MODES.has(mode) || BROADCAST_MODES.has(mode) : !!group);

export function createSecureAl({ object, ia = null, gaIndexOf = () => 0, now = () => Date.now(), random = randomOctets, syncHoldMs = SYNC_HOLD_MS }) {
  const vol = { lastSyncAnswer: -Infinity, pending: [] };
  const drop = (reason, logged = null, ctx = null) => { if (logged) object.logFailure(logged, ctx ?? {}); return { kind: 'drop', reason, logged }; };
  const toolKind = () => (object.fdskActive ? 'fdsk' : 'tool');

  function keyFor({ tool, mode, peer, ga }) {
    if (tool) {
      if (GROUP_MODES.has(mode)) return { reason: 'tool-on-group', logged: 'access' };
      return { key: object.toolKeyActive(), kind: toolKind(), stored: object.toolSeq, store: (s) => object.setToolSeq(s) };
    }
    if (mode === 'group') {
      const gaIndex = gaIndexOf(ga);
      const key = gaIndex ? object.groupKey(gaIndex) : null;
      if (!key) return { reason: 'no-key' };
      const e = object.iaEntry(peer);
      return { key, kind: 'group', gaIndex, iaIndex: e?.index, stored: e?.lastValid, store: e ? (s) => object.setLastValid(e.index, s) : null };
    }
    if (mode === 'tagGroup') return { reason: 'no-key' };
    if (mode === 'systemBroadcast') return { reason: 'mode' };
    const e = object.iaEntry(peer);
    const key = e ? object.p2pKey(e.index) : null;
    if (!key) return { reason: 'unknown-sender' };
    return { key, kind: 'p2p', iaIndex: e.index, stored: e.lastValid, store: (s) => object.setLastValid(e.index, s) };
  }

  function receive({ src, dst, group = false, mode, tpdu, eff = 0, local = false }) {
    const m = mode ?? (group ? 'group' : 'individual');
    if (!isSecureTpdu(tpdu)) return { kind: 'plain', tpdu };
    if (tpdu.length < 3) return drop('length', 'crypto', { ia: src });
    const scf = parseScf(tpdu[2]);
    if (!scf.valid) return drop('scf');
    if (scf.service === SAL.DATA) return receiveData({ src, dst, group: frameGroup(m), mode: m, tpdu, eff, scf });
    if (GROUP_MODES.has(m)) return drop('mode');
    return scf.service === SAL.SYNC_REQ ? receiveSyncReq({ src, dst, mode: m, tpdu, scf, eff, local }) : receiveSyncRes({ src, dst, mode: m, tpdu, scf, eff });
  }

  function receiveData({ src, dst, group, mode, tpdu, eff, scf }) {
    const k = keyFor({ tool: scf.tool, mode, peer: src, ga: dst });
    if (!k.key) return drop(k.reason, k.logged ?? null, { ia: src });
    if (k.stored === undefined) return drop('unknown-sender');
    const asduLength = tpdu.length - 2;
    if (asduLength < 12) return drop('length', 'crypto', { ia: src });
    const seq = seqOf(tpdu, 3);
    const quiet = BROADCAST_MODES.has(mode);
    if (seq === k.stored) return drop('seq-repeat');
    if (seq < k.stored) return drop('seq-old', quiet ? null : 'seq', { ia: src, seq });
    const r = openData({ key: k.key, src, dst, group, eff, tpdu });
    if (!r.ok) return drop('mac', quiet ? null : 'crypto', { ia: src, seq });
    k.store(seq);
    if (!r.padOk) return drop('pad');
    return { kind: 'data', tpdu: r.plainTpdu, conf: scf.conf, tool: scf.tool, sbc: scf.sbc, seq, key: k.kind, iaIndex: k.iaIndex, gaIndex: k.gaIndex };
  }

  function receiveSyncReq({ src, dst, mode, tpdu, scf, eff = 0, local = false }) {
    if (now() - vol.lastSyncAnswer < syncHoldMs) return drop('sync-busy');
    if (tpdu.length - 2 !== SYNC_ASDU_LENGTH) return drop('length', 'crypto', { ia: src });
    const sn = tpdu.subarray(9, 15);
    const zero = sn.every((b) => b === 0);
    const own = sn.every((b, i) => b === object.serial[i]);
    if (P2P_MODES.has(mode) ? !(zero || own) : (zero || !own)) return drop('serial');
    const k = keyFor({ tool: scf.tool, mode, peer: src });
    if (!k.key) return drop(k.reason === 'tool-on-group' ? 'mode' : k.reason);
    const bc = BROADCAST_MODES.has(mode);
    const r = openSyncReq({ key: k.key, src, dst, group: bc, eff, tpdu });
    if (!r.ok) return drop('mac', 'crypto', { ia: src, seq: r.seq ?? 0 });
    const stored = Math.max(k.stored, r.seq - 1);
    if (stored !== k.stored) k.store(stored);
    vol.lastSyncAnswer = now();
    const rnd = Uint8Array.from(random(6));
    const me = local ? 0 : ia ? ia() : dst;
    const to = bc ? 0 : src;
    const seal = (tpci) => sealSyncRes({ key: k.key, random: rnd, src: me, dst: to, group: bc, tpci, tool: scf.tool, sbc: scf.sbc, challenge: r.challenge, remote: object.seqSend, local: Math.min(stored + 1, SEQ_MAX) });
    return { kind: 'syncReq', reply: { dst: to, peer: src, mode, tpdu: seal(tpdu[0] & 0xfc), seal } };
  }

  function receiveSyncRes({ src, dst, mode, tpdu, scf, eff = 0 }) {
    const t = now();
    vol.pending = vol.pending.filter((p) => t - p.at <= SYNC_TIMEOUT_MS);
    if (tpdu.length - 2 !== SYNC_ASDU_LENGTH) return drop('length', 'crypto', { ia: src });
    for (const p of vol.pending) {
      if (p.tool !== scf.tool) continue;
      const k = p.tool ? { key: object.toolKeyActive() } : keyFor({ tool: false, mode: 'individual', peer: src });
      if (!k.key) continue;
      const r = openSyncRes({ key: k.key, src, dst, group: BROADCAST_MODES.has(mode), eff, tpdu, challenge: p.challenge });
      if (!r.ok) continue;
      vol.pending = vol.pending.filter((x) => x !== p);
      if (!p.tool && k.store && r.remote - 1 > k.stored) k.store(r.remote - 1);
      object.raiseSeqSend(r.local);
      return { kind: 'syncRes', ok: true, remote: r.remote, local: r.local };
    }
    return drop(vol.pending.length ? 'mac' : 'no-pending', vol.pending.length ? 'crypto' : null, { ia: src });
  }

  function send({ src, dst, group = false, mode, tpdu, tool = false, conf = true, sbc = false, eff = 0 }) {
    const m = mode ?? (group ? 'group' : 'individual');
    if (object.seqExhausted) return { error: 'seq-exhausted' };
    const k = keyFor({ tool, mode: m, peer: dst, ga: dst });
    if (!k.key) return { error: k.reason === 'tool-on-group' || k.reason === 'mode' ? 'mode' : 'no-key' };
    const out = sealData({ key: k.key, seq: object.seqSend, src, dst, group: frameGroup(m), eff, tool, conf, sbc, plainTpdu: tpdu });
    object.advanceSeq();
    return { tpdu: out };
  }

  function syncRequest({ src, dst, mode = 'individual', tool = false, serial = ZERO6, tpci = 0, sbc = false }) {
    if (GROUP_MODES.has(mode)) return { error: 'mode' };
    const k = tool ? { key: object.toolKeyActive() } : keyFor({ tool: false, mode, peer: dst });
    if (!k.key) return { error: 'no-key' };
    const challenge = Uint8Array.from(random(6));
    const tpdu = sealSyncReq({ key: k.key, seq: object.seqSend, src, dst, group: BROADCAST_MODES.has(mode), tpci, tool, sbc, serial, challenge });
    vol.pending.push({ challenge, tool, at: now() });
    return { tpdu };
  }

  function resetVolatile() { vol.lastSyncAnswer = -Infinity; vol.pending = []; }

  return { object, receive, send, syncRequest, resetVolatile };
}

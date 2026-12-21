import { parseLData, buildLData } from '../../core/line-scan.js';
import { sealData, openData, sealSyncReq, openSyncRes, parseScf, isSecureTpdu, SAL } from './apdu.js';
import { randomOctets } from './crypto.js';

export const ETS_SEQ_EPOCH = Date.UTC(2018, 0, 5);
export const etsSequence = (now = Date.now()) => Math.max(1, now - ETS_SEQ_EPOCH);

export function serialOctets(serial) {
  if (typeof serial === 'string') {
    const hex = serial.replace(/[^0-9a-f]/gi, '');
    if (hex.length !== 12) throw new TypeError('Seriennummer braucht 6 Oktette');
    return Uint8Array.from({ length: 6 }, (_, i) => parseInt(hex.slice(i * 2, i * 2 + 2), 16));
  }
  if (!serial || serial.length !== 6) throw new TypeError('Seriennummer braucht 6 Oktette');
  return Uint8Array.from(serial);
}

function withTpdu(cemi, tpdu) {
  const o = 2 + cemi[1];
  const out = Uint8Array.from([...cemi.subarray(0, o + 6), tpdu.length - 1, ...tpdu]);
  out[o] = (out[o] & 0x7f) | (tpdu.length - 1 <= 15 ? 0x80 : 0);
  return out;
}
const tpduOfFrame = (f) => Uint8Array.from([f.tpci, ...f.apdu]);
const secureData = (t) => isSecureTpdu(t) && t.length >= 3 && parseScf(t[2]).service === SAL.DATA;

function tryOpen(f, keys, group = !!f.group) {
  const tpdu = tpduOfFrame(f);
  if (!secureData(tpdu)) return null;
  for (const key of keys) {
    const r = openData({ key, src: f.src, dst: f.dst, group, tpdu });
    if (r.ok && r.padOk && r.plainTpdu.length) return { plainTpdu: r.plainTpdu, seq: r.seq };
  }
  return null;
}
export function openSecureFrame(f, keys, { group = !!f.group } = {}) { return tryOpen(f, keys, group)?.plainTpdu ?? null; }
export function openSecureFrameSeq(f, keys, { group = !!f.group } = {}) { return tryOpen(f, keys, group); }

const wait = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

export function createSecureSession({ seq: minSeq = 0, now = Date.now, random = randomOctets } = {}) {
  let seq = Math.max(minSeq, etsSequence(now()));
  const next = () => { seq += 1; return seq; };
  const adopt = (got) => { if (got) seq = Math.max(seq, got.local - 1); return got; };

  function sealTpdu({ key, src, dst, plainTpdu, group = false, tool = true, conf = true, sbc = false }) {
    return sealData({ key, seq: next(), src, dst, group, tool, conf, sbc, plainTpdu });
  }

  async function syncBroadcast(link, { serial, key, system = true, waitMs = 1000 } = {}) {
    const challenge = Uint8Array.from(random(6));
    const tpdu = sealSyncReq({ key, seq, src: link.ia, dst: 0, group: true, tpci: 0, tool: true, sbc: true, serial: serialOctets(serial), challenge });
    const cemi = buildLData({ dst: 0, tpci: tpdu[0], apdu: tpdu.subarray(1), group: true, prio: 'system' });
    if (system) cemi[2] &= ~0x10;
    let got = null;
    const off = link.listen((c) => {
      const f = parseLData(c);
      if (!f || !f.group || f.dst !== 0 || got) return;
      const t = tpduOfFrame(f);
      if (!isSecureTpdu(t) || t.length < 3 || parseScf(t[2]).service !== SAL.SYNC_RES) return;
      const r = openSyncRes({ key, src: f.src, dst: 0, group: true, tpdu: t, challenge });
      if (r.ok) got = { remote: r.remote, local: r.local, from: f.src };
    });
    try {
      await link.send(cemi);
      const end = Date.now() + waitMs;
      while (!got && Date.now() < end) await wait(5);
    } finally { off(); }
    return adopt(got);
  }

  async function syncP2P(conn, { own, dst, key, serial = new Uint8Array(6), replyMs } = {}) {
    const challenge = Uint8Array.from(random(6));
    const sn = serialOctets(serial);
    let got = null;
    const build = (q) => {
      const tpci = q === null ? 0 : 0x40 | ((q & 15) << 2);
      const t = sealSyncReq({ key, seq, src: own, dst, group: false, tpci, tool: true, sbc: false, serial: sn, challenge });
      return buildLData({ dst, tpci: t[0], apdu: t.subarray(1) });
    };
    const match = (f) => {
      const t = tpduOfFrame(f);
      if (f.group || !isSecureTpdu(t) || t.length < 3 || parseScf(t[2]).service !== SAL.SYNC_RES) return false;
      const r = openSyncRes({ key, src: f.src, dst: f.dst, group: false, tpdu: t, challenge });
      if (!r.ok) return false;
      got = { remote: r.remote, local: r.local, from: f.src };
      return true;
    };
    const r = await conn.request(build, match, replyMs === undefined ? undefined : { replyMs });
    return r ? adopt(got) : null;
  }

  async function broadcast(link, apci, bytes, { key, system = true, sbc = true } = {}) {
    const plain = Uint8Array.from([(apci >> 8) & 3, apci & 0xff, ...bytes]);
    const t = sealTpdu({ key, src: link.ia, dst: 0, group: true, sbc, plainTpdu: plain });
    const cemi = buildLData({ dst: 0, tpci: t[0], apdu: t.subarray(1), group: true, prio: 'system' });
    if (system) cemi[2] &= ~0x10;
    await link.send(cemi);
  }

  function bind({ src, key, tool = true }) {
    let current = Uint8Array.from(key);
    let pending = null;
    let sealing = true;
    let minRemote = null;
    return {
      key: () => Uint8Array.from(current),
      setKey(k) { current = Uint8Array.from(k); },
      pendingKey(k) { pending = k ? Uint8Array.from(k) : null; },
      setRemote(n) { minRemote = n; },
      remote: () => minRemote,
      enable(on) { sealing = on !== false; },
      seal(cemi) {
        if (!sealing) return cemi;
        const f = parseLData(cemi);
        if (!f || (f.tpci & 0x80) || !f.apdu.length) return cemi;
        const t = sealTpdu({ key: current, src, dst: f.dst, group: f.group, tool, plainTpdu: tpduOfFrame(f) });
        return withTpdu(cemi, t);
      },
      open(cemi) {
        const f = parseLData(cemi);
        if (!f || f.kind !== 'ind' || (f.tpci & 0x80) || !secureData(tpduOfFrame(f))) return cemi;
        const r = tryOpen(f, pending ? [pending, current] : [current]);
        if (!r || (minRemote !== null && r.seq < minRemote)) return null;
        if (minRemote !== null) minRemote = r.seq + 1;
        return withTpdu(cemi, r.plainTpdu);
      },
    };
  }

  return {
    next, sealTpdu, syncBroadcast, syncP2P, broadcast, bind,
    get seq() { return seq; },
    set seq(v) { seq = v; },
  };
}

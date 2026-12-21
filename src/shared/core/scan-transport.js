import { parseLData, classify, linkFrames } from './scan-frames.js';
import { SCAN_TRANSPORT_TIMING } from './scan-transport-timing.js';
import { abortError } from './abort.js';
import { l2Duplicates } from './l2-duplicates.js';
import { hexText } from './hex.js';

export { SCAN_TRANSPORT_TIMING };

const asFrame = (x) => (x && typeof x === 'object' && 'tpci' in x && 'apdu' in x ? x : parseLData(x));

export function framesMatch(req, con) {
  const a = asFrame(req);
  const b = asFrame(con);
  if (!a || !b || a.dst !== b.dst || a.group !== b.group || a.tpci !== b.tpci || a.apdu.length !== b.apdu.length) return false;
  for (let i = 0; i < a.apdu.length; i++) if (a.apdu[i] !== b.apdu[i]) return false;
  return true;
}

export function createSendQueue({ link, allow = () => true, conMs = SCAN_TRANSPORT_TIMING.conMs, signal = null, now = () => Date.now() }) {
  const items = [];
  const idleWaiters = [];
  const confirms = link.confirms !== false;
  let busy = false;
  let current = null;
  let failure = null;

  const dups = l2Duplicates(link, now);
  const off = link.listen((cemi) => {
    const f = parseLData(cemi);
    if (f && !f.repeated) dups.note(f);
    if (!current) return;
    if (f && f.kind === 'con' && framesMatch(current.req, f)) current.settle({ ok: f.ok });
  });

  function pump() {
    while (!busy) {
      const it = items.shift();
      if (!it) { for (const r of idleWaiters.splice(0)) r(); return; }
      if (failure) { it.reject(failure); continue; }
      if (!it.force && signal?.aborted) { it.reject(abortError()); continue; }
      if (it.drop?.()) { it.resolve({ ok: null, dropped: true, sentAt: null }); continue; }
      busy = true;
      run(it);
    }
  }
  async function run(it) {
    let settle;
    const conP = new Promise((resolve) => { settle = resolve; });
    const timer = setTimeout(() => settle({ ok: null }), it.conMs ?? conMs);
    const finish = () => { clearTimeout(timer); current = null; busy = false; };
    current = { req: parseLData(it.cemi), settle };
    const sentAt = now();
    try {
      const sending = (async () => link.send(it.cemi))();
      let raced = false;
      sending.catch((e) => {
        if (!raced || failure) return;
        failure = e;
        for (const w of items.splice(0)) w.reject(e);
      });
      try { await Promise.race([sending, conP]); } finally { raced = true; }
    } catch (e) {
      finish();
      it.reject(e);
      pump();
      return;
    }
    const r = confirms ? await conP : { ok: null, unconfirmed: true };
    finish();
    it.resolve({ ...r, sentAt });
    pump();
  }

  return {
    link,
    get failure() { return failure; },
    async send(cemi, { urgent = false, force = false, conMs: own = null, drop = null } = {}) {
      if (!parseLData(cemi) || !allow(cemi)) throw new Error('Sendewarteschlange: dieser Rahmen ist nicht erlaubt');
      if (failure) throw failure;
      if (!force && signal?.aborted) throw abortError();
      return new Promise((resolve, reject) => {
        const it = { cemi, urgent, force, conMs: own, drop, resolve, reject };
        if (urgent) {
          let i = 0;
          while (i < items.length && items[i].urgent) i++;
          items.splice(i, 0, it);
        } else items.push(it);
        pump();
      });
    },
    idle: () => (!busy && !items.length ? Promise.resolve() : new Promise((resolve) => idleWaiters.push(resolve))),
    dispose: () => off?.(),
  };
}

const APCI_PROP_RESPONSE = 0x3d6;
const APCI_MEM_RESPONSE = 0x240;
export const responseKey = (c, f) => (c.apci === APCI_PROP_RESPONSE ? `p${f.apdu[1]}:${f.apdu[2]}` : (c.apci & 0x3c0) === APCI_MEM_RESPONSE ? `m${f.apdu[1]}:${f.apdu[2]}` : `a${c.apci}`);
export function noteResponse(conn, c, f) {
  const key = responseKey(c, f);
  const hex = hexText(f.apdu);
  const list = conn.seen.get(key) ?? [];
  if (list.some((x) => x.hex === hex)) return;
  list.push({ hex, apci: c.apci, apdu: Uint8Array.from(f.apdu) });
  conn.seen.set(key, list);
  if (list.length > 1) conn.conflict.responses = true;
}

export function createTlConnection({ ia, own, queue, timing = {}, now = () => Date.now(), signal = null, anyDestination = false, probeAfterDisconnect = false }) {
  if (!Number.isInteger(own) && !anyDestination) throw new RangeError('Verbindung ohne eigene Adresse (own) nicht möglich');
  const T = { ...SCAN_TRANSPORT_TIMING, ...timing };
  const conn = { ia, seq: 0, rcv: 0, closed: false, closedBy: null, opened: false, stray: 0, answers: 0, lastSentAt: null, seen: new Map(), conflict: { responses: false, disconnect: false }, l2Repeats: 0, stale: 0, dupAcks: 0 };
  let gen = 0;
  const dups = l2Duplicates(queue.link ?? queue, now);
  const pendingAcks = new Set();
  const sinks = new Set();
  const wakers = new Set();

  const rcvd = new Map();
  const dropIfClosed = () => { const g = gen; return () => g !== gen || (conn.closed && (conn.closedBy === 'self' || !probeAfterDisconnect)); };
  const dropAfterDeviceDisconnect = () => { const g = gen; return () => conn.closedBy === 'device' || g !== gen; };
  const transmit = async (cemi, opts) => { const r = await queue.send(cemi, opts); if (!r.dropped) conn.lastSentAt = r.sentAt ?? now(); return r; };
  const wake = () => { for (const w of [...wakers]) w(); };
  const waitUntil = (cond, ms) => new Promise((resolve, reject) => {
    if (cond()) { resolve(true); return; }
    let timer = null;
    const done = (v) => { wakers.delete(check); clearTimeout(timer); signal?.removeEventListener('abort', onAbort); resolve(v); };
    const check = () => { if (cond()) done(true); };
    const onAbort = () => { wakers.delete(check); clearTimeout(timer); reject(abortError()); };
    if (signal?.aborted) { reject(abortError()); return; }
    wakers.add(check);
    timer = setTimeout(() => done(false), ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
  const answer = (cemi, key, repeat = false) => {
    if (pendingAcks.has(key)) return;
    const e = rcvd.get(key);
    if (repeat && e && !e.failed && now() - e.t < T.ackDupMs) { conn.dupAcks++; return; }
    const entry = { t: now(), failed: false };
    rcvd.set(key, entry);
    pendingAcks.add(key);
    transmit(cemi, { urgent: true, drop: dropAfterDeviceDisconnect() }).then((r) => { if (!r.dropped && r.ok === false) entry.failed = true; }).catch(() => {}).finally(() => pendingAcks.delete(key));
  };

  function onFrame(f, c = f ? classify(f) : null) {
    if (!f || !c || f.kind !== 'ind' || f.group || f.src !== ia) return;
    if (!anyDestination && f.dst !== own) return;
    if (dups.isDuplicate(f, T.l2WindowMs)) { conn.l2Repeats++; return; }
    dups.note(f);
    if (c.type !== 'data' && c.type !== 'unnumbered' && f.apdu.length) return;
    if (!conn.opened) return;
    let skip = false;
    if (c.type === 'disconnect') {
      if (!conn.closed) {
        conn.closed = true;
        conn.closedBy = 'device';
      }
    } else if (c.type === 'data') {
      if (conn.closed && conn.closedBy === 'device') conn.conflict.disconnect = true;
      noteResponse(conn, c, f);
      if (conn.closed) skip = conn.closedBy === 'self';
      else if (c.seq === conn.rcv) { conn.rcv = (conn.rcv + 1) & 15; answer(linkFrames.ack(ia, c.seq), `ack${c.seq}`); }
      else if (c.seq === ((conn.rcv - 1) & 15)) { skip = true; answer(linkFrames.ack(ia, c.seq), `ack${c.seq}`, true); }
      else { skip = true; answer(linkFrames.nak(ia, c.seq), `nak${c.seq}`); }
    }
    for (const s of [...sinks]) s(f, c, skip);
    wake();
  }

  async function connect() {
    gen++; rcvd.clear(); conn.seq = 0; conn.rcv = 0; conn.closed = false; conn.closedBy = null; conn.opened = true;
    let r;
    try { r = await transmit(linkFrames.connect(ia), T.connectConMs ? { conMs: T.connectConMs } : undefined); } catch (e) { conn.opened = false; throw e; }
    if (r.ok === false) conn.opened = false;
    return r;
  }

  async function request(build, match, { replyMs = T.replyMs, ackMs = T.ackMs, repeats = T.repeats, onNoAck = null, onCon = null, early = true } = {}) {
    if (conn.closed || !conn.opened) return null;
    const my = conn.seq;
    const frame = build(my);
    const st = { ack: false, nak: false, disc: false, reply: null, early: null };
    let conOk = false;
    const sink = (f, c, skip) => {
      if (c.type === 'disconnect') st.disc = true;
      else if (c.type === 'ack') { if (c.seq === my) st.ack = true; else conn.stray++; }
      else if (c.type === 'nak') { if (c.seq === my) st.nak = true; else conn.stray++; }
      else if (c.type === 'data' && match && !skip && !st.reply && match(f, c)) {
        if (st.ack || st.disc) st.reply = { f, c };
        else if (early) st.early ??= { f, c };
        else conn.stale++;
      }
    };
    sinks.add(sink);
    try {
      let accepted = false;
      for (let attempt = 0; attempt <= repeats && !accepted && !st.disc; attempt++) {
        st.nak = false;
        const r = await transmit(frame, { drop: dropIfClosed() });
        if (r.dropped) return null;
        conOk = r.ok === true;
        try { onCon?.(conOk); } catch { }
        if (r.ok !== false) await waitUntil(() => st.ack || st.nak || st.disc, ackMs);
        accepted = st.ack;
      }
      if (!accepted) { try { onNoAck?.(conOk); } catch { } }
      if (!accepted && !st.disc) { await close(); return null; }
      if (accepted) conn.seq = (conn.seq + 1) & 15;
      if (accepted && !match) return { f: null, c: null };
      st.reply ??= st.early;
      if (accepted && !st.reply && !st.disc) await waitUntil(() => !!st.reply || st.disc, replyMs);
      if (!st.reply && st.disc) await waitUntil(() => !!st.reply, T.graceMs);
      if (!st.reply) return null;
      conn.answers++;
      return st.reply;
    } finally { sinks.delete(sink); }
  }

  async function close() {
    if (conn.closed) return;
    conn.closed = true;
    conn.closedBy = 'self';
    try {
      await transmit(linkFrames.disconnect(ia), { urgent: true, force: true });
    } catch { }
  }

  return Object.assign(conn, { connect, request, onFrame, close });
}

export function createSlots(n) {
  const max = Math.max(1, Math.floor(n) || 1);
  let active = 0;
  const waiting = [];
  let front = 0;
  const idleWaiters = [];
  const flush = () => { if (!active && !waiting.length) for (const r of idleWaiters.splice(0)) r(); };
  return {
    get active() { return active; },
    tryAcquire() { if (active >= max || waiting.length) return false; active++; return true; },
    acquire() {
      if (this.tryAcquire()) return Promise.resolve();
      return new Promise((resolve) => waiting.push(resolve));
    },
    take(ms = Infinity, signal = null, { front: first = false } = {}) {
      if (signal?.aborted) return Promise.reject(abortError());
      if (this.tryAcquire()) return Promise.resolve(true);
      return new Promise((resolve, reject) => {
        let timer = null;
        const cleanup = () => { clearTimeout(timer); signal?.removeEventListener('abort', onAbort); };
        const entry = () => { cleanup(); resolve(true); };
        const leave = () => { const i = waiting.indexOf(entry); if (i >= 0) { waiting.splice(i, 1); if (i < front) front--; } flush(); };
        const onAbort = () => { leave(); cleanup(); reject(abortError()); };
        if (first) waiting.splice(front++, 0, entry); else waiting.push(entry);
        if (Number.isFinite(ms)) timer = setTimeout(() => { leave(); cleanup(); resolve(false); }, ms);
        signal?.addEventListener('abort', onAbort, { once: true });
      });
    },
    release() {
      if (!active) return;
      const next = waiting.shift();
      if (next && front) front--;
      if (next) next(); else active--;
      flush();
    },
    idle: () => (!active && !waiting.length ? Promise.resolve() : new Promise((resolve) => idleWaiters.push(resolve))),
  };
}

import { parseLData, classify } from '../bridge/editor-core.mjs';
import { serviceName } from './log.mjs';
import { installBidir } from './rf-bidir.mjs';

const TPCI_DISCONNECT = 0x81;
const COPY_GAP_MS = 7;
const L2_REPEAT_GAP_MS = 10;
const REPEAT_BIT = 0x20;

export function createTransport(dev, { emit }) {
  const { clock, T } = dev;
  const bidir = installBidir(dev);
  let conn = null;
  const l2Queue = [];
  let l2Busy = false;
  let chain = Promise.resolve();
  const used = { dropFirst: false, nakked: false, answered: false, replyDropped: new Set(), nakSeen: new Set(), ackDropped: new Set(), data: 0, writes: 0 };

  const frame = (dst, tpci, apdu = [], group = false, hops = dev.hopCount(), system = false) => Uint8Array.from([0x29, 0, (apdu.length > 15 ? 0x30 : 0xb0) & (system ? ~0x10 : 0xff), (group ? 0x80 : 0) | ((hops & 7) << 4), dev.ia >> 8, dev.ia & 0xff, dst >> 8, dst & 0xff, apdu.length, tpci, ...apdu]);
  const ctrl = (dst, tpci) => frame(dst, tpci);
  const ack = (dst, seq) => ctrl(dst, 0xc2 | (seq << 2));
  const nak = (dst, seq) => ctrl(dst, 0xc3 | (seq << 2));
  const apduOf = (r) => [r.apci & 0xff, ...r.bytes];
  const sc = () => dev.secureCore ?? null;
  const SECURE_APCI = 0x3f1;
  const tpduOf = (f) => Uint8Array.from([f.tpci, ...f.apdu]);
  const effOf = (cemi) => cemi[2 + cemi[1] + 1] & 0x0f;
  const innerApci = (t) => ((t[0] & 3) << 8) | (t[1] ?? 0);
  function outTpdu(r, tpci, dst, mode) {
    if (r.raw) return r.raw(tpci);
    const tpdu = Uint8Array.from([tpci | ((r.apci >> 8) & 3), ...apduOf(r)]);
    return r.how ? sc()?.seal({ dst, mode, tpdu, how: r.how }) ?? null : tpdu;
  }

  function send(cemi, { lose = false, delay = 0, side = null, guard = null } = {}) {
    const entry = dev.log.add('tx', cemi, { device: dev.label(), dropped: lose || undefined });
    if (lose) return entry;
    const o = side ? { side } : undefined;
    const out = [cemi];
    const repeats = Math.min(3, Math.max(0, Math.trunc(dev.faults.l2Repeats ?? 0)));
    for (let i = 1; i <= repeats; i++) {
      const again = Uint8Array.from(cemi);
      again[2 + again[1]] &= ~REPEAT_BIT;
      dev.log.add('tx', again, { device: dev.label(), repeat: i });
      out.push(again);
    }
    const later = (fn) => clock.later(() => { if (!guard || guard()) fn(); }, delay);
    if (out.length === 1) { if (delay > 0) later(() => emit(cemi, o)); else emit(cemi, o); return entry; }
    const group = { out, o };
    if (delay > 0) later(() => l2Enqueue(group)); else l2Enqueue(group);
    return entry;
  }
  function l2Enqueue(group) { l2Queue.push(group); l2Pump(); }
  function l2Pump() {
    if (l2Busy) return;
    const g = l2Queue.shift();
    if (!g) return;
    l2Busy = true;
    const run = (release) => {
      let i = 0;
      const step = () => {
        emit(g.out[i++], g.o);
        if (i < g.out.length) clock.later(step, L2_REPEAT_GAP_MS); else { release(); l2Busy = false; l2Pump(); }
      };
      step();
    };
    const port = dev.port;
    if (typeof port?.acquire === 'function') port.acquire(run); else run(() => {});
  }
  function sendAck(dst, seq) {
    const copies = Math.max(1, Math.trunc(dev.faults.ackCopies ?? 1));
    const delay = dev.faults.ackDelayMs ?? 0;
    for (let i = 0; i < copies; i++) send(ack(dst, seq), { delay: delay + i * COPY_GAP_MS });
  }

  const clearConnTimers = () => { clock.cancel(conn.timer); if (conn.out) clock.cancel(conn.out.timer); };
  function close() {
    if (!conn) return;
    clearConnTimers();
    conn = null;
    dev.onDisconnect();
  }
  function touch() {
    clock.cancel(conn.timer);
    conn.timer = clock.later(() => {
      if (!conn) return;
      const peer = conn.peer;
      close();
      if (dev.faults.lostDisconnects > 0) { dev.faults.lostDisconnects--; return; }
      send(ctrl(peer, TPCI_DISCONNECT));
    }, T.connectionTimeoutMs);
  }
  function open(peer) {
    conn = { peer, rcv: 0, snd: 0, out: null, queue: [], timer: null };
    dev.onConnect();
    touch();
  }
  const hangUp = () => { const peer = conn.peer; close(); send(ctrl(peer, TPCI_DISCONNECT)); };

  function transmit(out) {
    const delay = dev.faults.replyDelayMs ?? 0;
    const mine = conn;
    const guard = () => conn === mine;
    send(out.cemi, { lose: out.lose && out.tries === 0, delay, guard });
    if (out.tries === 0 && !(out.lose)) {
      for (let i = 1; i <= Math.trunc(dev.faults.replyCopies ?? 0); i++) send(out.cemi, { delay: delay + i * COPY_GAP_MS, guard });
    }
    out.timer = clock.later(() => {
      if (!conn || conn.out !== out) return;
      if (out.tries >= T.repeats) { hangUp(); return; }
      out.tries++;
      touch();
      transmit(out);
    }, T.ackTimeoutMs + delay);
  }
  function pump() {
    if (!conn || conn.out || !conn.queue.length) return;
    const it = conn.queue.shift();
    const seq = conn.snd;
    const tpdu = outTpdu(it.r, 0x40 | (seq << 2), conn.peer, 'connected');
    if (!tpdu) { pump(); return; }
    conn.snd = (conn.snd + 1) & 15;
    conn.out = { seq, tries: 0, timer: null, lose: it.lose, cemi: frame(conn.peer, tpdu[0], tpdu.subarray(1)) };
    touch();
    transmit(conn.out);
  }
  const withheld = (req) => { const w = dev.faults.noReplyWhen; return typeof w === 'function' && !!w(req); };
  const silenced = (apci) => { const n = dev.faults.noReply; return n === true || (n && (n.has(apci) || n.has(serviceName(apci)))); };

  function reply(r, requestApci, forceLose = false) {
    if (silenced(requestApci)) return;
    const d = dev.faults.dropReplyOnce;
    const lose = forceLose || !!d && (d === true || d.has(requestApci)) && !used.replyDropped.has(requestApci);
    if (lose && !forceLose) used.replyDropped.add(requestApci);
    conn.queue.push({ r, lose });
    pump();
  }

  function process(f, c, loseReply = false) {
    const mine = conn;
    chain = chain.then(async () => {
      if (conn !== mine || dev.offline) return;
      let req = { apci: c.apci, apdu: f.apdu, src: f.src, connected: true, way: 'connected' };
      let how = null;
      if (sc() && c.apci === SECURE_APCI) {
        const u = sc().unwrap({ src: f.src, dst: f.dst, mode: 'connected', tpdu: tpduOf(f) });
        if (u.kind === 'sync') { reply({ apci: SECURE_APCI, bytes: [], raw: u.reply.seal }, c.apci); return; }
        if (u.kind !== 'data') return;
        req = { apci: innerApci(u.tpdu), apdu: u.tpdu.subarray(1), src: f.src, connected: true, way: 'connected', client: u.client, conf: u.conf };
        how = u.how;
      }
      const res = dev.serve(req);
      if (!res) return;
      if (res.delayMs) await new Promise((resolve) => { clock.later(resolve, res.delayMs); });
      if (conn !== mine || dev.offline) return;
      if (!withheld(req)) for (const r of res.replies ?? []) reply(how ? { ...r, how } : r, req.apci, loseReply);
      sendBroadcasts(res, req.apci);
      if (res.after) { await new Promise((resolve) => { setImmediate(resolve); }); res.after(); }
    }).catch((e) => { dev.log.error = e; });
  }

  const isMemoryWrite = (apci) => (apci & 0x3c0) === 0x280 || apci === 0x1fb || apci === 0x2c2;
  function swallows(c) {
    const s = dev.faults.swallow;
    if (!s || !isMemoryWrite(c.apci)) return false;
    used.writes++;
    return used.writes >= s.from && used.writes < s.from + s.count;
  }

  const style = () => dev.faults.style ?? 3;
  function stray(f) {
    if (dev.faults.notConnected || (!conn && style() === 1)) send(ctrl(f.src, TPCI_DISCONNECT));
  }
  function onData(f, c) {
    if (dev.faults.notConnected || !conn || conn.peer !== f.src) { stray(f); return; }
    touch();
    if (dev.faults.dropFirstData && !used.dropFirst) { used.dropFirst = true; return; }
    if (dev.faults.answerOnce) { if (used.answered) return; used.answered = true; }
    if (dev.faults.disconnectAfter !== undefined && used.data >= dev.faults.disconnectAfter && c.seq === conn.rcv) {
      dev.faults.disconnectAfter = undefined;
      hangUp();
      return;
    }
    if (dev.faults.nakOnce && !used.nakked) { used.nakked = true; send(nak(f.src, c.seq)); return; }
    if (dev.faults.nakAt?.has(c.seq) && !used.nakSeen.has(c.seq)) { used.nakSeen.add(c.seq); send(nak(f.src, c.seq)); return; }
    const repeat = c.seq === ((conn.rcv - 1) & 15);
    const lostAck = (c.seq === conn.rcv || repeat) && swallows(c);
    if (c.seq !== conn.rcv) {
      if (repeat) { if (lostAck) send(ack(f.src, c.seq), { lose: true }); else sendAck(f.src, c.seq); }
      else send(nak(f.src, c.seq));
      return;
    }
    conn.rcv = (conn.rcv + 1) & 15;
    used.data++;
    if (lostAck) send(ack(f.src, c.seq), { lose: true });
    else if (dev.faults.dropAck?.has(c.seq) && !used.ackDropped.has(c.seq)) used.ackDropped.add(c.seq);
    else if (dev.faults.restartNoAck && c.apci === 0x380) { }
    else sendAck(f.src, c.seq);
    process(f, c, lostAck);
  }

  function sendAnswers(res, dst, group, mode = group ? 'broadcast' : 'individual') {
    for (const r of res?.replies ?? []) {
      if (silenced(r.requestApci ?? 0)) continue;
      const tpdu = outTpdu(r, 0x00, dst, mode);
      if (tpdu) send(frame(dst, tpdu[0], tpdu.subarray(1), group, r.hops ?? dev.hopCount(), !!r.system || mode === 'systemBroadcast'));
    }
    sendBroadcasts(res, res?.replies?.[0]?.requestApci ?? 0);
  }
  function sendLoose(r) { sendAnswers({ replies: [r] }, 0, true, 'systemBroadcast'); }
  function sendBroadcasts(res, requestApci) {
    if (!res?.broadcasts?.length || silenced(requestApci)) return;
    for (const b of res?.broadcasts ?? []) {
      const tpdu = outTpdu(b, 0x00, 0, 'broadcast');
      if (tpdu) send(frame(0, tpdu[0], tpdu.subarray(1), true, dev.hopCount(), false), { side: b.side });
    }
  }
  function unwrapLoose(f, cemi, mode) {
    const u = sc().unwrap({ src: f.src, dst: f.dst, mode, tpdu: tpduOf(f), eff: effOf(cemi) });
    if (u.kind === 'sync') return { sync: u.reply };
    if (u.kind !== 'data') return null;
    return { req: { apci: innerApci(u.tpdu), apdu: u.tpdu.subarray(1), src: f.src, way: mode, client: u.client, conf: u.conf }, how: u.how };
  }

  function receive(cemi) {
    if (dev.offline || dev.faults.silent || dev.rf?.unidir) return false;
    const f = parseLData(cemi);
    if (!f || f.kind !== 'req') return false;
    if (f.src === dev.ia) dev.noteOwnSource?.();
    if (f.apdu.length > dev.maxApdu) return false;
    if (dev.faults.dropExtended && f.apdu.length > 15) return false;
    const c = classify(f);
    if (f.group && f.dst !== 0) {
      if (!sc() || c.type !== 'unnumbered' || !sc().receiveGroup({ src: f.src, dst: f.dst, tpdu: tpduOf(f), eff: effOf(cemi) })) return false;
      dev.log.add('rx', cemi, { device: dev.label() });
      return true;
    }
    if (f.group) {
      if (c.type !== 'unnumbered' || c.apci === null) return false;
      dev.log.add('rx', cemi, { device: dev.label() });
      const mode = cemi[2 + cemi[1]] & 0x10 ? 'broadcast' : 'systemBroadcast';
      if (sc() && c.apci === SECURE_APCI) {
        const u = unwrapLoose(f, cemi, mode);
        if (u?.sync) send(frame(0, u.sync.tpdu[0], u.sync.tpdu.subarray(1), true, dev.hopCount(), mode === 'systemBroadcast'));
        if (!u?.req) return true;
        const res = dev.serveBroadcast(u.req.apci, u.req.apdu, u.req);
        for (const r of [...(res?.replies ?? []), ...(res?.deferred ?? [])]) { r.requestApci = u.req.apci; r.how = u.how; }
        sendAnswers(res, 0, true, mode);
        return true;
      }
      const res = dev.serveBroadcast(c.apci, f.apdu, { src: f.src, way: mode });
      for (const r of [...(res?.replies ?? []), ...(res?.deferred ?? [])]) r.requestApci = c.apci;
      sendAnswers(res, 0, true);
      return true;
    }
    if (f.dst !== dev.ia) return false;
    bidir?.addressed();
    if (c.type === 'connect' && dev.faults.notConnected) return false;
    dev.log.add('rx', cemi, { device: dev.label() });
    switch (c.type) {
      case 'connect':
        if (conn) {
          if (conn.peer !== f.src) { if (style() !== 2) send(ctrl(f.src, TPCI_DISCONNECT)); break; }
          if (style() === 1) { hangUp(); break; }
          if (style() !== 'reconnect') break;
          close();
        }
        open(f.src);
        break;
      case 'disconnect':
        if (conn && conn.peer === f.src) close();
        break;
      case 'ack': {
        if (!conn || conn.peer !== f.src) { stray(f); break; }
        if (!conn.out) { if (style() === 1 || style() === 2) hangUp(); break; }
        if (conn.out.seq === c.seq) { touch(); clock.cancel(conn.out.timer); conn.out = null; pump(); } else if (style() !== 2) hangUp();
        break;
      }
      case 'nak': {
        if (!conn || conn.peer !== f.src) { stray(f); break; }
        const expected = c.seq === (conn.out ? conn.out.seq : conn.snd);
        if (!conn.out) { if (expected ? style() !== 2 : style() !== 3 && style() !== 'reconnect') hangUp(); break; }
        if (expected) {
          touch();
          clock.cancel(conn.out.timer);
          if (conn.out.tries >= T.repeats) hangUp(); else { conn.out.tries++; transmit(conn.out); }
        } else if (style() === 1) hangUp();
        break;
      }
      case 'data':
        onData(f, c);
        break;
      default:
        if (!(f.tpci & 0x80) && c.apci !== null) {
          if (sc() && c.apci === SECURE_APCI) {
            const u = unwrapLoose(f, cemi, 'individual');
            if (u?.sync) send(frame(f.src, u.sync.tpdu[0], u.sync.tpdu.subarray(1)));
            if (u?.req) {
              const res = dev.serve({ ...u.req, connected: false });
              for (const r of res?.replies ?? []) { r.requestApci = u.req.apci; r.how = u.how; }
              sendAnswers(res, f.src, false);
              if (res?.after) { const after = res.after; setImmediate(() => after()); }
            }
            break;
          }
          const res = dev.serve({ apci: c.apci, apdu: f.apdu, src: f.src, connected: false, way: 'individual' });
          for (const r of res?.replies ?? []) r.requestApci = c.apci;
          sendAnswers(res, f.src, false);
        }
    }
    return true;
  }

  function sendGroup(ga, data = [0], { small = data.length === 1 && data[0] < 0x40 } = {}) {
    if (dev.offline || !dev.powered) return null;
    let tpdu = Uint8Array.from([0x00, ...(small ? [0x80 | (data[0] & 0x3f)] : [0x80, ...data])]);
    if (sc()) {
      const r = sc().sealGroup(ga, tpdu);
      if (!r) return null;
      tpdu = r.tpdu;
    }
    return sendGroupTpdu(ga, tpdu);
  }
  function sendGroupTpdu(ga, tpdu) {
    if (dev.offline || !dev.powered) return null;
    const cemi = Uint8Array.from([0x29, 0, tpdu.length - 1 > 15 ? 0x3c : 0xbc, 0x80 | ((dev.hopCount() & 7) << 4), dev.ia >> 8, dev.ia & 0xff, ga >> 8, ga & 0xff, tpdu.length - 1, ...tpdu]);
    send(cemi);
    return cemi;
  }

  const locals = new Set();
  function openLocal({ deliver }) {
    const link = { open: true, chain: Promise.resolve() };
    locals.add(link);
    dev.onConnect();
    const out = (r, how, connected) => {
      const tpdu = Uint8Array.from([(r.apci >> 8) & 3, ...apduOf(r)]);
      const sealed = how ? sc()?.seal({ src: 0, dst: 0, mode: connected ? 'connected' : 'individual', tpdu, how }) ?? null : tpdu;
      if (sealed) deliver(sealed, { connected });
    };
    function request(raw, { connected }) {
      const t = Uint8Array.from(raw);
      if (!link.open || t.length < 2 || (t[0] & 0xfc)) return;
      if (t.length - 1 > dev.maxApdu) return;
      link.chain = link.chain.then(async () => {
        if (!link.open || dev.offline || dev.faults.silent) return;
        const apci = innerApci(t);
        const mode = connected ? 'connected' : 'individual';
        let req = { apci, apdu: t.subarray(1), src: 0, connected, local: true, way: mode };
        let how = null;
        if (sc() && apci === SECURE_APCI) {
          const u = sc().unwrap({ src: 0, dst: 0, mode, tpdu: t, local: true });
          if (u.kind === 'sync') { deliver(u.reply.tpdu, { connected }); return; }
          if (u.kind !== 'data') return;
          req = { apci: innerApci(u.tpdu), apdu: u.tpdu.subarray(1), src: 0, connected, local: true, way: mode, client: u.client, conf: u.conf };
          how = u.how;
        }
        const res = dev.serve(req);
        if (!res) return;
        if (res.delayMs) await new Promise((resolve) => { clock.later(resolve, res.delayMs); });
        if (!link.open || dev.offline) return;
        if (!silenced(req.apci)) for (const r of res.replies ?? []) out(r, how, connected);
        sendBroadcasts(res, req.apci);
        if (res.after) { await new Promise((resolve) => { setImmediate(resolve); }); res.after(); }
      }).catch((e) => { dev.log.error = e; });
    }
    return {
      request,
      close() { if (!link.open) return; link.open = false; locals.delete(link); dev.onDisconnect({ local: true }); },
      get open() { return link.open; },
    };
  }

  return {
    receive, sendGroup, sendGroupTpdu, openLocal, sendLoose,
    setStoerungen({ swallow, disconnectAfter, replyDelayMs } = {}) {
      const f = dev.faults;
      delete f.swallow; delete f.disconnectAfter; delete f.replyDelayMs;
      if (swallow) f.swallow = { from: swallow.from, count: swallow.count };
      if (disconnectAfter !== undefined && disconnectAfter !== null) f.disconnectAfter = disconnectAfter;
      if (replyDelayMs !== undefined && replyDelayMs !== null) f.replyDelayMs = replyDelayMs;
      used.data = 0; used.writes = 0;
    },
    get connected() { return !!conn; },
    get peer() { return conn?.peer ?? null; },
    get localOpen() { return locals.size > 0; },
    closeAll({ disconnect = true } = {}) { if (!conn) return; if (disconnect) hangUp(); else close(); },
    stop() { if (conn) clearConnTimers(); },
  };
}

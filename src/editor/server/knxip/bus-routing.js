import { KNXIP_MULTICAST, KNXIP_PORT, parseFrame, iaText, routingBindAddress } from '../../../shared/core/knxip.js';
import { TUNNEL_SERVICE as S, buildRoutingIndication, buildRoutingSystemBroadcast } from '../../../shared/core/knxip-tunnel.js';
import { parseCemi } from '../../../shared/core/cemi.js';
import { parseLData } from '../../../shared/core/line-scan.js';
import { isSystemBroadcast } from '../../../shared/core/mgmt-frames.js';
import { busmonFromCemi } from '../../core/busmonitor.js';
import { echoHash, isEcho, gateDelay, noteSent, routingControl, toIndication, indSource, SVC_ROUTING_BUSY, SVC_ROUTING_LOST } from '../../../shared/core/knxip-routing.js';
import { BusError, wait, bind, sendTo, closeSocket } from './bus-util.js';
import { attachSecureRouting, openSecure } from './bus-routing-secure.js';

export const routingCardKey = (tg) => (tg.group && tg.group !== KNXIP_MULTICAST ? `${tg.key}@${tg.group}` : tg.key);

export function createRoutingLink({ busmon, T, createSocket, routingSeen, routingKey, routingConfirmed, logConn, logFrame, record, recordBusmonRaw, passive = null, attach, drop = null }) {
  async function open(tg, opts = {}) {
    const group = tg.group || KNXIP_MULTICAST;
    const socket = createSocket({ type: 'udp4', reuseAddr: true });
    let conn = null;
    const lostSocket = (why, soft) => { if (conn?.ready && !conn.closing) drop?.(conn, 'closed', why, soft); };
    socket.on('error', () => lostSocket('socket', true));
    socket.on('close', () => lostSocket('socket', false));
    try {
      await bind(socket, KNXIP_PORT, routingBindAddress(group));
      socket.addMembership(group, tg.address);
      socket.setMulticastInterface(tg.address);
      socket.setMulticastLoopback(true);
    } catch (e) { closeSocket(socket); throw new BusError('bind', String(e?.message ?? e)); }
    const c = { ...tg, group, socket, ready: true, ia: null, card: routingSeen.card(routingCardKey(tg)), openedAt: Date.now(), lost: 0, listeners: new Set(), errListeners: new Set() };
    const key = 'key' in opts ? opts.key : typeof routingKey === 'function' ? routingKey(tg) : null;
    if (key) attachSecureRouting(c, key, { socket, busmon: typeof passive === 'function' ? () => busmon || passive(c) : busmon, group });
    conn = c;
    socket.on('message', (msg) => onMessage(c, msg));
    attach(c);
    activate(c);
    logConn('opened', c, { interface: tg.address });
  }

  function activate(c) {
    if (!c?.secure || busmon || c.secureActive || (typeof passive === 'function' && passive(c))) return;
    c.secureActive = true;
    c.secure.start();
  }
  function passivate(c) { if (c?.secure && typeof passive === 'function' && passive(c)) c.secureActive = false; }

  function onMessage(c, msg) {
    const card = c.card;
    let raw = new Uint8Array(msg);
    if (c.secure) { raw = openSecure(c, raw, { logConn, routingConfirmed }); if (!raw) return; }
    const f = parseFrame(raw);
    if (!f) return;
    const t = Date.now();
    if (f.service === SVC_ROUTING_BUSY || f.service === SVC_ROUTING_LOST) {
      const ctl = routingControl(card, f, raw, t);
      if (ctl) c.lost += ctl.lost;
      logConn(f.service === SVC_ROUTING_BUSY ? 'routing-busy' : 'routing-lost', c, ctl ? { lost: ctl.lost } : {});
      return;
    }
    if (f.service !== S.ROUTING_INDICATION && f.service !== S.ROUTING_SYSTEM_BROADCAST) return;
    const echo = isEcho(card, echoHash(raw), t);
    const src = indSource(f.body);
    if (!echo && src !== null) {
      card.seen.set(src, t);
      if (card.own?.ia === src || card.conflicts.has(src) || [...c.errListeners].some((x) => x.ia === src)) {
        if (card.own?.ia === src) card.own = null;
        if (!card.conflicts.has(src)) { card.conflicts.set(src, { err: new BusError('addressInUse', iaText(src)), ts: t }); logConn('address-in-use', c, { ia: iaText(src) }); }
        const { err } = card.conflicts.get(src);
        for (const x of [...c.errListeners]) if (x.ia === src) { c.errListeners.delete(x); try { x.fn(err); } catch { } }
      }
    }
    if (busmonFromCemi(f.body)) recordBusmonRaw(f.body, c);
    if (busmon) return;
    if (echo) return;
    logFrame(c, 'in', f.body);
    for (const fn of [...c.listeners]) { try { fn(f.body); } catch { } }
    const tg = parseCemi(f.body);
    if (tg && tg.kind === 'ind') record(tg, 'in', c);
  }

  function datagram(c, dg, guard = null, logCemi = null) {
    const card = c.card;
    const job = card.chain.then(async () => {
      for (;;) {
        if (!c.ready) throw new BusError('closed');
        guard?.();
        const ms = gateDelay(card, T.routingGapMs);
        if (ms <= 0) break;
        await wait(ms);
      }
      const wrap = c.secure && ((dg[2] << 8) | dg[3]) !== S.ROUTING_SYSTEM_BROADCAST;
      if (wrap && !c.synced) { await Promise.race([c.syncWait, wait(T.routingSyncMs)]); c.synced = true; guard?.(); if (!c.ready) throw new BusError('closed'); }
      card.gate.lastTx = Date.now();
      noteSent(card, echoHash(dg));
      if (logCemi) logFrame(c, 'out', logCemi);
      await sendTo(c.socket, wrap ? c.secure.wrap(dg) : dg, KNXIP_PORT, c.group);
      if (wrap) { const inner = dg.subarray(6); if (busmonFromCemi(inner)) recordBusmonRaw(inner, c); }
    });
    card.chain = job.catch(() => {});
    return job;
  }
  const conflictGuard = (c, ia) => () => { const x = c.card.conflicts.get(ia); if (x) throw x.err; };
  function send(c, cemi, src, guard = null, log = false) {
    const f = parseLData(cemi);
    if (!f || f.kind !== 'req') return Promise.reject(new BusError('frameNotAllowed'));
    const ind = toIndication(cemi, src);
    return datagram(c, isSystemBroadcast(ind) ? buildRoutingSystemBroadcast(ind) : buildRoutingIndication(ind), guard, log ? ind : null);
  }

  return { open, datagram, send, conflictGuard, activate, passivate };
}

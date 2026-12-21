import dgram from 'node:dgram';
import { randomBytes } from 'node:crypto';
import { KNXIP_MULTICAST, KNXIP_PORT, routingBindAddress, parseFrame, iaText, routingInterfaces, routingSecuredBySearch } from '../../shared/core/knxip.js';
import { TUNNEL_SERVICE as S, buildRoutingIndication, buildRoutingSystemBroadcast } from '../../shared/core/knxip-tunnel.js';
import { ROUTING_SOURCE } from '../../shared/core/cemi.js';
import { parseLData, linkFrames } from '../../shared/core/line-scan.js';
import { isSystemBroadcast } from '../../shared/core/mgmt-frames.js';
import { pickBackbone, backboneOf } from '../../shared/core/routing-address.js';
import { createRoutingSeen, liveSeen, ownOf, noteSent, echoHash, isEcho, gateDelay, routingControl, toIndication, indSource, SVC_ROUTING_BUSY, SVC_ROUTING_LOST } from '../../shared/core/knxip-routing.js';
import { createSecureRouting, SERVICE as SECURE_SERVICE } from '../../shared/server/knx-secure/ip-secure-routing.js';
import { TunnelError } from './tunnel-link.mjs';

export const ROUTING_LINK_TIMING = { routingGapMs: 20, routingListenMs: 1500, routingProbeMs: 700, routingSyncMs: 3000 };
export const ROUTING_APDU = 254;

const sharedSeen = createRoutingSeen({ fixed: (key) => { try { return fixedOwn?.(String(key).replace(/@[^@]*$/, '')) ?? null; } catch { return null; } } });
let fixedOwn = null;
export function setFixedRoutingOwn(fn) { fixedOwn = typeof fn === 'function' ? fn : null; }

const wait = (ms) => new Promise((r) => { setTimeout(r, ms); });
const abortError = () => Object.assign(new Error('Abgebrochen'), { name: 'AbortError' });
const sleep = (ms, signal) => new Promise((resolve, reject) => {
  if (signal?.aborted) { reject(abortError()); return; }
  const timer = setTimeout(() => { signal?.removeEventListener('abort', onAbort); resolve(); }, ms);
  const onAbort = () => { clearTimeout(timer); reject(abortError()); };
  signal?.addEventListener('abort', onAbort, { once: true });
});

export function routingKeysWithoutKey(result, keyOf, openOf = null) {
  try { if (openOf?.()) return []; } catch { }
  let key = null;
  try { key = keyOf?.() ?? null; } catch { key = null; }
  return key ? [] : routingInterfaces(result).filter((i) => routingSecuredBySearch(result, i)).map((i) => `routing:${i.name}`);
}

export async function openRoutingLink({ target, createSocket = (o) => dgram.createSocket(o), timing = {}, routingSeen = sharedSeen, routingKey = null, routingOpen = null, reserved = null, signal = null } = {}) {
  if (!target || target.kind !== 'routing') throw new TunnelError('none');
  const T = { ...ROUTING_LINK_TIMING, ...timing };
  let key = null;
  let open = false;
  try { open = Boolean(routingOpen?.()); } catch { open = false; }
  if (target.secured && !open) {
    try { key = routingKey?.() ?? null; } catch { key = null; }
    if (!key) throw new TunnelError('routingKeyMissing');
  }
  const group = target.multicast || KNXIP_MULTICAST;
  const socket = createSocket({ type: 'udp4', reuseAddr: true });
  socket.on('error', () => {});
  let socketClosed = false;
  const closeSocket = () => { if (socketClosed) return; socketClosed = true; try { socket.close(); } catch { } };
  try {
    await new Promise((resolve, reject) => {
      socket.once('error', reject);
      socket.bind({ port: KNXIP_PORT, address: routingBindAddress(group), exclusive: false }, () => { socket.removeListener('error', reject); resolve(); });
    });
    socket.addMembership(group, target.address);
    socket.setMulticastInterface(target.address);
    socket.setMulticastLoopback(true);
  } catch (e) { closeSocket(); throw new TunnelError('bind', String(e?.message ?? e)); }

  const card = routingSeen.card(group !== KNXIP_MULTICAST ? `${target.key}@${group}` : target.key);
  const listeners = new Set();
  const errListeners = new Set();
  const abort = new AbortController();
  const c = { ready: true, synced: false, lost: 0, openedAt: Date.now(), own: null, secure: null, syncDone: null, syncWait: null };
  const sendTo = (buf) => new Promise((resolve, reject) => { socket.send(Buffer.from(buf), KNXIP_PORT, group, (e) => (e ? reject(e) : resolve())); });

  if (key) {
    c.syncWait = new Promise((resolve) => { c.syncDone = () => { c.synced = true; resolve(); }; });
    c.secure = createSecureRouting({ key, serial: randomBytes(6), send: (d) => { sendTo(d).catch(() => {}); }, params: () => ({}), timers: { setTimeout: (...a) => setTimeout(...a), clearTimeout: (h) => clearTimeout(h) } });
  }

  function drop(code = 'closed', detail = '') {
    if (!c.ready) return;
    c.ready = false;
    abort.abort();
    c.secure?.stop();
    for (const fn of [...errListeners]) { try { fn(new TunnelError(code, detail)); } catch { } }
    errListeners.clear();
    listeners.clear();
    closeSocket();
  }

  function openSecure(raw) {
    const svc = raw.length >= 4 ? (raw[2] << 8) | raw[3] : 0;
    if (svc === SECURE_SERVICE.WRAPPER || svc === SECURE_SERVICE.TIMER_NOTIFY) {
      if (c.secure.isOwn(raw)) return null;
      const r = c.secure.receive(raw);
      if (r.kind === 'drop') return null;
      if (r.event !== 'E04') c.syncDone?.();
      return r.kind === 'frame' ? r.frame : null;
    }
    if (svc === S.ROUTING_INDICATION) return null;
    if (svc === S.ROUTING_SYSTEM_BROADCAST) return isSystemBroadcast(raw.subarray(6)) ? raw : null;
    return raw;
  }

  socket.on('message', (msg) => {
    if (!c.ready) return;
    let raw = new Uint8Array(msg);
    if (c.secure) { raw = openSecure(raw); if (!raw) return; }
    const f = parseFrame(raw);
    if (!f) return;
    const t = Date.now();
    if (f.service === SVC_ROUTING_BUSY || f.service === SVC_ROUTING_LOST) {
      const ctl = routingControl(card, f, raw, t);
      if (ctl) c.lost += ctl.lost;
      return;
    }
    if (f.service !== S.ROUTING_INDICATION && f.service !== S.ROUTING_SYSTEM_BROADCAST) return;
    const echo = isEcho(card, echoHash(raw), t);
    const src = indSource(f.body);
    if (!echo && src !== null) {
      card.seen.set(src, t);
      if (c.own !== null && src === c.own) {
        if (card.own?.ia === src) card.own = null;
        card.conflicts.set(src, { ts: t });
        drop('addressInUse', iaText(src));
        return;
      }
    }
    if (echo) return;
    for (const fn of [...listeners]) { try { fn(f.body); } catch { } }
  });
  if (c.secure) c.secure.start();

  function datagram(data, guard = null) {
    const job = card.chain.then(async () => {
      for (;;) {
        if (!c.ready) throw new TunnelError('closed');
        guard?.();
        const ms = gateDelay(card, T.routingGapMs);
        if (ms <= 0) break;
        await wait(ms);
      }
      const wrap = c.secure && ((data[2] << 8) | data[3]) !== S.ROUTING_SYSTEM_BROADCAST;
      if (wrap && !c.synced) { await Promise.race([c.syncWait, wait(T.routingSyncMs)]); c.synced = true; guard?.(); if (!c.ready) throw new TunnelError('closed'); }
      card.gate.lastTx = Date.now();
      noteSent(card, echoHash(data));
      try { await sendTo(wrap ? c.secure.wrap(data) : data); } catch (e) { throw new TunnelError('connect', String(e?.message ?? e)); }
    });
    card.chain = job.catch(() => {});
    return job;
  }
  function routingSend(cemi, src, guard = null) {
    const f = parseLData(cemi);
    if (!f || f.kind !== 'req') return Promise.reject(new TunnelError('frameNotAllowed'));
    const ind = toIndication(cemi, src);
    return datagram(isSystemBroadcast(ind) ? buildRoutingSystemBroadcast(ind) : buildRoutingIndication(ind), guard);
  }

  async function probeAddress(ia, sig) {
    const started = Date.now();
    const hit = () => (card.seen.get(ia) ?? 0) >= started;
    try {
      await routingSend(linkFrames.connect(ia), ROUTING_SOURCE);
      await routingSend(linkFrames.deviceDescriptorRead(ia, 0), ROUTING_SOURCE);
      const end = Date.now() + T.routingProbeMs;
      while (!hit() && Date.now() < end) await sleep(Math.min(10, Math.max(1, end - Date.now())), sig);
    } finally {
      await routingSend(linkFrames.disconnect(ia), ROUTING_SOURCE).catch(() => {});
    }
    return hit();
  }

  async function useFixed(ia) {
    if (ownOf(card) === ia && !card.conflicts.has(ia)) { card.own.ts = Date.now(); return ia; }
    const listen = c.openedAt + T.routingListenMs - Date.now();
    if (listen > 0) await sleep(listen, abort.signal);
    if (liveSeen(card).includes(ia) || await probeAddress(ia, abort.signal)) throw new TunnelError('addressInUse', iaText(ia));
    card.conflicts.delete(ia);
    card.own = { ia, ts: Date.now() };
    return ia;
  }

  async function chooseOwn() {
    const fixed = card.fixed?.() ?? null;
    if (fixed !== null) return useFixed(fixed);
    const res = (() => { try { return reserved?.() ?? null; } catch { return null; } })();
    const taken = () => new Set([...backboneOf(res), ...backboneOf(liveSeen(card))]);
    const cached = ownOf(card);
    if (cached !== null) {
      if (!taken().has(cached) && !card.conflicts.has(cached)) { card.own.ts = Date.now(); return cached; }
      card.own = null;
    }
    const listen = c.openedAt + T.routingListenMs - Date.now();
    if (listen > 0) await sleep(listen, abort.signal);
    let ia;
    try {
      ia = await pickBackbone({ reserved: [...backboneOf(res)], seen: liveSeen(card), probe: (x) => probeAddress(x, abort.signal), signal: abort.signal });
    } catch (e) {
      if (e?.code === 'noFreeAddress') throw new TunnelError('noFreeAddress');
      if (e?.name === 'AbortError') throw new TunnelError('closed');
      throw e;
    }
    card.conflicts.delete(ia);
    card.own = { ia, ts: Date.now() };
    return ia;
  }

  const onAbort = () => drop('closed');
  signal?.addEventListener('abort', onAbort, { once: true });
  let own;
  try {
    if (signal?.aborted) throw new TunnelError('closed');
    own = await chooseOwn();
  } catch (e) {
    c.ready = false;
    abort.abort();
    c.secure?.stop();
    closeSocket();
    signal?.removeEventListener('abort', onAbort);
    throw e instanceof TunnelError ? e : new TunnelError('connect', String(e?.message ?? e));
  }
  c.own = own;
  const conflict = () => { const x = card.conflicts.get(own); if (x) throw new TunnelError('addressInUse', iaText(own)); };

  const link = {
    ia: own, confirms: false, routing: true, maxApdu: ROUTING_APDU, maxApduVia: 'ip', interfaceIa: null, endpoint: null, routers: [...(target.routers ?? [])],
    send(cemi) {
      if (!c.ready) return Promise.reject(new TunnelError('closed'));
      if (card.own?.ia === own) card.own.ts = Date.now();
      return routingSend(cemi, own, conflict);
    },
    listen(fn, onError) {
      listeners.add(fn);
      if (typeof onError === 'function') {
        errListeners.add(onError);
        if (!c.ready) setImmediate(() => { if (errListeners.delete(onError)) { try { onError(new TunnelError('closed')); } catch { } } });
      }
      return () => { listeners.delete(fn); if (typeof onError === 'function') errListeners.delete(onError); };
    },
    stats: () => ({ lost: c.lost }),
  };

  async function close() {
    signal?.removeEventListener('abort', onAbort);
    if (!c.ready) return;
    c.ready = false;
    abort.abort();
    c.secure?.stop();
    errListeners.clear();
    listeners.clear();
    closeSocket();
  }

  return { link, close, isOpen: () => c.ready };
}

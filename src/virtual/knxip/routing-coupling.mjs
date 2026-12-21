import dgram from 'node:dgram';
import {
  buildFrame, parseFrame, parseLData, KNXIP_MULTICAST, KNXIP_PORT, createRoutingSeen, noteSent, echoHash, isEcho, routingControl, gateDelay, SVC_ROUTING_BUSY, SVC_ROUTING_LOST,
} from '../bridge/editor-core.mjs';
import { blockedBy, joinable } from './search-listener.mjs';
import { describeFrame } from './frame-info.mjs';
import { SECURE_SERVICE, parseWrapper } from './secure-crypto.mjs';
import { routingDomain } from './secure-routing.mjs';
import { createSecureDomain } from './secure-routing-sync.mjs';

export const SVC_ROUTING_INDICATION = 0x0530;
export const SVC_ROUTING_SYSTEM_BROADCAST = 0x0533;
const isSystemBroadcast = (c) => c.length > 9 && (c[2 + c[1]] & 0x10) === 0 && (c[3 + c[1]] & 0x80) !== 0 && c[6 + c[1]] === 0 && c[7 + c[1]] === 0;
function systemBroadcastOk(c, l) {
  if (!isSystemBroadcast(c)) return false;
  const apci = l.apdu?.length ? ((l.tpci & 3) << 8) | l.apdu[0] : -1;
  return apci !== 0x3f1 || (l.apdu.length > 1 && (l.apdu[1] & 0x08) !== 0);
}
export const OUT_PER_SECOND = 50;
export const IN_PER_SECOND = 100;
export const OUT_QUEUE_MAX = 100;
export const IN_QUEUE_MAX = 32;
export const IN_BUSY_AT = 10;
export const BUSY_WAIT_MS = 100;
const clampTw = (v) => Math.min(100, Math.max(20, Number.isFinite(v) ? v : BUSY_WAIT_MS));
export const MULTICAST_TTL = 16;
export const LOG_MAX = 5000;
const OWN_CTL_MS = 2000;
export const BRIDGE_SERIAL = Uint8Array.from([0x00, 0xfa, 0xbb, 0x00, 0x00, 0x01]);

export async function startRoutingCoupling({
  interface: address, bus, participants = () => [], port = KNXIP_PORT, group = KNXIP_MULTICAST, createSocket = null, env = process.env,
  maxPerSecond = OUT_PER_SECOND, sendLimit = true, inPerSecond = IN_PER_SECOND, outQueueMax = OUT_QUEUE_MAX, inQueueMax = IN_QUEUE_MAX, busyAt = IN_BUSY_AT,
  now = () => Date.now(), timers = { setTimeout, clearTimeout }, random = Math.random, onLog = null, mcTimers = null, accepts = null, backboneKey = null,
} = {}) {
  const info = { coupled: false, interface: address ?? null, port, group };
  const off = (reason, extra = {}) => ({ ...info, reason, ...extra, stats: () => null, ipLogSince: () => ({ entries: [], last: 0 }), stop: async () => {} });
  const by = blockedBy(env);
  if (by && createSocket?.fake !== true) return off('tests', { env: by });
  if (!joinable(address)) return off('interface');
  if (!bus || typeof bus.observe !== 'function' || typeof bus.inject !== 'function') return off('bus');

  const socket = (createSocket ?? ((o) => dgram.createSocket(o)))({ type: 'udp4', reuseAddr: true });
  socket.on('error', () => { });
  try {
    await new Promise((resolve, reject) => {
      socket.once('error', reject);
      socket.bind({ port, address: '0.0.0.0', exclusive: false }, () => { socket.removeListener('error', reject); resolve(); });
    });
    socket.setMulticastInterface(address);
    socket.setMulticastTTL(MULTICAST_TTL);
    socket.setMulticastLoopback(true);
    socket.addMembership(group, address);
  } catch (e) {
    try { socket.close(); } catch { }
    return off('error', { error: { code: e?.code ?? null, message: String(e?.message ?? e) } });
  }

  const seen = createRoutingSeen({ random });
  const card = seen.card(`routing:${address}`);
  const fixedGap = Math.max(1, Math.ceil(1000 / maxPerSecond));
  const gapNow = () => ((typeof sendLimit === 'function' ? sendLimit() : sendLimit) === false ? 0 : fixedGap);
  const inGap = Math.max(1, Math.ceil(1000 / inPerSecond));
  const stats = { out: 0, in: 0, echo: 0, invalid: 0, filteredIn: 0, droppedOut: 0, droppedIn: 0, busyRx: 0, lostRx: 0, lostMessagesRx: 0, busyTx: 0, lostTx: 0, sendErrors: 0,
    wrapped: 0, unwrapped: 0, outdated: 0, secureInvalid: 0, ignoredPlain: 0, noDomain: 0, notifyTx: 0, notifyRx: 0, internalErrors: 0 };
  const since = now();
  let stopped = false;
  const inbox = [];
  let inTimer = null;
  let lastOutTx = -Infinity;
  const ownCtl = [];
  const arm = (fn, ms) => { const h = timers.setTimeout(fn, ms); h?.unref?.(); return h; };
  const BRIDGE = { id: 'bridge', kind: 'bridge', tw: () => BUSY_WAIT_MS };
  const states = new Map();
  const stateOf = (p) => {
    let st = states.get(p.id);
    if (!st) { st = { p, domain: null, card: p === BRIDGE ? card : seen.card(`routing:${address}:${p.id}`), out: [], outTimer: null, lastBusyTx: -Infinity, lostPending: 0, lostTimer: null }; states.set(p.id, st); }
    st.p = p;
    return st;
  };
  const bridgeState = stateOf(BRIDGE);
  const listParticipants = () => { try { return participants() ?? []; } catch { return []; } };
  const senders = () => { const list = listParticipants().map(stateOf); return list.length ? list : [bridgeState]; };

  const bridgeKeyOf = () => { try { const k = typeof backboneKey === 'function' ? backboneKey() : backboneKey; return k?.length === 16 ? Uint8Array.from(k) : null; } catch { return null; } };
  const KEYED = {
    id: 'bridge-key', kind: 'bridge', serial: BRIDGE_SERIAL,
    secure: () => { const k = bridgeKeyOf(); return k ? { routingSecured: () => true, backboneKey: () => k, latencyTolerance: () => 2000, syncLatencyFraction: () => 0x1a } : null; },
  };
  let bridgeDomainId = null;
  const domains = new Map();
  let openActive = true;
  let powerUp = true;
  const serialOf = (p) => { try { const s = typeof p?.serial === 'function' ? p.serial() : p?.serial; return s?.length === 6 ? Uint8Array.from(s) : new Uint8Array(6); } catch { return new Uint8Array(6); } };
  const secureOf = (p) => { try { return p?.secure?.() ?? null; } catch { return null; } };
  const domainIdOf = (p) => { try { return routingDomain(secureOf(p), group); } catch { return secureOf(p)?.routingSecured?.() === false ? null : undefined; } };
  function refreshDomains() {
    if (stopped) return;
    const list = listParticipants();
    const leads = new Map();
    const keyed = KEYED.secure();
    bridgeDomainId = keyed ? routingDomain(keyed, group) : null;
    bridgeState.domain = bridgeDomainId;
    if (bridgeDomainId) leads.set(bridgeDomainId, KEYED);
    openActive = list.length === 0 && !bridgeDomainId;
    for (const p of list) {
      const st = stateOf(p);
      st.domain = domainIdOf(p);
      if (st.domain === null) openActive = true;
      else if (st.domain !== undefined && !leads.has(st.domain)) leads.set(st.domain, p);
    }
    for (const [id, d] of domains) if (!leads.has(id)) { d.stop(); domains.delete(id); mcTimers?.delete?.(id); }
    for (const [id, p] of leads) {
      let d = domains.get(id);
      if (!d) {
        const holder = { p };
        d = createSecureDomain({
          id, key: secureOf(p).backboneKey(), now, timers, random, powerUp, resume: mcTimers?.get?.(id) ?? null, check: refreshDomains,
          onTimer: (v) => mcTimers?.persist?.(id, v),
          serial: () => serialOf(holder.p),
          params: () => { const c = secureOf(holder.p); return { latency: c?.latencyTolerance?.() ?? 2000, fraction: c?.syncLatencyFraction?.() ?? 0x1a }; },
          send: (buf) => { if (stopped) return; sendRaw(buf); stats.notifyTx++; record('tx', buf, groupAddress); },
        });
        d.holder = holder;
        domains.set(id, d);
        d.start();
      }
      d.holder.p = p;
    }
    powerUp = false;
  }
  function bridgeDomain(meta) {
    if (meta?.domain) return domains.has(meta.domain) ? meta.domain : undefined;
    if (bridgeDomainId) return bridgeDomainId;
    if (openActive) return null;
    return domains.size === 1 ? [...domains.keys()][0] : undefined;
  }
  function sealed(datagram, domain, p) {
    if (domain === null) return datagram;
    if (domain === undefined) return null;
    const d = domains.get(domain);
    return d ? d.wrap(datagram, serialOf(p === BRIDGE ? d.holder.p : p)) : null;
  }

  const ipLog = [];
  let seq = 0;
  function record(dir, buf, remote, note = null) {
    const d = describeFrame(buf);
    const entry = { n: ++seq, time: now(), dir, proto: 'udp', service: d.service, name: d.name, len: buf.length, info: d.info, supported: true, remote, ...(note ? { note } : {}) };
    ipLog.push(entry);
    if (ipLog.length > LOG_MAX) ipLog.splice(0, ipLog.length - LOG_MAX);
    try { onLog?.(entry); } catch { }
    return entry;
  }
  const groupAddress = `${group}:${port}`;

  function sendRaw(datagram) {
    try { socket.send(datagram, port, group, (err) => { if (err) stats.sendErrors++; }); } catch { stats.sendErrors++; }
  }
  function pumpOut(st) {
    st.outTimer = null;
    while (!stopped && st.out.length) {
      const gap = gapNow();
      const t = now();
      const rate = lastOutTx + gap - t;
      const gated = Math.max(gateDelay(st.card, gap, t), rate);
      const i = gated > 0 ? Math.max(0, st.out.findIndex((x) => x.system)) : 0;
      const wait = st.out[i].system ? rate : gated;
      if (wait > 0) { st.outTimer = arm(() => pumpOut(st), Math.ceil(wait)); return; }
      const { frame, domain, system } = st.out.splice(i, 1)[0];
      const datagram = sealed(frame, domain, st.p);
      if (!datagram) { stats.noDomain++; record('event', frame, groupAddress, 'discarded: secured routing domain gone (never sent in plain)'); continue; }
      if (domain) stats.wrapped++; else noteSent(card, echoHash(datagram), t);
      if (!system) st.card.gate.lastTx = t;
      lastOutTx = t;
      sendRaw(datagram);
      stats.out++;
      try { st.p.onTransmitToIp?.(); } catch { }
      record('tx', datagram, groupAddress, domain ? wrappedNote(frame) : null);
    }
  }
  const wrappedNote = (frame) => { const d = describeFrame(frame); return `secured (backbone key): ${d.name}${d.info ? ` ${d.info}` : ''}`; };
  function enqueueOut(st, frame, domain = null, system = false) {
    if (st.out.length >= outQueueMax) {
      stats.droppedOut++;
      try { st.p.onOverflowToIp?.(); } catch { }
      record('event', frame, groupAddress, 'discarded: queue to the real bus full');
      return;
    }
    st.out.push({ frame, domain, system });
    if (!st.outTimer) st.outTimer = arm(() => pumpOut(st), 0);
  }
  const ownerOf = (f, meta) => {
    for (const p of listParticipants()) { try { if (p.owns?.(f, meta)) return stateOf(p); } catch { } }
    return bridgeState;
  };
  const stopObserving = bus.observe((cemi, meta = {}) => {
    if (stopped) return;
    const f = parseLData(cemi);
    if (!f || f.kind === 'con') return;
    if ('by' in meta && meta.by === null) return;
    const ind = Uint8Array.from(cemi);
    ind[0] = 0x29;
    refreshDomains();
    const st = ownerOf(f, meta);
    const system = isSystemBroadcast(ind);
    const domain = system ? null : st === bridgeState ? bridgeDomain(meta) : st.domain;
    const frame = buildFrame(system ? SVC_ROUTING_SYSTEM_BROADCAST : SVC_ROUTING_INDICATION, ind);
    if (domain === undefined) { stats.noDomain++; record('event', frame, groupAddress, 'discarded: no secured routing domain for this frame (never sent in plain)'); return; }
    enqueueOut(st, frame, domain, system);
  });

  function sendControl(service, body, st = bridgeState) {
    const plain = buildFrame(service, body);
    const datagram = sealed(plain, st.domain, st.p);
    if (!datagram) return;
    if (!st.domain) {
      ownCtl.push({ hash: echoHash(datagram), ts: now() });
      if (ownCtl.length > 64) ownCtl.shift();
    } else stats.wrapped++;
    sendRaw(datagram);
    record('tx', datagram, groupAddress, st.domain ? wrappedNote(plain) : null);
  }
  function maybeBusy(st) {
    const t = now();
    const tw = clampTw(st.p.tw?.());
    if (t - st.lastBusyTx < tw) return;
    st.lastBusyTx = t;
    stats.busyTx++;
    sendControl(SVC_ROUTING_BUSY, Uint8Array.from([6, 0, tw >> 8, tw & 0xff, 0, 0]), st);
  }
  function flushLost(st) {
    st.lostTimer = null;
    if (stopped || !st.lostPending) return;
    const n = Math.min(st.lostPending, 0xffff);
    st.lostPending = 0;
    stats.lostTx++;
    sendControl(SVC_ROUTING_LOST, Uint8Array.from([4, 0, n >> 8, n & 0xff]), st);
  }
  function pumpIn() {
    inTimer = null;
    if (stopped || !inbox.length) return;
    const { cemi, domain, system } = inbox.shift();
    const req = Uint8Array.from(cemi);
    req[0] = 0x11;
    stats.in++;
    const meta = system ? { by: null, system: true } : { by: null, ...(domain ? { domain } : {}), ...(isSystemBroadcast(req) ? { system: false } : {}) };
    try { bus.inject(req, meta); } catch { }
    if (inbox.length) inTimer = arm(pumpIn, inGap);
  }
  function enqueueIn(cemi, domain = null, system = false) {
    if (system && inbox.length >= inQueueMax) { stats.droppedIn++; return; }
    if (inbox.length >= inQueueMax) {
      stats.droppedIn++;
      for (const st of senders()) {
        st.lostPending++;
        try { st.p.onOverflowToKnx?.(); } catch { }
        st.lostTimer ??= arm(() => flushLost(st), clampTw(st.p.tw?.()));
      }
      return;
    }
    inbox.push({ cemi: Uint8Array.from(cemi), domain, system });
    if (!system && inbox.length >= busyAt) for (const st of senders()) maybeBusy(st);
    if (!inTimer) inTimer = arm(pumpIn, 0);
  }

  function control(f, raw, t, remote, domain, logRaw = raw) {
    let r = null;
    for (const st of states.values()) if (st !== bridgeState && st.domain === domain) { const x = routingControl(st.card, f, raw, t); r ??= x; }
    if (domain === bridgeState.domain) r = routingControl(card, f, raw, t);
    if (!r) return;
    if (r.applied) { if (f.service === SVC_ROUTING_BUSY) stats.busyRx++; else { stats.lostRx++; stats.lostMessagesRx += r.lost; } }
    record('rx', logRaw, remote, r.applied ? 'sending paused (flow control)' : (domain ? wrappedNote(raw) : null));
  }
  function wanted(cemi, domain) {
    const fn = accepts ?? (typeof bus.wants === 'function' ? (c, m) => bus.wants(c, m) : null);
    if (!fn) return true;
    try { return fn(Uint8Array.from(cemi), { domain }) !== false; } catch { return true; }
  }
  function routed(f, remote, domain, logRaw) {
    const cemi = f.body;
    const l = cemi.length >= 2 && cemi[0] === 0x29 ? parseLData(cemi) : null;
    if (!l) { stats.invalid++; record('rx', logRaw, remote, 'discarded: not an L_Data.ind'); return; }
    const system = f.service === SVC_ROUTING_SYSTEM_BROADCAST;
    if (system && !systemBroadcastOk(cemi, l)) { stats.invalid++; record('rx', logRaw, remote, 'discarded: ROUTING_SYSTEM_BROADCAST without a system broadcast cEMI (03_02_06 4.1.3)'); return; }
    if (!system && !(l.group && l.dst === 0) && !wanted(cemi, domain)) { stats.filteredIn++; record('rx', logRaw, remote, 'discarded: no participant on the backbone accepts it (filter, 03_08_05 3.6)'); return; }
    record('rx', logRaw, remote, domain ? wrappedNote(buildFrame(f.service, f.body)) : null);
    enqueueIn(cemi, domain, system);
  }
  function receiveWrapper(raw, remote, t) {
    refreshDomains();
    if (!domains.size) return;
    for (const d of domains.values()) if (d.isOwn(raw)) { stats.echo++; return; }
    const w = parseWrapper(raw);
    if (!w) { stats.secureInvalid++; record('rx', raw, remote, 'discarded: malformed SECURE_WRAPPER'); return; }
    if (w.sessionId !== 0) { stats.secureInvalid++; record('rx', raw, remote, 'ignored: SECURE_WRAPPER with session ID other than 0 on the routing endpoint'); return; }
    for (const d of domains.values()) {
      const r = d.receiveWrapper(raw);
      if (!r) continue;
      if (r.drop) { stats.outdated++; record('rx', raw, remote, 'discarded: outdated timer (beyond the latency tolerance)'); return; }
      stats.unwrapped++;
      const inner = parseFrame(r.frame);
      if (inner?.service === SVC_ROUTING_BUSY || inner?.service === SVC_ROUTING_LOST) { control(inner, r.frame, t, remote, d.id, raw); return; }
      if (inner?.service === SVC_ROUTING_INDICATION) { routed(inner, remote, d.id, raw); return; }
      stats.secureInvalid++;
      record('rx', raw, remote, 'discarded: unexpected service inside SECURE_WRAPPER');
      return;
    }
    stats.secureInvalid++;
    record('rx', raw, remote, 'discarded: SECURE_WRAPPER not authentic for any backbone key');
  }
  function receiveNotify(raw, remote) {
    refreshDomains();
    if (!domains.size) return;
    for (const d of domains.values()) if (d.isOwn(raw)) { stats.echo++; return; }
    for (const d of domains.values()) {
      const r = d.receiveNotify(raw);
      if (!r) continue;
      stats.notifyRx++;
      record('rx', raw, remote, `timer sync ${r.event}`);
      return;
    }
    stats.secureInvalid++;
    record('rx', raw, remote, 'discarded: TIMER_NOTIFY not authentic for any backbone key');
  }

  socket.on('message', (msg, rinfo) => {
    try { onMessage(msg, rinfo); } catch { stats.internalErrors++; }
  });
  function onMessage(msg, rinfo) {
    if (stopped) return;
    const raw = new Uint8Array(msg);
    const f = parseFrame(raw);
    if (!f) return;
    const t = now();
    const remote = `${rinfo?.address ?? '?'}:${rinfo?.port ?? '?'}`;
    if (f.service === SECURE_SERVICE.WRAPPER) { receiveWrapper(raw, remote, t); return; }
    if (f.service === SECURE_SERVICE.TIMER_NOTIFY) { receiveNotify(raw, remote); return; }
    if (f.service === SVC_ROUTING_BUSY || f.service === SVC_ROUTING_LOST) {
      const h = echoHash(raw);
      const i = ownCtl.findIndex((x) => x.hash === h && t - x.ts <= OWN_CTL_MS);
      if (i >= 0) { ownCtl.splice(i, 1); return; }
      control(f, raw, t, remote, null);
      return;
    }
    if (f.service !== SVC_ROUTING_INDICATION && f.service !== SVC_ROUTING_SYSTEM_BROADCAST) return;
    if (isEcho(card, echoHash(raw), t)) { stats.echo++; return; }
    if (f.service === SVC_ROUTING_INDICATION) {
      refreshDomains();
      if (!openActive) { stats.ignoredPlain++; record('rx', raw, remote, 'ignored: plain ROUTING_INDICATION (all participants route securely)'); return; }
    }
    routed(f, remote, null, raw);
  }

  refreshDomains();

  return {
    ...info, coupled: true, since,
    sendLimit: () => gapNow() > 0,
    stats: () => ({ ...stats, queued: [...states.values()].reduce((n, x) => n + x.out.length, 0), inQueued: inbox.length, domains: [...domains.values()].map((d) => d.info()), bridgeKey: !!bridgeDomainId }),
    refresh() { refreshDomains(); },
    saveTimers() { for (const [id, d] of domains) mcTimers?.set?.(id, d.save()); },
    ipLogSince: (from = 0, limit = 1000) => { const entries = ipLog.filter((e) => e.n > from); return { entries: limit && entries.length > limit ? entries.slice(-limit) : entries, last: seq }; },
    async stop() {
      if (stopped) return;
      stopped = true;
      stopObserving();
      for (const [id, d] of domains) { mcTimers?.set?.(id, d.save()); d.stop(); }
      domains.clear();
      for (const h of [inTimer, ...[...states.values()].flatMap((x) => [x.outTimer, x.lostTimer])]) if (h) timers.clearTimeout(h);
      for (const x of states.values()) x.out.length = 0;
      inbox.length = 0;
      try { socket.dropMembership(group, address); } catch { }
      await new Promise((resolve) => { try { socket.close(resolve); } catch { resolve(); } });
    },
  };
}

import dgram from 'node:dgram';
import net from 'node:net';
import os from 'node:os';
import { KNXIP_PORT, FAMILY, buildFrame, buildHpai, parseFrame, parseHpai, SERVICE, DIB, KNXIP_MULTICAST, iaText, TUNNEL_SERVICE as S, TUNNEL_LAYER, MGMT_SERVICE, CEMI_MC, OBJECT_TYPE, PID, parseLData, buildGroupCemi, CEMI } from '../bridge/editor-core.mjs';
import { parseGa } from '../bus/addresses.mjs';
import { rawFrame } from '../bus/tp1-frame.mjs';
import { rfFromClient, rfToClient } from '../bus/rf-frame.mjs';
import { serviceFamilies, secureFamilies, SECURITY_FAMILY_VERSION } from './families.mjs';
import { createFrameReader, hpaiTcpRouteBack, TCP_MAX_FRAME } from './tcp-framing.mjs';
import { describeFrame, serviceNameOf, FEATURE_SERVICES, SECURE_SERVICES, SECURE_SESSION_SERVICES } from './frame-info.mjs';
import { featureGet, featureSet, featureResponseBody, featureInfoBody, featureValue, FEATURE, FEATURE_SERVICE, RETURN } from './features.mjs';
import { SECURE_SERVICE } from './secure-crypto.mjs';
import { createSecureSessions, SECURE_AUTH_TIMEOUT_MS, SECURE_IDLE_TIMEOUT_MS } from './secure-session.mjs';

export { serviceNameOf };

const E = { NO_ERROR: 0x00, VERSION_NOT_SUPPORTED: 0x02, CONNECTION_ID: 0x21, CONNECTION_TYPE: 0x22, CONNECTION_OPTION: 0x23, NO_MORE_CONNECTIONS: 0x24, NO_MORE_UNIQUE_CONNECTIONS: 0x25, AUTHORISATION_ERROR: 0x28, TUNNELLING_LAYER: 0x29, NO_TUNNELLING_ADDRESS: 0x2d, CONNECTION_IN_USE: 0x2e };
export const SECURED_DIB_IN_DESCRIPTION = false;
const SRP = { PROGRAMMING_MODE: 0x01, MAC: 0x02, SERVICE: 0x03, REQUEST_DIBS: 0x04 };
const KNXIP_NAME_LEN = 30;
const HPAI_UDP = 0x01;
const HPAI_TCP = 0x02;

export const serialBytes = (v) => {
  if (typeof v === 'string') { const h = v.replace(/[^0-9a-f]/gi, ''); return Uint8Array.from({ length: 6 }, (_, i) => parseInt(h.slice(i * 2, i * 2 + 2) || '0', 16)); }
  return Uint8Array.from({ length: 6 }, (_, i) => v?.[i] ?? 0);
};
export const macBytes = (v) => (typeof v === 'string' ? Uint8Array.from(v.split(/[:-]/).map((x) => parseInt(x, 16))) : Uint8Array.from(v));
const ipBytes = (ip) => String(ip).split('.').map(Number);
const be16 = (n) => [(n >> 8) & 0xff, n & 0xff];
const dib = (type, data) => Uint8Array.from([data.length + 2, type, ...data]);
const eq = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);

export function lanAddress(networkInterfaces = os.networkInterfaces) {
  for (const list of Object.values(networkInterfaces() ?? {})) for (const a of list ?? []) if ((a.family === 'IPv4' || a.family === 4) && !a.internal) return a.address;
  return '127.0.0.1';
}

export { rawFrame };
const busmonCemi = (ind, seq, ts) => Uint8Array.from([0x2b, 0x07, 0x03, 0x01, seq & 0x07, 0x04, 0x02, ...be16(ts), ...rawFrame(ind)]);

const CLOSE_WAIT_MS = 500;

export async function startEndpoint(options, topo, spec) {
  const {
    host = '127.0.0.1', port = 0, reuseAddr = false, mgmtConnections = 2, heartbeatTimeoutMs = 120000, ackTimeoutMs = 1000, mgmtAckTimeoutMs = 10000, busmonAlongside = false, mgmt = {}, faults: faultInit = {},
    tcpIdleMs = 10000, tcpConnections = 8, tcpMaxFrame = TCP_MAX_FRAME, ipLogMax = 5000,
    secureAuthTimeoutMs = SECURE_AUTH_TIMEOUT_MS, secureIdleTimeoutMs = SECURE_IDLE_TIMEOUT_MS,
  } = options;
  let maxApdu = options.maxApdu ?? 15;
  const { line, serial, mac, owner } = spec;
  const nameNow = () => String(typeof spec.name === 'function' ? spec.name() : spec.name ?? '');
  const lineBaseNow = () => (typeof spec.lineBase === 'function' ? spec.lineBase() : spec.lineBase);
  const ifaceNow = () => (typeof spec.ifaceIa === 'function' ? spec.ifaceIa() : spec.ifaceIa);
  const tunnelNow = () => (typeof spec.tunnelIas === 'function' ? spec.tunnelIas() : spec.tunnelIas);
  const progMode = () => (typeof spec.programmingMode === 'function' ? spec.programmingMode() : !!spec.programmingMode);
  let advertise = options.advertise ?? (host === '0.0.0.0' ? lanAddress() : host);
  const faults = { noSearch: false, noDescription: false, noConnect: false, noConnectionState: false, noTunnelAck: false, noMgmtAck: false, noTunnellingDib: false, noFeatureResponse: false, dropAck: 0, connectStatus: 0, ...faultInit };
  const t0 = Date.now();
  const ipLog = [];

  async function openSocket(address, p, reuse) {
    const s = dgram.createSocket({ type: 'udp4', reuseAddr: reuse });
    s.on('error', () => { });
    try {
      await new Promise((resolve, reject) => {
        s.once('error', reject);
        s.bind({ port: p, address, exclusive: false }, () => { s.removeListener('error', reject); resolve(); });
      });
    } catch (e) { try { s.close(); } catch { } throw e; }
    return s;
  }
  const secureNow = () => (typeof spec.secure === 'function' ? spec.secure() : spec.secure) ?? null;
  const rawFamilies = () => { const l = typeof spec.families === 'function' ? spec.families() : spec.families ?? serviceFamilies(); return secureNow() ? secureFamilies(l) : l; };
  const tcpWanted = () => rawFamilies().some(([id, v]) => id === FAMILY.CORE && v >= 2);
  function openTcp(address, p) {
    return new Promise((resolve) => {
      const server = net.createServer({ allowHalfOpen: false }, (sock) => onTcpConnection(server, sock));
      const fail = (error) => { try { server.close(); } catch { } resolve({ server: null, error }); };
      server.once('error', fail);
      server.listen({ port: p, host: address }, () => { server.removeListener('error', fail); server.on('error', () => { }); resolve({ server, error: null }); });
    });
  }
  const noTcp = () => ({ server: null, error: null });
  let tcp = noTcp();
  const tcpConns = new Set();
  async function openSockets(address, p, reuse, avoid = null) {
    const wantTcp = tcpWanted();
    let udp = null;
    let t = noTcp();
    if (wantTcp && p === 0) {
      for (let attempt = 0; attempt < 60 && !udp; attempt++) {
        t = await openTcp(address, attempt === 0 ? 0 : 49152 + Math.floor(Math.random() * 16384));
        if (!t.server) continue;
        const n = t.server.address().port;
        try { if (!avoid?.has(n)) udp = await openSocket(address, n, reuse); } catch { }
        if (!udp) { await closeTcp(t); t = noTcp(); }
      }
    }
    if (!udp) {
      udp = await openSocket(address, p, reuse);
      for (let i = 0; p === 0 && avoid?.has(udp.address().port) && i < 20; i++) { const next = await openSocket(address, 0, reuse); udp.close(); udp = next; }
      if (wantTcp && p !== 0) t = await openTcp(address, udp.address().port);
    }
    socket = udp;
    tcp = t;
    boundPort = udp.address().port;
  }
  let socket = null;
  let boundPort = port;
  let accepting = !options.dormant;
  if (!options.dormant) await openSockets(host, port, reuseAddr || port === KNXIP_PORT);
  let curHost = host;
  let curReuse = reuseAddr || port === KNXIP_PORT;
  let stopped = false;

  const logListeners = new Set();
  let logSeq = 0;
  let current = null;
  const note = (text) => { if (current && !current.note) current.note = text; };
  let pending = null;
  const notify = (entry) => {
    try { options.onIpLog?.(entry); } catch { }
    for (const f of [...logListeners]) { try { f(entry); } catch { } }
  };
  function emit(entry) {
    entry.n = ++logSeq;
    entry.time = Date.now();
    ipLog.push(entry);
    if (ipLog.length > ipLogMax) ipLog.splice(0, ipLog.length - ipLogMax);
    if (pending) pending.push(entry); else notify(entry);
    return entry;
  }
  function handling(entry, fn) {
    current = entry;
    try { fn(); } catch (e) { fault(e, entry); } finally {
      const list = pending;
      current = null;
      pending = null;
      for (const e of list) notify(e);
    }
  }
  const supportedExtra = () => { const set = new Set(tunnellingV2() ? FEATURE_SERVICES : []); if (secureNow()) for (const s of SECURE_SERVICES) set.add(s); return set; };
  function fault(e, entry) {
    const info = `Handling the frame failed (${e?.message ?? String(e)}) – frame discarded`;
    if (entry && !entry.note) entry.note = info;
    try { event('INTERNAL_ERROR', { proto: entry?.proto ?? 'udp', remote: entry?.remote, info }); } catch { }
  }
  const record = (dir, buf, extra = {}, also = null) => {
    const extraSet = supportedExtra();
    if (also) for (const x of also) extraSet.add(x);
    const d = describeFrame(buf, extraSet);
    return emit({ t: Date.now() - t0, dir, service: d.service, name: d.name, proto: 'udp', len: buf.length, info: d.info, ...(dir === 'rx' ? { supported: d.supported } : {}), ...extra });
  };
  const event = (name, extra = {}) => emit({ t: Date.now() - t0, dir: 'event', service: 0, name, ...extra });
  const writeTcp = (conn, b) => new Promise((resolve) => { const s = conn.sock; if (!s.writable) { resolve(); return; } try { s.write(b, () => resolve()); } catch { resolve(); } });
  function tx(buf, ep, extra = {}) {
    if (stopped || !socket) return Promise.resolve();
    const b = Buffer.from(buf);
    if (ep.session) return Promise.resolve(secure.send(ep.session, b, extra) ?? undefined);
    record('tx', b, { remote: `${ep.ip}:${ep.port}`, ...(ep.conn ? { proto: 'tcp' } : {}), ...extra });
    if (ep.conn) return writeTcp(ep.conn, b);
    return new Promise((resolve) => { try { socket.send(b, ep.port, ep.ip, () => resolve()); } catch { resolve(); } });
  }

  const families = () => rawFamilies().filter(([id]) => id !== FAMILY.TUNNELLING || tunnelNow().length > 0).map(([id, v]) => (!tcp.server?.listening && (id === FAMILY.CORE || id === FAMILY.TUNNELLING) ? [id, Math.min(v, 1)] : [id, v]));
  const nameBytes = () => Buffer.from(nameNow(), 'latin1');
  const mediumNow = () => (typeof spec.medium === 'function' ? spec.medium() : spec.medium ?? (spec.rf ? 0x10 : 0x02));
  const ipView = () => ({
    projectId: [0, 0], method: 4, capabilities: 0x07, ip: [0, 0, 0, 0], mask: [0, 0, 0, 0], gateway: [0, 0, 0, 0], multicast: ipBytes(KNXIP_MULTICAST),
    currentMethod: 4, currentMask: [255, 255, 255, 0], currentGateway: [0, 0, 0, 0], dhcpServer: [0, 0, 0, 0], ...(spec.ipConfig?.() ?? {}),
  });
  const routingReported = () => families().some(([id, v]) => id === FAMILY.ROUTING && v > 0);
  const deviceInfoDib = () => dib(DIB.DEVICE_INFO, [mediumNow(), progMode() ? 1 : 0, ...be16(ifaceNow()), ...ipView().projectId, ...serial, ...(routingReported() ? ipView().multicast : [0, 0, 0, 0]), ...mac,
    ...Array.from({ length: KNXIP_NAME_LEN }, (_, i) => nameBytes()[i] ?? 0)]);
  const extendedFamilies = () => (secureNow() ? [...families(), [FAMILY.SECURITY, SECURITY_FAMILY_VERSION]] : families());
  const familiesDib = (extended = false) => dib(DIB.SUPP_SVC_FAMILIES, (extended ? extendedFamilies() : families()).flat());
  const securedDib = () => { const l = secureNow()?.securedFamilies() ?? []; return l.length ? dib(DIB.SECURED_SERVICES, l.flat()) : null; };
  const tunnellingSecured = () => (secureNow()?.familyVersion(FAMILY.TUNNELLING) ?? 0) > 0;
  const slotAllowed = (session) => { const cfg = secureNow(); if (!cfg || !tunnellingSecured()) return () => true; if (!session) return () => false; if (session.user === 1) return () => true; const idx = cfg.tunnelAddressIndices(session.user); return (s) => idx.has(s.index + 1); };
  const slotInfo = () => {
    const ias = tunnelNow();
    const own = ifaceNow();
    const taken = new Set();
    for (const c of channels) {
      if (c.kind !== 'tunnel') continue;
      const i = c.slot !== null && ias[c.slot] === c.ia && !taken.has(c.slot) ? c.slot : ias.findIndex((x, j) => x === c.ia && !taken.has(j));
      if (i >= 0) taken.add(i);
    }
    return ias.map((ia, i) => ({ ia, index: i, free: !taken.has(i), usable: taken.has(i) || (ia !== own && !ias.some((x, j) => j !== i && x === ia && taken.has(j))) }));
  };
  const tunnellingV2 = () => families().some(([id, v]) => id === FAMILY.TUNNELLING && v >= 2);
  const tunnellingDib = (session = null) => { if (faults.noTunnellingDib) return null; const allowed = slotAllowed(session); return dib(DIB.TUNNELLING_INFO, [...be16(maxApdu), ...slotInfo().flatMap((s) => [...be16(s.ia), 0xff, 0xf8 | (s.usable ? 4 : 0) | (allowed(s) ? 2 : 0) | (s.free ? 1 : 0)])]); };
  const extendedDib = () => dib(DIB.EXTENDED_DEVICE_INFO, [mediumNow() === 0x02 && !busConnected() ? 0x01 : 0x00, 0x00, ...be16(maxApdu), ...be16(deviceDescriptor())]);
  const addressesDib = () => dib(DIB.KNX_ADDRESSES, [ifaceNow(), ...tunnelNow()].flatMap(be16));
  const ipConfigDib = () => { const v = ipView(); return dib(DIB.IP_CONFIG, [...v.ip, ...v.mask, ...v.gateway, v.capabilities, v.method]); };
  const ipCurDib = () => { const v = ipView(); return dib(DIB.IP_CUR_CONFIG, [...ipBytes(advertise), ...v.currentMask, ...v.currentGateway, ...v.dhcpServer, v.currentMethod, 0]); };
  const DIB_BUILDERS = { [DIB.IP_CONFIG]: ipConfigDib, [DIB.IP_CUR_CONFIG]: ipCurDib, [DIB.TUNNELLING_INFO]: (session) => tunnellingDib(session), [DIB.EXTENDED_DEVICE_INFO]: extendedDib, [DIB.KNX_ADDRESSES]: addressesDib, [DIB.SECURED_SERVICES]: securedDib };

  const controlHpai = () => buildHpai(advertise, boundPort);
  const replyTo = (rinfo) => ({ ip: rinfo.address, port: rinfo.port, ...(rinfo.conn ? { conn: rinfo.conn } : {}), ...(rinfo.session ? { session: rinfo.session } : {}) });
  const hpaiOk = (hpai, viaTcp) => (viaTcp ? !!hpai && hpai.protocol === HPAI_TCP && hpai.routeBack : !hpai || hpai.protocol === HPAI_UDP);
  const endpointOf = (hpai, rinfo) => (rinfo.conn ? { ip: rinfo.address, port: rinfo.port, routeBack: true, conn: rinfo.conn, ...(rinfo.session ? { session: rinfo.session } : {}) } : !hpai || hpai.routeBack || hpai.ip === '0.0.0.0' || !hpai.port ? { ip: rinfo.address, port: rinfo.port, routeBack: true } : { ip: hpai.ip, port: hpai.port, routeBack: false });

  const channels = [];
  const freeChannelId = () => { for (let i = 1; i < 256; i++) if (!channels.some((c) => c.id === i)) return i; return null; };
  const channelOf = (id, rinfo, kind) => channels.find((c) => c.id === id && (c.conn ?? null) === (rinfo.conn ?? null) && (c.session ?? null) === (rinfo.session ?? null) && (kind === undefined || c.kind === kind));
  const inSecureSession = (id) => channels.some((c) => c.id === id && c.session);

  const secure = createSecureSessions({
    serial, config: secureNow, maxSessions: () => options.secureSessions ?? tunnelNow().length + 1, authTimeoutMs: secureAuthTimeoutMs, idleTimeoutMs: secureIdleTimeoutMs,
    write(conn, frame, { session, inner, meta = {} }) {
      if (stopped) return Promise.resolve();
      const where = { remote: `${conn.ip}:${conn.port}`, proto: 'tcp' };
      if (inner) record('tx', inner, { ...where, session: session.id, ...meta });
      record('tx', frame, { ...where, ...(session ? { session: session.id } : {}) });
      return writeTcp(conn, Buffer.from(frame));
    },
    onEnd(s, reason) {
      for (const c of channels.filter((x) => x.session === s)) closeChannel(c, { reason: `secure session ${s.id} ended (${reason})` });
      event('SECURE_SESSION_CLOSED', { proto: 'tcp', remote: `${s.conn.ip}:${s.conn.port}`, info: `Session ${s.id}${s.user ? ` (user ${s.user})` : ''} closed: ${reason}` });
      if (!s.conn.closed) armIdle(s.conn);
    },
    onState(s) { event('SECURE_SESSION_AUTHENTICATED', { proto: 'tcp', remote: `${s.conn.ip}:${s.conn.port}`, info: `Session ${s.id}: user ${s.user}` }); },
  });

  function dropConn(conn, reason = 'Server') {
    if (conn.closed) return;
    conn.closed = true;
    conn.reason = reason;
    clearTimeout(conn.idle);
    for (const c of channels.filter((x) => x.conn === conn)) closeChannel(c, { reason: 'TCP stream ended' });
    try { conn.sock.end(); } catch { }
    const t = setTimeout(() => { try { conn.sock.destroy(); } catch { } }, 250);
    t.unref?.();
    conn.sock.once('close', () => clearTimeout(t));
  }
  function armIdle(conn) {
    clearTimeout(conn.idle);
    conn.idle = null;
    if (conn.closed || channels.some((c) => c.conn === conn) || secure.of(conn).length) return;
    conn.idle = setTimeout(() => dropConn(conn, 'idle'), tcpIdleMs);
    conn.idle.unref?.();
  }
  function onTcpConnection(server, sock) {
    if (stopped || !accepting || server !== tcp.server || tcpConns.size >= tcpConnections) { sock.destroy(); return; }
    try { sock.setNoDelay(true); sock.setKeepAlive(true, 30000); } catch { }
    const conn = { sock, server, ip: sock.remoteAddress ?? '', port: sock.remotePort ?? 0, idle: null, closed: false, reader: null, reason: null, error: null };
    const remote = `${conn.ip}:${conn.port}`;
    conn.reader = createFrameReader({
      maxFrame: tcpMaxFrame,
      onFrame: (frame) => onMessage(frame, { address: conn.ip, port: conn.port, conn }),
      onMalformed: (head) => { event('TCP_INVALID_HEADER', { proto: 'tcp', remote, info: `Frame header invalid (${[...head].map((x) => x.toString(16).padStart(2, '0')).join(' ')}) – connection is closed` }); dropConn(conn, 'invalid frame header'); },
      onSkip: (head, total) => event('TCP_FRAME_SKIPPED', { proto: 'tcp', remote, info: `Service ${serviceNameOf((head[2] << 8) | head[3])}, ${total} B (over ${tcpMaxFrame} B) skipped` }),
    });
    tcpConns.add(conn);
    event('TCP_CONNECTED', { proto: 'tcp', remote, info: `Stream ${tcpConns.size} of at most ${tcpConnections}` });
    sock.on('error', (e) => { conn.error = e?.code ?? String(e?.message ?? e); });
    sock.on('end', () => { if (!conn.closed) event('TCP_PEER_FIN', { proto: 'tcp', remote, info: 'Peer closed its sending direction (FIN)' }); });
    sock.on('data', (chunk) => { if (conn.closed || stopped) return; armIdle(conn); conn.reader.push(chunk); });
    sock.on('close', () => {
      const open = channels.filter((x) => x.conn === conn);
      conn.closed = true;
      clearTimeout(conn.idle);
      tcpConns.delete(conn);
      secure.closeConn(conn);
      for (const c of open) closeChannel(c, { reason: 'TCP stream ended' });
      event('TCP_CLOSED', { proto: 'tcp', remote, info: `Reason: ${conn.reason ?? (conn.error ? `error ${conn.error}` : 'peer')}${open.length ? `, ${open.length} channel(s) released` : ''}` });
    });
    armIdle(conn);
  }

  function closeChannel(ch, { notify = false, timeout = false, reason = notify ? 'server' : 'client' } = {}) {
    const i = channels.indexOf(ch);
    if (i < 0) return Promise.resolve();
    channels.splice(i, 1);
    ch.closed = true;
    event('CHANNEL_CLOSED', { proto: ch.conn ? 'tcp' : 'udp', remote: `${ch.ctrl.ip}:${ch.ctrl.port}`, channel: ch.id, ...(ch.session ? { session: ch.session.id } : {}), info: `Channel ${ch.id} (${ch.kind === 'tunnel' ? `tunnel ${iaText(ch.ia)}` : 'Device Management'}) closed: ${reason}` });
    clearTimeout(ch.timer);
    ch.off?.();
    ch.offLine?.();
    ch.local?.close();
    ch.ackWaiter?.(null);
    const hpai = ch.conn ? hpaiTcpRouteBack() : ch.ctrl.routeBack ? buildHpai('0.0.0.0', 0) : controlHpai();
    const sent = notify ? tx(buildFrame(S.DISCONNECT_REQUEST, Uint8Array.from([ch.id, 0]), hpai), ch.ctrl, { channel: ch.id }) : Promise.resolve();
    if (ch.conn && !ch.conn.closed) { if (timeout && !channels.some((c) => c.conn === ch.conn) && !secure.of(ch.conn).length) dropConn(ch.conn, 'heartbeat timeout of the last channel'); else armIdle(ch.conn); }
    return sent;
  }
  async function closeAllChannels(reason) {
    const all = [...channels];
    let timer;
    await Promise.race([Promise.all(all.map((c) => closeChannel(c, { notify: true, reason }))), new Promise((resolve) => { timer = setTimeout(resolve, CLOSE_WAIT_MS); })]);
    clearTimeout(timer);
    return all.length;
  }
  function arm(ch) {
    clearTimeout(ch.timer);
    ch.timer = setTimeout(() => { closeChannel(ch, { notify: true, timeout: true, reason: 'heartbeat timeout' }); }, heartbeatTimeoutMs);
    ch.timer.unref?.();
  }

  function sendToClient(ch, cemi, serviceOverride = null) {
    const job = ch.queue.then(async () => {
      if (ch.closed) return;
      const service = serviceOverride ?? (ch.kind === 'tunnel' ? S.TUNNELING_REQUEST : MGMT_SERVICE.CONFIGURATION_REQUEST);
      const seq = ch.seqOut;
      if (ch.conn) {
        ch.seqOut = (seq + 1) & 0xff;
        await tx(buildFrame(service, Uint8Array.from([4, ch.id, seq, 0]), cemi), ch.data, { channel: ch.id, seq });
        return;
      }
      const mgmtLink = ch.kind !== 'tunnel';
      const attempts = mgmtLink ? 4 : 2;
      for (let attempt = 0; attempt < attempts; attempt++) {
        if (ch.closed) return;
        const acked = new Promise((resolve) => { ch.ackWaiter = resolve; ch.ackSeq = seq; });
        const timer = setTimeout(() => ch.ackWaiter?.(null), mgmtLink ? mgmtAckTimeoutMs : ackTimeoutMs);
        timer.unref?.();
        await tx(buildFrame(service, Uint8Array.from([4, ch.id, seq, 0]), cemi), ch.data, { channel: ch.id, seq, attempt });
        const status = await acked;
        clearTimeout(timer);
        ch.ackWaiter = null;
        if (status === 0) { ch.seqOut = (seq + 1) & 0xff; return; }
      }
      await closeChannel(ch, { notify: true, reason: mgmtLink ? 'no positive DEVICE_CONFIGURATION_ACK after 3 repeats' : 'no positive TUNNELING_ACK twice' });
    });
    ch.queue = job.catch(() => {});
    return job;
  }

  async function drainQueues(open) {
    for (let i = 0; i < 2; i++) await new Promise((resolve) => { setImmediate(resolve); });
    let timer = null;
    const limit = new Promise((resolve) => { timer = setTimeout(resolve, 2 * ackTimeoutMs); timer.unref?.(); });
    await Promise.race([Promise.all(open.map((c) => c.queue)), limit]);
    clearTimeout(timer);
  }

  function onSearch(buf, rinfo, extended) {
    const f = parseFrame(buf);
    const hpai = parseHpai(f.body, 0);
    if (!hpai) return;
    if (rinfo.conn && !hpaiOk(hpai, true)) { note('HPAI over TCP must use protocol 02h with 0.0.0.0:0 – discarded'); return; }
    const dest = endpointOf(hpai, rinfo);
    let want = [];
    if (extended) {
      let o = 8;
      while (o + 2 <= f.body.length) {
        const len = f.body[o];
        if (len < 2 || o + len > f.body.length) break;
        const type = f.body[o + 1];
        const kind = type & 0x7f;
        const mandatory = !!(type & 0x80);
        const data = f.body.subarray(o + 2, o + len);
        if (kind === SRP.PROGRAMMING_MODE) { if (!progMode()) return; } else if (kind === SRP.MAC) { if (!eq([...data.subarray(0, 6)], [...mac])) return; } else if (kind === SRP.SERVICE) {
          if (!extendedFamilies().some(([id, v]) => id === data[0] && v >= (data[1] ?? 1))) return;
        } else if (kind === SRP.REQUEST_DIBS) want = [...data].filter((x) => x);
        else if (mandatory) return;
        o += len;
      }
    }
    const types = extended ? [...new Set([DIB.DEVICE_INFO, DIB.SUPP_SVC_FAMILIES, DIB.EXTENDED_DEVICE_INFO, ...(secureNow() ? [DIB.SECURED_SERVICES] : []), ...want])] : [DIB.DEVICE_INFO, DIB.SUPP_SVC_FAMILIES];
    const dibs = types.map((t) => (t === DIB.DEVICE_INFO ? deviceInfoDib() : t === DIB.SUPP_SVC_FAMILIES ? familiesDib(extended) : DIB_BUILDERS[t]?.(rinfo.session ?? null))).filter(Boolean);
    const service = extended ? SERVICE.SEARCH_RESPONSE_EXTENDED : SERVICE.SEARCH_RESPONSE;
    tx(buildFrame(service, controlHpai(), ...dibs), dest);
  }

  function onDescription(f, rinfo) {
    if (!hpaiOk(parseHpai(f.body, 0), !!rinfo.conn)) { note(rinfo.conn ? 'HPAI over TCP must use protocol 02h with 0.0.0.0:0 – discarded' : 'HPAI with protocol 02h over UDP – discarded'); return; }
    const secured = SECURED_DIB_IN_DESCRIPTION ? securedDib() : null;
    tx(buildFrame(SERVICE.DESCRIPTION_RESPONSE, ...[deviceInfoDib(), familiesDib(), ipConfigDib(), ipCurDib(), addressesDib(), tunnellingDib(rinfo.session ?? null), extendedDib(), ...(secured ? [secured] : [])].filter(Boolean)), replyTo(rinfo));
  }

  function onConnect(f, rinfo) {
    const body = f.body;
    const viaTcp = !!rinfo.conn;
    if (!hpaiOk(parseHpai(body, 0), viaTcp) || !hpaiOk(parseHpai(body, 8), viaTcp)) { note(viaTcp ? 'HPAI over TCP must use protocol 02h with 0.0.0.0:0 (control and data) – discarded' : 'HPAI with protocol 02h over UDP – discarded'); return; }
    const ctrl = endpointOf(parseHpai(body, 0), rinfo);
    const data = endpointOf(parseHpai(body, 8), rinfo);
    const reply = (status, tail = []) => tx(buildFrame(S.CONNECT_RESPONSE, Uint8Array.from([status === 0 ? tail[0] : 0, status]), ...(status === 0 ? tail.slice(1) : [])), replyTo(rinfo));
    if (faults.connectStatus) { reply(faults.connectStatus); return; }
    const cri = body.subarray(16);
    if (cri.length < 2) { reply(E.CONNECTION_TYPE); return; }
    const type = cri[1];
    const hpaiAnswer = (ep) => (ep.conn ? hpaiTcpRouteBack() : ep.routeBack ? buildHpai('0.0.0.0', 0) : controlHpai());
    const id = freeChannelId();
    const session = rinfo.session ?? null;
    const cfg = secureNow();
    const securedFamily = (fam) => (cfg?.familyVersion(fam) ?? 0) > 0;
    if (type === 0x04) {
      if (!families().some(([fid]) => fid === FAMILY.TUNNELLING)) { reply(E.CONNECTION_TYPE); return; }
      if (securedFamily(FAMILY.TUNNELLING) && (!session || (session.user !== 1 && !cfg.tunnelAddressIndices(session.user).size))) { note(session ? `user ${session.user} not in PID_TUNNELLING_USERS` : 'tunnelling is secured – plain CONNECT refused'); reply(E.CONNECTION_TYPE); return; }
      const layer = cri[2] ?? TUNNEL_LAYER.LINK;
      if (layer !== TUNNEL_LAYER.LINK && !(layer === TUNNEL_LAYER.BUSMONITOR && spec.busmonitor !== false)) { reply(E.CONNECTION_OPTION); return; }
      const monitoring = !busmonAlongside && channels.some((c) => c.kind === 'tunnel' && c.layer === TUNNEL_LAYER.BUSMONITOR);
      if (monitoring || (!busmonAlongside && layer === TUNNEL_LAYER.BUSMONITOR && channels.some((c) => c.kind === 'tunnel'))) { reply(E.NO_MORE_CONNECTIONS); return; }
      const slots = slotInfo();
      const allowed = slotAllowed(session);
      let slot;
      if (cri[0] === 6 && cri.length >= 6) {
        const wanted = (cri[4] << 8) | cri[5];
        const same = slots.filter((x) => x.ia === wanted);
        if (!same.length) { reply(E.NO_TUNNELLING_ADDRESS); return; }
        if (!same.some(allowed)) { note(`address ${iaText(wanted)} not assigned to user ${session?.user}`); reply(E.AUTHORISATION_ERROR); return; }
        slot = same.find((x) => x.free && x.usable && allowed(x));
        if (!slot) { reply(E.CONNECTION_IN_USE); return; }
      } else {
        const mine = slots.filter(allowed);
        slot = mine.find((x) => x.free && x.usable);
        if (!slot) { reply(mine.some((x) => x.free) ? E.NO_MORE_UNIQUE_CONNECTIONS : E.NO_MORE_CONNECTIONS); return; }
      }
      if (id === null) { reply(E.NO_MORE_CONNECTIONS); return; }
      const ch = newChannel({ id, kind: 'tunnel', layer, ia: slot.ia, slot: slot.index, ctrl, data, conn: rinfo.conn ?? null, session });
      channels.push(ch);
      event('CHANNEL_OPEN', { proto: viaTcp ? 'tcp' : 'udp', remote: `${ctrl.ip}:${ctrl.port}`, channel: id, ...(session ? { session: session.id } : {}), info: `Channel ${id}: tunnel ${iaText(slot.ia)} (${layer === TUNNEL_LAYER.BUSMONITOR ? 'Busmonitor' : 'Link-Layer'})${session ? `, secure session ${session.id} (user ${session.user})` : ''}` });
      if (rinfo.conn) armIdle(rinfo.conn);
      arm(ch);
      attachTunnel(ch);
      reply(0, [id, hpaiAnswer(data), Uint8Array.from([4, 4, ...be16(slot.ia)])]);
      return;
    }
    if (type === 0x03) {
      if (securedFamily(FAMILY.DEVICE_MGMT) && session?.user !== 1) { note(session ? `device management is secured – only user 1, not user ${session.user}` : 'device management is secured – plain CONNECT refused'); reply(E.CONNECTION_TYPE); return; }
      if (channels.filter((c) => c.kind === 'mgmt').length >= mgmtConnections || id === null) { reply(E.NO_MORE_CONNECTIONS); return; }
      const ch = newChannel({ id, kind: 'mgmt', layer: null, ia: null, ctrl, data, conn: rinfo.conn ?? null, session });
      channels.push(ch);
      openLocalTl(ch);
      event('CHANNEL_OPEN', { proto: viaTcp ? 'tcp' : 'udp', remote: `${ctrl.ip}:${ctrl.port}`, channel: id, ...(session ? { session: session.id } : {}), info: `Channel ${id}: Device Management${ch.local ? ' (cEMI Transport Layer)' : ''}${session ? `, secure session ${session.id} (user ${session.user})` : ''}` });
      if (rinfo.conn) armIdle(rinfo.conn);
      arm(ch);
      reply(0, [id, hpaiAnswer(data), Uint8Array.from([2, 3])]);
      return;
    }
    reply(E.CONNECTION_TYPE);
  }
  const newChannel = (c) => ({ slot: null, session: null, ...c, featureInfo: false, seqIn: 0, seqOut: 0, queue: Promise.resolve(), timer: null, ackWaiter: null, ackSeq: null, closed: false, tool: null, off: null, offLine: null, busmonSeq: 0, local: null });

  const toClient = (cemi) => (spec.rf ? rfToClient(cemi) : Uint8Array.from(cemi));
  function attachTunnel(ch) {
    const toolOpts = typeof spec.lineDomain === 'function' ? { domain: spec.lineDomain } : {};
    if (spec.rf) toolOpts.rf = { serial: () => serial, doa: () => Uint8Array.from(doaBytes()), filter: () => !(rfFilterSel & DOA_FILTER), nextLfn: (key) => { const n = rfLfn.get(key) ?? 0; rfLfn.set(key, (n + 1) & 7); return n; }, cell: spec.rf.cell ?? null };
    const tool = line.tool(ch.ia, toolOpts);
    ch.tool = tool;
    if (ch.layer === TUNNEL_LAYER.LINK) {
      ch.offLine = tool.listen((cemi) => { if (cemi[0] === CEMI.L_DATA_CON) sendToClient(ch, toClient(cemi)); });
      ch.off = (spec.rf && tool.observe ? tool.observe : line.observe)((ind, meta) => {
        const f = parseLData(ind);
        if (!f || f.src === ch.ia) return;
        if (typeof spec.lineDomain === 'function' && meta?.domain !== undefined && !meta.system && meta.domain !== spec.lineDomain()) return;
        if (!f.group && f.dst !== ch.ia) return;
        if ((f.extended || spec.rf) && f.apdu.length > maxApdu) return;
        sendToClient(ch, toClient(ind));
      });
    } else {
      ch.off = line.observe((ind) => { if (parseLData(ind)) sendToClient(ch, busmonCemi(ind, ch.busmonSeq++, (Date.now() - t0) & 0xffff)); });
    }
  }

  function onTunnelingRequest(f, rinfo) {
    const q = f.body.length >= 4 && f.body[0] === 4 ? { channel: f.body[1], seq: f.body[2], cemi: f.body.subarray(4) } : null;
    if (!q || faults.noTunnelAck) return;
    const ch = channelOf(q.channel, rinfo, 'tunnel');
    const ep = replyTo(rinfo);
    if (rinfo.conn) {
      if (ch) { arm(ch); handleCemi(ch, q.cemi); } else note(`Channel ${q.channel} unknown in this stream – ignored`);
      return;
    }
    if (!ch) { if (inSecureSession(q.channel)) { note(`Channel ${q.channel} belongs to a secure session – plain frame ignored`); return; } tx(buildFrame(S.TUNNELING_ACK, Uint8Array.from([4, q.channel, q.seq, E.CONNECTION_ID])), ep); return; }
    const seen = admit(ch, q.seq, ep);
    if (seen === 'new') handleCemi(ch, q.cemi);
  }
  function admit(ch, seq, ep) {
    if (seq === ((ch.seqIn - 1) & 0xff)) { arm(ch); ack(ch, seq, ep); return 'repeat'; }
    if (seq !== ch.seqIn) return 'wrong';
    arm(ch);
    ack(ch, seq, ep);
    ch.seqIn = (ch.seqIn + 1) & 0xff;
    return 'new';
  }

  const busOverride = { connected: true };
  const busConnected = () => busOverride.connected && (typeof spec.busConnected === 'function' ? !!spec.busConnected() : spec.busConnected !== false);
  const manufacturer = () => (serial[0] << 8) | serial[1];
  const deviceDescriptor = () => (typeof spec.mask === 'function' ? spec.mask() : spec.mask ?? (spec.rf ? 0x2311 : 0x091a));
  const featureHost = (ch) => ({
    get maxApdu() { return maxApdu; }, get deviceDescriptor() { return deviceDescriptor(); }, get manufacturer() { return manufacturer(); },
    busConnected, ia: () => ch.ia, infoEnabled: () => ch.featureInfo, setInfoEnabled: (on) => { ch.featureInfo = on; },
    setIa(ia) {
      if (ia === ch.ia) return RETURN.SUCCESS;
      if (ia === ifaceNow() || (ia & 0xff) === 0 || tunnelNow().includes(ia) || channels.some((c) => c.kind === 'tunnel' && c.ia === ia)) return RETURN.DATA_VOID;
      ch.off?.();
      ch.offLine?.();
      ch.ia = ia;
      attachTunnel(ch);
      return RETURN.SUCCESS;
    },
  });
  const featureInfo = (ch, id) => { if (ch.featureInfo && !ch.closed && ch.kind === 'tunnel') sendToClient(ch, featureInfoBody(id, featureValue(featureHost(ch), id)), FEATURE_SERVICE.INFO); };
  function onFeature(f, rinfo) {
    if (!tunnellingV2()) { note('Tunnelling v1: feature services not supported – ignored'); return; }
    const q = f.body.length >= 6 && f.body[0] === 4 ? { channel: f.body[1], seq: f.body[2], id: f.body[4], value: f.body.subarray(6) } : null;
    if (!q) { note('Feature service too short – discarded'); return; }
    if (faults.noTunnelAck || faults.noFeatureResponse) { note(`Fault hook ${faults.noFeatureResponse ? 'noFeatureResponse' : 'noTunnelAck'}`); return; }
    const ch = channelOf(q.channel, rinfo, 'tunnel');
    if (!ch) { note(`Channel ${q.channel} unknown – ignored`); return; }
    if (rinfo.conn) arm(ch); else if (admit(ch, q.seq, replyTo(rinfo)) !== 'new') return;
    const host = featureHost(ch);
    const r = f.service === FEATURE_SERVICE.GET ? featureGet(host, q.id) : featureSet(host, q.id, q.value);
    sendToClient(ch, featureResponseBody(r), FEATURE_SERVICE.RESPONSE);
    for (const id of r.info ?? []) featureInfo(ch, id);
  }
  function setBusConnected(on) {
    if (busOverride.connected === !!on) return;
    busOverride.connected = !!on;
    for (const c of [...channels]) featureInfo(c, FEATURE.BUS_CONNECTION_STATUS);
  }
  function handleCemi(ch, raw) {
    if (ch.layer !== TUNNEL_LAYER.LINK) return;
    const cemi = spec.rf ? rfFromClient(raw) : Uint8Array.from(raw);
    if (cemi[0] !== CEMI.L_DATA_REQ) return;
    const lf = parseLData(cemi);
    if (!lf) return;
    if ((lf.extended && maxApdu <= 15 && !spec.rf) || lf.apdu.length > maxApdu) {
      const con = Uint8Array.from(cemi);
      con[0] = CEMI.L_DATA_CON;
      con[2 + cemi[1]] |= 0x01;
      sendToClient(ch, toClient(con));
      return;
    }
    ch.tool.send(cemi).catch(() => {});
  }
  function ack(ch, seq, ep) {
    if (faults.dropAck > 0) { faults.dropAck--; return; }
    tx(buildFrame(S.TUNNELING_ACK, Uint8Array.from([4, ch.id, seq, 0])), ep, { channel: ch.id, seq });
  }

  function onConfigRequest(f, rinfo) {
    const q = f.body.length >= 4 && f.body[0] === 4 ? { channel: f.body[1], seq: f.body[2], cemi: f.body.subarray(4) } : null;
    if (!q || faults.noMgmtAck) return;
    const ep = replyTo(rinfo);
    const ch = channelOf(q.channel, rinfo, 'mgmt');
    if (rinfo.conn) {
      if (ch) { arm(ch); handleConfig(ch, q.cemi); }
      return;
    }
    if (!ch) { if (inSecureSession(q.channel)) { note(`Channel ${q.channel} belongs to a secure session – plain frame ignored`); return; } tx(buildFrame(MGMT_SERVICE.CONFIGURATION_ACK, Uint8Array.from([4, q.channel, q.seq, E.CONNECTION_ID])), ep); return; }
    if (q.seq === ((ch.seqIn - 1) & 0xff)) { arm(ch); tx(buildFrame(MGMT_SERVICE.CONFIGURATION_ACK, Uint8Array.from([4, ch.id, q.seq, 0])), ep); return; }
    if (q.seq !== ch.seqIn) return;
    arm(ch);
    tx(buildFrame(MGMT_SERVICE.CONFIGURATION_ACK, Uint8Array.from([4, ch.id, q.seq, 0])), ep, { channel: ch.id, seq: q.seq });
    ch.seqIn = (ch.seqIn + 1) & 0xff;
    handleConfig(ch, q.cemi);
  }
  const LOCAL_TL = Object.freeze({ CONNECTED_REQ: 0x41, CONNECTED_IND: 0x89, INDIVIDUAL_REQ: 0x4a, INDIVIDUAL_IND: 0x94 });
  const localDevice = () => (typeof spec.localDevice === 'function' ? spec.localDevice() : spec.localDevice) ?? null;
  const localTlOffered = () => !!localDevice()?.openLocal && families().some(([fid, v]) => fid === FAMILY.DEVICE_MGMT && v >= 2);
  function openLocalTl(ch) {
    if (!localTlOffered()) return;
    ch.local = localDevice().openLocal({ deliver: (tpdu, { connected }) => { if (!ch.closed) sendToClient(ch, localTlFrame(connected ? LOCAL_TL.CONNECTED_IND : LOCAL_TL.INDIVIDUAL_IND, tpdu)); } });
  }
  const localTlFrame = (mc, tpdu) => Uint8Array.from([mc, 0, 0, 0, 0, 0, 0, 0, tpdu.length - 1, ...tpdu]);
  function handleLocalTl(ch, c) {
    if (!ch.local) { note('cEMI Transport Layer not supported (Device Management v1) – frame ignored'); return; }
    const o = 2 + (c[1] ?? 0);
    if (c.length < o + 9) return;
    const len = c[o + 6];
    if (c.length !== o + 8 + len) { note('cEMI Transport Layer frame with wrong length – ignored'); return; }
    ch.local.request(c.subarray(o + 7), { connected: c[0] === LOCAL_TL.CONNECTED_REQ });
  }

  function handleConfig(ch, c) {
    if (c[0] === LOCAL_TL.CONNECTED_REQ || c[0] === LOCAL_TL.INDIVIDUAL_REQ) { handleLocalTl(ch, c); return; }
    if (c[0] === PROP_WRITE.REQ && (spec.rf || ipAddressProp(c))) { handlePropWrite(ch, c); return; }
    if (c[0] === PROP_WRITE.RESET_REQ && spec.rf) { rfFilterSel = 0; spec.rf.filterChanged?.(0); return; }
    if (c[0] !== CEMI_MC.PROP_READ_REQ || c.length < 7) return;
    const objectType = (c[1] << 8) | c[2];
    const instance = c[3];
    const pid = c[4];
    const count = c[5] >> 4;
    const start = ((c[5] & 0xf) << 8) | c[6];
    const value = propertyValue(objectType, instance, pid);
    const head = [CEMI_MC.PROP_READ_CON, c[1], c[2], instance, pid];
    const error = (code) => sendToClient(ch, Uint8Array.from([...head, c[5] & 0x0f, c[6], code]));
    const arr = instance === 1 ? rfArray(objectType, pid) : null;
    if (arr) {
      const list = arr.get();
      if (count === 0 || start + count - 1 > list.length || (start === 0 && count > 1)) error(0x09);
      else sendToClient(ch, Uint8Array.from([...head, c[5], c[6], ...(start === 0 ? be16(list.length) : list.slice(start - 1, start - 1 + count).flat())]));
      return;
    }
    if (!value || instance !== 1) error(0x07);
    else if (count > 1 || start > 1) error(0x09);
    else if (start === 0) sendToClient(ch, Uint8Array.from([...head, 0x10, 0x00, 0x00, 0x01]));
    else sendToClient(ch, Uint8Array.from([...head, 0x10 | (start >> 8), start & 0xff, ...value]));
  }
  function propertyValue(objectType, instance, pid) {
    if (objectType === OBJECT_TYPE.CEMI_SERVER && pid === PID.MAX_INTERFACE_APDU_LENGTH && mgmt.pid68 !== false) return be16(maxApdu);
    if (objectType === OBJECT_TYPE.DEVICE && pid === PID.MAX_APDU_LENGTH && mgmt.pid56 !== false) return be16(maxApdu);
    if (objectType === OBJECT_TYPE.DEVICE && pid === 11) return [...serial];
    if (objectType === IP_OBJECT && pid === PID_KNX_IA) return ipIaProperty().read();
    return spec.rf ? rfProperty(objectType, pid)?.read() ?? null : null;
  }

  const PROP_WRITE = Object.freeze({ REQ: 0xf6, CON: 0xf5, RESET_REQ: 0xf1 });
  const DOA_FILTER = 0x0004;
  let rfFilterSel = 0;
  const rfLfn = new Map();
  const doaBytes = () => { const d = Array.from(spec.rf.doa?.() ?? []); return Array.from({ length: 6 }, (_, i) => (d[i] ?? 0) & 0xff); };
  const serverIaNow = () => spec.rf.serverIa?.() ?? ifaceNow() ?? 0;
  const iaHalf = (get, set, high) => ({ size: 1, read: () => [high ? (get() >> 8) & 0xff : get() & 0xff], write: set ? ([v]) => set(high ? (v << 8) | (get() & 0xff) : (get() & 0xff00) | v) : undefined });
  function rfProperty(objectType, pid) {
    const doa = { size: 6, read: doaBytes, write: spec.rf.setDoa ? (v) => spec.rf.setDoa(Uint8Array.from(v)) : undefined };
    if (objectType === 19) {
      if (pid === 56) return doa;
      if (pid === 75) return { size: 1, read: () => [0x01] };
    } else if (objectType === OBJECT_TYPE.DEVICE) {
      if (pid === 82) return doa;
      if (pid === 83) return { size: 2, read: () => be16(deviceDescriptor()) };
      if (pid === 57 || pid === 58) return iaHalf(() => ifaceNow() ?? 0, spec.rf.setIa, pid === 57);
    } else if (objectType === OBJECT_TYPE.CEMI_SERVER) {
      if (pid === 51) return { size: 2, read: () => be16(mediumNow()) };
      if (pid === 57 || pid === 58) return iaHalf(serverIaNow, spec.rf.setServerIa, pid === 57);
      if (pid === 65) return { size: 2, read: () => be16(DOA_FILTER) };
      if (pid === 66) return { size: 2, read: () => be16(rfFilterSel), write: (v) => { rfFilterSel = ((v[0] << 8) | v[1]) & DOA_FILTER; spec.rf.filterChanged?.(rfFilterSel); } };
    }
    return null;
  }
  function rfArray(objectType, pid) {
    if (objectType !== IP_OBJECT || pid !== 53) return null;
    const set = spec.setTunnelIas ?? spec.rf?.setTunnelIas;
    return { size: 2, get: () => (tunnelNow() ?? []).map(be16), set: set ? (list) => set(list) : undefined };
  }
  const IP_OBJECT = 11;
  const PID_KNX_IA = 52;
  const ipIaProperty = () => { const set = spec.setIfaceIa ?? spec.rf?.setIa; return { size: 2, read: () => be16(ifaceNow() ?? 0), write: set ? ([h, l]) => set((h << 8) | l) : undefined }; };
  const ipAddressProp = (c) => c.length >= 7 && ((c[1] << 8) | c[2]) === IP_OBJECT && (c[4] === PID_KNX_IA || c[4] === 53);
  function handlePropWrite(ch, c) {
    if (c.length < 7) return;
    const objectType = (c[1] << 8) | c[2];
    const instance = c[3];
    const pid = c[4];
    const count = c[5] >> 4;
    const start = ((c[5] & 0xf) << 8) | c[6];
    const data = c.subarray(7);
    const head = [PROP_WRITE.CON, c[1], c[2], instance, pid];
    const error = (code) => sendToClient(ch, Uint8Array.from([...head, c[5] & 0x0f, c[6], code]));
    const arr = instance === 1 ? rfArray(objectType, pid) : null;
    const p = arr ?? (instance !== 1 ? null : objectType === IP_OBJECT && pid === PID_KNX_IA ? ipIaProperty() : spec.rf ? rfProperty(objectType, pid) : null);
    if (!p) { error(0x07); return; }
    if (arr) {
      const list = arr.get();
      if (count < 1 || start < 1 || start > list.length + 1) { error(0x09); return; }
    } else if (count !== 1 || start !== 1) { error(0x09); return; }
    if (!(arr ? arr.set : p.write)) { error(0x05); return; }
    if (data.length !== p.size * count) { error(0x08); return; }
    try {
      if (arr) {
        const list = arr.get();
        for (let i = 0; i < count; i++) list[start - 1 + i] = [data[2 * i], data[2 * i + 1]];
        arr.set(list.map(([h, l]) => (h << 8) | l));
      } else p.write(Array.from(data));
    } catch { error(0x04); return; }
    sendToClient(ch, Uint8Array.from([...head, c[5], c[6]]));
  }

  function onConnectionState(f, rinfo) {
    if (faults.noConnectionState) return;
    const ch = channelOf(f.body[0], rinfo);
    if (ch) arm(ch);
    tx(buildFrame(S.CONNECTIONSTATE_RESPONSE, Uint8Array.from([f.body[0], ch ? 0 : E.CONNECTION_ID])), replyTo(rinfo), { channel: f.body[0] });
  }
  function onDisconnect(f, rinfo) {
    const ch = channelOf(f.body[0], rinfo);
    tx(buildFrame(S.DISCONNECT_RESPONSE, Uint8Array.from([f.body[0], ch ? 0 : E.CONNECTION_ID])), replyTo(rinfo), { channel: f.body[0] });
    if (ch) closeChannel(ch, { reason: 'DISCONNECT_REQUEST of the client' });
  }
  function onAck(f, serviceKind, rinfo) {
    if (rinfo.conn) return;
    const ch = channelOf(f.body[1], rinfo, serviceKind);
    if (ch?.ackWaiter && ch.ackSeq === f.body[2]) ch.ackWaiter(f.body[3]);
  }

  function unsupportedVersion(buf) {
    if (buf.length < 6 || buf[0] !== 6 || buf[1] === 0x10) return null;
    const total = (buf[4] << 8) | buf[5];
    if (total < 6 || total > buf.length) return null;
    const service = (buf[2] << 8) | buf[3];
    if (![S.CONNECT_REQUEST, S.CONNECTIONSTATE_REQUEST, S.DISCONNECT_REQUEST, S.TUNNELING_REQUEST, MGMT_SERVICE.CONFIGURATION_REQUEST].includes(service)) return null;
    return { service, body: buf.subarray(6, total) };
  }
  function onUnsupportedVersion({ service, body }, rinfo) {
    const ep = replyTo(rinfo);
    const id = body[0];
    if (service === S.CONNECT_REQUEST) { tx(buildFrame(S.CONNECT_RESPONSE, Uint8Array.from([0, E.VERSION_NOT_SUPPORTED])), ep); return; }
    if (service === S.CONNECTIONSTATE_REQUEST) tx(buildFrame(S.CONNECTIONSTATE_RESPONSE, Uint8Array.from([id, E.VERSION_NOT_SUPPORTED])), ep, { channel: id });
    else if (service === S.DISCONNECT_REQUEST) tx(buildFrame(S.DISCONNECT_RESPONSE, Uint8Array.from([id, E.VERSION_NOT_SUPPORTED])), ep, { channel: id });
    else {
      const kind = service === S.TUNNELING_REQUEST ? 'tunnel' : 'mgmt';
      tx(buildFrame(kind === 'tunnel' ? S.TUNNELING_ACK : MGMT_SERVICE.CONFIGURATION_ACK, Uint8Array.from([4, body[1], body[2], E.VERSION_NOT_SUPPORTED])), ep, { channel: body[1], seq: body[2] });
      const ch = channelOf(body[1], rinfo, kind);
      if (ch) closeChannel(ch, { notify: true, reason: 'protocol version changed within the connection' });
      return;
    }
    const ch = channelOf(id, rinfo);
    if (ch) closeChannel(ch, { notify: service !== S.DISCONNECT_REQUEST, reason: 'protocol version changed within the connection' });
  }

  function onMessage(msg, rinfo) {
    if (stopped || !accepting) return;
    const where = { remote: `${rinfo.address}:${rinfo.port}`, proto: rinfo.conn ? 'tcp' : 'udp' };
    try {
      const buf = new Uint8Array(msg);
      const f = parseFrame(buf);
      if (!f) {
        const version = rinfo.conn ? null : unsupportedVersion(buf);
        if (!version) { record('rx', buf, { ...where, note: 'invalid frame – discarded' }); return; }
        pending = [];
        const entry = record('rx', buf, { ...where, note: `protocol version ${buf[1].toString(16).padStart(2, '0')}h not supported` });
        handling(entry, () => onUnsupportedVersion(version, rinfo));
        return;
      }
      pending = [];
      const entry = record('rx', buf, { ...where, ...(f.body.length > 1 && [S.CONNECTIONSTATE_REQUEST, S.DISCONNECT_REQUEST].includes(f.service) ? { channel: f.body[0] } : {}) });
      handling(entry, () => dispatch(f, buf, rinfo));
    } catch (e) {
      pending = null;
      current = null;
      fault(e, { ...where });
    }
  }
  function dispatch(f, buf, rinfo) {
    switch (f.service) {
      case SERVICE.SEARCH_REQUEST: if (rinfo.conn) note('SEARCH_REQUEST over TCP – ignored (only via UDP; TCP takes SEARCH_REQUEST_EXTENDED)'); else if (faults.noSearch) note('Fault hook noSearch'); else onSearch(buf, rinfo, false); break;
      case SERVICE.SEARCH_REQUEST_EXTENDED: if (faults.noSearch) note('Fault hook noSearch'); else onSearch(buf, rinfo, true); break;
      case SERVICE.DESCRIPTION_REQUEST: if (faults.noDescription) note('Fault hook noDescription'); else onDescription(f, rinfo); break;
      case S.CONNECT_REQUEST: if (faults.noConnect) note('Fault hook noConnect'); else onConnect(f, rinfo); break;
      case S.CONNECTIONSTATE_REQUEST: onConnectionState(f, rinfo); break;
      case S.DISCONNECT_REQUEST: onDisconnect(f, rinfo); break;
      case S.TUNNELING_REQUEST: onTunnelingRequest(f, rinfo); break;
      case S.TUNNELING_ACK: onAck(f, 'tunnel', rinfo); break;
      case FEATURE_SERVICE.GET: case FEATURE_SERVICE.SET: onFeature(f, rinfo); break;
      case FEATURE_SERVICE.RESPONSE: case FEATURE_SERVICE.INFO: note('not expected from the client (only the server responds or reports) – ignored'); break;
      case MGMT_SERVICE.CONFIGURATION_REQUEST: onConfigRequest(f, rinfo); break;
      case MGMT_SERVICE.CONFIGURATION_ACK: onAck(f, 'mgmt', rinfo); break;
      case S.DISCONNECT_RESPONSE: note('answer to our own DISCONNECT_REQUEST – discarded'); break;
      case SECURE_SERVICE.SESSION_REQUEST: onSessionRequest(buf, rinfo); break;
      case SECURE_SERVICE.WRAPPER: onSecureWrapper(buf, rinfo); break;
      case SECURE_SERVICE.SESSION_AUTHENTICATE: case SECURE_SERVICE.SESSION_STATUS: note(secureNow() ? 'only valid inside a SECURE_WRAPPER – ignored' : 'not supported – ignored'); break;
      case SECURE_SERVICE.SESSION_RESPONSE: case SECURE_SERVICE.TIMER_NOTIFY: note(secureNow() ? 'not expected at this endpoint – ignored' : 'not supported – ignored'); break;
      default: note('not supported – ignored'); break;
    }
  }

  function onSessionRequest(buf, rinfo) {
    if (!secureNow()) { note('not supported – ignored'); return; }
    if (!rinfo.conn) { note('SESSION_REQUEST over UDP – ignored (sessions only over TCP)'); return; }
    if (rinfo.session) { note('SESSION_REQUEST inside a secure session – ignored'); return; }
    const r = secure.request(buf, rinfo.conn);
    if (r.note) { note(r.note); return; }
    event('SECURE_SESSION_OPEN', { proto: 'tcp', remote: `${rinfo.address}:${rinfo.port}`, info: `Session ${r.session.id}: waiting for SESSION_AUTHENTICATE` });
    armIdle(rinfo.conn);
  }
  function onSecureWrapper(buf, rinfo) {
    if (!secureNow()) { note('not supported – ignored'); return; }
    if (!rinfo.conn) { note('SECURE_WRAPPER over UDP – ignored (no secure routing at this endpoint)'); return; }
    if (rinfo.session) { note('nested SECURE_WRAPPER – ignored'); return; }
    const o = secure.open(buf, rinfo.conn);
    if (current && o.session) current.session = o.session.id;
    if (o.note) { note(o.note); return; }
    const s = o.session;
    const inner = o.inner;
    const f2 = parseFrame(inner);
    const entry = record('rx', inner, { remote: `${rinfo.address}:${rinfo.port}`, proto: 'tcp', session: s.id, ...(f2 && f2.body.length > 1 && [S.CONNECTIONSTATE_REQUEST, S.DISCONNECT_REQUEST].includes(f2.service) ? { channel: f2.body[0] } : {}) }, SECURE_SESSION_SERVICES);
    const outer = current;
    current = entry;
    try {
      const h = secure.handle(s, inner);
      if (h.note) note(h.note);
      if (h.forward && f2) dispatch(f2, inner, { ...rinfo, session: s });
    } finally { current = outer; }
  }
  const listen = (sock) => { sock.on('message', (msg, rinfo) => { if (sock === socket) onMessage(msg, rinfo); }); };
  if (socket) listen(socket);

  function answerSearch(msg, rinfo) {
    if (stopped || !accepting) return false;
    const buf = new Uint8Array(msg);
    const f = parseFrame(buf);
    if (!f || (f.service !== SERVICE.SEARCH_REQUEST && f.service !== SERVICE.SEARCH_REQUEST_EXTENDED)) return false;
    pending = [];
    const entry = record('rx', buf, { remote: `${rinfo.address}:${rinfo.port}`, proto: 'udp', via: 'multicast' });
    handling(entry, () => { if (faults.noSearch) note('Fault hook noSearch'); else onSearch(buf, rinfo, f.service === SERVICE.SEARCH_REQUEST_EXTENDED); });
    return true;
  }

  async function closeTcp(state) {
    if (!state.server) return;
    for (const c of [...tcpConns].filter((x) => x.server === state.server)) dropConn(c);
    await new Promise((resolve) => { try { state.server.close(() => resolve()); } catch { resolve(); } });
  }

  const sim = {
    get host() { return curHost; }, get port() { return boundPort; }, get advertise() { return advertise; }, get ia() { return ifaceNow(); }, get iaText() { return iaText(ifaceNow()); }, get name() { return nameNow(); }, get maxApdu() { return maxApdu; }, setMaxApdu(n) { if (!Number.isInteger(n) || n < 15 || n > 254) throw new RangeError(`Max APDU ${n}: erlaubt sind 15 bis 254`); maxApdu = n; }, get tunnelIas() { return tunnelNow(); }, line, devices: line.devices, log: line.log, ipLog, faults, get serial() { return [...serial]; },
    get tcp() { return { listening: !!tcp.server?.listening, port: tcp.server?.listening ? boundPort : null, connections: tcpConns.size, error: tcp.error?.code ?? (tcp.error ? String(tcp.error.message ?? tcp.error) : null) }; },
    channels: () => channels.map((c) => ({ channel: c.id, kind: c.kind, layer: c.layer, ia: c.ia, ...(c.local ? { localTl: true } : {}), slot: c.ia === null ? null : c.slot ?? tunnelNow().indexOf(c.ia), remote: `${c.ctrl.ip}:${c.ctrl.port}`, tcp: !!c.conn, ...(c.session ? { session: c.session.id } : {}) })),
    slots: slotInfo,
    get secure() { return !!secureNow(); },
    sessions: () => secure.list(),
    setBusConnected,
    answerSearch,
    onIpLog: (fn) => { logListeners.add(fn); return () => logListeners.delete(fn); },
    ipLogSince: (since = 0, limit = 1000) => { const entries = ipLog.filter((e) => e.n > since); return { entries: limit && entries.length > limit ? entries.slice(-limit) : entries, last: logSeq }; },
    async rebind({ host: nextHost, advertise: nextAdvertise, reuseAddr: reuseWanted = curReuse } = {}) {
      if (stopped) return 0;
      const reuse = reuseWanted || boundPort === KNXIP_PORT;
      const adv = nextAdvertise ?? (nextHost === '0.0.0.0' ? lanAddress() : nextHost);
      if (!socket) { curHost = nextHost; curReuse = reuse; advertise = adv; return 0; }
      if (nextHost === curHost && reuse === curReuse) { advertise = adv; return 0; }
      const next = await openSocket(nextHost, boundPort, reuse);
      const nextTcp = tcpWanted() ? await openTcp(nextHost, boundPort) : { server: null, error: null };
      const dropped = await closeAllChannels('moved to another network card');
      const oldTcp = tcp;
      tcp = nextTcp;
      await closeTcp(oldTcp);
      const old = socket;
      socket = next;
      curHost = nextHost;
      curReuse = reuse;
      boundPort = next.address().port;
      advertise = adv;
      listen(next);
      await new Promise((resolve) => { try { old.close(resolve); } catch { resolve(); } });
      return dropped;
    },
    get dormant() { return !socket; },
    get offersTcp() { return tcpWanted(); },
    async suspend() {
      if (stopped || !socket) return 0;
      accepting = false;
      const dropped = await closeAllChannels('Virtual is switched off');
      secure.stop();
      const oldTcp = tcp;
      tcp = noTcp();
      const old = socket;
      socket = null;
      await Promise.all([closeTcp(oldTcp), new Promise((resolve) => { try { old.close(resolve); } catch { resolve(); } })]);
      return dropped;
    },
    async resume({ port: nextPort = boundPort, reuseAddr: reuseWanted = false, avoid = null } = {}) {
      if (stopped || socket) return;
      const reuse = reuseWanted || nextPort === KNXIP_PORT;
      await openSockets(curHost, nextPort, reuse, avoid);
      curReuse = reuse;
      accepting = true;
      listen(socket);
    },
    ipFrames: (nameOrService) => (nameOrService === undefined ? [...ipLog] : ipLog.filter((e) => e.name === nameOrService || e.service === nameOrService)),
    disconnect: (channel) => { const ch = channels.find((c) => c.id === channel); return ch ? closeChannel(ch, { notify: true }) : Promise.resolve(); },
    disconnectAll: async ({ drain = false } = {}) => {
      const open = [...channels];
      if (drain) await drainQueues(open);
      await Promise.all(open.map((c) => closeChannel(c, { notify: true, reason: 'device restart' })));
      for (const c of [...tcpConns]) dropConn(c);
    },
    send: (cemi, srcIa = lineBaseNow() | 249) => line.tool(srcIa).send(Uint8Array.from(cemi)),
    groupWrite: (ga, data = [0], { src = lineBaseNow() | 249, small = true } = {}) => sim.send(buildGroupCemi({ code: CEMI.L_DATA_REQ, src, dst: parseGa(ga), service: 'write', data, small }), src),
    groupRead: (ga, { src = lineBaseNow() | 249 } = {}) => sim.send(buildGroupCemi({ code: CEMI.L_DATA_REQ, src, dst: parseGa(ga), service: 'read', data: [], small: false }), src),
    async stop() {
      if (stopped) return;
      await closeAllChannels('Virtual is stopping');
      stopped = true;
      secure.stop();
      for (const c of channels.splice(0)) clearTimeout(c.timer);
      if (owner) topo.stop();
      await closeTcp(tcp);
      if (socket) await new Promise((resolve) => { try { socket.close(resolve); } catch { resolve(); } });
    },
  };
  return sim;
}

import dgram from 'node:dgram';
import { parseFrame, isRouterTunnel, FAMILY, iaText, pickConnection, classify, routingSecuredBySearch, KNXIP_MULTICAST } from '../../shared/core/knxip.js';
import {
  TUNNEL_SERVICE as S, CONNECT_STATUS, buildConnectRequest, parseConnectResponse, buildDisconnectRequest, buildDisconnectResponse, parseChannelStatus, tunnelHpai, TUNNEL_LAYER,
} from '../../shared/core/knxip-tunnel.js';
import { createTunnelEngine, TUNNEL_TIMING } from '../../shared/server/knxip/tunnel-engine.js';
import { parseAddress, parseLData } from '../../shared/core/line-scan.js';
import { openSecureSocket } from '../../shared/server/knx-secure/ip-secure-tunnel.js';
import { openTcpSocket } from '../../shared/server/knxip/tcp-socket.js';
import { TCP_ROUTE_BACK_HPAI } from '../../shared/server/knx-secure/ip-secure-wire.js';

export const TUNNEL_LINK_TIMING = { connectMs: 3000, lateConnectMs: 10000, disconnectMs: 1000, ...TUNNEL_TIMING };

export class TunnelError extends Error {
  constructor(code, detail = '') { super(detail || code); this.name = 'TunnelError'; this.code = code; this.detail = detail; }
}

const wait = (ms) => new Promise((r) => { setTimeout(r, ms); });
const waitUnref = (ms) => new Promise((r) => { setTimeout(r, ms).unref?.(); });
const tunnelError = (code, detail = '') => new TunnelError(code, code === 'timeout' ? '' : detail);

export function connectionKeyOf(state, { ia = null } = {}) {
  if ((state?.automatic || state?.auto) && ia !== null && ia !== undefined) return pickConnection(state.result, { target: ia, avoid: state.avoid }) ?? state.active ?? null;
  return state?.active ?? null;
}

export function connectionTargetOf(state, { ia = null } = {}) {
  const key = connectionKeyOf(state, { ia });
  if (!key) return null;
  const result = state.result ?? {};
  if (String(key).startsWith('routing:')) {
    const name = String(key).slice(8);
    const iface = (result.interfaces ?? []).find((x) => x.name === name);
    if (!iface) return null;
    const onCard = (result.devices ?? []).filter((d) => ['router', 'both'].includes(classify(d.families ?? [])) && (d.found ?? []).includes(iface.address));
    const routers = onCard.filter((d) => typeof d.individualAddress === 'string').map((d) => parseAddress(d.individualAddress)).filter(Number.isInteger);
    const multicast = onCard.map((d) => d.multicast).find((m) => typeof m === 'string' && m) ?? KNXIP_MULTICAST;
    return { key, kind: 'routing', name, address: iface.address, multicast, routers, secured: routingSecuredBySearch(result, iface) };
  }
  const m = /^tunnel:([\d.]+):(\d+)$/.exec(key);
  if (!m) return null;
  const dev = (result.devices ?? []).find((d) => d.control?.ip === m[1] && d.control?.port === Number(m[2]));
  const local = (dev?.found ?? []).find((a) => /^\d+\.\d+\.\d+\.\d+$/.test(a)) ?? null;
  const ifaceIa = typeof dev?.individualAddress === 'string' ? parseAddress(dev.individualAddress) : null;
  return {
    key, kind: 'tunnel', name: dev?.connection?.name || dev?.name || m[1], ip: m[1], port: Number(m[2]), nat: !!dev?.connection?.nat, protocol: dev?.connection?.protocol ?? null, local,
    router: isRouterTunnel(result, key),
    secured: (dev?.secured ?? []).some((f) => f.id === FAMILY.TUNNELLING && f.version > 0),
    securedMgmt: (dev?.secured ?? []).some((f) => f.id === FAMILY.DEVICE_MGMT && f.version > 0),
    serial: dev?.serial ?? null,
    hostIa: ifaceIa !== null ? iaText(ifaceIa) : null,
    apdu: Number.isInteger(dev?.tunnelling?.maxApdu) ? dev.tunnelling.maxApdu : null,
    deviceIa: ifaceIa,
  };
}

const knownSecured = new Set();

export async function openTunnelLink(o = {}) {
  const { target } = o;
  if (target?.kind === 'tunnel' && target.protocol === 'auto') {
    try { return await openTunnelLinkOne({ ...o, target: { ...target, protocol: 'udp' } }); } catch (e) {
      if (!(e instanceof TunnelError) || e.code !== 'timeout') throw e;
      return openTunnelLinkOne({ ...o, target: { ...target, protocol: 'tcp' } });
    }
  }
  return openTunnelLinkOne(o, target?.kind === 'tunnel' && target.protocol === 'udp');
}

async function openTunnelLinkOne({ target, createSocket = (o) => dgram.createSocket(o), timing = {}, secureAccess = null, openSecure = openSecureSocket, openTcp = openTcpSocket, securedKeys = knownSecured } = {}, udpOnly = false) {
  if (!target) throw new TunnelError('none');
  if (target.kind !== 'tunnel') throw new TunnelError('none');
  const opts = { target, createSocket, timing, openSecure, openTcp };
  const needAccess = async () => {
    const access = (await secureAccess?.resolve(target)) ?? null;
    if (!access) throw new TunnelError('secureNoAccess');
    return access;
  };
  if (udpOnly && (target.secured || securedKeys.has(target.key))) throw new TunnelError('secureNeedsTcp');
  if (target.secured) return openVia(opts, await needAccess());
  if (securedKeys.has(target.key)) {
    const access = (await secureAccess?.resolve(target)) ?? null;
    if (access) return openVia(opts, access);
    securedKeys.delete(target.key);
  }
  try { return await openVia(opts, null); } catch (e) {
    if (!(e instanceof TunnelError) || e.code !== 'status' || e.detail !== 'E_CONNECTION_TYPE') throw e;
    securedKeys.add(target.key);
    if (udpOnly) throw new TunnelError('secureNeedsTcp');
    return openVia(opts, await needAccess());
  }
}

async function openVia({ target, createSocket, timing, openSecure, openTcp = openTcpSocket }, access) {
  const T = { ...TUNNEL_LINK_TIMING, ...timing };
  const tcp = !!access || target.protocol === 'tcp';
  let socket;
  if (access) {
    try { socket = await openSecure({ ip: target.ip, port: target.port, user: access.user, password: access.password, authCode: access.authCode, timing: T.secure }); } catch (e) {
      if (e?.code === 'secureLogin') access.discard?.();
      throw new TunnelError(e?.code ?? 'connect', e?.detail ?? '');
    }
  } else if (tcp) {
    try { socket = await openTcp({ ip: target.ip, port: target.port, timing: { connectMs: T.connectMs } }); } catch (e) { throw new TunnelError(e?.code ?? 'connect', e?.detail ?? ''); }
  } else socket = createSocket({ type: 'udp4' });
  const listeners = new Set();
  const errListeners = new Set();
  let ready = false;
  let closing = false;
  let channel = null;
  let ia = null;
  let engine = null;
  let dataIp = target.ip;
  let dataPort = target.port;
  let ctrl = null;
  let onConnect = null;
  let onDisconnected = null;

  const closeSocket = () => { try { socket.close(); } catch { } };
  const sendTo = (buf, port, ip) => new Promise((resolve, reject) => { socket.send(Buffer.from(buf), port, ip, (e) => (e ? reject(e) : resolve())); });
  const bind = () => new Promise((resolve, reject) => {
    socket.once('error', reject);
    socket.bind({ port: 0, address: target.local && !target.nat ? target.local : '0.0.0.0', exclusive: false }, () => { socket.removeListener('error', reject); resolve(); });
  });
  function drop(code = 'closed', detail = '', { disconnect = false } = {}) {
    if (!ready) return;
    ready = false;
    engine?.stop();
    for (const fn of [...errListeners]) { try { fn(new TunnelError(code, detail)); } catch { } }
    errListeners.clear();
    listeners.clear();
    if (!disconnect || channel === null) { closeSocket(); return; }
    closing = true;
    const done = new Promise((resolve) => { onDisconnected = resolve; });
    sendTo(buildDisconnectRequest(channel, ctrl), target.port, target.ip)
      .then(() => Promise.race([done, waitUnref(T.disconnectMs)]), () => {})
      .finally(closeSocket);
  }

  socket.on('error', () => {});
  socket.on('message', (msg, rinfo) => {
    const f = parseFrame(new Uint8Array(msg));
    if (!f) return;
    if (f.service === S.CONNECT_RESPONSE) { const r = parseConnectResponse(f.body); if (r) onConnect?.(r); return; }
    if (f.service === S.DISCONNECT_RESPONSE) { const r = parseChannelStatus(f.body); if (r?.channel === channel) onDisconnected?.(); return; }
    if (closing) return;
    if (!ready && f.service !== S.TUNNELING_REQUEST) return;
    if (engine?.handle(f, rinfo)) return;
    if (f.service === S.DISCONNECT_REQUEST) {
      const r = parseChannelStatus(f.body);
      if (r?.channel !== channel) return;
      socket.send(Buffer.from(buildDisconnectResponse(channel)), rinfo.port, rinfo.address, () => {});
      drop();
    }
  });

  if (tcp) socket.on('lost', () => drop('closed', access ? 'session' : 'tcp'));
  if (!tcp) { try { await bind(); } catch (e) { closeSocket(); throw new TunnelError('bind', String(e?.message ?? e)); } }
  ctrl = tcp ? TCP_ROUTE_BACK_HPAI : tunnelHpai(target.local, socket.address().port, target.nat);
  const connected = new Promise((resolve, reject) => {
    onConnect = (r) => {
      if (r.status === 0) resolve(r);
      else reject(new TunnelError('status', CONNECT_STATUS[r.status] ?? `0x${r.status.toString(16)}`));
    };
  });
  connected.catch(() => {});
  const connectSentAt = Date.now();
  try {
    await sendTo(buildConnectRequest(ctrl, ctrl, TUNNEL_LAYER.LINK), target.port, target.ip);
    const r = await Promise.race([connected, wait(T.connectMs).then(() => { throw new TunnelError('timeout'); })]);
    channel = r.channel;
    ia = r.ia;
    dataIp = r.data && !r.data.routeBack && r.data.ip !== '0.0.0.0' ? r.data.ip : target.ip;
    dataPort = r.data && !r.data.routeBack && r.data.port ? r.data.port : target.port;
    engine = createTunnelEngine({
      channel, hpai: ctrl, control: { ip: target.ip, port: target.port }, data: { ip: dataIp, port: dataPort }, send: (buf, to) => sendTo(buf, to.port, to.ip), timing: T, reliable: tcp, makeError: tunnelError,
      onFrame: (cemi) => { for (const fn of [...listeners]) { try { fn(cemi); } catch { } } },
      onLoss: (code, detail) => drop(code, detail, { disconnect: true }),
    });
    ready = true;
    if (access?.confirm) { const tunnelIa = Number.isInteger(ia) ? iaText(ia) : null; setImmediate(() => { try { access.confirm({ tunnelIa }); } catch { } }); }
  } catch (e) {
    if (!tcp && e instanceof TunnelError && e.code === 'timeout' && channel === null) {
      onConnect = (r) => {
        if (r.status !== 0 || !Number.isInteger(r.channel)) return;
        try { socket.send(Buffer.from(buildDisconnectRequest(r.channel, ctrl)), target.port, target.ip, () => {}); } catch { }
      };
      const rest = Math.max(0, (T.lateConnectMs ?? 10000) - (Date.now() - connectSentAt));
      setTimeout(closeSocket, rest).unref?.();
    } else closeSocket();
    throw e instanceof TunnelError ? e : new TunnelError('connect', String(e?.message ?? e));
  }

  const link = {
    ia,
    maxApdu: target.apdu ?? null,
    interfaceIa: target.deviceIa ?? null,
    endpoint: { key: target.key, ip: target.ip, port: target.port, local: target.local ?? null, nat: !!target.nat, secured: !!(access || target.secured || target.securedMgmt) },
    send(cemi) {
      if (!ready) return Promise.reject(new TunnelError('closed'));
      if (parseLData(cemi)?.kind !== 'req') return Promise.reject(new TunnelError('frameNotAllowed'));
      return engine.send(cemi);
    },
    listen(fn, onError) {
      listeners.add(fn);
      if (typeof onError === 'function') {
        errListeners.add(onError);
        if (!ready) setImmediate(() => { if (errListeners.delete(onError)) { try { onError(new TunnelError('closed')); } catch { } } });
      }
      return () => { listeners.delete(fn); if (typeof onError === 'function') errListeners.delete(onError); };
    },
  };

  async function close() {
    if (closing) return;
    closing = true;
    engine?.stop();
    const was = ready;
    ready = false;
    if (was && channel !== null) {
      try {
        const done = new Promise((resolve) => { onDisconnected = resolve; });
        await sendTo(buildDisconnectRequest(channel, ctrl), target.port, target.ip);
        await Promise.race([done, wait(T.disconnectMs)]);
      } catch { }
    }
    errListeners.clear();
    listeners.clear();
    closeSocket();
  }

  return { link, close, isOpen: () => ready };
}

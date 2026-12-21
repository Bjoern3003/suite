import { parseFrame, iaText } from '../../../shared/core/knxip.js';
import {
  TUNNEL_SERVICE as S, CONNECT_STATUS, buildConnectRequest, parseConnectResponse, buildDisconnectRequest,
  buildDisconnectResponse, parseChannelStatus, tunnelHpai, TUNNEL_LAYER, LAYER_REFUSED, NO_MORE_CONNECTIONS,
} from '../../../shared/core/knxip-tunnel.js';
import { createTunnelEngine } from '../../../shared/server/knxip/tunnel-engine.js';
import { parseLData } from '../../../shared/core/line-scan.js';
import { rfLinkFrame } from '../../core/cemi-rf.js';
import { openSecureSocket } from '../../../shared/server/knx-secure/ip-secure-tunnel.js';
import { openTcpSocket } from '../../../shared/server/knxip/tcp-socket.js';
import { TCP_ROUTE_BACK_HPAI } from '../../../shared/server/knx-secure/ip-secure-wire.js';
import { BusError, wait, bind, sendTo, closeSocket } from './bus-util.js';
import { openInterfaceMgmt } from '../../../shared/server/knxip/interface-mgmt.js';
import { readTunnels, isUniqueError, UNIQUE_TIMING, UNIQUE_MGMT_TIMING } from './tunnel-unique.js';

const CLOUD_CONNECT_MS = 15000;

export function createTunnelLink({ busmon, T, createSocket, openTcp = openTcpSocket, secureAccess, cloudConnect = null, logConn, logFrame, onFrame, drop, attach, detach, connectionsOf = () => [], openMgmt = null, trackClosing = (key, p) => p, settleKey = async () => {} }) {
  const withOpen = (e, tg, tunnels = null) => {
    if (!isUniqueError(e)) return e;
    let open = [];
    try { open = connectionsOf(tg.key, tg.hubEntry) ?? []; } catch { open = []; }
    e.params = { ...(e.params ?? {}), open, ...(tunnels && { tunnels }) };
    return e;
  };
  const mgmtOf = (tg, signal) => async () => {
    await settleKey(tg.key);
    if (signal?.aborted) throw Object.assign(new Error('Abgebrochen'), { name: 'AbortError' });
    const s = await (openMgmt ? openMgmt(tg, signal) : openInterfaceMgmt({ ip: tg.ip, port: tg.port, local: tg.local ?? null, nat: !!tg.nat, createSocket, timing: { ...UNIQUE_MGMT_TIMING, ...(T.mgmt ?? {}) }, signal }));
    let closed = null;
    return { get channel() { return s.channel; }, read: (o) => s.read(o), close: () => (closed ??= trackClosing(tg.key, s.close())) };
  };
  async function explainUnique(tg, first) {
    const U = { ...UNIQUE_TIMING, ...(T.unique ?? {}) };
    const outer = tg.uniqueSignal ?? tg.signal ?? null;
    const ac = new AbortController();
    const onOuter = () => ac.abort();
    if (outer?.aborted) ac.abort(); else outer?.addEventListener('abort', onOuter, { once: true });
    let timedOut = false;
    const timer = setTimeout(() => { timedOut = true; ac.abort(); }, U.totalMs);
    timer.unref?.();
    const log = (event, fields) => logConn(event, { key: tg.key, hubEntry: tg.hubEntry }, fields);
    try {
      const r = await readTunnels({ openMgmt: mgmtOf(tg, ac.signal), log, timing: U });
      if (outer?.aborted) throw new BusError('closed');
      return withOpen(first, tg, r.state === 'ok' ? r : { state: 'unreadable', detail: r.detail });
    } catch (e) {
      if (outer?.aborted) throw new BusError('closed');
      if (e?.name === 'AbortError' && timedOut) { log('unique-unreadable', { detail: 'timeout' }); return withOpen(first, tg, { state: 'unreadable', detail: 'timeout' }); }
      throw e;
    } finally { clearTimeout(timer); outer?.removeEventListener('abort', onOuter); }
  }

  const securedKeys = new Set();
  async function open(tg) {
    if (tg.cloud) return openCloud(tg);
    if (tg.protocol === 'auto') {
      try { return await openOne({ ...tg, protocol: 'udp' }); } catch (e) {
        if (!(e instanceof BusError) || e.code !== 'timeout') throw e;
        return openOne({ ...tg, protocol: 'tcp' });
      }
    }
    return openOne(tg, tg.protocol === 'udp');
  }
  async function openOne(tg, udpOnly = false) {
    if (busmon && tg.router) throw new BusError('busmonitorRouter');
    if (udpOnly && (tg.secured || securedKeys.has(tg.key))) throw new BusError('secureNeedsTcp');
    const viaSecure = (access) => openVia(tg, access).catch((e) => { throw withOpen(e, tg, { state: 'secure' }); });
    if (tg.secured) {
      const access = (await secureAccess?.(tg)) ?? null;
      if (!access) throw new BusError('secureNoAccess');
      return viaSecure(access);
    }
    if (securedKeys.has(tg.key)) {
      const access = (await secureAccess?.(tg)) ?? null;
      if (access) return viaSecure(access);
      securedKeys.delete(tg.key);
    }
    try { return await openVia(tg, null); } catch (e) {
      if (isUniqueError(e)) { if (busmon) throw withOpen(e, tg, { state: 'busmonitor' }); throw await explainUnique(tg, e); }
      if (e?.code !== 'status' || e.detail !== 'E_CONNECTION_TYPE') throw e;
      securedKeys.add(tg.key);
      if (udpOnly) throw new BusError('secureNeedsTcp');
      const access = (await secureAccess?.(tg)) ?? null;
      if (access) return viaSecure(access);
      throw new BusError('secureNoAccess');
    }
  }
  async function openCloud(tg) {
    if (tg.missing) throw new BusError(tg.serial ? 'cloudDevice' : 'cloudProject');
    const access = (await secureAccess?.(tg)) ?? null;
    if (!access) throw new BusError('cloudAccess');
    if (tg.signal?.aborted) throw new BusError('closed');
    if (!cloudConnect) throw new BusError('none');
    const cloud = cloudConnect(tg);
    try { return await openVia(tg, access, cloud); } catch (e) {
      if (tg.signal?.aborted) throw new BusError('closed');
      const why = cloud.error();
      throw why ?? (e?.code === 'secureLogin' ? new BusError('cloudAccess') : e);
    }
  }
  async function openVia(tg, access, cloud = null) {
    const connectMs = cloud ? Math.max(T.connectMs, 10000) : T.connectMs;
    const stop = new Promise((_, reject) => { tg.signal?.addEventListener('abort', () => reject(new BusError('closed')), { once: true }); });
    stop.catch(() => {});
    const tcp = !!access || tg.protocol === 'tcp';
    let socket;
    if (access) {
      try { socket = await openSecureSocket({ ip: tg.ip, port: tg.port, user: access.user, password: access.password, authCode: access.authCode, timing: cloud ? { ...T.secure, connectMs: CLOUD_CONNECT_MS } : T.secure, ...(cloud && { createConnection: cloud.createConnection }) }); } catch (e) { if (e?.code === 'secureLogin') access.discard?.(); throw new BusError(e?.code ?? 'connect', e?.detail ?? ''); }
    } else if (tcp) {
      try { socket = await openTcp({ ip: tg.ip, port: tg.port, timing: { connectMs: T.connectMs } }); } catch (e) { throw new BusError(e?.code ?? 'connect', e?.detail ?? ''); }
    } else socket = createSocket({ type: 'udp4' });
    cloud?.established();
    const c = { ...tg, socket, secureSession: !!access, tcp, ready: false, channel: null, ia: null, engine: null, listeners: new Set(), errListeners: new Set() };
    if (!tcp) { try { await bind(socket, 0, tg.local && !tg.nat ? tg.local : '0.0.0.0'); } catch (e) { closeSocket(socket); throw new BusError('bind', String(e?.message ?? e)); } }
    const ctrl = tcp ? TCP_ROUTE_BACK_HPAI : tunnelHpai(tg.local, socket.address().port, tg.nat);
    const connected = new Promise((resolve, reject) => {
      c.onConnect = (r) => {
        c.connecting = false;
        if (r.status === 0) { resolve(r); return; }
        const name = CONNECT_STATUS[r.status] ?? `0x${r.status.toString(16)}`;
        logConn('connect-refused', c, { to: `${tg.ip}:${tg.port}`, status: `0x${r.status.toString(16).padStart(2, '0')}`, name, layer: busmon ? 'busmonitor' : 'link', ...(c.secureSession && { secure: 1 }), ...(tcp && { tcp: 1 }) });
        const code = !busmon ? 'status' : LAYER_REFUSED.has(r.status) ? 'busmonitorUnsupported' : r.status === NO_MORE_CONNECTIONS ? 'busmonitorBusy' : 'status';
        reject(new BusError(code, name));
      };
    });
    socket.on('error', () => {});
    socket.on('message', (msg, rinfo) => onMessage(c, new Uint8Array(msg), rinfo));
    if (tcp) socket.on('lost', (why) => { if (c.ready && !c.closing) { logConn('session-lost', c, { why }); drop(c, 'closed', 'session'); } });
    attach(c);
    const connectSentAt = Date.now();
    const lateRelease = () => {
      c.onConnect = (r) => {
        if (r.status !== 0 || !Number.isInteger(r.channel)) return;
        try { socket.send(Buffer.from(buildDisconnectRequest(r.channel, ctrl)), tg.port, tg.ip, () => {}); } catch { }
        logConn('late-connect-closed', c, { channel: r.channel });
      };
    };
    if (!tcp) c.onAbortConnect = lateRelease;
    try {
      c.connecting = true;
      await sendTo(socket, buildConnectRequest(ctrl, ctrl, busmon ? TUNNEL_LAYER.BUSMONITOR : TUNNEL_LAYER.LINK), tg.port, tg.ip);
      const r = await Promise.race([connected, stop, wait(connectMs).then(() => { throw new BusError('timeout'); })]);
      c.channel = r.channel;
      c.ia = r.ia;
      c.dataIp = r.data && !r.data.routeBack && r.data.ip !== '0.0.0.0' ? r.data.ip : tg.ip;
      c.dataPort = r.data && !r.data.routeBack && r.data.port ? r.data.port : tg.port;
      c.ctrl = ctrl;
      c.engine = createTunnelEngine({
        channel: c.channel, hpai: ctrl, control: { ip: tg.ip, port: tg.port }, data: { ip: c.dataIp, port: c.dataPort }, send: (buf, to) => sendTo(socket, buf, to.port, to.ip), timing: T, reliable: tcp,
        makeError: (code, detail) => new BusError(code, detail), onFrame: (cemi) => onFrame(c, cemi), onLoss: (code, detail) => drop(c, code, detail), onEvent: (name, fields) => logConn(name, c, fields),
      });
      c.ready = true;
      if (access?.confirm) { const tunnelIa = Number.isInteger(c.ia) ? iaText(c.ia) : null; setImmediate(() => { try { access.confirm({ tunnelIa }); } catch { } }); }
      logConn('opened', c, { ia: Number.isInteger(c.ia) ? iaText(c.ia) : null, channel: c.channel, data: `${c.dataIp}:${c.dataPort}` });
    } catch (e) {
      detach(c);
      if (!tcp && e instanceof BusError && e.code === 'timeout') {
        lateRelease();
        const rest = Math.max(0, (T.lateConnectMs ?? 10000) - (Date.now() - connectSentAt));
        const timer = setTimeout(() => closeSocket(socket), rest);
        timer.unref?.();
      } else closeSocket(socket);
      throw e instanceof BusError ? e : new BusError('connect', String(e?.message ?? e));
    }
  }

  function onMessage(c, b, rinfo) {
    const f = parseFrame(b);
    if (!f) return;
    if (f.service === S.CONNECT_RESPONSE) { const r = parseConnectResponse(f.body); if (r) c.onConnect?.(r); return; }
    if (f.service === S.DISCONNECT_RESPONSE) { const r = parseChannelStatus(f.body); if (r?.channel === c.channel) c.onDisconnected?.(); return; }
    if (c.closing) return;
    if (!c.ready && f.service !== S.TUNNELING_REQUEST) return;
    if (c.engine?.handle(f, rinfo)) return;
    if (f.service === S.DISCONNECT_REQUEST) {
      const r = parseChannelStatus(f.body);
      if (r?.channel !== c.channel) return;
      c.closedByPeer = true;
      try { c.socket.send(Buffer.from(buildDisconnectResponse(c.channel)), rinfo.port, rinfo.address, () => closeSocket(c.socket)); } catch { closeSocket(c.socket); }
      logConn('disconnect-request', c);
      drop(c, 'closed');
    }
  }

  function send(c, cemi, log = false) {
    if (parseLData(cemi)?.kind !== 'req') return Promise.reject(new BusError('frameNotAllowed'));
    const out = c.medium === 'RF' ? rfLinkFrame(cemi) : cemi;
    return c.engine.send(out, { onStart: log ? () => logFrame(c, 'out', out) : undefined });
  }

  return { open, send };
}

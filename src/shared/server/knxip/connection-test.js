import dgram from 'node:dgram';
import { parseFrame, mergeDevice, tunnelCapabilities, buildDescriptionRequestNat, SERVICE, parseTargets, KNXIP_PORT } from '../../core/knxip.js';
import { askFrame, extendedSearchBytes } from './extended-search.js';
import {
  TUNNEL_SERVICE as S, CONNECT_STATUS, buildConnectRequest, parseConnectResponse, buildDisconnectRequest, parseChannelStatus, tunnelHpai, TUNNEL_LAYER,
} from '../../core/knxip-tunnel.js';
import { openTcpSocket } from './tcp-socket.js';
import { openSecureSocket } from '../knx-secure/ip-secure-tunnel.js';
import { TCP_ROUTE_BACK_HPAI } from '../knx-secure/ip-secure-wire.js';

export const SECURE_TUNNEL_USER = 2;
export const SECURE_USER_TRIAL = [2, 3, 4, 5, 6, 7, 8, 9, 1];
const PASS_CODES = new Set(['status', 'timeout', 'secureLogin', 'secureServer', 'secureSession']);

export const TEST_TIMING = { connectMs: 3000, disconnectMs: 500, describeMs: 1000, pauseMs: 200, lateConnectMs: 10000 };
export const tunnelUsers = (slots) => (Number.isInteger(slots) && slots > 0 ? [...Array.from({ length: slots }, (_, i) => i + 2), 1] : SECURE_USER_TRIAL);
const UDP_ROUTE_BACK = tunnelHpai(null, 0, true);
const fail = (code, detail = '') => Object.assign(new Error(detail || code), { code, detail });

export function createConnectionTester({ createUdp = () => dgram.createSocket({ type: 'udp4' }), openTcp = openTcpSocket, openSecure = openSecureSocket, accessCandidates = null, timing = {}, now = () => Date.now(), onEvent = null } = {}) {
  const emit = (e) => { try { onEvent?.(e); } catch { } };
  const T = { ...TEST_TIMING, ...timing };

  async function attempt(protocol, { ip, port, password = '', user = SECURE_TUNNEL_USER, authCode = null }) {
    let socket;
    let timer = null;
    let sentAt = null;
    let late = false;
    let channelOk = false;
    const udp = !password && protocol !== 'tcp';
    const routeBack = password || protocol === 'tcp' ? TCP_ROUTE_BACK_HPAI : UDP_ROUTE_BACK;
    try {
      if (password) socket = await openSecure({ ip, port, user, password, authCode, timing: { connectMs: T.connectMs, responseMs: T.connectMs, statusMs: T.connectMs } });
      else if (protocol === 'tcp') socket = await openTcp({ ip, port, timing: { connectMs: T.connectMs } });
      else {
        socket = createUdp();
        await new Promise((resolve, reject) => { socket.once('error', reject); socket.bind({ port: 0, address: '0.0.0.0', exclusive: false }, () => { socket.removeListener('error', reject); resolve(); }); });
      }
      socket.on('error', () => {});
      const connected = new Promise((resolve, reject) => {
        socket.on('message', (msg) => {
          const f = parseFrame(new Uint8Array(msg));
          if (f?.service !== S.CONNECT_RESPONSE) return;
          const r = parseConnectResponse(f.body);
          if (!r) return;
          if (late) {
            if (r.status === 0 && Number.isInteger(r.channel)) { try { socket.send(Buffer.from(buildDisconnectRequest(r.channel, routeBack)), port, ip, () => {}); } catch { } }
            return;
          }
          if (r.status === 0) resolve(r); else reject(fail('status', CONNECT_STATUS[r.status] ?? `0x${r.status.toString(16)}`));
        });
        const plainTcp = !password && protocol === 'tcp';
        socket.on('lost', () => reject(fail('connect', password ? 'closedAfterLogin' : plainTcp ? 'closedByDevice' : 'closed')));
        timer = setTimeout(() => { if (udp) late = true; reject(fail('timeout', plainTcp ? 'noAnswer' : '')); }, T.connectMs);
        timer.unref?.();
      });
      connected.catch(() => {});
      sentAt = Date.now();
      await new Promise((resolve, reject) => { socket.send(Buffer.from(buildConnectRequest(routeBack, routeBack, TUNNEL_LAYER.LINK)), port, ip, (e) => (e ? reject(fail('connect', String(e?.message ?? e))) : resolve())); });
      const r = await connected;
      channelOk = true;
      emit({ event: 'opened', ip, port, protocol: password ? 'tcp' : protocol, secure: !!password, tcp: !udp, channel: r.channel });
      clearTimeout(timer);
      const bye = new Promise((resolve) => {
        socket.on('message', (msg) => { const f = parseFrame(new Uint8Array(msg)); if (f?.service === S.DISCONNECT_RESPONSE && parseChannelStatus(f.body)?.channel === r.channel) resolve(); });
        timer = setTimeout(resolve, T.disconnectMs);
        timer.unref?.();
      });
      await new Promise((resolve) => { socket.send(Buffer.from(buildDisconnectRequest(r.channel, routeBack)), port, ip, () => resolve()); });
      await bye;
      emit({ event: 'closed', ip, port, protocol: password ? 'tcp' : protocol, secure: !!password, tcp: !udp, channel: r.channel, reason: 'done' });
    } finally {
      clearTimeout(timer);
      if (socket && udp && late && !channelOk && sentAt !== null) {
        const s = socket;
        setTimeout(() => { try { s.close(); } catch { } }, Math.max(0, T.lateConnectMs - (Date.now() - sentAt))).unref?.();
      } else {
        try { socket?.close(); } catch { }
      }
    }
  }

  const ask = (open, bytes, wanted, port, ip) => askFrame({ open, bytes, wanted, ip, port, timeoutMs: T.describeMs });
  const openUdp = async () => {
    const socket = createUdp();
    await new Promise((resolve, reject) => { socket.once('error', reject); socket.bind({ port: 0, address: '0.0.0.0', exclusive: false }, () => { socket.removeListener('error', reject); resolve(); }); });
    return socket;
  };

  async function describe({ ip, port }) {
    const { udp: ext, tcp: extTcp } = extendedSearchBytes();
    const fromExt = (r) => (r ? { caps: tunnelCapabilities(mergeDevice(null, r)), source: 'searchExtended', tunnels: r.tunnelling?.slots?.length || null } : null);
    const viaExt = fromExt(await ask(openUdp, ext, SERVICE.SEARCH_RESPONSE_EXTENDED, port, ip))
      ?? fromExt(await ask(() => openTcp({ ip, port, timing: { connectMs: T.describeMs } }), extTcp, SERVICE.SEARCH_RESPONSE_EXTENDED, port, ip));
    if (viaExt) return viaExt;
    const d = await ask(openUdp, buildDescriptionRequestNat(), SERVICE.DESCRIPTION_RESPONSE, port, ip);
    return d ? { caps: tunnelCapabilities(mergeDevice(null, d)), source: 'description', tunnels: null } : null;
  }

  async function test(input) {
    const body = input && typeof input === 'object' ? input : {};
    const ip = typeof body.ip === 'string' ? body.ip.trim() : '';
    const p = parseTargets(ip, { max: 1 });
    if (!p.ok || p.addresses.length !== 1 || p.addresses[0] !== ip) return { ok: false, protocol: null, ms: 0, code: 'invalid', detail: 'ip', attempts: [] };
    const port = body.port === undefined || body.port === null || body.port === '' ? KNXIP_PORT : Number(body.port);
    if (!Number.isInteger(port) || port < 1 || port > 65535) return { ok: false, protocol: null, ms: 0, code: 'invalid', detail: 'port', attempts: [] };
    const password = typeof body.password === 'string' ? body.password : '';
    const info = await describe({ ip, port });
    const caps = info?.caps ? { ...info.caps, source: info.source, tunnels: info.tunnels } : null;
    const secureKnown = info?.source === 'searchExtended';
    const users = tunnelUsers(info?.tunnels);
    const explicit = body.protocol === 'udp' || body.protocol === 'tcp' ? body.protocol : null;
    if (explicit === 'udp' && !password && secureKnown && caps?.secure === true) return { ok: false, protocol: 'udp', ms: 0, code: 'secureNeedsTcp', capabilities: caps, attempts: [] };
    const wanted = explicit ? [explicit] : caps && !caps.tcp ? ['udp'] : ['udp', 'tcp'];
    const attempts = [];
    const run = async (protocol, extra = {}) => {
      const t0 = now();
      try {
        await attempt(protocol, { ip, port, ...extra });
        attempts.push({ protocol, ok: true, ms: now() - t0, ...(extra.password && { secure: true, user: extra.user }) });
        return true;
      } catch (e) {
        attempts.push({ protocol, ok: false, ms: now() - t0, code: PASS_CODES.has(e?.code) ? e.code : 'connect', detail: e?.detail ?? String(e?.message ?? e), ...(extra.password && { secure: true, user: extra.user }) });
        emit({ event: 'failed', ip, port, protocol, secure: !!extra.password, tcp: protocol === 'tcp' || !!extra.password, code: attempts[attempts.length - 1].code, detail: attempts[attempts.length - 1].detail });
        return false;
      }
    };
    const answer = (source = null) => {
      const good = attempts.find((a) => a.ok);
      const shown = good ?? attempts[0];
      return { ok: !!good, protocol: shown.protocol, ms: shown.ms, ...(caps && { capabilities: caps }), ...(good?.secure && { secure: true, source, user: good.user }), ...(!good && { code: shown.code, detail: shown.detail }), attempts };
    };
    const runUsers = async (extra) => {
      let first = true;
      for (const user of users) {
        if (!first && T.pauseMs > 0) await new Promise((resolve) => { const h = setTimeout(resolve, T.pauseMs); h.unref?.(); });
        first = false;
        if (await run('tcp', { ...extra, user })) return true;
        if (attempts[attempts.length - 1].code !== 'secureLogin') return false;
      }
      return false;
    };
    if (password) {
      await runUsers({ password });
      const r = answer('dialog');
      return !r.ok && r.code === 'secureLogin' ? { ...r, detail: 'allUsers' } : r;
    }
    const secureFirst = caps?.secure === true && explicit !== 'udp';
    if (!secureFirst) for (const protocol of wanted) if (await run(protocol)) return answer();
    const tcpDropped = !secureKnown && attempts.some((a) => a.protocol === 'tcp' && !a.secure && !a.ok && (a.detail === 'closedByDevice' || a.detail === 'noAnswer'));
    if (secureFirst || tcpDropped || (accessCandidates && attempts.some((a) => a.code === 'status' && a.detail === 'E_CONNECTION_TYPE'))) {
      let list = [];
      try { list = (accessCandidates ? await accessCandidates(ip, port) : null) ?? []; } catch { list = []; }
      for (const c of list) {
        const known = Number.isInteger(c.user) && c.user > 0;
        if (known ? await run('tcp', { password: c.password, user: c.user, authCode: c.authCode ?? null }) : await runUsers({ password: c.password, authCode: c.authCode ?? null })) return answer(c.source ?? null);
      }
      const last = attempts[attempts.length - 1];
      if (!list.length || last.code === 'secureLogin' || last.code === 'secureServer') {
        return { ok: false, protocol: 'tcp', ms: last?.ms ?? 0, ...(caps && { capabilities: caps }), code: 'passwordRequired', detail: list.length ? 'rejected' : 'none', attempts };
      }
      return { ok: false, protocol: 'tcp', ms: last.ms, ...(caps && { capabilities: caps }), code: last.code, detail: last.detail, attempts };
    }
    return answer();
  }
  return { test };
}

export function accessCandidatesFor({ secureAccess, getResult }) {
  if (!secureAccess?.candidates) return null;
  return async (ip, port) => {
    const dev = (getResult?.()?.devices ?? []).find((d) => d.control?.ip === ip && d.control?.port === port);
    const hostIa = typeof dev?.individualAddress === 'string' && /^\d+\.\d+\.\d+$/.test(dev.individualAddress) ? dev.individualAddress : null;
    return secureAccess.candidates({ key: `tunnel:${ip}:${port}`, serial: dev?.serial ?? null, hostIa, purpose: 'tunnel' });
  };
}

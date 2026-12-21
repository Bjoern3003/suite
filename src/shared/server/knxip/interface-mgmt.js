import { buildMgmtConnectRequest, buildConfigRequest, buildConfigAck, parseConfigRequest, parseConfigAck, buildPropRead, parsePropCon, buildPropWrite, parsePropWriteCon, MGMT_SERVICE } from '../../core/knxip-mgmt.js';
import { TUNNEL_SERVICE as S, buildDisconnectRequest, buildDisconnectResponse, parseConnectResponse, parseChannelStatus, tunnelHpai, CONNECT_STATUS } from '../../core/knxip-tunnel.js';
import { parseFrame } from '../../core/knxip.js';
import { TCP_ROUTE_BACK_HPAI } from '../knx-secure/ip-secure-wire.js';

export const MGMT_TIMING = Object.freeze({ connectMs: 3000, lateConnectMs: 10000, ackMs: 10000, ackRepeats: 3, replyMs: 3000, disconnectMs: 1000 });

export class MgmtError extends Error {
  constructor(code, status = null) { super(status === null ? code : `${code} ${CONNECT_STATUS[status] ?? `0x${status.toString(16)}`}`); this.code = code; this.status = status; }
}
const abortError = () => Object.assign(new Error('Abgebrochen'), { name: 'AbortError' });

const E_CONNECTION_TYPE = 0x22;
const SECURE_CODES = new Set(['secureLogin', 'secureServer', 'secureNoAccess']);

export async function openInterfaceMgmt(options) {
  const { secure = null } = options;
  if (!secure) return openMgmtOnce({ ...options, viaSecure: false });
  if (!secure.known) {
    try { return await openMgmtOnce({ ...options, viaSecure: false }); } catch (e) { if (!(e instanceof MgmtError && e.code === 'refused' && e.status === E_CONNECTION_TYPE)) throw e; }
  }
  if (!secure.open) throw new MgmtError('secureNoAccess');
  return openMgmtOnce({ ...options, viaSecure: true });
}

async function openMgmtOnce({ ip, port, local = null, nat = false, createSocket, timing = {}, signal = null, secure = null, viaSecure = false }) {
  const T = { ...MGMT_TIMING, ...timing };
  const waiters = new Set();
  let channel = null;
  let peerClosed = false;
  let late = false;
  let seq = 0;
  let seqIn = 0;
  const cons = [];
  const reliable = viaSecure;
  let socket = null;
  if (viaSecure) {
    try { socket = await secure.open({ signal }); } catch (e) {
      if (e?.name === 'AbortError' || signal?.aborted) throw e?.name === 'AbortError' ? e : abortError();
      throw new MgmtError(SECURE_CODES.has(e?.code) ? e.code : 'secureSession');
    }
    socket.on('error', () => {});
  } else { socket = createSocket({ type: 'udp4' }); socket.on('error', () => {}); }
  const send = (buf, p, a) => new Promise((resolve, reject) => { socket.send(Buffer.from(buf), p, a, (e) => (e ? reject(e) : resolve())); });
  const waitFor = (pred, ms) => new Promise((resolve) => {
    const done = (v) => { waiters.delete(w); clearTimeout(timer); signal?.removeEventListener('abort', onAbort); resolve(v); };
    const w = (f) => { if (pred(f)) done(f); };
    const onAbort = () => done(null);
    const timer = setTimeout(() => done(null), ms);
    waiters.add(w);
    if (signal?.aborted) onAbort(); else signal?.addEventListener('abort', onAbort, { once: true });
  });
  const closeSocket = () => { try { socket.close(); } catch { } };
  let ctrl = null;
  const releaseChannel = (ch) => { try { socket.send(Buffer.from(buildDisconnectRequest(ch, ctrl)), port, ip, () => {}); } catch { } };
  const giveUp = (sentAt) => {
    late = true;
    const timer = setTimeout(closeSocket, Math.max(0, T.lateConnectMs - (Date.now() - sentAt)));
    timer.unref?.();
  };
  if (!viaSecure) {
    try {
      await new Promise((resolve, reject) => {
        socket.once('error', reject);
        socket.bind({ port: 0, address: local && !nat ? local : '0.0.0.0', exclusive: false }, () => { socket.removeListener('error', reject); resolve(); });
      });
    } catch { closeSocket(); throw new MgmtError('error'); }
    ctrl = tunnelHpai(local, socket.address().port, nat);
  } else ctrl = TCP_ROUTE_BACK_HPAI;
  let dataIp = ip;
  let dataPort = port;
  socket.on('message', (msg, rinfo) => {
    const f = parseFrame(new Uint8Array(msg));
    if (!f) return;
    if (f.service === S.CONNECT_RESPONSE) {
      const r = parseConnectResponse(f.body);
      if (!r) return;
      if (late) { if (r.status === 0 && Number.isInteger(r.channel)) releaseChannel(r.channel); return; }
      for (const w of [...waiters]) w({ kind: 'connect', r });
      return;
    }
    if (f.service === S.DISCONNECT_RESPONSE) { const r = parseChannelStatus(f.body); if (r) for (const w of [...waiters]) w({ kind: 'disconnected', ...r }); return; }
    if (f.service === S.DISCONNECT_REQUEST) {
      const r = parseChannelStatus(f.body);
      if (channel === null || r?.channel !== channel) return;
      const ch = channel;
      channel = null;
      peerClosed = true;
      try { socket.send(Buffer.from(buildDisconnectResponse(ch, 0)), rinfo?.port ?? port, rinfo?.address ?? ip, () => {}); } catch { }
      for (const w of [...waiters]) w({ kind: 'closed' });
      return;
    }
    if (f.service === MGMT_SERVICE.CONFIGURATION_ACK) { const a = parseConfigAck(f.body); if (a && a.channel === channel) for (const w of [...waiters]) w({ kind: 'ack', seq: a.seq, status: a.status }); return; }
    if (f.service === MGMT_SERVICE.CONFIGURATION_REQUEST) {
      const q = parseConfigRequest(f.body);
      if (!q || q.channel !== channel) return;
      if (!reliable) {
        const ack = () => socket.send(Buffer.from(buildConfigAck(channel, q.seq)), rinfo.port, rinfo.address, () => {});
        if (q.seq === ((seqIn - 1) & 0xff)) { ack(); return; }
        if (q.seq !== seqIn) return;
        ack();
        seqIn = (seqIn + 1) & 0xff;
      }
      const hit = { kind: 'con', cemi: Uint8Array.from(q.cemi) };
      cons.push(hit);
      for (const w of [...waiters]) w(hit);
    }
  });

  const connected = waitFor((f) => f.kind === 'connect', T.connectMs);
  const sentAt = Date.now();
  try { await send(buildMgmtConnectRequest(ctrl, ctrl), port, ip); } catch { closeSocket(); throw new MgmtError('error'); }
  const c = await connected;
  if (signal?.aborted) {
    if (c?.r.status === 0 && Number.isInteger(c.r.channel)) { channel = c.r.channel; await closeSession(); } else giveUp(sentAt);
    throw abortError();
  }
  if (!c) { if (viaSecure) closeSocket(); else giveUp(sentAt); throw new MgmtError('noReply'); }
  if (c.r.status !== 0) {
    closeSocket();
    if (viaSecure && c.r.status === E_CONNECTION_TYPE) throw new MgmtError('secureSession', c.r.status);
    throw new MgmtError(c.r.status === 0x24 ? 'busy' : 'refused', c.r.status);
  }
  channel = c.r.channel;
  if (c.r.data && !c.r.data.routeBack && c.r.data.ip !== '0.0.0.0' && c.r.data.port) { dataIp = c.r.data.ip; dataPort = c.r.data.port; }

  async function closeSession() {
    if (channel !== null && !peerClosed) {
      const ch = channel;
      try {
        const done = new Promise((resolve) => {
          const w = (f) => { if (f.kind === 'disconnected' || f.kind === 'closed') { waiters.delete(w); clearTimeout(timer); resolve(); } };
          const timer = setTimeout(() => { waiters.delete(w); resolve(); }, T.disconnectMs);
          waiters.add(w);
        });
        await send(buildDisconnectRequest(ch, ctrl), port, ip);
        await done;
      } catch { }
      channel = null;
    }
    closeSocket();
  }

  async function exchange(cemi, matches) {
    if (peerClosed || channel === null) throw new MgmtError('closed');
    if (signal?.aborted) throw abortError();
    const my = seq;
    seq = (seq + 1) & 0xff;
    cons.length = 0;
    const frame = buildConfigRequest(channel, my, cemi);
    let acked = false;
    let ackStatus = null;
    if (reliable) { await send(frame, dataPort, dataIp); acked = true; }
    for (let attempt = 0; attempt <= T.ackRepeats && !acked && !peerClosed; attempt++) {
      const ack = waitFor((f) => f.kind === 'closed' || (f.kind === 'ack' && f.seq === my), T.ackMs);
      await send(frame, dataPort, dataIp);
      const a = await ack;
      if (signal?.aborted) throw abortError();
      if (a?.kind === 'ack' && a.status === 0) acked = true; else if (a?.kind === 'ack') ackStatus = a.status;
    }
    if (peerClosed) throw new MgmtError('closed');
    if (!acked) { await closeSession(); throw new MgmtError(ackStatus === null ? 'noReply' : 'ackError'); }
    const mine = (f) => f.kind === 'con' && matches(f.cemi);
    const r = cons.find(mine) ?? await waitFor((f) => f.kind === 'closed' || mine(f), T.replyMs);
    if (signal?.aborted) throw abortError();
    if (!r || r.kind !== 'con') throw new MgmtError(peerClosed ? 'closed' : 'noReply');
    return r.cemi;
  }
  const same = (o) => (x) => x && x.objectType === o.objectType && x.pid === o.pid && x.instance === (o.instance ?? 1) && x.start === o.start;

  return {
    get channel() { return channel; },
    async read({ objectType, instance = 1, pid, start = 1, count = 1 }) {
      const cemi = await exchange(buildPropRead({ objectType, instance, pid, start, count }), (c) => same({ objectType, instance, pid, start })(parsePropCon(c)));
      const con = parsePropCon(cemi);
      return con.error === null ? { data: Uint8Array.from(con.data) } : { error: con.error };
    },
    async write({ objectType, instance = 1, pid, start = 1, count = 1, data }) {
      const w = (c) => { const x = parsePropWriteCon(c); return x && x.objectType === objectType && x.pid === pid && x.instance === instance && x.start === start; };
      const cemi = await exchange(buildPropWrite({ objectType, instance, pid, start, count, data }), w);
      const con = parsePropWriteCon(cemi);
      return con.error === null ? { ok: true } : { error: con.error };
    },
    close: () => closeSession(),
  };
}

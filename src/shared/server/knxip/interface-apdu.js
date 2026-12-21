import dgram from 'node:dgram';
import { buildMgmtConnectRequest, buildConfigRequest, buildConfigAck, parseConfigRequest, parseConfigAck, buildPropRead, parsePropCon, MGMT_SERVICE, OBJECT_TYPE, PID } from '../../core/knxip-mgmt.js';
import { TUNNEL_SERVICE as S, buildDisconnectRequest, buildDisconnectResponse, parseConnectResponse, parseChannelStatus, tunnelHpai } from '../../core/knxip-tunnel.js';
import { parseFrame } from '../../core/knxip.js';
import { TCP_ROUTE_BACK_HPAI } from '../knx-secure/ip-secure-wire.js';
import { normalizeApdu, apduOfBytes } from '../../core/apdu.js';

export const INTERFACE_TIMING = { connectMs: 3000, connectRetryMs: 1000, connectRepeats: 2, lateConnectMs: 10000, ackMs: 1000, ackRepeats: 3, replyMs: 1500, disconnectMs: 1000 };
const REFUSED = new Set([0x22, 0x23]);
const E_CONNECTION_TYPE = 0x22;
const SECURE_REASONS = new Set(['secureLogin', 'secureServer', 'secureNoAccess']);
const abortError = () => Object.assign(new Error('Abgebrochen'), { name: 'AbortError' });

export async function readInterfaceApdu({ ip, port, local = null, nat = false, createSocket = (o) => dgram.createSocket(o), timing = {}, signal = null, secure = null, onEvent = null }) {
  const base = { ip, port, local, nat, createSocket, timing, signal, onEvent };
  if (!secure) return (await readOnce({ ...base, secure: null, viaSecure: false })).result;
  const noAccess = (r) => ({ ...r, reason: 'secureNoAccess', secure: true });
  if (secure.known) {
    if (!secure.open) return noAccess({ apdu: null, via: null, pids: { 68: null, 56: null } });
    return { ...(await readOnce({ ...base, secure, viaSecure: true })).result, secure: true };
  }
  const plain = await readOnce({ ...base, secure, viaSecure: false });
  if (plain.status !== E_CONNECTION_TYPE) return plain.result;
  if (!secure.open) return noAccess(plain.result);
  return { ...(await readOnce({ ...base, secure, viaSecure: true })).result, secure: true };
}

async function readOnce({ ip, port, local, nat, createSocket, timing, signal, secure, viaSecure, onEvent = null }) {
  const emit = (e) => { try { onEvent?.({ ip, port, secure: viaSecure, tcp: viaSecure, ...e }); } catch { } };
  let openedChannel = null;
  const T = { ...INTERFACE_TIMING, ...timing };
  const result = { apdu: null, via: null, reason: 'error', pids: { 68: null, 56: null } };
  const reliable = viaSecure;
  let status = null;
  const check = () => { if (signal?.aborted) throw abortError(); };
  let socket = null;
  let channel = null;
  let ctrl = null;
  let late = null;
  let peerClosed = false;
  const waiters = new Set();
  const send = (buf, p, a) => new Promise((resolve, reject) => { socket.send(Buffer.from(buf), p, a, (e) => (e ? reject(e) : resolve())); });
  const waitFor = (pred, ms) => new Promise((resolve) => {
    const done = (v) => { waiters.delete(w); clearTimeout(timer); signal?.removeEventListener('abort', onAbort); resolve(v); };
    const w = (f) => { if (pred(f)) done(f); };
    const onAbort = () => done(null);
    const timer = setTimeout(() => done(null), ms);
    waiters.add(w);
    if (signal?.aborted) onAbort(); else signal?.addEventListener('abort', onAbort, { once: true });
  });
  let dataIp = ip;
  let dataPort = port;
  let seq = 0;
  let seqIn = 0;
  const cons = [];

  async function propRead(objectType, pid) {
    const mine = (f) => f.kind === 'con' && f.con.objectType === objectType && f.con.pid === pid;
    const ready = () => cons.find(mine);
    cons.length = 0;
    const my = seq;
    seq = (seq + 1) & 0xff;
    const frame = buildConfigRequest(channel, my, buildPropRead({ objectType, pid }));
    let ackStatus = null;
    let acked = false;
    let r = null;
    if (reliable) { check(); await send(frame, dataPort, dataIp); acked = true; }
    for (let attempt = 0; attempt <= T.ackRepeats && !acked && !peerClosed; attempt++) {
      check();
      r = ready();
      if (r) break;
      const w = waitFor((f) => f.kind === 'closed' || mine(f) || (f.kind === 'ack' && f.seq === my), T.ackMs);
      await send(frame, dataPort, dataIp);
      const a = await w;
      check();
      if (peerClosed) break;
      if (a?.kind === 'con') { r = a; break; }
      if (a?.status === 0) acked = true; else ackStatus = a ? a.status : null;
    }
    if (peerClosed) return 'closed';
    if (!r && !acked) return ackStatus === null ? 'noReply' : 'ackError';
    r = r ?? ready() ?? await waitFor((f) => f.kind === 'closed' || mine(f), T.replyMs);
    check();
    if (peerClosed && !(r && r.kind === 'con')) return 'closed';
    if (!r) return 'noCon';
    return r.con.error === null ? r.con.data : null;
  }

  async function disconnect(logClose = false) {
    if (channel === null || !ctrl) return;
    const ch = channel;
    try {
      const done = waitFor((f) => f.kind === 'disconnected' || f.kind === 'closed', T.disconnectMs);
      await send(buildDisconnectRequest(ch, ctrl), port, ip);
      await done;
    } catch { }
    channel = null;
    if (logClose && openedChannel !== null) { emit({ event: 'closed', channel: openedChannel, reason: 'done' }); openedChannel = null; }
  }

  try {
    check();
    if (viaSecure) {
      try { socket = await secure.open({ signal }); } catch (e) {
        if (e?.name === 'AbortError' || signal?.aborted) throw e?.name === 'AbortError' ? e : abortError();
        result.reason = SECURE_REASONS.has(e?.code) ? e.code : 'secureSession';
        result.detail = String(e?.detail || e?.code || '');
        return { result, status };
      }
      socket.on('error', () => {});
      ctrl = TCP_ROUTE_BACK_HPAI;
    } else {
      socket = createSocket({ type: 'udp4' });
      socket.on('error', () => {});
      await new Promise((resolve, reject) => {
        socket.once('error', reject);
        socket.bind({ port: 0, address: local && !nat ? local : '0.0.0.0', exclusive: false }, () => { socket.removeListener('error', reject); resolve(); });
      });
      ctrl = tunnelHpai(local, socket.address().port, nat);
    }
    socket.on('message', (msg, rinfo) => {
      const f = parseFrame(new Uint8Array(msg));
      if (!f) return;
      if (f.service === S.CONNECT_RESPONSE) {
        const r = parseConnectResponse(f.body);
        if (r && r.status === 0 && Number.isInteger(r.channel) && ((late && channel === null) || (channel !== null && r.channel !== channel))) {
          try { socket.send(Buffer.from(buildDisconnectRequest(r.channel, ctrl)), port, ip, () => {}); } catch { }
          return;
        }
        if (r && channel === null) for (const w of [...waiters]) w({ kind: 'connect', r });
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
      if (f.service === MGMT_SERVICE.CONFIGURATION_ACK) { const a = parseConfigAck(f.body); if (a?.channel === channel) for (const w of [...waiters]) w({ kind: 'ack', seq: a.seq, status: a.status }); return; }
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
        const con = parsePropCon(q.cemi);
        if (con) { const hit = { kind: 'con', con }; cons.push(hit); for (const w of [...waiters]) w(hit); }
      }
    });

    const PIDS = [[PID.MAX_INTERFACE_APDU_LENGTH, OBJECT_TYPE.CEMI_SERVER, 68], [PID.MAX_APDU_LENGTH, OBJECT_TYPE.DEVICE, 56]];
    const answered = new Set();
    const connect = async () => {
      let c = null;
      late = null;
      const connected = waitFor((f) => f.kind === 'connect', T.connectMs).then((v) => { c = v; });
      const sentAt = Date.now();
      let sends = 0;
      for (; sends <= (viaSecure ? 0 : T.connectRepeats) && !c && !signal?.aborted; sends++) {
        await send(buildMgmtConnectRequest(ctrl, ctrl), port, ip);
        await new Promise((resolve) => { const tm = setTimeout(resolve, T.connectRetryMs); tm.unref?.(); connected.then(() => { clearTimeout(tm); resolve(); }); });
      }
      await connected;
      if (!viaSecure && (!c || (c.r.status !== 0 && sends > 1))) late = { sentAt };
      check();
      if (!c) { result.reason = 'noReply'; return false; }
      if (c.r.status !== 0) {
        status = c.r.status;
        if (viaSecure && c.r.status === E_CONNECTION_TYPE) { result.reason = 'secureSession'; result.detail = 'E_CONNECTION_TYPE'; return false; }
        result.reason = REFUSED.has(c.r.status) ? 'refused' : c.r.status === 0x24 ? 'busy' : 'error';
        return false;
      }
      channel = c.r.channel;
      openedChannel = channel;
      seq = 0;
      seqIn = 0;
      dataIp = ip;
      dataPort = port;
      emit({ event: 'opened', channel });
      if (c.r.data && !c.r.data.routeBack && c.r.data.ip !== '0.0.0.0' && c.r.data.port) { dataIp = c.r.data.ip; dataPort = c.r.data.port; }
      return true;
    };

    for (let round = 0; ; round++) {
      if (!(await connect())) return { result, status };
      result.reason = 'noProperty';
      let again = false;
      for (const [pid, objectType, key] of PIDS) {
        if (answered.has(key)) continue;
        check();
        const v = await propRead(objectType, pid);
        check();
        if (v === 'closed') { result.reason = 'error'; break; }
        if (v === 'noReply') { result.reason = 'noReply'; break; }
        if (v === 'ackError') { result.reason = 'error'; break; }
        if (v === 'noCon') { if (!reliable && round === 0) again = true; else result.reason = 'noReply'; break; }
        answered.add(key);
        const n = v ? apduOfBytes(v) : null;
        result.pids[key] = n;
        if (n !== null && result.apdu === null) { result.apdu = normalizeApdu(n); result.via = key === 68 ? 'pid68' : 'pid56'; result.reason = 'ok'; }
        if (result.apdu !== null) break;
      }
      if (!again) break;
      await disconnect(true);
      check();
    }
    return { result, status };
  } catch (e) {
    if (e?.name === 'AbortError') throw e;
    result.reason = 'error';
    return { result, status };
  } finally {
    if (socket) {
      await disconnect();
      if (late && channel === null) {
        const s = socket;
        setTimeout(() => { try { s.close(); } catch { } }, Math.max(0, (T.lateConnectMs ?? 10000) - (Date.now() - late.sentAt))).unref?.();
      } else {
        try { socket.close(); } catch { }
      }
    }
    if (openedChannel !== null) emit({ event: 'closed', channel: openedChannel, reason: peerClosed ? 'peer' : 'done' });
    else emit({ event: 'failed', code: signal?.aborted ? 'aborted' : result.reason, detail: result.detail ?? '' });
  }
}

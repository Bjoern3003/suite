import {
  TUNNEL_SERVICE as S, buildConnectionStateRequest, buildTunnelingRequest, buildTunnelingAck, buildFeatureGet, parseChannelStatus, parseTunnelingRequest, parseTunnelingAck, parseFeatureData,
} from '../../core/knxip-tunnel.js';

export const TUNNEL_TIMING = { ackMs: 1000, heartbeatMs: 60000, heartbeatTimeoutMs: 10000, heartbeatRetries: 3, seqLostCount: 3, seqLostMs: 2000 };

const globalTimers = {
  setTimeout: (fn, ms) => globalThis.setTimeout(fn, ms),
  clearTimeout: (t) => globalThis.clearTimeout(t),
  setInterval: (fn, ms) => globalThis.setInterval(fn, ms),
  clearInterval: (t) => globalThis.clearInterval(t),
};
const statusText = (s) => (s === null ? 'timeout' : `0x${s.toString(16)}`);

export function createTunnelEngine({
  channel, hpai, control, data, send, timing = {}, now = () => Date.now(), timers = globalTimers, onFrame = () => {}, onLoss = () => {}, onEvent = null,
  makeError = (code, detail = '') => Object.assign(new Error(detail || code), { code, detail }), reliable = false,
}) {
  const T = { ...TUNNEL_TIMING, ...timing };
  const acks = new Map();
  let open = true;
  let seqIn = 0;
  let seqOut = 0;
  let outOfOrder = 0;
  let outOfOrderSince = null;
  let queue = Promise.resolve();
  let hbWait = null;
  let hbFails = 0;
  let hbStatus = null;
  const fire = (bytes, to) => { try { Promise.resolve(send(bytes, to)).catch(() => {}); } catch { } };

  function stop() {
    open = false;
    timers.clearInterval(beat);
    timers.clearTimeout(hbWait);
    hbWait = null;
  }
  function loss(code, detail) {
    if (!open) return;
    stop();
    onLoss(code, detail);
  }

  const features = new Map();
  let featureUnacked = false;
  function onRequest(body, rinfo, service = S.TUNNELING_REQUEST) {
    const r = parseTunnelingRequest(body);
    if (!r || r.channel !== channel) return;
    const deliver = (data) => {
      if (service === S.TUNNELING_REQUEST) { onFrame(data); return; }
      const f = service === S.TUNNELING_FEATURE_RESPONSE ? parseFeatureData(data) : null;
      if (f) { const w = features.get(f.id); features.delete(f.id); w?.(f); }
    };
    if (reliable) { deliver(r.cemi); return; }
    const ack = () => fire(buildTunnelingAck(r.channel, r.seq), { ip: rinfo.address, port: rinfo.port });
    if (r.seq === ((seqIn - 1) & 0xff)) { outOfOrder = 0; outOfOrderSince = null; ack(); return; }
    if (r.seq !== seqIn) {
      const t = now();
      outOfOrder += 1;
      outOfOrderSince ??= t;
      if (outOfOrder >= T.seqLostCount || t - outOfOrderSince >= T.seqLostMs) loss('closed', 'sequence');
      return;
    }
    outOfOrder = 0;
    outOfOrderSince = null;
    ack();
    seqIn = (seqIn + 1) & 0xff;
    deliver(r.cemi);
  }

  function onStateResponse(body) {
    const r = parseChannelStatus(body);
    if (r?.channel !== channel || !hbWait) return;
    if (r.status === 0) { timers.clearTimeout(hbWait); hbWait = null; hbFails = 0; hbStatus = null; return; }
    hbStatus = r.status;
  }
  function heartbeat() {
    if (!open || hbWait) return;
    hbFails = 0;
    hbStatus = null;
    heartbeatSend();
  }
  function heartbeatSend() {
    fire(buildConnectionStateRequest(channel, hpai), control);
    hbWait = timers.setTimeout(heartbeatMiss, T.heartbeatTimeoutMs);
    hbWait.unref?.();
  }
  function heartbeatMiss() {
    hbWait = null;
    if (!open) return;
    if (hbFails >= T.heartbeatRetries) {
      onEvent?.('heartbeat-timeout', { repeats: hbFails, status: statusText(hbStatus) });
      loss('closed', 'heartbeat');
      return;
    }
    hbFails++;
    heartbeatSend();
  }
  const beat = timers.setInterval(heartbeat, T.heartbeatMs);
  beat.unref?.();

  async function sendNow(build, onStart, keep = false, cancelled = null) {
    if (cancelled?.()) throw makeError('cancelled');
    const seq = seqOut;
    if (reliable) {
      onStart?.();
      if (!open) throw makeError('closed');
      try { await send(build(seq), data); } catch { throw makeError('closed'); }
      seqOut = (seq + 1) & 0xff;
      return;
    }
    let last = null;
    onStart?.();
    for (let attempt = 0; attempt < 2; attempt++) {
      if (!open) throw makeError('closed');
      const acked = new Promise((resolve) => { acks.set(seq, resolve); });
      let wait;
      try {
        await send(build(seq), data);
        last = await Promise.race([acked, new Promise((resolve) => { wait = timers.setTimeout(() => resolve(null), T.ackMs); })]);
      } finally { timers.clearTimeout(wait); acks.delete(seq); }
      if (last === 0) { seqOut = (seq + 1) & 0xff; return; }
      onEvent?.('ack-failed', { seq, attempt: attempt + 1, status: statusText(last) });
    }
    const err = last === null ? makeError('timeout', 'ack') : makeError('status', `0x${last.toString(16)}`);
    if (!keep) loss(err.code, err.detail);
    throw err;
  }

  return {
    handle(f, rinfo) {
      if (f.service !== S.TUNNELING_REQUEST && f.service !== S.TUNNELING_ACK && f.service !== S.CONNECTIONSTATE_RESPONSE && f.service !== S.TUNNELING_FEATURE_RESPONSE && f.service !== S.TUNNELING_FEATURE_INFO) return false;
      if (!open) return true;
      if (f.service === S.TUNNELING_REQUEST || f.service === S.TUNNELING_FEATURE_RESPONSE || f.service === S.TUNNELING_FEATURE_INFO) onRequest(f.body, rinfo, f.service);
      else if (f.service === S.TUNNELING_ACK) { if (reliable) return true; const a = parseTunnelingAck(f.body); if (a && a.channel === channel) acks.get(a.seq)?.(a.status); }
      else onStateResponse(f.body);
      return true;
    },
    send(cemi, { onStart } = {}) {
      const job = queue.then(() => sendNow((seq) => buildTunnelingRequest(channel, seq, cemi), onStart));
      queue = job.catch(() => {});
      return job;
    },
    async featureGet(id, ms, { signal = null } = {}) {
      if (featureUnacked || !open || signal?.aborted) return null;
      let timer;
      let done = false;
      const mine = {};
      const answer = new Promise((resolve) => { mine.resolve = resolve; });
      features.set(id, mine.resolve);
      const aborted = new Promise((resolve) => { signal?.addEventListener('abort', () => resolve(null), { once: true }); });
      const job = queue.then(() => sendNow((seq) => buildFeatureGet(channel, seq, id), undefined, true, () => done || !open));
      queue = job.catch((e) => { if (e?.code === 'timeout' || e?.code === 'status') featureUnacked = true; });
      try {
        await Promise.race([job, aborted]);
        if (signal?.aborted) return null;
        const expired = new Promise((resolve) => { timer = timers.setTimeout(() => resolve(null), ms); timer.unref?.(); });
        const r = await Promise.race([answer, expired, aborted]);
        return r ? { code: r.code, value: r.value } : null;
      } catch { return null; } finally { done = true; if (features.get(id) === mine.resolve) features.delete(id); timers.clearTimeout(timer); }
    },
    stop,
    isOpen: () => open,
  };
}

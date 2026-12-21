import { MEM_READ_MAX, MEMX_READ_MAX } from './apdu.js';
import { serialText, iaText } from './knxip.js';
import { N_ } from './i18n.js';
import { abortError, defaultSleep } from './abort.js';
import { hex } from './hex.js';
import { buildLData, linkFrames, parseLData, classify, APCI_DD_READ, APCI_DD_RESPONSE, APCI_PROP_READ, APCI_PROP_RESPONSE, APCI_MEM_READ, APCI_PROP_WRITE, APCI_MEM_WRITE, APCI_MEMX_READ } from './scan-frames.js';
import { createSendQueue, createTlConnection, createSlots, noteResponse } from './scan-transport.js';
import { SCAN_TRANSPORT_TIMING, DEVICE_ACK_MS } from './scan-transport-timing.js';
import { createReadCache, readDevice } from './line-scan-device.js';
import { PID_PROGMODE, PID_LOAD_STATE_CONTROL, PID_RUN_STATE_CONTROL, PROG_MODE_ADDRESS, COUPLER_MEMORY, COUPLER_MASKS, NO_PROPERTIES, BCU2, LOAD_STATES, RUN_STATES,
  progModeAccess, switchProgModeAccess, progModeRead, parseProgramVersion, parseMemoryApplication } from './line-scan-masks.js';
import { applicationKey, applicationText, matchApplication, matchByMask, projectAppKey, parseProjectApp } from './line-scan-catalog.js';

export const SCAN_TIMING = { ...SCAN_TRANSPORT_TIMING, pauseMs: 100, collectMs: 9000, replyMs: 1500, tickMs: 250, graceMs: 300, lateMs: 80, progMs: 2500, probeReplyMs: 700, ddGapMs: 60, ddLateMs: 3500, parallel: 4, holdMs: 3000 };
const DEVICE_COUNT = 256;

export { PID_PROGMODE, PID_LOAD_STATE_CONTROL, PID_RUN_STATE_CONTROL, PROG_MODE_ADDRESS, COUPLER_MEMORY, COUPLER_MASKS, NO_PROPERTIES, BCU2, LOAD_STATES, RUN_STATES, progModeAccess, switchProgModeAccess, progModeRead, parseProgramVersion, parseMemoryApplication };
export { MEM_READ_MAX, MEMX_READ_MAX, APCI_MEMX_READ, buildLData, linkFrames, parseLData, classify };

export function isReadOnlyFrame(cemi) {
  const f = parseLData(cemi);
  if (f && f.kind === 'req' && f.group) return f.dst === 0 && f.tpci === 0x01 && f.apdu.length === 1 && f.apdu[0] === 0x00;
  if (!f || f.kind !== 'req' || f.group) return false;
  const c = classify(f);
  if (c.type === 'connect' || c.type === 'disconnect' || c.type === 'ack' || c.type === 'nak') return f.apdu.length === 0;
  if (c.type !== 'data') return false;
  if (c.apci !== null && (c.apci & 0x3c0) === APCI_DD_READ) return f.apdu.length === 1;
  if (c.apci !== null && (c.apci & 0x3c0) === APCI_MEM_READ) return f.apdu.length === 3 && (c.apci & 0x3f) >= 1 && (c.apci & 0x3f) <= MEM_READ_MAX;
  if (c.apci === APCI_MEMX_READ) return f.apdu.length === 5 && f.apdu[1] >= 1 && f.apdu[1] <= MEMX_READ_MAX;
  if (c.apci === 0x1cc) return f.apdu.length === 9;
  return c.apci === APCI_PROP_READ && f.apdu.length === 5;
}

export function isProgModeFrame(cemi) {
  const f = parseLData(cemi);
  if (!f || f.kind !== 'req' || f.group) return false;
  const c = classify(f);
  if (c.type !== 'data' || c.apci === null) return false;
  if (c.apci === APCI_PROP_WRITE) return f.apdu.length === 6 && f.apdu[1] === 0 && f.apdu[2] === PID_PROGMODE && f.apdu[3] === 0x10 && f.apdu[4] === 0x01 && f.apdu[5] <= 1;
  if ((c.apci & 0x3c0) === APCI_MEM_WRITE) {
    if ((c.apci & 0x3f) !== 1 || f.apdu.length !== 4 || f.apdu[1] !== (PROG_MODE_ADDRESS >> 8) || f.apdu[2] !== (PROG_MODE_ADDRESS & 0xff)) return false;
    const v = f.apdu[3];
    let ones = 0;
    for (let b = v; b; b >>= 1) ones += b & 1;
    return ones % 2 === 0 && (v & 0x40) === 0;
  }
  return false;
}

export function appStateKey(r) {
  const load = Number.isInteger(r?.loadState) ? LOAD_STATES[r.loadState] : null;
  const run = Number.isInteger(r?.runState) ? RUN_STATES[r.runState] : null;
  if (r?.error === true || load === 'error') return 'error';
  if (load === 'unloaded') return 'unprogrammed';
  if (load === 'loading' || load === 'unloading' || load === 'completing') return 'programming';
  if (run === 'halted' || run === 'terminated' || run === 'shuttingDown') return 'halted';
  if (load === 'loaded' || run || (!load && r?.memoryApp === true)) return 'programmed';
  return null;
}

const MASKS = new Map([
  [0x0010, 'BCU 1'], [0x0011, 'BCU 1'], [0x0012, 'BCU 1'], [0x0013, 'BCU 1'], [0x1012, 'BCU 1'], [0x1013, 'BCU 1'], [0x3012, 'BCU 1'], [0x4012, 'BCU 1'],
  [0x0020, 'BCU 2'], [0x0021, 'BCU 2'], [0x0025, 'BCU 2'], [0x0300, N_('System 300')], [0x2300, N_('System 300')],
  [0x0700, 'BIM M112'], [0x0701, 'BIM M112'], [0x0705, 'BIM M112'], [0x5705, 'BIM M112'], [0x2705, 'BIM M112'],
  [0x07b0, N_('System B')], [0x17b0, N_('System B')], [0x57b0, N_('System B')], [0x27b0, N_('System B')],
  [0x0910, N_('Koppler')], [0x0911, N_('Koppler')], [0x0912, N_('Koppler')], [0x1900, N_('Koppler')], [0x2920, N_('Koppler')], [0x091a, 'KNXnet/IP Router'],
]);
const hex4 = (n) => hex(n, 4);
export function maskInfo(mask) {
  if (!Number.isInteger(mask)) return { text: '', profile: null };
  return { text: hex4(mask), profile: MASKS.get(mask) ?? null };
}

export function parseLine(text) {
  const m = /^(\d{1,2})\.(\d{1,2})$/.exec(String(text ?? '').trim());
  if (!m) return null;
  const b = Number(m[1]);
  const l = Number(m[2]);
  return b <= 15 && l <= 15 ? { b, l, id: (b << 4) | l } : null;
}

export function parseAddress(text) {
  const m = /^(\d{1,2})\.(\d{1,2})\.(\d{1,3})$/.exec(String(text ?? '').trim());
  if (!m) return null;
  const [b, l, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  return b <= 15 && l <= 15 && d <= 255 ? (b << 12) | (l << 8) | d : null;
}

export const IN_USE_TEXT = N_('Wird gerade von einem anderen Auftrag angesprochen.');
const isInUse = (e) => e?.code === 'targetInUse';

export async function scanLine({ line, link, details = true, application = true, status = false, apdu = false, apduWay = null, progModeSearch = false, ignoreProgMode = null, targets = null, expect = null, timing = {}, inConnection = null, progress = () => {}, signal = null, sleep = defaultSleep, now = () => Date.now() }) {
  const ln = parseLine(targets?.length ? `${targets[0] >> 12}.${(targets[0] >> 8) & 15}` : line);
  if (!ln) throw new RangeError(`Ungültige Linie: ${line}`);
  if (targets && !(Array.isArray(targets) && targets.length && targets.every((t) => Number.isInteger(t) && t > 0 && t <= 0xffff && (t >> 8) === (targets[0] >> 8)))) throw new RangeError('Ungültige Zieladresse');
  const T = { ...SCAN_TIMING, ...(targets ? { ackMs: DEVICE_ACK_MS } : null), ...timing };
  const base = ln.id << 8;
  const own = Number.isInteger(link.ia) ? link.ia : null;
  const confirms = link.confirms !== false;
  if (own === null) throw Object.assign(new Error('Linien-Scan: eigene Adresse unbekannt'), { code: 'ownAddress' });
  const started = now();
  const found = new Map();
  const newDevice = (ia, how) => ({ address: iaText(ia), ia, how, state: 'heard', mask: null, manufacturer: null, serial: null, application: null, orderInfo: null, hardwareType: null,
    progMode: null, loadState: null, loadSource: null, runState: null, systemState: null, memoryApp: null, error: null, apduDevice: null, apduFixed: false, apdu: null, conflict: null });
  const conns = new Map();
  let progModeDevices = [];
  const past = new Map();
  const probes = new Map();
  const probing = new Set();
  const heardProbe = new Set();
  const st = new Map();
  const finished = new Set();
  const launched = new Set();
  const slots = createSlots(T.parallel);
  const tasks = new Set();
  let draining = false;
  let missing = [];
  const ac = new AbortController();
  const sig = ac.signal;
  const cache = createReadCache({ signal: sig, holdMs: T.holdMs });
  const onExtAbort = () => ac.abort();
  if (signal?.aborted) ac.abort(); else signal?.addEventListener('abort', onExtAbort, { once: true });
  let firstError = null;
  const fail = (e) => { if (!firstError && !sig.aborted) firstError = e; ac.abort(); };
  const check = () => { if (sig.aborted) throw abortError(); if (queue.failure) throw queue.failure; };
  const startTask = (fn) => {
    const p = (async () => { try { await fn(); } catch (e) { fail(e); } })();
    tasks.add(p);
    p.then(() => tasks.delete(p));
    return p;
  };

  const secure = targets?.length === 1 ? (link.secureFor?.(targets[0]) ?? null) : null;
  const queue = createSendQueue({ link, allow: secure ? () => true : isReadOnlyFrame, conMs: T.conMs, signal: sig, now });
  const send = async (cemi, { force = false } = {}) => {
    if (!force) check();
    return queue.send(cemi, { force });
  };
  const report = () => [...found.values()].sort((a, b) => a.ia - b.ia).map((d) => ({ ...d }));
  let cur = { step: 'scan', done: 0, total: DEVICE_COUNT };
  const emit = () => progress({ ...cur, info: { found: report() } });
  const publish = (step, done, total) => { cur = { step, done, total }; emit(); };

  const off = link.listen((raw) => {
    const f = parseLData(secure ? (secure.hook.open(raw) ?? raw) : raw);
    if (!f) return;
    if (f.kind === 'ind' && !f.group && f.dst === own && (f.src >> 8) === ln.id && f.src !== own) {
      const c = classify(f);
      if (probing.has(f.src)) heardProbe.add(f.src);
      if (!found.has(f.src) && !targets && !probing.has(f.src)) {
        found.set(f.src, newDevice(f.src, c.type === 'disconnect' ? 'disconnect' : c.type === 'ack' ? 'ack' : c.type === 'data' ? 'data' : 'other'));
        emit();
        if (draining) startQueued();
      }
      const conn = conns.get(f.src);
      if (c.type === 'data' && past.has(f.src) && !conn) noteResponse(past.get(f.src), c, f);
      if (conn) conn.onFrame(f, c);
      const pr = probes.get(f.src);
      if (pr?.active) noteProbe(pr, f, c);
    }
  });

  function noteProbe(pr, f, c) {
    pr.heard = true;
    if (!pr.conn.opened) return;
    if (c.type === 'ack' && c.seq === 0) pr.ackAt = now();
    else if (c.type === 'data' && c.seq === 0 && c.apci === APCI_DD_RESPONSE && f.apdu.length >= 3 && pr.mask === null) {
      pr.mask = (f.apdu[1] << 8) | f.apdu[2];
      const dev = found.get(pr.ia);
      if (dev) { dev.mask = pr.mask; dev.how = 'data'; emit(); }
      if (dev) adopt(pr, dev);
    }
  }

  function adopt(pr, dev) {
    const { conn, ia } = pr;
    if (st.get(ia) !== 'probe') return;
    if (conn.seq === 0) conn.seq = 1;
    conn.answers = Math.max(conn.answers, 1);
    if (sig.aborted) return;
    if (conn.closed) { st.set(ia, 'queued'); startQueued(); return; }
    st.set(ia, 'held');
    startTask(() => heldTask(dev, conn));
  }

  async function probeAddress(ia) {
    const conn = createTlConnection({ ia, own, queue, now, signal: sig, timing: T, probeAfterDisconnect: true });
    const pr = { ia, conn, connectAt: null, ackAt: null, heard: false, mask: null, active: true };
    probes.set(ia, pr);
    st.set(ia, 'probe');
    conns.set(ia, conn);
    let c0;
    try { c0 = await conn.connect(); } catch (e) {
      if (!isInUse(e)) throw e;
      conns.delete(ia); st.delete(ia); probes.delete(ia);
      markInUse(ia);
      return false;
    }
    pr.connectAt = c0.sentAt ?? now();
    if (c0.ok === false) { conns.delete(ia); st.delete(ia); if (!pr.heard) probes.delete(ia); return false; }
    const r = await send(linkFrames.deviceDescriptorRead(ia, 0));
    conn.lastSentAt = Math.max(conn.lastSentAt ?? 0, r.sentAt ?? now());
    return true;
  }

  function waitUntilTime() {
    let until = 0;
    for (const pr of probes.values()) {
      if (!pr.conn.opened || pr.mask !== null || pr.conn.closedBy === 'device' || pr.connectAt === null) continue;
      if (pr.ackAt !== null) until = Math.max(until, pr.ackAt + T.ddLateMs);
      else if (!pr.heard) until = Math.max(until, pr.connectAt + T.collectMs);
    }
    return until;
  }

  function settleConflict(dev, conn) {
    const k = conn.conflict;
    if (!k.responses && !k.disconnect) return;
    const masks = new Set(dev.mask === null ? [] : [dev.mask]);
    const serials = new Set(dev.serial ? [dev.serial] : []);
    for (const list of conn.seen.values()) {
      if (list.length < 2) continue;
      for (const r of list) {
        if (r.apci === 0x340 && r.apdu.length >= 3) masks.add((r.apdu[1] << 8) | r.apdu[2]);
        if (r.apci === APCI_PROP_RESPONSE && r.apdu[1] === 0 && r.apdu[2] === 11 && (r.apdu[3] >> 4) > 0 && r.apdu.length >= 11) serials.add(serialText(r.apdu.subarray(5, 11)));
      }
    }
    const prev = dev.conflict;
    dev.conflict = { kinds: [...new Set([...(prev?.kinds ?? []), ...(k.responses ? ['responses'] : []), ...(k.disconnect ? ['disconnect'] : [])])],
      masks: [...new Set([...(prev?.masks ?? []), ...masks])], serials: [...new Set([...(prev?.serials ?? []), ...serials])] };
  }

  function markInUse(ia) {
    const dev = found.get(ia) ?? newDevice(ia, 'direct');
    dev.state = 'inUse';
    dev.inUse = true;
    found.set(ia, dev);
    if (!finished.has(ia)) finish(ia); else emit();
  }

  const total = () => finished.size + [...found.keys()].filter((ia) => !finished.has(ia)).length + missing.filter((ia) => !finished.has(ia) && !found.has(ia)).length;
  const progressRead = () => { if (cur.step === 'read') publish('read', finished.size, total()); else emit(); };
  const finish = (ia) => { st.set(ia, 'done'); finished.add(ia); progressRead(); };

  async function heldTask(dev, conn) {
    const ia = dev.ia;
    let got = false;
    try { got = await slots.take(T.holdMs, sig, { front: true }); } catch (e) { await conn.close(); throw e; }
    if (!got || conn.closed || sig.aborted) {
      if (got) slots.release();
      if (conns.get(ia) === conn) conns.delete(ia);
      past.set(ia, conn);
      await conn.close();
      st.set(ia, 'queued');
      startQueued();
      return;
    }
    try {
      st.set(ia, 'active');
      await identify(dev, { adopt: conn });
      finish(ia);
    } finally { slots.release(); }
  }

  async function queuedTask(dev) {
    const ia = dev.ia;
    await slots.take(Infinity, sig);
    try {
      check();
      st.set(ia, 'active');
      const lost = await identify(dev);
      if (dev.state === 'noreply' && !lost) await identify(dev);
      finish(ia);
    } finally { slots.release(); }
  }

  async function expectTask(ia) {
    try {
      await slots.take(Infinity, sig);
    } catch (e) { probing.delete(ia); throw e; }
    try {
      check();
      const dev = newDevice(ia, 'direct');
      try {
        for (let attempt = 0; attempt < 2 && dev.mask === null && !dev.inUse; attempt++) {
          heardProbe.delete(ia);
          const res = { conOk: false };
          await identify(dev, { replyMs: Math.min(T.probeReplyMs ?? T.replyMs, T.replyMs), res });
          if (!res.conOk && !heardProbe.has(ia)) break;
        }
      } finally { probing.delete(ia); }
      if (dev.mask !== null || dev.inUse) found.set(ia, dev);
      finish(ia);
    } finally { slots.release(); }
  }

  function startQueued() {
    if (sig.aborted) return;
    for (const dev of [...found.values()].sort((a, b) => a.ia - b.ia)) {
      const ia = dev.ia;
      if (finished.has(ia) || launched.has(ia) || probing.has(ia)) continue;
      const s = st.get(ia);
      if (s === 'probe' || s === 'held' || s === 'active') continue;
      if (!draining && s !== 'queued') continue;
      launched.add(ia);
      startTask(() => queuedTask(dev));
    }
  }

  try {
    try {
      if (targets) {
        for (const ia of targets) {
          found.set(ia, newDevice(ia, 'direct'));
        }
      }
      if (!targets) publish('scan', 0, DEVICE_COUNT);
      for (let t = 0; !targets && t < DEVICE_COUNT; t++) {
        check();
        const ia = base | t;
        if (ia !== own) {
          const t0 = now();
          const sentDd = await probeAddress(ia);
          const rest = T.pauseMs - (now() - t0);
          if (rest > 0) await sleep(rest, sig);
          if (sentDd && T.ddGapMs > 0) await sleep(T.ddGapMs, sig);
        }
        publish('scan', t + 1, DEVICE_COUNT);
      }
      if (!targets) {
        const tickMs = Math.max(1, Math.min(T.tickMs, 20));
        const t1 = now();
        let lastPublish = -Infinity;
        publish('collect', 0, T.collectMs);
        for (;;) {
          check();
          const until = waitUntilTime();
          const t = now();
          if (!until || t >= until) break;
          if (t - lastPublish >= T.tickMs) { lastPublish = t; publish('collect', Math.min(t - t1, T.collectMs), T.collectMs); }
          await sleep(Math.min(tickMs, until - t), sig);
        }
        publish('collect', T.collectMs, T.collectMs);
        for (const pr of probes.values()) {
          pr.active = false;
          if (st.get(pr.ia) !== 'probe') continue;
          if (conns.get(pr.ia) === pr.conn) conns.delete(pr.ia);
          if (found.has(pr.ia)) { past.set(pr.ia, pr.conn); await pr.conn.close(); st.set(pr.ia, 'queued'); } else st.delete(pr.ia);
        }
      }
      draining = true;
      missing = targets ? [] : [...new Set((Array.isArray(expect) ? expect : []).filter((ia) => Number.isInteger(ia) && (ia >> 8) === ln.id && ia !== own && !found.has(ia)))].sort((a, b) => a - b);
      publish('read', finished.size, total());
      for (const ia of missing) { probing.add(ia); startTask(() => expectTask(ia)); }
      const annotated = new Set();
      for (;;) {
        draining = true;
        startQueued();
        while (tasks.size) { await Promise.all([...tasks]); startQueued(); }
        draining = false;
        check();
        await queue.idle();
        const todo = [...found.values()].filter((d) => d.mask !== null && !annotated.has(d.ia)).sort((a, b) => a.ia - b.ia);
        const open = [...found.values()].some((d) => !finished.has(d.ia) && !launched.has(d.ia) && !probing.has(d.ia) && !['probe', 'held', 'active'].includes(st.get(d.ia)));
        if (!todo.length && !open) break;
        for (const dev of todo) { annotated.add(dev.ia); await annotate(dev); }
      }
      publish('read', finished.size, total());
      if (progModeSearch && [...found.values()].some((d) => d.progMode === true)) progModeDevices = await findProgModeDevices();
    } catch (e) { fail(e); }
    while (tasks.size) await Promise.all([...tasks]);
  } finally {
    const cutoff = now() - T.collectMs;
    await Promise.all([...probes.values()].filter((pr) => pr.conn.opened && !pr.conn.closed && (found.has(pr.ia) || (pr.connectAt ?? now()) > cutoff)).map((pr) => pr.conn.close()));
    await queue.idle();
    off();
    queue.dispose();
    conns.clear();
    signal?.removeEventListener('abort', onExtAbort);
  }
  if (firstError) throw firstError;
  if (signal?.aborted) throw abortError();

  async function annotate(dev) {
    if (!apduWay || dev.mask === null) return;
    check();
    await queue.idle();
    try {
      dev.apdu = await apduWay(dev) ?? null;
      if (dev.apduDevice === null && dev.apdu?.deviceVia === 'coupler' && Number.isInteger(dev.apdu.device)) dev.apduDevice = dev.apdu.device;
    } catch (e) { if (e?.name === 'AbortError') throw e; dev.apdu = null; }
    emit();
  }
  async function findProgModeDevices() {
    const got = new Set();
    const stop = link.listen((cemi) => {
      const f = parseLData(cemi);
      if (f && f.kind === 'ind' && f.group && f.dst === 0 && classify(f).apci === 0x140) got.add(f.src);
    });
    let skip = new Set();
    try { skip = new Set(typeof ignoreProgMode === 'function' ? ignoreProgMode() ?? [] : []); } catch { skip = new Set(); }
    for (const t of targets ?? []) skip.delete(t);
    try {
      await send(linkFrames.individualAddressRead());
      await sleep(T.progMs, sig);
    } finally { stop(); }
    return [...got].filter((ia) => !skip.has(ia)).sort((a, b) => a - b);
  }

  async function identify(dev, { replyMs = T.replyMs, adopt = null, res = {} } = {}) {
    const ia = dev.ia;
    let answered = false;
    const probe = probing.has(ia);
    const conn = adopt ?? createTlConnection({ ia, own, queue, now, signal: sig, timing: { ...T, replyMs }, probeAfterDisconnect: true });
    res.conOk = false;
    const stale = adopt ? null : probes.get(ia)?.conn;
    if (stale?.opened && !stale.closed) await stale.close();
    dev.state = 'reading';
    emit();
    const ask = (build, match, opts) => conn.request(secure ? (seq) => secure.hook.seal(build(seq)) : build, match, opts);
    const ddOpts = probe ? { ackMs: Math.min(T.ackMs, replyMs), repeats: 0 } : undefined;
    try {
      conns.set(ia, conn);
      if (adopt) { answered = true; res.conOk = true; } else {
        if (secure) await secure.beforeOpen();
        let c0;
        try { c0 = await conn.connect(); } catch (e) {
          if (targets || !isInUse(e)) throw e;
          dev.state = 'inUse';
          dev.inUse = true;
          return false;
        }
        res.conOk = c0.ok === true || !confirms;
        if (c0.ok === false) { dev.state = 'noreply'; return; }
        if (secure) {
          const mask = await secure.attachScan({ conn, ask: (build, match, opts) => conn.request(build, match, opts), isClosed: () => conn.closed });
          if (!Number.isInteger(mask)) { dev.state = 'noreply'; return conn.closedBy === 'self'; }
          answered = true;
          dev.mask = mask;
        } else {
          const dd = await ask((seq) => linkFrames.deviceDescriptorRead(ia, seq), (f, c) => (c.apci & 0x3c0) === APCI_DD_RESPONSE, ddOpts);
          if (!dd) { dev.state = 'noreply'; return conn.closedBy === 'self'; }
          answered = true;
          if (dd.f.apdu.length >= 3) dev.mask = (dd.f.apdu[1] << 8) | dd.f.apdu[2];
        }
      }
      emit();
      await readDevice({ dev, conn, ask, cache, emit, options: { details, application, status, apdu, targets, inConnection } });
    } finally {
      conns.delete(ia);
      past.set(ia, conn);
      if (dev.state === 'reading') dev.state = answered ? 'read' : 'heard';
      if (conn.opened) await conn.close();
      if (answered) await sleep(T.lateMs, sig).catch(() => {});
      settleConflict(dev, conn);
      const search = probes.get(ia)?.conn;
      if (search) settleConflict(dev, search);
      if (past.get(ia) === conn || past.get(ia) === search) past.delete(ia);
    }
  }

  return { line: `${ln.b}.${ln.l}`, found: report(), durationMs: now() - started, progModeDevices: progModeDevices.map(iaText) };
}

export const addressName = (entry) => (typeof entry === 'string' ? entry : entry?.name ?? '');
export const addressTunnel = (entry) => (entry && typeof entry === 'object' ? entry.tunnel ?? null : null);

export function lineScanRows(found, devices = new Map(), { line = null, compare = false, done = false, projectApps = new Map(), projectProducts = new Map(), index = null, tunnel = null, lang = null } = {}) {
  const tunnelIas = tunnel instanceof Set ? tunnel : new Set(tunnel ?? []);
  const ln = line ? parseLine(line) : null;
  const list = (found ?? []).filter((d) => d.state !== 'missing' || (compare && devices.has(d.ia) && !addressTunnel(devices.get(d.ia))));
  const rows = list.map((d) => {
    const application = d.application ?? null;
    const projectApp = projectApps.get(d.ia) ?? null;
    const key = applicationKey(application);
    const inProject = compare && devices.has(d.ia);
    const fromMask = index && !application && !inProject && compare && d.state === 'read' ? matchByMask(d, index, { lang }) : null;
    const fromProject = !application && inProject && projectApp ? parseProjectApp(projectApp) : null;
    return {
      address: d.address, ia: d.ia, name: addressName(devices.get(d.ia)), projectTunnel: inProject ? addressTunnel(devices.get(d.ia)) : null, status: d.state === 'missing' ? 'missing' : compare ? (inProject ? 'project' : 'foreign') : '',
      mask: d.mask ?? null, manufacturer: d.manufacturer ?? null, serial: d.serial ?? null, state: d.state ?? 'heard',
      progMode: d.progMode ?? null, loadState: d.loadState ?? null, loadSource: d.loadSource ?? null, runState: d.runState ?? null, systemState: d.systemState ?? null, memoryApp: d.memoryApp ?? null, error: d.error ?? null,
      apduDevice: d.apduDevice ?? null, apduFixed: !!d.apduFixed, apdu: d.apdu ?? null, conflict: d.conflict ?? null, tunnel: tunnelIas.has(d.ia), ...(d.inUse && { inUse: true, inUseText: IN_USE_TEXT }),
      application, appText: application && !application.empty ? applicationText(application) : '', orderInfo: d.orderInfo ?? null, hardwareType: d.hardwareType ?? null,
      match: index && application ? matchApplication(application, index, { lang }) : index && fromProject ? matchApplication(fromProject, index, { lang }) : fromMask && fromMask.status !== 'none' ? fromMask : null,
      appFromProject: !!fromProject,
      appDiffers: !!(inProject && key && !application.empty && projectApp && projectAppKey(projectApp) && projectAppKey(projectApp) !== key),
      projectApp,
      projectProduct: inProject ? projectProducts.get(d.ia) ?? null : null,
    };
  });
  if (compare && done && ln) {
    const seen = new Set(rows.map((r) => r.ia));
    for (const [ia, entry] of devices) {
      if ((ia >> 8) === ln.id && !seen.has(ia) && !addressTunnel(entry)) {
        const name = addressName(entry);
        rows.push({ address: iaText(ia), ia, name, projectTunnel: null, status: 'missing', mask: null, manufacturer: null, serial: null, state: 'missing', application: null, appText: '', orderInfo: null,
          progMode: null, loadState: null, loadSource: null, runState: null, systemState: null, memoryApp: null, error: null, apduDevice: null, apduFixed: false, apdu: null, conflict: null, tunnel: tunnelIas.has(ia),
          hardwareType: null, match: null, appDiffers: false, projectApp: projectApps.get(ia) ?? null, projectProduct: projectProducts.get(ia) ?? null });
      }
    }
  }
  return rows.sort((a, b) => a.ia - b.ia);
}

export const projectAppText = (appId) => { const a = parseProjectApp(appId); return a ? applicationText(a) : String(appId ?? ''); };

export function mergeFound(kept = [], current = []) {
  const out = new Map((kept ?? []).map((d) => [d.ia, d]));
  for (const d of current ?? []) {
    const old = out.get(d.ia);
    if (old && old !== d) {
      const differs = (a, b) => a !== null && a !== undefined && b !== null && b !== undefined && a !== b;
      if (differs(old.mask, d.mask) || differs(old.serial, d.serial)) {
        const masks = [...new Set([...(old.conflict?.masks ?? []), ...(d.conflict?.masks ?? []), ...[old.mask, d.mask].filter((x) => Number.isInteger(x))])];
        const serials = [...new Set([...(old.conflict?.serials ?? []), ...(d.conflict?.serials ?? []), ...[old.serial, d.serial].filter(Boolean)])];
        out.set(d.ia, { ...d, conflict: { kinds: [...new Set([...(old.conflict?.kinds ?? []), ...(d.conflict?.kinds ?? []), 'identity'])], masks, serials } });
        continue;
      }
      if (old.conflict && !d.conflict) { out.set(d.ia, { ...d, conflict: old.conflict }); continue; }
    }
    out.set(d.ia, d);
  }
  return [...out.values()];
}

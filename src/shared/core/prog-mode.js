import { parseLData, classify, switchProgModeAccess, PID_PROGMODE, PROG_MODE_ADDRESS } from './line-scan.js';
import { abortError, defaultSleep } from './abort.js';
import { hex } from './hex.js';
import { readLimits, writeLimits, normalizeApdu, APDU_STD, SECURE_APDU_OVERHEAD } from './apdu.js';
import { createSendQueue, createTlConnection } from './scan-transport.js';
import { mgmtFrames, APCI, parseMgmt, crc16Ccitt, returnCodeName, functionPropertyExtStateRead, functionPropertyExtCommand, individualFrame } from './mgmt-frames.js';
import { propBlocks } from './prop-blocks.js';

export const RF_MULTI_MODE = Object.freeze({ ready: 0x24, fast: 0x09, slowTx: 0x0a });
export const RF_BIDIR_TIMEOUT = Object.freeze({ objectType: 0x13, instance: 1, pid: 60, programming: 0x1e, normal: 0x05 });
export async function setRfBidirTimeout(session, seconds, { optional = false } = {}) {
  try {
    return await session.clFunctionPropertyExt(RF_BIDIR_TIMEOUT.objectType, RF_BIDIR_TIMEOUT.instance, RF_BIDIR_TIMEOUT.pid, [seconds]);
  } catch (e) {
    if (optional && e instanceof ProgModeError && e.code === 'noReply') return null;
    throw e;
  }
}
export const PROG_TIMING = { conMs: 1500, ackMs: 3000, replyMs: 1500, repeats: 1, graceMs: 0, l2WindowMs: 1000 , halfMs: 500, restoreTries: 3, restoreWaitMs: 1000, restartMs: 6000, processUnitMs: 1000, maxProcessS: 255,
  restartAckMs: 1000, masterResetAckMs: 3000, restartEndMs: 500, readyMinMs: 1000, readyEveryMs: 250, probeMs: 1000,
  appRetries: 0, appRetryMs: 200,
  reconnectMs: null };
export const PROGRAM_SESSION_TIMING = Object.freeze({ replyMs: 5000, appRetries: 1, appRetryMs: 200 });
export const PROGRAM_RECONNECT_MS = 2500;
const CONNECT_CON_MS = 3000;
export const PID_DEVICE_CONTROL = 14;
const VERIFY_BIT = 0x04;

export class ProgModeError extends Error {
  constructor(code, detail = '') { super(detail || code); this.code = code; this.detail = detail; }
}

export const isSecureError = (e) => e instanceof ProgModeError && /^secure/.test(e.code);
const BLOCK_HEAD = Object.freeze({ mem: 3, memx: 5, user: 4, filter: 4, router: 4 });
const isLinkLoss = (e) => !!e && !(e instanceof ProgModeError) && e.name !== 'AbortError' && ['closed', 'timeout', 'status'].includes(e.code);
const same = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);
const hexOf = (n, w = 4) => hex(n, w);

export function createDeviceSession({ link, ia, own = link?.ia, timing = {}, maxApdu = 15, repeats, signal = null, sleep = defaultSleep, queue = null, secure = null, now = () => Date.now() }) {
  const provided = secure ? null : (link?.secureFor?.(ia) ?? null);
  if (provided) secure = provided.hook;
  const T = { ...PROG_TIMING, ...timing, ...(repeats !== undefined && { repeats }) };
  T.connectConMs ??= timing.conMs !== undefined ? timing.conMs : CONNECT_CON_MS;
  const q = queue ?? createSendQueue({ link, conMs: T.conMs, signal, now });
  let ownNow = Number.isInteger(own) ? own : null;
  const conn = createTlConnection({ ia, own, queue: q, timing: T, now, signal, anyDestination: !Number.isInteger(own) });
  let off = null;
  let disposed = false;
  let apdu = normalizeApdu(maxApdu) ?? APDU_STD;
  const usable = (v) => (secure ? Math.max(APDU_STD, (normalizeApdu(v) ?? APDU_STD) - SECURE_APDU_OVERHEAD) : v);
  const sealed = (build) => (secure ? (s) => secure.seal(build(s)) : build);
  let limits = readLimits(usable(maxApdu));
  let wlimits = writeLimits(usable(maxApdu));
  let memCap = null;
  let controlByte = null;
  const capped = () => {
    if (memCap === null) return;
    limits = { ...limits, mem: Math.min(limits.mem, memCap) };
    wlimits = { ...wlimits, mem: Math.min(wlimits.mem, memCap), user: Math.min(wlimits.user, memCap - 1), router: Math.min(wlimits.router, memCap - 1), filter: Math.min(wlimits.filter, memCap - 1) };
  };
  let lostAfterRestart = false;
  let lost = false;
  let reconnecting = false;
  let reconnects = 0;
  let verifyOn = false;
  let sentApdu = 0;
  let okApdu = 0;
  let refusal = null;
  const apduOf = (cemi) => parseLData(cemi)?.apdu.length ?? 0;
  const withApdu = (e, apduLength, extra = {}) => Object.assign(e, { apduLength, ...extra });
  const refused = (detail, extra = {}) => withApdu(new ProgModeError('refused', detail), sentApdu, extra);
  const seen = new Map();
  let conflict = false;

  function conflictKey(f, c) {
    const a = f.apdu;
    switch (c.apci) {
      case APCI.propertyResponse: return `p${a[1]}:${a[2]}:${a[3]}:${a[4]}`;
      case APCI.propertyDescriptionResponse: return `d${a[1]}:${a[2]}:${a[3]}`;
      case APCI.propertyExtResponse: return `e${a[1]}:${a[2]}:${a[3]}:${a[4]}:${a[5]}:${a[7]}:${a[8]}`;
      case APCI.memoryExtendedReadResponse: return `x${a[2]}:${a[3]}:${a[4]}:${a.length}`;
      case APCI.memoryExtendedWriteResponse: return `w${a[2]}:${a[3]}:${a[4]}`;
      case APCI.userMemoryResponse: return `u${a[1]}:${a[2]}:${a[3]}`;
      case APCI.filterTableResponse: return `f${a[1]}:${a[2]}:${a[3]}`;
      case APCI.routerMemoryResponse: return `r${a[1]}:${a[2]}:${a[3]}`;
      case APCI.functionPropertyStateResponse: return `n${a[1]}:${a[2]}:${a[4]}`;
      default: break;
    }
    if ((c.apci & 0x3c0) === APCI.memoryResponse) return `m${a[1]}:${a[2]}:${c.apci & 0x3f}`;
    if ((c.apci & 0x3c0) === APCI.deviceDescriptorResponse) return 'dd';
    return null;
  }

  const taps = new Set();
  function onFrame(raw) {
    const cemi = secure ? (secure.open(raw) ?? raw) : raw;
    const f = parseLData(cemi);
    if (!f) return;
    for (const tap of taps) tap(f);
    const c = classify(f);
    if (f.kind === 'con' && ownNow === null && f.dst === ia && f.tpci === 0x80 && f.src) ownNow = f.src;
    if (f.kind === 'ind' && !f.group && ownNow !== null && f.dst !== ownNow) return;
    if (f.kind === 'ind' && !f.group && f.src === ia && c.type === 'data') {
      const key = conflictKey(f, c);
      if (key !== null) {
        const body = [...f.apdu].join(',');
        const list = seen.get(key) ?? [];
        if (!list.includes(body)) { list.push(body); seen.set(key, list); if (list.length > 1) conflict = true; }
      }
    }
    conn.onFrame(f, c);
  }
  const listen = () => { off ??= link.listen(onFrame); };

  async function open({ attach = true } = {}) {
    if (disposed) throw withApdu(new ProgModeError('closed'), 0);
    if (provided && attach) await provided.beforeOpen?.();
    listen();
    verifyOn = false;
    lost = false;
    const r = await conn.connect();
    if (r.ok === false) throw withApdu(new ProgModeError('noReply'), 0);
    if (provided && attach) await provided.attach(api);
  }
  async function close() {
    if (conn.opened && !conn.closed) await conn.close();
    conn.closed = true;
    off?.();
    off = null;
    if (!queue) { q.dispose(); disposed = true; }
  }
  const shut = () => (conn.closedBy === 'device' ? new ProgModeError('closed') : new ProgModeError('noReply'));
  async function call(build, match = null, opts = undefined) {
    const { replyApdu = 0, ...tl } = opts ?? {};
    if (conn.closed && !canReconnect()) throw withApdu(new ProgModeError('closed'), 0);
    let mine = 0;
    const frame = (s) => { const cemi = secure ? secure.seal(build(s)) : build(s); sentApdu = apduOf(cemi); mine = sentApdu; return cemi; };
    const wanted = verifyOn;
    for (let n = 0; ; n++) {
      let r = null;
      let failure = null;
      try {
        if ((conn.closed || !conn.opened) && canReconnect()) await reconnect(wanted);
        r = await conn.request(frame, match, { ...tl, early: n === 0 });
      } catch (e) {
        if (!(e instanceof ProgModeError) || reconnecting || !['noReply', 'closed'].includes(e.code)) throw e;
        failure = e;
      }
      if (r) { okApdu = Math.max(okApdu, sentApdu, r.f?.apdu.length ?? 0); return r; }
      if (conn.closed || failure) lost = true;
      if (n >= T.appRetries || ((conn.closed || failure) && !canReconnect())) {
        if (failure) throw withApdu(failure, Math.max(mine, replyApdu), { acked: false });
        const acked = !conn.closed;
        if (acked) okApdu = Math.max(okApdu, sentApdu);
        throw withApdu(shut(), Math.max(acked ? 0 : sentApdu, replyApdu), { acked });
      }
      if (!conn.closed && !failure) await sleep(T.appRetryMs, signal);
    }
  }
  function canReconnect() { return Number.isFinite(T.reconnectMs) && lost && !disposed && !reconnecting && !secure && !provided; }
  async function reconnect(verify) {
    reconnecting = true;
    try {
      await sleep(T.reconnectMs, signal);
      await open();
      reconnects++;
      if (verify) await setVerifyMode(true);
    } finally { reconnecting = false; }
  }
  const reply = (type, test = () => true) => (f) => { const m = parseMgmt(f); return !!m && m.type === type && test(m); };
  const blockTooLong = (detail, need) => Object.assign(new ProgModeError('blockTooLong', detail), { need });
  const blockCheck = (service, count) => { if (count > wlimits[service]) throw blockTooLong(`${service}: ${count} > ${wlimits[service]}`, count + BLOCK_HEAD[service]); };
  const apduCheck = (what, length) => { const max = usable(apdu); if (length > max) throw blockTooLong(`${what}: APDU ${length} > ${max}`, length); };
  const readCheck = (service, count) => { if (count > limits[service]) throw blockTooLong(`${service}: ${count} > ${limits[service]}`, count + BLOCK_HEAD[service]); };
  const bytesOf = (data) => Uint8Array.from(data);

  async function readMem(address, count) {
    readCheck('mem', count);
    const r = await call((s) => mgmtFrames.memoryRead(ia, s, address, count), reply('memory', (m) => m.address === address && (m.count === count || m.count === 0)), { replyApdu: count + 3 });
    const m = parseMgmt(r.f);
    return m.count === count && m.data.length >= count ? m.data.subarray(0, count) : null;
  }
  async function readMemExt(address, count) {
    readCheck('memx', count);
    const r = await call((s) => mgmtFrames.memoryExtendedRead(ia, s, address, count), reply('memoryExtRead', (m) => m.address === address), { replyApdu: count + 5 });
    const m = parseMgmt(r.f);
    refusal = m.returnCode === 0 ? null : { returnCode: m.returnCode, apduLength: sentApdu };
    return m.returnCode === 0 && m.data.length >= count ? m.data.subarray(0, count) : null;
  }
  async function readUserMem(address, count) {
    if (count > wlimits.user) throw blockTooLong(`user: ${count} > ${wlimits.user}`, count + BLOCK_HEAD.user);
    const r = await call((s) => mgmtFrames.userMemoryRead(ia, s, address, count), reply('userMemory', (m) => m.address === address && (m.count === count || m.count === 0)), { replyApdu: count + 4 });
    const m = parseMgmt(r.f);
    return m.count === count && m.data.length >= count ? m.data.subarray(0, count) : null;
  }
  async function readCoupler(frame, type, space, address, count) {
    if (count > wlimits[space]) throw blockTooLong(`${space}: ${count} > ${wlimits[space]}`, count + BLOCK_HEAD[space]);
    const r = await call((s) => frame(ia, s, address, count), reply(type, (m) => m.address === address), { replyApdu: count + 4 });
    const m = parseMgmt(r.f);
    return m.count === count && m.data.length >= count ? m.data.subarray(0, count) : null;
  }
  async function readPropRange(pid, object, start, count) {
    const r = await call((s) => mgmtFrames.propertyRead(ia, s, object, pid, count, start), reply('property', (m) => m.object === object && m.pid === pid && m.start === start), count > 1 ? { replyApdu: apdu } : undefined);
    const m = parseMgmt(r.f);
    return m.count > 0 ? { count: m.count, data: m.data } : null;
  }
  async function readProp(pid, object = 0) {
    const r = await call((s) => mgmtFrames.propertyRead(ia, s, object, pid), reply('property', (m) => m.object === object && m.pid === pid));
    const m = parseMgmt(r.f);
    return m.count > 0 ? m.data : null;
  }
  async function readPropExt(objectType, instance, pid, { count = 1, start = 1 } = {}) {
    const r = await call((s) => mgmtFrames.propertyExtRead(ia, s, objectType, instance, pid, count, start), reply('propertyExt', (m) => m.objectType === objectType && m.instance === instance && m.pid === pid && m.start === start));
    const m = parseMgmt(r.f);
    return m.count > 0 ? { count: m.count, data: m.data } : null;
  }
  async function propDescription(pid, object = 0, index = 0) {
    const r = await call((s) => mgmtFrames.propertyDescriptionRead(ia, s, object, pid, index), reply('propertyDescription', (m) => m.object === object && (pid === 0 || m.pid === pid)));
    const m = parseMgmt(r.f);
    return m.max > 0 || m.pdt > 0 || m.writable ? { pid: m.pid, index: m.index, writable: m.writable, pdt: m.pdt, max: m.max, readLevel: m.readLevel, writeLevel: m.writeLevel } : null;
  }

  const touched = () => { seen.clear(); };
  async function checkBack(read, address, bytes) {
    const back = await read(address, bytes.length);
    if (!back || !same(back, bytes)) throw new ProgModeError('verify', hexOf(address, 6));
  }
  async function writeMem(address, data, { verify = false } = {}) {
    const bytes = bytesOf(data);
    blockCheck('mem', bytes.length);
    touched();
    const answered = verifyOn;
    const r = await call((s) => mgmtFrames.memoryWrite(ia, s, address, bytes), answered ? reply('memory', (m) => m.address === address && (m.count === bytes.length || m.count === 0)) : null);
    touched();
    if (answered) {
      const m = parseMgmt(r.f);
      if (m.count !== bytes.length) throw refused(hexOf(address));
      if (!same(m.data.subarray(0, bytes.length), bytes)) throw new ProgModeError('verify', hexOf(address));
    } else if (verify) await checkBack(readMem, address, bytes);
    return true;
  }
  async function writeMemExt(address, data) {
    const bytes = bytesOf(data);
    blockCheck('memx', bytes.length);
    touched();
    const r = await call((s) => mgmtFrames.memoryExtendedWrite(ia, s, address, bytes), reply('memoryExtWrite', (m) => m.address === address));
    touched();
    const m = parseMgmt(r.f);
    refusal = m.returnCode > 1 ? { returnCode: m.returnCode, apduLength: sentApdu } : null;
    if (m.returnCode > 1) throw refused(returnCodeName(m.returnCode), { returnCode: m.returnCode });
    if (m.returnCode === 1 && m.crc !== null) {
      const covered = [bytes.length, (address >> 16) & 0xff, (address >> 8) & 0xff, address & 0xff, ...bytes];
      if (m.crc !== crc16Ccitt(covered, 0x1d0f) && m.crc !== crc16Ccitt(covered, 0xffff)) throw new ProgModeError('verify', `CRC ${hexOf(address, 6)}`);
    }
    return { returnCode: m.returnCode, crc: m.crc };
  }
  async function writeUserMem(address, data, { verify = false } = {}) {
    const bytes = bytesOf(data);
    blockCheck('user', bytes.length);
    touched();
    const answered = verifyOn;
    const r = await call((s) => mgmtFrames.userMemoryWrite(ia, s, address, bytes), answered ? reply('userMemory', (m) => m.address === address && (m.count === bytes.length || m.count === 0)) : null);
    touched();
    if (answered) {
      const m = parseMgmt(r.f);
      if (m.count !== bytes.length) throw refused(hexOf(address, 6));
      if (!same(m.data.subarray(0, bytes.length), bytes)) throw new ProgModeError('verify', hexOf(address, 6));
    } else if (verify) await checkBack(readUserMem, address, bytes);
    return true;
  }
  async function writeCoupler(frame, type, space, read, address, data, verify) {
    const bytes = bytesOf(data);
    blockCheck(space, bytes.length);
    touched();
    const answered = verifyOn;
    const r = await call((s) => frame(ia, s, address, bytes), answered ? reply(type, (m) => m.address === address) : null);
    touched();
    if (answered) {
      const m = parseMgmt(r.f);
      if (m.count !== bytes.length) throw refused(hexOf(address));
      if (!same(m.data.subarray(0, bytes.length), bytes)) throw new ProgModeError('verify', hexOf(address));
    } else if (verify) await checkBack(read, address, bytes);
    return true;
  }
  const writeFilterTable = (address, data, { verify = false } = {}) => writeCoupler(mgmtFrames.filterTableWrite, 'filterTable', 'filter', readFilterTable, address, data, verify);
  const writeRouterMemory = (address, data, { verify = false } = {}) => writeCoupler(mgmtFrames.routerMemoryWrite, 'routerMemory', 'router', readRouterMemory, address, data, verify);
  const readFilterTable = (address, count) => readCoupler(mgmtFrames.filterTableRead, 'filterTable', 'filter', address, count);
  const readRouterMemory = (address, count) => readCoupler(mgmtFrames.routerMemoryRead, 'routerMemory', 'router', address, count);
  const SPACES = { mem: writeMem, memx: writeMemExt, user: writeUserMem, filter: writeFilterTable, router: writeRouterMemory };
  async function writeRange({ space = 'mem', address, data, verify = false, onProgress = () => {}, signal: sig = signal }) {
    const write = SPACES[space];
    if (!write) throw new RangeError(`Unbekannter Speicherbereich: ${space}`);
    const bytes = bytesOf(data);
    const step = wlimits[space];
    let blocks = 0;
    for (let at = 0; at < bytes.length; at += step) {
      if (sig?.aborted) throw abortError();
      const chunk = bytes.subarray(at, at + step);
      await write(address + at, chunk, { verify });
      blocks++;
      onProgress({ done: at + chunk.length, total: bytes.length, blocks });
    }
    return blocks;
  }
  async function writeProp(pid, data, { object = 0, count = 1, start = 1, verify = false } = {}) {
    apduCheck('property', 5 + data.length);
    touched();
    const r = await call((s) => mgmtFrames.propertyWrite(ia, s, object, pid, data, count, start), reply('property', (m) => m.object === object && m.pid === pid && m.start === start && (m.count === count || m.count === 0)));
    touched();
    const m = parseMgmt(r.f);
    if (m.count === 0) { if (verify) throw refused(`${object}/${pid}`); return null; }
    if (verify && !same(m.data.subarray(0, data.length), bytesOf(data))) throw new ProgModeError('verify', `${object}/${pid}`);
    return m.data;
  }
  async function readPropBlock(object, pid, start, count, elemSize) {
    if (!Number.isInteger(start) || !Number.isInteger(count) || start < 0 || count < 1 || start + count - 1 > 4095) throw new RangeError(`Ungültiger Bereich: ${start}+${count}`);
    const out = new Uint8Array(count * elemSize);
    let at = 0;
    for (const b of propBlocks(start, count, usable(apdu), elemSize)) {
      const r = await readPropRange(pid, object, b.start, b.count);
      if (!r || r.count !== b.count || r.data.length < b.count * elemSize) throw refused(`${object}/${pid}@${b.start}`);
      out.set(r.data.subarray(0, b.count * elemSize), at);
      at += b.count * elemSize;
    }
    return out;
  }
  async function writePropBlock(object, pid, start, bytes, elemSize) {
    const data = bytesOf(bytes);
    if (data.length % elemSize) throw new RangeError('bytes/elemSize');
    if (!Number.isInteger(start) || start < 0 || start + data.length / elemSize - 1 > 4095) throw new RangeError(`Ungültiger Bereich: ${start}+${data.length / elemSize}`);
    let at = 0;
    let frames = 0;
    for (const b of propBlocks(start, data.length / elemSize, usable(apdu), elemSize)) {
      await writeProp(pid, data.subarray(at, at + b.count * elemSize), { object, count: b.count, start: b.start, verify: true });
      at += b.count * elemSize;
      frames++;
    }
    return frames;
  }
  async function setVerifyMode(on) {
    const cur = !on && verifyOn && controlByte !== null ? [controlByte] : await readProp(PID_DEVICE_CONTROL, 0).catch((e) => { if (e instanceof ProgModeError && e.code === 'noReply' && !conn.closed) return null; throw e; });
    if (!cur?.length) throw new ProgModeError('unsupported', 'verifyMode');
    controlByte = cur[0];
    const next = on ? cur[0] | VERIFY_BIT : cur[0] & ~VERIFY_BIT;
    let back = cur;
    if (next !== cur[0]) {
      back = await writeProp(PID_DEVICE_CONTROL, [next]);
      if (!back?.length) throw refused('verifyMode');
    }
    controlByte = back?.[0] ?? controlByte;
    verifyOn = !!((back?.[0] ?? 0) & VERIFY_BIT);
    if (verifyOn !== !!on) throw new ProgModeError('unsupported', 'verifyMode');
    return verifyOn;
  }
  function announceRestart(unacked = false) {
    try { const r = link?.restartConfirmed?.(unacked ? { unacked: true } : undefined); return unacked ? r === true : true; } catch { return !unacked; }
  }
  async function afterRestart(ms, wait) {
    verifyOn = false;
    if (!conn.closed) { if (conn.opened) await conn.close(); else conn.closed = true; }
    if (wait) await sleep(ms, signal);
  }
  async function restart({ wait = true, next = null, keepOpen = false } = {}) {
    if (conn.closed) throw new ProgModeError('closed');
    touched();
    let early = false;
    let unacked = false;
    const r = await conn.request(sealed((s) => mgmtFrames.restart(ia, s)), null, { ackMs: Math.min(T.restartAckMs ?? T.ackMs, T.ackMs), repeats: 0, onCon: (conOk) => { early = true; if (conOk) unacked = announceRestart(true); }, onNoAck: (conOk) => { if (conOk && !early) unacked = announceRestart(true); } });
    touched();
    if (r) announceRestart();
    try {
      if (wait && (next === 'none' || next === 'device')) {
        verifyOn = false;
        if (!conn.closed) await conn.close();
        if (next === 'none') await sleep(T.restartEndMs, signal); else await waitReady(keepOpen);
      } else await afterRestart(T.restartMs, wait);
    } catch (e) {
      if ((r || unacked) && isLinkLoss(e)) { lostAfterRestart = true; return { confirmed: !!r, linkLost: true }; }
      throw e;
    }
    return { confirmed: !!r };
  }
  async function waitReady(keepOpen = false, abort = signal) {
    const t0 = now();
    await sleep(Math.min(T.readyMinMs, T.restartMs), abort);
    for (;;) {
      if (abort?.aborted) throw Object.assign(new Error('aborted'), { name: 'AbortError' });
      let up = false;
      try {
        await open({ attach: false });
        up = !!(await conn.request((s) => mgmtFrames.deviceDescriptorRead(ia, s), reply('deviceDescriptor'), { replyMs: T.probeMs, ackMs: T.probeMs, repeats: 0 }));
      } catch (e) {
        if (!(e instanceof ProgModeError)) throw e;
      }
      if (up && keepOpen) return true;
      if (!conn.closed) await conn.close();
      if (up) return true;
      if (now() - t0 + T.readyEveryMs >= T.restartMs) return false;
      await sleep(T.readyEveryMs, abort);
    }
  }
  async function masterReset(eraseCode, channel = 0, { wait = true } = {}) {
    if (conn.closed) throw new ProgModeError('closed');
    let early = false;
    let unacked = false;
    const r = await conn.request(sealed((s) => mgmtFrames.masterReset(ia, s, eraseCode, channel)), reply('restart'), { ackMs: Math.min(T.masterResetAckMs ?? T.restartAckMs ?? T.ackMs, T.ackMs), repeats: 0, onCon: (conOk) => { early = true; if (conOk) unacked = announceRestart(true); }, onNoAck: (conOk) => { if (conOk && !early) unacked = announceRestart(true); } });
    touched();
    const settle = async (ms) => {
      announceRestart();
      try { await afterRestart(ms, wait); } catch (e) { if (!isLinkLoss(e)) throw e; lostAfterRestart = true; }
    };
    if (!r) {
      if (conn.closedBy === 'self' && !unacked) throw new ProgModeError('noReply');
      await settle(T.restartMs);
      return null;
    }
    const m = parseMgmt(r.f);
    const capped = m.processTime > T.maxProcessS;
    if (m.errorCode === 0) provided?.onReset?.(eraseCode);
    if (m.errorCode === 0) await settle(Math.max(T.restartMs, Math.min(m.processTime, T.maxProcessS) * T.processUnitMs));
    return { errorCode: m.errorCode, error: m.error, processTime: m.processTime, processTimeCapped: capped };
  }
  async function masterResetUnnumbered(eraseCode, channel = 0, { wait = true } = {}) {
    const r = await askUnnumbered((dst) => individualFrame(dst, APCI.restart | 0x01, [eraseCode, channel]), (m) => m.type === 'restart', { waitMs: T.masterResetAckMs ?? T.restartAckMs ?? T.replyMs, secured: true });
    touched();
    if (!r) return null;
    if (r.m.errorCode === 0) {
      provided?.onReset?.(eraseCode);
      announceRestart();
      try { await afterRestart(Math.max(T.restartMs, Math.min(r.m.processTime, T.maxProcessS) * T.processUnitMs), wait); } catch (e) { if (!isLinkLoss(e)) throw e; lostAfterRestart = true; }
    }
    return { errorCode: r.m.errorCode, error: r.m.error, processTime: r.m.processTime };
  }
  async function authorize(key) {
    const r = await call((s) => mgmtFrames.authorizeRequest(ia, s, key), reply('authorize'));
    return parseMgmt(r.f).level;
  }
  async function keyWrite(level, key) {
    touched();
    const r = await call((s) => mgmtFrames.keyWrite(ia, s, level, key), reply('key'));
    touched();
    return parseMgmt(r.f).level;
  }
  async function adc(channel, count = 1) {
    const r = await call((s) => mgmtFrames.adcRead(ia, s, channel, count), reply('adc', (m) => m.channel === channel));
    const m = parseMgmt(r.f);
    return m.count > 0 ? { count: m.count, sum: m.sum } : null;
  }
  async function propDescriptionExt(objectType, instance, pid) {
    const r = await call((s) => mgmtFrames.propertyExtDescriptionRead(ia, s, objectType, instance, pid), reply('propertyExtDescription', (m) => m.objectType === objectType && m.instance === instance && (pid === 0 || m.pid === pid)));
    const m = parseMgmt(r.f);
    return m.max > 0 || m.pdt > 0 || m.writable ? { pid: m.pid, index: m.index, writable: m.writable, pdt: m.pdt, max: m.max, readLevel: m.readLevel, writeLevel: m.writeLevel } : null;
  }
  async function writePropExt(objectType, instance, pid, data, { count = 1, start = 1, confirmed = true } = {}) {
    apduCheck('propertyExt', 9 + data.length);
    touched();
    const r = await call((s) => mgmtFrames.propertyExtWrite(ia, s, objectType, instance, pid, data, count, start, confirmed),
      confirmed ? reply('propertyExtWrite', (m) => m.objectType === objectType && m.instance === instance && m.pid === pid && m.start === start) : null);
    touched();
    if (!confirmed) return { count: null, returnCode: null };
    const m = parseMgmt(r.f);
    return { count: m.count, returnCode: m.returnCode };
  }
  async function askUnnumbered(build, test, { waitMs = T.replyMs, secured = false } = {}) {
    const sec = secured && secure ? secure : null;
    let off = null;
    let timer = null;
    let onAbort = null;
    const got = new Promise((resolve) => {
      timer = setTimeout(() => resolve(null), waitMs);
      const hear = (f) => {
        if (!f || f.kind !== 'ind' || f.group || f.src !== ia || (ownNow !== null && f.dst !== ownNow)) return;
        const m = parseMgmt(f);
        if (m && test(m)) resolve({ f, m });
      };
      if (sec) { taps.add(hear); off = () => taps.delete(hear); } else off = link.listen((raw) => hear(parseLData(raw)));
      if (signal) { onAbort = () => resolve(null); signal.addEventListener('abort', onAbort, { once: true }); }
    });
    try {
      await q.send(sec ? sec.seal(build(ia)) : build(ia));
      return await got;
    } finally {
      off?.();
      clearTimeout(timer);
      if (onAbort) signal.removeEventListener('abort', onAbort);
    }
  }
  function openConnectionless() {
    if (disposed) throw withApdu(new ProgModeError('closed'), 0);
    listen();
    verifyOn = false;
  }
  async function clCall(build, test, { secured = true, optional = false, waitMs } = {}) {
    for (let n = 0; ; n++) {
      if (signal?.aborted) throw new ProgModeError('closed');
      const r = await askUnnumbered(build, test, { waitMs: waitMs ?? T.replyMs, secured });
      touched();
      if (r) return r;
      if (n >= (T.appRetries ?? 0)) { if (optional) return null; throw new ProgModeError('noReply'); }
      await sleep(T.appRetryMs ?? 0, signal);
    }
  }
  const clConn = {
    async request(build, match, { replyMs } = {}) {
      let off2 = null;
      let timer = null;
      let onAbort = null;
      const got = new Promise((resolve) => {
        timer = setTimeout(() => resolve(null), replyMs ?? T.replyMs);
        off2 = link.listen((raw) => {
          const f = parseLData(raw);
          if (!f || f.kind !== 'ind' || f.group || f.src !== ia || (ownNow !== null && f.dst !== ownNow)) return;
          if (match(f)) resolve({ f });
        });
        if (signal) { onAbort = () => resolve(null); signal.addEventListener('abort', onAbort, { once: true }); }
      });
      try {
        await q.send(build(null));
        return await got;
      } finally { off2?.(); clearTimeout(timer); if (onAbort) signal.removeEventListener('abort', onAbort); }
    },
  };
  async function clDeviceDescriptor({ secured = false } = {}) {
    const r = await clCall((dst) => individualFrame(dst, APCI.deviceDescriptorRead), (m) => m.type === 'deviceDescriptor', { secured, optional: true });
    return r ? r.m.mask : null;
  }
  async function clReadProp(pid, object = 0, { secured = false } = {}) {
    const r = await clCall((dst) => individualFrame(dst, APCI.propertyRead, [object, pid, 0x10, 0x01]), (m) => m.type === 'property' && m.object === object && m.pid === pid, { secured, optional: true });
    return r && r.m.count > 0 ? Uint8Array.from(r.m.data) : null;
  }
  async function clReadPropRange(pid, object, start, count, { secured = false } = {}) {
    const r = await clCall((dst) => individualFrame(dst, APCI.propertyRead, [object, pid, (count << 4) | ((start >> 8) & 15), start & 0xff]), (m) => m.type === 'property' && m.object === object && m.pid === pid && m.start === start, { secured, optional: true });
    return r && r.m.count > 0 ? { count: r.m.count, data: r.m.data } : null;
  }
  async function clFunctionProperty(object, pid, data = [], { secured = false } = {}) {
    const r = await clCall((dst) => individualFrame(dst, APCI.functionPropertyCommand, [object, pid, ...data]), (m) => m.type === 'function' && m.object === object && m.pid === pid, { secured });
    return Uint8Array.from(r.f.apdu.subarray(3));
  }
  async function clWriteProp(pid, data, { object = 0, count = 1, start = 1, secured = false } = {}) {
    const r = await clCall((dst) => individualFrame(dst, APCI.propertyWrite, [object, pid, (count << 4) | ((start >> 8) & 15), start & 0xff, ...data]),
      (m) => m.type === 'property' && m.object === object && m.pid === pid, { secured });
    return r.m.count > 0 ? r.m.data : null;
  }
  async function clFunctionPropertyExt(objectType, instance, pid, data = [], { state = false } = {}) {
    const build = state ? functionPropertyExtStateRead : functionPropertyExtCommand;
    const r = await clCall((dst) => build(dst, objectType, instance, pid, data), (m) => m.type === 'functionExt' && m.objectType === objectType && m.pid === pid);
    return { returnCode: r.m.returnCode, data: r.m.data };
  }
  async function clWritePropExt(objectType, instance, pid, data, { count = 1, start = 1 } = {}) {
    const r = await clCall((dst) => mgmtFrames.propertyExtWrite(dst, null, objectType, instance, pid, data, count, start, true),
      (m) => m.type === 'propertyExtWrite' && m.objectType === objectType && m.instance === instance && m.pid === pid && m.start === start);
    return { count: r.m.count, returnCode: r.m.returnCode };
  }
  async function functionProperty(object, pid, service, info = [], { state = false } = {}) {
    const build = state ? mgmtFrames.functionPropertyStateRead : mgmtFrames.functionPropertyCommand;
    apduCheck('function', 5 + info.length);
    touched();
    const r = await call((s) => build(ia, s, object, pid, service, info), reply('function', (m) => m.object === object && m.pid === pid));
    touched();
    const m = parseMgmt(r.f);
    return { returnCode: m.returnCode, service: m.service, info: m.info };
  }

  async function functionPropertyRaw(object, pid, data = [], { state = false, reply: mode = 'required', replyMs, noApduCheck = false } = {}) {
    const build = state ? mgmtFrames.functionPropertyStateReadRaw : mgmtFrames.functionPropertyRaw;
    if (!noApduCheck) apduCheck('function', 3 + data.length);
    touched();
    const opts = replyMs === undefined ? undefined : { replyMs };
    const match = reply('function', (m) => m.object === object && m.pid === pid);
    let out = null;
    if (mode === 'none') {
      await call((s) => build(ia, s, object, pid, data), null, opts);
    } else if (mode === 'optional') {
      if (conn.closed) throw new ProgModeError('closed');
      const r = await conn.request(sealed((s) => build(ia, s, object, pid, data)), match, opts);
      if (!r && conn.closed) throw shut();
      out = r ? Uint8Array.from(r.f.apdu.subarray(3)) : null;
    } else {
      const r = await call((s) => build(ia, s, object, pid, data), match, opts);
      out = Uint8Array.from(r.f.apdu.subarray(3));
    }
    touched();
    return out;
  }

  async function functionPropertyExt(objectType, instance, pid, data = [], { state = false } = {}) {
    const build = state ? functionPropertyExtStateRead : functionPropertyExtCommand;
    apduCheck('function', 7 + data.length);
    touched();
    const r = await call((s) => build(ia, objectType, instance, pid, data, s), reply('functionExt', (m) => m.objectType === objectType && m.pid === pid));
    touched();
    const m = parseMgmt(r.f);
    return { returnCode: m.returnCode, data: m.data };
  }

  const api = {
    open, close,
    conn,
    isClosed: () => conn.closed,
    linkLost: () => lostAfterRestart,
    reconnects: () => reconnects,
    canReconnect,
    expectLinkLoss: () => announceRestart(),
    hasConflict: () => conflict,
    resetConflict() { seen.clear(); conflict = false; },
    setMaxApdu(v) { apdu = normalizeApdu(v) ?? APDU_STD; limits = readLimits(usable(v)); wlimits = writeLimits(usable(v)); capped(); },
    limitMemoryServices(n) { memCap = Number.isInteger(n) && n > 1 ? n : null; limits = readLimits(usable(apdu)); wlimits = writeLimits(usable(apdu)); capped(); },
    maxApdu: () => apdu,
    confirmedApdu: () => okApdu,
    lastRefusal: () => refusal,
    limits: () => ({ read: { ...limits }, write: { ...wlimits } }),
    async deviceDescriptor() {
      const r = await call((s) => mgmtFrames.deviceDescriptorRead(ia, s), reply('deviceDescriptor'));
      return parseMgmt(r.f).mask;
    },
    readPropRange,
    readPropExt,
    propDescriptionExt, writePropExt, askUnnumbered,
    readMemExt,
    readProp,
    readMem,
    readUserMem, readFilterTable, readRouterMemory, propDescription,
    writeProp,
    readPropBlock, writePropBlock,
    writeMem, writeMemExt, writeUserMem,
    writeFilterTable, writeRouterMemory,
    async filterTableOpen() { touched(); await call((s) => mgmtFrames.filterTableOpen(ia, s), null); touched(); return true; },
    writeRange, setVerifyMode, verifyMode: () => verifyOn,
    openConnectionless, clConn, clDeviceDescriptor, clReadProp, clReadPropRange, clFunctionProperty, clWriteProp, clFunctionPropertyExt, clWritePropExt,
    restart, waitReady, masterReset, masterResetUnnumbered, authorize, keyWrite, adc, functionProperty, functionPropertyExt, functionPropertyRaw,
  };
  return api;
}

const maskHex = (mask) => (mask === null || mask === undefined ? '' : mask.toString(16).toUpperCase().padStart(4, '0'));

export async function readProgMode(session, access, mask = null) {
  const data = access === 'property' ? await session.readProp(PID_PROGMODE, 0) : await session.readMem(PROG_MODE_ADDRESS, 1);
  if (!data?.length) throw new ProgModeError('unsupported', maskHex(mask));
  return { on: !!(data[0] & 1), raw: data[0] };
}

export async function writeProgMode(session, access, lit, current) {
  if (access === 'property') {
    const reply = await session.writeProp(PID_PROGMODE, [lit ? 1 : 0]);
    if (!reply?.length) throw new ProgModeError('refused');
    return;
  }
  if (!!(current.raw & 1) === lit) return;
  await session.writeMem(PROG_MODE_ADDRESS, [current.raw ^ 0x81]);
}

export async function switchProgModeOff(session, mask) {
  const access = switchProgModeAccess(mask);
  if (!access) return { off: false, wrote: false, access: null, reason: 'unsupported' };
  try {
    if (access === 'property') {
      const reply = await session.writeProp(PID_PROGMODE, [0]);
      if (!reply?.length) throw new ProgModeError('refused');
      return { off: true, wrote: true, access };
    }
    const cur = await readProgMode(session, access, mask);
    if (!cur.on) return { off: true, wrote: false, access };
    await writeProgMode(session, access, false, cur);
    const back = await readProgMode(session, access, mask);
    return back.on ? { off: false, wrote: true, access, reason: 'verify' } : { off: true, wrote: true, access };
  } catch (e) {
    if (e instanceof ProgModeError) return { off: false, wrote: false, access, reason: e.code };
    throw e;
  }
}

export async function readSerialProp(session) {
  try {
    const data = await session.readProp(11, 0);
    return data?.length === 6 ? [...data].map((x) => x.toString(16).toUpperCase().padStart(2, '0')).join('') : null;
  } catch (e) {
    if (e instanceof ProgModeError) return null;
    throw e;
  }
}

export async function blinkProgMode({ ia, link, signal = null, timing = {}, sleep = defaultSleep, onState = () => {}, repeats = 1, hold = null }) {
  const T = { ...PROG_TIMING, ...timing };
  const getLink = typeof link === 'function' ? link : () => link;
  const open = async () => createDeviceSession({ link: await getLink(), ia, timing: T, repeats });
  let session = null;
  let access = null;
  let mask = null;
  let original = null;
  let touched = false;
  let error = null;
  const state = (o) => { try { onState({ ia, mask, access, original, ...o }); } catch { } };
  try {
    state({ phase: 'connecting' });
    session = await open();
    await session.open();
    mask = await session.deviceDescriptor();
    access = switchProgModeAccess(mask);
    if (!access) throw new ProgModeError('unsupported', maskHex(mask));
    original = (await readProgMode(session, access, mask)).on;
    state({ phase: 'blinking', lit: original });
    let lit = !original;
    let first = true;
    const holding = () => { try { return typeof hold === 'function' && hold() === true; } catch { return false; } };
    while (!signal?.aborted) {
      const held = holding();
      const want = held ? false : lit;
      const current = await readProgMode(session, access, mask);
      touched = true;
      await writeProgMode(session, access, want, current);
      if (first || held) {
        first = false;
        if ((await readProgMode(session, access, mask)).on !== want) throw new ProgModeError('verify');
      }
      state({ phase: 'blinking', lit: want, held });
      await sleep(T.halfMs, signal);
      if (!held) lit = !lit;
    }
  } catch (e) {
    if (e?.name !== 'AbortError') error = e;
  }

  let restored = original === null ? null : !touched;
  if (original !== null && touched) {
    state({ phase: 'restoring' });
    restored = false;
    for (let attempt = 0; attempt < T.restoreTries && !restored; attempt++) {
      try {
        if (attempt > 0 || !session || session.isClosed()) {
          try { await session?.close(); } catch { }
          session = await open();
          await session.open();
        }
        const current = await readProgMode(session, access, mask);
        if (current.on !== original) {
          await writeProgMode(session, access, original, current);
          restored = (await readProgMode(session, access, mask)).on === original;
        } else restored = true;
      } catch { }
      if (!restored) await sleep(T.restoreWaitMs);
    }
  }
  try { await session?.close(); } catch { }
  state({ phase: 'done', restored });
  if (error) { error.restored = restored; error.original = original; throw error; }
  return { restored, original, mask };
}

export async function setProgMode({ ia, link, on, timing = {}, repeats = 1 }) {
  const session = createDeviceSession({ link, ia, timing, repeats });
  try {
    await session.open();
    const mask = await session.deviceDescriptor();
    const access = switchProgModeAccess(mask);
    if (!access) throw new ProgModeError('unsupported', maskHex(mask));
    const current = await readProgMode(session, access, mask);
    if (current.on !== !!on) {
      await writeProgMode(session, access, !!on, current);
      if ((await readProgMode(session, access, mask)).on !== !!on) throw new ProgModeError('verify');
    }
    return { mask, access, on: !!on };
  } finally {
    await session.close();
  }
}

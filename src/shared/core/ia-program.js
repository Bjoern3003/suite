import { createSendQueue } from './scan-transport.js';
import { createBroadcast } from './mgmt-broadcast.js';
import { createDeviceSession, ProgModeError, PROG_TIMING, RF_MULTI_MODE, RF_BIDIR_TIMEOUT, setRfBidirTimeout, readProgMode, writeProgMode, switchProgModeOff, readSerialProp } from './prog-mode.js';
import { switchProgModeAccess } from './line-scan.js';
import { serialBytes } from './mgmt-frames.js';
import { defaultSleep as pause } from './abort.js';
import { hexText as hex } from './hex.js';

export const IA_TIMING = { loopMs: 1000, snWaitMs: 3000, timeoutMs: 300000, verifyTries: 3, rfSettleMs: 100, rfReopenMs: 29000, rfTimeoutMs: 300000, rfVerifyMs: 60000, rfVerifyEveryMs: 500 };
export function scaleTiming(base, factor = 1) {
  const keep = new Set(['repeats', 'verifyTries', 'restoreTries', 'maxProcessS', 'graceMs']);
  return Object.fromEntries(Object.entries(base).map(([k, v]) => [k, typeof v === 'number' && !keep.has(k) ? Math.max(1, Math.round(v * factor)) : v]));
}

export class IaProgramError extends Error {
  constructor(code, params = {}) { super(code); this.name = 'IaProgramError'; this.code = code; this.params = params; }
}

const FACTORY_IA = 0xffff;

export function serialHex(serial) {
  if (serial === null || serial === undefined) return null;
  try { return hex(serialBytes(serial)); } catch { return null; }
}
export function serialUsable(serial) {
  const h = serialHex(serial);
  return !!h && !/^0+$/.test(h) && !/^F+$/.test(h);
}
export function serialOffer(device, projectDevices = []) {
  const raw = device?.serial;
  if (raw === null || raw === undefined || raw === '') return { usable: false, serial: null, code: 'serialMissing', params: {} };
  const h = serialHex(raw);
  if (!h || !serialUsable(h)) return { usable: false, serial: h, code: 'serialUnusable', params: { serial: h ?? String(raw) } };
  const others = projectDevices.filter((d) => d !== device && (d?.id === undefined || d.id !== device.id) && serialHex(d?.serial) === h).map((d) => d.id ?? null);
  if (others.length) return { usable: false, serial: h, code: 'serialDuplicate', params: { serial: h, others } };
  return { usable: true, serial: h, code: null, params: {} };
}

export const distinctBy = (list, key) => (list?.requestRepeated ? [...new Map(list.map((x) => [key(x), x])).values()] : list);
const bySender = (x) => `${x.ia}:${x.serial}`;
function distinctAnswers(bc, ignored = () => new Set()) {
  return {
    ...bc,
    async iaRead(o) {
      const before = ignored();
      const list = distinctBy(await bc.iaRead(o), (x) => x);
      const after = ignored();
      return before.size || after.size ? list.filter((x) => !before.has(x) && !after.has(x)) : list;
    },
    async snRead(sn, o) { return distinctBy(await bc.snRead(sn, o), bySender); },
    async doaSnRead(sn, o) { return distinctBy(await bc.doaSnRead(sn, o), bySender); },
    async serialsInProgMode(o) { return distinctBy(await bc.serialsInProgMode(o), bySender); },
  };
}

function context({ link, timing = {}, signal = null, sleep, secure = null, ignoreIas = null, keep = [], quiet = null, beforeRestart = null }) {
  const T = { ...PROG_TIMING, repeats: 3, ...IA_TIMING, ...timing };
  if (timing.rfTimeoutMs === undefined && timing.timeoutMs !== undefined) T.rfTimeoutMs = timing.timeoutMs;
  if (timing.rfVerifyMs === undefined && timing.verifyTries !== undefined) T.rfVerifyMs = 0;
  const queue = createSendQueue({ link, conMs: T.conMs, signal });
  const bc = createBroadcast({ link, timing: { broadcastMs: T.snWaitMs, conMs: T.conMs }, signal, queue });
  const raw = secure ? { ...bc, snRead: secure.snRead, snWrite: secure.snWrite } : bc;
  return {
    T, signal,
    bc: distinctAnswers(raw, () => {
      let list = [];
      try { list = typeof ignoreIas === 'function' ? [...(ignoreIas() ?? [])] : []; } catch { list = []; }
      return new Set(list.filter((x) => Number.isInteger(x) && !keep.includes(x)));
    }),
    secure,
    beforeRestart: typeof beforeRestart === 'function' && !secure ? beforeRestart : null,
    session: (ia, { secure: hook = null } = {}) => createDeviceSession({ link, ia, own: link.ia, timing: T, maxApdu: 15, signal, sleep, queue, ...(hook ? { secure: hook } : {}) }),
    iaWrite: (ia) => (typeof quiet === 'function' ? quiet(() => bc.iaWrite(ia)) : bc.iaWrite(ia)),
    dispose() { bc.dispose(); queue.dispose(); },
  };
}
const checkIa = (ia, { allowFactory = false, own = null } = {}) => {
  if (!Number.isInteger(ia) || ia < 0 || ia > 0xffff || ia === 0 || (ia === FACTORY_IA && !allowFactory)) throw new IaProgramError('invalidIa', { ia });
  if (own !== null && ia === own) throw new IaProgramError('iaIsOwn', { ia });
};

async function probe(ctx, ia) {
  const s = ctx.session(ia);
  try {
    try { await s.open(); } catch (e) { if (e instanceof ProgModeError && e.code === 'noReply') return { occupied: false, mask: null }; throw e; }
    try { return { occupied: true, mask: await s.deviceDescriptor() }; } catch (e) {
      if (!(e instanceof ProgModeError)) throw e;
      return e.code === 'closed' ? { occupied: true, mask: null } : { occupied: false, mask: null };
    }
  } finally { await s.close().catch(() => {}); }
}

async function finish(ctx, ia, { restart, onState, progModeOff = false, masterReset = false, maskCheck = null }) {
  onState({ phase: 'verifying', ia });
  let mask = null;
  let step = 'connect';
  let session = null;
  try {
    for (let i = 0; ; i++) {
      session = ctx.session(ia);
      try {
        step = 'connect';
        await session.open();
        step = 'deviceDescriptor';
        mask = await session.deviceDescriptor();
        break;
      } catch (e) {
        await session.close().catch(() => {});
        if (!(e instanceof ProgModeError)) throw e;
        if (i + 1 >= ctx.T.verifyTries) throw new IaProgramError('verifyFailed', { ia, step, reason: e.code });
        await pause(ctx.T.loopMs, ctx.signal);
      }
    }
    if (maskCheck && session.hasConflict?.() !== true && !maskCheck.accepts(mask)) {
      try { await switchProgModeOff(session, mask); } catch (e) { if (!(e instanceof ProgModeError)) throw e; }
      throw new IaProgramError('maskMismatch', { ia, found: mask.toString(16).toUpperCase().padStart(4, '0'), expected: maskCheck.expected ?? null, written: true });
    }
    let access = null;
    if (progModeOff) {
      access = switchProgModeAccess(mask);
      if (access) {
        const cur = await readProgMode(session, access, mask);
        if (cur.on) await writeProgMode(session, access, false, cur);
      }
    }
    if (ctx.beforeRestart) await ctx.beforeRestart(session, { ia, mask });
    if (restart && masterReset) {
      onState({ phase: 'restarting', ia });
      try {
        const m = await session.masterReset(1, 0, { wait: true });
        if (m && m.errorCode !== 0) throw new IaProgramError('restartFailed', { ia, reason: 'masterReset', errorCode: m.errorCode });
      } catch (e) { if (e instanceof ProgModeError) throw new IaProgramError('restartFailed', { ia, reason: e.code }); throw e; }
    } else if (restart) {
      onState({ phase: 'restarting', ia });
      try { await session.restart({ wait: true }); } catch (e) { if (e instanceof ProgModeError) throw new IaProgramError('restartFailed', { ia, reason: e.code }); throw e; }
    }
    return { mask, restarted: !!restart, access, linkLost: session.linkLost?.() === true };
  } finally { await session?.close().catch(() => {}); }
}

async function waitProgDevice(ctx, { target, occupied, onState, rf = null, multi = false, slow = false, expect = null, maskCheck = null }) {
  const searchMs = rf ? ctx.T.rfTimeoutMs : ctx.T.timeoutMs;
  const limit = Date.now() + searchMs;
  let reopenAt = Date.now() + ctx.T.rfReopenMs;
  let many = false;
  if (rf && (multi || slow) && typeof rf.setMode === 'function') {
    if (slow) { await rf.setMode(RF_MULTI_MODE.slowTx, { unicast: true }); await rf.setMode(RF_MULTI_MODE.fast, { unicast: false, broadcast: true }); }
    else await rf.setMode(RF_MULTI_MODE.fast, { unicast: true, broadcast: true });
  }
  for (let round = 1; ; round++) {
    if (rf && round > 1 && Date.now() >= reopenAt) { await reopenCoupler(rf); reopenAt += ctx.T.rfReopenMs; }
    if (!many) onState({ phase: 'waitProgMode', round });
    const ias = await ctx.bc.iaRead({ waitMs: rf ? ctx.T.snWaitMs : ctx.T.loopMs });
    many = ias.length > 1;
    if (expect !== null && !many && ias.length === 1 && ias[0] !== expect) onState({ phase: 'foreignProgMode', round, count: 1 });
    else if (many) onState({ phase: 'multipleProgMode', round, count: ias.length, ias });
    else if (ias.length === 1) {
      if (maskCheck) await checkProgMask(ctx, { target, found: ias[0], maskCheck });
      if (occupied && ias[0] !== target) throw new IaProgramError('iaOccupied', { ia: target, progModeIa: ias[0] });
      return ias[0];
    }
    if (Date.now() >= limit) {
      if (many) throw new IaProgramError('multipleProgMode', { ias, count: ias.length });
      throw new IaProgramError('noProgMode', { timeoutMs: searchMs });
    }
  }
}

async function checkProgMask(ctx, { target, found, maskCheck }) {
  const s = ctx.session(found);
  let mask = null;
  let conflict = false;
  try {
    try { await s.open(); mask = await s.deviceDescriptor(); conflict = s.hasConflict?.() === true; } catch (e) { if (e instanceof ProgModeError) return; throw e; }
  } finally { await s.close().catch(() => {}); }
  if (!Number.isInteger(mask) || conflict) return;
  maskCheck.judged = true;
  if (!maskCheck.accepts(mask)) throw new IaProgramError('maskMismatch', { ia: target, progModeIa: found, found: mask.toString(16).toUpperCase().padStart(4, '0'), expected: maskCheck.expected ?? null });
}

async function verifyUnloadedByProgMode(ctx, { onState, ia }) {
  onState({ phase: 'verifying', ia });
  let got = [];
  for (let i = 0; i < ctx.T.verifyTries; i++) {
    got = await ctx.bc.iaRead({ waitMs: ctx.T.loopMs });
    if (got.length === 1 && got[0] === ia) return;
  }
  throw new IaProgramError('verifyFailed', { ia, step: 'iaRead', got });
}

const NO_SERIAL_PROPERTY = new Set([0x0010, 0x0011, 0x0012, 0x0013, 0x1012, 0x1013, 0x3012, 0x4012]);

async function prepareUnload(ctx, ia, { serial = null, onState }) {
  const s = ctx.session(ia);
  try {
    try {
      await s.open();
      const mask = await s.deviceDescriptor();
      if (!switchProgModeAccess(mask)) return { mask, serial, progModeOff: false, reason: 'unsupported' };
      let sn = serial;
      if (!sn) {
        sn = NO_SERIAL_PROPERTY.has(mask) ? null : await readSerialProp(s);
        if (!sn || !serialUsable(sn)) return { mask, serial: null, progModeOff: false, reason: 'noSerial' };
      }
      onState({ phase: 'progModeOff', ia });
      const r = await switchProgModeOff(s, mask);
      return { mask, serial: sn, progModeOff: r.off, reason: r.reason ?? null };
    } catch (e) {
      if (e instanceof ProgModeError) return { mask: null, serial, progModeOff: false, reason: e.code };
      throw e;
    }
  } finally { await s.close().catch(() => {}); }
}

const rfVerify = (ctx) => (ctx.T.rfVerifyMs > 0 ? { tries: Math.max(1, Math.ceil(ctx.T.rfVerifyMs / ctx.T.rfVerifyEveryMs)), waitMs: ctx.T.rfVerifyEveryMs } : { tries: ctx.T.verifyTries, waitMs: ctx.T.snWaitMs });

async function writeSerialVerified(ctx, sn, ia, onState, { settle = false } = {}) {
  onState({ phase: 'writing', ia });
  await ctx.bc.snWrite(sn, ia);
  if (settle) await pause(ctx.T.rfSettleMs, ctx.signal);
  onState({ phase: 'verifying', ia });
  let got = [];
  const v = settle ? rfVerify(ctx) : { tries: ctx.T.verifyTries, waitMs: ctx.T.snWaitMs };
  for (let i = 0; i < v.tries; i++) {
    got = await ctx.bc.snRead(sn, { waitMs: v.waitMs });
    if (got.length === 1 && got[0].ia === ia) return;
  }
  throw new IaProgramError('verifyFailed', { ia, serial: sn, step: 'serialRead', got: got.map((x) => x.ia) });
}

const doaHex = (doa) => String(doa ?? '').replace(':', '').toUpperCase();
async function writeDoaVerified(ctx, { sn, doa, ia, onState, write, read, verify, tolerateSilence = false }) {
  onState({ phase: 'writing', ia });
  await write();
  await pause(ctx.T.rfSettleMs, ctx.signal);
  onState({ phase: 'verifying', ia });
  let got = [];
  let heard = false;
  for (let i = 0; i < verify.tries; i++) {
    got = await read(verify.waitMs);
    if (got.length) heard = true;
    if (got.length === 1 && got[0].doa === doa) return { silent: false };
  }
  if (!heard && tolerateSilence) return { silent: true };
  throw new IaProgramError('doaVerifyFailed', { serial: sn, doa, got: got.map((x) => x.doa) });
}
async function writeCouplerDoa(ctx, { sn, doa, onState, ia }) {
  const want = doaHex(doa);
  if (!want) return { silent: false };
  return writeDoaVerified(ctx, {
    sn, doa: want, ia, onState, tolerateSilence: true, verify: { tries: ctx.T.verifyTries, waitMs: ctx.T.snWaitMs },
    write: () => ctx.bc.doaSnWrite(sn, want, { systemBroadcast: false }),
    read: (waitMs) => ctx.bc.doaSnRead(sn, { waitMs, systemBroadcast: false }),
  });
}
async function searchCouplerSnp(ctx, { ia, occupied, onState, doa }) {
  const hit = await searchSnp(ctx, { rf: { systemBroadcast: false }, onState, limitMs: ctx.T.timeoutMs });
  if (occupied && hit.ia !== ia) throw new IaProgramError('iaOccupied', { ia, progModeIa: hit.ia });
  if (!serialUsable(hit.serial)) throw new IaProgramError('serialUnusable', { serial: hit.serial });
  const { silent } = await writeCouplerDoa(ctx, { sn: hit.serial, doa, onState, ia });
  return { ...hit, doaSilent: silent };
}
async function viaButton({ link, ia, signal, timing, sleep, onState = () => {}, restart = true, maskCheck = null, serialInProgMode = null, secure = null, rf = null, couplerSnp = null, serial: knownSerial = null, ignoreIas = null, quiet = null, beforeRestart = null }, { unload }) {
  checkIa(ia, { allowFactory: unload, own: link.ia });
  const ctx = context({ link, timing, signal, sleep, secure, ignoreIas, quiet, beforeRestart: unload ? null : beforeRestart });
  try {
    if (rf && typeof rf.open === 'function' && (!secure || !unload)) {
      if (unload) return await unloadRfButton(ctx, { ia, rf, onState });
      return await withRfCoupler(rf, () => serialRf(ctx, { sn: knownSerial, button: true, ia, rf, onState, restart }));
    }
    const mc = maskCheck && !unload && !secure && !couplerSnp ? { ...maskCheck, judged: false } : null;
    let occupied = false;
    if (!unload) {
      onState({ phase: 'probing', ia });
      occupied = (await probe(ctx, ia)).occupied;
    }
    const snp = couplerSnp && !unload && !secure ? await searchCouplerSnp(ctx, { ia, occupied, onState, doa: couplerSnp.doa ?? null }) : null;
    const previousIa = snp ? snp.ia : await waitProgDevice(ctx, { target: ia, occupied, onState, maskCheck: mc });
    const written = previousIa !== ia;
    if (unload && written) {
      const prep = await prepareUnload(ctx, previousIa, { onState });
      if (prep.progModeOff && prep.serial) {
        await writeSerialVerified(ctx, prep.serial, ia, onState);
        onState({ phase: 'done', ia });
        return { via: 'progMode', ia, previousIa, written, mask: null, restarted: false, progModeOff: true, serial: prep.serial };
      }
    }
    if (secure && !unload) return await buttonSecure(ctx, { ia, previousIa, written, onState, serialInProgMode });
    const issues = snp?.doaSilent ? [{ code: 'doaNoReply', serial: snp.serial }] : [];
    let serial = snp ? snp.serial : null;
    if (serialInProgMode && !unload && !snp) {
      onState({ phase: 'serialRead' });
      const found = await ctx.bc.serialsInProgMode({ waitMs: ctx.T.loopMs, systemBroadcast: serialInProgMode.systemBroadcast === true });
      serial = found.length === 1 ? found[0].serial : null;
    }
    if (written && snp) await writeSerialVerified(ctx, snp.serial, ia, onState);
    else if (written) {
      onState({ phase: 'writing', ia });
      await ctx.iaWrite(ia);
    }
    if (unload) {
      await verifyUnloadedByProgMode(ctx, { onState, ia });
      onState({ phase: 'done', ia });
      return { via: 'progMode', ia, previousIa, written, mask: null, restarted: false, progModeOff: false };
    }
    const { mask, restarted, linkLost } = await finish(ctx, ia, { restart, onState, maskCheck: mc && !mc.judged && !snp && written ? mc : null });
    onState({ phase: 'done', ia });
    return { via: 'progMode', ia, previousIa, written, mask, restarted, ...(linkLost && { linkLost: true }), ...(serial !== null && { serial }), ...(issues.length && { issues }) };
  } finally { ctx.dispose(); }
}
async function buttonSecure(ctx, { ia, previousIa, written, onState, serialInProgMode }) {
  onState({ phase: 'serialRead' });
  const found = await ctx.bc.serialsInProgMode({ waitMs: ctx.T.loopMs, systemBroadcast: serialInProgMode?.systemBroadcast === true });
  const serial = found.length === 1 ? found[0].serial : ctx.secure.serial;
  if (!serial || !serialUsable(serial)) throw new IaProgramError('serialNoReply', { serial: serial ?? '' });
  if (written) {
    await ctx.secure.prepare({ serial, onState });
    await writeSerialVerified(ctx, serial, ia, onState);
  }
  const { mask } = await finish(ctx, ia, { restart: false, onState });
  onState({ phase: 'done', ia });
  return { via: 'progMode', ia, previousIa, written, mask, restarted: false, serial };
}
export const programIaByButton = (options) => viaButton(options, { unload: false });

async function withRfCoupler(rf, fn) {
  let result;
  try {
    await rf.open?.();
    result = await fn();
  } catch (e) {
    try { await rf.close?.(); } catch { }
    throw e;
  }
  try {
    await rf.close?.();
  } catch (e) {
    const couplerCloseFailed = { code: typeof e?.code === 'string' ? e.code : 'rfCouplerNoReply', params: e?.params ?? { ia: rf.couplerIa ?? null, step: 'function' } };
    return { ...result, rf: { ...result?.rf, couplerCloseFailed } };
  }
  return result;
}

async function switchRfMultiType(ctx, ia, onState, { secure = null } = {}) {
  onState({ phase: 'rfMultiType', ia });
  const s = ctx.session(ia, { secure });
  const secured = !!secure;
  let step = 'deviceDescriptor';
  try {
    s.openConnectionless();
    const mask = await s.clDeviceDescriptor({ secured });
    if (mask === null) throw new IaProgramError('rfMultiSwitchFailed', { ia, step, reason: 'noReply' });
    step = 'objectType';
    const guess = mask === 0x27b0 ? 6 : 5;
    const isRf = async (i) => { const t = await s.clReadProp(1, i, { secured }); return !!t && t.length >= 2 && ((t[0] << 8) | t[1]) === 0x13; };
    let object = (await isRf(guess)) ? guess : null;
    for (let i = 1; object === null && i < 16; i++) if (i !== guess && await isRf(i)) object = i;
    if (object === null) throw new IaProgramError('rfMultiSwitchFailed', { ia, step, reason: 'noRfObject' });
    for (const [pid, value] of [[51, 1], [88, 0]]) {
      step = `pid${pid}`;
      const back = await s.clWriteProp(pid, [value], { object, secured });
      if (back === null) throw new IaProgramError('rfMultiSwitchFailed', { ia, step, reason: 'refused' });
      if (back.length && back[0] !== value) throw new IaProgramError('rfMultiSwitchFailed', { ia, step, reason: 'mismatch' });
    }
  } catch (e) {
    if (e instanceof ProgModeError) throw new IaProgramError('rfMultiSwitchFailed', { ia, step, reason: e.code });
    throw e;
  } finally { await s.close().catch(() => {}); }
}

async function reopenCoupler(rf) {
  if (typeof rf.reopen === 'function') await rf.reopen(); else await rf.open?.();
}

async function searchSnp(ctx, { rf, onState, serial = null, alternate = false, limitMs = ctx.T.rfTimeoutMs }) {
  const sb = rf.systemBroadcast === true;
  const limit = Date.now() + limitMs;
  let reopenAt = Date.now() + ctx.T.rfReopenMs;
  let hint = false;
  let last = null;
  for (let round = 1; ; round++) {
    if (round > 1 && Date.now() >= reopenAt) { await reopenCoupler(rf); reopenAt += ctx.T.rfReopenMs; }
    if (alternate && round > 1) await rf.setMode(round % 2 === 0 ? RF_MULTI_MODE.ready : RF_MULTI_MODE.fast, { unicast: true, broadcast: true });
    if (!hint) onState({ phase: 'waitProgMode', round });
    const answers = await ctx.bc.serialsInProgMode({ waitMs: ctx.T.snWaitMs, systemBroadcast: sb });
    const byNumber = new Map(answers.map((x) => [x.serial, x]));
    const all = [...byNumber.values()];
    const mine = serial ? all.filter((x) => x.serial === serial) : all;
    const foreign = all.length - mine.length;
    hint = false;
    last = null;
    if (mine.length === 1) return { serial: mine[0].serial, ia: mine[0].ia, mode: alternate ? (round > 1 && round % 2 === 0 ? RF_MULTI_MODE.ready : RF_MULTI_MODE.fast) : null };
    if (mine.length > 1) { hint = true; last = { code: 'multipleProgMode', params: { ias: mine.map((x) => x.ia), count: mine.length } }; onState({ phase: 'multipleProgMode', round, count: mine.length, ias: mine.map((x) => x.ia) }); }
    else if (foreign > 0) { hint = true; last = { code: 'foreignProgMode', params: { serial, others: all.map((x) => x.serial) } }; onState({ phase: 'foreignProgMode', round, count: foreign }); }
    if (Date.now() >= limit) {
      if (last) throw new IaProgramError(last.code, last.params);
      throw new IaProgramError('noProgMode', { timeoutMs: limitMs });
    }
  }
}

async function setSlowTimeout(ctx, ia, onState, { secure = null } = {}) {
  onState({ phase: 'rfBidirTimeout', ia });
  const s = ctx.session(ia, { secure });
  try {
    s.openConnectionless();
    const r = await setRfBidirTimeout(s, RF_BIDIR_TIMEOUT.programming);
    if (r.returnCode !== 0) throw new IaProgramError('rfSlowTimeoutFailed', { ia, reason: 'refused', returnCode: r.returnCode });
  } catch (e) {
    if (e instanceof ProgModeError) throw new IaProgramError('rfSlowTimeoutFailed', { ia, reason: e.code });
    throw e;
  } finally { await s.close().catch(() => {}); }
}

async function serialRf(ctx, { sn: knownSn, ia, rf, onState, restart, button = false }) {
  const secure = ctx.secure;
  let sn = knownSn;
  let plainSilent = false;
  const doa = doaHex(rf.doa);
  const sb = rf.systemBroadcast === true;
  const multi = rf.multi === true && typeof rf.setMode === 'function';
  const slow = multi && rf.slow === true;
  const snp = button || slow || rf.snp === true;
  let readyHit = false;
  if (multi) await rf.setMode(RF_MULTI_MODE.ready, { unicast: true });
  onState({ phase: 'probing', ia });
  let previousIa = null;
  const occupied = (await probe(ctx, ia)).occupied;
  if (slow) {
    await rf.setMode(RF_MULTI_MODE.slowTx, { unicast: true });
    await rf.setMode(RF_MULTI_MODE.fast, { unicast: false, broadcast: true });
    await rf.setMode(RF_MULTI_MODE.fast, { unicast: true, broadcast: true });
  } else if (multi) await rf.setMode(RF_MULTI_MODE.fast, { unicast: true, broadcast: true });
  const sameCheck = async (serial) => {
    const same = await ctx.bc.snRead(serial, { waitMs: ctx.T.snWaitMs });
    if (same.length !== 1 || same[0].ia !== ia) throw new IaProgramError('iaOccupied', { ia });
    previousIa = ia;
  };
  if (occupied && sn !== null && !secure) await sameCheck(sn);
  if (snp) {
    const hit = await searchSnp(ctx, { rf, onState, serial: sn, alternate: multi, limitMs: ctx.T.rfTimeoutMs });
    if (sn === null) {
      sn = hit.serial;
      if (!serialUsable(sn)) throw new IaProgramError('serialUnusable', { serial: sn });
      if (occupied && !secure) await sameCheck(sn);
    }
    if (multi) await rf.setMode(hit.mode ?? RF_MULTI_MODE.fast, { unicast: true, broadcast: true });
    readyHit = multi && hit.mode === RF_MULTI_MODE.ready;
    onState({ phase: 'serialRead', serial: sn });
  } else {
    onState({ phase: 'serialRead', serial: sn });
    const found = await ctx.bc.doaSnRead(sn, { waitMs: ctx.T.snWaitMs, systemBroadcast: sb });
    if (!found.length && !secure) throw new IaProgramError('serialNoReply', { serial: sn });
    plainSilent = !found.length;
    if (found.length > 1) throw new IaProgramError('serialAmbiguous', { serial: sn, ias: found.map((x) => x.ia) });
  }
  if (secure) {
    try { await secure.prepare({ serial: sn, onState, system: sb }); } catch (e) {
      if (e instanceof IaProgramError && e.code === 'secureNoSync' && (occupied || plainSilent)) throw occupied ? new IaProgramError('iaOccupied', { ia }) : new IaProgramError('serialNoReply', { serial: sn });
      throw e;
    }
    if (occupied) await sameCheck(sn);
  }
  const doaWrite = secure ? () => secure.doaSnWrite(sn, doa, { system: sb }) : () => ctx.bc.doaSnWrite(sn, doa, { systemBroadcast: sb });
  const doaRead = secure ? (waitMs = ctx.T.snWaitMs) => secure.doaSnRead(sn, { waitMs, system: sb }) : (waitMs = ctx.T.snWaitMs) => ctx.bc.doaSnRead(sn, { waitMs, systemBroadcast: sb });
  await writeDoaVerified(ctx, { sn, doa, ia, onState, write: doaWrite, read: doaRead, verify: rfVerify(ctx) });
  const written = previousIa !== ia;
  if (written) {
    try { await writeSerialVerified(ctx, sn, ia, onState, { settle: true }); } catch (e) {
      if (e instanceof IaProgramError && e.code === 'verifyFailed' && rf.couplerIa !== undefined && rf.couplerIa !== null) e.params = { ...e.params, coupler: rf.couplerIa };
      throw e;
    }
  }
  const devHook = () => (secure && typeof secure.bind === 'function' ? secure.bind() : null);
  const switchHook = () => (secure && secure.keySource && secure.keySource !== 'fdsk' ? devHook() : null);
  const switchType = !snp || readyHit;
  if (slow) {
    await setSlowTimeout(ctx, ia, onState, { secure: devHook() });
    if (switchType) {
      await switchRfMultiType(ctx, ia, onState, { secure: switchHook() });
      await rf.setMode(RF_MULTI_MODE.fast, { unicast: true, broadcast: true });
      await setSlowTimeout(ctx, ia, onState, { secure: devHook() });
    }
  } else if (multi && switchType) {
    await switchRfMultiType(ctx, ia, onState, { secure: switchHook() });
    await rf.setMode(RF_MULTI_MODE.fast, { unicast: true, broadcast: true });
  }
  const { mask, restarted, linkLost } = await finish(ctx, ia, { restart: restart && !secure, onState, masterReset: multi });
  onState({ phase: 'done', ia });
  return { via: button ? 'progMode' : 'serial', serial: sn, ia, previousIa, written, mask, restarted, rf: { doa }, ...(linkLost && { linkLost: true }) };
}

async function viaSerial({ link, ia, serial, signal, timing, sleep, onState = () => {}, restart = true, secure = null, expectPrevious = null, rf = null, couplerDoa = null, beforeRestart = null }, { unload }) {
  const sn = serialHex(serial);
  if (!sn) throw new IaProgramError('serialInvalid', { serial: String(serial) });
  if (!serialUsable(sn)) throw new IaProgramError('serialUnusable', { serial: sn });
  checkIa(ia, { allowFactory: unload, own: link.ia });
  const ctx = context({ link, timing, signal, sleep, secure, beforeRestart: unload ? null : beforeRestart });
  try {
    if (rf && !unload && (!secure || expectPrevious === null)) {
      return await withRfCoupler(rf, () => serialRf(ctx, { sn, ia, rf, onState, restart }));
    }
    if (rf && unload && !secure && rf.snp === true && typeof rf.open === 'function') return await unloadRfButton(ctx, { ia, rf, onState, sn, expectPrevious });
    if (rf && unload && !secure) return await unloadRf(ctx, { sn, ia, rf, onState, expectPrevious });
    if (rf) return await withRfCoupler(rf, () => serialBody(ctx, { sn, ia, secure, onState, restart, expectPrevious, unload }));
    if (!unload && !secure && doaHex(couplerDoa)) return await serialCoupler(ctx, { sn, ia, doa: couplerDoa, onState, restart, expectPrevious });
    return await serialBody(ctx, { sn, ia, secure, onState, restart, expectPrevious, unload });
  } finally { ctx.dispose(); }
}
async function unloadRf(ctx, { sn, ia, rf, onState, expectPrevious }) {
  onState({ phase: 'serialRead', serial: sn });
  const first = await withRfCoupler(rf, async () => {
    const found = await ctx.bc.snRead(sn, { waitMs: ctx.T.snWaitMs });
    if (!found.length) throw new IaProgramError('serialNoReply', { serial: sn });
    if (found.length > 1) throw new IaProgramError('serialAmbiguous', { serial: sn, ias: found.map((x) => x.ia) });
    return { previousIa: found[0].ia };
  });
  const { previousIa } = first;
  if (expectPrevious !== null && previousIa !== expectPrevious) throw new IaProgramError('oldIaNoReply', { oldIa: expectPrevious });
  const written = previousIa !== ia;
  let progModeOff = false;
  let closeFailed = first.rf?.couplerCloseFailed;
  if (written) {
    if (rf.multi === true && rf.slow !== true && typeof rf.setMode === 'function') {
      try { await rf.setMode(RF_MULTI_MODE.fast, { unicast: true }); } catch (e) { if (e?.name === 'AbortError' || ctx.signal?.aborted) throw e; }
    }
    progModeOff = (await prepareUnload(ctx, previousIa, { serial: sn, onState })).progModeOff;
    const second = await withRfCoupler(rf, async () => { await writeSerialVerified(ctx, sn, ia, onState, { settle: true }); return {}; });
    closeFailed = second.rf?.couplerCloseFailed;
  }
  onState({ phase: 'done', ia });
  return { via: 'serial', serial: sn, ia, previousIa, written, mask: null, restarted: false, progModeOff, ...(closeFailed && { rf: { couplerCloseFailed: closeFailed } }) };
}
async function unloadRfButton(ctx, { ia, rf, onState, sn = null, expectPrevious = null }) {
  const slow = rf.multi === true && rf.slow === true && typeof rf.setMode === 'function';
  const first = await withRfCoupler(rf, async () => {
    const found = await waitProgDevice(ctx, { target: ia, occupied: false, onState, rf, multi: rf.multi === true, slow });
    return { previousIa: found };
  });
  const { previousIa } = first;
  if (slow) {
    await rf.setMode(RF_MULTI_MODE.slowTx, { unicast: true });
    await rf.setMode(RF_MULTI_MODE.fast, { unicast: true });
    await setSlowTimeout(ctx, previousIa, onState);
    await rf.setMode(RF_MULTI_MODE.fast, { unicast: true });
  }
  if (expectPrevious !== null && previousIa !== expectPrevious) throw new IaProgramError('oldIaNoReply', { oldIa: expectPrevious });
  const written = previousIa !== ia;
  let progModeOff = false;
  let serial = null;
  let closeFailed = first.rf?.couplerCloseFailed;
  if (written) {
    const prep = await prepareUnload(ctx, previousIa, { serial: null, onState });
    if (sn !== null && prep.serial && prep.serial !== sn) throw new IaProgramError('foreignProgMode', { serial: sn, others: [prep.serial] });
    progModeOff = prep.progModeOff;
    serial = prep.progModeOff && prep.serial ? prep.serial : null;
    const second = await withRfCoupler(rf, async () => {
      if (serial) await writeSerialVerified(ctx, serial, ia, onState, { settle: true });
      else { onState({ phase: 'writing', ia }); await ctx.iaWrite(ia); await pause(ctx.T.rfSettleMs, ctx.signal); await verifyUnloadedByProgMode(ctx, { onState, ia }); }
      return {};
    });
    closeFailed = second.rf?.couplerCloseFailed;
  }
  onState({ phase: 'done', ia });
  return { via: 'progMode', ia, previousIa, written, mask: null, restarted: false, progModeOff, ...(serial && { serial }), ...(closeFailed && { rf: { couplerCloseFailed: closeFailed } }) };
}
async function serialBody(ctx, { sn, ia, secure, onState, restart, expectPrevious, unload }) {
  {
    if (secure) await secure.prepare({ serial: sn, onState });
    onState({ phase: 'serialRead', serial: sn });
    const found = await ctx.bc.snRead(sn, { waitMs: ctx.T.snWaitMs });
    if (!found.length) throw new IaProgramError('serialNoReply', { serial: sn });
    if (found.length > 1) throw new IaProgramError('serialAmbiguous', { serial: sn, ias: found.map((x) => x.ia) });
    const previousIa = found[0].ia;
    if (expectPrevious !== null && previousIa !== expectPrevious) throw new IaProgramError('oldIaNoReply', { oldIa: expectPrevious });
    const written = previousIa !== ia;
    let progModeOff = false;
    if (written) {
      if (!unload) {
        onState({ phase: 'probing', ia });
        if ((await probe(ctx, ia)).occupied) throw new IaProgramError('iaOccupied', { ia });
      }
      if (unload && !secure) progModeOff = (await prepareUnload(ctx, previousIa, { serial: sn, onState })).progModeOff;
      await writeSerialVerified(ctx, sn, ia, onState);
    }
    let mask = null;
    let restarted = false;
    let linkLost = false;
    if (!unload) ({ mask, restarted, linkLost } = await finish(ctx, ia, { restart: restart && !secure, onState }));
    onState({ phase: 'done', ia });
    return { via: 'serial', serial: sn, ia, previousIa, written, mask, restarted, ...(linkLost && { linkLost: true }), ...(unload && { progModeOff }) };
  }
}
async function serialCoupler(ctx, { sn, ia, doa, onState, restart, expectPrevious = null }) {
  onState({ phase: 'probing', ia });
  const occupied = (await probe(ctx, ia)).occupied;
  onState({ phase: 'serialRead', serial: sn });
  let found = await ctx.bc.doaSnRead(sn, { waitMs: ctx.T.snWaitMs, systemBroadcast: false });
  if (!found.length) found = await ctx.bc.snRead(sn, { waitMs: ctx.T.snWaitMs });
  if (!found.length) throw new IaProgramError('serialNoReply', { serial: sn });
  if (found.length > 1) throw new IaProgramError('serialAmbiguous', { serial: sn, ias: found.map((x) => x.ia) });
  const previousIa = found[0].ia;
  if (expectPrevious !== null && previousIa !== expectPrevious) throw new IaProgramError('oldIaNoReply', { oldIa: expectPrevious });
  if (occupied && previousIa !== ia) throw new IaProgramError('iaOccupied', { ia });
  const issues = [];
  if ((await writeCouplerDoa(ctx, { sn, doa, onState, ia })).silent) issues.push({ code: 'doaNoReply', serial: sn });
  const written = previousIa !== ia;
  if (written) await writeSerialVerified(ctx, sn, ia, onState);
  const { mask, restarted, linkLost } = await finish(ctx, ia, { restart, onState });
  onState({ phase: 'done', ia });
  return { via: 'serial', serial: sn, ia, previousIa, written, mask, restarted, ...(linkLost && { linkLost: true }), ...(issues.length && { issues }) };
}
export const programIaBySerial = (options) => viaSerial(options, { unload: false });

export function unloadIa({ unloadedIa = FACTORY_IA, ...options }) {
  if (!Number.isInteger(unloadedIa) || unloadedIa <= 0 || unloadedIa > 0xffff) throw new IaProgramError('invalidIa', { ia: unloadedIa });
  return options.serial !== undefined && options.serial !== null ? viaSerial({ ...options, ia: unloadedIa }, { unload: true }) : viaButton({ ...options, ia: unloadedIa }, { unload: true });
}

export async function waitRfProgMode({ link, ia, rf, signal, timing, sleep, onState = () => {} }) {
  checkIa(ia, { own: link.ia });
  const ctx = context({ link, timing, signal, sleep });
  const multi = rf.multi === true && typeof rf.setMode === 'function';
  try {
    return await withRfCoupler(rf, async () => ({ ia: await waitProgDevice(ctx, { target: ia, occupied: false, onState, rf, multi, slow: multi && rf.slow === true, expect: ia }) }));
  } finally { ctx.dispose(); }
}

async function setProgModeAt(ctx, ia, on) {
  const s = ctx.session(ia);
  try {
    await s.open();
    const mask = await s.deviceDescriptor();
    const access = switchProgModeAccess(mask);
    if (!access) throw new IaProgramError('progModeUnsupported', { ia, mask });
    const cur = await readProgMode(s, access, mask);
    if (cur.on !== on) {
      await writeProgMode(s, access, on, cur);
      if ((await readProgMode(s, access, mask)).on !== on) throw new IaProgramError('progModeNotSet', { ia, on });
    }
    return { mask, access };
  } finally { await s.close().catch(() => {}); }
}

export async function overwriteIa({ link, oldIa, ia, signal, timing, sleep, onState = () => {}, restart = true, ignoreIas = null, quiet = null, beforeRestart = null }) {
  checkIa(ia, { own: link.ia });
  if (!Number.isInteger(oldIa) || oldIa < 1 || oldIa > 0xffff) throw new IaProgramError('invalidIa', { ia: oldIa });
  const ctx = context({ link, timing, signal, sleep, ignoreIas, keep: [oldIa], quiet, beforeRestart });
  let progModeOn = false;
  let at = oldIa;
  try {
    try {
      onState({ phase: 'probing', ia: oldIa });
      const old = await probe(ctx, oldIa);
      if (!old.occupied) throw new IaProgramError('oldIaNoReply', { oldIa });
      if (!switchProgModeAccess(old.mask)) throw new IaProgramError('progModeUnsupported', { ia: oldIa, mask: old.mask });
      if (oldIa === ia) {
        const { mask, restarted, linkLost } = await finish(ctx, ia, { restart, onState });
        onState({ phase: 'done', ia });
        return { via: 'overwrite', oldIa, ia, previousIa: oldIa, written: false, mask, access: switchProgModeAccess(mask), restarted, ...(linkLost && { linkLost: true }), progModeOff: true };
      }
      onState({ phase: 'probing', ia });
      if ((await probe(ctx, ia)).occupied) throw new IaProgramError('iaOccupied', { ia });
      onState({ phase: 'checkProgMode' });
      const first = await ctx.bc.iaRead({ waitMs: ctx.T.loopMs });
      const skip = first.indexOf(oldIa);
      const others = first.filter((_x, i) => i !== skip);
      if (others.length) throw new IaProgramError('multipleProgMode', { ias: others });
      onState({ phase: 'progModeOn', ia: oldIa });
      progModeOn = true;
      const { access } = await setProgModeAt(ctx, oldIa, true);
      onState({ phase: 'waitProgMode', round: 1 });
      const ias = await ctx.bc.iaRead({ waitMs: ctx.T.loopMs });
      if (ias.length > 1 || (ias.length === 1 && ias[0] !== oldIa)) throw new IaProgramError('multipleProgMode', { ias });
      if (!ias.length) throw new IaProgramError('progModeNoReply', { oldIa });
      onState({ phase: 'writing', ia });
      await ctx.iaWrite(ia);
      at = ia;
      const { mask, restarted, linkLost } = await finish(ctx, ia, { restart, onState, progModeOff: true });
      progModeOn = false;
      onState({ phase: 'done', ia });
      return { via: 'overwrite', oldIa, ia, previousIa: oldIa, written: true, mask, access, restarted, ...(linkLost && { linkLost: true }), progModeOff: true };
    } catch (e) {
      if (progModeOn && e instanceof Error) {
        const off = async (pa) => { try { await setProgModeAt({ ...ctx, session: (x) => createDeviceSession({ link, ia: x, own: link.ia, timing: ctx.T, maxApdu: 15, sleep }) }, pa, false); return true; } catch { return false; } };
        let ok = await off(at);
        if (!ok && at !== oldIa) ok = await off(oldIa);
        if (e instanceof IaProgramError) e.params = { ...e.params, progModeOff: ok };
        else e.progModeOff = ok;
      }
      throw e;
    }
  } finally { ctx.dispose(); }
}

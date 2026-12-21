import { createSendQueue } from '../../../shared/core/scan-transport.js';
import { createDeviceSession, ProgModeError, PROG_TIMING } from '../../../shared/core/prog-mode.js';
import { DeviceResetError } from '../../../shared/core/device-reset.js';
import { ERASE } from '../../../shared/core/mgmt-frames.js';
import { secureLink, SecureOpenError } from './secure-link.js';

const SECURITY_OBJECT = 17;
const IP_OBJECT = 11;
export const SECURED_FAMILIES = [3, 4, 5];
const PID = { securityMode: 51, toolKey: 56, passwordHashes: 93, secureFamilies: 94, deviceAuthCode: 92, tunnellingUsers: 97 };
const IP_MASKS = new Set([0x091a, 0x57b0]);

export async function deactivateOnDevice({ link, ia, mask = null, secure, signal = null, timing = {}, sleep, maxWay = null }) {
  const T = { ...PROG_TIMING, repeats: 3, ...timing };
  const fdsk = secure.keys().fdsk;
  const build = ({ fdskFirst = false, plain = false } = {}) => {
    const sec = secureLink(link, { ia, access: { keys: secure.keys, sequence: () => secure.sequence, persist: secure.onSecure }, timing: { secureSyncMs: timing.secureSyncMs, secureSyncGapMs: timing.secureSyncGapMs, secureNow: timing.secureNow }, maxWay });
    if (fdskFirst) sec.useFdsk();
    const prov = plain ? null : sec.link.secureFor(ia);
    const l = plain ? link : { ...sec.link, secureFor: () => prov };
    const queue = createSendQueue({ link: l, conMs: T.conMs, signal });
    const session = createDeviceSession({ link: l, ia, own: l.ia, timing: T, maxApdu: 15, signal, sleep, queue });
    return { sec, prov, queue, session, close: async () => { await session.close().catch(() => {}); queue.dispose(); sec.finish(); } };
  };
  const step = (name, r) => { if (!r || r.returnCode) throw new DeviceResetError('secureDeactivate', { step: name, returnCode: r?.returnCode ?? 'noReply' }); };
  const noSync = (e) => e instanceof SecureOpenError && e.code === 'secureNoSync';
  const cl = !IP_MASKS.has(mask);
  const openC = (cc) => (cl ? (cc.prov ? cc.prov.attachCl(cc.session) : Promise.resolve(cc.session.openConnectionless())) : cc.session.open());
  let c = build();
  try {
    let via = 'toolKey';
    try {
      await openC(c);
    } catch (e) {
      if (!noSync(e) || !fdsk || signal?.aborted) throw e;
      await c.close();
      c = build({ fdskFirst: true });
      via = 'fdsk';
      try {
        await openC(c);
      } catch (e2) {
        if (!noSync(e2) || signal?.aborted) throw e2;
        await c.close();
        c = build({ plain: true });
        if (await plainDevice(c.session, cl)) { secure.onSecure({ kind: 'factory' }); return { restarted: false, alreadyPlain: true, via: 'plain' }; }
        throw e;
      }
    }
    if (!fdsk) throw new DeviceResetError('secureDeactivate', { step: 'noFdsk', returnCode: '-' });
    if (via === 'fdsk' && !(await securityModeOn(c.session, cl))) {
      secure.onSecure({ kind: 'factory' });
      return { restarted: false, alreadyPlain: true, via: 'fdsk' };
    }
    const resetFirst = cl;
    if (resetFirst) {
      await readSecurityMode(c.session, cl);
      const r0 = await c.session.masterResetUnnumbered(ERASE.factoryResetKeepIa, 0, { wait: true });
      if (!r0) throw new DeviceResetError('masterResetNoReply', { ia, mask });
      if (r0.errorCode !== 0) throw new DeviceResetError(r0.error, { ia, mask, eraseCode: ERASE.factoryResetKeepIa, errorCode: r0.errorCode });
      await c.close();
      c = build({ fdskFirst: via === 'fdsk' });
      await openC(c);
    }
    const { session, prov, sec } = c;
    if (IP_MASKS.has(mask)) {
      try {
        for (const family of SECURED_FAMILIES) step(`family${family}`, await session.functionPropertyExt(IP_OBJECT, 1, PID.secureFamilies, [0, 0, family, 0]));
        step('authCode', await session.writePropExt(IP_OBJECT, 1, PID.deviceAuthCode, [...fdsk]));
        step('tunnellingUsers', await session.writePropExt(IP_OBJECT, 1, PID.tunnellingUsers, [0, 0], { count: 1, start: 0 }));
        step('passwordHashes', await session.writePropExt(IP_OBJECT, 1, PID.passwordHashes, [0, 0], { count: 1, start: 0 }));
        step('passwordHash', await session.writePropExt(IP_OBJECT, 1, PID.passwordHashes, new Array(16).fill(0), { count: 1, start: 1 }));
      } catch (e) {
        if (!(e instanceof ProgModeError || e instanceof DeviceResetError) || session.isClosed()) throw e;
      }
    }
    step('mode', await (cl ? session.clFunctionPropertyExt(SECURITY_OBJECT, 1, PID.securityMode, [0, 0, 0]) : session.functionPropertyExt(SECURITY_OBJECT, 1, PID.securityMode, [0, 0, 0])));
    prov.hook.pendingKey(fdsk);
    let w;
    try { w = await (cl ? session.clWritePropExt(SECURITY_OBJECT, 1, PID.toolKey, [...fdsk]) : session.writePropExt(SECURITY_OBJECT, 1, PID.toolKey, [...fdsk])); } finally { prov.hook.pendingKey(null); }
    step('toolKey', w && w.count ? w : null);
    prov.hook.setKey(fdsk);
    sec.useFdsk();
    secure.onSecure({ kind: 'factory', clearLoadedIp: IP_MASKS.has(mask) });
    if (resetFirst) return { restarted: false, via };
    const r = await session.masterReset(ERASE.factoryResetKeepIa, 0, { wait: true });
    if (!r) throw new DeviceResetError('masterResetNoReply', { ia, mask });
    if (r.errorCode !== 0) throw new DeviceResetError(r.error, { ia, mask, eraseCode: ERASE.factoryResetKeepIa, errorCode: r.errorCode });
    return { restarted: true, via, ...(session.linkLost?.() && { linkLost: true }) };
  } finally {
    await c.close();
  }
}

async function readSecurityMode(session, cl = false) {
  try {
    const r = await (cl ? session.clFunctionPropertyExt(SECURITY_OBJECT, 1, PID.securityMode, [0, 0], { state: true }) : session.functionPropertyExt(SECURITY_OBJECT, 1, PID.securityMode, [0, 0], { state: true }));
    if (r.returnCode !== 0 || !r.data?.length) return null;
    return r.data[r.data.length - 1] !== 0;
  } catch (e) {
    if (!(e instanceof ProgModeError) || session.isClosed()) throw e;
    return null;
  }
}
const securityModeOn = async (session, cl = false) => (await readSecurityMode(session, cl)) !== false;

async function plainDevice(session, cl = false) {
  try {
    if (cl) session.openConnectionless(); else await session.open();
    const mask = cl ? await session.clDeviceDescriptor() : await session.deviceDescriptor();
    if (mask === null || mask === undefined || mask === 0xffff) return false;
    return (await readSecurityMode(session, cl)) === false;
  } catch (e) {
    if (e instanceof ProgModeError && !session.isClosed()) return false;
    throw e;
  }
}

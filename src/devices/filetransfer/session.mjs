import { createDeviceSession, PROG_TIMING, ProgModeError } from '../../shared/core/prog-mode.js';
import { normalizeApdu, apduOfBytes, APDU_FALLBACK, APDU_STD, APDU_MAX } from '../../shared/core/apdu.js';
import { OBJECT_INDEX } from './protocol.mjs';

export const PID_MAX_APDU_LENGTH = 56;
export const FILE_SESSION_TIMING = Object.freeze({ ...PROG_TIMING, replyMs: 5000, appRetries: 1, appRetryMs: 200, repeats: 3 });

export function createFileTransport({ link, ia, createSession = createDeviceSession, apduProbe = null, wayOf = null, timing = {}, log = () => {}, maxApdu = null } = {}) {
  const T = { ...FILE_SESSION_TIMING, ...timing };
  let session = null;
  let usable = null;
  let detail = null;
  let opening = null;

  let way = null;
  async function discoverWay() {
    let iface = normalizeApdu(link.maxApdu);
    let via = iface !== null ? (link.maxApduVia ?? 'dib') : null;
    if (iface === null && apduProbe && link.endpoint) {
      try { const r = await apduProbe(link.endpoint); iface = normalizeApdu(r?.apdu); via = iface !== null ? 'mgmt' : null; } catch { }
    }
    let couplers = [];
    if (wayOf) {
      couplers = null;
      try {
        const path = await wayOf({ link, ia });
        if (path?.pathKnown) couplers = path.couplers.map((c) => ({ address: c.address, apdu: normalizeApdu(c.apdu), reason: c.reason, ignored: c.ignored === true }));
      } catch (e) { if (e?.name === 'AbortError') throw e; }
    }
    way = { iface, via, couplers };
  }

  async function determine(s) {
    let device = null;
    try { device = apduOfBytes(await s.readProp(PID_MAX_APDU_LENGTH)); } catch (e) { if (e?.name === 'AbortError') throw e; }
    const cap = normalizeApdu(typeof maxApdu === 'function' ? maxApdu() : maxApdu) ?? APDU_MAX;
    const { iface, via } = way;
    const used = way.couplers === null ? [APDU_FALLBACK] : way.couplers.filter((c) => !c.ignored).map((c) => c.apdu ?? APDU_STD);
    usable = Math.min(cap, iface ?? APDU_FALLBACK, device ?? APDU_FALLBACK, ...used);
    detail = { apdu: usable, interface: iface, interfaceVia: via, device, couplers: way.couplers ?? [] };
    const list = (way.couplers ?? []).map((c) => `${c.address}=${c.ignored ? 'ignored' : (c.apdu ?? APDU_STD)}`).join(', ');
    log(`file transfer: APDU ${usable} (interface ${iface ?? 'unknown'}, device ${device ?? 'unknown'}, couplers ${way.couplers === null ? 'unknown' : list || 'none'})`);
  }

  async function ensure() {
    if (session && !session.isClosed()) return session;
    opening ??= (async () => {
      if (session) { const old = session; session = null; await old.close().catch(() => {}); }
      if (usable === null) await discoverWay();
      const s = createSession({ link, ia, own: link.ia, timing: T, maxApdu: usable ?? 15, repeats: T.repeats });
      try {
        await s.open();
        if (usable === null) await determine(s);
        s.setMaxApdu(usable);
      } catch (e) { await s.close().catch(() => {}); throw e; }
      session = s;
      return s;
    })().finally(() => { opening = null; });
    return opening;
  }

  const wrap = (e) => {
    if (e instanceof ProgModeError && ['noReply', 'closed', 'blockTooLong'].includes(e.code)) return Object.assign(new Error(e.message), { code: e.code, acked: e.acked });
    return e;
  };

  return {
    async invoke(pid, data, { reply = 'required', replyMs } = {}) {
      const s = await ensure().catch((e) => { throw wrap(e); });
      try { return await s.functionPropertyRaw(OBJECT_INDEX, pid, data, { reply, replyMs }); } catch (e) { throw wrap(e); }
    },
    apdu: () => usable ?? APDU_FALLBACK,
    async readProperty(pid) {
      const s = await ensure().catch((e) => { throw wrap(e); });
      try { return await s.readProp(pid); } catch (e) { throw wrap(e); }
    },
    open: async () => { await ensure().catch((e) => { throw wrap(e); }); },
    async close() {
      const s = session;
      session = null;
      if (s) await s.close().catch(() => {});
    },
    isOpen: () => !!session && !session.isClosed(),
    info: () => detail,
  };
}

import { ProgModeError } from '../../../shared/core/prog-mode.js';
import { createSecureSession } from '../../../shared/server/knx-secure/session.js';
import { APDU_STD, etsInterfaceApdu, normalizeApdu, wayCap } from '../../../shared/core/apdu.js';
import { readDeviceApdu } from '../../../shared/core/apdu-discover.js';
import { attachSecure, attachSecureCl, secureGap } from '../../core/load-secure.js';
import { linkFrames, APCI_DD_RESPONSE, APCI_PROP_RESPONSE } from '../../../shared/core/scan-frames.js';

export class SecureOpenError extends ProgModeError {
  constructor(code, params = {}) { super(code, code); this.name = 'SecureOpenError'; this.params = params; }
}
const fail = (code, params) => { throw new SecureOpenError(code, params); };

export function secureLink(link0, { ia, access, timing = {}, maxWay = null } = {}) {
  const ss = createSecureSession({ seq: access.sequence(), now: timing.secureNow });
  const hooks = [];
  const state = { reset: false, fdsk: false };
  const keys = () => { const k = access.keys(); return state.reset || state.fdsk ? { ...k, toolKey: null, loaded: null, writing: null } : { ...k, fdsk: null }; };

  const make = (link) => {
    const own = link.ia;
    const way = () => Math.min(etsInterfaceApdu(link.maxApdu, link.routing === true) ?? APDU_STD, wayCap(typeof maxWay === 'function' ? maxWay() : maxWay));
    const secureFor = (target) => {
      if (target !== ia) return null;
      const hook = ss.bind({ src: own, key: new Uint8Array(16) });
      hooks.push(hook);
      const run = { commissioning: state.reset || state.fdsk ? 'fdsk' : 'toolKey', own, ia, ss, hook, keys, syncMs: timing.secureSyncMs, syncGapMs: timing.secureSyncGapMs, onSecure: access.persist, toJSON: () => '[secure]' };
      async function connect(session) {
        const c = { session, sec: run, wayApdu: way(), issues: [] };
        const negotiate = async (mask) => {
          const device = await readDeviceApdu(session, mask);
          const w = normalizeApdu(c.wayApdu);
          if (device !== null && w !== null) session.setMaxApdu(Math.min(device, w));
          else if (w !== null) session.setMaxApdu(w);
        };
        const r = await attachSecure(c, { fail, negotiate, order: run.commissioning });
        if (r.hit.source !== 'loaded' && r.hit.source !== 'fdsk') access.persist({ kind: 'loaded', source: r.hit.source, sequence: Math.max(ss.seq, r.hit.got.remote - 1) });
        return r.found;
      }
      async function connectCl(session) {
        const c = { session, sec: run, wayApdu: way(), issues: [] };
        const r = await attachSecureCl(c, { fail, order: run.commissioning });
        if (r.hit.source !== 'loaded' && r.hit.source !== 'fdsk') access.persist({ kind: 'loaded', source: r.hit.source, sequence: Math.max(ss.seq, r.hit.got.remote - 1) });
        return r.found;
      }
      return {
        hook,
        attach: connect,
        attachCl: connectCl,
        beforeOpen: () => secureGap(run),
        attachScan({ conn, ask, isClosed }) {
          let apdu = way();
          const call = async (build, match) => {
            const r = await ask((seq) => hook.seal(build(seq)), match);
            if (!r) throw new ProgModeError('noReply');
            return r;
          };
          return connect({
            conn, isClosed,
            resetConflict() {},
            maxApdu: () => apdu,
            setMaxApdu(v) { apdu = normalizeApdu(v) ?? APDU_STD; },
            async deviceDescriptor() {
              const r = await call((seq) => linkFrames.deviceDescriptorRead(ia, seq), (f, c) => (c.apci & 0x3c0) === APCI_DD_RESPONSE);
              return r.f.apdu.length >= 3 ? (r.f.apdu[1] << 8) | r.f.apdu[2] : null;
            },
            async readProp(pid, object = 0) {
              const r = await call((seq) => linkFrames.propertyRead(ia, seq, object, pid), (f, c) => c.apci === APCI_PROP_RESPONSE && f.apdu[1] === object && f.apdu[2] === pid);
              return (r.f.apdu[3] >> 4) > 0 ? r.f.apdu.subarray(5) : null;
            },
          });
        },
        onReset(eraseCode) { if (eraseCode === 2) state.reset = true; },
      };
    };
    return { ...link, secureFor };
  };

  return {
    link: make(link0),
    over: make,
    useFdsk() { state.fdsk = true; },
    get reset() { return state.reset; },
    finish() {
      try { access.persist({ kind: 'sequence', sequence: Math.max(ss.seq, ...hooks.map((h) => h.remote() ?? 0)) }); } catch { }
    },
  };
}

import { createDeviceSession, ProgModeError, PROG_TIMING } from './prog-mode.js';
import { couplersOnPath } from './apdu.js';
import { iaText } from './knxip.js';
import { abortError, defaultSleep } from './abort.js';
import { ALL_COUPLER_MASKS } from './line-scan-masks.js';

export const COUPLER_MASKS = new Set([...ALL_COUPLER_MASKS].filter((m) => m !== 0x1900));

export const isCouplerAddress = (ia) => Number.isInteger(ia) && ia > 0 && (ia & 0xff) === 0;

export function createCouplerGate({ now = () => Date.now(), sleep = defaultSleep, freshMs = Infinity, keepMs = freshMs } = {}) {
  const restarted = new Map();
  const valid = (e, tag) => { const age = now() - e.at; return age <= freshMs || (tag != null && e.tag === tag && age <= keepMs); };

  async function probe(link, ia, T, signal) {
    const session = createDeviceSession({ link, ia, timing: { ...T, conMs: T.probeMs, ackMs: T.probeMs, replyMs: T.probeMs }, repeats: 0 });
    try {
      await session.open();
      return (await session.deviceDescriptor()) !== null;
    } catch (e) {
      if (e instanceof ProgModeError && (e.code === 'noReply' || e.code === 'closed')) return false;
      throw e;
    } finally {
      await session.close().catch(() => {});
      if (signal?.aborted) throw abortError();
    }
  }

  return {
    mark(ia, tag = null, { segmentCoupler = false } = {}) { if (isCouplerAddress(ia) || (segmentCoupler === true && Number.isInteger(ia) && ia > 0 && ia <= 0xffff)) restarted.set(ia, { at: now(), tag }); },
    pending: (tag = null) => [...restarted].filter(([, e]) => valid(e, tag)).map(([ia]) => ia),
    async wait({ link, target, timing = {}, signal = null, tag = null, segmentCouplers = null }) {
      const T = { ...PROG_TIMING, ...timing };
      const waited = [];
      if (!restarted.size) return { waited };
      const list = couplersOnPath(link.ia, target, { skip: Number.isInteger(link.interfaceIa) ? link.interfaceIa : null, routers: Array.isArray(link.routers) ? link.routers.filter(Number.isInteger) : [], segmentCouplers }) ?? [];
      for (const ia of list) {
        const entry = restarted.get(ia);
        if (entry === undefined) continue;
        if (!valid(entry, tag)) { restarted.delete(ia); continue; }
        const since = entry.at;
        const start = now();
        let ready = false;
        const remaining = () => T.restartMs - (now() - since);
        const first = T.readyMinMs - (now() - since);
        if (first > 0) await sleep(Math.min(first, Math.max(0, remaining())), signal);
        for (;;) {
          ready = await probe(link, ia, T, signal);
          if (ready || remaining() <= T.readyEveryMs) break;
          await sleep(T.readyEveryMs, signal);
        }
        restarted.delete(ia);
        waited.push({ address: iaText(ia), ms: now() - start, ready });
      }
      return { waited };
    },
  };
}

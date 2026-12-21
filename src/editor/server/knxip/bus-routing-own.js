import { iaText } from '../../../shared/core/knxip.js';
import { ROUTING_SOURCE } from '../../../shared/core/cemi.js';
import { linkFrames } from '../../../shared/core/line-scan.js';
import { backboneOf, pickBackbone } from '../../../shared/core/routing-address.js';
import { liveSeen, ownOf } from '../../../shared/core/knxip-routing.js';
import { BusError, abortError, sleep } from './bus-util.js';

export function createRoutingOwn({ T, routingSend }) {
  async function probeAddress(c, ia, signal) {
    const card = c.card;
    const started = Date.now();
    const hit = () => (card.seen.get(ia) ?? 0) >= started;
    try {
      await routingSend(c, linkFrames.connect(ia), ROUTING_SOURCE, null, true);
      await routingSend(c, linkFrames.deviceDescriptorRead(ia, 0), ROUTING_SOURCE, null, true);
      const end = Date.now() + T.routingProbeMs;
      while (!hit() && Date.now() < end) await sleep(Math.min(10, Math.max(1, end - Date.now())), signal);
    } finally {
      await routingSend(c, linkFrames.disconnect(ia), ROUTING_SOURCE, null, true).catch(() => {});
    }
    return hit();
  }

  async function fixedAddress(c, ia, signal) {
    const card = c.card;
    if (signal?.aborted) throw abortError();
    if (!c.ready) throw new BusError('closed');
    if (ownOf(card) === ia) {
      if (liveSeen(card).includes(ia)) throw new BusError('addressInUse', iaText(ia));
      card.own.ts = Date.now();
      return ia;
    }
    const listen = c.openedAt + T.routingListenMs - Date.now();
    if (listen > 0) await sleep(listen, signal);
    if (liveSeen(card).includes(ia) || await probeAddress(c, ia, signal)) throw new BusError('addressInUse', iaText(ia));
    card.conflicts.delete(ia);
    card.own = { ia, ts: Date.now() };
    return ia;
  }

  async function own(c, { reserved: res, signal }) {
    const card = c.card;
    const fixed = card.fixed?.() ?? null;
    if (fixed !== null) return fixedAddress(c, fixed, signal);
    const t0 = Date.now();
    for (const x of backboneOf(res)) card.reserved.set(x, t0);
    const taken = () => {
      const t = Date.now();
      for (const [x, ts] of card.reserved) if (t - ts > card.ownTtlMs) card.reserved.delete(x);
      return new Set([...card.reserved.keys(), ...backboneOf(liveSeen(card, t))]);
    };
    for (let round = 0; round < 4; round++) {
      if (signal?.aborted) throw abortError();
      if (!c.ready) throw new BusError('closed');
      const cached = ownOf(card);
      if (cached !== null) {
        if (!taken().has(cached)) { card.own.ts = Date.now(); return cached; }
        card.conflicts.set(cached, { err: new BusError('addressInUse', iaText(cached)), ts: Date.now() });
        card.own = null;
      }
      if (!card.pending) {
        const pending = { waiters: 0, abort: new AbortController(), promise: null, owner: c };
        pending.promise = (async () => {
          const listen = c.openedAt + T.routingListenMs - Date.now();
          if (listen > 0) await sleep(listen, pending.abort.signal);
          let ia;
          try {
            ia = await pickBackbone({ reserved: [...taken()], seen: liveSeen(card), probe: (x) => probeAddress(c, x, pending.abort.signal), signal: pending.abort.signal });
          } catch (e) { throw e?.code === 'noFreeAddress' ? new BusError('noFreeAddress', e.message) : e; }
          card.conflicts.delete(ia);
          card.own = { ia, ts: Date.now() };
          return ia;
        })().finally(() => { if (card.pending === pending) card.pending = null; });
        pending.promise.catch(() => {});
        card.pending = pending;
      }
      const pending = card.pending;
      pending.waiters++;
      let onAbort;
      try {
        await Promise.race([pending.promise, new Promise((_, reject) => { onAbort = () => reject(abortError()); if (signal?.aborted) onAbort(); else signal?.addEventListener('abort', onAbort, { once: true }); })]);
      } catch (e) {
        if (!((e?.name === 'AbortError' && !signal?.aborted) || (e?.code === 'closed' && c.ready))) throw e;
      } finally {
        signal?.removeEventListener('abort', onAbort);
        if (--pending.waiters === 0 && card.pending === pending) { card.pending = null; pending.abort.abort(); }
      }
    }
    throw new BusError('ownAddress');
  }

  return { own };
}

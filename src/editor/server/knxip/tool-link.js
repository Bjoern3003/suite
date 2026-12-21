import { cloudSerialOf } from '../../../shared/core/cloud-connect.js';
import { usbIdOf } from '../../../shared/core/usb-connect.js';
import { connectionAvailable, iaText, pickConnection, rankConnections } from '../../../shared/core/knxip.js';

export const monitorKeys = (id) => ({ targetKey: (st) => { const m = st.monitors?.[id]; return (usbIdOf(m?.chosen) ? m.chosen : m?.pick ? m.pick() : m?.active) ?? null; }, chosenKey: (st) => st.monitors?.[id]?.chosen ?? null, choiceKey: (st) => st.monitors?.[id]?.chosen ?? null,
  autoKeys: (st) => { const m = st.monitors?.[id]; return !m || m.chosen || typeof m.pick === 'function' || typeof m.rank !== 'function' ? null : m.rank(); } });
export const forTarget = (ia, fixed, group = null, project = null) => (fixed || group ? { ia: ia ?? null, fixed: fixed ?? null, ...(group && { group }), ...(project && { project }) } : (ia ?? null));
export const toolTargetKey = (st, { forIa = null, fixed = null } = {}) => {
  const o = forIa !== null && typeof forIa === 'object' ? forIa : { ia: forIa };
  const ia = o.ia ?? null;
  const fx = fixed ?? o.fixed ?? null;
  if (!(st?.automatic || st?.auto)) return st?.active ?? null;
  if (ia === null) return fx && connectionAvailable(st.result, fx) && !(st.avoid ?? []).includes(fx) ? fx : (st.active ?? (fx && connectionAvailable(st.result, fx) ? fx : null));
  return pickConnection(st.result, { target: ia, fixed: fx, avoid: st.avoid }) ?? st.active ?? null;
};
export const toolAutoKeys = (st, { forIa = null, fixed = null } = {}) => {
  if (!st?.automatic) return null;
  const o = forIa !== null && typeof forIa === 'object' ? forIa : { ia: forIa };
  const fx = fixed ?? o.fixed ?? null;
  const first = toolTargetKey(st, { forIa, fixed });
  if (!first || (fx && first === fx)) return null;
  return [...new Set([first, ...rankConnections(st.result, { target: o.ia ?? null, fixed: fx, avoid: st.avoid })])];
};
export const choiceTargetKey = (id, avoidOf = null) => (st, opts = {}) => {
  const m = st?.monitors?.[id];
  if (!m) return toolTargetKey(st, opts);
  if (usbIdOf(m.chosen)) return m.chosen;
  if (m.chosen && !m.auto) return m.active ?? null;
  if (typeof m.pick === 'function') return m.pick(opts.forIa !== null && typeof opts.forIa === 'object' ? opts.forIa.ia ?? null : opts.forIa ?? null);
  let avoid = [];
  try { avoid = typeof avoidOf === 'function' ? avoidOf(st.result, id) ?? [] : []; } catch { avoid = []; }
  return toolTargetKey({ result: st.result, active: m.active ?? null, automatic: true, avoid }, opts);
};

export const projectTargetKey = (st, opts = {}) => {
  const o = opts.forIa !== null && typeof opts.forIa === 'object' ? opts.forIa : {};
  const m = typeof o.project === 'string' ? st?.projects?.[o.project] : null;
  if (!m || (!m.chosen && !m.pick)) return toolTargetKey(st, opts);
  if (cloudSerialOf(m.chosen) || usbIdOf(m.chosen)) return m.chosen;
  if (m.chosen && !m.auto) return m.active ?? null;
  if (typeof m.pick === 'function') return m.pick(o.ia ?? null);
  return toolTargetKey({ result: st.result, active: m.active ?? st.active ?? null, automatic: true, avoid: st.avoid }, opts);
};

export const choiceAutoKeys = (id, avoidOf = null) => (st, opts = {}) => {
  const m = st?.monitors?.[id];
  if (!m) return toolAutoKeys(st, opts);
  if (m.chosen || typeof m.pick === 'function') return null;
  let avoid = [];
  try { avoid = typeof avoidOf === 'function' ? avoidOf(st.result, id) ?? [] : []; } catch { avoid = []; }
  return toolAutoKeys({ result: st.result, active: m.active ?? null, automatic: true, avoid }, opts);
};
export const projectAutoKeys = (st, opts = {}) => {
  const o = opts.forIa !== null && typeof opts.forIa === 'object' ? opts.forIa : {};
  const m = typeof o.project === 'string' ? st?.projects?.[o.project] : null;
  return !m || (!m.chosen && !m.pick) ? toolAutoKeys(st, opts) : null;
};

export async function openToolLink(b, { reserved = null, signal = null, project = null } = {}) {
  const routing = b.status().target?.kind === 'routing';
  let own = null;
  let link = null;
  for (let attempt = 0; ; attempt++) {
    own = typeof b.ownAddress === 'function' ? await b.ownAddress({ reserved: routing && typeof reserved === 'function' ? reserved(project) : null, signal }) : null;
    try { link = b.link(); break; } catch (e) { if (e?.code !== 'ownAddress' || attempt >= 2 || signal?.aborted) throw e; }
  }
  const ia = Number.isInteger(own) ? own : (Number.isInteger(link?.ia) ? link.ia : null);
  return { link, ia, source: { kind: b.status().target?.kind ?? null, ia: ia !== null ? iaText(ia) : null } };
}

export function guardLink(link, signal = null, { onLoss = null } = {}) {
  const ac = new AbortController();
  let failure = null;
  let expected = false;
  let lost = null;
  let tolerated = false;
  let wake = null;
  const onAbort = () => ac.abort();
  if (signal?.aborted) ac.abort(); else signal?.addEventListener('abort', onAbort, { once: true });
  let off = null;
  const listen = (l) => {
    off = typeof l?.listen === 'function' ? l.listen(() => {}, (err) => {
      if ((expected || tolerated) && !failure) { lost = err; try { onLoss?.(err); } catch { } const w = wake; wake = null; w?.(true); return; }
      failure = err; ac.abort();
    }) : null;
  };
  listen(link);
  return {
    signal: ac.signal,
    failure: () => failure,
    expected: () => expected,
    lost: () => lost,
    expectLoss() { expected = true; },
    clearExpect() { expected = false; },
    tolerateLoss(on = true) { tolerated = on === true; },
    tolerating: () => tolerated,
    awaitLoss(ms) {
      if (lost) return Promise.resolve(true);
      if (ac.signal.aborted) return Promise.resolve(false);
      return new Promise((resolve) => {
        const end = (v) => { clearTimeout(t); ac.signal.removeEventListener('abort', onStop); wake = null; resolve(v); };
        const onStop = () => end(false);
        const t = setTimeout(() => end(false), ms);
        t.unref?.();
        wake = end;
        ac.signal.addEventListener('abort', onStop, { once: true });
      });
    },
    rearm(next) { off?.(); expected = false; tolerated = false; lost = null; listen(next); },
    fail(err) { failure = err; ac.abort(); },
    stop() { signal?.removeEventListener('abort', onAbort); off?.(); },
  };
}

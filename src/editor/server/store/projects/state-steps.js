import { windowIdOf } from './edit-lock.js';
import { parseStepHeader } from './history.js';

export const STEP_LIMITS = { steps: 50, refs: 5000, text: 100_000 };
const REF_RE = /^[\w.:-]{1,300}$/;

export function stepsOf(history, values, appId) {
  if (!Array.isArray(history) || !history.length) throw new Error('keine Liste');
  if (history.length > STEP_LIMITS.steps) throw new Error(`zu viele Bedienungen (${history.length})`);
  const metas = [];
  const stages = [];
  let refs = 0;
  let cur = values ?? {};
  for (const h of [...history].reverse()) {
    const op = windowIdOf(h?.op);
    if (!op) throw new Error('Kennung der Bedienung fehlt');
    const { before } = h;
    if (!before || typeof before !== 'object' || Array.isArray(before)) throw new Error('Werte davor fehlen');
    const next = { ...cur };
    for (const [ref, v] of Object.entries(before)) {
      if (++refs > STEP_LIMITS.refs) throw new Error('zu viele Werte');
      if (!REF_RE.test(ref) || !ref.startsWith(`${appId}_`)) throw new Error('Wert gehört nicht zur Applikation des Geräts');
      if (v === null) delete next[ref];
      else if (typeof v === 'string' && v.length <= STEP_LIMITS.text) next[ref] = v;
      else throw new Error('ungültiger Wert');
    }
    metas.unshift({ op, ...parseStepHeader(h.step) });
    stages.unshift(next);
    cur = next;
  }
  return { metas, stages };
}

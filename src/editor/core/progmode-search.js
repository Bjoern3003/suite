import { distinctBy } from '../../shared/core/ia-program.js';

export const PROGMODE_SEARCH_TIMING = Object.freeze({ roundMs: 3000, hops: 6, idleMs: 30 * 60 * 1000 });

export async function searchProgModeRound(broadcast, { waitMs = PROGMODE_SEARCH_TIMING.roundMs, hops = PROGMODE_SEARCH_TIMING.hops, onAnswer = null, ignored = () => new Set() } = {}) {
  const before = ignored();
  const announced = new Set();
  const live = typeof onAnswer === 'function'
    ? (ia) => { if (announced.has(ia) || before.has(ia) || ignored().has(ia)) return; announced.add(ia); onAnswer(ia); }
    : null;
  const got = await broadcast.iaRead({ waitMs, hops, watchForeign: true, ...(live && { onAnswer: live }) });
  const after = ignored();
  const repeated = got?.requestRepeated === true || got?.foreignRead === true;
  const list = distinctBy(Object.assign([...got], { requestRepeated: repeated }), (ia) => ia).filter((ia) => !before.has(ia) && !after.has(ia));
  const counts = new Map();
  for (const ia of list) counts.set(ia, (counts.get(ia) ?? 0) + 1);
  return [...counts].map(([ia, count]) => ({ ia, count })).sort((a, b) => a.ia - b.ia);
}

export function mergeProgModeRound(previous, round, at) {
  const since = new Map((previous ?? []).map((d) => [d.ia, d.since]));
  return round.map((d) => ({ ia: d.ia, since: since.get(d.ia) ?? at, count: d.count }));
}

export const progModeDeviceCount = (list) => (list ?? []).reduce((n, d) => n + (d.count ?? 1), 0);

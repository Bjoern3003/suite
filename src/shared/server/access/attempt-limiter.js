export const MAX_DELAY_MS = 30_000;
export const MAX_ENTRIES = 1000;
const FORGET_MS = 60 * 60 * 1000;

export const delayOf = (count, maxDelayMs = MAX_DELAY_MS) => (count <= 1 ? 0 : Math.min(1000 * 2 ** (count - 2), maxDelayMs));

export function createAttemptLimiter({ now = () => Date.now(), maxEntries = MAX_ENTRIES, maxDelayMs = MAX_DELAY_MS } = {}) {
  const fails = new Map();

  function prune(t) {
    for (const [k, v] of fails) { if (t - v.seen > FORGET_MS) fails.delete(k); else break; }
    while (fails.size > maxEntries - 1) fails.delete(fails.keys().next().value);
  }

  return {
    retryMs(key) {
      const e = fails.get(key);
      return e ? Math.max(0, e.blockedUntil - now()) : 0;
    },
    fail(key) {
      const t = now();
      const count = (fails.get(key)?.count ?? 0) + 1;
      fails.delete(key);
      prune(t);
      fails.set(key, { count, blockedUntil: t + delayOf(count, maxDelayMs), seen: t });
      return count;
    },
    reset(key) { fails.delete(key); },
  };
}

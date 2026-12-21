import { memoryBudget } from '../memory-budget.js';
import { releaseDerived } from './derive.js';
import { hasBarrier } from './deferred.js';
import { late } from './ctx.js';
import { ORPHAN_MS } from './edit-lock.js';

export const HEAVY_IDLE_MS = 2000;
export const SOFT_IDLE_MS = 15_000;
export const SOFT_FRACTION = 0.5;
export const HARD_FRACTION = 0.7;
export const MIN_GAP_MS = 20_000;
export const HARD_GAP_MS = 180_000;
export const CHECK_MS = 10_000;

const MB = 1048576;

export function createMemoryValve(ctx) {
  const { xmlFiles, cache } = ctx;
  const { dirOf, releasePristine, releaseFacts } = late(ctx, 'dirOf', 'releasePristine', 'releaseFacts');
  const releasers = new Set();
  const stats = { releases: 0, last: null, lastAt: 0, hardAt: 0 };

  const registerReleaser = (fn) => { releasers.add(fn); return () => releasers.delete(fn); };

  function protectedProjects() {
    const keep = new Set();
    for (const set of [ctx.rekeying, ctx.restoring, ctx.backupRestoring, ctx.upgrading, ctx.copying, ctx.appChanging]) for (const prj of set ?? []) keep.add(prj);
    for (const prj of ctx.exporting?.keys() ?? []) keep.add(prj);
    for (const k of [ctx.upgradeRun?.prj, ctx.appChangeRun?.prj]) if (k) keep.add(k);
    for (const set of [ctx.preparing, ctx.raisePending]) for (const prj of set ?? []) keep.add(prj);
    for (const prj of ctx.prepareRunProjects?.() ?? []) keep.add(prj);
    const t = ctx.editNow?.() ?? Date.now();
    for (const [prj, h] of ctx.editLocks ?? []) if (t - h.seen < ORPHAN_MS) keep.add(prj);
    return keep;
  }

  function releaseMemory({ idleMs = 0, reason = 'druck', keep: also = [], soft = false } = {}) {
    const t = Date.now();
    const keep = protectedProjects();
    for (const prj of also) keep.add(prj);
    const docs = [...xmlFiles.keys(), ...(xmlFiles.spare ? [xmlFiles.spare.prj] : [])];
    for (const prj of docs) {
      const doc = xmlFiles.get(prj);
      let dir = null;
      try { dir = dirOf(prj); } catch { }
      if (!doc || dir === null || hasBarrier(dir) || xmlFiles.now() - doc.used < idleMs) keep.add(prj);
    }
    const keepDirs = new Set();
    for (const prj of keep) { try { keepDirs.add(dirOf(prj)); } catch { } }
    const out = { reason, docs: 0, pristine: 0, derived: 0, models: 0, facts: 0, other: 0 };
    for (const prj of docs) if (!keep.has(prj)) { xmlFiles.delete(prj); out.docs++; }
    out.pristine = releasePristine({ keep });
    out.derived = releaseDerived({ keepDirs });
    out.models = cache.release({ idleMs, keep, kept: soft });
    out.facts = releaseFacts({ keep, idleMs });
    for (const fn of releasers) { try { out.other += fn({ idleMs }) || 0; } catch { } }
    stats.releases++;
    stats.last = out;
    stats.lastAt = t;
    return out;
  }

  const relieve = (reason, prj = null) => releaseMemory({ idleMs: HEAVY_IDLE_MS, reason, keep: prj ? [prj] : [] });

  function check({ probe = defaultProbe, limitMb = memoryBudget().limitMb, now = Date.now() } = {}) {
    if (now - stats.lastAt < MIN_GAP_MS && stats.lastAt) return null;
    const { usedMb } = probe();
    let level = usedMb >= limitMb * HARD_FRACTION ? 'hard' : usedMb >= limitMb * SOFT_FRACTION ? 'soft' : null;
    if (level === 'hard' && stats.hardAt && now - stats.hardAt < HARD_GAP_MS) level = 'soft';
    if (!level) return null;
    releaseMemory({ idleMs: level === 'hard' ? 0 : SOFT_IDLE_MS, reason: `druck-${level}`, soft: level === 'soft' });
    stats.lastAt = now;
    if (level === 'hard') stats.hardAt = now;
    return level;
  }
  const defaultProbe = () => ({ usedMb: process.memoryUsage.rss() / MB });

  let timer = null;
  function start({ intervalMs = CHECK_MS, probe = defaultProbe, limitMb } = {}) {
    if (timer) return;
    const ref = new WeakRef(check);
    timer = setInterval(() => {
      const fn = ref.deref();
      if (!fn) { clearInterval(timer); timer = null; return; }
      try { fn({ probe, ...(limitMb && { limitMb }) }); } catch { }
    }, intervalMs);
    timer.unref?.();
  }
  function stop() { if (timer) { clearInterval(timer); timer = null; } }

  return { releaseMemory, relieve, registerReleaser, memoryValve: { check, start, stop, stats: () => ({ ...stats }) } };
}

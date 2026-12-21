
export function createIdleLock(ctx) {
  const activity = new Map();
  const now = () => ctx.editNow();

  function touchActivity(prj, at = now()) { if (ctx.keys.has(prj)) activity.set(prj, Math.max(activity.get(prj) ?? 0, at)); }

  function idleSweep({ minutes, busy = false } = {}) {
    for (const prj of [...activity.keys()]) if (!ctx.keys.has(prj)) activity.delete(prj);
    const locked = [];
    const failed = [];
    const t = now();
    for (const prj of [...ctx.keys.keys()]) {
      if (busy || !activity.has(prj)) { activity.set(prj, t); continue; }
      if (!(minutes > 0) || t - activity.get(prj) < minutes * 60_000) continue;
      try { ctx.lockProject(prj); locked.push({ prj, minutes }); } catch (e) {
        if (/Busy$/.test(e?.extra?.code ?? '')) continue;
        if (e?.status !== 404) { console.warn(`Projekt ${prj}: Sperren nach Inaktivität fehlgeschlagen (${e?.message ?? e}) – wird im nächsten Takt erneut versucht.`); failed.push({ prj, minutes, message: String(e?.message ?? e) }); continue; }
      }
      activity.delete(prj);
    }
    Object.defineProperty(locked, 'failed', { value: failed, enumerable: false });
    return locked;
  }
  return { touchActivity, idleSweep, activityNow: now };
}

import { isProjectBusy } from '../../../../shared/core/busy-codes.js';
import { late } from './ctx.js';
import { onDropMemory } from './derive.js';
import { runInUnit } from './unit-scope.js';
import { background } from './xml-doc.js';

const DEBOUNCE_MS = 300;
const SCAN_BATCH = 10;

export function createComFactsRenew(ctx) {
  const { renewFacts, markFacts, factsPendingOf, readProjectShared, xmlDevices } = late(ctx, 'renewFacts', 'markFacts', 'factsPendingOf', 'readProjectShared', 'xmlDevices');
  const debounceMs = Number.isFinite(ctx.factsOpts?.debounceMs) ? ctx.factsOpts.debounceMs : DEBOUNCE_MS;
  const stalled = new Map();
  const scanned = new Set();
  const pending = new Map();
  let timer = null;
  let running = null;
  const afterChange = new Map();
  let scanning = 0;
  const ref = new WeakRef(pending);
  const refStalled = new WeakRef(stalled);
  const refScanned = new WeakRef(scanned);
  onDropMemory((prj) => {
    ref.deref()?.delete(prj);
    refStalled.deref()?.delete(prj);
    const sc = refScanned.deref();
    if (sc) for (const k of [...sc]) if (k.startsWith(`${prj}|`)) sc.delete(k);
  });

  const idle = () => new Promise((r) => { setImmediate(r); });
  const stalledOf = (prj) => stalled.get(prj) ?? stalled.set(prj, new Set()).get(prj);
  const track = (prj, id, r) => { if (r === 'pending') { stalledOf(prj).add(id); ctx.renewFactsLater?.(prj, [id]); } else stalled.get(prj)?.delete(id); };
  const rebuilding = (prj) => !!(ctx.foreignWork?.(prj) || ctx.rekeying?.has(prj) || ctx.restoring?.has(prj) || ctx.upgrading?.has(prj) || ctx.appChanging?.has(prj) || ctx.copying?.has(prj) || ctx.exporting?.get?.(prj));

  async function modelLoaded(prj, pid, appId) {
    scanning++;
    const defer = () => { (afterChange.get(prj) ?? afterChange.set(prj, new Set()).get(prj)).add(`${pid}|${appId}`); };
    try {
      if (ctx.appChanging?.has(prj)) { defer(); return; }
      if (rebuilding(prj)) return;
      const devs = background(() => xmlDevices(prj)).filter((d) => d.pid === pid && d.appId === appId);
      const key = `${prj}|${pid}|${appId}`;
      if (!scanned.has(key)) {
        scanned.add(key);
        for (let i = 0; i < devs.length; i += SCAN_BATCH) {
          if (i) await idle();
          if (ctx.appChanging?.has(prj)) { scanned.delete(key); defer(); return; }
          if (rebuilding(prj)) return;
          runInUnit(ctx, prj, () => {
            for (const d of devs.slice(i, i + SCAN_BATCH)) if (factsPendingOf(prj, d.id)) stalledOf(prj).add(d.id);
          });
        }
      }
      const set = stalled.get(prj);
      const ids = set ? devs.filter((d) => set.has(d.id)).map((d) => d.id) : [];
      if (ids.length) refreshFacts(prj, ids);
    } catch { } finally { scanning--; }
  }

  function step(prj, id) {
    if (rebuilding(prj)) return;
    const had = ctx.openProjects?.has(prj);
    try {
      background(() => {
        const d = readProjectShared(prj).devices.find((x) => x.id === id);
        if (d?.appId) track(prj, id, renewFacts(prj, d));
      });
    } finally { if (!had) ctx.openProjects?.delete(prj); }
  }
  function idsOf(prj, job) {
    if (!job.all) return [...job.ids];
    return background(() => readProjectShared(prj).devices).filter((d) => d.appId).map((d) => d.id);
  }
  async function drain() {
    const later = new Map();
    while (pending.size) {
      const [prj, job] = pending.entries().next().value;
      pending.delete(prj);
      if (rebuilding(prj)) { later.set(prj, job); continue; }
      let ids = [];
      try { ids = idsOf(prj, job); } catch { continue; }
      for (let i = 0; i < ids.length; i++) {
        const defer = () => { const rest = { all: false, ids: new Set(ids.slice(i)) }; const cur = later.get(prj); if (cur) for (const x of rest.ids) cur.ids.add(x); else later.set(prj, rest); };
        if (rebuilding(prj)) { defer(); break; }
        try { step(prj, ids[i]); } catch (e) { if (isProjectBusy(e)) { defer(); break; } if (e?.status === 423 || e?.status === 404) break; }
        await idle();
      }
    }
    for (const [prj, job] of later) { const cur = pending.get(prj); if (cur) { cur.all ||= job.all; for (const i of job.ids) cur.ids.add(i); } else pending.set(prj, job); }
  }
  function run() {
    timer = null;
    if (running) { arm(); return; }
    running = drain().catch(() => {}).finally(() => { running = null; if (pending.size) arm(); });
  }
  function arm() {
    if (timer) clearTimeout(timer);
    timer = setTimeout(run, debounceMs);
    timer.unref?.();
  }

  function refreshFacts(prj, ids = null, { markOnly = false } = {}) {
    if (typeof prj !== 'string') return;
    try {
      const had = ctx.openProjects?.has(prj);
      try {
        for (const id of ids ?? background(() => readProjectShared(prj).devices).filter((d) => d.appId).map((d) => d.id)) markFacts(prj, id);
      } finally { if (!had) ctx.openProjects?.delete(prj); }
    } catch { }
    if (markOnly) return;
    const job = pending.get(prj) ?? { all: false, ids: new Set() };
    if (ids === null) job.all = true;
    else for (const id of ids) job.ids.add(id);
    pending.set(prj, job);
    arm();
  }
  async function settleFacts() {
    for (;;) {
      while (scanning) await idle();
      if (timer) { clearTimeout(timer); timer = null; run(); }
      if (!running) { if (!pending.size) return; run(); }
      await running;
      if (pending.size && [...pending.keys()].every(rebuilding)) await new Promise((r) => { setTimeout(r, 10); });
    }
  }
  const factsPending = () => [...pending.values()].reduce((n, j) => n + (j.all ? 1 : j.ids.size), 0) + (running ? 1 : 0);
  const factsFresh = (prj, id) => { stalled.get(prj)?.delete(id); };

  function afterAppChange(prj) {
    const set = afterChange.get(prj);
    if (!set) return;
    afterChange.delete(prj);
    for (const k of set) { const [pid, appId] = k.split('|'); modelLoaded(prj, pid, appId); }
  }

  return { refreshFacts, settleFacts, factsPending, factsFresh, factsModelLoaded: modelLoaded, factsAfterAppChange: afterAppChange };
}

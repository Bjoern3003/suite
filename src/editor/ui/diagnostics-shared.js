import { viewStorage } from '../../shared/platform/view-storage.js';
import { createDiagTabs, TABS_KEY, areaOf, isMonitorArea } from './diagnostics-tabs.js';
import { createMonitorCore } from './diagnostics-core.js';

function createShared(ctx, store) {
  const storage = store ?? viewStorage();
  const tabs = createDiagTabs({ storage });
  const core = createMonitorCore({ api: () => ctx.config.api.diagnostics });
  const life = new AbortController();
  const offTabs = tabs.onChange((info) => { for (const id of info.removed ?? []) if (!tabs.get(id)) core.forget(id); });
  const offStore = storage.onChange?.((keys) => { if (keys.includes(TABS_KEY)) tabs.reload(); }) ?? null;
  globalThis.addEventListener?.('storage', (e) => { if (e.key === TABS_KEY || e.key === null) tabs.reload(); }, { signal: life.signal });
  let restored = null;
  const readyFns = new Set();
  const closedFns = new Set();
  const startingN = new Map();
  const reported = new Map();
  const watchers = new Set();
  let serialChain = Promise.resolve();
  const reports = {
    serial(fn) { const r = serialChain.then(fn, fn); serialChain = r.then(() => {}, () => {}); return r; },
    shownAnywhere: (id) => [...watchers].some((w) => w(id)),
    begin(id) { startingN.set(id, (startingN.get(id) ?? 0) + 1); },
    end(id) { const n = (startingN.get(id) ?? 1) - 1; if (n > 0) startingN.set(id, n); else startingN.delete(id); },
    starting: (id) => startingN.has(id),
    watch(watching) { watchers.add(watching); return () => watchers.delete(watching); },
    release(id) { reported.delete(id); },
    claim(id, text, { force = false, watching = null } = {}) {
      if (!text) { reported.delete(id); return false; }
      if (!force) {
        if (reported.get(id) === text) return false;
        if (watching && !watching(id) && [...watchers].some((w) => w !== watching && w(id))) return false;
      }
      reported.set(id, text);
      return true;
    },
  };
  return {
    tabs, core, users: 0, closedFns, readyFns, reports,
    restore() {
      if (restored) return Promise.resolve([]);
      const list = tabs.list().filter((x) => isMonitorArea(x.area));
      restored = Promise.all(list.map((x) => core.ensure(x.id, areaOf(x.area).mode).then(() => null, (error) => ({ tab: x, error }))))
        .then((r) => r.filter(Boolean));
      for (const x of list) core.kick(x.id);
      return restored;
    },
    destroy() { offTabs(); offStore?.(); life.abort(); core.destroy(); },
  };
}

export function acquireDiag(ctx, { storage = null } = {}) {
  const memo = (ctx.memo ??= {});
  const s = (memo.diag ??= createShared(ctx, storage));
  s.users++;
  let done = false;
  return {
    tabs: s.tabs, core: s.core, reports: s.reports, restore: () => s.restore(),
    onProjectClosed(fn) { s.closedFns.add(fn); return () => s.closedFns.delete(fn); },
    projectClosed(id) { for (const fn of [...s.closedFns]) { try { fn(id); } catch { } } },
    onProjectReady(fn) { s.readyFns.add(fn); return () => s.readyFns.delete(fn); },
    projectReady(id) { for (const fn of [...s.readyFns]) { try { fn(id); } catch { } } },
    release() {
      if (done) return;
      done = true;
      if (--s.users > 0) return;
      s.destroy();
      if (memo.diag === s) delete memo.diag;
    },
  };
}

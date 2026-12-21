import { viewStorage } from '../platform/view-storage.js';
import { ApiError, isServerGone } from '../platform/api-client.js';
import { createReloadWatch, bootChanged, RELOAD_GUARD_KEY, RELOAD_GUARD_MS } from './reload-watch.js';

export { bootChanged, RELOAD_GUARD_KEY, RELOAD_GUARD_MS };

export function knownBoot(ctx) {
  return ctx.boot ?? ctx.storedBoot ?? null;
}

export const OFFLINE_AFTER_MS = 2000;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function createServerWatch(ctx, { retryMs = [1000, 2000, 5000], wait = sleep, now = () => Date.now() } = {}) {
  let ctl = null;
  let docCtl = null;
  let running = false;
  let attempt = 0;
  let offlineTimer = null;
  const clearOffline = () => { if (offlineTimer != null) { clearTimeout(offlineTimer); offlineTimer = null; } };
  const reloadWatch = createReloadWatch({ reload: () => ctx.reloadPage(), busy: () => Boolean(ctx.busy?.()), once: false, getBoot: () => knownBoot(ctx), setBoot: (b) => { ctx.boot = b; }, now });

  function onEvent({ type, data }) {
    if (type === 'hello') {
      attempt = 0;
      clearOffline();
      try { viewStorage().resync?.()?.catch?.(() => {}); } catch { }
      reloadWatch.hello(data);
      try { ctx.operationsResume?.run()?.catch?.(() => {}); } catch { }
      ctx.programOps?.refresh?.();
    } else if (type === 'reload') {
      reloadWatch.reload();
    } else if (type === 'view') {
      viewStorage().applyRemote?.(data);
    } else if (type === 'editLock') {
      ctx.onEditLock?.(data);
    } else if (type === 'projectClosed') {
      ctx.onProjectClosed?.(data);
    } else if (type === 'projectUpgrade') {
      ctx.onProjectUpgrade?.(data);
    } else if (type === 'projectPrepare') {
      ctx.onProjectPrepare?.(data);
    } else if (type === 'programQueue') {
      ctx.onProgramQueue?.(data);
    } else if (type === 'projectIdleLock') {
      ctx.onProjectIdleLock?.(data);
    }
  }

  async function loop(my) {
    while (running && ctl === my) {
      let failed = null;
      try { await ctx.config.api.events({ onEvent, signal: my.signal }); } catch (e) { failed = e; }
      if (!running || ctl !== my) return;
      const appAnswer = failed instanceof ApiError && !isServerGone(failed);
      if (!appAnswer && offlineTimer == null) offlineTimer = setTimeout(() => { offlineTimer = null; if (running) ctx.serverOffline?.show(); }, OFFLINE_AFTER_MS);
      await wait(retryMs[Math.min(attempt, retryMs.length - 1)]);
      attempt++;
    }
  }

  const visible = () => typeof document === 'undefined' || document.visibilityState !== 'hidden';

  function connect() {
    if (!running || ctl) return;
    ctl = new AbortController();
    loop(ctl);
  }
  function disconnect() {
    const c = ctl;
    ctl = null;
    clearOffline();
    c?.abort();
  }

  return {
    start() {
      if (running || typeof ctx.config?.api?.events !== 'function') return;
      running = true;
      if (typeof document !== 'undefined') {
        docCtl = new AbortController();
        document.addEventListener('visibilitychange', () => { if (visible()) { attempt = 0; connect(); } else disconnect(); }, { signal: docCtl.signal });
      }
      if (visible()) connect();
    },
    destroy() {
      running = false;
      reloadWatch.destroy();
      disconnect();
      docCtl?.abort();
      docCtl = null;
    },
  };
}

export const OFFLINE_CHECK_MS = 2000;
export const OFFLINE_PROBE_WAIT_MS = 6000;
export const OFFLINE_RELOAD_GRACE_MS = 5000;
export const OFFLINE_RELOAD_GUARD_KEY = 'openknx.offlineReload';
export const OFFLINE_RELOAD_GUARD_MS = 10000;

export function createServerOffline({ splash = () => globalThis.__splash, probe, reload, flush = null, intervalMs = OFFLINE_CHECK_MS, now = () => Date.now() } = {}) {
  let shown = false;
  let timer = null;
  let checking = false;
  let dead = false;
  let reloading = false;
  let flushing = false;
  let mutedUntil = 0;
  let suspecting = null;
  let waiters = [];

  const muted = () => now() < mutedUntil;
  const recentReload = () => {
    try { const at = Number(sessionStorage.getItem(OFFLINE_RELOAD_GUARD_KEY)); return at > 0 && now() - at < OFFLINE_RELOAD_GUARD_MS; } catch { return false; }
  };
  const markReload = () => { try { sessionStorage.setItem(OFFLINE_RELOAD_GUARD_KEY, String(now())); } catch { } };
  const stop = () => { if (timer != null) { clearInterval(timer); timer = null; } };

  async function probeOnce() {
    let t;
    const limit = new Promise((resolve) => { t = setTimeout(() => resolve(false), OFFLINE_PROBE_WAIT_MS); });
    try { return !!(await Promise.race([Promise.resolve().then(probe), limit])); } catch { return false; } finally { clearTimeout(t); }
  }

  async function check() {
    if (!shown || dead || checking || reloading) return;
    checking = true;
    const ok = await probeOnce();
    checking = false;
    if (dead || !ok) return;
    const w = waiters; waiters = [];
    for (const f of w) f();
    if (flushing) return;
    flushing = true;
    let saved = true;
    try { saved = flush ? (await flush()) !== false : true; } catch { saved = false; } finally { flushing = false; }
    if (dead) return;
    if (!saved) {
      stop(); shown = false;
      splash()?.offlineEnd?.();
      return;
    }
    reloading = true;
    markReload();
    reload();
    setTimeout(() => { reloading = false; }, OFFLINE_RELOAD_GRACE_MS);
  }

  function show() {
    if (dead || muted() || recentReload()) return false;
    const s = splash();
    if (!s?.offline) return false;
    if (shown && s.offlineShown?.() !== false) return true;
    shown = true;
    s.offline(() => check());
    if (timer == null) timer = setInterval(check, intervalMs);
    return true;
  }

  return {
    show,
    suspect() {
      if (dead || muted()) return Promise.resolve(false);
      if (shown) return Promise.resolve(show());
      if (suspecting) return suspecting;
      suspecting = (async () => {
        try {
          if (await probeOnce()) return false;
          return show();
        } finally { suspecting = null; }
      })();
      return suspecting;
    },
    check,
    quiet(ms) { mutedUntil = ms === Infinity ? Infinity : now() + ms; },
    active: () => shown && !dead,
    whenReachable() { return shown && !dead ? new Promise((resolve) => { waiters.push(resolve); }) : null; },
    destroy() { dead = true; stop(); },
  };
}

export const RELOAD_GUARD_KEY = 'openknx.bootReload';
export const RELOAD_GUARD_MS = 10000;

const sessionStore = () => { try { return globalThis.sessionStorage ?? null; } catch { return null; } };

export function bootChanged(was, boot) {
  return typeof boot === 'string' && was != null && was !== boot;
}

export function createReloadWatch({ busy = () => false, reload, guardKey = RELOAD_GUARD_KEY, once = true, getBoot = null, setBoot = null, pollMs = 1000, setTimer = (fn, ms) => setTimeout(fn, ms), clearTimer = (id) => clearTimeout(id), storage = sessionStore(), now = () => Date.now() } = {}) {
  let ownBoot = null;
  let rev = null;
  let wanted = false;
  let done = false;
  let timer = null;
  const known = () => (getBoot ? getBoot() : ownBoot);
  const remember = (b) => { if (setBoot) setBoot(b); else ownBoot = b; };

  const guarded = (from, to) => {
    try {
      const m = JSON.parse(storage?.getItem(guardKey) || 'null');
      return !!m && m.from === from && m.to === to && Number(m.at) > 0 && now() - Number(m.at) < RELOAD_GUARD_MS;
    } catch { return false; }
  };
  const mark = (from, to) => { try { storage?.setItem(guardKey, JSON.stringify({ from, to, at: now() })); } catch { } };

  const run = () => {
    timer = null;
    if (done || !wanted) return;
    if (busy()) { timer = setTimer(run, pollMs); return; }
    if (once) done = true;
    wanted = false;
    reload();
  };
  const want = () => {
    if (done) return;
    wanted = true;
    if (timer === null) run();
  };

  return {
    hello(data) {
      const b = typeof data?.boot === 'string' ? data.boot : null;
      const r = typeof data?.rev === 'number' ? data.rev : null;
      const missed = r != null && rev != null && r !== rev;
      if (r != null) rev = r;
      if (b == null) { if (missed) want(); return; }
      const was = known();
      if (was == null) { remember(b); if (missed) want(); return; }
      if (bootChanged(was, b)) {
        if (guarded(was, b)) return;
        mark(was, b);
        want();
      } else if (missed) want();
    },
    reload() { want(); },
    pending: () => wanted,
    destroy() { done = true; wanted = false; if (timer !== null) { clearTimer(timer); timer = null; } },
  };
}

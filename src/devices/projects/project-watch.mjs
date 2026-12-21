export const WATCH_MS = 2000;

export function createProjectWatch({ read, onChange = () => {}, intervalMs = WATCH_MS, setTimer = setTimeout, clearTimer = clearTimeout } = {}) {
  let last = null;
  let timer = null;
  let on = false;
  let gen = 0;

  async function check() {
    const mine = gen;
    let now = null;
    try { now = await read(); } catch { now = null; }
    if (mine !== gen || !(now instanceof Map)) return [];
    const prev = last;
    last = now;
    if (!prev) return [];
    const changed = [...new Set([...now.keys(), ...prev.keys()])].filter((id) => now.get(id) !== prev.get(id)).sort();
    if (changed.length) { try { onChange(changed); } catch { } }
    return changed;
  }
  const arm = () => { if (!on) return; timer = setTimer(tick, intervalMs); timer?.unref?.(); };
  const tick = async () => { timer = null; if (!on) return; const g = gen; await check(); if (g === gen) arm(); };
  return {
    start() { if (on) return; on = true; last = null; gen += 1; const g = gen; return check().then(() => { if (g === gen) arm(); }); },
    stop() { on = false; gen += 1; clearTimer(timer); timer = null; },
    check,
    running: () => on,
  };
}

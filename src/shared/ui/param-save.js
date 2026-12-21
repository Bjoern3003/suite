
const OVERLAY = 'dialog, [role="dialog"], [role="menu"], .ui-sel-pop, .ui-sel-list';

export function createParamSave(ctx) {
  const areas = new Map();
  const timers = new Set();
  let inside = null;

  const later = (fn) => { const id = setTimeout(() => { timers.delete(id); fn(); }, 0); timers.add(id); };
  async function saveNow(st) {
    if (ctx.hasPending?.(st)) await ctx.commitPending(st, true);
    ctx.saveSoon?.(st);
  }
  const leave = (a) => later(() => { for (const st of a.states) saveNow(st); });
  const drop = (a) => { if (inside?.key === a.key) inside = null; leave(a); };

  function noteParamArea(key, next) {
    const was = areas.get(key);
    const now = next?.tab === 'params' ? next : null;
    if (was && was.st !== now?.st) { areas.delete(key); drop(was); }
    if (!now) return;
    const a = { key, st: now.st, states: new Set([now.st, ...((key === 'main' && ctx.multiDevices?.()?.states) || [])]), hosts: now.hosts.filter(Boolean) };
    areas.set(key, a);
    if (inside?.key === key) inside = a;
  }

  const holds = (a, target) => a.hosts.some((h) => h.contains(target));
  const areaOf = (target) => [...areas.values()].find((a) => holds(a, target)) ?? null;
  const overlay = (target) => !!target?.closest?.(OVERLAY);
  function enter(a) {
    if (inside && inside.key !== a.key) leave(inside);
    inside = a;
  }
  function onFocus(e) {
    const a = areaOf(e.target);
    if (a) enter(a); else if (inside && !overlay(e.target)) drop(inside);
  }
  function onDown(e) {
    const a = areaOf(e.target);
    if (a) { enter(a); return; }
    if (!inside || overlay(e.target)) return;
    later(() => { if (inside && !holds(inside, document.activeElement)) drop(inside); });
  }
  const onBlur = () => { if (inside) leave(inside); };

  const ac = new AbortController();
  document.addEventListener('focusin', onFocus, { capture: true, signal: ac.signal });
  document.addEventListener('mousedown', onDown, { capture: true, signal: ac.signal });
  window.addEventListener('blur', onBlur, { signal: ac.signal });

  return {
    noteParamArea,
    destroyParamSave: () => { ac.abort(); for (const id of timers) clearTimeout(id); timers.clear(); areas.clear(); inside = null; },
  };
}

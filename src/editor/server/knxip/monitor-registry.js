import { validId } from '../../../shared/server/knxip/connections.js';

export const MONITOR_MODES = ['group', 'busmon'];
export const MONITOR_MAX = Object.freeze({ group: 4, busmon: 2 });
export const MONITOR_IDLE_MS = 15 * 60_000;
export const LOST_KEEP_MS = 24 * 3_600_000;
const FIXED = new Set(['group', 'busmon']);
export const TOOL_CHOICE_IDS = Object.freeze(['linescan', 'device', 'progmode']);
const RESERVED = new Set(TOOL_CHOICE_IDS);

export class MonitorRegistryError extends Error {
  constructor(status, code, params = {}) {
    super(code);
    this.name = 'MonitorRegistryError';
    this.status = status;
    this.code = code;
    this.params = params;
  }
}

export const validMonitorId = validId;

export function createMonitorRegistry({ group, busmon, create = null, connections = null, max = MONITOR_MAX, idleMs = MONITOR_IDLE_MS, now = () => Date.now(),
  sweepMs = 60_000, setInterval: every = globalThis.setInterval, clearInterval: stopEvery = globalThis.clearInterval } = {}) {
  const items = new Map();
  const maxOf = (mode) => (typeof max === 'number' ? max : max?.[mode] ?? MONITOR_MAX[mode]);
  const add = (id, inst, mode) => { items.set(id, { inst, mode, used: now() }); };
  if (group) add('group', group, 'group');
  if (busmon) add('busmon', busmon, 'busmon');

  const all = () => [...items.values()].map((e) => e.inst);
  const byMode = (mode) => [...items.values()].filter((e) => e.mode === mode).map((e) => e.inst);
  const shut = (inst, reason) => {
    try { if (typeof inst.dispose === 'function') inst.dispose(reason); else inst.close(reason); } catch { }
    try { inst.clear?.(); } catch { }
  };

  function sweep() {
    const t = now();
    for (const [id, e] of [...items]) {
      if (FIXED.has(id) || e.inst.active?.() || t - e.used < idleMs) continue;
      if (e.inst.lostUnseen?.() && t - e.used < LOST_KEEP_MS) continue;
      items.delete(id);
      shut(e.inst, 'idle');
    }
    if (![...items.keys()].some((id) => !FIXED.has(id))) disarm();
  }
  let timer = null;
  const arm = () => { if (!timer && typeof every === 'function' && sweepMs > 0) { timer = every(sweep, sweepMs); timer?.unref?.(); } };
  const disarm = () => { if (timer) { stopEvery(timer); timer = null; } };

  function ensure(id, mode) {
    if (!validMonitorId(id) || RESERVED.has(id)) throw new MonitorRegistryError(400, 'invalidId');
    if (!MONITOR_MODES.includes(mode)) throw new MonitorRegistryError(400, 'invalidMode');
    sweep();
    const e = items.get(id);
    if (e) {
      if (e.mode !== mode) throw new MonitorRegistryError(409, 'modeMismatch', { id });
      e.used = now();
      return { inst: e.inst, created: false };
    }
    if (byMode(mode).length >= maxOf(mode)) throw new MonitorRegistryError(409, 'tooMany', { max: maxOf(mode) });
    if (typeof create !== 'function') throw new MonitorRegistryError(400, 'invalidId');
    const inst = create(id, mode);
    add(id, inst, mode);
    arm();
    return { inst, created: true };
  }

  return {
    get: (id) => items.get(id)?.inst ?? null,
    has: (id) => items.has(id),
    modeOf: (id) => items.get(id)?.mode ?? null,
    ensure,
    remove(id) {
      if (!validId(id) || RESERVED.has(id)) return false;
      const e = items.get(id);
      if (e && FIXED.has(id)) { try { e.inst.stop(); } catch { } try { e.inst.clear?.(); } catch { } return true; }
      if (e) { items.delete(id); shut(e.inst, 'stop'); }
      if (!FIXED.has(id)) { try { connections?.removeMonitorChoice?.(id); } catch { } }
      if (![...items.keys()].some((k) => !FIXED.has(k))) disarm();
      return !!e;
    },
    list: () => [...items].map(([id, e]) => ({ id, mode: e.mode })),
    all,
    byMode,
    holders: all,
    touch(id) { const e = items.get(id); if (e) { e.used = now(); e.inst.seen?.(); } },
    sweep,
    countsValues(inst) {
      const id = inst?.connId?.();
      if (!id) return true;
      return byMode('group').find((b) => b.recording?.() && b.connId?.() === id) === inst;
    },
    boundProjects(inst) {
      const id = inst?.connId?.();
      const same = id ? byMode('group').filter((b) => b.recording?.() && b.connId?.() === id) : [inst];
      return [...new Set(same.filter((b) => !b.cloudProject?.()).map((b) => b.boundProjectId?.()).filter(Boolean))];
    },
    closeAll(reason = 'exit') {
      disarm();
      const extra = [...items].filter(([id]) => !FIXED.has(id)).map(([, e]) => e.inst);
      for (const b of extra) { try { if (typeof b.dispose === 'function') b.dispose(reason); else b.close(reason); } catch { } }
      return Promise.all(extra.map((b) => Promise.resolve(b.settled?.()).catch(() => {})));
    },
  };
}

import { crc16Ccitt } from './crc.mjs';

export const LSM_STATE = { UNLOADED: 0, LOADED: 1, LOADING: 2, ERROR: 3, UNLOADING: 4, COMPLETING: 5 };
export const RUN_STATE = { HALTED: 0, RUNNING: 1, READY: 2, TERMINATED: 3, STARTING: 4, SHUTTING_DOWN: 5 };
const S = LSM_STATE;
const u16 = (a, i) => (a[i] << 8) | a[i + 1];
const u32 = (a, i) => ((a[i] << 24) | (a[i + 1] << 16) | (a[i + 2] << 8) | a[i + 3]) >>> 0;
function* tailBytes(tail, n) { const t = tail?.length ? tail : [0xa5]; for (let i = 0; i < n; i++) yield t[i % t.length] & 0xff; }

export function createLsmSet({ profile, sw, T, clock, mem, onChange, setId }) {
  const spec = profile.lsm;
  const lsms = new Map();
  const regionSize = (l, e) => Math.max(e.size, e.fromAlloc ? (sw.mcbRegion[l.id]?.size ?? 0) : 0);
  const crcOf = (l, e) => {
    const c = crc16Ccitt(mem.subarray(e.start, e.start + e.size), sw.crcInit);
    const rest = regionSize(l, e) - e.size;
    return rest > 0 ? crc16Ccitt(tailBytes(sw.mcbRegion[l.id].tail, rest), c) : c;
  };
  const runs = new Map();
  const newLsm = (def) => ({ id: def.id, type: def.type, name: def.name, carriesId: def.carriesId, subtypes: def.subtypes ?? spec.subtypes, state: S.UNLOADED, error: 0, segments: [], task: {}, alloc: null, reserve: null, mcb: [], loads: 0, timer: null, delayed: null, stale: false });
  for (const def of spec?.ids ?? []) lsms.set(def.id, newLsm(def));
  for (const id of profile.run.ids) if (lsms.has(id)) runs.set(id, { state: RUN_STATE.HALTED, terminated: false });

  const changed = () => { for (const l of lsms.values()) refreshRun(l); onChange(); };
  function refreshRun(l) {
    const r = runs.get(l.id);
    if (!r) return;
    if (l.state !== S.LOADED) { r.state = RUN_STATE.HALTED; r.terminated = false; } else if (r.state === RUN_STATE.HALTED && !r.terminated) r.state = RUN_STATE.RUNNING;
  }
  const setState = (l, s, error = 0) => { l.state = s; if (s === S.ERROR) l.error = error || l.error || 1; changed(); return s; };
  const clearTimer = (l) => { if (l.timer) { clock.cancel(l.timer); l.timer = null; } if (l.delayed) { clock.cancel(l.delayed.timer); l.delayed = null; } };
  const eventDelayOf = (l) => {
    const v = sw.eventStaleMs;
    const ms = v && typeof v === 'object' ? v[l.id] : l.id === (spec.appLsm ?? 3) ? v : 0;
    return Number.isFinite(ms) && ms > 0 ? ms : 0;
  };
  function flushDelayed(l) {
    if (!l.delayed) return;
    clock.cancel(l.delayed.timer);
    const run = l.delayed.run;
    l.delayed = null;
    run();
  }

  function freeAlloc(l) { l.alloc = null; }
  const staleMsOf = (l) => {
    const v = sw.unloadStaleMs;
    const ms = v && typeof v === 'object' ? v[l.id] : l.id === (spec.appLsm ?? 3) ? v : 0;
    return Number.isFinite(ms) && ms > 0 ? ms : 0;
  };
  function finalizeUnload(l) {
    clearTimer(l);
    l.stale = false;
    l.segments = []; l.task = {}; l.mcb = []; l.error = 0;
    freeAlloc(l);
    if (spec.clearIdOnUnload && l.carriesId) setId(l.id, [0, 0, 0, 0, 0]);
    return setState(l, S.UNLOADED);
  }
  function unload(l) {
    if (l.stale) return l.state;
    clearTimer(l);
    const stale = staleMsOf(l);
    if (stale > 0 && l.state !== S.UNLOADED) {
      l.stale = true;
      l.timer = clock.later(() => finalizeUnload(l), stale);
      return l.state;
    }
    if (sw.transientStates && T.unloadMs > 0 && l.state !== S.UNLOADED) {
      setState(l, S.UNLOADING);
      l.timer = clock.later(() => finalizeUnload(l), T.unloadMs);
      return l.state;
    }
    return finalizeUnload(l);
  }
  function startLoading(l) {
    clearTimer(l);
    l.stale = false;
    l.segments = []; l.task = {}; l.mcb = []; l.error = 0;
    freeAlloc(l);
    return setState(l, S.LOADING);
  }
  function finalizeLoad(l) {
    clearTimer(l);
    for (const e of l.mcb) e.crc = crcOf(l, e);
    l.loads++;
    return setState(l, S.LOADED);
  }
  function complete(l) {
    if (sw.transientStates && T.loadCompleteMs > 0) {
      setState(l, S.COMPLETING);
      l.timer = clock.later(() => finalizeLoad(l), T.loadCompleteMs);
      return l.state;
    }
    return finalizeLoad(l);
  }

  const occupied = (except) => [...lsms.values()].filter((o) => o !== except).flatMap((o) => [o.alloc, o.reserve]).filter(Boolean).sort((a, b) => a.base - b.base);
  function allocate(l, size, mode, fill) {
    const heap = sw.heapBase ? { ...spec.heap, base: sw.heapBase } : spec.heap;
    const others = occupied(l);
    const align = (a) => Math.ceil(a / heap.align) * heap.align;
    const fixed = sw.allocBase[l.id] ?? null;
    const fits = (base) => (fixed !== null ? base + size <= mem.length : base + size <= heap.limit) && !others.some((o) => base < o.base + o.size && o.base < base + size);
    let base = null;
    if (l.alloc) { if (fits(l.alloc.base)) base = l.alloc.base; } else if (l.reserve && fits(l.reserve.base)) base = l.reserve.base;
    if (base === null && !l.alloc) {
      let cand = fixed ?? align(heap.base);
      if (fixed === null) for (const o of others) { if (cand + size <= o.base) break; cand = Math.max(cand, align(o.base + o.size)); }
      if (fits(cand)) base = cand;
    }
    if (base === null) { l.alloc = null; return setState(l, S.ERROR, 0x20); }
    l.alloc = { base, size, mode, fill };
    l.reserve = { base, size };
    if (mode & 1) mem.fill(fill, base, base + size);
    l.mcb = l.mcb.filter((e) => !e.fromAlloc);
    l.mcb.push({ start: base, size, crcCtl: sw.mcbCtlValid, access: sw.mcbAccess[l.id] ?? 0x32, crc: 0, fromAlloc: true });
    return setState(l, S.LOADING);
  }

  function segment(l, rec) {
    const sub = rec[1];
    if (!l.subtypes.includes(sub)) return setState(l, S.ERROR, 0x21);
    switch (sub) {
      case 0x00: case 0x01: {
        const memType = rec[7] & 7;
        if (![1, 2, 3].includes(memType)) return setState(l, S.ERROR, 0x22);
        const seg = { kind: sub === 0 ? 'abs' : 'stack', start: u16(rec, 2), length: u16(rec, 4), access: rec[6], memType, attr: rec[8] };
        l.segments.push(seg);
        if (sub === 0 && spec.mcb && seg.attr & 0x80) l.mcb.push({ start: seg.start, size: seg.length, crcCtl: sw.mcbCtlValid, access: seg.access, crc: 0 });
        break;
      }
      case 0x02: {
        l.task.segment = { start: u16(rec, 2), peiType: rec[4], id: [...rec.subarray(5, 10)] };
        if (l.carriesId) setId(l.id, l.task.segment.id);
        break;
      }
      case 0x03: l.task.ptr = { init: u16(rec, 2), save: u16(rec, 4), peiHandler: u16(rec, 6) }; break;
      case 0x04: l.task.ctrl1 = { io: u16(rec, 2), count: rec[4] }; break;
      case 0x05: l.task.ctrl2 = { callback: u16(rec, 2), commObj: u16(rec, 4), seg1: u16(rec, 6), seg2: u16(rec, 8) }; break;
      case 0x0b: return allocate(l, u32(rec, 2), rec[6], rec[7]);
      default: return setState(l, S.ERROR, 0x21);
    }
    changed();
    return l.state;
  }

  const unknown = (l) => (sw.unknownEvent === 'error' ? setState(l, S.ERROR, 0x23) : l.state);

  function event(id, bytes) {
    const l = lsms.get(id);
    const rec = Uint8Array.from({ length: 10 }, (_, i) => bytes[i] ?? 0);
    const ev = rec[0];
    if (ev > 4) return unknown(l);
    if (ev === 0) return l.state;
    flushDelayed(l);
    if (ev === 4) return l.state === S.UNLOADED ? l.state : unload(l);
    const delay = ev <= 2 ? eventDelayOf(l) : 0;
    if (delay > 0) {
      const run = () => { l.delayed = null; applyEvent(l, ev, rec); };
      l.delayed = { timer: clock.later(run, delay), run };
      return l.state;
    }
    return applyEvent(l, ev, rec);
  }

  function applyEvent(l, ev, rec) {
    switch (l.state) {
      case S.UNLOADED:
        if (ev === 1) return startLoading(l);
        if (ev === 2) return sw.completedInUnloaded === 'error' ? setState(l, S.ERROR, 0x24) : l.state;
        return sw.segInUnloaded === 'error' ? setState(l, S.ERROR, 0x25) : l.state;
      case S.LOADED:
        if (ev === 1) return startLoading(l);
        if (ev === 2) return sw.completedInLoaded === 'error' ? setState(l, S.ERROR, 0x24) : l.state;
        return setState(l, S.ERROR, 0x25);
      case S.LOADING:
        if (ev === 1) return startLoading(l);
        if (ev === 2) return complete(l);
        return segment(l, rec);
      default:
        return setState(l, S.ERROR, l.error || 0x26);
    }
  }

  function restart() {
    for (const l of lsms.values()) {
      const pending = l.delayed;
      clearTimer(l);
      if (pending) pending.run();
      if (l.state === S.UNLOADING || l.state === S.COMPLETING || l.stale) finalizeUnload(l);
      else if (l.state === S.LOADING && sw.restartInLoading === 'error') l.state = S.ERROR;
    }
    for (const [id, r] of runs) { r.state = lsms.get(id).state === S.LOADED ? RUN_STATE.RUNNING : RUN_STATE.HALTED; r.terminated = false; }
    onChange();
  }

  function reset() {
    for (const def of spec?.ids ?? []) { clearTimer(lsms.get(def.id)); lsms.set(def.id, newLsm(def)); }
    for (const r of runs.values()) { r.state = RUN_STATE.HALTED; r.terminated = false; }
    onChange();
  }

  const clone = (v) => (v === null || v === undefined ? v : JSON.parse(JSON.stringify(v)));
  const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

  return {
    ids: [...lsms.keys()],
    exportState: () => Object.fromEntries([...lsms].map(([id, l]) => [id, clone({ state: l.state, error: l.error, loads: l.loads, segments: l.segments, task: l.task, alloc: l.alloc, reserve: l.reserve, mcb: l.mcb })])),
    restoreState(data, { dryRun = false } = {}) {
      if (!isObj(data)) throw new TypeError('LSM-Zustand: Objekt erwartet');
      const dropped = new Set((spec?.removed ?? []).map(String));
      if (dropped.size) data = Object.fromEntries(Object.entries(data).filter(([k]) => !dropped.has(k)));
      const have = [...lsms.keys()].map(String).sort();
      const got = Object.keys(data).sort();
      const later = new Set((spec?.addedLater ?? []).map(String));
      if (got.some((k) => !have.includes(k)) || have.some((k) => !got.includes(k) && !later.has(k))) throw new RangeError(`LSM-Zustand: Nummern ${got.join(',')} statt ${have.join(',')}`);
      for (const [id, d] of Object.entries(data)) {
        if (!isObj(d) || !Number.isInteger(d.state) || d.state < 0 || d.state > 5 || !Number.isInteger(d.error) || !Number.isInteger(d.loads) || !Array.isArray(d.segments) || !isObj(d.task) || !Array.isArray(d.mcb)
          || !(d.alloc === null || isObj(d.alloc)) || !(d.reserve === null || isObj(d.reserve))) throw new TypeError(`LSM-Zustand ${id}: ungültige Werte`);
      }
      if (dryRun) return;
      for (const [id, d] of Object.entries(data)) {
        const l = lsms.get(Number(id));
        clearTimer(l);
        l.stale = false;
        Object.assign(l, clone({ state: d.state, error: d.error, loads: d.loads, segments: d.segments, task: d.task, alloc: d.alloc, reserve: d.reserve, mcb: d.mcb }));
      }
      for (const r of runs.values()) { r.state = RUN_STATE.HALTED; r.terminated = false; }
      changed();
    },
    has: (id) => lsms.has(id),
    get: (id) => lsms.get(id),
    refreshCrc(id) { const l = lsms.get(id); if (l) for (const e of l.mcb) e.crc = crcOf(l, e); },
    state: (id) => lsms.get(id)?.state ?? null,
    states: () => Object.fromEntries([...lsms].map(([id, l]) => [id, l.state])),
    event, restart, reset,
    stop() { for (const l of lsms.values()) clearTimer(l); },
    unloadAll() { for (const l of lsms.values()) finalizeUnload(l); },
    ptr(id) {
      const l = lsms.get(id);
      if (!l || ![S.LOADING, S.LOADED, S.COMPLETING].includes(l.state)) return 0;
      if (spec.heap) return l.alloc?.base ?? 0;
      return l.segments.find((s) => s.kind === 'abs')?.start ?? 0;
    },
    mcb(id) {
      const l = lsms.get(id);
      if (!l) return [];
      const entries = l.mcb.map((e) => ({ size: regionSize(l, e), ctl: e.crcCtl, access: e.access, crc: e.crc }));
      if (l.state !== S.UNLOADED && l.state !== S.UNLOADING) {
        for (const x of sw.mcbExtra[id] ?? []) {
          const data = Uint8Array.from({ length: x.size }, (_, i) => x.data?.[i] ?? 0);
          const entry = { size: x.size, ctl: x.crcCtl ?? sw.mcbCtlValid, access: x.access ?? 0x32, crc: crc16Ccitt(data, sw.crcInit) };
          entries.splice(Math.min(x.at ?? entries.length, entries.length), 0, entry);
        }
      }
      if (!entries.length && l.type === 4) entries.push({ size: 0, ctl: 0, access: 0, crc: 0 });
      return entries.map((e) => {
        const crc = e.size === 0 ? 0 : l.state === S.LOADED ? e.crc : sw.mcbCrcInvalid;
        return Uint8Array.from([e.size >>> 24, (e.size >> 16) & 0xff, (e.size >> 8) & 0xff, e.size & 0xff, e.ctl, e.access, crc >> 8, crc & 0xff]);
      });
    },
    regions: () => [...lsms.values()].filter((l) => l.alloc && [S.LOADING, S.LOADED, S.COMPLETING].includes(l.state)).map((l) => ({ name: `lsm${l.id}`, from: l.alloc.base, to: l.alloc.base + l.alloc.size, type: 'eeprom' })),
    runState: (id) => runs.get(id)?.state ?? null,
    hasRun: (id) => runs.has(id),
    runStates: () => Object.fromEntries([...runs].map(([id, r]) => [id, r.state])),
    runEvent(id, ev) {
      const r = runs.get(id);
      const l = lsms.get(id);
      if (ev === 1) { r.terminated = false; r.state = l.state === S.LOADED ? RUN_STATE.RUNNING : RUN_STATE.HALTED; } else if (ev === 2 && l.state === S.LOADED) { r.state = RUN_STATE.TERMINATED; r.terminated = true; }
      onChange();
      return r.state;
    },
    force(id, state) { const l = lsms.get(id); clearTimer(l); l.stale = false; l.state = state; changed(); return state; },
    keep(id) { const l = lsms.get(id); const saved = { ...l, segments: [...l.segments], mcb: l.mcb.map((e) => ({ ...e })) }; return () => { Object.assign(lsms.get(id), saved, { timer: null, delayed: null }); changed(); }; },
    forceLoaded() { for (const l of lsms.values()) { clearTimer(l); l.stale = false; l.state = S.LOADED; l.loads++; } changed(); },
  };
}

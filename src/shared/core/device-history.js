
export function canonical(x) {
  if (x === undefined) return 'undefined';
  const walk = (v) => {
    if (Array.isArray(v)) return `[${v.map((e) => (e === undefined ? 'null' : walk(e))).join(',')}]`;
    if (v && typeof v === 'object') {
      return `{${Object.keys(v).sort().filter((k) => v[k] !== undefined).map((k) => `${JSON.stringify(k)}:${walk(v[k])}`).join(',')}}`;
    }
    return JSON.stringify(v);
  };
  return walk(x);
}

const has = (o, k) => !!o && Object.prototype.hasOwnProperty.call(o, k);

export function changedKeys(before, after) {
  const out = {};
  const parts = new Set([...Object.keys(before ?? {}), ...Object.keys(after ?? {})]);
  for (const part of parts) {
    const b = before?.[part] ?? {};
    const a = after?.[part] ?? {};
    const diff = [...new Set([...Object.keys(b), ...Object.keys(a)])].filter((k) => canonical(b[k]) !== canonical(a[k]));
    if (diff.length) out[part] = diff;
  }
  return out;
}

export function matches(current, expected, keys) {
  for (const [part, list] of Object.entries(keys ?? {})) {
    for (const k of list) {
      if (canonical(current?.[part]?.[k]) !== canonical(expected?.[part]?.[k])) return false;
    }
  }
  return true;
}

const plain = (x) => (x === undefined ? undefined : JSON.parse(JSON.stringify(x)));

export function createDeviceHistory({ limit = 100, mergeMs = 1000, now = Date.now, closeOpen } = {}) {
  const max = Number.isInteger(limit) && limit >= 1 ? limit : 100;
  let tokens = 0;
  const states = new Map();
  const listeners = new Set();
  let running = false;
  let going = false;

  const emit = (key, type, step) => { for (const fn of [...listeners]) { try { fn(step ? { key, type, step } : { key, type }); } catch { } } };
  const state = (key) => { let s = states.get(key); if (!s) { s = { done: [], undone: [], open: null, lastLock: null, applying: null }; states.set(key, s); } return s; };
  const tidy = (key) => { const s = states.get(key); if (s && !s.done.length && !s.undone.length && !s.open && !s.applying) states.delete(key); };
  const unlock = (s) => { if (s.lastLock) s.lastLock.locked = false; s.lastLock = null; };

  function add(key, step) {
    const before = plain(step.before) ?? {};
    const after = plain(step.after) ?? {};
    const keys = changedKeys(before, after);
    const s = states.get(key);
    const wasLocked = !!s?.done[s.done.length - 1]?.locked;
    if (!Object.keys(keys).length) return { type: 'none' };
    if (s) unlock(s);
    const st = state(key);
    st.undone.length = 0;
    const t = now();
    const top = st.done[st.done.length - 1];
    if (top && top !== st.applying && step.mergeKey && top.mergeKey === step.mergeKey && !wasLocked && ((step.keep && st.gone !== step.mergeKey) || t - top.at < mergeMs)) {
      const b = {}; const a = {};
      for (const part of new Set([...Object.keys(top.before), ...Object.keys(before)])) b[part] = has(top.before, part) ? top.before[part] : before[part];
      for (const part of new Set([...Object.keys(top.after), ...Object.keys(after)])) a[part] = has(after, part) ? after[part] : top.after[part];
      top.before = b;
      top.after = a;
      top.keys = changedKeys(b, a);
      top.at = t;
      top.time = t;
      if (!Object.keys(top.keys).length) { st.done.pop(); st.gone = step.mergeKey; }
      tidy(key);
      emit(key, 'merge', top);
      return { type: 'merge', step: st.done.includes(top) ? top : null };
    }
    const entry = { label: plain(step.label), before, after, keys, mergeKey: step.mergeKey, jump: plain(step.jump), meta: plain(step.meta), locked: false, at: t, time: t };
    st.done.push(entry);
    st.gone = null;
    if (st.done.length > max) st.done.splice(0, st.done.length - max);
    emit(key, 'record', entry);
    return { type: 'record', step: entry };
  }

  function settle(key) {
    const s = states.get(key);
    if (!s?.open) return;
    const o = s.open;
    s.open = null;
    const r = closeOpen ? add(key, { ...o, after: closeOpen(key, o) }) : { type: 'none' };
    if (r.type === 'none') emit(key, 'close');
    tidy(key);
  }

  async function move(key, dir, apply) {
    settle(key);
    const s = states.get(key);
    if (!s) return { empty: true };
    const side = (st) => (dir === 'undo' ? st.done : st.undone);
    for (;;) {
      const step = side(s)[side(s).length - 1];
      if (!step) return { empty: true };
      if (step.locked && s.lastLock === step) {
        side(s).pop();
        s.lastLock = null;
        emit(key, 'drop');
        tidy(key);
        continue;
      }
      step.locked = false;
      running = true;
      s.applying = step;
      let res;
      try { res = (await apply(step, dir)) ?? {}; } catch (error) { res = { failed: true, error }; } finally { running = false; s.applying = null; }
      const stale = states.get(key) !== s || side(s)[side(s).length - 1] !== step;
      if (stale && !(res.ok && !res.locked && !res.failed)) return { failed: true, error: 'stale' };
      if (stale) {
        const i = side(s).indexOf(step);
        if (states.get(key) === s && i >= 0) { side(s).splice(i, 1); emit(key, 'drop'); tidy(key); }
        return { ok: true, step, stale: true };
      }
      if (res.locked) { step.locked = true; s.lastLock = step; emit(key, 'lock'); return { locked: true, step }; }
      unlock(s);
      if (res.failed || !res.ok) return { failed: true, error: res.error };
      side(s).pop();
      (dir === 'undo' ? s.undone : s.done).push(step);
      const top = s.done[s.done.length - 1];
      if (top) top.at = -Infinity;
      emit(key, dir, step);
      return { ok: true, step };
    }
  }

  const api = {
    record(key, step, { keepOpen = false } = {}) { if (!keepOpen) settle(key); return add(key, step); },
    open(key, { label, before, mergeKey, jump, meta } = {}) {
      const cur = states.get(key);
      if (cur?.open && mergeKey && cur.open.mergeKey === mergeKey) return cur.open.token;
      settle(key);
      const s = state(key);
      s.open = { label: plain(label), before: plain(before) ?? {}, mergeKey, jump: plain(jump), meta: plain(meta), token: ++tokens };
      emit(key, 'open');
      return s.open.token;
    },
    close(key, after, token) {
      const s = states.get(key);
      if (!s?.open || (token !== undefined && s.open.token !== token)) return null;
      const o = s.open;
      s.open = null;
      const r = add(key, { ...o, after });
      if (r.type === 'none') emit(key, 'close');
      tidy(key);
      return r;
    },
    hasOpen: (key, token) => { const o = states.get(key)?.open; return !!o && (token === undefined || o.token === token); },
    undo(key, apply) { return running || going ? Promise.resolve({ busy: true }) : move(key, 'undo', apply); },
    redo(key, apply) { return running || going ? Promise.resolve({ busy: true }) : move(key, 'redo', apply); },
    revert(key, step, dir) {
      const s = states.get(key);
      if (!s || running || going) return false;
      const to = dir === 'undo' ? s.undone : s.done;
      const from = dir === 'undo' ? s.done : s.undone;
      if (to[to.length - 1] !== step) return false;
      to.pop();
      from.push(step);
      const top = s.done[s.done.length - 1];
      if (top) top.at = -Infinity;
      unlock(s);
      emit(key, 'revert');
      return true;
    },
    async goto(key, index, apply) {
      if (running || going) return { busy: true };
      going = true;
      try {
        settle(key);
        const s = states.get(key);
        const total = (s?.done.length ?? 0) + (s?.undone.length ?? 0);
        if (!Number.isInteger(index) || index < -1 || index >= total) return { invalid: true };
        const target = index + 1;
        let last = { ok: true };
        while ((states.get(key)?.done.length ?? 0) > target) {
          last = await move(key, 'undo', apply);
          if (!last.ok) return last;
        }
        while ((states.get(key)?.done.length ?? 0) < target) {
          last = await move(key, 'redo', apply);
          if (!last.ok) return last;
        }
        return last;
      } finally { going = false; }
    },
    list(key) {
      const s = states.get(key);
      if (!s) return { steps: [], current: 0, open: false };
      const entry = (st, done) => ({ label: st.label, locked: !!st.locked, done, time: st.time, parts: Object.keys(st.keys ?? {}), server: !!st.meta?.server, step: st });
      return {
        steps: [...s.done.map((st) => entry(st, true)), ...[...s.undone].reverse().map((st) => entry(st, false))],
        current: s.done.length,
        open: !!s.open,
      };
    },
    canUndo: (key) => { const s = states.get(key); return !!s && (s.done.length > 0 || !!s.open); },
    canRedo: (key) => (states.get(key)?.undone.length ?? 0) > 0,
    busy: () => running || going,
    clear(key) {
      settle(key);
      if (states.delete(key)) emit(key, 'clear');
    },
    clearPrefix(prefix) { for (const k of [...states.keys()]) if (k.startsWith(prefix)) api.clear(k); },
    keys: () => [...states.keys()],
    subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); },
  };
  return api;
}

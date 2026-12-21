import { ApiError } from '../platform/api-client.js';

const BEAT_MS = 20000;

const isEditLocked = (e) => e instanceof ApiError ? e.status === 409 && e.data?.code === 'editLocked' : e?.status === 409 && e?.data?.code === 'editLocked';

const isProjectClosed = (e) => e?.status === 409 && e?.data?.code === 'projectClosed';

export function createEditSession({ api, choose, onClosed = null, openDevice = null, intervalMs = BEAT_MS, doc = globalThis.document, win = globalThis, setTimer = (f, ms) => setInterval(f, ms), clearTimer = (h) => clearInterval(h) }) {
  const es = api?.projects?.editSession;
  const state = new Map();
  const opening = new Map();
  const voided = new Map();
  const dropping = new Map();
  const choosers = new Map();
  const subs = new Set();
  let timer = null;
  let ownKey = null;

  const fire = (prj, mode, reason) => { for (const f of [...subs]) { try { f(prj, mode, reason); } catch { } } };
  const holders = () => [...state].filter(([, s]) => s.mode === 'holder').map(([id]) => id);
  const syncTimer = () => {
    if (holders().length && !timer) timer = setTimer(() => { beat(); }, intervalMs);
    else if (!holders().length && timer) { clearTimer(timer); timer = null; }
  };
  const set = (prj, mode, boot) => { state.set(prj, { mode, boot: boot ?? state.get(prj)?.boot ?? null }); syncTimer(); };

  function lose(prj, reason) {
    const s = state.get(prj);
    if (!s || s.mode !== 'holder') return;
    set(prj, 'readonly');
    fire(prj, 'readonly', reason);
  }

  const voidOpen = (prj) => { voided.set(prj, (voided.get(prj) ?? 0) + 1); opening.delete(prj); choosers.delete(prj); };
  async function dropLate(prj) {
    if (opening.has(prj) || state.get(prj)?.mode === 'holder') return;
    const run = Promise.resolve(es.release(prj, { keepalive: false, close: false })).catch(() => { });
    dropping.set(prj, run);
    await run;
    if (dropping.get(prj) === run) dropping.delete(prj);
  }

  async function acquire(prj, { cancelIsReadonly = false, live = null } = {}) {
    const valid = () => !live || live();
    if (!es) return 'holder';
    await api.identity?.ready;
    if (dropping.has(prj)) await dropping.get(prj);
    let takeover = false;
    for (;;) {
      if (!valid()) return 'cancel';
      try {
        const r = await es.acquire(prj, { takeover });
        if (r?.key) ownKey = r.key;
        if (!valid()) { await dropLate(prj); return 'cancel'; }
        set(prj, 'holder', r?.boot);
        return 'holder';
      } catch (e) {
        if (!valid()) return 'cancel';
        if (!isEditLocked(e)) throw e;
        if (live) choosers.set(prj, live);
        let pick;
        try { pick = await choose({ prj, since: e.data.since, lastSeen: e.data.lastSeen, idleMs: e.data.idleMs, orphaned: !!e.data.orphaned }); } finally { if (live && choosers.get(prj) === live) choosers.delete(prj); }
        if (!valid()) return 'cancel';
        if (pick === 'takeover') { takeover = true; continue; }
        if (pick === 'readonly' || cancelIsReadonly) { set(prj, 'readonly'); return 'readonly'; }
        return 'cancel';
      }
    }
  }

  function open(prj) {
    if (state.has(prj)) return Promise.resolve(state.get(prj).mode);
    if (opening.has(prj)) return opening.get(prj);
    const seq = voided.get(prj) ?? 0;
    const run = acquire(prj, { live: () => (voided.get(prj) ?? 0) === seq }).finally(() => { if (opening.get(prj) === run) opening.delete(prj); });
    opening.set(prj, run);
    return run;
  }

  async function beatOne(prj) {
    try {
      let device = null;
      try { device = openDevice?.(prj) ?? null; } catch { }
      const r = await (device ? es.heartbeat(prj, { device }) : es.heartbeat(prj));
      if (r?.key) ownKey = r.key;
      const s = state.get(prj);
      if (!s || s.mode !== 'holder') return;
      if (r?.boot != null && s.boot != null && r.boot !== s.boot) {
        state.delete(prj);
        let got;
        try { got = await acquire(prj, { cancelIsReadonly: true }); } catch (e) {
          if (e?.status === 423) { set(prj, 'holder', null); return; }
          throw e;
        }
        if (got === 'readonly') fire(prj, 'readonly', 'bootChanged');
        return;
      }
      if (r?.boot != null && s.boot == null) s.boot = r.boot;
    } catch (e) {
      if (isProjectClosed(e)) { state.delete(prj); syncTimer(); onClosed?.(prj); return; }
      if (isEditLocked(e)) lose(prj, 'takenOver');
    }
  }

  async function takeOver(prj) {
    if (!es) return false;
    await api.identity?.ready;
    try {
      const r = await es.acquire(prj, { takeover: true });
      if (r?.key) ownKey = r.key;
      set(prj, 'holder', r?.boot);
      fire(prj, 'holder', 'takenOver');
      return true;
    } catch (e) {
      if (isEditLocked(e)) return false;
      throw e;
    }
  }
  function beat() {
    return Promise.all(holders().map(beatOne));
  }

  function release(prj, { keepalive = false, close = false } = {}) {
    const s = state.get(prj);
    state.delete(prj);
    voidOpen(prj);
    syncTimer();
    if (!es || s?.mode !== 'holder') return Promise.resolve();
    return Promise.resolve(es.release(prj, { keepalive, close })).catch(() => { });
  }

  const offIdentity = api?.identity?.onChange?.(async () => {
    ownKey = null;
    for (const prj of holders()) {
      state.delete(prj);
      let got;
      try { got = await acquire(prj, { cancelIsReadonly: true }); } catch (e) {
        if (e?.status === 423) set(prj, 'holder', null);
        continue;
      }
      if (got === 'readonly') fire(prj, 'readonly', 'chosen');
    }
  });

  const onVisible = () => { if (!doc || doc.visibilityState !== 'hidden') beat(); };
  doc?.addEventListener?.('visibilitychange', onVisible);
  doc?.addEventListener?.('resume', onVisible);
  win?.addEventListener?.('online', onVisible);

  return {
    open,
    readOnly: (prj) => state.get(prj)?.mode === 'readonly',
    isHolder: (prj) => state.get(prj)?.mode === 'holder',
    known: (prj) => state.has(prj),
    choosing: (prj) => choosers.has(prj),
    holderIds: holders,
    release,
    forget(prj) { state.delete(prj); voidOpen(prj); syncTimer(); },
    lost: (prj, reason = 'takenOver') => lose(prj, reason),
    beat,
    handleEvent({ type, data } = {}) {
      if (type !== 'editLock' || typeof data?.prj !== 'string') return Promise.resolve();
      if (typeof data.from === 'string' && ownKey && data.from !== ownKey) return Promise.resolve();
      return state.get(data.prj)?.mode === 'holder' ? beatOne(data.prj) : Promise.resolve();
    },
    takeOver,
    onChange(fn) { subs.add(fn); return () => subs.delete(fn); },
    destroy() {
      if (timer) clearTimer(timer);
      timer = null;
      try { offIdentity?.(); } catch { }
      doc?.removeEventListener?.('visibilitychange', onVisible);
      doc?.removeEventListener?.('resume', onVisible);
      win?.removeEventListener?.('online', onVisible);
    },
  };
}

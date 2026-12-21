import { N_ } from '../core/i18n.js';
import { notAdopted } from '../core/view-keys.js';

export const VIEW_PREFIX = 'openknx.';
export const VIEW_FAIL_TEXT = N_('Die Ansicht konnte nicht auf dem Server gespeichert werden.');
export const VIEW_LOAD_FAIL_TEXT = N_('Die Ansicht konnte nicht vom Server geladen werden.');
const RETRY_SEND_MS = [1000, 2000, 5000, 15000, 30000];
const RETRY_LOAD_MS = [5000, 15000, 45000, 120000];
export const KEEPALIVE_MAX_BYTES = 60000;
export const HANDOVER_PREFIX = 'openknx.viewHandover:';
export const HANDOVER_MAX_AGE_MS = 120000;
const HANDOVER_CHAIN = 10;
const sessionOf = (win) => { try { return win?.sessionStorage ?? null; } catch { return null; } };
export function handoverKeyOf(win = globalThis) {
  try {
    const base = win?.document?.baseURI ?? win?.location?.href;
    return HANDOVER_PREFIX + (base ? new URL(base).pathname.replace(/[^/]*$/, '') : '/');
  } catch { return `${HANDOVER_PREFIX}/`; }
}
const bytesOf = (text) => (typeof TextEncoder === 'function' ? new TextEncoder().encode(text).length : text.length * 3);

const browserStorage = () => { try { return globalThis.localStorage ?? null; } catch { return null; } };
const newId = () => {
  const c = globalThis.crypto;
  if (typeof c?.randomUUID === 'function') return c.randomUUID();
  return Array.from({ length: 4 }, () => Math.random().toString(36).slice(2, 10)).join('');
};
const isNetwork = (e) => e instanceof TypeError || e?.status === 0 || e?.code === 'network';
const isAuth = (e) => e?.status === 401 || e?.code === 'auth' || e?.data?.code === 'auth';

export function isRootOrigin(win = globalThis) {
  try {
    const base = win?.document?.baseURI ?? win?.location?.href;
    if (!base) return true;
    const path = new URL(base).pathname;
    return path === '/' || path === '/index.html';
  } catch { return true; }
}

export function createViewStorage({ api, entries = {}, loaded: loadedAtStart = true, debounceMs = 400, win = globalThis, setTimer = (f, ms) => setTimeout(f, ms), clearTimer = (h) => clearTimeout(h), onFail = null, startError = null,
  sourceId = newId(), reload = null, retrySendMs = RETRY_SEND_MS, reloadMs = RETRY_LOAD_MS, session = sessionOf(win), handoverKey = handoverKeyOf(win), now = () => Date.now() } = {}) {
  const map = new Map(Object.entries(entries).filter(([k, v]) => typeof v === 'string' && k.startsWith(VIEW_PREFIX)));
  const pending = { set: new Map(), remove: new Set() };
  const sending = new Set();
  const touched = new Set();
  let changedDuringLoad = null;
  let loaded = loadedAtStart;
  const changeFns = new Set();
  const emit = (keys) => { if (!keys.length) return; for (const fn of [...changeFns]) { try { fn(keys); } catch { } } };
  let timer = null;
  let retryTimer = null;
  let reloadTimer = null;
  let retryTries = 0;
  let reloadTries = 0;
  let chain = Promise.resolve();
  let reporter = onFail;
  const reported = { save: false, load: false };
  const early = new Set();
  if (startError) early.add(startError === 'load' ? 'load' : 'save');
  let alive = true;
  const TEXTS = { save: VIEW_FAIL_TEXT, load: VIEW_LOAD_FAIL_TEXT };

  const report = (kind) => {
    if (reported[kind]) return;
    if (!reporter) { early.add(kind); return; }
    reported[kind] = true;
    try { reporter(TEXTS[kind]); } catch { }
  };

  const snapshot = () => {
    const s = { set: Object.fromEntries(pending.set), remove: [...pending.remove] };
    pending.set.clear();
    pending.remove.clear();
    return s;
  };
  const empty = (s) => !Object.keys(s.set).length && !s.remove.length;
  const restore = (s) => {
    for (const [k, v] of Object.entries(s.set)) if (!pending.set.has(k) && !pending.remove.has(k)) pending.set.set(k, v);
    for (const k of s.remove) if (!pending.set.has(k) && !pending.remove.has(k)) pending.remove.add(k);
  };
  const combine = (a, b) => {
    const set = { ...a.set };
    const remove = new Set(a.remove);
    for (const [k, v] of Object.entries(b.set)) { remove.delete(k); set[k] = v; }
    for (const k of b.remove) { delete set[k]; remove.add(k); }
    return { set, remove: [...remove] };
  };
  const body = (s) => ({ ...(Object.keys(s.set).length && { set: s.set }), ...(s.remove.length && { remove: s.remove }), from: sourceId, ...(predecessors.length && { supersedes: predecessors }) });

  let predecessors = [];
  const strings = (a) => (Array.isArray(a) ? a.filter((x) => typeof x === 'string') : []);
  function takeHandover() {
    let h = null;
    try {
      const raw = session?.getItem?.(handoverKey);
      if (raw == null) return null;
      session.removeItem(handoverKey);
      h = JSON.parse(raw);
    } catch { return null; }
    const age = now() - h?.at;
    if (!h || typeof h !== 'object' || typeof h.from !== 'string' || !(age >= 0 && age <= HANDOVER_MAX_AGE_MS)) return null;
    predecessors = [h.from, ...strings(h.supersedes)].filter((id) => id !== sourceId).slice(0, HANDOVER_CHAIN);
    const set = Object.fromEntries(Object.entries(h.set && typeof h.set === 'object' ? h.set : {}).filter(([k, v]) => k.startsWith(VIEW_PREFIX) && typeof v === 'string'));
    const remove = strings(h.remove).filter((k) => k.startsWith(VIEW_PREFIX) && !Object.hasOwn(set, k));
    return { set, remove };
  }
  let handover = takeHandover();
  function applyHandover() {
    if (!handover) return;
    for (const [k, v] of Object.entries(handover.set)) { map.set(k, v); pending.remove.delete(k); pending.set.set(k, v); }
    for (const k of handover.remove) { map.delete(k); pending.set.delete(k); pending.remove.add(k); }
    handover = null;
  }
  function writeHandover(s) {
    try {
      if (!s || empty(s)) session?.removeItem?.(handoverKey);
      else session?.setItem?.(handoverKey, JSON.stringify({ from: sourceId, supersedes: predecessors, at: now(), set: s.set, remove: s.remove }));
    } catch { }
  }
  const busy = (k) => pending.set.has(k) || pending.remove.has(k) || [...sending].some((s) => Object.hasOwn(s.set, k) || s.remove.includes(k));

  function retryLater(authFailure) {
    if (retryTimer !== null || !alive) return;
    const delay = retrySendMs[Math.min(retryTries++, retrySendMs.length - 1)];
    retryTimer = 'wait';
    const arm = (ms) => { if (!alive) return; retryTimer = setTimer(() => { retryTimer = null; flush(); }, ms); };
    if (authFailure && typeof api.auth?.whenAuthed === 'function') Promise.resolve(api.auth.whenAuthed()).then(() => arm(0), () => arm(delay));
    else arm(delay);
  }

  async function send(s, keepalive) {
    try {
      const b = body(s);
      await api.view.patch(b, keepalive && bytesOf(JSON.stringify(b)) <= KEEPALIVE_MAX_BYTES ? { keepalive: true } : undefined);
      reported.save = false;
      retryTries = 0;
    } catch (e) {
      if (s.superseded) return;
      restore(s);
      if (isNetwork(e) || isAuth(e)) retryLater(isAuth(e)); else report('save');
    } finally {
      sending.delete(s);
    }
  }

  function flush({ keepalive = false } = {}) {
    if (timer !== null) { clearTimer(timer); timer = null; }
    if (!loaded) {
      pending.set.clear(); pending.remove.clear();
      if (keepalive) writeHandover(handover);
      return Promise.resolve();
    }
    const own = snapshot();
    const s = keepalive ? [...sending, own].reduce((a, b) => combine(a, b)) : own;
    if (keepalive) writeHandover(s);
    if (empty(s)) return chain;
    if (keepalive) {
      for (const old of sending) old.superseded = true;
      sending.add(s);
      return send(s, true);
    }
    sending.add(s);
    chain = chain.then(() => (s.superseded ? sending.delete(s) : send(s, false)));
    return chain;
  }

  const schedule = () => {
    if (!loaded || !alive || timer !== null) return;
    timer = setTimer(() => { timer = null; flush(); }, debounceMs);
  };

  function takeServer(serverEntries) {
    const srv = Object.entries(serverEntries ?? {}).filter(([k, v]) => typeof v === 'string' && k.startsWith(VIEW_PREFIX));
    const known = new Set(srv.map(([k]) => k));
    const skip = (k) => changedDuringLoad?.has(k) ?? false;
    if (!loaded) {
      const own = new Map([...touched].map((k) => [k, map.has(k) ? map.get(k) : null]));
      const diff = srv.filter(([k, v]) => map.get(k) !== v).map(([k]) => k);
      for (const [k, v] of srv) map.set(k, v);
      loaded = true;
      for (const [k, v] of own) if (!known.has(k) && v !== null) pending.set.set(k, v);
      touched.clear();
      applyHandover();
      reported.load = false;
      schedule();
      emit(diff);
      return true;
    }
    const keys = [];
    for (const [k, v] of srv) {
      if (busy(k) || skip(k) || map.get(k) === v) continue;
      map.set(k, v);
      keys.push(k);
    }
    for (const k of [...map.keys()]) if (k.startsWith(VIEW_PREFIX) && !known.has(k) && !busy(k) && !skip(k)) { map.delete(k); keys.push(k); }
    emit(keys);
    return keys.length > 0;
  }

  let loading = null;
  let again = false;
  function resync() {
    if (!alive || !reload) return Promise.resolve(false);
    if (loading) { again = true; return loading; }
    loading = (async () => {
      changedDuringLoad = new Set();
      try {
        const r = await reload();
        if (!alive) return false;
        if (!loaded && reloadTimer !== null) { clearTimer(reloadTimer); reloadTimer = null; }
        return takeServer(r?.entries);
      } catch { nextReload(); return false; } finally {
        changedDuringLoad = null;
        loading = null;
        if (again) { again = false; if (alive) resync(); }
      }
    })();
    return loading;
  }

  function nextReload() {
    if (loaded || !alive || !reload || reloadTimer !== null) return;
    reloadTimer = setTimer(() => { reloadTimer = null; resync(); }, reloadMs[Math.min(reloadTries++, reloadMs.length - 1)]);
  }

  const onHide = () => { flush({ keepalive: true }); };
  const onShow = (e) => { if (e?.persisted) { try { session?.removeItem?.(handoverKey); } catch { } } };
  try { win?.addEventListener?.('pagehide', onHide); win?.addEventListener?.('pageshow', onShow); } catch { }

  const store = {
    kind: 'server',
    get loaded() { return loaded; },
    sourceId,
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem(k, v) {
      const key = String(k);
      const value = String(v);
      map.set(key, value);
      changedDuringLoad?.add(key);
      if (!key.startsWith(VIEW_PREFIX)) return;
      if (!loaded) { touched.add(key); return; }
      pending.remove.delete(key);
      pending.set.set(key, value);
      schedule();
    },
    removeItem(k) {
      const key = String(k);
      const had = map.delete(key);
      changedDuringLoad?.add(key);
      if (!key.startsWith(VIEW_PREFIX)) return;
      if (!loaded) { touched.add(key); return; }
      if (!had) return;
      pending.set.delete(key);
      pending.remove.add(key);
      schedule();
    },
    key: (i) => [...map.keys()][i] ?? null,
    get length() { return map.size; },
    keys: () => [...map.keys()],
    flush,
    resync,
    applyRemote(ev) {
      if (!loaded || !ev || typeof ev !== 'object' || ev.from === sourceId) return false;
      const keys = [];
      if (changedDuringLoad) {
        for (const k of Object.keys(ev.set && typeof ev.set === 'object' ? ev.set : {})) changedDuringLoad.add(k);
        for (const k of Array.isArray(ev.remove) ? ev.remove : []) if (typeof k === 'string') changedDuringLoad.add(k);
      }
      for (const [k, v] of Object.entries(ev.set && typeof ev.set === 'object' ? ev.set : {})) {
        if (typeof v !== 'string' || !k.startsWith(VIEW_PREFIX) || busy(k) || map.get(k) === v) continue;
        map.set(k, v);
        keys.push(k);
      }
      for (const k of Array.isArray(ev.remove) ? ev.remove : []) {
        if (typeof k !== 'string' || !k.startsWith(VIEW_PREFIX) || busy(k)) continue;
        if (map.delete(k)) keys.push(k);
      }
      emit(keys);
      return keys.length > 0;
    },
    onChange(fn) { changeFns.add(fn); return () => changeFns.delete(fn); },
    setReporter(fn) {
      reporter = fn;
      if (reporter) for (const kind of [...early]) { early.delete(kind); report(kind); }
    },
    destroy() {
      alive = false;
      changeFns.clear();
      for (const h of [timer, retryTimer, reloadTimer]) if (h !== null && h !== 'wait') clearTimer(h);
      timer = retryTimer = reloadTimer = null;
      try { win?.removeEventListener?.('pagehide', onHide); win?.removeEventListener?.('pageshow', onShow); } catch { }
    },
  };
  if (loaded && handover) { applyHandover(); flush(); }
  nextReload();
  return store;
}

export function browserEntries(local = browserStorage()) {
  const out = {};
  try {
    for (let i = 0; i < (local?.length ?? 0); i++) {
      const k = local.key(i);
      if (typeof k !== 'string' || !k.startsWith(VIEW_PREFIX) || notAdopted(k)) continue;
      const v = local.getItem(k);
      if (typeof v === 'string') out[k] = v;
    }
  } catch { }
  return out;
}

export async function loadViewStorage(api, { local = browserStorage(), win = globalThis, tries = 3, wait = (ms) => new Promise((r) => setTimeout(r, ms)), ...opts } = {}) {
  async function settle(got) {
    let entries = got.entries;
    let startError = null;
    if (got.adopted !== true) {
      try {
        const r = await api.view.adopt(isRootOrigin(win) ? browserEntries(local) : {});
        if (r && typeof r.entries === 'object' && r.entries) entries = r.entries;
      } catch { startError = true; }
    }
    return { entries, startError };
  }
  let got = null;
  let lastError = null;
  for (let i = 0; i < tries && !got; i++) {
    try { const r = await api.view.get(); if (r && typeof r.entries === 'object' && r.entries) got = r; } catch (e) { lastError = e; if (i < tries - 1) await wait(300 * (i + 1)); }
  }
  const reload = async () => {
    const r = await api.view.get();
    if (!r || typeof r.entries !== 'object' || !r.entries) throw new Error('view');
    const s = await settle(r);
    if (s.startError) throw new Error('adopt');
    return { entries: s.entries };
  };
  if (!got) return createViewStorage({ ...opts, win, api, entries: {}, loaded: false, startError: isNetwork(lastError) ? null : 'load', reload });
  const { entries, startError } = await settle(got);
  if (startError) return createViewStorage({ ...opts, win, api, entries, loaded: false, startError: 'save', reload });
  return createViewStorage({ ...opts, win, api, entries, loaded: true, reload });
}

const active = { store: null };
export function useViewStorage(store) { active.store = store; }
export const viewStorage = () => active.store ?? browserStorage();

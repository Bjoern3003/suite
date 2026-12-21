export const STATE_HANDOVER_PREFIX = 'openknx.stateHandover:';
export const STATE_HANDOVER_MAX_AGE_MS = 120000;
export const HANDOVER_CHAIN = 10;
export const VIEW_KEYS = ['tab', 'page', 'expanded', 'expandedInit', 'memSeg', 'split'];
export const SPLIT_KEYS = ['tab', 'page', 'expanded', 'expandedInit', 'memSeg'];
const ID_RE = /^[A-Za-z0-9_.:-]{1,100}$/;

export function newPageId() {
  const c = globalThis.crypto;
  if (typeof c?.randomUUID === 'function') return c.randomUUID();
  return Array.from({ length: 4 }, () => Math.random().toString(36).slice(2, 10)).join('');
}

export function handoverKey(scope, st, appId = st.appId) {
  const dev = st.prj ? `prj:${st.prj}:${st.dev}` : `cat:${st.pid}:${appId}`;
  return `${STATE_HANDOVER_PREFIX}${scope ?? '/'}|${dev}`;
}

export function viewPart(saved) {
  const out = {};
  for (const k of VIEW_KEYS) if (saved && Object.hasOwn(saved, k) && saved[k] !== undefined) out[k] = saved[k];
  if (out.split !== undefined) {
    if (!out.split || typeof out.split !== 'object' || Array.isArray(out.split)) delete out.split;
    else out.split = Object.fromEntries(SPLIT_KEYS.filter((k) => Object.hasOwn(out.split, k) && out.split[k] !== undefined).map((k) => [k, out.split[k]]));
  }
  return out;
}

export function writeHandover(session, key, { from, supersedes = [], at, appId, base, valuesPending = false, view = {} }) {
  try { session?.setItem?.(key, JSON.stringify({ from, supersedes, at, appId, base, valuesPending: !!valuesPending, view: viewPart(view) })); return true; } catch { return false; }
}

export function dropHandover(session, key, onlyFrom = null) {
  try {
    if (onlyFrom !== null) {
      const raw = session?.getItem?.(key);
      if (raw == null) return;
      let from = null;
      try { from = JSON.parse(raw)?.from ?? null; } catch { }
      if (from !== null && from !== onlyFrom) return;
    }
    session?.removeItem?.(key);
  } catch { }
}

const ids = (a) => (Array.isArray(a) ? a.filter((x) => typeof x === 'string' && ID_RE.test(x)) : []);
function parse(raw, now) {
  let h;
  try { h = JSON.parse(raw); } catch { return null; }
  const age = now - h?.at;
  if (!h || typeof h !== 'object' || typeof h.from !== 'string' || !ID_RE.test(h.from) || !(age >= 0 && age <= STATE_HANDOVER_MAX_AGE_MS)) return null;
  return { from: h.from, supersedes: ids(h.supersedes), at: h.at, appId: h.appId, base: typeof h.base === 'string' && h.base ? h.base : 'none',
    valuesPending: h.valuesPending === true, view: viewPart(h.view && typeof h.view === 'object' ? h.view : {}) };
}

export function readHandover(session, key, now = Date.now()) {
  let raw;
  try { raw = session?.getItem?.(key); } catch { return null; }
  if (raw == null) return null;
  const h = parse(raw, now);
  if (!h) dropHandover(session, key);
  return h;
}

export function purgeHandovers(session, now = Date.now()) {
  try {
    const keys = [];
    for (let i = 0; i < (session?.length ?? 0); i++) { const k = session.key(i); if (k?.startsWith(STATE_HANDOVER_PREFIX)) keys.push(k); }
    for (const k of keys) if (!parse(session.getItem(k), now)) session.removeItem(k);
  } catch { }
}

export const predecessorsOf = (entry, ownId = null) => [entry.from, ...entry.supersedes].filter((id) => id !== ownId).slice(0, HANDOVER_CHAIN);

export const valuesInFlight = (entry, saved) => !!entry?.valuesPending && (saved?.changedAt || 'none') === entry.base;

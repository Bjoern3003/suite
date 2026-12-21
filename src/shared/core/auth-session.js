export const AUTH_HEADER = 'X-Authorization';
export const HANDOVER_KEY = 'openknx.authHandover';
const sessionStore = () => { try { return globalThis.sessionStorage ?? null; } catch { return null; } };

export function createAuth() {
  const state = { password: null, required: false };
  const subs = new Set();
  const waiters = new Set();
  const value = () => (state.password == null ? null : encodeURIComponent(state.password));
  return {
    get active() { return state.password != null; },
    get required() { return state.required; },
    markRequired(v) { state.required = !!v; },
    headerFor(password) { return { [AUTH_HEADER]: encodeURIComponent(String(password)) }; },
    header() { const v = value(); return v == null ? {} : { [AUTH_HEADER]: v }; },
    stash(storage = sessionStore()) {
      if (state.password == null) return false;
      try { storage?.setItem(HANDOVER_KEY, state.password); return !!storage; } catch { return false; }
    },
    restore(storage = sessionStore()) {
      let v = null;
      try { v = storage?.getItem(HANDOVER_KEY) ?? null; } catch { }
      try { storage?.removeItem(HANDOVER_KEY); } catch { }
      if (typeof v !== 'string' || v === '') return false;
      state.password = v;
      state.required = true;
      return true;
    },
    set(password) { state.password = String(password); state.required = true; for (const f of [...waiters]) f(); waiters.clear(); },
    clear() { state.password = null; },
    lost(sent = null) {
      if ((sent ?? null) !== value()) return;
      state.password = null;
      state.required = true;
      for (const f of [...subs]) { try { f(); } catch { } }
    },
    whenAuthed() { return state.password != null ? Promise.resolve() : new Promise((res) => { waiters.add(res); }); },
    onLost(fn) { subs.add(fn); return () => subs.delete(fn); },
  };
}

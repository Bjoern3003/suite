import { N_ } from '../core/i18n.js';

export const SETTINGS_KEY = 'openknx.settings';

export function applyPatch(obj, patch) {
  const next = { ...obj };
  for (const [k, v] of Object.entries(patch ?? {})) {
    if (v === null || v === undefined) delete next[k];
    else next[k] = v;
  }
  return next;
}

const asObject = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : {});

export function localSettings(win = globalThis) {
  const read = () => {
    try { return asObject(JSON.parse(win.localStorage?.getItem(SETTINGS_KEY) || '{}')); } catch { return {}; }
  };
  return {
    kind: 'local',
    failText: N_('Einstellung konnte nicht gespeichert werden (Browser-Speicher gesperrt).'),
    get: read,
    save(patch) {
      try { win.localStorage.setItem(SETTINGS_KEY, JSON.stringify(applyPatch(read(), patch))); return true; } catch { return false; }
    },
  };
}

export function serverSettings(api, initial = {}, { loaded = true } = {}) {
  const st = { cache: asObject(initial), sent: 0, applied: 0 };
  return {
    kind: 'server',
    loaded,
    failText: N_('Einstellung konnte nicht auf dem Server gespeichert werden.'),
    get: () => ({ ...st.cache }),
    saves: () => st.sent,
    replace(next) { st.cache = asObject(next); },
    async save(patch) {
      const n = ++st.sent;
      try {
        const next = asObject(await api.settings.update(patch));
        if (n > st.applied) { st.applied = n; st.cache = next; }
        return true;
      } catch { return false; }
    },
  };
}

export async function loadServerSettings(win, api, { tries = 5, wait = (ms) => new Promise((r) => setTimeout(r, ms)) } = {}) {
  let initial = null;
  for (let i = 0; i < tries && !initial; i++) {
    try { initial = asObject(await api.settings.get()); } catch { if (i < tries - 1) await wait(300 * (i + 1)); }
  }
  const source = serverSettings(api, initial ?? {}, { loaded: !!initial });
  return source;
}

const active = { source: null };
export function useSettings(source) { active.source = source; }
export const settingsSource = () => active.source ?? localSettings();
export const currentSettings = () => settingsSource().get();

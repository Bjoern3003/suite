import { currentSettings } from './settings.js';

export function developerModeOf(features, settings) {
  return features?.developerModeAlways === true || settings?.developerMode === true;
}

export function developerModeOn(ctx) {
  let settings = null;
  try { settings = currentSettings(); } catch { }
  return developerModeOf(ctx?.config?.features, settings);
}

export const developerModeSelectable = (ctx) => ctx?.config?.features?.developerModeAlways !== true;

export function fallBackFromMemory(V, on) {
  if (!V) return false;
  if (on) {
    if (V.hiddenTab && V.tab === 'params') { V.tab = V.hiddenTab; delete V.hiddenTab; return true; }
    return false;
  }
  if (V.tab !== 'memory') return false;
  V.hiddenTab = 'memory';
  V.tab = 'params';
  return true;
}

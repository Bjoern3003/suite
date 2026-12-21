import { buildChannels } from '../core/model.js';
import { isExtensionTab, extensionTabAvailable } from './device-tabs.js';

export const DEVICE_TABS = ['params', 'coms', 'channels', 'memory'];
export const isDeviceTab = (tab) => DEVICE_TABS.includes(tab) || isExtensionTab(tab);

export const panelTabOf = (x) => (x && Object.hasOwn(x, 'devTab') && isDeviceTab(x.devTab) ? x.devTab : null);
export function setPanelTab(x, tab) {
  if (!x || !isDeviceTab(tab) || panelTabOf(x) === tab) return false;
  x.devTab = tab;
  return true;
}

export function tabAvailable(st, tab) {
  if (!isDeviceTab(tab)) return false;
  if (isExtensionTab(tab)) return extensionTabAvailable(st, tab);
  if (tab !== 'channels') return true;
  const model = st?.model;
  if (!model || !Array.isArray(model.dynamic)) return true;
  try { return buildChannels(model, st.values ?? {}).length > 0; } catch { return true; }
}

const shownTab = (V) => (V?.tab === 'params' && isDeviceTab(V.hiddenTab) ? V.hiddenTab : V?.tab);

export function tabFor(x, st, V) {
  const want = panelTabOf(x);
  if (!want) return shownTab(V) ?? null;
  return tabAvailable(st, want) ? want : 'params';
}

export function applyPanelTab(x, st, V) {
  if (!V || !panelTabOf(x)) return false;
  const tab = tabFor(x, st, V);
  if (shownTab(V) === tab) return false;
  V.tab = tab;
  delete V.hiddenTab;
  return true;
}

export function adoptPanelTab(x, st, V, { force = false } = {}) {
  const shown = shownTab(V);
  if (!x || !isDeviceTab(shown)) return false;
  const cur = panelTabOf(x);
  if (shown === cur) return false;
  if (!force && shown === 'params' && cur && !tabAvailable(st, cur)) return false;
  x.devTab = shown;
  return true;
}

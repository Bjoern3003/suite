import { N_ } from '../core/i18n.js';

export const DEVICE_TAB_DEFS = [
  { key: 'channels', title: N_('Kanäle'), icon: 'view-column-outline' },
  { key: 'coms', title: N_('Kommunikationsobjekte'), icon: 'swap-horizontal-bold' },
  { key: 'params', title: N_('Parameter'), icon: 'playlist-edit' },
  { key: 'memory', title: N_('Speicher'), icon: 'memory' },
];
export const ASSOC_TAB = { key: 'assocs', title: N_('Assoziationen'), icon: 'link-variant' };

export const extensionTabKey = (id) => `ext:${id}`;
export const isExtensionTab = (tab) => typeof tab === 'string' && tab.startsWith('ext:') && tab.length > 4;
export const extensionTabDefs = (items = []) => items.map((e) => ({ key: extensionTabKey(e.id), title: e.tab.title, icon: e.tab.icon, extension: true }));

const hook = { provider: null };
export const setExtensionTabsProvider = (fn) => { hook.provider = typeof fn === 'function' ? fn : null; };
export function extensionTabAvailable(st, tab) {
  if (!hook.provider) return true;
  if (!st?.appId) return !!st?.loading || !st?.model;
  try { return hook.provider(st.appId, st, tab).some((d) => d.key === tab); } catch { return true; }
}

export function visibleTabKeys({ tunnel = null, developer = false, extensions = [] } = {}) {
  if (tunnel) return tunnel.noBus ? ['params'] : [ASSOC_TAB.key, 'params'];
  const fixed = DEVICE_TAB_DEFS.map((d) => d.key).filter((k) => k !== 'memory' || developer);
  return [...fixed, ...extensions.map((e) => e.key)];
}

import { deviceSearchSpec } from './device-search-fields.js';

export const SEARCH_TAB_KIND = { coms: 'coms', params: 'pages', memory: 'memory', assocs: 'channels' };
export const hasDeviceSearch = (tab) => Object.hasOwn(SEARCH_TAB_KIND, tab);

export function createDeviceSearchText() {
  const texts = new Map();
  const key = (area, tab) => `${area}|${tab}`;
  return {
    get: (area, tab) => texts.get(key(area, tab)) ?? '',
    set(area, tab, text) {
      if (!hasDeviceSearch(tab)) return;
      if (text) texts.set(key(area, tab), String(text)); else texts.delete(key(area, tab));
    },
    clear(area, tab) { texts.delete(key(area, tab)); },
    swap() {
      const all = [...texts];
      texts.clear();
      for (const [k, v] of all) { const [area, tab] = k.split('|'); texts.set(key(area === 'split' ? 'main' : 'split', tab), v); }
    },
  };
}

export const deviceSearchText = (ctx, area, tab) => ctx.deviceSearchText?.get(area, tab) ?? '';

export function deviceSearchSpecFor(ctx, tab, area = 'main') {
  if (!hasDeviceSearch(tab)) return null;
  const pl = ctx.projectLinks?.(area) ?? null;
  return { ...deviceSearchSpec(SEARCH_TAB_KIND[tab], { project: !!pl }), gaStyle: pl?.gaStyle };
}

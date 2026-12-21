import { DEVICE_ICON } from '../../shared/ui/device-icon.js';
import { zipParts } from '../catalog/model/zip-name.mjs';
import { t } from '../../shared/ui/i18n.js';
import { NATURAL_BASE } from '../../shared/ui/collator.js';
import { categoryValue, categoryOf, categoryLabel as labelOf, sortCategories } from '../../shared/core/openknx-categories.js';

export const GROUP_LISTED = 'group:listed';
export const GROUP_FAVORITES = 'group:favorites';
export const GROUP_IMPORTED = 'group:imported';
export const GROUP_DEVICES = 'group:devices';
export const GROUP_ICON = { [GROUP_LISTED]: 'view-grid-outline', [GROUP_FAVORITES]: 'star', [GROUP_IMPORTED]: 'tray-arrow-down', [GROUP_DEVICES]: DEVICE_ICON };
export const DEV_ICON = DEVICE_ICON;
export const deviceIcon = (dev) => (dev.status === 'deprecated' ? 'archive-outline' : DEV_ICON);
export const devKey = (id) => `dev:${id}`;
export const isDevKey = (key) => key.startsWith('dev:') || key === GROUP_DEVICES || isDevCatKey(key);
export const APP_ICON = 'package-variant-closed';
export const appIcon = (app) => (app.archived ? 'archive-outline' : APP_ICON);
export const repoKey = (key) => `repo:${key}`;
export const favKey = (key) => `fav:${key}`;

export { categoryValue };
export const catKey = (value) => `group:cat:${value}`;
export const devCatKey = (value) => `group:devcat:${value}`;
export const isCatKey = (key) => key.startsWith('group:cat:');
export const isDevCatKey = (key) => key.startsWith('group:devcat:');
export const DEV_ALL = '*';
export const isDevAllKey = (key) => key === devCatKey(DEV_ALL);
export const catValueOf = (key) => (isCatKey(key) ? key.slice('group:cat:'.length) : isDevCatKey(key) ? key.slice('group:devcat:'.length) : null);
export const groupIcon = (key) => GROUP_ICON[key] ?? (isCatKey(key) ? GROUP_ICON[GROUP_LISTED] : isDevCatKey(key) ? GROUP_ICON[GROUP_DEVICES] : undefined);
export const categoryLabel = (value) => labelOf(value, t);
export function categoryGroups(items, labelFn = categoryLabel) {
  const by = new Map();
  for (const it of items) { const v = categoryOf(categoryValue(it)).value; if (!by.has(v)) by.set(v, []); by.get(v).push(it); }
  return sortCategories([...by.keys()], t).map((value) => ({ value, label: labelFn(value), items: by.get(value) }));
}

export const impApp = (imp) => zipParts(imp.name, imp.appName)?.app ?? imp.appName ?? String(imp.name ?? '').replace(/\.zip$/i, '');

export const importKey = (imp) => imp.sha256 ?? imp.id;
export const importVersion = (imp) => zipParts(imp.name)?.version ?? imp.version ?? null;

export function favoriteKeys(model, favorites = []) {
  return new Set(favorites.map((f) => (model?.appOfKey && !model.appOfKey(f) ? model.appOfRepository?.(f)?.key ?? f : f)));
}

export const sortedApps = (apps) => [...apps].sort((a, b) => NATURAL_BASE.compare(a.label ?? a.key, b.label ?? b.key) || NATURAL_BASE.compare(a.key, b.key));

export function favoriteApps(model, favorites = []) {
  const set = favoriteKeys(model, favorites);
  return sortedApps((model?.apps ?? []).filter((a) => set.has(a.key)));
}

export function groupApps(model, { favorites = [], imports = [], hit = () => true, hitImport = () => true } = {}) {
  const apps = model?.apps ?? [];
  return {
    imports: imports.filter(hitImport),
    favorites: favoriteApps(model, favorites).filter(hit),
    categories: categoryGroups(sortedApps(apps.filter(hit))),
  };
}

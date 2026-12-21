import { compileOnline } from '../core/online-search.js';
import { N_ } from '../core/i18n.js';
import { fmtBytes } from '../core/format.js';
import { compareVersion } from '../core/openknx-catalog-model.js';
import { categoryLabel, categoryValue, sortCategories } from '../core/openknx-categories.js';
import { t, locale } from './i18n.js';
import { NATURAL, NATURAL_BASE } from './collator.js';

export const OPENKNX_COLS_KEY = 'openknx.cols.openknxCatalog';
export const OPENKNX_COLUMNS = [
  { key: 'name', title: N_('Anwendung'), w: 150 },
  { key: 'category', title: N_('Kategorie'), w: 80 },
  { key: 'version', title: N_('Version'), w: 120 },
  { key: 'date', title: N_('Datum'), w: 80 },
  { key: 'appid', title: N_('App-ID'), w: 100 },
  { key: 'description', title: N_('Beschreibung'), w: 190 },
  { key: 'file', title: N_('Datei'), w: 180 },
];

export const categoryText = (v) => categoryLabel(v, t);
export const filterByCategory = (items, category, application) => items.filter((it) => (!category || categoryValue(it) === category) && (!application || it.key === application));
export const categoryOptions = (items) => sortCategories(items.map(categoryValue), t);
export function applicationOptions(items, category) {
  const by = new Map();
  for (const it of items) if ((!category || categoryValue(it) === category) && !by.has(it.key)) by.set(it.key, { value: it.key, label: it.name ?? it.key });
  return [...by.values()].sort((a, b) => NATURAL_BASE.compare(a.label, b.label) || NATURAL_BASE.compare(a.value, b.value));
}
export const isDeprecated = (it) => it.status === 'deprecated' || Boolean(it.supersededBy);
export const nameTitle = (it) => [isDeprecated(it) ? t('Veraltet') : '', it.supersededBy ? t('Ersetzt durch {key}', { key: it.supersededByName ?? it.supersededBy }) : ''].filter(Boolean).join('\n') || (it.name ?? it.key ?? '');
export function sortValue(it, key) {
  if (key === 'date') return it.publishedAt ?? '';
  return cellText(it, key);
}
export function sortItems(items, sort) {
  if (!sort?.key) return items;
  const f = sort.dir < 0 ? -1 : 1;
  const cmp = (a, b) => (sort.key === 'version'
    ? (compareVersion(a.version ?? a.tag, b.version ?? b.tag) ?? NATURAL.compare(String(a.version ?? ''), String(b.version ?? '')))
    : NATURAL_BASE.compare(String(sortValue(a, sort.key)), String(sortValue(b, sort.key))));
  return items.map((x, i) => [x, i]).sort(([a, i], [b, j]) => f * cmp(a, b) || i - j).map(([x]) => x);
}

export const versionText = (it) => `${it.version ?? it.tag ?? ''}${it.prerelease ? ` · ${t('Vorabversion')}` : ''}`;

export function dateText(it) {
  const d = it.publishedAt ? new Date(it.publishedAt) : null;
  return d && Number.isFinite(d.getTime()) ? d.toLocaleDateString(locale()) : '';
}

export function sizeText(bytes) {
  const n = Number(bytes);
  return Number.isFinite(n) && n > 0 ? fmtBytes(n, locale()) : '';
}

export function cellText(it, key) {
  switch (key) {
    case 'name': return it.name ?? it.key ?? '';
    case 'version': return versionText(it);
    case 'date': return dateText(it);
    case 'category': return categoryText(it.category);
    case 'appid': return it.appId ? `${it.appId}${it.appType ? ` (${it.appType})` : ''}` : '';
    case 'description': return it.description ?? '';
    case 'file': return it.asset?.name ?? '';
    default: return '';
  }
}

export function searchValue(it, key) {
  switch (key) {
    case 'hersteller': return 'OpenKNX';
    case 'name': return it.name || it.key ? [it.name, it.key].filter(Boolean) : undefined;
    case 'bestellnr': return [it.asset?.name, it.version, it.tag].filter(Boolean);
    case 'applikation': return it.description ? [it.description] : undefined;
    default: return undefined;
  }
}

export function filterItems(items, query) {
  const q = typeof query === 'object' && query && typeof query.match === 'function' ? query : compileOnline(query ?? '');
  return q.empty ? items : items.filter((it) => q.match((k) => searchValue(it, k)));
}

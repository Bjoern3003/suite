import { N_ } from '../core/i18n.js';
import { t, locale } from './i18n.js';
import { sizeText } from './online-openknx.js';

export const PRODUCT_SEARCH_COLS_KEY = 'openknx.cols.productSearch';
export const PRODUCT_SEARCH_COLS_LEGACY_KEY = 'openknx.cols.rekoCatalog';
export const PRODUCT_SEARCH_MIN = 2;
export const PRODUCT_SEARCH_PAGE = 100;
export const PRODUCT_SEARCH_DEBOUNCE_MS = 500;
export const PRODUCT_SEARCH_COLUMNS = [
  { key: 'manufacturer', title: N_('Hersteller'), w: 120 },
  { key: 'name', title: N_('Name'), w: 170 },
  { key: 'order', title: N_('Bestellnummer'), w: 110 },
  { key: 'application', title: N_('Applikation'), w: 150 },
  { key: 'version', title: N_('Version'), w: 66 },
  { key: 'mask', title: N_('Maskenversion'), w: 70, hidden: true },
  { key: 'size', title: N_('Größe'), w: 64 },
  { key: 'updated', title: N_('Datum'), w: 80 },
  { key: 'catalog', title: N_('Status'), w: 148 },
];

export const PRODUCT_SEARCH_FIELD = { manufacturer: 'hersteller', name: 'name', order: 'bestellnr', application: 'applikation' };

export function updatedText(it) {
  const d = it.updated ? new Date(`${it.updated}T00:00:00Z`) : null;
  return d && Number.isFinite(d.getTime()) ? d.toLocaleDateString(locale(), { timeZone: 'UTC' }) : '';
}

export function cellText(it, key) {
  switch (key) {
    case 'manufacturer': return it.manufacturer ?? '';
    case 'name': return it.name ?? '';
    case 'order': return it.order ?? '';
    case 'application': return it.application ?? '';
    case 'version': return it.version ?? '';
    case 'mask': return it.mask ?? '';
    case 'size': return sizeText(it.size);
    case 'updated': return updatedText(it);
    default: return '';
  }
}

export function cellTitle(it, key) {
  if (key === 'version' || key === 'mask') {
    const extra = it.programs > 1 ? t('{n} Applikationen in dieser Datei', { n: it.programs }) : '';
    return [cellText(it, key), extra].filter(Boolean).join('\n');
  }
  return cellText(it, key);
}

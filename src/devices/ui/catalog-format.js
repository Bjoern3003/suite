import { t, locale } from '../../shared/ui/i18n.js';
import { fmtBytes } from '../../shared/core/format.js';

export const decimalText = (v, digits = 1) => v.toLocaleString(locale(), { minimumFractionDigits: digits, maximumFractionDigits: digits });

export const sizeText = (bytes) => (Number.isFinite(bytes) ? fmtBytes(bytes, locale(), { bytes: true }) : '–');

export function dateText(iso) {
  const d = new Date(iso ?? '');
  return Number.isNaN(d.getTime()) ? '–' : d.toLocaleDateString(locale());
}

export function shorten(body, { lines = 6, chars = 400 } = {}) {
  const all = String(body ?? '').replace(/\r\n?/g, '\n').trim();
  let text = all.split('\n').slice(0, lines).join('\n');
  if (text.length > chars) text = text.slice(0, chars).replace(/\s+\S*$/, '');
  return { text: text.length < all.length ? `${text} …` : text, cut: text.length < all.length };
}

export const sourceName = (name) => (name === 'applications' ? t('Applikationen') : name === 'devices' ? t('Geräte') : name === 'releases' ? t('Releases') : String(name ?? ''));

export const errorReason = (e) => t(e.text, { ...(e.params ?? {}), ...(e.params?.name ? { name: sourceName(e.params.name) } : {}) });

export const errorTexts = (catalog) => (catalog?.errors?.length ? catalog.errors : catalog?.error ? [catalog.error] : []).map(errorReason);

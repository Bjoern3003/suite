import { t } from './i18n.js';
import { productTitle } from '../core/version-label.js';

export function setLogoTooltip(about, name, { doc = document } = {}) {
  if (!about || typeof about !== 'object') return null;
  const logo = doc.querySelector('.shell-logo');
  if (!logo) return null;
  const text = productTitle(t, name, about);
  logo.title = text;
  return text;
}

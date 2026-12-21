import { t } from './i18n.js';

export function linkSuiteHome(about, { doc = document } = {}) {
  if (about?.suite !== true) return null;
  const logo = doc.querySelector('.shell-logo');
  if (!logo || logo.tagName === 'A') return logo?.tagName === 'A' ? logo : null;
  const a = doc.createElement('a');
  a.className = `${logo.className} shell-logo--link`;
  a.href = '../';
  const label = t('Zur Startseite');
  a.title = label;
  a.setAttribute('aria-label', label);
  a.append(...logo.childNodes);
  logo.replaceWith(a);
  return a;
}

import { createI18n, uiLangOf, localeOf, SOURCE_LANG, DICTS } from '../core/i18n.js';
import { decimalSep } from '../core/format.js';

const INSTANCE = Symbol('Übersetzer der Seite');
const EXTRA = Symbol('Zusatzwörterbücher der Seite');
const I18N_ATTRS = { 'data-i18n-title': 'title', 'data-i18n-placeholder': 'placeholder', 'data-i18n-aria-label': 'aria-label' };

function mergeDicts(base, extra) {
  if (!extra) return base;
  const out = { ...base };
  for (const [lang, dict] of Object.entries(extra)) if (dict && typeof dict === 'object') out[lang] = { ...(base[lang] ?? {}), ...dict };
  return out;
}

function instance(doc = globalThis.document) {
  if (!doc) return createI18n(SOURCE_LANG);
  const root = doc.documentElement;
  const lang = uiLangOf(root?.lang) ?? SOURCE_LANG;
  let i = doc[INSTANCE];
  if (!i || i.lang !== lang) {
    const onMissing = root?.hasAttribute('data-i18n-debug') ? (text, l) => console.warn(`[i18n] Übersetzung fehlt (${l}): ${JSON.stringify(text)}`) : null;
    i = createI18n(lang, { onMissing, dicts: mergeDicts(DICTS, doc[EXTRA]) });
    Object.defineProperty(doc, INSTANCE, { value: i, configurable: true, writable: true, enumerable: false });
  }
  return i;
}

export { N_ } from '../core/i18n.js';
export const t = (text, params) => instance().t(text, params);
export const pt = (context, text, params) => instance().pt(context, text, params);
export const tn = (n, one, many, params) => instance().tn(n, one, many, params);
export const uiLang = () => instance().lang;
export const locale = () => localeOf(instance().lang);
export const decSep = () => decimalSep(instance().lang);

export function addUiDicts(dicts, { doc = globalThis.document } = {}) {
  if (!doc || !dicts || typeof dicts !== 'object') return;
  Object.defineProperty(doc, EXTRA, { value: mergeDicts(doc[EXTRA] ?? {}, dicts), configurable: true, writable: true, enumerable: false });
  doc[INSTANCE] = null;
}

export function resetUiDicts({ doc = globalThis.document } = {}) {
  if (!doc) return;
  Object.defineProperty(doc, EXTRA, { value: null, configurable: true, writable: true, enumerable: false });
  doc[INSTANCE] = null;
}

export function setUiLang(lang, { debug = false, dicts = null, doc = globalThis.document } = {}) {
  if (dicts) addUiDicts(dicts, { doc });
  const root = doc.documentElement;
  root.lang = uiLangOf(lang) ?? SOURCE_LANG;
  root.toggleAttribute('data-i18n-debug', !!debug);
  doc[INSTANCE] = null;
}

const norm = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();

export function translatePage(root = globalThis.document) {
  const i = instance(root.ownerDocument ?? root);
  if (i.lang === SOURCE_LANG) return;
  for (const node of root.querySelectorAll('[data-i18n]')) {
    if (!node.children.length) {
      const key = norm(node.getAttribute('data-i18n') || node.textContent);
      node.setAttribute('data-i18n', key);
      node.textContent = i.t(key);
      continue;
    }
    for (const text of node.childNodes) {
      if (text.nodeType !== 3 || !text.data.trim()) continue;
      const [, lead, , trail] = /^(\s*)([\s\S]*?)(\s*)$/.exec(text.data);
      text.data = lead + i.t(norm(text.data)) + trail;
    }
  }
  for (const [data, attr] of Object.entries(I18N_ATTRS)) {
    for (const node of root.querySelectorAll(`[${data}]`)) {
      const key = norm(node.getAttribute(data) || node.getAttribute(attr));
      node.setAttribute(data, key);
      node.setAttribute(attr, i.t(key));
    }
  }
}

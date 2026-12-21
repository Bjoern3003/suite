import { en } from './i18n/en/index.js';
import { ctxKey, stripCtx } from './i18n/context.js';

export { ctxKey, stripCtx, CTX_SEP } from './i18n/context.js';

export const SOURCE_LANG = 'de';
export const UI_LANGS = ['de', 'en'];
export const DICTS = { en };
export const UI_LANG_HEADER = 'X-OpenKNX-Lang';
export const LOCALES = { de: 'de-DE', en: 'en-GB' };

export function uiLangOf(tag) {
  const base = typeof tag === 'string' ? tag.trim().toLowerCase().split(/[-_]/)[0] : '';
  return UI_LANGS.includes(base) ? base : null;
}

export function uiLangForLang(lang, browserLangs = []) {
  if (typeof lang === 'string' && lang.trim()) return uiLangOf(lang) ?? 'en';
  const tags = (browserLangs ?? []).filter((x) => typeof x === 'string' && x);
  for (const tag of tags) { const l = uiLangOf(tag); if (l) return l; }
  return tags.length ? 'en' : SOURCE_LANG;
}

export function langOfSettings(s) {
  return s && typeof s === 'object' && typeof s.lang === 'string' ? s.lang.trim() : '';
}

export const localeOf = (lang) => LOCALES[uiLangOf(lang) ?? SOURCE_LANG];

export function format(text, params, tr = format) {
  if (!params) return text;
  return text.replace(/\{(\w+)\}/g, (m, k) => {
    if (!Object.hasOwn(params, k) || params[k] == null) return m;
    const v = params[k];
    return String(typeof v === 'function' ? v(tr) : v);
  });
}

export function placeholders(text) {
  return [...new Set([...String(text).matchAll(/\{(\w+)\}/g)].map((m) => m[1]))].sort();
}

export const N_ = (text) => text;
export const NP_ = (context, text) => ctxKey(context, text);

export function createI18n(lang, { dicts = DICTS, onMissing = null } = {}) {
  const code = uiLangOf(lang) ?? SOURCE_LANG;
  const dict = code === SOURCE_LANG ? null : (dicts[code] ?? {});
  const reported = new Set();
  function lookup(text) {
    if (typeof text !== 'string') return text;
    if (!dict) return stripCtx(text);
    const hit = dict[text];
    if (typeof hit === 'string' && hit) return hit;
    if (onMissing && !reported.has(text)) { reported.add(text); onMissing(text, code); }
    return stripCtx(text);
  }
  const t = (text, params) => format(lookup(text), params, t);
  t.locale = localeOf(code);
  const pt = (context, text, params) => t(ctxKey(context, text), params);
  const tn = (n, one, many, params) => format(lookup(n === 1 ? one : many), { n, ...params }, t);
  const has = (text) => !dict || (typeof dict[text] === 'string' && !!dict[text]);
  return { lang: code, t, tn, pt, has };
}

export function uiLangOfHeaders(getHeader) {
  try { return uiLangOf(getHeader(UI_LANG_HEADER)) ?? SOURCE_LANG; } catch { return SOURCE_LANG; }
}

import { N_ } from './i18n.js';

export const TAG_TEXT_MAX = 20;
export const TAGS_MAX = 50;
export const TAG_COLOR_RE = /^#[0-9A-F]{6}$/;
export const NAMESPACE_RE = /^http:\/\/knx\.org\/xml\/project\/(\d+)$/;

const BAD_TEXT = /[\u0000-\u001f\u007f\ufffe\uffff]|[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/;
export function normalizeTagText(text) {
  if (typeof text !== 'string') return null;
  const t = text.trim();
  return t && t.length <= TAG_TEXT_MAX && !BAD_TEXT.test(t) ? t : null;
}

export function normalizeTagColor(color) {
  if (typeof color !== 'string') return null;
  const c = color.trim().toUpperCase();
  return TAG_COLOR_RE.test(c) ? c : null;
}

export function tagsOfAttrs(list) {
  const tags = [];
  const skipped = [];
  const seen = new Set();
  for (const a of list ?? []) {
    const text = normalizeTagText(a?.Text);
    const color = normalizeTagColor(a?.Color);
    if (text === null || !color) { skipped.push({ text: typeof a?.Text === 'string' ? a.Text : '', color: String(a?.Color ?? '') }); continue; }
    const key = `${color}\u0000${text}`;
    if (seen.has(key)) continue;
    seen.add(key);
    tags.push({ text, color });
  }
  return { tags, skipped };
}

export function cleanTags(tags) {
  return tagsOfAttrs((Array.isArray(tags) ? tags : []).map((t) => ({ Text: t?.text, Color: t?.color }))).tags;
}

export function checkTagList(value, have = 0) {
  if (!Array.isArray(value)) return { error: N_('Tags müssen eine Liste sein.') };
  const max = Math.max(TAGS_MAX, Number(have) || 0);
  if (value.length > max) return { error: N_('Höchstens {max} Tags je Projekt.'), params: { max } };
  const out = [];
  const seen = new Set();
  for (const t of value) {
    const raw = typeof t?.text === 'string' ? t.text : '';
    if (BAD_TEXT.test(raw.trim())) return { error: N_('Der Text eines Tags enthält ungültige Zeichen.') };
    const text = normalizeTagText(raw);
    if (text === null) return { error: N_('Der Text eines Tags muss 1 bis {max} Zeichen lang sein.'), params: { max: TAG_TEXT_MAX } };
    const color = normalizeTagColor(t?.color);
    if (!color) return { error: N_('Die Farbe eines Tags muss die Form #RRGGBB haben.') };
    const key = `${color}\u0000${text}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ text, color });
  }
  return { tags: out };
}

export const namespaceOfSchema = (n) => `http://knx.org/xml/project/${Number(n)}`;
export const validNamespace = (ns) => typeof ns === 'string' && NAMESPACE_RE.test(ns);

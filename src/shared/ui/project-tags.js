import { el, NO_AUTOFILL } from './dom.js';
import { t } from './i18n.js';
import { collatorFor } from './collator.js';
import { createColorPicker, luminance } from './color-picker.js';
import { suggestFilter, SUGGEST_TEXT_FIELDS } from './dialog-search.js';
import { ETS5_SCHEMA, etsClassOf } from '../core/schema-caps.js';
import { etsVersionText } from '../core/schema-ets-version.js';
import { setTip } from './tooltip.js';

export const TAG_TEXT_MAX = 20;
export const TAG_DEFAULT_COLOR = '#00A3B1';
const EDGE_LUMINANCE = 0.8;

const sameTag = (a, b) => a.text === b.text && a.color.toUpperCase() === b.color.toUpperCase();
export const keyOf = (x) => `${x.color.toUpperCase()}\u0000${x.text}`;
const isVeryLight = (hex) => luminance(hex) > EDGE_LUMINANCE;

const TAG_ORDER = collatorFor(undefined, { numeric: true, sensitivity: 'base' });

export const sortTags = (tags) => [...tags].sort((a, b) => TAG_ORDER.compare(a.text, b.text) || a.color.localeCompare(b.color));

export function tagBars(tags) {
  if (!tags?.length) return null;
  const sorted = sortTags(tags);
  return el('div', 'tile-tags', { title: sorted.map((x) => x.text).join(', ') }, ...sorted.map((x) => {
    const bar = el('span', `tile-tag${isVeryLight(x.color) ? ' is-light' : ''}`, { title: x.text, role: 'img', 'aria-label': x.text });
    bar.style.backgroundColor = x.color;
    return bar;
  }));
}

export function etsOfNamespace(ns) {
  const n = Number(/\/project\/(\d+)\s*$/.exec(String(ns ?? ''))?.[1]);
  return n > ETS5_SCHEMA ? 'ETS6' : n >= 1 ? 'ETS5' : '';
}
export function schemaText(schema) {
  const cls = etsClassOf(schema);
  if (!cls) return null;
  const version = etsVersionText(schema, t);
  const ets = !version ? cls : /^[0-9]/.test(version) ? `ETS${version}` : `ETS ${version}`;
  return t('{ets} (Schema {schema})', { ets, schema: Number(schema) });
}
export function schemaBadge(ets, schema) {
  const badge = el('span', 'tile-schema', { text: ets });
  const version = Number.isInteger(schema) ? etsVersionText(schema, t) : null;
  setTip(badge, () => ({
    title: ets,
    icon: 'mdi-file-document-outline',
    ...(Number.isInteger(schema) && { rows: [[t('Schema'), String(schema)], ...(version ? [[t('ETS-Version'), version]] : [])] }),
  }), { label: schemaLabel(schema, version) });
  return badge;
}
function schemaLabel(schema, version) {
  if (!Number.isInteger(schema)) return t('Schema des Projekts');
  return version ? t('Schema: {n} (ETS {version})', { n: schema, version }) : t('Schema: {n}', { n: schema });
}
export function schemaOfNamespace(ns) {
  const n = Number(/\/project\/(\d+)\s*$/.exec(String(ns ?? ''))?.[1]);
  return Number.isInteger(n) && n >= 1 ? n : null;
}

const dotOf = (color, cls) => {
  const d = el('span', `${cls}${isVeryLight(color) ? ' is-light' : ''}`, { 'aria-hidden': 'true' });
  d.style.backgroundColor = color;
  return d;
};

export function allTags(projects) {
  const seen = new Map();
  for (const prj of projects ?? []) for (const x of prj.tags ?? []) if (!seen.has(keyOf(x))) seen.set(keyOf(x), { text: x.text, color: x.color });
  return sortTags([...seen.values()]);
}

export function tagChips(tags, onRemove = null) {
  const box = el('div', 'tag-chips');
  if (!tags.length) { box.append(el('span', 'tag-empty', { text: t('keine Tags') })); return box; }
  for (const tag of sortTags(tags)) {
    const kids = [dotOf(tag.color, 'tag-dot'), el('span', 'tag-chip-text', { text: tag.text })];
    if (onRemove) {
      const remove = el('button', 'tag-chip-remove mdi mdi-close', { type: 'button', title: t('Entfernen'), 'aria-label': t('Tag „{text}“ entfernen', { text: tag.text }) });
      remove.addEventListener('click', () => onRemove(tag));
      kids.push(remove);
    }
    box.append(el('span', `tag-chip${onRemove ? '' : ' is-readonly'}`, { title: tag.color }, ...kids));
  }
  return box;
}

export function createTagField(host, props = {}) {
  let p = { tags: [], offer: () => [], ...props };
  const uid = `tg${Math.random().toString(36).slice(2, 9)}`;
  const inputId = p.id ?? `${uid}-text`;
  const recent = Array.isArray(p.recent) ? p.recent : [];
  let active = -1;
  let auto = false;
  let list = [];
  let alive = true;
  let follow = null;

  const label = el('label', 'project-setting-label', { for: p.readonly ? false : inputId, text: t('Tags') });
  let chips = el('div', 'tag-chips');
  const element = el('div', 'project-setting tag-field', { 'data-key': 'tags' }, label, chips, p.hint ? el('div', 'tag-hint', { text: p.hint }) : null);

  function commit(next, hint) {
    p = { ...p, tags: next };
    renderChips();
    renderSuggest();
    p.onChange?.(next.map((x) => ({ ...x })), hint);
  }
  function remove(tag) {
    const at = sortTags(p.tags).indexOf(tag);
    const rest = p.tags.filter((x) => x !== tag);
    commit(rest, rest.length ? { focus: 'chip', index: Math.min(at, rest.length - 1), draft: text?.value ?? '' } : { focus: 'text', draft: text?.value ?? '' });
  }
  function renderChips() {
    chips.replaceWith(chips = tagChips(p.tags, p.readonly ? null : remove));
  }

  let text = null, suggest = null, picker = null, add = null;
  const updateAdd = () => { if (add) add.disabled = !text.value.trim(); };
  function addTag(value, color) {
    if (!alive) return;
    const textValue = value.trim();
    if (!textValue) return;
    const tag = { text: textValue.slice(0, TAG_TEXT_MAX), color: color.toUpperCase() };
    const draft = text.value;
    text.value = '';
    active = -1;
    if (!p.tags.some((x) => sameTag(x, tag))) commit([...p.tags, tag], { focus: 'text', draft, added: true }); else renderSuggest();
    updateAdd();
    text.focus();
  }
  function place() {
    if (!suggest?.isConnected) return;
    const r = text.getBoundingClientRect();
    suggest.style.minWidth = `${Math.round(r.width)}px`;
    const b = suggest.getBoundingClientRect();
    const below = r.bottom + 2 + b.height <= innerHeight || r.top < b.height;
    suggest.style.left = `${Math.round(Math.max(0, Math.min(r.left, innerWidth - b.width)))}px`;
    suggest.style.top = `${Math.round(below ? r.bottom + 2 : r.top - b.height - 2)}px`;
  }
  function showSuggest(on) {
    if (on) {
      if (!suggest.isConnected) document.body.append(suggest);
      place();
      if (!follow) {
        const tick = () => { if (!follow) return; if (!text.isConnected) { showSuggest(false); return; } place(); follow = globalThis.requestAnimationFrame?.(tick) ?? 0; };
        follow = globalThis.requestAnimationFrame?.(tick) ?? -1;
      }
    } else {
      if (follow > 0) globalThis.cancelAnimationFrame?.(follow);
      follow = null;
      suggest.remove();
    }
    text.setAttribute('aria-expanded', String(on));
  }
  function renderSuggest() {
    if (!suggest) return;
    suggest.replaceChildren();
    list = [];
    const q = text.value.trim().toLowerCase();
    const matches = suggestFilter(text.value.trim(), SUGGEST_TEXT_FIELDS);
    if (document.activeElement === text) {
      const have = new Set(p.tags.map(keyOf));
      const seen = new Set();
      list = sortTags(p.offer?.() ?? []).filter((x) => { const k = keyOf(x); if (have.has(k) || seen.has(k)) return false; seen.add(k); return !q || matches((key) => (key === 'value' ? x.text : '')); });
      if (auto && q) { const exact = list.findIndex((x) => x.text.toLowerCase() === q); if (exact >= 0) active = exact; }
      active = Math.min(active, list.length - 1);
      list.forEach((x, i) => {
        const item = el('div', `tag-suggest-item${i === active ? ' is-active' : ''}`, { role: 'option', 'aria-selected': String(i === active), title: x.color }, dotOf(x.color, 'tag-dot'), el('span', '', { text: x.text }));
        item.addEventListener('mousedown', (e) => { e.preventDefault(); addTag(x.text, x.color); });
        suggest.append(item);
      });
      if (q && !list.some((x) => x.text.toLowerCase() === q)) {
        const fresh = el('div', 'tag-suggest-item is-new', { role: 'option', text: t('„{text}“ neu anlegen – Farbe rechts wählen', { text: text.value.trim() }) });
        fresh.addEventListener('mousedown', (e) => { e.preventDefault(); picker.open(); });
        suggest.append(fresh);
      }
    }
    showSuggest(!!suggest.children.length);
  }

  if (!p.readonly) {
    text = el('input', 'project-input tag-text', { id: inputId, type: 'text', maxlength: String(TAG_TEXT_MAX), placeholder: t('Tag suchen oder neu'), role: 'combobox',
      'aria-autocomplete': 'list', 'aria-expanded': 'false', 'aria-controls': `${uid}-list`, ...NO_AUTOFILL });
    suggest = el('div', 'tag-suggest', { id: `${uid}-list`, role: 'listbox' });
    picker = createColorPicker(null, { value: p.restore?.color || TAG_DEFAULT_COLOR, presets: 'tags', recent, ariaLabel: t('Farbe des Tags'), title: t('Farbe des Tags wählen') });
    add = el('button', 'project-action tag-add', { type: 'button', text: '+', title: t('Hinzufügen'), 'aria-label': t('Hinzufügen') });
    element.append(el('div', 'tag-add-row', {}, el('div', 'tag-text-box', {}, text), picker.element, add));
    text.addEventListener('input', () => { active = -1; auto = true; renderSuggest(); updateAdd(); });
    text.addEventListener('focus', renderSuggest);
    text.addEventListener('blur', () => setTimeout(() => { if (alive) renderSuggest(); }, 0));
    text.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowDown') { auto = false; active = Math.min(active + 1, list.length - 1); renderSuggest(); e.preventDefault(); }
      else if (e.key === 'ArrowUp') { auto = false; active = Math.max(active - 1, -1); renderSuggest(); e.preventDefault(); }
      else if (e.key === 'Enter') { e.preventDefault(); if (list[active]) addTag(list[active].text, list[active].color); else addTag(text.value, picker.value); }
      else if (e.key === 'Escape' && suggest.isConnected) { e.stopPropagation(); showSuggest(false); }
    });
    add.addEventListener('click', () => addTag(text.value, picker.value));
    updateAdd();
  }

  renderChips();
  if (host) host.append(element);
  const r = p.restore;
  if (r && !p.readonly) {
    if (r.draft) { text.value = r.draft; updateAdd(); }
    let tries = 0;
    const apply = () => {
      if (!alive || !r.focus) return;
      if (!element.isConnected) { if (++tries < 20) globalThis.setTimeout(apply, 25); return; }
      const a = document.activeElement;
      if (a && a !== document.body && a !== document.documentElement) return;
      const chip = typeof r.focus === 'object' ? chips.querySelectorAll('.tag-chip-remove')[r.focus.chip] : null;
      (chip ?? text).focus();
    };
    globalThis.setTimeout(apply, 0);
  }
  return {
    element,
    get draft() { return text?.value ?? ''; },
    get color() { return picker?.value ?? ''; },
    focusState() {
      const a = document.activeElement;
      if (text && a === text) return 'text';
      const i = [...chips.querySelectorAll('.tag-chip-remove')].indexOf(a);
      return i >= 0 ? { chip: i } : null;
    },
    update(next = {}) { if (!alive) return; p = { ...p, ...next }; renderChips(); renderSuggest(); },
    destroy() { if (!alive) return; alive = false; if (suggest) showSuggest(false); picker?.destroy(); element.remove(); },
  };
}

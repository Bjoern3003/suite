import { el } from './dom.js';
import { t } from './i18n.js';
import { N_ } from '../core/i18n.js';

export const RECENT_MAX = 10;
export const STANDARD_COLORS = [
  { value: '#000000', label: N_('Schwarz') },
  { value: '#808080', label: N_('Grau') },
  { value: '#FFFFFF', label: N_('Weiß') },
  { value: '#FF0000', label: N_('Rot') },
  { value: '#FF8000', label: N_('Orange') },
  { value: '#FFFF00', label: N_('Gelb') },
  { value: '#00FF00', label: N_('Grün') },
  { value: '#00FFFF', label: N_('Cyan') },
  { value: '#0000FF', label: N_('Blau') },
  { value: '#FF00FF', label: N_('Magenta') },
];

export const TAG_ETS_COLORS = [
  { value: '#808485', label: N_('Grau') },
  { value: '#EDD205', label: N_('Gelb') },
  { value: '#00A3B1', label: N_('Türkis') },
  { value: '#22A63C', label: N_('Grün') },
  { value: '#FFA900', label: N_('Orange') },
  { value: '#C75150', label: N_('Rot') },
  { value: '#A04D99', label: N_('Lila') },
  { value: '#0C4B9D', label: N_('Blau') },
];
export const TAG_LEVELS = [N_('sehr hell'), N_('hell'), N_('mittel'), N_('dunkel'), N_('sehr dunkel')];
export const TAG_PRESETS = [
  { label: N_('Grau'), colors: ['#E8E8E8', '#C4C4C4', '#999999', '#595959', '#363636'] },
  { label: N_('Rot'), colors: ['#F4C3C3', '#E88787', '#DA3E3E', '#AB2121', '#6F1515'] },
  { label: N_('Orange'), colors: ['#F4DAC3', '#E8B487', '#DA873E', '#AB6121', '#6F3F15'] },
  { label: N_('Gelb'), colors: ['#FBF0BC', '#F6E179', '#F1D027', '#C0A20C', '#7D6908'] },
  { label: N_('Grün'), colors: ['#C3F4CB', '#87E897', '#3EDA58', '#21AB38', '#156F24'] },
  { label: N_('Türkis'), colors: ['#C3F4F2', '#87E8E5', '#3EDAD5', '#21ABA7', '#156F6C'] },
  { label: N_('Hellblau'), colors: ['#C3E3F4', '#87C8E8', '#3EA6DA', '#217DAB', '#15516F'] },
  { label: N_('Blau'), colors: ['#C3D5F4', '#87ABE8', '#3E77DA', '#2154AB', '#15366F'] },
  { label: N_('Lila'), colors: ['#DFC3F4', '#C087E8', '#993EDA', '#7221AB', '#4A156F'] },
  { label: N_('Pink'), colors: ['#F4C3DF', '#E887C0', '#DA3E99', '#AB2172', '#6F154A'] },
];

const hex2 = (n) => n.toString(16).padStart(2, '0').toUpperCase();
const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
export const rgbHex = (rgb) => `#${rgb.map(hex2).join('')}`;

export function hsvToRgb(h, s, v) {
  const sector = ((((h % 360) + 360) % 360)) / 60;
  const c = v * s;
  const x = c * (1 - Math.abs((sector % 2) - 1));
  const m = v - c;
  const [r, g, b] = sector < 1 ? [c, x, 0] : sector < 2 ? [x, c, 0] : sector < 3 ? [0, c, x] : sector < 4 ? [0, x, c] : sector < 5 ? [x, 0, c] : [c, 0, x];
  return [r, g, b].map((k) => Math.round((k + m) * 255));
}

export function luminance(hex) {
  const c = parseHexColor(hex);
  if (!c) return 0;
  const [r, g, b] = c.rgb.map((k) => k / 255).map((k) => (k <= 0.03928 ? k / 12.92 : ((k + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
export const isLightForCheck = (hex) => luminance(hex) > 0.45;

export function rgbToHsv(r, g, b) {
  const [R, G, B] = [r, g, b].map((k) => k / 255);
  const max = Math.max(R, G, B);
  const d = max - Math.min(R, G, B);
  let h = 0;
  if (d) h = max === R ? ((G - B) / d + 6) % 6 : max === G ? (B - R) / d + 2 : (R - G) / d + 4;
  return [h * 60, max ? d / max : 0, max];
}

export function parseHexColor(text, { white = false } = {}) {
  let h = String(text ?? '').trim().replace(/^#/, '');
  if (/^[0-9a-f]{3}$/i.test(h)) h = [...h].map((x) => x + x).join('');
  if (!/^[0-9a-f]+$/i.test(h) || !(h.length === 6 || (white && h.length === 8))) return null;
  const n = h.match(/../g).map((x) => parseInt(x, 16));
  return { rgb: n.slice(0, 3), w: n.length > 3 ? n[3] : null };
}

export function createColorPicker(host, props = {}) {
  let p = { hex: true, ...props };
  const showHex = p.hex !== false;
  const tagsMode = p.presets === 'tags';
  let rgb = [0, 0, 0];
  let hsv = [0, 0, 0];
  let w = 0;
  let committed = '';
  let empty = false;
  let alive = true;
  let echo = false;
  let pop = null;
  const own = [];
  const uid = `cp${Math.random().toString(36).slice(2, 9)}`;

  const white = () => !!p.white;
  const format = () => (empty ? '' : `${rgbHex(rgb)}${white() ? hex2(w) : ''}`);
  const locked = () => !!(p.disabled || p.readonly);
  const recent = () => (Array.isArray(p.recent) ? p.recent : own);

  function setRgb(next, nextW = null) {
    const h0 = hsv[0];
    empty = false;
    rgb = next.map((k) => clamp(Math.round(k), 0, 255));
    if (nextW !== null) w = clamp(Math.round(nextW), 0, 255);
    const h = rgbToHsv(...rgb);
    hsv = h[1] === 0 || h[2] === 0 ? [h0, h[1], h[2]] : h;
  }
  function setFromValue(value) {
    const c = parseHexColor(value, { white: white() });
    setRgb(c?.rgb ?? [0, 0, 0], c ? (c.w ?? 0) : 0);
    empty = !!p.empty && !c;
  }

  const input = showHex ? el('input', `color-picker-input ${p.inputClass ?? ''}`.trim(), { type: 'text', spellcheck: 'false', autocomplete: 'off',
    'data-1p-ignore': 'true', 'data-lpignore': 'true', 'data-bwignore': 'true', 'data-form-type': 'other',
    role: 'combobox', 'aria-haspopup': 'dialog', 'aria-expanded': 'false', 'aria-autocomplete': 'none' }) : null;
  const fill = el('span', 'color-picker-fill', { 'aria-hidden': 'true' });
  const button = el('button', 'color-picker-button', { type: 'button', ...(showHex ? { tabindex: '-1' } : { 'aria-haspopup': 'dialog', 'aria-expanded': 'false' }) }, fill);
  const element = el('div', 'color-picker', {}, ...(input ? [input] : []), button);

  function apply() {
    if (input) {
      input.id = p.id ?? '';
      if (!p.id) input.removeAttribute('id');
      input.className = `color-picker-input ${p.inputClass ?? ''}`.trim();
      input.maxLength = white() ? 9 : 7;
      input.placeholder = p.placeholder ?? (white() ? '#RRGGBBWW' : '#RRGGBB');
      input.disabled = !!p.disabled;
      input.readOnly = !!p.readonly;
      if (p.inputTitle) input.title = p.inputTitle; else input.removeAttribute('title');
    }
    const label = p.ariaLabel ?? t('Farbe (hexadezimal)');
    if (input) input.setAttribute('aria-label', label);
    button.disabled = locked();
    const open = t('Farbe wählen');
    button.title = p.title ?? open;
    button.setAttribute('aria-label', showHex ? open : (p.ariaLabel ? `${p.ariaLabel}: ${open}` : open));
    element.classList.toggle('is-disabled', !!p.disabled);
    element.classList.toggle('is-readonly', !!p.readonly);
    element.classList.toggle('is-white', white() && showHex);
    element.classList.toggle('is-no-hex', !showHex);
    paintField();
  }
  function paintField(keepText = false) {
    fill.style.backgroundColor = empty ? 'transparent' : rgbHex(rgb);
    element.dataset.value = format();
    if (input && !keepText) { input.value = format(); element.classList.remove('is-invalid'); }
  }
  setFromValue(p.value);
  empty = !!p.empty;
  committed = format();
  apply();
  if (host) host.append(element);

  function accept(fromPopup = false) {
    const v = format();
    if (v === committed) return;
    committed = v;
    const list = recent();
    const key = rgbHex(rgb);
    const at = list.indexOf(key);
    if (at >= 0) list.splice(at, 1);
    list.unshift(key);
    list.length = Math.min(list.length, RECENT_MAX);
    if (fromPopup) tell('change');
    p.onChange?.(v);
  }
  function commitField() {
    if (!input || locked() || echo) return;
    const c = parseHexColor(input.value, { white: white() });
    if (!c) {
      if (p.keepInvalid) { element.classList.add('is-invalid'); return; }
      setFromValue(committed);
      paintField();
      return;
    }
    setRgb(c.rgb, c.w);
    paintField();
    accept();
  }
  function tell(type) {
    if (!input) return;
    echo = true;
    try { input.dispatchEvent(new Event(type, { bubbles: true })); } finally { echo = false; }
  }
  function typed() {
    if (echo) return;
    const c = parseHexColor(input.value, { white: white() });
    element.classList.toggle('is-invalid', !c);
    if (!c) return;
    setRgb(c.rgb, c.w);
    paintField(true);
    p.onInput?.(format());
  }

  if (input) {
    input.addEventListener('blur', () => { if (!pop) commitField(); });
    input.addEventListener('input', typed);
    input.addEventListener('change', commitField);
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') commitField();
      else if ((e.key === 'ArrowDown' && e.altKey) || e.key === 'F4') { e.preventDefault(); open(); }
    });
    button.addEventListener('mousedown', (e) => e.preventDefault());
  }
  button.addEventListener('click', () => {
    if (locked()) return;
    if (pop) { close(false, true); return; }
    commitField();
    open();
  });

  function open() {
    if (!alive || pop || locked() || !element.isConnected) return;
    if (input && !empty) { const c = parseHexColor(input.value, { white: white() }); if (!c) commitField(); }
    const ac = new AbortController();
    const box = el('div', 'color-popup', { id: `${uid}-pop`, role: 'dialog', 'aria-label': t('Farbwähler') });
    pop = { element: box, ac, old: format(), oldEmpty: empty, oldRgb: rgb.slice(), oldW: w, frame: 0, dragging: null, hue: -1, parts: {} };
    build(box);
    document.body.append(box);
    sync();
    place();
    (input ?? button).setAttribute('aria-expanded', 'true');
    element.classList.add('is-open');
    if (input) input.setAttribute('aria-controls', box.id);
    const o = { signal: ac.signal, capture: true };
    document.addEventListener('pointerdown', (e) => { if (!box.contains(e.target) && !element.contains(e.target)) close(); }, o);
    window.addEventListener('blur', () => close(), { signal: ac.signal });
    window.addEventListener('resize', place, { signal: ac.signal });
    document.addEventListener('scroll', place, o);
    const follow = () => { if (!pop) return; if (!element.isConnected) { close(true, false, true); return; } place(); pop.frame = globalThis.requestAnimationFrame?.(follow) ?? 0; };
    pop.frame = globalThis.requestAnimationFrame?.(follow) ?? 0;
    (pop.parts.focus ?? pop.parts.sv).focus();
  }

  function close(revert = false, refocus = false, detached = false) {
    if (!pop) return;
    const box = pop;
    pop = null;
    box.ac.abort();
    if (box.frame) globalThis.cancelAnimationFrame?.(box.frame);
    const had = box.element.contains(document.activeElement);
    box.element.remove();
    (input ?? button).setAttribute('aria-expanded', 'false');
    element.classList.remove('is-open');
    input?.removeAttribute('aria-controls');
    if (revert) {
      const changed = format() !== box.old;
      setRgb(box.oldRgb, box.oldW);
      empty = box.oldEmpty;
      paintField();
      if (changed && !detached) p.onInput?.(format());
    } else {
      paintField();
      accept(true);
    }
    if (refocus || had) (input ?? button).focus?.();
  }

  function place() {
    if (!pop) return;
    const r = element.getBoundingClientRect();
    const b = pop.element.getBoundingClientRect();
    const below = r.bottom + b.height <= innerHeight || r.top < b.height;
    pop.element.style.left = `${Math.round(Math.max(0, Math.min(r.left, innerWidth - b.width)))}px`;
    pop.element.style.top = `${Math.round(below ? r.bottom + 2 : r.top - b.height - 2)}px`;
  }

  function changed(source) {
    sync(source);
    paintField();
    tell('input');
    p.onInput?.(format());
  }
  function setHsv(h, s, v, source) {
    hsv = [clamp(h, 0, 360), clamp(s, 0, 1), clamp(v, 0, 1)];
    empty = false;
    rgb = hsvToRgb(...hsv);
    changed(source);
  }

  function build(box) {
    const parts = pop.parts;
    const handle = el('span', 'color-sv-handle', { 'aria-hidden': 'true' });
    const sv = el('div', 'color-sv', { role: 'slider', tabindex: '0', 'aria-label': t('Sättigung und Helligkeit'), 'aria-valuemin': '0', 'aria-valuemax': '100' }, handle);
    const hueHandle = el('span', 'color-hue-handle', { 'aria-hidden': 'true' });
    const hue = el('div', 'color-hue', { role: 'slider', tabindex: '0', 'aria-label': t('Farbton'), 'aria-valuemin': '0', 'aria-valuemax': '360' }, hueHandle);
    Object.assign(parts, { sv, handle, hue, hueHandle });

    drag(sv, (e) => {
      const r = sv.getBoundingClientRect();
      const s = r.width ? (e.clientX - r.left) / r.width : 0;
      const v = r.height ? 1 - (e.clientY - r.top) / r.height : 0;
      setHsv(hsv[0], clamp(s, 0, 1), clamp(v, 0, 1), 'sv');
    });
    drag(hue, (e) => {
      const r = hue.getBoundingClientRect();
      setHsv(r.width ? clamp((e.clientX - r.left) / r.width, 0, 1) * 360 : 0, hsv[1], hsv[2], 'hue');
    });
    sv.addEventListener('keydown', (e) => {
      const step = e.shiftKey ? 0.1 : 0.01;
      const move = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowDown: [0, -step], ArrowUp: [0, step], PageDown: [0, -0.1], PageUp: [0, 0.1] }[e.key];
      if (!move) return;
      e.preventDefault();
      setHsv(hsv[0], hsv[1] + move[0], hsv[2] + move[1], 'sv');
    });
    hue.addEventListener('keydown', (e) => {
      const step = e.shiftKey ? 10 : 1;
      const d = { ArrowLeft: -step, ArrowDown: -step, ArrowRight: step, ArrowUp: step, PageDown: -15, PageUp: 15 }[e.key];
      if (d === undefined) return;
      e.preventDefault();
      setHsv(hsv[0] + d, hsv[1], hsv[2], 'hue');
    });

    const num = (name, i) => {
      const f = el('input', 'color-popup-num', { type: 'text', inputmode: 'numeric', maxlength: '3', autocomplete: 'off', spellcheck: 'false', 'aria-label': name });
      f.addEventListener('input', () => { if (/^\d{1,3}$/.test(f.value.trim()) && +f.value <= 255) { const n = rgb.slice(); n[i] = +f.value; setRgb(n); changed(f); } });
      f.addEventListener('blur', () => sync());
      f.addEventListener('keydown', (e) => {
        if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
        e.preventDefault();
        const n = rgb.slice();
        n[i] = clamp(n[i] + (e.key === 'ArrowUp' ? 1 : -1) * (e.shiftKey ? 10 : 1), 0, 255);
        setRgb(n);
        changed();
      });
      return f;
    };
    const hex = el('input', 'color-popup-hex', { type: 'text', maxlength: '7', autocomplete: 'off', spellcheck: 'false', 'aria-label': t('Hexcode') });
    hex.addEventListener('input', () => { const c = parseHexColor(hex.value); hex.classList.toggle('is-invalid', !c); if (c) { setRgb(c.rgb); changed(hex); } });
    hex.addEventListener('blur', () => sync());
    const [fr, fg, fb] = [num(t('Rot'), 0), num(t('Grün'), 1), num(t('Blau'), 2)];
    Object.assign(parts, { hex, nums: [fr, fg, fb] });
    const label = (text, field) => el('label', 'color-popup-field', {}, el('span', 'color-popup-caption', { text }), field);

    const fresh = el('span', 'color-popup-new', { title: t('Neu') });
    const old = el('button', 'color-popup-old', { type: 'button', title: t('Alt: zurücksetzen'), 'aria-label': t('Alt: zurücksetzen') });
    old.style.backgroundColor = rgbHex(pop.oldRgb);
    old.addEventListener('click', () => {
      setRgb(pop.oldRgb, pop.oldW);
      empty = pop.oldEmpty;
      if (empty) { sync(); paintField(); } else changed();
    });
    parts.fresh = fresh;
    const preview = el('div', 'color-popup-preview', {},
      el('span', 'color-popup-cell', {}, fresh, el('span', 'color-popup-caption', { text: t('Neu') })),
      el('span', 'color-popup-cell', {}, old, el('span', 'color-popup-caption', { text: t('Alt') })));

    const swatch = (value, text) => {
      const b = el('button', 'color-popup-swatch', { type: 'button', title: text, 'aria-label': text });
      b.style.backgroundColor = value;
      b.addEventListener('click', () => { const c = parseHexColor(value); setRgb(c.rgb); changed(); });
      if (tagsMode) {
        b.dataset.hex = value.toUpperCase();
        b.classList.toggle('is-light', isLightForCheck(value));
        (parts.swatches ??= []).push(b);
      }
      return b;
    };
    const used = recent().slice(0, RECENT_MAX);
    const usedRows = () => (used.length ? [el('div', 'color-popup-caption', { text: t('Zuletzt benutzt') }), el('div', 'color-popup-swatches', {}, ...used.map((v) => swatch(v, v)))] : []);
    if (tagsMode) {
      const ets = el('div', 'color-popup-swatches', {}, ...TAG_ETS_COLORS.map((c) => swatch(c.value, `${t(c.label)} · ${c.value}`)));
      const grid = el('div', 'color-popup-swatches', {},
        ...TAG_LEVELS.flatMap((level, i) => TAG_PRESETS.map((tone) => swatch(tone.colors[i], t('{tone} {level} · {hex}', { tone: t(tone.label), level: t(level), hex: tone.colors[i] })))));
      const fine = el('div', 'color-popup-fine', { hidden: true }, sv, hue,
        el('div', 'color-popup-values', {}, preview, el('div', 'color-popup-inputs', {}, el('div', 'color-popup-rgb', {}, label('R', fr), label('G', fg), label('B', fb)))));
      const more = el('button', 'color-popup-more', { type: 'button', 'aria-expanded': 'false', text: t('Weitere Farben …') });
      more.addEventListener('click', () => {
        fine.hidden = !fine.hidden;
        more.setAttribute('aria-expanded', String(!fine.hidden));
        pop.hue = -1;
        sync();
        place();
        if (!fine.hidden) sv.focus();
      });
      parts.focus = parts.swatches.find((x) => x.dataset.hex === rgbHex(rgb)) ?? parts.swatches[0];
      box.append(
        el('div', 'color-popup-palette is-first', {}, el('div', 'color-popup-caption', { text: t('ETS-Farben') }), ets,
          el('div', 'color-popup-caption', { text: t('Vorlagen') }), grid, ...usedRows()),
        el('div', 'color-popup-foot', {}, label('#', hex), more),
        fine);
    } else {
      const standard = el('div', 'color-popup-swatches', {}, ...STANDARD_COLORS.map((c) => swatch(c.value, t(c.label))));
      box.append(sv, hue,
        el('div', 'color-popup-values', {}, preview, el('div', 'color-popup-inputs', {}, label('#', hex), el('div', 'color-popup-rgb', {}, label('R', fr), label('G', fg), label('B', fb)))),
        el('div', 'color-popup-palette', {}, el('div', 'color-popup-caption', { text: t('Standardfarben') }), standard, ...usedRows()));
    }

    box.addEventListener('keydown', (e) => {
      const tag = e.target;
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(true, true); return; }
      const swatchEnter = tagsMode && e.key === 'Enter' && tag instanceof HTMLButtonElement && tag.classList.contains('color-popup-swatch');
      if (e.key === 'Enter' && (swatchEnter || !(tag instanceof HTMLButtonElement))) {
        e.preventDefault(); e.stopPropagation();
        if (tag === hex) { const c = parseHexColor(hex.value); if (c) setRgb(c.rgb); }
        if (swatchEnter) { const c = parseHexColor(tag.dataset.hex); if (c) setRgb(c.rgb); }
        close(false, true);
        return;
      }
      if (e.key === 'Tab') {
        const items = [...box.querySelectorAll('input, button, [tabindex="0"]')].filter((x) => !x.disabled && !x.closest('[hidden]'));
        const i = items.indexOf(tag);
        const next = items[(i + (e.shiftKey ? -1 : 1) + items.length) % items.length];
        e.preventDefault();
        next?.focus();
      }
    });
    box.addEventListener('mousedown', (e) => { if (!e.target.closest?.('input, button, [tabindex]')) e.preventDefault(); });
  }

  function drag(node, at) {
    node.addEventListener('pointerdown', (e) => {
      if (e.button) return;
      e.preventDefault();
      node.focus();
      node.setPointerCapture?.(e.pointerId);
      pop.dragging = node;
      at(e);
    });
    node.addEventListener('pointermove', (e) => { if (pop?.dragging === node) at(e); });
    const end = (e) => { if (pop?.dragging === node) { pop.dragging = null; node.releasePointerCapture?.(e.pointerId); } };
    node.addEventListener('pointerup', end);
    node.addEventListener('pointercancel', end);
  }

  function sync(source = null) {
    if (!pop) return;
    const { sv, handle, hue, hueHandle, hex, nums, fresh } = pop.parts;
    const [h, s, v] = hsv;
    if (Math.round(h * 10) !== pop.hue) {
      pop.hue = Math.round(h * 10);
      sv.style.backgroundColor = rgbHex(hsvToRgb(h, 1, 1));
    }
    handle.style.left = `${s * 100}%`;
    handle.style.top = `${(1 - v) * 100}%`;
    hueHandle.style.left = `${(h / 360) * 100}%`;
    sv.setAttribute('aria-valuenow', String(Math.round(s * 100)));
    sv.setAttribute('aria-valuetext', t('Sättigung {s} %, Helligkeit {v} %', { s: Math.round(s * 100), v: Math.round(v * 100) }));
    hue.setAttribute('aria-valuenow', String(Math.round(h)));
    hue.setAttribute('aria-valuetext', `${Math.round(h)}°`);
    fresh.style.backgroundColor = rgbHex(rgb);
    if (source !== hex) { hex.value = rgbHex(rgb); hex.classList.remove('is-invalid'); }
    nums.forEach((f, i) => { if (source !== f) f.value = String(rgb[i]); });
    const now = empty ? '' : rgbHex(rgb);
    for (const b of pop.parts.swatches ?? []) b.classList.toggle('is-selected', b.dataset.hex === now);
  }

  return {
    element, input, button,
    open,
    close,
    isOpen: () => !!pop,
    get popup() { return pop?.element ?? null; },
    get value() { return format(); },
    parsed: () => (input ? parseHexColor(input.value, { white: white() }) : { rgb: rgb.slice(), w: white() ? w : null }),
    update(next = {}) {
      if (!alive) return;
      p = { ...p, ...next };
      if (pop) close(true);
      if ('value' in next) { setFromValue(next.value); committed = format(); }
      apply();
    },
    destroy() {
      if (!alive) return;
      if (pop) { pop.ac.abort(); if (pop.frame) globalThis.cancelAnimationFrame?.(pop.frame); pop.element.remove(); pop = null; }
      alive = false;
      element.remove();
    },
  };
}

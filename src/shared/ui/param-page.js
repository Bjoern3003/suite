import { setValue, fmt, renamedText } from '../core/logic.js';
import { N_ } from '../core/i18n.js';
import { activeParamRefs } from '../core/memory.js';
import { decimalComma, floatText, floatDisplay, floatRound, floatStep, sliderStep, singleLine, keepSpaces, timeFormat, timeText, parseTime, checkboxChecked, checkboxOn,
  parseColor, colorValue, ipValue, ipText } from '../core/format.js';
import { findPage, buildPages } from '../core/model.js';
import { flatPages, multiOf, normalizeMulti, keepPage, settlePage, matchRows, refsAt, visibleShared, summaryOf, anyChanged } from '../core/multi-page.js';
import { setImageSrc } from '../platform/image-src.js';
import { runEventHandler, runCalculations, validationsOf, validateStored, VALIDATION_FAILED, VALIDATION_TIMEOUT } from '../platform/sandbox.js';
import { adoptUpdates, sameValues } from '../core/calc/script-write.js';
import { sourceOf } from '../device/source.js';
import { patternError, typeMessage, textFit, textWarning, charsetText, paramStored, zeroTerminated, effectiveCharset } from '../core/charset.js';
import { el, $ } from './dom.js';
import { createParamStand, sameNode } from './param-stand.js';
import { highlightOn } from './highlight-layer.js';
import { messageBox } from './dialog.js';
import { createParamOnline } from './param-online.js';
import { createParamApply, createFocusTarget, createClickRescue, createEffectPrep, DEVICE_LOCKED, rejectionText } from './param-apply.js';
import { createParamPending } from './param-pending.js';
import { createParamSessions } from './param-session.js';
import { createDatePicker, dayText, dayMonthText } from './date-picker.js';
import { createColorPicker, parseHexColor, rgbHex } from './color-picker.js';
import { uiSelect, labelSelect } from './ui-select.js';
import { wheelStep } from './wheel-step.js';
import { holdRepeat, holdKeys, createHolder } from './hold-repeat.js';
import { fitArrows } from './number-spinner.js';
import * as i18n from './i18n.js';

export const RADIO_MAX = 2;
const ALLOCATOR_FULL_MSG = N_('Das Modul für das Gerät „{name}“ konnte nicht aktiviert werden, da die Begrenzung der Allokatoren erreicht wurde.');

const SCRIPT_STALE = N_('Das Gerät wurde währenddessen geändert, das Ergebnis wurde nicht übernommen.');

function readOnlyText(t, val) {
  const text = String(val ?? '');
  if (t.kind === 'enum') return t.enums.find((e) => e.v === String(val))?.text ?? text;
  if (t.kind === 'float') return t.fmt ? floatDisplay(t, val, i18n.decSep()) : decimalComma(text, i18n.decSep());
  if (t.kind === 'time') return timeText(t, val, i18n.decSep());
  return t.kind === 'ip' ? ipText(t, val) : text;
}
export function readOnlyEl(t, val, mixed = false) {
  if (t.kind === 'checkbox') return null;
  if (mixed) return el('span', 'ui-readonly is-multi', { text: i18n.t('Mehrfachauswahl') });
  return el('span', 'ui-readonly', { text: readOnlyText(t, val) });
}

const putText = (e, text) => { if (e.textContent !== text) e.textContent = text; };
const titleOf = (e) => e.getAttribute('title') || e.dataset.tooltipTitle || '';
const putTitle = (e, text) => {
  if (text) { if (e.getAttribute('title') !== text) e.title = text; return; }
  e.removeAttribute('title');
  if (!('tooltipTitle' in e.dataset)) return;
  delete e.dataset.tooltipTitle;
  e.dispatchEvent(new CustomEvent('tooltip-refresh', { bubbles: true }));
};
const putChecked = (e, on) => { if (e.hasAttribute('checked') !== on) e.toggleAttribute('checked', on); if (e.checked !== on) e.checked = on; };
const UNKNOWN_TYPE = Object.freeze({ kind: 'unknown' });
const shownEl = (part) => { part?.enter?.(); return part?.el ?? null; };

const cellTitle = (label) => (label ? String(label).split(/\r?\n/).map(keepSpaces).join('\n') : false);

export function createParamPage(ctx) {
  let idPrefix = 'p_';
  const sideSetters = { main: new Map(), split: new Map() };
  const drawnButtons = { main: [], split: [] };
  const syncButtons = (st) => { for (const list of Object.values(drawnButtons)) for (const x of list) if (x.st === st) x.b.disabled = !x.free || !!st.scriptRun; };
  function sideSetter(ref) {
    const e = sideSetters[ctx.activeArea?.() === 'split' ? 'split' : 'main'].get(ref);
    return e && !e.locked ? e.set : null;
  }
  const drawnRows = { main: new Set(), split: new Set() };
  let drawPage = null;
  let hlArea = 'main';
  let inTable = false;
  const colorRecent = [];
  const inputSeq = new WeakMap();
  let multi = null;
  const pending = createParamPending(ctx, createParamSessions(ctx, { redrawOf, showValues, prior: (states) => pending.prior(states) }));
  const vis = (nodes) => (multi ? visibleShared(multi, ctx.S.values, nodes) : ctx.visible(nodes));

  function checkText(ctrl, t, ref, st = ctx.S) {
    if (t.kind !== 'text' || !t.size) return null;
    const max = Math.floor(t.size / 8);
    const cs = ctx.charsetOf ? ctx.charsetOf(st) : effectiveCharset(st.model);
    const label = charsetText(cs, i18n.t);
    const stored = paramStored(st.model, ref);
    const zeroTerminate = zeroTerminated(st.model);
    const fit = textFit(ctrl.value, max, cs.charset, { stored, zeroTerminate });
    const info = stored ? i18n.t('{used} von {max} Byte, {charset}', { used: fit.bytes, max: fit.max, charset: label })
      : i18n.t('{used} von {max} Zeichen', { used: fit.bytes, max: fit.max });
    const warning = textWarning(ctrl.value, max, cs.charset, { t: i18n.t, label, stored, zeroTerminate });
    ctrl.classList.toggle('is-warning', !!warning);
    putTitle(ctrl, !warning ? info : fit.overflow ? warning : `${warning}\n${info}`);
    const box = ctrl.parentElement;
    if (box) {
      let icon = box.querySelector(':scope > .param-warning');
      if (warning && !icon) {
        icon = el('span', 'ui-icon mdi mdi-alert param-warning', { role: 'img' });
        ctrl.after(icon);
      }
      if (icon && !warning) icon.remove();
      else if (icon && icon.title !== warning) { icon.title = warning; icon.setAttribute('aria-label', warning); }
    }
    return warning;
  }

  function putField(input, text, { write = null, attr = true } = {}) {
    if (attr && input.defaultValue !== text) input.defaultValue = text;
    if (!dropTyped && pending.keeps(input, text)) return true;
    if (write || input.value !== text) {
      const at = input === input.ownerDocument.activeElement ? [input.selectionStart, input.selectionEnd, input.selectionDirection] : null;
      if (write) write(); else input.value = text;
      if (at) input.setSelectionRange(at[0], at[1], at[2] ?? undefined);
    }
    pending.redrawn(input);
    return false;
  }

  function controlFor(p, t, ref, id, val, ro, set, mixed = false, vals = null, st = ctx.S, field = null) {
    const MULTI = i18n.t('Mehrfachauswahl');
    const multiCls = mixed ? ' is-multi' : '';
    const onRead = (fn) => { if (field) field.read = fn; };
    const onSync = (fn) => { if (field) field.sync = (v) => { const old = val; val = v; return fn(old) !== false; }; };
    const syncText = (ctrl, opts) => {
      const typed = putField(ctrl, String(val), opts);
      if (!typed) { ctrl.setCustomValidity(''); if (!t.size) putTitle(ctrl, ''); }
      checkText(ctrl, t, ref, st);
      if (typed) patternMark(ctrl, t, st);
    };
    switch (t.kind) {
      case 'enum': {
        const enums = t.enums;
        if (t.ui !== 'DropDown' && enums.length <= RADIO_MAX) {
          const g = el('div', 'ui-radio-group', { role: 'radiogroup', id });
          for (const e of enums) {
            const r = el('input', '', { type: 'radio', name: id, value: e.v, checked: !mixed && e.v === val, disabled: ro });
            r.addEventListener('change', () => set(e.v));
            g.append(el('label', 'ui-radio', {}, r, ctx.iconEl(e.icon), el('span', '', { text: singleLine(e.text) })));
          }
          const radios = [...g.querySelectorAll('input')];
          onSync(() => { for (const r of radios) putChecked(r, r.value === val); });
          return g;
        }
        const listNow = () => enums.map((e) => ({ value: e.v, label: singleLine(e.text), selected: !mixed && e.v === val,
          ...(e.icon && { icon: () => ctx.iconEl(e.icon), align: e.align || 'Left' }) }));
        const options = () => (!mixed && !enums.some((e) => e.v === val) ? [{ value: val, label: '', hidden: true, selected: true }, ...listNow()] : listNow());
        const s = uiSelect('ui-select', { id, disabled: ro }, options(), mixed ? { placeholder: MULTI } : {});
        s.addEventListener('change', () => set(s.value));
        onSync(() => { if (s.value !== val) s.setOptions(options()); });
        return s;
      }
      case 'checkbox': {
        const c = el('input', 'ui-checkbox', { type: 'checkbox', id, checked: !mixed && checkboxChecked(val), disabled: ro });
        c.indeterminate = mixed;
        c.addEventListener('change', () => set(c.checked ? checkboxOn(t) : '0'));
        onSync(() => putChecked(c, checkboxChecked(val)));
        return c;
      }
      case 'number': case 'float': {
        const big = t.kind === 'number' && t.size > 53;
        const intOf = (raw) => { const m = /^\s*([+-]?\d+)(?:[.,]\d*)?\s*$/.exec(String(raw)); return m ? BigInt(m[1]) : null; };
        const clampBig = (raw) => {
          const bits = BigInt(Math.min(Math.trunc(t.size), 128));
          let lo = t.signed ? -(1n << (bits - 1n)) : 0n;
          let hi = t.signed ? (1n << (bits - 1n)) - 1n : (1n << bits) - 1n;
          if (Number.isSafeInteger(t.min) && BigInt(t.min) > lo) lo = BigInt(t.min);
          if (Number.isSafeInteger(t.max) && BigInt(t.max) < hi) hi = BigInt(t.max);
          let n = raw === '' ? null : intOf(raw);
          n ??= intOf(p.value) ?? 0n;
          return String(n < lo ? lo : n > hi ? hi : n);
        };
        const clamp = (raw) => {
          if (big) return clampBig(raw);
          let n = Number(String(raw).replace(',', '.'));
          if (raw === '' || Number.isNaN(n)) n = Number(p.value) || 0;
          if (Number.isFinite(t.min)) n = Math.max(t.min, n);
          if (Number.isFinite(t.max)) n = Math.min(t.max, n);
          if (t.kind === 'number') n = Math.round(n);
          else n = floatRound(n, t.fmt, p.value);
          return String(n);
        };
        const rangeText = (v) => (t.kind === 'float' ? floatText(v, i18n.decSep()) : String(v));
        const range = Number.isFinite(t.min) && Number.isFinite(t.max) ? `${rangeText(t.min)} … ${rangeText(t.max)}` : false;
        const parsed = (raw) => {
          const txt = String(raw).trim().replace(',', '.');
          if (t.kind === 'number' && !/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(txt)) return null;
          return txt === '' || Number.isNaN(Number(txt)) ? null : Number(txt);
        };
        const multiRow = mixed || !!vals;
        const commit = (inp, raw, back) => {
          if ((multiRow || raw !== '') && parsed(raw) === null) { inp.value = mixed ? '' : back; return; }
          set(clamp(raw));
        };
        const inside = (raw) => { const n = parsed(raw); return n !== null && !(n < t.min) && !(n > t.max) && (!big || String(intOf(raw)) === clampBig(raw)); };
        onRead((raw) => ((multiRow || raw !== '') && parsed(raw) === null ? null : { v: clamp(raw), draft: inside(raw) }));
        const wireSteps = (inp, up, down, { next, text, atEnd }) => {
          const show = (raw) => {
            const [from, till] = [inp.selectionStart, inp.selectionEnd];
            inp.value = text(raw);
            if (inp === inp.ownerDocument.activeElement) inp.setSelectionRange(from, till);
            const ends = [[up, atEnd(raw, 1)], [down, atEnd(raw, -1)]];
            if (ends.some(([b, end]) => end && b === b.ownerDocument.activeElement)) inp.focus({ preventScroll: true });
            for (const [b, end] of ends) b.disabled = ro || end;
          };
          if (field) field.show = show;
          const step = (dir, held = false) => {
            if (ro) return false;
            const to = next(dir);
            if (inp.value === text(to)) return false;
            show(to);
            if (field) pending.step(field, to, held); else set(to);
            return true;
          };
          const released = { onEnd: () => { if (field) pending.release(field); }, holder: createHolder() };
          holdRepeat(up, (held) => step(1, held), released);
          holdRepeat(down, (held) => step(-1, held), released);
          holdKeys(inp, (dir, held) => step(dir, held), released);
          wheelStep(inp, { step: (dir) => step(dir), enabled: () => !ro });
        };
        if (t.ui === 'Slider') {
          const wrap = el('div', 'ui-slider');
          const fl = t.kind === 'float';
          const sstep = fl ? (t.step ? Math.abs(t.step) : sliderStep(t)) || 0.01 : t.step || 1;
          const shownOf = (v) => (fl ? floatDisplay(t, v, i18n.decSep()) : v);
          const r = el('input', 'ui-range', { type: 'range', id, min: t.min, max: t.max, step: sstep, value: val, disabled: ro });
          const out = el('output', 'ui-slider-value', { for: id, text: mixed ? MULTI : shownOf(val) });
          let moving = false;
          r.addEventListener('input', () => { moving = true; out.textContent = shownOf(r.value); });
          r.addEventListener('change', () => { moving = false; set(clamp(r.value)); });
          onSync((old) => {
            if (r.getAttribute('value') !== String(val)) r.setAttribute('value', val);
            if (moving && old === val) return;
            moving = false;
            if (r.value !== String(val)) r.value = val;
            putText(out, String(shownOf(val)));
          });
          wrap.append(r, out);
          return wrap;
        }
        if (t.kind === 'float') {
          const shown = () => floatText(val, i18n.decSep());
          const stepped = Number.isFinite(t.step) && t.step !== 0;
          const i = el('input', (stepped ? 'ui-input ui-number ui-float' : 'ui-input ui-float') + multiCls, { type: 'text', inputmode: 'decimal', id, value: mixed ? '' : shown(), disabled: ro, title: range, placeholder: mixed ? MULTI : false });
          i.addEventListener('change', () => commit(i, i.value, shown()));
          onSync(() => { putField(i, shown()); });
          if (!stepped) return i;
          const fbox = el('div', 'ui-updown' + (ro ? ' is-disabled' : ''));
          const fup = el('button', 'ui-updown-btn ui-updown-up', { type: 'button', tabindex: '-1', disabled: ro || (!mixed && Number(val) >= t.max), 'aria-label': i18n.t('Erhöhen') });
          const fdown = el('button', 'ui-updown-btn ui-updown-down', { type: 'button', tabindex: '-1', disabled: ro || (!mixed && Number(val) <= t.min), 'aria-label': i18n.t('Verringern') });
          wireSteps(i, fup, fdown, {
            next: (dir) => {
              const from = i.value === '' ? (mixed ? Number(val) : 0) : (parsed(i.value) ?? Number(val));
              return clamp(String(floatStep(from, dir, t.step, { min: t.min, max: t.max, standard: Number(p.value) || 0 })));
            },
            text: (v) => floatText(v, i18n.decSep()),
            atEnd: (v, dir) => (dir > 0 ? Number(v) >= t.max : Number(v) <= t.min),
          });
          onSync(() => { putField(i, shown()); fup.disabled = ro || Number(val) >= t.max; fdown.disabled = ro || Number(val) <= t.min; });
          fbox.append(i, el('span', 'ui-updown-btns', {}, fup, fdown));
          fitArrows(fbox, i, () => [t.min, t.max].filter(Number.isFinite).map((v) => floatText(v, i18n.decSep())));
          return fbox;
        }
        const box = el('div', 'ui-updown' + (ro ? ' is-disabled' : ''));
        const i = el('input', 'ui-input ui-number' + multiCls, { type: 'text', inputmode: 'numeric', id, value: mixed ? '' : val, disabled: ro, title: range, placeholder: mixed ? MULTI : false });
        const next = (dir) => {
          if (big) {
            const cur = intOf(val) ?? 0n;
            const from = i.value === '' ? (mixed ? cur : 0n) : (intOf(i.value) ?? cur);
            return clamp(String(from + BigInt(dir) * BigInt(Math.max(1, Math.trunc(t.step || 1)))));
          }
          const from = i.value === '' ? (mixed ? Number(val) : 0) : (parsed(i.value) ?? Number(val));
          return clamp(String(from + dir * (t.step || 1)));
        };
        const atEnd = (v, dir) => (big ? clampBig(String((intOf(v) ?? 0n) + BigInt(dir))) === String(v) : dir > 0 ? Number(v) >= t.max : Number(v) <= t.min);
        const up = el('button', 'ui-updown-btn ui-updown-up', { type: 'button', tabindex: '-1', disabled: ro || (!mixed && atEnd(val, 1)), 'aria-label': i18n.t('Erhöhen') });
        const down = el('button', 'ui-updown-btn ui-updown-down', { type: 'button', tabindex: '-1', disabled: ro || (!mixed && atEnd(val, -1)), 'aria-label': i18n.t('Verringern') });
        i.addEventListener('change', () => commit(i, i.value, String(val)));
        wireSteps(i, up, down, { next, text: String, atEnd });
        onSync(() => { putField(i, String(val)); up.disabled = ro || atEnd(val, 1); down.disabled = ro || atEnd(val, -1); });
        box.append(i, el('span', 'ui-updown-btns', {}, up, down));
        fitArrows(box, i, () => [t.min, t.max].filter((v) => v !== undefined && v !== null && v !== '' && !Number.isNaN(v)).map(String));
        return box;
      }
      case 'time': {
        const shown = (v) => timeText(t, v, i18n.decSep());
        const range = Number.isFinite(t.min) && Number.isFinite(t.max) ? `${shown(t.min)} … ${shown(t.max)}` : false;
        const i = el('input', 'ui-input ui-time' + multiCls, { type: 'text', id, value: mixed ? '' : shown(val), disabled: ro, placeholder: mixed ? MULTI : timeFormat(t, i18n.decSep()).suffix, title: range });
        i.addEventListener('change', () => {
          const cur = st.values[ref] ?? '';
          let n = parseTime(t, i.value);
          if (n === null) { i.value = mixed ? '' : shown(cur); return; }
          if (Number.isFinite(t.min)) n = Math.max(t.min, n);
          if (Number.isFinite(t.max)) n = Math.min(t.max, n);
          if (mixed || String(n) !== cur) set(String(n));
          else i.value = shown(cur);
        });
        onRead((raw) => {
          const n = parseTime(t, raw);
          if (n === null) return null;
          const lo = Number.isFinite(t.min) ? Math.max(t.min, n) : n;
          const v = Number.isFinite(t.max) ? Math.min(t.max, lo) : lo;
          return { v: String(v), draft: raw.trim() !== '' && v === n };
        });
        onSync(() => { putField(i, shown(val)); });
        return i;
      }
      case 'date': {
        const dp = createDatePicker(null, { id, value: mixed ? '' : val, noYear: !!t.noYear, disabled: ro, inputClass: 'ui-date', commitOnChange: true, ...(mixed ? { placeholder: MULTI } : {}),
          onChange: (day) => { if (mixed || st.values[ref] !== day) set(day); }, onClose: () => { if (field) pending.closed(field); } });
        if (field) field.popup = dp.isOpen;
        onRead((raw) => { const v = dp.read(raw); return v === null || (mixed && v === '') ? null : { v, draft: v !== '' }; });
        onSync((old) => {
          if (dp.isOpen() && old === val) return;
          const text = t.noYear ? dayMonthText(val) : dayText(val);
          putField(dp.input, text, { attr: false, write: dp.value !== val || dp.input.value !== text ? () => dp.update({ value: val }) : null });
        });
        return dp.element;
      }
      case 'ip': {
        const v6 = t.version === 'IPv6';
        const i = el('input', 'ui-input ui-ip' + multiCls, { type: 'text', id, value: mixed ? '' : ipText(t, val), disabled: ro, placeholder: mixed ? MULTI : v6 ? '::' : '0.0.0.0', spellcheck: 'false' });
        const invalid = typeMessage(st.model, t) || (v6 ? i18n.t('Ungültige IPv6-Adresse (z. B. 2001:db8::1)') : i18n.t('Ungültige IPv4-Adresse (z. B. 192.168.1.1)'));
        const mark = (msg) => { i.setCustomValidity(msg); putTitle(i, msg); };
        const check = () => mark(i.value.trim() !== '' && ipValue(t, i.value) === null ? invalid : '');
        check();
        i.addEventListener('input', check);
        i.addEventListener('change', () => {
          if (mixed && i.value.trim() === '') { mark(''); return; }
          const v = ipValue(t, i.value);
          if (v === null) { mark(invalid); return; }
          mark('');
          if (mixed || st.values[ref] !== v) set(v);
          else i.value = ipText(t, v);
        });
        onRead((raw) => { if (mixed && raw.trim() === '') return null; const v = ipValue(t, raw); return v === null ? { bad: true } : { v, draft: true }; });
        onSync(() => { putField(i, ipText(t, val)); check(); });
        return i;
      }
      case 'color': {
        const c = parseColor(val);
        const mixRgb = mixed && new Set((vals ?? [val]).map((x) => parseColor(x).rgb.toLowerCase())).size > 1;
        const save = (rgb) => {
          if (orphaned(picker.element, st)) return;
          if (mixed) {
            if (!rgb) return;
            set((r) => colorValue(st.values[r] ?? '', rgb));
            return;
          }
          const cur = st.values[ref] ?? '';
          const v = colorValue(cur, rgb);
          if (v !== cur) set(v);
        };
        const picker = createColorPicker(null, { id, value: c.rgb, empty: mixRgb, disabled: ro, ...(mixRgb ? { placeholder: MULTI } : {}), inputClass: 'ui-color', recent: colorRecent, inputTitle: i18n.t('Farbwert als Hexcode (#RRGGBB)'),
          ariaLabel: i18n.t('Hexcode'), onChange: (hex) => save(hex.toLowerCase()) });
        onRead((raw, values) => {
          const hex = parseHexColor(raw);
          if (!hex) return null;
          const rgb = rgbHex(hex.rgb).toLowerCase();
          return { v: mixed ? (r) => colorValue(values[r] ?? '', rgb) : colorValue(values[ref] ?? '', rgb), draft: /^\s*#?[0-9a-f]{6}\s*$/i.test(raw) };
        });
        onSync((old) => {
          if (picker.isOpen() && old === val) return;
          const { rgb } = parseColor(val);
          const text = rgb.toUpperCase();
          putField(picker.input, text, { attr: false, write: picker.value !== text || picker.input.value !== text ? () => picker.update({ value: rgb }) : null });
        });
        return el('div', 'ui-color-rgbw', {}, picker.element);
      }
      case 'picture': {
        if (!t.ref) return null;
        const img = el('img', `picture picture--${(t.align || 'left').toLowerCase()}`, { alt: '' });
        setImageSrc(img, sourceOf(ctx.config?.api, ctx.S)?.baggage?.(ctx.S.pid, ctx.S.appId, t.ref));
        return img;
      }
      case 'none':
        return null;
      default: {
        const readText = (raw) => (t.pattern && patternError(t, raw, st.model, '-') ? { bad: true } : { v: raw, draft: true });
        if (!mixed && /\n/.test(val)) {
          const lines = String(val).split(/\n/).length;
          const a = el('textarea', 'ui-input ui-text ui-textarea', { id, rows: lines, disabled: ro, spellcheck: 'false' });
          a.value = String(val);
          const fit = () => { const n = a.value.split('\n').length; a.style.height = n > 1 ? `${n * 16 + 8}px` : '24px'; };
          a.wrap = 'off';
          a.style.whiteSpace = 'pre';
          fit();
          a.addEventListener('input', fit);
          a.addEventListener('keydown', (e) => { if (e.key === 'Enter') e.preventDefault(); });
          a.addEventListener('change', () => { if (patternMark(a, t, st)) return; checkText(a, t, ref, st); if (mixed || st.values[ref] !== a.value) set(a.value); });
          checkText(a, t, ref, st);
          onRead(readText);
          onSync(() => {
            if (!/\n/.test(val) && !pending.typing(a)) return false;
            const rows = String(val).split(/\n/).length;
            if (a.rows !== rows) a.rows = rows;
            syncText(a, { attr: false });
            fit();
          });
          return a;
        }
        const i = el('input', 'ui-input ui-text' + multiCls, { type: 'text', id, value: mixed ? '' : val, disabled: ro, placeholder: mixed ? MULTI : false });
        let start = i.value;
        if (mixed) i.addEventListener('keydown', (e) => { if (e.key === 'Escape') i.value = ''; });
        i.addEventListener('change', () => {
          if (mixed && i.value === start) return;
          if (patternMark(i, t, st)) return;
          checkText(i, t, ref, st);
          start = i.value;
          if (mixed || st.values[ref] !== i.value) set(i.value);
        });
        i.addEventListener('input', () => patternMark(i, t, st));
        checkText(i, t, ref, st);
        onRead((raw) => (mixed && raw === '' ? null : readText(raw)));
        onSync(() => { if (/\n/.test(val)) return false; syncText(i); });
        return i;
      }
    }
  }

  function patternMark(ctrl, t, st) {
    const msg = t.pattern ? patternError(t, ctrl.value, st.model, i18n.t('Eingabewert entspricht nicht dem angegebenen Format')) : '';
    ctrl.setCustomValidity(msg);
    if (msg) ctrl.title = msg;
    return !!msg;
  }

  const messageText = (m) => (m === VALIDATION_FAILED || m === VALIDATION_TIMEOUT ? i18n.t(m) : m);
  async function rejectValue(message, st = ctx.S) {
    redrawOf(st, false, false);
    await messageBox(messageText(message), { title: i18n.t('Parameter Validation'), kind: 'error' });
  }
  async function rejectOverflow(st) {
    redrawOf(st, false, false);
    await messageBox(i18n.t(ALLOCATOR_FULL_MSG, { name: ctx.deviceName?.(st) ?? '' }), { title: i18n.t('Setzen des Parameterwerts fehlgeschlagen'), kind: 'error' });
  }

  const validityKey = (st, v) => [v.id, ...v.refs.map((r) => st.values[r.ref] ?? st.model.params[r.ref]?.value ?? '')].join('\u0001');
  function validityMessage(ref, st = ctx.S) {
    if (!st?.model) return '';
    for (const v of validationsOf(st.model, ref)) {
      const m = st.validity?.get(validityKey(st, v));
      if (m) return messageText(m);
    }
    return '';
  }
  function markInvalid(row, message) {
    const box = row.querySelector(':scope > .param-value');
    if (!box) return;
    row.classList.toggle('is-invalid', !!message);
    const ctrl = box.querySelector(':scope > :is(.ui-input, .ui-select, .ui-updown, .ui-radio-group, .ui-checkbox, .ui-slider, .ui-color-rgbw, .ui-readonly)')
      ?? box.querySelector(':scope > :not(.param-suffix, .param-icon, .param-warning, .param-invalid)');
    if (ctrl) {
      ctrl.classList.toggle('is-invalid', !!message);
      if (message) {
        if (!('validTitle' in ctrl.dataset)) ctrl.dataset.validTitle = titleOf(ctrl);
        ctrl.title = message;
        ctrl.setAttribute('aria-invalid', 'true');
      } else if ('validTitle' in ctrl.dataset) {
        putTitle(ctrl, ctrl.dataset.validTitle);
        delete ctrl.dataset.validTitle;
        ctrl.removeAttribute('aria-invalid');
      }
    }
    let icon = box.querySelector(':scope > .param-invalid');
    if (message && !icon) {
      icon = el('span', 'ui-icon mdi mdi-alert-circle param-invalid', { role: 'img' });
      (ctrl ?? box.lastChild)?.after(icon);
    }
    if (icon && !message) icon.remove();
    else if (icon) { icon.title = message; icon.setAttribute('aria-label', message); }
  }
  function paintValidity() {
    const st = ctx.S;
    if (!st?.model?.validations?.length) return;
    for (const host of ctx.areaHosts?.() ?? [document]) {
      host.querySelectorAll('.param[data-ref]').forEach((row) => {
        const rs = (row.dataset.refs ?? row.dataset.ref).split(' ');
        if (rs.some((r) => validationsOf(st.model, r).length)) markInvalid(row, rs.map((r) => validityMessage(r, st)).find(Boolean) ?? '');
      });
    }
  }
  async function checkValidity(st = ctx.S) {
    if (!st?.model?.validations?.length || !st.model.script) return;
    const todo = st.model.validations.filter((v) => !st.validity?.has(validityKey(st, v)));
    if (!todo.length) return;
    const keys = new Map(todo.map((v) => [v, validityKey(st, v)]));
    const res = await validateStored(st.model, st.values, todo);
    st.validity ??= new Map();
    let invalid = false;
    for (const [v, key] of keys) { const m = res.get(v.id) ?? ''; st.validity.set(key, m); if (m) invalid = true; }
    if (st !== ctx.S) return;
    paintValidity();
    if (invalid || todo.length < st.model.validations.length) ctx.refreshProps?.();
  }

  function tprLive(e, raw, tpr, mode = 'text') {
    if (!tpr) return e;
    e.dataset.tpr = tpr;
    if (mode !== 'text') e.dataset.tprMode = mode;
    ctx.memo.tprRaw.set(e, raw);
    return e;
  }

  let dropTyped = false;
  const focusTarget = createFocusTarget(globalThis.document);
  const clickRescue = createClickRescue();
  function redraw() {
    ctx.render(true);
    ctx.refreshProps?.();
  }
  function shownOf(st) {
    const a = st.prj ? ctx.deviceAreas?.(st) : null;
    const upper = !!st.prj && ctx.view === 'device' && !!a?.main;
    return { upper, lower: !upper && !!a?.split };
  }
  function orphaned(el, st) {
    if (el?.isConnected || st === ctx.S || ctx.tabs?.some((tb) => tb.state === st)) return false;
    const { upper, lower } = shownOf(st);
    return !upper && !lower;
  }
  function redrawOf(st, verwerfen = false, changed = undefined) {
    dropTyped = verwerfen;
    try { redrawNow(st, changed); } finally { dropTyped = false; }
    if (verwerfen) focusTarget.apply();
  }
  function redrawNow(st, changed) {
    ctx.syncModel?.(st);
    if (st === ctx.S) {
      if (changed) ctx.scheduleSave?.(st, { changed });
      redraw();
      return;
    }
    const { upper, lower } = shownOf(st);
    if (upper || lower) {
      if (ctx.repaintDevice) ctx.repaintDevice(st, upper ? null : 'split');
      else {
        const prev = ctx.S;
        ctx.S = st;
        try { if (upper) ctx.render(true); else ctx.render(true, 'split', 'split'); } finally { ctx.S = prev; }
      }
    }
    if (changed !== false) ctx.scheduleSave?.(st);
  }
  function showValues(groups, marks, { props = true } = {}) {
    const hit = (d) => d.refs.some((r, i) => groups.some((g) => g.st === d.states[i] && g.rs.includes(r)));
    for (const [area, rows] of Object.entries(drawnRows)) for (const d of [...rows]) if (d.row.isConnected && hit(d)) redrawRow(d, area);
    for (const { st } of groups) ctx.patchDevice(st, marks.has(st));
    if (props && groups.some((g) => g.st === ctx.S)) ctx.refreshProps?.();
  }
  function redrawRow(d, area) {
    const host = d.row.parentElement;
    drawing({ st: d.st, area, table: d.table, match: d.match, page: d.page }, () => {
      if (d.refresh?.(d.item)) { d.enter(); return; }
      const art = host.closest('article');
      if (stand.holds(art)) { renderParamsContent(art.parentElement, area); return; }
      const restoreFocus = focusKeep(host);
      pending.drawing(host, () => { drawnRows[area].delete(d); d.row.replaceWith(shownEl(paramPart(d.item, d.inCell))); nameRadios(art ?? host); }, restoreFocus);
    });
  }
  function drawing({ st, area, table = false, match = null, page = null }, fn) {
    const was = { S: ctx.S, idPrefix, hlArea, inTable, multi, drawPage };
    if (ctx.S !== st) ctx.S = st;
    [idPrefix, hlArea, inTable, multi, drawPage] = [area === 'split' ? 's_' : 'p_', area, table, match, page];
    try { return fn(); } finally {
      if (ctx.S !== was.S) ctx.S = was.S;
      ({ idPrefix, hlArea, inTable, multi, drawPage } = was);
    }
  }
  const onlineUi = createParamOnline(ctx, { redrawOf });

  const paramApply = createParamApply(ctx, { redrawOf, showValues, recalc, orphaned, rejectValue, rejectOverflow, paintValidity, validityKey, inputSeq });

  const effectPrep = createEffectPrep((st) => st === ctx.S || !!ctx.tabs?.some((tb) => tb.state === st));

  function paramPart(item, inCell) {
    const ref = item.ref;
    const stR = ctx.S;
    const areaR = hlArea;
    const pageR = drawPage;
    const p = ctx.S.model.params[ref];
    if (!p || p.access === 'None') return null;
    const t = ctx.S.model.types[p.type] ?? UNKNOWN_TYPE;
    if (t.kind === 'raw') return null;
    const id = idPrefix + ref;
    const refs = multi ? refsAt(multi, item) : [ref];
    const stateList = multi ? multi.pages.map((m) => m.st ?? stR) : null;
    const valuesNow = () => stateList?.map((s) => s.values) ?? null;
    const valuesList = valuesNow();
    const cross = !!stateList && new Set(stateList).size > 1;
    const group = refs.length > 1 ? summaryOf(ctx.S.values, refs, ctx.S.model, valuesList) : null;
    const vals = refs.length > 1 ? refs.map((r, i) => (valuesList?.[i] ?? ctx.S.values)[r] ?? '') : null;
    const mixed = !!group?.mixed;
    let val = ctx.S.values[ref] ?? '';
    const validated = refs.some((r) => validationsOf(ctx.S.model, r).length > 0);
    const ro = refs.some((r) => ctx.S.model.params[r]?.access === 'Read');
    const lockOf = (s) => !!s.readonly || !!s.busy || !!s.onlineRun;
    const locked = lockOf(ctx.S);
    const a = paramApply.forParam({ st: stR, ref, refs, area: areaR, page: pageR, pageList: multi ? multi.pages.map((m) => m.id) : null, valuesNow, stateList, cross, validated, label: () => label, ctrl: () => ctrl });
    const states = cross ? [...new Set(stateList)] : [stR];
    const multiRow = !!multi;
    const set = (v) => {
      if (!stR.model) return undefined;
      const ended = pending.take(field, v);
      if (ended) return ended.p;
      pending.sent(field.input);
      const p = a.set(v);
      pending.note(states, p);
      return p;
    };
    const field = { id, key: refs.join(' '), st: stR, states, ref, refs, mixed, input: null, unit: null, set, apply: a, show: () => {}, sync: () => true, settle };
    const side = { set: (v) => (mixed || stR.values[ref] !== v ? set(v) : undefined), locked: ro || locked };
    const asText = ro && t.kind !== 'picture' && t.kind !== 'none';
    const ctrl = asText ? readOnlyEl(t, val, mixed) : controlFor(p, t, ref, id, val, ro || locked, set, mixed, vals, stR, field);
    if (asText && ctrl) field.sync = (v) => { putText(ctrl, readOnlyText(t, v)); return true; };
    const isTextCtrl = t.kind === 'text' && ctrl && /^(INPUT|TEXTAREA)$/.test(ctrl.tagName);
    if (isTextCtrl) ctrl.addEventListener('input', () => checkText(ctrl, t, ref, stR));
    const focusable = ctrl && (/^(INPUT|TEXTAREA)$/.test(ctrl.tagName) || ctrl.classList?.contains('ui-sel') ? ctrl : ctrl.querySelector?.('input, .ui-sel'));
    let label = fmt(ctx.S.model, ctx.S.values, p.text, p.tpr);
    const isChanged = () => highlightOn(ctx, hlArea) && anyChanged(ctx.S.model, ctx.S.defaults, ctx.S.values, refs, valuesList);

    const cls = ['param', `param--${t.kind}`];
    if (inCell) cls.push('param--cell');
    if (ro) cls.push('is-readonly');
    if (isChanged()) cls.push('is-changed');
    if (t.kind === 'picture' || (t.kind === 'none' && !ctrl)) cls.push('param--static');
    const wrap = el('div', cls.join(' '), {
      'data-ref': ref, 'data-name': p.name, 'data-access': p.access, 'data-indent': item.indent || false,
      title: inCell ? cellTitle(label) : false,
    });
    if (item.indent) wrap.style.setProperty('--indent', item.indent);
    if (item.help) wrap.dataset.help = item.help;
    if (mixed) wrap.dataset.mixed = '1';
    if (refs.length > 1) wrap.dataset.refs = refs.join(' ');

    let caption = null;
    if (!inCell) {
      const isSel = !!focusable?.classList?.contains('ui-sel');
      const lab = el('label', 'param-label', { for: focusable && focusable.type !== 'radio' && !isSel ? id : false });
      if (isSel) labelSelect(lab, focusable);
      const ic = ctx.iconEl(item.icon, 'param-icon');
      if (ic) lab.append(ic);
      caption = tprLive(el('span', 'param-text', { text: label }), p.text, p.tpr);
      lab.append(caption);
      wrap.append(lab);
    } else {
      tprLive(wrap, p.text, p.tpr, 'title');
    }
    const valueBox = el('div', 'param-value');
    if (inCell && item.icon) valueBox.append(ctx.iconEl(item.icon, 'param-icon'));
    if (ctrl) valueBox.append(ctrl);
    if (isTextCtrl) checkText(ctrl, t, ref);
    if (t.kind === 'time' && !(inCell && inTable)) valueBox.append(el('span', 'param-suffix param-suffix--format', { text: timeFormat(t, i18n.decSep()).suffix }));
    if (p.suffix) valueBox.append(el('span', 'param-suffix', { text: singleLine(p.suffix) }));
    wrap.append(valueBox);
    const typeable = !ro && !locked && focusable && (focusable.tagName === 'TEXTAREA' || (focusable.tagName === 'INPUT' && focusable.type === 'text'));
    if (typeable) { Object.assign(field, { input: focusable, unit: ctrl }); pending.attach(field, wrap); }
    if (validated) markInvalid(wrap, refs.map((r) => validityMessage(r)).find(Boolean) ?? '');
    paintRejected();

    function paintRejected() {
      if (!ctrl) return;
      const e = stR.calcRejected?.get?.(ref);
      const own = ctrl.dataset.rejected === '1';
      if (e) {
        if (!own && 'validTitle' in ctrl.dataset) return;
        if (!own || !('validTitle' in ctrl.dataset)) ctrl.dataset.validTitle = titleOf(ctrl);
        ctrl.dataset.rejected = '1';
        ctrl.classList.add('is-invalid');
        putTitle(ctrl, rejectionText(i18n.t, e));
        ctrl.setAttribute('aria-invalid', 'true');
      } else if (own) {
        delete ctrl.dataset.rejected;
        ctrl.classList.remove('is-invalid');
        ctrl.removeAttribute('aria-invalid');
        if ('validTitle' in ctrl.dataset) { putTitle(ctrl, ctrl.dataset.validTitle); delete ctrl.dataset.validTitle; }
      }
    }

    function refresh(next) {
      const { model, values } = stR;
      if (lockOf(stR) !== locked || !sameNode(model.params[ref], p) || !sameNode(model.types[p.type] ?? UNKNOWN_TYPE, t) || !sameNode(next, item) || (validationsOf(model, ref).length > 0) !== validated) return false;
      d.item = item = next;
      val = values[ref] ?? '';
      const marked = !!ctrl && 'validTitle' in ctrl.dataset;
      const message = marked ? titleOf(ctrl) : '';
      if (marked) putTitle(ctrl, ctrl.dataset.validTitle);
      const ok = field.sync(val);
      if (marked) { ctrl.dataset.validTitle = titleOf(ctrl); ctrl.title = message; }
      if (!ok) return false;
      if (validated) markInvalid(wrap, validityMessage(ref, stR));
      paintRejected();
      label = fmt(model, values, p.text, p.tpr);
      if (caption) putText(caption, label); else putTitle(wrap, cellTitle(label));
      wrap.classList.toggle('is-changed', isChanged());
      return true;
    }
    const pane = areaR === 'split' ? 'split' : 'main';
    function settle() { if (wrap.isConnected && (!multiRow || field.input.value !== pending.shown(field.input))) redrawRow(d, pane); }
    function enter() {
      sideSetters[pane].set(ref, side);
      if (typeable) pending.adopt(field);
      drawnRows[pane].add(d);
    }
    const d = { row: wrap, item, inCell, table: inTable, match: multi, page: pageR, st: stR, refs, states: stateList ?? [stR], refresh: multiRow ? null : refresh, enter };
    return { el: wrap, refresh, enter };
  }

  function separatorPart(n) {
    if (n.access === 'None') return null;
    const hint = (n.hint || 'text').toLowerCase();
    if (hint === 'horizontalruler') return { el: el('hr', 'separator separator--horizontalruler', { 'data-help': n.help || false }), refresh: (next) => sameNode(next, n) };
    const sep = el('div', `separator separator--${hint}`, { 'data-id': n.id, 'data-help': n.help || false });
    const ic = ctx.iconEl(n.icon) ?? (hint === 'information' ? ctx.iconEl('information') : hint === 'error' ? ctx.iconEl('alert-circle') : null);
    if (ic) sep.append(ic);
    const textNow = () => { const raw = renamedText(ctx.S.model, ctx.S.values, n); return [raw, fmt(ctx.S.model, ctx.S.values, raw, n.tpr)]; };
    const [raw, shown] = textNow();
    const text = tprLive(el('span', 'separator-text', { text: shown }), raw, n.tpr);
    sep.append(text);
    const refresh = (next) => {
      if (!sameNode(next, n)) return false;
      const [r, s] = textNow();
      putText(text, s);
      if (n.tpr) ctx.memo.tprRaw.set(text, r);
      return true;
    };
    return { el: sep, refresh };
  }

  function buttonPart(n) {
    const online = !!n.online && n.online !== 'None';
    const st = ctx.S;
    const live = { b: null, st, free: false };
    const gateNow = () => {
      const locked = !!st.readonly || (!!st.busy && !online) || !!multi;
      const why = online ? onlineUi.gate(n, locked) : null;
      live.free = !why && !locked && !st.onlineRun;
      return why;
    };
    const why = gateNow();
    const areaB = hlArea;
    const pageB = drawPage;
    const b = live.b = el('button', 'btn', { type: 'button', 'data-id': n.id, 'data-handler': n.handler, disabled: !live.free || !!st.scriptRun, title: why ?? false });
    if (n.handler) {
      b.addEventListener('click', () => {
        if (!live.free || st.scriptRun || st.onlineRun) return;
        const shown = singleLine(fmt(st.model, st.values, renamedText(st.model, st.values, n), n.tpr)) || n.handler;
        if (online) return Promise.resolve(onlineUi.run(n, shown, b, st, areaB, pageB)).finally(() => syncButtons(st));
        const label = { key: N_('Aktion „{name}“ ausgeführt'), params: { name: shown } };
        const fail = (e) => { if (st === ctx.S) ctx.setStatus(i18n.t('Funktion „{name}“: {error}', { name: n.handler, error: e?.message ?? String(e) }), true); };
        const stale = (ran) => st.model !== ran.model || !sameValues(ran.base, st.values);
        const blocked = () => !!(st.readonly || st.busy || st.onlineRun);
        const run = async () => {
          for (let round = 1; round <= 3; round++) {
            const ran = { model: st.model, base: { ...st.values }, updates: [] };
            const charset = (ctx.charsetOf ? ctx.charsetOf(st) : effectiveCharset(st.model)).charset;
            Object.assign(ran, await runEventHandler(st.model, st.values, n, (r, nv) => ran.updates.push([r, nv]), activeParamRefs(st.model, st.values), { charset }));
            if (!stale(ran)) return ran;
          }
          throw new Error(i18n.t(SCRIPT_STALE));
        };
        const adopt = (ran, touch) => {
          const { changed, updates, history, error, errorKey, errorParams } = ran;
          if (error && st === ctx.S) ctx.setStatus(i18n.t('Funktion „{name}“: {error}', { name: n.handler, error: errorKey ? i18n.t(errorKey, errorParams) : error }), true);
          if (!changed.length) return;
          if (blocked()) throw new Error(i18n.t(DEVICE_LOCKED));
          if (stale(ran)) throw Object.assign(new Error(i18n.t(SCRIPT_STALE)), { stale: true });
          touch?.(changed);
          adoptUpdates(st.model, st.values, updates, history);
          redrawOf(st, false, true);
        };
        const plain = (ready) => {
          const h = ctx.deviceUndo?.begin(st, { label, jump: { area: areaB, ...(pageB && { paramPage: pageB }) } });
          const job = (async () => adopt(ready ?? await run(), (refs) => h?.touch(refs)))();
          h?.end(job);
          return job.catch(fail);
        };
        const g = ctx.linkGuard;
        const guarded = async () => {
          let agreed = null;
          for (let late = 0; ;) {
            const ran = await run();
            const hidden = ran.changed.length ? g.hidden(st, { ...st.values, ...Object.fromEntries(ran.updates) }) : [];
            if (!hidden.length || blocked()) return plain(ran);
            const key = JSON.stringify(hidden.map((k) => [k.com, k.gas]));
            if (key !== agreed) {
              if (!(await g.confirm([{ st, hidden }]))) return;
              agreed = key;
              if (!blocked() && stale(ran)) continue;
            }
            try { return await g.commit(st, hidden, { label, jump: { kind: 'params', ref: ran.changed[0], area: areaB, ...(pageB && { paramPage: pageB }) } }, () => adopt(ran)); }
            catch (e) { if (!e?.stale || ++late >= 3) throw e; }
          }
        };
        const go = () => (g?.has(st) ? guarded() : plain());
        st.scriptRun = true;
        syncButtons(st);
        const job = async () => { if (pending.hasPending(st)) await pending.commitPending(st); if (ctx.deviceUndo?.unsettled?.(st)) await ctx.deviceUndo.settled(st); return go(); };
        return job().catch(fail).finally(() => { st.scriptRun = false; syncButtons(st); });
      });
    }
    const ic = ctx.iconEl(n.icon);
    if (ic) b.append(ic);
    const textNow = () => { const raw = renamedText(st.model, st.values, n); return [raw, singleLine(fmt(st.model, st.values, raw, n.tpr))]; };
    const [raw, caption] = textNow();
    const text = raw ? tprLive(el('span', '', { text: caption }), raw, n.tpr, 'line') : null;
    if (text) b.append(text);
    const refresh = (next) => {
      if (!sameNode(next, n)) return false;
      const [r, s] = textNow();
      if (!r !== !text) return false;
      if (text) { putText(text, s); if (n.tpr) ctx.memo.tprRaw.set(text, r); }
      putTitle(b, gateNow());
      b.disabled = !live.free || !!st.scriptRun;
      return true;
    };
    return { el: el('div', 'btn-row', {}, b), refresh, enter: () => { drawnButtons[areaB === 'split' ? 'split' : 'main'].push(live); } };
  }

  function itemPart(it, inCell) {
    switch (it.t) {
      case 'p': return paramPart(it, inCell);
      case 'sep': return separatorPart(it);
      case 'btn': return it.access === 'None' ? null : buttonPart(it);
      case 'pb': return it.inline && it.access !== 'None' ? stand.block(it) : null;
      default: return null;
    }
  }
  const stand = createParamStand({
    make: itemPart,
    visible: vis,
    head: (cls, x, style) => tprLive(el('div', cls, { text: singleLine(fmt(ctx.S.model, ctx.S.values, x.text, x.tpr)), style }), x.text, x.tpr, 'line'),
    isPicture: (it) => it.t === 'p' && ctx.S.model.types[ctx.S.model.params[it.ref]?.type]?.kind === 'picture',
    table: (on, fn) => {
      if (!fn) return inTable;
      const outer = inTable;
      inTable = on;
      try { return fn(); } finally { inTable = outer; }
    },
  });
  const paramEl = (item, inCell) => shownEl(paramPart(item, inCell));
  const separatorEl = (n) => shownEl(separatorPart(n));
  const buttonEl = (n) => shownEl(buttonPart(n));
  const itemEl = (it, inCell) => shownEl(itemPart(it, inCell));
  const blockEl = (n) => stand.block(n).el;
  const appendItems = (host, nodes) => stand.list(host, nodes);

  async function recalc(refOrRefs, redraw, onSet, state = ctx.S, before = null) {
    const st = state;
    const refs = [].concat(refOrRefs).filter((r) => st.model.params[r]);
    if (!refs.length || !st.model.calcs?.length) return;
    const changed = await runCalculations(st.model, st.values, new Set(refs), (r, nv) => { onSet?.(r); setValue(st.model, st.values, r, nv); }, before ? { before } : {});
    if (changed.length && (st === ctx.S || state !== ctx.S)) redraw(changed);
  }

  function refreshTexts(light = false) {
    ctx.memo.changed = new Map();
    ctx.paintHighlights();
    const main = ctx.mainShown?.() !== false;
    if (light && main && ctx.splitShown?.() && ctx.S.tab !== 'params') light = false;
    if (main && !light) {
      const tree = $('#tree');
      const top = tree.scrollTop;
      ctx.renderTree();
      tree.scrollTop = top;
      ctx.renderTitle();
    }
    if (ctx.splitShown?.() && !light) ctx.renderTree('split');
    for (const host of ctx.areaHosts?.() ?? [document]) {
      host.querySelectorAll('[data-tpr]').forEach((e) => {
        if (!ctx.memo.tprRaw.has(e)) return;
        const s = fmt(ctx.S.model, ctx.S.values, ctx.memo.tprRaw.get(e), e.dataset.tpr);
        const mode = e.dataset.tprMode;
        if (mode === 'title') { const tt = cellTitle(s); if (tt) e.title = tt; else e.removeAttribute('title'); } else e.textContent = mode === 'line' ? singleLine(s) : s;
      });
    }
    if (!light) ctx.renderTabs();
    ctx.syncAssignNote?.();
    ctx.onDeviceValuesChanged?.(ctx.S);
    if (main && !light && ctx.splitShown?.() && ctx.S.tab !== 'params') ctx.renderMainContent();
    ctx.refreshSplit?.();
    ctx.scheduleSave();
  }

  function pageHelp(area = ctx.activeArea?.() ?? 'main') {
    const V = area === 'split' ? ctx.S.split : ctx.S;
    const lead = multiOf(V, flatPages(ctx.S.pages ?? []))?.[0];
    return (lead ?? findPage(ctx.S.pages ?? [], V.selected.params))?.node.help ?? null;
  }

  const focusKeep = (host) => {
    const a = host.ownerDocument.activeElement;
    if (!a?.id || !host.contains(a) || !(/^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName) || a.classList?.contains('ui-sel'))) return () => {};
    const twins = () => [...host.querySelectorAll(`[id="${a.id.replace(/(["\\])/g, '\\$1')}"]`)];
    const nth = twins().indexOf(a);
    let sel = null;
    try { sel = [a.selectionStart, a.selectionEnd, a.selectionDirection]; } catch { }
    const textual = (a.tagName === 'INPUT' && a.type === 'text') || a.tagName === 'TEXTAREA';
    const typed = textual && !dropTyped && !pending.wasSent(a) && a.value !== pending.shown(a) ? { text: a.value, shown: pending.shown(a) } : null;
    return () => {
      const all = host.contains(a) ? [a] : twins();
      const n = all[nth] ?? all[0];
      if (!n || n.disabled || host.ownerDocument.activeElement === n) return;
      if (typed && n.tagName === a.tagName && n.type === a.type && (pending.shown(n) === typed.shown || pending.holds(n))) n.value = typed.text;
      n.focus({ preventScroll: true });
      try { if (sel && sel[0] != null) n.setSelectionRange(sel[0], sel[1], sel[2] ?? undefined); } catch { }
    };
  };

  function nameRadios(host) {
    const nth = new Map();
    for (const g of host.querySelectorAll('.ui-radio-group')) {
      const n = (nth.get(g.id) ?? 0) + 1;
      nth.set(g.id, n);
      const name = n > 1 ? `${g.id}_${n}` : g.id;
      for (const r of g.querySelectorAll('input[type="radio"]')) if (r.name !== name) r.name = name;
    }
    for (const r of host.querySelectorAll('input[type="radio"][checked]')) if (!r.checked) r.checked = true;
  }

  function renderParamsContent(host = $('#content'), area = 'main') {
    focusTarget.watch(host);
    clickRescue.watch(host);
    const restoreFocus = focusKeep(host);
    pending.drawing(host, () => { renderParamsContentInner(host, area); nameRadios(host); }, restoreFocus);
    if (ctx.patchDevice) for (const st of [ctx.S, ...((area === 'main' && ctx.multiDevices?.()?.states) || [])]) effectPrep.plan(st);
  }

  function singlePage(V) {
    let page = findPage(ctx.S.pages ?? [], V.selected.params);
    if (page?.kind === 'ch' && page.children.length) page = page.children.find(ctx.hasOwnContent) ?? page.children[0];
    return page ? [page] : [];
  }
  function crossMembers(states, pages) {
    if (!pages.length) return null;
    const lead = states[0];
    const trees = new Map(states.map((st) => [st, st === lead ? (ctx.S.pages ?? []) : buildPages(st.model, st.values)]));
    const out = [];
    for (const p of pages) for (const st of states) {
      const own = st === lead ? p : findPage(trees.get(st), p.id);
      out.push(own ? { ...own, st, values: st.values } : { id: p.id, kind: 'p', node: { children: [] }, children: [], st, values: st.values });
    }
    return out;
  }

  function renderParamsContentInner(host, area) {
    drawnButtons[area === 'split' ? 'split' : 'main'] = [];
    drawnRows[area === 'split' ? 'split' : 'main'].clear();
    sideSetters[area === 'split' ? 'split' : 'main'].clear();
    const V = area === 'split' ? ctx.S.split : ctx.S;
    if (area === 'split') {
      V.selected.params ??= ctx.S.selected.params;
      keepPage(V, flatPages(ctx.S.pages ?? []), !!ctx.S.drafts);
      if (!findPage(ctx.S.pages ?? [], V.selected.params)) {
        const flat = [];
        (function walk(list) { for (const p of list) { flat.push(p); walk(p.children); } })(ctx.S.pages ?? []);
        V.selected.params = (flat.find(ctx.hasOwnContent) ?? flat[0])?.id ?? null;
      }
    }
    if (V.searchNoPage) { host.replaceChildren(); return; }
    const sel = normalizeMulti(V, flatPages(ctx.S.pages ?? []));
    settlePage(V);
    const devs = area === 'main' ? ctx.multiDevices?.() : null;
    if (devs?.mismatch) {
      host.replaceChildren(el('article', 'page', {}, el('p', 'empty multi-device-hint', { text: i18n.t('Die gewählten Geräte haben unterschiedliche Applikationen – die Parameter lassen sich nur bei identischer Applikation gemeinsam bearbeiten.') })));
      return;
    }
    const crossPages = devs?.states?.length > 1 ? crossMembers(devs.states, sel ?? singlePage(V)) : null;
    const match = crossPages ? matchRows(ctx.S.model, ctx.S.values, crossPages) : sel ? matchRows(ctx.S.model, ctx.S.values, sel) : null;
    if (match) {
      const lead = match.lead;
      if (V.helpPage !== lead.id) { V.helpPage = lead.id; if (lead.node.help) V.help = lead.node.help; }
      const body = el('div', 'page-body');
      const art = el('article', 'page page--multi', { 'data-id': lead.id }, body);
      drawing({ st: ctx.S, area, match, page: lead.id }, () => { if (!match.empty) appendItems(body, lead.node.children); });
      host.replaceChildren(art);
      checkValidity();
      return;
    }
    let page = findPage(ctx.S.pages ?? [], V.selected.params);
    if (page?.kind === 'ch' && page.children.length) { page = page.children.find(ctx.hasOwnContent) ?? page.children[0]; V.selected.params = page.id; }
    if (!page) return host.replaceChildren(el('p', 'empty', { text: i18n.t('Keine Parameterseite.') }));
    if (V.helpPage !== page.id) { V.helpPage = page.id; if (page.node.help) V.help = page.node.help; }
    const st = ctx.S;
    const { name, help } = page.node;
    stand.show(host, {
      key: { st, app: st.template ?? st.model, page: page.id, name, help, area, lang: i18n.uiLang(), dec: i18n.decSep() },
      nodes: page.node.children, st, model: st.model,
      article: () => el('article', 'page', { 'data-id': page.id, 'data-name': name, 'data-help': help || false }, el('div', 'page-body')),
      within: (fn) => drawing({ st, area, page: page.id }, fn),
    });
    checkValidity();
  }

  return { validityMessage, sideSetter, checkValidity, controlFor, paramEl, separatorEl, buttonEl, itemEl, blockEl, appendItems, recalc, refreshTexts, pageHelp, renderParamsContent, showValues, hasPending: pending.hasPending, commitPending: pending.commitPending, destroyParamPage: () => { for (const rows of Object.values(drawnRows)) rows.clear(); stand.destroy(); effectPrep.destroy(); pending.destroy(); focusTarget.destroy(); clickRescue.destroy(); } };
}

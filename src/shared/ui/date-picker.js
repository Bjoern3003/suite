import { el } from './dom.js';
import { mod } from './keys.js';
import { wheelStep } from './wheel-step.js';
import { t, uiLang, locale } from './i18n.js';
import { N_, NP_ } from '../core/i18n.js';

export const MIN_YEAR = 1900;
export const MAX_YEAR = 2999;

const MONTHS = [N_('Januar'), N_('Februar'), N_('März'), N_('April'), N_('Mai'), N_('Juni'), N_('Juli'), N_('August'), N_('September'),
  N_('Oktober'), N_('November'), N_('Dezember')];
const MONTHS_SHORT = [N_('Jan'), N_('Feb'), N_('Mrz'), N_('Apr'), N_('Mai'), N_('Jun'), N_('Jul'), N_('Aug'), N_('Sep'), N_('Okt'),
  N_('Nov'), N_('Dez')];
const WEEKDAYS = [NP_('Wochentag', 'So'), NP_('Wochentag', 'Mo'), NP_('Wochentag', 'Di'), NP_('Wochentag', 'Mi'), NP_('Wochentag', 'Do'),
  NP_('Wochentag', 'Fr'), NP_('Wochentag', 'Sa')];
const FIRST_DAY = { de: 1, en: 1 };
const firstDay = () => FIRST_DAY[uiLang()] ?? 1;

const pad = (n, w = 2) => String(n).padStart(w, '0');
function dayParts(day) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day ?? '');
  return m ? [+m[1], +m[2], +m[3]] : null;
}
export const dayOf = (y, m, d) => `${pad(y, 4)}-${pad(m)}-${pad(d)}`;
function dateOf(y, m, d) { const x = new Date(2000, 0, 1); x.setFullYear(y, m - 1, d); return x; }
const daysIn = (y, m) => dateOf(y, m + 1, 0).getDate();
const exists = (y, m, d) => m >= 1 && m <= 12 && d >= 1 && d <= daysIn(y, m);

export function localDate(iso) {
  const ms = iso ? Date.parse(iso) : NaN;
  if (!Number.isFinite(ms)) return '';
  const d = new Date(ms);
  return dayOf(d.getFullYear(), d.getMonth() + 1, d.getDate());
}

export function dayText(day) {
  const p = dayParts(day);
  return p ? dateOf(...p).toLocaleDateString(locale(), { day: '2-digit', month: '2-digit', year: 'numeric' }) : '';
}
export function dayMonthText(day) {
  const p = dayParts(day);
  return p ? dateOf(...p).toLocaleDateString(locale(), { day: '2-digit', month: '2-digit' }) : '';
}

export function parseDay(text, { minYear = MIN_YEAR, maxYear = MAX_YEAR } = {}) {
  const s = String(text ?? '').trim();
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(s);
  const [y, mo, d] = m ? [+m[1], +m[2], +m[3]] : (m = /^(\d{1,2})[./-](\d{1,2})[./-](\d{4})$/.exec(s)) ? [+m[3], +m[2], +m[1]] : [NaN, NaN, NaN];
  if (!(y >= minYear && y <= maxYear) || !exists(y, mo, d)) return null;
  return dayOf(y, mo, d);
}

export function parseDayMonth(text, year) {
  const s = String(text ?? '').trim();
  const full = parseDay(s, { minYear: 0, maxYear: 9999 });
  const m = /^(\d{1,2})[./-](\d{1,2})\.?$/.exec(s);
  const [mo, d] = full ? [+full.slice(5, 7), +full.slice(8)] : m ? [+m[2], +m[1]] : [NaN, NaN];
  return exists(year, mo, d) ? dayOf(year, mo, d) : null;
}

export function parseClock(text) {
  const m = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(String(text ?? '').trim());
  if (!m || +m[1] > 23 || +m[2] > 59 || +(m[3] ?? 0) > 59) return null;
  return `${pad(+m[1])}:${m[2]}:${m[3] ?? '00'}`;
}
const clockNow = (d = new Date()) => `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;

export function withLocalDate(day, iso) {
  const p = dayParts(day);
  if (!p) return '';
  const old = iso ? new Date(Date.parse(iso)) : null;
  const keep = old && Number.isFinite(old.getTime());
  const d = new Date(2000, p[1] - 1, p[2], keep ? old.getHours() : 0, keep ? old.getMinutes() : 0, keep ? old.getSeconds() : 0);
  d.setFullYear(p[0], p[1] - 1, p[2]);
  return d.toISOString();
}

export function monthGrid(y, m, fd = firstDay()) {
  const first = dateOf(y, m, 1);
  const lead = (first.getDay() - fd + 7) % 7 || 7;
  return Array.from({ length: 42 }, (_, i) => {
    const x = dateOf(y, m, 1 + i - lead);
    return { y: x.getFullYear(), m: x.getMonth() + 1, d: x.getDate(), inMonth: x.getMonth() + 1 === m };
  });
}
export const weekdayNames = (fd = firstDay()) => Array.from({ length: 7 }, (_, i) => t(WEEKDAYS[(fd + i) % 7]));
export const monthName = (m) => t(MONTHS[m - 1]);
export const monthShortName = (m) => t(MONTHS_SHORT[m - 1]);

export function createDatePicker(host, props = {}) {
  let p = { ...props };
  let value = p.value ?? '';
  let clock = parseClock(p.clock) ?? clockNow(p.today?.());
  let alive = true;
  let cal = null;
  const uid = `dp${Math.random().toString(36).slice(2, 9)}`;

  const input = el('input', `date-picker-input ${p.inputClass ?? ''}`.trim(), { type: 'text', spellcheck: 'false', autocomplete: 'off',
    'data-1p-ignore': 'true', 'data-lpignore': 'true', 'data-bwignore': 'true', 'data-form-type': 'other',
    role: 'combobox', 'aria-haspopup': 'dialog', 'aria-expanded': 'false', 'aria-autocomplete': 'none' });
  const icon = el('span', 'date-picker-icon mdi mdi-calendar-month-outline', { 'aria-hidden': 'true' });
  const button = el('button', 'date-picker-button', { type: 'button', tabindex: '-1' }, icon);
  const element = el('div', 'date-picker', {}, input, button);

  const minYear = () => p.minYear ?? MIN_YEAR;
  const maxYear = () => p.maxYear ?? MAX_YEAR;
  const today = () => { const x = p.today?.() ?? new Date(); return [x.getFullYear(), x.getMonth() + 1, x.getDate()]; };
  const keptYear = () => dayParts(value)?.[0] ?? 2000;
  const dayShown = (day) => (p.noYear ? dayMonthText(day) : dayText(day));
  const shownOf = (day) => (p.time && day ? `${dayShown(day)} ${clock}` : dayShown(day));
  const shown = () => shownOf(value);
  const parse = (text) => (p.noYear ? parseDayMonth(text, keptYear()) : parseDay(text, { minYear: minYear(), maxYear: maxYear() }));
  const locked = () => !!(p.disabled || p.readonly);

  function apply() {
    input.id = p.id ?? '';
    if (!p.id) input.removeAttribute('id');
    input.className = `date-picker-input ${p.inputClass ?? ''}`.trim();
    input.placeholder = p.placeholder ?? (p.time ? t('TT.MM.JJJJ hh:mm:ss') : p.noYear ? t('TT.MM.') : t('TT.MM.JJJJ'));
    if (p.ariaLabel) input.setAttribute('aria-label', p.ariaLabel); else input.removeAttribute('aria-label');
    input.disabled = !!p.disabled;
    input.readOnly = !!p.readonly;
    button.disabled = locked();
    const label = t('Kalender öffnen');
    button.title = label;
    button.setAttribute('aria-label', label);
    element.classList.toggle('is-disabled', !!p.disabled);
    element.classList.toggle('is-readonly', !!p.readonly);
    element.classList.toggle('is-no-year', !!p.noYear);
    element.classList.toggle('is-time', !!p.time);
    icon.className = `date-picker-icon mdi ${p.time ? 'mdi-calendar-clock-outline' : 'mdi-calendar-month-outline'}`;
    input.value = shown();
  }
  apply();
  if (host) host.append(element);

  function commit() {
    if (locked()) return;
    const text = input.value.trim();
    if (text === shown()) return;
    let datePart = text;
    let nextClock = clock;
    if (p.time) {
      const m = /^(.*\S)\s+(\S+)$/.exec(text);
      if (m) { datePart = m[1]; nextClock = parseClock(m[2]); }
      if (nextClock === null) { input.value = shown(); return; }
    }
    const day = datePart ? parse(datePart) : '';
    if (day === null || (day === value && nextClock === clock)) { input.value = shown(); return; }
    clock = nextClock;
    setValue(day);
  }
  function setValue(day) {
    value = day;
    input.value = shown();
    syncClock();
    p.onChange?.(day, clock);
  }

  input.addEventListener('blur', commit);
  if (p.commitOnChange) input.addEventListener('change', commit);
  input.addEventListener('input', () => { if (cal) close(); });
  input.addEventListener('keydown', (e) => {
    if (cal) { onCalendarKey(e); return; }
    if (e.key === 'Enter') commit();
    else if ((e.key === 'ArrowDown' && e.altKey) || e.key === 'F4') { e.preventDefault(); open(); }
  });
  button.addEventListener('mousedown', (e) => e.preventDefault());
  button.addEventListener('click', () => {
    if (locked()) return;
    if (cal) { close(); return; }
    commit();
    input.focus();
    open();
  });

  function open() {
    if (!alive || cal || locked() || !element.isConnected) return;
    const start = dayParts(value) ?? today();
    const ac = new AbortController();
    const box = el('div', 'date-calendar', { id: `${uid}-cal`, role: 'dialog', 'aria-label': t('Kalender') });
    box.addEventListener('mousedown', (e) => { if (!e.target.closest?.('.date-calendar-time-part')) e.preventDefault(); });
    cal = { element: box, ac, view: 'month', cursor: [start[0], start[1], start[2]], preview: null, keyboard: false, frame: 0, foot: null, parts: [] };
    cal.foot = buildFoot();
    if (p.noYear) cal.cursor[0] = keptYear();
    document.body.append(box);
    render();
    place();
    input.setAttribute('aria-expanded', 'true');
    element.classList.add('is-open');
    input.setAttribute('aria-controls', box.id);
    const o = { signal: ac.signal, capture: true };
    document.addEventListener('pointerdown', (e) => { if (!box.contains(e.target) && !element.contains(e.target)) close(); }, o);
    window.addEventListener('blur', () => close(), { signal: ac.signal });
    window.addEventListener('resize', place, { signal: ac.signal });
    document.addEventListener('scroll', place, o);
    const follow = () => { if (!cal) return; if (!element.isConnected) { close(); return; } place(); cal.frame = globalThis.requestAnimationFrame?.(follow) ?? 0; };
    cal.frame = globalThis.requestAnimationFrame?.(follow) ?? 0;
  }

  function close(revert = false, quiet = false) {
    if (!cal) return;
    cal.ac.abort();
    if (cal.frame) globalThis.cancelAnimationFrame?.(cal.frame);
    cal.element.remove();
    cal = null;
    input.setAttribute('aria-expanded', 'false');
    element.classList.remove('is-open');
    input.removeAttribute('aria-controls');
    input.removeAttribute('aria-activedescendant');
    if (revert) input.value = shown();
    if (!quiet) p.onClose?.();
  }

  function buildFoot() {
    const todayBtn = el('button', 'date-calendar-today', { type: 'button', tabindex: '-1', text: t('Heute') });
    todayBtn.addEventListener('click', () => {
      const k = today();
      if (p.noYear) k[0] = keptYear();
      if (p.noYear || inRange(k[0])) pick(k);
    });
    const bar = el('div', 'date-calendar-foot', {}, todayBtn);
    if (!p.time) return bar;
    const names = [t('Stunde'), t('Minute'), t('Sekunde')];
    const maxOf = [23, 59, 59];
    const parts = names.map((name) => el('input', 'date-calendar-time-part', { type: 'text', inputmode: 'numeric', maxlength: '2', autocomplete: 'off',
      spellcheck: 'false', 'aria-label': name }));
    cal.parts = parts;
    const readClock = () => parseClock(`${+parts[0].value || 0}:${pad(+parts[1].value || 0)}:${pad(+parts[2].value || 0)}`);
    const applyParts = () => {
      const c = readClock();
      if (c && c !== clock) { clock = c; setValue(value); }
      syncClock();
    };
    const stepPart = (i, dir) => {
      parts[i].value = pad((+parts[i].value + dir + maxOf[i] + 1) % (maxOf[i] + 1));
      applyParts();
    };
    parts.forEach((x, i) => {
      x.addEventListener('focus', () => x.select());
      x.addEventListener('change', applyParts);
      x.addEventListener('blur', applyParts);
      x.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); applyParts(); close(); input.focus(); }
        else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); syncClock(); close(true); input.focus(); }
        else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
          e.preventDefault();
          stepPart(i, e.key === 'ArrowUp' ? 1 : -1);
        }
      });
      wheelStep(x, { step: (dir) => stepPart(i, dir), enabled: () => !locked() });
    });
    bar.append(el('div', 'date-calendar-time', {}, parts[0], ':', parts[1], ':', parts[2]));
    syncClock(parts);
    return bar;
  }
  function syncClock(parts = cal?.parts ?? []) { clock.split(':').forEach((v, i) => { if (parts[i]) parts[i].value = v; }); }

  function place() {
    if (!cal) return;
    const r = element.getBoundingClientRect();
    const b = cal.element.getBoundingClientRect();
    const below = r.bottom + b.height <= innerHeight || r.top < b.height;
    cal.element.style.left = `${Math.round(Math.max(0, Math.min(r.left, innerWidth - b.width)))}px`;
    cal.element.style.top = `${Math.round(below ? r.bottom + 2 : r.top - b.height - 2)}px`;
  }

  const inRange = (y) => y >= minYear() && y <= maxYear();
  const same = (a, b) => a[0] === b[0] && a[1] === b[1] && a[2] === b[2];
  const sameDay = (a, b) => !!a && !!b && (p.noYear ? a[1] === b[1] && a[2] === b[2] : same(a, b));

  function render() {
    const { view, cursor } = cal;
    const [cy, cm] = cursor;
    const box = cal.element;
    box.className = `date-calendar is-${view}${cal.keyboard ? ' is-keyboard' : ''}${p.noYear ? ' is-no-year' : ''}`;
    const title = view === 'month' ? (p.noYear ? monthName(cm) : t('{month} {year}', { month: monthName(cm), year: cy }))
      : view === 'year' ? String(cy) : `${cy - (cy % 10)}-${cy - (cy % 10) + 9}`;
    const prev = el('button', 'date-calendar-prev', { type: 'button', tabindex: '-1', 'aria-label': t('Zurückblättern') }, el('span', 'mdi mdi-chevron-left', { 'aria-hidden': 'true' }));
    const next = el('button', 'date-calendar-next', { type: 'button', tabindex: '-1', 'aria-label': t('Vorblättern') }, el('span', 'mdi mdi-chevron-right', { 'aria-hidden': 'true' }));
    const head = el('button', 'date-calendar-title', { type: 'button', tabindex: '-1', text: title });
    head.disabled = view === 'decade' || !!p.noYear;
    prev.disabled = !canShift(-1);
    next.disabled = !canShift(1);
    prev.addEventListener('click', () => shift(-1));
    next.addEventListener('click', () => shift(1));
    head.addEventListener('click', () => zoom(-1));
    const body = view === 'month' ? monthBody() : view === 'year' ? yearBody() : decadeBody();
    box.replaceChildren(el('div', 'date-calendar-head', {}, prev, head, next), body, cal.foot);
    const act = box.querySelector('.is-cursor');
    if (act) input.setAttribute('aria-activedescendant', act.id); else input.removeAttribute('aria-activedescendant');
  }

  function cell(cls, text, id, onPick) {
    const c = el('div', cls, { role: 'gridcell', id, text });
    c.addEventListener('click', onPick);
    return c;
  }

  function monthBody() {
    const [cy, cm] = cal.cursor;
    const sel = dayParts(cal.preview ?? value);
    const now = today();
    const titles = weekdayNames().map((n) => el('div', 'date-calendar-weekday', { role: 'columnheader', text: n }));
    const days = monthGrid(cy, cm).map((x) => {
      const k = [x.y, x.m, x.d];
      const ok = p.noYear ? x.inMonth : inRange(x.y);
      const cls = ['date-calendar-day', x.inMonth ? '' : 'is-other', sameDay(k, now) ? 'is-today' : '', sameDay(k, sel) ? 'is-selected' : '',
        same(k, cal.cursor) ? 'is-cursor' : '', ok ? '' : 'is-blocked'].filter(Boolean).join(' ');
      const c = cell(cls, String(x.d), `${uid}-${dayOf(...k)}`, () => { if (ok) pick(k); });
      c.setAttribute('aria-selected', String(sameDay(k, sel)));
      return c;
    });
    return el('div', 'date-calendar-month', { role: 'grid' }, el('div', 'date-calendar-weekdays', { role: 'row' }, ...titles),
      el('div', 'date-calendar-days', { role: 'rowgroup' }, ...days));
  }

  function yearBody() {
    const [cy, cm] = cal.cursor;
    const sel = dayParts(value);
    return el('div', 'date-calendar-months', { role: 'grid' }, ...Array.from({ length: 12 }, (_, i) => {
      const m = i + 1;
      const cls = ['date-calendar-cell', sel && sel[0] === cy && sel[1] === m ? 'is-selected' : '', m === cm ? 'is-cursor' : ''].filter(Boolean).join(' ');
      return cell(cls, monthShortName(m), `${uid}-m${m}`, () => { cal.cursor = clampDay(cy, m, cal.cursor[2]); cal.view = 'month'; render(); place(); });
    }));
  }

  function decadeBody() {
    const cy = cal.cursor[0];
    const sel = dayParts(value);
    const base = cy - (cy % 10) - 1;
    return el('div', 'date-calendar-months', { role: 'grid' }, ...Array.from({ length: 12 }, (_, i) => {
      const y = base + i;
      const ok = inRange(y);
      const cls = ['date-calendar-cell', i === 0 || i === 11 ? 'is-other' : '', sel && sel[0] === y ? 'is-selected' : '', y === cy ? 'is-cursor' : '',
        ok ? '' : 'is-blocked'].filter(Boolean).join(' ');
      return cell(cls, String(y), `${uid}-y${y}`, () => { if (!ok) return; cal.cursor = clampDay(y, cal.cursor[1], cal.cursor[2]); cal.view = 'year'; render(); place(); });
    }));
  }

  const clampDay = (y, m, d) => [y, m, Math.min(d, daysIn(y, m))];

  function pick(k) {
    close(true);
    const day = dayOf(...k);
    if (day !== value) setValue(day);
    else input.value = shown();
  }

  function shifted(dir) {
    const [y, m, d] = cal.cursor;
    if (cal.view === 'month') {
      if (p.noYear) { const nm = ((m - 1 + dir + 12) % 12) + 1; return clampDay(y, nm, d); }
      const n = dateOf(y, m + dir, 1);
      return clampDay(n.getFullYear(), n.getMonth() + 1, d);
    }
    const ny = y + dir * (cal.view === 'year' ? 1 : 10);
    return clampDay(ny, m, d);
  }
  function canShift(dir) {
    if (p.noYear) return true;
    const y = shifted(dir)[0];
    if (cal.view !== 'decade') return inRange(y);
    const from = y - (y % 10);
    return from + 9 >= minYear() && from <= maxYear();
  }
  function shift(dir) {
    if (!canShift(dir)) return;
    const n = shifted(dir);
    cal.cursor = p.noYear ? n : [Math.min(maxYear(), Math.max(minYear(), n[0])), n[1], n[2]];
    render();
    place();
  }
  function zoom(dir) {
    const order = ['month', 'year', 'decade'];
    const i = order.indexOf(cal.view) - dir;
    if (p.noYear || i < 0 || i > 2) return;
    cal.view = order[i];
    render();
    place();
  }

  function move(step) {
    const [y, m, d] = cal.cursor;
    let n;
    if (cal.view === 'month') {
      const x = dateOf(y, m, d + step);
      n = [x.getFullYear(), x.getMonth() + 1, x.getDate()];
      if (p.noYear) n[0] = y;
      if (p.noYear && !exists(n[0], n[1], n[2])) return;
    } else if (cal.view === 'year') {
      const x = dateOf(y, m + step, 1);
      n = clampDay(x.getFullYear(), x.getMonth() + 1, d);
    } else n = clampDay(y + step, m, d);
    if (!inRange(n[0]) && !p.noYear) return;
    cal.cursor = n;
    render();
    place();
  }

  function onCalendarKey(e) {
    const k = e.key;
    const keyboard = () => { cal.keyboard = true; };
    const rowStep = cal.view === 'month' ? 7 : 4;
    if (k === 'Escape') { e.preventDefault(); e.stopPropagation(); close(true); return; }
    if (k === 'Tab') { close(); return; }
    if (k === 'Enter') {
      e.preventDefault();
      e.stopPropagation();
      if (cal.view !== 'month') zoom(1);
      else if (p.noYear || inRange(cal.cursor[0])) pick(cal.cursor);
      return;
    }
    if (mod(e) && k === 'ArrowUp') { e.preventDefault(); zoom(-1); return; }
    if (mod(e) && k === 'ArrowDown') { e.preventDefault(); zoom(1); return; }
    const steps = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -rowStep, ArrowDown: rowStep };
    if (k in steps) { e.preventDefault(); keyboard(); move(steps[k]); preview(); return; }
    if (k === 'PageUp' || k === 'PageDown') { e.preventDefault(); keyboard(); shift(k === 'PageUp' ? -1 : 1); preview(); return; }
    if ((k === 'Home' || k === 'End') && cal.view === 'month') {
      e.preventDefault();
      keyboard();
      const [y, m] = cal.cursor;
      cal.cursor = [y, m, k === 'Home' ? 1 : daysIn(y, m)];
      preview();
    }
  }

  function preview() {
    if (!cal || cal.view !== 'month' || (!p.noYear && !inRange(cal.cursor[0]))) return;
    cal.preview = dayOf(...cal.cursor);
    input.value = shownOf(cal.preview);
    render();
  }

  return {
    element, input, button,
    open, close,
    isOpen: () => !!cal,
    read: (text) => (text.trim() ? parse(text.trim()) : ''),
    get calendar() { return cal?.element ?? null; },
    get value() { return value; },
    get clock() { return clock; },
    update(next = {}) {
      if (!alive) return;
      p = { ...p, ...next };
      if ('value' in next) value = next.value ?? '';
      if (next.clock) clock = parseClock(next.clock) ?? clock;
      close(false, true);
      apply();
    },
    destroy() {
      if (!alive) return;
      close(false, true);
      alive = false;
      element.remove();
    },
  };
}

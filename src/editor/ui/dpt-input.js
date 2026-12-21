import { el, NO_AUTOFILL } from '../../shared/ui/dom.js';
import { numberSpinner } from '../../shared/ui/number-spinner.js';
import { t, pt } from '../../shared/ui/i18n.js';
import { createDatePicker, parseDay, parseClock } from '../../shared/ui/date-picker.js';
import { createColorPicker } from '../../shared/ui/color-picker.js';
import { uiSelect } from '../../shared/ui/ui-select.js';
import { createUiMultiSelect } from '../../shared/ui/ui-multiselect.js';
import { dptInfo, dptParse } from '../../shared/core/dpt-spec.js';
import { dptCodable } from '../core/dpt-codec.js';
import { createHexInput } from '../../shared/ui/hex-input.js';
import { bitFields, useBitBoxes } from './dpt-bits.js';

const days = () => [t('Keine'), ...['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So'].map((d) => pt('Wochentag', d))];
const pad = (n) => String(n).padStart(2, '0');
const todayText = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

const COLOUR_KIND = { 242: 'xyy', 243: 'xyytrans', 249: 'cttrans', 250: 'ctcontrol', 251: 'rgbw', 252: 'relative', 253: 'relative', 254: 'relative' };

export function dptInputKind(dpt, values = null) {
  const p = dptParse(dpt);
  if (p && p[0] === 1 && dptCodable(dpt)) return values?.length ? 'list' : 'bit';
  if (!p || p.length === 1 || !dptCodable(dpt)) return 'hex';
  const [main, sub] = p;
  if (values?.length) return 'list';
  if (main === 1) return 'bit';
  if (main === 2) return 'prio';
  if (main === 3) return 'step';
  if (main === 10 && sub === 1) return 'time';
  if (main === 11 && sub === 1) return 'date';
  if (main === 19 && sub === 1) return 'datetime';
  if (main === 17 && sub === 1) return 'scene';
  if (main === 18 && sub === 1) return 'scenecontrol';
  if (main === 232 && sub === 600) return 'color';
  if (sub === 600 && COLOUR_KIND[main]) return COLOUR_KIND[main];
  if (sub !== null && [21, 22, 27, 30].includes(main) && /^B(8|16|24|32)$/.test(dptInfo(dpt)?.format ?? '') && useBitBoxes(dptInfo(dpt)?.number)) return 'bitset';
  if (main === 26 && sub === 1) return 'sceneinfo';
  if (main === 217 && sub === 1) return 'version';
  if (main === 255 && sub === 1) return 'geo';
  if (main === 4) return 'char';
  if (main === 16 || main === 24 || main === 28) return 'text';
  if ([5, 6, 7, 8, 9, 12, 13, 14, 20, 23, 29].includes(main)) return 'number';
  return 'hex';
}

export function dptValueChars(dpt, values = null) {
  const kind = dptInputKind(dpt, values);
  const info = dptInfo(dpt);
  let n = null;
  if (kind === 'number') {
    const [lo, hi] = [info?.min, info?.max];
    if (Number.isFinite(lo) && Number.isFinite(hi)) {
      const digits = (x) => String(Math.trunc(Math.abs(x))).length;
      const dec = info.resolution > 0 && info.resolution < 1 ? (String(info.resolution).split('.')[1] ?? '').length : info.format === 'U8' && hi < 255 && !info.resolution ? 1 : 0;
      n = Math.max(digits(lo), digits(hi)) + (lo < 0 ? 1 : 0) + (dec ? dec + 1 : 0);
    } else n = 14;
    if (info?.unit) n += info.unit.length + (info.unit === '%' ? 0 : 1);
  } else if (kind === 'char') n = 1;
  else if (kind === 'text') n = 14;
  else if (kind === 'hex') { const bytes = info?.bits ? Math.ceil(info.bits / 8) : 4; n = bytes * 3 - 1; }
  return n === null ? null : Math.max(4, n);
}

const num = (v) => {
  const s = String(v ?? '').trim().replace(',', '.');
  return /^-?\d+(\.\d+)?$/.test(s) ? Number(s) : null;
};

const DATETIME_FLAGS = () => [
  ['year', t('Jahr gültig'), 'NY'], ['date', t('Monat und Tag gültig'), 'ND'], ['dayOfWeek', t('Wochentag gültig'), 'NDoW'], ['time', t('Uhrzeit gültig'), 'NT'],
  ['summerTime', t('Sommerzeit'), 'SUTI'], ['workingDayValid', t('Arbeitstag-Feld gültig'), 'NWD'], ['workingDay', t('Arbeitstag'), 'WD'],
  ['clockQuality', t('Uhr mit externem Sync-Signal'), 'CLQ'], ['fault', pt('Flags', 'Fehler'), 'F'],
];

export function summerTimeAt(year, month, day) {
  const off = (m, d) => new Date(year, m, d, 12).getTimezoneOffset();
  const standard = Math.max(off(0, 1), off(6, 1));
  return off(month - 1, day) < standard;
}

export function weekdayOf(year, month, day) {
  const d = new Date(Date.UTC(2000, month - 1, day));
  d.setUTCFullYear(year);
  return d.getUTCDay() || 7;
}

const flag = (v) => (v === true ? 1 : v === false ? 0 : v);
const WRITABLE_KINDS = ['list', 'bit', 'prio', 'number', 'char', 'text', 'scene', 'hex'];
export const dptInputWritable = (dpt, values = null) => WRITABLE_KINDS.includes(dptInputKind(dpt, values));

export function createDptInput({ dpt, values = null, onEnter = null, unitInside = false, initial = null } = {}) {
  let props = { dpt, values, onEnter, unitInside };
  let write = () => false;
  let picker = null;
  let flagsMenu = null;
  let hexField = null;
  const colourRecent = [];
  let read = () => ({ error: t('Bitte einen Wert eingeben.') });
  let rawState = { snap: () => [], restore: () => false };
  const plain = (nodes) => {
    const flat = (n) => n.type === 'checkbox' || n.type === 'radio';
    return {
      snap: () => nodes.map((n) => (flat(n) ? n.checked : n.value)),
      restore: (a) => {
        if (!Array.isArray(a) || a.length !== nodes.length) return false;
        let ok = true;
        nodes.forEach((n, i) => {
          if (flat(n)) { n.checked = !!a[i]; n.dispatchEvent(new Event('change', { bubbles: true })); }
          else { n.value = a[i]; if (n.tagName === 'INPUT') n.dispatchEvent(new Event('input', { bubbles: true })); }
          n.spinner?.sync?.();
          if (n.tagName !== 'INPUT' && !flat(n) && String(n.value) !== String(a[i])) ok = false;
        });
        return ok;
      },
    };
  };
  const element = el('span', 'dpt-input');

  const input = (cls, attrs = {}) => {
    const i = el('input', `dpt-field ${cls}`.trim(), { type: 'text', spellcheck: 'false', ...NO_AUTOFILL, ...attrs });
    i.addEventListener('keydown', (e) => { if (e.key === 'Enter') props.onEnter?.(); });
    return i;
  };
  const spinField = (cls, { min = null, max = null, step = 1, integer = true, value = '', title, extra = null } = {}) => {
    const sp = numberSpinner({ commitDelay: 0, value, min, max, step, integer, title, extra, boxClass: extra ? 'dpt-spin dpt-has-unit' : 'dpt-spin', inputClass: `dpt-field dpt-num ${cls}`, attrs: { spellcheck: 'false', ...NO_AUTOFILL } });
    sp.input.addEventListener('keydown', (e) => { if (e.key === 'Enter') props.onEnter?.(); });
    sp.input.spinBox = sp.element;
    return sp.input;
  };
  const numberField = (cls, min, max, value) => spinField(cls, { min, max, value: String(value) });
  const select = (cls, options) => uiSelect(`tool-select dpt-select ${cls}`.trim(), {}, options.map(([v, text]) => ({ value: String(v), label: text })));
  const unit = (text) => (text ? el('span', 'dpt-unit', { text }) : null);
  const fixedUnit = (text) => (text ? el('span', 'dpt-unit dpt-unit-fixed', { text }) : null);
  const focusOnClick = (node, field) => node?.addEventListener('mousedown', (e) => { e.preventDefault(); field.focus(); field.setSelectionRange?.(field.value.length, field.value.length); });
  const intOr = (x, err) => (Number.isInteger(x) ? x : err);
  const decField = (label, cls, attrs, unitText) => {
    const max = attrs.max === undefined ? null : Number(attrs.max);
    const inside = props.unitInside ? fixedUnit(unitText) : null;
    const field = spinField(cls, { min: attrs.min === undefined ? null : Number(attrs.min), max, step: max !== null && max <= 1 ? 0.1 : 1, integer: attrs.step === '1', value: attrs.value, extra: inside });
    focusOnClick(inside, field);
    return { nodes: [label ? el('span', 'dpt-label', { text: label }) : null, field.spinBox, inside ? null : unit(unitText)], field };
  };
  const part = (checkable, items) => {
    const cb = checkable ? el('input', 'dpt-valid', { type: 'checkbox', checked: true, title: t('Wert gültig (wird vom Empfänger ausgewertet)') }) : null;
    const fields = () => items.flat().map((n) => (n?.matches?.('input') ? n : n?.querySelector?.('input.dpt-field'))).filter(Boolean);
    cb?.addEventListener('change', () => fields().forEach((f) => { f.disabled = !cb.checked; f.spinner?.sync(); }));
    return { node: el('span', 'dpt-part', {}, ...[cb, ...items.flat()].filter(Boolean)), cb, valid: () => (cb ? cb.checked : true) };
  };
  const stepControl = (compact) => {
    const r = el('input', compact ? 'dpt-range dpt-range-compact' : 'dpt-range', { type: 'range', min: '-7', max: '7', step: '1', value: '0', title: t('Schritt: links verringern, rechts erhöhen, Mitte = Stopp') });
    const label = el('span', 'dpt-unit dpt-step-text');
    const show = () => { const n = Number(r.value); label.textContent = n === 0 ? (compact ? '0' : t('Stopp')) : n > 0 ? `+${n}` : `−${-n}`; };
    r.addEventListener('input', show);
    show();
    return { nodes: [r, label], get: () => { const n = Number(r.value); return { control: n > 0 ? 1 : 0, step: Math.abs(n) }; } };
  };
  const badNumbers = () => ({ error: t('Bitte gültige Zahlen eingeben.') });
  const hexColour = (n) => {
    picker?.destroy();
    picker = createColorPicker(null, { value: `#${'00'.repeat(n)}`, white: n === 4, keepInvalid: true, recent: colourRecent });
    picker.input.addEventListener('keydown', (e) => { if (e.key === 'Enter') props.onEnter?.(); });
    const bytes = () => {
      const c = picker.parsed();
      return c ? [...c.rgb, ...(n === 4 ? [c.w ?? parseInt(picker.value.slice(7, 9), 16)] : [])] : null;
    };
    return { nodes: [picker.element], bytes };
  };
  const colourState = () => {
    const pk = picker;
    return {
      snap: () => pk.input.value,
      restore: (text) => {
        if (typeof text !== 'string') return false;
        pk.input.value = text;
        pk.input.dispatchEvent(new Event('input', { bubbles: true }));
        pk.element.classList.toggle('is-invalid', !pk.parsed());
        return true;
      },
    };
  };
  const badColour = () => ({ error: t('Bitte eine Farbe als Hex eingeben (z. B. #FF8000).') });

  function build() {
    picker?.destroy();
    picker = null;
    flagsMenu?.destroy();
    flagsMenu = null;
    hexField?.destroy();
    hexField = null;
    write = () => false;
    rawState = { snap: () => [], restore: () => false };
    const { dpt: id, values: vals } = props;
    const info = dptInfo(id);
    const kind = dptInputKind(id, vals);
    element.dataset.kind = kind;
    element.classList.toggle('dpt-unit-inside', !!props.unitInside);
    let kids = [];
    if (kind === 'list') {
      const s = select('', vals.map((v) => [v.value, v.text || String(v.value)]));
      kids = [s];
      rawState = plain([s]);
      read = () => ({ value: Number(s.value) });
      write = (x) => { const v = flag(x?.value); const ok = x && 'value' in x && vals.some((w) => String(w.value) === String(v)); if (ok) s.value = String(v); return !!ok; };
    } else if (kind === 'bit') {
      const s = select('', [[0, '0'], [1, '1']]);
      kids = [s];
      rawState = plain([s]);
      read = () => ({ value: Number(s.value) });
      write = (x) => { const v = flag(x?.value); const ok = v === 0 || v === 1; if (ok) s.value = String(v); return ok; };
    } else if (kind === 'prio') {
      const s = select('', [[0, t('Keine Priorität, Aus')], [1, t('Keine Priorität, Ein')], [2, t('Priorität, Aus')], [3, t('Priorität, Ein')]]);
      kids = [s];
      rawState = plain([s]);
      read = () => ({ value: { control: Number(s.value) >> 1, value: Number(s.value) & 1 } });
      write = (x) => { const v = x?.value; const ok = v && Number.isInteger(v.control) && Number.isInteger(v.value); if (ok) s.value = String(v.control * 2 + v.value); return !!ok; };
    } else if (kind === 'step') {
      const sc = stepControl(false);
      kids = sc.nodes;
      rawState = plain([sc.nodes[0]]);
      read = () => ({ value: sc.get() });
    } else if (kind === 'time') {
      const now = new Date();
      const day = select('dpt-day', days().map((d, i) => [i, d]));
      day.value = String(weekdayOf(now.getFullYear(), now.getMonth() + 1, now.getDate()));
      const h = numberField('dpt-hh', 0, 23, pad(now.getHours()));
      const m = numberField('dpt-mm', 0, 59, pad(now.getMinutes()));
      const s = numberField('dpt-ss', 0, 59, pad(now.getSeconds()));
      kids = [day, h, el('span', 'dpt-sep', { text: ':' }), m, el('span', 'dpt-sep', { text: ':' }), s];
      rawState = plain([day, h, m, s]);
      read = () => {
        const v = { day: Number(day.value), hour: intOr(num(h.value), null), minute: intOr(num(m.value), null), second: intOr(num(s.value), null) };
        return [v.hour, v.minute, v.second].includes(null) ? { error: t('Bitte eine gültige Uhrzeit eingeben.') } : { value: v };
      };
    } else if (kind === 'date') {
      let day = todayText();
      picker = createDatePicker(null, { value: day, onChange: (d) => { day = d; } });
      kids = [picker.element];
      const dp = picker;
      rawState = {
        snap: () => ({ day, text: dp.input.value }),
        restore: (s) => {
          if (typeof s?.text !== 'string') return false;
          day = parseDay(s.text) ?? '';
          dp.update({ value: day });
          dp.input.value = s.text;
          return true;
        },
      };
      read = () => {
        const d = /^(\d{4})-(\d{2})-(\d{2})$/.exec(picker.input.value ? day : '');
        if (!d) return { error: t('Bitte ein gültiges Datum eingeben.') };
        const [year, month, dd] = d.slice(1).map(Number);
        return { value: { year, month, day: dd } };
      };
    } else if (kind === 'datetime') {
      let summerTouched = false;
      const dayOfText = (text) => { const m = /^(.*\S)\s+(\S+)$/.exec(text.trim()); return parseDay(m ? m[1] : text); };
      const defaultSummer = (day) => { const d = day?.split('-').map(Number); return d ? summerTimeAt(d[0], d[1], d[2]) : false; };
      const chosen = new Set(['year', 'date', 'dayOfWeek', 'time']);
      let followSummer = () => {};
      picker = createDatePicker(null, { value: todayText(), time: true, onChange: () => followSummer() });
      picker.input.addEventListener('keydown', (e) => { if (e.key === 'Enter') props.onEnter?.(); });
      if (defaultSummer(todayText())) chosen.add('summerTime');
      flagsMenu = createUiMultiSelect(null, {
        cls: 'tool-select dpt-select dpt-flags', attrs: { 'aria-label': t('Flags') },
        options: DATETIME_FLAGS().map(([value, label, short]) => ({ value, label, title: short })),
        values: [...chosen], summary: () => t('Flags'),
        onChange: (vals) => { if (vals.includes('summerTime') !== chosen.has('summerTime')) summerTouched = true; chosen.clear(); vals.forEach((v) => chosen.add(v)); },
      });
      followSummer = () => {
        if (summerTouched || !flagsMenu) return;
        const want = defaultSummer(dayOfText(picker.input.value));
        if (want === chosen.has('summerTime')) return;
        if (want) chosen.add('summerTime'); else chosen.delete('summerTime');
        flagsMenu.setValues([...chosen]);
      };
      picker.input.addEventListener('change', () => followSummer());
      kids = [picker.element, flagsMenu.element];
      const dtp = picker;
      const menu = flagsMenu;
      rawState = {
        snap: () => ({ text: dtp.input.value, value: dtp.value, clock: dtp.clock, flags: [...chosen], touched: summerTouched }),
        restore: (s) => {
          if (typeof s?.text !== 'string' || !Array.isArray(s.flags)) return false;
          dtp.update({ value: s.value ?? '', ...(s.clock && { clock: s.clock }) });
          dtp.input.value = s.text;
          chosen.clear(); s.flags.forEach((v) => chosen.add(v));
          summerTouched = !!s.touched;
          menu.setValues([...chosen]);
          return true;
        },
      };
      read = () => {
        const m = /^(.*\S)\s+(\S+)$/.exec(picker.input.value.trim());
        const day = parseDay(m ? m[1] : picker.input.value);
        if (!day) return { error: t('Bitte ein gültiges Datum eingeben.') };
        const tm = parseClock(m ? m[2] : picker.clock);
        if (!tm) return { error: t('Bitte eine gültige Uhrzeit eingeben.') };
        const [year, month, dd] = day.split('-').map(Number);
        const [hour, minute, second] = tm.split(':').map(Number);
        followSummer();
        const on = (k) => chosen.has(k);
        const dayOfWeek = on('dayOfWeek') ? weekdayOf(year, month, dd) : 0;
        return { value: { year, month, day: dd, dayOfWeek, hour, minute, second, flags: {
          noYear: !on('year'), noDate: !on('date'), noDayOfWeek: !on('dayOfWeek'), noTime: !on('time'), summerTime: on('summerTime'),
          noWorkingDay: !on('workingDayValid'), workingDay: on('workingDay'), clockQuality: on('clockQuality'), fault: on('fault') } } };
      };
    } else if (kind === 'scene' || kind === 'scenecontrol') {
      const n = numberField('dpt-scene', 1, 64, 1);
      const scene = () => { const v = num(n.value); return Number.isInteger(v) && v >= 1 && v <= 64 ? v - 1 : null; };
      if (kind === 'scene') {
        kids = [n];
        rawState = plain([n]);
        read = () => (scene() === null ? { error: t('Bitte eine Szene von 1 bis 64 eingeben.') } : { value: scene() });
        write = (x) => { const ok = Number.isInteger(x?.value) && x.value >= 0 && x.value < 64; if (ok) { n.value = String(x.value + 1); n.spinner?.sync?.(); } return ok; };
      } else {
        const name = `dpt-learn-${Math.random().toString(36).slice(2, 8)}`;
        const radio = (v, text, checked) => el('label', 'dpt-radio', {}, el('input', '', { type: 'radio', name, value: String(v), checked }), el('span', '', { text }));
        const act = radio(0, t('Aufrufen'), true);
        const store = radio(1, t('Speichern'), false);
        kids = [act, store, n];
        rawState = plain([act.querySelector('input'), store.querySelector('input'), n]);
        read = () => (scene() === null ? { error: t('Bitte eine Szene von 1 bis 64 eingeben.') }
          : { value: { learn: store.querySelector('input').checked ? 1 : 0, scene: scene() } });
      }
    } else if (kind === 'color') {
      const hc = hexColour(3);
      kids = hc.nodes;
      rawState = colourState();
      read = () => { const b = hc.bytes(); return b ? { value: { r: b[0], g: b[1], b: b[2] } } : badColour(); };
    } else if (kind === 'xyy' || kind === 'xyytrans') {
      const time = kind === 'xyytrans' ? decField(t('Zeit'), 'dpt-pct', { min: '0', max: '6553.5', value: '0' }, 's') : null;
      const x = decField('x', 'dpt-dec', { min: '0', max: '1', value: '0' });
      const y = decField('y', 'dpt-dec', { min: '0', max: '1', value: '0' });
      const br = decField(t('Helligkeit'), 'dpt-pct', { min: '0', max: '100', value: '100' }, '%');
      const gxy = part(true, [x.nodes, y.nodes]);
      const gbr = part(true, [br.nodes]);
      kids = [time ? part(false, [time.nodes]).node : null, gxy.node, gbr.node];
      rawState = plain([...(time ? [time.field] : []), x.field, y.field, br.field, gxy.cb, gbr.cb]);
      read = () => {
        const v = { x: num(x.field.value), y: num(y.field.value), brightness: num(br.field.value), validXy: gxy.valid(), validBrightness: gbr.valid() };
        if (time) { const s = num(time.field.value); v.time = s === null ? null : Math.round(s * 10) * 100; }
        return Object.values(v).includes(null) ? badNumbers() : { value: v };
      };
    } else if (kind === 'cttrans') {
      const time = decField(t('Zeit'), 'dpt-pct', { min: '0', max: '6553.5', value: '0' }, 's');
      const ct = decField(t('Farbtemperatur'), 'dpt-pct', { min: '0', max: '65535', step: '1', value: '2700' }, 'K');
      const br = decField(t('Helligkeit'), 'dpt-pct', { min: '0', max: '100', value: '100' }, '%');
      const g = [part(true, [time.nodes]), part(true, [ct.nodes]), part(true, [br.nodes])];
      kids = g.map((p) => p.node);
      rawState = plain([time.field, ct.field, br.field, ...g.map((p) => p.cb)]);
      read = () => {
        const s = num(time.field.value);
        const v = { time: s === null ? null : Math.round(s * 10) * 100, colourTemperature: num(ct.field.value), brightness: num(br.field.value),
          validTime: g[0].valid(), validColourTemperature: g[1].valid(), validBrightness: g[2].valid() };
        return Object.values(v).includes(null) ? badNumbers() : { value: v };
      };
    } else if (kind === 'rgbw') {
      const hc = hexColour(4);
      kids = hc.nodes;
      rawState = colourState();
      read = () => {
        const b = hc.bytes();
        if (!b) return badColour();
        const pct = (x) => (x * 100) / 255;
        return { value: { r: pct(b[0]), g: pct(b[1]), b: pct(b[2]), w: pct(b[3]), validR: true, validG: true, validB: true, validW: true } };
      };
    } else if (kind === 'ctcontrol' || kind === 'relative') {
      const defs = kind === 'ctcontrol' ? [['ct', 'validCt', t('Farbtemperatur')], ['brightness', 'validBrightness', t('Helligkeit')]]
        : info?.main === 252 ? [['r', 'validR', 'R'], ['g', 'validG', 'G'], ['b', 'validB', 'B'], ['w', 'validW', 'W']]
          : info?.main === 253 ? [['saturation', 'validSaturation', t('Sättigung')], ['colour', 'validColour', t('Farbe')], ['brightness', 'validBrightness', t('Helligkeit')]]
            : [['r', null, 'R'], ['g', null, 'G'], ['b', null, 'B']];
      const ch = defs.map(([k, flag, label]) => {
        const s = stepControl(true);
        return { k, flag, s, p: part(!!flag, [[el('span', 'dpt-label', { text: label }), ...s.nodes]]) };
      });
      kids = ch.map((c) => c.p.node);
      rawState = plain(ch.flatMap((c) => [c.s.nodes[0], ...(c.p.cb ? [c.p.cb] : [])]));
      read = () => {
        const v = {};
        ch.forEach((c) => { v[c.k] = c.s.get(); if (c.flag) v[c.flag] = c.p.valid(); });
        return { value: v };
      };
    } else if (kind === 'bitset') {
      const width = info?.bits ?? 8;
      const fields = bitFields(info?.number ?? '', width);
      const named = fields.length <= 4;
      const boxes = fields.map(({ bit, label }) => {
        const cb = el('input', 'dpt-bit', { type: 'checkbox' });
        const node = el('label', 'dpt-bit-box', { title: named ? '' : `${t('Bit {n}', { n: bit })}: ${label}` }, cb, named ? el('span', '', { text: label }) : null);
        if (!named) cb.setAttribute('aria-label', label);
        return { bit, cb, node };
      });
      const hex = el('span', 'dpt-unit dpt-bits-hex');
      const value = () => boxes.reduce((a, b) => a + (b.cb.checked ? 2 ** b.bit : 0), 0);
      const show = () => { hex.textContent = `0x${value().toString(16).toUpperCase().padStart(width / 4, '0')}`; };
      boxes.forEach((b) => b.cb.addEventListener('change', show));
      const bytes = Array.from({ length: width / 8 }, (_, k) => el('span', 'dpt-bits-byte', {}, ...boxes.filter((b) => b.bit >> 3 === k).map((b) => b.node)));
      kids = [...bytes.filter((b) => b.childNodes.length), hex];
      rawState = plain(boxes.map((b) => b.cb));
      show();
      read = () => ({ value: value() });
    } else if (kind === 'sceneinfo') {
      const n = numberField('dpt-scene', 1, 64, 1);
      const inactive = el('input', 'dpt-valid', { type: 'checkbox' });
      rawState = plain([n, inactive]);
      kids = [n, el('label', 'dpt-radio', {}, inactive, el('span', '', { text: t('inaktiv') }))];
      read = () => {
        const v = num(n.value);
        return Number.isInteger(v) && v >= 1 && v <= 64 ? { value: { inactive: inactive.checked ? 1 : 0, scene: v - 1 } } : { error: t('Bitte eine Szene von 1 bis 64 eingeben.') };
      };
    } else if (kind === 'version') {
      const field = (label, max, title) => ({ label, max, f: spinField('dpt-ver', { min: 0, max, value: '0', title }) });
      const parts = [field(t('Magic'), 31, t('Bereich: {min} … {max}', { min: 0, max: 31 })), field(t('Version'), 31, t('Bereich: {min} … {max}', { min: 0, max: 31 })),
        field(t('Revision'), 63, t('Bereich: {min} … {max}', { min: 0, max: 63 }))];
      kids = parts.flatMap((p) => [el('span', 'dpt-label', { text: p.label }), p.f.spinBox]);
      rawState = plain(parts.map((p) => p.f));
      read = () => {
        const v = parts.map((p) => num(p.f.value));
        const ok = parts.every((p, i) => Number.isInteger(v[i]) && v[i] >= 0 && v[i] <= p.max);
        return ok ? { value: { magic: v[0], version: v[1], revision: v[2] } } : { error: t('Bitte Magic (0–31), Version (0–31) und Revision (0–63) eingeben.') };
      };
    } else if (kind === 'geo') {
      const lon = decField(t('Längengrad'), 'dpt-geo', { value: '0', min: '-180', max: '180' }, '°');
      const lat = decField(t('Breitengrad'), 'dpt-geo', { value: '0', min: '-90', max: '90' }, '°');
      kids = [...lon.nodes, ...lat.nodes];
      rawState = plain([lon.field, lat.field]);
      read = () => {
        const [longitude, latitude] = [num(lon.field.value), num(lat.field.value)];
        return longitude === null || latitude === null ? badNumbers() : { value: { longitude, latitude } };
      };
    } else if (kind === 'char' || kind === 'text') {
      const f = input('dpt-text', { maxlength: kind === 'char' ? '1' : info?.main === 16 ? '14' : false, placeholder: kind === 'char' ? t('Zeichen') : '' });
      kids = [f];
      rawState = plain([f]);
      read = () => (kind === 'char' && f.value === '' ? { error: t('Bitte ein Zeichen eingeben.') } : { value: f.value });
      write = (x) => { const ok = typeof x?.value === 'string'; if (ok) f.value = x.value; return ok; };
    } else if (kind === 'number') {
      const lo = Number.isFinite(info?.min) ? info.min : null;
      const hi = Number.isFinite(info?.max) ? info.max : null;
      const start = lo !== null && lo > 0 ? lo : hi !== null && hi < 0 ? hi : 0;
      const f = input('dpt-number', { value: String(start), ...(lo !== null && hi !== null ? { title: t('Bereich: {min} … {max}', { min: lo, max: hi }) } : {}) });
      if (props.unitInside && info?.unit) {
        const u = fixedUnit(info.unit);
        focusOnClick(u, f);
        kids = [el('span', 'dpt-unit-box', {}, f, u)];
      } else kids = [f, unit(info?.unit)];
      rawState = plain([f]);
      read = () => { const v = num(f.value); return v === null ? { error: t('Bitte eine Zahl eingeben.') } : { value: v }; };
      write = (x) => { const ok = typeof x?.value === 'number' && Number.isFinite(x.value); if (ok) f.value = String(x.value).replace('.', ','); return ok; };
    } else {
      const bits = info?.bits ?? null;
      const length = bits && (bits <= 8 || bits % 8 === 0) ? Math.ceil(bits / 8) : null;
      hexField = createHexInput({ length, inputClass: 'dpt-field dpt-hex', onEnter: () => props.onEnter?.() });
      kids = [hexField.element, el('span', 'dpt-unit', { text: t('Hexadecimal') })];
      const hf = hexField;
      rawState = {
        snap: () => hf.element.value,
        restore: (text) => { if (typeof text !== 'string') return false; hf.element.value = text; hf.element.dispatchEvent(new Event('input', { bubbles: true })); return true; },
      };
      read = () => { const b = hexField.value(); return b ? { hex: Array.from(b) } : { error: t('Bitte Hex-Oktette eingeben (z. B. 01 oder 0C 1A).') }; };
      write = (x) => { const ok = Array.isArray(x?.hex) && x.hex.every((b) => Number.isInteger(b) && b >= 0 && b <= 255); if (ok) hexField.setValue(x.hex); return ok; };
    }
    element.replaceChildren(...kids.filter(Boolean).map((n) => n.spinBox ?? n));
  }
  build();
  if (initial) write(initial);

  return {
    element,
    read: () => read(),
    write: (input) => write(input),
    snapshot: () => ({ dpt: props.dpt, kind: element.dataset.kind, v: rawState.snap() }),
    restore: (s) => !!s && s.dpt === props.dpt && s.kind === element.dataset.kind && rawState.restore(s.v),
    focus: () => element.querySelector('input, .ui-sel')?.focus(),
    update(next = {}) {
      const changed = next.dpt !== props.dpt || next.values !== props.values;
      props = { ...props, ...next };
      if (changed) build();
    },
    destroy() { picker?.destroy(); picker = null; flagsMenu?.destroy(); flagsMenu = null; hexField?.destroy(); hexField = null; element.replaceChildren(); },
  };
}

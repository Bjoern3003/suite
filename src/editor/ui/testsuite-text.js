import { N_, localeOf } from '../../shared/core/i18n.js';
import { decimalText } from '../../shared/core/format.js';
import { dptRange } from '../../shared/core/dpt-spec.js';
import { dptById } from '../../shared/core/group-addresses.js';
import { gaAddressText, telegramValue } from '../core/group-monitor.js';
import { dataOf, resolveStep } from '../core/testsuite.js';

export const KIND_ICONS = Object.freeze({ send: 'transfer-right', check: 'clipboard-search-outline', read: 'eye-outline', pause: 'timer-sand' });
export const UNKNOWN_ICON = 'help-circle-outline';
export const kindIcon = (kind) => KIND_ICONS[kind] ?? UNKNOWN_ICON;

const STEP_LABELS = {
  addFolder: [N_('Testordner „{name}“ angelegt')],
  renameFolder: [N_('Testordner in „{name}“ umbenannt')],
  removeFolder: [N_('Testordner „{name}“ gelöscht')],
  addTest: [N_('Test „{name}“ angelegt')],
  renameTest: [N_('Test in „{name}“ umbenannt')],
  duplicateTest: [N_('Test „{name}“ dupliziert')],
  removeTest: [N_('Test „{name}“ gelöscht')],
  change: [N_('Test „{name}“ geändert')],
  update: [N_('Test „{name}“: Element geändert'), N_('Test „{name}“: {n} Elemente geändert')],
  insert: [N_('Test „{name}“: Element eingefügt'), N_('Test „{name}“: {n} Elemente eingefügt')],
  duplicate: [N_('Test „{name}“: Element dupliziert'), N_('Test „{name}“: {n} Elemente dupliziert')],
  remove: [N_('Test „{name}“: Element gelöscht'), N_('Test „{name}“: {n} Elemente gelöscht')],
  move: [N_('Test „{name}“: Element verschoben'), N_('Test „{name}“: {n} Elemente verschoben')],
  type: [N_('Test „{name}“: Typ geändert'), N_('Test „{name}“: Typ von {n} Elementen geändert')],
  ga: [N_('Test „{name}“: Gruppenadresse geändert'), N_('Test „{name}“: {n} Gruppenadressen übernommen')],
};
export function historyLabel(action, name, n = 1) {
  const [one, many] = STEP_LABELS[action] ?? STEP_LABELS.change;
  return n > 1 && many ? { key: many, params: { name, n } } : { key: one, params: { name } };
}

const KIND_LABELS = { send: N_('Senden'), check: N_('Prüfen'), read: N_('Lesen'), pause: N_('Warten') };
export const kindLabel = (kind, t) => t(KIND_LABELS[kind] ?? N_('Unbekannt'));

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const langOf = (ctx) => ctx.lang ?? 'de';

function gaLabel(ga, ctx) {
  const address = gaAddressText(ga, ctx.gaStyle ?? 'ThreeLevel');
  const name = ctx.gaName?.(ga);
  return name ? `${address} ${name}` : address;
}
const hasGa = (step) => Number.isInteger(step.ga) && step.ga >= 0 && step.ga <= 65535;

export function valueText(dpt, input, ctx) {
  const { t } = ctx;
  if (!input || typeof input !== 'object') return t('(kein Wert)');
  const values = dpt ? dptById(ctx.dpts, dpt)?.values ?? null : null;
  const show = (data) => telegramValue({ data }, dpt || null, values, langOf(ctx)).text;
  if (Array.isArray(input.hex)) return show(input.hex);
  if (!('value' in input)) return t('(kein Wert)');
  if (!dpt) return String(input.value);
  const d = dataOf(dpt, input);
  return d.error ? String(input.value) : show(d.data);
}

export const readText = (value, dpt, ctx) => ctx.t('Gelesen: {value}', { value: valueText(dpt, { hex: value?.data ?? [] }, ctx) });

function clockText(iso, ctx) {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleTimeString(localeOf(langOf(ctx)), { timeStyle: 'medium' });
}

export function resultInfo(rawStep, result, ctx) {
  const { t } = ctx;
  const value = result?.value;
  const time = value ? clockText(value.time, ctx) : '';
  if (!time) return '';
  const lines = [];
  const step = resolveStep(rawStep);
  if (step?.kind === 'check' && result.state === 'done') lines.push(t('Verglichen: {value}', { value: dataText(step, value, ctx) }));
  lines.push(value.beforeSend ? t('Empfangen um {time}, vor dem letzten Senden', { time }) : t('Empfangen um {time}', { time }));
  return lines.join('\n');
}

export function copyName(name, taken, t) {
  const used = new Set(taken);
  let out = t('{name} (Kopie)', { name });
  for (let n = 2; used.has(out); n++) out = t('{name} (Kopie {n})', { name, n });
  return out;
}

function numberText(v, dpt, ctx) {
  if (!isNum(v)) return String(v ?? '');
  const unit = dpt ? dptRange(dpt)?.unit ?? '' : '';
  const text = decimalText(v, { lang: langOf(ctx), decimals: Math.min(3, String(v).split('.')[1]?.length ?? 0) });
  return unit ? `${text}${unit === '%' ? '' : ' '}${unit}` : text;
}

function msText(ms, t) {
  return ms % 1000 === 0 ? t('{n} s', { n: ms / 1000 }) : t('{n} ms', { n: ms });
}

function pauseName(step, ctx) {
  const { t } = ctx;
  const parts = [[isNum(step.sec) ? step.sec : 0, N_('{n} s')], [isNum(step.ms) ? step.ms : 0, N_('{n} ms')]].filter(([n]) => n > 0).map(([n, text]) => t(text, { n }));
  const duration = parts.length === 2 ? t('{a} und {b}', { a: parts[0], b: parts[1] }) : parts[0] ?? t('{n} ms', { n: 0 });
  return t('Warte {duration}', { duration });
}

function checkName(step, ga, ctx) {
  const { t } = ctx;
  if (step.cond === 'range') return t('Prüfe {ga} im Bereich {from} bis {to}', { ga, from: numberText(step.from, step.dpt, ctx), to: numberText(step.to, step.dpt, ctx) });
  if (step.cond === 'any') return t('Prüfe {ga}: Wert eingetroffen', { ga });
  return t('Prüfe {ga} = {value}', { ga, value: valueText(step.dpt, step.input, ctx) });
}

export function stepName(rawStep, ctx) {
  const { t } = ctx;
  const step = resolveStep(rawStep);
  switch (step?.kind) {
    case 'send':
      if (!hasGa(step)) return t('Schreibe auf – (keine Gruppenadresse)');
      return t('Schreibe auf {ga}: {value}', { ga: gaLabel(step.ga, ctx), value: valueText(step.dpt, step.input, ctx) });
    case 'check': {
      if (!hasGa(step)) return t('Prüfe – (keine Gruppenadresse)');
      const text = checkName(step, gaLabel(step.ga, ctx), ctx);
      return step.wait === true && isNum(step.timeoutMs) ? t('{text} und warte höchstens {time}', { text, time: msText(step.timeoutMs, t) }) : text;
    }
    case 'read': {
      if (!hasGa(step)) return t('Lese – (keine Gruppenadresse)');
      const ga = gaLabel(step.ga, ctx);
      return step.wait === true && isNum(step.timeoutMs) ? t('Lese {ga} und warte höchstens {time}', { ga, time: msText(step.timeoutMs, t) }) : t('Lese {ga}', { ga });
    }
    case 'pause':
      return pauseName(step, ctx);
    default:
      return t('Unbekanntes Element');
  }
}

const INVALID_TEXT = {
  unknownKind: N_('Unbekannte Art'),
  noGa: N_('keine Gruppenadresse'),
  noDpt: N_('kein Datenpunkttyp'),
  noValue: N_('kein Wert'),
  badValue: N_('Wert passt nicht zum Datenpunkttyp'),
  badCond: N_('ungültige Bedingung'),
  noRangeDpt: N_('Bereich nur bei Zahlentypen'),
  badRange: N_('Bereich ungültig (Von größer als Bis)'),
  badTimeout: N_('Höchstzeit außerhalb von 1 bis 600 s'),
  badPause: N_('ungültige Dauer'),
};

const dataText = (step, v, ctx) => valueText(step?.dpt, { hex: v?.data ?? [] }, ctx);

const rawText = (v) => (v?.small === true && (v.data ?? []).length === 1 ? String(v.data[0]) : (v?.data ?? []).map((b) => Number(b).toString(16).toUpperCase().padStart(2, '0')).join(' '));

export function stepReason(rawStep, reason, ctx) {
  const { t } = ctx;
  if (isNum(reason?.timeoutMs) && reason.code !== 'noAnswer') {
    const time = msText(reason.timeoutMs, t);
    if (reason.code === 'noValue') return t('Innerhalb von {time} ist kein Wert eingetroffen.', { time });
    const { timeoutMs, ...rest } = reason;
    return t('Innerhalb von {time} kein passender Wert. {reason}', { time, reason: stepReason(rawStep, rest, ctx) });
  }
  const step = resolveStep(rawStep);
  switch (reason?.code) {
    case 'noValue':
      return t('Seit dem Start des Tests ist kein Wert eingetroffen.');
    case 'mismatch':
      return t('Erwartet: {expected} · Empfangen: {received}', { expected: dataText(step, reason.expected, ctx), received: dataText(step, reason.received, ctx) });
    case 'outOfRange':
      return t('Erwartet: {from} bis {to} · Empfangen: {received}', {
        from: numberText(reason.from, step?.dpt, ctx), to: numberText(reason.to, step?.dpt, ctx),
        received: isNum(reason.value) ? numberText(reason.value, step?.dpt, ctx) : dataText(step, reason.received, ctx),
      });
    case 'undecodable':
      return t('Der empfangene Wert passt nicht zum Datentyp: {value}', { value: rawText(reason.received) });
    case 'noAnswer':
      return isNum(reason.timeoutMs) ? t('Keine Antwort innerhalb von {time}.', { time: msText(reason.timeoutMs, t) }) : t('Keine Antwort.');
    case 'send':
      return reason.message ? t('Senden fehlgeschlagen: {message}', { message: reason.message }) : t('Senden fehlgeschlagen ({code}).', { code: reason.sendCode ?? '' });
    case 'invalid': {
      const list = (reason.errors ?? []).map((c) => (INVALID_TEXT[c] ? t(INVALID_TEXT[c]) : String(c))).join(', ');
      return list ? t('Das Element ist unvollständig: {list}', { list }) : t('Das Element ist unvollständig.');
    }
    case 'unknownKind':
      return t('Dieses Element kennt diese Version nicht.');
    default:
      return t('Fehlgeschlagen');
  }
}

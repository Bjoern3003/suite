import { t, uiLang } from '../../../ui/i18n.js';
import { DPT_NAME } from '../core/graph.js';

const fmtNum = (x, digits = 1) => new Intl.NumberFormat(uiLang(), { maximumFractionDigits: digits }).format(x);
export function fmtDuration(ms) {
  if (ms > 0 && ms % 3600000 === 0) return `${fmtNum(ms / 3600000)} h`;
  if (ms > 0 && ms % 60000 === 0) return `${fmtNum(ms / 60000)} min`;
  return `${fmtNum(ms / 1000)} s`;
}
const join = (parts) => parts.filter(Boolean).join(', ');

function valueText(s, fnText) {
  switch (s.mode) {
    case 0: return t('nicht senden');
    case 1: {
      if (s.fixed) return t('fester Wert');
      if (s.dpt === '16') return t('„{text}“', { text: s.value });
      if (s.dpt === '17') return t('Szene {n}', { n: fmtNum(Number(s.value), 0) });
      const x = Number(s.value);
      return Number.isFinite(x) ? fmtNum(x, s.dpt === '14' ? 7 : 2) : s.value;
    }
    case 2: return t('Wert von E1');
    case 3: return t('Wert von E2');
    case 9: return s.ko.rel ? t('Wert von relativem KO ({n})', { n: `${s.ko.number > 0 ? '+' : ''}${s.ko.number}` }) : t('Wert von KO {n}', { n: s.ko.number });
    case 8: { const x = fnText?.(s.fn); return x ? t('Funktion {text}', { text: x }) : t('Funktion {n}', { n: s.fn }); }
    case 4: return t('Read Request senden');
    case 5: return t('„Gerät zurücksetzen“ senden');
    case 6: return t('Buzzer schalten');
    case 7: return t('Status-LED schalten');
    default: return t('Aktion {n}', { n: s.mode });
  }
}
const lockText = (s) => (s.channel == null ? (s.inverted ? t('Sperre durch ungültigen Kanal (invertiert)') : t('Sperre durch ungültigen Kanal')) : s.inverted ? t('Sperre durch Kanal {n} (invertiert)', { n: s.channel }) : t('Sperre durch Kanal {n}', { n: s.channel }));
const trigger = (k) => (k === 1 ? t('AUS senden') : k === 2 ? t('EIN senden') : k === 3 ? t('aktuellen Wert senden') : '');

export function stepText(s, opt = {}) {
  switch (s.kind) {
    case 'stair':
      return join([t('Treppenlicht {time}', { time: fmtDuration(s.ms) }), !s.retrigger && t('nicht nachtriggerbar'), !s.off && t('kein Aus'), s.blinkMs > 0 && t('blinkt alle {time}', { time: fmtDuration(s.blinkMs) })]);
    case 'delayOn':
      return join([t('Einschaltverzögerung {time}', { time: fmtDuration(s.ms) }), s.repeat === 1 && t('erneutes EIN verlängert'), s.repeat === 2 && t('erneutes EIN schaltet sofort'), s.reset === 0 && t('AUS bricht nicht ab')]);
    case 'delayOff':
      return join([t('Ausschaltverzögerung {time}', { time: fmtDuration(s.ms) }), s.repeat === 1 && t('erneutes AUS verlängert'), s.repeat === 2 && t('erneutes AUS schaltet sofort'), s.reset === 0 && t('EIN bricht nicht ab')]);
    case 'filter':
      return s.mode === 1 ? t('Wiederholungsfilter: nur EIN-Wiederholungen') : s.mode === 2 ? t('Wiederholungsfilter: nur AUS-Wiederholungen') : t('Wiederholungsfilter: nur Wechsel');
    case 'repeatOn': return t('Wiederholung EIN alle {time}', { time: fmtDuration(s.ms) });
    case 'repeatOff': return t('Wiederholung AUS alle {time}', { time: fmtDuration(s.ms) });
    case 'lock':
      return join([lockText(s),
        trigger(s.onLock) && t('Sperren: {action}', { action: trigger(s.onLock) }), trigger(s.onUnlock) && t('Entsperren: {action}', { action: trigger(s.onUnlock) })]);
    case 'internal':
      return !s.on && !s.off ? t('nicht intern weiter') : s.on ? t('intern nur EIN weiter') : t('intern nur AUS weiter');
    case 'dpt':
      return join([t('Ausgang als {dpt}', { dpt: DPT_NAME[s.dpt] ?? `DPT ${s.dpt}` }), s.onChange && t('nur geänderte Werte')]);
    case 'values':
      if (s.on.mode === 0 && s.off.mode === 0) return t('Ausgang sendet nicht');
      return join([t('EIN → {value}', { value: valueText(s.on, opt.fnText) }), t('AUS → {value}', { value: valueText(s.off, opt.fnText) })]);
    default: return '';
  }
}
export const stepLines = (steps, opt = {}) => steps.map((s) => ({ kind: s.kind, icon: s.icon, text: stepText(s, opt) }));

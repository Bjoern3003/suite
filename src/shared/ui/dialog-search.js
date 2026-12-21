import { N_ } from '../core/i18n.js';
import { compileQuery } from '../core/search-query.js';

export function guardDialogEsc(dlg, box, close, { signal } = {}) {
  let state = { builder: false, filled: false, inBox: false };
  const input = () => box.querySelector('input');
  dlg.addEventListener('keydown', (e) => {
    state = e.key === 'Escape'
      ? { builder: !!e.target?.closest?.('.search-builder-popup'), filled: !!input()?.value.trim(), inBox: box.contains(e.target) }
      : { builder: false, filled: false, inBox: false };
  }, { capture: true, signal });
  dlg.addEventListener('cancel', (e) => {
    e.preventDefault();
    const { builder, filled, inBox } = state;
    state = { builder: false, filled: false, inBox: false };
    if (builder) return;
    if (filled) {
      if (!inBox && input()) { input().value = ''; input().dispatchEvent(new Event('input', { bubbles: true })); }
      return;
    }
    close();
  }, { signal });
  dlg.addEventListener('close', () => close(), { signal });
}

export const SUGGEST_GA_FIELDS = [
  { key: 'ga', kind: 'ga', label: N_('Gruppenadresse') },
  { key: 'name', kind: 'text', label: N_('Name') },
];
export const SUGGEST_PA_FIELDS = [
  { key: 'pa', kind: 'pa', label: N_('Physikalische Adresse') },
  { key: 'name', kind: 'text', label: N_('Name') },
];
export const SUGGEST_TEXT_FIELDS = [
  { key: 'value', kind: 'text', label: N_('Name') },
  { key: 'label', kind: 'text', label: N_('Beschriftung') },
];

export function suggestFilter(text, fields, gaStyle) {
  const query = compileQuery(String(text ?? ''), fields, { gaStyle, named: false });
  return query.empty ? () => true : (get) => query.match(get);
}

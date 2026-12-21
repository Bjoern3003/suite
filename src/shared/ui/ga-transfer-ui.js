import { el } from './dom.js';
import { N_ } from '../core/i18n.js';
import { t } from './i18n.js';

const NAMES_TEXT = { levels: N_('Einzeln (je Stufe eine Spalte)'), leaf: N_('Nur Name') };
const PATH_TEXT = { 3: N_('Kombiniert (Haupt > Mittel > Gruppe)'), 2: N_('Kombiniert (Haupt > Gruppe)'), free: N_('Kombiniert (Bereich > Bereich > Gruppenadresse)') };
const ADDRESS_TEXT = { parts: N_('Getrennt (je Stufe eine Zahl)'), number: N_('Kombinierte Zahl (16 Bit)') };
const TEXT_FORM = { 3: N_('Textform (x/y/z)'), 2: N_('Textform (x/y)') };
export const namesOptions = (levels, allowed) => allowed.map((v) => ({ value: v, label: t(v === 'path' ? PATH_TEXT[levels] : NAMES_TEXT[v]) }));
export const addressOptions = (levels, allowed) => allowed.map((v) => ({ value: v, label: t(v === 'text' ? TEXT_FORM[levels] : ADDRESS_TEXT[v]) }));

export function radioGroup({ key, legend, name, options, value }) {
  const inputs = new Map();
  const group = el('div', 'ui-radio-group');
  for (const o of options) {
    const input = el('input', '', { type: 'radio', name, value: o.value, id: `${name}-${o.value}`, disabled: !!o.disabled, checked: o.value === value });
    inputs.set(o.value, input);
    group.append(el('label', 'ui-radio', { for: input.id, ...(o.title && { title: o.title }) }, input, el('span', '', { text: o.label })));
  }
  const box = el('fieldset', 'form-field ga-radios', { role: 'radiogroup', 'data-key': key }, el('legend', 'form-label', { text: legend }), group);
  Object.defineProperty(box, 'value', {
    get: () => [...inputs].find(([, i]) => i.checked)?.[0] ?? '',
    set: (v) => { for (const [k, i] of inputs) i.checked = k === v; },
  });
  box.inputs = inputs;
  return box;
}

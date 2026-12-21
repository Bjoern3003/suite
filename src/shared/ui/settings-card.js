import { el } from './dom.js';
import { t } from './i18n.js';
import { uiSelect, labelSelect } from './ui-select.js';
import { languageOptions } from '../core/ui-language.js';

export function sectionHead(icon, title, action = null) {
  return el('header', 'settings-section-head', {},
    el('span', `settings-section-icon mdi mdi-${icon}`, { 'aria-hidden': 'true' }),
    el('h3', 'settings-section-title', { text: title }),
    action);
}

export function resetButton(action, isDefault, run, { plural = false } = {}) {
  const title = plural ? t('Auf Standardwerte zurücksetzen') : t('Auf Standardwert zurücksetzen');
  const btn = el('button', 'tool-btn', { type: 'button', 'data-action': action, title }, el('span', 'mdi mdi-restore'), el('span', '', { text: plural ? t('Standardwerte') : t('Standardwert') }));
  btn.update = () => { btn.disabled = !!isDefault(); };
  btn.addEventListener('click', () => { run(); btn.update(); });
  btn.update();
  return btn;
}

export function renderLanguageSection({ sectionHead: head = sectionHead, id = 'settings-lang', value, onChange, extraHints = [], onReload = null, signal } = {}) {
  const stored = () => value() ?? '';
  const sel = uiSelect('project-input project-select', { id },
    languageOptions(stored()).map((o) => ({ value: o.value, label: o.own ? o.label : t(o.label), selected: stored() === o.value })), { search: false });
  sel.addEventListener('change', () => onChange(sel.value, sel), signal ? { signal } : undefined);
  const box = el('div', 'project-select-box settings-field', {}, sel, el('span', 'project-select-chevron mdi mdi-chevron-down'));
  const reset = resetButton('lang-default', () => stored() === '', () => { sel.value = ''; onChange('', sel); });
  const lab = el('label', 'project-setting-label', { for: id, text: t('Bevorzugte Sprache') });
  labelSelect(lab, sel);
  const reloadBox = el('div', 'settings-reload', { hidden: true });
  if (onReload) {
    const reload = el('button', 'tool-btn', { type: 'button' }, el('span', 'mdi mdi-reload'), el('span', '', { text: t('Jetzt neu laden') }));
    reload.addEventListener('click', () => { onReload(); });
    reloadBox.append(reload);
  }
  const section = el('section', 'settings-section', { 'data-section': 'lang' },
    head('translate', t('Bevorzugte Sprache'), reset),
    el('div', 'project-setting', {}, lab,
      el('p', 'settings-hint', { text: t('Gilt für die Oberfläche und für Texte aus Produktdateien (knxprod). Die Oberfläche gibt es auf Deutsch und Englisch, bei anderen Sprachen auf Englisch. Enthält eine Produktdatei die gewählte Sprache nicht, wird ihre Grundsprache verwendet.') }),
      el('div', 'settings-field-inline', {}, box, ...(onReload ? [reloadBox] : [])),
      ...extraHints.map((x) => el('p', 'settings-hint', { text: x }))));
  section.select = sel;
  section.reset = reset;
  section.setReloadPending = (on) => { reloadBox.hidden = !on; };
  return section;
}

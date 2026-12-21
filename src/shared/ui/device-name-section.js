import { el } from './dom.js';
import { t } from './i18n.js';
import { resetButton } from './settings-card.js';

export function renderDeviceNameSection({ sectionHead, id = 'settings-description-in-name', checked = false, onChange, onReset = null }) {
  const box = el('input', 'form-check', { type: 'checkbox', id });
  box.checked = checked;
  const reset = onReset ? resetButton('device-name-default', () => !box.checked, () => { box.checked = false; onChange?.(box); }) : null;
  const refreshReset = () => { reset?.update(); };
  box.addEventListener('change', () => { onChange?.(box); refreshReset(); });
  const section = el('section', 'settings-section', { 'data-section': 'device-name' },
    sectionHead('tag-text-outline', t('Gerätename'), reset),
    el('div', 'project-setting', {},
      el('p', 'settings-hint', { text: t('Die ETS setzt den Anfang der Beschreibung vor den Gerätenamen: die ersten 50 Zeichen, Zeilenumbrüche als Leerzeichen. Ist das Kästchen gesetzt, werden die Geräte ebenso angezeigt.') }),
      el('label', 'settings-check', { for: id }, box, el('span', '', { text: t('Beschreibung vor dem Gerätenamen zeigen') }))));
  section.refreshReset = refreshReset;
  return section;
}

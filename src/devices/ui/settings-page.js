import { el } from '../../shared/ui/dom.js';
import { t } from '../../shared/ui/i18n.js';
import { uiLangForLang } from '../../shared/ui/ui-language.js';
import { descriptionMode } from './description-mode.js';
import { renderDeviceNameSection } from '../../shared/ui/device-name-section.js';
import { sectionHead, resetButton, renderLanguageSection } from '../../shared/ui/settings-card.js';
import { errorText } from './labels.js';
import { createViewFrame } from '../../shared/ui/side-nav.js';
import { renderKeyringSection } from '../../shared/ui/keyring-section.js';
import { renderConnectionsSection } from '../../shared/ui/connections-section.js';
import { renderApduMaxSection } from '../../shared/ui/apdu-max-section.js';
import { renderAboutSection } from '../../shared/ui/about-section.js';
import { renderFlashLogSection } from './flash-log-section.js';
import { signHintShown, setSignHintShown } from './sign-hint.js';

function languageCard(api, { setStatus }) {
  const slot = el('div', '', { hidden: true });
  const browser = () => (navigator.languages?.length ? navigator.languages : [navigator.language].filter(Boolean));
  api.language.get().then(({ lang }) => {
    let stored = lang ?? '';
    const card = renderLanguageSection({ sectionHead, id: 'devices-settings-lang', value: () => stored, onReload: () => location.reload(),
      onChange: async (v, sel) => {
        const before = stored;
        try {
          const r = await api.language.set(v);
          stored = r.lang ?? '';
          const pending = uiLangForLang(stored, browser()) !== document.documentElement.lang;
          if (pending) setStatus(t('Gespeichert. Die Sprache gilt nach dem Neuladen der Seite.'));
          card.setReloadPending(pending);
        } catch (e) {
          stored = before;
          sel.value = stored;
          setStatus(errorText(e), true);
        }
        card.reset.update();
      } });
    slot.replaceWith(card);
  }).catch((e) => {
    slot.replaceWith(el('section', 'settings-section', { 'data-section': 'lang' }, sectionHead('translate', t('Bevorzugte Sprache'))));
    setStatus(errorText(e), true);
  });
  return slot;
}

function deviceNameCard(api, { sectionHead, setStatus }) {
  const section = renderDeviceNameSection({ sectionHead, id: 'devices-settings-description', checked: descriptionMode.on(), onChange: async (box) => {
    try {
      const r = await api.language.setDescriptionInName(box.checked);
      descriptionMode.apply(r?.descriptionInName);
    } catch (e) {
      box.checked = descriptionMode.on();
      setStatus(errorText(e), true);
    }
    section.refreshReset();
  }, onReset: true });
  descriptionMode.refresh(api).then(() => { section.querySelector('input').checked = descriptionMode.on(); section.refreshReset(); });
  return section;
}

function exportCard({ setStatus }) {
  const box = el('input', 'form-check', { type: 'checkbox', id: 'devices-settings-sign-hint' });
  box.checked = signHintShown();
  const reset = resetButton('sign-hint-default', () => box.checked, () => { box.checked = true; box.dispatchEvent(new Event('change')); });
  box.addEventListener('change', () => {
    if (!setSignHintShown(box.checked)) { box.checked = signHintShown(); setStatus(t('Einstellung konnte nicht auf dem Server gespeichert werden.'), true); }
    reset.update();
  });
  return el('section', 'settings-section', { 'data-section': 'export' }, sectionHead('package-down', t('Export'), reset),
    el('div', 'project-setting', {},
      el('p', 'settings-hint', { text: t('Fragt vor dem Herunterladen einer unsignierten Produktdatei (knxprod) aus dem Katalog nach. Abgeschaltet lädt „Erstelle .knxprod“ ohne Rückfrage – signiert, wenn signiert werden kann, sonst unsigniert.') }),
      el('label', 'settings-check', { for: 'devices-settings-sign-hint' }, box, el('span', '', { text: t('Hinweis beim Export ohne Signatur anzeigen') }))));
}

export function createSettingsPage({ host, api, setStatus = () => {} }) {
  const ctx = { config: { api: { keyring: api.keyring, apduMax: api.apduMax, diagnostics: api.diagnostics, about: api.about, update: api.update } }, setStatus };
  let current = 'general';
  const content = el('div', 'settings-sections');

  const areas = () => [
    { id: 'general', icon: 'cog-outline', title: t('Allgemein'), build: () => [languageCard(api, { setStatus }), ...(api.about ? [renderAboutSection(ctx, { sectionHead })] : []), deviceNameCard(api, { sectionHead, setStatus }), exportCard({ setStatus })] },
    { id: 'connections', icon: 'ethernet-cable', title: t('Verbindungen'), build: () => [renderConnectionsSection(ctx, { sectionHead }), renderKeyringSection(ctx, { sectionHead }), renderApduMaxSection(ctx, { sectionHead })] },
    ...(api.flashLog ? [{ id: 'diagnostics', icon: 'stethoscope', title: t('Diagnose'), build: () => [renderFlashLogSection({ api, setStatus }, { sectionHead })] }] : []),
  ];

  function draw() {
    const area = areas().find((a) => a.id === current) ?? areas()[0];
    content.dataset.area = area.id;
    content.replaceChildren(...area.build());
  }

  const frame = createViewFrame({
    icon: 'cog-outline', title: t('Einstellungen'), items: areas(), selected: current, cls: 'settings-frame devices-settings',
    onSelect: (id) => { current = id; frame.select(id); draw(); },
  });
  frame.main.append(el('div', 'settings-page', {}, content));
  host.append(frame.element);

  return {
    element: frame.element,
    show() { draw(); },
    hide() { content.replaceChildren(); },
    setVisible(on) { frame.element.hidden = !on; if (on) draw(); else content.replaceChildren(); },
    destroy() { frame.destroy(); frame.element.remove(); },
  };
}

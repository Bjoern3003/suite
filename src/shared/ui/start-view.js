import { el, $ } from './dom.js';
import { t, tn, locale } from './i18n.js';
import { fmtBytes } from '../core/format.js';
import { N_ } from '../core/i18n.js';

const PROJECT_FACTS = [
  ['content-save-off-outline', N_('Nichts wird gespeichert.'), N_('Das Projekt liegt nur im Arbeitsspeicher dieses Browser-Tabs. Neu laden oder Schließen verwirft es.')],
  ['package-variant-closed', N_('Kein Import in den Katalog.'), N_('Die Applikationen kommen aus dem Projekt selbst; der Katalog bleibt unverändert.')],
  ['flask-outline', N_('Ausprobieren erlaubt.'), N_('Parameter ändern, Geräte duplizieren und auf neuere Versionen aktualisieren – alles gilt nur, bis das Projekt geschlossen wird.')],
  ['lock-outline', N_('Geschützte Projekte'), N_('fragen nach dem Passwort; es dient nur zum Entschlüsseln.')],
  ['tab', N_('Mehrere Projekte'), N_('gleichzeitig – jedes in einem eigenen Reiter.')],
];
const CATALOG_FACTS = [
  ['database-outline', N_('Bleibt erhalten.'), N_('Importierte Produkte und geänderte Parameter speichert der Browser dauerhaft – nur in diesem Browser auf diesem Gerät.')],
  ['cloud-off-outline', N_('Kein Server.'), N_('Dateien werden im Browser gelesen und nirgends hochgeladen.')],
  ['file-document-outline', N_('Formate:'), N_('.knxprod (ETS4 bis ETS6). Ältere .vd4/.vd5 in der ETS öffnen und als Projekt (.knxproj) exportieren.')],
  ['delete-outline', N_('Aufräumen:'), N_('einzelne Produkte im Katalog „Entfernen“, alles mit „Alle Daten löschen“; die Belegung steht unter „Einstellungen“.')],
];

export function createStartView(ctx) {
  const overlay = $('#drop-overlay');
  const text = overlay && [...overlay.childNodes].reverse().find((n) => n.nodeType === Node.TEXT_NODE && n.textContent.trim());
  if (text) {
    const original = text.textContent;
    addEventListener('dragenter', () => {
      text.textContent = ctx.view === 'start' ? ` ${t('.knxproj zum Öffnen als Projekt, .knxprod zum Import in den Katalog ablegen')}` : original;
    });
  }

  const facts = (list) => el('ul', 'start-facts', {}, ...list.map(([icon, lead, rest]) => el('li', 'start-fact', {},
    el('span', `start-fact-icon mdi mdi-${icon}`, { 'aria-hidden': 'true' }),
    el('span', 'start-fact-text', {}, el('strong', '', { text: t(lead) }), document.createTextNode(` ${t(rest)}`)))));
  const card = (key, icon, title, badge, intro, ...rest) => el('section', 'start-card', { 'data-card': key, 'aria-labelledby': `start-${key}-title` },
    el('header', 'start-card-head', {},
      el('span', `start-card-icon mdi mdi-${icon}`, { 'aria-hidden': 'true' }),
      el('h2', 'start-card-title', { id: `start-${key}-title`, text: title }),
      el('span', 'start-badge', { text: badge })),
    el('p', 'start-intro', { text: intro }),
    ...rest);
  const action = (key, icon, label, onClick, primary = false) => {
    const b = el('button', `start-btn${primary ? ' is-primary' : ''}`, { type: 'button', 'data-action': key }, el('span', `mdi mdi-${icon}`, { 'aria-hidden': 'true' }), el('span', '', { text: label }));
    b.addEventListener('click', onClick);
    return b;
  };

  function projectCard() {
    return card('project', 'home-city-outline', t('ETS-Projekt öffnen'), t('nur im Arbeitsspeicher'),
      t('Zeigt ein ETS5-/ETS6-Projekt (.knxproj) mit Gebäude, Topologie und Gruppenadressen. Geräte öffnen sich mit Parametern, Kommunikationsobjekten und Speicherabbild.'),
      facts(PROJECT_FACTS),
      el('div', 'start-actions', {},
        action('open-project', 'folder-open-outline', t('Projekt öffnen …'), () => ctx.openProjectPicker?.(), true),
        el('span', 'start-hint', { text: t('oder .knxproj-Datei auf die Seite ziehen') })));
  }

  function catalogCard() {
    const stats = el('p', 'start-stats', { text: t('wird ermittelt …') });
    fillStats(stats);
    return card('catalog', 'book-open-page-variant-outline', t('Katalog'), t('im Browser gespeichert'),
      t('Produktdatenbanken der Hersteller (.knxprod) zum Ansehen: Parameterseiten, Kommunikationsobjekte, Speicherabbild und Hilfe.'),
      facts(CATALOG_FACTS),
      stats,
      el('div', 'start-actions', {},
        ...importButton(),
        action('catalog', 'book-open-page-variant-outline', t('Zum Katalog'), () => { location.hash = '#/'; }),
        el('span', 'start-hint', { text: t('oder .knxprod-Dateien auf die Seite ziehen') })));
  }

  function importButton() {
    const input = el('input', '', { type: 'file', accept: $('#catalog-import')?.accept ?? '.knxprod', multiple: '', hidden: '' });
    input.addEventListener('change', async () => {
      const files = [...input.files];
      input.value = '';
      if (!files.length) return;
      await ctx.catalog.importFiles(files);
      if (ctx.view === 'start') location.hash = '#/';
    });
    return [action('import', 'tray-arrow-down', t('Produktdatenbank importieren …'), () => input.click(), true), input];
  }

  async function fillStats(node) {
    const api = ctx.config.api;
    const [list, info] = await Promise.allSettled([api.catalog.list(), api.storage?.info?.()]);
    const n = list.status === 'fulfilled' && Array.isArray(list.value) ? list.value.length : null;
    const usage = info.status === 'fulfilled' ? info.value?.usage : null;
    const parts = [];
    if (n != null) parts.push(n ? tn(n, '1 Produkt im Katalog', '{n} Produkte im Katalog') : t('Der Katalog ist noch leer.'));
    if (usage != null) parts.push(t('ca. {size} im Browser belegt', { size: fmtBytes(usage, locale()) }));
    node.textContent = parts.join(' · ');
    node.hidden = !parts.length;
  }

  function render(host) {
    host.replaceChildren(el('div', 'start-view', {},
      el('header', 'start-head', {},
        el('h1', 'start-title', {}, el('span', 'start-logo mdi mdi-view-quilt-outline', { 'aria-hidden': 'true' }),
          document.createTextNode(t('Willkommen im {app}', { app: ctx.config.name }))),
        el('p', 'start-lead', { text: t('Produktdatenbanken (.knxprod) und ETS-Projekte (.knxproj) ansehen und Parameter ausprobieren – ohne ETS, direkt im Browser. Deine Dateien verlassen diesen Computer nicht.') })),
      el('div', 'start-cards', {}, projectCard(), catalogCard())));
  }

  return { render };
}

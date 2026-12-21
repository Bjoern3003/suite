import { el } from '../../shared/ui/dom.js';
import { t } from '../../shared/ui/i18n.js';
import { createDialogFrame } from '../../shared/ui/dialog-frame.js';
import { quietLink } from '../../shared/ui/quiet-link.js';

const paragraphs = () => [
  t('Der OpenKNX Editor ist eine Alternative zur ETS. Bestehende KNX-Projekte lassen sich importieren, ebenso Produktdaten für den Katalog. Der Editor zeigt die Parameter der Geräte in der gewohnten Ansicht. Parameter lassen sich bearbeiten, Kommunikationsobjekte mit Gruppenadressen verknüpfen, und die Geräte können anschließend über den KNX-Bus programmiert werden. Dazu kommen Diagnosefunktionen, Geräteinformationen und sogar eine Funktion zur Rekonstruktion.'),
  t('Die Software wurde mit viel Liebe zum Detail gebaut. Es wird versucht, den Funktionsumfang der ETS so gut wie möglich abzubilden. Trotzdem wird das nie zu 100 % möglich sein, da sich bestimmte Funktionen nicht abbilden lassen. So sind z. B. DCAs oder Plugins native Programmteile und können ohne Nachbau nicht einfach integriert werden. Daher richtet sich dieses Tool vorwiegend an Privatnutzer und nicht an Installationsbetriebe, auch wenn die Nutzung nicht verboten ist.'),
  t('Bei der Entwicklung des Editors kommt KI zum Einsatz, so wie heute in vielen Softwareprojekten. Das heißt aber nicht, dass hier auf Knopfdruck eine Kopie der ETS entstanden ist. Was der Editor können soll und wie er sich verhalten muss, haben wir festgelegt. Die KI ist dabei ein Werkzeug, die Entscheidungen treffen wir. Die Bedienung ist bewusst an die ETS angelehnt, damit sich Umsteiger schnell zurechtfinden. Unter der Oberfläche ist der Editor aber eine eigenständige Entwicklung mit eigenen Konzepten. Der Quellcode ist offen und für jeden einsehbar.'),
  t('Trotz dieser großen Sorgfalt erfolgt die Nutzung auf eigene Verantwortung!'),
];
const donateText = () => t('OpenKNX ist ein Gemeinschaftsprojekt, das in der Freizeit entsteht. Wer die Entwicklung unterstützen möchte, kann das gerne mit einer Spende tun.');
const noteText = () => t('KNX und ETS sind Marken der KNX Association. OpenKNX ist ein unabhängiges Projekt und steht in keiner Verbindung zur KNX Association; die Software wird von ihr weder geprüft noch unterstützt. Alle anderen Marken gehören ihren jeweiligen Inhabern.');
const DONATE = 'https://go.openknx.de/suite-donate';

export function createWelcomeDialog(host, { settings, onError } = {}) {
  let resolve;
  const result = new Promise((r) => { resolve = r; });
  let closed = false;
  const box = el('input', 'form-check', { type: 'checkbox', id: 'welcome-show' });
  box.checked = true;
  const confirm = async () => {
    if (closed) return;
    closed = true;
    frame.close();
    const show = box.checked;
    let ok = true;
    if (!show) { try { ok = (await settings?.save?.({ showWelcome: false })) !== false; } catch { ok = false; } }
    if (!ok) onError?.(settings?.failText ? t(settings.failText) : t('Einstellung konnte nicht auf dem Server gespeichert werden.'));
    resolve({ show, saved: ok });
  };
  const frame = createDialogFrame({ kind: 'info', size: 'l', title: t('Willkommen beim OpenKNX Editor'), icon: 'information-outline', text: true, className: 'welcome-dialog', onCancel: () => { confirm(); } });
  const paras = paragraphs();
  const donate = el('a', 'about-link welcome-link', { href: DONATE, target: '_blank', rel: 'noopener noreferrer' },
    el('span', 'mdi mdi-hand-heart', { 'aria-hidden': 'true' }), el('span', '', { text: t('Spenden') }));
  quietLink(donate);
  frame.body.append(...paras.map((text, i) => (i === paras.length - 1
    ? el('p', 'msg-para welcome-para', {}, el('strong', '', { text }))
    : el('p', 'msg-para welcome-para', { text }))),
  el('p', 'msg-para welcome-para welcome-donate', {}, el('span', '', { text: donateText() }), ' ', donate),
  el('p', 'msg-para welcome-note', { text: noteText() }));
  frame.setStatus(el('label', 'welcome-check', { for: 'welcome-show' }, box, el('span', '', { text: t('Bei Start anzeigen') })));
  const ok = el('button', 'msg-btn is-primary', { type: 'button', text: t('Bestätigen') });
  ok.addEventListener('click', confirm);
  frame.setButtons([ok]);
  frame.open(host);
  frame.focusDefault();
  return { result, element: frame.dialog, destroy: confirm };
}

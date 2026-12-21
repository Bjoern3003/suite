import { el } from '../../shared/ui/dom.js';
import { tipNode } from '../../shared/ui/tooltip.js';
import { numberSpinner } from '../../shared/ui/number-spinner.js';
import { addressField } from '../../shared/ui/address-field.js';
import { createHexInput } from '../../shared/ui/hex-input.js';
import { createSerialInput } from '../../shared/ui/serial-input.js';
import { createGaInput } from '../../shared/ui/ga-input.js';
import { createStepBar } from '../../shared/ui/step-bar.js';
import { createDatePicker } from '../../shared/ui/date-picker.js';
import { createColorPicker, luminance } from '../../shared/ui/color-picker.js';
import { createUiMultiSelect } from '../../shared/ui/ui-multiselect.js';
import { createDptInput } from '../../editor/ui/dpt-input.js';
import { createUiSelect } from '../../shared/ui/ui-select.js';
import { createSegmentSwitch } from '../../shared/ui/segment-switch.js';
import { createPixelImage } from '../../shared/ui/pixel-image.js';
import { html, force, sample, frame, row, toolBtn, splitBtn, dropBtn, splitForce, splitOpen, searchBox, helpBox } from './helfer.js';

export const SECTIONS_BAUSTEINE = [
  { name: 'buttons', bereich: 'bausteine', doku: 'bausteine/schaltflaechen.md', title: 'Schaltflächen', css: 'src/shared/design/components/buttons.css', api: 'param-page.js: buttonEl(n) · .tool-btn/.icon-btn im Markup · split-button.js: createSplitButton(props) → { element, button, drop, update, destroy }',
    intro: 'Werkzeugknopf 26 px (WPF-Hover #e5f1fb, gedrückt #cce4f7/#99c9ef), Split-Knopf mit ▾ (Pfeilteil 24 px, Trennlinie 1 × 16 px, Pfeil #8a8a8c, geöffnet #e0ecfd), Symbolknopf, Schaltfläche der Parameterseite 24 px (Rahmen #abadb3).',
    build(body, { ctx }) {
      const dis = toolBtn('tune-variant', 'Öffnen');
      dis.disabled = true;
      const pressedHover = force(toolBtn('help-circle', 'Kontexthilfe', 'is-pressed'), 'hover');
      const iconOnly = html('<button class="tool-btn icon-only" type="button" title="Nur Symbol"><span class="mdi mdi-refresh"></span></button>');
      body.append(
        el('h3', 'sg-sub', { text: 'Werkzeugknopf (.tool-btn)' }),
        row(
          sample('normal', frame('sg-pad', '', toolBtn('tray-arrow-down', 'Import'))),
          sample('unter der Maus', frame('sg-pad', '', force(toolBtn('tray-arrow-down', 'Import'), 'hover'))),
          sample('gedrückt (is-pressed)', frame('sg-pad', '', toolBtn('help-circle', 'Kontexthilfe', 'is-pressed'))),
          sample('gedrückt + Maus', frame('sg-pad', '', pressedHover)),
          sample('deaktiviert', frame('sg-pad', '', dis)),
          sample('nur Symbol (icon-only)', frame('sg-pad', '', iconOnly))),
        el('h3', 'sg-sub', { text: 'Split-Knopf (.tool-split, .tool-btn-drop) – „Geteilte Ansicht“' }),
        row(
          sample('normal (aus): Trennlinie 1 × 16 px, Pfeil 10 × 6', frame('sg-pad', '', splitBtn().element)),
          sample('Pfeilteil unter der Maus (Trennlinie ausgeblendet)', frame('sg-pad', '', splitForce(splitBtn(), 'hover'))),
          sample('gedrückt (horizontal, Symbol view-agenda-outline)', frame('sg-pad', '', splitBtn({ on: true, dir: 'h' }).element)),
          sample('gedrückt vertikal (Symbol view-agenda-outline gedreht)', frame('sg-pad', '', splitBtn({ on: true, dir: 'v' }).element)),
          sample('Pfeilteil offen (.is-open, Menü offen: nur der Pfeilteil hinterlegt)', frame('sg-pad', '', splitOpen(splitBtn({ on: true, dir: 'v' }))))),
        el('h3', 'sg-sub', { text: 'Klappknopf (.tool-btn-menu) – „Konsole öffnen“ von OpenKNX Devices, „Hinzufügen“ im Testtool (nur Markup; Baustein drop-button.js)' }),
        row(
          sample('normal', frame('sg-pad', '', dropBtn())),
          sample('unter der Maus', frame('sg-pad', '', force(dropBtn(), 'hover'))),
          sample('Menü offen (is-open)', frame('sg-pad', '', dropBtn('is-open'))),
          sample('deaktiviert', frame('sg-pad', '', dropBtn('', true)))),
        el('h3', 'sg-sub', { text: 'Symbolknopf (.icon-btn)' }),
        row(
          sample('normal', frame('sg-pad', '', html('<button class="icon-btn" type="button"><span class="mdi mdi-close"></span></button>'))),
          sample('unter der Maus', frame('sg-pad', '', force(html('<button class="icon-btn" type="button"><span class="mdi mdi-close"></span></button>'), 'hover')))),
        el('h3', 'sg-sub', { text: 'Schaltfläche der Parameterseite (.btn, buttonEl)' }),
        row(
          sample('normal', frame('sg-pad', '', ctx.buttonEl({ id: 'SB1', text: 'Kurve übernehmen', handler: 'apply', online: 'None' }))),
          sample('unter der Maus', frame('sg-pad', '', (() => { const r = ctx.buttonEl({ id: 'SB2', text: 'Kurve übernehmen', handler: 'apply', online: 'None' }); force(r.firstChild, 'hover'); return r; })())),
          sample('gesperrt (EventHandlerOnline ohne Gerät)', frame('sg-pad', '', ctx.buttonEl({ id: 'SB3', text: 'Gerät lesen', handler: 'read', online: 'Read', icon: 'download' }))),
          sample('mit Symbol', frame('sg-pad', '', ctx.buttonEl({ id: 'SB4', text: 'Aktualisieren', icon: 'refresh', handler: 'r', online: 'None' })))),
        el('h3', 'sg-sub', { text: 'Touch-Menüknopf (.touch-menu-btn, .touch-menu-tip) – nur nach Touch-Eingabe' }),
        row(
          sample('normal: 44 px, 14 px Abstand unten rechts, Hinweis mit Namen der gewählten Zeile', touchFab(false)),
          sample('gedrückt (:active, bus-300 zu 80 %)', touchFab(true))));
      function touchFab(pressed) {
        const listRow = (text, sel) => el('div', '', { style: `height:28px;line-height:28px;padding:0 10px;${sel ? 'background:var(--color-selection);' : 'border-bottom:1px solid var(--color-line);'}`, text });
        const btn = el('button', 'touch-menu-btn', { type: 'button', 'aria-label': 'Menü öffnen', tabindex: '-1', style: `position:absolute;right:14px;bottom:14px;${pressed ? 'background:var(--color-touch-fab-bg-pressed);' : ''}` },
          el('span', 'mdi mdi-dots-vertical', { 'aria-hidden': 'true' }));
        const tip = el('div', 'touch-menu-tip', { 'aria-hidden': 'true', style: 'position:absolute;right:66px;bottom:26px;', text: 'Wohnzimmer Licht · Schalten' });
        return frame('', 'position:relative;width:340px;height:140px;overflow:hidden;background:var(--color-surface)',
          listRow('1.1.1 Taster 4-fach'), listRow('1.1.2 Dimmaktor'), listRow('1.1.3 Wohnzimmer Licht', true), listRow('1.1.4 Heizungsaktor'), listRow('1.1.5 Wetterstation'), tip, btn);
      }
    } },

  { name: 'date-picker', bereich: 'bausteine', doku: 'bausteine/datumswaehler.md', title: 'Datumswähler', css: 'src/shared/design/components/date-picker.css', api: 'date-picker.js: createDatePicker(host, { value, noYear, time, clock, disabled, readonly, id, inputClass, placeholder, ariaLabel, minYear, maxYear, today, onChange }) → { element, input, button, open, close, isOpen, update, destroy } · param-page.js (TypeDate) · project-props.js (kind: \'date\', Projektstart)',
    intro: 'Frei gestaltet (Nutzervorgabe 2026-10-22, nicht mehr der WPF-Nachbau): Textfeld 130 × 24 (mit Uhrzeit 160 × 24) mit Datum in der Sprache der Oberfläche und MDI-Kalendersymbol im Knopf rechts im Feld (mit Uhrzeit Kalender + Uhr). Der Knopf öffnet darunter ein Popup im Stil der Klappmenüs (242 px breit, Kopf ‹ Monat Jahr › mit Zoom Monat → Jahr → Jahrzehnt, Wochentage ab Montag, Tage als abgerundete Flächen; heute mit Akzentrahmen, gewählter Tag in Akzentfarbe) mit Fußzeile „Heute“; bei `time: true` (DPT 19.001) stehen in der Fußzeile zusätzlich die Uhrzeitfelder hh : mm : ss, die Auswahl im Kalender ändert nur das Datum.',
    build(body) {
      const today = () => new Date(2026, 9, 21);
      const field = (props) => { const box = el('div', 'sg-pad'); createDatePicker(box, { today, clock: '19:04:43', ...props }); return box; };
      const shots = [];
      const calFrame = (props, act = () => {}) => {
        const f = frame('sg-fixed', 'width:290px;height:360px');
        const dp = createDatePicker(f, { today, clock: '19:04:43', ...props });
        dp.element.style.margin = '8px 0 0 16px';
        shots.push(() => {
          dp.open();
          act(dp);
          const c = document.querySelector('body > .date-calendar');
          if (!c) { dp.destroy(); return; }
          const r = dp.element.getBoundingClientRect();
          const fr = f.getBoundingClientRect();
          const copy = c.cloneNode(true);
          dp.close();
          copy.removeAttribute('id');
          copy.style.left = `${Math.round(r.left - fr.left - f.clientLeft)}px`;
          copy.style.top = `${Math.round(r.bottom + 2 - fr.top - f.clientTop)}px`;
          f.append(copy);
        });
        return f;
      };
      const key = (k, opts = {}) => (dp) => dp.input.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, ...opts }));
      const hover = () => force([...document.querySelectorAll('body > .date-calendar .date-calendar-day')].find((d) => d.textContent === '15'), 'hover');
      body.append(
        row(
          sample('Wert in der Sprache der Oberfläche (de TT.MM.JJJJ)', field({ value: '2026-10-21' })),
          sample('leer: Platzhalter', field({ value: '' })),
          sample('ohne Jahr (DisplayTheYear="false")', field({ value: '2020-12-24', noYear: true })),
          sample('gesperrt (Parameter nur lesend): weiße Schicht 65 %', field({ value: '2026-10-21', disabled: true }))),
        row(
          sample('Datum + Uhrzeit (time: true, DPT 19.001): Feld 160 breit, Symbol Kalender + Uhr', field({ value: '2026-10-21', time: true })),
          sample('Datum + Uhrzeit leer: Platzhalter', field({ value: '', time: true }))),
        row(
          sample('Monat: heute (21.) gewählt, Cursor mit Rahmen', calFrame({ value: '2026-10-21' })),
          sample('Monat: anderer Tag gewählt (5.), heute grau, Tag unter der Maus (15.)', calFrame({ value: '2026-10-05' }, hover)),
          sample('nach Tastatur (→): Auswahl folgt dem Cursor, Rahmen gestrichelt', calFrame({ value: '2026-10-21' }, key('ArrowRight'))),
          sample('Jahr (Kopf geklickt bzw. Strg+↑): Monatskürzel, gewählter Monat', calFrame({ value: '2026-10-21' }, key('ArrowUp', { ctrlKey: true }))),
          sample('Jahrzehnt: Jahre davor/danach grau, Kopf gesperrt', calFrame({ value: '2026-10-21' }, (dp) => { key('ArrowUp', { ctrlKey: true })(dp); key('ArrowUp', { ctrlKey: true })(dp); })),
          sample('ohne Jahr: Kopf nur der Monat', calFrame({ value: '2020-12-24', noYear: true })),
          sample('Datum + Uhrzeit (time: true): Fußzeile „Heute“ mit Uhrzeitfeldern hh : mm : ss', calFrame({ value: '2026-10-21', time: true }))));
      return () => { for (const s of shots) s(); };
    } },

  { name: 'color-picker', bereich: 'bausteine', doku: 'bausteine/farbwaehler.md', title: 'Farbwähler', css: 'src/shared/design/components/color-picker.css', api: 'color-picker.js: createColorPicker(host, { value, empty, white, hex, keepInvalid, disabled, readonly, id, inputClass, inputTitle, placeholder, ariaLabel, title, recent, onInput, onChange }) → { element, input, button, open, close, isOpen, popup, value, parsed, update, destroy } · param-page.js (TypeColor) · dpt-input.js (232.600, 251.600)',
    intro: 'Eigener Farbwähler statt des Betriebssystem-Dialogs (Nutzerwunsch 2026-10-23): EIN Feld mit Rahmen wie der Datumswähler – links der Hexcode (#RRGGBB, bei RGBW #RRGGBBWW), rechts im selben Rahmen die Farbfläche als Knopf. Der Knopf öffnet darunter ein Popup im Stil des Kalenders: Fläche Sättigung × Helligkeit (ziehbar, Pfeiltasten), Farbtonleiste, Hexcode und R/G/B, Vorschau neu/alt, Standardfarben und zuletzt benutzte. Fläche und Leiste sind glatte CSS-Verläufe (ohne Canvas, ohne Bibliothek). Enter und Klick daneben übernehmen, Esc verwirft; bei RGBW ändert der Wähler nur RGB.',
    build(body) {
      const field = (props) => { const box = el('div', 'sg-pad'); createColorPicker(box, props); return box; };
      const shots = [];
      const popupFrame = (props, act = () => {}) => {
        const f = frame('sg-fixed', 'width:290px;height:420px');
        const cp = createColorPicker(f, { recent: ['#3E78B3', '#C75150', '#FFB900', '#107C10'], ...props });
        cp.element.style.margin = '8px 0 0 16px';
        shots.push(() => {
          cp.open();
          act(cp);
          const c = document.querySelector('body > .color-popup');
          if (!c) { cp.destroy(); return; }
          const r = cp.element.getBoundingClientRect();
          const fr = f.getBoundingClientRect();
          const copy = c.cloneNode(true);
          cp.close(true);
          copy.removeAttribute('id');
          copy.style.left = `${Math.round(r.left - fr.left - f.clientLeft)}px`;
          copy.style.top = `${Math.round(r.bottom + 2 - fr.top - f.clientTop)}px`;
          f.append(copy);
        });
        return f;
      };
      const invalid = () => { const box = field({ value: '#FF8000', keepInvalid: true }); const i = box.querySelector('input'); i.value = '#FF80'; i.dispatchEvent(new Event('input')); return box; };
      const type = (hex) => (cp) => { const i = cp.popup.querySelector('.color-popup-hex'); i.value = hex; i.dispatchEvent(new Event('input')); };
      const key = (k, opts = {}) => (cp) => cp.popup.querySelector('.color-sv').dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, ...opts }));
      body.append(
        row(
          sample('RGB (#RRGGBB), Hexcode und Farbfläche in einem Rahmen', field({ value: '#3E78B3' })),
          sample('RGBW (#RRGGBBWW, is-white): breiter, der Wähler ändert nur RGB', field({ value: '#3E78B3CC', white: true })),
          sample('leer/Standard: Schwarz', field({ value: '' })),
          sample('ungültiger Text bei keepInvalid (DPT-Eingabe): roter Rahmen', invalid()),
          sample('gesperrt (Parameter nur lesend): weiße Schicht 65 %', field({ value: '#3E78B3', disabled: true })),
          sample('ohne Hex-Feld (hex: false): nur die Farbfläche', field({ value: '#C75150', hex: false }))),
        row(
          sample('Popup: Fläche, Farbtonleiste, Vorschau neu/alt, Hexcode, R/G/B, Standardfarben, zuletzt benutzte', popupFrame({ value: '#3E78B3' })),
          sample('anderer Farbton (Rot), Hexcode getippt: Vorschau „neu“ ≠ „alt“', popupFrame({ value: '#3E78B3' }, type('#C0392B'))),
          sample('nach Tastatur (↑): Fokusring auf der Fläche', popupFrame({ value: '#3E78B3' }, (cp) => { key('ArrowUp')(cp); force(cp.popup.querySelector('.color-sv'), 'focus-visible'); })),
          sample('Grau/Schwarz-Weiß: Farbton bleibt, Griff ganz links', popupFrame({ value: '#808080' })),
          sample('RGBW (#RRGGBBWW): im Popup nur RGB, W bleibt', popupFrame({ value: '#3E78B3CC', white: true })),
          sample('ohne zuletzt benutzte: Palette nur mit Standardfarben', popupFrame({ value: '#FFFF00', recent: [] }))));
      return () => { for (const x of shots) x(); };
    } },

  { name: 'tooltip', bereich: 'bausteine', doku: 'bausteine/tooltip.md', title: 'Tooltip', css: 'src/shared/design/components/tooltip.css', api: 'tooltip.js: createTooltips({ doc, delay }) → { destroy() } (einmal je Werkzeug, fängt jedes title ab) · setTip(el, contentFn, { label, at, delay }) – reicher Inhalt ohne title (at: element oder mouse; Attribut data-tooltip-at; delay in ms je Element, Attribut data-tooltip-delay) · refreshTip(el) (offenen Tooltip neu zeichnen) · tipNode(content) · tipContentOf(el)',
    intro: 'Eigener Tooltip statt des nativen title (alle Werkzeuge): Fläche, 1 px Rand, Schatten, höchstens 360 px breit, Pfeil zum Element. Einfacher Text zeilenweise; reicher Inhalt mit Kopf (Symbol, Titel, Kürzel-Chip) und Key-Value-Tabelle (Schlüssel grau, Wert, Statuspunkt). Zwei Verankerungen: am Element mit Pfeil (Standard) oder am Mauszeiger ohne Pfeil (data-tooltip-at="mouse" für große Flächen). Die Beispiele sind feste Abbilder (das Programm positioniert den Tooltip unter dem Element, am Rand gespiegelt oder darüber).',
    build(body) {
      const still = (content, place = 'bottom') => {
        const n = tipNode(content);
        n.dataset.place = place;
        n.style.position = 'relative';
        n.style.display = 'inline-block';
        return n;
      };
      const bg = 'padding:16px 24px;background:var(--color-surface-panel)';
      body.append(row(
        sample('einfacher Text (title), mehrzeilig bei Zeilenumbruch', frame('', bg, still('Zurück\nAlt+Pfeil links'))),
        sample('Ansichts-Reiter: Symbol, Titel, Tabelle', frame('', bg, still({ title: 'Wohnhaus', icon: 'mdi-file-tree-outline', rows: [['Oben', 'Topologie – Linie 1.1'], ['Unten', 'Gruppenadressen – 1/2/3'], ['Teilung', 'übereinander']] }))),
        sample('Kennzeichen ETS6', frame('', bg, still({ title: 'ETS6', icon: 'mdi-file-document-outline', rows: [['Schema', '23'], ['ETS-Version', 'ab 6.2']] }))),
        sample('mit Kürzel-Chip und Statuspunkt, Pfeil unten (Tooltip über dem Element)', frame('', bg, still({ title: 'Kopieren', icon: 'mdi-content-copy', key: 'Strg+C', rows: [['Status', { text: 'programmiert', dot: 'ok' }], ['Zustand', { text: 'nicht geladen', dot: 'none' }]] }, 'top'))),
        sample('Aktionsliste (Trenner): links die Aktion, rechts die Bedienung als Chips – Taste als Kürzel-Chip, Geste mit Maus-Symbol', frame('', bg, still({ title: 'Trenner', icon: 'mdi-arrow-left-right', actions: [{ text: 'Verschieben', gesture: 'drag' }, { text: 'Verschieben (gemeinsam)', keys: 'shift', gesture: 'drag' }, { text: 'Standardgröße', gesture: 'dblclick' }] }))),
        sample('Verankerung „mouse“ (data-tooltip-at="mouse"): ohne Pfeil, 12 px rechts und 18 px unter dem Zeiger, folgt der Maus; hier lebendig – Fläche überfahren', frame('', bg, (() => {
          const area = el('div', '', { style: 'width:240px;height:80px;border:1px dashed var(--color-border);display:flex;align-items:center;justify-content:center', 'data-tooltip-at': 'mouse', title: '0x0042 = 0x1F (31)\nKanal A Helligkeit', text: 'große Fläche (Speicheransicht, Tabelle)' });
          return area;
        })())),
        sample('Gruppenadresse in der KO-Tabelle (GA-25, sofort, Verzögerung 0): Kopf „Adresse Name“, je KO Gerät → „Nr: Name - Funktion“, sendende zuerst mit Symbol, bei mehr als 10 „… und n weitere“', frame('', bg, still({ title: '1/1/1 Licht Küche', aside: '1.001 Schalten', rows: [['Aktor 1', { text: '3: Schalten - Ausgang A', icon: 'mdi-transfer-right', iconLabel: 'Sendend' }], ['Taster 2', { text: '12: Status - Kanal 1' }]], note: '… und 2 weitere' }, 'mouse'))),
        sample('Verankerung „mouse“, Abbild (data-place=mouse: kein Pfeil)', frame('', bg, still({ title: '0x0042 = 0x1F (31)', rows: [['Parameter', 'Kanal A Helligkeit']] }, 'mouse')))));
    } },

  { name: 'number-spinner', bereich: 'bausteine', doku: 'bausteine/zahl-mit-spinner.md', title: 'Zahl mit Spinner (jedes Zahlenfeld, BED-26)', css: 'src/shared/design/components/controls.css', api: 'number-spinner.js: numberSpinner({ id, value, min, max, step, skip, integer, extra, disabled }) → { element, input, up, down, sync, setRange, set }',
    intro: 'Baustein für JEDES Zahlenfeld (BED-26, nie das native Zahlenfeld des Browsers): Rahmen .ui-updown mit rechtsbündiger Zahl, optionalem Knopf (✕ auf Vorgabe, .project-clear) und ▲▼ rechts innen. Pfeile, Pfeiltasten und Mausrad (nur mit Fokus) ändern um einen Schritt, am Anschlag ist der Pfeil gesperrt; skip überspringt eine ungültige Lücke (1–14).',
    build(body) {
      const spin = (caption, opts, w = 96) => sample(caption, el('div', '', { style: `width:${w}px` }, numberSpinner(opts).element));
      const clear = () => el('button', 'project-clear', { type: 'button', tabindex: '-1', title: 'Auf Vorgabe zurücksetzen' }, el('span', 'mdi mdi-close', { 'aria-hidden': 'true' }));
      body.append(
        row(spin('Normal (0–254)', { value: 120, min: 0, max: 254 }), spin('Am Maximum: ▲ gesperrt', { value: 254, min: 0, max: 254 }), spin('Am Minimum: ▼ gesperrt', { value: 0, min: 0, max: 254 })),
        row(spin('Mit ✕ links der Pfeile', { value: 120, min: 0, max: 254, extra: clear() }), spin('Lücke 1–14 (▲ von 0 auf 15)', { value: 0, min: 0, max: 254, skip: [1, 14] }), spin('Gesperrt', { value: 5, min: 0, max: 9, disabled: true })),
        row(spin('Dezimalzahl, Schritt 0,1', { value: '0.5', min: 0, max: 1, step: 0.1, integer: false })));
    } },

  { name: 'address-field', bereich: 'bausteine', doku: 'bausteine/adressfeld.md', title: 'Adressfeld (Bereich/Linie, PFA-14)', css: 'src/shared/design/components/address-field.css', api: 'address-field.js: addressField({ prefix, suffix, id, value, min, max, commitDelay, disabled, boxClass, inputClass }) → { element, input, up, down, sync, flush, setRange, set, setInvalid(meldung) }',
    intro: 'Adressfeld für Bereichs- und Liniennummern: ein Rahmen wie die Zahl mit Spinner, fester Teil als grauer Text im Rahmen (Linie „1.[n]“, Hauptlinie „[n].0“), genau eine editierbare Nummer (1–15), Pfeile rechts, Pfeiltasten und Mausrad (nur mit Fokus). Feste Breite für den größten Fall; fester Teil und Nummer stehen als ein Text zentriert links der Pfeile („1.12“, „5.0“ am Stück). Klick auf den festen Teil setzt den Cursor in die Nummer. Fehler: der ganze Rahmen rot, Meldung als Tooltip. Keine inaktiven Teilfelder.',
    build(body) {
      const field = (caption, opts, invalid = '') => { const f = addressField({ commitDelay: 0, min: 1, max: 15, ...opts }); if (invalid) f.setInvalid(invalid); return sample(caption, frame('sg-pad', '', f.element)); };
      body.append(
        row(field('Linie unter Bereich 1: „1.[1]“', { value: 1, prefix: '1.' }), field('Linie zweistellig: „1.[12]“', { value: 12, prefix: '1.' }), field('Linie am Maximum: ▲ gesperrt', { value: 15, prefix: '1.' })),
        row(field('Hauptlinie: „[5].0“', { value: 5, suffix: '.0' }), field('Hauptlinie zweistellig: „[12].0“', { value: 12, suffix: '.0' }), field('Fehler: Rahmen rot, Tooltip „Linie 1.1 ist schon vergeben.“', { value: 1, prefix: '1.' }, 'Linie 1.1 ist schon vergeben.')));
    } },

  { name: 'hex-input', bereich: 'bausteine', doku: 'bausteine/hex-eingabefeld.md', title: 'Hex-Eingabefeld', css: 'src/shared/design/components/hex-input.css', api: 'hex-input.js: createHexInput({ length, min, max, value, inputClass, ariaLabel, onChange, onEnter }) → { element, value, state, message, setValue, focus, destroy }',
    intro: 'Eingabefeld für Oktette in Hex: Monospace, Leerzeichen je Oktett automatisch, Breite nach der Länge (3n−1 Zeichen) bzw. 160 px; ungültig nur als Rahmen und Hintergrund in Fehlerfarbe, die Meldung steht als Tooltip (keine Zeile darunter).',
    build(body) {
      const field = (caption, opts, text = null, extra = null) => {
        const h = createHexInput({ ariaLabel: caption, ...opts });
        if (text !== null) { h.element.value = text; h.element.dispatchEvent(new Event('input')); }
        extra?.(h.element);
        return sample(caption, frame('sg-pad', '', h.element));
      };
      const serial = (caption, value) => sample(caption, frame('sg-pad', '', createSerialInput({ ariaLabel: caption, value }).element));
      body.append(
        row(field('leer, ohne Länge: Platzhalter „z. B. 0C 1A“, 160 px', {}), field('leer, 3 Oktette: Platzhalter „00 00 00“, Breite nach der Länge', { length: 3 }), field('gültig: „0C 1A FF“', { length: 3 }, '0C1AFF')),
        row(field('ungültig: zu kurz („2 von 3 Oktetten“), Rahmen und Hintergrund in Fehlerfarbe', { length: 3 }, '0C1A'), field('ungültig: unvollständiges Oktett am Ende', {}, '0C1'), field('Fokus: Rahmen in Akzentfarbe', { length: 3 }, '0C1AFF', (i) => i.setAttribute('data-force', 'focus'))),
        row(field('deaktiviert', { length: 3 }, '0C1AFF', (i) => { i.disabled = true; }), field('im Gruppenmonitor: .dpt-field.dpt-hex (Höhe 24 px)', { length: 2, inputClass: 'dpt-field dpt-hex' }, '0C1A')),
        row(serial('Seriennummer leer: Platzhalter „0000:00000000“', null), serial('Seriennummer gültig: „00FA:12345678“', '00FA12345678'), serial('Seriennummer unvollständig: Rahmen und Hintergrund in Fehlerfarbe', '00FA123')));
    } },

  { name: 'dpt-input', bereich: 'bausteine', doku: 'bausteine/dpt-wert.md', title: 'Wert passend zum Datenpunkttyp', css: 'src/shared/design/components/dpt-input.css', api: 'dpt-input.js: createDptInput({ dpt, values, onEnter, unitInside }) → { element, update, read(), focus(), destroy() }',
    intro: 'Eingabe eines Werts je Datenpunkttyp wie das Feld „Wert“ im Gruppenmonitor der ETS6: Auswahlliste mit den Werttexten der knx_master, Schieberegler für Dimmen, Wochentag + Uhrzeit, Datum, Szene, Farbe (RGB, xyY, RGBW, relative Farbtypen mit Kontrollkästchen „gültig“), Zahl mit Einheit, sonst Hex-Oktette.',
    build(body) {
      const one = (title, dpt, values = null, width = 420) => sample(title, frame('sg-fixed', `width:${width}px;height:40px`, createDptInput({ dpt, values }).element));
      body.append(row(
        one('1.001 mit Werttexten der knx_master', 'DPST-1-1', [{ value: 0, text: 'Off' }, { value: 1, text: 'On' }]),
        one('2.001 Priorität', 'DPST-2-1'),
        one('3.007 Dimmen', 'DPST-3-7'),
        one('5.001 Prozent', 'DPST-5-1'),
        one('9.001 Temperatur', 'DPST-9-1'),
        one('18.001 Szenensteuerung', 'DPST-18-1'),
        one('232.600 RGB', 'DPST-232-600'),
        one('242.600 xyY', 'DPST-242-600', null, 640),
        one('243.600 Übergang xyY', 'DPST-243-600', null, 640),
        one('249.600 Farbtemperatur-Übergang', 'DPST-249-600', null, 640),
        one('250.600 Farbtemperatur/Helligkeit relativ', 'DPST-250-600', null, 640),
        one('251.600 RGBW', 'DPST-251-600', null, 640),
        one('252.600 RGBW relativ', 'DPST-252-600', null, 640),
        one('253.600 xyY relativ', 'DPST-253-600', null, 640),
        one('254.600 RGB relativ', 'DPST-254-600', null, 640),
        one('Haupttyp 1.* → Hex', 'DPT-1')));
    } },

  { name: 'select', bereich: 'bausteine', doku: 'bausteine/auswahlfeld.md', title: 'Auswahlfeld (Klappliste)', css: 'src/shared/design/components/select.css', api: 'ui-select.js: uiSelect(cls, attrs, options, props) → Element · createUiSelect(host, props) → { element, open, close, isOpen, setOptions, update, destroy } · ui-multiselect.js: createUiMultiSelect(host, { options [{ value, label, title, color, divider, dividerAfter }], values, cls, attrs, summary, placeholder, onChange, onOpen }) → { element, open, close, isOpen, setOptions, setValues, values, update, destroy } · Element: value, options, setOptions, disabled, selectedIndex, focus(), Ereignisse input/change · ensureUiSelect(element) · props: options [{ value, label, disabled, group, hidden, search }], value, disabled, search, placeholder, cls, attrs, onChange',
    intro: 'Seit 2026-10-23 gibt es im ganzen Projekt keine nativen Klapplisten mehr (Nutzervorgabe): das Feld ist ein div.ui-sel, seine Optik kommt von den Klassen des Aufrufers (.ui-select der Parameterseite, .tool-select der Leisten, .project-select der Formulare, .cell-select in Tabellenzellen, .rich-size), der Pfeil gehört zum Feld. Die Klappliste wird erst beim Öffnen gebaut, ist mindestens so breit wie das Feld, öffnet nach unten bzw. oben (größere Seite), bleibt im Fenster und rollt ab 12 Zeilen. Zeilen 20 px: Häkchen (#4a922c) am aktuellen Wert, Hervorhebung unter Maus und Tastatur (Farbe des Split-Knopfs), Gruppenüberschriften, gesperrte Einträge. Ab 16 Einträgen (oder mit search: true) steht oben ein Suchfeld: filtert beim Tippen (Groß/Klein, Teilwort, Umlaute), Treffer sind hervorgehoben. Tastatur: Enter/Leertaste/Pfeil/F4 öffnen, Pfeile, Pos1/Ende, Bild↑/↓, Enter wählt, Esc schließt, Tab, Tippen springt zum Eintrag. Die offenen Listen sind Abbilder der echten Klappliste im Rahmen.',
    build(body) {
      const FRUIT = [{ value: 'a', label: 'Apfel' }, { value: 'b', label: 'Birne' }, { value: 'k', label: 'Kirsche' }, { value: 'p', label: 'Pflaume' }];
      const GROUPED = [{ value: 'a', label: 'Apfel', group: 'Obst' }, { value: 'b', label: 'Birne', group: 'Obst' }, { value: 'k', label: 'Karotte', group: 'Gemüse' },
        { value: 'r', label: 'Rote Bete (gesperrt)', group: 'Gemüse', disabled: true }, { value: 'z', label: 'Zwiebel', group: 'Gemüse' }];
      const NAMES = ['Müller', 'Möller', 'Mayer', 'Meier', 'Schmidt', 'Schneider', 'Fischer', 'Weber', 'Wagner', 'Becker', 'Schulz', 'Hoffmann', 'Koch', 'Richter', 'Klein', 'Wolf', 'Schröder', 'Neumann', 'Schwarz', 'Zimmermann']
        .map((n, i) => ({ value: String(i), label: `${n} GmbH` }));
      const field = (cls, options, props = {}, make = createUiSelect) => make(null, { cls, options, attrs: { 'aria-label': 'Beispiel' }, ...props }).element;
      const ets = (n) => el('div', 'param', { style: 'display:block;padding:0;min-height:0' }, n);
      const st = (caption, n, w = 280) => sample(caption, frame('sg-pad', `width:${w}px`, n));
      const hover = field('tool-select', FRUIT, { value: 'b' }); force(hover, 'hover');
      const focus = field('ui-select', FRUIT, { value: 'b' }); force(focus, 'focus');
      const shots = [];
      const openFrame = (props, h = 200, act = () => {}, make = createUiSelect) => {
        const f = frame('sg-fixed', `width:300px;height:${h}px`);
        const us = make(f, { attrs: { 'aria-label': 'Beispiel' }, ...props });
        us.element.style.margin = '8px 0 0 16px';
        us.element.style.width = '200px';
        shots.push(() => {
          us.open();
          act(us);
          const c = document.querySelector('body > .ui-sel-pop');
          if (!c) { us.destroy(); return; }
          const r = us.element.getBoundingClientRect();
          const fr = f.getBoundingClientRect();
          const copy = c.cloneNode(true);
          const open = us.element.classList.contains('is-open');
          us.close();
          copy.removeAttribute('id');
          copy.style.left = `${Math.round(r.left - fr.left - f.clientLeft)}px`;
          copy.style.top = `${Math.round(r.bottom + 1 - fr.top - f.clientTop)}px`;
          if (open) us.element.classList.add('is-open');
          f.append(copy);
        });
        return f;
      };
      const mdi = (name) => () => el('span', `ui-icon mdi mdi-${name}`, { 'aria-hidden': 'true' });
      const ICONS = [{ value: 'l', label: 'Licht', icon: mdi('lightbulb-outline') }, { value: 'j', label: 'Jalousie', icon: mdi('blinds') }, { value: 'v', label: 'Lüftung', icon: mdi('fan') },
        { value: 'n', label: 'Ohne Symbol' }, { value: 'x', label: 'Gesperrt', icon: mdi('thermometer'), disabled: true }];
      const type = (text) => () => { const i = document.querySelector('body > .ui-sel-pop .ui-sel-search-input'); i.value = text; i.dispatchEvent(new Event('input', { bubbles: true })); };
      body.append(
        row(
          st('normal (Parameterseite, .ui-select 22 px)', ets(field('ui-select', FRUIT, { value: 'b' }))),
          st('Werkzeugleiste (.tool-select 26 px)', field('tool-select', FRUIT, { value: 'k' }), 220),
          st('Formular (.project-input.project-select, Pfeil als MDI-Chevron daneben)', el('div', 'project-select-box', {}, field('project-input project-select', FRUIT, { value: 'p' }), el('span', 'project-select-chevron mdi mdi-chevron-down'))),
          st('allgemein (ohne Klasse des Aufrufers)', field('', FRUIT, { value: 'a' }), 220)),
        row(
          st('unter der Maus (Werkzeugleiste: Fläche und Rahmen wie die Werkzeugknöpfe)', hover, 220),
          st('Fokus (Rahmen --color-accent)', focus),
          st('gesperrt', ets(field('ui-select', FRUIT, { value: 'b', disabled: true }))),
          st('ohne Wahl (placeholder)', field('tool-select', FRUIT, { placeholder: 'bitte wählen …', value: '' }), 220)),
        row(
          sample('offen: Häkchen am aktuellen Wert (Birne), Eintrag unter der Tastatur/Maus (Kirsche)', openFrame({ cls: 'ui-select', options: FRUIT, value: 'b' }, 160, (us) => us.element.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true })))),
          sample('offen mit Gruppen (optgroup) und gesperrtem Eintrag', openFrame({ cls: 'ui-select', options: GROUPED, value: 'k' }, 190)),
          sample('offen mit Suche (ab 16 Einträgen): Suchfeld oben, Liste rollt', openFrame({ cls: 'ui-select', options: NAMES, value: '2' }, 330)),
          sample('Suche „mue“ findet „Müller“ (Umlaute), Treffer hervorgehoben', openFrame({ cls: 'ui-select', options: NAMES, value: '2' }, 150, type('mue'))),
          sample('Suche ohne Treffer', openFrame({ cls: 'ui-select', options: NAMES, value: '2' }, 120, type('xyz')))),
        row(
          sample('offen mit Symbolen (SICH-30): Symbol am Zeilenanfang, Häkchen rechts, Eintrag ohne Symbol ohne Lücke, gesperrter Eintrag blass', openFrame({ cls: 'ui-select', options: ICONS, value: 'j' }, 170)),
          st('geschlossen: Symbol des gewählten Eintrags vor dem Text', ets(field('ui-select', ICONS, { value: 'j' }))),
          st('gewählter Eintrag ohne Symbol: keine Lücke', ets(field('ui-select', ICONS, { value: 'n' }))),
          st('gesperrtes Feld mit Symbol', ets(field('ui-select', ICONS, { value: 'v', disabled: true })))),
        row(
          st('Mehrfachwahl, nichts gewählt (Feldtext „Alle“)', field('tool-select', FRUIT, { placeholder: 'Alle' }, createUiMultiSelect), 220),
          st('Mehrfachwahl, ein Eintrag gewählt (Feldtext = Name)', field('tool-select', FRUIT, { values: ['b'] }, createUiMultiSelect), 220),
          st('Mehrfachwahl, mehrere gewählt (Feldtext „2 gewählt“)', field('tool-select', FRUIT, { values: ['a', 'k'] }, createUiMultiSelect), 220),
          st('Mehrfachwahl unter der Maus', (() => { const n = field('tool-select', FRUIT, { values: ['p'] }, createUiMultiSelect); force(n, 'hover'); return n; })(), 220)),
        row(
          sample('Mehrfachwahl offen: Kontrollkästchen (.project-check) je Zeile (angehakt = gewählt), Zeile unter Maus/Tastatur hervorgehoben', openFrame({ cls: 'tool-select', options: FRUIT, values: ['b', 'p'] }, 130, (us) => us.element.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true })), createUiMultiSelect)),
          sample('Mehrfachwahl offen wie der Tag-Filter: „Ohne Tags“ zuerst mit Trennlinie darunter, dann die Tags – das Kästchen trägt die Tag-Farbe (Haken nach Helligkeit, Weiß mit Rand)', openFrame({ cls: 'tool-select', values: ['t1', 'none'], options: [
            { value: 'none', label: 'Ohne Tags', dividerAfter: true },
            { value: 't1', label: 'Blau', color: '#0C4B9D' }, { value: 't2', label: 'Grün', color: '#22A63C' }, { value: 't3', label: 'Gelb', color: '#F5C400' }, { value: 't4', label: 'Weiß', color: '#FFFFFF' }] }, 130, () => {}, createUiMultiSelect))),
        (() => {
          const check = (label, on, color) => {
            const box = el('input', 'project-check', { type: 'checkbox', ...(on && { checked: '' }) });
            if (color) {
              box.style.setProperty('--check-bg', color);
              box.style.setProperty('--check-mark', luminance(color) <= 0.25 ? 'var(--color-surface)' : 'var(--color-text)');
              if (luminance(color) > 0.8) box.style.setProperty('--check-edge', 'var(--color-tag-light-edge)');
            }
            return el('label', 'project-check-row', {}, box, el('span', '', { text: label }));
          };
          const cell = (caption, color) => sample(caption, frame('sg-pad', 'width:180px; display:flex; flex-direction:column; gap:6px', check('aus', false, color), check('an', true, color)));
          return row(
            cell('Kästchen ungefärbt: aus / an', ''),
            cell('gefärbt dunkel (#0C4B9D): Haken hell', '#0C4B9D'),
            cell('gefärbt hell (#F5C400): Haken dunkel', '#F5C400'),
            cell('gefärbt sehr hell (#FFFFFF): Haken dunkel, Rand --color-tag-light-edge', '#FFFFFF'));
        })());
      return () => { for (const s of shots) s(); };
    } },

  { name: 'input-button', bereich: 'bausteine', doku: 'bausteine/eingabefeld-mit-knopf.md', title: 'Eingabefeld mit Knopf', css: 'src/shared/design/components/input-button.css', api: 'Muster „ein Rahmen um Eingabefeld und Knopf“: .date-picker | .color-picker | .search-box · Knopf .date-picker-button | .color-picker-button | .search-drop · Popups .date-calendar | .color-popup (Grundlage mit .tool-menu)',
    intro: 'Gemeinsame Grundlage von Datumswähler, Farbwähler und Suchfeld (Nutzervorgabe 2026-10-23): Höhe 24, Knopf 23 px mit Trennlinie links, Text 6 px vom Rand; Maus: Fläche --color-surface-hover und Trennlinie --color-border-hover; offen: --color-surface-pressed; Fokus im Feld: Rahmen in Akzentfarbe; gesperrt: weiße Schicht. Das Suchfeld behält die Maße der ETS6 (kein Akzentrahmen, Chevron in --color-search-chevron). Die Popups (Kalender, Farbwähler) teilen Rahmen, Fläche, Polster und Schatten; die Klappmenüs teilen Rahmen und Fläche. Je Zeile ein Zustand, je Spalte eine Variante.',
    build(body) {
      const cell = (make) => { const box = el('div', 'sg-pad'); const node = make(box); return [box, node]; };
      const variants = [
        ['Datum', (box) => createDatePicker(box, { value: '2026-10-21' }).element],
        ['Datum + Uhrzeit', (box) => createDatePicker(box, { value: '2026-10-21', time: true, clock: '19:04:43' }).element],
        ['Farbe RGB', (box) => createColorPicker(box, { value: '#3E78B3' }).element],
        ['Farbe RGBW', (box) => createColorPicker(box, { value: '#3E78B3CC', white: true }).element],
        ['Suche', (box) => { const b = searchBox('catalog', ''); box.append(b); return b; }],
      ];
      const states = [
        ['Ruhe', () => {}],
        ['Maus auf dem Knopf (Hover)', (n) => force(n.querySelector('.search-drop, .date-picker-button, .color-picker-button'), 'hover')],
        ['Fokus im Feld (Rahmen Akzent; Suchfeld unverändert)', (n) => force(n, 'focus-within')],
        ['offen (Popup sichtbar): Knopf gedrückt; das Suchfeld hat keinen Offen-Zustand', (n) => n.classList.add('is-open')],
        ['gesperrt: weiße Schicht (Suchfeld: Pfeil ohne Verlauf)', (n) => { if (n.matches('.search-box')) n.querySelector('.search-drop').disabled = true; else n.classList.add('is-disabled'); }],
      ];
      for (const [stateName, apply] of states) {
        body.append(row(...variants.map(([name, make]) => {
          const [box, node] = cell(make);
          apply(node);
          return sample(`${name} – ${stateName}`, box);
        })));
      }
    } },

  { name: 'search-box', bereich: 'bausteine', doku: 'bausteine/suchfeld.md', title: 'Suchfeld', css: 'src/shared/design/components/search-box.css', api: 'search-box.js: createSearchBox(box, { onChange, value, history, theme, themeFields, fields, gaStyle }) → { set, update, destroy } · search-builder.js: createSearchBuilder() → { open({ anchor, owner, fields, gaStyle, text, onApply }), close, isOpen, element, destroy }',
    intro: '192×24 px, Rahmen #cccccc; Lupe 14 px, Text ab 34 px, Dropdown 23 px mit Chevron #5e88be; aktiver Filter: nur das Textfeld hellblau. Tab-Reihenfolge (EINST-5.10): Textfeld, ✕ (wenn sichtbar), Zusammensteller (wenn vorhanden), ▾ (ohne Verlauf gesperrt, nicht fokussierbar). ✕ (EINST-5.11): eckiger Knopf 23 px × volle Höhe, das Zeichen sitzt wie zuvor 10 px hinter dem Textende, Tastaturfokus als 1-px-Rahmen innen in Akzentfarbe. Verlaufsmenü (EINST-5.12): je Eintrag ✕ rechts (Entf auf dem per Tastatur markierten Eintrag löscht ebenso). Bei schmaler Leiste (BED-40.9/40.10) zugeklappt auf die Lupe, 33 px.',
    build(body) {
      const hover = searchBox('catalog');
      force(hover.querySelector('.search-drop'), 'hover');
      body.append(row(
        sample('leer (Platzhalter)', frame('sg-pad', '', searchBox('device'))),
        sample('mit Text: aktiv (gelb) + Kreuz ✕ (löscht den Text)', frame('sg-pad', '', searchBox('memory', 'Dimmer'))),
        sample('Dropdown unter der Maus', frame('sg-pad', '', hover)),
        sample('in einer Leiste: 4 px von oben (Geräte-Reiter)', frame('', 'width:420px', (() => { const n = el('nav', 'device-tabs', {}, el('span', 'spacer'), searchBox('device', 'Kanal')); return n; })()))));
      const focusX = searchBox('memory', 'Dimmer');
      force(focusX.querySelector('.search-clear'), 'focus-visible');
      const focusDrop = helpBox('ga:4/1/');
      focusDrop.querySelector('.search-drop').disabled = false;
      force(focusDrop.querySelector('.search-drop'), 'focus-visible');
      const histRow = (text, hover) => {
        const trash = el('button', 'tool-menu-remove', { type: 'button', tabindex: '-1', title: 'Suchbegriff löschen', 'aria-label': 'Suchbegriff löschen' }, el('span', 'mdi mdi-close'));
        if (hover) force(trash, 'hover');
        return el('div', 'tool-menu-item' + (hover ? ' is-active' : ''), { role: 'menuitem' }, el('span', 'tool-menu-icon mdi mdi-history'), el('span', '', { text }), trash);
      };
      const history = el('div', 'tool-menu search-menu', { role: 'menu', style: 'position:static;display:block;width:260px' }, histRow('ga:4/1/'), histRow('name:Licht || name:Dimmer', true), histRow('Dimmer'));
      const compact = (value, state) => { const b = searchBox('catalog', value); b.classList.add('is-fit-compact'); if (state) force(b, state); return b; };
      body.append(row(
        sample('Tastaturfokus am ✕: eckiger Rahmen 1 px innen in Akzentfarbe (Knopf 23 px breit, volle Höhe)', frame('sg-pad', '', focusX)),
        sample('Tastaturfokus an ▾ (mit Verlauf; Pfeil ist per Tab erreichbar)', frame('sg-pad', '', focusDrop)),
        sample('Suchverlauf: ✕ je Eintrag rechts (24 × 24, eckig, gedämpft), unter der Maus --color-surface-pressed; Entf löscht den per Tastatur markierten Eintrag', frame('sg-pad', 'width:290px', history))));
      body.append(sample('als Lupe zugeklappt (is-fit-compact, bei schmaler Leiste): 33 × 24 px, Rahmen und Fläche durchsichtig · unter der Maus: Fläche und Rand wie ein Symbolknopf · mit aktivem Suchtext: Fläche --color-search-head, Rand --color-search-hit', frame('sg-pad', 'display:flex;gap:16px;align-items:center', compact('', ''), compact('', 'hover'), compact('Dimmer', ''))));
      const hoverHelp = helpBox('');
      force(hoverHelp.querySelector('.search-help'), 'hover');
      const openHelp = helpBox('ga:4/1/');
      openHelp.querySelector('.search-help').classList.add('is-open');
      body.append(row(
        sample('mit Zusammensteller: leer, Knopf zwischen Text und Pfeil (Breite 192 + 23 px)', frame('sg-pad', '', helpBox(''))),
        sample('mit Zusammensteller: Text, aktiv (gelb)', frame('sg-pad', '', helpBox('ga:4/1/'))),
        sample('Knopf unter der Maus', frame('sg-pad', '', hoverHelp)),
        sample('Zusammensteller offen: Knopf gedrückt', frame('sg-pad', '', openHelp)),
        sample('ungültiger regulärer Ausdruck: Textteil rot, Grund im Tooltip', frame('sg-pad', '', helpBox('name:/(/')))));
    } },

  { name: 'step-bar', bereich: 'bausteine', doku: 'bausteine/schrittleiste.md', title: 'Schrittleiste', css: 'src/shared/design/components/step-bar.css', api: 'step-bar.js: createStepBar(doc, labels) → { node, set(n, { busy }) }',
    intro: 'Schrittleiste für Dialoge in Schritten (Applikationswechsel, Firmware aufspielen): Symbol und Text je Schritt, dazwischen Verbindungen; erledigt grün mit Haken, aktiv halbfett (Pfeil oder, mit busy, Ladekreisel), offen grau. Der Symbolknoten bleibt erhalten, der Kreisel dreht ohne Sprung weiter.',
    build(body) {
      const bar = (n, busy, labels, error = false) => { const b = createStepBar(document, labels); b.set(n, { busy, error }); return frame('sg-scrim', '', el('div', '', { style: 'padding: 16px; background: var(--color-surface);' }, b.node)); };
      const four = ['Firmware', 'Prüfen', 'Aufspielen', 'Fertig'];
      body.append(el('div', 'sg-col', {},
        sample('Schritt 1 aktiv (Pfeil)', bar(1, false, four)),
        sample('Schritt 3 aktiv mit Ladekreisel (busy), Schritte 1 und 2 erledigt', bar(3, true, four)),
        sample('Alle Schritte erledigt bis zum letzten', bar(4, false, four)),
        sample('Fehler: Schritt 3 fehlgeschlagen (Fehlersymbol, „Fertig“ bleibt offen)', bar(3, false, four, true))));
    } },

  { name: 'ga-input', bereich: 'bausteine', doku: 'bausteine/ga-eingabe.md', title: 'Gruppenadress-Eingabefeld', css: 'src/shared/design/components/ga-input.css', api: 'ga-input.js: createGaInput({ style, value, max, onInput, drop, spin, gaDrop }) → { element, getValue(), setValue(v), focus(), select(), setReadOnly(bool), setInvalid(bool), setWarning(bool), destroy() } · link-dialog.js (Adressfeld mit layout)',
    intro: 'Eingabe einer Gruppenadresse in Teilfeldern mit festem „/“ (GA-3.13–3.15): dreistufig H/M/U, zweistufig H/U, frei eine Zahl. Nur Ziffern; Tab, „/“, „.“ und Leerzeichen springen gleichwertig weiter (ein leeres Teilfeld bekommt eine 0, im letzten nichts), ein volles Teilfeld springt selbst, Rücktaste im leeren Feld zurück, Einfügen („1/2/5“) verteilt. Höhe 40 px, Rahmen --color-border, Fokus --color-accent, ungültig --color-error-border auf --color-error-bg, Warnung --color-warning-border auf --color-warning-bg (Vorrang: ungültig vor Warnung vor Fokus).',
    build(body) {
      const field = (opts, setup) => {
        const g = createGaInput(opts);
        setup?.(g);
        return el('div', 'sg-pad', {}, g.element);
      };
      body.append(el('div', 'sg-col', {},
        row(
          sample('dreistufig H/M/U, leer', field({ style: 'ThreeLevel' })),
          sample('dreistufig, gefüllt', field({ style: 'ThreeLevel', value: '5/0/1' })),
          sample('dreistufig, Fokus (Rahmen Akzent)', (() => { const f = field({ style: 'ThreeLevel', value: '1/2/14' }); force(f.querySelector('.ga-input'), 'focus-within'); return f; })()),
          sample('dreistufig, ungültig (.is-invalid)', field({ style: 'ThreeLevel', value: '0/0/2' }, (g) => g.setInvalid(true))),
          sample('dreistufig, Warnung (.is-warning, gültig, aber nicht im Projekt)', field({ style: 'ThreeLevel', value: '1/2/200' }, (g) => g.setWarning(true))),
          sample('dreistufig, schreibgeschützt (.is-readonly)', field({ style: 'ThreeLevel', value: '0/0/3' }, (g) => g.setReadOnly(true)))),
        row(
          sample('zweistufig H/U (Untergruppe bis 2047)', field({ style: 'TwoLevel', value: '12/345' })),
          sample('zweistufig, leer', field({ style: 'TwoLevel' })),
          sample('frei, eine Zahl (bis 65535)', field({ style: 'Free', value: '4711' })),
          sample('frei, leer', field({ style: 'Free' })))));
    } },

  { name: 'segment-switch', bereich: 'bausteine', doku: 'bausteine/segmentschalter.md', title: 'Segmentschalter', css: 'src/shared/design/components/segment-switch.css', api: 'segment-switch.js: createSegmentSwitch(host, { segments: [{ value, label, icon, title, disabled }], value, ariaLabel, disabled, iconOnly, onChange }) → { element, update, value, focus, destroy } · Ereignis change (detail.value)',
    intro: 'Umschalter aus Segmenten, genau eines gewählt: 24 px hoch, Segmente wie Werkzeugknöpfe (Hover grau #eaeaea auf der ganzen Fläche, gewählt = gedrückt #cce4f7/#99c9ef). Tastatur: ←/→ wählt, Pos1/Ende, gesperrte werden übergangen. In einer Werkzeugleiste gilt deren Leistenregel (4 px rundum).',
    build(body) {
      const segs = [{ value: 'draw', label: 'Zeichnen', icon: 'pencil' }, { value: 'image', label: 'Bild', icon: 'image-outline' }, { value: 'text', label: 'Text', icon: 'format-text' }];
      const one = (caption, props, mark) => {
        const sw = createSegmentSwitch(null, { segments: segs, value: 'draw', ariaLabel: caption, ...props });
        if (mark) force(sw.element.querySelectorAll('.segment-btn')[mark.i], mark.state);
        return sample(caption, frame('sg-pad', '', sw.element));
      };
      const bar = createSegmentSwitch(null, { segments: segs, value: 'image', ariaLabel: 'in der Leiste' });
      body.append(
        row(one('mit Symbol und Text, erstes gewählt', {}), one('zweites gewählt', { value: 'image' }), one('unter der Maus (zweites)', {}, { i: 1, state: 'hover' }), one('nur Symbole (iconOnly)', { iconOnly: true })),
        row(one('ein Segment gesperrt', { segments: segs.map((x, i) => ({ ...x, disabled: i === 1 })) }), one('ganzer Schalter gesperrt', { disabled: true }), one('Fokus (zweites)', {}, { i: 1, state: 'focus-visible' }),
          sample('in der Werkzeugleiste (.cat-toolbar, 4 px rundum)', frame('sg-fixed', 'width:360px', el('div', 'cat-top', {}, el('div', 'cat-toolbar', {}, bar.element))))));
    } },

  { name: 'pixel-image', bereich: 'bausteine', doku: 'bausteine/pixelbild.md', title: 'Pixelbild', css: 'src/shared/design/components/pixel-image.css', api: 'pixel-image.js: createPixelImage(host, { width, height, gray, mode: "fit" | "grow", size, label }) → { element, update, destroy } · pixelScale · pixelScaleGrow',
    intro: 'Graustufen-Bitmap scharf: ein Bildpixel = genau f × f Gerätepixel (f ganzzahlig), Lage auf ganzen Gerätepixeln. fit = größter Faktor, der in die Fläche passt; grow = kleinster Faktor, der die Nenngröße erreicht (Kacheln: 64 px bei 125 % → 102,4 CSS-px). Größere Bilder werden geglättet verkleinert. Die Beispiele hängen von der Skalierung des Browsers ab.',
    build(body) {
      const gray = new Uint8Array(64 * 64).fill(255);
      for (let y = 0; y < 64; y++) for (let x = 0; x < 64; x++) {
        const d = Math.hypot(x - 31.5, y - 31.5);
        if ((d > 24 && d < 28) || Math.abs(x - y) < 2 || Math.abs(x + y - 63) < 2) gray[y * 64 + x] = 0;
      }
      const big = new Uint8Array(200 * 200);
      for (let i = 0; i < big.length; i++) big[i] = ((i % 200) + Math.floor(i / 200)) % 24 < 12 ? 0 : 255;
      const fit = (caption, w, h, img) => sample(caption, frame('sg-fixed', `width:${w}px;height:${h}px`, createPixelImage(null, { mode: 'fit', ...img }).element));
      const sym = { width: 64, height: 64, gray, label: 'Beispielsymbol' };
      body.append(row(
        fit('fit: Fläche 200 × 150', 200, 150, sym),
        fit('fit: Fläche 64 × 64', 64, 64, sym),
        fit('fit: größeres Bild 200 × 200 auf 100 × 100 (geglättet)', 100, 100, { width: 200, height: 200, gray: big }),
        sample('grow: Nenngröße 64 px', frame('sg-pad', '', createPixelImage(null, { mode: 'grow', size: 64, ...sym }).element))));
    } },
];

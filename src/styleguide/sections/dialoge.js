import { el } from '../../shared/ui/dom.js';
import { createGaExportDialog } from '../../shared/ui/ga-export-dialog.js';
import { askSearchFolder } from '../../shared/ui/search-folder-dialog.js';
import { renderSearchFoldersSection } from '../../shared/ui/search-folders-section.js';
import { createDialog } from '../../shared/ui/dialog.js';
import { createDialogFrame } from '../../shared/ui/dialog-frame.js';
import { createFormDialog } from '../../shared/ui/form-dialog.js';
import { changeWays } from '../../shared/core/upgrade.js';
import { createAppChangeDialog } from '../../shared/ui/app-change-dialog.js';
import { openLinkMapDialog } from '../../shared/ui/link-map-dialog.js';
import { createShareDialog } from '../../shared/ui/share-dialog.js';
import { askDeleteProject } from '../../shared/ui/project-delete-dialog.js';
import { openUpdateDialog } from '../../shared/ui/update-dialog.js';
import { openLicensesDialog } from '../../shared/ui/licenses-dialog.js';
import { infoSections, infoTable, infoTitle, loadingBox } from '../../shared/ui/device-info.js';
import { force, sample, frame, loginShot, CERT_SAMPLE, certificateShot, noticeShot, keyringShot, secureAccessShot, backboneKeyShot, certCamera, certNoCamera, row, writeValueShot, updateDemoState, updateDemoFixed } from './helfer.js';

export const SECTIONS_DIALOGE = [
  { name: 'dialog', bereich: 'dialoge', doku: 'dialoge/knoepfe-rueckfragen.md', title: 'Dialog (Rückfrage/Hinweis, Dialogknöpfe)', css: 'src/shared/design/components/dialog.css', api: 'dialog.js: createDialog(host, { text, content, icon, kind, title, buttons, check: { label, checked }, onClose }) → { result ({ value, checked } mit check), element, update, destroy } · ask(text, opts) · messageBox(text, { title, kind }) · Knöpfe .msg-btn (.is-primary, .is-danger, .is-cancel)',
    intro: 'ask() und messageBox() laufen auf dem Dialoggerüst (Abschnitt „Dialog-Gerüst“); dialog.css liefert die Dialogknöpfe .msg-btn für alle Dialoge und die Inhaltsklassen von ask() (.msg-text, .msg-para, .msg-list, .msg-more); das frühere Altgerüst .msg-dialog ist entfallen (EINST-11). Hier die echten Rückfragen als Abbild.',
    build(body) {
      const shot = (opts, mark) => {
        const d = createDialog(document.body, opts);
        const copy = d.element.cloneNode(true);
        d.destroy();
        copy.setAttribute('open', '');
        mark?.(copy);
        return copy;
      };
      body.append(el('div', 'sg-col', {},
        sample('Rückfrage: „Ja“ primär mit Tastaturfokus (focus-visible)', frame('sg-scrim', '', shot({ text: 'Alle Parameter auf Standardwerte zurücksetzen?' }, (c) => force(c.querySelector('.is-primary'), 'focus-visible')))),
        sample('zerstörend (Symbol Warnung): „Nein“ vorgewählt, „Ja“ unter der Maus', frame('sg-scrim', '', shot({ text: '„Musterseite.knxprod“ aus dem Katalog entfernen?', icon: 'alert-outline',
          buttons: [{ label: 'Ja', value: true }, { label: 'Nein', value: false, primary: true }] }, (c) => force(c.querySelector('.msg-btn'), 'hover')))),
        sample('Hinweis mit „OK“', frame('sg-scrim', '', shot({ text: 'Bereits identisch im Katalog vorhanden – es wurde nichts geändert.', icon: 'information-outline',
          buttons: [{ label: 'OK', value: true, primary: true }] }))),
        sample('Hinweis mit Kontrollkästchen in der Fußleiste (Option check, Muster .project-check-row): Gerätemanager, knxprod ohne Signatur (DEV-23.11)', frame('sg-scrim', '', shot({
          title: 'Produktdatei kann nicht signiert werden', icon: 'alert-outline', kind: 'warning',
          text: 'Die Produktdatei kann nicht signiert werden. Voraussetzung ist die Desktopversion des Gerätemanagers unter Windows sowie eine originale ETS inkl. gültiger Lizenz.',
          buttons: [{ label: 'Unsigniert herunterladen', value: true, primary: true }, { label: 'Abbrechen', value: false }], check: { label: 'Diesen Dialog erneut anzeigen' } }))),
        sample('Bearbeitungssperre (BED-36): Projekt ist bereits geöffnet – Warnung, Symbol Schloss, „Nur lesen“ primär, „Übernehmen“, „Abbrechen“ (Esc)', frame('sg-scrim', '', shot({
          title: 'Projekt ist bereits geöffnet', icon: 'lock-outline', kind: 'warning',
          text: 'Das Projekt „Wohnhaus“ wird seit 07.11.26, 09:12 in einem anderen Fenster bearbeitet.\n\n„Nur lesen“ zeigt das Projekt ohne Änderungen. „Übernehmen“ bearbeitet es hier; das andere Fenster wechselt dann auf „nur lesen“.',
          buttons: [{ label: 'Nur lesen', value: 'readonly', primary: true }, { label: 'Übernehmen', value: 'takeover' }, { label: 'Abbrechen', value: null, cancel: true }] }))),
        sample('Bearbeitungssperre, Fenster verwaist: „zuletzt vor … gemeldet“', frame('sg-scrim', '', shot({
          title: 'Projekt ist bereits geöffnet', icon: 'lock-outline', kind: 'warning',
          text: 'Das Projekt „Wohnhaus“ ist in einem anderen Fenster geöffnet, das sich zuletzt vor 12 Minuten gemeldet hat (vermutlich geschlossen).\n\n„Nur lesen“ zeigt das Projekt ohne Änderungen. „Übernehmen“ bearbeitet es hier; das andere Fenster wechselt dann auf „nur lesen“.',
          buttons: [{ label: 'Nur lesen', value: 'readonly', primary: true }, { label: 'Übernehmen', value: 'takeover' }, { label: 'Abbrechen', value: null, cancel: true }] }))),
        sample('Hinweis nach Übernahme durch ein anderes Fenster (setStatus „hint“: Dialog mit „OK“, Symbol information-outline)', frame('sg-scrim', '', shot({
          text: 'Ein anderes Fenster bearbeitet dieses Projekt jetzt. Dieses Fenster zeigt es nur noch zum Lesen.', icon: 'information-outline',
          buttons: [{ label: 'OK', value: true, primary: true }] }))),
        sample('Meldung mit Titel (messageBox, Art Fehler): abgelehnter Wert einer ParameterValidation', frame('sg-scrim', '', shot({
          text: 'Zwischen minimaler und maximaler Entfernung muss immer mindestens 1 Meter liegen!', title: 'Parameter Validation', kind: 'error',
          buttons: [{ label: 'OK', value: true, primary: true }] })))));
    } },
  { name: 'dialog-frame', bereich: 'dialoge', doku: 'dialoge/geruest.md', title: 'Dialog-Gerüst (alle Dialoge)', css: 'src/shared/design/components/dialog-frame.css', api: 'dialog-frame.js: createDialogFrame({ kind, size, title, icon, text, closable, onCancel(source: esc | close), escape, bar, className, enterSubmits }) → { dialog, head, titleEl, closeBtn, bar, body, foot, statusEl, setKind, setTitle, setIcon, setStatus(Text | Knoten), setButtons, focusDefault, open(host), close() } · DIALOG_KINDS, defaultIcon(kind), defaultTitle(kind), kindFromIcon(icon)',
    intro: 'Das eine Gerüst „OpenKNX-Streifen“ aller Dialoge (EINST-11): eckige Karte mit 4-px-Streifen oben in der Farbe der Art, Kopf mit Symbol im getönten Kreis, Titel und ✕, optionale Werkzeugleiste, Inhalt, Fußleiste mit Status links und Knöpfen rechts (Handlung links, Abbrechen ganz rechts). Breiten S 420 / M 560 / L 760 / XL 1000 px. Esc-Stufen (Suche leeren, Zusammensteller schließen) regelt bei Bedarf die Besitzerin (escape: false, guardDialogEsc). Auf dem Gerüst laufen alle Dialoge außer „Firmware aufspielen“ (Devices, Schritt 4). Ausgenommen: Anmeldebildschirm, Popover, Kontextmenüs, Toasts.',
    build(body) {
      const shot = (opts, fill, mark) => {
        const f = createDialogFrame(opts);
        fill(f);
        f.dialog.setAttribute('open', '');
        mark?.(f);
        return f.dialog;
      };
      const btn = (label, cls = '') => el('button', `msg-btn${cls ? ` ${cls}` : ''}`, { type: 'button', text: label });
      const textFill = (text, buttons) => (f) => { f.body.append(el('div', 'msg-text', { text })); f.setButtons(buttons); };
      const sizeFill = (label) => (f) => { f.body.append(el('div', 'sg-fill', { text: label })); f.setButtons([btn('Abbrechen', 'is-cancel')]); };
      const field = (label, value) => el('div', '', {}, el('label', 'form-label', { text: label }), el('input', 'form-input', { type: 'text', value, style: 'display:block;width:100%' }));
      body.append(el('div', 'sg-col', {},
        sample('Art Rückfrage (blau, S): „Ja“ primär mit Tastaturfokus (focus-visible)', frame('sg-scrim', '', shot({ kind: 'question', size: 's', text: true },
          textFill('Alle Parameter auf Standardwerte zurücksetzen?', [btn('Ja', 'is-primary'), btn('Nein')]), (f) => force(f.foot.querySelector('.is-primary'), 'focus-visible')))),
        sample('Art Gefahr (rot): Handlung links mit .is-danger, „Abbrechen“ (.is-cancel) ganz rechts und vorgewählt', frame('sg-scrim', '', shot({ kind: 'danger', size: 's', title: 'Gerät löschen', text: true },
          textFill('„Musterseite.knxprod“ aus dem Katalog entfernen? Das lässt sich nicht rückgängig machen.', [btn('Löschen', 'is-danger'), btn('Abbrechen', 'is-primary is-cancel')])))),
        sample('Art Warnung (gelb): erster Knopf unter der Maus (hover)', frame('sg-scrim', '', shot({ kind: 'warning', size: 's', text: true },
          textFill('Beim Wechsel des Inhalts werden die Bedingungen entfernt. Fortfahren?', [btn('Ja'), btn('Nein', 'is-primary')]), (f) => force(f.foot.querySelector('.msg-btn'), 'hover')))),
        sample('Art Fehler (rot): Meldung mit Titel, nur „OK“', frame('sg-scrim', '', shot({ kind: 'error', size: 's', title: 'Parameter Validation', text: true },
          textFill('Zwischen minimaler und maximaler Entfernung muss immer mindestens 1 Meter liegen!', [btn('OK', 'is-primary')])))),
        sample('Art Hinweis (OpenKNX-Grün, Standard): „OK“', frame('sg-scrim', '', shot({ kind: 'info', size: 's', text: true },
          textFill('Bereits identisch im Katalog vorhanden – es wurde nichts geändert.', [btn('OK', 'is-primary')])))),
        sample('Eingabe im Gerüst (M): Feld 24 hoch und eckig, Beschriftung darüber, „OK“ gesperrt (Pflichtfeld leer), „Abbrechen“ rechts', frame('sg-scrim', '', shot({ kind: 'info', size: 'm', title: 'Projekt umbenennen', icon: 'pencil-outline' },
          (f) => { f.body.append(field('Name', '')); f.setButtons([Object.assign(btn('OK', 'is-primary'), { disabled: true }), btn('Abbrechen', 'is-cancel')]); }))),
        sample('Großer Dialog (XL) mit Werkzeugleiste (.dlg-bar), Inhalt und Fußleiste: Status links („3 Einträge“), „Schließen“ rechts', frame('sg-scrim', '', shot({ kind: 'info', size: 'xl', title: 'Geräteinfo 1.1.5', icon: 'information-outline', bar: true },
          (f) => {
            f.bar.append(btn('Kopieren'), btn('Speichern'));
            f.body.append(el('div', 'sg-fill', { text: 'Inhalt (Tabellen, Listen …)' }));
            f.setStatus('3 Einträge');
            f.setButtons([btn('Schließen', 'is-primary is-cancel')]);
          }))),
        sample('Größe S (420 px)', frame('sg-scrim', 'width:452px', shot({ kind: 'info', size: 's', title: 'Klein' }, sizeFill('S')))),
        sample('Größe M (560 px, Standard)', frame('sg-scrim', 'width:592px', shot({ kind: 'info', size: 'm', title: 'Mittel' }, sizeFill('M')))),
        sample('Größe L (760 px)', frame('sg-scrim', 'width:792px', shot({ kind: 'info', size: 'l', title: 'Groß' }, sizeFill('L')))),
        sample('Größe XL (1000 px)', frame('sg-scrim', 'width:1032px', shot({ kind: 'info', size: 'xl', title: 'Sehr groß' }, sizeFill('XL'))))));
    } },
  { name: 'form-dialog', bereich: 'dialoge', doku: 'dialoge/eingabedialog.md', title: 'Eingabedialog', css: 'src/shared/design/components/form-dialog.css', api: 'form-dialog.js: createFormDialog(host, { title, icon, fields, okLabel, validate }) → { result, update, destroy } · askForm(opts)',
    intro: 'Eingabedialog auf dem Dialog-Gerüst (Größe M, 560 px, Streifen und Symbol in der Farbe der Art, Titel und ✕ im Kopf, Felder 24 hoch und eckig mit Beschriftung darüber, Fußleiste mit „OK“/„Abbrechen“); „OK“ gesperrt, solange ein Pflichtfeld fehlt. Feldzustände: normal, Fokus, gesperrt, ungültig. Editor (Projekte, Sicherungen, Umbenennen), Virtual (Gerät hinzufügen), Devices (Rückfrage-Form). Dazu der Anmeldebildschirm des Editors (Docker): eigener Markenbildschirm im OpenKNX-Grün mit weißer Karte, Passwortfeld mit Auge, „Anmelden“ und Fehlermeldung unter dem Knopf.',
    build(body) {
      const shot = (opts, mark) => {
        const d = createFormDialog(document.body, opts);
        const copy = d.element.cloneNode(true);
        d.destroy();
        copy.setAttribute('open', '');
        mark?.(copy);
        return copy;
      };
      const fields = (name) => [{ key: 'name', label: 'Name', value: name, required: true }, { key: 'description', label: 'Beschreibung', value: 'EG und OG', multiline: true }];
      body.append(el('div', 'sg-col', {},
        sample('Projekt anlegen: Name markiert, „Anlegen“ primär', frame('sg-scrim', '', shot({ title: 'Neues Projekt', icon: 'plus-box-outline', okLabel: 'Anlegen', fields: fields('Haus') }))),
        sample('Pflichtfeld leer: „OK“ gesperrt, Feld mit Fokus', frame('sg-scrim', '', shot({ title: 'Projekt umbenennen', fields: fields('') }, (c) => force(c.querySelector('.form-input'), 'focus')))),
        sample('Feldzustände: Name ungültig (.is-invalid, Fehlerzeile, „OK“ gesperrt), Beschreibung gesperrt (:disabled), Hinweis darunter', frame('sg-scrim', '', shot({ title: 'Gerät hinzufügen', icon: 'plus-circle-outline', fields: fields('Dimmer 4/1'), note: 'Die Geräteadresse wird vergeben.', validate: () => 'Dieser Name ist schon vergeben.' }, (c) => {
          c.querySelectorAll('.form-input')[0].classList.add('is-invalid');
          c.querySelectorAll('.form-input')[1].disabled = true;
        }))),
        sample('Neues Passwort: Stärkebalken unter dem Feld ohne Stufentext (`strength: true`, password-strength-bar.js; „Passwort ändern“)', frame('sg-scrim', '', shot({ title: 'Passwort ändern', icon: 'lock-outline', fields: [{ key: 'next', label: 'Neues Passwort', type: 'password', value: 'Mgmt-00FA00000001', strength: true }] }))),
        sample('Rückfrage-Form (Devices-Dateimanager): Text bündig unter dem Titel, Wahl mit .is-danger links, „Abbrechen“ rechts', frame('sg-scrim', '', shot({ title: 'Datei löschen', icon: 'delete-outline', text: '„log.txt“ wird vom Gerät gelöscht.',
          choices: [{ label: 'Löschen', value: 'del', danger: true }, { label: 'Abbrechen', value: null, primary: true }] }))),
        sample('Anmeldebildschirm (Docker): Feld leer, „Anmelden“ gesperrt; ohne Logo-Bild (Kachel leer)', loginShot()),
        sample('Anmeldebildschirm: Passwort falsch – Feldrahmen und Meldung unter dem Knopf in Fehlerfarbe (--color-error-border)',
          loginShot('geheim', (c) => {
            c.querySelector('.login-input').classList.add('is-invalid');
            c.querySelector('.login-error').classList.add('has-error');
            c.querySelector('.login-error-text').textContent = 'Das Passwort ist falsch.';
          })),
        sample('Gerätezertifikat hinzufügen mit Kamera (Kamerafläche 320 × 180 schwarz, roter Zielrahmen 132 × 132): sechs leere Felder (Platzhalter „______“), „OK“ gesperrt',
          certificateShot({ device: '14.6.1 Virtual: Taster Flur', serial: '00FA0E000001', camera: certCamera })),
        sample('Ohne Kamera oder QR-Erkennung: grauer Hinweis statt Kamerafläche, nur Eingabe; Gerät hat schon ein Zertifikat (Notiz „OK ersetzt es“), „OK“ gesperrt',
          certificateShot({ device: '14.6.1 Virtual: Taster Flur', serial: '00FA0E000001', existing: true, camera: certNoCamera })),
        sample('Gerätezertifikat gültig (Prüfsumme und Seriennummer passen): „OK“ freigegeben',
          certificateShot({ device: '14.6.1 Virtual: Taster Flur', serial: '00FA0E000001', camera: certNoCamera }, CERT_SAMPLE)),
        sample('Sicherheitshinweis (Art Warnung, gelber Streifen, Schild; Weiter links, Abbrechen ganz rechts): Unterzeile, Text und umrahmter Kasten mit den Nebenwirkungen',
          noticeShot({ subtitle: 'Gerätesicherheit von 1.1.1 Taster deaktiviert.', toolKey: true, groupAddresses: [{ id: 'g1', address: '1/0/2', name: 'Licht Flur schalten' }, { id: 'g2', address: '1/0/3', name: 'Licht Flur Status' }] })),
        sample('Schlüsselbund mit Passwort schützen (Größe M, einspaltig): Hinweis, Feld mit Schloss und Auge, „OK“ gesperrt (kein Passwort)', keyringShot()),
        sample('Schlüsselbund mit Passwort: Passwort eingetragen (verdeckt), „OK“ frei', keyringShot('Geheim-1!')),
        sample('Schlüsselbund des Projekts (Erweitert → Sicherheit): zusätzlich das Kästchen „Gerätezertifikate (FDSK) mitexportieren“', keyringShot('Geheim-1!', { withCertificates: true })),
        sample('Zugang zur Secure-Schnittstelle (Größe M): Benutzer 2, Passwort, Authentifizierungscode; ohne Schlüsselbund-Angebot (Server meldet kein canRemember) kein Kästchen', secureAccessShot()),
        sample('Zugang mit „Im Schlüsselbund merken“ (Standard aus), Schlüsselbund entsperrt: kein weiteres Feld', secureAccessShot({ keyring: { exists: true, protected: true, locked: false } })),
        sample('Zugang, Kästchen angehakt, Schlüsselbund gesperrt: zusätzlich „Passwort des Schlüsselbunds“', secureAccessShot({ keyring: { exists: true, protected: true, locked: true }, remember: true })),
        sample('Zugang, Passwort des Schlüsselbunds falsch: Hinweis oben, Kästchen bleibt angehakt, Fokus im Schlüsselbund-Passwort', secureAccessShot({ keyring: { exists: true, protected: true, locked: true }, keyringWrong: true })),
        sample('Zugang, Schnittstellen-Passwort falsch: Hinweis „Passwort falsch …“', secureAccessShot({ wrong: true })),
        sample('Backbone Key (Größe M): Hinweis, Feld „Backbone Key (32 Hex-Zeichen)“, „oder“, „.knxkeys laden …“; „Übernehmen“ gesperrt, ohne Schlüsselbund-Angebot kein Kästchen', backboneKeyShot()),
        sample('Backbone Key eingegeben (Trennzeichen erlaubt), Schlüsselbund entsperrt, „Im Schlüsselbund merken“ aus: „Übernehmen“ frei', backboneKeyShot({ key: '00112233445566778899aabbccddeeff', keyring: { exists: true, protected: true, locked: false } })),
        sample('Backbone Key aus .knxkeys: Dateiname mit ✕, Feld gesperrt, „Passwort der Datei“; Kästchen angehakt, Schlüsselbund gesperrt: zusätzlich „Passwort des Schlüsselbunds“', backboneKeyShot({ file: 'Backbone.knxkeys', remember: true, keyring: { exists: true, protected: true, locked: true } })),
        sample('Backbone Key, Schlüsselbund beschädigt: Kästchen gesperrt mit Hinweis', backboneKeyShot({ keyring: { exists: true, protected: true, locked: false, damaged: true } })),
        sample('Backbone Key, Server lehnt ab: Fehlerzeile in Fehlerfarbe (--color-error-border)', backboneKeyShot({ key: '00112233445566778899aabbccddeeff', problem: 'Der Router hat den Backbone Key nicht angenommen.' })),
        sample('Gerätezertifikat gehört zu einer anderen Seriennummer: Meldung in Fehlerfarbe (--color-error-border), Felder rot, „OK“ gesperrt',
          certificateShot({ device: '14.6.1 Virtual: Taster Flur', serial: '00FA0E000002', camera: certNoCamera }, CERT_SAMPLE)),
        sample('Wert schreiben (nur Editor, DIAG-51): Unterzeile, Datentyp fest, Wert mit Einheit und „Senden“ hinter dem Feld; Fuß nur „Schließen“', writeValueShot({ dpt: 'DPST-9-1' })),
        sample('Wert schreiben, Datentyp 3.007 Dimmen: Zeile „Schrittweite“, Tasten „Dunkler“/„Heller“; „Heller“ gedrückt (.is-pressed: Grund --color-accent)', writeValueShot({ dpt: 'DPST-3-7' }, 1))));
    } },

  { name: 'search-folder', bereich: 'dialoge', doku: 'dialoge/suchordner.md', title: 'Suchordner (Dialog und Einstellungen)', css: 'src/shared/design/components/search-folder.css', api: 'search-folder-dialog.js: askSearchFolder({ folder, kind, gaStyle, count, host }) → Promise<{ name, kind, query } | null> · search-folders-section.js: renderSearchFoldersSection(ctx, { sectionHead }) · eingebettet: createQueryEditor (search-builder.js)',
    intro: 'Eigene Suchordner (nur Editor): der Dialog „Neuer Suchordner“ / „Suchordner bearbeiten“ auf dem Dialog-Gerüst (Größe M, 560 px, Titel mit Symbol im Kopf) mit Name und Inhalt (Felder 24 px), eingebettetem Query-Editor und Trefferzeile „Im aktuellen Projekt“; Fußleiste: links die Umschalter „Syntax“/„Felder“, rechts „Speichern“ (primär) und „Abbrechen“; „Speichern“ gesperrt, solange der Name fehlt oder eine Bedingung ungültig ist. Dazu die Karte „Suchordner“ der Einstellungen (Liste mit Symbol, Name, Inhalt, Suchtext).',
    async build(body) {
      const shot = async (opts, name) => {
        const done = askSearchFolder({ host: document.body, gaStyle: 'ThreeLevel', count: () => 3, ...opts });
        const dlg = [...document.querySelectorAll('dialog.search-folder-dialog')].pop();
        if (name) dlg.querySelector('.sf-name').value = name;
        await new Promise((r) => setTimeout(r, 0));
        for (const i of dlg.querySelectorAll('input')) i.setAttribute('value', i.value);
        const copy = dlg.cloneNode(true);
        dlg.querySelector('.msg-btn.is-cancel').click();
        await done;
        copy.setAttribute('open', '');
        copy.style.position = 'relative'; copy.style.inset = 'auto'; copy.style.margin = '0';
        return copy;
      };
      body.append(row(
        sample('Neu: Name leer, „Speichern“ gesperrt (Tooltip „Bitte zuerst einen Namen eingeben“)', frame('sg-scrim', '', await shot({}))),
        sample('Bearbeiten: Name und Suchtext „name:Dimmer“, Trefferzeile', frame('sg-scrim', '', await shot({ folder: { id: 's1', name: 'Alle Dimmer', kind: 'topology', query: 'name:Dimmer' } })))));
      const head = (icon, title, action = null) => el('header', 'settings-section-head', {},
        el('span', `settings-section-icon mdi mdi-${icon}`, { 'aria-hidden': 'true' }), el('h3', 'settings-section-title', { text: title }), action);
      const items = [
        { id: 's1', name: 'Alle Dimmer', kind: 'topology', query: 'name:Dimmer' },
        { id: 's2', name: 'Licht', kind: 'gas', query: 'ga:4/1/ name:Licht' },
        { id: 's3', name: 'Alle Geräte im Erdgeschoss', kind: 'buildings', query: '' },
      ];
      const card = (list) => {
        const host = el('div', 'settings-sections');
        host.append(renderSearchFoldersSection({ config: { api: { searchFolders: { list: async () => list } } }, setStatus() {} }, { sectionHead: head }));
        return host;
      };
      const full = card(items);
      const empty = card([]);
      await new Promise((r) => setTimeout(r, 0));
      for (const h of [full, empty]) h.querySelector('[data-section]')?.removeAttribute('data-section');
      body.append(row(
        sample('Einstellungen → Suchordner: Leiste (Hinzufügen, Bearbeiten, Löschen) über der Tabelle mit Symbol (--color-icon-folder), Name, Inhalt, Suchtext', frame('sg-fixed', 'width:760px;height:260px', full)),
        sample('ohne eigene Suchordner: Leerzeile der Tabelle', frame('sg-fixed', 'width:520px;height:180px', empty))));
    } },

  { name: 'ga-transfer', bereich: 'dialoge', doku: 'dialoge/ga-transfer.md', title: 'Gruppenadressen exportieren und importieren', css: 'src/shared/design/components/ga-transfer.css', api: 'ga-export-dialog.js: createGaExportDialog(host, { tree, selection, projectName, storage }) → { result, element, destroy } · ga-transfer-ui.js: radioGroup({ key, legend, name, options, value }), namesOptions, addressOptions · editor/ui/ga-import-dialog.js: createGaImportDialog(host, { api, project, style }) (nur Editor, mit Bericht; hier nicht gezeigt)',
    intro: 'Dialog „Gruppenadressen exportieren“ auf dem Dialog-Gerüst (Größe M, 560 px): Umfang als Hinweis, Format als Radio-Knöpfe nebeneinander (fieldset.ga-radios mit .ui-radio-group), bei CSV die Klapplisten „Namen“ und „Adresse“ untereinander über die volle Breite, Trennzeichen und Kopfzeilen-Kästchen, dann Zeichensatz und Dateiname; bei „OpenKNX TSV“ ist der Zeichensatz fest (UTF-8) und ausgegraut. Der Import-Dialog (nur Editor) benutzt dieselben Bausteine, danach den Bericht mit Wahl je Zeile.',
    build(body) {
      const tree = { style: 'ThreeLevel', mains: [{ address: 0, middles: [{ address: 1, addresses: [{ address: 1, name: 'Licht Küche', dpt: 'DPST-1-1' }] }] }] };
      const shot = (prefs, opts = {}) => {
        const storage = { getItem: () => JSON.stringify(prefs), setItem() {} };
        const d = createGaExportDialog(document.body, { tree, projectName: 'Haus', storage, ...opts });
        const copy = d.element.cloneNode(true);
        d.destroy();
        copy.setAttribute('open', '');
        return copy;
      };
      body.append(el('div', 'sg-col', {},
        sample('ETS-XML (Vorgabe): Radio „ETS-XML“ gewählt, CSV-Felder ausgeblendet, Zeichensatz wählbar', frame('sg-scrim', 'width:592px', shot({ format: 'xml' }))),
        sample('CSV: Klapplisten „Namen“ und „Adresse“ untereinander, Trennzeichen, Kopfzeilen-Kästchen', frame('sg-scrim', 'width:592px', shot({ format: 'csv', header: true, separator: ';' }))),
        sample('OpenKNX TSV: Zeichensatz fest UTF-8 und gesperrt (ausgegraut), Dateiname openknx_ga.tsv', frame('sg-scrim', 'width:592px', shot({ format: 'tsv' }))),
        sample('Umfang: zwei ausgewählte Elemente', frame('sg-scrim', 'width:592px', shot({ format: 'xml' }, { selection: ['a', 'b'] })))));
    } },

  { name: 'device-info', bereich: 'dialoge', doku: 'dialoge/geraeteinfo.md', title: 'Geräteinfo', css: 'src/shared/design/components/device-info.css', api: 'device-info.js: createDeviceInfo(ctx, { pollMs, onChanged }) → { open({ project, device, address }), close, element } · infoSections(view) · infoTable(section) · infoText · infoHtml',
    intro: 'Geräteinfo eines Projektgeräts (Editor, Kontextmenü „Geräteinfo abfragen“, 2026-10-23): Dialog auf dem Gerüst (Größe XL, feste Höhe) – Kopf mit Symbol und Titel, Werkzeugleiste (Speichern, Kopieren | Gruppenadressen lesen, Rekonstruieren …), je Abschnitt eine einfache Tabelle Element/Wert, Fußleiste mit Status/Fortschritt links und „Schließen“ (primär) rechts. Kein ETS-Vorbild (bewusst eigenes Design).',
    build(body) {
      const info = { address: '1.0.59', reachable: true, mask: 0x07b0, manufacturer: 0xfa, serial: '00FA:E7494B31', orderInfo: '4F70656E4B6E78526175', hardwareType: '0000A0125400', progMode: false, loadState: 1, runState: null,
        application: { manufacturer: 0xfa, number: 0xa012, version: 0x54, empty: false, source: 'property' }, conflict: null, progModeDevices: [], apduDevice: 254, apdu: null, firmware: { magic: 3, version: 5, revision: 4 }, tables: { address: 1, association: 1, groupObject: 1 } };
      const project = { name: 'RaumController', appId: 'M-00FA_A-A012-54-1111', appName: 'RaumController V5.4', manufacturerId: 'M-00FA', manufacturer: 'KNX Association', reconstructable: 'yes' };
      const groups = { gas: 3, links: 2, hasProject: true, issues: [], rows: [
        { ga: 0x0801, asap: 1, state: 'same', text: '1/0/1', name: 'Licht Küche', ko: '1 Schalten' }, { ga: 0x0802, asap: 1, state: 'extra', text: '1/0/2', name: '', ko: '1 Schalten' }, { ga: 0x0900, asap: 9, state: 'missing', text: '1/1/0', name: 'Dimmen', ko: '9 Wert' }] };
      const shot = (view, footer, loading = '') => {
        const btn = (icon, text, off) => el('button', 'tool-btn', { type: 'button', ...(off && { disabled: '' }) }, el('span', `mdi mdi-${icon}`), el('span', '', { text }));
        const f = createDialogFrame({ kind: 'info', size: 'xl', title: infoTitle('1.0.59'), icon: 'information-outline', bar: true, className: 'devinfo' });
        f.bar.append(btn('content-save-outline', 'Speichern'), btn('content-copy', 'Kopieren'),
          el('span', 'tool-sep'), btn('table-search', 'Gruppenadressen lesen'), btn('hammer-wrench', 'Rekonstruieren …'));
        f.body.append(loading === 'main' ? el('div', 'devinfo-content is-loading', {}, loadingBox('Geräteinfo wird abgefragt …'))
          : el('div', 'devinfo-content', {}, ...infoSections(view).map(infoTable), ...(loading === 'groups' ? [el('section', 'devinfo-section', { 'data-section': 'groups' }, el('h2', '', { text: 'Gruppenadressen' }), loadingBox('Gruppenadressen werden gelesen …', true))] : [])));
        f.statusEl.append(el('span', 'devinfo-status', { text: footer }));
        f.setButtons([el('button', 'msg-btn is-primary', { type: 'button', text: 'Schließen' })]);
        f.dialog.setAttribute('open', '');
        Object.assign(f.dialog.style, { position: 'relative', margin: '0', height: loading === 'main' ? '360px' : 'auto' });
        return f.dialog;
      };
      body.append(el('div', 'sg-col', {},
        sample('Zustand „lädt“: die Abfrage läuft, noch keine Abschnitte – Ladesymbol mit Text mittig im Inhalt', frame('sg-scrim', '', shot({ info }, 'Lese das Gerät …', 'main'))),
        sample('„Gruppenadressen lesen“ läuft: kleines Ladesymbol im Abschnitt, die übrigen Abschnitte bleiben stehen', frame('sg-scrim', '', shot({ info, project }, 'Lese die Gruppenadressen …', 'groups'))),
        sample('Ergebnis der Abfrage: Allgemein, Applikationsprogramm, Gruppenkommunikation, APDU, Projekt', frame('sg-scrim', '', shot({ info, project }, ''))),
        sample('Nach „Gruppenadressen lesen“: Abgleich der Tabellen im Gerät mit den Verknüpfungen des Projekts (gleich · fehlt im Gerät · nur im Gerät)', frame('sg-scrim', '', shot({ info: { ...info, groups }, project }, '3 Gruppenadressen und 2 Verknüpfungen im Gerät')))));
    } },

  { name: 'app-change-dialog', bereich: 'dialoge', doku: 'dialoge/applikation-aendern.md', title: 'Dialog „Applikationsprogramm ändern“', css: 'src/shared/design/components/app-change-dialog.css', api: 'app-change-dialog.js: createAppChangeDialog(doc, { deviceLabel, fromName, toName, onCancel }) → { step(n), progress({ pct, title, sub }), showResult(result, { note }) → Promise (migrate | reset | null), stale(note), error(text), destroy() }',
    intro: 'Applikationsprogramm ändern in drei Schritten (APP-40; Gerüst, Größe L): Vorabprüfung → Ergebnis → Übernehmen, Schrittleiste mit Ladekreisel, Fortschrittsbalken mit Prozent und Unterzeile. Ergebnis: zwei Wahlkarten (Datenübernahme / Standardeinstellung) mit Plakette „empfohlen“, darunter bei Datenübernahme die Reiter „Wegfallende Kommunikationsobjekte“ (beim Öffnen aktiv) und „Nicht übernommene Einstellungen“ (Pfad als reiner Text); in der Karte stehen die Zeilen zu Kommunikationsobjekten vor denen zu Einstellungen, bei Einstellungen ab einer mit grauem Hinweis „Bei einem Versionswechsel ist das durchaus üblich.“ Fußleiste nur „Fortfahren“ und „Abbrechen“; Abbrechen nur in Schritt 1 und 2.',
    build(body) {
      const shot = (fill, opts = {}) => {
        const d = createAppChangeDialog(document, { deviceLabel: '1.0.49 RC04 SZ OpenKNX: RaumController', fromName: 'RaumController V5.6', toName: 'RaumController V5.7', ...opts });
        fill(d);
        const copy = document.querySelector('dialog.app-change-dialog').cloneNode(true);
        const live = document.querySelectorAll('dialog.app-change-dialog input');
        copy.querySelectorAll('input').forEach((inp, i) => { if (live[i]?.checked) inp.setAttribute('checked', ''); if (live[i]?.disabled) inp.setAttribute('disabled', ''); });
        d.destroy();
        copy.setAttribute('open', '');
        return copy;
      };
      const path = (...names) => names.map((text, i) => ({ id: String(i), text }));
      const liveDialog = (fill, opts = {}) => {
        const d = createAppChangeDialog(document, { deviceLabel: '1.0.49 RC04 SZ OpenKNX: RaumController', fromName: 'RaumController V5.6', toName: 'RaumController V5.7', ...opts });
        fill(d);
        const dlg = document.querySelector('dialog.app-change-dialog');
        dlg.remove();
        dlg.setAttribute('open', '');
        return dlg;
      };
      const dropped = [
        { text: 'Verfügbare Kanäle', display: '10', reason: 'gibt es in der neuen Version nicht', path: path('Logiken', 'Allgemein') },
        { text: 'Verfügbare Kanäle', display: '99', reason: 'gibt es in der neuen Version nicht', path: path('Präsenzmelder', 'Allgemein') },
        { text: 'Transfer-String', display: 'OpenKNX,cv1,0xAC0D:0x8/LOG:0x40/17', reason: 'Berechnung beim Übernehmen fehlgeschlagen', path: path('Konfigurationstransfer', 'Import') },
      ];
      const migrate = { dropped, warnings: [], coms: [], comSettings: [], mapped: [] };
      const result = (compat, mig) => ({ compat, ways: changeWays(compat), variants: { migrate: mig, reset: { links: 14 } } });
      const run = (n, p) => (d) => { d.step(n); d.progress(p); };
      body.append(el('div', 'sg-col', {},
        sample('Schritt 1: Vorabprüfung (Abbrechen)', frame('sg-scrim', '', shot(run(1, { pct: 45, title: 'Update-Pfad wird ermittelt …', sub: 'Werte übertragen, Durchgang 2 von 3' })))),
        sample('Ergebnis, Upgrade: Datenübernahme empfohlen und gewählt, Reiter mit Listen', frame('sg-scrim', '', liveDialog((d) => { void d.showResult(result('upgrade', migrate)); }))),
        sample('Ergebnis, Downgrade: Standardeinstellung empfohlen, Datenübernahme „nicht vorgesehen“ mit Warnzeile', frame('sg-scrim', '', liveDialog((d) => { void d.showResult(result('revert', migrate)); }, { fromName: 'RaumController V5.7', toName: 'RaumController V5.6' }))),
        sample('Ergebnis ohne Migrationsweg: Datenübernahme ausgegraut, nur Standardeinstellung', frame('sg-scrim', '', liveDialog((d) => { void d.showResult(result('incompatible', null)); }))),
        sample('Schritt 3: Übernehmen (nicht schließbar, Abbrechen gesperrt)', frame('sg-scrim', '', shot(run(3, { pct: 60, title: 'Einstellungen werden übernommen …', sub: 'Berechnungen ausführen …' }))))));
    } },

  { name: 'update-dialog', bereich: 'dialoge', doku: 'dialoge/update-dialog.md', title: 'Dialog „Update verfügbar“', css: 'src/shared/design/components/update-dialog.css', api: 'update-dialog.js: openUpdateDialog(status, { host, onClose, pollMs, delay, cancelDelay, open }) → { dialog, close(), destroy() } · dockerCommands(channel) · status = createUpdateStatus(client) aus update-status.js',
    intro: 'Dialog der Kachel „OpenKNX Suite“ und der Startseite (UPD-6; Gerüst, Größe S, Art Hinweis): Installiert, Neu, Kanal, Link „Was ist neu?“ und der Ablauf je Auslieferung. Hier der echte Dialog mit festen Beispieldaten ohne Netzabfrage (der Zustand des Prüfdienstes ist fest, nichts wird heruntergeladen; die Kopien sind ohne Wirkung): Installer und AppImage (Herunterladen und installieren, Fortschritt, Neustart, Fehler), portable exe und macOS (Release-Seite), Docker (zwei Befehle zum Kopieren).',
    build(body) {
      const shot = (over) => {
        const d = openUpdateDialog(updateDemoFixed(updateDemoState(over)), { host: document.body, delay: () => 0, cancelDelay() {}, open() {} });
        const copy = d.dialog.cloneNode(true);
        d.destroy();
        copy.setAttribute('open', '');
        return frame('sg-scrim', '', copy);
      };
      const install = (state, extra = {}) => ({ possible: true, state, percent: 0, error: '', installing: false, ...extra });
      body.append(el('div', 'sg-col', {},
        sample('Installer oder AppImage, bereit: „Herunterladen und installieren“ (primär) und „Später“', shot({})),
        sample('Herunterladen: Fortschritt (6 px, Balken --color-openknx-green), Status „Wird heruntergeladen … 42 %“ links in der Fußleiste, nur „Abbrechen“', shot({ install: install('downloading', { percent: 42 }) })),
        sample('Heruntergeladen: „Jetzt neu starten“ (primär) und „Später“', shot({ install: install('ready', { percent: 100 }) })),
        sample('Herunterladen fehlgeschlagen: Fehlerzeile (--color-warning-border) mit Grund, „Erneut versuchen“ und „Später“', shot({ install: install('error', { error: 'checksum' }) })),
        sample('Portable exe, macOS: Hinweis (gedämpft), „Herunterladen“ öffnet die Release-Seite', shot({ distribution: 'portable', install: { possible: false } })),
        sample('Docker, Vorabversion, mehrere Versionen: „3 Versionen seit deiner Version“, Link zur Release-Liste, zwei Befehle mit Kopierknopf, nur „Schließen“',
          shot({ distribution: 'docker', channel: 'test', current: 'test/2026.12.01-1200', latest: { version: 'test/2026.12.14-0930', tag: 'test/2026.12.14-0930', url: 'https://github.com/OpenKNX/suite/releases/tag/test/2026.12.14-0930' }, newer: 3, install: null }))));
    } },

  { name: 'licenses-dialog', bereich: 'dialoge', doku: 'dialoge/licenses-dialog.md', title: 'Dialog „Lizenzen“', css: 'src/shared/design/components/licenses-dialog.css', api: 'licenses-dialog.js: openLicensesDialog({ host, load, onClose, opener }) → { dialog, close(), destroy() } · licensesHtml(src) · loadLicenses() (lädt LICENSES.md) · LICENSES_URL',
    intro: 'Dialog des Eintrags „Lizenzen“ der Karte „OpenKNX Suite“ (ARB-60.5; Gerüst, Größe L, Art Hinweis, Symbol scale-balance): zeigt die mitgelieferte Datei LICENSES.md (Englisch, nicht übersetzt) als Text mit Überschriften je Lizenz und den Lizenztexten in Codeblöcken, ohne die erste Überschrift; der Inhalt rollt, Codeblöcke brechen um. Hier der echte Dialog mit einem kurzen Beispieltext statt der Datei (kein Netz): geladen, Laden und Fehler.',
    async build(body) {
      const sampleText = [
        '# Licenses', '',
        '## OpenKNX Suite', '', 'The OpenKNX Suite is licensed under the European Union Public Licence v. 1.2 (EUPL-1.2). The full text:', '',
        '```text', 'EUROPEAN UNION PUBLIC LICENCE v. 1.2', '```', '',
        '## Third-party software', '', 'The programs contain the following third-party software.', '',
        '### MIT', '', 'accepts, base64-js', '',
        '```text', 'Copyright (c) 2014 Jonathan Ong <me@jongleberry.com>', '', 'Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction.', '```',
      ].join('\n');
      const shot = async (load) => {
        const d = openLicensesDialog({ host: document.body, load, opener: null });
        await new Promise((r) => { setTimeout(r, 0); });
        const copy = d.dialog.cloneNode(true);
        d.destroy();
        copy.setAttribute('open', '');
        copy.style.height = '360px';
        return frame('sg-scrim', '', copy);
      };
      body.append(el('div', 'sg-col', {},
        sample('Geladen: Überschrift „Licenses“ entfällt, Tabelle, Lizenztext im Codeblock (bricht um), nur „Schließen“', await shot(async () => sampleText)),
        sample('Wird geladen: „Lizenzen werden geladen …“ (gedämpft)', await shot(() => new Promise(() => {}))),
        sample('Fehler: Warnsymbol und Text (--color-warning-border), „Erneut versuchen“ (primär) und „Schließen“', await shot(async () => { throw new Error('offline'); }))));
    } },

  { name: 'share-dialog', bereich: 'dialoge', doku: 'dialoge/projekt-teilen.md', title: 'Dialog „Projekt teilen“', css: 'src/shared/design/components/share-dialog.css', api: 'share-dialog.js: createShareDialog(host, { project, selected, name, onClose }) → { result, element, update, destroy } · askShare(opts) → Promise ({ devices, name } | null)',
    intro: 'Support-Export (Editor, 2026-10-22; Gerüst, Größe L): Geräte nach Linie wählen, Suche, „Alle“/„Keine“, Zusammenfassung als Status links in der Fußleiste, rechts „Teilen“ (primär) und „Abbrechen“. Linien-Kästchen unbestimmt bei gemischter Wahl, Geräte ohne Produktdaten grau und gesperrt, „Teilen“ gesperrt ohne Wahl. Eigener Entwurf – Maße und Farben wie der Listendialog.',
    build(body) {
      const shot = (props, query) => {
        const d = createShareDialog(document.body, props);
        if (query) { const s = d.element.querySelector('.share-search input'); s.value = query; s.dispatchEvent(new Event('input')); }
        const copy = d.element.cloneNode(true);
        const live = d.element.querySelectorAll('input');
        copy.querySelectorAll('input').forEach((inp, i) => {
          inp.value = live[i].value;
          if (live[i].checked) inp.setAttribute('checked', '');
          inp.checked = live[i].checked;
          inp.indeterminate = live[i].indeterminate;
          if (live[i].disabled) inp.setAttribute('disabled', '');
        });
        d.destroy();
        copy.setAttribute('open', '');
        return copy;
      };
      const topology = { areas: [
        { address: 0, name: 'Backbone', lines: [] },
        { address: 1, name: 'Haus', lines: [{ address: 1, name: 'Erdgeschoss' }, { address: 2, name: 'Obergeschoss' }] },
      ] };
      const product = (text) => ({ text, orderNumber: '' });
      const devices = [
        { id: 'd1', name: 'Taster 4fach', address: '1.1.1', pid: 'P-1', product: product('Taster 4fach') },
        { id: 'd2', name: 'Schaltaktor 8fach', address: '1.1.2', pid: 'P-2', product: product('Schaltaktor 8fach') },
        { id: 'd3', name: 'Präsenzmelder', address: '1.2.1', pid: 'P-3', product: product('Präsenzmelder') },
        { id: 'd4', name: 'Netzteil', address: '1.1.3', product: product('') },
      ];
      const project = { devices, topology, groupAddresses: { mains: [] } };
      body.append(el('div', 'sg-col', {},
        sample('Vorwahl eines Geräts: Linie 1.1 gemischt (unbestimmt, 1/2), Netzteil ohne Produktdaten grau und gesperrt', frame('sg-scrim', '', shot({ project, selected: ['d1'], name: 'Support-Export' }))),
        sample('keine Wahl: „Teilen“ gesperrt, Zusammenfassung „Keine Geräte gewählt“', frame('sg-scrim', '', shot({ project, selected: [], name: 'Support-Export' }))),
        sample('leere Suche: Hinweis statt Liste', frame('sg-scrim', '', shot({ project, selected: ['d1', 'd2'], name: 'Support-Export' }, 'zzz')))));
    } },
  { name: 'project-delete', bereich: 'dialoge', doku: 'dialoge/projekt-loeschen.md', title: 'Dialog „Projekt löschen“', css: 'src/shared/design/components/dialog.css', api: 'project-delete-dialog.js: askDeleteProject({ name, onSave, host }) → Promise<boolean> (true = unwiederbringlich löschen) · Regeln unter .project-delete in dialog.css',
    intro: 'Projekt löschen (Editor, EINST-23; Gerüst Art danger, Größe M): statt Ja/Nein ein Kontrollkästchen, das „Unwiederbringlich löschen“ erst freischaltet, und „Letzten Stand speichern“ links in der Fußleiste. „Abbrechen“ ist vorgewählt.',
    build(body) {
      const shot = (props, mark) => {
        askDeleteProject({ host: document.body, ...props });
        const d = document.body.querySelector('dialog.project-delete:last-of-type') ?? [...document.body.querySelectorAll('dialog.project-delete')].pop();
        const copy = d.cloneNode(true);
        const live = d.querySelectorAll('input');
        copy.querySelectorAll('input').forEach((inp, i) => {
          if (live[i].checked) inp.setAttribute('checked', '');
          inp.checked = live[i].checked;
        });
        d.querySelector('.is-cancel').click();
        copy.setAttribute('open', '');
        mark?.(copy);
        return copy;
      };
      const name = 'Musterhaus';
      const onSave = async () => {};
      body.append(el('div', 'sg-col', {},
        sample('Beim Öffnen: Kästchen leer, „Unwiederbringlich löschen“ gesperrt (grauer Rahmen und Schrift), „Abbrechen“ vorgewählt', frame('sg-scrim', '', shot({ name, onSave }))),
        sample('Kästchen gesetzt: Löschknopf frei (Rahmen und Schrift --color-error-border)', frame('sg-scrim', '', shot({ name, onSave }, (c) => { const i = c.querySelector('.project-check'); i.checked = true; i.setAttribute('checked', ''); c.querySelector('.is-danger').disabled = false; }))),
        sample('Löschknopf unter der Maus (Fläche --color-dialog-danger-bg)', frame('sg-scrim', '', shot({ name, onSave }, (c) => { const i = c.querySelector('.project-check'); i.checked = true; i.setAttribute('checked', ''); const b = c.querySelector('.is-danger'); b.disabled = false; force(b, 'hover'); }))),
        sample('ohne Export (z. B. beschädigtes Projekt): kein „Letzten Stand speichern“', frame('sg-scrim', '', shot({ name })))));
    } },
  { name: 'link-map', bereich: 'dialoge', doku: 'dialoge/zuordnen.md', title: 'Zuordnungsdialog (Kommunikationsobjekte zuordnen)', css: 'src/shared/design/components/link-map.css', api: 'link-map-dialog.js: openLinkMapDialog(host, { sources, targets, sourceTitle, targetTitle, oneToOne, offsetStart, canMove, dpts, onApply }) → Promise<null | { pairs: [{ source, target }], move }> · Item { key, kind: com | ga, number, address, texts, dpt, bits, linked, linkedKeys, empty }',
    intro: 'Zwei Listen nebeneinander (Quelle links, Ziel rechts; „Seiten tauschen“ in der Mitte vertauscht sie), dazwischen Linien; zugeordnet wird per Ziehen in beide Richtungen. Die Überschriften zeigen Gerät bzw. Gruppe mit Symbol, Adresse und Name. Optik vom Nutzer bestätigt (Ankerpunkt, Tabellen, Linien; 2026-12-08, Issue #113), offen ist nur die Gesamtabnahme des Dialogs. Hier der echte Dialog mit erfundenen Beispieldaten (Kommunikationsobjekte → Gruppenadressen): Quadrate auf der Randlinie zur Mitte (hohl = frei, gefüllt grün = gleicher Datentyp, gefüllt gelb = gleiche Größe, anderer oder unbekannter Datentyp), „Reserve“ ohne Punkt (Kommunikationsobjekt ohne Gruppenadresse, grau, nicht ziehbar). Beide Listen sind länger als der Dialog hoch ist und rollen getrennt (stehende Spaltenköpfe, die Rollleiste der jeweils linken Liste links); liegt ein Ende einer Linie außerhalb des sichtbaren Bereichs, läuft sie in voller Farbe bis zum Ankerpunkt der verdeckten Zeile und wird am Rand der Liste abgeschnitten. Beim Ziehen folgt eine Linie aus dem Ankerquadrat mit einem Endquadrat dem Zeiger; überfährt man eine Linie oder Zeile, werden die Linien samt Enden in Akzentfarbe hervorgehoben. Rechtsklick auf einen Spaltenkopf öffnet das Spaltenmenü (Spalten ein-/ausblenden, Standardeinstellung), Rechtsklick auf eine Zeile oder Linie das Menü mit „Vorschlag bestätigen“ (nur bei einem unsicheren Vorschlag aktiv) und „Zuordnung lösen“. Lange Namen kürzen in der Mitte, das Ende bleibt sichtbar (Zeile „Atelier Licht …“). Beim Ziehen zeigen die Zeilen der Gegenseite grün, gelb oder grau (nicht zuordenbar); „Automatisch zuordnen“ setzt die Vorschläge des Kerns.',
    build(body) {
      const BITS = { 1: 1, 3: 4, 5: 8, 7: 16, 17: 8 };
      const id = (d) => (d ? `DPST-${d.split('.')[0]}-${Number(d.split('.')[1])}` : '');
      const com = (nr, fn, dpt, linked = [], empty = false, name = 'Kanal A') => ({ key: `k${nr}`, kind: 'com', number: nr, texts: [name, fn], dpt: id(dpt), bits: BITS[dpt.split('.')[0]] ?? null, linked, empty });
      const ga = (address, fn, dpt, linked = []) => ({ key: `g${address}`, kind: 'ga', address, texts: [fn], dpt: id(dpt), bits: null, linked });
      const sources = [com(0, 'Schalten', '1.001', ['1/0/1']), com(1, 'Status', '1.001'), com(2, 'Sperren', '1.003'), com(3, 'Treppenlicht', '1.010'),
        com(4, 'Reserve', '1.001', [], true), com(5, 'Szene', '17.001'), com(6, 'Laufzeit', '7.005')];
      const funktionen = [['Schalten', '1.001'], ['Status', '1.001'], ['Sperren', '1.003'], ['Dimmen', '3.007'], ['Helligkeit', '5.001']];
      for (let k = 0; k < 4; k++) funktionen.forEach(([fn, dpt], i) => sources.push(com(7 + k * 5 + i, fn, dpt, [], false, `Kanal ${String.fromCharCode(66 + k)}`)));
      const targets = [ga('1/1/10', 'Küche Licht schalten', '1.001', ['KO 4']), ga('1/1/11', 'Küche Licht Status', '1.001'), ga('1/1/12', 'Küche Licht dimmen', '3.007'),
        ga('1/1/13', 'Atelier Licht (Empore Links) Helligkeit Status', '5.001'), ga('1/0/1', 'Zentral Licht aus', '1.001', ['KO 0', 'KO 0']), ga('1/5/0', 'Küche Szene', '17.001'),
        ga('1/7/2', 'Küche Sperre', '1.002'), ga('1/6/3', 'Küche Treppenlicht Dauer', '')];
      const raeume = ['Flur', 'Bad', 'Büro', 'Keller', 'Garten'];
      raeume.forEach((raum, r) => funktionen.forEach(([fn, dpt], i) => targets.push(ga(`2/${r}/${i}`, `${raum} Licht ${fn.toLowerCase()}`, dpt))));
      const open = el('button', 'msg-btn is-primary', { type: 'button', text: 'Dialog öffnen' });
      open.addEventListener('click', () => {
        open.disabled = true;
        openLinkMapDialog(document.body, { sources, targets, sourceTitle: { kind: 'device', address: '1.1.5', name: 'Beispielaktor' }, targetTitle: { kind: 'group', level: 'main', address: '2', name: 'Beispielhaus' }, canMove: true })
          .finally(() => { open.disabled = false; });
      });
      body.append(el('div', 'sg-col', {}, sample('Knopf öffnet den echten Dialog (modal; Übernehmen und Abbrechen schließen ihn, es wird nichts gespeichert)', open)));
    } },

];

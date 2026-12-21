import { el } from '../../shared/ui/dom.js';
import { createImportDialog } from '../../shared/ui/import-dialog.js';
import { waitFrame } from '../../shared/ui/catalog-add-progress.js';
import { createReconstructDialog } from '../../shared/ui/reconstruct-dialog.js';
import { lineScanRows } from '../../shared/core/line-scan.js';
import { createSnapshotDialog } from '../../shared/ui/snapshot-dialog.js';
import { createOnlineCatalogDialog } from '../../shared/ui/online-catalog-dialog.js';
import { createAddDialog } from '../../shared/ui/add-dialog.js';
import { askTopologyAdd } from '../../shared/ui/topology-add-dialog.js';
import { createCatalogAddDialog } from '../../shared/ui/catalog-add-dialog.js';
import { createProgressItem, setProgressStep } from '../../shared/ui/row-progress.js';
import { sample, frame } from './helfer.js';

export const SECTIONS_DIALOGE_IMPORT = [
  { name: 'import-dialog', bereich: 'dialoge', doku: 'dialoge/import.md', title: 'Import-Dialog', css: 'src/shared/design/components/import-dialog.css', api: 'import-dialog.js: createImportDialog(host, { title, files | file + steps | steps: [] + log + total | steps: [] + body, cancelNote, onCancel, onClose }) → { result, add(row), set(i | id, item), finish(summary), setBusy, cancelled, closed, update({ cancellable, count, fraction }), destroy } · catalog-view.js: importFiles · project-transfer.js: Projekt-Import · catalog-add-progress.js: createCatalogAddProgress(host, { title, text, openDelay, minShown }) → { setText, finish, destroy } · waitFrame(title, text) → { frame, textEl } (nur der Aufbau) – Wartedialog mit Ladesymbol und Textzeile (Übernehmen in den Projektkatalog, Geräte hinzufügen, Virtual: knxprod einlesen) · reconstruct-dialog.js: createReconstructDialog(host, { subtitle, entries: [{ id, name, item, report }], onCancel, onClose }) → { result, update, finish, cancellable, destroy } – Dialog „Rekonstruktion“ (Linien-Scan, Seite Gerät, Geräteinfo, .okxmem-Import)',
    intro: 'Import in den Katalog (Gerüst, Größe L, Titel mit Symbol im Kopf, Knöpfe in der Fußleiste): je Datei Name, Größe und Zustand, darüber „n von m“ mit Balken; identische Dateien übersprungen, andere Datei derselben Version gelb mit „Trotzdem importieren“. Projekt-Import (.knxproj, genau eine Datei): Schritte statt Dateien, Datei unter dem Titel, „n %“ mit Balken aus den Schritten. Rekonstruktion aus einer Speicherabbild-Datei (.okxmem): mitlaufender Ablauf – Schritte und Zeilen je Runde/Hinweis entstehen unten im Lauf, die Liste rollt mit; Hinweise gelb, Fehler rot, Bericht am Ende. Dialog „Rekonstruktion“ (ein Dialog für alle Startpunkte – Seite „Rekonstruktion“, Seite „Gerät“, Geräteinfo, .okxmem): je Gerät ein Block mit eigenem Fortschrittsbalken und den Schritten darunter, „n von m Geräten“ oben, Ergebnis je Gerät (Zusammenfassung, gelbe Hinweise, roter Fehler, „Im Projekt öffnen“ am Ende).',
    build(body) {
      const shot = (files, fill, opts = {}) => {
        const d = createImportDialog(document.body, { files, ...opts });
        fill(d);
        const copy = d.element.cloneNode(true);
        d.finish();
        d.destroy();
        copy.setAttribute('open', '');
        return copy;
      };
      const files = [
        { name: 'Dimmermodul.knxprod', size: 7317 }, { name: 'RaumController.knxprod', size: 4.6 * 1048576 },
        { name: 'Logikmodul.knxprod', size: 26865 }, { name: 'Notizen.txt', size: 120 },
      ];
      const running = shot(files, (d) => {
        d.set(0, { state: 'ok', text: 'Importiert: Dimmermodul 4fach (1 Applikation)' });
        d.set(1, { state: 'running', progress: 0.45 });
        d.set(3, { state: 'skipped', text: 'Übersprungen – keine .knxprod-Datei' });
      });
      const done = shot(files.slice(0, 3).concat({ name: 'kaputt.knxprod', size: 3000 }), (d) => {
        d.set(0, { state: 'same', text: 'Übersprungen – bereits identisch vorhanden (17.10.26, 19:00)' });
        d.set(1, { state: 'conflict', text: 'Andere Datei derselben Version vorhanden („RaumController-alt.knxprod“, 17.10.26, 19:00)',
          action: { label: 'Trotzdem importieren', onClick() {} } });
        d.set(2, { state: 'ok', text: 'Überschrieben: Logikmodul (2 Applikationen)' });
        d.set(3, { state: 'error', text: 'Fehler: Datei konnte nicht gelesen werden: invalid zip data' });
        d.finish('Import abgeschlossen. 1 überschrieben · 1 übersprungen (bereits identisch vorhanden) · 1 nicht importiert (andere Datei derselben Version vorhanden) · 1 mit Fehler');
      });
      const checking = shot(files.slice(0, 3), (d) => {
        d.set(0, { state: 'ok', text: 'Importiert: Dimmermodul 4fach (1 Applikation)' });
        d.set(1, { state: 'running', progress: 0.25, text: 'Wird geprüft … (Stufe 2 von 4)' });
        d.set(2, { state: 'cancelled', text: 'Abgebrochen – nicht importiert' });
      });
      const steps = [['upload', 'Datei übertragen'], ['decrypt', 'Entschlüsseln und prüfen'], ['read', 'Projekt lesen'], ['products', 'Produktdaten übernehmen'],
        ['structure', 'Topologie, Gebäude, Gruppenadressen'], ['devices', 'Geräte und Parameterwerte'], ['save', 'Speichern']].map(([id, label]) => ({ id, label }));
      const stepped = shot([], (d) => {
        d.set('upload', { state: 'ok', text: '18,4 MiB übertragen' });
        d.set('decrypt', { state: 'ok', text: 'Mit Passwort entschlüsselt' });
        d.set('read', { state: 'ok' });
        d.set('products', { state: 'ok', text: 'Applikationen: 76' });
        d.set('structure', { state: 'ok', text: 'Linien: 18 · Orte: 33 · Gruppenadressen: 1.205' });
        d.set('devices', { state: 'running', progress: 0.42, text: '57 von 137 Geräten' });
      }, { title: 'Projekt importieren', file: { name: 'Wohnhaus.knxproj', size: 18.4 * 1048576 }, steps });
      const logged = shot([], (d) => {
        d.add({ id: 'read', label: 'Datei lesen', state: 'ok', text: '2 Segmente · 21.115 Byte' });
        d.add({ id: 'check', label: 'Applikation prüfen', state: 'ok', text: 'Gleiche Applikation, Version 1.0' });
        d.add({ id: 'compute', label: 'Werte zurückrechnen', state: 'running' });
        d.add({ label: 'Runde 1', detail: true, state: 'ok', text: '412 Werte gelesen' });
        d.add({ label: 'Schalter ableiten', detail: true, state: 'ok', text: '3 Schalter ohne Speicherort aus dem Speicher gesetzt' });
        d.add({ label: 'Runde 2', detail: true, state: 'ok', text: '418 Werte gelesen · keine Änderung (Fixpunkt)' });
        d.add({ label: 'Hinweis', detail: true, state: 'warning', text: '2 aktive Parameter nicht übernommen – ihr Speicherbereich fehlt in der Datei oder ist zu kurz' });
        d.set('compute', { state: 'warning', text: '418 Parameter · 2 Runden, 2 nicht übernommen' });
        d.add({ id: 'apply', label: 'Übernehmen', state: 'ok', text: '418 Parameter übernommen' });
      }, { title: 'Rekonstruktion', file: { name: 'Zisterne 1.0.okxmem', size: 43000 }, steps: [], log: true, total: 4 });
      const failed = shot([], (d) => {
        d.add({ id: 'read', label: 'Datei lesen', state: 'ok', text: '2 Segmente · 21.115 Byte' });
        d.add({ id: 'check', label: 'Applikation prüfen', state: 'error', text: 'Das Speicherabbild gehört zu einer anderen Version dieser Applikation.' });
        d.add({ label: 'Speicherabbild', detail: true, state: 'same', text: 'Version 1.1 · M-00FA_A-F004-11-3E31' });
        d.add({ label: 'Gerät', detail: true, state: 'same', text: 'Version 1.0 · M-00FA_A-F004-10-3E30' });
        const report = el('div', 'import-report', {}, el('section', 'import-report-section is-warnings', {}, el('h3', '', { text: 'Fehler' }),
          el('ul', 'import-report-list', {}, el('li', '', { text: 'Das Speicherabbild gehört zu einer anderen Version dieser Applikation.' }))), el('p', '', { text: 'Das Gerät wurde nicht verändert.' }));
        d.finish(report);
      }, { title: 'Rekonstruktion', file: { name: 'Zisterne 1.1.okxmem', size: 43000 }, steps: [], log: true, total: 4 });
      const stepsOf = (...ids) => ids.map((id) => ({ id, label: ({ connect: 'Verbinden', detect: 'Applikation prüfen', device: 'Gerät anlegen', memory: 'Speicher lesen', params: 'Parameter', groups: 'Gruppenadressen und Verknüpfungen' })[id] }));
      const ALL = ['connect', 'detect', 'device', 'memory', 'params', 'groups'];
      const mk = (texts, running) => {
        const item = createProgressItem(stepsOf(...ALL));
        for (const [id, text] of Object.entries(texts)) setProgressStep(item, id, { state: 'ok', text });
        if (running) setProgressStep(item, running.id, { state: 'running', progress: running.progress, text: running.text });
        return item;
      };
      const reconShot = (entries, props, after) => {
        const d = createReconstructDialog(document.body, { subtitle: '3 Geräte', entries, ...props });
        after?.(d);
        const copy = d.element.cloneNode(true);
        d.finish();
        d.destroy();
        copy.setAttribute('open', '');
        return copy;
      };
      const done1 = mk({ connect: 'Gerät antwortet', detect: 'Logikmodul v1.2', device: 'Gerät angelegt', memory: '21.115 Byte gelesen', params: '418 Parameter', groups: '12 Gruppenadressen, 20 Verknüpfungen' });
      const run2 = mk({ connect: 'Gerät antwortet', detect: 'Sensormodul v0.9', device: 'Gerät angelegt' }, { id: 'memory', progress: 0.42, text: '8.870 von 21.115 Byte' });
      const wait3 = createProgressItem(stepsOf(...ALL));
      const rec = (id, name, item, report) => ({ id, name, item, report: () => report ?? {} });
      const running3 = reconShot([
        rec('a', '1.1.5 Logikmodul', done1, { summary: '418 Parameter, 12 Gruppenadressen, 20 Verknüpfungen übernommen', hints: ['Wert im Gerät ungültig: Zyklischer Analysereset = 132'] }),
        rec('b', '1.1.6 Sensormodul', run2), rec('c', '1.1.7 Taster 4fach', wait3)], {});
      const bad3 = mk({ connect: 'Gerät antwortet', detect: 'Taster v2.0' });
      setProgressStep(bad3, 'device', { state: 'error', text: 'Adresse 1.1.7 ist schon vergeben.' });
      const ended = reconShot([
        rec('a', '1.1.5 Logikmodul', mk({ connect: 'Gerät antwortet', detect: 'Logikmodul v1.2', device: 'Gerät angelegt', memory: '21.115 Byte gelesen', params: '418 Parameter', groups: '12 Gruppenadressen, 20 Verknüpfungen' }),
          { summary: '418 Parameter, 12 Gruppenadressen, 20 Verknüpfungen übernommen', open: { label: 'Im Projekt öffnen', href: '#' } }),
        rec('c', '1.1.7 Taster 4fach', bad3, { error: 'Adresse 1.1.7 ist schon vergeben.' })], { subtitle: '2 Geräte' }, (d) => d.finish());
      body.append(el('div', 'sg-col', {},
        sample('läuft: 2 von 4 erledigt (importiert, übersprungen), zweite Datei wird hochgeladen (45 %), „Abbrechen“', frame('sg-scrim', '', running)),
        sample('abgeschlossen: übersprungen, Konflikt mit „Trotzdem importieren“, überschrieben, Fehler; „Schließen“', frame('sg-scrim', '', done)),
        sample('Katalog-Import mit Prüfung im Server: erste Datei importiert, zweite „Wird geprüft … (Stufe 2 von 4)“ mit anteiligem Balken, dritte „Abgebrochen – nicht importiert“', frame('sg-scrim', '', checking)),
        sample('Projekt-Import in Schritten: fünf erledigt mit Kurzinfo, „Geräte und Parameterwerte“ läuft (57 von 137), „Speichern“ ausstehend', frame('sg-scrim', '', stepped)),
        sample('Rekonstruktion aus .okxmem (mitlaufend): Schritte und Runden eingerückt, Teilimport als gelber Hinweis mit Zahl, „Übernehmen“ erledigt', frame('sg-scrim', '', logged)),
        sample('Rekonstruktion mit Fehler: „Applikation prüfen“ rot, beide Applikationen, Bericht „Das Gerät wurde nicht verändert.“, „Schließen“', frame('sg-scrim', '', failed)),
        sample('Dialog „Rekonstruktion“, drei Geräte im Lauf: erstes fertig mit gelbem Hinweis (zugeklappt), zweites liest den Speicher (Schritte offen, Balken, „8.870 von 21.115 Byte“), drittes wartet; „1 von 3 Geräten“, „Abbrechen“', frame('sg-scrim', '', running3)),
        sample('Dialog „Rekonstruktion“ am Ende: fertiges Gerät mit Zusammenfassung und „Im Projekt öffnen“, Gerät mit rotem Fehler (Schritt „Gerät anlegen“ rot, aufgeklappt), Zusammenfassung, „Schließen“', frame('sg-scrim', '', ended))));
      const app = (n) => ({ manufacturer: 0xFA, number: n, version: 0x12 });
      const appId = (n) => `M-00FA_A-${n.toString(16).toUpperCase().padStart(4, '0')}-12-0000`;
      const item = (id, n, text, order) => ({ id, appId: appId(n), name: text, product: { text, orderNumber: order } });
      const catalog = { project: [{ id: 'M-00FA_H-1_P-1', apps: [{ id: appId(0xA0F0), name: 'Logikmodul', reconstructable: 'yes' }, { id: appId(0xA0F1), name: 'Sensormodul', reconstructable: 'no' }],
        items: [item('M-00FA_H-1_P-1_CI-1', 0xA0F0, 'Logikmodul', 'OAM-LOGIC'), item('M-00FA_H-1_P-1_CI-2', 0xA0F1, 'Sensormodul 2fach', 'OAM-SENS2'), item('M-00FA_H-1_P-1_CI-3', 0xA0F1, 'Sensormodul 4fach', 'OAM-SENS4')] }], global: [] };
      const found = (ia, address, application, extra = {}) => ({ ia, address, state: 'read', application, mask: 0x07B0, manufacturer: 0xFA, serial: '00FA00000001', ...extra });
      const prepRows = (list) => (index) => lineScanRows(list, new Map(), { compare: true, index });
      const okRows = prepRows([found(0x1105, '1.1.5', app(0xA0F0)), found(0x1106, '1.1.6', app(0xA0F1))]);
      const blockedRows = prepRows([found(0x1105, '1.1.5', app(0xA0F0)), found(0x1107, '1.1.7', app(0xA0F0), { conflict: { kinds: ['identity'], masks: [], serials: [] } }), found(0x1108, '1.1.8', { empty: true })]);
      const onlineRows = prepRows([found(0x1109, '1.1.9', app(0xB001)), found(0x110A, '1.1.10', app(0xB002))]);
      const onlineItem = (id, name, order, appKey, versionNum) => ({ id, name, order, manufacturer: 'OpenKNX', app: appKey, versionNum });
      const onlineApi = { search: async (q, m, { app: base }) => ({ items: base === 'M-00FA_B001'
        ? [onlineItem('B1', 'Logikmodul', 'OK-LOG-1', 'M-00FA_B001_12', 0x12), onlineItem('B2', 'Logikmodul kompakt', 'OK-LOG-2', 'M-00FA_B001_12', 0x12)]
        : [onlineItem('B3', 'Sensormodul', 'OK-SEN-1', 'M-00FA_B002_10', 0x10)] }) };
      const prepShot = async (rowsFor, catalogs, subtitle, online = null, wait = 30) => {
        const d = createReconstructDialog(document.body, { subtitle, prepare: { api: {}, project: 'Beispiel', canAdd: true, catalogs, rowsFor, online, onStart: async () => {} } });
        await new Promise((r) => setTimeout(r, wait));
        const copy = d.element.cloneNode(true);
        d.destroy();
        copy.setAttribute('open', '');
        return copy;
      };
      const waitShot = ({ title, text }) => {
        const { frame } = waitFrame(title, text);
        frame.dialog.setAttribute('open', '');
        return frame.dialog;
      };
      const prep = el('div', 'sg-col');
      body.append(prep);
      return async () => {
        prep.append(
          sample('Vorbereitung vor dem Lauf, Zustand „Laden“: Hinweis „Die Kataloge werden geladen …“, „Rekonstruieren“ gesperrt (Tooltip mit demselben Grund), „Abbrechen“', frame('sg-scrim', '', await prepShot(okRows, () => new Promise(() => {}), '2 Geräte'))),
          sample('Vorbereitung bereit: Hinweis, „Was lesen?“ mit zwei Kästchen, je Gerät Name, Applikation, Katalog, Produkt (zweites Gerät als Auswahlliste), Rekonstruierbar, „Parameter übernehmen“ (bei „nein“ des Herstellers abgewählt); „Rekonstruieren“ (primär) und „Abbrechen“', frame('sg-scrim', '', await prepShot(okRows, async () => catalog, '2 Geräte'))),
          sample('Vorbereitung mit gesperrten Geräten: Adresskonflikt und fehlende Applikation grau mit gelbem Grund; das ausführbare Gerät bleibt wählbar, „Rekonstruieren“ frei', frame('sg-scrim', '', await prepShot(blockedRows, async () => catalog, '3 Geräte'))),
          sample('Vorbereitung mit Fehler: rote Meldung statt der Geräteliste, „Rekonstruieren“ gesperrt', frame('sg-scrim', '', await prepShot(() => { throw new Error('Die Gerätedaten konnten nicht gelesen werden.'); }, async () => catalog, '2 Geräte'))),
          sample('Vorbereitung mit Online-Katalog (nur Editor): erstes Gerät mit zwei Treffern (Name · Bestellnummer · Hersteller) und Knopf „Aus dem Online-Katalog laden“, zweites Gerät mit grauem Hinweis „Im Online-Katalog nur Version 1.0.“', frame('sg-scrim', '', await prepShot(onlineRows, async () => catalog, '2 Geräte', { api: onlineApi, lang: () => 'de-DE', importFiles: async () => {} }, 150))),
          sample('Vorbereitung mit Online-Katalog nicht erreichbar: je Gerät roter Hinweis „Online-Katalog nicht erreichbar: …“ (`.is-error`)', frame('sg-scrim', '', await prepShot(onlineRows, async () => catalog, '2 Geräte', { api: { search: async () => { throw new Error('Keine Verbindung zum Server.'); } }, lang: () => 'de-DE', importFiles: async () => {} }, 150))),
          sample('Wartedialog „In den Projektkatalog übernehmen“ (auch „Geräte hinzufügen“, „knxprod einlesen“): nur Titel, Ladesymbol und eine Textzeile („Produkt 2 von 3 wird übernommen …“); keine Liste, kein Balken, keine Prozentzahl, kein Knopf, kein ✕, Esc schließt nicht; schließt immer von selbst', frame('sg-scrim', '', waitShot({ title: 'In den Projektkatalog übernehmen', text: 'Produkt 2 von 3 wird übernommen …' }))));
      };
    } },

  { name: 'add-dialog', bereich: 'dialoge', doku: 'dialoge/hinzufuegen.md', title: 'Hinzufügen-Dialog', css: 'src/shared/design/components/add-dialog.css', api: 'add-dialog.js: createAddDialog(host, { title, under, rows: [{ name, usage?, medium? }], placeholder, usages?, medias?, numbers?, paste?, brief?, max, onClose }) → { result, element, update, destroy } · askAdd(props) → Promise ({ rows: [{ name, usage?, medium?, number? }], mode?, start? } | { count, mode, start, offset, numbers } | null) · topology-add-dialog.js: askTopologyAdd(…) (Hülle mit Spalte „Medientyp“)',
    intro: 'Hinzufügen-Dialog nach dem Vorbild „Linien hinzufügen“ (PFA-14, EINST-14) für alle Orte, auf dem Dialog-Gerüst (Größe M, 480 px): Titel einzeilig „<Art> hinzufügen“ mit gedämpftem „unter <Ziel>“, keine Unterzeile. Zeilen als Raster aus Name (flexibel, Platzhalter = Standardname), optional Nutzung (140, nur Räume) bzw. Medientyp (80) und „+“ + Minus (51) am Zeilenende; jede Zeile ist genau ein Element, keine Spalte „Anzahl“. Optional die Gruppe „Adresse erzeugen“ (Auffüllen · Anhängen · Starte mit [Adressfeld], fester Teil grau, Eingabe wählt „Starte mit“, Live-Prüfung: Feld bzw. Option rot, OK gesperrt). Variante `paste` („Inhalte einfügen“, GA-16): statt der Zeilen „Anzahl der Kopien“ (Zahlfeld mit Spinner, ab 1), die Kurzbeschreibung der Inhalte als gedämpfte Zeile, in „Adresse erzeugen“ zusätzlich „Versatz“ (Zahlfeld, auch negativ). Fußleiste „OK“/„Abbrechen“, ✕ im Kopf. Nur Editor (Projekte).',
    build(body) {
      const gaNumbers = { min: 0, max: 255, taken: new Set([1, 2, 3]), prefix: '1/2/', label: (n) => `1/2/${n}`, wide: true };
      const shot = (props, drive) => {
        const d = createAddDialog(document.body, props);
        drive?.(d.element);
        const copy = d.element.cloneNode(true);
        const live = d.element.querySelectorAll('input');
        copy.querySelectorAll('input').forEach((inp, i) => { inp.value = live[i].value; if (live[i].checked) inp.setAttribute('checked', ''); inp.checked = live[i].checked; });
        d.destroy();
        copy.setAttribute('open', '');
                return copy;
      };
      const tshot = (props, drive) => {
        askTopologyAdd(props);
        const d = [...document.querySelectorAll('dialog.topology-add')].at(-1);
        drive?.(d);
        const copy = d.cloneNode(true);
        const live = d.querySelectorAll('input');
        copy.querySelectorAll('input').forEach((inp, i) => { inp.value = live[i].value; if (live[i].checked) inp.setAttribute('checked', ''); inp.checked = live[i].checked; });
        d.querySelector('.is-cancel').click();
        copy.setAttribute('open', '');
        return copy;
      };
      const cshot = (props) => {
        const d = createCatalogAddDialog(document.body, props);
        const copy = d.element.cloneNode(true);
        const live = d.element.querySelectorAll('input');
        copy.querySelectorAll('input').forEach((inp, i) => { inp.value = live[i].value; });
        d.destroy();
        copy.setAttribute('open', '');
        return copy;
      };
      const cViews = [{ value: 'topology', label: 'Topologie' }, { value: 'buildings', label: 'Gebäude' }, { value: 'trades', label: 'Gewerke' }];
      const cTargets = { topology: [{ value: 'line:1.1', label: '1.1 Hauptlinie' }, { value: 'line:1.2', label: '1.2 Obergeschoss' }, { value: 'none', label: 'Keiner Linie zugewiesen' }],
        buildings: [{ value: 'space:r1', label: 'Haus › Erdgeschoss › Wohnzimmer' }, { value: 'noroom', label: 'Keinem Raum zugewiesen' }], trades: [] };
      const cProducts = [{ name: 'Binäreingang 4fach', order: 'BE-4' }, { name: 'Schaltaktor 8fach 16 A mit Strommessung und Handbetätigung', order: 'SA-8.16' }];
      body.append(el('div', 'sg-col', {},
        sample('Geräte hinzufügen aus dem Katalog (START-19, Größe L): Produktliste „Name (Bestellnummer)“ über der zweizeiligen Tabelle Anzahl 74 | Sicht 150 | Ziel (Rest), Klapplisten wie im Eigenschaften-Panel, Fußleiste „Hinzufügen“/„Abbrechen“', frame('sg-scrim', '', cshot({ products: cProducts, views: cViews, view: 'topology', value: 'line:1.1', count: 2, targetsOf: (v) => cTargets[v] }))),
        sample('Sicht ohne Ziel (Gewerke ohne Gewerk): Ziel gesperrt, Hinweis darunter, „Hinzufügen“ gesperrt', frame('sg-scrim', '', cshot({ products: [cProducts[0]], views: cViews, view: 'trades', value: null, count: 1, targetsOf: (v) => cTargets[v] }))),
        sample('Ohne „Adresse erzeugen“ (eine Zeile: Minus ausgeblendet): Funktion „Licht schalten“ unter „Wohnen“, Platzhalter = Standardname', frame('sg-scrim', '', shot({ title: 'Licht schalten hinzufügen', under: 'unter „Wohnen“', placeholder: 'Licht schalten', rows: [{ name: '' }] }))),
        sample('Gruppenadressen unter Mittelgruppe 1/2, zwei Zeilen (Minus sichtbar), „Auffüllen (erste freie)“ gewählt; fester Teil „1/2/“ grau im Adressfeld', frame('sg-scrim', '', shot({ title: 'Gruppenadressen hinzufügen', under: 'unter „1/2 Beleuchtung“', placeholder: 'Neue Gruppenadresse', rows: [{ name: 'Schalten' }, { name: 'Status' }], numbers: gaNumbers }))),
        sample('Gruppenadressen: Fehlerfall – „Starte mit 1“ ist vergeben: nur das Adressfeld rot (Tooltip), OK gesperrt', frame('sg-scrim', '', shot({ title: 'Gruppenadressen hinzufügen', under: 'unter „1/2 Beleuchtung“', placeholder: 'Neue Gruppenadresse', rows: [{ name: '' }], numbers: gaNumbers }, (d) => { const i = d.querySelector('.ui-address input'); i.value = '1'; i.dispatchEvent(new Event('input', { bubbles: true })); }))),
        sample('Variante „Inhalte einfügen“ (paste): „Anzahl der Kopien“ statt der Zeilen, Kurzbeschreibung gedämpft darüber, „Adresse erzeugen“ mit vierter Wahl „Versatz“', frame('sg-scrim', '', shot({ title: 'Inhalte einfügen', under: 'unter „1/2 Beleuchtung“', brief: '2 Gruppenadressen „Schalten“, „Status“', paste: true, max: 99, numbers: { ...gaNumbers, sources: [1, 2] } }))),
        sample('Räume hinzufügen mit Spalte „Nutzung“ (140): Name flexibel, Klappliste mit Rahmen und Chevron wie im Eigenschaften-Panel, Minus und „+“', frame('sg-scrim', '', shot({ title: 'Räume hinzufügen', under: 'unter „Erdgeschoss“', placeholder: 'Raum', rows: [{ name: 'Wohnzimmer', usage: 'livingroom' }, { name: 'Zimmer', usage: '' }],
          usages: [{ value: '', label: '-' }, { value: 'livingroom', label: 'Wohnzimmer' }, { value: 'kitchen', label: 'Küche' }] }))),
        sample('Topologie anlegen: Linien unter Bereich 1, zwei Zeilen, „Auffüllen (erste freie)“ – Titel einzeilig mit gedämpftem „unter 1.0“, Minus nur ab der zweiten Zeile', frame('sg-scrim', '', tshot({ kind: 'line', title: 'Linien hinzufügen', under: 'unter 1.0', medias: ['TP', 'RF'], defaultMedium: 'TP', prefix: '1.', taken: new Set([1, 2]), label: (n) => `Linie 1.${n}` }, (d) => { d.querySelector('[data-row="add"]').click(); d.querySelectorAll('.add-dialog-name')[1].value = 'Außen'; }))),
        sample('Topologie anlegen: Bereiche unter dem Backbone, „Starte mit 5“ (Adressfeld „[5].0“)', frame('sg-scrim', '', tshot({ kind: 'area', title: 'Bereiche hinzufügen', under: 'unter Backbone', medias: ['TP', 'RF', 'IP'], defaultMedium: 'TP', suffix: '.0', taken: new Set([1, 2]), label: (n) => `Bereich ${n}` }, (d) => { const i = d.querySelector('.ui-address input'); i.value = '5'; i.dispatchEvent(new Event('input', { bubbles: true })); }))),
        sample('Topologie anlegen: Segmente unter Linie 1.1 – ohne „Adresse erzeugen“ (der Editor vergibt die Nummer)', frame('sg-scrim', '', tshot({ kind: 'segment', title: 'Segmente hinzufügen', under: 'unter 1.1', medias: ['TP', 'RF'], defaultMedium: 'TP' }))),
        sample('Topologie anlegen: Fehlerfall – „Starte mit 1“ ist vergeben: nur das Adressfeld rot (Tooltip), OK gesperrt', frame('sg-scrim', '', tshot({ kind: 'line', title: 'Linien hinzufügen', under: 'unter 1.0', medias: ['TP', 'RF'], defaultMedium: 'TP', prefix: '1.', taken: new Set([1, 2]), label: (n) => `Linie 1.${n}` }, (d) => { const i = d.querySelector('.ui-address input'); i.value = '1'; i.dispatchEvent(new Event('input', { bubbles: true })); })))));
    } },
  { name: 'snapshot-dialog', bereich: 'dialoge', doku: 'dialoge/sicherungen.md', title: 'Listendialog Sicherungen', css: 'src/shared/design/components/snapshot-dialog.css', api: 'snapshot-dialog.js: createSnapshotDialog(host, { title, icon, columns, rows, actions, note, foot, empty, onAction, onClose }) → { result, element, update, selected, destroy } · project-snapshots.js: Abläufe',
    intro: 'Sicherungen eines Projekts (Editor, 2026-10-22/23; Gerüst, Größe L): gemeinsame Liste der automatischen (Checkpoints) und manuellen Sicherungen mit Art, Name/Anlass, Datum und Größe, gewählte Zeile, Aktionen als Werkzeugleiste unter dem Kopf (.dlg-bar, tool-btn; gesperrt ohne passende Zeile), „Schließen“ (primär) in der Fußleiste; leere Liste mit Hinweis. Eigener Entwurf – Maße und Farben wie die Dateiliste des Import-Dialogs.',
    build(body) {
      const shot = (props, select) => {
        const d = createSnapshotDialog(document.body, props);
        if (select) d.element.querySelector(`.snapshot-row[data-id="${select}"]`)?.click();
        const copy = d.element.cloneNode(true);
        d.destroy();
        copy.setAttribute('open', '');
        return copy;
      };
      const columns = [{ key: 'kind', label: 'Art', width: '120px' }, { key: 'name', label: 'Text / Anlass' }, { key: 'created', label: 'Datum', width: '170px' }, { key: 'size', label: 'Größe', width: '80px', cls: 'is-right' }];
      const cell = (text, icon) => ({ text, icon });
      const rows = [
        { id: 'a1', kind: 'backup', cells: { kind: cell('Manuell', 'content-save-outline'), name: cell('Haus – 22.10.2026', 'lock-outline'), created: '22.10.2026 10:15:00', size: '2.048 KiB' } },
        { id: 'c2', kind: 'checkpoint', cells: { kind: cell('Automatisch', 'history'), name: cell('Vor dem Löschen eines Geräts', 'lock-outline'), created: '22.10.2026 09:40:12', size: { text: '+5,1 MiB', title: 'Stand: 84,1 MiB in 186 Dateien' } } },
        { id: 'c1', kind: 'checkpoint', cells: { kind: cell('Automatisch', 'history'), name: cell('Nach Änderungen', 'lock-outline'), created: '22.10.2026 08:30:00', size: { text: '+84,1 MiB', title: 'Stand: 84,1 MiB in 186 Dateien' } } },
      ];
      const warnRows = [{ id: 'w1', kind: 'backup', cells: { kind: cell('Manuell', 'content-save-outline'),
        name: { text: 'Haus – 22.10.2026', icon: 'lock-outline', warn: 'Hinweise zu dieser Sicherung:\n• Ohne Stammdaten gesichert.' }, created: '22.10.2026 10:15:00', size: '2.048 KiB' } }, ...rows.slice(1)];
      const actions = [{ id: 'create', label: 'Sicherung erstellen …', icon: 'content-save-outline', enabled: () => true }, { id: 'restore', label: 'Zurücksetzen …', icon: 'backup-restore' },
        { id: 'remove', label: 'Löschen …', icon: 'delete-outline' }];
      const foot = 'Checkpoints belegen zusammen 89,2 MiB.';
      const note = 'Automatische Sicherungen entstehen vor riskanten Aktionen und zeitgesteuert bei Änderungen. Manuelle werden nie automatisch gelöscht.';
      body.append(el('div', 'sg-col', {},
        sample('manuelle Sicherung gewählt', frame('sg-scrim', '', shot({ title: 'Sicherungen – Projekt „Haus“', columns, rows, actions, note, foot }, 'a1'))),
        sample('automatische Sicherung gewählt', frame('sg-scrim', '', shot({ title: 'Sicherungen – Projekt „Haus“', columns, rows, actions, note, foot }, 'c2'))),
        sample('Sicherung mit Hinweisen des Exportberichts: Warnsymbol (alert-outline, --color-warning-border) hinter dem Namen, Tooltip mit den Hinweisen', frame('sg-scrim', '', shot({ title: 'Sicherungen – Projekt „Haus“', columns, rows: warnRows, actions, note, foot }, 'w1'))),
        sample('leer: Hinweistext statt Liste, Aktionen ohne Zeile gesperrt', frame('sg-scrim', '', shot({ title: 'Sicherungen – Projekt „Haus“', columns, rows: [], actions, note,
          empty: 'Noch keine Sicherungen. Automatische entstehen vor riskanten Aktionen und zeitgesteuert bei Änderungen, eine manuelle legt „Sicherung erstellen …“ an.' })))));
    } },

  { name: 'online-catalog', bereich: 'dialoge', doku: 'dialoge/online-katalog.md', title: 'Dialog „Online-Katalog“', css: 'src/shared/design/components/online-catalog.css', api: 'online-catalog-dialog.js: createOnlineCatalogDialog(host, { api, lang, importFiles, catalogList, onClose }) → { result, element, ready, selected, update, destroy }',
    intro: 'Online-Katalog der KNX Association durchsuchen (nur Editor, 2026-10-23; Gerüst, Größe XL): Markt, Hersteller, Suche, „Aktualisieren“ in der Werkzeugleiste (.dlg-bar); Trefferliste im Stil des Katalogs mit Spalte „Im Katalog“; Stand und Treffer links in der Fußleiste, rechts „In den Katalog laden“ (primär) und „Schließen“. Eigener Entwurf – Maße und Farben wie Katalog und Listendialog.',
    build(body) {
      const item = (id, manufacturer, name, order, application, version, secure) => ({ id, manufacturer, name, order, application, app: `M-0001_00${id}_10`, version, medium: 'TP', secure, langs: ['de-DE'], lang: 'de-DE' });
      const items = [item('A1', 'OpenKNX', 'Logikmodul', 'OK-LOG-1', 'Logik', '1.2', true), item('A2', 'OpenKNX', 'Sensormodul', 'OK-SEN-1', 'Sensor', '0.9', false), item('A3', 'Beispiel AG', 'Taster 4fach', 'BSP-4T', 'Taster', '2.0', false)];
      const api = { onlineCatalog: {
        status: async () => ({ market: 'DE', markets: [{ id: 'DE', name: 'Deutschland', names: { 'de-DE': 'Deutschland' } }], fetchedAt: '2026-10-23T10:00:00Z', count: 31234, manufacturers: 255, manufacturerList: [{ id: 1, name: 'Beispiel AG', count: 1 }, { id: 2, name: 'OpenKNX', count: 2 }] }),
        search: async () => ({ total: items.length, items }), refresh: async () => ({}), download: async () => ({}),
      } };
      const shot = async () => {
        const d = createOnlineCatalogDialog(document.body, { api, lang: () => 'de-DE', catalogList: async () => [{ apps: [{ id: 'M-0001_A-00A2-10-0000' }] }] });
        await d.ready;
        const input = d.element.querySelector('input'); input.value = 'o'; input.dispatchEvent(new Event('input'));
        await new Promise((r) => setTimeout(r, 400));
        d.element.querySelector('tr.data-row')?.click();
        const copy = d.element.cloneNode(true);
        copy.querySelector('input').value = 'o';
        d.destroy();
        copy.setAttribute('open', '');
        return copy;
      };
      const col = el('div', 'sg-col');
      body.append(col);
      return async () => { col.append(sample('Treffer für „o“, erste Zeile gewählt, „In den Katalog laden“ frei; zweite Zeile „Im Katalog“', frame('sg-scrim', '', await shot()))); };
    } },

];

import { el } from '../../shared/ui/dom.js';
import { createDialogFrame } from '../../shared/ui/dialog-frame.js';
import { dlist } from '../../shared/ui/props-panel.js';
import { createProjectHome } from '../../shared/ui/project-home.js';
import { createColorPicker, TAG_PRESETS } from '../../shared/ui/color-picker.js';
import { createTagField, schemaOfNamespace, schemaText } from '../../shared/ui/project-tags.js';
import { renderSettings, renderInfo, LINE_LABELS } from '../../shared/ui/project-props.js';
import { createFilterTableView } from '../../shared/ui/filter-table-view.js';
import { filterTable } from '../../shared/core/filter-table.js';
import { force, sample, frame, row, buildingsDemo } from './helfer.js';

export const SECTIONS_PROJEKT_EIGENSCHAFTEN = [
  { name: 'project-props', bereich: 'projekt', doku: 'projekt/projekt-eigenschaften-aufbau.md', title: 'Projekt-Eigenschaften', css: 'src/shared/design/components/project-props.css', api: 'project-props.js: renderSettings(fields, onCommit, { variant }), renderInfo(tabs, active, onTab)',
    intro: 'Reiter „Einstellungen“ (Name, Physikalische Adresse B.L . T, bei Bereich/Linie „B . L“ mit Spinner, Klappliste Medium, Beschreibung, Zuletzt geändert; bei Orten der Gebäude-Ansicht Name, Nutzung als Klappliste, Beschreibung, Nummer; Tunnel-Eigenschaften mit Adresszeile aus gesperrter Linienauswahl, Zahl mit Spinner und Knopf „Parken“ / „Automatisch vergeben“) und „Info“ mit Unterreitern Katalog | Applikation; Einstellungen eines Kommunikationsobjekts (variant „com“) mit ✕ je Feld und Datentyp-Baumliste.',
    build(body) {
      const settings = renderSettings([
        { key: 'name', label: 'Name', kind: 'text', value: 'Dimmaktor Flur' },
        { key: 'address', label: 'Physikalische Adresse', kind: 'address', value: '1.1.5' },
        { key: 'description', label: 'Beschreibung', kind: 'textarea', value: 'Unterverteilung EG' },
        { key: 'serialNumber', label: 'Seriennummer', kind: 'text', value: '', placeholder: 'XXXX:XXXXXXXX' },
        { key: 'modified', label: 'Zuletzt geändert', kind: 'readonly', value: '18.10.2026, 14:46:08' },
        { key: 'programmed', label: 'Letzte Programmierung', kind: 'readonly', value: '-' },
      ], () => {});
      const info = renderInfo([
        { key: 'catalog', label: 'Katalog', content: el('div', 'details', {}, el('header', 'details-head', {}, el('h2', '', { text: 'Dimmermodul 4fach' }), el('div', 'muted', { text: 'OpenKNX' })),
          dlist([['Bestellnummer', 'OAM-DIM4'], ['Hutschienenmontage', '18 mm'], ['Busstrom', '10 mA']])) },
        { key: 'application', label: 'Applikation', content: el('div') },
      ], 'catalog', () => {});
      force(settings.querySelector('.project-input'), 'focus');
      const media = ['TP', 'IP', 'RF'].map((m) => ({ value: m, label: m }));
      const lineSettings = (address, kind, extra = {}) => {
        const L = LINE_LABELS[address === '0.0' ? 'backbone' : kind === 'area' ? 'area' : 'line'];
        return renderSettings([
          { key: 'name', label: L.name, kind: 'text', value: extra.name ?? '' },
          { key: 'address', label: 'Adresse', kind, value: address, readonly: extra.readonly },
          { key: 'description', label: 'Beschreibung', kind: 'textarea', value: '' },
          { key: 'medium', label: L.medium, kind: 'select', value: extra.medium ?? 'TP', options: media },
        ], () => {});
      };
      const lineForm = lineSettings('1.1', 'lineaddr', { name: 'Außenlinie' });
      force(lineForm.querySelector('.ui-updown-up'), 'hover');
      const areaForm = lineSettings('1.0', 'area', { name: 'Hauptlinie' });
      force(areaForm.querySelector('.project-select'), 'focus');
      const backboneForm = lineSettings('0.0', 'area', { name: 'Backbone', readonly: true, medium: 'IP' });
      const spaceForm = (id) => { const { B, d } = buildingsDemo({ kind: 'space', space: id }); return B.props(d, 'settings', () => {}); };
      const roomForm = spaceForm('kueche');
      force(roomForm.querySelector('.project-select'), 'focus');
      const buildingForm = spaceForm('haus');
      const comForm = (own) => {
        const dpts = [['12.* 4-Byte vorzeichenlos', 'DPT-12', 0], ['12.001 Zählimpulse (vorzeichenlos)', 'DPST-12-1', 1], ['13.* 4-Byte vorzeichenbehaftet', 'DPT-13', 0],
          ['13.001 Zählimpulse (vorzeichenbehaftet)', 'DPST-13-1', 1], ['13.010 Wirkarbeit (Wh)', 'DPST-13-10', 1], ['13.013 Wirkarbeit (kWh)', 'DPST-13-13', 1],
          ['14.* 4-Byte Gleitkommawert', 'DPT-14', 0], ['14.000 Beschleunigung (m/s²)', 'DPST-14-0', 1], ['14.007 Winkel (Grad)', 'DPST-14-7', 1]]
          .map(([label, value, level]) => ({ label, value, level }));
        const x = own ? () => {} : undefined;
        return renderSettings([
          { key: 'text', label: 'Name', kind: 'readonly', value: 'Gesamthauptzähler' },
          { key: 'functionText', label: 'Funktionstext', kind: 'readonly', value: 'Zählerstand Tag' },
          { key: 'description', label: 'Beschreibung', kind: 'textarea', value: '' },
          { key: 'priority', label: 'Priorität', kind: 'select', value: own ? 'High' : 'Low', options: [{ value: 'Low', label: 'Niedrig' }, { value: 'High', label: 'Hoch' }], onClear: x },
          { key: 'flags', label: 'Flags', kind: 'checks', onClear: x, items: [['c', 'Kommunikation', true], ['r', 'Lesen', true], ['w', 'Schreiben', own], ['t', 'Übertragen', true],
            ['u', 'Aktualisieren', false], ['i', 'Lesen bei Init', false, own]].map(([key, text, value, disabled]) => ({ key, text, value, disabled })) },
          { key: 'dpt', label: 'Datentyp', kind: 'list', value: own ? 'DPST-13-10' : 'DPST-13-13', items: dpts, onClear: x },
          { key: 'reset', kind: 'button', text: 'Alles auf Standard', disabled: !own, onClick() {} },
        ], () => {});
      };
      const tunnelForm = (value, { disabled = false, taken = false, force: st } = {}) => {
        const form = renderSettings([
          { key: 'name', label: 'Name', kind: 'text', value: 'Tunnel 1' },
          { key: 'address', label: 'Physikalische Adresse', kind: 'address', lineLocked: true, tnLocked: disabled, tnMin: 1, fill: true, park: true, onAuto() {},
            lines: [{ value: '1.1', label: '1.1 Außenlinie' }], value,
            validate: () => !taken, invalidTitle: () => 'Die physikalische Adresse 1.1.17 ist bereits vergeben.' },
          { key: 'description', label: 'Beschreibung', kind: 'textarea', value: '' },
        ], () => {});
        if (taken) form.querySelector('.project-address .ui-input').dispatchEvent(new Event('change'));
        if (st) force(form.querySelector('.project-park-btn'), st);
        return form;
      };
      const ipForm = (cfg, readonly = false) => {
        const fixed = cfg.assign === 'Fixed';
        const addr = (key, label, value, bad) => ({ key, label, kind: 'text', value: value ?? '', readonly, placeholder: 'Unbekannt', validate: () => !bad });
        const form = renderSettings([
          { key: 'assign', kind: 'radios', label: 'IP-Adressvergabe', value: cfg.assign, readonly, items: [{ value: 'Auto', text: 'IP-Adresse automatisch beziehen' }, { value: 'Fixed', text: 'Feste IP-Adresse verwenden' }] },
          ...(fixed ? [addr('ip', 'Zugewiesene IP-Adresse', cfg.ip), addr('mask', 'Subnetzmaske', cfg.mask, cfg.mask === '255.255.255.7'), addr('gateway', 'Standardgateway', cfg.gateway)]
            : [{ key: 'ip', label: 'Zugewiesene IP-Adresse', kind: 'text', value: cfg.ip ?? '', disabled: true, placeholder: 'Unbekannt' }]),
          { key: 'mac', label: 'MAC Adresse', kind: 'text', value: '00:11:22:33:44:55', disabled: true },
          { key: 'multicast', label: 'Multicast Adresse', kind: 'text', value: '224.0.23.12', disabled: true },
        ], () => {});
        for (const inp of form.querySelectorAll('input.project-input:not(:disabled)')) inp.dispatchEvent(new Event('input'));
        return form;
      };
      const actionForm = ({ readonly = false, disabled = false, state } = {}) => {
        const form = renderSettings([{ key: 'domain', label: 'Domänenadresse', kind: 'text', value: '0000 0000 0000', readonly,
          action: { key: 'domain-new', text: 'Neue erzeugen', icon: 'dice-multiple-outline', title: 'Eine neue zufällige Domänenadresse erzeugen', disabled, onClick() {} } }], () => {});
        if (state) force(form.querySelector('.project-action'), state);
        return form;
      };
      const filterDemo = (footHost) => {
        const mains = [{ id: 'm1', address: 1, name: 'Licht', middles: [{ id: 'mm', address: 0, name: 'Schalten', addresses: [
          { id: 'g1', address: 1, name: 'Flur' }, { id: 'g2', address: 2, name: 'Küche', unfiltered: true }, { id: 'g3', address: 3, name: 'Bad' }] }] },
        { id: 'm14', address: 14, name: 'Reserve', middles: [{ id: 'mh', address: 0, name: 'Hoch', addresses: [{ id: 'gh', address: 1, name: 'Hoch' }] }] }];
        const devs = [
          { id: 'k', address: '1.1.0', name: 'Linienkoppler', links: {} },
          { id: 'a', address: '1.1.1', name: 'Taster', links: { 'O-1': ['g1'], 'O-2': ['gh'] } },
          { id: 'b', address: '1.2.1', name: 'Aktor', links: { 'O-1': ['g1', 'gh'] } },
          { id: 'p', name: 'Geparkter Aktor', parkedOn: '1.1', links: { 'O-1': ['g3'] } },
          { id: 'c', address: '2.1.1', name: 'Fern', links: { 'O-1': ['g3'] } },
        ];
        const host = el('div', 'filter-table-host');
        createFilterTableView(host, { result: filterTable({ devices: devs, groupAddresses: { mains } }, devs[0]), devices: devs, footHost });
        return host;
      };
      body.append(row(
        sample('Einstellungen eines Geräts (Name mit Fokus)', frame('sg-pad', 'width:340px', settings)),
        sample('Info: Unterreiter „Katalog“', frame('sg-pad', 'width:340px', info))),
      row(
        sample('Linie 1.1 „Außenlinie“: Adresse „1 . 1“ (Felder 45/32 px, rechtsbündig, Punkt 11 px), Spinner aus Knöpfen 24 × 12 / 24 × 11 (1 px Lücke) – „Erhöhen“ unter der Maus, „Verringern“ bei 1 gesperrt (Rand #e3e3e3, Pfeil blass); Klappliste Medium „TP“', frame('sg-pad', 'width:340px', lineForm)),
        sample('Bereich 1.0: Adresse „1 . 0“ (Linienfeld fest, schreibgeschützt auf #f5f5f5); Klappliste mit Fokus (Rahmen blau)', frame('sg-pad', 'width:340px', areaForm)),
        sample('Backbone 0.0: Adresse gesperrt (beide Felder schreibgeschützt, beide Spinner-Knöpfe gesperrt), Medium „IP“', frame('sg-pad', 'width:340px', backboneForm))),
      row(
        sample('Raum „Küche“ (Gebäude-Ansicht): Name, Nutzung als Klappliste „Küche“ (Auswahl wie ETS6: 27 Nutzungen und „-“), Beschreibung, Nummer; Klappliste mit Fokus', frame('sg-pad', 'width:340px', roomForm)),
        sample('Gebäude „Haus“: ohne Nutzung (nur Raum, Treppenhaus und Flur haben sie)', frame('sg-pad', 'width:340px', buildingForm))),
      row(
        sample('Kommunikationsobjekt (variant „com“, wie ETS6): Werte der Applikation – kein ✕, Textfelder leer mit grauem Platzhalter (Wert der Applikation), „Alles auf Standard“ gesperrt; Datentyp als Baumliste (Gruppe „13.*“, Untertypen eingerückt, Auswahl hellblau), füllt die Höhe', frame('props-body', 'width:335px;height:760px;box-sizing:border-box', comForm(false))),
        sample('Kommunikationsobjekt mit eigenen Werten: ✕ im Feld (Name, Priorität vor dem Pfeil) und hinter „Flags“/„Datentyp“, „Alles auf Standard“ frei; „Lesen bei Init“ in der Applikation gesperrt (#ececec)', frame('props-body', 'width:335px;height:760px;box-sizing:border-box', comForm(true)))),
      row(
        sample('Feld mit Standardwert, leer: Platzhalter grau kursiv, kein ✕', frame('sg-pad', 'width:340px', renderSettings([
          { key: 'name', label: 'Name', kind: 'text', value: '', placeholder: 'Dimmaktor 4fach', editDefault: true }], () => {}))),
        sample('mit Fokus: Standard als normaler, bearbeitbarer Text (nur editDefault; Rahmen blau)', frame('sg-pad', 'width:340px', (() => {
          const f = renderSettings([{ key: 'name', label: 'Name', kind: 'text', value: '', placeholder: 'Dimmaktor 4fach', editDefault: true }], () => {});
          const inp = f.querySelector('.project-input'); inp.value = 'Dimmaktor 4fach'; force(inp, 'focus'); return f;
        })())),
        sample('mit eigenem Wert: schwarz im Feld, ✕ rechts', frame('sg-pad', 'width:340px', renderSettings([
          { key: 'name', label: 'Name', kind: 'text', value: 'Dimmaktor Flur', placeholder: 'Dimmaktor 4fach', editDefault: true, onClear: () => {} }], () => {}))),
        sample('schreibgeschützt (Viewer): Platzhalter bzw. Wert, kein ✕', frame('sg-pad', 'width:340px', renderSettings([
          { key: 'name', label: 'Name', kind: 'text', value: '', placeholder: 'Dimmaktor 4fach', editDefault: true, readonly: true }], () => {})))),
      row(
        sample('Tunnel-Eigenschaften, Nummer vergeben: Zeile in voller Feldbreite – Auswahl „Bereich.Linie“ gesperrt und wachsend, „.“, Teilnehmer als Zahl mit Spinner (58 × 24, Pfeile im Feld, rechtsbündig), Knopf 24 × 24 „Parken“ (mdi-close-circle-outline) unter der Maus', frame('sg-pad', 'width:340px', tunnelForm('1.1.5', { force: 'hover' }))),
        sample('Platz leer (geparkt): Teilnehmer leer mit Platzhalter „–“, Knopf wird „Automatisch vergeben“ (mdi-auto-fix, kleinste freie Nummer ab 1)', frame('sg-pad', 'width:340px', tunnelForm('1.1.'))),
        sample('Nummer belegt: Teilnehmerfeld samt Spinner rot (.is-invalid, aria-invalid), Grund im Tooltip', frame('sg-pad', 'width:340px', tunnelForm('1.1.17', { taken: true })))),
      row(
        sample('Gerät ohne Adresse oder Viewer: Teilnehmer, Pfeile und Knopf gesperrt (graue Fläche, blasse Pfeile)', frame('sg-pad', 'width:340px', tunnelForm('1.1.', { disabled: true })))),
      row(
        sample('Textfeld mit Knopf (action; RF-Linie „Domänenadresse“): Feld füllt die Breite, 6 px Lücke, Knopf „Neue erzeugen“ rechts, oben bündig, gleiche Höhe 24 px', frame('sg-pad', 'width:340px', actionForm())),
        sample('Knopf unter der Maus (Hover) und gesperrt (disabled)', frame('sg-pad', 'width:340px', el('div', '', {}, actionForm({ state: 'hover' }), actionForm({ disabled: true })))),
        sample('schreibgeschützt (Viewer): Knopf entfällt', frame('sg-pad', 'width:340px', actionForm({ readonly: true })))),
      row(
        sample('Reiter „IP“ (Geräte), automatisch: Radiogruppe (.project-radios, role=radiogroup) „automatisch beziehen“ gewählt, bekannte IP, MAC und Multicast gesperrt (:disabled)', frame('sg-pad', 'width:340px', ipForm({ assign: 'Auto', ip: '192.0.2.10' }))),
        sample('Reiter „IP“, fest: Radio „Feste IP-Adresse“, ungültige Subnetzmaske rot (.is-invalid, aria-invalid), Standardgateway leer mit Platzhalter', frame('sg-pad', 'width:340px', ipForm({ assign: 'Fixed', ip: '192.0.2.10', mask: '255.255.255.7' }))),
        sample('Reiter „IP“ nur lesend (Viewer): Radios gesperrt (disabled)', frame('sg-pad', 'width:340px', ipForm({ assign: 'Fixed', ip: '192.0.2.10', mask: '255.255.255.0', gateway: '192.0.2.1' }, true)))),
      row(
        sample('Filtertabelle eines Linienkopplers (Info → Filtertabelle, nur lesend): Kopfzeile, Spaltentabelle (Gruppenadresse, Name, Grund, Geräte, Geparkt), Suchfeld oben, Fußzeile mit Zähler und Hinweisen; Zeile eines geparkten Geräts in Warnfarbe', frame('sg-pad', 'width:760px', filterDemo())),
        sample('Dialog „Filtertabelle von …“ (Kontextmenü „Filtertabelle anzeigen“ am Koppler/Router, Editor und Viewer): Gerüst (XL, Höhe wie die Geräteinfo) – Kopf mit Symbol und Titel, keine Werkzeugleiste, Suchfeld, Tabelle füllt die Höhe (rollt allein), Zähler/Hinweise als Status unten links neben „Schließen“ (primär)', frame('sg-scrim', '', (() => {
          const f = createDialogFrame({ kind: 'info', size: 'xl', title: 'Filtertabelle von 1.1.0 Linienkoppler', icon: 'table-filter', className: 'devinfo filter-dialog' });
          f.statusEl.classList.add('filter-table-info');
          f.body.append(filterDemo(f.statusEl));
          f.setButtons([el('button', 'msg-btn is-primary', { type: 'button', text: 'Schließen' })]);
          f.dialog.setAttribute('open', '');
          Object.assign(f.dialog.style, { position: 'relative', margin: '0', height: 'auto' });
          return f.dialog;
        })()))));
    } },
  { name: 'project-tags', bereich: 'projekt', doku: 'projekt/projekt-eigenschaften-tags-api.md', title: 'Projekt-Tags', css: 'src/shared/design/components/project-tags.css',
    api: 'project-tags.js: createTagField(host, { tags, offer, onChange, id, recent, readonly }) → { element, update, destroy } · tagBars(tags) → Punktreihe der Kachel · tagChips(tags, onRemove), schemaBadge(ets, ns), etsOfNamespace(ns), schemaText(schema) · project-home.js (Kachel: tags, etsSchema, namespace) · project-props.js: Feld-Art „tags“ · color-picker.js: createColorPicker(host, { presets: \'tags\', … }), TAG_ETS_COLORS, TAG_PRESETS, TAG_LEVELS',
    intro: 'Projekt-Tags (Nutzerentscheid 2026-10-26, docs/editor/anforderungen/projekt-tags.md), in der Anwendung eingebaut: Die Kachel der Startseite zeigt die Tags nur an: eine Reihe runder Punkte (10 px, Abstand 4 px), rechtsbündig unter der Namenszeile, ein Punkt je Tag nach Namen sortiert, Tooltip je Punkt = Name und an der Reihe alle Namen, sehr helle Farben mit innerem Rand, bei Platzmangel entfallen die linken Punkte; die Kachel wächst nicht und trägt nur „ETS5“ oder „ETS6“ vor dem Gerätezähler (Tooltip: genauer Namespace). Gepflegt werden Tags nur rechts in den Eigenschaften (gesperrte Projekte, Archiv und Viewer zeigen sie nur an, ohne ✕ und Eingabefeld; die Vorschlagsliste ist ein Popup an body): Chips mit ✕, Autovervollständigung aus allen Paaren Text + Farbe aller Projekte, neue Tags mit Text (1–20 Zeichen) und Farbe aus dem Farbwähler mit Vorlagen (ETS-Farben, 10 Farbtöne × 5 Helligkeitsstufen, zuletzt benutzt, Hexcode, „Weitere Farben …“ mit Feinauswahl); das Häkchen ist auf hellen Farben dunkel. Zeile „Schema“ mit dem genauen Namespace (nur lesend). Hier sind die Daten feste Beispiele, nichts wird gespeichert.',
    build(body) {
      const NS = (n) => `http://knx.org/xml/project/${n}`;
      const tag = (text, color) => ({ text, color });
      const farbtest = [tag('Blau (Palette)', '#0C4B9D'), tag('Schwarz', '#000000'), tag('Weiß', '#FFFFFF'), tag('Magenta', '#FF00FF'), tag('Dunkelblau 123456', '#123456'),
        tag('Hellgrün 7FFF00', '#7FFF00'), tag('Zwanzig Zeichen 1234', '#808080')];
      const etsTags = [tag('Grau', '#808485'), tag('Gelb', '#EDD205'), tag('Türkis', '#00A3B1'), tag('Grün', '#22A63C'), tag('Orange', '#FFA900'), tag('Rot', '#C75150'),
        tag('Lila', '#A04D99'), tag('Blau', '#0C4B9D')];
      const viele = TAG_PRESETS.flatMap((tone, i) => [tone.colors[0], tone.colors[3]].map((c, k) => tag(`Ton ${i + 1}${k ? ' dunkel' : ' hell'}`, c)));
      const projects = [
        { id: 't1', name: 'Farbprobe', ns: NS(23), devices: 2, tags: farbtest },
        { id: 't2', name: 'Bürogebäude', ns: NS(23), devices: 2, tags: etsTags },
        { id: 't3', name: 'Wohnhaus', ns: NS(20), devices: 132, tags: [] },
        { id: 't5', name: 'Zwei Tags', ns: NS(23), devices: 3, tags: [tag('Rot', '#C75150'), tag('Blau', '#0C4B9D')] },
        { id: 't6', name: 'Drei Tags', ns: NS(23), devices: 4, tags: [tag('Grün', '#22A63C'), tag('Weiß', '#FFFFFF'), tag('Schwarz', '#000000')] },
        { id: 't4', name: 'Viele Tags', ns: NS(23), devices: 9, tags: viele },
      ];
      const stamp = { created: '2026-10-26T10:00:00Z', modified: '2026-10-26T12:11:15Z', description: '' };
      const host = el('div', 'sg-flex', { style: 'height:700px;flex:1;min-width:0' });
      createProjectHome(host, { projects: projects.map((x) => ({ id: x.id, name: x.name, devices: x.devices, tags: x.tags, namespace: x.ns, etsSchema: x.ns.endsWith('/20') ? 20 : 23, ...stamp })), selected: 't2', onShare: () => {} });
      body.append(sample('Kacheln: „Farbprobe“ (7 Tags, darunter Weiß, Schwarz und sehr helle Farben mit Rand), „Bürogebäude“ (die 8 ETS-Farben, ausgewählt), „Wohnhaus“ (ETS5, keine Tags, keine Zeile), „Zwei Tags“, „Drei Tags“ (Weiß mit Rand), „Viele Tags“ (20 Tags aus den Vorlagen: eine Zeile, die linken entfallen, der Tooltip der Reihe nennt alle); alle Kacheln 254 px hoch; Tooltip über einem Punkt = Name',
        frame('sg-wide sg-flex', 'height:700px', host)));
      const offer = () => projects.flatMap((x) => x.tags);
      const recent = ['#0C4B9D', '#7FFF00', '#FFFFFF'];
      const props = (x, fresh = false) => {
        const form = renderSettings([
          { key: 'name', label: 'Name', kind: 'text', value: x.name },
          { key: 'schema', label: 'Schema', kind: 'readonly', value: schemaText(schemaOfNamespace(x.ns)) },
        ], () => {});
        if (!x.ns.endsWith('/20')) createTagField(form, { tags: fresh ? [] : x.tags.map((y) => ({ ...y })), offer, recent: [...recent], onChange: () => {} });
        return frame('sg-pad', 'width:340px;min-height:300px', form);
      };
      body.append(row(
        sample('Eigenschaften „Farbprobe“ (ETS6, Namespace …/23): Chips nach Namen; ✕ entfernt; im Textfeld tippen („ma“, „blau“) oder Pfeiltasten: Vorschläge aus allen Projekten, Enter/Klick fügt hinzu; neuer Text + Farbe (Farbknopf) + „Hinzufügen“', props(projects[0])),
        sample('Eigenschaften „Bürogebäude“: die 8 ETS-Farben als Chips', props(projects[1])),
        sample('gesperrtes Projekt, Archiv und Viewer: Tags nur als Chips, ohne ✕ und ohne Eingabefeld', (() => { const form = renderSettings([{ key: 'name', label: 'Name', kind: 'readonly', value: projects[1].name }], () => {}); createTagField(form, { tags: projects[1].tags, readonly: true }); return frame('sg-pad', 'width:340px', form); })()),
        sample('Eigenschaften „Wohnhaus“ (ETS5, …/20): ohne Tag-Unterstützung gibt es kein Feld „Tags“', props(projects[2]))));
      const shots = [];
      const popupFrame = (value, act = () => {}, h = 380) => {
        const f = frame('sg-fixed', `width:300px;height:${h}px`);
        const cp = createColorPicker(f, { value, presets: 'tags', recent: [...recent], ariaLabel: 'Farbe des Tags' });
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
      const more = (cp) => cp.popup.querySelector('.color-popup-more').click();
      body.append(row(
        sample('Farbwähler mit Vorlagen: ETS-Farben, Vorlagen (Farbtöne als Spalten, sehr hell oben → sehr dunkel unten), zuletzt benutzt, Hexcode, „Weitere Farben …“; Häkchen weiß auf der dunklen ETS-Farbe Blau', popupFrame('#0C4B9D')),
        sample('helle Farbe gewählt (Gelb sehr hell): das Häkchen ist dunkel, in der ETS wäre es auf Weiß unsichtbar', popupFrame('#FBF0BC')),
        sample('„Weitere Farben …“ aufgeklappt: Fläche Sättigung × Helligkeit, Farbtonleiste, Vorschau neu/alt und R/G/B des vorhandenen Farbwählers; freie Farbe ohne Häkchen', popupFrame('#123456', more, 620))));
      return () => { for (const x of shots) x(); };
    } },
];

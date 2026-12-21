import { el } from '../../shared/ui/dom.js';
import { DEVICE_ICON, DEVICE_ICON_PROPS, tunnelIconProps } from '../../shared/ui/device-icon.js';
import { secureBadgeProps } from '../../shared/ui/secure-shield.js';
import { PA_MARK_CLS } from '../../shared/ui/project-kit.js';
import { createTopologyTree } from '../../shared/ui/topology-tree.js';
import { createProjectSearchFolders } from '../../shared/ui/project-search-folders.js';
import { functionIcon, TRADE_ICON } from '../../shared/ui/project-functions.js';
import { createColumnTable } from '../../shared/ui/column-table.js';
import { createProgressItem, setProgressStep, finishProgressItem, rowProgress } from '../../shared/ui/row-progress.js';
import { FLAT_PAGES } from '../demo.js';
import { force, sample, frame, row, comTree, multiDemo, buildingsDemo, menuImage, KO_DEMO_COLUMNS, koDemoRow } from './helfer.js';

const NO_TOGGLE_PAGES = [['1', 'Beispiel Flur', 3], ['2', 'Beispiel Küche, Name länger als die Spalte breit ist', 2], ['12', 'Beispiel Terrasse', 1]];

export const SECTIONS_TABELLEN_BAEUME = [
  { name: 'tree', bereich: 'tabellen-baeume', doku: 'tabellen-baeume/baum.md', title: 'Baum', css: 'src/shared/design/components/tree.css', api: 'tree.js: renderTree(), treeList(items, describe)',
    intro: 'Breite 216 + 3 px Rand #dadbdc; Kopfzeilen 38 px + Linie mit +/− (8×8 #797979), Unterseiten 31 px; Auswahl: weißer Balken ab +4 px, Text fett blau, nicht eingerückt. Flache Seitenliste (keine Unterseiten, .tree--flat): Auswahl ab x=0 ohne linken Rahmen. Seitentitel mit allen Leerzeichen.',
    build(body, { ctx }) {
      const host = el('div', 'tree', { id: 'tree', role: 'tree' });
      const flat = el('div', 'tree tree--flat', { role: 'tree' }, ctx.treeList(FLAT_PAGES, (pg) => ({
        key: pg.id, label: pg.title, icon: null, kids: [], selected: pg.id === 'FL1', kind: 'pb', changed: false, changedDeep: false, onSelect: () => {} })));
      body.append(row(
        sample('Parameterseiten: offen (−) / zu (+), Unterseite gewählt, gelb = geändert (Änderungen hervorheben), „Kanal B“ unter der Maus, Unterseite mit Unterknoten (+/− bei x=20)',
          frame('sg-flex', 'height:330px', el('aside', 'sidebar', {}, host))),
        sample('KO-Baum mit Zählern (tree-count), Wurzel ohne +/−', frame('sg-flex', 'height:330px', el('aside', 'sidebar', {}, el('div', 'tree', { role: 'tree' }, comTree(ctx))))),
        sample('flache Seitenliste (ETS2/3-Applikation): Auswahl über die ganze Breite weiß, ohne Streifen und linken Rahmen; führende Leerzeichen rücken Seitentitel ein',
          frame('sg-flex', 'height:330px', el('aside', 'sidebar', {}, flat)))));
      const noToggle = el('div', 'tree tree--flat tree--no-toggle logic-tree', { role: 'tree' }, el('ul', 'tree-list tree-list--depth0', { role: 'group' },
        ...NO_TOGGLE_PAGES.map(([nr, name, count], i) => el('li', 'tree-node tree-node--top', { role: 'treeitem', 'aria-selected': String(i === 1) },
          el('div', `tree-item${i === 1 ? ' selected' : ''}`, {}, el('span', 'tree-icon mdi mdi-gate-nand', { 'aria-hidden': 'true' }),
            el('span', 'tree-label', {}, el('span', 'logic-num', { text: nr }), name), el('span', 'tree-count', { text: String(count) }))))));
      body.append(row(
        sample('Liste ohne Umschalter (.tree--no-toggle, Gruppenliste des Logikviewers): kein +/−, Auswahl ab x=0, zu langer Name kürzt mit „…“',
          frame('sg-flex', 'height:330px;width:230px', el('aside', 'sidebar', {}, noToggle))),
        sample('Mehrfachauswahl (Strg/Umschalt+Klick): „Logik 2“ und „Logik 3“ markiert, beide wie die gewählte Seite (keine zweite Farbe für den Anker)',
          frame('sg-flex', 'height:330px;width:230px', el('aside', 'sidebar', {}, multiDemo().tree())))));
      ctx.renderTree();
      force(host.querySelector('[data-key="CH_B"] > .tree-item'), 'hover');
    } },

  { name: 'column-table-simple', bereich: 'tabellen-baeume', doku: 'tabellen-baeume/tabellen-varianten.md', title: 'Vereinfachte Spaltentabelle (ohne Speichern)', css: 'src/shared/design/components/column-table.css', api: 'column-table.js: createColumnTable(host, { simple: true, … }) · Speicher: memoryColumnStore, simpleState',
    intro: 'Optik, Polster und Kopf der Spaltentabelle, Sortieren per Klick auf den Kopf (zweiter Klick dreht um); nichts wird gespeichert – kein Ansichtsspeicher, kein storeKey, im Spaltenmenü kein „Standardeinstellung“. Eine eigene einfache Tabelle gibt es nicht mehr.',
    build(body) {
      const host = el('section', 'content', { style: 'height:150px' });
      const ct = createColumnTable(host, { simple: true, cls: 'data-table', columns: KO_DEMO_COLUMNS, defaultSort: { key: 'nr', dir: 1 }, value: (r, k) => (k === 'nr' ? Number(r.nr) : r[k]), onChange: () => ct.update({}), items: [
        { nr: '1', name: 'Heartbeat', k: 'K', l: '', dpt: '1.002' },
        { nr: '10', name: 'Kanal A: Schalten (unter der Maus)', k: 'K', l: '', dpt: '1.001', hover: true },
        { nr: '12', name: 'Kanal A: Helligkeit (gewählt)', k: 'K', l: 'L', dpt: '5.001', selected: true },
      ], row: koDemoRow });
      body.append(sample('sortiert nach „Nummer“ (Pfeil im Kopf) · unter der Maus · gewählt; Klick auf einen Kopf sortiert, zweiter Klick dreht um', frame('', 'width:600px', host)));
    } },

  { name: 'column-table', bereich: 'tabellen-baeume', doku: 'tabellen-baeume/spalten.md', title: 'Spaltentabelle (KO), Spaltenmenü, Gruppenzeilen, Flags', css: 'src/shared/design/components/column-table.css', api: 'column-table.js: createColumnTable(host, props) → { table, update, destroy }, wireColumns · ko-table.js: renderComsContent',
    intro: 'Kopf 22 + 1 px #fbfbfb, Trenner 1 px #e4e4e5, Symbolspalte 19 px; Überschriftzeilen mit Klapp-Symbol 18 px; Flags K/L/S/Ü/A mittig. Rechtsklick auf den Kopf öffnet das Spaltenmenü.',
    build(body, { ctx }) {
      const host = el('section', 'content', { style: 'height:250px' });
      const host2 = el('section', 'content', { style: 'height:120px' });
      const menuFrame = frame('sg-fixed', 'width:250px;height:376px');
      const state = { highlightCo: 'K11', comCollapsed: new Set(['CH_B']) };
      const draw = () => ctx.renderComsContent(host, { state, slot: 'sg-main', search: '', rerender: draw });
      draw();
      ctx.renderComsContent(host2, { state: { comCollapsed: new Set() }, slot: 'sg-drag', search: 'Kanal A', rerender: () => {} });
      force(host.querySelector('tbody tr.group-row'), 'hover');
      force(host.querySelector('tbody tr:not(.group-row):not(.selected)'), 'hover');
      const ths = host2.querySelectorAll('thead th[data-key]');
      ths[1]?.classList.add('is-dragging');
      ths[4]?.classList.add('drop-after');
      body.append(row(
        el('div', 'sg-col', {},
          sample('KO-Tabelle: Gruppenzeilen (offen, zu, unter der Maus), Zeile gewählt und unter der Maus, sortiert nach Nummer', frame('', 'width:690px', host)),
          sample('Spalte „Name“ wird gezogen (is-dragging), Ablage hinter „Länge“ (drop-after); Suche „Kanal A“', frame('', 'width:690px', host2))),
        sample('Spaltenmenü (Abbild des geöffneten Menüs, Eintrag unter der Maus)', menuFrame)));
      const fitHost = el('section', 'content', { style: 'height:150px;width:520px;min-width:160px;max-width:100%;overflow:hidden;resize:horizontal' });
      const FIT = [['OpenKNX-Taster-Aktor-Kombination-Pro-Edition', 'ESP32-S3', '2.048 KiB'], ['Dimmer 4fach', 'RP2040', '812 KiB'], ['Wetterstation mit Windsensor und Regenmelder', 'ESP32', '1.536 KiB']];
      createColumnTable(fitHost, { storeKey: 'sg.cols.fit', cls: 'data-table', items: FIT, fit: true, presorted: true, value: () => '',
        columns: [{ key: 'device', title: 'Gerät', grow: 1, minWidth: 80, shrink: 'middle' }, { key: 'arch', title: 'MCU', grow: 0, minWidth: 64, sample: 'ESP32-S3', optional: 1 },
          { key: 'size', title: 'Größe', grow: 0, minWidth: 64, sample: '2.048 KiB', optional: 2 }],
        row: ([device, arch, size]) => ({ tr: el('tr'), cells: { device, arch, size } }) });
      body.append(sample('Auto-Fit (fit): Bereich unten rechts ziehen – erst fällt „Größe“, dann „MCU“ weg (Symbol im Spaltenmenü), dann kürzt „Gerät“ in der Mitte; Tooltip = Volltext', fitHost));
      return () => {
        host.querySelector('thead').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 0, clientY: 0 }));
        const menu = document.querySelector('body > .col-menu');
        if (!menu) return;
        const copy = menu.cloneNode(true);
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
        copy.style.left = '0px';
        copy.style.top = '0px';
        force(copy.querySelectorAll('.col-menu-item')[3], 'hover');
        menuFrame.append(copy);
      };
    } },

  { name: 'row-progress', bereich: 'tabellen-baeume', doku: 'tabellen-baeume/zeilen-fortschritt.md', title: 'Zeilen-Fortschritt (Zustandszelle, Auswahlspalte)', css: 'src/shared/design/components/row-progress.css', api: 'row-progress.js: createProgressItem(steps) · setProgressStep(item, id, { state, text, progress }) · finishProgressItem(item, { state, text, warn }) · progressState/-Fraction/-Text · rowProgress(item) → Zelle · Verwendung: device-page.js / device-info.js (Zelle „Zustand“), reconstruct-dialog.js (Zustandsobjekte); line-scan-view.js: Auswahlspalte (Kästchen + Gerätesymbol)',
    intro: 'Fortschritt eines mehrstufigen Ablaufs in einer Zelle (Nutzervorgabe 2026-10-22): Balken (Anteil erledigter Schritte) + Zustandssymbol + kurzer Text; Fehlertext rot, voller Wortlaut und alle Schritte im Tooltip. Die Tabelle des Linien-Scans zeigt keinen Fortschritt mehr (DIAG-39); die Zelle steht heute als „Zustand“ auf der Seite „Gerät“ und in der Geräteinfo, die Läufe zeigt der Dialog „Rekonstruktion“. Dazu die Auswahlspalte des Linien-Scans (Kästchen + Gerätesymbol, Kopf = alle/keine); fertig mit Hinweis (`finishProgressItem(…, { warn: true })`, `.is-warn`, gelb statt grün, kein Fehler). Eigener Entwurf.',
    build(body) {
      const steps = [{ id: 'catalog', label: 'Produktdaten übernehmen' }, { id: 'device', label: 'Gerät anlegen' }];
      const make = (fn) => fn(createProgressItem(steps));
      const items = [
        ['1.1.5', 'Zähler (Z-1)', null],
        ['1.1.6', 'Aktor global (S-9)', make((i) => i)],
        ['1.1.7', 'Aktor global (S-9)', make((i) => setProgressStep(i, 'catalog', { state: 'running' }))],
        ['1.1.8', 'Zähler (Z-1)', make((i) => { setProgressStep(i, 'catalog', { state: 'ok', text: 'Produktdaten übernommen' }); return setProgressStep(i, 'device', { state: 'running' }); })],
        ['1.1.9', 'Zähler (Z-1)', make((i) => { setProgressStep(i, 'catalog', { state: 'ok', text: 'Produktdaten übernommen' }); return setProgressStep(i, 'device', { state: 'ok', text: 'Gerät angelegt' }); })],
        ['1.1.10', 'Zähler (Z-1)', make((i) => setProgressStep(i, 'device', { state: 'error', text: 'Die physikalische Adresse 1.1.10 ist bereits vergeben (Gerät „Taster“).' }))],
        ['1.1.11', '', finishProgressItem(createProgressItem([]), { state: 'skipped', text: 'Übersprungen – schon im Projekt' })],
        ['1.1.12', 'Zähler (Z-1)', finishProgressItem(createProgressItem(steps), { state: 'cancelled' })],
        ['1.1.13', 'Dimmer 4fach (D-4)', null],
        ['1.1.14', 'Zähler (Z-1)', finishProgressItem(createProgressItem(steps), { state: 'ok', text: '13 Parameter, 4 Gruppenadressen, 6 Verknüpfungen übernommen – Parameter trotz fehlender Rekonstruierbarkeit übernommen – vom Hersteller nicht vorgesehen', warn: true })],
      ];
      const host = el('section', 'content', { style: 'height:340px' });
      const pickCell = (address, on, disabled) => {
        const cb = el('input', 'ui-checkbox', { type: 'checkbox', 'aria-label': 'Zum Rekonstruieren wählen' });
        cb.checked = on;
        cb.disabled = disabled;
        return el('span', 'pick-box', {}, cb, el('span', `mdi mdi-${DEVICE_ICON} is-device`, { 'aria-hidden': 'true' }));
      };
      createColumnTable(host, { storeKey: 'sg.cols.rowprogress', cls: 'data-table project-devices-table diag-table is-pick', lead: true, fitCells: true, items,
        columns: [{ key: 'address', title: 'Adresse', sample: '15.15.255' }, { key: 'product', title: 'Produkt', sample: 'Dimmer 4fach (D-4)' }, { key: 'progress', title: 'Fortschritt', minWidth: 330 }],
        row: ([address, product, item]) => ({ tr: el('tr', address === '1.1.7' ? 'selected' : ''), lead: pickCell(address, address !== '1.1.5' && address !== '1.1.13', address === '1.1.13'),
          cells: { address, product, progress: rowProgress(item) ?? '' } }) });
      const head = host.querySelector('thead th.lead');
      const all = el('input', 'ui-checkbox', { type: 'checkbox', 'aria-label': 'Alle wählen oder abwählen' });
      all.indeterminate = true;
      head?.append(el('span', 'pick-box', {}, all));
      force(host.querySelector('tbody tr:not(.selected)'), 'hover');
      body.append(sample('Auswahlspalte (.is-pick, z. B. Aufgaben unter „Erweitert“; Kopf-Kästchen unbestimmt; 1.1.13 gesperrt), Fortschritt: ohne Eintrag · wartet · Schritt 1 läuft · Schritt 2 läuft · fertig · Fehler · übersprungen · abgebrochen · fertig mit Hinweis (gelb)', frame('', 'width:760px', host)));
    } },

  { name: 'topology-tree', bereich: 'tabellen-baeume', doku: 'tabellen-baeume/topologie-baum.md', title: 'Topologie-Baum', css: 'src/shared/design/components/topology-tree.css', api: 'topology-tree.js: createTopologyTree(host, { nodes, selected, expanded, onSelect, onToggle, onDrop, menu, onMenu }) → { update, closeMenu, destroy }',
    intro: 'Zeilen 24 px, 7 px je Ebene: Suchordner gelb mit Zähler, Bereich blau, Linie grün, Geräte „1.1.5 Name“ (ziehbar; das Feld `badge` setzt ein kleines Symbol hinter den Namen, hier den Favoritenstern an „Präsenzmelder Bad“), darunter die Parameterseiten; Ablageziel blau; Kontextmenü per Rechtsklick. Dieselbe Komponente zeigt in der Gebäude-Ansicht die Wurzel (das Projekt), Orte mit Symbol je Art/Nutzung (ziehbar) und Schaltschränke, dazu Funktionen (Symbol und Farbe je Typ) mit ihren Gruppenadressen und die Wurzel „Gewerke“; Kontextmenüs können Untermenüs haben („Funktionen hinzufügen ▸“).',
    build(body) {
      const host = el('div', 'project-panel-body', { style: 'width:298px' });
      const pages = [{ key: 'page:d1:a', label: 'Allgemein', icon: 'file-outline' }, { key: 'page:d1:b', label: 'Kanal A', icon: 'file-outline' }];
      const nodes = [
        { key: 'search', label: 'Suchordner', icon: 'folder', iconCls: 'is-folder', collapsible: true, kids: [{ key: 'none', label: 'Keiner Linie zugewiesen', icon: 'folder', iconCls: 'is-folder', count: 1, drop: true,
          kids: [{ key: 'dev:d3', label: 'Präsenzmelder Bad', ...DEVICE_ICON_PROPS, badge: 'star' }] },
          { key: 'dlreq', label: 'Programmieren notwendig', title: 'Geräte, die noch nicht vollständig programmiert sind', icon: 'folder', iconCls: 'is-folder', count: 1, mirror: true },
          { key: 'sfolder:s1', label: 'Alle Dimmer', icon: 'folder-search', iconCls: 'is-folder', count: 1 }] },
        { key: 'line:1.0', label: '1.0 TP Hauptlinie', icon: 'lan', iconCls: 'is-tp', drop: true, kids: [
          { key: 'line:1.1', label: '1.1 TP Linie', icon: 'lan', iconCls: 'is-tp', drop: true, kids: [
            { key: 'dev:d1', label: '1.1.1 Dimmaktor Flur', ...DEVICE_ICON_PROPS, drag: 'd1', kids: pages },
            { key: 'dev:d2', label: '1.1.2 Logikmodul', ...DEVICE_ICON_PROPS, drag: 'd2', kids: [{ key: 'page:d2:a', label: 'Allgemein' }] },
            { key: 'dev:d4', label: '1.1.3 IP-Router', title: '1.1.3 IP-Router\nbelegt zusätzlich 2 Adressen: 1.1.240–1.1.241', icon: DEVICE_ICON_PROPS.icon, iconCls: `${DEVICE_ICON_PROPS.iconCls} ${PA_MARK_CLS}`, drag: 'd4', kids: [
              { key: 'tunnel:d4:0', label: '1.1.240 Tunnel 1', ...tunnelIconProps(false) }, { key: 'tunnel:d4:1', label: '1.1.241 Tunnel 2', ...tunnelIconProps(false) }] },
            { key: 'dev:d5', label: '1.1.4 IP-Router (gesichert)', title: '1.1.4 IP-Router (gesichert)\nbelegt zusätzlich 2 Adressen: 1.1.242–1.1.243', ...secureBadgeProps({ icon: DEVICE_ICON_PROPS.icon, iconCls: `${DEVICE_ICON_PROPS.iconCls} ${PA_MARK_CLS}` }), drag: 'd5' }] },
          { key: 'line:1.2', label: '1.2 Linie (IP)', icon: 'lan', iconCls: 'is-ip', drop: true }] },
      ];
      nodes[1] = { key: 'line:0.0', label: '0.0 IP Backbone', icon: 'lan', iconCls: 'is-ip', drop: true, kids: [nodes[1]] };
      const menu = (n) => (n.key === 'line:1.0'
        ? [{ action: 'add-line', icon: 'plus', label: 'Linien hinzufügen' }, { action: 'add', icon: 'plus', label: 'Geräte hinzufügen' },
          { action: 'rename', icon: 'pencil-outline', label: 'Umbenennen' },
          { action: 'remove', icon: 'close', label: 'Löschen', disabled: true, title: 'Enthält 2 Geräte – nur leere Bereiche können gelöscht werden.' }]
        : [{ action: 'open', icon: 'folder-open-outline', label: 'Öffnen' }, { action: 'rename', icon: 'pencil-outline', label: 'Umbenennen' }, { action: 'remove', icon: 'close', label: 'Löschen' }]);
      const open = new Set(['none', 'line:1.0', 'line:1.1', 'dev:d1']);
      createTopologyTree(host, { nodes, selected: 'dev:d1', expanded: open, menu });
      host.querySelector('[data-key="line:1.2"]').classList.add('is-drop-target');
      force(host.querySelector('[data-key="page:d1:b"]'), 'hover');
      const menuHost = el('div', 'project-panel-body', { style: 'width:250px;height:160px' });
      const menuTree = createTopologyTree(menuHost, { nodes, selected: 'line:1.0', expanded: new Set(['line:1.0']), menu });
      const menuFrame = frame('sg-fixed', 'width:298px;height:160px', menuHost);
      body.append(row(
        sample('Gerät 1.1.1 gewählt und aufgeklappt (Seiten), Linie 1.2 als Ablageziel, Seite unter der Maus; Geräte sind ziehbar (draggable, Zeiger normal)', frame('', '', host)),
        sample('Kontextmenü (Abbild des geöffneten Menüs) am Bereich 1.0: Einträge mit Symbol, „Löschen“ gesperrt (Tooltip: Begründung), „Umbenennen“ unter der Maus', menuFrame)));
      const { B, d } = buildingsDemo({ kind: 'space', space: 'kueche' });
      const SFdemo = createProjectSearchFolders({ api: { searchFolders: {} }, setStatus() {}, ask() {}, YES_NO_SAFE: [], rowsOf: () => [], kidsOf: () => [], gaStyle: () => 'ThreeLevel', nav() {}, changed() {} });
      const bNodes = B.treeNodes(d).map((n) => (n.key === 'search'
        ? { ...n, collapsible: true, kids: [...n.kids, { key: 'sfolder:s1', label: 'Beleuchtung', icon: 'folder-search', iconCls: 'is-folder', count: 1, mirror: true,
          kids: [{ key: 'dev:d1', label: '1.1.7 Präsenzmelder Bad', ...DEVICE_ICON_PROPS, drag: 'd1' }] }] } : n));
      const bMenu = (n) => SFdemo.menu(n) ?? B.menu(d, n) ?? [];
      const bHost = el('div', 'project-panel-body', { style: 'width:298px' });
      createTopologyTree(bHost, { nodes: bNodes, selected: 'space:kueche', menu: bMenu,
        expanded: new Set(['search', 'sfolder:s1', 'space:haus', 'space:eg', 'space:technik', 'space:vt']) });
      bHost.querySelector('[data-key="space:og"]').classList.add('is-drop-target');
      force(bHost.querySelector('[data-key="space:garage"]'), 'hover');
      const bMenuHost = el('div', 'project-panel-body', { style: 'width:250px;height:230px' });
      const bMenuTree = createTopologyTree(bMenuHost, { nodes: bNodes, selected: 'space:haus', menu: bMenu, expanded: new Set(['space:haus']) });
      const bMenuFrame = frame('sg-fixed', 'width:298px;height:230px', bMenuHost);
      body.append(row(
        sample('Gebäude-Baum: Suchordner „Keinem Raum zugewiesen“ (Zähler, Ablageziel für Geräte) und ein eigener Suchordner „Beleuchtung“ (Inhalt Geräte (Gebäude), Symbol folder-search, Zähler, aufgeklappt mit seinem Treffer – der steht zugleich unter „Keinem Raum zugewiesen“), Wurzel = Projekt „Wohnhaus“, Haus, Etagen, Räume mit Symbol je Nutzung, Schaltschrank unter seinem Raum; Raum „Küche“ gewählt, „Obergeschoss“ als Ablageziel (Ort ziehbar), „Garage“ unter der Maus', frame('', '', bHost)),
        sample('Kontextmenü am Gebäude „Haus“ (Abbild): „<Typen> hinzufügen“ je erlaubter Art, „Umbenennen“, „Löschen“; „Etagen hinzufügen“ unter der Maus', bMenuFrame)));
      const closedHost = el('div', 'project-panel-body', { style: 'width:298px' });
      createTopologyTree(closedHost, { nodes, selected: 'line:1.0', expanded: new Set(['search:closed', 'line:1.0']), menu });
      body.append(row(sample('Einklappbare Wurzel „Suchordner“ zugeklappt (Chevron rechts; Pfeil x 1, Symbol x 19, Text x 40 wie die Linie 1.0 darunter); aufgeklappt zeigen sie die Bäume oben (Kinder eine Ebene tiefer)', frame('', '', closedHost))));
      const fNodes = [
        { key: 'space:wohnen', label: 'Wohnen', icon: 'door', iconCls: 'is-space-room', drop: true, kids: [
          { key: 'func:f1', label: 'Deckenlicht', ...functionIcon('FT-1'), kids: [{ key: 'fga:f1:g1', label: '1/1/1 Wohnen schalten', icon: 'view-grid-outline', iconCls: 'is-ga' }] },
          { key: 'func:f2', label: 'Rollladen', ...functionIcon('FT-7') },
          { key: 'func:f3', label: 'Heizung', ...functionIcon('FT-9') },
          { key: 'func:f4', label: 'Steckdose', ...functionIcon('FT-10') },
          { key: 'func:f5', label: 'Eigene Funktion', ...functionIcon('FT-0') }] },
        { key: 'trades', label: 'Gewerke', ...TRADE_ICON, kids: [{ key: 'trade:t1', label: 'Elektro', ...TRADE_ICON }] },
      ];
      const fMenu = (n) => (n.key === 'space:wohnen'
        ? [{ icon: 'plus', label: 'Funktionen hinzufügen', items: [['FT-0', 'Benutzerdefiniert'], ['FT-1', 'Licht schalten'], ['FT-7', 'Sonnenschutz'], ['FT-9', 'Heizung (stetige Stellgröße)'], ['FT-10', 'Steckdose schalten']]
          .map(([ft, label]) => ({ action: `add:func:${ft}`, ...functionIcon(ft), label })) },
        { action: 'rename', icon: 'pencil-outline', label: 'Umbenennen' }, { action: 'remove', icon: 'close', label: 'Löschen' }]
        : []);
      const fHost = el('div', 'project-panel-body', { style: 'width:298px' });
      createTopologyTree(fHost, { nodes: fNodes, selected: 'func:f1', menu: fMenu, expanded: new Set(['space:wohnen', 'func:f1', 'trades']) });
      force(fHost.querySelector('[data-key="trade:t1"]'), 'hover');
      const fMenuHost = el('div', 'project-panel-body', { style: 'width:250px;height:190px' });
      const fMenuTree = createTopologyTree(fMenuHost, { nodes: fNodes, selected: 'space:wohnen', menu: fMenu, expanded: new Set(['space:wohnen']) });
      const fMenuFrame = frame('sg-fixed', 'width:298px;height:190px', fMenuHost);
      body.append(row(
        sample('Funktionen und Gewerke: Raum „Wohnen“ mit Funktionen je Typ (Licht, Sonnenschutz, Heizung, Steckdose, benutzerdefiniert – Farbe je Typ) und der Gruppenadresse unter „Deckenlicht“ (rot); Wurzel „Gewerke“ mit „Elektro“ (Werkzeug grau)', frame('', '', fHost)),
        sample('Kontextmenü mit Untermenü (Abbild): „Funktionen hinzufügen ▸“ geöffnet (hinterlegt, Pfeil rechts), Untermenü bündig rechts daneben, „Licht schalten“ unter der Maus', fMenuFrame)));
      const gaMenu = (n) => (n.key === 'fga:f1:g1'
        ? [{ header: true, icon: 'view-grid-outline', iconCls: 'is-ga', label: '1/1/1 Wohnen schalten' }, { separator: true },
          { action: 'open', icon: 'folder-open-outline', label: 'Öffnen' }, { action: 'split', icon: 'dock-right', label: 'Im zweiten Panel öffnen' }, { separator: true },
          { action: 'send', icon: 'send-outline', label: 'Sendend setzen' }, { action: 'remove', icon: 'link-variant-off', label: 'Trennen' }, { action: 'copy', icon: 'content-copy', label: 'Kopieren' }]
        : []);
      const gaMenuHost = el('div', 'project-panel-body', { style: 'width:250px;height:165px' });
      const gaMenuTree = createTopologyTree(gaMenuHost, { nodes: fNodes, selected: 'func:f1', menu: gaMenu, expanded: new Set(['space:wohnen', 'func:f1']) });
      const gaMenuFrame = frame('sg-fixed', 'width:298px;height:165px', gaMenuHost);
      body.append(row(sample('Kontextmenü mit Kopfzeile (Abbild): Symbol und Adresse + Name gedämpft, nicht anklickbar, darunter Trennlinie; „Öffnen“ unter der Maus', gaMenuFrame)));
      function subMenuImage(tree, hostEl, key, frameEl, at, hoverIdx) {
        hostEl.querySelector(`[data-key="${key}"]`).dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 0, clientY: 0 }));
        const main = document.querySelector('body > .topology-menu');
        if (!main) return;
        main.querySelector('.has-sub')?.click();
        const sub = document.querySelector('body > .topology-menu.is-sub');
        const mr = main.getBoundingClientRect();
        const sr = sub?.getBoundingClientRect();
        const copies = [main, sub].filter(Boolean).map((m) => m.cloneNode(true));
        tree.closeMenu();
        copies[0].style.left = `${at[0]}px`;
        copies[0].style.top = `${at[1]}px`;
        if (sub) {
          copies[1].style.left = `${at[0] + Math.round(sr.left - mr.left)}px`;
          copies[1].style.top = `${at[1] + Math.round(sr.top - mr.top)}px`;
          if (hoverIdx != null) force(copies[1].querySelectorAll('.topology-menu-item')[hoverIdx], 'hover');
        }
        frameEl.append(...copies);
      }
      return () => {
        menuImage(menuTree, menuHost, 'line:1.0', menuFrame, [120, 30], 2);
        menuImage(bMenuTree, bMenuHost, 'space:haus', bMenuFrame, [120, 30], 1);
        subMenuImage(fMenuTree, fMenuHost, 'space:wohnen', fMenuFrame, [20, 30], 1);
        menuImage(gaMenuTree, gaMenuHost, 'fga:f1:g1', gaMenuFrame, [20, 30], 0);
      };
    } },

];

import { el } from '../../shared/ui/dom.js';
import { createProjectPrepare } from '../../shared/ui/project-prepare.js';
import { DEVICE_ICON, DEVICE_ICON_PROPS } from '../../shared/ui/device-icon.js';
import { slotName, slotIconProps } from '../../shared/ui/tunnel-slot.js';
import { createDialog } from '../../shared/ui/dialog.js';
import { createProjectBar } from '../../shared/ui/project-bar.js';
import { createProjectWindow } from '../../shared/ui/project-window.js';
import { createTopologyTree } from '../../shared/ui/topology-tree.js';
import { createToolMenu } from '../../shared/ui/tool-menu.js';
import { createLinkDialog } from '../../shared/ui/link-dialog.js';
import { functionIcon, TRADE_ICON } from '../../shared/ui/project-functions.js';
import { createColumnTable } from '../../shared/ui/column-table.js';
import { force, sample, frame, row, splitBtn, buildingsDemo, KO_DEMO_COLUMNS, koDemoRow } from './helfer.js';

export const SECTIONS_PROJEKT = [
  { name: 'project-bar', bereich: 'projekt', doku: 'projekt/projektleiste.md', title: 'Projektleiste', css: 'src/shared/design/components/project-bar.css', api: 'project-bar.js: createProjectBar(toolbar, props) → { nav, fixed, split, shareBtn, update, destroy }; split-button.js: createSplitButton(props); Klappmenü tool-menu.js: createToolMenu() → { open, close, isOpen, destroy }',
    intro: 'In der Werkzeugleiste (hinter den globalen Zurück/Vor-Knöpfen, siehe Abschnitt „Werkzeugleiste“): Pfadleiste (Bereich blau, Linie grün, aktuelles Segment fett) und am rechten Ende der feste Teilungsknopf „Geteilte Ansicht“ mit ▾ (gedrückt = zweites Panel offen; Klappmenü Aus / Horizontal (Panel unten) / Vertikal (Panel rechts) mit Häkchen am gewählten Eintrag, Nutzerwunsch 2026-10-20). Kein Hinzufügen/Löschen – das bieten die Kontextmenüs von Baum und Tabellen (Nutzervorgabe 2026-10-20). Dazu das Klappmenü (tool-menu.js) in ETS6-Optik, genutzt von der Teilung, der Panel-Auswahl und dem Suchverlauf.',
    build(body) {
      const bar = (props) => {
        const tb = el('div', 'shell-toolbar', {}, el('span', 'spacer'));
        createProjectBar(tb, props);
        return tb;
      };
      const crumbs = [{ label: 'Wohnhaus', icon: 'home-city-outline', hash: '#' }, { label: '1.0 TP Hauptlinie', icon: 'lan', iconCls: 'is-tp', hash: '#' },
        { label: '1.1 IP Linie', icon: 'lan', iconCls: 'is-ip', hash: '#' }, { label: '1.2 Funklinie', icon: 'lan', iconCls: 'is-rf', hash: '#' }, { label: '1.1.5 Dimmaktor Flur', ...DEVICE_ICON_PROPS }];
      const first = bar({ crumbs, split: false });
      force(first.querySelectorAll('.project-crumb')[1], 'hover');
      const { B, d } = buildingsDemo({ kind: 'space', space: 'kueche' });
      const roomBar = bar({ crumbs: B.crumbs(d), split: false });
      const readOnlyBar = bar({ crumbs: crumbs.slice(0, 2), split: false, readOnly: true, program: { disabled: true, title: '' }, onShare: () => {} });
      const splitBar = bar({ crumbs: crumbs.slice(0, 3), split: true });
      force(splitBar.querySelector('[data-action="split"]'), 'hover');
      const splitVBar = bar({ crumbs: crumbs.slice(0, 3), split: true, splitDir: 'v' });
      const menuSplit = splitBtn({ on: true, dir: 'v', commands: [{ kind: 'swap', label: 'Ansichten vertauschen', icon: 'swap-horizontal', title: 'links ↔ rechts' }] });
      const splitMenuFrame = frame('sg-wide sg-fixed', 'height:190px', el('div', 'shell-toolbar', {}, el('span', 'toolbar-context', { text: 'Projekt' }), el('span', 'tool-sep'), menuSplit.element));
      const anchor = el('button', 'tool-btn', { type: 'button' }, el('span', 'mdi mdi-chevron-down'), el('span', '', { text: 'Klappmenü' }));
      const menuFrame = frame('sg-wide sg-fixed', 'height:212px', el('div', 'shell-toolbar', {}, anchor));
      body.append(el('div', 'sg-col', {},
        sample('Gerät gewählt: Segment unter der Maus; „Geteilte Ansicht“ fest rechts', frame('sg-wide', '', first)),
        sample('Projekt gewählt: nur das Projekt im Pfad', frame('sg-wide', '', bar({ crumbs: crumbs.slice(0, 1), split: false }))),
        sample('Gebäude-Ansicht, Raum „Küche“ gewählt: Pfad mit Orts-Symbolen', frame('sg-wide', '', roomBar)),
        sample('Lesemodus (Projekt wird in einem anderen Fenster bearbeitet): Plakette „Lesemodus“ (`.project-readonly-mark`, Symbol eye-outline) hinter dem Pfad, Knopf „Bearbeitung übernehmen“ (`.project-takeover`) links vor „Programmieren“', frame('sg-wide', '', readOnlyBar)),
        sample('„Geteilte Ansicht“ eingeschaltet (gedrückt, horizontal) und unter der Maus', frame('sg-wide', '', splitBar)),
        sample('„Geteilte Ansicht“ vertikal eingeschaltet (gedrückt, Symbol view-agenda-outline gedreht)', frame('sg-wide', '', splitVBar)),
        sample('Klappmenü der Teilung offen (Abbild des echten Menüs unter dem Hauptknopf): Häkchen-Spalte 16 px, „Vertikal (nebeneinander)“ gewählt (Häkchen, halbfett), „Horizontal“ unter der Maus; unter der Trennlinie der Befehl „Ansichten vertauschen“ ohne Häkchen; Pfeilteil offen', splitMenuFrame),
        sample('Klappmenü (tool-menu.js, Abbild des echten Menüs direkt unter dem Knopf, linksbündig): Einträge 32 px mit Symbol in Art-Farbe, zweiter unter der Maus', menuFrame)));
      return () => {
        menuSplit.drop.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }));
        const sm = document.querySelector('body > .tool-menu-split');
        if (sm) {
          const sr = menuSplit.button.getBoundingClientRect();
          const sf = splitMenuFrame.getBoundingClientRect();
          const sc = sm.cloneNode(true);
          menuSplit.drop.click();
          sc.style.left = `${Math.round(sr.left - sf.left - splitMenuFrame.clientLeft)}px`;
          sc.style.top = `${Math.round(sr.bottom - sf.top - splitMenuFrame.clientTop)}px`;
          force(sc.querySelectorAll('.tool-menu-item')[1], 'hover');
          menuSplit.drop.classList.add('is-open');
          splitMenuFrame.append(sc);
        }
        const menu = createToolMenu();
        const items = B.addFor(buildingsDemo({ kind: 'space', space: 'haus' }).d).menu;
        menu.open({ items, anchor, owner: anchor, onPick: () => {} });
        const m = document.querySelector('body > .tool-menu');
        if (!m) { menu.destroy(); return; }
        const r = anchor.getBoundingClientRect();
        const f = menuFrame.getBoundingClientRect();
        const copy = m.cloneNode(true);
        menu.destroy();
        copy.style.left = `${Math.round(r.left - f.left - menuFrame.clientLeft)}px`;
        copy.style.top = `${Math.round(r.bottom - f.top - menuFrame.clientTop)}px`;
        force(copy.querySelectorAll('.tool-menu-item')[1], 'hover');
        menuFrame.append(copy);
      };
    } },

  { name: 'project-window', bereich: 'projekt', doku: 'projekt/projektfenster.md', title: 'Projektfenster', css: 'src/shared/design/components/project-window.css', api: 'project-window.js: createProjectWindow(host, props) → { upper, lower, tree, deviceSlot, update, destroy }; je Panel project-pane.js: createProjectPane(host, props) → { panel, head, tree, deviceSlot, catTreeSlot, catalogSlot, update, destroy }; Klappmenü tool-menu.js',
    intro: 'Je Panel links der Baum (Gebäude | Topologie | Gruppenadressen | Projektkatalog-Navigation; beim Globalen Katalog dessen Herstellerbaum), Mitte Reiter mit Suchfeld und Tabelle (Spalten wie ETS6), Ablageziel beim Ziehen blau. Panel-Auswahl im Kopf als Klappmenü über die ganze Kopfbreite (Symbol, Text, Pfeil rechts; Gebäude, Topologie, Gruppenadressen, Projektkatalog, Globaler Katalog). Mit „Geteilte Ansicht“ ein zweites Panel: horizontal (untereinander, ETS6 „Panels horizontal aufteilen“) unten mit Trenner 12 px über die ganze Breite, vertikal (nebeneinander, lowerDir \'v\') rechts mit senkrechtem Trenner 12 px über die ganze Höhe, jedes Panel mindestens 400 px breit; das aktive Panel hat wie in der ETS6 keine eigene Markierung.',
    build(body) {
      const devices = [
        { id: 'd1', address: '1.1.1', room: '', description: 'Flur', app: 'Dimmer 1.2', manufacturer: 'OpenKNX', order: 'OAM-DIM4', product: 'Dimmermodul 4fach', name: 'Dimmaktor Flur' },
        { id: 'd2', address: '1.1.2', room: '', description: '', app: 'Logikmodul 4.3', manufacturer: 'OpenKNX', order: 'OAM-LOG', product: 'Logikmodul', name: 'Logik' },
      ];
      const nodes = [
        { key: 'search', label: 'Suchordner', icon: 'folder', iconCls: 'is-folder', kids: [{ key: 'none', label: 'Keiner Linie zugewiesen', icon: 'folder', iconCls: 'is-folder', count: 0, drop: true },
          { key: 'dlreq', label: 'Programmieren notwendig', title: 'Geräte, die noch nicht vollständig programmiert sind', icon: 'folder', iconCls: 'is-folder', count: 3, mirror: true },
          { key: 'sfolder:s1', label: 'Alle Dimmer', icon: 'folder-search', iconCls: 'is-folder', count: 2 }] },
        { key: 'line:0.0', label: '0.0 IP Backbone', icon: 'lan', iconCls: 'is-ip', drop: true, kids: [
          { key: 'line:1.0', label: '1.0 TP Hauptlinie', icon: 'lan', iconCls: 'is-tp', drop: true, kids: [{ key: 'line:1.1', label: '1.1 TP Linie', icon: 'lan', iconCls: 'is-tp', drop: true, kids: [{ key: 'tunnel:d1:0', label: `1.1.- ${slotName({ bus: 0 }, 0)}`, ...slotIconProps({ bus: 0 }) }, { key: 'tunnel:d1:1', label: `1.1.- ${slotName({}, 1)}`, ...slotIconProps({}) }] }, { key: 'line:1.2', label: '1.2 Funklinie (RF)', icon: 'lan', iconCls: 'is-rf', drop: true }] }] },
      ];
      const tables = el('div', 'sg-flex', { style: 'height:240px' });
      const wins = [];
      wins.push(createProjectWindow(tables, { panel: 'topology', devices, deviceSel: 'd1', tree: { nodes, selected: 'line:1.1', expanded: new Set(['line:1.0', 'line:1.1']) } }));
      const catalog = el('div', 'sg-flex', { style: 'height:200px' });
      const entries = [
        { id: 'e1', name: 'Dimmermodul 4fach', version: '1.2', manufacturer: 'OpenKNX', file: 'dimmer.knxprod', source: 'globaler Katalog', used: '1 Gerät', usedBy: 1, global: 'Ja', inGlobal: true, removeReason: 'Entfernen: Wird von 1 Gerät verwendet …' },
        { id: 'e2', name: 'Logikmodul', version: '4.3', manufacturer: 'OpenKNX', file: 'logik.knxprod', source: 'Datei', used: 'ungenutzt', usedBy: 0, global: 'Nein', inGlobal: false },
      ];
      wins.push(createProjectWindow(catalog, { panel: 'catalog', entries, entrySel: 'e2', tree: { nodes: [] } }));
      tables.querySelector('.project-devices-list').classList.add('is-drop-target');
      const lineRows = [
        { key: '1.1', address: '1.1', name: 'Außenlinie', description: 'Garten und Garage', medium: 'TP', devices: 12 },
        { key: '1.2', address: '1.2', name: 'Obergeschoss', description: '', medium: 'TP', devices: 7 },
        { key: '1.3', address: '1.3', name: 'Funk', description: 'Funkgeräte', medium: 'RF', devices: 0 },
      ];
      const areaRows = [
        { key: '1.0', address: '1.0', name: 'TP Hauptlinie', description: '', medium: 'TP', devices: 19, icon: 'lan', iconCls: 'is-tp' },
        { key: '2.0', address: '2.0', name: 'Nebengebäude', description: '', medium: 'TP', devices: 3, icon: 'lan', iconCls: 'is-tp' },
        { key: '0.1', address: '0.1', name: '', description: '', medium: 'IP', devices: 0 },
      ];
      const tabs = (lines) => [{ key: 'lines', label: lines, icon: lines === 'Bereiche' ? 'lan' : 'transit-connection-variant' }, { key: 'devices', label: 'Geräte', icon: DEVICE_ICON }];
      const lineWin = (props) => {
        const h = el('div', 'sg-flex', { style: 'height:150px' });
        wins.push(createProjectWindow(h, { panel: 'topology', devices, tree: { nodes, selected: 'line:1.0', expanded: new Set(['line:1.0']) }, center: 'lines', ...props }));
        return h;
      };
      const linesArea = lineWin({ centerTabs: tabs('Linien'), lines: lineRows, lineSel: '1.2' });
      const linesBackbone = lineWin({ centerTabs: tabs('Bereiche'), lines: areaRows, lineSel: '1.0' });
      const devicesTab = lineWin({ centerTabs: tabs('Linien'), lines: lineRows, center: 'devices', deviceSel: 'd1' });
      const statusDevices = [
        { id: 's1', address: '1.1.1', description: 'alle geladen', app: 'Dimmer 1.2', manufacturer: 'OpenKNX', order: 'OAM-DIM4', product: 'Dimmermodul 4fach', loaded: { address: true, application: true, parameters: true, groups: true, config: true }, secureCommissioning: true },
        { id: 's2', address: '1.1.2', description: 'keiner geladen', app: 'Logikmodul 4.3', manufacturer: 'OpenKNX', order: 'OAM-LOG', product: 'Logikmodul', loaded: {} },
        { id: 's3', address: '1.1.3', description: 'nur Adresse', app: 'Logikmodul 4.3', manufacturer: 'OpenKNX', order: 'OAM-LOG', product: 'Logikmodul', loaded: { address: true } },
        { id: 's4', address: '1.1.4', description: 'ohne Gruppenadressen', app: 'Dimmer 1.2', manufacturer: 'OpenKNX', order: 'OAM-DIM4', product: 'Dimmermodul 4fach', loaded: { address: true, application: true, parameters: true, config: true } },
      ];
      const statusWin = lineWin({ centerTabs: tabs('Linien'), lines: lineRows, center: 'devices', devices: statusDevices, deviceSel: 's3' });
      const { B: bB, d: bD } = buildingsDemo({ kind: 'space', space: 'eg' });
      const splitWin = el('div', 'sg-flex', { style: 'height:360px' });
      const gaNodes = [
        { key: 'gsearch', label: 'Suchordner', icon: 'folder', iconCls: 'is-folder', kids: [{ key: 'gunassigned', label: 'Nicht zugeordnete Adressen', icon: 'folder', iconCls: 'is-folder', count: 1 },
          { key: 'sfolder:s2', label: 'Licht', icon: 'folder-search', iconCls: 'is-folder', count: 2 }] },
        { key: 'groot', label: 'Gruppenadressen', icon: 'view-grid-outline', iconCls: 'is-ga-root', kids: [
          { key: 'ga:m0', label: '0 Allgemein', icon: 'view-grid-outline', iconCls: 'is-ga-main', kids: [
            { key: 'ga:m03', label: '0/3 Aktionen', icon: 'view-grid-outline', iconCls: 'is-ga-middle', kids: [
              { key: 'ga:g10', label: '0/3/10 Licht schalten', icon: 'view-grid-outline', iconCls: 'is-ga', dragGa: 'g10', dropCom: true },
              { key: 'ga:g11', label: '0/3/11 Licht Status', icon: 'view-grid-outline', iconCls: 'is-ga', dragGa: 'g11', dropCom: true }] }] }] },
      ];
      const gaRows = [
        { id: 'g10', address: '0/3/10', name: 'Licht schalten', description: '', central: 'Nein', dpt: '1.001 Schalten', length: '1 bit', count: '1', last: '' },
        { id: 'g11', address: '0/3/11', name: 'Licht Status', description: '', central: 'Nein', dpt: '', length: '', count: '0', last: '' },
      ];
      wins.push(createProjectWindow(splitWin, {
        panel: 'topology', devices, tree: { nodes, selected: 'line:1.1', expanded: new Set(['line:1.0']) },
        lower: { panel: 'groups', centerTabs: [{ key: 'gas', label: 'Gruppenadressen', icon: 'view-grid-outline' }], center: 'gas', gas: gaRows, gaSel: 'g10',
          tree: { nodes: gaNodes, selected: 'ga:m03', expanded: new Set(['ga:m0', 'ga:m03']) } },
        focus: 'lower', lowerHeight: 170,
      }));
      const splitVWin = el('div', 'sg-flex', { style: 'height:360px;flex:1;min-width:0' });
      wins.push(createProjectWindow(splitVWin, {
        panel: 'topology', devices, tree: { nodes, selected: 'line:1.1', expanded: new Set(['line:1.0']) },
        lower: { panel: 'groups', centerTabs: [{ key: 'gas', label: 'Gruppenadressen', icon: 'view-grid-outline' }], center: 'gas', gas: gaRows, gaSel: 'g10',
          tree: { nodes: gaNodes, selected: 'ga:m03', expanded: new Set(['ga:m0', 'ga:m03']) } },
        focus: 'lower', lowerDir: 'v', lowerWidth: 477,
      }));
      const pickerHost = el('div', 'sg-flex', { style: 'height:230px' });
      const pickerWin = createProjectWindow(pickerHost, { panel: 'groups', tree: { nodes: [] }, centerTabs: [{ key: 'gas', label: 'Gruppenadressen', icon: 'view-grid-outline' }], center: 'gas', gas: [] });
      wins.push(pickerWin);
      const pickerFrame = frame('sg-wide sg-flex sg-fixed', 'height:230px', pickerHost);
      const buildingsWin = el('div', 'sg-flex', { style: 'height:240px' });
      wins.push(createProjectWindow(buildingsWin, {
        panel: 'buildings', center: 'spaces', centerTabs: bB.centerTabs(bD), spaces: bB.spaceRows(bD), spaceSel: 'kueche',
        devices: bB.devices(bD).map((x) => ({ id: x.id, address: x.address, room: 'Haustechnik', description: '', app: '', manufacturer: 'OpenKNX', order: '', product: '', name: x.name })),
        tree: { nodes: bB.treeNodes(bD), selected: 'space:eg', expanded: new Set(['haus', 'eg', 'technik'].map((k) => `space:${k}`)) },
      }));
      const narrowCatalog = el('div', 'sg-flex', { style: 'height:160px' });
      wins.push(createProjectWindow(narrowCatalog, { panel: 'catalog', readonly: true, entries, entrySel: 'e2', tree: { nodes: [] } }));
      const funcWin = el('div', 'sg-flex', { style: 'height:150px' });
      wins.push(createProjectWindow(funcWin, {
        panel: 'buildings', center: 'funcs', funcSel: 'f1',
        centerTabs: [{ key: 'devices', label: 'Geräte', icon: DEVICE_ICON }, { key: 'funcs', label: 'Funktionen', icon: 'square-root' }],
        funcs: [{ id: 'f1', name: 'Deckenlicht', description: '', number: '1', ...functionIcon('FT-1') }, { id: 'f2', name: 'Rollladen', description: 'Süd', number: '2', ...functionIcon('FT-7') },
          { id: 'f3', name: 'Heizung', description: '', number: '3', ...functionIcon('FT-9') }],
        tree: { nodes: bB.treeNodes(bD), selected: 'space:eg', expanded: new Set(['haus', 'eg'].map((k) => `space:${k}`)) },
      }));
      const tradeWin = el('div', 'sg-flex', { style: 'height:150px' });
      wins.push(createProjectWindow(tradeWin, {
        panel: 'buildings', center: 'trades', tradeSel: 't1',
        centerTabs: [{ key: 'devices', label: 'Geräte', icon: DEVICE_ICON }, { key: 'trades', label: 'Gewerke', icon: 'tools' }],
        trades: [{ id: 't1', name: 'Elektro', description: '', number: '1', ...TRADE_ICON }, { id: 't2', name: 'Heizung/Sanitär', description: '', number: '2', ...TRADE_ICON }],
        tree: { nodes: bB.treeNodes(bD), selected: 'space:eg', expanded: new Set(['haus', 'eg'].map((k) => `space:${k}`)) },
      }));
      const prepareFull = el('div', 'shell-main');
      createProjectPrepare(prepareFull).update({ step: 'devices', steps: { devices: { done: 18, total: 40 } } });
      const prepareText = el('div', 'shell-main');
      createProjectPrepare(prepareText);
      body.append(el('div', 'sg-col', {},
        sample('Panel „Gebäude“: Erdgeschoss gewählt, Reiter „Gebäudeteile“ (Name mit Symbol je Nutzung, Beschreibung, Nummer) vor „Geräte“, Zeile „Küche“ gewählt', frame('sg-wide sg-flex', 'height:240px', buildingsWin)),
        sample('Ladeanzeige beim Öffnen eines Projekts (TITEL-23): `.project-prepare` belegt `.shell-main`, Ladesymbol + Text, Balken 240 px, Zähler „x von y Geräten“; ohne Fortschritt nur der Text', row(frame('sg-flex', 'width:420px;height:200px', prepareFull), frame('sg-flex', 'width:420px;height:200px', prepareText))),
        sample('Topologie, Linie 1.1 gewählt, Geräte-Tabelle (Zeile gewählt) als Ablageziel', frame('sg-wide sg-flex', 'height:240px', tables)),
        sample('Panel-Auswahl geöffnet: Knopf über die ganze Kopfbreite (Symbol, Text, Pfeil rechts), Klappmenü so breit wie der Knopf mit Symbol + Text je Art (Gebäude, Topologie, Gruppenadressen, Projektkatalog, Globaler Katalog), aktuelle halbfett, „Topologie“ unter der Maus', pickerFrame),
        sample('Zwei Panels (ETS6 „Panels horizontal aufteilen“): oben Topologie, unten „Gruppenadressen“ (aktiv) mit eigener Auswahl, Trenner 12 px über die ganze Breite (Linien #dddddd, Griff 40 × 2 mittig)',
          frame('sg-wide sg-flex', 'height:360px', splitWin)),
        sample('Zwei Panels vertikal (nebeneinander, lowerDir \'v\'): links Topologie, rechts „Gruppenadressen“ (aktiv), senkrechter Trenner 12 px über die ganze Höhe (Linien #dddddd links/rechts, Griff 2 × 40 mittig), Panel-Baum schrumpft vor der Mitte',
          frame('sg-wide sg-flex', 'height:360px', splitVWin)),
        sample('Bereich 1.0 gewählt: Reiter „Linien“ (aktiv, Symbol blau) | „Geräte“ (inaktiv, transparent) mit Zählern, Linien-Tabelle mit Symbol „lan“ in der Farbe des Mediums (TP grün is-tp, RF orange is-rf, IP blau is-ip), Zeile 1.2 gewählt', frame('sg-wide sg-flex', 'height:150px', linesArea)),
        sample('Backbone gewählt: Reiter „Bereiche“ | „Geräte“; Bereiche mit Symbol „lan“ in der Farbe des Mediums (is-tp), Zeile 1.0 gewählt', frame('sg-wide sg-flex', 'height:150px', linesBackbone)),
        sample('Bereich gewählt, Reiter „Geräte“ aktiv („Linien“ inaktiv)', frame('sg-wide sg-flex', 'height:150px', devicesTab)),
        sample('Geräteliste mit Statusspalte „Adr Prg Par Grp Cfg“ (device.loaded): Zeile 1 alle fünf geladen (grüner Kreis #69b14e mit weißem Pixel-Haken), Zeile 2 keiner (Strich 6 × 2 #818382), Zeile 3 nur Adr, Zeile 4 ohne Grp; Zeile 3 gewählt; Tooltip je Symbol; Spalte „Sicherheit“ ganz links: Zeile 1 mit zweifarbigem blauem Schild (--color-secure-shield-left/-right, sichere Inbetriebnahme aktiviert), die übrigen leer', frame('sg-wide sg-flex', 'height:150px', statusWin)),
        sample('Reiter „Funktionen“ (Symbol √ = mdi square-root) wie „Gebäudeteile“: Name mit Symbol je Funktionstyp (Licht, Sonnenschutz, Heizung), Beschreibung, Nummer; Zeile „Deckenlicht“ gewählt', frame('sg-wide sg-flex', 'height:150px', funcWin)),
        sample('Reiter „Gewerke“ (Wurzel „Gewerke“): Name mit Werkzeug-Symbol (grau), Beschreibung, Nummer', frame('sg-wide sg-flex', 'height:150px', tradeWin)),
        sample('Viewer-Projektkatalog (nur lesend, Mitte ≤ 760 px): Werkzeugleiste nur „In den globalen Katalog übernehmen“ (frei: „Logikmodul“ ist gewählt und liegt noch nicht im globalen Katalog) und „Alle in globalen Katalog übernehmen“ als Symbolknöpfe (Text im Tooltip); Spalte „Im globalen Katalog“', frame('', 'width:700px', narrowCatalog)),
        sample('Panel „Projektkatalog“: Navigation (Projektkatalog → Hersteller), Tabelle der Einträge mit Werkzeugleiste, ungenutzter Eintrag gewählt (Ersetzen/Entfernen möglich)', frame('sg-wide sg-flex', 'height:200px', catalog))));
      return () => {
        for (const w of wins) w.update({});
        const btn = pickerHost.querySelector('.project-panel-select');
        btn.click();
        const m = document.querySelector('body > .tool-menu-panels');
        if (!m) return;
        const r = btn.getBoundingClientRect();
        const f = pickerFrame.getBoundingClientRect();
        const copy = m.cloneNode(true);
        btn.click();
        copy.style.left = `${Math.round(r.left - f.left - pickerFrame.clientLeft)}px`;
        copy.style.top = `${Math.round(r.bottom - f.top - pickerFrame.clientTop)}px`;
        force(copy.querySelectorAll('.tool-menu-item')[1], 'hover');
        btn.classList.add('is-open');
        pickerFrame.append(copy);
      };
    } },

  { name: 'link', bereich: 'projekt', doku: 'projekt/verknuepfen.md', title: 'Verknüpfen', css: 'src/shared/design/components/link.css', api: 'link-drag.js: createLinkDrag(doc) → { start(e, { type, data, icon, iconCls }), accept(e, { selected, map, text }) → bool, active(), destroy() }, ADORNER_OFFSET · link-dialog.js: linkMessage({ kind, title, sub, text }) → Promise<bool>, createLinkDialog(host, { device, coms, gas, target | layout, placeholder, suggestions, size, tip, onClose }) → { result, element, update, destroy }, openLinkDialog(props)',
    intro: 'Kommunikationsobjekt ↔ Gruppenadresse verknüpfen wie die ETS6: graue Fahne beim Ziehen (26 px, nur Symbol, breite Fahne mit Text nur bei Alt, Zuordnungsdialog oder Verschieben/Objektreferenz), Ziel-Zeile ganz hellblau, Rückfrage und Fehlermeldung (Gerüst, Größe M, die Überschrift ist der Titel im Kopf) und der Dialog „Mit Gruppenadresse verbinden“ (Gerüst, Größe L, weiße Fläche, Felder 24 px, einzeilige Kopfzeile mit Gerät, Objekt, Funktion und Größe; Spalte „Anzahl“, Zauberstab und Namensquelle). Nur Editor (Projekte).',
    build(body) {
      const adorner = (icon, iconCls, text) => {
        const a = el('div', `link-adorner${text ? ' is-target' : ''}`, {}, el('span', `link-adorner-icon mdi mdi-${icon} ${iconCls}`.trim()), el('span', 'link-adorner-text', { text: text ?? '' }));
        a.style.position = 'static';
        return a;
      };
      const tbl = el('article', 'page page--table');
      createColumnTable(tbl, { simple: true, cls: 'data-table', columns: KO_DEMO_COLUMNS.filter((c) => ['nr', 'name', 'dpt'].includes(c.key)), items: [
        { nr: '72', name: 'Temperatur - Ausgabe', dpt: '9.001' },
        { nr: '73', name: 'Temperatur - Messwert senden (Ziel)', dpt: '9.001', cls: 'is-link-target' },
        { nr: '74', name: 'Helligkeit - Messwert senden', dpt: '9.004' },
      ], row: koDemoRow });
      const treeHost = el('div', '', { style: 'width:300px' });
      createTopologyTree(treeHost, { selected: 'a', expanded: new Set(), nodes: [{ key: 'root', label: 'Gruppenadressen', icon: 'view-grid-outline', kids: [
        { key: 'a', label: 'Beleuchtung', icon: 'view-grid-outline' }, { key: 'b', label: 'Heizung', icon: 'view-grid-outline' }] }] });
      const rows = treeHost.querySelectorAll('.topology-row');
      rows[rows.length - 1].classList.add('is-link-target');
      const message = (kind, head, sub, text) => {
        const content = [...(sub ? [el('p', 'link-msg-sub', { text: sub })] : []), el('hr', 'link-msg-rule'), el('p', 'link-msg-text', { text })];
        const buttons = kind === 'error' ? [{ label: 'OK', value: false, primary: true }] : [{ label: 'OK', value: true, primary: true }, { label: 'Abbrechen', value: false }];
        const d = createDialog(document.body, { text: '', content, title: head, kind: kind === 'error' ? 'error' : 'question', buttons });
        const copy = d.element.cloneNode(true);
        d.destroy();
        copy.classList.add('link-msg', `is-${kind}`);
        copy.setAttribute('open', '');
        copy.style.removeProperty('margin-left');
        return copy;
      };
      const gas = [
        { id: 'g1', address: '0/0/1', name: 'Temperatur Wohnzimmer', description: 'Messwert', count: 2, path: [{ text: 'Messwerte' }, { text: 'Temperatur' }] },
        { id: 'g2', address: '0/0/2', name: 'Temperatur Küche', description: '', count: 0, path: [{ text: 'Messwerte' }, { text: 'Temperatur' }] },
        { id: 'g3', address: '0/0/3', name: 'Außentemperatur', description: 'verschlüsselt', secure: true, count: 1, path: [{ text: 'Messwerte' }, { text: 'Temperatur' }] },
      ];
      const props = { device: '1.1.5 Wetterstation', coms: [{ label: '73: Temperatur - Messwert senden', number: 73, name: 'Temperatur', fn: 'Messwert senden' }], gas, size: '2 Byte', placeholder: 'Messwert senden', suggestions: { fn: 'Messwert senden', name: 'Temperatur' },
        target: { path: [{ text: 'Messwerte' }, { text: 'Temperatur' }], prefix: '0/0', parent: 'm1', used: new Set([1, 2, 3]), max: 255, free: 4 } };
      const fullProps = { ...props, target: undefined, layout: { style: 'ThreeLevel', max: 255, first: '5/0/1',
        mains: [{ id: 'm1', address: 0, name: 'Messwerte', used: new Set(), middles: [{ id: 'm1a', address: 0, name: 'Temperatur', used: new Set([1, 2, 3]) }] }] } };
      const linkShot = (choose, p = props, typedValue = null) => {
        const d = createLinkDialog(document.body, p);
        if (typedValue !== null) {
          const parts = [...d.element.querySelectorAll('.link-dialog-addr .ga-input-part')];
          if (parts.length) { typedValue.split('/').forEach((v, i) => { if (parts[i]) parts[i].value = v; }); parts[parts.length - 1].dispatchEvent(new Event('input')); }
          else { const a = d.element.querySelector('.link-dialog-addr input'); a.value = typedValue; a.dispatchEvent(new Event('input')); }
        }
        if (choose) d.element.querySelector('tr[data-ga="g2"]').click();
        const copy = d.element.cloneNode(true);
        const live = d.element.querySelectorAll('input');
        copy.querySelectorAll('input').forEach((inp, i) => { inp.value = live[i].value; if (live[i].readOnly) inp.readOnly = true; });
        d.destroy();
        copy.setAttribute('open', '');
        copy.style.position = 'static';
        copy.style.margin = '0';
        return copy;
      };
      body.append(el('div', 'sg-col', {},
        row(
          sample('Fahne ohne Ziel: nur das Symbol', frame('sg-pad', '', adorner('swap-horizontal-bold', 'is-com', ''))),
          sample('Fahne über einem Ziel: nur das Symbol (Gruppenadresse), kein Text', frame('sg-pad', '', adorner('view-grid-outline', 'is-ga', ''))),
          sample('Fahne mit Text (Alt): „Mit ausgewählten Objekten verbinden“', frame('sg-pad', '', adorner('swap-horizontal-bold', 'is-com', 'Mit ausgewählten Objekten verbinden'))),
          sample('Fahne mit Zuordnungsdialog: „Mehrere zuordnen – öffnet den Zuordnungsdialog“', frame('sg-pad', '', adorner('swap-horizontal', 'is-com', 'Mehrere zuordnen – öffnet den Zuordnungsdialog')))),
        row(
          sample('Ziel-Zeile in der Tabelle: ganz hellblau, ohne Rahmen', frame('', 'width:520px;overflow:auto', tbl)),
          sample('Ziel-Zeile im Baum', frame('sg-pad', '', treeHost))),
        sample('Rückfrage: abweichende Objektgrößen – „OK“ primär', frame('sg-scrim', '', message('question', 'Mit Gruppenadresse verbinden', '0/0/1 GA',
          'Eine oder mehrere Gruppenadressen haben vom Kommunikationsobjekt abweichende Objektgrößen. Klicken Sie auf OK, um den Datentyp des Kommunikationsobjekts für die Gruppenadressen zu übernehmen. Andernfalls klicken Sie auf Abbrechen.'))),
        sample('Fehlermeldung: Validierung fehlgeschlagen – nur „OK“', frame('sg-scrim', '', message('error', 'Validierung fehlgeschlagen', 'Gruppenadresse „0/0/1 GA“ mit „Temperatur (Messwert senden)“ verbunden.',
          'Die Gruppenadresse „0/0/1 GA“ konnte nicht mit dem Kommunikationsobjekt „73: Temperatur - Messwert senden“ verbunden werden. Objektgröße ist unterschiedlich.'))),
        sample('Dialog „Mit Gruppenadresse verbinden“: neue Gruppenadresse 0/0/4 (Name leer → Platzhalter), „Erstellen & Verbinden“', frame('sg-scrim', '', linkShot(false))),
        sample('Dialog mit gewählter vorhandener Gruppenadresse: Felder nur Anzeige, „Verbinden“', frame('sg-scrim', '', linkShot(true))),
        sample('Dialog mit vollständiger Adresse in Teilfeldern (.is-full, ga-input): 0/0/4 gültig, Pfad der vorhandenen Gruppen', frame('sg-scrim', '', linkShot(false, fullProps, '0/0/4'))),
        sample('Dialog mit vollständiger Adresse: 0/0/2 vergeben → .is-invalid, Meldung, Knopf gesperrt', frame('sg-scrim', '', linkShot(false, fullProps, '0/0/2'))),
        sample('Dialog mit vollständiger Adresse: 5/0/1 mit fehlenden Gruppen (werden angelegt)', frame('sg-scrim', '', linkShot(false, fullProps)))));
    } },
];

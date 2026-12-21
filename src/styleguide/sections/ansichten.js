import { el } from '../../shared/ui/dom.js';
import { renderAboutSection } from '../../shared/ui/about-section.js';
import { createUpdateAction } from '../../shared/ui/update-action.js';
import { sectionHead } from '../../shared/ui/settings-card.js';
import { navTokens, setNavTokens } from '../../shared/ui/nav-text.js';
import { createTitlebarFit } from '../../shared/ui/split-view.js';
import { createCatalogRebuildHint } from '../../shared/ui/catalog-rebuild-hint.js';
import { renderMemory } from '../../shared/ui/memory-view.js';
import { reconstructCheck, reconstructCheckDetails } from '../../shared/core/reconstruct-check.js';
import { openReconstructCheckDialog, checkTitle } from '../../shared/ui/reconstruct-check-dialog.js';
import { createCatalogView } from '../../shared/ui/catalog-view.js';
import { emptyNote } from '../../shared/ui/props-panel.js';
import { createProjectHome } from '../../shared/ui/project-home.js';
import { renderSettingsView } from '../../shared/ui/settings-view.js';
import { renderKeyringSection } from '../../shared/ui/keyring-section.js';
import { renderApduMaxSection } from '../../shared/ui/apdu-max-section.js';
import { createMasterSection } from '../../shared/ui/master-section.js';
import { createStartView } from '../../shared/ui/start-view.js';
import { createViewFrame } from '../../shared/ui/side-nav.js';
import { createPixelImage } from '../../shared/ui/pixel-image.js';
import { createSegmentSwitch } from '../../shared/ui/segment-switch.js';
import { t } from '../../shared/ui/i18n.js';
import { createColumnTable } from '../../shared/ui/column-table.js';
import { markdown } from '../../shared/core/markdown.js';
import { GRID_BLOCK, TABLE_BLOCK, COVER, createDemoCtx } from '../demo.js';
import { html, force, sample, frame, row, pageOf, node, describePage, multiDemo, toolBtn, deviceTabs, searchBox, KO_DEMO_COLUMNS, koDemoRow, updateDemoState, updateDemoStatus } from './helfer.js';

const navTitle = (parts) => { const t = el('div', 'device-title nav-text'); setNavTokens(t, navTokens(parts)); return t; };

export const SECTIONS_ANSICHTEN = [
  { name: 'device-view', bereich: 'ansichten', doku: 'ansichten/geraeteansicht.md', title: 'Geräteansicht', css: 'src/shared/design/components/device-view.css', api: 'device-view.js: showDevice, render, syncSearch',
    intro: 'Fenster aus Reiterleiste, Werkzeugleiste (33 px = 4 + 24 + 4 + Linie; Navigationstext links, Knöpfe rechtsbündig, Suchfeld ganz rechts, höchstens 280 px, schrumpft bis 120 px), Arbeitsbereich aus Baum und Inhaltsfläche (.content, Bezugsrahmen der Hervorhebung).',
    build(body, { ctx }) {
      const tree = el('div', 'tree', { role: 'tree' }, ctx.treeList(ctx.S.pages, describePage(ctx)));
      const content = el('section', 'content', {}, pageOf(ctx, node(ctx, 'PG_B_SET').children));
      const device = el('div', 'device', {},
        deviceTabs('params'),
        el('div', 'device-titlebar', {}, navTitle(['Musterseite', 'Kanal B: Schalten']), searchBox('device', '')),
        el('main', 'workspace', {}, el('aside', 'sidebar', {}, tree), el('div', 'device-main', {}, content)));
      const paramTools = () => el('span', 'param-tools', {},
        toolBtn('help-circle', 'Kontexthilfe', 'is-pressed'), toolBtn('marker', 'Änderungen hervorheben'), toolBtn('restore', 'Standardwerte'));
      const titleBar = (width, tools) => {
        const bar = el('div', 'device-titlebar', {}, navTitle(['Musterseite', 'Kanal B: Schalten', 'Einstellungen']), tools, searchBox('device', ''));
        createTitlebarFit(bar);
        return frame('', `width:${width}px`, bar);
      };
      body.append(
        sample('Geräteansicht (Ausschnitt): Reiter, Werkzeugleiste mit Suchfeld, Baum, Parameterseite', frame('sg-wide sg-flex', 'height:330px', device)),
        sample('Werkzeugleiste mit Werkzeugen der Parameteransicht und Suchfeld ganz rechts (Breite 640 px, mit Text)', titleBar(640, paramTools())),
        sample('schmale Werkzeugleiste (420 px): Werkzeuge nur mit Symbol (Text im Tooltip), Suchfeld bis 120 px geschrumpft', (() => {
          const tools = paramTools();
          const titles = ['Kontexthilfe ein-/ausblenden', 'Geänderte Parameter, Seiten und Kommunikationsobjekte gelb hervorheben', 'Alle Parameter auf Standardwerte zurücksetzen'];
          tools.querySelectorAll('.tool-btn').forEach((b, i) => { b.title = titles[i]; });
          return titleBar(420, tools);
        })()),
        sample('leere Inhaltsfläche (.empty)', frame('sg-wide', '', el('section', 'content', {}, el('p', 'empty', { text: 'Keine Parameterseite.' })))));
    } },

  { name: 'param-page', bereich: 'ansichten', doku: 'ansichten/parameterseite.md', title: 'Parameterseite', css: 'src/shared/design/components/param-page.css', api: 'param-page.js: renderParamsContent(host, area), paramEl, blockEl',
    intro: 'Basisbreite 535 px, Beschriftung 45 % auf ganze Pixel (241 px), Zeile 31 px (Steuerelement 3 px von oben), IndentLevel 8 px, Seitenabstand 10/7 px. Beschriftung, Radio-Text, Feldwerte und Einheit schwarz, Klappliste/Überschrift/Trenner #333.',
    build(body, { ctx }) {
      const main = el('section', 'content sg-auto');
      ctx.renderParamsContent(main, 'main');
      body.append(row(
        sample('Seite „Kanal A › Einstellungen“: Überschrift, Auswahl, Radio, Zahl mit Einheit, Einzug 1/2, Trennlinie, Beschriftung mit Symbol, Inline-Block (Text wie in der ETS nicht als Überschrift)', frame('', 'width:555px', main)),
        sample('Seite „Allgemein“: Text, Zahl, schreibgeschützter Wert, Info; darunter Bild (TypePicture)', frame('', 'width:555px', el('section', 'content sg-auto', {},
          pageOf(ctx, [...node(ctx, 'PG_ALLG').children, { t: 'p', ref: 'C_PIC' }]))))));
    } },

  { name: 'controls', bereich: 'ansichten', doku: 'ansichten/steuerelemente.md', title: 'Steuerelemente', css: 'src/shared/design/components/controls.css', api: 'param-page.js: controlFor(p, t, ref, id, val, ro, set), readOnlyEl',
    intro: 'Auswahl 22 px #f2f2f2/#e5e5e5, Zahl mit Spinner 22 px (Rahmen #cccccc), Kommazahl ohne Spinner, Text 24 px (#abadb3), Radio 16 px (Option 20 px hoch, Text ab Radio + 21, nebeneinander 10 px Lücke). Kein Hover an aktiven Feldern. Enumerationstexte mit allen Leerzeichen (Radio pre-wrap, Auswahlliste über keepSpaces).',
    build(body, { ctx }) {
      const refs = ['C_SEL', 'C_DD', 'C_RADIO', 'C_NUM', 'C_FLOAT', 'C_TEXT', 'C_AREA', 'C_TIME', 'C_SLIDER', 'C_CHECK', 'C_COLOR', 'C_DATE', 'C_IP', 'C_IP_BAD',
        'C_RO_NUM', 'C_RO_ENUM', 'C_RO_FLOAT', 'C_RO_CHECK', 'C_SP_RADIO', 'C_SP_SEL'];
      const list = el('section', 'content sg-auto', {}, pageOf(ctx, refs.map((ref) => ({ t: 'p', ref }))));
      const ctl = (ref, ro = false, id = `sg_${ro ? 'ro' : 'st'}_${ref}`) => {
        const prm = ctx.S.model.params[ref];
        return el('div', 'param-value', {}, ctx.controlFor(prm, ctx.S.model.types[prm.type], ref, id, ctx.S.values[ref], ro, () => {}));
      };
      const st = (caption, n) => sample(caption, frame('sg-pad', 'width:280px', n));
      const sel = ctl('C_SEL'); force(sel.querySelector('.ui-sel'), 'focus');
      const num = ctl('C_NUM'); force(num.querySelector('.ui-updown'), 'focus-within');
      const spin = ctl('C_NUM', false, 'sg_hv_C_NUM'); force(spin.querySelector('.ui-updown-up'), 'hover');
      const txt = ctl('C_TEXT'); force(txt.querySelector('input'), 'focus');
      const rad = ctl('C_RADIO'); force(rad.querySelector('input'), 'focus-visible');
      body.append(row(
        sample('alle Arten (normal) und schreibgeschützt (Access="Read": reiner Text, Kontrollkästchen leer); zuletzt Texte mit Mehrfach-Leerzeichen wie in der ETS (Klammern in einer Spalte, Auswahlliste über geschützte Leerzeichen)', frame('', 'width:555px', list)),
        el('div', 'sg-col', {},
          st('Auswahl mit Fokus (Rahmen --color-accent)', sel),
          st('Zahl mit Fokus (focus-within)', num),
          st('Spinner-Pfeil unter der Maus (dunkler)', spin),
          st('Textfeld mit Fokus', txt),
          st('Radio mit Tastaturfokus (focus-visible)', rad),
          st('deaktiviert: Auswahl', ctl('C_SEL', true)),
          st('deaktiviert: Zahl (is-disabled)', ctl('C_NUM', true)),
          st('deaktiviert: Text, Radio', el('div', '', {}, ctl('C_TEXT', true), ctl('C_RADIO', true))))));
      const mixHost = el('section', 'content', { style: 'height:480px' });
      body.append(row(sample('Mehrfachauswahl: gemeinsame Seite „Logik 2 + 3“ im Mischzustand – Text, Zahl, Kommazahl, Zeit, IP, Datum mit Platzhalter „Mehrfachauswahl“, Klappliste ohne Marke, Kontrollkästchen unbestimmt, Optionsfelder ohne Wahl, Farbe leer, Schieber mit Platzhalter, Schaltfläche gesperrt; gelb = mindestens eine Seite weicht vom Standard ab („Rückfall“ und „Anlaufzeit“ nicht)', frame('', 'width:555px', mixHost))));
      return multiDemo().page(mixHost);
    } },

  { name: 'separator', bereich: 'ansichten', doku: 'ansichten/parameterseite.md', title: 'Trenner, Überschrift, Info, Fehler', css: 'src/shared/design/components/separator.css', api: 'param-page.js: separatorEl(n)',
    intro: 'Text 26 px, Überschrift 29 px (14 px Semibold), Trennlinie 15 px (#a0a0a0 bei +7 px), Info #e9f1f7/#3e78b3 und Fehler #f0dede/#c75150 (38 px, Symbol an der ersten Zeile).',
    build(body, { ctx }) {
      const s = (id, text, hint, extra = {}) => ({ t: 'sep', id, text, hint, ...extra });
      body.append(sample('Trenner-Arten (UIHint)', frame('', 'width:555px', el('section', 'content sg-auto', {}, pageOf(ctx, [
        s('X1', 'Überschrift (Headline)', 'Headline'),
        s('X2', 'Einfacher Text ohne UIHint', 'Text'),
        s('X3', '    Text mit führenden Leerzeichen (Einrückung bleibt)', 'Text'),
        s('X4', 'Text mit Symbol', 'Text', { icon: 'information-outline' }),
        s('X5', '', 'HorizontalRuler'),
        s('X6', 'Information: einzeilig.', 'Information'),
        s('X7', 'Information über mehrere Zeilen: das Symbol bleibt an der ersten Zeile,\nder Kasten wächst mit dem Text.', 'Information'),
        s('X8', 'Fehler: Kanal ist suspendiert.', 'Error'),
      ])))));
    } },

  { name: 'grid', bereich: 'ansichten', doku: 'ansichten/parameterseite-grid-table.md', title: 'Grid und Table', css: 'src/shared/design/components/grid.css', api: 'param-page.js: blockEl(n) (Layout Grid/Table)',
    intro: 'Spalten in % von 532 px (Summe > 100 % macht breiter), Steuerelement = Spalte − 6 px, Zeilen mind. 30 px; Zeile 0 = eigene Zeile vor Zeile 1; Zeile/Spalte zu groß → letzte; Schaltfläche füllt die Zelle (4 px links, 10 px rechts).',
    build(body, { ctx }) {
      const grid = el('section', 'content sg-auto', {}, el('article', 'page', {}, el('div', 'page-body', {}, ctx.blockEl(GRID_BLOCK))));
      force(grid.querySelector('.grid-cell .btn:not(:disabled)'), 'hover');
      body.append(
        sample('Grid: Kopf in Zeile 0, zweizeiliger Text (Zeile wächst, Inhalt oben), leere CollapseIfEmpty-Zeile entfällt, Cell 9,… → letzte Zeile, Schaltflächen (unter der Maus, gesperrt, nur Symbol)', frame('', 'width:640px', grid)),
        sample('Table mit Spalten- und Zeilenköpfen', frame('', 'width:640px', el('section', 'content sg-auto', {}, el('article', 'page', {}, el('div', 'page-body', {}, ctx.blockEl(TABLE_BLOCK)))))));
    } },

  { name: 'highlight', bereich: 'ansichten', doku: 'ansichten/steuerelemente.md', title: 'Änderungen hervorheben', css: 'src/shared/design/components/highlight.css', api: 'highlight-layer.js: paintHighlights() · tree.js (is-changed)',
    intro: 'Gelb #ffffc0: Parameter mit Wert ≠ Standard als Band 28 px ab Zeilenanfang, ab 7 px bis zum rechten Rand (Ebene .hl-layer); im Baum die Beschriftung (22 px).',
    build(body) {
      const ctxH = createDemoCtx();
      ctxH.S.split.selected.params = 'PG_A_SET';
      const content = el('section', 'content', { id: 'content', style: 'height:300px' });
      body.append(row(
        sample('Parameterseite mit geänderten Werten (Betriebsart, Einschalthelligkeit, Soft-Ein)', frame('', 'width:600px', content)),
        sample('Baum: geänderte Seiten', frame('sg-flex', 'height:300px', el('aside', 'sidebar', {}, el('div', 'tree', { role: 'tree' }, ctxH.treeList(ctxH.S.pages, describePage(ctxH))))))));
      ctxH.renderParamsContent(content, 'split');
      const ko = el('article', 'page page--table');
      createColumnTable(ko, { simple: true, cls: 'data-table', columns: KO_DEMO_COLUMNS, items: [
        { nr: '1', name: 'Heartbeat (normal)', k: 'K', l: '', dpt: '1.002', changed: ['name', 'k'] },
        { nr: '10', name: 'Kanal A: Schalten (unter der Maus)', k: '', l: 'L', dpt: '1.001', changed: ['name', 'k'], hover: true },
        { nr: '12', name: 'Kanal A: Helligkeit (gewählt)', k: 'K', l: 'L', dpt: '5.001', changed: ['name', 'k', 'l'], selected: true },
      ], row: koDemoRow });
      body.append(sample('KO-Tabelle Projektgerät: geänderte Zellen (Name, Flag) · normal · unter der Maus (ohne Rahmen) · gewählt (Rahmen oben/unten/links, zwei gelbe Flag-Zellen K und L nebeneinander mit 1 px)', frame('', 'width:600px', ko)));
      return () => ctxH.paintHighlights();
    } },

  { name: 'catalog', bereich: 'ansichten', doku: 'ansichten/katalog.md', title: 'Katalog', css: 'src/shared/design/components/catalog.css', api: 'catalog-view.js: createCatalogView(host, props) → { load, render, … }',
    intro: 'Kopf 31 px + Linie, Baum 281 px, Tabellenkopf 24 px (hellblau bei Filter), Zeilen 20 px gestreift, Treffer #9fd3ff; KNX Secure als grünes Schild, sonst grau.',
    build(body) {
      const host = html(`<section class="catalog">
        <div class="cat-top">
          <div class="cat-pane-head"><span class="mdi mdi-book-open-page-variant-outline"></span><span class="cat-pane-title">Katalog</span></div>
          <div class="cat-toolbar">
            <label class="tool-btn" title="knxprod-Dateien in den Katalog importieren"><span class="mdi mdi-tray-arrow-down"></span><span>Import</span><input type="file" id="catalog-import" accept=".knxprod,.zip" multiple hidden></label>
            <button id="catalog-export" class="tool-btn" type="button" disabled title="Zum Exportieren zuerst Produkte im Katalog markieren"><span class="mdi mdi-tray-arrow-up"></span><span>Exportieren</span></button>
            <button id="catalog-open" class="tool-btn" type="button" disabled><span class="mdi mdi-tune-variant"></span><span>Öffnen</span></button>
            <button id="catalog-delete" class="tool-btn" type="button" disabled><span class="mdi mdi-delete-outline"></span><span>Entfernen</span></button>
            <span class="spacer"></span>
            <div id="catalog-searchbox" class="search-box" data-history="catalog"><input id="catalog-search" type="text" placeholder="Suchen" autocomplete="off" spellcheck="false"></div>
          </div>
        </div>
        <div class="cat-body">
          <aside class="cat-tree-pane"><div id="catalog-tree" class="cat-tree" role="tree"></div></aside>
          <section class="cat-main"><div id="catalog-list" class="cat-list"></div><p id="catalog-empty" class="empty-hint" hidden></p></section>
        </div>
        <div class="cat-bottom"><span id="catalog-count" class="catalog-count"></span></div>
      </section>`);
      const product = (id, manufacturer, name, order, appName, version, secure, path, added) => ({
        id, file: `${name}.knxprod`, manufacturer, added, size: 1048576,
        apps: [{ id: `${id}-app`, name: appName, version, secure, params: 100, coms: 10 }],
        items: [{ id: `${id}-item`, name, appId: `${id}-app`, sectionPath: path, product: { orderNumber: order }, medium: ['TP'] }],
      });
      const products = [
        product('p1', 'OpenKNX', 'Logikmodul', 'OAM-LOG', 'Logikmodul', 0x43, false, ['Logik'], '2026-09-01T10:00:00Z'),
        product('p2', 'OpenKNX', 'Sensormodul', 'OAM-SEN', 'Sensormodul', 0x31, false, ['Sensoren'], '2026-09-02T10:00:00Z'),
        product('p3', 'OpenKNX', 'Dimmermodul 4fach', 'OAM-DIM4', 'Dimmer', 0x12, true, ['Aktoren'], '2026-09-03T10:00:00Z'),
        product('p4', 'MDT', 'Tastermodul 4fach', 'BE-TA55P4', 'Taster', 0x20, true, ['Taster'], '2026-09-04T10:00:00Z'),
        product('p5', 'Zeta', 'Präsenzmodul', 'ZP-1', 'Präsenz', 0x10, false, [], '2026-09-05T10:00:00Z'),
      ];
      const api = { catalog: { list: async () => products, remove: async () => true, import: async () => [] } };
      const rebuildHint = createCatalogRebuildHint({ status: async () => ({ rebuilding: true, done: 3, total: 12 }), intervalMs: 2e9 });
      const rebuildBar = html('<section class="catalog"><div class="cat-top"><div class="cat-toolbar"><span class="spacer"></span></div></div></section>');
      rebuildBar.querySelector('.cat-toolbar').append(rebuildHint.node, html('<span class="search-box"><input class="search-field" type="text" placeholder="Suchen" aria-label="Suchen"></span>'));
      rebuildHint.check();
      const view = createCatalogView(host, { api, onOpen: () => {}, onStatus: () => {}, onSelect: () => {} });
      body.append(
        sample('Filter „modul“ (Kopf und Suchfeld gelb, Treffer markiert), Gruppe „Zeta“ zugeklappt, Zeile gewählt mit Fokus, Zeile und Spaltenkopf unter der Maus, Baumeintrag aufgeklappt und unter der Maus',
          frame('sg-wide sg-flex', 'height:300px', host)),
        sample('Hinweis „Katalog wird aktualisiert … 3 von 12“ links vom Suchfeld (.cat-rebuild: 24 px hoch, einzeilig, Ladesymbol 20 px)', frame('sg-clip', 'width:690px', rebuildBar)),
        sample('leerer Katalog (.empty-hint): eine gedämpfte Zeile', frame('sg-clip', 'width:690px;height:120px', html(`<section class="catalog"><section class="cat-main"><p class="empty-hint">Der Katalog ist leer.</p></section></section>`))));
      return async () => {
        await view.load();
        view.render();
        const input = host.querySelector('#catalog-search');
        input.value = 'modul';
        input.dispatchEvent(new Event('input'));
        host.querySelector('.cat-tree-item .cat-tree-chevron')?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
        [...host.querySelectorAll('.group-row')].find((r) => r.textContent.includes('Zeta'))?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
        const rows = host.querySelectorAll('.data-row');
        rows[1]?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
        force(host.querySelector('.data-row.selected'), 'focus');
        force(rows[2], 'hover');
        force(host.querySelectorAll('.cat-table thead th[data-key]')[2], 'hover');
        force(host.querySelectorAll('.cat-tree-item')[1], 'hover');
      };
    } },

  { name: 'memory-view', bereich: 'ansichten', doku: 'ansichten/speicher.md', title: 'Speicher', css: 'src/shared/design/components/memory-view.css', api: 'memory-view.js: renderMemory(host, model, values, state, rerender, { charset, actions, check, tools, search }), memoryCheck(ctx) · reconstruct-check-dialog.js: openReconstructCheckDialog({ result, error, model, values, title }) → { result, element, destroy } · memory-transfer.js: memoryActions(st)',
    intro: 'Kennzahlen im Kopf, Werkzeuge in der Werkzeugleiste des Bereichs (Umschaltknöpfe „Nur geschriebene“ und „Markiere Änderung“, keine eigene Suche – es gilt das Suchfeld ganz rechts in derselben Leiste, Speicherabbild „Export“ (einfacher Werkzeugknopf ohne ▾, speichert .okxmem) und „Import …“; kein „.bin speichern“; bricht bei schmalem Bereich um), Hexdump (belegt = bus-50, teilweise heller, Konflikt rot, Auswahl #c3d0dd, Cursor blau) und Tabelle; unter 1300 px Fensterbreite untereinander.',
    build(body, { ctx }) {
      const host = el('section', 'content', { style: 'height:440px' });
      const actions = { onExport: () => {}, onImport: () => {}, canImport: true, canExport: true };
      const draw = () => renderMemory(host, ctx.S.model, ctx.S.values, ctx.S.mem, draw, { actions });
      draw();
      force(host.querySelector('.mem-byte[data-b="6"]'), 'hover');
      body.append(sample('Parameter „Anlaufzeit“ gewählt (Bytes markiert), Konflikte (Kennzahl rot), Byte 6 unter der Maus, Union inaktiv grau', frame('sg-wide', '', host)));
      const checkHost = el('section', 'content', { style: 'height:120px' });
      const drawCheck = () => renderMemory(checkHost, ctx.S.model, ctx.S.values, { ...ctx.S.mem }, drawCheck, { actions, check: { app: ctx.S.model } });
      drawCheck();
      const d = openReconstructCheckDialog({ result: reconstructCheck(ctx.S.model), model: ctx.S.model, values: ctx.S.values, title: checkTitle(ctx.S.model.name), details: (u) => reconstructCheckDetails(ctx.S.model, u) });
      const copy = d.element.cloneNode(true);
      d.destroy();
      copy.setAttribute('open', '');
      copy.style.position = 'relative'; copy.style.inset = 'auto'; copy.style.margin = '0';
      body.append(sample('Entwicklermodus: Knopf „Rekonstruierbarkeit prüfen“ im Kopf', frame('sg-wide', '', checkHost)),
        sample('Dialog „Rekonstruierbarkeit von …“ (Gerüst XL, Höhe der Geräteinfo): Aussagen „Laut Analyse“ und „Laut Hersteller“, Kennzahlen, waagerecht geteilt: oben direkt unter den Kennzahlen die Liste der nicht gespeicherten Parameter mit Einfluss (Ort als Brotkrumen vor dem Namen, Zahlenspalten mit Symbol im Kopf, erste Zeile gewählt), dünne Trennlinie, unten eine Überschriftzeile „Blendet ein/aus: …“ mit gedämpfter Zählung und die vollständige Liste mit „Sichtbar bei“ – beide gerahmt wie das Telegramm-Protokoll, jede rollt für sich, Köpfe kleben; „Schließen“', frame('sg-scrim', '', copy)));
    } },

  { name: 'help-pane', bereich: 'ansichten', doku: 'ansichten/kontexthilfe.md', title: 'Kontexthilfe', css: 'src/shared/design/components/help-pane.css', api: 'help-pane.js: renderHelpPane(), helpContent() · core/markdown.js',
    intro: 'Fläche #f5f6f7, Oberkante 3 px #cccccc, Höhe ~254 px, Innenabstand 16/17 px, Überschrift 16 px normal, Text 12/16 px, Absatzabstand eine Zeile.',
    build(body) {
      const md = '# Anlaufzeit\nZeit nach einem Neustart, bevor das Gerät **Telegramme** sendet.\n\n- Wertebereich 0 … 65535 s\n- Standard 5 s\n\n> Tipp: bei vielen Geräten gestaffelt einstellen.';
      const rich = '# Überschrift 1\n## Überschrift 2\nAbsatz mit `Code` und einem [Verweis](#sg-help-pane).\n\n1. erster\n2. zweiter\n\n| Wert | Bedeutung |\n|---|---|\n| 0 | Aus |\n| 1 | Ein |\n\n```\nCodeblock\n```\n\n---\n\n> Zitat im Info-Stil';
      const pane = (content) => el('aside', 'help-pane', {},
        html('<header class="help-pane-head"><span class="mdi mdi-help-circle"></span><span class="help-pane-title">Kontexthilfe</span><button class="icon-btn" type="button"><span class="mdi mdi-close"></span></button></header>'),
        el('div', 'help-pane-body', {}, content));
      const box = (text) => { const b = el('div', 'help-body'); b.innerHTML = markdown(text); return b; };
      body.append(row(
        sample('Kontexthilfe unter der Parameterseite (Kopf ausgeblendet)', frame('', 'width:470px', pane(box(md)))),
        sample('Grundregeln .help-body (Markdown: Überschriften, Code, Liste, Tabelle, Zitat, Linie)', frame('sg-pad', 'width:470px', box(rich)))),
      sample('ohne Hilfe: Hinweis (props-empty) in der Kontexthilfe ausgeblendet', frame('', 'width:470px', (() => { const p = pane(emptyNote('Keine Hilfe in dieser Applikation')); p.style.height = '80px'; return p; })())));
    } },

  { name: 'settings-view', bereich: 'ansichten', doku: 'ansichten/einstellungen.md', title: 'Einstellungen', css: 'src/shared/design/components/settings-view.css', api: 'settings-view.js: renderSettingsView(host, ctx), loadSettings(), LANGUAGES · shell.js: Route #/settings[/<bereich>]',
    intro: 'Eigene Ansicht hinter dem Reiter „Einstellungen“ (Viewer und Editor): EINE bevorzugte Sprache (Oberfläche Deutsch/Englisch und Produktdaten), gespeichert in localStorage openknx.settings; Felder wie die Projekt-Eigenschaften.',
    build(body) {
      const view = (lang, state) => {
        const host = el('section', 'settings-host');
        renderSettingsView(host, { setStatus() {} });
        const select = host.querySelector('#settings-lang');
        host.querySelectorAll('.ui-sel[id]').forEach((s) => s.removeAttribute('id'));
        host.querySelectorAll('label[for]').forEach((l) => l.removeAttribute('for'));
        host.querySelectorAll('[data-section]').forEach((s) => s.removeAttribute('data-section'));
        if (lang) select.value = lang;
        if (state) force(select, state);
        return host;
      };
      body.append(row(
        sample('Standard „Automatisch (Sprache des Browsers)“', frame('sg-fixed', 'width:470px;height:300px', view(''))),
        sample('Gewählt „English“, Klappliste mit Fokus (Rahmen blau)', frame('sg-fixed', 'width:470px;height:300px', view('en-US', 'focus')))));
    } },

  { name: 'update-action', bereich: 'ansichten', doku: 'ansichten/update-aktion.md', title: 'Update-Aktion (Karte „OpenKNX Suite“, Startseite)', css: 'src/shared/design/components/update-action.css', api: 'update-action.js: createUpdateAction(status, { onOpen }) → { el, destroy() } · update-status.js: createUpdateStatus(client), updateAction(state, phase) → { kind, label, icon, title } oder null',
    intro: 'Textlink mit kleinem Symbol rechts in der Fußzeile der Karte „OpenKNX Suite“ in den Einstellungen und auf der Startseite der Suite (UPD-4, UPD-5; nur mit Prüfdienst der Suite). Hier die echte Karte mit festen Beispieldaten, ohne Netzabfrage (Attrappe als Client, kein Zeitgeber): Update (grüner Pfeil, halbfett) · Jetzt prüfen · Suche … (drehendes Symbol) · Aktuell (Häkchen) · Erneut prüfen (Warnfarbe, Grund im Tooltip). Die Startseite zeigt dieselbe Aktion weiß auf dem Anmeldegrund (eigene Regeln im Server, nicht Teil der Musterseite).',
    build(body) {
      const card = (state) => {
        const api = { about: async () => ({ version: state.channel === 'test' ? 'test/2026.12.01-1200' : '2026.12.01-1200', hash: '0a1b2c3' }),
          update: { state: async () => state, check: async () => ({ ...state, newer: 0, latest: null }), download: async () => state, cancel: async () => state, install: async () => state } };
        const sec = renderAboutSection({ config: { api } }, { sectionHead });
        sec.removeAttribute('data-section');
        return sec;
      };
      const current = () => {
        const action = createUpdateAction(updateDemoStatus(updateDemoState({ newer: 0, latest: null }), { check: true }), {});
        return el('div', 'sg-row', { style: 'justify-content:flex-end' }, action.el);
      };
      const base = updateDemoState();
      const shot = (caption, state) => sample(caption, frame('sg-fixed', 'width:480px', card(state)));
      body.append(
        row(shot('Update: neue Version, Tooltip „Neue Version: …“, Klick öffnet den Dialog „Update verfügbar“', base), shot('Update, Vorabversion: Marke „Vorabversion“ hinter der Version', updateDemoState({ channel: 'test', latest: { ...base.latest, version: 'test/2026.12.14-0930' } }))),
        row(shot('Jetzt prüfen: noch nichts gefunden, Tooltip „Zuletzt geprüft: …“', updateDemoState({ newer: 0, latest: null })), shot('Suche …: Prüfung läuft, ein Knoten mit drehendem Symbol', updateDemoState({ newer: 0, latest: null, checking: true }))),
        row(sample('Aktuell: nach „Jetzt prüfen“ ohne Fund (nur die Aktion; in der Karte steht sie einige Sekunden lang)', frame('sg-fixed', 'width:480px;padding:8px 12px', current())), shot('Erneut prüfen: Prüfung fehlgeschlagen, Warnfarbe, Grund im Tooltip', updateDemoState({ newer: 0, latest: null, error: 'no-connection' }))),
        row(shot('Ohne Prüfdienst (Viewer, Entwicklungsstart): Platz ausgeblendet, keine Aktion', updateDemoState({ enabled: false, channel: '', distribution: '', newer: 0, latest: null }))));
    } },

  { name: 'settings-keyring', bereich: 'ansichten', doku: 'ansichten/einstellungen-schluesselbund.md', title: 'Einstellungen: Karte „Schlüsselbund“', css: 'src/shared/design/components/settings-view.css', api: 'keyring-section.js: renderKeyringSection(ctx, { sectionHead }) · ctx.config.api.keyring (state, unlock, lock, setPassword, addInterface, setBackbone, remove, importFile, exportFile, reset)',
    intro: 'Karte im Bereich „Verbindungen“ der Einstellungen (Editor): gemeinsamer Schlüsselbund mit Tunnel-Zugängen und Backbone Key; Geheimnisse werden nie angezeigt. Zustände: kein Schlüsselbund · ohne Passwort (Warnhinweis) · gesperrt · entsperrt mit Einträgen · beschädigt (api als Attrappe).',
    build(body) {
      const sectionHead = (icon, title) => el('header', 'settings-section-head', {},
        el('span', `settings-section-icon mdi mdi-${icon}`, { 'aria-hidden': 'true' }), el('h3', 'settings-section-title', { text: title }));
      const base = { exists: true, damaged: false, protected: true, locked: false, restoredFromBak: false, backbone: null, interfaces: [] };
      const full = { ...base, backbone: { multicast: '224.0.23.12', hasKey: true }, interfaces: [
        { id: 'i1', host: '1.1.250', user: 1, tunnelIa: null, hasPassword: true, hasAuthCode: false },
        { id: 'i2', host: '1.1.250', user: 2, tunnelIa: '1.1.251', hasPassword: true, hasAuthCode: true }] };
      const card = (state, failure = null) => {
        const api = { state: async () => { if (failure) throw failure; return state; }, unlock: async () => {}, lock: async () => {}, setPassword: async () => {}, addInterface: async () => {}, setBackbone: async () => {},
          remove: async () => {}, importFile: async () => ({}), exportFile: async () => ({}), reset: async () => {} };
        const sec = renderKeyringSection({ config: { api: { keyring: api } }, setStatus() {} }, { sectionHead });
        sec.removeAttribute('data-section');
        return sec;
      };
      const shot = (caption, state) => sample(caption, frame('sg-fixed', 'width:760px', card(state)));
      body.append(
        row(shot('Kein Schlüsselbund: Hinweis, leere Tabelle, Aktionen', { ...base, exists: false, protected: false })),
        row(shot('Ohne Passwort: Warnhinweis (.is-warning), ein Zugang', { ...base, protected: false, interfaces: [full.interfaces[1]] })),
        row(shot('Gesperrt: nur Passwortfeld und „Entsperren“', { ...base, locked: true })),
        row(shot('Entsperrt: Backbone Key, Geräteverwaltung, Tunnel-Zugang; Aktionen mit „Sperren“', full)),
        row(shot('Beschädigt: Fehlerhinweis, nur „Neu beginnen“', { ...base, damaged: true, protected: false })),
        row(shot('Aus der Sicherung wiederhergestellt: zusätzlicher Warnhinweis (.is-warning) über der Tabelle', { ...base, restoredFromBak: true, interfaces: [full.interfaces[1]] })),
        row(sample('Fehler in der Karte: das Lesen des Stands scheitert, nur die Fehlerzeile (.is-error)', frame('sg-fixed', 'width:760px', card(null, new Error('Server-Antwort 500'))))));
    } },

  { name: 'settings-apdu-max', bereich: 'ansichten', doku: 'ansichten/einstellungen-apdu.md', title: 'Einstellungen: Karte „Telegrammlänge (APDU)“', css: 'src/shared/design/components/settings-view.css', api: 'apdu-max-section.js: renderApduMaxSection(ctx, { sectionHead }) · ctx.config.api.apduMax (get, set)',
    intro: 'Karte im Bereich „Verbindungen“ der Einstellungen (Editor und Devices): Zahlenfeld „Maximale APDU-Länge“ mit ✕ (setzt auf die Vorgabe 239), Hinweis darunter. Zustände: Wert ≠ 239 (✕ sichtbar) · Vorgabe 239 (✕ gesperrt, unsichtbar) · noch nicht gelesen (Feld gesperrt) · Lesefehler (api als Attrappe).',
    build(body) {
      const sectionHead = (icon, title) => el('header', 'settings-section-head', {},
        el('span', `settings-section-icon mdi mdi-${icon}`, { 'aria-hidden': 'true' }), el('h3', 'settings-section-title', { text: title }));
      const card = (get) => {
        const api = { get, set: async (n) => ({ apduMax: n }) };
        const sec = renderApduMaxSection({ config: { api: { apduMax: api } }, setStatus() {} }, { sectionHead });
        sec.removeAttribute('data-section');
        sec.querySelectorAll('[id]').forEach((n) => n.removeAttribute('id'));
        sec.querySelectorAll('label[for]').forEach((l) => l.removeAttribute('for'));
        return sec;
      };
      const shot = (caption, get) => sample(caption, frame('sg-fixed', 'width:470px', card(get)));
      body.append(
        row(shot('Wert 120: ✕ sichtbar', async () => ({ apduMax: 120 })),
          shot('Vorgabe 239: ✕ gesperrt und unsichtbar', async () => ({ apduMax: 239 }))),
        row(shot('Noch nicht gelesen: Feld und ✕ gesperrt', () => new Promise(() => {})),
          shot('Lesefehler: Feld bleibt gesperrt, Meldung in der Statuszeile', async () => { throw new Error('Server-Antwort 500'); })));
    } },

  { name: 'settings-master', bereich: 'ansichten', doku: 'ansichten/einstellungen-master.md', title: 'Einstellungen: Karte „KNX-Master“', css: 'src/shared/design/components/settings-view.css', api: 'master-section.js: createMasterSection({ api, sectionHead, errorText, showError, purpose }) → { element, reload, destroy } · api.master (list, load, upload, download, remove)',
    intro: 'Karte im Bereich „Allgemein“ der Einstellungen (Editor und Virtual, EINST-13): Tabelle nur der vorhandenen KNX-Master, Leiste „Aus Internet laden ▾“ · „Hochladen“ · „Herunterladen“ · Trenner · „Entfernen“ bündig über der Tabelle, Kontextmenü (Rechtsklick auf Zeile oder freie Fläche), Zustandsspalte mit Balken nur beim Laden. Erfolg bleibt stumm, ein Fehler wäre ein Fehlerdialog (hier als rote Zeile unter der Karte, damit die Seite nicht blockiert). Bedienbar mit API-Attrappe (kein Server): Beispiel 1 lädt nach kurzer Wartezeit, Beispiel 2 scheitert beim Laden, Beispiel 3 hat noch keinen Master, Beispiel 4 zeigt den Erklärtext für Virtual.',
    build(body) {
      const sectionHead = (icon, title) => el('header', 'settings-section-head', {},
        el('span', `settings-section-icon mdi mdi-${icon}`, { 'aria-hidden': 'true' }), el('h3', 'settings-section-title', { text: title }));
      const wait = (ms) => new Promise((r) => { setTimeout(r, ms); });
      const demoApi = (initial, { fail = false } = {}) => {
        const store = new Map([14, 20, 21, 22, 23].map((n) => [n, initial[n] ? { schema: n, present: true, ...initial[n] } : { schema: n, present: false }]));
        return {
          list: async () => ({ schemas: [...store.values()].map((x) => ({ ...x })), maxBytes: 4 * 1048576 }),
          async load(n) {
            await wait(1800);
            if (fail) throw new Error('Der Master von update.knx.org konnte nicht geladen werden (kein Internet).');
            const e = { schema: n, present: true, version: 100 + n * 7, size: 1100000 + n * 1000, fetchedAt: new Date().toISOString() };
            store.set(n, e);
            return { ...e };
          },
          async upload() { throw new Error('In der Musterseite lässt sich nichts hochladen.'); },
          async download(n) { return { blob: new Blob(['<!-- Attrappe -->'], { type: 'application/xml' }), name: `knx_master_${n}.xml` }; },
          async remove(n) { store.set(n, { schema: n, present: false }); },
        };
      };
      const card = (initial, opts = {}, purpose = 'editor') => {
        const status = el('p', 'settings-hint is-error', { hidden: '' });
        const sec = createMasterSection({ api: demoApi(initial, opts), sectionHead, purpose, showError: (text) => { status.textContent = text; status.hidden = false; } });
        sec.element.removeAttribute('data-section');
        return frame('sg-fixed', 'width:760px', sec.element, status);
      };
      const three = { 14: { version: 1747, size: 1042011, fetchedAt: '2026-10-14T09:12:00' }, 20: { version: 542, size: 1103737, fetchedAt: '2026-11-02T14:31:00' }, 21: { version: 378, size: 1106334, fetchedAt: '2026-09-18T08:05:00' } };
      body.append(
        row(sample('Drei Master vorhanden; „Aus Internet laden ▾“ oder Rechtsklick → Laden zeigt den Balken in der Zustandsspalte, Erfolg ohne Meldung', card(three))),
        row(sample('Laden scheitert (kein Internet): Fehlermeldung, der vorhandene Master bleibt', card(three, { fail: true }))),
        row(sample('Noch kein Master: leere Tabelle mit Hinweis, „Herunterladen“ und „Entfernen“ gesperrt', card({}))),
        row(sample('Erklärtext für Virtual (purpose: virtual)', card({ 23: three[20] }, {}, 'virtual'))));
    } },

  { name: 'start-view', bereich: 'ansichten', doku: 'ansichten/startseite-viewer.md', title: 'Startseite des Viewers', css: 'src/shared/design/components/start-view.css', api: 'start-view.js: createStartView(ctx) → { render(host) } · shell.js: Route #/start, Reiter „Start“',
    intro: 'Empfang im OpenKNX Viewer (Reiter „Start“ ganz vorn): Begrüßung mit Logo, zwei weiße Karten „ETS-Projekt öffnen“ (nur im Arbeitsspeicher) und „Katalog“ (im Browser gespeichert) mit Erklärungen, Knöpfen und Zahlen – kein Import von Speicherabbildern (Nutzer 2026-10-23: nur im Reiter „Speicher“ eines Geräts); die Karten stehen im Raster nebeneinander, in einem schmalen Fenster untereinander.',
    build(body) {
      const view = () => {
        const host = el('section', 'start-host');
        createStartView({
          view: 'start',
          config: { name: 'OpenKNX Viewer', api: { catalog: { list: async () => Array.from({ length: 27 }, (_, i) => ({ id: `p${i}` })) }, storage: { info: async () => ({ usage: 3 * 1048576 }) } } },
          catalog: { importFiles: async () => {} },
          openProjectPicker() {},
        }).render(host);
        return host;
      };
      const wide = view();
      force(wide.querySelector('.start-btn[data-action="catalog"]'), 'hover');
      const narrow = view();
      force(narrow.querySelector('.start-btn[data-action="open-project"]'), 'focus-visible');
      body.append(row(
        sample('breit: zwei Karten nebeneinander; „Zum Katalog“ unter der Maus, Zahlen „27 Produkte · ca. 3,0 MiB“', frame('sg-fixed sg-flex', 'width:966px;height:1010px', wide)),
        sample('schmal: Karten untereinander; „Projekt öffnen …“ mit Tastaturfokus (gepunkteter Rahmen)', frame('sg-fixed sg-flex', 'width:466px;height:1480px', narrow))));
    } },

  { name: 'side-nav', bereich: 'ansichten', doku: 'ansichten/ansichtsrahmen.md', title: 'Ansichtsrahmen mit Menü (Einstellungen, Diagnose)', css: 'src/shared/design/components/side-nav.css', api: 'side-nav.js: createViewFrame({ icon, title, items, selected, onSelect, tools, cls }) → { element, main, toolbar, select(id), destroy() }',
    intro: 'Rahmen eigener Ansichten im Format des Katalogs: Kopfzeile mit Symbol und Name der Ansicht links (Breite des Menüs) und den Werkzeugen rechts, darunter das Menü links (Zeilen wie der Katalogbaum, gewählt hinterlegt; Breite per Trenner änderbar und gemerkt) und der Inhalt rechts. Keine Überschrift im Inhalt. Klick bzw. Pfeil hoch/runter, Pos1/Ende wählen.',
    build(body) {
      const view = (icon, title, items, selected, tools = []) => {
        const f = createViewFrame({ icon, title, items, selected, tools });
        f.main.append(el('p', 'diag-empty', { text: 'Inhalt des gewählten Bereichs' }));
        return frame('sg-fixed sg-flex', 'width:620px;height:180px', f.element);
      };
      const btn = (icon, text) => el('button', 'tool-btn', { type: 'button' }, el('span', `mdi mdi-${icon}`), el('span', '', { text }));
      body.append(row(
        sample('Einstellungen: „Allgemein“ gewählt, ohne Werkzeuge', view('cog-outline', 'Einstellungen', [{ id: 'general', icon: 'cog-outline', title: 'Allgemein' }, { id: 'connections', icon: 'ethernet-cable', title: 'Verbindungen' }], 'general')),
        sample('Diagnose: „Gruppenmonitor“ mit Werkzeugen', view('stethoscope', 'Diagnose', [{ id: 'groupmonitor', icon: 'format-list-text', title: 'Gruppenmonitor' }], 'groupmonitor', [btn('play', 'Start'), btn('delete-sweep-outline', 'Leeren')]))));
    } },

  { name: 'project-home', bereich: 'ansichten', doku: 'ansichten/startseite-editor.md', title: 'Startseite', css: 'src/shared/design/components/project-home.css', api: 'project-home.js: createProjectHome(host, { projects, selected, open, onSelect, onOpen, onNew, onRename, onDelete, onImport, onExport, onShare?, onArchive?, onUnarchive?, onSnapshotCreate?, onSnapshots?, coverSrc }) → { element, update, destroy }',
    intro: 'Startseite des Editors, bewusst ohne ETS-Vorbild (Nutzervorgabe 2026-10-23): Werkzeugleiste wie die des Katalogs – links Neues Projekt, Importieren, Exportieren, Teilen (Exportieren/Teilen ohne gewählte Kachel gesperrt, der Grund steht im Tooltip), rechts Sortieren (gestylte Klappliste, gemerkt) und das normale Suchfeld mit Suchverlauf –, darunter direkt die Projekt-Kacheln (die erste Spalte beginnt auf der Linie des ersten Knopfsymbols); ins Archiv verschobene Projekte stehen unter der Überschrift „Archiv“ im selben Raster, gedämpft und mit Archiv-Symbol – nur ansehen; ohne Projekte bzw. Treffer eine gedämpfte Hinweiszeile (`.empty-hint`). Die Kacheln sind wie die der ETS6: 264 × 254 (Schatten 0 2px 5px) mit Platzhalter-Symbol oder Projektbild (264 × 170 ab der Oberkante, gefüllt und mittig beschnitten). Geöffnetes Projekt (Reiter offen): blaue Oberkante 4 px über dem Bild, geschlossen ohne – nie ein weißer Streifen. Ausgewählte Kachel (Eigenschaften, Export): normale Fläche, 1-px-Rahmen innen in Akzentblau und Schatten 0 4px 12px (bewusst nicht wie die ETS6, KACHEL-11). Ohne Projektbild: Symbol im hellblauen Kreis (104 px) auf hellblauem Verlauf, ohne Rahmen. Maus darüber: nur der stärkere Schatten (0 2px 6px), keine graue Fläche; Fokus: blaues Leuchten (0 0 8px); kombiniert gewinnt der Schatten der Maus über das Leuchten und die Auswahl (Rahmen + Schatten) über beide.',
    build(body) {
      const host = el('div', 'sg-flex', { style: 'height:660px' });
      const projects = [
        { id: 'p1', name: 'Wohnhaus', description: 'EG, OG, Garten', devices: 12, created: '2024-03-02T09:15:00Z', projectStart: '2013-11-27T21:11:48Z', modified: '2026-10-17T19:00:39Z' },
        { id: 'p2', name: 'Test', description: '', devices: 4, created: '2025-12-01T08:00:00Z', modified: '2025-12-11T18:58:08Z' },
        { id: 'p3', name: 'Garage', description: '', devices: 2, created: '2026-05-04T10:00:00Z', modified: '2026-06-01T07:30:00Z' },
        { id: 'p4', name: 'Altbau', description: '', devices: 7, created: '2022-01-10T08:00:00Z', modified: '2024-05-02T12:00:00Z', archived: true },
        { id: 'p5', name: 'Ferienhaus', description: '', devices: 5, created: '2021-06-01T08:00:00Z', modified: '2023-08-20T09:00:00Z', archived: true, encrypted: true, locked: true },
      ];
      createProjectHome(host, { projects, selected: 'p2', open: ['p1'], onShare: () => {}, onArchive: () => {}, onUnarchive: () => {}, onSnapshotCreate: () => {}, onSnapshots: () => {} });
      force(host.querySelectorAll('.project-tile')[1], 'hover');
      force(host.querySelector('.home-toolbar .tool-btn'), 'hover');
      body.append(sample('Werkzeugleiste, drei Projekte und der Abschnitt „Archiv“ mit zwei archivierten (Standardsortierung „Zuletzt geändert“): „Wohnhaus“ geöffnet (blaue Oberkante), „Test“ ausgewählt (Rahmen), „Garage“ und „Neues Projekt“ unter der Maus', frame('sg-wide sg-flex', 'height:660px', host)));
      const found = el('div', 'sg-flex', { style: 'height:360px' });
      createProjectHome(found, { projects, onShare: () => {} });
      const q = found.querySelector('.home-toolbar .search-box input');
      q.value = 'gar';
      q.dispatchEvent(new Event('input', { bubbles: true }));
      body.append(sample('ohne gewählte Kachel: „Exportieren“ und „Teilen“ gesperrt; Suche „gar“ filtert und hebt den Treffer im Namen hervor', frame('sg-wide sg-flex', 'height:360px', found)));
      const none = el('div', 'sg-flex', { style: 'height:360px' });
      createProjectHome(none, { projects: [], onShare: () => {} });
      body.append(sample('leerer Zustand ohne Projekte: eine gedämpfte Zeile „Noch keine Projekte.“ (`.empty-hint`), die Knöpfe stehen in der Werkzeugleiste', frame('sg-wide sg-flex', 'height:360px', none)));
      const miss = el('div', 'sg-flex', { style: 'height:360px' });
      createProjectHome(miss, { projects });
      const qm = miss.querySelector('.home-toolbar .search-box input');
      qm.value = 'xyz';
      qm.dispatchEvent(new Event('input', { bubbles: true }));
      body.append(sample('Suche ohne Treffer: „Keine Projekte gefunden.“', frame('sg-wide sg-flex', 'height:360px', miss)));
      const coverHost = el('div', 'sg-flex', { style: 'height:440px' });
      const covered = [
        { id: 'c1', name: 'Wohnhaus', description: '', devices: 137, created: '2026-10-20T08:35:26Z', modified: '2026-10-20T08:35:26Z', cover: true },
        { id: 'c2', name: 'Neues Wohnhaus', description: '', devices: 137, created: '2026-10-19T06:12:27Z', modified: '2026-10-19T06:12:27Z', cover: true },
        { id: 'c3', name: 'Ferienhaus', description: '', devices: 8, created: '2026-10-20T16:59:07Z', modified: '2026-10-20T16:59:07Z', cover: true, encrypted: true, locked: true },
      ];
      createProjectHome(coverHost, { projects: covered, selected: 'c2', open: ['c1', 'c3'], coverSrc: () => COVER });
      body.append(sample('mit Projektbild (4:3, gefüllt und mittig beschnitten): „Wohnhaus“ geöffnet, „Neues Wohnhaus“ geschlossen und ausgewählt, „Ferienhaus“ verschlüsselt und gesperrt',
        frame('sg-wide sg-flex', 'height:440px', coverHost)));
      const stateHost = el('div', 'sg-flex', { style: 'height:990px' });
      const st = (id, name) => ({ id, name, description: '', devices: 0, created: '2026-10-21T08:00:00Z', modified: '2026-10-21T08:00:00Z' });
      createProjectHome(stateHost, { projects: [st('s1', 'Normal'), st('s2', 'Maus darüber'), st('s3', 'Fokus'), st('s4', 'Fokus + Maus'),
        st('s5', 'Ausgewählt + Fokus'), st('s6', 'Ausgewählt + Maus'), st('s7', 'Geöffnet + Fokus'), st('s8', 'Geöffnet + Maus')], selected: 's5', open: ['s7', 's8'] });
      const stTile = (id) => stateHost.querySelector(`.project-tile[data-id="${id}"]`);
      force(stTile('s2'), 'hover'); force(stTile('s3'), 'focus'); force(stTile('s4'), 'hover focus'); force(stTile('s5'), 'focus');
      force(stTile('s7'), 'focus'); force(stTile('s8'), 'hover');
      stTile('s6').classList.add('is-selected'); force(stTile('s6'), 'hover');
      body.append(sample('Maus und Fokus: normal, Maus darüber (stärkerer Schatten, keine graue Fläche), Fokus (Leuchten), Fokus + Maus (Schatten der Maus gewinnt), ausgewählt + Fokus, ausgewählt + Maus (Rahmen + Auswahlschatten bleiben), geöffnet + Fokus, geöffnet + Maus (Akzent bleibt)',
        frame('sg-wide sg-flex', 'height:990px', stateHost)));
      return async () => {
        const imgs = [...coverHost.querySelectorAll('img.tile-cover')];
        await Promise.all(imgs.map((i) => i.decode()));
        for (let k = 0; k < 200 && coverHost.querySelectorAll('canvas.tile-cover-pixels').length < imgs.length; k++) await new Promise((r) => setTimeout(r, 10));
      };
    } },

  { name: 'symbols', bereich: 'ansichten', doku: 'ansichten/symbole.md', title: 'Symbole (Erweiterungen)', css: 'src/shared/design/components/symbols.css', api: 'editor/extensions/shared/symbols/ui/tab.js: mountSymbols(host, context, spec) → { destroy } (Reiter „Symbole“ der Erweiterungen Glastaster-Symbole und Bedienzentrale-Symbole) · pixel-image.js · segment-switch.js',
    intro: 'Reiter „Symbole“ am Gerät: Leiste (4 px rundum, Knöpfe 24 px, Trennlinie), Gruppen „Funktionsgebunden“ und „Normale Symbole“ mit gleich breiten Kacheln (Kopfzeile 24 px mit „n. Symbol“, Punkt „noch nicht übertragen“ und Kennzeichen A/B/V bzw. Personen-Symbol, Pixelbild, Funktionsname). Die Kacheln und die Leiste sind mit den Klassen und Bausteinen der Erweiterung gebaut (Pixelbild, Segmentschalter); die Bilder sind erfundene Muster, keine Herstellerbitmaps. Die Anbindung an das Gerät (Zustand, Übertragen) gibt es hier nicht.',
    build(body) {
      const SIZE = 64;
      const pattern = (kind) => {
        const g = new Uint8Array(SIZE * SIZE).fill(255);
        for (let y = 0; y < SIZE; y++) for (let x = 0; x < SIZE; x++) {
          const edge = x < 4 || y < 4 || x >= SIZE - 4 || y >= SIZE - 4;
          const on = kind === 'checker' ? ((x >> 3) + (y >> 3)) % 2 === 0
            : kind === 'cross' ? Math.abs(x - y) < 4 || Math.abs(x + y - SIZE + 1) < 4
            : kind === 'ring' ? Math.abs(Math.hypot(x - 31.5, y - 31.5) - 20) < 4
            : kind === 'bars' ? (x >> 3) % 2 === 0 && y > 12 && y < 52
            : y > 40 + Math.sin(x / 6) * 6;
          if (edge || on) g[y * SIZE + x] = edge ? 0 : kind === 'bars' ? 40 : 90;
        }
        return g;
      };
      const BADGES = { 1: 'A', 2: 'B', standard: 'V', user: '' };
      const tile = (n, kind, { badge = 1, dirty = false, name = '', selected = false, locked = false, state = '' } = {}) => {
        const dot = el('span', 'sym-tile-dot', { 'aria-hidden': 'true' });
        dot.hidden = !dirty;
        const b = el('span', `sym-tile-badge${badge === 'user' ? ' mdi mdi-account-circle-outline' : ''}`, { role: 'img', text: BADGES[badge] });
        const pic = el('span', 'sym-tile-pic', {}, createPixelImage(null, { width: SIZE, height: SIZE, gray: pattern(kind), mode: 'grow', size: 64, label: '' }).element);
        const node = el('div', `sym-tile${selected ? ' is-selected' : ''}`, { role: 'button', tabindex: '-1', 'data-slot': String(n - 1), 'data-state': dirty ? 'differs' : 'standard', 'aria-pressed': String(selected), ...(locked ? { 'aria-disabled': 'true' } : {}) },
          el('span', 'sym-tile-bar', {}, el('span', 'sym-tile-head', { text: t('{n}. Symbol', { n }) }), el('span', 'sym-tile-marks', {}, dot, b)), pic, ...(name ? [el('span', 'sym-tile-name', { text: name }) ] : []));
        if (state) force(node, state);
        return node;
      };
      const grid = (...tiles) => { const g = el('div', 'sym-grid', { role: 'group' }, ...tiles); g.style.gridTemplateColumns = 'repeat(auto-fill, 124px)'; return g; };
      const section = (label, from, to, g) => el('section', 'sym-sec', {}, el('div', 'sym-sec-head', {}, el('span', '', { text: label }), el('small', '', { text: t('Plätze {from}–{to}', { from, to }) })), g);
      body.append(el('h3', 'sg-sub', { text: 'Kachel (.sym-tile)' }),
        sample('normal (Vorlage A), unter der Maus, markiert, geändert (Punkt) mit eigenem Symbol, Sondersymbol (eigenes Bild aus dem Gerät, Vorlage B ab Werk), gesperrt (aria-disabled: nur Zeigerform, Programmierauftrag am Gerät)',
          frame('sg-wide', '', el('div', 'sym-scroll', {}, grid(
            tile(1, 'checker', { name: t('Licht') }), tile(2, 'ring', { name: t('Licht') , state: 'hover' }), tile(3, 'cross', { badge: 2, name: t('Licht'), selected: true }),
            tile(4, 'bars', { badge: 'user', dirty: true, name: t('Licht') }), tile(5, 'wave', { badge: 'standard', name: t('Licht') }), tile(6, 'ring', { locked: true, name: t('Licht') }))))));
      const named = ['Licht', 'Jalousie', 'Szene'].map((x) => t(x));
      body.append(el('h3', 'sg-sub', { text: 'Gruppen „Funktionsgebunden“ und „Normale Symbole“' }),
        sample('Gruppenkopf mit Platzbereich, Raster mit gleich breiten Kacheln',
          frame('sg-wide', '', el('div', 'sym-scroll', {},
            section(t('Funktionsgebunden'), 1, 3, grid(...named.map((x, i) => tile(i + 1, ['checker', 'bars', 'ring'][i], { name: x, selected: i === 1 })))),
            section(t('Normale Symbole'), 4, 9, grid(...[4, 5, 6, 7, 8, 9].map((n, i) => tile(n, ['cross', 'wave', 'checker', 'ring', 'bars', 'cross'][i], { badge: i === 2 ? 'user' : i % 2 ? 2 : 1, dirty: i === 2 }))))))));
      const tool = (icon, label, { menu = false, separated = false, drop = false, disabled = false } = {}) => {
        const b = el('button', `tool-btn sym-tool${menu ? ' tool-btn-menu' : ''}${drop ? ' sym-drop' : ''}${separated ? ' is-separated' : ''}`, { type: 'button', 'aria-label': label, ...(drop ? { title: label } : {}) },
          ...(icon ? [el('span', `mdi mdi-${icon}`, { 'aria-hidden': 'true' })] : []), ...(drop ? [] : [el('span', 'tool-btn-text', { text: label })]), ...(menu || drop ? [el('span', 'mdi mdi-chevron-down tool-btn-menu-chevron', { 'aria-hidden': 'true' })] : []));
        b.disabled = disabled;
        return b;
      };
      const switchOf = () => createSegmentSwitch(null, { ariaLabel: t('Ansicht'), value: 'all', segments: [{ value: 'all', label: t('Symbole'), icon: 'image-multiple-outline' }, { value: 'used', label: t('Verwendete Symbole'), icon: 'playlist-check' }] }).element;
      const bar = (extra) => el('div', 'sym-bar', {}, ...extra, tool('restore', t('Vorlage laden'), { menu: true, separated: extra.length > 0 }), tool('folder-zip-outline', t('Bibliothek'), { menu: true }),
        tool('download', t('Symbole herunterladen')), tool('upload', t('Symbole hochladen'), { disabled: true }), tool(null, t('Weitere Übertragungsarten'), { drop: true }));
      const barDrop = bar([switchOf()]);
      force(barDrop.querySelector('.sym-tool:nth-of-type(3)'), 'hover');
      body.append(el('h3', 'sg-sub', { text: 'Leiste (.sym-bar)' }),
        sample('mit Umschalter „Symbole | Verwendete Symbole“ (nur Serie .01), „Symbole herunterladen“ unter der Maus (grau), „Symbole hochladen“ gesperrt (nichts geändert, nichts gewählt)', frame('sg-wide', '', barDrop)),
        sample('ohne Umschalter (Standard laden statt Vorlage-Menü bei Geräten ohne Generationen)', frame('sg-wide', '', bar([]))));
    } },

  { name: 'logic-view', bereich: 'ansichten', doku: 'ansichten/logikviewer.md', title: 'Logikviewer', css: 'src/shared/design/components/logic-view.css', api: 'openknx-logik/ui/view.js: mount(host, context) · core/layout.js: SIZE',
    intro: 'Kanäle des Logikmoduls als Graph: Kanalknoten mit Kopf, Eingangszeilen und Ausgangszeile, GA- und KO-Knoten (240 px breit), Ankerpunkte (hohl = unverbunden, gefüllt = verbunden; ein invertierter Eingang zeigt den Überstrich) und Linien 2 px. Die Ansicht selbst hängt an Projektdaten und Host, hier steht ein statisches Muster aus denselben Klassen.',
    build(body) {
      const ns = 'http://www.w3.org/2000/svg';
      const at = (node, x, y) => { node.style.left = `${x}px`; node.style.top = `${y}px`; return node; };
      const anchor = (side, top, cls = '') => { const a = el('span', `logic-anchor is-${side}${cls ? ` ${cls}` : ''}`); a.style.top = `${top}px`; return a; };
      const rowOf = (label, name, out, ok, inv) => el('div', `logic-row${out ? ' logic-row-out' : ''}`, {}, anchor(out ? 'out' : 'in', 11, ok ? 'is-ok' : ''),
        el('span', inv ? 'logic-port is-inv' : 'logic-port', {}, inv ? el('span', 'logic-port-text', { text: label }) : label), el('span', 'logic-row-name', { text: name }));
      const channel = (chosen) => el('div', `logic-node is-channel${chosen ? ' is-chosen' : ''}`, {},
        el('div', 'logic-head', {}, el('span', 'mdi mdi-gate-and logic-head-icon logic-head-fn', { 'aria-hidden': 'true' }), el('span', 'logic-no', { text: '3' }), el('span', 'logic-name', { text: 'Flur Licht' })),
        rowOf('E1', 'Bewegung', false, true, false), rowOf('E2', 'Dunkel', false, false, true), rowOf('A', 'Licht ein', true, true, false));
      const ga = () => el('div', 'logic-node is-ga', {},
        el('span', 'logic-small-title', {}, el('span', 'mdi mdi-transit-connection-variant', { 'aria-hidden': 'true' }), el('span', 'logic-ga-addr', { text: '1/2/3' }), el('span', 'logic-small-dpt', { text: '1.001' })),
        el('span', 'logic-small-sub logic-ga-name', {}, el('span', 'logic-ga-name-text', { text: 'Flur Bewegung' })), anchor('out', 22, 'is-ok'));
      const ko = () => el('div', 'logic-node is-ko', {},
        el('span', 'logic-small-title', {}, el('span', 'mdi mdi-swap-horizontal-bold is-com', { 'aria-hidden': 'true' }), el('span', 'logic-small-no', { text: '12' }), el('span', 'logic-ko-func', { text: 'Schalten' }), el('span', 'logic-small-dpt', { text: '1.001' })),
        el('span', 'logic-small-sub', { text: 'Flur Licht' }), anchor('in', 22, 'is-ok'));
      const stage = (chosen) => {
        const lines = document.createElementNS(ns, 'svg');
        lines.setAttribute('class', 'logic-lines');
        const path = (d) => { const p = document.createElementNS(ns, 'path'); p.setAttribute('d', d); p.setAttribute('class', 'is-ok'); lines.append(p); };
        path('M240 50 C 300 50, 300 67, 360 67');
        path('M600 117 C 660 117, 660 138, 720 138');
        return el('div', 'logic-view', {}, el('div', 'logic-stage', {}, el('div', 'logic-world', {}, lines, el('div', 'logic-nodes', {}, at(ga(), 0, 28), at(channel(chosen), 360, 28), at(ko(), 720, 116)))));
      };
      body.append(row(
        sample('Graph: GA-Knoten, Kanalknoten (Eingang E2 invertiert, Ausgang verbunden), KO-Knoten', frame('', 'width:980px;height:200px;position:relative', stage(false))),
        sample('gewählter Kanal: Rand und Kopf in der Akzentfarbe', frame('', 'width:980px;height:200px;position:relative', stage(true)))));
    } },

];

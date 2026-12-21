import { el } from '../../shared/ui/dom.js';
import { navTokens, setNavTokens } from '../../shared/ui/nav-text.js';
import { createSearchBox } from '../../shared/ui/search-box.js';
import { createTabScroller } from '../../shared/ui/tab-scroller.js';
import { renderShellTabs } from '../../shared/ui/shell-tab.js';
import { createSplitter } from '../../shared/ui/splitter.js';
import { createSplitView } from '../../shared/ui/split-view.js';
import { renderMemory, releaseMemory } from '../../shared/ui/memory-view.js';
import { uiSelect } from '../../shared/ui/ui-select.js';
import { createDemoCtx } from '../demo.js';
import { createToolbarFit } from '../../shared/ui/toolbar-fit.js';
import { html, adoptCss, force, sample, frame, row, toolBtn, splitBtn, shellTab, deviceTabs } from './helfer.js';

const navTitle = (parts) => { const t = el('div', 'device-title nav-text'); setNavTokens(t, navTokens(parts)); return t; };

export const SECTIONS_LEISTEN_REITER = [
  { name: 'shell', bereich: 'leisten-reiter', doku: 'leisten-reiter/titelleiste.md', title: 'Shell und Titelleiste', css: 'src/shared/design/components/shell.css', api: 'shell-tab.js: createShellTab({ key, icon, sub, title, tip, active, cls, onClick, onClose, drag, onMenu, suffix, tooltip, state }) → Reiter · setShellTabState(node, { icon, sub, state, tip }) · renderShellTabs(scroller, list, fixedRight, { fixedLeft }) (alle Werkzeuge) · shell.js: renderTabs · tab-scroller.js: createTabScroller(host) → { strip, prev, next, render(tabs, fixedRight, { fixedLeft }), scroll(dir), reveal(), update(), destroy() } · boot.js: Name neben dem Bild-Logo',
    intro: 'Titelleiste 44 px OpenKNX-Grün; links das grüne Zeichen des Werkzeugs im weißen Kasten (24 px, 2 px Rundung, kein heller Block dahinter; jedes Werkzeug hat ein eigenes Zeichen, hier gezeigt das des Editors, das Fenster mit Baumspalte) mit dem Namen der App, erstes Wort halbfett, Rest dünn („OpenKNX Viewer“, „OpenKNX Editor“). Erster Reiter: Viewer „Start“, Editor „Projekte“ (Projektübersicht). Fenster-Reiter so breit wie ihr Text (höchstens 196 px; längere Namen werden in der Mitte gekürzt, das letzte Wort bleibt: „Sensormodul … Namen“) ab 4 px unter der Oberkante, aktiv #f5f5f5; „Einstellungen“ rechtsbündig. Drei Gruppen: feste Reiter links · Rollbereich (nur die schließbaren Reiter) · feste Reiter rechts. Zu viele Reiter: die variablen behalten ihre Breite, der Rollbereich rollt waagerecht (‹ › wie ETS6, Mausrad), die festen Reiter rollen nie mit; bei Platzmangel zeigen erst die rechten, dann die linken festen Reiter nur ihr Symbol, erst danach wird geblättert.',
    build(body) {
      const imgs = [];
      const scrollers = [];
      const titleBar = (name, tabs, fixed, fixedLeft = []) => {
        const [first, ...rest] = name.split(' ');
        const img = document.getElementById('sg-logo-img').content.firstElementChild.cloneNode(true);
        imgs.push(img);
        const bar = html('<header class="shell-title"><div class="shell-logo shell-logo--img"><span class="shell-logo-text"><strong></strong></span></div><nav class="shell-tabs" role="tablist"></nav></header>');
        const box = el('span', 'shell-logo-box');
        box.append(img);
        bar.querySelector('.shell-logo').prepend(box);
        bar.querySelector('.shell-logo-text strong').append(el('span', 'shell-logo-line1', { text: first }), ' ', el('span', 'shell-logo-line2', { text: rest.join(' ') }));
        const list = [...tabs];
        const sc = createTabScroller(bar.querySelector('.shell-tabs'), { onMove: (from, to, before) => {
          const i = list.findIndex((n) => n.dataset.dragId === from.id);
          if (i < 0 || from.id === to.id) return;
          const [n] = list.splice(i, 1);
          const j = list.findIndex((x) => x.dataset.dragId === to.id);
          list.splice(j < 0 ? list.length : j + (before ? 0 : 1), 0, n);
          renderShellTabs(sc, list, fixed, { fixedLeft });
        } });
        scrollers.push(sc);
        renderShellTabs(sc, list, fixed, { fixedLeft });
        return { bar, sc };
      };
      const cls = (node, c) => { node.classList.add(c); return node; };
      const settingsTab = (active = false) => cls(shellTab(active, 'cog-outline', 'Einstellungen', false), 'is-settings');
      const catalogTab = (cl = '') => cls(shellTab(false, 'book-open-page-variant-outline', 'Katalog', false), cl || 'is-catalog');
      const viewer = titleBar('OpenKNX Viewer', [
        shellTab(true, 'network-outline', 'Musterseite – Kanal A', true),
        force(shellTab(false, 'network-outline', 'Sensormodul mit sehr langem Namen', true), 'hover')], [settingsTab()],
      [cls(shellTab(false, 'home-outline', 'Start', false), 'is-home'), shellTab(false, 'book-open-page-variant-outline', 'Katalog', false)]).bar;
      const editor = titleBar('OpenKNX Editor', [
        shellTab(false, 'home-city-outline', 'Wohnhaus', true)], [catalogTab(), force(settingsTab(), 'hover')],
      [cls(shellTab(true, 'home-outline', 'Projekte', false), 'is-home')]).bar;
      const overflowBar = (activeIdx, hoverPrev) => {
        const tabs = ['Wohnhaus', 'Bürogebäude', 'Werkstatt', 'Ferienhaus', 'Garage', 'Lagerhalle', 'Kellerbar'].map((n, i) => shellTab(i === activeIdx, 'home-city-outline', n, true));
        const { bar, sc } = titleBar('OpenKNX Editor', tabs, [catalogTab(), settingsTab()], [cls(shellTab(false, 'home-outline', 'Projekte', false), 'is-home')]);
        if (hoverPrev) force(sc.prev, 'hover');
        return bar;
      };
      const atStart = overflowBar(-1, false);
      const atEnd = overflowBar(6, true);
      const stageBar = () => titleBar('OpenKNX Editor', [shellTab(true, 'home-city-outline', 'Wohnhaus', true), shellTab(false, 'home-city-outline', 'Werkstatt', true)],
        [catalogTab(), settingsTab()], [cls(shellTab(false, 'home-outline', 'Projekte', false), 'is-home')]).bar;
      const stateBar = titleBar('OpenKNX Gerätemanager', [shellTab(true, 'console', 'Konsole 1.1.20', true), shellTab(false, 'file-tree-outline', 'Dateien 1.1.21', true, { state: 'busy' }),
        shellTab(false, 'file-tree-outline', 'Dateien 1.1.22', true, { state: 'error' }), shellTab(false, 'console', 'Konsole (fest)', true, { drag: null })],
      [settingsTab()], [cls(shellTab(false, 'network-outline', 'Geräte', false), 'is-home'), shellTab(false, 'package-variant-closed', 'Katalog', false)]).bar;
      const subTab = (active, icon, sub, extra = {}) => shellTab(active, icon, 'Wohnhaus', true, { sub, ...extra });
      const subBar = titleBar('OpenKNX Editor', [subTab(true, 'domain', 'Gebäude'), subTab(false, 'domain', 'Gebäude, Topologie'), subTab(false, 'sitemap', 'Topologie, Gebäude'), subTab(false, 'domain', 'Gebäude, Gebäude'),
        force(subTab(false, 'domain', 'Gebäude, Topologie'), 'hover')], [catalogTab(), settingsTab()], [cls(shellTab(false, 'home-outline', 'Projekte', false), 'is-home')]).bar;
      body.append(
        sample('Viewer: Logo „OpenKNX Viewer“ · „Start“ · Katalog · aktiver Reiter · zu langer Name mit „…“ (höchstens 196 px) unter der Maus (Schließen-Kreuz sichtbar) · „Einstellungen“ rechts', frame('sg-wide', '', viewer)),
        sample('Editor: Logo „OpenKNX Editor“ · „Projekte“ (Projektübersicht, aktiv) · Katalog · Projekt · „Einstellungen“ unter der Maus', frame('sg-wide', '', editor)),
        sample('Zu viele Reiter (Fenster 900 px): Reiter behalten ihre Breite, Rollbereich abgeschnitten · 20 px · ‹ › je 32 × 30 am rechten Ende des Rollbereichs, links neben den festen rechten Reitern (Symbol) · feste Reiter links bleiben stehen; am Anfang ‹ gesperrt', frame('sg-fixed', 'width:900px', atStart)),
        sample('Ansichts-Reiter mit Untertext (immer sichtbar, auch im aktiven Reiter; ein Symbol = oberes/linkes Panel): ungeteilt aktiv „Gebäude“ · geteilt „Gebäude, Topologie“ · „Topologie, Gebäude“ (oben/links zuerst) · gleicher Baum „Gebäude, Gebäude“ · unter der Maus', frame('sg-wide', '', subBar)),
        sample('Reiter mit Ladezustand: Symbol dreht sich (busy), Warnsymbol (error) · schließbare Reiter lassen sich ziehen, außer mit drag: null', frame('sg-wide', '', stateBar)),
        sample('Zu viele Reiter, letzter Reiter aktiv (ganz in Sicht gerollt): › gesperrt, ‹ unter der Maus', frame('sg-fixed', 'width:900px', atEnd)),
        sample('Platzmangel in Stufen (Breite 800 / 700 / 600 px): erst zeigen die rechten festen Reiter nur ihr Symbol, dann auch die linken, erst dann blättert der Rollbereich (‹ › links neben den festen rechten Reitern); die festen Reiter rollen nie mit', frame('sg-fixed', 'width:800px', stageBar()), frame('sg-fixed', 'width:700px', stageBar()), frame('sg-fixed', 'width:600px', stageBar())),
        row(
          sample('Ablegefläche beim Ziehen (drop-overlay)', frame('sg-fixed', 'width:470px;height:130px', html('<div class="drop-overlay"><span class="mdi mdi-tray-arrow-down"></span> knxprod-Dateien zum Import ablegen</div>'))),
          sample('Hinweis nach „Alle Daten löschen“ (wiped)', frame('sg-clip', 'width:470px;height:250px', el('div', 'wiped', {},
            el('h1', '', { text: 'Alle Daten gelöscht' }),
            el('p', '', { text: 'Es sind keine Daten von „OpenKNX Viewer“ mehr in diesem Browser gespeichert. Du kannst dieses Fenster schließen.' }),
            el('button', 'tool-btn', { type: 'button' }, el('span', '', { text: 'Neu starten' })))))));
      adoptCss(`
        .sg-ld { position: relative; height: 100%; display: flex; flex-direction: column; align-items: center; justify-content: center; overflow: hidden;
          background: var(--color-openknx-green); color: var(--color-text-inverse); font-family: var(--font-family); font-size: var(--font-size); }
        .sg-ld .ld-logo { width: 84px; height: 84px; background: var(--color-text-inverse); border-radius: 10px; display: flex; align-items: center; justify-content: center; margin-bottom: 16px; box-shadow: 0 2px 8px rgba(0,0,0,.18); }
        .sg-ld .ld-logo img { width: 64px; height: 64px; }
        .sg-ld .ld-name { font-size: 22px; margin-bottom: 26px; }
        .sg-ld .ld-bar { width: 320px; max-width: 80%; height: 6px; border-radius: 3px; background: rgba(255,255,255,.3); overflow: hidden; }
        .sg-ld .ld-fill { height: 100%; width: 0; background: var(--color-text-inverse); border-radius: 3px; }
        .sg-ld .ld-step { margin-top: 10px; color: rgba(255,255,255,.88); min-height: 16px; text-align: center; }
        .sg-ld .ld-pct { font-variant-numeric: tabular-nums; }
        .sg-ld .ld-err { display: none; margin-top: 14px; text-align: center; max-width: 80%; }
        .sg-ld .ld-err svg { width: 20px; height: 20px; vertical-align: -4px; margin-right: 6px; fill: currentColor; }
        .sg-ld .ld-detail { margin-top: 4px; opacity: .8; }
        .sg-ld .ld-err button { display: inline-flex; align-items: center; margin-top: 10px; font: inherit; font-weight: 600; padding: 5px 16px; border: 0; border-radius: var(--radius-calendar); background: var(--color-text-inverse); color: var(--color-openknx-green-dark); cursor: pointer; }
        .sg-ld .ld-err button svg { width: 14px; height: 14px; margin: 0 5px 0 0; vertical-align: 0; flex: none; fill: currentColor; }
        .sg-ld .ld-err button:hover { background: #e8f3e7; color: #2e6a2c; }
        .sg-ld .ld-err button:active { background: #d4e8d2; color: #2e6a2c; }
        .sg-ld .ld-err button:focus-visible { outline: 2px solid var(--color-text-inverse); outline-offset: 3px; }
        .sg-ld.is-error .ld-err { display: block; }
        .sg-ld.is-error .ld-step { display: none; }
        .sg-ld.is-error .ld-fill { background: #ffd2cc; }`);
      const splash = (error) => {
        const pct = error ? 75 : 55;
        const box = html(`<div class="sg-ld${error ? ' is-error' : ''}"><div class="ld-logo"></div><div class="ld-name"><strong>OpenKNX</strong> Editor</div>
          <div class="ld-bar" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${pct}"><div class="ld-fill"></div></div>
          <div class="ld-step">Katalog … <span class="ld-pct">${pct} %</span></div>
          <div class="ld-err" role="alert"><div><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M13 13h-2V7h2m0 10h-2v-2h2M12 2A10 10 0 0 0 2 12a10 10 0 0 0 10 10 10 10 0 0 0 10-10A10 10 0 0 0 12 2z"/></svg><span class="ld-msg">Server nicht erreichbar – der Start ist gescheitert.</span></div><div class="ld-detail"></div><button type="button" class="ld-retry"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M17.65 6.35C16.2 4.9 14.21 4 12 4a8 8 0 0 0-8 8 8 8 0 0 0 8 8c3.73 0 6.84-2.55 7.73-6h-2.08A5.99 5.99 0 0 1 12 18a6 6 0 0 1-6-6 6 6 0 0 1 6-6c1.66 0 3.14.69 4.22 1.78L13 11h7V4l-2.35 2.35z"/></svg><span class="ld-retry-text">Erneut versuchen</span></button></div></div>`);
        box.querySelector('.ld-fill').style.width = `${pct}%`;
        const img = document.getElementById('sg-logo-mono').content.firstElementChild.cloneNode(true);
        img.removeAttribute('class');
        imgs.push(img);
        box.querySelector('.ld-logo').append(img);
        return box;
      };
      body.append(row(
        sample('Ladebild beim Start, läuft (Etappe „Katalog“, 55 %): grüner Grund, weißes Logo-Feld 84 px, Name 22 px, Balken 320 × 6, Schritt mit Prozentzahl', frame('sg-clip', 'width:480px;height:300px', splash(false))),
        sample('Ladebild, Fehler (.is-error): Balken hell gefärbt, Schrittzeile ausgeblendet, Meldung mit Symbol, „Erneut versuchen“', frame('sg-clip', 'width:480px;height:300px', splash(true)))));
      return async () => {
        await Promise.all(imgs.map((img) => img.decode().catch(() => {})));
        for (const sc of scrollers) { sc.update(); sc.reveal(); }
      };
    } },

  { name: 'toolbar', bereich: 'leisten-reiter', doku: 'leisten-reiter/hauptleiste.md', title: 'Werkzeugleiste und Statuszeile', css: 'src/shared/design/components/toolbar.css', api: 'shell.js: setStatus(msg, err) · split-button.js: createSplitButton(props) → { element, button, drop, update, destroy }',
    intro: 'Hauptleiste 41 px (--size-toolbar-h, 40 px + 1 px Linie --color-border) auf --color-surface-chrome, Polster 8 px (--size-toolbar-pad), Knöpfe 26 px (--size-tool-btn-h; die Leistenregel der übrigen Leisten gilt mit 33 px, Knöpfen 24 px und 4 px Rand, siehe abweichungen.md): ganz vorn Zurück/Vor (24 × 26 px), Kontext, Trenner, Auswahlfelder, Schalter (.tool-btn, buttons.css), rechts die Statuszeile. „Geteilte Ansicht“ ist ein Teilungsknopf mit ▾ (Aus / Horizontal / Vertikal, split-button.js).',
    build(body) {
      const navTools = (back, fwd) => el('span', 'nav-tools', {},
        el('button', 'nav-btn', { type: 'button', title: 'Zurück', disabled: !back }, el('span', 'mdi mdi-arrow-left')),
        el('button', 'nav-btn', { type: 'button', title: 'Vor', disabled: !fwd }, el('span', 'mdi mdi-arrow-right')));
      const bar = (context, status, error) => {
        const t = el('div', 'shell-toolbar', {}, navTools(true, false), el('span', 'toolbar-context', { text: context }), el('span', 'tool-sep'));
        const tools = el('span', 'device-tools', {},
          uiSelect('tool-select', { title: 'Sprache' }, [{ value: 'de-DE', label: 'Deutsch' }]),
          uiSelect('tool-select', { title: 'Applikation' }, [{ value: 'app', label: 'Musterseite (1 · 1.0)' }]),
          toolBtn('help-circle', 'Kontexthilfe', 'is-pressed'), toolBtn('marker', 'Änderungen hervorheben'),
          splitBtn().element, toolBtn('restore', 'Standardwerte'));
        if (context !== 'Katalog') t.append(tools);
        t.append(el('span', 'spacer'), el('span', 'status' + (error ? ' error' : ''), { text: status }));
        return t;
      };
      const navBoth = navTools(true, true);
      const navHover = navTools(true, true);
      force(navHover.querySelector('.nav-btn'), 'hover');
      body.append(
        sample('Zurück/Vor (global, ganz vorn auf jeder Seite, Navigationshistorie über alle Seiten, höchstens 50 Schritte): Anfang des Verlaufs (Zurück gesperrt) · Mitte (beide aktiv) · Zurück unter der Maus · Ende (Vor gesperrt)', frame('sg-wide', '',
          el('div', 'shell-toolbar', {}, navTools(false, true), el('span', 'toolbar-context', { text: 'Anfang' })),
          el('div', 'shell-toolbar', {}, navBoth, el('span', 'toolbar-context', { text: 'Mitte' })),
          el('div', 'shell-toolbar', {}, navHover, el('span', 'toolbar-context', { text: 'Zurück unter der Maus' })),
          el('div', 'shell-toolbar', {}, navTools(true, false), el('span', 'toolbar-context', { text: 'Ende' })))),
        sample('Geräteansicht: Kontext, Sprache/Applikation, Schalter (Kontexthilfe gedrückt, „Geteilte Ansicht“ mit ▾ aus), Statuszeile', frame('sg-wide', '', bar('Musterseite – Kanal A', 'Gespeichert.'))),
        sample('Katalog-Gerät: „Katalog“ | Gerätename (.toolbar-path) | Sprache, Applikation – der zweite Trenner (#device-tools-sep) hält 8 px Abstand beidseits (START-18) wie der feste Trenner nach dem Kontext', frame('sg-wide', '',
          el('div', 'shell-toolbar', {}, el('span', 'toolbar-context', { text: 'Katalog' }), el('span', 'tool-sep'),
            el('span', 'toolbar-context toolbar-path', { text: 'Musterseite Aktor 4fach' }),
            el('span', 'device-tools', {}, el('span', 'tool-sep', { id: 'device-tools-sep' }),
              uiSelect('tool-select', { title: 'Sprache' }, [{ value: 'de-DE', label: 'Deutsch' }]),
              uiSelect('tool-select', { title: 'Applikation' }, [{ value: 'app', label: 'Musterseite (1 · 1.0)' }])),
            el('span', 'spacer')))),
        sample('Katalog mit Fehlermeldung in der Statuszeile (status.error)', frame('sg-wide', '', bar('Katalog', 'Import fehlgeschlagen: Server nicht erreichbar.', true))),
        sample('Server-Symbol (nur Editor, ganz rechts): Ruhe (ausgegraut) · Lesen (is-read, nur der Pfeil ↓ in Akzentfarbe blinkt, Symbol bleibt grau) · Schreiben (is-write, Pfeil ↑) · nicht erreichbar (is-off, mdi-server-off, rot)', frame('sg-wide', '',
          ...[['', 'Server: keine Anfrage'], ['is-read', 'Server: Daten werden gelesen …'], ['is-write', 'Server: wird gespeichert …'], ['is-off', 'Server nicht erreichbar.']].map(([cls, tip]) =>
            el('div', 'shell-toolbar', {}, el('span', 'toolbar-context', { text: tip }), el('span', 'spacer'),
              el('span', 'server-status' + (cls ? ' ' + cls : ''), { role: 'img', title: tip, 'aria-label': tip },
                el('span', 'mdi mdi-server', { 'aria-hidden': 'true' }), el('span', 'mdi dir down mdi-arrow-down-bold', { 'aria-hidden': 'true' }),
                el('span', 'mdi dir up mdi-arrow-up-bold', { 'aria-hidden': 'true' })))))),
        sample('Verbindungsauswahl (nur Editor, rechts neben dem Trenner): verbunden (st-on, lan-connect grün) · in Benutzung (st-busy, lan-pending in Akzentfarbe) · nicht verbunden (st-idle, lan-connect grau) · gestört (st-err, lan-disconnect rot) · keine Verbindung (is-none, grau-kursiv)', frame('sg-wide', '',
          ...[['st-on', 'lan-connect', 'OpenKNX: IP-Router (Dev)', 'verbunden'], ['st-busy', 'lan-pending', 'OpenKNX: IP-Router (Dev)', 'verbunden – in Benutzung'], ['st-idle', 'lan-connect', 'OpenKNX: IP-Router (Dev)', 'nicht verbunden'],
            ['st-err', 'lan-disconnect', 'OpenKNX: IP-Router (Dev)', 'gestört'], ['is-none', 'lan-disconnect', 'Keine Verbindung', '']].map(([cls, ic, name, st]) =>
            el('div', 'shell-toolbar', {}, el('span', 'toolbar-context', { text: st || 'keine Verbindung' }), el('span', 'spacer'),
              el('span', 'connection-tools', {}, el('span', 'tool-sep', { 'aria-hidden': 'true' }),
                el('div', 'ui-sel tool-select conn-sel ' + cls, { role: 'combobox', tabindex: '0', 'aria-haspopup': 'menu', 'aria-expanded': 'false',
                  title: st ? 'Aktiv genutzte Verbindung (KNXnet/IP): ' + name + ' – ' + st : 'Noch keine KNXnet/IP-Verbindung gefunden – die Suche läuft weiter.' },
                  el('span', 'ui-sel-body', {}, el('span', 'mdi conn-ic mdi-' + ic, { 'aria-hidden': 'true' }), el('span', 'ui-sel-text', { text: name })))))))),
        sample('Verbindungsauswahl: gewählte nicht erreichbar (st-err, Name ohne Zusatz, „nicht erreichbar“ im Tooltip, Totzeit) · gesichert (Plakette has-secure-badge auf dem Symbol, 12 px, freigestellt) – auch im Klappmenü · KNX-USB-Schnittstelle (Menü usb, am Feld lan-…; nicht angesteckt st-err)', frame('sg-wide', '',
          ...[['st-err is-unreachable', 'lan-disconnect', 'Enertex KNX IP Secure Router', 'Gewählte Verbindung (KNXnet/IP): Enertex KNX IP Secure Router – zurzeit nicht erreichbar.', true],
            ['st-on', 'lan-connect', 'Enertex KNX IP Secure Router', 'Aktiv genutzte Verbindung (KNXnet/IP): Enertex KNX IP Secure Router – verbunden – Gesicherter Tunnel (KNX IP Secure)', true],
            ['st-on', 'cloud-outline', 'Fernzugang', 'Gerät über die KNX Cloud – verbunden', true], ['st-err', 'cloud-off-outline', 'Fernzugang', 'Gerät über die KNX Cloud – gestört', true],
            ['st-on', 'lan-connect', 'USB 1.1.255 · KNX USB Interface', 'Aktiv genutzte Verbindung (USB): KNX USB Interface (1.1.255) (USB) – verbunden\nIndividualadresse: 1.1.255\nHersteller: MDT technologies\nFormat: cEMI\nKNX-Bus: angeschlossen', false],
            ['st-err is-unreachable', 'lan-disconnect', 'USB 1.1.255 · KNX USB Interface', 'Gewählte Verbindung (USB): KNX USB Interface (1.1.255) (USB) – nicht angesteckt. Die Wahl bleibt, es wird keine andere Verbindung genommen.', false]].map(([cls, ic, name, tip, sec]) =>
            el('div', 'shell-toolbar', {}, el('span', 'spacer'),
              el('span', 'connection-tools', {}, el('span', 'tool-sep', { 'aria-hidden': 'true' }),
                el('div', 'ui-sel tool-select conn-sel ' + cls, { role: 'combobox', tabindex: '0', 'aria-haspopup': 'menu', 'aria-expanded': 'false', title: tip },
                  el('span', 'ui-sel-body', {}, el('span', 'mdi conn-ic mdi-' + ic + (sec ? ' has-secure-badge' : ''), { 'aria-hidden': 'true' }), el('span', 'ui-sel-text', { text: name })))))),
          el('div', 'tool-menu tool-menu-split connection-menu', { role: 'menu', style: 'position:static;display:block;width:340px' },
            ...[['radar', 'Enertex KNX IP Secure Router (10.13.4.24:3671 Udp) (Tunnel)', 'Gesicherter Tunnel (KNX IP Secure)'], ['radar', 'MDT KNX IP Interface (10.13.4.101:3671 Udp) (Tunnel)', ''],
              ['cloud-outline', 'Fernzugang (1.1.250) (Tunnel, Cloud)', 'Gesicherter Tunnel (KNX IP Secure)'], ['radar', 'vEthernet (KNX) (224.0.23.12) (Routing)', 'Gesichertes Routing (Backbone verschlüsselt)'], ['usb', 'USB 1.1.255 · KNX USB Interface', '']].map(([ic, text, tip]) =>
              el('div', 'tool-menu-item', { role: 'menuitem', ...(tip && { title: tip }) }, el('span', 'tool-menu-icon mdi mdi-' + ic + (tip ? ' has-secure-badge' : '')), el('span', '', { text })))))),
        sample('Werkzeuge des Speichers in der Werkzeugleiste (#mem-tools.param-tools: Umschaltknöpfe „Nur geschriebene“ gedrückt, „Markiere Änderung“, Export, Import …)', frame('sg-pad', '',
          el('div', 'device-titlebar', {}, navTitle(['Speicher']),
            el('span', 'param-tools', {},
              el('button', 'tool-btn is-pressed', { type: 'button', 'aria-pressed': 'true', title: 'Nur die Parameter zeigen, die die Applikation in den Speicher schreibt' }, el('span', 'mdi mdi-pencil'), el('span', '', { text: 'Nur geschriebene' })),
              el('button', 'tool-btn', { type: 'button', 'aria-pressed': 'false' }, el('span', 'mdi mdi-file-compare'), el('span', '', { text: 'Markiere Änderung' })),
              el('button', 'tool-btn', { type: 'button' }, el('span', 'mdi mdi-file-export-outline'), el('span', '', { text: 'Export' })),
              el('button', 'tool-btn', { type: 'button' }, el('span', 'mdi mdi-file-import-outline'), el('span', '', { text: 'Import …' })))))));
      const fitBtn = (icon, text, prio, title = '') => { const b = toolBtn(icon, text); b.dataset.fitPrio = String(prio); if (title) b.title = title; return b; };
      const fitBar = (width) => {
        const bar = el('div', 'cat-toolbar', {}, fitBtn('plus', 'Neues Projekt', 3, 'Ein neues Projekt anlegen'), fitBtn('tray-arrow-down', 'Importieren', 2), fitBtn('tray-arrow-up', 'Exportieren', 1),
          fitBtn('share-variant-outline', 'Projekt teilen', 0, 'Projekt für den Support teilen'), el('span', 'spacer'), html('<div class="search-box"><input type="text" placeholder="Suchen" aria-label="Suchen"></div>'));
        createSearchBox(bar.querySelector('.search-box'), { history: false });
        createToolbarFit(bar);
        return frame('sg-fit', `width:${width}px`, el('div', 'cat-top', {}, bar));
      };
      const devicesBar = (width) => {
        const tools = el('span', 'device-tools', {}, fitBtn('usb-port', 'Remote-USB verbinden', 0, 'Im Browser eine lokale USB-Schnittstelle über Web Serial freigeben'),
          fitBtn('plus-box-outline', 'Manuelles Gerät anlegen', 1, 'Ein Gerät von Hand anlegen; es steht danach in der manuellen Liste'), el('span', 'tool-sep'),
          fitBtn('access-point-network', 'Alle PAs pingen', 0, 'Alle Geräte des Reiters über ihre Physikalische Adresse (KNX) anpingen'), fitBtn('ip-network-outline', 'Alle IPs pingen', 0, 'Alle Geräte des Reiters über ihre IP-Adresse anpingen'));
        const grow = el('span', 'view-tools-host', { style: 'flex:1 1 auto;min-width:0' });
        const t = el('div', 'shell-toolbar', { style: 'overflow:hidden' }, navTools(true, false), grow, tools,
          el('span', 'connection-tools', { style: 'flex:0 0 auto' }, el('span', 'tool-sep', { 'aria-hidden': 'true' }),
            el('div', 'ui-sel tool-select conn-sel st-on', { role: 'combobox', tabindex: '0', 'aria-haspopup': 'menu', 'aria-expanded': 'false', title: 'Aktiv genutzte Verbindung (KNXnet/IP)' },
              el('span', 'ui-sel-body', {}, el('span', 'mdi conn-ic mdi-lan-connect', { 'aria-hidden': 'true' }), el('span', 'ui-sel-text', { text: 'OpenKNX: IP-Router (Dev)' })))));
        tools.style.cssText = 'min-width:0;overflow:hidden';
        createToolbarFit(tools, { grow });
        return frame('sg-wide sg-fit-devices', `width:${width}px`, t);
      };
      const monFit = (width, { wrap = false, expand = false } = {}) => {
        const exp = fitBtn('file-export-outline', 'Export', 0, 'Telegramme exportieren');
        exp.append(el('span', 'mdi mdi-chevron-down', { 'aria-hidden': 'true' }));
        const box = el('div', 'search-box', {}, el('input', '', { type: 'text', placeholder: 'Suchen', 'aria-label': 'Suchen', autocomplete: 'off', spellcheck: 'false' }));
        createSearchBox(box, { history: false });
        const conn = el('span', 'diag-conn-host', { 'data-fit-conn': '' },
          el('div', 'ui-sel tool-select conn-sel monitor-conn-sel st-on', { role: 'combobox', tabindex: '0', 'aria-haspopup': 'menu', 'aria-expanded': 'false', 'aria-label': 'Schnittstelle', title: 'Aktiv genutzte Verbindung (KNXnet/IP): OpenKNX: IP-Router (Dev) – verbunden' },
            el('span', 'ui-sel-body', {}, el('span', 'mdi conn-ic mdi-lan-connect', { 'aria-hidden': 'true' }), el('span', 'ui-sel-text', { text: 'OpenKNX: IP-Router (Dev)' }))));
        const bar = el('div', 'cat-toolbar', {}, fitBtn('play', 'Start', 2, 'Aufzeichnung starten'), fitBtn('delete-outline', 'Leeren', 1, 'Liste leeren'), exp, el('span', 'spacer'), box, conn);
        createToolbarFit(bar, wrap ? { wrap: true } : {});
        if (expand) box.classList.add('is-expanded');
        return frame('sg-fit-mon', `width:${width}px`, el('div', 'view-frame diag-frame is-monitor', { style: 'height:auto' }, el('div', 'cat-top', {}, bar)));
      };
      const wrapBar = (width) => {
        const bar = el('div', 'cat-toolbar', {}, fitBtn('plus', 'Neues Projekt', 3, 'Ein neues Projekt anlegen'), fitBtn('tray-arrow-down', 'Importieren', 2), fitBtn('tray-arrow-up', 'Exportieren', 1),
          fitBtn('share-variant-outline', 'Projekt teilen', 0, 'Projekt für den Support teilen'), el('span', 'spacer'), html('<div class="search-box"><input type="text" placeholder="Suchen" aria-label="Suchen"></div>'));
        createSearchBox(bar.querySelector('.search-box'), { history: false });
        createToolbarFit(bar, { wrap: true });
        return frame('sg-fit-wrap', `width:${width}px`, el('div', 'cat-top', {}, bar), el('div', 'sg-wrap-below', { text: 'Inhalt darunter rückt nach', style: 'padding:6px 8px;color:var(--color-text-muted)' }));
      };
      body.append(
        sample('Schrumpfende Knopfleiste (toolbar-fit.js, BED-40) in fünf Breiten (700 · 580 · 500 · 430 · 380 px; wie weit eine Breite reicht, hängt von der Schrift ab – „Neues Projekt“ als höchste Priorität behält den Text, solange er passt; schmaler als alle Symbole samt Suchfeld – rund 370 px – ist der Mindestplatz, das Suchfeld der Katalogleiste schrumpft nicht): Text, solange er passt; schmaler verliert zuerst „Projekt teilen“ (Priorität 0) den Text, dann „Exportieren“, „Importieren“, zuletzt „Neues Projekt“ (Name im Tooltip und aria-label)', frame('sg-pad', '',
          ...[700, 580, 500, 430, 380].map(fitBar))),
        sample('Werkzeugleiste „Geräte“ des Gerätemanagers (DEV-14.12) in drei Breiten (1100 · 640 · 520 px): Text, solange er passt; schmaler zuerst Remote-USB und die Pings nur Symbol, „Manuelles Gerät anlegen“ behält den Text am längsten; die Verbindungsauswahl bleibt ganz', frame('sg-pad', '',
          ...[1100, 640, 520].map(devicesBar))),
        sample('Sehr schmale Leiste eines Diagnose-Monitors (BED-40.9, echter Baustein, Breiten 560 · 420 · 340 · 300 · 228 · 220 · 212 px, Leiste ohne Seitenmenü): Texte weg (Priorität 0 Export, 1 Leeren, 2 Start), Suchfeld und Verbindungswahl auf Mindestbreite, dann die Verbindungswahl nur Symbol + Pfeil (is-fit-conn, 44 px, Name im Tooltip und aria-label), das Suchfeld als Lupe (is-fit-search, 33 px), zuletzt die Menüpfeile weg (is-fit-nochev, hier ab 220 px); in allen Breiten ragt nichts heraus. Die Breite je Stufe hängt von der Schrift ab', frame('sg-pad', '',
          ...[560, 420, 340, 300, 228, 220, 212].map((w) => monFit(w)))),
        sample('Lupe aufgeklappt (BED-40.10): Klick, Tab oder Strg+F auf die Lupe legt das Feld über die ganze Leiste (4 px Rand rundum, Rahmen in Akzentfarbe), mit Kreuz, Zusammensteller und ▾; Esc bei leerem Feld oder Fokus außerhalb klappt zu', frame('sg-pad', '', monFit(250, { expand: true }))),
        sample('Umbruch in eine zweite Zeile (BED-40.9/40.11, Option wrap): reicht auch die Lupe nicht, bricht die Leiste um – jede Zeile 4 + 24 + 4 px, der Behälter wächst mit, der Inhalt darunter rückt nach (Katalogleiste, Ansichtsrahmen, Bereichsleiste; nicht in festen Behältern wie dem Gerätemanager); Katalogleiste 150 px, Monitor 190 px', frame('sg-pad', '',
          ...[150].map(wrapBar), monFit(190, { wrap: true }))));
    } },

  { name: 'tabs', bereich: 'leisten-reiter', doku: 'leisten-reiter/reiterleisten.md', title: 'Geräte-Reiter mit Badges', css: 'src/shared/design/components/tabs.css', api: 'device-tab-bar.js: createDeviceTabBar(nav, props) → { nav, update, sync, setBadge, buttons, destroy } (oben und unten) · tab-fit.js',
    intro: 'Leiste 31 px #f5f6f7 + Linie #dddddd; aktiver Reiter 28 px #fbfbfb mit Rahmen, unten offen; Symbol 16 px (aktiv #0c4b9d), Zähler-Badge #dddddd.',
    build(body) {
      body.append(
        sample('Parameter aktiv, „Kanäle“ unter der Maus (keine Hover-Regel – unverändert wie in der ETS6), Badges (das Suchfeld steht seit Issue #81 in der Werkzeugleiste darunter, siehe „Geräteansicht“)', frame('sg-wide', '', deviceTabs('params', { hover: 'channels' }))),
        sample('KOs aktiv im inaktiven Bereich der geteilten Ansicht (is-inactive-area): Symbol grau statt blau', frame('sg-wide', '', deviceTabs('coms', { inactiveArea: true }))),
        sample('Badge leer → ausgeblendet (tab-badge:empty)', frame('sg-wide', '', (() => { const n = deviceTabs('memory'); n.querySelector('.tab-badge').textContent = ''; return n; })())),
        sample('Geräte-Reiterleiste 650 px (unter der früheren Schwelle von 720 px): die Reiter passen, Beschriftung und Zähler bleiben', frame('', 'width:650px', (() => {
          const n = deviceTabs('params');
          return n;
        })())),
        sample('schmale Geräte-Reiterleiste (420 px, Reiter passen nicht): nur Symbole (Beschriftung und Zähler ausgeblendet), 36 px je Reiter, Name im Tooltip (title)', frame('', 'width:420px', (() => {
          const n = deviceTabs('params');
          return n;
        })())),
        sample('schmale Reiter des zweiten Bereichs (.split-tabs, 420 px, Reiter passen nicht): nur Symbole (Zähler ausgeblendet), Name im Tooltip', frame('', 'width:420px', (() => {
          const n = deviceTabs('params', { attr: 'data-split-tab', cls: 'split-tabs', badges: { channels: '3', coms: '7' } });
          return n;
        })())));
    } },

  { name: 'channels', bereich: 'leisten-reiter', doku: 'leisten-reiter/kanaele.md', title: 'Kanäle', css: 'src/shared/design/components/channels.css', api: 'channels-table.js: renderChannelsContent(host, { state, search, rerender, onOpenPage })',
    intro: 'Tabelle Name/Beschreibung/Funktionen auf #fbfbfb, Kopf 24 px, Zeilen 20 px, neutrales Kanal-Symbol 16 px; unter der Maus #eef4fc, gewählt #dbeaff.',
    build(body, { ctx }) {
      const host = el('section', 'content', { style: 'height:110px' });
      ctx.renderChannelsContent(host, { state: { selChannel: 'CH_B' }, search: '', rerender: () => {}, onOpenPage: () => {} });
      force(host.querySelector('tbody tr'), 'hover');
      body.append(sample('Kanal A unter der Maus, Kanal B gewählt, Kanal C mit einfarbigem Emoji', frame('', 'width:690px', host)));
    } },

  { name: 'splitter', bereich: 'leisten-reiter', doku: 'leisten-reiter/splitter.md', title: 'Splitter', css: 'src/shared/design/components/splitter.css', api: 'splitter.js: createSplitter(pane, { key, edge, min, max, standard, snap, follow, followHint, onResize }) → { grip, restore, setSize, update, destroy }',
    intro: '5-px-Griff über dem Rand ohne eigenen Platz (negativer Rand); ziehen ändert die Größe (ganze Pixel), Doppelklick = Standard (gemerkt, sonst standard() bzw. CSS); snap() liefert Zielgrößen, auf die beim Ziehen im Abstand von höchstens 8 px eingerastet wird. Kanten right/left (Breite) und top (Höhe). Der Tooltip nennt bei followHint() = true zusätzlich „{Umschalt}+Ziehen: beide Trenner gemeinsam verschieben“ und „{Umschalt}+Doppelklick: Standardgröße (gemeinsam)“ (geteilte Projektansicht); mit dblTarget() nennt er statt „Standardgröße“ das Ziel des Doppelklicks (Panel-Trenner: „Größe 1:1“). Hier ist der Griff zur Anschauung blau getönt.',
    build(body) {
      const left = el('div', 'sg-pane', { style: 'width:180px', text: 'Bereich (edge right)' });
      const rowFrame = frame('sg-flex sg-grips', 'width:470px;height:120px', left, el('div', 'sg-pane sg-pane--fill', { text: 'Inhalt' }));
      const bottom = el('div', 'sg-pane', { style: 'height:70px', text: 'Bereich (edge top)' });
      const colFrame = frame('sg-flex sg-flex--col sg-grips', 'width:470px;height:160px', el('div', 'sg-pane sg-pane--fill', { text: 'Inhalt' }), bottom);
      const rightPane = el('div', 'sg-pane', { style: 'width:180px', text: 'Bereich (edge left)' });
      const leftFrame = frame('sg-flex sg-grips', 'width:470px;height:120px', el('div', 'sg-pane sg-pane--fill', { text: 'Inhalt' }), rightPane);
      body.append(row(sample('rechts vom Bereich (Baum, Eigenschaften, Katalogbaum, Hexdump)', rowFrame), sample('oben (Kontexthilfe, unterer Bereich)', colFrame),
        sample('links vom Bereich (zweiter Bereich rechts bei vertikaler Teilung, Standard halbe Breite: standard())', leftFrame)));
      createSplitter(left, { key: 'tree', edge: 'right', min: 100, max: () => 380 });
      createSplitter(rightPane, { key: 'demo-left', edge: 'left', min: 100, max: () => 380, standard: () => 180 });
      createSplitter(bottom, { key: 'help', edge: 'top', min: 40, max: () => 130 });
    } },

  { name: 'split-view', bereich: 'leisten-reiter', doku: 'leisten-reiter/geteilte-ansicht.md', title: 'Geteilte Ansicht', css: 'src/shared/design/components/split-view.css', api: 'split-view.js: createSplitView(host, props) → { body, tree, tab, dir, select, render, setDir, update, destroy }',
    intro: 'Horizontal: unterer Bereich über die ganze Breite, Standardhöhe 250 px inkl. Oberkante 3 px #cccccc (darauf der Trenner). Vertikal (dir \'v\', Klappmenü „Vertikal (nebeneinander)“): zweiter Bereich rechts über die ganze Höhe, linke Kante 3 px #cccccc, Standardbreite halbe Breite, mindestens 300 px je Bereich; Reiterleisten und Pfadzeilen beider Bereiche auf gleicher Höhe. Reiterleiste wie die Geräte-Reiter, darunter eine Zeile wie oben: eigene Seitenliste (Parameterseiten bzw. Speichersegmente) | Inhalt; Speicher unten immer nebeneinander.',
    build(body) {
      const ctx = createDemoCtx({ render: () => view.render() });
      const pane = el('section', 'split-pane');
      const top = el('section', 'content', {}, el('p', 'empty', { text: 'Hauptbereich (oben)' }));
      body.append(sample('unten „Speicher“ mit eigener Segmentliste und gewähltem Byte 0x0005 (Cursor), Zähler-Badges an Kanälen/KOs', frame('sg-wide sg-flex sg-flex--col', 'height:330px', top, pane)));
      const view = createSplitView(pane, {
        tab: 'memory', maxHeight: () => 300,
        badge: (k) => (k === 'coms' ? 7 : k === 'channels' ? 3 : ''),
        renderTab(key, host) {
          const rerender = () => view.render();
          if (key !== 'memory') releaseMemory(host);
          ctx.renderTree('split');
          if (key === 'params') ctx.renderParamsContent(host, 'split');
          else if (key === 'coms') ctx.renderComsContent(host, { state: ctx.S.split, slot: 'split', search: '', rerender });
          else if (key === 'channels') ctx.renderChannelsContent(host, { state: ctx.S.split, search: '', rerender, onOpenPage: () => {} });
          else renderMemory(host, ctx.S.model, ctx.S.values, ctx.S.split.mem, rerender);
        },
      });
      ctx.splitTree = () => view.tree;
      const ctxV = createDemoCtx({ render: () => viewV.render() });
      const paneV = el('section', 'split-pane');
      const deviceV = el('div', 'device', {},
        deviceTabs('params'),
        el('div', 'device-titlebar', {}, navTitle(['Musterseite', 'Kanal B: Schalten', 'Einstellungen'])),
        el('main', 'workspace', {}, el('div', 'device-main', {}, el('section', 'content', {}, el('p', 'empty', { text: 'Hauptbereich (links)' })))),
        paneV);
      body.append(sample('vertikal (dir: \'v\'): zweiter Bereich rechts, Breite 460 px (standardWidth) inkl. linker Kante 3 px, Reiterleisten und Pfadzeilen auf gleicher Höhe, unten „Parameter“ mit eigener Seitenliste', frame('sg-wide sg-flex', 'height:330px', deviceV)));
      const viewV = createSplitView(paneV, {
        tab: 'params', dir: 'v', standardWidth: () => 460, maxWidth: () => 600,
        badge: (k) => (k === 'coms' ? 7 : k === 'channels' ? 3 : ''),
        renderTab(key, host) {
          const rerender = () => viewV.render();
          if (key !== 'memory') releaseMemory(host);
          ctxV.renderTree('split');
          if (key === 'params') ctxV.renderParamsContent(host, 'split');
          else if (key === 'coms') ctxV.renderComsContent(host, { state: ctxV.S.split, slot: 'split', search: '', rerender });
          else if (key === 'channels') ctxV.renderChannelsContent(host, { state: ctxV.S.split, search: '', rerender, onOpenPage: () => {} });
          else renderMemory(host, ctxV.S.model, ctxV.S.values, ctxV.S.split.mem, rerender);
        },
      });
      ctxV.splitTree = () => viewV.tree;
      return () => { view.render(); viewV.render(); };
    } },

];

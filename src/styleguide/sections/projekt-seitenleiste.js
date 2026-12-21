import { el } from '../../shared/ui/dom.js';
import { createSearchBuilder } from '../../shared/ui/search-builder.js';
import { emptyNote } from '../../shared/ui/props-panel.js';
import { createHistoryPanel } from '../../shared/ui/history-panel.js';
import { createOpsPanel } from '../../shared/ui/ops-panel.js';
import { html, force, sample, frame, row, SG_TODOS, todoList, sidebar, SEARCH_FIELDS, helpBox } from './helfer.js';

export const SECTIONS_PROJEKT_SEITENLEISTE = [
  { name: 'props-panel', bereich: 'projekt', doku: 'projekt/seitenleiste.md', title: 'Eigenschaften-Panel', css: 'src/shared/design/components/props-panel.css', api: 'props-panel.js: renderProps(), paramDetails, comDetails, appStats · emptyNote, dsec',
    intro: 'Breite 300 px (Standard, inkl. Rand), Kopf 40 px, Reiter Info · Statistik (44 px, aktiv #fbfbfb mit Rahmen); Detailansicht mit Abschnitten, Werteliste mit aktuellem Wert.',
    build(body, { ctx }) {
      const panel = (tab, content) => {
        const p = html(`<aside class="props"><header class="props-head"><button class="acc-toggle" type="button"><span class="mdi mdi-file-document-outline"></span><span class="props-title">Eigenschaften</span></button><button class="props-collapse" type="button" title="Ausblenden"><span class="mdi mdi-chevron-right"></span></button></header>
          <nav class="props-tabs" role="tablist"><button data-ptab="info"><span class="mdi mdi-information-outline"></span><span>Info</span></button><button data-ptab="stats"><span class="mdi mdi-chart-box-outline"></span><span>Statistik</span></button></nav>
          <div class="props-body"></div></aside>`);
        p.querySelector(`[data-ptab="${tab}"]`).classList.add('active');
        p.querySelector('.props-body').append(content);
        return p;
      };
      const rail = html('<div class="props-rail"><div class="props-rail-row"><button class="props-collapse" type="button" title="Eigenschaften einblenden"><span class="mdi mdi-chevron-left"></span></button></div><button class="props-rail-item" type="button" title="Eigenschaften"><span class="mdi mdi-file-document-outline"></span></button></div>');
      body.append(row(
        sample('Details eines Parameters (Werteliste, aktueller Wert hinterlegt)', frame('sg-flex', 'height:380px', panel('info', ctx.paramDetails('A_MODE')))),
        sample('Werteliste wählbar (.is-pickable, PAR-28): Zeiger, Hover auf einem anderen Wert, Tastaturfokus auf einem weiteren, aktueller Wert unverändert', (() => {
          const content = ctx.paramDetails('A_MODE');
          const list = content.querySelector('ul.enum-list');
          if (list) {
            list.classList.add('is-pickable');
            list.setAttribute('role', 'listbox');
            const items = [...list.querySelectorAll('li')];
            items.forEach((li) => { li.setAttribute('role', 'option'); li.tabIndex = 0; });
            const others = items.filter((li) => !li.classList.contains('current'));
            if (others[0]) force(others[0], 'hover');
            if (others[1]) force(others[1], 'focus-visible');
          }
          return frame('sg-flex', 'height:380px', panel('info', content));
        })()),
        sample('Details eines KOs', frame('sg-flex', 'height:380px', panel('info', ctx.comDetails('K12')))),
        sample('leer (props-empty)', frame('sg-flex', 'height:200px', panel('info', emptyNote('Produkt öffnen, um Applikationsinfos zu sehen')))),
        sample('eingeklappt (props-rail): Knopf, darunter das Symbol „Eigenschaften“ wie ETS6', frame('sg-flex', 'height:120px', rail))));
    } },

  { name: 'accordion', bereich: 'projekt', doku: 'projekt/seitenleiste.md', title: 'Akkordeon der Seitenleiste', css: 'src/shared/design/components/accordion.css', api: 'accordion.js: createAccordion(root, { onOpen }) → { open(id), current(), setHidden(id, hidden), sections(), destroy() } · props-panel.js: SECTIONS, activeSection',
    intro: 'Abschnitte untereinander mit Kopfzeile (40 px, Umschalt-Knopf mit Symbol, Titel, rechtsbündigem Zähler; Werkzeuge wie „+“ bei „Aufgaben“ rechts daneben, nur im offenen Abschnitt); genau einer ist offen und füllt die Resthöhe, die übrigen zeigen nur ihre Kopfzeile. Der offene Abschnitt ist aria-disabled. „Gruppen“ ist nur ein Platzhalter-Muster für einen künftigen Abschnitt (im Produkt gibt es ihn nicht).',
    build(body, { ctx }) {
      const details = (b) => b.append(html('<nav class="props-tabs" role="tablist"><button class="active"><span class="mdi mdi-cog-outline"></span><span>Details</span></button><button><span class="mdi mdi-information-outline"></span><span>Info</span></button></nav>'), el('div', 'props-body', {}, ctx.paramDetails('A_MODE')));
      const todos = (b) => b.append(todoList().host);
      const sections = (open) => [
        { id: 'props', icon: 'file-document-outline', title: 'Eigenschaften', open: open === 'props', close: true, fill: details },
        { id: 'todos', icon: 'clipboard-check-outline', title: 'Aufgaben', badge: '5', plus: true, open: open === 'todos', fill: todos },
        { id: 'groups', icon: 'folder-multiple-outline', title: 'Gruppen (Muster)', open: open === 'groups', fill: (b) => b.append(el('div', 'props-body', {}, emptyNote('Platzhalter für einen weiteren Abschnitt'))) },
      ];
      const a = sidebar(sections('props'));
      const b = sidebar(sections('todos'));
      const c = sidebar(sections('props'));
      force(c.aside.querySelector('[data-section="groups"] > .acc-head'), 'hover');
      body.append(row(
        sample('Eigenschaften offen, darunter „Aufgaben“ und das Muster „Gruppen“ zugeklappt', frame('sg-flex', '', a.aside)),
        sample('Aufgaben offen: Eigenschaften oben und „Gruppen“ unten nur als Kopfzeile', frame('sg-flex', '', b.aside)),
        sample('Zugeklappter Abschnitt „Gruppen“ unter der Maus (Hover wie ein Knopf)', frame('sg-flex', '', c.aside))));
    } },

  { name: 'todo-panel', bereich: 'projekt', doku: 'projekt/seitenleiste.md', title: 'Aufgaben der Seitenleiste', css: 'src/shared/design/components/todo-panel.css', api: 'todo-panel.js: createTodoPanel(host, { todos, refOf, onCreate, onUpdate, onRemove }) → { update, select, edit, add, selected, destroy } · project-shell.js: projectTodos() · Bausteine: .row-actions/.row-action, .object-ref, .drop-hint, .empty-state',
    intro: 'Nur offene Aufgaben als Karten direkt auf dem grauen Seitenleistengrund (Zähler und „+“ in der Kopfzeile); Abhaken nimmt die Karte aus der Liste. Objektreferenz-Chip, Hover-Aktionsknopf, Bearbeiten, Ablageziel und Leerzustand. Nur Beispieldaten.',
    build(body) {
      const wrap = (make, style = 'height:640px', badge = '5') => {
        const { host, panel } = make();
        const s = sidebar([{ id: 'props', icon: 'file-document-outline', title: 'Eigenschaften' }, { id: 'todos', icon: 'clipboard-check-outline', title: 'Aufgaben', badge, plus: true, open: true, fill: (b) => b.append(host) }, { id: 'groups', icon: 'folder-multiple-outline', title: 'Gruppen (Muster)' }], style);
        return { ...s, host, panel };
      };
      const one = wrap(() => { const r = todoList(); r.panel.select('1'); return r; });
      force(one.host.querySelector('.todo-list'), 'focus-visible');
      force(one.host.querySelector('[data-todo="2"]'), 'hover');
      const two = wrap(() => { const r = todoList(SG_TODOS.filter((x) => x.id !== '3')); r.panel.edit('5'); return r; });
      const three = wrap(() => todoList());
      const target = three.host.querySelector('[data-todo="4"]');
      target.classList.add('is-drop-target');
      target.append(html('<div class="drop-hint"><span class="mdi mdi-link-plus"></span>Loslassen zum Setzen der Objektreferenz</div>'));
      const four = wrap(() => todoList([]), 'height:420px', '0');
      const kinds = { device: ['chip', 'is-device', '1.1.12 Taster Flur Ost'], comObject: ['swap-horizontal-bold', 'is-ko', 'Schalten – Licht Decke'], ga: ['view-grid-outline', 'is-ga', '1/2/14 Licht Büro'], gaRange: ['view-grid-outline', 'is-ga-middle', '4 Beschattung Süd'], space: ['door', 'is-space-floor', 'Erdgeschoss › Gäste-WC'] };
      const chips = Object.values(kinds).map(([icon, cls, text]) => html(`<span class="object-ref"><span class="mdi mdi-${icon} ${cls}"></span><span class="object-ref-label">${text}</span></span>`));
      chips.push(html('<span class="object-ref" title="P-12/Is/I-1/Xyz/3"><span class="mdi mdi-help-circle-outline"></span><span class="object-ref-label">Unbekannt verknüpft</span></span>'));
      chips.push(html('<span class="object-ref is-empty"><span class="mdi mdi-link-plus"></span><span class="object-ref-label">Objektreferenz hier ablegen</span></span>'));
      body.append(row(
        sample('Standard (nur offene Aufgaben; Zähler und „+“ in der Kopfzeile): Karte 1 gewählt (Akzentstreifen + dezente Fläche) mit Tastaturfokus (Ring), Karte 2 unter der Maus (Aktionsknopf), Karte 3 gekürzt', frame('sg-flex', '', one.aside)),
        sample('Bearbeiten (Karte 5 gewählt): mehrzeiliges Feld, Speichern/Abbrechen, Hinweis Enter / Esc', frame('sg-flex', '', two.aside)),
        sample('Ablageziel beim Ziehen (Karte 4, .is-drop-target + .drop-hint) – deutlich anders als „gewählt“', frame('sg-flex', '', three.aside))));
      body.append(row(
        sample('Leerzustand (.empty-state): „Keine offenen Aufgaben“, Zähler 0', frame('sg-flex', '', four.aside)),
        sample('Bausteine einzeln: Objektreferenz-Chip (.object-ref) je Art, leere Ablagefläche (.is-empty)', frame('sg-frame-chips', 'padding:12px;display:flex;flex-direction:column;gap:8px;align-items:flex-start;background:var(--color-surface)', ...chips))));
    } },

  { name: 'history-panel', bereich: 'projekt', doku: 'projekt/historie-rueckgaengig.md', title: 'Historie der Seitenleiste', css: 'src/shared/design/components/history-panel.css', api: 'history-panel.js: createHistoryPanel(host, { history, target, onUndo, onRedo, onGoto, onJump, clearedText, dblMs, lockReason, onBusy, dialogOpen, undoBtn, redoBtn }) → { update, refresh, destroy } · stepIcon(step), timeText(ms) · Kopfknöpfe .head-tools .tool-btn (accordion.css)',
    intro: 'Abschnitt „Historie“ im Akkordeon: Kopfzeile mit den Knöpfen Rückgängig/Wiederholen (gesperrt grau), darunter die Gerätezeile, die Liste der Schritte (neuester oben, als listbox) und fest unten „Geöffneter Stand“. Der aktuelle Stand trägt Auswahlfarbe, Akzentstreifen und halbfetten Text; wiederholbare Schritte sind grau kursiv; gesperrte Schritte zeigen ein Schloss. Echte Komponente mit Beispieldaten (erfundene Schritte, keine Nutzerdaten).',
    build(body) {
      const T = (h, m, s) => new Date(2026, 9, 27, h, m, s).getTime();
      const step = (label, parts, time, done = true, extra = {}) => ({ label: { key: label }, parts, time, done, step: {}, ...extra });
      const steps = [
        step('Applikation gewechselt auf {to}', ['app'], T(9, 2, 11)),
        step('Rekonstruktion', ['memory'], T(9, 5, 40)),
        step('Parameter geändert: Anlaufzeit', ['params'], T(9, 12, 3)),
        step('KO 12 von 1/2/14 getrennt', ['links'], T(9, 14, 27), true, { locked: true }),
        step('IP-Einstellungen geändert', ['place'], T(9, 20, 8)),
        step('Gerätename geändert', ['fields'], T(9, 31, 50), false),
        step('Standardwerte gesetzt', ['params'], T(9, 33, 2), false),
      ];
      const fake = (list) => ({ list: () => list, canUndo: () => list.current > 0, canRedo: () => list.current < list.steps.length, busy: () => false, subscribe: () => () => {} });
      const btns = '<span class="head-tools"><button class="tool-btn icon-only" type="button" title="Rückgängig (Strg+Z)"><span class="mdi mdi-undo"></span></button><button class="tool-btn icon-only" type="button" title="Wiederholen (Strg+Y)"><span class="mdi mdi-redo"></span></button></span>';
      const make = (list, tg, style = 'height:420px', extra = {}) => {
        const host = el('div', 'sg-hist-host');
        const s = sidebar([{ id: 'props', icon: 'file-document-outline', title: 'Eigenschaften' },
          { id: 'history', icon: 'history', title: 'Historie', tools: btns, open: true, fill: (b) => b.append(host) }], style);
        const [undoBtn, redoBtn] = s.aside.querySelectorAll('[data-section="history"] .head-tools .tool-btn');
        const panel = createHistoryPanel(host, { history: fake(list), target: () => tg, onUndo() {}, onRedo() {}, onGoto() {}, lockReason: () => 'KO 12 wurde inzwischen anders verknüpft.', dialogOpen: () => false, undoBtn, redoBtn, ...extra });
        return { ...s, host, panel };
      };
      const tg = { key: 'k', title: '1.1.5 OpenKNX Logikmodul' };
      const one = make({ steps, current: 5 }, tg);
      force(one.host.querySelector('.hist-box'), 'focus-visible');
      force(one.host.querySelectorAll('.h-row')[3], 'hover');
      const two = make({ steps, current: 0 }, tg);
      const three = make({ steps: [], current: 0 }, tg, 'height:240px');
      const four = make({ steps: [], current: 0 }, null, 'height:240px');
      body.append(row(
        sample('Standard: aktueller Stand mit Streifen und Auswahlfarbe, Schloss (gesperrter Schritt), wiederholbare Schritte grau kursiv, Tastaturfokus der Liste, eine Zeile unter der Maus', frame('sg-flex', '', one.aside)),
        sample('Alles rückgängig: „Geöffneter Stand“ ist aktuell, Rückgängig gesperrt (grau)', frame('sg-flex', '', two.aside))));
      const ps = (label, kind, text, time, done = true) => ({ label: { key: label }, parts: [], time, done, step: {}, object: { kind, text } });
      const pSteps = [
        ps('Gruppenadresse angelegt', 'groupAddress', 'Licht/Küche', T(9, 2, 11)),
        ps('Ort geändert', 'space', 'Erdgeschoss', T(9, 5, 40)),
        ps('Aufgabe erledigt', 'todo', 'Taster prüfen', T(9, 12, 3)),
        ps('Linie umbenannt', 'line', '1.1', T(9, 14, 27)),
        ps('Anhang hinzugefügt', 'attachment', 'Schaltplan.pdf', T(9, 20, 8), false),
      ];
      const ptg = { key: 'p', title: 'Beispielprojekt', project: true };
      const projExtra = { onJump() {}, clearedText: (g) => `Die Liste wurde geleert: ${g}` };
      const five = make({ steps: pSteps, current: 4 }, ptg, 'height:420px', projExtra);
      force(five.host.querySelectorAll('.h-row')[1], 'hover');
      const six = make({ steps: [], current: 0, cleared: 'Schema angehoben' }, ptg, 'height:240px', projExtra);
      body.append(row(
        sample('Projektmodus (Editor): Symbol je Objektart, Uhrzeit, Sprung-Symbol (.h-jump) nur in der Zeile unter der Maus, ein Schritt wiederholbar; Objekt als Tooltip, einfacher Klick geht nach 250 ms bis dorthin, Doppelklick oder Sprung-Symbol springt nur', frame('sg-flex', '', five.aside)),
        sample('Projektmodus: Liste geleert (Hinweis .hist-hint mit Grund) und Leertext „Noch keine Änderungen an diesem Projekt.“', frame('sg-flex', '', six.aside))));
      body.append(row(
        sample('Leerzustand: Gerät ohne Änderungen', frame('sg-flex', '', three.aside)),
        sample('Leerzustand: kein Gerät', frame('sg-flex', '', four.aside))));
    } },

  { name: 'ops-panel', bereich: 'projekt', doku: 'projekt/operationen.md', title: 'Operationen (Seitenleiste)', css: 'src/shared/design/components/ops-panel.css', api: 'ops-panel.js: createOpsPanel(host, { ops, project?, badges? }) → { update, destroy }; ops = createProgramOps (program-ops.js): state(scope), subscribe(fn), cancelJob(key), cancelAll(), dismiss(key), clearHistory(), useSerial(key, { all }), answer(key, yes) (Rückfrage vor dem Vollladen; Zeile mit question { kind, device, project, until }), open(key) (Ergebnis erneut öffnen, Eintrag mit canOpen: Geräteinfo)',
    intro: 'Abschnitt „Operationen“ der Seitenleiste (nur Editor mit Projekt): Kopf mit rotem Symbol (ungesehener Fehler), gelbem Symbol (Rückfrage wartet auf Antwort) und Zahl offener Aufträge; Reiter „Laufend“/„Fertig“; je Auftrag eine Karte mit farbiger Kante, einem Zustandssymbol am Titel, Fortschrittsleiste, genau einem Statustext (reiner Text) und „Start · Dauer“; Rückfrage mit Kästchen vor dem gerahmten Knopf; Fußzeile „Alle abbrechen“ bzw. „Liste leeren“. Abgeschlossene Läufe mit gespeichertem Ergebnis (Geräteinfo, Typ-Symbol i) tragen den Knopf „Ergebnis öffnen“ vor dem Aufklappen, Doppelklick öffnet ebenso. Beispieldaten erfunden.',
    build(body) {
      const T = (h, m, s) => new Date(2026, 9, 31, h, m, s).getTime();
      const fake = (s) => ({ state: () => s, subscribe: () => () => {}, cancel() {}, cancelAll() {}, cancelJob() {}, cancelQueued() {}, dismiss() {}, clearHistory() {}, removeHistory() {}, clearDone() {}, useSerial() {}, answer() {}, open() {} });
      const run = (key, label, kindText, status, text, fraction, extra = {}) => ({ type: kindText.startsWith('Physikalische') ? 'ia' : kindText.includes('Part') ? 'partial' : 'full', connection: { kind: 'tunnel', ia: '1.1.250' }, key, deviceId: key, label, kindText, status, text, fraction, start: T(9, 44, 5), end: T(9, 45, 40), waiting: false, serialOffer: false, serialAll: false, queued: false, ...extra });
      const hist = [
        { key: 'h1', state: 'error', type: 'full', kindText: 'Programmieren(Appl.)', label: '1.1.7 Testgerät B', text: 'Gerät antwortet nicht', hint: 'Partielles Programmieren war nicht möglich, es wurde vollständig geladen.', fraction: 0.4, bytes: { done: 1024, total: 5961 }, at: 'Herunterladen', start: T(9, 40, 31), end: T(9, 41, 12), connection: { kind: 'tunnel', ia: '1.1.250' } },
        { key: 'h2', state: 'cancelled', type: 'partial', kindText: 'Programmieren(Part.)', label: '1.1.6 Testgerät A', text: 'Abgebrochen', fraction: 0.2, bytes: { done: 3557, total: 5961 }, at: 'Programmiermodus prüfen', start: T(9, 37, 50), end: T(9, 38, 5), connection: { kind: 'routing', ia: '1.1.251' } },
        { key: 'h3', state: 'done', type: 'full', kindText: 'Programmieren(Appl.)', label: '1.1.5 Testgerät C', text: 'Abgeschlossen', fraction: 1, bytes: { done: 5961, total: 5961 }, start: T(9, 29, 40), end: T(9, 30, 51), connection: { kind: 'tunnel', ia: '1.1.250' } },
        { key: 'h5', state: 'done', type: 'info', canOpen: true, kindText: 'Geräteinfo', label: '1.0.253 Alarmanlage', text: 'Abgeschlossen', fraction: 1, start: T(9, 25, 10), end: T(9, 25, 19), connection: { kind: 'tunnel', ia: '1.1.250' } },
        { key: 'h4', state: 'skipped', type: 'restart', kindText: 'Neustart', label: '1.1.4 Testgerät D', text: 'Übersprungen', fraction: 0, start: null, end: null },
      ];
      const make = (s, tab, open = true) => {
        const host = el('div', 'sg-ops-host');
        const badges = el('span', 'ops-badges');
        const sb = sidebar([{ id: 'ops', icon: 'play-outline', title: 'Operationen', open, fill: (b) => b.append(host) }], open ? 'height:460px' : '');
        sb.aside.querySelector('.acc-toggle').append(badges);
        createOpsPanel(host, { ops: fake(s), badges });
        if (tab === 'history') host.querySelector('[data-tab="history"]').click();
        return { ...sb, host };
      };
      const active = make({ running: true, history: [], rows: [
        run('b', '1.1.6 Testgerät A', 'Physikalische Adresse', 'ask', 'Programmiertaste drücken', 0, { waiting: true, serialOffer: true, serialAll: true }),
        run('e', '1.1.8 Testgerät E', 'Programmieren(Appl.)', 'error', 'Gerät antwortet nicht', 0.4, { start: T(9, 43, 10), end: T(9, 43, 50), bytes: { done: 2048, total: 5961 } }),
        run('a', '1.1.5 Testgerät C', 'Programmieren(Appl.)', 'running', 'Herunterladen', 0.42),
        run('c', '1.1.7 Testgerät B', 'Programmieren(Part.)', 'queued', 'Wartet', 0, { queued: true, start: null }),
      ] }, 'active');
      active.host.querySelector('.ops-job.is-running').click();
      force(active.host.querySelectorAll('.ops-cancel')[0], 'focus-visible');
      const history = make({ running: false, rows: [], history: hist }, 'history');
      history.host.querySelectorAll('.ops-job.is-fin').forEach((c, i) => { if (i === 0 || i === 2) c.click(); });
      force(history.host.querySelector('.ops-tab:not(.active)'), 'hover');
      const ask = (device, until) => make({ running: true, history: [], rows: [run('q', '1.1.9 Testgerät F', 'Programmieren(Appl.)', 'ask', 'Wartet auf Antwort', 0, { question: { kind: 'fullDownload', device, project: 'Beispiel Schaltaktor/2.2', until } })] }, 'active');
      const askFull = ask('Entladen', Date.now() + 10000);
      const askApp = ask('Applikation 00FA-AF01-02', null);
      const emptyA = make({ running: false, rows: [], history: [] }, 'active');
      const emptyH = make({ running: false, rows: [], history: [] }, 'history');
      const closed = make({ running: true, history: [], rows: [run('b', '1.1.6 Testgerät A', 'Physikalische Adresse', 'ask', 'Wartet auf Antwort', 0, { question: { kind: 'fullDownload', device: 'Entladen', project: 'Beispiel Schaltaktor/2.2', until: null } }), run('e', '1.1.8 Testgerät E', 'Programmieren(Appl.)', 'error', 'Gerät antwortet nicht', 0.4)] }, 'active', false);
      try { globalThis.localStorage?.removeItem('openknx.ops.unseenError'); } catch { }
      body.append(row(
        sample('Reiter „Laufend“ von oben: Warten auf die Programmiertaste (blau, Infokasten mit Kästchen und Knopf), Fehler (rot, ✕ schiebt nach „Verlauf“), läuft (blau, aufgeklappt: Verbindung, Start, Stop), wartend (grau); Tastaturfokus am ✕ der ersten Karte', frame('sg-flex', '', active.aside)),
        sample('Reiter „Verlauf“: Fehler aufgeklappt (Verbindung, Übertragen „done / total Byte“, Abbruch bei, Hinweis), abgebrochen, erfolgreich aufgeklappt (Übertragen „n Byte“), übersprungen; inaktiver Reiter unter der Maus', frame('sg-flex', '', history.aside))));
      body.append(row(
        sample('Rückfrage vor dem Überschreiben (Karte gelb) wie der Dialog der ETS6: Wortlaut, Zeilen Gerät („Entladen“) und Projekt, Standardknopf „Ja [10s]“ (Akzentrahmen) mit herunterzählendem Zähler (Takt 250 ms, bleibt bei „Ja [0s]“ stehen) und Nein', frame('sg-flex', '', askFull.aside)),
        sample('Rückfrage, Zeile Gerät mit der Kennung der geladenen Applikation, Server ohne Restzeit: Standardknopf „Ja“ ohne Zähler', frame('sg-flex', '', askApp.aside))));
      body.append(row(
        sample('Leerzustand „Laufend“ (Fußzeilenknopf gesperrt)', frame('sg-flex', '', emptyA.aside)),
        sample('Leerzustand „Verlauf“ (Fußzeilenknopf gesperrt)', frame('sg-flex', '', emptyH.aside)),
        sample('Zugeklappter Kopf: rotes Symbol (Fehler passiert), gelbes Symbol (wartet auf Eingabe), Zahl offener Aufträge blau', frame('sg-flex', '', closed.aside))));
    } },

  { name: 'undo-flash', bereich: 'projekt', doku: 'projekt/historie-rueckgaengig.md', title: 'Hervorhebung nach Rückgängig/Wiederholen', css: 'src/shared/design/components/undo-flash.css', api: 'undo-flash.js: createUndoFlash({ duration, reduced, smooth }) → { show(target, { container, inset }), clear, active, destroy } · Klassen .is-undo-flash, .is-undo-flash-in, .is-undo-flash-still',
    intro: 'Ring um das betroffene Steuerelement (nie die Zeile): 1 px weißer Abstand + 2 px Akzentfarbe, hält bis 40 % von 1,5 s und blendet dann aus. In Grid-/Tabellenzellen liegt der Ring innen. Die Beispiele zeigen den Ring als stehenden Zustand (.is-undo-flash-still, wie bei „Bewegung reduzieren“), damit er sichtbar bleibt; im Produkt läuft die Animation. Daneben der Tastaturfokus: nur der Rand des Felds wird akzentfarben, ohne weißen Abstand.',
    build(body) {
      const input = (value) => el('input', 'ui-input', { type: 'text', value, style: 'width:180px' });
      const ring = (node, inset = false) => { node.classList.add('is-undo-flash', 'is-undo-flash-still'); if (inset) node.classList.add('is-undo-flash-in'); return node; };
      const cell = (node) => { const c = el('div', 'grid-cell', { style: 'width:200px' }); c.append(node); return c; };
      const bg = 'padding:14px;background:var(--color-surface)';
      body.append(row(
        sample('normal (Textfeld)', frame('', bg, input('10 s'))),
        sample('Ring außen (.is-undo-flash)', frame('', bg, ring(input('10 s')))),
        sample('Tastaturfokus zum Vergleich: nur der Rand, kein weißer Abstand', frame('', bg, force(input('10 s'), 'focus-visible'))),
        sample('Ring innen in einer Grid-Zelle (.is-undo-flash-in)', frame('', bg, cell(ring(input('10 s'), true))))));
    } },

  { name: 'search-builder', bereich: 'projekt', doku: 'projekt/query-builder.md', title: 'Suche zusammenstellen', css: 'src/shared/design/components/search-builder.css', api: 'search-builder.js: createSearchBuilder() → { open({ anchor, owner, fields, gaStyle, text, onApply, restoreFocus }), close, isOpen, element, destroy } · geöffnet vom Knopf .search-help des Suchfelds (createSearchBox mit fields)',
    intro: 'Popup 560 px (höchstens 96 vw) auf #f5f5f5 mit Schatten: Bedingungszeilen (Feld 180, Vergleich 130, Wert, Entfernen), ODER-Alternativen in einer Gruppe, Gruppen mit UND, Vorschau des Suchtexts, Fuß mit „Syntax“/„Felder“, „Leeren“, „Abbrechen“, „Übernehmen“.',
    build(body) {
      const popup = (text, after) => {
        const h = createSearchBuilder();
        h.open({ anchor: el('div'), fields: SEARCH_FIELDS, gaStyle: 'ThreeLevel', text });
        after?.(h.element);
        for (const i of h.element.querySelectorAll('input')) i.setAttribute('value', i.value);
        const copy = h.element.cloneNode(true);
        h.destroy();
        copy.style.position = 'relative'; copy.style.left = '0'; copy.style.top = '0'; copy.style.maxHeight = 'none';
        return copy;
      };
      body.append(row(
        sample('leer (eine Zeile „Alle Felder / enthält“, Vorschau „(leer – zeigt alles)“)', frame('sg-pad', '', popup(''))),
        sample('„ga:4/1/ name:Licht || name:Dimmer“ zurückgelesen (zwei Gruppen mit UND, die zweite mit zwei ODER-Zeilen)', frame('sg-pad', '', popup('ga:4/1/ name:Licht || name:Dimmer')))));
      body.append(row(
        sample('ungültige Zeile (Regex): rot markiert, Fehlertext statt Hinweis, Übernehmen gesperrt', frame('sg-pad', '', popup('name:/(/ ga:4/1/'))),
        sample('Fuß: Bereich „Felder“ aufgeklappt', frame('sg-pad', '', popup('', (pop) => pop.querySelectorAll('.sb-toggle')[1]?.click()))),
        sample('Fuß: Bereich „Syntax“ aufgeklappt', frame('sg-pad', '', popup('', (pop) => pop.querySelectorAll('.sb-toggle')[0]?.click())))));
      body.append(row(sample('zum Ausprobieren: Knopf im Suchfeld öffnet den echten Zusammensteller', frame('sg-pad', 'min-height:420px', helpBox('ga:4/1/ name:Licht || name:Dimmer')))));
    } },

];

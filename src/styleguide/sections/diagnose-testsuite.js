import { t } from '../../shared/ui/i18n.js';
import { createViewFrame } from '../../shared/ui/side-nav.js';
import { createDropButton } from '../../shared/ui/drop-button.js';
import { el } from '../../shared/ui/dom.js';
import { createRunToggle } from '../../editor/ui/run-toggle.js';
import { createTestFlow } from '../../editor/ui/test-flow.js';
import { stepName, stepReason, readText, kindIcon, kindLabel } from '../../editor/ui/testsuite-text.js';
import { KINDS, newStep, moveSteps, moveStepsBy, removeSteps, validateStep } from '../../editor/core/testsuite.js';
import { sample, frame, row } from './helfer.js';

const ga = (m, mid, sub) => (m << 11) | (mid << 8) | sub;
const GA_NAMES = new Map([[ga(1, 1, 1), 'Wohnzimmer Decke Schalten'], [ga(1, 1, 2), 'Wohnzimmer Decke Status'], [ga(1, 1, 3), 'Wohnzimmer Decke Dimmwert'], [ga(1, 1, 4), 'Wohnzimmer Decke Helligkeit']]);
const CTX = { t, lang: 'de', gaStyle: 'ThreeLevel', gaName: (g) => GA_NAMES.get(g) ?? null, dpts: [{ id: 'DPST-1-1', values: [{ value: 0, text: 'Aus' }, { value: 1, text: 'Ein' }] }] };
const step = (kind, id, patch) => ({ ...newStep(kind, id), ...patch });
const demo = () => [
  step('send', 'a1', { ga: ga(1, 1, 1), dpt: 'DPST-1-1', input: { value: 1 } }),
  step('pause', 'a2', { sec: 0, ms: 500 }),
  step('check', 'a3', { ga: ga(1, 1, 2), dpt: 'DPST-1-1', cond: 'eq', input: { value: 1 } }),
  step('send', 'a4', { ga: ga(1, 1, 3), dpt: 'DPST-5-1', input: { value: 50 } }),
  step('pause', 'a5', { sec: 1, ms: 200 }),
  step('read', 'a6', { ga: ga(1, 1, 4), wait: true, timeoutMs: 3000 }),
  step('check', 'a7', { ga: ga(1, 1, 4), dpt: 'DPST-5-1', cond: 'range', from: 45, to: 55, mayFail: true }),
  step('send', 'a8', { name: 'Licht wieder aus', ga: ga(1, 1, 1), dpt: 'DPST-1-1', input: { value: 0 } }),
  step('check', 'a9', { ga: ga(1, 1, 2), cond: 'any' }),
  step('send', 'a10', {}),
];
const REASONS = {
  a3: { code: 'mismatch', expected: { data: [1], small: true }, received: { data: [0], small: true } },
  a6: { code: 'noAnswer', timeoutMs: 3000 },
  a7: { code: 'outOfRange', from: 45, to: 55, value: 62, received: { data: [158], small: false } },
};
const props = () => ({ nameOf: (s) => stepName(s, CTX), reasonOf: (s, r) => stepReason(s, r, CTX), valueOf: (s, v) => readText(v, 'DPST-5-1', CTX), ariaLabel: 'Ablauf',
  onSend: () => new Promise((r) => { setTimeout(() => r(true), 600); }), sendable: (s) => validateStep(s).length === 0 });
const runOf = (steps, fn) => steps.map((s, i) => ({ id: s.id, ...fn(s, i) }));
const box = (flow, h = 420) => frame('sg-fixed sg-flex sg-flex--col', `width:420px;height:${h}px`, flow);

const toolbar = (width) => {
  const add = createDropButton({ icon: 'plus', text: 'Hinzufügen', items: () => KINDS.map((k) => ({ kind: k, label: kindLabel(k, t), icon: kindIcon(k) })) }).element;
  add.dataset.fitPrio = '2';
  const btn = (icon, text, prio) => el('button', 'tool-btn', { type: 'button', 'data-fit-prio': String(prio) }, el('span', `mdi mdi-${icon}`, { 'aria-hidden': 'true' }), el('span', 'tool-btn-text', { text }));
  const run = createRunToggle({ action: 'sg-test-run', startText: 'Test starten', stopText: 'Test stoppen', startTitle: 'Test starten', stopTitle: 'Test stoppen', onStart() {}, onStop() {} }).element;
  run.dataset.fitPrio = '3';
  const view = createViewFrame({ icon: 'playlist-check', title: 'Testtool', items: [], tabbed: true, ownTabs: true, nav: false, cls: 'test-frame', toolWrap: false,
    tools: [el('span', 'test-edit-tools', {}, add, btn('arrow-up', 'Nach oben', 0), btn('arrow-down', 'Nach unten', 0), btn('delete-outline', 'Löschen', 1)), el('span', 'tool-run-wrap', {}, run)] });
  return frame('sg-fixed sg-flex sg-flex--col', `width:${width}px;height:80px`, view.element);
};

export const SECTIONS_DIAGNOSE_TESTSUITE = [
  { name: 'test-flow', bereich: 'diagnose', doku: 'diagnose/testsuite.md', title: 'Testtool – Zeitachse (nur Editor)', css: 'src/shared/design/components/test-flow.css', api: 'test-flow.js: createTestFlow(host, { steps, nameOf, reasonOf, valueOf, run, locked, onSelect, onMove, onMoveBy, onDelete, onCopy, onCut, onPaste, onRename, onContextMenu }) → { element, update(props), ids(), active(), select(ids), clearSelection(), focus(), destroy() } · testsuite-text.js: stepName(step, ctx), stepReason(step, reason, ctx), readText(value, dpt, ctx), valueText, kindLabel · Einzelsenden: onSend, sendable, sendBlocked',
    intro: 'Ablauf eines Tests von oben nach unten: je Element ein Knoten mit dem Symbol der Art (Senden, Prüfen, Lesen, Warten) auf einer senkrechten Achse, daneben die Karte mit dem Namen bzw. dem erzeugten Namen (bei eigenem Namen der erzeugte Name gedämpft in der zweiten Zeile). Auswahl wie in den Tabellen (Klick, Strg+Klick, Umschalt+Klick, ↑/↓, Strg+A), Ziehen und Strg+Umschalt+↑/↓ verschieben die gewählten Elemente, Entf löscht. Im Lauf färbt der Zustand Knoten, Streifen und Karte (wartet blau, läuft blau mit Ladekreisel, verarbeitet grün mit Haken, fehlgeschlagen rot mit Fehlersymbol, dessen Tooltip den Grund nennt); die Auswahl bleibt als Rahmen sichtbar.',
    build(body) {
      let test = { steps: demo() };
      const flow = createTestFlow(null, {
        ...props(), steps: test.steps,
        onMove: ({ ids, target }) => { test = moveSteps(test, ids, target); flow.update({ steps: test.steps }); },
        onMoveBy: ({ ids, delta }) => { test = moveStepsBy(test, ids, delta); flow.update({ steps: test.steps }); flow.focus(); },
        onDelete: ({ ids }) => { test = removeSteps(test, ids); flow.update({ steps: test.steps }); },
      });
      flow.select(['a3']);
      const static_ = (steps, o) => { const f = createTestFlow(null, { ...props(), steps, ...o }); return box(f.element, 520); };
      const all = demo();
      body.append(
        row(sample('Werkzeugleiste: Knöpfe mit Symbol und Text (Ausnahme von der Leistenregel); „Hinzufügen“ öffnet bei jedem Klick das Menü der vier Arten', toolbar(640))),
        row(sample('Werkzeugleiste im schmalen Panel: nur Symbole (Name im Tooltip)', toolbar(240))),
        row(sample('bedienbar: Element 3 gewählt (ohne Fokus: Auswahlfläche, Rahmen im Kartenrand; mit Fokus Rahmen in der Akzentfarbe); Klick, Strg+Klick, Umschalt+Klick, Ziehen, Strg+Umschalt+↑/↓, Entf, Strg+A; Element 8 mit eigenem Namen (erzeugter Name in der zweiten Zeile), Element 10 unvollständig (Hinweis im erzeugten Namen, Play-Knopf gesperrt); „Senden“-Elemente tragen rechts den Play-Knopf (Einzelsenden, hier ohne Bus: Ladekreisel, dann kurz Haken)', box(flow.element, 520))),
        row(
          sample('Läuft: Elemente 1–4 verarbeitet, 5 läuft (Ladekreisel), 6–10 wartet; Element 3 gewählt (Rahmen statt Auswahlfläche), Ablauf gesperrt', static_(all, { locked: true, sendBlocked: true, run: runOf(all, (s, i) => ({ state: i < 4 ? 'done' : i === 4 ? 'active' : 'pending' })) }))),
        row(
          sample('Angehalten nach Fehler: Element 3 rot (darf nicht fehlschlagen), Fehlersymbol mit Tooltip „Erwartet: Ein · Empfangen: Aus“, die folgenden bleiben blau', static_(all, { run: runOf(all, (s, i) => (i < 2 ? { state: 'done' } : i === 2 ? { state: 'failed', reason: REASONS.a3 } : { state: 'pending' })) })),
          sample('Fertig mit erlaubtem Fehler: Element 7 rot (darf fehlschlagen), die folgenden grün; Tooltip „Erwartet: 45 % bis 55 % · Empfangen: 62 %“; Element 6 (Lesen) mit gelesenem Wert in eigener Zeile', static_(all, { run: runOf(all, (s) => (s.id === 'a7' ? { state: 'failed', reason: REASONS.a7 } : { state: 'done', ...(s.id === 'a6' && { value: { data: [158], small: false } }) })) }))),
        row(sample('Suspendiert (Kästchen „Suspendieren“): Elemente 2 und 3 mit Kopf links und den Streifen des Logikviewers, nach dem Lauf ohne Farbe; die grüne Achse läuft darüber hinweg', static_(all.slice(0, 4).map((s, i) => (i === 1 || i === 2 ? { ...s, suspended: true } : s)), { run: runOf(all.slice(0, 4), (s, i) => ({ state: i === 1 || i === 2 ? 'suspended' : 'done' })) }))),
        row(sample('Lesen ohne Antwort: Tooltip „Keine Antwort innerhalb von 3 s.“', static_(all.slice(4, 7), { run: runOf(all.slice(4, 7), (s, i) => (i === 0 ? { state: 'done' } : i === 1 ? { state: 'failed', reason: REASONS.a6 } : { state: 'pending' })) }))));
    } },
];

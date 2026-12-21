import { t, ask, messageBox, createFormDialog } from './bridge/editor-ui.mjs';
import { busLabel, entryLabel, errorDetail } from './labels.js';
import { entryBusId, moveTargets, moveProblem, moveSuggestion, nextFreeIa } from './plant-model.js';
import { fitOf } from './add-device-dialog.js';

const IA_FORM = /^\d{1,2}\.\d{1,2}\.\d{1,3}$/;

export const moveSpec = (bus, ia) => ({ line: bus.line, ...(bus.segment ? { segment: bus.segment } : {}), ...(ia ? { ia } : {}) });

export async function moveFit(api, entry) {
  if (entry.kind === 'coupler' || typeof api.linesFor !== 'function') return null;
  try { return fitOf(await api.linesFor(entry.productKey ? { product: entry.productKey } : { mask: entry.mask })); } catch { return null; }
}
const fitReason = (fit, bus) => { const f = fit?.byId.get(bus.id); return f && !f.fits ? f.reason : ''; };

function firstTarget(store, entry, targets, bus, fit) {
  const here = entryBusId(entry);
  const free = (b) => b.id !== here && !moveProblem(store.state, entry, b) && !fitReason(fit, b);
  return targets.find((b) => b.id === bus?.id) ?? targets.find((b) => free(b) && b.kind === 'line') ?? targets.find(free) ?? targets.find((b) => b.id !== here) ?? targets[0] ?? null;
}

function openDialog({ store, entry, bus, values, error, fit }) {
  const state = store.state;
  const base = moveTargets(state, entry);
  const backbone = state.lines.find((b) => b.kind === 'backbone');
  const targets = backbone && !base.includes(backbone) ? [...base, backbone] : base;
  const reasonOf = (b) => moveProblem(state, entry, b) || fitReason(fit, b);
  const start = values ?? { target: firstTarget(store, entry, targets, bus, fit)?.id ?? '', ia: '' };
  if (!values) start.ia = moveSuggestion(state, entry, state.lines.find((b) => b.id === start.target) ?? targets[0] ?? { id: '', line: '' });
  const example = '14.1.5';
  const dlg = createFormDialog(document.body, {
    title: t('Verschieben nach …'), icon: 'folder-move-outline', okLabel: t('Verschieben'), error,
    fields: [
      { key: 'target', label: t('Linie'), type: 'select', value: start.target, options: targets.map((b) => ({ value: b.id, label: busLabel(b), ...(b.kind === 'backbone' ? (reasonOf(b) ? { disabled: true, title: reasonOf(b) } : {}) : fitReason(fit, b) ? { disabled: true, title: fitReason(fit, b) } : {}) })), search: false },
      { key: 'ia', label: t('Physikalische Adresse'), value: start.ia, placeholder: example },
    ],
    validate: (v) => {
      const b = state.lines.find((x) => x.id === v.target);
      if (!b) return t('Die Ziellinie fehlt.');
      const problem = moveProblem(state, entry, b) || fitReason(fit, b);
      if (problem) return problem;
      const ia = String(v.ia).trim();
      if (ia === '' && entry.factory) return '';
      if (!IA_FORM.test(ia)) return t('Die Physikalische Adresse muss wie „{example}“ aussehen.', { example });
      const [area, line] = ia.split('.');
      return `${Number(area)}.${Number(line)}` === b.line ? '' : t('Die Adresse {ia} gehört nicht zur Linie {line} (erwartet {line}.n)', { ia, line: b.line });
    },
    note: () => (entry.factory ? t('Das Gerät ist im Werkszustand (15.15.255): ohne Adresse bleibt es dort, die ETS vergibt sie beim Programmieren.')
        : t('Die Adresse wird direkt am Gerät gesetzt, ohne Bus; Produkt, Seriennummer, Speicher und Ladezustand bleiben.')),
  });
  const sel = dlg.element.querySelector('[data-key="target"]');
  const ia = dlg.element.querySelector('[data-key="ia"]');
  const placeholderFor = (b) => (b ? (moveSuggestion(state, entry, b) || (nextFreeIa(state, b.line) ?? '')) : '') || example;
  const syncPlaceholder = () => { ia.placeholder = placeholderFor(state.lines.find((x) => x.id === sel.value)); };
  sel.addEventListener('change', syncPlaceholder);
  syncPlaceholder();
  let suggested = start.ia;
  sel.addEventListener('change', () => {
    const b = state.lines.find((x) => x.id === sel.value);
    if (!b || (ia.value.trim() !== '' && ia.value !== suggested)) return;
    suggested = moveSuggestion(state, entry, b);
    ia.value = suggested;
    ia.dispatchEvent(new Event('input', { bubbles: true }));
  });
  ia.addEventListener('input', () => ia.classList.remove('is-invalid'));
  return dlg.result;
}

export async function askMove({ api, store, entry, serial, bus = null }) {
  let values = null;
  let error = '';
  const fit = await moveFit(api, entry);
  for (;;) {
    const result = await openDialog({ store, entry, bus, values, error, fit });
    if (!result) return null;
    values = { target: result.target, ia: String(result.ia).trim() };
    const target = store.state.lines.find((b) => b.id === values.target);
    try { return await api.move(serial, moveSpec(target, values.ia)); } catch (err) { error = errorDetail(err); }
  }
}

export async function moveByDrop({ api, store, entry, bus }) {
  if (entryBusId(entry) === bus.id) return null;
  const problem = moveProblem(store.state, entry, bus);
  if (problem) { await messageBox(problem, { title: t('OpenKNX Virtual'), kind: 'warning' }); return null; }
  const unfit = fitReason(await moveFit(api, entry), bus);
  if (unfit) { await messageBox(unfit, { title: t('OpenKNX Virtual'), kind: 'warning' }); return null; }
  const ia = moveSuggestion(store.state, entry, bus);
  const changes = ia !== '' && ia !== entry.iaText;
  if (changes) {
    const name = entryLabel(entry);
    const params = { name, target: busLabel(bus), from: entry.iaText, to: ia };
    const question = t('„{name}“ nach {target} verschieben? Die Physikalische Adresse ändert sich von {from} auf {to}.', params);
    if (!(await ask(question, { title: t('Gerät verschieben'), icon: 'help-circle-outline', buttons: [{ label: t('Verschieben'), value: true, primary: true }, { label: t('Abbrechen'), value: false }] }))) return null;
  }
  return api.move(entry.key, moveSpec(bus, ia));
}

export function guardDropTargets({ api, store, tree, entry }) {
  const changed = [];
  let done = false;
  const refuse = (n) => { if (n.dropDevice) { n.dropDevice = false; changed.push(n); } };
  const buses = [...tree.byKey.values()].filter((n) => n.kind === 'bus' && n.dropDevice && n.bus && n.bus.id !== entryBusId(entry));
  for (const n of buses) if (moveProblem(store.state, entry, n.bus)) refuse(n);
  moveFit(api, entry).then((fit) => { if (!done) for (const n of buses) if (fitReason(fit, n.bus)) refuse(n); });
  return () => { done = true; for (const n of changed.splice(0)) n.dropDevice = true; };
}

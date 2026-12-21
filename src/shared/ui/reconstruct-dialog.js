import { el } from './dom.js';
import { createImportDialog } from './import-dialog.js';
import { t, tn } from './i18n.js';
import { N_ } from '../core/i18n.js';
import { loadPrepared, createPrepared, createPrepareView } from './reconstruct-prepare.js';
import { createOnlineLookup, canSearchOnline } from './reconstruct-online.js';
import { progressState, progressFraction, progressText, progressSettled } from './row-progress.js';

const ICONS = { waiting: 'clock-outline', running: 'loading mdi-spin', ok: 'check-circle-outline', skipped: 'minus-circle-outline', error: 'alert-circle-outline', cancelled: 'cancel' };
const STEP_TEXT = { waiting: N_('Wartet'), running: N_('Läuft …'), ok: N_('Fertig'), skipped: N_('Übersprungen'), error: N_('Fehler'), cancelled: N_('Abgebrochen') };
const SUMMARY_PARTS = [['ok', N_('{n} rekonstruiert')], ['skipped', N_('{n} übersprungen')], ['error', N_('{n} mit Fehler')], ['cancelled', N_('{n} abgebrochen')]];

export function createReconstructDialog(host, { title = t('Rekonstruktion'), subtitle = '', entries: initialEntries = [], cancelNote = '', onCancel, onClose, onOpen, prepare = null } = {}) {
  let entries = initialEntries;
  let phase = prepare ? 'prepare' : 'run';
  let prepared = null;
  let lookup = null;
  let finished = false;
  const sigs = new Map();
  const userOpen = new Map();
  const wasRunning = new Set();
  const list = el('div', 'import-list recon-list', { role: 'list' });
  const blocks = new Map();

  const build = (e) => {
    const toggle = el('button', 'recon-toggle', { type: 'button', 'aria-expanded': 'false' }, el('span', 'mdi mdi-chevron-right', { 'aria-hidden': 'true' }));
    const icon = el('span', 'recon-icon mdi');
    const name = el('span', 'recon-name', { text: e.name, title: e.name });
    const fill = el('span', 'recon-bar-fill');
    const bar = el('span', 'recon-bar', { role: 'progressbar', 'aria-valuemin': '0', 'aria-valuemax': '100' }, fill);
    const text = el('span', 'recon-state');
    const steps = el('ol', 'recon-steps');
    const result = el('div', 'recon-result');
    const root = el('section', 'recon-device', { role: 'listitem', 'data-device': String(e.id) },
      el('div', 'recon-head', {}, toggle, icon, name, bar, text), result, steps);
    toggle.addEventListener('click', () => { userOpen.set(e.id, toggle.getAttribute('aria-expanded') !== 'true'); paint(e); });
    list.append(root);
    return { root, toggle, icon, fill, bar, text, steps, result };
  };
  for (const e of entries) blocks.set(e.id, build(e));
  const prepBox = el('div', 'recon-prep-box', {});

  const viewOf = (e) => {
    const rep = e.report?.() ?? {};
    let state = progressState(e.item);
    if (state === 'ok' && rep.error) state = 'error';
    return { rep, state, warn: state === 'ok' && (e.item.warn === true || (rep.hints?.length ?? 0) > 0) };
  };

  function paint(e) {
    const b = blocks.get(e.id);
    const { rep, state, warn } = viewOf(e);
    const item = e.item;
    const frac = state === 'ok' ? 1 : progressFraction(item);
    const sig = JSON.stringify([state, warn, frac, progressText(item), rep, item.steps, finished, userOpen.get(e.id) ?? null]);
    if (sigs.get(e.id) === sig) return;
    sigs.set(e.id, sig);
    b.root.className = `recon-device is-${state}${warn ? ' is-warn' : ''}`;
    b.icon.className = `recon-icon mdi mdi-${warn ? 'alert-outline' : ICONS[state]}`;
    b.fill.style.width = `${Math.round(frac * 100)}%`;
    b.bar.setAttribute('aria-valuenow', String(Math.round(frac * 100)));
    const text = state === 'ok' ? t('Fertig') : state === 'error' ? t('Fehler') : progressText(item);
    b.text.textContent = text;
    b.text.title = text;
    const rows = b.rows ??= new Map();
    const nodes = item.steps.map((s) => {
      const stext = s.text || (s.state === 'running' && s.progress != null ? t('{prozent} %', { prozent: Math.floor(Math.min(1, Math.max(0, s.progress)) * 100) }) : t(STEP_TEXT[s.state] ?? STEP_TEXT.waiting));
      let r = rows.get(s.id);
      if (!r) {
        r = { icon: el('span', '', { 'aria-hidden': 'true' }), name: el('span', 'recon-step-name'), text: el('span', 'recon-step-text') };
        r.li = el('li', '', { 'data-step': s.id }, r.icon, r.name, r.text);
        rows.set(s.id, r);
      }
      const cls = `recon-step is-${s.state}`;
      if (r.cls !== cls) { r.cls = cls; r.li.className = cls; }
      const icon = `recon-icon mdi mdi-${ICONS[s.state] ?? ICONS.waiting}`;
      if (r.iconCls !== icon) { r.iconCls = icon; r.icon.className = icon; }
      const label = t(s.label);
      if (r.label !== label) { r.label = label; r.name.textContent = label; }
      if (r.stext !== stext) { r.stext = stext; r.text.textContent = stext; r.text.title = stext; }
      return r.li;
    });
    for (const id of [...rows.keys()]) if (!item.steps.some((s) => s.id === id)) rows.delete(id);
    const keep = new Set(nodes);
    for (const c of [...b.steps.childNodes]) if (!keep.has(c)) c.remove();
    nodes.forEach((n, i) => { if (b.steps.childNodes[i] !== n) b.steps.insertBefore(n, b.steps.childNodes[i] ?? null); });
    const auto = entries.length === 1 || state === 'running' || state === 'error';
    const open = userOpen.has(e.id) ? userOpen.get(e.id) : auto;
    b.toggle.setAttribute('aria-expanded', String(open));
    b.toggle.setAttribute('aria-label', open ? t('Schritte zuklappen') : t('Schritte aufklappen'));
    b.toggle.firstChild.className = `mdi mdi-chevron-${open ? 'down' : 'right'}`;
    b.steps.hidden = !open;
    const parts = [];
    if (rep.summary) parts.push(el('div', 'recon-summary', { text: rep.summary }));
    if (rep.note) parts.push(el('div', 'recon-note', { text: rep.note }));
    if (rep.error) parts.push(el('div', 'recon-error', {}, el('span', 'recon-icon mdi mdi-alert-circle-outline', { 'aria-hidden': 'true' }), el('span', '', { text: rep.error })));
    for (const h of rep.hints ?? []) parts.push(el('div', 'recon-hint', {}, el('span', 'recon-icon mdi mdi-alert-outline', { 'aria-hidden': 'true' }), el('span', '', { text: h })));
    if (finished && rep.open) {
      const a = el('a', 'recon-open', { href: rep.open.href, 'data-action': 'reconstruct-open' }, el('span', 'mdi mdi-open-in-new', { 'aria-hidden': 'true' }), el('span', '', { text: rep.open.label }));
      a.addEventListener('click', () => { api.destroy(); onOpen?.(); });
      parts.push(a);
    }
    b.result.replaceChildren(...parts);
    b.result.hidden = !parts.length;
    if (state === 'running' && !wasRunning.has(e.id)) { wasRunning.add(e.id); b.root.scrollIntoView?.({ block: 'nearest' }); }
  }

  const count = () => (phase === 'prepare' ? ''
    : tn(entries.length, '{n} von 1 Gerät', '{n} von {gesamt} Geräten', { n: entries.filter((e) => progressSettled(e.item)).length, gesamt: entries.length }));
  const fraction = () => (phase === 'prepare' ? 0 : entries.length ? entries.reduce((a, e) => a + (progressSettled(e.item) ? 1 : progressFraction(e.item)), 0) / entries.length : 1);
  function summaryText(cancelled) {
    const states = entries.map((e) => viewOf(e).state);
    const parts = SUMMARY_PARTS.map(([s, key]) => [states.filter((x) => x === s).length, key]).filter(([c]) => c > 0).map(([c, key]) => t(key, { n: c }));
    return cancelled ? t('Rekonstruktion abgebrochen: {parts}', { parts: parts.join(' · ') }) : t('Rekonstruktion beendet: {parts}', { parts: parts.join(' · ') });
  }

  const dlg = createImportDialog(host, {
    title, ...(subtitle && { file: { name: subtitle } }), steps: [], body: list,
    cancelNote: cancelNote || t('Wird abgebrochen – das laufende Gerät wird noch fertig bearbeitet, fertige Geräte bleiben übernommen …'),
    onCancel: () => { onCancel?.(); },
    onClose: () => { lookup?.destroy(); if (!finished && phase === 'run') onCancel?.(); onClose?.(); },
  });
  list.setAttribute('aria-label', title);

  function update() {
    if (dlg.closed) return;
    if (phase === 'prepare') { dlg.update({ count: count(), fraction: 0, progress: false }); return; }
    for (const e of entries) paint(e);
    dlg.update({ count: count(), fraction: fraction() });
  }
  update();

  let starting = false;
  let loadError = '';
  const prepButtons = (why) => [
    { label: t('Rekonstruieren'), primary: true, action: 'reconstruct-start', disabled: !!why || starting, ...(why && { title: why }), onClick: startRun },
    { label: t('Abbrechen'), cancel: true, action: 'reconstruct-prepare-cancel', onClick: () => api.destroy() },
  ];
  function syncPrepare() {
    if (phase !== 'prepare' || dlg.closed) return;
    dlg.update({ buttons: prepButtons(prepared ? prepared.why() : loadError || t('Die Kataloge werden geladen …')), count: count(), fraction: 0 });
  }
  async function startRun() {
    if (phase !== 'prepare' || starting || !prepared || prepared.why()) return;
    starting = true;
    syncPrepare();
    try { await prepare.onStart(prepared.selection()); } catch (e) {
      if (phase === 'prepare' && !dlg.closed) { starting = false; prepBox.prepend(el('p', 'recon-prep-error', { role: 'alert', text: e?.message ?? String(e) })); syncPrepare(); } else if (phase === 'run' && !finished && !dlg.closed) {
        api.finish(t('Rekonstruktion fehlgeschlagen: {grund}', { grund: e?.message ?? String(e) }));
      }
    }
  }
  if (prepare) {
    list.removeAttribute('role');
    prepBox.append(el('p', 'recon-prep-loading', { text: t('Die Kataloge werden geladen …') }));
    list.append(prepBox);
    syncPrepare();
    const load = () => loadPrepared({ api: prepare.api, project: prepare.project, rowsFor: prepare.rowsFor, catalogs: prepare.catalogs });
    load().then(({ rows, index }) => {
      if (dlg.closed || phase !== 'prepare') return;
      prepared = createPrepared(rows, { project: prepare.project, canAdd: prepare.canAdd !== false, readOnly: !!prepare.readOnly, index, parts: prepare.parts });
      let view = null;
      if (prepare.online && index && rows.some(canSearchOnline)) {
        lookup = createOnlineLookup({
          online: prepare.online, rows: () => prepared.rows,
          reload: async () => { const next = await load(); if (!dlg.closed && phase === 'prepare') { prepared.setData(next.rows, next.index); } },
          onChange: () => { if (dlg.closed || phase !== 'prepare') return; view?.redraw(); syncPrepare(); },
        });
        prepared.hold = () => lookup.busy();
      }
      view = createPrepareView(prepared, { onChange: syncPrepare, online: lookup });
      prepBox.replaceChildren(view.element);
      update();
      syncPrepare();
      lookup?.start();
    }).catch((e) => {
      if (!dlg.closed && phase === 'prepare') {
        loadError = e?.message ?? String(e);
        prepBox.replaceChildren(el('p', 'recon-prep-error', { role: 'alert', text: loadError }));
        syncPrepare();
      }
    });
  }

  const api = {
    result: dlg.result,
    element: dlg.element,
    get cancelled() { return dlg.cancelled; },
    get closed() { return dlg.closed; },
    get phase() { return phase; },
    get prepared() { return prepared; },
    update,
    begin(next) {
      if (dlg.closed || phase !== 'prepare') return;
      entries = next;
      phase = 'run';
      prepBox.hidden = true;
      list.setAttribute('role', 'list');
      for (const e of entries) blocks.set(e.id, build(e));
      dlg.update({ buttons: null, cancellable: true, progress: true });
      update();
    },
    finish(summary) {
      if (dlg.closed) return;
      finished = true;
      for (const e of entries) paint(e);
      dlg.update({ count: count(), fraction: fraction(), cancellable: false });
      dlg.finish(summary ?? summaryText(dlg.cancelled));
    },
    cancellable(on) { dlg.update({ cancellable: !!on }); },
    destroy() { dlg.destroy(); },
  };
  return api;
}

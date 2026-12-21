import { el, NO_AUTOFILL } from './dom.js';
import { t, tn } from './i18n.js';
import { ask } from './dialog.js';
import { createDialogFrame } from './dialog-frame.js';
import { createUiSelect } from './ui-select.js';
import { createQueryEditor } from './search-builder.js';
import { folderSpec, FOLDER_KINDS } from './project-search-fields.js';
import { FOLDER_NAME_MAX, isDeviceKind, folderLabel, folderNameToSave } from '../core/search-folders.js';

const FOLDER_KIND_LABELS = {
  'devices-all': () => t('Geräte (Immer)'),
  buildings: () => t('Geräte (Gebäude)'),
  topology: () => t('Geräte (Topologie)'),
  gas: () => t('Gruppenadressen'),
};
const DEVICE_VIEWS = ['devices-all', 'buildings', 'topology'];
const DEVICE_VIEW_LABELS = {
  'devices-all': () => t('Immer'),
  buildings: () => t('Nur Gebäudeansicht'),
  topology: () => t('Nur Topologieansicht'),
};
export const folderKindLabel = (kind) => FOLDER_KIND_LABELS[kind]?.() ?? String(kind);

function countText(kind, n) {
  if (isDeviceKind(kind)) return tn(n, '1 Gerät', '{n} Geräte');
  if (kind === 'gas') return tn(n, '1 Gruppenadresse', '{n} Gruppenadressen');
  return String(n);
}

export function askSearchFolder({ folder = null, kind = 'buildings', gaStyle = 'ThreeLevel', count = null, host = document.body } = {}) {
  let curKind = FOLDER_KINDS.includes(folder?.kind) ? folder.kind : (FOLDER_KINDS.includes(kind) ? kind : 'buildings');
  const title = folder ? t('Suchordner bearbeiten') : t('Neuer Suchordner');
  let resolve;
  const result = new Promise((r) => { resolve = r; });
  let closed = false;
  let valid = true;
  let query = folder?.query ?? '';
  let req = 0;

  const frame = createDialogFrame({ kind: 'info', size: 'm', title, icon: 'folder-search-outline', className: 'search-folder-dialog', enterSubmits: false, onCancel: () => done(null) });

  const nameInput = el('input', 'ui-input sf-name', { id: 'sf-name', type: 'text', maxlength: String(FOLDER_NAME_MAX), spellcheck: 'false', 'aria-label': t('Name'), ...NO_AUTOFILL });
  nameInput.value = folder ? folderLabel(folder, t) : '';
  let lastView = isDeviceKind(curKind) ? curKind : 'devices-all';
  const kindSel = createUiSelect(null, {
    cls: 'sf-kind', attrs: { 'aria-label': t('Inhalt') }, search: false, value: curKind === 'gas' ? 'gas' : 'devices',
    options: [{ value: 'devices', label: t('Geräte') }, { value: 'gas', label: t('Gruppenadressen') }],
  });
  const viewSel = createUiSelect(null, {
    cls: 'sf-view', attrs: { 'aria-label': t('Ansicht') }, search: false, value: lastView,
    options: DEVICE_VIEWS.map((k) => ({ value: k, label: DEVICE_VIEW_LABELS[k]() })),
  });
  const viewRow = el('span', 'sf-view-row', {}, viewSel.element);
  viewRow.hidden = curKind === 'gas';
  const viewLabel = el('span', 'sf-label', { text: t('Ansicht') });
  viewLabel.hidden = curKind === 'gas';
  const head = el('div', 'sf-head', {},
    el('label', 'sf-label', { for: 'sf-name', text: t('Name') }), nameInput,
    el('span', 'sf-label', { text: t('Inhalt') }), kindSel.element,
    viewLabel, viewRow);

  const hits = count ? el('div', 'sf-hits', { 'aria-live': 'polite' }) : null;
  const showHits = (n) => {
    if (!hits) return;
    hits.replaceChildren();
    if (n == null) return;
    hits.append(`${t('Im aktuellen Projekt:')} `, el('b', '', { text: countText(curKind, n) }));
  };
  async function updateHits(text, ok) {
    if (!count) return;
    const my = ++req;
    if (!ok) { showHits(null); return; }
    let n = null;
    try { n = await count(curKind, text); } catch { n = null; }
    if (my === req && !closed) showHits(Number.isFinite(n) ? n : null);
  }

  const cancel = el('button', 'msg-btn is-cancel', { type: 'button', text: t('Abbrechen') });
  const save = el('button', 'msg-btn is-primary', { type: 'button', text: t('Speichern') });
  const refreshSave = () => {
    const noName = !nameInput.value.trim();
    save.disabled = noName || !valid;
    save.title = noName ? t('Bitte zuerst einen Namen eingeben') : (valid ? '' : t('Bitte zuerst die rot markierten Bedingungen korrigieren'));
  };

  function done(v) {
    if (closed) return;
    closed = true;
    editor.destroy();
    kindSel.destroy();
    viewSel.destroy();
    frame.close();
    resolve(v);
  }
  function submit() {
    if (save.disabled) return;
    done({ name: folderNameToSave(folder, nameInput.value.trim(), t), kind: curKind, query: editor.getText() });
  }

  const editor = createQueryEditor({
    fields: folderSpec(curKind).fields, gaStyle, text: query,
    onChange: (text, ok) => {
      query = text;
      valid = ok;
      refreshSave();
      updateHits(text, ok);
    },
    onSubmit: submit,
  });
  frame.statusEl.append(...editor.toggles);
  frame.setButtons([save, cancel]);

  let switching = false;
  const showView = () => { viewRow.hidden = viewLabel.hidden = curKind === 'gas'; };
  viewSel.update({ onChange: (v) => {
    if (!DEVICE_VIEWS.includes(v) || v === curKind) return;
    lastView = v;
    if (isDeviceKind(curKind)) { curKind = v; updateHits(editor.getText(), valid); }
  } });
  kindSel.update({ onChange: async (v) => {
    const next = v === 'gas' ? 'gas' : lastView;
    if (switching || next === curKind) return;
    if (editor.getText()) {
      switching = true;
      const yes = await ask(t('Beim Wechsel des Inhalts werden die Bedingungen entfernt. Fortfahren?'),
        { title: t('Inhalt wechseln'), kind: 'warning', icon: 'alert-outline', buttons: [{ label: t('Ja'), value: true }, { label: t('Nein'), value: false, primary: true }] });
      switching = false;
      if (closed) return;
      if (!yes) { kindSel.element.value = curKind === 'gas' ? 'gas' : 'devices'; return; }
    }
    curKind = next;
    showView();
    editor.setFields(folderSpec(curKind).fields, '');
  } });

  nameInput.addEventListener('input', refreshSave);
  nameInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); submit(); } });
  cancel.addEventListener('click', () => done(null));
  save.addEventListener('click', submit);

  frame.body.append(el('div', 'sf-main', {}, head, editor.element, ...(hits ? [hits] : [])));
  frame.open(host);
  nameInput.focus();
  return result;
}

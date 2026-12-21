import { el } from './dom.js';
import { isDeleteKey } from './keys.js';
import { registerRegionKeys } from './region-keys.js';
import { t, tn, pt } from './i18n.js';
import { createColumnTable } from './column-table.js';
import { createContextMenu } from './context-menu.js';
import { fmtSize } from './import-dialog.js';
import { createToolbarFit } from './toolbar-fit.js';

const kindText = (a) => (a.kind === 'etsApp' ? t('ETS App') : t('Datei'));
const ICON = { etsApp: 'puzzle-outline', file: 'paperclip' };
export const attachmentIcon = (a) => ICON[a?.kind] ?? ICON.file;

export function createAttachmentsPage({ list = [], readonly = false, selected = null, onSelect, onDownload, onAdd, onRemove } = {}) {
  let cur = list ?? [];
  let sel = selected;
  let table = null;
  const menu = createContextMenu();
  const btn = (action, icon, text) => el('button', 'tool-btn', { type: 'button', 'data-action': action, title: text, 'aria-label': text }, el('span', `mdi mdi-${icon}`), el('span', 'tool-btn-text', { text }));
  const count = el('span', 'project-adv-count');
  const add = readonly ? null : btn('attachment-add', 'paperclip-plus', t('Datei anhängen'));
  const download = btn('attachment-download', 'download', pt('Anhang', 'Herunterladen'));
  const remove = readonly ? null : btn('attachment-remove', 'delete-outline', t('Entfernen'));
  const file = readonly ? null : el('input', '', { type: 'file', multiple: '', hidden: '', 'data-action': 'attachment-file' });
  const toolbar = el('div', 'cat-toolbar', {}, add, download, remove, file, el('span', 'tool-sep'), count);
  const bar = el('div', 'cat-top project-adv-bar', {}, toolbar);
  for (const [b, prio] of [[add, '2'], [download, '1'], [remove, '0']]) if (b) b.dataset.fitPrio = prio;
  const toolFit = createToolbarFit(toolbar);
  const box = el('div', 'project-adv-table');
  const empty = el('p', 'project-adv-empty', { text: readonly ? t('Keine Anhänge im Projekt.') : t('Keine Anhänge im Projekt. Mit „Datei anhängen“ oder per Drag & Drop hinzufügen.') });
  const element = el('div', 'project-adv-view project-adv-attachments-view', {}, bar, box, empty);

  const current = () => cur.find((a) => a.name === sel) ?? null;
  function syncButtons() {
    const a = current();
    download.disabled = !a;
    if (remove) remove.disabled = !a;
    empty.hidden = cur.length > 0;
  }
  function select(name) {
    if (sel === name) return;
    sel = name;
    for (const tr of box.querySelectorAll('tbody tr')) tr.classList.toggle('selected', tr.dataset.attachment === name);
    syncButtons();
    onSelect?.(name);
  }
  const items = (a) => [
    ...(readonly ? [] : [{ action: 'add', icon: 'paperclip-plus', label: t('Datei anhängen') }, { separator: true }]),
    { action: 'download', icon: 'download', label: pt('Anhang', 'Herunterladen'), disabled: !a },
    ...(readonly ? [] : [{ action: 'remove', icon: 'delete-outline', label: t('Entfernen'), shortcut: 'delete', disabled: !a }]),
  ];
  function run(action) {
    const a = current();
    if (action === 'add') file?.click();
    else if (action === 'download' && a) onDownload?.(a.name);
    else if (action === 'remove' && a) onRemove?.(a.name);
  }

  const config = () => ({
    storeKey: 'openknx.cols.advattachments', cls: 'data-table project-devices-table project-adv-attachments-table', fitCells: true, lead: true,
    columns: [
      { key: 'name', title: t('Name'), grow: 3, sample: 'Floorplan-2026-01.pdf' },
      { key: 'kind', title: t('Typ'), sample: t('ETS App') },
      { key: 'size', title: t('Größe'), sample: '1.234 KiB' },
    ],
    items: cur, onChange: redraw,
    value: (a, key) => (key === 'size' ? a.size ?? -1 : key === 'kind' ? kindText(a) : String(a[key] ?? '')),
    row: (a) => {
      const tr = el('tr', a.name === sel ? 'selected' : '', { 'data-attachment': a.name, tabindex: '-1' });
      tr.addEventListener('click', () => select(a.name));
      tr.addEventListener('dblclick', () => { select(a.name); onDownload?.(a.name); });
      tr.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        select(a.name);
        menu.open(items(a), e.clientX, e.clientY, run, { target: e.target });
      });
      return {
        tr, lead: el('span', `mdi mdi-${attachmentIcon(a)}`, { 'aria-hidden': 'true' }),
        cells: { name: a.name, kind: kindText(a), size: Number.isFinite(a.size) ? fmtSize(a.size) : '' },
      };
    },
  });
  function redraw() {
    count.textContent = tn(cur.length, '1 Anhang', '{n} Anhänge');
    if (!table) table = createColumnTable(box, config()); else table.update(config());
    syncButtons();
  }

  add?.addEventListener('click', () => file.click());
  download.addEventListener('click', () => run('download'));
  remove?.addEventListener('click', () => run('remove'));
  file?.addEventListener('change', () => { const files = [...(file.files ?? [])]; file.value = ''; if (files.length) onAdd?.(files); });
  element.addEventListener('keydown', (e) => {
    if (remove && isDeleteKey(e)) { e.preventDefault(); run('remove'); }
  });
  const offKeys = registerRegionKeys(box, { rowSel: 'tbody tr[data-attachment]' });
  if (!readonly) {
    const hasFiles = (e) => [...(e.dataTransfer?.types ?? [])].includes('Files');
    element.addEventListener('dragover', (e) => { if (!hasFiles(e)) return; e.preventDefault(); element.classList.add('is-drop'); });
    element.addEventListener('dragleave', (e) => { if (!element.contains(e.relatedTarget)) element.classList.remove('is-drop'); });
    element.addEventListener('drop', (e) => {
      element.classList.remove('is-drop');
      const files = [...(e.dataTransfer?.files ?? [])];
      if (!files.length) return;
      e.preventDefault();
      onAdd?.(files);
    });
  }
  redraw();
  return {
    element,
    update({ list: next, selected: s } = {}) {
      if (next) cur = next;
      if (s !== undefined) sel = s;
      if (sel && !cur.some((a) => a.name === sel)) sel = null;
      redraw();
    },
    destroy() { offKeys(); toolFit.destroy(); menu.destroy(); table?.destroy(); table = null; element.remove(); },
  };
}

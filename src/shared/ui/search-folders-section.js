import { el } from './dom.js';
import { t } from './i18n.js';
import { collatorFor } from './collator.js';
import { ask } from './dialog.js';
import { askSearchFolder, folderKindLabel } from './search-folder-dialog.js';
import { createColumnTable } from './column-table.js';
import { createContextMenu } from './context-menu.js';
import { createTableSelection } from './table-select.js';
import { createToolbarFit } from './toolbar-fit.js';
import { FOLDER_KINDS, folderLabel } from '../core/search-folders.js';

const kindRank = (kind) => { const i = FOLDER_KINDS.indexOf(kind); return i < 0 ? FOLDER_KINDS.length : i; };
const NAME_ORDER = collatorFor(undefined, { sensitivity: 'base' });
const byKindAndName = (a, b) => kindRank(a.kind) - kindRank(b.kind) || NAME_ORDER.compare(folderLabel(a, t), folderLabel(b, t));

export function renderSearchFoldersSection(ctx, { sectionHead }) {
  const api = () => ctx.config.api.searchFolders;
  const body = el('div', 'settings-search-folders-body');
  const state = { items: [], loaded: false, error: '' };
  const fail = (e) => ctx.setStatus?.(e?.message ?? String(e), true);
  const ctxMenu = createContextMenu();
  let selected = null;
  let tbl = null;
  let sel = null;
  let editBtn = null;
  let removeBtn = null;
  let barFit = null;
  const root = el('section', 'settings-section settings-search-folders', { 'data-section': 'search-folders' });

  function teardown() { sel?.destroy(); tbl?.destroy(); barFit?.destroy(); sel = null; tbl = null; barFit = null; editBtn = null; removeBtn = null; }
  const syncActions = () => { for (const b of [editBtn, removeBtn]) if (b) b.disabled = selected == null; };
  const button = (action, icon, label, onClick, title = '') => {
    const b = el('button', 'tool-btn', { type: 'button', 'data-action': action, ...(title && { title }) }, el('span', `mdi mdi-${icon}`), el('span', 'tool-btn-text', { text: label }));
    b.addEventListener('click', onClick);
    return b;
  };
  const byId = (id) => state.items.find((f) => f.id === id);

  function draw() {
    teardown();
    if (state.error) { body.replaceChildren(el('p', 'settings-hint is-error', { text: state.error })); return; }
    if (selected != null && !byId(selected)) selected = null;
    const prio = (b, n) => { b.dataset.fitPrio = String(n); return b; };
    const toolbar = el('div', 'cat-toolbar', {},
      prio(button('add-search-folder', 'plus', t('Hinzufügen'), () => editFolder(), t('Eigenen Suchordner hinzufügen')), 2),
      prio(editBtn = button('edit-search-folder', 'pencil-outline', t('Bearbeiten'), () => { const f = byId(selected); if (f) editFolder(f); }, t('Suchordner bearbeiten')), 1),
      prio(removeBtn = button('remove-search-folder', 'delete-outline', t('Löschen'), () => { const f = byId(selected); if (f) removeFolder(f); }, t('Suchordner löschen')), 0));
    const bar = el('div', 'cat-top settings-keyring-bar', {}, toolbar);
    barFit = createToolbarFit(toolbar, { room: () => bar.clientWidth });
    const box = el('div', 'settings-master-table');
    const config = () => ({
      simple: true, cls: 'data-table project-devices-table settings-master-cols', fitCells: true, lead: true,
      columns: [
        { key: 'name', title: t('Name'), sample: 'Mein Suchordner' },
        { key: 'kind', title: t('Inhalt'), sample: 'Geräte (Topologie)' },
        { key: 'query', title: t('Suchtext'), grow: 3, sample: t('(leer – zeigt alles)') },
      ],
      items: [...state.items].sort(byKindAndName), emptyText: state.loaded ? t('Noch keine eigenen Suchordner angelegt.') : t('Suchordner werden gelesen …'),
      onChange: () => { tbl?.update(config()); sel?.sync(); }, defaultSort: { key: 'kind', dir: 1 },
      value: (f, k) => (k === 'kind' ? kindRank(f.kind) : k === 'name' ? folderLabel(f, t) : f.query ?? ''),
      row: (f) => ({
        tr: el('tr', f.id === selected ? 'selected' : '', { 'data-search-folder': f.id, tabindex: '-1' }),
        lead: el('span', 'mdi mdi-folder-search is-folder', { 'aria-hidden': 'true' }),
        cells: { name: folderLabel(f, t), kind: folderKindLabel(f.kind), query: f.query || t('(leer – zeigt alles)') },
        titles: f.query ? { query: f.query } : {},
      }),
    });
    tbl = createColumnTable(box, config());
    const openMenu = (e) => ctxMenu.open([
      { action: 'edit', icon: 'pencil-outline', label: t('Bearbeiten'), shortcut: 'enter' },
      { action: 'remove', icon: 'delete-outline', label: t('Löschen'), shortcut: 'delete' },
    ], e.clientX, e.clientY, (action) => { const f = byId(selected); if (!f) return; if (action === 'edit') editFolder(f); else removeFolder(f); }, { target: e.target });
    sel = createTableSelection(box, {
      attr: 'data-search-folder', multi: false, parseId: (v) => v,
      onChange: ({ active }) => { selected = active; syncActions(); },
      onContextMenu: (id, e) => { e.preventDefault(); openMenu(e); },
      onOpen: (id) => { const f = byId(id); if (f) editFolder(f); },
      keyHandlers: { onOpen: (tr) => { const f = byId(tr?.dataset?.searchFolder ?? selected); if (f) editFolder(f); }, onDelete: () => { const f = byId(selected); if (f) removeFolder(f); } },
    });
    if (selected != null) sel.set({ ids: [selected], active: selected, anchor: selected });
    sel.sync();
    syncActions();
    body.replaceChildren(el('div', 'settings-master-list', {}, bar, box));
  }

  async function load() {
    try { state.items = await api().list(); state.error = ''; } catch (e) { state.error = e?.message ?? String(e); fail(e); }
    state.loaded = true;
    draw();
  }
  async function reload() {
    await load();
    try { ctx.refreshSearchFolders?.(); } catch { }
  }

  async function editFolder(existing = null) {
    const v = await askSearchFolder({
      folder: existing, gaStyle: ctx.searchFolderGaStyle?.() ?? 'ThreeLevel',
      count: ctx.searchFolderCount ? (kind, query) => ctx.searchFolderCount(kind, query) : null,
    });
    if (!v) return;
    try {
      if (existing) await api().update(existing.id, v); else await api().create(v);
    } catch (e) { fail(e); }
    await reload();
  }

  async function removeFolder(f) {
    const yes = await ask(t('Suchordner „{name}“ endgültig löschen?', { name: folderLabel(f, t) }),
      { title: t('Suchordner löschen'), kind: 'danger', icon: 'alert-outline', buttons: [{ label: t('Ja'), value: true }, { label: t('Nein'), value: false, primary: true }] });
    if (!yes) return;
    try { await api().remove(f.id); } catch (e) { fail(e); }
    await reload();
  }

  draw();
  load();
  root.append(
    sectionHead('folder-search-outline', t('Suchordner')),
    el('p', 'settings-hint', { text: t('Gespeicherte Suchen, die für alle Projekte gelten. Sie stehen im Baum unter „Suchordner“ und zeigen immer die aktuellen Treffer.') }),
    body);
  return root;
}

import { el } from './dom.js';
import { t } from './i18n.js';
import { NATURAL_BASE } from './collator.js';
import { dsec, emptyNote } from './props-panel.js';
import { folderFilter } from './project-search-fields.js';
import { askSearchFolder, folderKindLabel } from './search-folder-dialog.js';
import { FOLDER_KINDS, folderLabel } from '../core/search-folders.js';

const FOLDER_SELS = ['tfolder', 'bfolder', 'gfolder'];
const SEL_OF_KIND = { topology: 'tfolder', buildings: 'bfolder', gas: 'gfolder' };
const KIND_OF_SEL = { tfolder: 'topology', bfolder: 'buildings', gfolder: 'gas' };
const kindFitsSel = (kind, selKind) => kind === KIND_OF_SEL[selKind] || (kind === 'devices-all' && (selKind === 'tfolder' || selKind === 'bfolder'));
export const isFolderSel = (sel) => FOLDER_SELS.includes(sel?.kind);
const FOLDER_KEY = 'sfolder:';
export const FOLDER_LOAD_KEY = 'sfload:';
export const isFolderKey = (key) => typeof key === 'string' && key.startsWith(FOLDER_KEY);
const defaultKindOfPanel = (panel) => (panel === 'groups' ? 'gas' : panel === 'buildings' ? 'buildings' : 'topology');

const nameOf = (f) => folderLabel(f, t);
const byName = (a, b) => NATURAL_BASE.compare(nameOf(a), nameOf(b));

export function createProjectSearchFolders(deps) {
  const { api, setStatus, ask, YES_NO_SAFE, readonly = false, rowsOf, kidsOf, gaStyle, nav, changed } = deps;
  const enabled = !readonly && !!api?.searchFolders;
  let items = [];
  let loaded = false;
  let failed = false;
  let loading = null;

  async function load() {
    try {
      const list = await api.searchFolders.list();
      items = Array.isArray(list) ? list : [];
      loaded = true;
      failed = false;
    } catch (e) {
      failed = true;
      setStatus(e?.message ?? String(e), e);
    }
  }
  function ensure() {
    if (!enabled || loaded || failed) return Promise.resolve();
    loading ??= load().finally(() => { loading = null; });
    return loading;
  }
  async function reload() {
    if (!enabled) return;
    await (loading ?? Promise.resolve());
    loading = load().finally(() => { loading = null; });
    await loading;
  }

  let memo = new WeakMap();
  const memoOf = (project) => {
    let m = memo.get(project);
    if (!m) { m = new Map(); memo.set(project, m); queueMicrotask(() => { memo = new WeakMap(); }); }
    return m;
  };
  const cached = (d, key, make) => {
    const m = memoOf(d.project);
    if (!m.has(key)) m.set(key, make());
    return m.get(key);
  };
  const rowsFor = (d, kind) => cached(d, `rows:${kind}`, () => rowsOf(d, kind));

  const own = (kind) => items.filter((f) => FOLDER_KINDS.includes(f.kind) && (f.kind === kind || (f.kind === 'devices-all' && (kind === 'topology' || kind === 'buildings')))).sort(byName);
  const find = (id) => items.find((f) => f.id === id) ?? null;
  const folderOfSel = (sel) => {
    if (!enabled || !isFolderSel(sel) || typeof sel.folder !== 'string') return null;
    const f = find(sel.folder);
    return f && kindFitsSel(f.kind, sel.kind) ? f : null;
  };
  const valid = (sel) => !!folderOfSel(sel);

  function matches(d, f, rows = null) {
    const filter = rows ? folderFilter(f.kind, f.query, gaStyle(d)) : cached(d, `filter:${f.id}:${f.kind}:${f.query}`, () => folderFilter(f.kind, f.query, gaStyle(d)));
    const run = () => ({ filter, rows: filter.ok ? (rows ?? rowsFor(d, f.kind)).filter((r) => filter.match(r)) : [] });
    return rows ? run() : cached(d, `match:${f.id}:${f.kind}:${f.query}`, run);
  }
  function countIn(d, kind, query) {
    if (!d?.project || !FOLDER_KINDS.includes(kind)) return null;
    const filter = folderFilter(kind, query, gaStyle(d));
    if (!filter.ok) return null;
    return rowsFor(d, kind).filter((r) => filter.match(r)).length;
  }

  function nodes(d, panel) {
    if (!enabled) return [];
    const list = own(defaultKindOfPanel(panel));
    if (!list.length) return [];
    const rootClosed = !!d.expanded?.has('search:closed');
    return list.map((f) => {
      const key = `${FOLDER_KEY}${f.id}`;
      const m = matches(d, f);
      const kids = !m.rows.length ? [] : rootClosed || !d.expanded?.has(key) ? [{ key: `${FOLDER_LOAD_KEY}${f.id}`, label: '…', icon: 'dots-horizontal', iconCls: 'is-page' }] : kidsOf(d, f.kind, m.rows);
      return {
        key, label: nameOf(f), icon: 'folder-search', iconCls: 'is-folder', count: m.rows.length,
        mirror: true, kids,
        ...(!m.filter.ok && { title: `${nameOf(f)}\n${t('Ungültiger Suchtext: {error}', { error: m.filter.error })}` }),
      };
    });
  }
  function selOf(key, panel) {
    if (!isFolderKey(key)) return null;
    const folder = key.slice(FOLDER_KEY.length);
    const sel = { kind: SEL_OF_KIND[defaultKindOfPanel(panel)], folder };
    return valid(sel) ? sel : null;
  }
  const keyOf = (sel) => `${FOLDER_KEY}${sel.folder}`;

  function crumbs(d, hashOf) {
    const f = folderOfSel(d.sel);
    return [{ label: t('Suchordner'), icon: 'folder', iconCls: 'is-folder' },
      { label: f ? nameOf(f) : '', icon: 'folder-search', iconCls: 'is-folder', hash: hashOf(d.id, d.sel) }];
  }

  function props(d) {
    const f = folderOfSel(d.sel);
    if (!f) return emptyNote();
    const m = matches(d, f);
    const query = f.query ? el('code', 'sf-query', { text: f.query }) : t('(leer – zeigt alles)');
    return el('div', 'details', {}, el('header', 'details-head', {}, el('h2', '', { text: nameOf(f) }), el('div', 'muted', { text: t('Suchordner') })),
      dsec(t('Suchordner'), [[t('Inhalt'), folderKindLabel(f.kind)], [t('Suchtext'), query], [t('Anzahl'), String(m.rows.length)], [t('Fehler'), m.filter.ok ? null : m.filter.error]]));
  }

  const NEW_ITEM = () => ({ action: 'new-sfolder', icon: 'folder-plus-outline', label: t('Neuer Suchordner') });
  function menu(n) {
    if (!enabled) return null;
    if (n.key === 'search') return [NEW_ITEM()];
    if (isFolderKey(n.key)) {
      return [NEW_ITEM(), { action: 'rename', icon: 'folder-edit-outline', label: t('Suchordner bearbeiten') }, { separator: true },
        { action: 'remove', icon: 'folder-remove-outline', label: t('Suchordner löschen') }];
    }
    return null;
  }

  const dialogOf = (d) => ({ gaStyle: d?.project ? gaStyle(d) : 'ThreeLevel', count: d?.project ? (kind, query) => countIn(d, kind, query) : null });
  async function create(d, panel) {
    const v = await askSearchFolder({ kind: defaultKindOfPanel(panel), ...dialogOf(d) });
    if (!v) return null;
    let made = null;
    try { made = await api.searchFolders.create(v); setStatus(t('Gespeichert.')); } catch (e) { setStatus(e.message, e); return null; }
    await reload();
    changed(d);
    return made;
  }
  async function edit(d, f) {
    const v = await askSearchFolder({ folder: f, ...dialogOf(d) });
    if (!v) return false;
    try { await api.searchFolders.update(f.id, v); setStatus(t('Gespeichert.')); } catch (e) { setStatus(e.message, e); return false; }
    await reload();
    changed(d);
    return true;
  }
  async function remove(d, f) {
    if (!(await ask(t('Suchordner „{name}“ endgültig löschen?', { name: nameOf(f) }), { title: t('Suchordner löschen'), kind: 'danger', icon: 'alert-outline', buttons: YES_NO_SAFE }))) return false;
    try { await api.searchFolders.remove(f.id); } catch (e) { setStatus(e.message, e); return false; }
    await reload();
    changed(d);
    return true;
  }
  async function onMenu(d, n, action, panel) {
    if (action === 'new-sfolder') {
      const made = await create(d, panel);
      if (made) { const sel = selOf(`${FOLDER_KEY}${made.id}`, panel); if (sel) nav(d, sel); }
      return;
    }
    const f = isFolderKey(n.key) ? find(n.key.slice(FOLDER_KEY.length)) : null;
    if (!f) return;
    if (action === 'rename') await edit(d, f);
    else if (action === 'remove') await remove(d, f);
  }

  return { enabled, ensure, reload, folderOfSel, valid, matches, countIn, nodes, selOf, keyOf, crumbs, props, menu, onMenu };
}

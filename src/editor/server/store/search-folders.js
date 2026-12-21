import crypto from 'node:crypto';
import { createSettingsFile } from './settings-file.js';
import { StoreError } from './projects.js';
import { FOLDER_KINDS, PRESET_FOLDERS, FOLDER_NAME_MAX, FOLDER_QUERY_MAX, FOLDER_COUNT_MAX } from '../../../shared/core/search-folders.js';

const now = () => new Date().toISOString();

const valid = (f) => !!f && typeof f === 'object' && typeof f.id === 'string' && !!f.id && typeof f.name === 'string' && typeof f.kind === 'string' && typeof f.query === 'string';
const clean = (list) => list.filter(valid).map(({ id, name, kind, query, preset }) => ({ id, name, kind, query, ...(typeof preset === 'string' && preset && { preset }) }));

export function checkSearchFolder(input) {
  const body = input && typeof input === 'object' && !Array.isArray(input) ? input : {};
  const name = typeof body.name === 'string' ? body.name.trim() : '';
  if (!name) throw new StoreError(400, 'Name fehlt.', { code: 'name' });
  if (name.length > FOLDER_NAME_MAX) throw new StoreError(400, 'Der Name ist zu lang (höchstens {max} Zeichen).', { code: 'name' }, { max: FOLDER_NAME_MAX });
  if (!FOLDER_KINDS.includes(body.kind)) throw new StoreError(400, 'Unbekannter Inhalt des Suchordners.', { code: 'kind' });
  const query = body.query === undefined || body.query === null ? '' : body.query;
  if (typeof query !== 'string') throw new StoreError(400, 'Ungültiger Suchtext.', { code: 'query' });
  if (query.length > FOLDER_QUERY_MAX) throw new StoreError(400, 'Der Suchtext ist zu lang (höchstens {max} Zeichen).', { code: 'query' }, { max: FOLDER_QUERY_MAX });
  return { name, kind: body.kind, query };
}

export function createSearchFolderStore({ dataDir }) {
  if (!dataDir) throw new Error('createSearchFolderStore: dataDir fehlt');
  const file = createSettingsFile({ dataDir });

  function loadRaw(strict = false) {
    const { doc } = file.load({ strict });
    if (!Array.isArray(doc.searchFolders)) return { folders: PRESET_FOLDERS.map((p) => ({ ...p })), doc };
    return { folders: doc.searchFolders, doc };
  }
  const load = () => clean(loadRaw().folders);

  function write(folders, doc = {}) {
    file.save({ ...doc, searchFolders: folders, savedAt: now() });
  }

  const list = () => load();

  function add(input) {
    const data = checkSearchFolder(input);
    const { folders, doc } = loadRaw(true);
    if (clean(folders).length >= FOLDER_COUNT_MAX) throw new StoreError(400, 'Es gibt schon die höchste Zahl an Suchordnern ({max}).', { code: 'count' }, { max: FOLDER_COUNT_MAX });
    const ids = new Set(folders.map((f) => f?.id));
    let id;
    do id = crypto.randomBytes(9).toString('base64url'); while (ids.has(id));
    const folder = { id, ...data };
    write([...folders, folder], doc);
    return folder;
  }

  function update(id, input) {
    const data = checkSearchFolder(input);
    const { folders, doc } = loadRaw(true);
    const i = folders.findIndex((f) => valid(f) && f.id === id);
    if (i < 0) throw new StoreError(404, 'Suchordner nicht gefunden.');
    const folder = { id, ...data };
    const next = [...folders];
    next[i] = { ...folders[i], ...folder };
    write(next, doc);
    return folder;
  }

  function remove(id) {
    const { folders, doc } = loadRaw(true);
    if (!folders.some((f) => valid(f) && f.id === id)) throw new StoreError(404, 'Suchordner nicht gefunden.');
    write(folders.filter((f) => !(valid(f) && f.id === id)), doc);
    return { removed: id };
  }

  return { list, add, update, remove };
}

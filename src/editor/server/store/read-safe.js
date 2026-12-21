import fs from 'node:fs';
import path from 'node:path';
import { N_ } from '../../../shared/core/i18n.js';
import { StoreError } from './projects/base.js';
import { isMissing, readOrMissing } from '../../../shared/server/read-safe.js';
import { renameSync } from '../fs-retry.js';
import { dataLayout } from '../../../shared/repo/data-layout.mjs';

export { isMissing, readOrMissing };

export const folderUnreadable = (root, folder, e) => unreadableError('folderUnreadable', N_('Der Ordner „{folder}“ des Projekts ist gerade nicht lesbar ({detail}) – es wurde nichts geändert. Bitte später erneut versuchen.'),
  { folder: path.relative(root, folder).split(path.sep).join('/') || path.basename(root), detail: e?.code ?? String(e?.message ?? e) });

export const unreadableError = (code, message, params = null) => new StoreError(409, message, { code }, params);

export const masterSourceOptions = (dataDir) => ({ dir: dataDir ? dataLayout(dataDir).shared.master : null, rename: (from, to) => renameSync(from, to, { maxMs: 300 }), unreadable: unreadableError });

export function readJsonState(file, accept = () => true) {
  let text;
  try { text = fs.readFileSync(file, 'utf8'); } catch (e) { return isMissing(e) ? { data: null, state: 'none' } : { data: null, state: 'io', error: e }; }
  try {
    const v = JSON.parse(text);
    return accept(v) ? { data: v, state: 'ok' } : { data: null, state: 'broken' };
  } catch { return { data: null, state: 'broken' }; }
}

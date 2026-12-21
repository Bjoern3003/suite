import fs from 'node:fs';
import path from 'node:path';
import { renameSync, writeFileDurable } from '../fs-retry.js';
import { dataLayout } from '../../../shared/repo/data-layout.mjs';
import { N_ } from '../../../shared/core/i18n.js';
import { readJsonState, unreadableError } from './read-safe.js';

const readFile = (file) => readJsonState(file, (v) => !!v && typeof v === 'object' && !Array.isArray(v));
const unreadable = () => unreadableError('settingsUnreadable', N_('Die Einstellungsdatei (settings.json) ist gerade nicht lesbar – es wurde nichts geändert. Bitte später erneut versuchen.'));

export const LEGACY_TOKEN_KEY = 'rekoToken';

export function createSettingsFile({ dataDir }) {
  if (!dataDir) throw new Error('createSettingsFile: dataDir fehlt');
  const { settings: FILE, settingsBak: BAK } = dataLayout(dataDir).editor;

  function load({ strict = false } = {}) {
    const f = readFile(FILE);
    if (f.state === 'io') { if (strict) throw unreadable(); return { doc: {}, stored: false, unreadable: true }; }
    if (f.state === 'ok') return { doc: f.data, stored: true };
    if (f.state === 'broken') {
      const b = readFile(BAK);
      if (b.state === 'io') { if (strict) throw unreadable(); return { doc: {}, stored: false, unreadable: true }; }
      if (b.state === 'ok') return { doc: b.data, stored: true };
    }
    return { doc: {}, stored: false };
  }

  function save(doc) {
    fs.mkdirSync(path.dirname(FILE), { recursive: true });
    const before = readFile(FILE);
    if (before.state === 'io') throw unreadable();
    writeFileDurable(FILE + '.tmp', JSON.stringify(doc, null, 2));
    if (before.state === 'ok') {
      if (Object.hasOwn(before.data, 'productSearchToken') || Object.hasOwn(before.data, LEGACY_TOKEN_KEY)) {
        const { productSearchToken: _geheim, [LEGACY_TOKEN_KEY]: _alt, ...rest } = before.data;
        writeFileDurable(BAK + '.tmp', JSON.stringify(rest, null, 2));
        renameSync(BAK + '.tmp', BAK);
      } else fs.copyFileSync(FILE, BAK);
    }
    renameSync(FILE + '.tmp', FILE);
  }

  return { load, save };
}

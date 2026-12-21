
import fs from 'node:fs';
import { renameSync, writeFileDurable } from '../fs-retry.js';
import path from 'node:path';
import { StoreError } from './projects.js';
import { dataLayout } from '../../../shared/repo/data-layout.mjs';
import { N_ } from '../../../shared/core/i18n.js';
import { readJsonState, unreadableError } from './read-safe.js';

export function createStateStore({ dataDir }) {
  if (!dataDir) throw new Error('createStateStore: dataDir fehlt');
  const STATE_DIR = dataLayout(dataDir).shared.catalogState;
  fs.mkdirSync(STATE_DIR, { recursive: true });

  function fileOf(pid, appId) {
    if (!/^[0-9a-f]{8,64}$/.test(pid) || !/^[A-Za-z0-9_.-]{1,200}$/.test(appId)) return null;
    return path.join(STATE_DIR, `${pid}__${appId}.json`);
  }

  const bakOf = (f) => f.replace(/\.json$/, '.bak.json');
  const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
  const ioUnreadable = () => unreadableError('stateUnreadable', N_('Die gespeicherten Einstellungen des Geräts sind gerade nicht lesbar – es wurde nichts geändert. Bitte später erneut versuchen.'));
  const brokenBoth = () => unreadableError('stateUnreadable', N_('Die gespeicherten Einstellungen des Geräts sind beschädigt und es gibt keine lesbare Sicherung – es wurde nichts geändert. Bitte die Dateien im Datenordner (shared/catalog/state) prüfen.'));

  function readStored(f) {
    const m = readJsonState(f, isObj);
    if (m.state === 'io') throw ioUnreadable();
    if (m.state === 'ok') return { data: m.data, fromBak: false, main: 'ok' };
    if (m.state === 'none') return { data: null, fromBak: false, main: 'none' };
    const b = readJsonState(bakOf(f), isObj);
    if (b.state === 'io') throw ioUnreadable();
    if (b.state === 'ok') return { data: b.data, fromBak: true, main: 'broken' };
    throw brokenBoth();
  }

  function getState(pid, appId) {
    const f = fileOf(pid, appId);
    if (!f) return null;
    const r = readStored(f);
    return r.fromBak ? { ...r.data, restoredFromBackup: true } : r.data;
  }

  const nextAt = (...olds) => {
    const t = Date.now();
    const m = Math.max(t - 1, ...olds.map((o) => (o ? Date.parse(o) : NaN)).filter(Number.isFinite));
    return new Date(Math.max(t, m + 1)).toISOString();
  };
  const canon = (v) => (Array.isArray(v) ? `[${v.map(canon).join(',')}]` : v && typeof v === 'object'
    ? `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canon(v[k])}`).join(',')}}` : JSON.stringify(v));

  function putState(pid, appId, state, { base, at: fixedAt } = {}) {
    const f = fileOf(pid, appId);
    if (!f) throw new StoreError(400, 'Ungültige Kennung');
    const { data: old, main } = readStored(f);
    if (base !== undefined && (old?.changedAt ?? 'none') !== (base || 'none')) {
      throw new StoreError(409, 'Der Stand wurde inzwischen an anderer Stelle geändert – bitte neu laden. Dieser Stand wurde nicht gespeichert.', { code: 'stale' });
    }
    const { changedAt: _ignored, restoredFromBackup: _r, ...rest } = state ?? {};
    const at = fixedAt ?? nextAt(old?.savedAt, old?.changedAt);
    const changed = fixedAt ? true : old ? canon(old.values ?? {}) !== canon(rest.values ?? {}) : Object.keys(rest.values ?? {}).length > 0;
    const changedAt = changed ? at : old?.changedAt;
    const data = { ...rest, savedAt: at, ...(changedAt ? { changedAt } : {}) };
    writeFileDurable(f + '.tmp', JSON.stringify(data));
    if (main === 'ok') fs.copyFileSync(f, bakOf(f));
    renameSync(f + '.tmp', f);
    return data;
  }

  function removeStates(pid) {
    for (const f of fs.readdirSync(STATE_DIR)) if (f.startsWith(pid + '__')) fs.rmSync(path.join(STATE_DIR, f), { force: true });
  }

  return { getState, putState, removeStates };
}

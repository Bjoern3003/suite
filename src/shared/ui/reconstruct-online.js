import { applicationBase, onlineAppMatch } from '../core/line-scan-catalog.js';
import { downloadOnline } from './online-download.js';
import { t } from './i18n.js';

const SEARCH_LIMIT = 500;

export function reconstructOnline(ctx) {
  const api = ctx?.config?.api?.onlineCatalog;
  const importFiles = ctx?.catalog?.importFiles;
  if (!ctx?.config?.features?.onlineCatalog || !api || typeof importFiles !== 'function') return null;
  return { api, lang: () => ctx.config.lang?.(), importFiles: (files) => importFiles(files) };
}

export function canSearchOnline(row) {
  const app = row?.application;
  return !!app && !app.empty && !!applicationBase(app) && (!row.match || ['none', 'other'].includes(row.match.status));
}

export function createOnlineLookup({ online, rows, reload, onChange }) {
  const states = new Map();
  const ac = new AbortController();
  let working = 0;
  const set = (ia, st) => { if (st) states.set(ia, st); else states.delete(ia); if (!ac.signal.aborted) onChange?.(); };

  async function start() {
    const todo = rows().filter(canSearchOnline);
    for (const r of todo) states.set(r.ia, { status: 'loading', items: [], others: [], error: '' });
    if (!todo.length) return;
    working++;
    onChange?.();
    const bases = new Map();
    try {
      for (const r of todo) {
        if (ac.signal.aborted) return;
        const base = applicationBase(r.application);
        if (!bases.has(base)) {
          try { bases.set(base, await online.api.search('', '', { app: base, limit: SEARCH_LIMIT, lang: online.lang?.() })); } catch (e) { bases.set(base, { error: e?.message ?? String(e) }); }
        }
        if (ac.signal.aborted) return;
        const res = bases.get(base);
        if (res.error) states.set(r.ia, { status: 'error', items: [], others: [], error: res.error });
        else if (res.missing) states.set(r.ia, { status: 'noIndex', items: [], others: [], error: '' });
        else {
          const m = onlineAppMatch(r.application, res.items);
          states.set(r.ia, { status: m.exact.length ? 'found' : 'none', items: m.exact, others: m.others, error: '' });
        }
        if (todo.at(-1) !== r) onChange?.();
      }
    } finally { working--; if (!ac.signal.aborted) onChange?.(); }
  }

  async function load(r, item) {
    const cur = states.get(r.ia);
    if (!cur || cur.status === 'downloading' || ac.signal.aborted) return;
    const keep = { items: cur.items, others: cur.others };
    working++;
    set(r.ia, { ...keep, status: 'downloading', error: '' });
    let final;
    try {
      const { files, bad } = await downloadOnline({ api: online.api, items: [item], lang: online.lang, signal: ac.signal, stopped: () => ac.signal.aborted });
      if (ac.signal.aborted) return;
      if (bad.length) { final = { ...keep, status: 'failed', error: bad.join('\n') }; return; }
      if (!files.length) { final = { ...keep, status: 'found', error: '' }; return; }
      await online.importFiles(files);
      if (ac.signal.aborted) return;
      await reload();
      if (ac.signal.aborted) return;
      for (const [ia] of [...states]) if (ia !== r.ia && !rows().some((x) => x.ia === ia && canSearchOnline(x))) states.delete(ia);
      const row = rows().find((x) => x.ia === r.ia);
      final = row && canSearchOnline(row) ? { ...keep, status: 'failed', error: t('Die Produktdaten wurden nicht in den Katalog übernommen – die Applikation fehlt weiterhin.') } : null;
    } catch (e) {
      if (!ac.signal.aborted) final = { ...keep, status: 'failed', error: e?.message ?? String(e) };
    } finally {
      working--;
      if (final !== undefined) set(r.ia, final);
      else if (!ac.signal.aborted) onChange?.();
    }
  }

  return {
    start, load,
    stateOf: (ia) => states.get(ia) ?? null,
    busy: () => working > 0,
    destroy() { ac.abort(); },
  };
}

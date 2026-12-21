
import { StoreError } from './base.js';
import { runBarrier } from './deferred.js';

export const ORPHAN_MS = 3 * 60 * 1000;
export const WINDOW_RE = /^[A-Za-z0-9_.:-]{1,100}$/;
export const windowIdOf = (value) => (typeof value === 'string' && WINDOW_RE.test(value) ? value : null);

export function createEditLock(ctx) {
  const { editLocks } = ctx;
  const now = () => ctx.editNow();
  const closedWins = new Map();
  const locked = (h, prj) => new StoreError(409, 'Das Projekt wird in einem anderen Fenster bearbeitet.', {
    code: 'editLocked', prj, since: h.since, lastSeen: h.seen, idleMs: Math.max(0, now() - h.seen), orphaned: now() - h.seen >= ORPHAN_MS,
  });
  const closedError = (prj) => new StoreError(409, 'Das Projekt wurde in einem anderen Fenster geschlossen.', { code: 'projectClosed', prj });
  const take = (prj, win, page) => {
    const t = now();
    const h = { win, page: page ?? null, since: t, seen: t };
    ctx.historyOwner?.(prj, win);
    editLocks.set(prj, h);
    return h;
  };

  const acquireEdit = (prj, win, opts = {}) => acquire(prj, win, opts);
  function acquire(prj, win, { takeover = false, page = null } = {}) {
    if (!win) throw new StoreError(400, 'Die Fensterkennung fehlt.', { code: 'windowRequired' });
    closedWins.get(prj)?.delete(win);
    const h = editLocks.get(prj);
    if (!h) return { holder: true, since: take(prj, win, page).since, takenFrom: null };
    if (h.win === win) { h.seen = now(); if (page) h.page = page; return { holder: true, since: h.since, takenFrom: null }; }
    if (!takeover) throw locked(h, prj);
    const from = h.win;
    return { holder: true, since: take(prj, win, page).since, takenFrom: from };
  }
  function heartbeatEdit(prj, win, page = null) {
    if (!win) throw new StoreError(400, 'Die Fensterkennung fehlt.', { code: 'windowRequired' });
    if (closedWins.get(prj)?.has(win)) throw closedError(prj);
    const h = editLocks.get(prj);
    if (h && h.win !== win) { const e = locked(h, prj); e.extra.takenOver = true; throw e; }
    const r = acquire(prj, win, { page });
    return { holder: true, since: r.since };
  }
  function releaseEdit(prj, win, page = null, { close = false } = {}) {
    const h = editLocks.get(prj);
    if (!h || !win || h.win !== win) return {};
    if (page && h.page && h.page !== page) return {};
    editLocks.delete(prj);
    if (close) {
      ctx.historyDrop?.(prj);
      try { runBarrier(ctx.dirOf(prj)); } catch (e) { console.warn(`Projekt ${prj}: Zusammenschreiben beim Schließen fehlgeschlagen (${e?.message ?? e}) – das Protokoll bleibt erhalten.`); }
    }
    return {};
  }
  function noteClosed(prj, win) {
    if (!win) return;
    if (!closedWins.has(prj)) closedWins.set(prj, new Set());
    closedWins.get(prj).add(win);
  }
  const closedFor = (prj, win) => !!win && !!closedWins.get(prj)?.has(win);
  function dropEdit(prj) { editLocks.delete(prj); ctx.historyDrop?.(prj); }
  function guardEdit(prj, win) {
    const h = editLocks.get(prj);
    if (!h) return;
    if (win && h.win === win) { h.seen = now(); return; }
    throw locked(h, prj);
  }
  const isHolderOrFree = (prj, win) => { const h = editLocks.get(prj); return !h || (!!win && h.win === win); };
  const editHolder = (prj) => { const h = editLocks.get(prj); return h ? { win: h.win, page: h.page, since: h.since, seen: h.seen } : null; };

  return { noteClosed, closedFor, closedError, acquireEdit, heartbeatEdit, releaseEdit, dropEdit, guardEdit, isHolderOrFree, editHolder };
}

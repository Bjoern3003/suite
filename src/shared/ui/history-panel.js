import { createTableState, syncKeep, LOAD_DELAY_MS } from './loading-box.js';
import { el } from './dom.js';
import { t } from './i18n.js';
import { setTip } from './tooltip.js';
import { N_ } from '../core/i18n.js';
import { formatShortcut, hasModifier } from './keys.js';
import { createContextMenu } from './context-menu.js';

const TIP_UNDO = N_('Rückgängig ({key})');
const TIP_REDO = N_('Wiederholen ({key})');
const TIP_BASE = N_('Geöffneter Stand – Klick macht alles rückgängig');
const TIP_JUMP = N_('Zur Stelle des Schritts springen (auch Doppelklick auf die Zeile)');
const MENU_BACK = N_('Bis hierher zurücknehmen');
const MENU_FORWARD = N_('Bis hierher wiederholen');
const MENU_BASE = N_('Alles zurücknehmen');
const MENU_JUMP = N_('Zum Objekt springen');
const TIP_LOCK = N_('Gesperrt: Die Stelle wurde inzwischen anders geändert. Ein weiterer Versuch verwirft den Schritt.');

const KEYS = {
  app: [N_('Applikation gewechselt: {from} → {to}'), N_('Applikation gewechselt auf {to}')],
  memory: [N_('Rekonstruktion'), N_('Rekonstruktion (Parameter: {n}, Gruppenadressen: {m}, Verknüpfungen: {k})'), N_('Speicherabbild importiert')],
  restore: [N_('Standardwerte gesetzt')],
  ip: [N_('IP-Einstellungen geändert')],
  space: [N_('Ort geändert: {to}'), N_('Ort entfernt')],
  park: [N_('Gerät geparkt'), N_('Parken aufgehoben: {to}')],
  unlink: [N_('KO {num} „{name}“ von {ga} getrennt'), N_('KO {num} von {ga} getrennt'), N_('Verknüpfungen von KO {num} getrennt'), N_('Verknüpfungen von {n} KOs getrennt')],
  name: [N_('Gerätename geändert')],
  settings: [N_('Geräteeinstellungen geändert')],
};
const is = (kind, key) => KEYS[kind].includes(key);

const OBJECT_ICONS = { groupAddress: 'sitemap', topology: 'lan', line: 'lan', area: 'lan', space: 'office-building-outline', function: 'puzzle-outline', trade: 'wrench-outline', todo: 'checkbox-marked-outline',
  attachment: 'paperclip', catalog: 'book-open-page-variant-outline', catalogEntry: 'book-open-page-variant-outline', project: 'folder-cog-outline', security: 'shield-key-outline',
  certificate: 'certificate-outline', keyring: 'key-chain', cover: 'image-outline', testtool: 'playlist-check' };
export function stepIcon(step) {
  const key = String(step?.label?.key ?? '');
  const parts = step?.parts ?? [];
  if (step?.object?.kind && OBJECT_ICONS[step.object.kind]) return OBJECT_ICONS[step.object.kind];
  if (parts.includes('app') || is('app', key)) return 'swap-horizontal';
  if (is('memory', key)) return 'memory';
  if (is('restore', key)) return 'restore';
  if (parts.includes('place')) {
    if (is('ip', key)) return 'ip-network-outline';
    if (is('space', key)) return 'map-marker-outline';
    if (is('park', key)) return 'parking';
    return 'identifier';
  }
  if (parts.includes('tunnels')) return 'lan-connect';
  if (parts.includes('passwords')) return 'shield-key-outline';
  if (parts.includes('coms')) return 'tag-text-outline';
  if (parts.includes('links')) return is('unlink', key) ? 'link-variant-off' : 'link-variant';
  if (parts.includes('fields')) return is('name', key) ? 'rename' : is('settings', key) ? 'cog-outline' : 'comment-text-outline';
  return 'tune-variant';
}

export function timeText(ms) {
  if (!Number.isFinite(ms)) return '';
  const d = new Date(ms);
  const p = (n) => String(n).padStart(2, '0');
  return `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

export function createHistoryPanel(host, props) {
  let p = { ...props };
  let alive = true;
  let pending = false;
  let active = null;
  let lastKey = null;
  let shownKey = null;
  const state = createTableState({ emptyCls: 'hist-empty', emptyTag: 'div', delay: LOAD_DELAY_MS });
  const ac = new AbortController();
  const menu = createContextMenu();
  const uid = Math.random().toString(36).slice(2, 8);
  const root = el('div', 'hist-panel');
  host.replaceChildren(root);

  const dialogOpen = () => (p.dialogOpen ? !!p.dialogOpen() : !!document.querySelector('dialog[open]'));
  const view = () => {
    const tg = p.target?.() ?? null;
    return { tg, list: tg ? p.history.list(tg.key) : null };
  };
  const locked = (tg) => !tg || !!tg.readonly || pending || !!(p.busy ? p.busy() : p.history.busy()) || dialogOpen();

  function syncButtons({ tg, list }) {
    const off = locked(tg);
    const set = (b, tip, can) => {
      if (!b) return;
      b.disabled = off || !can;
      const spec = tip === TIP_UNDO ? 'undo' : 'redo';
      b.title = t(tip, { key: formatShortcut(spec) });
      setTip(b, () => ({ title: tip === TIP_UNDO ? t('Rückgängig') : t('Wiederholen'), key: formatShortcut(spec) }), { label: t(tip, { key: formatShortcut(spec) }) });
    };
    set(p.undoBtn, TIP_UNDO, !!tg && p.history.canUndo(tg.key));
    set(p.redoBtn, TIP_REDO, !!tg && p.history.canRedo(tg.key));
    return list;
  }

  const hasTarget = (entry) => !!entry && entry.object?.kind !== 'testtool';

  const idOf = (i) => `hist-${uid}-${i < 0 ? 'base' : i}`;

  function row(entry, i, cur, tg, off) {
    const isCur = i === cur - 1;
    const label = entry.label ? t(entry.label.key, entry.label.params) : '';
    const why = entry.locked ? p.lockReason?.(entry.step) : null;
    const tip = entry.locked ? `${t(TIP_LOCK)}${why ? ` ${why}` : ''}` : false;
    const obj = entry.object?.text ? `${label} – ${entry.object.text}` : false;
    const b = el('button', `h-row${isCur ? ' is-current' : ''}${entry.done ? '' : ' is-redo'}${i === active ? ' is-focus' : ''}${off ? ' is-pending' : ''}`, {
      type: 'button', role: 'option', id: idOf(i), tabindex: '-1', 'data-i': String(i), 'aria-selected': isCur ? 'true' : 'false', title: tip || obj,
    }, el('span', `mdi mdi-${stepIcon(entry)}`, { 'aria-hidden': 'true' }), el('span', 'h-lbl', { text: label }),
    entry.locked ? el('span', 'mdi mdi-lock-outline h-lock', { 'aria-hidden': 'true' }) : null,
    el('span', 'h-time', { text: timeText(entry.time) }),
    tg.project && p.onJump && hasTarget(entry) ? el('span', 'mdi mdi-crosshairs-gps h-jump', { role: 'button', title: t(TIP_JUMP), 'aria-label': t(TIP_JUMP) }) : null);
    return b;
  }

  function render() {
    if (!alive) return;
    const v = view();
    const { tg, list } = v;
    syncButtons(v);
    if (host.closest('[hidden], .acc-section:not([data-open])')) return;
    const key = tg?.key ?? null;
    shownKey = key;
    if (key !== lastKey) { active = null; lastKey = key; }
    const prevScroll = root.querySelector('.hist-list')?.scrollTop ?? 0;
    const kept = document.activeElement && root.contains(document.activeElement) && document.activeElement.classList.contains('hist-box');
    if (!tg) {
      root.replaceChildren(el('div', 'hist-empty', { text: t('Keine Geräte-Historie – ein Gerät öffnen.') }));
      return;
    }
    const proj = !!tg.project;
    const note = proj && list.cleared && p.clearedText ? el('div', 'hist-hint', { role: 'note', text: p.clearedText(list.cleared) }) : null;
    const steps = list.steps;
    const cur = list.current;
    const off = locked(tg);
    const head = proj ? null : el('div', 'hist-dev', {}, el('span', 'mdi mdi-memory', { 'aria-hidden': 'true' }), el('span', 'hist-dev-name', { text: tg.title ?? '', title: tg.title ?? false }),
      steps.length > cur ? el('span', 'hist-dev-count', { text: t('{n} wiederholbar', { n: steps.length - cur }) }) : null);
    if (!steps.length) {
      state.sync({ loading: !!list.loading, failed: !!list.failed, empty: proj ? t('Noch keine Änderungen an diesem Projekt.') : t('Noch keine Änderungen an diesem Gerät.') });
      syncKeep(root, [...(head ? [head] : []), ...(note ? [note] : []), state.node]);
      return;
    }
    state.sync({});
    const act = Math.max(-1, Math.min(steps.length - 1, active ?? cur - 1));
    active = act;
    const rows = steps.map((s, i) => row(s, i, cur, tg, off)).reverse();
    const base = el('button', `h-row${cur === 0 ? ' is-current' : ''}${act === -1 ? ' is-focus' : ''}${off ? ' is-pending' : ''}`, {
      type: 'button', role: 'option', id: idOf(-1), tabindex: '-1', 'data-i': '-1', 'aria-selected': cur === 0 ? 'true' : 'false', title: t(TIP_BASE),
    }, el('span', 'mdi mdi-file-document-outline', { 'aria-hidden': 'true' }), el('span', 'h-lbl', { text: t('Geöffneter Stand') }));
    const box = el('div', 'hist-box', { role: 'listbox', tabindex: '0', 'aria-label': t('Schritte'), 'aria-activedescendant': idOf(act) },
      el('div', 'hist-list', {}, ...rows), el('div', 'hist-base', {}, base));
    root.replaceChildren(...(head ? [head] : []), ...(note ? [note] : []), box);
    const listEl = box.querySelector('.hist-list');
    listEl.scrollTop = prevScroll;
    if (kept) box.focus({ preventScroll: true });
    const f = box.querySelector('.is-focus');
    if (f && listEl.contains(f)) {
      const lb = listEl.getBoundingClientRect();
      const fb = f.getBoundingClientRect();
      if (fb.height && (fb.top < lb.top || fb.bottom > lb.bottom)) listEl.scrollTop += Math.round(fb.top - lb.top - (listEl.clientHeight - fb.height) / 2);
    }
  }

  async function run(fn) {
    if (!alive || locked(view().tg)) return;
    pending = true;
    render();
    try { await fn(); } finally { pending = false; render(); }
  }
  const goto = (i, since) => {
    const tg = view().tg;
    if (!tg || i < -1) return;
    if (tg.key !== shownKey) { render(); return; }
    active = i;
    return run(() => (since === undefined ? p.onGoto?.(i) : p.onGoto?.(i, since)));
  };

  let clickTimer = null;
  const cancelClick = () => { if (clickTimer !== null) { clearTimeout(clickTimer); clickTimer = null; } };
  const jumpable = (i) => { const { tg, list } = view(); return !!p.onJump && !!tg?.project && i >= 0 && hasTarget(list?.steps[i]); };
  root.addEventListener('click', (e) => {
    const b = e.target.closest?.('.h-row');
    if (!b) return;
    const i = Number(b.dataset.i);
    root.querySelector('.hist-box')?.focus({ preventScroll: true });
    if (e.target.closest?.('.h-jump') && jumpable(i)) { cancelClick(); p.onJump(i); return; }
    if (!jumpable(i)) { goto(i); return; }
    cancelClick();
    const since = p.choices?.();
    clickTimer = setTimeout(() => { clickTimer = null; if (alive) goto(i, since); }, p.dblMs ?? 250);
  });
  root.addEventListener('dblclick', (e) => {
    const b = e.target.closest?.('.h-row');
    if (!b) return;
    const i = Number(b.dataset.i);
    cancelClick();
    if (jumpable(i)) p.onJump(i);
  });
  root.addEventListener('contextmenu', (e) => {
    const { tg, list } = view();
    if (!tg || !list?.steps.length || tg.key !== shownKey) return;
    const b = e.target.closest?.('.h-row');
    if (!b) return;
    const i = Number(b.dataset.i);
    const entry = i >= 0 ? list.steps[i] : null;
    const items = [];
    if (!tg.readonly) {
      const isCur = i === list.current - 1;
      items.push({ action: 'goto', icon: i < 0 || entry?.done ? 'undo' : 'redo', label: t(i < 0 ? MENU_BASE : entry.done ? MENU_BACK : MENU_FORWARD), disabled: locked(tg) || isCur, shortcut: 'enter', gesture: 'click' });
    }
    if (jumpable(i)) items.push({ action: 'jump', icon: 'crosshairs-gps', label: t(MENU_JUMP), shortcut: 'shift+enter', gesture: 'dblclick' });
    if (!items.length) return;
    e.preventDefault();
    menu.open(items, e.clientX, e.clientY, (a) => { if (!alive) return; if (a === 'goto') goto(i); else if (a === 'jump') p.onJump?.(i); }, { target: b });
  });
  root.addEventListener('keydown', (e) => {
    const box = e.target.closest?.('.hist-box');
    if (!box || hasModifier(e)) return;
    const { tg, list } = view();
    if (!tg || !list?.steps.length) return;
    const top = list.steps.length - 1;
    const at = active ?? list.current - 1;
    let to = null;
    if (e.key === 'ArrowUp') to = Math.min(top, at + 1);
    else if (e.key === 'ArrowDown') to = Math.max(-1, at - 1);
    else if (e.key === 'Home') to = top;
    else if (e.key === 'End') to = -1;
    else if ((e.key === 'Enter' || e.key === ' ') && e.shiftKey && jumpable(at)) { e.preventDefault(); p.onJump(at); return; }
    else if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); goto(at); return; }
    if (to === null) return;
    e.preventDefault();
    active = to;
    render();
  });
  p.undoBtn?.addEventListener('click', () => run(() => p.onUndo?.()), { signal: ac.signal });
  p.redoBtn?.addEventListener('click', () => run(() => p.onRedo?.()), { signal: ac.signal });

  const offHistory = p.history.subscribe((e) => {
    const tg = p.target?.();
    if (!pending && tg && e.key === tg.key && ['record', 'merge', 'undo', 'redo', 'drop', 'revert', 'clear'].includes(e.type)) active = null;
    if (!tg || e.key === tg.key) render();
  });
  const offBusy = p.onBusy?.(() => render());
  const observers = [];
  if (typeof MutationObserver === 'function' && document.body) {
    const mo = new MutationObserver(() => render());
    mo.observe(document.body, { attributes: true, subtree: true, attributeFilter: ['open'] });
    const isTip = (n) => n.nodeType === 1 && n.getAttribute?.('role') === 'tooltip';
    const mc = new MutationObserver((recs) => { if (recs.some((r) => [...r.addedNodes, ...r.removedNodes].some((n) => !isTip(n)))) render(); });
    mc.observe(document.body, { childList: true });
    observers.push(mo, mc);
  }

  render();

  return {
    update(next) {
      if (!alive) return;
      p = { ...p, ...next, undoBtn: p.undoBtn, redoBtn: p.redoBtn, history: p.history };
      render();
    },
    refresh: render,
    destroy() {
      if (!alive) return;
      alive = false;
      cancelClick();
      menu.destroy();
      ac.abort();
      offHistory();
      state.destroy();
      offBusy?.();
      for (const o of observers) o.disconnect();
      root.remove();
    },
  };
}

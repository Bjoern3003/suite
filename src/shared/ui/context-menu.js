import { el } from './dom.js';
import { ariaShortcut, touchGesture } from './keys.js';
import { appendOperation } from './key-chips.js';

export const MENU_EXTRAS_EVENT = 'openknx:menu-extras';

export const TOUCH_MENU_ATTR = 'data-menu-touch';
export const fromTouchMenu = () => !!globalThis.document?.documentElement?.hasAttribute(TOUCH_MENU_ATTR);

const noKey = (it) => (it.items ? { ...it, items: it.items.map(noKey) } : it.shortcut || it.gesture ? { ...it, shortcut: undefined, gesture: touchGesture(it.gesture) } : it);

function operationCell(it) {
  const cell = el('span', 'topology-menu-key');
  if (!(it.shortcut && it.gesture)) return appendOperation(document, cell, { keys: it.shortcut, gesture: it.gesture, icon: false });
  cell.classList.add('alternate');
  for (const part of [{ keys: it.shortcut }, { gesture: it.gesture, icon: false }]) cell.append(appendOperation(document, el('span', 'topology-menu-key-alt'), part));
  return cell;
}

export function dedupeExtraKeys(own, extras) {
  const used = new Set();
  const walk = (list) => { for (const it of list) { if (it.items) walk(it.items); else if (it.shortcut) used.add(String(it.shortcut).toLowerCase()); } };
  walk(own);
  return extras.map((it) => (it.shortcut && used.has(String(it.shortcut).toLowerCase()) ? { ...it, shortcut: undefined } : it));
}

export function withoutStraySeparators(entries) {
  const out = [];
  for (const it of entries) { if (it.separator && (!out.length || out[out.length - 1].separator)) continue; out.push(it); }
  while (out.length && out[out.length - 1].separator) out.pop();
  return out;
}

export function placeExtras(own, extras) {
  if (!extras.length) return [...own];
  let at = -1;
  own.forEach((it, i) => { if (!it.separator && !it.items && it.icon === 'content-copy') at = i; });
  if (at >= 0) return [...own.slice(0, at + 1), ...extras, ...own.slice(at + 1)];
  return [...own, ...(own.length ? [{ separator: true }] : []), ...extras];
}

export function createContextMenu() {
  let alive = true;
  let menu = null;

  function close() { menu?.close(); }

  function open(items, x, y, onPick, { target = null, extras = true, onClose = null } = {}) {
    close();
    if (!alive) return null;
    const ext = { target, items: [], run: null };
    if (extras) document.dispatchEvent(new CustomEvent(MENU_EXTRAS_EVENT, { detail: ext }));
    const own = fromTouchMenu() ? (items ?? []).map(noKey) : (items ?? []);
    const extraItems = dedupeExtraKeys(own, fromTouchMenu() ? ext.items.map(noKey) : ext.items);
    const extra = new Set(extraItems);
    const list = placeExtras(own, extraItems);
    if (!list.some((it) => !it.separator && !it.header)) return null;
    const ac = new AbortController();
    const full = document.fullscreenElement;
    const host = ext.target?.closest?.('dialog[open]') ?? (full && full !== document.documentElement && full !== document.body && (!ext.target || full.contains(ext.target)) ? full : null) ?? document.body;
    const levels = [];
    let held = null;
    const releaseHeld = () => { if (!held) return false; const h = held; held = null; h.row?.classList.remove('is-pressed'); try { h.it.onRelease?.(); } catch { } return true; };
    let closed = false;
    const done = () => { releaseHeld(); ac.abort(); if (!closed) { closed = true; try { onClose?.(); } catch { } } for (const lv of levels) lv.element.remove(); levels.length = 0; if (menu?.element === root) menu = null; };
    const pick = (it) => {
      if (it.disabled || it.items) return;
      done();
      if (!alive) return;
      if (extra.has(it)) ext.run?.(it.action); else onPick?.(it.action);
    };
    const place = (m, px, py, alt = null) => {
      const r = m.getBoundingClientRect();
      const left = alt !== null && px + r.width > innerWidth - 2 ? alt - r.width : px;
      m.style.left = `${Math.round(Math.max(0, Math.min(left, innerWidth - r.width - 2)))}px`;
      m.style.top = `${Math.round(Math.max(0, Math.min(py, innerHeight - r.height - 2)))}px`;
    };
    const closeSub = (depth) => { while (levels.length > depth + 1) { const lv = levels.pop(); if (held && lv.element.contains(held.row)) done(); lv.element.remove(); } };
    const mark = (lv, i) => { lv.active = i; for (const x of lv.rows) x.row.classList.toggle('is-active', x === lv.enabled[i]); };
    function openSub(depth, entry, focus) {
      closeSub(depth);
      if (entry.it.disabled) return;
      const rr = entry.row.getBoundingClientRect();
      const lv = build(entry.it.items, depth + 1);
      lv.parentRow = entry.row;
      entry.row.classList.add('is-open');
      place(lv.element, rr.right, rr.top - 3, levels[depth].element.getBoundingClientRect().left);
      if (focus && lv.enabled.length) mark(lv, 0);
    }
    function build(entries, depth) {
      const m = el('div', 'topology-menu' + (depth ? ' is-sub' : ''), { role: 'menu' });
      const lv = { element: m, rows: [], enabled: [], active: -1, parentRow: null };
      levels[depth] = lv;
      for (const it of withoutStraySeparators(entries)) {
        if (it.separator) { m.append(el('div', 'topology-menu-sep', { role: 'separator' })); continue; }
        if (it.header) { m.append(el('div', 'topology-menu-header', { role: 'presentation' }, el('span', `topology-menu-icon mdi mdi-${it.icon} ${it.iconCls ?? ''}`.trim()), el('span', 'topology-menu-label', { text: it.label, title: it.label }))); continue; }
        const row = el('div', 'topology-menu-item' + (it.disabled ? ' is-disabled' : '') + (it.items ? ' has-sub' : ''),
          { role: 'menuitem', ...(it.action && { 'data-action': it.action }), title: it.title ?? '', 'aria-disabled': String(!!it.disabled), ...(it.items && { 'aria-haspopup': 'menu' }), ...(it.shortcut && { 'aria-keyshortcuts': ariaShortcut(it.shortcut) }) },
          el('span', `topology-menu-icon mdi mdi-${it.icon} ${it.iconCls ?? ''}`.trim()), el('span', 'topology-menu-label', { text: it.label }),
          ...(it.shortcut || it.gesture ? [operationCell(it)] : []),
          ...(it.items ? [el('span', 'topology-menu-arrow mdi mdi-chevron-right')] : it.badge ? [el('span', `topology-menu-badge mdi mdi-${it.badge}`)] : []));
        const entry = { row, it };
        row.addEventListener('click', () => { if (it.hold) return; (it.items ? openSub(depth, entry, false) : pick(it)); });
        if (it.hold && !it.disabled) {
          const press = (viaRow) => { if (held) return; held = { it, row: viaRow }; viaRow?.classList.add('is-pressed'); try { it.onPress?.(); } catch { } };
          row.addEventListener('pointerdown', (e) => { if (e.button > 0) return; e.preventDefault(); press(row); });
          for (const ev of ['pointerup', 'pointercancel', 'pointerleave']) row.addEventListener(ev, () => { if (held?.row === row) done(); });
        }
        row.addEventListener('pointerenter', () => {
          if (!levels[depth] || levels[depth].element !== m) return;
          if (it.items) { if (levels[depth + 1]?.parentRow !== row) openSub(depth, entry, false); } else { closeSub(depth); for (const x of lv.rows) x.row.classList.remove('is-open'); }
        });
        lv.rows.push(entry);
        if (!it.disabled) lv.enabled.push(entry);
        m.append(row);
      }
      m.addEventListener('mousedown', (e) => e.preventDefault());
      m.addEventListener('contextmenu', (e) => e.preventDefault());
      host.append(m);
      return lv;
    }
    const rootLv = build(list, 0);
    const root = rootLv.element;
    place(root, x, y);
    const o = { signal: ac.signal, capture: true };
    for (const ev of ['pointerup', 'pointercancel']) document.addEventListener(ev, () => { if (held && !held.key) done(); }, o);
    document.addEventListener('pointerdown', (e) => { if (!levels.some((lv) => lv.element.contains(e.target))) done(); }, o);
    document.addEventListener('keydown', (e) => {
      const depth = levels.length - 1;
      const lv = levels[depth];
      const cur = lv?.enabled[lv.active];
      const stop = () => { e.preventDefault(); e.stopPropagation(); };
      if (e.key === 'Escape') { stop(); if (depth > 0) { lv.parentRow?.classList.remove('is-open'); closeSub(depth - 1); } else done(); }
      else if (e.key === 'Tab') done();
      else if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && lv?.enabled.length) {
        stop();
        const n = lv.enabled.length;
        mark(lv, lv.active < 0 ? (e.key === 'ArrowDown' ? 0 : n - 1) : (lv.active + (e.key === 'ArrowDown' ? 1 : n - 1)) % n);
      } else if (e.key === 'ArrowRight' && cur?.it.items) { stop(); openSub(depth, cur, true); }
      else if (e.key === 'ArrowLeft' && depth > 0) { stop(); lv.parentRow?.classList.remove('is-open'); closeSub(depth - 1); }
      else if ((e.key === 'Enter' || e.key === ' ') && cur) {
        stop();
        if (cur.it.hold && !cur.it.disabled) { if (!e.repeat && !held) { held = { it: cur.it, row: cur.row, key: true }; cur.row.classList.add('is-pressed'); try { cur.it.onPress?.(); } catch { } } }
        else if (cur.it.items) openSub(depth, cur, true); else pick(cur.it);
      }
    }, o);
    document.addEventListener('keyup', (e) => { if (held?.key && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); done(); } }, o);
    window.addEventListener('blur', done, { signal: ac.signal });
    menu = { element: root, close: done };
    return root;
  }

  return {
    open,
    close,
    get element() { return menu?.element ?? null; },
    destroy() {
      if (!alive) return;
      alive = false;
      close();
    },
  };
}

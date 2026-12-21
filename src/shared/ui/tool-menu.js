import { el } from './dom.js';
import { isDeleteKey, isRenameKey } from './keys.js';
import { withoutStraySeparators } from './context-menu.js';

export function createToolMenu() {
  let cur = null;
  let alive = true;

  function close() { cur?.close(); }

  function open({ items = [], anchor, owner = anchor, onPick, selected = null, check = false, multi = false, minWidth = 0, cls = '', focus = false, onRemove }) {
    close();
    if (!alive || !items.length || !anchor) return;
    const ac = new AbortController();
    const m = el('div', `tool-menu ${cls}`.trim(), { role: 'menu' });
    let picks = [];
    let rows = [];
    let active = -1;
    let byKey = false;
    function build(rawList, sel) {
      const list = withoutStraySeparators(rawList);
      const radio = !multi && sel !== null;
      const on = (it) => (multi ? Boolean(it.checked) : it.kind === sel);
      const activeKind = active >= 0 ? picks[active]?.kind : undefined;
      picks = list.filter((it) => !it.separator);
      rows = picks.map((it) => {
        const row = el('div', 'tool-menu-item' + (on(it) ? ' is-selected' : '') + (it.disabled ? ' is-disabled' : ''),
          { ...(it.disabled && { 'aria-disabled': 'true' }), ...(it.title && { title: it.title }), role: multi ? 'menuitemcheckbox' : radio && !it.command ? 'menuitemradio' : 'menuitem', 'data-kind': it.kind, ...(it.action && { 'data-action': it.action }), ...(((radio && !it.command) || multi) && { 'aria-checked': String(on(it)) }) },
          check || multi ? el('span', `tool-menu-check mdi${on(it) ? ' mdi-check' : ''}`, { 'aria-hidden': 'true' }) : null,
          el('span', `tool-menu-icon mdi mdi-${it.icon} ${it.iconCls ?? ''}`.trim()), el('span', '', { text: it.label }),
          it.extra && !it.disabled ? el('button', 'tool-menu-extra', { type: 'button', tabindex: '-1', title: it.extra.title, 'aria-label': it.extra.title, 'data-action': 'extra' }, el('span', `mdi mdi-${it.extra.icon}`)) : null,
          it.remove ? el('button', 'tool-menu-remove', { type: 'button', tabindex: '-1', title: it.remove.title, 'aria-label': it.remove.title, 'data-action': 'remove' }, el('span', 'mdi mdi-close')) : null);
        row.querySelector('.tool-menu-remove')?.addEventListener('mousedown', (e) => e.preventDefault());
        row.querySelector('.tool-menu-extra')?.addEventListener('mousedown', (e) => e.preventDefault());
        row.addEventListener('click', (e) => {
          if (it.extra && !it.disabled && e.target.closest?.('.tool-menu-extra')) { e.stopPropagation(); extra(it); return; }
          if (it.remove && e.target.closest?.('.tool-menu-remove')) { e.stopPropagation(); remove(it.kind); return; }
          if (!it.disabled) pick(it.kind);
        });
        row.addEventListener('pointermove', () => { setActive(rows.indexOf(row)); byKey = false; });
        return row;
      });
      let next = 0;
      m.replaceChildren(...list.map((it) => (it.separator ? el('div', 'tool-menu-sep', { role: 'separator' }) : rows[next++])));
      active = -1;
      if (activeKind !== undefined) { const i = picks.findIndex((it) => it.kind === activeKind); if (i >= 0) setActive(i); }
    }
    build(items, selected);
    function setActive(i) {
      active = Math.max(0, Math.min(rows.length - 1, i));
      rows.forEach((r, j) => r.classList.toggle('is-active', j === active));
    }
    function extra(it) { doClose(); if (alive) it.extra.onAction?.(it.kind); }
    function remove(kind) {
      if (!onRemove) return;
      const at = picks.findIndex((it) => it.kind === kind);
      const marked = active >= 0 && byKey;
      const left = onRemove(kind);
      if (!Array.isArray(left) || !left.length) { doClose(); return; }
      selected = selected === kind ? null : selected;
      active = -1;
      build(left, selected);
      if (marked) setActive(Math.min(at < 0 ? 0 : at, rows.length - 1));
    }
    function pick(kind) { if (multi) { if (alive) onPick?.(kind); return; } doClose(); if (alive) onPick?.(kind); }
    function doClose(refocus = false) {
      ac.abort();
      m.remove();
      owner?.classList.remove('is-open');
      owner?.setAttribute?.('aria-expanded', 'false');
      if (cur?.element === m) cur = null;
      if (refocus) owner?.focus?.();
    }
    const full = document.fullscreenElement;
    (anchor.closest?.('dialog[open]') ?? (full && full !== document.documentElement && full !== document.body && full.contains(anchor) ? full : null) ?? document.body).append(m);
    const r = anchor.getBoundingClientRect();
    const btn = owner?.closest?.('.tool-split') ?? anchor;
    const width = Math.max(minWidth, btn.getBoundingClientRect().width, r.width);
    if (width) m.style.minWidth = `${Math.round(width)}px`;
    m.style.left = `${Math.round(Math.max(0, Math.min(r.left, innerWidth - m.getBoundingClientRect().width - 2)))}px`;
    const mh = m.getBoundingClientRect().height;
    const below = innerHeight - Math.round(r.bottom) - 2;
    const above = Math.round(r.top) - 2;
    if (mh <= below) m.style.top = `${Math.round(r.bottom)}px`;
    else {
      const up = above > below;
      const room = Math.max(0, up ? above : below);
      if (mh > room) { m.style.maxHeight = `${room}px`; m.style.overflowY = 'auto'; }
      m.style.top = `${up ? Math.round(r.top) - Math.min(mh, room) : Math.round(r.bottom)}px`;
    }
    owner?.classList.add('is-open');
    owner?.setAttribute?.('aria-expanded', 'true');
    if (focus) { setActive(Math.max(0, picks.findIndex((it) => it.kind === selected))); byKey = true; }
    const o = { signal: ac.signal, capture: true };
    document.addEventListener('pointerdown', (e) => { if (!m.contains(e.target) && !owner?.contains(e.target)) doClose(); }, o);
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') { e.preventDefault(); doClose(true); }
      else if (e.key === 'ArrowDown') { e.preventDefault(); byKey = true; setActive(active + 1); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); byKey = true; setActive(active < 0 ? rows.length - 1 : active - 1); }
      else if (e.key === 'Home') { e.preventDefault(); byKey = true; setActive(0); }
      else if (e.key === 'End') { e.preventDefault(); byKey = true; setActive(rows.length - 1); }
      else if ((e.key === 'Enter' || e.key === ' ') && active >= 0) { e.preventDefault(); e.stopPropagation(); if (!picks[active].disabled) pick(picks[active].kind); }
      else if (isRenameKey(e) && byKey && active >= 0 && picks[active].extra && !picks[active].disabled) { e.preventDefault(); e.stopPropagation(); extra(picks[active]); }
      else if (isDeleteKey(e) && byKey && active >= 0 && picks[active].remove) { e.preventDefault(); e.stopPropagation(); remove(picks[active].kind); }
      else if (e.key === 'Tab') doClose();
    }, o);
    window.addEventListener('blur', () => doClose(), { signal: ac.signal });
    document.addEventListener('fullscreenchange', () => doClose(), { signal: ac.signal });
    cur = { element: m, owner, close: () => doClose(), update: ({ items: list, selected: sel = selected } = {}) => { if (list?.length) build(list, sel); } };
  }

  return {
    open, close,
    update: (o) => { cur?.update(o); },
    isOpen: (owner) => !!cur && (!owner || cur.owner === owner),
    get element() { return cur?.element ?? null; },
    destroy() { if (!alive) return; close(); alive = false; },
  };
}

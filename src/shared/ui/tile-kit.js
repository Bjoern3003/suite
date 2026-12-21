import { el, onDoubleClick } from './dom.js';
import { t } from './i18n.js';
import { isOpenKey, isDeleteKey, isRenameKey, formatShortcut, ariaShortcut } from './keys.js';
import { fromTouchMenu } from './context-menu.js';

export function openTileMenu({ x, y, fill, signal }) {
  const mac = new AbortController();
  const m = el('div', 'home-menu tool-menu', { role: 'menu' });
  const close = () => { mac.abort(); m.remove(); };
  const item = (icon, label, fn, tone = '', shortcut = '', opts = {}) => {
    if (fromTouchMenu()) shortcut = '';
    const it = el('div', 'home-menu-item tool-menu-item', { role: 'menuitem', 'data-action': opts.action ?? label },
      el('span', `home-menu-icon tool-menu-icon mdi mdi-${icon}${tone && ` is-${tone}`}`), el('span', 'home-menu-label', { text: opts.raw ? label : t(label) }),
      ...(shortcut ? [el('span', 'home-menu-key', { text: formatShortcut(shortcut) })] : []));
    if (shortcut) it.setAttribute('aria-keyshortcuts', ariaShortcut(shortcut));
    if (opts.title) it.title = opts.title;
    if (opts.disabled) it.setAttribute('aria-disabled', 'true');
    it.addEventListener('click', () => { if (opts.disabled) return; close(); fn(); });
    m.append(it);
  };
  fill(item);
  document.body.append(m);
  const r = m.getBoundingClientRect();
  m.style.left = `${Math.round(Math.max(0, Math.min(x, innerWidth - r.width - 2)))}px`;
  m.style.top = `${Math.round(Math.max(0, Math.min(y, innerHeight - r.height - 2)))}px`;
  const o = { signal: mac.signal, capture: true };
  document.addEventListener('pointerdown', (e) => { if (!m.contains(e.target)) close(); }, o);
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.preventDefault(); close(); } }, o);
  window.addEventListener('blur', close, { signal: mac.signal });
  signal?.addEventListener('abort', close, { signal: mac.signal });
  return { element: m, close };
}

export function wireTile(node, { select, open, menu, remove, rename, signal } = {}) {
  const opts = signal ? { signal } : undefined;
  node.addEventListener('click', () => select?.(), opts);
  if (open) onDoubleClick(node, () => open());
  node.addEventListener('contextmenu', (e) => { e.preventDefault(); select?.(); menu?.(e.clientX, e.clientY); }, opts);
  node.addEventListener('keydown', (e) => {
    if (isOpenKey(e)) { if (open) { e.preventDefault(); open(); } }
    else if (isDeleteKey(e)) remove?.();
    else if (isRenameKey(e) && rename) { e.preventDefault(); rename(); }
  }, opts);
}

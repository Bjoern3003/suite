import { el } from './dom.js';
import { t } from './i18n.js';
import { singleLine, keepSpaces } from '../core/format.js';
import { fitTabTitles } from './tab-title-fit.js';
import { setTip } from './tooltip.js';

const STATE_ICONS = { busy: 'loading', error: 'alert-outline' };
const iconClass = (icon, state) => `shell-tab-icon mdi mdi-${STATE_ICONS[state] ?? icon}${state ? ` is-${state}` : ''}`;
const subSpan = (text) => el('span', 'shell-tab-sub', { text: singleLine(text) });
const stateOf = (symbol) => (symbol.classList.contains('is-busy') ? 'busy' : symbol.classList.contains('is-error') ? 'error' : null);

export function createShellTab({ key, icon, sub, title, tip, active = false, cls = '', onClick, onClose, onMiddle, drag, onMenu, suffix, tooltip, state = null }) {
  const text = singleLine(title);
  const extra = (Array.isArray(cls) ? cls : String(cls).split(/\s+/)).filter(Boolean);
  const attrs = { role: 'tab', 'aria-selected': String(!!active), ...(!tooltip && { title: keepSpaces(tip ?? title) }) };
  if (key != null) attrs['data-tab'] = String(key);
  const b = el('div', ['shell-tab', ...(active ? ['active'] : []), ...extra].join(' '), attrs,
    el('span', iconClass(icon, state)),
    el('span', 'shell-tab-text', { 'data-title': text }, el('span', 'shell-tab-title', { text }), ...(sub ? [subSpan(sub)] : [])));
  if (sub) b.classList.add('has-sub');
  if (state) b.dataset.icon = icon;
  const move = drag === undefined ? (onClose && key != null ? { group: 'tab', id: String(key) } : null) : drag;
  if (move) { b.dataset.dragGroup = move.group; b.dataset.dragId = move.id; }
  if (suffix) b.dataset.titleSuffix = singleLine(suffix);
  if (tooltip) setTip(b, () => { const c = tooltip() ?? title; return typeof c === 'string' ? c.split('\n').map(keepSpaces).join('\n') : c; });
  if (onMenu) b.addEventListener('contextmenu', (e) => { e.preventDefault(); onMenu(e, b); });
  if (onClick) b.addEventListener('click', (e) => onClick(e));
  if (onClose) {
    const x = el('button', 'shell-tab-close', { type: 'button', title: t('Schließen') });
    x.addEventListener('click', (e) => { e.stopPropagation(); onClose(x); });
    b.append(x);
    b.addEventListener('mousedown', (e) => { if (e.button === 1) e.preventDefault(); });
    b.addEventListener('auxclick', (e) => { if (e.button !== 1) return; e.preventDefault(); e.stopPropagation(); if (onMiddle) onMiddle(); else onClose(x); });
  }
  return b;
}

export function setShellTabState(node, { icon, sub, state, tip } = {}) {
  const symbol = node.querySelector(':scope > .shell-tab-icon');
  if (symbol) {
    const now = stateOf(symbol);
    const next = state === undefined ? now : state;
    const own = icon ?? node.dataset.icon ?? (now ? null : [...symbol.classList].find((c) => c.startsWith('mdi-') && c !== 'mdi-spin')?.slice(4));
    if (own) {
      const cls = iconClass(own, next);
      if (symbol.className !== cls) symbol.className = cls;
      if (next) { if (node.dataset.icon !== own) node.dataset.icon = own; } else if ('icon' in node.dataset) delete node.dataset.icon;
    }
  }
  if (sub !== undefined) {
    const box = node.querySelector(':scope > .shell-tab-text');
    const cur = box?.querySelector(':scope > .shell-tab-sub');
    if (!sub) { cur?.remove(); node.classList.remove('has-sub'); }
    else if (box) {
      const v = singleLine(sub);
      if (cur) { if (cur.textContent !== v) cur.textContent = v; } else box.append(subSpan(sub));
      node.classList.add('has-sub');
    }
  }
  if (tip !== undefined && !node.tooltipContent) { const v = keepSpaces(tip); if (node.title !== v) node.title = v; }
}

export function renderShellTabs(scroller, list, fixedRight = [], { fixedLeft = [] } = {}) {
  scroller?.render(list, fixedRight, { fixedLeft });
  const shown = [...fixedLeft, ...list, ...fixedRight];
  fitTabTitles(shown);
  if (document.fonts?.ready && document.fonts.status !== 'loaded') document.fonts.ready.then(() => fitTabTitles(shown));
  return shown;
}

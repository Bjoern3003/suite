import { el } from '../../shared/ui/dom.js';
import { t } from '../../shared/ui/i18n.js';
import { createTabFit } from '../../shared/ui/tab-fit.js';

export function tabButton(i, active, onPick, { signal } = {}) {
  const has = i.count !== null && i.count !== undefined;
  const text = has ? t('{name} ({count})', { name: i.label, count: i.count }) : i.label;
  const b = el('button', active ? 'active' : '', { type: 'button', role: 'tab', 'data-tab': i.key, 'aria-selected': String(active), 'aria-label': text, tabindex: active ? '0' : '-1', title: i.title ?? text },
    el('span', `mdi mdi-${i.icon}`, { 'aria-hidden': 'true' }), el('span', '', { text: i.label }), ...(has ? [el('span', 'tab-badge', { text: String(i.count) })] : []));
  b.addEventListener('click', () => onPick(i.key), signal ? { signal } : undefined);
  return b;
}

export function createTabBar({ items, active, label, onPick, cls = '' }) {
  const ac = new AbortController();
  const bar = el('div', `device-tabs${cls ? ` ${cls}` : ''}`);
  const nav = el('nav', 'tab-list', { role: 'tablist', 'aria-label': label }, ...items.map((i) => tabButton(i, i.key === active, onPick, { signal: ac.signal })));
  nav.addEventListener('keydown', (e) => {
    const dir = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
    if (!dir || !e.target.closest?.('button[role=tab]')) return;
    const next = items[(items.findIndex((i) => i.key === active) + dir + items.length) % items.length];
    e.preventDefault();
    onPick(next.key);
  }, { signal: ac.signal });
  bar.append(nav);
  const fit = createTabFit(bar);
  return { bar, destroy() { ac.abort(); fit.destroy(); } };
}

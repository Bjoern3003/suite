import { el } from '../../shared/ui/dom.js';
import { t } from '../../shared/ui/i18n.js';
import { tabMoveKey } from '../../shared/ui/keys.js';
import { createReiterFit } from '../../shared/ui/reiter-fit.js';
import { createTabReorder } from '../../shared/ui/tab-reorder.js';

export function createDiagTabBar(bar, { tabs, active, closable = tabs.length > 1, add: addProps = null, onActivate, onClose, onAdd, onMove = null, ariaLabel = null }) {
  const ac = new AbortController();
  const { signal } = ac;
  const nav = el('nav', 'tab-list', { role: 'tablist', 'aria-label': ariaLabel ?? t('Diagnose'), 'data-no-overlay-scrollbar': '' });
  const movable = !!onMove && tabs.length > 1;
  const nodes = tabs.map((x) => {
    const on = x.id === active;
    const node = el('div', `split-tab${on ? ' active' : ''}`, { role: 'tab', 'aria-selected': String(on), tabindex: on ? '0' : '-1', 'data-tab': x.id, 'data-area': x.area, title: x.label },
      el('span', `mdi mdi-${x.icon}`, { 'aria-hidden': 'true' }), el('span', 'split-tab-text', { text: x.label }),
      el('span', 'tab-badge diag-tab-running', { text: x.running ? t('läuft') : '', title: x.running ? t('Läuft') : '' }));
    if (movable) { node.dataset.dragGroup = 'diag'; node.dataset.dragId = x.id; }
    node.addEventListener('click', () => { if (!on) onActivate(x.id); else node.focus({ preventScroll: true }); }, { signal });
    if (closable) {
      const close = el('button', 'split-tab-close', { type: 'button', title: t('Schließen'), 'aria-label': t('Reiter „{name}“ schließen', { name: x.label }), tabindex: on ? '0' : '-1' });
      close.addEventListener('click', (e) => { e.stopPropagation(); onClose(x.id); }, { signal });
      node.append(close);
      node.addEventListener('mousedown', (e) => { if (e.button === 1) e.preventDefault(); }, { signal });
      node.addEventListener('auxclick', (e) => { if (e.button !== 1) return; e.preventDefault(); e.stopPropagation(); onClose(x.id); }, { signal });
    }
    return node;
  });
  nav.append(...nodes);
  nav.addEventListener('keydown', (e) => {
    const cur = e.target.closest?.('[role=tab]');
    if (!cur || e.target !== cur) return;
    const i = nodes.indexOf(cur);
    const dir = tabMoveKey(e);
    if (dir) {
      e.preventDefault();
      const to = nodes[i + dir];
      if (movable && to) onMove(cur.dataset.tab, to.dataset.tab, dir < 0);
      return;
    }
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const to = { ArrowRight: (i + 1) % nodes.length, ArrowLeft: (i - 1 + nodes.length) % nodes.length, Home: 0, End: nodes.length - 1 }[e.key];
    if (to !== undefined) {
      e.preventDefault();
      for (const n of nodes) n.tabIndex = n === nodes[to] ? 0 : -1;
      nodes[to].focus();
      return;
    }
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      if (cur.dataset.tab !== active) onActivate(cur.dataset.tab);
    }
  }, { signal });

  const add = addProps ? el('button', 'split-tab-add', { type: 'button', title: addProps.title, 'aria-label': addProps.title, ...(addProps.disabled && { 'aria-disabled': 'true' }) },
    el('span', 'mdi mdi-plus', { 'aria-hidden': 'true' })) : null;
  add?.addEventListener('click', () => { if (!addProps.disabled) onAdd(); }, { signal });

  const fit = createReiterFit(bar, nav, { stages: ['is-scroll'], titled: () => false });
  const reorder = movable ? createTabReorder(nav, {
    host: bar, selector: '.split-tab', skip: '.split-tab-close', tabs: () => nodes,
    edge: { rect: () => nav.getBoundingClientRect(), enabled: () => fit.stage() > 0, scrollBy: (dx) => { nav.scrollLeft += dx; } },
    onMove: (from, to, before) => onMove(from.id, to.id, before),
  }) : null;
  bar.classList.add('diag-tabs');
  bar.replaceChildren(...[nav, fit.box, add].filter(Boolean));
  fit.remeasure();
  const focusTab = (id) => {
    const n = nodes.find((x) => x.dataset.tab === id);
    if (!n) return;
    for (const x of nodes) x.tabIndex = x === n ? 0 : -1;
    n.focus({ preventScroll: true });
    fit.reveal(n);
  };
  return {
    element: nav, add,
    focusActive: () => nodes.find((n) => n.dataset.tab === active)?.focus({ preventScroll: true }),
    focusTab,
    destroy() { ac.abort(); reorder?.destroy(); fit.destroy(); bar.classList.remove('is-tab-dragging'); },
  };
}

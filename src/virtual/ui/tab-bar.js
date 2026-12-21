import { el, createTabFit } from './bridge/editor-ui.mjs';

export function createTabBar({ label, onSelect = () => {} }) {
  const element = el('nav', 'device-tabs virtual-tabs', { role: 'tablist', 'aria-label': label });
  const fit = createTabFit(element);
  const ac = new AbortController();
  let tools = null;
  let sig = '';

  function update(tabs, active) {
    const next = JSON.stringify([active, tabs.filter((x) => !x.hidden).map((x) => [x.id, x.icon, x.label, x.title ?? '', x.count ?? null])]);
    if (next === sig) return;
    sig = next;
    element.replaceChildren(...tabs.filter((x) => !x.hidden).map((x) => {
      const on = x.id === active;
      const b = el('button', on ? 'active' : '', { type: 'button', role: 'tab', 'aria-selected': String(on), 'data-tab': x.id, title: x.title ?? x.label },
        el('span', `mdi mdi-${x.icon}`, { 'aria-hidden': 'true' }), el('span', '', { text: x.label }), el('span', 'tab-badge', { text: x.count === null || x.count === undefined ? '' : String(x.count) }));
      b.addEventListener('click', () => { if (x.id !== active) onSelect(x.id); }, { signal: ac.signal });
      return b;
    }), ...(tools ? [tools] : []));
    fit.remeasure();
  }

  function setTools(node) {
    tools = node;
    if (node) element.append(node);
  }

  return { element, update, setTools, destroy() { ac.abort(); fit.destroy(); element.remove(); } };
}

import { el } from './dom.js';
import { createToolMenu } from './tool-menu.js';

export function createDropButton({ icon = 'menu', text = '', title = '', items = [], onPick = () => {}, disabled = false, action = '', selected = null, check = false, multi = false } = {}) {
  let p = { icon, text, title, items, disabled, selected, check };
  let alive = true;
  const ac = new AbortController();
  const menu = createToolMenu();
  const iconEl = el('span', `mdi mdi-${p.icon}`, { 'aria-hidden': 'true' });
  const textEl = el('span', 'tool-btn-text', { text: p.text });
  const element = el('button', 'tool-btn tool-btn-menu', { type: 'button', 'aria-haspopup': 'menu', 'aria-expanded': 'false', ...(action && { 'data-action': action }) },
    iconEl, textEl, el('span', 'mdi mdi-chevron-down tool-btn-menu-chevron', { 'aria-hidden': 'true' }));

  function apply() {
    iconEl.className = `mdi mdi-${p.icon}`;
    textEl.textContent = p.text;
    element.title = p.title;
    element.disabled = Boolean(p.disabled);
  }
  apply();

  function openMenu(focus) {
    if (!alive || element.disabled) return;
    if (menu.isOpen(element)) { menu.close(); return; }
    const list = () => (typeof p.items === 'function' ? p.items() : p.items);
    const sel = typeof p.selected === 'function' ? p.selected() : p.selected;
    menu.open({ items: list(), anchor: element, owner: element, cls: 'tool-menu-split', minWidth: element.getBoundingClientRect().width, focus, selected: sel ?? null, check: Boolean(p.check), multi,
      onPick: (kind) => { if (!alive) return; onPick(kind); if (multi && menu.isOpen(element)) menu.update({ items: list() }); } });
  }
  element.addEventListener('click', (e) => openMenu(e.detail === 0), { signal: ac.signal });
  element.addEventListener('keydown', (e) => { if (e.key === 'ArrowDown') { e.preventDefault(); if (!menu.isOpen(element)) openMenu(true); } }, { signal: ac.signal });

  return {
    element,
    update(next = {}) { if (!alive) return; if ('items' in next || next.disabled) menu.close(); p = { ...p, ...next }; apply(); },
    close: () => menu.close(),
    destroy() { if (!alive) return; alive = false; menu.destroy(); ac.abort(); element.remove(); },
  };
}

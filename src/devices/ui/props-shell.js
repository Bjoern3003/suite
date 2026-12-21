import { el } from '../../shared/ui/dom.js';
import { t } from '../../shared/ui/i18n.js';
import { hasModifier } from '../../shared/ui/keys.js';
import { viewStorage } from '../../shared/platform/view-storage.js';

export function createPropsShell({ openKey, tabs: initialTabs, cls = '', onTab = () => {} }) {
  let tabs = initialTabs;
  let persist = true;
  let temporary = false;
  const read = () => { try { return viewStorage().getItem(openKey) ?? ''; } catch { return ''; } };
  const firstTab = () => tabs[0][0];
  const savedOpen = () => !read().startsWith('0');
  const savedTab = () => { const v = read().split(':')[1]; return tabs.some(([id]) => id === v) ? v : firstTab(); };
  const storedTab = () => read().split(':')[1] ?? '';
  const saveState = (open, tab) => { const t0 = persist && !temporary ? tab : storedTab(); try { viewStorage().setItem(openKey, `${open ? '1' : '0'}${!t0 || t0 === initialTabs[0][0] ? '' : `:${t0}`}`); } catch { } };

  const body = el('div', 'props-body');
  let tab = savedTab();
  const tabButtons = () => tabs.map(([id, icon, label]) =>
    el('button', '', { type: 'button', role: 'tab', 'data-ptab': id }, el('span', `mdi mdi-${icon}`, { 'aria-hidden': 'true' }), el('span', '', { text: t(label) })));
  const tabsBar = el('nav', 'props-tabs', { role: 'tablist' }, ...tabButtons());
  const markTabs = () => tabsBar.querySelectorAll('button').forEach((b) => { const on = b.dataset.ptab === tab; b.classList.toggle('active', on); b.setAttribute('aria-selected', String(on)); });
  markTabs();
  tabsBar.addEventListener('click', (e) => {
    const b = e.target.closest('button[data-ptab]');
    if (!b || b.dataset.ptab === tab) return;
    tab = b.dataset.ptab;
    temporary = false;
    markTabs();
    saveState(!element.hidden, tab);
    onTab(tab);
  });
  const element = el('aside', `props devices-props${cls ? ` ${cls}` : ''}`, { 'aria-label': t('Eigenschaften') },
    el('header', 'props-head', {}, el('span', 'mdi mdi-file-document-outline', { 'aria-hidden': 'true' }), el('span', 'props-title', { text: t('Eigenschaften') }),
      el('button', 'props-collapse', { type: 'button', 'data-action': 'props-close', title: t('Ausblenden'), 'aria-label': t('Ausblenden') }, el('span', 'mdi mdi-chevron-right'))),
    tabsBar,
    body);
  const rail = el('div', 'props-rail', { 'data-props-rail': '' },
    el('div', 'props-rail-row', {}, el('button', 'props-collapse', { type: 'button', 'data-action': 'props-open', title: t('Eigenschaften einblenden'), 'aria-label': t('Eigenschaften einblenden') }, el('span', 'mdi mdi-chevron-left'))),
    el('button', 'props-rail-item is-active', { type: 'button', 'data-action': 'props-open-rail', title: t('Eigenschaften'), 'aria-label': t('Eigenschaften') }, el('span', 'mdi mdi-file-document-outline')));
  const setOpen = (on, { save = true } = {}) => {
    element.hidden = !on;
    rail.hidden = on;
    if (save) saveState(on, tab);
  };
  setOpen(savedOpen(), { save: false });
  element.querySelector('[data-action="props-close"]').addEventListener('click', () => setOpen(false));
  rail.querySelector('[data-action="props-open"]').addEventListener('click', () => setOpen(true));
  rail.querySelector('[data-action="props-open-rail"]').addEventListener('click', () => setOpen(true));
  function setTabs(next, { persist: keep = true, keepTab = false } = {}) {
    const was = tab;
    tabs = next;
    persist = keep;
    temporary = false;
    tab = keepTab && next.some(([id]) => id === was) ? was : keep ? savedTab() : firstTab();
    tabsBar.replaceChildren(...tabButtons());
    markTabs();
  }
  function selectTab(id) {
    if (id === tab || !tabs.some(([x]) => x === id)) return false;
    tab = id;
    temporary = true;
    markTabs();
    return true;
  }
  return { element, rail, body, setTabs, selectTab, tabCount: () => tabs.length, tab: () => tab, isOpen: () => !element.hidden, destroy() { element.remove(); rail.remove(); } };
}

export function propsList(rows, { onOpen = null } = {}) {
  const dl = el('dl', 'details-list');
  for (const [k, v] of rows) {
    if (v?.nodeType) dl.append(el('dt', '', { text: k }), el('dd', '', {}, v));
    else if (v && typeof v === 'object' && v.open !== undefined) {
      const a = onOpen ? el('a', 'catalog-link', { href: `#/catalog/applications/${encodeURIComponent(v.open)}`, text: v.text, 'data-open-app': v.open }) : document.createTextNode(v.text);
      a.addEventListener?.('click', (e) => { if (e.button !== 0 || hasModifier(e) || e.shiftKey) return; e.preventDefault(); onOpen(v.open); });
      dl.append(el('dt', '', { text: k }), el('dd', '', {}, a));
    } else if (v && typeof v === 'object') dl.append(el('dt', '', { text: k }), el('dd', '', {}, v.href ? el('a', `catalog-link${v.plain ? ' is-plain' : ''}`, { href: v.href, target: '_blank', rel: 'noopener noreferrer', text: v.text }) : document.createTextNode(v.text)));
    else dl.append(el('dt', '', { text: k }), el('dd', v === null || v === undefined || v === '' ? 'devices-none' : '', { text: v === null || v === undefined || v === '' ? t('unbekannt') : v }));
  }
  return dl;
}

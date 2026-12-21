import { el } from './dom.js';
import { t } from './i18n.js';
import { createTabFit } from './tab-fit.js';
import { DEVICE_TAB_DEFS, ASSOC_TAB, isExtensionTab, visibleTabKeys } from './device-tabs.js';

export function createDeviceTabBar(nav, init = {}) {
  let props = { attr: 'data-tab', tab: null, tunnel: null, developer: true, extensions: [], badge: () => '', onSelect: () => {}, ...init };
  const { attr } = props;
  const ac = new AbortController();
  const fit = createTabFit(nav);
  const own = new Set();
  let destroyed = false;

  const buttons = () => [...nav.children].filter((k) => k.localName === 'button' && k.hasAttribute(attr));
  const keyOf = (b) => b.getAttribute(attr);
  nav.addEventListener('click', (e) => {
    const b = e.target.closest?.(`button[${attr}]`);
    if (b && nav.contains(b) && !destroyed) props.onSelect(keyOf(b));
  }, { signal: ac.signal });

  function ensure(def) {
    let b = buttons().find((x) => keyOf(x) === def.key);
    if (!b) {
      b = el('button', '', { type: 'button', role: 'tab', [attr]: def.key }, el('span', `mdi mdi-${def.icon}`), el('span', '', { text: t(def.title) }), el('span', 'tab-badge'));
      own.add(b);
    } else if (b.children.length < 2) b.replaceChildren(el('span', `mdi mdi-${def.icon}`), el('span', '', { text: t(def.title) }), el('span', 'tab-badge'));
    else if (!b.querySelector(':scope > .tab-badge')) b.append(el('span', 'tab-badge'));
    const title = t(def.title);
    if (b.title !== title) b.title = title;
    const label = b.children[1];
    if (label && label.textContent !== title) label.textContent = title;
    return b;
  }

  function round(list) {
    fit.withLabels(() => {
      for (const b of list) { b.children[1].style.minWidth = ''; b.style.minWidth = ''; }
      const labelW = list.map((b) => b.children[1].getBoundingClientRect().width);
      list.forEach((b, i) => { if (labelW[i]) b.children[1].style.minWidth = `${Math.ceil(labelW[i])}px`; });
      const tabW = list.map((b) => b.getBoundingClientRect().width);
      list.forEach((b, i) => { if (tabW[i]) b.style.minWidth = `${Math.ceil(tabW[i])}px`; });
    });
  }

  function sync() {
    if (destroyed) return;
    const { tunnel, developer, tab, badge } = props;
    const extDefs = props.extensions ?? buttons().filter((b) => isExtensionTab(keyOf(b))).map((b) => ({ key: keyOf(b), title: b.title, icon: [...b.querySelector('.mdi')?.classList ?? []].find((c) => c.startsWith('mdi-'))?.slice(4) ?? '' }));
    if (props.extensions) for (const b of buttons()) if (isExtensionTab(keyOf(b)) && !props.extensions.some((d) => d.key === keyOf(b))) { own.delete(b); b.remove(); }
    const hasAssoc = buttons().some((b) => keyOf(b) === ASSOC_TAB.key);
    const order = [...(hasAssoc || (tunnel && !tunnel.noBus) ? [ensure(ASSOC_TAB)] : []), ...DEVICE_TAB_DEFS.map(ensure), ...extDefs.map(ensure)];
    let cur = nav.firstElementChild;
    for (const b of order) { if (b === cur) cur = cur.nextElementSibling; else nav.insertBefore(b, cur); }
    nav.classList.toggle('is-tunnel', !!tunnel);
    const visible = visibleTabKeys({ tunnel, developer, extensions: extDefs });
    for (const b of order) {
      const key = keyOf(b);
      b.classList.toggle('active', key === tab);
      b.hidden = !visible.includes(key);
      const badgeEl = b.querySelector(':scope > .tab-badge');
      const text = String(badge(key) ?? '');
      if (badgeEl.textContent !== text) badgeEl.textContent = text;
    }
    round(order);
    fit.remeasure();
  }

  const bar = {
    nav,
    buttons,
    sync,
    setBadge(key, text) { const b = buttons().find((x) => keyOf(x) === key)?.querySelector(':scope > .tab-badge'); if (b && b.textContent !== String(text)) b.textContent = String(text); },
    update(next = {}) { props = { ...props, ...next, attr }; sync(); },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      ac.abort();
      fit.destroy();
      for (const b of own) b.remove();
      own.clear();
    },
  };
  sync();
  return bar;
}

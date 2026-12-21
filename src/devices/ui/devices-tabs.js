import { t } from '../../shared/ui/i18n.js';
import { createTabScroller } from '../../shared/ui/tab-scroller.js';
import { createShellTab, setShellTabState, renderShellTabs } from '../../shared/ui/shell-tab.js';
import { DEVICE_ICON } from '../../shared/ui/device-icon.js';

export const CONSOLE_ICON = 'console';
export const FILES_ICON = 'file-tree-outline';

export const TABS = [
  { key: 'devices', icon: DEVICE_ICON, fixed: 'left', title: () => t('Geräte'), tip: () => t('Die Geräte, die der OpenKNX Gerätemanager kennt') },
  { key: 'catalog', icon: 'package-variant-closed', fixed: 'left', title: () => t('Katalog'), tip: () => t('Die OpenKNX-Applikationen und ihre Releases') },
  { key: 'settings', icon: 'cog-outline', fixed: true, title: () => t('Einstellungen'), tip: () => t('Einstellungen des OpenKNX Gerätemanagers, z. B. der Schlüsselbund für gesicherte KNX-Schnittstellen') },
];

const tipOf = (def) => {
  const base = typeof def.tip === 'function' ? def.tip() : (def.tip ?? def.title);
  return def.stateTip ? `${base} – ${def.stateTip}` : base;
};

export const tabIcon = (key) => TABS.find((d) => d.key === key)?.icon;

export function createDevicesTabs({ host, onOpen = () => {}, onClose = () => {} }) {
  const scroller = createTabScroller(host, { onMove: moveTab });
  const extra = [];
  let active = TABS[0].key;

  function moveTab(from, to, before) {
    if (from.group !== 'tab' || to.group !== 'tab' || from.id === to.id) return;
    const i = extra.findIndex((x) => x.key === from.id);
    if (i < 0) return;
    const [item] = extra.splice(i, 1);
    const j = extra.findIndex((x) => x.key === to.id);
    extra.splice(j < 0 ? extra.length : j + (before ? 0 : 1), 0, item);
    const nodes = [...scroller.strip.children];
    const nodeOf = (k) => nodes.find((n) => n.dataset.tab === k);
    const moved = nodeOf(item.key);
    if (!moved) { render(); return; }
    const at = extra.indexOf(item);
    scroller.strip.insertBefore(moved, at + 1 < extra.length ? (nodeOf(extra[at + 1].key) ?? null) : null);
    scroller.update();
  }

  const tab = (def, closable = false) => createShellTab({ key: def.key, icon: def.icon, title: def.title(), tip: tipOf(def), active: def.key === active,
    cls: def.fixed === true ? `is-${def.key}` : '', state: def.state ?? null,
    onClick: () => { select(def.key); onOpen(def.key); }, onClose: closable ? () => onClose(def.key) : undefined });

  function render() {
    const left = TABS.filter((d) => d.fixed === 'left').map((d) => tab(d));
    left[0]?.classList.add('is-home');
    const list = extra.map((d) => tab({ ...d, title: () => d.title, tip: () => d.tip ?? d.title }, true));
    renderShellTabs(scroller, list, TABS.filter((d) => d.fixed === true).map((d) => tab(d)), { fixedLeft: left });
  }

  const known = (key) => TABS.some((d) => d.key === key) || extra.some((d) => d.key === key);

  function select(key) {
    if (!known(key) || key === active) return;
    active = key;
    const e = extra.find((d) => d.key === key);
    if (e?.state === 'error') { e.state = null; e.stateTip = ''; }
    render();
  }

  render();
  return {
    select, has: known, active: () => active,
    titleOf: (key) => { const d = TABS.find((x) => x.key === key); return d ? d.title() : (extra.find((x) => x.key === key)?.title ?? null); },
    add(def) {
      if (known(def.key)) return;
      extra.push(def);
      render();
    },
    setState(key, state, tip = '') {
      const d = extra.find((x) => x.key === key);
      if (!d || (d.state ?? null) === (state ?? null) && (d.stateTip ?? '') === tip) return;
      d.state = state ?? null;
      d.stateTip = state ? tip : '';
      const node = [...host.querySelectorAll('[data-tab]')].find((n) => n.dataset.tab === key);
      if (!node) return;
      setShellTabState(node, { icon: d.icon, state: d.state, tip: tipOf({ ...d, tip: d.tip ?? d.title }) });
    },
    retitle(key, title, tip = title) {
      const d = extra.find((x) => x.key === key);
      if (!d || (d.title === title && (d.tip ?? d.title) === tip)) return;
      d.title = title;
      d.tip = tip;
      render();
    },
    remove(key) {
      const i = extra.findIndex((d) => d.key === key);
      if (i < 0) return null;
      extra.splice(i, 1);
      if (active === key) active = TABS[0].key;
      render();
      return active;
    },
    destroy() { scroller.destroy(); },
  };
}

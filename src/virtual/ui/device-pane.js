import { el, t } from './bridge/editor-ui.mjs';
import { createTelegramView } from './telegram-view.js';
import { createTablesView } from './tables-view.js';
import { createParamsView } from './params-view.js';
import { createTabBar } from './tab-bar.js';
import { createTunnelsTable } from './tunnels-table.js';

export const DEVICE_TABS = ['params', 'gas', 'tunnels', 'telegrams'];

export function createDevicePane({ host, api, store, serial, tab = null, onTab = () => {}, notify = null }) {
  let alive = true;
  let visible = true;
  let current = DEVICE_TABS.includes(tab) ? tab : store.entry(serial)?.loaded ? 'params' : 'gas';
  let lastShown = null;
  let count = null;
  let telegrams = null;
  let telegramsBus = null;
  const entry = () => store.entry(serial);
  const ownTunnels = (i) => i.serial === serial;
  const hasTunnels = () => store.state.interfaces.some((i) => ownTunnels(i) && i.slots.length);
  const shown = () => (current === 'tunnels' && !hasTunnels() ? (entry()?.loaded ? 'params' : 'gas') : current);

  const bar = createTabBar({ label: t('Geräteansicht'), onSelect: (id) => select(id, true) });
  const tunnelsHost = el('div', 'virtual-pane virtual-scroll virtual-ifaces', { 'data-pane': 'tunnels' });
  const tunnelsTable = createTunnelsTable({ host: tunnelsHost, store, filter: ownTunnels });
  const paramsHost = el('div', 'virtual-pane virtual-params', { 'data-pane': 'params' });
  const params = createParamsView({ host: paramsHost, api, store, serial, notify });
  const tables = createTablesView({ api, store, serial, onCount: (n) => { count = n; drawTabs(); } });
  const tablesHost = el('div', 'virtual-pane virtual-scroll', { 'data-pane': 'gas' }, tables.element);
  const telegramsHost = el('div', 'virtual-pane virtual-telegrams', { 'data-pane': 'telegrams' });
  const element = el('div', 'virtual-device-pane', { 'data-serial': serial }, bar.element, el('div', 'virtual-device-body', {}, paramsHost, tablesHost, tunnelsHost, telegramsHost));
  host.append(element);

  function drawTabs() {
    const coupler = entry()?.kind === 'coupler';
    bar.update([
      { id: 'params', icon: 'playlist-edit', label: t('Parameter') },
      { id: 'gas', icon: coupler ? 'filter-outline' : 'table-network', label: coupler ? t('Filtertabelle') : t('Gruppenadressen'), count },
      { id: 'tunnels', icon: 'ethernet-cable', label: t('Tunnel'), count: tunnelsTable.count(), hidden: !hasTunnels() },
      { id: 'telegrams', icon: 'format-list-text', label: t('Telegramme') },
    ], shown());
  }

  const busOf = () => { const e = entry(); return e ? (e.bus ?? e.lines?.secondary ?? null) : null; };
  function followBus() {
    const bus = busOf();
    if (!telegrams || bus === telegramsBus) return;
    telegramsBus = bus;
    telegrams.feed.setLines(bus ? [bus] : []);
  }

  function drawPanes() {
    const tab = shown();
    lastShown = tab;
    paramsHost.hidden = tab !== 'params';
    tablesHost.hidden = tab !== 'gas';
    tunnelsHost.hidden = tab !== 'tunnels';
    telegramsHost.hidden = tab !== 'telegrams';
    if (tab === 'tunnels') tunnelsTable.setItems();
    if (tab === 'params' && visible) params.show(); else params.hide();
    if (tab === 'telegrams') {
      if (!telegrams) {
        const first = entry();
        telegramsBus = busOf();
        telegrams = createTelegramView({
          host: telegramsHost, api, store, kind: 'all', embed: true, storeKey: 'devicetelegrams',
          lines: first && (first.bus ?? first.lines?.secondary) ? [first.bus ?? first.lines.secondary] : null, hiddenColumns: ['line', 'prio', 'flags', 'transport'], emptyText: t('Noch keine Telegramme dieses Geräts.'),
          filter: (tg) => { const ia = entry()?.iaText; return !!ia && (tg.src === ia || tg.dst === ia); },
        });
      }
      followBus();
      if (visible) telegrams.show();
    } else telegrams?.hide();
  }

  function select(id, byUser = false) {
    if (!alive || !DEVICE_TABS.includes(id)) return;
    current = id;
    drawTabs();
    drawPanes();
    if (byUser) onTab(id);
  }

  function draw() {
    const e = entry();
    if (!e) return;
    drawTabs();
    if (shown() !== lastShown) drawPanes();
    else if (lastShown === 'tunnels') tunnelsTable.setItems();
    if (current === 'telegrams' && visible) followBus();
  }

  const off = store.on((ev) => { if (alive && (ev.kind === 'device' ? ev.key === serial : ev.kind === 'load' || ev.kind === 'tunnel' || ev.kind === 'plant')) draw(); });
  draw();
  drawPanes();

  return {
    element,
    tabs: bar,
    tab: () => current,
    select,
    show() { visible = true; if (current === 'telegrams') { followBus(); telegrams?.show(); } if (current === 'params') params.show(); },
    hide() { visible = false; telegrams?.hide(); params.hide(); },
    destroy() {
      alive = false;
      off();
      telegrams?.destroy();
      params.destroy();
      tables.destroy();
      tunnelsTable.destroy();
      bar.destroy();
      element.remove();
    },
  };
}

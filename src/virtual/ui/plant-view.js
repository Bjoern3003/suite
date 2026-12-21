import { guardDropTargets } from './move-dialog.js';
import { createCrumbPath, el, t, ask, createStatusNotify, DEVICE_ICON, onDoubleClick, createTopologyTree, createColumnTable, wireTableKeys, createContextMenu, createSplitter, createToolbarFit, DEVICE_DRAG_TYPE, isDeviceDrag, deviceDragIds } from './bridge/editor-ui.mjs';
import { buildTree, scopeEntries, entryIcon, entryWarnings } from './plant-model.js';
import { busShort, iaCellWarn, serialCell, productText, productCell, applicationInfo, deviceState, deviceStateRank, couplerKindText } from './labels.js';
import { askAddDevice } from './add-device-dialog.js';
import { askAddCoupler, couplerHint } from './add-coupler-dialog.js';
import { askRemoveLine } from './line-actions.js';
import { createDeviceActions, downloadAllKnxprods } from './device-actions.js';
import { createDevicePane, DEVICE_TABS } from './device-pane.js';
import { createDeviceProps } from './device-props.js';
import { createPowerSwitch } from './power-switch.js';
import { createTabBar } from './tab-bar.js';
import { createTunnelsTable } from './tunnels-table.js';
import { createRecoveryDialog } from './recovery-dialog.js';
import { importKnxprodFlow, askRemoveKnxprod } from './own-products.js';

const led = (on, kind, text) => el('span', `virtual-badge${on ? ` is-on is-${kind}` : ''}`, {}, el('span', 'virtual-led'), el('span', '', { text }));

const NODE_TAB_KEY = 'openknx.virtual.nodeTab';
const DEVICE_TAB_KEY = 'openknx.virtual.deviceTab';
const remembered = (key, allowed, fallback) => { try { const v = localStorage.getItem(key); return allowed.includes(v) ? v : fallback; } catch { return fallback; } };
const remember = (key, value) => { try { localStorage.setItem(key, value); } catch { } };

function markMismatches(tree) {
  for (const n of tree.byKey.values()) {
    if (n.kind !== 'entry' || !n.warns?.length) continue;
    n.iconNode = el('span', `topology-icon mdi mdi-${n.icon} ${n.iconCls} has-ia-warn`, { 'data-ia-warning': '' }, el('span', 'mdi mdi-alert virtual-ia-badge', { 'aria-hidden': 'true' }));
  }
  return tree;
}

export function createPlantView({ host, api, store, restore = null, onNav = () => {} }) {
  const ac = new AbortController();
  const menu = createContextMenu();
  const notify = createStatusNotify({ statusEl: null, ask });
  let alive = true;
  const view = {
    key: restore?.key ?? 'plant', serial: restore?.serial ?? null,
    tab: ['devices', 'interfaces'].includes(restore?.tab) ? restore.tab : remembered(NODE_TAB_KEY, ['devices', 'interfaces'], 'devices'),
    dtab: DEVICE_TABS.includes(restore?.dtab) ? restore.dtab : remembered(DEVICE_TAB_KEY, DEVICE_TABS, null),
  };
  const expanded = new Set();
  const seen = new Set();
  let tree = markMismatches(buildTree(store.state));
  if (!tree.byKey.has(view.key)) { view.key = 'plant'; view.serial = null; }
  if (view.key.startsWith('dev:')) view.serial = tree.byKey.get(view.key).serial;
  const actions = createDeviceActions({ api, store, open: (serial) => showDevice(serial) });
  let pane = null;
  let paneSerial = null;
  let visible = true;
  const deviceMode = () => tree.byKey.get(view.key)?.kind === 'entry';

  const treeHost = el('div', 'virtual-tree');
  const treeBar = el('div', 'cat-top virtual-treebar-top', {}, el('div', 'cat-toolbar virtual-treebar', { role: 'toolbar', 'aria-label': t('Anlage') }));
  const nav = el('aside', 'cat-tree-pane virtual-nav', {}, treeBar, treeHost);
  const listHost = el('div', 'virtual-scroll virtual-devices', { 'data-pane': 'devices' });
  const ifaceHost = el('div', 'virtual-scroll virtual-ifaces', { 'data-pane': 'interfaces' });
  const nodeTabs = createTabBar({ label: t('Ansicht'), onSelect: (id) => { view.tab = id; remember(NODE_TAB_KEY, id); drawMain(); onNav(); } });
  const nodeHost = el('div', 'virtual-node', {}, nodeTabs.element, listHost, ifaceHost);
  const deviceHost = el('div', 'virtual-device-host', { hidden: true });
  const empty = el('p', 'empty-hint', { hidden: true, text: t('Die Anlage ist leer: noch keine Geräte, Koppler und Router. Lege zuerst einen IP-Router an („Koppler hinzufügen …“), dann die Geräte („Gerät hinzufügen …“).') });
  const main = el('section', 'cat-main virtual-main', {}, empty, nodeHost, deviceHost);
  const props = createDeviceProps({ store, api, actions });
  const body = el('div', 'cat-body', {}, nav, main, props.element, props.rail);
  const crumbs = el('div', 'project-crumbs', { 'aria-label': t('Pfad') });
  const pathbar = el('nav', 'project-bar virtual-pathbar', { 'aria-label': t('Pfad') }, crumbs);
  const crumbPath = createCrumbPath(crumbs, { alwaysShort: true, onNavigate: (c) => select(c.key) });

  const button = (id, icon, text, title, onClick) => {
    const b = el('button', 'tool-btn', { type: 'button', 'data-action': id, title, 'aria-label': text }, el('span', `mdi mdi-${icon}`, { 'aria-hidden': 'true' }), el('span', 'tool-btn-text', { text }));
    b.addEventListener('click', onClick, { signal: ac.signal });
    return b;
  };
  const buttons = {
    add: button('add', 'plus', t('Gerät hinzufügen'), t('Ein virtuelles Gerät in die Anlage aufnehmen'), () => addDevice(addTarget())),
    addCoupler: button('addCoupler', 'router', t('Koppler hinzufügen'), t('Einen IP-Router oder Koppler in die Anlage aufnehmen (die Wahl der Variante, bei einem Router Core und Tunnelling)'), () => addCoupler(addTarget())),
    prog: button('prog', 'gesture-tap-button', t('Programmiertaste'), t('Programmiermodus des Geräts ein- oder ausschalten (wie die Taste am Gerät)'), () => act('prog')),
    restart: button('restart', 'restart', t('Neustart'), t('Das Gerät neu starten (die programmierten Einstellungen bleiben)'), () => act('restart')),
    power: button('power', 'power-plug-off-outline', t('Spannung aus'), '', () => act('power')),
    factory: button('factory', 'factory', t('Werkszustand'), t('Das Gerät in den Werkszustand zurücksetzen (Adresse und Programmierung gehen verloren)'), () => act('factory')),
    downloadAll: button('downloadAll', 'folder-download-outline', t('Alle knxprods herunterladen'), '', () => downloadAll()),
    importKnxprod: button('importKnxprod', 'file-upload-outline', t('knxprod einlesen …'), '', () => importKnxprod()),
  };
  treeBar.firstElementChild.append(buttons.add, buttons.addCoupler);
  const mainActions = el('div', 'project-actions virtual-head-actions', { role: 'toolbar', 'aria-label': t('Eigene knxprods') }, buttons.importKnxprod, buttons.downloadAll);
  const tools = el('div', 'virtual-tools spacer', {}, buttons.prog, buttons.restart, buttons.power, buttons.factory);
  buttons.prog.dataset.fitPrio = '3';
  buttons.power.dataset.fitPrio = '2';
  buttons.restart.dataset.fitPrio = '1';
  buttons.factory.dataset.fitPrio = '0';
  const toolbar = el('div', 'cat-toolbar view-toolbar virtual-headbar', {}, pathbar);
  const element = el('div', 'view-frame virtual-frame', {}, el('div', 'cat-top', {}, toolbar), body);
  const powerSwitch = createPowerSwitch({ api, store, notify });
  toolbar.append(mainActions, powerSwitch.element);
  host.append(element);

  const navSplitter = createSplitter(nav, { key: 'virtual-nav', edge: 'right', min: 160, max: () => body.clientWidth - 280 });
  const propsSplitter = createSplitter(props.element, { key: 'virtual-props', edge: 'left', min: 200, max: () => body.clientWidth - nav.getBoundingClientRect().width - 280 });
  const pathShort = () => {
    const short = crumbPath.fit();
    const cur = pathbar.querySelector('.is-current > span:not(.project-crumb-icon)');
    return short || !!(cur && cur.scrollWidth > cur.clientWidth);
  };
  const headFit = createToolbarFit(mainActions, { after: pathShort });
  const toolsFit = createToolbarFit(tools, { keepMin: true, room: () => tools.clientWidth, after: () => !!tools.parentElement?.classList.contains('is-icons') });
  const fitHead = () => { if (!headFit.update()) crumbPath.fit(); };
  const topologyAddItems = (n) => {
    const kind = n.kind === 'plant' ? 'backbone' : n.bus?.kind;
    if (kind === 'backbone') return [{ action: 'addArea', icon: 'vector-polyline-plus', label: t('Bereich hinzufügen …') }];
    if (kind === 'main') return [{ action: 'addLine', icon: 'vector-polyline-plus', label: t('Linie hinzufügen …') }];
    if (kind === 'segment' || (kind === 'line' && couplerHint(store.state, n.bus).kind === 'segment')) return [{ action: 'addSegment', icon: 'vector-polyline-plus', label: t('Segment hinzufügen …') }];
    return [];
  };

  const treeBox = createTopologyTree(treeHost, {
    nodes: tree.nodes, selected: view.key, expanded,
    onSelect: (n) => select(n.key),
    onToggle: (n) => { if (expanded.has(n.key)) expanded.delete(n.key); else expanded.add(n.key); drawTree(); },
    onFold: (list) => { for (const n of list) { if (expanded.has(n.key)) expanded.delete(n.key); else expanded.add(n.key); } drawTree(); },
    menu: (n) => (n.kind === 'entry' ? actions.items(store.entry(n.serial)) : n.kind === 'plant' || n.kind === 'bus' ? [
      ...(n.kind === 'plant' ? [] : [
        { action: 'addDevice', icon: 'plus', label: t('Gerät hinzufügen …') },
        { action: 'addCoupler', icon: 'router', label: t('Koppler hinzufügen …') },
      ]),
      ...topologyAddItems(n),
      { separator: true },
      ...(n.kind === 'plant' ? [
        { action: 'downloadAll', icon: 'folder-download-outline', label: t('Alle knxprods herunterladen') },
        { action: 'importKnxprod', icon: 'file-upload-outline', label: t('knxprod einlesen …'), ...importState() },
        { action: 'removeKnxprod', icon: 'file-remove-outline', label: t('Eingelesene knxprods entfernen …'), disabled: !importAvailable() || !(store.state.products?.files ?? []).length },
      ] : []),
      { action: 'unloadAll', icon: 'tray-remove', label: n.kind === 'plant' ? t('Alle Geräte entladen (PA bleibt)') : t('Alle Geräte der Linie entladen (PA bleibt)'), disabled: !n.serials.size },
      ...(n.kind === 'bus' && (n.bus.kind === 'line' || n.bus.kind === 'segment' || n.bus.kind === 'main') ? [{ separator: true }, { action: 'removeLine', icon: 'delete-outline', label: n.bus.kind === 'segment' ? t('Segment löschen') : n.bus.kind === 'main' ? t('Bereich löschen') : t('Linie löschen') }] : [])] : []),
    onMenu: (n, action) => (action === 'downloadAll' ? downloadAll() : action === 'importKnxprod' ? importKnxprod() : action === 'removeKnxprod' ? removeKnxprod() : action === 'unloadAll' ? unloadScope(n) : action === 'addDevice' ? addDevice(n) : action === 'addCoupler' || action === 'addArea' || action === 'addLine' || action === 'addSegment' ? addCoupler(n) : action === 'removeLine' ? removeLine(n) : act(action, n.serial)),
    onDrop: (n, dt) => { const [serial] = isDeviceDrag(dt) ? deviceDragIds(dt) : []; if (serial && n.kind === 'bus') act('moveTo', serial, { bus: n.bus.id }); },
  });
  let releaseDrop = null;
  const endDrag = () => { releaseDrop?.(); releaseDrop = null; };
  element.addEventListener('dragstart', (ev) => {
    endDrag();
    const [serial] = ev.dataTransfer && isDeviceDrag(ev.dataTransfer) ? deviceDragIds(ev.dataTransfer) : [];
    const e = serial ? store.entry(serial) : null;
    if (e) releaseDrop = guardDropTargets({ api, store, tree, entry: e });
  });
  element.addEventListener('dragend', endDrag);
  element.addEventListener('drop', endDrag);

  function drawTree() {
    for (const k of tree.byKey.keys()) if (!seen.has(k)) { seen.add(k); if (tree.byKey.get(k).kids.length) expanded.add(k); }
    treeBox.update({ nodes: tree.nodes, selected: view.key, expanded });
  }

  const columns = [
    { key: 'ia', title: t('Physikalische Adresse'), sample: '15.15.255 (Werkszustand)' },
    { key: 'serial', title: t('Seriennummer'), sample: '00FA:00120001' },
    { key: 'kind', title: t('Art'), sample: 'Segmentkoppler' },
    { key: 'mask', title: t('Maske'), sample: '0000' },
    { key: 'product', title: t('Produkt'), minWidth: 120, grow: 2 },
    { key: 'appId', title: t('Applikation'), minWidth: 120, grow: 2, hidden: true },
    { key: 'line', title: t('Linie'), sample: '14.1.0' },
    { key: 'load', title: t('Gerätestatus'), sample: 'nicht programmiert' },
    { key: 'prog', title: t('Prog.'), tip: t('Programmiermodus'), sample: 'aus' },
    { key: 'power', title: t('Spannung'), sample: 'aus' },
  ];
  const sortValue = (e, k) => ({ ia: e.ia, serial: e.serialText ?? e.serial ?? '', kind: e.kind === 'coupler' ? couplerKindText(e.couplerKind) : t('Endgerät'), mask: e.mask, product: productText(e, store.state.products),
    appId: applicationInfo(e).text, line: `${e.line}#${e.segment}`, load: deviceStateRank(e), prog: e.progMode ? 1 : 0, power: e.powered ? 1 : 0 })[k];

  const rowOf = (e) => {
    const load = deviceState(e);
    const tr = el('tr', `${e.key === view.serial ? 'selected' : ''}${e.powered ? '' : ' is-off'}`.trim(), { 'data-serial': e.key, tabindex: '-1' });
    tr.draggable = e.kind !== 'coupler';
    if (e.kind !== 'coupler') tr.addEventListener('dragstart', (ev) => { ev.dataTransfer?.setData(DEVICE_DRAG_TYPE, e.key); if (ev.dataTransfer) ev.dataTransfer.effectAllowed = 'move'; });
    tr.addEventListener('click', () => pick(e.key));
    tr.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') { ev.preventDefault(); showDevice(e.key); } });
    onDoubleClick(tr, () => showDevice(e.key));
    tr.addEventListener('contextmenu', (ev) => {
      ev.preventDefault();
      pick(e.key);
      menu.open(actions.items(store.entry(e.key)), ev.clientX, ev.clientY, (action) => act(action, e.key), { target: ev.target });
    });
    const { icon, iconCls } = entryIcon(e, store.state);
    return {
      tr, lead: el('span', `mdi mdi-${icon} ${iconCls}`, { 'aria-hidden': 'true' }),
      cells: {
        ia: iaCellWarn(e, entryWarnings(store.state, e)), serial: serialCell(e), kind: e.kind === 'coupler' ? couplerKindText(e.couplerKind) : t('Endgerät'), mask: e.mask, product: productCell(e, store.state.products), appId: applicationInfo(e).text,
        line: e.segment ? `${e.line} #${e.segment}` : e.line,
        load: load.title ? el('span', '', { text: load.text, title: load.title }) : load.text,
        prog: led(e.progMode, 'prog', e.progMode ? t('an') : t('aus')), power: led(e.powered, 'power', e.powered ? t('an') : t('aus')),
      },
    };
  };
  const table = createColumnTable(listHost, {
    storeKey: 'openknx.cols.virtual.devices', cls: 'data-table project-devices-table diag-table', columns, items: [], lead: true, fitCells: true, value: sortValue,
    defaultSort: { key: 'ia', dir: 1 }, onChange: () => table.update({ items: scopeEntries(store.state, tree, view.key).list }), row: rowOf,
  });
  listHost.addEventListener('keydown', (ev) => { if (ev.key === 'Enter' && view.serial && !ev.defaultPrevented) showDevice(view.serial); }, { signal: ac.signal });
  const keys = wireTableKeys(listHost, { rowSel: 'tbody tr[data-serial]', readonly: true });

  const ifaceTable = createTunnelsTable({ host: ifaceHost, store });

  const addTitles = { add: buttons.add.title, addCoupler: buttons.addCoupler.title };
  const addTarget = () => {
    const node = tree.byKey.get(view.key);
    if (node?.kind === 'bus') return node;
    const id = node?.kind === 'entry' ? store.entry(node.serial)?.bus : null;
    if (id == null) return null;
    for (const n of tree.byKey.values()) if (n.kind === 'bus' && n.bus.id === id) return n;
    return null;
  };
  const current = () => (view.serial ? store.entry(view.serial) : null);

  function draw() {
    const { list, node } = scopeEntries(store.state, tree, view.key);
    table.setItems(list);
    ifaceTable.setItems();
    drawMain(list.length);
    drawPath();
    props.update({ entry: current(), node: deviceMode() ? null : node, count: list.length });
    drawButtons();
  }

  function mountTools() {
    const target = deviceMode() ? pane?.tabs : current() && view.tab === 'devices' ? nodeTabs : null;
    for (const bar of [nodeTabs, pane?.tabs]) if (bar && bar !== target) bar.setTools(null);
    target?.setTools(tools);
  }

  function drawMain(count = scopeEntries(store.state, tree, view.key).list.length) {
    const hasAny = store.state.entries.size > 0;
    empty.hidden = hasAny || !store.state.loaded || deviceMode();
    if (deviceMode()) {
      nodeHost.hidden = true;
      deviceHost.hidden = false;
      if (paneSerial !== view.serial) {
        pane?.destroy();
        pane = createDevicePane({ host: deviceHost, api, store, serial: view.serial, tab: view.dtab, notify, onTab: (id) => { view.dtab = id; remember(DEVICE_TAB_KEY, id); onNav(); } });
        paneSerial = view.serial;
        if (!visible) pane.hide();
      }
      mountTools();
      return;
    }
    pane?.destroy();
    pane = null;
    paneSerial = null;
    deviceHost.hidden = true;
    const interfaces = store.state.interfaces.length;
    if (view.tab === 'interfaces' && !interfaces) view.tab = 'devices';
    nodeHost.hidden = !hasAny && !interfaces;
    listHost.hidden = view.tab !== 'devices';
    ifaceHost.hidden = view.tab !== 'interfaces';
    nodeTabs.update([
      { id: 'devices', icon: DEVICE_ICON, label: t('Geräte'), count },
      { id: 'interfaces', icon: 'ethernet-cable', label: t('Schnittstellen'), count: interfaces, hidden: !interfaces },
    ], view.tab);
    mountTools();
  }

  function drawPath() {
    const chain = [];
    for (let k = view.key; k; k = tree.parent.get(k)) chain.unshift(tree.byKey.get(k));
    pathbar.title = chain.map((n) => n.label).join(' / ');
    crumbPath.update(chain.map((n) => (n.kind === 'plant'
      ? { key: n.key, label: n.label, short: '', icon: n.icon, iconCls: n.iconCls }
      : { key: n.key, label: n.label, short: n.kind === 'bus' ? busShort(n.bus) : undefined, icon: n.icon, iconCls: n.iconCls })));
    fitHead();
  }

  function drawButtons() {
    const e = current();
    const off = !e;
    for (const k of ['prog', 'restart', 'power', 'factory']) buttons[k].disabled = off;
    const target = addTarget();
    for (const k of ['add', 'addCoupler']) {
      buttons[k].disabled = !target;
      buttons[k].title = target ? addTitles[k] : t('Zuerst eine Linie wählen');
    }
    const imp = importState();
    buttons.importKnxprod.disabled = !!imp.disabled;
    const nameTip = (b) => (b.getAttribute('aria-label') ?? '');
    buttons.importKnxprod.title = imp.title ?? nameTip(buttons.importKnxprod);
    buttons.downloadAll.title = nameTip(buttons.downloadAll);
    const on = e?.powered !== false;
    buttons.power.querySelector('.mdi').className = `mdi mdi-${on ? 'power-plug-off-outline' : 'power-plug-outline'}`;
    buttons.power.querySelector('.tool-btn-text').textContent = on ? t('Spannung aus') : t('Spannung ein');
    buttons.power.setAttribute('aria-label', on ? t('Spannung aus') : t('Spannung ein'));
    buttons.power.title = on ? t('Die Spannung des Geräts abschalten (es sendet und antwortet nicht mehr)') : t('Die Spannung des Geräts wieder einschalten (das Gerät startet)');
  }

  function select(key) {
    const node = tree.byKey.get(key) ?? tree.byKey.get('plant');
    view.key = node.key;
    view.serial = node.kind === 'entry' ? node.serial : null;
    drawTree();
    draw();
    onNav();
  }

  function navApply(st) {
    const node = tree.byKey.get(st?.key);
    if (!node || (node.kind === 'entry' && !store.entry(node.serial))) return false;
    if (st.tab === 'devices' || st.tab === 'interfaces') view.tab = st.tab;
    if (DEVICE_TABS.includes(st.dtab)) view.dtab = st.dtab;
    if (view.key === st.key) draw(); else select(st.key);
    if (pane && DEVICE_TABS.includes(st.dtab) && pane.tab() !== st.dtab) pane.select(st.dtab);
    return true;
  }

  function pick(serial) {
    view.serial = serial;
    draw();
  }

  function showDevice(serial) {
    if (!store.entry(serial) || !alive) return;
    select(`dev:${serial}`);
  }

  const selectSerial = (serial) => {
    if (!store.entry(serial)) return;
    if (!deviceMode() && scopeEntries(store.state, tree, view.key).list.some((e) => e.key === serial)) pick(serial); else select(`dev:${serial}`);
  };

  async function act(action, serial = view.serial, options = {}) {
    if (!serial || !alive) return;
    const bus = tree.parent.get(`dev:${serial}`);
    const inTree = view.key === `dev:${serial}`;
    const result = await actions.run(action, serial, options);
    if (result === 'removed' && alive && inTree && !store.entry(serial) && (view.serial === serial || view.serial === null)) select(bus && tree.byKey.has(bus) ? bus : 'plant');
  }

  async function downloadAll() {
    if (alive) await downloadAllKnxprods({ api });
  }

  const importAvailable = () => store.state.products?.imported?.available !== false;
  const importState = () => (importAvailable() ? {} : { disabled: true, title: t('Die Anlage hat keine Datei: eingelesene Produkte brauchen den Ordner neben der Anlagendatei') });
  async function importKnxprod() {
    if (!alive || !importAvailable()) return;
    await importKnxprodFlow({ api, store, notify });
  }
  async function removeKnxprod() {
    if (!alive || !importAvailable()) return;
    await askRemoveKnxprod({ api, store, notify });
  }

  async function unloadScope(node) {
    if (!alive) return;
    await actions.unloadAll([...node.serials], node.kind === 'plant' ? null : node.label);
  }

  async function addDevice(from = null) {
    const node = from ?? tree.byKey.get(view.key);
    const line = from ? (from.kind === 'bus' ? from.bus.id : null) : current()?.bus ?? (node?.kind === 'bus' ? node.bus.id : node?.kind === 'entry' ? store.entry(node.serial)?.bus ?? null : null);
    const device = await askAddDevice({ api, store, line });
    if (device && alive) { store.apply(device); selectSerial(device.key); store.reload(); }
  }

  async function removeLine(node) {
    if (!alive || node?.kind !== 'bus') return;
    await askRemoveLine({ api, store, bus: node.bus });
  }

  async function addCoupler(from = null) {
    const coupler = await askAddCoupler({ api, store, bus: from?.kind === 'bus' ? from.bus : null });
    if (coupler && alive) { await store.reload(); selectSerial(coupler.key); }
  }

  const recovery = createRecoveryDialog({ store });
  const off = store.on((ev) => {
    if (!alive) return;
    if (ev.kind === 'connection') return;
    if (ev.kind === 'products') {
      drawButtons();
      if (![...store.state.entries.values()].some((e) => e.reconstructWarning)) return;
      tree = markMismatches(buildTree(store.state));
      drawTree();
      draw();
      return;
    }
    if (ev.kind === 'tunnel') { ifaceTable.setItems(); drawMain(); return; }
    if (ev.kind === 'rekeyed') {
      if (view.key === `dev:${ev.from}`) view.key = `dev:${ev.key}`;
      if (view.serial === ev.from) view.serial = ev.key;
    }
    const before = tree;
    tree = markMismatches(buildTree(store.state));
    if (view.key.startsWith('dev:') && !tree.byKey.has(view.key)) {
      const up = before.parent.get(view.key);
      view.key = up && tree.byKey.has(up) ? up : 'plant';
      view.serial = null;
    } else if (view.serial && !store.entry(view.serial)) view.serial = null;
    if (!tree.byKey.has(view.key)) view.key = 'plant';
    drawTree();
    draw();
  });
  drawTree();
  draw();

  return {
    element,
    select: selectSerial,
    navState: () => (deviceMode() ? { key: view.key, dtab: pane?.tab() ?? view.dtab } : { key: view.key, tab: view.tab }),
    navApply,
    state: () => ({ key: view.key, serial: view.serial, tab: view.tab, dtab: pane?.tab() ?? view.dtab }),
    show() { visible = true; mainActions.hidden = false; powerSwitch.element.hidden = false; pane?.show(); },
    hide() { visible = false; mainActions.hidden = true; powerSwitch.element.hidden = true; pane?.hide(); },
    destroy() {
      alive = false;
      notify.destroy();
      recovery.destroy();
      off();
      ac.abort();
      menu.destroy();
      keys.destroy();
      mainActions.remove();
      powerSwitch.destroy();
      headFit.destroy();
      toolsFit.destroy();
      crumbPath.destroy();
      navSplitter.destroy();
      pane?.destroy();
      nodeTabs.destroy();
      propsSplitter.destroy();
      props.destroy();
      table.destroy();
      ifaceTable.destroy();
      treeBox.destroy();
      element.remove();
    },
  };
}

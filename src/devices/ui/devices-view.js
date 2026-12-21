import { el } from '../../shared/ui/dom.js';
import { t } from '../../shared/ui/i18n.js';
import { messageBox } from '../../shared/ui/dialog.js';
import { setTip } from '../../shared/ui/tooltip.js';
import { wireTile } from '../../shared/ui/tile-kit.js';
import { createContextMenu } from '../../shared/ui/context-menu.js';
import { MANUAL_ICON, MANUAL_ADD_ICON } from './devices-found.js';
import { createSplitter } from '../../shared/ui/splitter.js';
import { createDeviceProps } from './device/device-props.js';
import { buildTree, searchValues, menuFor, searchInfo, tileInfo, nodeForTab, canAsk, managedKey } from './devices-model.js';
import { createDevicesReiter, FOUND, MANUAL } from './devices-reiter.js';
import { createDevicesFilter } from './devices-filter.js';
import { descriptionMode } from './description-mode.js';
import { arrange, filterNodes, choices, factsOf } from './devices-arrange.js';
import { createDevicesTable, tableSort } from './devices-table.js';
import { errorText } from './labels.js';
import { chipReadChoice } from './chip-info-model.js';
import { consoleChoice, consoleBusy } from './console/console-model.js';
import { filesChoice } from './files/files-model.js';
import { createDeviceActions, createBusyKeys } from './device-actions.js';
import { UPDATE_ICON, updateTitle, nodeTitle } from './devices-found.js';
import { askChoice, notify } from './dialog-kit.js';
import { createStorageNotice } from './storage-notice.js';
import { wayStates, pingChoice, pingTargets, pingKeys } from './reachability.js';
import { flashJobFor } from './flash/flash-model.js';

const UPDATE_ICON_FILLED = UPDATE_ICON.replace(/-outline$/, '');

const REACH_DOT = { reachable: ['is-ok', 'circle'], unknown: ['is-unknown', 'circle-outline'], unreachable: ['is-down', 'circle'] };
const NO_STATE = { open: false, console: false, files: false };
let localNetworkShown = false;
export const resetLocalNetworkAlert = () => { localNetworkShown = false; };

export function createDevicesView({ host, store, contextHost = null, contextSep = null, toolsHost = null, onError = (e) => messageBox(errorText(e), { kind: 'error' }), onOpenConsole = () => null, onOpenFiles = () => null, onOpenCatalog = null, onNote = () => {}, onBeforeFlash = async () => {}, editor = null, onSelect = () => {}, onList = () => {}, askPassword, deviceState = () => NO_STATE, descMode = descriptionMode }) {
  let alive = true;
  let localNetworkTimer = null;
  let selected = null;
  let tree = null;
  const reiter = createDevicesReiter({ store, showNote: onNote, onChange: (key) => { filter.setMode(reiter.mode()); redraw(); onList(key); }, ...(askPassword ? { askPassword } : {}) });
  const filter = createDevicesFilter({ onChange: () => { if (alive) redraw(); } });
  const ac = new AbortController();
  let menuNow = null;
  const build = (mode) => {
    const full = buildTree(store.state, mode, { descriptionInName: descMode.on() });
    const q = filter.query();
    const [group] = full.nodes;
    const searched = q.empty ? group.kids : group.kids.filter((n) => q.match((k) => searchValues(n, store.state)[k]));
    const kids = filterNodes(searched, store.state, filter.filters());
    const groups = arrange(kids, store.state, filter.group(), tableSort(), { byTitle: descMode.on() && filter.view() !== 'table' });
    const ordered = [...new Map(groups.flatMap((g) => g.nodes).map((n) => [n.key, n])).values()];
    return { ...full, total: group.kids.length, all: group.kids, searched, groups, filtered: kids.length !== group.kids.length || !q.empty, nodes: [{ ...group, kids: ordered }] };
  };

  const busy = createBusyKeys();
  const actions = createDeviceActions({ store, onError, onNote, onBeforeFlash, editor, alive: () => alive, onOpenFiles: (node) => { onOpenFiles(node); }, hooks: { busy, redraw: () => { if (alive) drawTiles(); } } });

  const storageNotice = createStorageNotice({ store, onError });
  const hints = el('div', 'devices-hints');
  const tiles = el('div', 'devices-groups');
  const emptyHint = el('p', 'empty-hint devices-empty');
  const section = el('section', 'devices-section', {}, hints, tiles, emptyHint);
  const body = el('div', 'home-body devices-body', {}, section);
  const tableHost = el('div', 'devices-table-host', { hidden: '' });
  const main = el('div', 'project-home devices-main', {}, reiter.element, filter.element, body, tableHost);
  const props = createDeviceProps({
    store,
    onAction: (action, node) => run(action, node),
    toolState: () => toolState(),
    onOpenCatalog,
  });
  const element = el('div', 'devices-frame', {}, main, props.element, props.rail);
  host.append(element);
  const splitter = createSplitter(props.element, { key: 'devices-props', edge: 'left', min: 220, max: () => Math.max(220, element.clientWidth - 300), standard: () => 320 });

  const button = (action, icon, text, title) => {
    const b = el('button', 'tool-btn', { type: 'button', 'data-action': action, title }, el('span', `mdi mdi-${icon}`, { 'aria-hidden': 'true' }), el('span', 'tool-btn-text', { text }));
    b.addEventListener('click', () => run(action, nodeNow()), { signal: ac.signal });
    return b;
  };
  const buttons = {
    create: button('create', MANUAL_ADD_ICON, t('Manuelles Gerät anlegen'), t('Ein Gerät von Hand anlegen; es steht danach in der manuellen Liste')),
    pingKnx: button('pingKnx', 'access-point-network', t('Alle PAs pingen'), t('Alle Geräte des Reiters über ihre Physikalische Adresse (KNX) anpingen')),
    pingIp: button('pingIp', 'ip-network-outline', t('Alle IPs pingen'), t('Alle Geräte des Reiters über ihre IP-Adresse anpingen')),
    usb: button('usb', 'usb-port', t('Remote-USB verbinden'), t('Im Browser eine lokale USB-Schnittstelle über Web Serial freigeben')),
  };
  const usbSep = el('span', 'tool-sep');
  const nodeNow = () => (selected ? tree.byKey.get(selected) ?? null : null);
  buttons.create.dataset.fitPrio = '2';
  filter.setLead([buttons.usb, buttons.create, usbSep, buttons.pingKnx, buttons.pingIp]);
  toolsHost?.replaceChildren(filter.viewButton);

  function openConsole(node) {
    if (!alive) return;
    const c = consoleChoice(node, store.state, { portOfUsb: (id) => store.portOfUsb(id) });
    if (!c.usb.enabled) { onNote(c.usb.hint ?? t('Das Gerät hat keinen USB-Anschluss, den Devices öffnen kann')); return; }
    onOpenConsole(node);
  }

  async function run(action, node) {
    if (!alive) return;
    if (action === 'console') { if (node) openConsole(node); return; }
    if (action === 'pingKnx') { await pingAll('knx'); return; }
    if (action === 'pingIp') { await pingAll('ip'); return; }
    if (action === 'ping-knx' || action === 'ping-ip') { if (node) await pingWay(node, action === 'ping-knx' ? 'knx' : 'ip'); return; }
    const r = await actions.run(action, node);
    if (!alive) return;
    if (action === 'create' && r) { await reiter.setActive('manual'); if (alive) select(managedKey(r.id)); }
    else if (action === 'adopt' && r) select(managedKey(r.id));
    else if (action === 'remove' && r) select(null);
  }

  const runOf = (way) => store.state.pingRuns.get(way)?.running ? store.state.pingRuns.get(way) : null;
  const runKeys = () => { const keys = new Set(); for (const way of ['knx', 'ip']) for (const r of runOf(way)?.active ?? []) for (const k of pingKeys(r)) keys.add(k); return keys; };
  const isBusy = (k) => busy.has(k) || runKeys().has(k);
  const pageNodes = () => tree.all;
  async function pingAll(way) {
    const nodes = pageNodes();
    if (runOf(way) || !alive || !pingTargets(nodes, store.state, way).requests.length) return;
    const wayKey = (r) => pingKeys(r).find((k) => k.startsWith(`${way}:`));
    await actions.pingAll(nodes, way, { skip: (r) => busy.has(wayKey(r)) });
  }

  async function pingWay(node, way) {
    if (!alive || pingKeys(pingChoice(node, store.state, way)).some(isBusy)) return;
    await actions.run('ping', node, way);
  }

  function menuEntries(node) {
    const env = { ...actions.flashEnv(), consoleOpen: consoleBusy(node, store) };
    const base = menuFor(node, store.state, env).filter((x) => !x.separator);
    const byAction = new Map(base.map((x) => [x.action, x]));
    const c = consoleChoice(node, store.state, { portOfUsb: (id) => store.portOfUsb(id) });
    const files = filesChoice(node, store.state);
    const pk = pingChoice(node, store.state, 'knx');
    const pi = pingChoice(node, store.state, 'ip');
    const pick = (a) => byAction.get(a);
    const ask = pick('ask') && { ...pick('ask'), disabled: pick('ask').disabled || env.consoleOpen };
    const manual = (pick('adopt') || pick('edit')) ? [
      pick('remove') ?? pick('adopt'),
      pick('edit') ?? { action: 'edit', icon: 'pencil-outline', label: t('Bearbeiten …'), disabled: true, title: t('Erst übernehmen, dann bearbeiten') },
    ].filter(Boolean) : [];
    return [
      manual.length ? { icon: MANUAL_ICON, label: t('Manuelle Liste'), items: manual } : null,
      { icon: 'access-point-network', label: t('Anpingen'), items: [
        { action: 'ping', icon: 'radar', label: t('Beide anpingen'), disabled: !(pk.enabled && pi.enabled), title: pk.hint ?? pi.hint ?? undefined },
        { action: 'ping-knx', icon: 'access-point-network', label: t('PA anpingen'), disabled: !pk.enabled, title: pk.hint ?? undefined },
        { action: 'ping-ip', icon: 'ip-network-outline', label: t('IP anpingen'), disabled: !pi.enabled, title: pi.hint ?? undefined },
      ] },
      { icon: 'console', label: t('Konsole'), items: [
        { action: 'console', icon: 'usb-port', label: t('USB'), shortcut: 'open', disabled: !c.usb.enabled, title: c.usb.hint ?? undefined },
        { action: 'console-knx', icon: 'access-point-network', label: t('KNX'), disabled: true, title: t('Diese Funktion ist noch nicht fertig') },
        { action: 'console-net', icon: 'lan-connect', label: t('Netzwerk'), disabled: true, title: t('Diese Funktion ist noch nicht fertig') },
      ] },
      ask, pick('chipinfo'), pick('flash'),
      { action: 'files', icon: 'file-tree-outline', label: t('Dateien (KNX)'), disabled: !files.enabled, title: files.hint ?? undefined },
    ].filter(Boolean);
  }

  const ctxMenu = createContextMenu();
  function openMenu(x, y, node, target = undefined) {
    menuNow?.close();
    const mark = (e) => (e.items ? { ...e, items: e.items.map(mark) } : e.action === 'remove' ? { ...e, iconCls: 'is-danger' } : e);
    ctxMenu.open(menuEntries(node).map(mark), x, y, (action) => run(action, node), { target: target ?? [...section.querySelectorAll('.project-tile')].find((n) => n.dataset.key === node.key)?.querySelector('.tile-name') ?? null });
    menuNow = ctxMenu;
  }

  const freeMenu = (e) => {
    if (e.target.closest('.project-tile, tr.devices-row, thead')) return;
    if (reiter.mode() !== MANUAL) return;
    e.preventDefault();
    menuNow?.close();
    ctxMenu.open([{ action: 'create', icon: MANUAL_ADD_ICON, label: t('Manuelles Gerät anlegen') }], e.clientX, e.clientY, (action) => run(action, null));
    menuNow = ctxMenu;
  };
  section.addEventListener('contextmenu', freeMenu, { signal: ac.signal });
  tableHost.addEventListener('contextmenu', freeMenu, { signal: ac.signal });

  const table = createDevicesTable(tableHost, {
    onSelect: (key) => select(key),
    onOpen: (key) => { const n = tree.byKey.get(key); if (n) openConsole(n); },
    onMenu: (x, y, key, target) => { const n = tree.byKey.get(key); if (n) openMenu(x, y, n, target); },
    onRemove: (key) => { const n = tree.byKey.get(key); if (n?.managed) run('remove', n); },
    onSort: () => { if (alive) redraw(); },
    menuItems: () => filter.groupItems(),
  });

  const icon = (name, cls = '', extra = {}) => el('span', `mdi mdi-${name}${cls ? ` ${cls}` : ''}`, { 'aria-hidden': 'true', ...extra });

  const fwEvent = (address) => {
    const ev = address ? store.state.files.get(address) : null;
    return ev && ev.op === 'fwupdate' && store.jobVisible(ev) ? ev : null;
  };
  const fwState = (ev) => (!ev ? 'none' : ev.running === true ? 'run' : ev.ok === true ? (['other', 'timeout'].includes(ev.verify?.state) || ev.verify?.defaultIa === true || ev.needsRestart === true ? 'warn' : 'ok') : 'fail');
  const fwPercent = (ev) => (ev?.total > 0 && Number.isFinite(ev.done) && ev.phase !== 'restart-wait' ? `${Math.round(Math.min(1, ev.done / ev.total) * 100)} %` : '');
  const fwTitle = (ev) => (ev.running === true ? (ev.phase === 'restart-wait' ? t('Warten auf Neustart – klicken, um den Dialog zu öffnen') : t('Firmware wird aufgespielt – klicken, um den Dialog zu öffnen')) : fwState(ev) === 'warn' ? (ev.verify?.defaultIa === true ? t('Firmware aufgespielt, das Gerät läuft unter 15.15.255 – klicken, um das Ergebnis zu zeigen') : ev.needsRestart === true ? t('Firmware aufgespielt, das Gerät bitte neu starten – klicken, um das Ergebnis zu zeigen') : t('Firmware aufgespielt, aber nicht wie erwartet gemeldet – klicken, um das Ergebnis zu zeigen')) : ev.ok === true ? t('Firmware übertragen – klicken, um das Ergebnis zu zeigen') : t('Firmware-Update fehlgeschlagen – klicken, um das Ergebnis zu zeigen'));
  function fwMark(node, address) {
    const job = flashJobFor(node, store.state, store.jobVisible);
    const ev = job ?? fwEvent(address);
    if (!ev) return null;
    const st = fwState(ev);
    if (job) fwSeen.set(`job:${job.id}`, st);
    const b = el('button', `devices-mark is-fw is-${st}`, { type: 'button', tabindex: '-1', title: fwTitle(ev), 'aria-label': fwTitle(ev), ...(job ? { 'data-fw-job': job.id } : { 'data-fw-address': address }) },
      icon(st === 'run' ? 'loading' : st === 'ok' ? 'check-circle-outline' : st === 'warn' ? 'alert-outline' : 'alert-circle-outline', st === 'run' ? 'mdi-spin' : ''),
      ...(st === 'run' ? [el('span', 'devices-fw-percent', { text: fwPercent(ev) })] : []));
    for (const type of ['click', 'dblclick', 'mousedown']) b.addEventListener(type, (e) => e.stopPropagation());
    b.addEventListener('click', () => run('flash', node));
    b.addEventListener('keydown', (e) => e.stopPropagation());
    b.addEventListener('contextmenu', (e) => e.stopPropagation());
    return b;
  }

  const wayDot = (node, w, way, what) => {
    if (!w) return null;
    const c = pingChoice(node, store.state, way);
    const running = pingKeys(c).some(isBusy);
    const tip = `${w.text} – ${c.enabled ? t('Klicken zum Anpingen') : c.hint} (${what})`;
    const b = el('button', `devices-state ${REACH_DOT[w.id][0]}${running ? ' is-running' : ''}`, { type: 'button', tabindex: '-1', title: tip, 'aria-label': tip, 'data-way': way, ...(c.enabled && !running ? {} : { disabled: '' }) }, icon(running ? 'loading' : REACH_DOT[w.id][1], running ? 'mdi-spin' : ''));
    for (const type of ['click', 'dblclick', 'mousedown']) b.addEventListener(type, (e) => e.stopPropagation());
    b.addEventListener('click', () => pingWay(node, way));
    b.addEventListener('keydown', (e) => e.stopPropagation());
    b.addEventListener('contextmenu', (e) => e.stopPropagation());
    return b;
  };

  function cellsOf(node) {
    const info = tileInfo(node, store.state);
    const f = factsOf(node, store.state);
    const ways = wayStates(node, store.state);
    const withDot = (dot, text) => el('span', 'devices-cell-way', {}, ...(dot ? [dot, document.createTextNode(' ')] : []), document.createTextNode(text));
    return {
        name: info.ownName, desc: f.desc,
        pa: f.pa ? withDot(wayDot(node, ways.knx, 'knx', t('PA {address}', { address: f.pa })), f.pa) : '',
        ip: ways.ipTarget ? withDot(wayDot(node, ways.ip, 'ip', `IP ${ways.ipTarget}`), ways.ipTarget) : '',
        app: f.type ?? '',
        version: info.version ? el('span', 'devices-version-cell', {}, document.createTextNode(info.version), ...(info.update ? [el('span', 'devices-mark is-update', { title: updateTitle(info.update) }, icon(UPDATE_ICON_FILLED))] : [])) : '',
        room: f.rooms.join(', '),
        usb: f.usbPort ?? '',
    };
  }

  function tile(node) {
    const info = tileInfo(node, store.state);
    const st = deviceState(node) ?? NO_STATE;
    const ways = wayStates(node, store.state);
    const marks = [
      ...(info.update ? [el('span', 'devices-mark is-update', { title: updateTitle(info.update) }, icon(UPDATE_ICON))] : []),
      ...(st.console ? [el('span', 'devices-mark', { title: t('Konsole offen') }, icon('console'))] : []),
      ...(st.files ? [el('span', 'devices-mark', { title: t('Dateien offen') }, icon('file-tree-outline'))] : []),
      ...[fwMark(node, info.address)].filter(Boolean),
    ];
    const parts = [
      info.address ? [wayDot(node, ways.knx, 'knx', t('PA {address}', { address: info.address })), t('PA {address}', { address: info.address })] : null,
      info.where ? [info.where === ways.ipTarget ? wayDot(node, ways.ip, 'ip', `IP ${info.where}`) : null, info.where] : null,
    ].filter(Boolean);
    const whereNodes = parts.flatMap(([dot, text], i) => [...(i ? [document.createTextNode(' · ')] : []), ...(dot ? [dot, document.createTextNode(' ')] : []), document.createTextNode(text)]);
    const origins = (reiter.mode() === MANUAL || (reiter.mode() === FOUND && info.origins.includes('man'))) ? ['man'] : [];
    const image = el('div', 'tile-image is-placeholder', {},
      el('span', 'devices-glyph', {}, icon(info.icon, 'tile-placeholder')),
      ...(origins.length ? [el('span', 'devices-ribbon', { title: t('Gemerkt (von Hand angelegt oder übernommen)'), 'aria-label': t('Gemerkt (von Hand angelegt oder übernommen)'), role: 'img' }, icon('check'))] : []),
      ...(info.ways.length ? [el('span', 'devices-ways', {}, ...info.ways.map((w) => el('span', `devices-way is-${w.id}`, { title: w.title, text: w.label })))] : []),
      ...(marks.length ? [el('span', 'devices-marks', {}, ...marks)] : []));
    const version = info.version ? t('Version {v}', { v: info.version }) : null;
    const cls = ['project-tile', 'device-tile', node.key === selected && 'is-selected', st.open && 'is-open'].filter(Boolean).join(' ');
    const n = el('div', cls, { role: 'listitem', tabindex: '0', 'data-key': node.key, 'aria-current': String(node.key === selected), ...(node.tip ? {} : { title: node.title ?? nodeTitle(node) }) },
      image,
      el('div', 'tile-info', {},
        el('div', 'tile-line', {}, el('span', 'tile-name', { text: info.name })),
        el('div', 'devices-sub', { text: [info.art, version].filter(Boolean).join(' · ') }),
        el('div', 'tile-dates devices-where', {}, ...whereNodes)));
    if (node.tip) setTip(n, () => node.tip, { label: (node.title ?? nodeTitle(node)).replace(/\n+/g, ', ') });
    wireTile(n, {
      select: () => select(node.key), open: () => openConsole(node), menu: (x, y) => openMenu(x, y, node),
      remove: () => { if (node.managed) run('remove', node); },
    });
    return n;
  }

  const systemBridge = () => (typeof globalThis.window?.openknxSystem?.openLocalNetworkSettings === 'function' ? globalThis.window.openknxSystem : null);

  function alertLocalNetwork(info) {
    if (localNetworkShown || !alive) return;
    if (document.querySelector('dialog[open]')) {
      if (!localNetworkTimer) localNetworkTimer = setTimeout(() => { localNetworkTimer = null; if (alive) drawTiles(); }, 1500);
      return;
    }
    localNetworkShown = true;
    const text = `${info.text} ${info.steps.join(' › ')}`;
    const bridge = systemBridge();
    if (info.canOpenSettings && bridge) {
      askChoice(text, { title: info.title, buttons: [{ label: t('Systemeinstellungen öffnen'), value: 'open', primary: true }, { label: t('OK'), value: false }] })
        .then((v) => (v === 'open' ? bridge.openLocalNetworkSettings() : null)).catch((e) => onError(e));
    } else notify(text, { title: info.title }).catch((e) => onError(e));
  }

  function drawTiles() {
    const [group] = tree.nodes;
    const mode = group.mode;
    const grid = (nodes, label) => el('div', 'home-tiles', { role: 'list', 'aria-label': label }, ...nodes.map(tile));
    const asTable = filter.view() === 'table' && group.kids.length > 0;
    body.hidden = asTable;
    tableHost.hidden = !asTable;
    if (asTable) table.draw({ mode, groups: tree.groups, selected, cellsOf });
    tiles.replaceChildren(...(asTable ? [] : tree.groups.map((g) => (g.title === null ? grid(g.nodes, group.label)
      : el('section', 'devices-group', { 'data-group-key': g.key }, el('h3', 'home-archive-title devices-group-title', { text: g.title }), grid(g.nodes, g.title))))));
    tiles.hidden = !group.kids.length;
    section.dataset.group = mode;
    filter.setChoices(choices(tree.all, store.state));
    const info = searchInfo(store.state, { desktop: Boolean(systemBridge()) });
    const warnTip = [info.localNetwork ? [info.localNetwork.title, info.localNetwork.text, info.localNetwork.steps.join(' › '), info.localNetwork.detail].filter(Boolean).join('\n') : '', ...info.lines, ...info.errors].filter(Boolean).join('\n');
    reiter.update({ counts: tree.counts, found: { title: [info.search, warnTip].filter(Boolean).join('\n') } });
    hints.replaceChildren();
    if (info.localNetwork) alertLocalNetwork(info.localNetwork);
    emptyHint.hidden = group.kids.length > 0;
    emptyHint.textContent = emptyHint.hidden ? '' : tree.filtered && tree.total > 0 ? t('Keine Treffer.') : mode === 'project' ? t('Das Projekt enthält keine OpenKNX-Geräte.')
      : mode === FOUND ? t('Im Netzwerk und an USB wurde noch kein OpenKNX-Gerät gefunden. Die Suche läuft weiter.')
        : t('Noch keine Geräte. Lege eines mit „Manuelles Gerät anlegen“ an oder übernimm ein gefundenes Gerät über das Kontextmenü.');
  }

  function toolState() {
    const node = nodeNow();
    const inConsole = consoleBusy(node, store);
    const chip = chipReadChoice(node, store.state, { ...actions.flashEnv(), consoleOpen: inConsole });
    return {
      ask: { disabled: !canAsk(node, store.state) || inConsole, title: undefined },
      chipinfo: { disabled: !chip.enabled, title: chip.hint ?? t('Chip, Hardware-Seriennummer, Flash und Sicherheitszustand eines ESP32 aus dem Bootloader lesen (das Gerät startet dabei neu)') },
    };
  }

  function drawTools() {
    const node = nodeNow();
    buttons.usb.hidden = !(store.state.webSerial && store.state.usbAvailable);
    for (const [b, way, text] of [[buttons.pingKnx, 'knx', t('Alle Geräte des Reiters über ihre Physikalische Adresse (KNX) anpingen')], [buttons.pingIp, 'ip', t('Alle Geräte des Reiters über ihre IP-Adresse anpingen')]]) {
      const all = pingTargets(pageNodes(), store.state, way);
      const run = runOf(way);
      const mine = Boolean(run);
      b.disabled = mine || !all.requests.length;
      b.title = mine ? (way === 'knx' ? t('Alle PAs pingen ({done}/{total})', { done: run.done, total: run.total }) : t('Alle IPs pingen ({done}/{total})', { done: run.done, total: run.total })) : all.hint ?? text;
      const icon = b.querySelector('.mdi');
      const cls = `mdi mdi-${mine ? 'loading mdi-spin' : way === 'knx' ? 'access-point-network' : 'ip-network-outline'}`;
      if (icon.className !== cls) icon.className = cls;
      const label = b.querySelector('.tool-btn-text');
      const shown = mine ? b.title : way === 'knx' ? t('Alle PAs pingen') : t('Alle IPs pingen');
      if (label.textContent !== shown) label.textContent = shown;
    }
    const name = node ? nodeTitle(node) : '';
    if (contextHost) contextHost.textContent = name;
    if (contextSep) contextSep.hidden = !name;
    props.syncTools();
  }

  const idsOf = (node) => (node?.found ? node.found.sources.map((s) => node.found[s].id) : []);
  let selectedIds = [];
  const shown = () => tree.nodes[0].kids;
  const inList = (key) => shown().some((n) => n.key === key);
  function followed() {
    const hit = shown().find((n) => n.found && idsOf(n).some((id) => selectedIds.includes(id)));
    return hit?.key ?? null;
  }

  function redraw() {
    filter.setMode(reiter.mode());
    tree = build(reiter.mode());
    for (const k of [...fwSeen.keys()]) if (k.startsWith('job:')) fwSeen.delete(k);
    if (selected && !inList(selected)) selected = followed();
    selectedIds = idsOf(nodeNow());
    drawTiles();
    props.show(nodeNow());
    drawTools();
  }

  function select(key) {
    if (!alive) return;
    if (key && !inList(key)) tree = build(reiter.mode());
    if (key && !inList(key)) return;
    if (key !== selected) { const addr = tileInfo(tree.byKey.get(key) ?? {}, store.state).address; const ev = addr ? store.state.files.get(addr) : null; if (ev?.op === 'fwupdate' && store.resultOpen(ev)) store.ackFlash(ev); }
    selected = key;
    selectedIds = idsOf(nodeNow());
    for (const x of tiles.querySelectorAll('.project-tile')) {
      x.classList.toggle('is-selected', x.dataset.key === key);
      x.setAttribute('aria-current', String(x.dataset.key === key));
    }
    table.select(key);
    props.show(nodeNow());
    drawTools();
    onSelect(key);
  }

  const fwSeen = new Map();
  const off = store.on((ev) => {
    if (!alive) return;
    if (ev.kind === 'files' && ev.event.op === 'fwupdate') {
      const address = ev.event.target;
      const now = fwState(fwEvent(address));
      if (fwSeen.get(address) !== now) { fwSeen.set(address, now); redraw(); return; }
      const markEl = tiles.querySelector(`[data-fw-address="${address}"]`);
      if (markEl) { markEl.title = fwTitle(ev.event); markEl.setAttribute('aria-label', fwTitle(ev.event)); }
      const pct = markEl?.querySelector('.devices-fw-percent');
      if (pct) pct.textContent = fwPercent(ev.event);
      return;
    }
    if (ev.kind === 'flash' && ev.event.mode !== 'esp-info') {
      const job = ev.event;
      const markEl = tiles.querySelector(`[data-fw-job="${CSS.escape(String(job.id))}"]`);
      const mine = [...tree.byKey.values()].some((n) => flashJobFor(n, store.state, store.jobVisible)?.id === job.id);
      const now = mine ? fwState(store.jobVisible(job) ? job : null) : 'none';
      if ((fwSeen.get(`job:${job.id}`) ?? 'none') !== now) { fwSeen.set(`job:${job.id}`, now); redraw(); return; }
      if (markEl) { markEl.title = fwTitle(job); markEl.setAttribute('aria-label', fwTitle(job)); const pct = markEl.querySelector('.devices-fw-percent'); if (pct) pct.textContent = fwPercent(job); }
      return;
    }
    if (ev.kind === 'knx' || ev.kind === 'filesSupport') drawTools();
    else if (ev.kind === 'pingrun') { drawTools(); drawTiles(); }
    else if (ev.kind !== 'connection' && ev.kind !== 'flash' && ev.kind !== 'files' && ev.kind !== 'assetload' && ev.kind !== 'hello' && ev.kind !== 'reload' && !(ev.kind === 'console' && ev.event.type !== 'status')) redraw();
  });
  tree = build(FOUND);
  redraw();
  const offDesc = descMode.subscribe(() => { if (alive) redraw(); });

  return {
    element, select, selected: () => selected,
    list: () => reiter.active(), listLabel: () => reiter.labelOf(reiter.active()), listIcon: () => reiter.iconOf(reiter.active()),
    setList: (key) => {
      const done = reiter.setActive(key, { quiet: true });
      redraw();
      return done.then((ok) => { if (ok && alive) redraw(); return ok; });
    },
    restoreList: (preferred) => reiter.refresh().then(() => reiter.restore(preferred)),
    nodeForTab: (tabKey) => nodeForTab(tree, tabKey), nodeByKey: (key) => tree.byKey.get(key) ?? null,
    refresh: () => { if (alive) { drawTiles(); drawTools(); } },
    destroy() {
      alive = false; clearTimeout(localNetworkTimer); off(); offDesc(); storageNotice.destroy(); actions.destroy(); menuNow?.close(); ctxMenu.destroy(); ac.abort(); splitter.destroy(); props.destroy(); reiter.destroy(); filter.destroy(); table.destroy(); element.remove();
      toolsHost?.replaceChildren();
      if (contextHost) contextHost.textContent = '';
      if (contextSep) contextSep.hidden = true;
    },
  };
}

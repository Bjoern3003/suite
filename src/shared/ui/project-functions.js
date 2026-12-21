import { NATURAL_BASE } from './collator.js';
import { el } from './dom.js';
import { t, tn } from './i18n.js';
import { N_ } from '../core/i18n.js';
import { DEVICE_ICON } from './device-icon.js';
import { gaIcon } from './project-groups.js';
import { renderSettings as renderSettingsPlain } from './project-props.js';
import { functionTypeLock } from './schema-lock.js';
import { dsec, emptyNote } from './props-panel.js';
import { openFunctionChannelDialog } from './function-channel-dialog.js';
import {
  ADDABLE_FUNCTION_TYPES, functionType, functionTypeLabel, findFunction, canHoldFunctions, walkTrades, findTrade, tradeSubtreeIds, tradeOfDevice,
  functionsOfChannel, channelsOfFunction,
} from '../core/functions.js';
import { findSpace, spaceLabel } from '../core/buildings.js';
import { COMPLETION_STATUS, COMPLETION_DEFAULT } from '../core/project-info.js';
import { lineOf, lineLabel } from '../core/topology.js';
import { gaStyleOf } from '../core/group-addresses.js';
import { compareDevicesByAddress, deviceAddressText, deviceName } from '../core/device-label.js';
import { projectOp, stepLabel as L, stepSel, created } from './project-step.js';
import { withSel } from './with-sel.js';
import { dptNumbers } from './link-next.js';

const FUNC_ICONS = {
  'FT-0': ['repeat', 'is-func-custom'],
  'FT-1': ['lightbulb-outline', 'is-func-light'],
  'FT-2': ['lightbulb-auto-outline', 'is-func-light'],
  'FT-6': ['lightbulb-auto-outline', 'is-func-light'],
  'FT-3': ['blinds-horizontal', 'is-func-blind'],
  'FT-7': ['blinds-horizontal', 'is-func-blind'],
  'FT-4': ['thermostat', 'is-func-heat'],
  'FT-5': ['thermostat', 'is-func-heat'],
  'FT-8': ['thermostat', 'is-func-heat'],
  'FT-9': ['thermostat', 'is-func-heat'],
  'FT-10': ['power-socket-de', 'is-func-socket'],
};
export function functionIcon(type) {
  const [icon, iconCls] = FUNC_ICONS[type] ?? ['function-variant', 'is-func-custom'];
  return { icon, iconCls };
}
export const TRADE_ICON = { icon: 'tools', iconCls: 'is-trade' };
export const FUNCTIONS_TAB_ICON = 'square-root';
const TRADES_ROOT_LABEL = N_('Gewerke');

export const FUNCTION_SELS = ['func', 'fga', 'trades', 'trade'];

const STEP_FUNC_ADDED = N_('{type} angelegt');
const STEP_FUNC_ADDED_MANY = N_('{n} Funktionen angelegt');
const STEP_FUNC_GAS_ADDED = N_('{n} Gruppenadressen an Funktion „{name}“ angelegt');
const STEP_FUNC_GA_ADDED = N_('Gruppenadresse an Funktion „{name}“ angelegt');
const STEP_FUNC_GA_LINKED = N_('Gruppenadresse mit Funktion „{name}“ verbunden');
const STEP_FUNC_GAS_LINKED = N_('{n} Gruppenadressen mit Funktion „{name}“ verbunden');
const STEP_FUNC_CHANNEL = N_('Funktion „{name}“ mit Kanal verbunden');
const STEP_FUNC_CHANNEL_OFF = N_('Verbindung der Funktion „{name}“ mit Kanal gelöst');
const STEP_FUNC_RENAMED = N_('Funktion „{name}“ umbenannt');
const STEP_FUNC_CHANGED = N_('Funktion „{name}“ geändert');
const STEP_FUNC_DELETED = N_('Funktion „{name}“ gelöscht');
const STEP_FUNC_REF_REMOVED = N_('Zuordnung von {ga} zur Funktion „{name}“ entfernt');
const STEP_FUNC_MOVED = N_('Funktion „{name}“ nach „{space}“ verschoben');
const STEP_TRADE_ADDED = N_('Gewerk angelegt');
const STEP_TRADE_ADDED_MANY = N_('{n} Gewerke angelegt');
const STEP_TRADE_RENAMED = N_('Gewerk „{name}“ umbenannt');
const STEP_TRADE_CHANGED = N_('Gewerk „{name}“ geändert');
const STEP_TRADE_DELETED = N_('Gewerk „{name}“ gelöscht');
const STEP_TRADE_DEVICE = N_('Gerät „{device}“ dem Gewerk „{trade}“ zugeordnet');
const STEP_TRADE_DEVICES = N_('{n} Geräte dem Gewerk „{trade}“ zugeordnet');
const STEP_TRADE_DEVICE_OFF = N_('Gerät „{device}“ aus dem Gewerk „{trade}“ entfernt');

const byLabel = NATURAL_BASE.compare;
const statusOptions = () => COMPLETION_STATUS.map((o) => ({ value: o.value, label: t(o.label) }));

export function createProjectFunctions(deps) {
  const { api, setStatus, ask, askForm, askAdd, openLinkDialog, refresh, YES_NO_SAFE, deviceNode, deviceLabel, treeLabel = deviceLabel, gaFind, gaTarget, gaRow, gaChoices, gaRefused, gaChain, gaTwoLevel, readonly = false } = deps;
  const renderSettings = deps.renderSettings ?? renderSettingsPlain;
  const openChannelDialog = deps.openChannelDialog ?? openFunctionChannelDialog;

  const buildings = (d) => d.project.buildings ?? { spaces: [] };
  const trades = (d) => d.project.trades ?? { trades: [] };
  const funcOf = (d, id) => findFunction(buildings(d), id);
  const tradeOf = (d, id) => findTrade(trades(d), id);
  const fname = (f) => f.name || functionTypeLabel(f.type, t);
  const sname = (s) => spaceLabel(s, t);
  const tname = (tr) => tr.name || t('Neues Gewerk');
  const gaText = (d, id) => { const g = gaFind(d, id); return g?.level === 'ga' ? `${g.text} ${g.node.name ?? ''}`.trim() : null; };

  function gaNode(d, f, ref) {
    const label = gaText(d, ref.ga);
    if (label === null) return null;
    return { key: `fga:${f.id}:${ref.ga}`, label, icon: 'view-grid-outline', iconCls: 'is-ga', dragGa: ref.ga, dropCom: true };
  }
  function funcNode(d, f) {
    return { key: `func:${f.id}`, label: fname(f), ...functionIcon(f.type), dragFunc: f.id, dropGa: true,
      kids: (f.groupAddresses ?? []).map((r) => gaNode(d, f, r)).filter(Boolean) };
  }
  const functionNodes = (d, s) => [...(s.functions ?? [])].sort((a, b) => byLabel(fname(a), fname(b))).map((f) => funcNode(d, f));
  function tradeNode(d, tr) {
    const devs = (tr.devices ?? []).map((id) => d.project.devices.find((x) => x.id === id)).filter(Boolean).sort((a, b) => byLabel(treeLabel(a), treeLabel(b)));
    return { key: `trade:${tr.id}`, label: tname(tr), ...TRADE_ICON, drop: true, dropDevice: true,
      kids: [...[...(tr.trades ?? [])].sort((a, b) => byLabel(tname(a), tname(b))).map((c) => tradeNode(d, c)), ...devs.map((dv) => ({ ...deviceNode(dv), trade: tr.id }))] };
  }
  const tradeRoot = (d) => ({ key: 'troot', label: t(TRADES_ROOT_LABEL), ...TRADE_ICON, kids: [...trades(d).trades].sort((a, b) => byLabel(tname(a), tname(b))).map((tr) => tradeNode(d, tr)) });

  function selOf(key) {
    if (key === 'troot') return { kind: 'trades' };
    const [kind, a, b] = key.split(':');
    if (kind === 'func') return { kind: 'func', func: a };
    if (kind === 'fga') return { kind: 'fga', func: a, ga: b };
    if (kind === 'trade') return { kind: 'trade', trade: a };
    return null;
  }
  function keyOf(sel) {
    if (sel.kind === 'trades') return 'troot';
    if (sel.kind === 'func') return `func:${sel.func}`;
    if (sel.kind === 'fga') return `fga:${sel.func}:${sel.ga}`;
    if (sel.kind === 'trade') return `trade:${sel.trade}`;
    return null;
  }
  const owns = (sel) => FUNCTION_SELS.includes(sel?.kind);
  function valid(d, sel) {
    if (sel.kind === 'trades') return true;
    if (sel.kind === 'func') return typeof sel.func === 'string' && !!funcOf(d, sel.func);
    if (sel.kind === 'fga') return typeof sel.func === 'string' && typeof sel.ga === 'string' && !!funcOf(d, sel.func)?.func.groupAddresses?.some((r) => r.ga === sel.ga) && gaText(d, sel.ga) !== null;
    if (sel.kind === 'trade') return typeof sel.trade === 'string' && !!tradeOf(d, sel.trade);
    return false;
  }
  function reveal(d, sel) {
    if (sel.kind === 'func' || sel.kind === 'fga') {
      const hit = funcOf(d, sel.func);
      for (const s of hit?.path ?? []) d.expanded.add(`space:${s.id}`);
      if (sel.kind === 'fga') d.expanded.add(`func:${sel.func}`);
    }
    if (sel.kind === 'trade') for (const tr of tradeOf(d, sel.trade)?.path ?? []) if (tr.id !== sel.trade) d.expanded.add(`trade:${tr.id}`);
  }

  function crumbs(d, spaceCrumbs, hashOf) {
    const s = d.sel;
    if (s.kind === 'func' || s.kind === 'fga') {
      const hit = funcOf(d, s.func);
      if (!hit) return spaceCrumbs(d);
      const out = [...spaceCrumbs(withSel(d, { kind: 'space', space: hit.space.id })), { label: fname(hit.func), ...functionIcon(hit.func.type), hash: hashOf(d.id, { kind: 'func', func: s.func }) }];
      if (s.kind === 'fga') out.push({ label: gaText(d, s.ga) ?? '', icon: 'view-grid-outline', iconCls: 'is-ga', hash: hashOf(d.id, s) });
      return out;
    }
    const root = { label: t(TRADES_ROOT_LABEL), ...TRADE_ICON, hash: hashOf(d.id, { kind: 'trades' }) };
    if (s.kind === 'trade') return [root, ...(tradeOf(d, s.trade)?.path ?? []).map((tr) => ({ label: tname(tr), ...TRADE_ICON, hash: hashOf(d.id, { kind: 'trade', trade: tr.id }) }))];
    return [root];
  }

  function centerTabs(d) {
    const s = d.sel;
    if (s.kind === 'func') return [{ key: 'gas', label: t('Gruppenadressen'), icon: 'view-grid-outline' }];
    if (s.kind === 'fga') return [{ key: 'assocs', label: t('Assoziationen'), icon: 'link-variant' }, { key: 'busif', label: t('Busschnittstellen'), icon: 'lan-connect' }];
    return [{ key: 'devices', label: t('Geräte'), icon: DEVICE_ICON }, { key: 'trades', label: t('Gewerke'), icon: TRADE_ICON.icon }];
  }
  function funcRows(d, space) {
    return (space?.functions ?? []).map((f) => ({ id: f.id, name: fname(f), description: f.description ?? '', number: f.number ?? '', ...functionIcon(f.type) }));
  }
  function gaRows(d) {
    const f = d.sel.kind === 'func' ? funcOf(d, d.sel.func)?.func : null;
    return (f?.groupAddresses ?? []).map((r) => gaRow(d, r.ga)).filter(Boolean);
  }
  function tradeRows(d) {
    const list = d.sel.kind === 'trade' ? tradeOf(d, d.sel.trade)?.trade.trades ?? [] : trades(d).trades;
    return list.map((tr) => ({ id: tr.id, name: tname(tr), description: tr.description ?? '', number: tr.number ?? '', ...TRADE_ICON }));
  }
  function devices(d) {
    const ids = new Set();
    const root = d.sel.kind === 'trade' ? tradeOf(d, d.sel.trade)?.trade : null;
    if (d.sel.kind === 'trade' && !root) return [];
    walkTrades(root ? { trades: [root] } : trades(d), (tr) => { for (const x of tr.devices ?? []) ids.add(x); });
    return d.project.devices.filter((x) => ids.has(x.id));
  }

  function addFunctionsItem(type, d = null) {
    if (!canHoldFunctions(type)) return null;
    return { icon: functionIcon(null).icon, label: t('Funktionen hinzufügen'), items: ADDABLE_FUNCTION_TYPES.map((ft) => ({ action: `add:func:${ft}`, ...functionIcon(ft), label: t(functionType(ft).label), ...functionTypeLock(d?.project, ft, { viewer: readonly }) })) };
  }
  const PROPS_ITEM = () => ({ action: 'props', icon: 'card-text-outline', label: t('Eigenschaften') });
  const deviceOf = (d, id) => d.project.devices.find((x) => x.id === id);
  const channelLabel = (d, c) => `${deviceOf(d, c.device) ? deviceLabel(deviceOf(d, c.device)) : c.device} – ${c.title || c.channel}`;
  function menu(d, n) {
    if (readonly) return [];
    const sel = selOf(n.key);
    const rename = { action: 'rename', icon: 'pencil-outline', label: t('Umbenennen') };
    const remove = { action: 'remove', icon: 'close', label: t('Löschen') };
    if (!sel) return null;
    if (sel.kind === 'trades') return [{ action: 'add:trade', icon: TRADE_ICON.icon, label: t('Gewerke hinzufügen') }];
    if (sel.kind === 'trade') return [{ action: 'add:trade', icon: TRADE_ICON.icon, label: t('Gewerke hinzufügen') }, rename, remove, PROPS_ITEM()];
    if (sel.kind === 'func') {
      const f = funcOf(d, sel.func)?.func;
      const chans = channelsOfFunction(f);
      return [
        { action: 'link', icon: 'link-variant', label: t('Verbinden mit…'), title: t('Mit einem Gerätekanal verbinden') },
        { action: 'link:ga', icon: 'link-variant', label: t('Mit Gruppenadresse verbinden…'), title: t('Vorhandene oder neue Gruppenadresse zuordnen') },
        ...(chans.length ? [{ icon: 'link-variant-off', label: t('Verbindung mit Kanal lösen'), items: chans.map((c, i) => ({ action: `unchannel:${i}`, icon: 'view-column-outline', label: channelLabel(d, c) })) }] : []),
        { action: 'add:fga', icon: gaIcon('ga').icon, label: t('Gruppenadressen hinzufügen'), shortcut: 'mod+shift+a' },
        rename, remove, PROPS_ITEM(),
      ];
    }
    return [rename, { ...remove, title: t('Entfernt nur die Zuordnung – die Gruppenadresse bleibt im Projekt.') }, PROPS_ITEM()];
  }

  const head = (title, sub) => el('header', 'details-head', {}, el('h2', '', { text: title }), el('div', 'muted', { text: sub }));
  function funcProps(d, id, tab, onCommit) {
    const hit = funcOf(d, id);
    if (!hit) return emptyNote();
    const f = hit.func;
    if (tab === 'comment') return renderSettings([{ key: 'comment', label: t('Kommentar'), kind: 'rich', value: f.comment ?? '', readonly }], (k, v) => (readonly ? null : onCommit(id, { [k]: v })));
    if (tab === 'info') {
      return el('div', 'details', {}, head(fname(f), t('Funktion')), dsec(t('Funktion'), [
        [t('Typ'), functionTypeLabel(f.type, t)], [t('Nummer'), f.number || null], [t('Beschreibung'), f.description || null],
        [t('Status'), t(COMPLETION_STATUS.find((o) => o.value === (f.status || COMPLETION_DEFAULT))?.label ?? COMPLETION_STATUS[0].label)],
        [t('Ort'), sname(hit.space)], [t('Gruppenadressen'), String((f.groupAddresses ?? []).length)],
        ...(channelsOfFunction(f).length ? [[t('Kanäle'), channelsOfFunction(f).map((c) => channelLabel(d, c)).join(', ')]] : []),
      ]));
    }
    return renderSettings([
      { key: 'name', label: t('Name'), kind: 'text', value: f.name ?? '', readonly },
      { key: 'description', label: t('Beschreibung'), kind: 'textarea', value: f.description ?? '', readonly },
      { key: 'number', label: t('Nummer'), kind: 'text', value: f.number ?? '', readonly },
      { key: 'status', label: t('Status'), kind: 'select', value: f.status || COMPLETION_DEFAULT, options: statusOptions(), readonly },
      { key: 'type', label: t('Typ'), kind: 'select', value: f.type, options: [{ value: f.type, label: functionTypeLabel(f.type, t) }], readonly: true },
    ], (k, v) => (readonly ? null : onCommit(id, { [k]: v })));
  }
  function tradeProps(d, id, tab, onCommit) {
    const hit = tradeOf(d, id);
    if (!hit) return emptyNote();
    const tr = hit.trade;
    if (tab === 'comment') return renderSettings([{ key: 'comment', label: t('Kommentar'), kind: 'rich', value: tr.comment ?? '', readonly }], (k, v) => (readonly ? null : onCommit(id, { [k]: v })));
    const lines = [...new Set(devices(withSel(d, { kind: 'trade', trade: id })).map((x) => lineOf(x.address)).filter(Boolean))];
    if (tab === 'info') {
      return el('div', 'details', {}, head(tname(tr), t('Gewerk')), dsec(t('Gewerk'), [
        [t('Nummer'), tr.number || null], [t('Beschreibung'), tr.description || null],
        [t('Status'), t(COMPLETION_STATUS.find((o) => o.value === (tr.status || COMPLETION_DEFAULT))?.label ?? COMPLETION_STATUS[0].label)],
        [t('Unter-Gewerke'), String((tr.trades ?? []).length)], [t('Geräte'), String((tr.devices ?? []).length)],
      ]));
    }
    return renderSettings([
      { key: 'name', label: t('Name'), kind: 'text', value: tr.name ?? '', readonly },
      { key: 'description', label: t('Beschreibung'), kind: 'textarea', value: tr.description ?? '', readonly },
      { key: 'number', label: t('Nummer'), kind: 'text', value: tr.number ?? '', readonly },
      { key: 'status', label: t('Status'), kind: 'select', value: tr.status || COMPLETION_DEFAULT, options: statusOptions(), readonly },
      { key: 'line', label: t('Aktuelle Linie'), kind: 'readonly', value: lines.length ? lines.map((ln) => lineLabel(d.project.topology ?? { areas: [] }, ln, t)).join(', ') : t('Keine') },
    ], (k, v) => (readonly ? null : onCommit(id, { [k]: v })));
  }

  async function addFunctions(d, spaceId, type) {
    const sp = findSpace(buildings(d), spaceId)?.space;
    if (!sp || !functionType(type)) return null;
    const v = await askAdd({ title: t('{type} hinzufügen', { type: t(functionType(type).label) }), under: t('unter „{target}“', { target: sname(sp) }), rows: [{ name: '' }], placeholder: t(functionType(type).label) });
    if (!v) return null;
    let last = null;
    let n = 0;
    const errors = [];
    const total = v.rows.length;
    const named = v.rows[0]?.name;
    await projectOp(api, {
      label: total === 1 ? (named ? L(N_('Funktion „{name}“ angelegt'), { name: named }) : L(STEP_FUNC_ADDED, { type: t(functionType(type).label) })) : L(STEP_FUNC_ADDED_MANY, { n: total }),
      jump: created('func', { view: 'buildings', parent: stepSel.space(spaceId) }),
    }, async () => {
      for (const row of v.rows) {
        try {
          const f = await api.projects.functions.add(d.id, spaceId, { type, ...(row.name && { name: row.name }), groupAddresses: true });
          last = f.id;
          n++;
        } catch (e) { errors.push(e.message); break; }
      }
    });
    try { await refresh(d); } catch { }
    d.expanded.add(`space:${spaceId}`);
    const done = n === 1 ? t('Neue Funktion in „{target}“ eingefügt.', { target: sname(sp) }) : n ? t('{n} Funktionen in „{target}“ eingefügt.', { n, target: sname(sp) }) : '';
    setStatus([done, errors.length ? t('Fehler: {list}', { list: errors.join('; ') }) : ''].filter(Boolean).join(' · ') || t('Nichts hinzugefügt.'), errors.length ? (n ? 'hint' : true) : undefined);
    return last;
  }

  async function addGroupAddresses(d, fnId) {
    const hit = funcOf(d, fnId);
    if (!hit) return false;
    const first = (hit.func.groupAddresses ?? []).map((r) => r.ga).find((id) => gaFind(d, id)?.level === 'ga');
    const tg = gaTarget(d, first ?? null);
    const two = gaTwoLevel(d);
    const prefix = tg ? `${tg.prefix}/` : two ? '0/' : '0/0/';
    const v = await askAdd({
      title: t('Gruppenadressen hinzufügen'), under: t('unter „{target}“', { target: fname(hit.func) }), rows: [{ name: '' }], placeholder: t('Neue Gruppenadresse'),
      numbers: { min: !tg || tg.zero ? 1 : 0, max: tg ? tg.max : two ? 2047 : 255, taken: tg ? tg.used : new Set(), prefix, label: (n) => `${prefix}${n}`, wide: true },
    });
    if (!v) return false;
    let n = 0;
    const errors = [];
    const total = v.rows.length;
    await projectOp(api, { label: total === 1 ? L(STEP_FUNC_GA_ADDED, { name: fname(hit.func) }) : L(STEP_FUNC_GAS_ADDED, { n: total, name: fname(hit.func) }), object: { kind: 'function', id: fnId, text: fname(hit.func) } }, async () => {
      try {
        const r = await api.projects.functions.addGroupAddress(d.id, fnId, { create: { names: v.rows.map((row) => row.name), mode: v.mode, ...(v.mode === 'start' && { start: v.start }) } });
        n += r.createdGroupAddresses?.length ?? total;
      } catch (e) { errors.push(e.message); }
    });
    try { await refresh(d); } catch { }
    d.expanded.add(`func:${fnId}`);
    const done = n ? tn(n, '1 Gruppenadresse in „{target}“ eingefügt.', '{n} Gruppenadressen in „{target}“ eingefügt.', { target: fname(hit.func) }) : '';
    setStatus([done, errors.length ? t('Fehler: {list}', { list: errors.join('; ') }) : ''].filter(Boolean).join(' · ') || t('Nichts hinzugefügt.'), errors.length ? (n ? 'hint' : true) : undefined);
    return n > 0;
  }

  const reload = async (d) => { try { await refresh(d); return null; } catch (e) { return e; } };
  const reportLate = (e) => { if (e) setStatus(e.message, e); };
  async function linkDialog(d, fnId, middleTarget) {
    const hit = funcOf(d, fnId);
    if (!hit) return false;
    const have = new Set((hit.func.groupAddresses ?? []).map((r) => r.ga));
    const gas = gaChoices(d, (g) => !have.has(g.id));
    const refused = gaRefused ? gaRefused(d, (g) => (have.has(g.id) ? { dpt: d.dpts ? dptNumbers(d.dpts, g.dpt) : '', size: '', reason: t('schon dieser Funktion zugeordnet') } : null)) : [];
    const r = await openLinkDialog({ subject: { label: fname(hit.func), ...functionIcon(hit.func.type) }, gas, refused, layout: middleTarget(d, hit.func), twoLevel: gaTwoLevel(d), gaStyle: gaStyleOf(d.project?.groupAddresses), placeholder: fname(hit.func) });
    if (!r) return false;
    try {
      let ga = r.ga;
      await projectOp(api, { label: L(STEP_FUNC_GA_LINKED, { name: fname(hit.func) }), object: { kind: 'function', id: fnId, text: fname(hit.func) } }, async () => {
        if (r.create) ga = await gaChain(d, r.create);
        else if (r.name) await api.projects.groupAddresses.update(d.id, ga, { name: r.name });
        await api.projects.functions.addGroupAddress(d.id, fnId, { ga });
      });
      const late = await reload(d);
      d.expanded.add(`func:${fnId}`);
      setStatus(t('Gruppenadresse {ga} mit Funktion „{name}“ verbunden.', { ga: gaText(d, ga) ?? '', name: fname(hit.func) }));
      reportLate(late);
      return true;
    } catch (e) { setStatus(t('Nicht verbunden: {error}', { error: e.message }), e); return false; }
  }

  async function linkChannel(d, fnId) {
    const hit = funcOf(d, fnId);
    if (!hit) return false;
    const f = hit.func;
    const gas = (f.groupAddresses ?? []).map((r) => { const g = gaFind(d, r.ga); return g?.level === 'ga' ? { ga: r.ga, text: gaText(d, r.ga), dpt: g.node.dpt ?? null } : null; }).filter(Boolean);
    const r = await openChannelDialog({
      subject: { label: fname(f), ...functionIcon(f.type) },
      devices: d.project.devices.filter((x) => x.appId).sort(compareDevicesByAddress).map((x) => ({ id: x.id, label: deviceLabel(x), address: deviceAddressText(x), name: deviceName(x) })),
      loadChannels: (dev) => api.projects.devices.channels(d.id, dev),
      gas, linked: (dev) => deviceOf(d, dev)?.links ?? {},
      connected: new Set(channelsOfFunction(f).map((c) => `${c.device}:${c.channel}`)),
    });
    if (!r) return false;
    const dev = deviceOf(d, r.device);
    let n = 0;
    const errors = [];
    const connected = await projectOp(api, { label: L(STEP_FUNC_CHANNEL, { name: fname(f) }), object: { kind: 'function', id: fnId, text: fname(f) } }, async () => {
      try { await api.projects.functions.addChannel(d.id, fnId, { device: r.device, channel: r.channel }); } catch (e) { setStatus(t('Nicht verbunden: {error}', { error: e.message }), e); return false; }
      for (const l of r.links ?? []) {
        try { await api.projects.devices.link(d.id, r.device, { com: l.com, ga: l.ga, mixedDpt: true }); n++; } catch (e) { errors.push(e.message); }
      }
      return true;
    });
    if (!connected) return false;
    try { await refresh(d); } catch { }
    d.expanded.add(`func:${fnId}`);
    const p = { name: fname(f), channel: r.title || r.channel, device: dev ? deviceLabel(dev) : r.device };
    const done = n ? tn(n, 'Funktion „{name}“ mit Kanal „{channel}“ von {device} verbunden (1 Verknüpfung).', 'Funktion „{name}“ mit Kanal „{channel}“ von {device} verbunden ({n} Verknüpfungen).', p)
      : t('Funktion „{name}“ mit Kanal „{channel}“ von {device} verbunden.', p);
    setStatus([done, errors.length ? t('Nicht verknüpft: {list}', { list: errors.join('; ') }) : ''].filter(Boolean).join(' · '), errors.length ? 'hint' : undefined);
    return true;
  }
  async function unlinkChannel(d, fnId, index) {
    const hit = funcOf(d, fnId);
    const c = channelsOfFunction(hit?.func)[index];
    if (!c) return false;
    try {
      await projectOp(api, { label: L(STEP_FUNC_CHANNEL_OFF, { name: fname(hit.func) }), object: { kind: 'function', id: fnId, text: fname(hit.func) } }, () => api.projects.functions.removeChannel(d.id, fnId, c.device, c.channel));
      const late = await reload(d);
      setStatus(t('Verbindung der Funktion „{name}“ mit dem Kanal „{channel}“ gelöst.', { name: fname(hit.func), channel: channelLabel(d, c) }));
      reportLate(late);
      return true;
    } catch (e) { setStatus(e.message, e); return false; }
  }
  const channelFunctionNames = (d, device, channel) => functionsOfChannel(buildings(d), device, channel).map((x) => fname(x.func));

  async function assignGroupAddresses(d, fnId, ids) {
    const hit = funcOf(d, fnId);
    if (!hit) return false;
    const have = new Set((hit.func.groupAddresses ?? []).map((r) => r.ga));
    const todo = ids.filter((id) => !have.has(id) && gaFind(d, id)?.level === 'ga');
    if (!todo.length) {
      setStatus(ids.some((id) => gaFind(d, id)?.level === 'ga') ? t('Bereits mit der Funktion verbunden.') : t('Nur Gruppenadressen können einer Funktion zugeordnet werden.'), 'hint');
      return false;
    }
    let n = 0;
    try {
      await projectOp(api, {
        label: todo.length === 1 ? L(STEP_FUNC_GA_LINKED, { name: fname(hit.func) }) : L(STEP_FUNC_GAS_LINKED, { n: todo.length, name: fname(hit.func) }),
        object: { kind: 'function', id: fnId, text: fname(hit.func) },
      }, async () => { for (const ga of todo) { await api.projects.functions.addGroupAddress(d.id, fnId, { ga }); n++; } });
    } catch (e) { setStatus(t('Nicht verbunden: {error}', { error: e.message }), e); }
    try { await refresh(d); } catch { }
    d.expanded.add(`func:${fnId}`);
    if (n) setStatus(n === 1 ? t('Gruppenadresse {ga} mit Funktion „{name}“ verbunden.', { ga: gaText(d, todo[0]) ?? '', name: fname(hit.func) })
      : t('{n} Gruppenadressen mit Funktion „{name}“ verbunden.', { n, name: fname(hit.func) }));
    return n > 0;
  }

  async function renameFunction(d, fnId) {
    const hit = funcOf(d, fnId);
    if (!hit) return false;
    const v = await askForm({ title: t('Funktion umbenennen'), okLabel: t('Speichern'), fields: [{ key: 'name', label: t('Name'), value: fname(hit.func), required: true }] });
    return v ? patchFunction(d, fnId, { name: v.name }) : false;
  }
  async function patchFunction(d, fnId, body) {
    try {
      const hit = funcOf(d, fnId);
      const key = Object.keys(body)[0];
      const nm = hit ? fname(hit.func) : '';
      await projectOp(api, {
        label: L(key === 'name' ? STEP_FUNC_RENAMED : STEP_FUNC_CHANGED, { name: nm }),
        object: { kind: 'function', id: fnId, text: nm },
        jump: { view: 'buildings', select: stepSel.func(fnId), focus: { kind: 'prop', key } },
      }, () => api.projects.functions.update(d.id, fnId, body));
      const late = await reload(d);
      setStatus(t('Gespeichert.'));
      reportLate(late);
      return true;
    } catch (e) { setStatus(e.message, e); return false; }
  }
  async function removeFunction(d, fnId) {
    const hit = funcOf(d, fnId);
    if (!hit) return null;
    const p = { name: fname(hit.func) };
    const n = (hit.func.groupAddresses ?? []).length;
    const text = n ? `${t('Funktion „{name}“ endgültig löschen?', p)}\n\n${tn(n, 'Die zugeordnete Gruppenadresse bleibt im Projekt.', 'Die {n} zugeordneten Gruppenadressen bleiben im Projekt.')}` : t('Funktion „{name}“ endgültig löschen?', p);
    if (!(await ask(text, { title: t('Funktion löschen'), kind: 'danger', icon: 'alert-outline', buttons: YES_NO_SAFE }))) return null;
    try {
      await projectOp(api, {
        label: L(STEP_FUNC_DELETED, p),
        object: { kind: 'function', id: fnId, text: p.name },
        jump: { view: 'buildings', select: stepSel.func(fnId), parent: stepSel.space(hit.space.id) },
      }, () => api.projects.functions.remove(d.id, fnId));
      setStatus(t('Gebäudefunktion „{name}“ gelöscht.', p));
    } catch (e) { setStatus(e.message, e); return null; }
    try { await refresh(d); } catch { }
    return { kind: 'space', space: hit.space.id };
  }
  async function removeRef(d, fnId, ga) {
    const hit = funcOf(d, fnId);
    if (!hit) return null;
    const p = { ga: gaText(d, ga) ?? ga, name: fname(hit.func) };
    if (!(await ask(`${t('Zuordnung von {ga} zur Funktion „{name}“ entfernen?', p)}\n\n${t('Die Gruppenadresse bleibt im Projekt.')}`, { title: t('Zuordnung entfernen'), kind: 'danger', icon: 'alert-outline', buttons: YES_NO_SAFE }))) return null;
    try {
      await projectOp(api, { label: L(STEP_FUNC_REF_REMOVED, p), object: { kind: 'function', id: fnId, text: p.name } }, () => api.projects.functions.removeGroupAddress(d.id, fnId, ga));
      setStatus(t('Zuordnung von {ga} zur Funktion „{name}“ entfernt.', p));
    } catch (e) { setStatus(e.message, e); return null; }
    try { await refresh(d); } catch { }
    return { kind: 'func', func: fnId };
  }
  async function moveFunction(d, fnId, spaceId) {
    const hit = funcOf(d, fnId);
    const sp = findSpace(buildings(d), spaceId)?.space;
    if (!hit || !sp || hit.space.id === spaceId) return false;
    if (!canHoldFunctions(sp.type)) { setStatus(t('In einem Schaltschrank können keine Funktionen liegen.'), 'hint'); return false; }
    try {
      await projectOp(api, { label: L(STEP_FUNC_MOVED, { name: fname(hit.func), space: sname(sp) }), object: { kind: 'function', id: fnId, text: fname(hit.func) } }, () => api.projects.functions.update(d.id, fnId, { space: spaceId }));
      const late = await reload(d);
      d.expanded.add(`space:${spaceId}`);
      setStatus(t('Funktion „{name}“ nach „{space}“ verschoben.', { name: fname(hit.func), space: sname(sp) }));
      reportLate(late);
      return true;
    } catch (e) { setStatus(e.message, e); return false; }
  }

  async function addTrades(d, parent = null) {
    const par = parent ? tradeOf(d, parent)?.trade : null;
    if (parent && !par) return null;
    const target = par ? tname(par) : t(TRADES_ROOT_LABEL);
    const v = await askAdd({ title: t('Gewerke hinzufügen'), under: t('unter „{target}“', { target }), rows: [{ name: '' }], placeholder: t('Neues Gewerk') });
    if (!v) return null;
    let last = null;
    let n = 0;
    const errors = [];
    const total = v.rows.length;
    await projectOp(api, {
      label: total === 1 ? L(STEP_TRADE_ADDED) : L(STEP_TRADE_ADDED_MANY, { n: total }),
      jump: created('trade', { view: 'buildings', parent: parent ? stepSel.trade(parent) : { kind: 'trades' } }),
    }, async () => {
      for (const row of v.rows) {
        try { last = (await api.projects.trades.add(d.id, { parent, ...(row.name && { name: row.name }) })).id; n++; } catch (e) { errors.push(e.message); break; }
      }
    });
    try { await refresh(d); } catch { }
    if (parent) d.expanded.add(`trade:${parent}`);
    const done = n === 1 ? t('Neues Gewerk in „{target}“ eingefügt.', { target }) : n ? t('{n} Gewerke in „{target}“ eingefügt.', { n, target }) : '';
    setStatus([done, errors.length ? t('Fehler: {list}', { list: errors.join('; ') }) : ''].filter(Boolean).join(' · ') || t('Nichts hinzugefügt.'), errors.length ? (n ? 'hint' : true) : undefined);
    return last;
  }
  async function renameTrade(d, id) {
    const hit = tradeOf(d, id);
    if (!hit) return false;
    const v = await askForm({ title: t('Gewerk umbenennen'), okLabel: t('Speichern'), fields: [{ key: 'name', label: t('Name'), value: tname(hit.trade), required: true }] });
    return v ? patchTrade(d, id, { name: v.name }) : false;
  }
  async function patchTrade(d, id, body) {
    try {
      const hit = tradeOf(d, id);
      const key = Object.keys(body)[0];
      const nm = hit ? tname(hit.trade) : '';
      await projectOp(api, {
        label: L(key === 'name' ? STEP_TRADE_RENAMED : STEP_TRADE_CHANGED, { name: nm }),
        object: { kind: 'trade', id, text: nm },
        jump: { view: 'buildings', select: stepSel.trade(id), focus: { kind: 'prop', key } },
      }, () => api.projects.trades.update(d.id, id, body));
      const late = await reload(d);
      setStatus(t('Gespeichert.'));
      reportLate(late);
      return true;
    } catch (e) { setStatus(e.message, e); return false; }
  }
  async function removeTrade(d, id) {
    const hit = tradeOf(d, id);
    if (!hit) return null;
    const subs = tradeSubtreeIds(hit.trade).length - 1;
    const devs = devices(withSel(d, { kind: 'trade', trade: id })).length;
    const p = { name: tname(hit.trade) };
    const q = subs ? tn(subs, 'Gewerk „{name}“ mit 1 Unter-Gewerk endgültig löschen?', 'Gewerk „{name}“ mit {n} Unter-Gewerken endgültig löschen?', p) : t('Gewerk „{name}“ endgültig löschen?', p);
    const extra = devs ? tn(devs, '1 Gerät wird keinem Gewerk mehr zugeordnet (es bleibt im Projekt).', '{n} Geräte werden keinem Gewerk mehr zugeordnet (sie bleiben im Projekt).') : '';
    if (!(await ask(extra ? `${q}\n\n${extra}` : q, { title: t('Gewerk löschen'), kind: 'danger', icon: 'alert-outline', buttons: YES_NO_SAFE }))) return null;
    try {
      await projectOp(api, {
        label: L(STEP_TRADE_DELETED, p),
        object: { kind: 'trade', id, text: p.name },
        jump: { view: 'buildings', select: stepSel.trade(id), parent: hit.parent ? stepSel.trade(hit.parent.id) : { kind: 'trades' } },
      }, () => api.projects.trades.remove(d.id, id));
      setStatus(t('Gewerk „{name}“ gelöscht.', p));
    } catch (e) { setStatus(e.message, e); return null; }
    try { await refresh(d); } catch { }
    return hit.parent ? { kind: 'trade', trade: hit.parent.id } : { kind: 'trades' };
  }
  async function setDeviceTrade(d, tradeId, devIds, { joined = false } = {}) {
    const hit = tradeOf(d, tradeId);
    if (!hit) return false;
    const devs = [devIds].flat().map((id) => d.project.devices.find((x) => x.id === id)).filter(Boolean);
    const todo = devs.filter((dv) => !hit.trade.devices?.includes(dv.id));
    if (!todo.length) { if (devs.length) setStatus(devs.length === 1 ? t('Das Gerät liegt schon in diesem Gewerk.') : t('Die Geräte liegen schon in diesem Gewerk.'), 'hint'); return false; }
    let moved = 0;
    let failure = null;
    try {
      await (joined ? (fn) => fn() : (fn) => projectOp(api, {
        label: todo.length === 1 ? L(STEP_TRADE_DEVICE, { device: deviceLabel(todo[0]), trade: tname(hit.trade) }) : L(STEP_TRADE_DEVICES, { n: todo.length, trade: tname(hit.trade) }),
        object: { kind: 'trade', id: tradeId, text: tname(hit.trade) },
      }, fn))(async () => { for (const dv of todo) { await api.projects.trades.setDevice(d.id, tradeId, dv.id); moved++; } });
    } catch (e) { failure = e; } finally {
      try { await refresh(d); } catch (e) { failure = failure ?? e; }
    }
    if (moved) d.expanded.add(`trade:${tradeId}`);
    if (failure) setStatus(moved ? t('{n} von {total} Geräten zugeordnet, dann abgebrochen: {error}', { n: moved, total: todo.length, error: failure.message }) : failure.message, failure);
    else setStatus(todo.length === 1 ? t('Gerät „{device}“ dem Gewerk „{trade}“ zugeordnet.', { device: deviceLabel(todo[0]), trade: tname(hit.trade) })
      : t('{n} Geräte dem Gewerk „{trade}“ zugeordnet.', { n: todo.length, trade: tname(hit.trade) }));
    return moved > 0;
  }
  async function removeDeviceTrade(d, tradeId, devId) {
    const hit = tradeOf(d, tradeId);
    const dv = d.project.devices.find((x) => x.id === devId);
    if (!hit || !dv) return false;
    try {
      await projectOp(api, { label: L(STEP_TRADE_DEVICE_OFF, { device: deviceLabel(dv), trade: tname(hit.trade) }), object: { kind: 'trade', id: tradeId, text: tname(hit.trade) } }, () => api.projects.trades.removeDevice(d.id, tradeId, devId));
      const late = await reload(d);
      setStatus(t('Gerät „{device}“ aus dem Gewerk „{trade}“ entfernt.', { device: deviceLabel(dv), trade: tname(hit.trade) }));
      reportLate(late);
      return true;
    } catch (e) { setStatus(e.message, e); return false; }
  }
  const deviceTrade = (d, devId) => tradeOfDevice(trades(d), devId);

  return {
    functionNodes, tradeRoot, selOf, keyOf, owns, valid, reveal, crumbs, centerTabs, funcRows, gaRows, tradeRows, devices, addFunctionsItem, menu,
    funcProps, tradeProps, funcOf, tradeOf, fname, tname, gaText, deviceTrade,
    addFunctions, addGroupAddresses, linkDialog, linkChannel, unlinkChannel, channelFunctionNames, assignGroupAddresses, renameFunction, patchFunction, removeFunction, removeRef, moveFunction,
    addTrades, renameTrade, patchTrade, removeTrade, setDeviceTrade, removeDeviceTrade,
  };
}

import { N_ } from './i18n.js';
import { etsCaps } from './schema-caps.js';

const P = (role, label, dpt, extra = {}) => ({ role, label, dpt, ...extra });
const C = { central: true };
const S = { shared: true };
const LIGHT = [P('DR-1', N_('Schalten'), 'DPST-1-1', C), P('DR-2', N_('Status'), 'DPST-1-1')];
const SUN = [P('DR-5', N_('Bewegen'), 'DPST-1-8', C), P('DR-6', N_('Schritt/Stop'), 'DPST-1-7', C), P('DR-7', N_('Windalarm'), 'DPST-1-5', S), P('DR-8', N_('Regenalarm'), 'DPST-1-5', S)];
const HEAT = (variable) => [P('DR-9', N_('Isttemperatur'), 'DPST-9-1'), P('DR-10', N_('Solltemperatur'), 'DPST-9-1'), variable,
  P('DR-12', N_('Betriebsart'), 'DPST-20-102', C), P('DR-13', N_('Fensterkontakt'), 'DPST-1-19')];

export const FUNCTION_TYPES = [
  { id: 'FT-0', number: 0, label: N_('Benutzerdefiniert'), points: [] },
  { id: 'FT-1', number: 1, label: N_('Licht schalten'), points: LIGHT },
  { id: 'FT-2', number: 2, label: N_('Licht dimmen'), deprecated: true, points: [
    P('DR-1', N_('Schalten'), 'DPST-1-1', C), P('DR-3', N_('Dimmen'), 'DPST-3-7', C), P('DR-4', N_('Wert'), 'DPST-5-1', C), P('DR-2', N_('Status'), 'DPST-1-1')] },
  { id: 'FT-3', number: 3, label: N_('Sonnenschutz'), deprecated: true, points: SUN },
  { id: 'FT-4', number: 4, label: N_('Heizkörper'), deprecated: true, points: HEAT(P('DR-11', N_('Stellgröße'), 'DPST-5-1')) },
  { id: 'FT-5', number: 5, label: N_('Fußbodenheizung'), deprecated: true, points: HEAT(P('DR-11', N_('Stellgröße'), 'DPST-5-1')) },
  { id: 'FT-6', number: 6, label: N_('Licht dimmen'), points: [
    P('DR-1', N_('Schalten'), 'DPST-1-1', C), P('DR-3', N_('Dimmen'), 'DPST-3-7', C), P('DR-14', N_('Wert'), 'DPST-5-1', C), P('DR-2', N_('Status'), 'DPST-1-1'),
    P('DR-4', N_('Dimmwert'), 'DPST-5-1')] },
  { id: 'FT-7', number: 7, label: N_('Sonnenschutz'), points: [...SUN, P('DR-15', N_('Position'), 'DPST-5-1'), P('DR-16', N_('Lamellenstellung'), 'DPST-5-1')] },
  { id: 'FT-8', number: 8, label: N_('Heizung (schaltende Stellgröße)'), points: HEAT(P('DR-17', N_('schaltende Stellgröße'), 'DPST-1-1')) },
  { id: 'FT-9', number: 9, label: N_('Heizung (stetige Stellgröße)'), points: HEAT(P('DR-11', N_('stetige Stellgröße'), 'DPST-5-1')) },
  { id: 'FT-10', number: 10, label: N_('Steckdose schalten'), points: [P('DR-1', N_('Schalten'), 'DPST-1-1', C), P('DR-2', N_('Schalten Status'), 'DPST-1-1')] },
];
export const functionType = (id) => FUNCTION_TYPES.find((t) => t.id === id) ?? null;
export const isFunctionType = (id) => !!functionType(id);
export const ADDABLE_FUNCTION_TYPES = ['FT-0', 'FT-1', 'FT-6', 'FT-7', 'FT-8', 'FT-9', 'FT-10'];
export function functionTypeInSchema(id, schema) {
  const n = functionType(id)?.number;
  return n === undefined || n <= etsCaps(schema).functionTypeMax;
}
export const addableFunctionTypes = (schema) => ADDABLE_FUNCTION_TYPES.filter((id) => functionTypeInSchema(id, schema));
export const functionTypeLabel = (id, tr = (s) => s) => (functionType(id) ? tr(functionType(id).label) : String(id ?? ''));

export const DATAPOINT_ROLES = {
  'DR-1': ['SwitchOnOff'], 'DR-2': ['InfoOnOff'], 'DR-3': ['DimmingControl', 'RelativeSetvalueControl'],
  'DR-4': ['InfoDimmingValue', 'ActualDimmingValue'], 'DR-5': ['MoveUpDown'], 'DR-6': ['StopStepUpDown'], 'DR-7': ['WindAlarm'],
  'DR-8': ['RainAlarm'], 'DR-9': ['TempRoom'], 'DR-10': ['TempRoomSetpoint'], 'DR-11': ['ValvePosition'], 'DR-12': ['HVACMode'],
  'DR-13': ['WindowStatus'], 'DR-14': ['DimmingValue', 'AbsoluteSetvalueControl'], 'DR-15': ['CurrentAbsolutePositionBlindsPercentage'],
  'DR-16': ['CurrentAbsolutePositionSlatPercentage'], 'DR-17': ['ValveSwitch'],
};
export function roleId(role) {
  if (typeof role !== 'string' || !role) return null;
  if (Object.hasOwn(DATAPOINT_ROLES, role)) return role;
  for (const [id, names] of Object.entries(DATAPOINT_ROLES)) if (names.includes(role)) return id;
  return null;
}
export function functionPoint(type, role) {
  const id = roleId(role);
  return id ? functionType(type)?.points.find((p) => p.role === id) ?? null : null;
}

function normalizeRef(r) {
  const out = { ...r };
  if (typeof out.ga !== 'string') out.ga = String(out.ga ?? '');
  return out;
}
export function normalizeFunction(f) {
  const out = { ...f };
  for (const k of ['name', 'type', 'number', 'description']) if (typeof out[k] !== 'string') out[k] = '';
  out.groupAddresses = Array.isArray(f.groupAddresses) ? f.groupAddresses.filter((r) => r && typeof r === 'object').map(normalizeRef) : [];
  if (f.channels !== undefined) out.channels = Array.isArray(f.channels) ? f.channels.filter(isChannelRef).map((c) => ({ ...c })) : [];
  return out;
}
const isChannelRef = (c) => !!c && typeof c === 'object' && typeof c.device === 'string' && typeof c.channel === 'string' && !!c.device && !!c.channel;
export const normalizeFunctions = (list) => list.filter((f) => f && typeof f === 'object').map(normalizeFunction);

export const newFunction = (id, type, extra = {}) => ({ id, name: '', type, number: '', description: '', groupAddresses: [], ...extra });

export function walkFunctions(buildings, fn) {
  const rec = (list, path) => {
    for (const s of list ?? []) {
      const p = [...path, s];
      for (const f of s.functions ?? []) fn(f, s, p);
      rec(s.spaces, p);
    }
  };
  rec(buildings?.spaces, []);
}
export function findFunction(buildings, id) {
  let hit = null;
  if (id == null) return null;
  walkFunctions(buildings, (f, space, path) => { if (!hit && f.id === id) hit = { func: f, space, path, index: space.functions.indexOf(f) }; });
  return hit;
}
export function listFunctions(buildings) {
  const out = [];
  walkFunctions(buildings, (f, space, path) => out.push({ ...f, space: space.id, path: path.map((s) => s.id) }));
  return out;
}
export function functionView(buildings, id) {
  const hit = findFunction(buildings, id);
  return hit ? { ...hit.func, space: hit.space.id, path: hit.path.map((s) => s.id) } : null;
}
export const isElementId = (id) => typeof id === 'string' && /^[A-Za-z0-9_-]{6,32}$/.test(id);
export const ROLE_MAX = 255;

export function functionsOfGa(buildings, ga) {
  const out = [];
  walkFunctions(buildings, (f, space) => { for (const r of f.groupAddresses ?? []) if (r.ga === ga) out.push({ func: f, space, role: r.role ?? null }); });
  return out;
}
export function functionsByGa(buildings) {
  const map = new Map();
  walkFunctions(buildings, (f, space) => {
    for (const r of f.groupAddresses ?? []) {
      const list = map.get(r.ga);
      const hit = { func: f, space, role: r.role ?? null };
      if (list) list.push(hit); else map.set(r.ga, [hit]);
    }
  });
  return map;
}
export function removeFunctionRefsTo(buildings, gaIds) {
  const removed = [];
  walkFunctions(buildings, (f) => {
    const keep = [];
    for (const r of f.groupAddresses ?? []) (gaIds.has(r.ga) ? removed.push({ func: f.id, ...r }) : keep.push(r));
    if (keep.length !== (f.groupAddresses ?? []).length) f.groupAddresses = keep;
  });
  return removed;
}
export function danglingRefs(buildings, gaIds) {
  let n = 0;
  walkFunctions(buildings, (f) => { for (const r of f.groupAddresses ?? []) if (!gaIds.has(r.ga)) n++; });
  return n;
}

export const channelsOfFunction = (f) => f?.channels ?? [];
export function functionsOfChannel(buildings, device, channel) {
  const out = [];
  walkFunctions(buildings, (f, space) => { if (channelsOfFunction(f).some((c) => c.device === device && c.channel === channel)) out.push({ func: f, space }); });
  return out;
}
export function removeChannelRefs(buildings, device, channel = null) {
  let n = 0;
  walkFunctions(buildings, (f) => {
    if (!f.channels?.length) return;
    const keep = f.channels.filter((c) => !(c.device === device && (channel === null || c.channel === channel)));
    n += f.channels.length - keep.length;
    if (keep.length !== f.channels.length) f.channels = keep;
  });
  return n;
}
export function cleanChannelRefs(buildings, devices = []) {
  const ids = new Set(devices.map((d) => d.id));
  walkFunctions(buildings, (f) => {
    if (f.channels?.length && f.channels.some((c) => !ids.has(c.device))) f.channels = f.channels.filter((c) => ids.has(c.device));
  });
}

export const FUNCTION_SPACE_TYPES = ['building', 'buildingPart', 'floor', 'room', 'stairway', 'corridor'];
export const canHoldFunctions = (type) => FUNCTION_SPACE_TYPES.includes(type);

export const emptyTrades = () => ({ trades: [] });

function normalizeTrade(t) {
  const out = { ...t };
  for (const k of ['name', 'number', 'description']) if (typeof out[k] !== 'string') out[k] = '';
  out.trades = Array.isArray(t.trades) ? t.trades.filter((c) => c && typeof c === 'object').map(normalizeTrade) : [];
  out.devices = Array.isArray(t.devices) ? t.devices.filter((d) => typeof d === 'string') : [];
  return out;
}
export function normalizeTrades(trades) {
  const list = trades && Array.isArray(trades.trades) ? trades.trades : [];
  return { ...(trades && typeof trades === 'object' ? trades : {}), trades: list.filter((t) => t && typeof t === 'object').map(normalizeTrade) };
}
export function walkTrades(trades, fn) {
  const visit = (list, parent, depth) => { for (const t of list ?? []) { fn(t, parent, depth); visit(t.trades, t, depth + 1); } };
  visit(trades?.trades, null, 0);
}
export function findTrade(trades, id) {
  const search = (list, parent, path) => {
    for (const t of list ?? []) {
      const p = [...path, t];
      if (t.id === id) return { trade: t, parent, path: p };
      const r = search(t.trades, t, p);
      if (r) return r;
    }
    return null;
  };
  return id == null ? null : search(trades?.trades, null, []);
}
export function tradeSubtreeIds(trade) {
  const ids = [];
  const visit = (t) => { ids.push(t.id); for (const c of t.trades ?? []) visit(c); };
  visit(trade);
  return ids;
}
export function tradeOfDevice(trades, dev) {
  let hit = null;
  walkTrades(trades, (t) => { if (!hit && t.devices?.includes(dev)) hit = t; });
  return hit;
}
export function cleanTradeDevices(trades, devices = []) {
  const ids = new Set(devices.map((d) => d.id));
  const seen = new Set();
  const rec = (list) => list.map((t) => {
    const devs = (t.devices ?? []).filter((d) => ids.has(d) && !seen.has(d) && seen.add(d));
    return { ...t, devices: devs, trades: rec(t.trades ?? []) };
  });
  return { ...trades, trades: rec(trades?.trades ?? []) };
}

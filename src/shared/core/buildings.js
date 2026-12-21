import { N_, format } from './i18n.js';
import { SPACE_TYPES, spaceType } from './space-types.js';
import { normalizeFunctions } from './functions.js';
import { etsCaps } from './schema-caps.js';
import { findLine, firstLine, deviceLine } from './topology.js';

export { SPACE_TYPES, spaceType };
const ROOT_IN = N_('der Wurzel „Gebäude“');

export const CHILD_TYPES = {
  '': ['building'],
  building: ['buildingPart', 'floor', 'stairway', 'room', 'corridor'],
  buildingPart: ['buildingPart', 'floor', 'stairway', 'room', 'corridor'],
  floor: ['buildingPart', 'room', 'corridor'],
  room: ['cabinet'],
  stairway: ['cabinet'],
  corridor: ['cabinet'],
  cabinet: [],
};

export const DEVICE_TYPES = ['room', 'stairway', 'corridor', 'cabinet'];
export const USAGE_TYPES = ['room', 'stairway', 'corridor'];

export const USAGES = [
  { key: '', label: '-' },
  { key: 'storeroom', label: N_('Abstellraum') },
  { key: 'dressingroom', label: N_('Ankleide') },
  { key: 'bathroom', label: N_('Badezimmer') },
  { key: 'balcony', label: N_('Balkon') },
  { key: 'meetingroom', label: N_('Besprechungsraum') },
  { key: 'office', label: N_('Büro') },
  { key: 'hall', label: N_('Diele') },
  { key: 'entrance', label: N_('Eingangsbereich') },
  { key: 'diningroom', label: N_('Esszimmer') },
  { key: 'fitness', label: N_('Fitnessraum') },
  { key: 'corridor', label: N_('Flur') },
  { key: 'garage', label: N_('Garage') },
  { key: 'garden', label: N_('Garten') },
  { key: 'utility', label: N_('Hauswirtschaftsraum') },
  { key: 'hometheater', label: N_('Heimkino') },
  { key: 'nursery', label: N_('Kinderzimmer') },
  { key: 'kitchen', label: N_('Küche') },
  { key: 'mediaroom', label: N_('Medienzimmer') },
  { key: 'parking', label: N_('Parkplatz') },
  { key: 'pool', label: N_('Pool') },
  { key: 'bedroom', label: N_('Schlafzimmer') },
  { key: 'technical', label: N_('Technikraum') },
  { key: 'terrace', label: N_('Terrasse') },
  { key: 'toilet', label: N_('Toilette') },
  { key: 'staircase', label: N_('Treppenhaus') },
  { key: 'wellness', label: N_('Wellness') },
  { key: 'livingroom', label: N_('Wohnzimmer') },
];

export const SPACE_USAGE_OF = {
  'SU-1': 'kitchen', 'SU-2': 'bedroom', 'SU-3': 'staircase', 'SU-4': 'livingroom', 'SU-5': 'diningroom', 'SU-6': 'nursery', 'SU-7': 'bathroom',
  'SU-8': 'hall', 'SU-9': 'corridor', 'SU-10': 'utility', 'SU-11': 'office', 'SU-12': 'meetingroom', 'SU-13': 'garage', 'SU-14': 'terrace',
  'SU-15': 'garden', 'SU-16': 'parking', 'SU-17': 'storeroom', 'SU-18': 'pool', 'SU-19': 'wellness', 'SU-20': 'toilet', 'SU-21': 'technical',
  'SU-22': 'dressingroom', 'SU-23': 'fitness', 'SU-24': 'mediaroom', 'SU-25': 'hometheater', 'SU-26': 'entrance', 'SU-27': 'balcony',
};
export const usageSuNumber = (key) => { const id = Object.keys(SPACE_USAGE_OF).find((k) => SPACE_USAGE_OF[k] === key); return id ? Number(id.slice(3)) : null; };
export function usageWriteState(key, schema) {
  const su = usageSuNumber(key);
  return su === null || su <= etsCaps(schema).maxSpaceUsage ? 'ok' : 'none';
}

export const isSpaceType = (key) => !!spaceType(key);
export const isUsage = (key) => USAGES.some((u) => u.key === key);
export const usageLabel = (key) => USAGES.find((u) => u.key === key)?.label ?? '';
export const hasUsage = (type) => USAGE_TYPES.includes(type);
export const canHoldDevices = (type) => DEVICE_TYPES.includes(type);
export const canContain = (parentType, childType) => (CHILD_TYPES[parentType ?? ''] ?? []).includes(childType);

export const typeOne = (type, tr = format) => tr(spaceType(type)?.one ?? N_('Ein Ort vom Typ „{type}“'), { type });
export const typeIn = (type, tr = format) => tr(type ? spaceType(type)?.in ?? N_('einem Ort vom Typ „{type}“') : ROOT_IN, { type });

export const newSpace = (id, type, extra = {}, tr = (s) => s) => ({
  id, type, name: spaceType(type)?.defaultName ? tr(spaceType(type).defaultName) : '', number: '', description: '', usage: '', spaces: [], ...extra,
});

export const emptyBuildings = () => ({ spaces: [] });

function normalizeSpace(s) {
  const out = { ...newSpace(s.id, s.type), ...s };
  for (const k of ['name', 'number', 'description', 'usage']) if (typeof out[k] !== 'string') out[k] = k === 'name' ? spaceType(out.type)?.defaultName ?? '' : '';
  if (!hasUsage(out.type) && isSpaceType(out.type)) out.usage = '';
  out.spaces = Array.isArray(s.spaces) ? s.spaces.filter((c) => c && typeof c === 'object').map(normalizeSpace) : [];
  if (s.functions !== undefined) out.functions = Array.isArray(s.functions) ? normalizeFunctions(s.functions) : [];
  return out;
}

export function normalizeBuildings(buildings) {
  const list = buildings && Array.isArray(buildings.spaces) ? buildings.spaces : [];
  return { ...(buildings && typeof buildings === 'object' ? buildings : {}), spaces: list.filter((s) => s && typeof s === 'object').map(normalizeSpace) };
}

export function walk(buildings, fn) {
  const visit = (list, parent, depth) => {
    for (const s of list) { fn(s, parent, depth); visit(s.spaces ?? [], s, depth + 1); }
  };
  visit(buildings?.spaces ?? [], null, 0);
}

export function findSpace(buildings, id) {
  const search = (list, parent, path) => {
    for (const s of list) {
      const p = [...path, s];
      if (s.id === id) return { space: s, parent, path: p };
      const r = search(s.spaces ?? [], s, p);
      if (r) return r;
    }
    return null;
  };
  return id == null ? null : search(buildings?.spaces ?? [], null, []);
}

export function subtreeIds(space) {
  const ids = [];
  const visit = (s) => { ids.push(s.id); for (const c of s.spaces ?? []) visit(c); };
  visit(space);
  return ids;
}

export function allIds(buildings) {
  const ids = new Set();
  walk(buildings, (s) => ids.add(s.id));
  return ids;
}

export function devicesIn(buildings, devices, id, { deep = false } = {}) {
  const found = findSpace(buildings, id);
  if (!found) return [];
  const ids = new Set(deep ? subtreeIds(found.space) : [id]);
  return devices.filter((d) => d.space != null && ids.has(d.space));
}

export function cleanDeviceSpaces(buildings, devices = []) {
  const ids = allIds(buildings);
  return devices.map((d) => {
    if (d.space === undefined || ids.has(d.space)) return d;
    const { space, ...rest } = d;
    return rest;
  });
}

export const isLineRef = (v) => typeof v === 'string' && /^\d{1,2}\.\d{1,2}$/.test(v) && v.split('.').every((n) => +n <= 15);

export function effectiveLine(buildings, id) {
  const path = findSpace(buildings, id)?.path ?? [];
  for (let i = path.length - 1; i >= 0; i--) if (isLineRef(path[i].line)) return { line: path[i].line, from: path[i].id };
  return { line: null, from: null };
}

export function lineForDevice(topology, buildings, space) {
  if (space) {
    const { line } = effectiveLine(buildings, space);
    if (line && findLine(topology, line)) return line;
  }
  return firstLine(topology);
}

export function spaceLine(topology, buildings, space) {
  if (!space) return null;
  const { line } = effectiveLine(buildings, space);
  return line && findLine(topology, line) ? line : null;
}

export function lineForCopy(topology, buildings, original, targetSpace) {
  return spaceLine(topology, buildings, targetSpace) ?? deviceLine(original) ?? lineForDevice(topology, buildings, targetSpace);
}

export function remapSpaceLines(buildings, map) {
  const changed = [];
  walk(buildings, (s) => {
    if (typeof s.line !== 'string') return;
    const to = map(s.line);
    if (to === s.line || to === undefined) return;
    if (to === null) delete s.line; else s.line = to;
    changed.push(s.id);
  });
  return changed;
}

export const spaceLabel = (space, tr = format) => space?.name || (spaceType(space?.type)?.defaultName ? tr(spaceType(space.type).defaultName) : '');

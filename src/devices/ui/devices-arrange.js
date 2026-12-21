import { t, N_ } from '../../shared/ui/i18n.js';
import { NATURAL } from '../../shared/ui/collator.js';
import { tileInfo, placePaths } from './devices-model.js';
import { reachState, ipOf } from './reachability.js';

export const GROUP_DEFAULT = 'none';
export const SORT_DEFAULT = { key: 'name', dir: 1 };
const GROUP_BASE = [['none', N_('Keine')], ['app', N_('Applikation')]];
const GROUP_PROJECT = [['topology', N_('Topologie')], ['room', N_('Raum')]];
export const GROUPS = (mode) => [...GROUP_BASE, ...(mode === 'project' ? GROUP_PROJECT : [])].map(([value, label]) => ({ value, label: t(label) }));
export const isGroup = (mode, v) => GROUPS(mode).some((s) => s.value === v);

const F_REACH = { key: 'reach', icon: 'check-network-outline', label: N_('Erreichbarkeit'), options: [['ok', N_('Erreichbar'), 'check-network-outline'], ['down', N_('Keine Antwort'), 'close-network-outline'], ['none', N_('Nicht geprüft'), 'help-network-outline']] };
const F_SEEN = { key: 'seen', icon: 'radar', label: N_('Gefunden'), options: [['yes', N_('Gerade gefunden'), 'radar'], ['no', N_('Nicht gefunden'), 'magnify-close']] };
const F_WAYS = { key: 'ways', icon: 'lan-connect', label: N_('Weg'), multi: true, options: [['net', 'NET', 'lan-connect'], ['usb', 'USB', 'usb-port']] };
const F_PROJECT = { key: 'project', icon: 'home-city-outline', label: N_('Projekt'), options: [['in', N_('Im Projekt'), 'home-city-outline'], ['out', N_('Nicht im Projekt'), 'home-off-outline']] };
const F_FW = { key: 'fw', icon: 'package-variant-closed', label: N_('Firmware'), options: [['update', N_('Update verfügbar'), 'arrow-up-circle-outline'], ['current', N_('Aktuell'), 'check-circle-outline']] };
const F_APPS = { key: 'apps', icon: 'apps', label: N_('Applikation'), multi: true, dynamic: true };
const F_ROOMS = { key: 'rooms', icon: 'floor-plan', label: N_('Raum'), multi: true, dynamic: true };
const FILTER_SETS = { found: [F_WAYS, F_PROJECT, F_REACH, F_FW], manual: [F_SEEN, F_REACH, F_FW], project: [F_SEEN, F_REACH, F_FW, F_APPS, F_ROOMS] };
const tr = (x) => (x === 'NET' || x === 'USB' ? x : t(x));
export const FILTERS = (mode) => (FILTER_SETS[mode] ?? FILTER_SETS.found).map((f) => ({ ...f, label: t(f.label), options: (f.options ?? []).map(([value, label, icon]) => ({ value, label: tr(label), icon })) }));
export const noFilters = () => ({ reach: null, seen: null, ways: new Set(), project: null, fw: null, apps: new Set(), rooms: new Set() });
export const anyFilter = (f) => Boolean(f.reach || f.seen || f.project || f.fw || f.ways.size || f.apps.size || f.rooms.size);

const numOf = (text, parts) => {
  const m = String(text ?? '').split('.');
  if (m.length !== parts || !m.every((x) => /^\d+$/.test(x))) return null;
  return m.reduce((sum, x) => sum * 256 + Number(x), 0);
};

export function factsOf(node, state = {}) {
  const info = tileInfo(node, state);
  const live = node.found ?? node.live ?? null;
  const ip = ipOf(node);
  const pa = info.address ?? null;
  const paNum = pa ? numOf(pa, 3) : null;
  const reachAll = reachState(node, state, info.reachable).id;
  return {
    name: info.ownName ?? '', title: info.name ?? '', desc: live?.project?.description ?? '', type: info.art ?? null, version: info.version ?? null, pa, paNum, ip, ipNum: ip ? numOf(ip, 4) : null, rooms: placePaths(node),
    usbPort: live?.port?.path ?? (live?.usb ? t('Web Serial') : null),
    line: paNum !== null ? pa.split('.').slice(0, 2).join('.') : null, lineName: live?.project?.lineName ?? null,
    net: info.ways.some((w) => w.id === 'net'), usb: info.ways.some((w) => w.id === 'usb'),
    inProject: Boolean(live?.project), seen: Boolean(live?.sources?.some((s) => s !== 'project')),
    reachAll: reachAll === 'reachable' || reachAll === 'partial' ? 'ok' : reachAll === 'unreachable' ? 'down' : null,
    update: Boolean(node.update),
  };
}

export function filterNodes(nodes, state, f = noFilters()) {
  if (!anyFilter(f)) return nodes;
  return nodes.filter((n) => {
    const x = factsOf(n, state);
    if (f.reach && (x.reachAll ?? 'none') !== f.reach) return false;
    if (f.seen && x.seen !== (f.seen === 'yes')) return false;
    if (f.project && x.inProject !== (f.project === 'in')) return false;
    if (f.fw && x.update !== (f.fw === 'update')) return false;
    if (f.ways.size && !((f.ways.has('net') && x.net) || (f.ways.has('usb') && x.usb))) return false;
    if (f.apps.size && !f.apps.has(x.type)) return false;
    if (f.rooms.size && !x.rooms.some((r) => f.rooms.has(r))) return false;
    return true;
  });
}

export function sortValue(f, key) {
  switch (key) {
    case 'pa': return f.paNum;
    case 'ip': return f.ipNum;
    case 'desc': return f.desc || null;
    case 'app': return f.type;
    case 'version': return f.version;
    case 'room': return f.rooms.join(', ') || null;
    case 'usb': return f.usbPort;
    default: return f.name;
  }
}
const cmpValues = (a, b) => (typeof a === 'number' && typeof b === 'number' ? a - b : NATURAL.compare(String(a), String(b)));

export function arrange(nodes, state, group = GROUP_DEFAULT, sort = SORT_DEFAULT, { byTitle = false } = {}) {
  const rows = nodes.map((n) => ({ n, f: factsOf(n, state) }));
  const key = sort?.key ?? SORT_DEFAULT.key;
  const dir = sort?.dir === -1 ? -1 : 1;
  const nameOf = (f) => (byTitle ? f.title : f.name);
  for (const r of rows) r.v = byTitle && key === 'name' ? r.f.title : sortValue(r.f, key);
  const inner = (a, b) => {
    if (a.v === null || a.v === '' || b.v === null || b.v === '') return (a.v === null || a.v === '' ? 1 : 0) - (b.v === null || b.v === '' ? 1 : 0) || NATURAL.compare(nameOf(a.f), nameOf(b.f));
    return dir * cmpValues(a.v, b.v) || NATURAL.compare(nameOf(a.f), nameOf(b.f)) || NATURAL.compare(a.n.key, b.n.key);
  };
  const out = (list) => list.sort(inner).map((x) => x.n);
  if (group === 'none' || !group) return [{ key: 'all', title: null, nodes: out(rows) }];
  const groups = new Map();
  const put = (key, title, order, row) => { if (!groups.has(key)) groups.set(key, { key, title, order, rows: [] }); groups.get(key).rows.push(row); };
  for (const r of rows) {
    if (group === 'topology') {
      if (r.f.line === null) { put('none', t('Ohne Physikalische Adresse'), [1], r); continue; }
      const [a, l] = r.f.line.split('.').map(Number);
      const name = rows.find((x) => x.f.line === r.f.line && x.f.lineName)?.f.lineName ?? null;
      put(`line:${r.f.line}`, name ? `${r.f.line} ${name}` : r.f.line, [0, a, l], r);
    } else if (group === 'room') {
      if (!r.f.rooms.length) { put('none', t('Ohne Raum'), [1, ''], r); continue; }
      for (const p of new Set(r.f.rooms)) put(`room:${p}`, p, [0, p], r);
    } else if (r.f.type) put(`app:${r.f.type}`, r.f.type, [0, r.f.type], r);
    else put('none', t('Ohne Applikation'), [1, ''], r);
  }
  const cmpOrder = (x, y) => {
    for (let i = 0; i < Math.max(x.length, y.length); i++) {
      const a = x[i]; const b = y[i];
      if (a === b) continue;
      if (typeof a === 'number' && typeof b === 'number') return a - b;
      return NATURAL.compare(String(a ?? ''), String(b ?? ''));
    }
    return 0;
  };
  return [...groups.values()].sort((a, b) => cmpOrder(a.order, b.order)).map((g) => ({ key: g.key, title: g.title, nodes: out(g.rows) }));
}

export function choices(nodes, state) {
  const apps = new Set();
  const rooms = new Set();
  for (const n of nodes) {
    const f = factsOf(n, state);
    if (f.type) apps.add(f.type);
    for (const r of f.rooms) rooms.add(r);
  }
  return { apps: [...apps].sort(NATURAL.compare), rooms: [...rooms].sort(NATURAL.compare) };
}

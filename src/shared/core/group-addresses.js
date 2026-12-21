import { N_, NP_ } from './i18n.js';
import { effectiveCom, comRef, comFunctionText } from './com-settings.js';
import { isFree, normalizeFree, freeWalk, freeFind, freeSubtreeIds, freeRangeText } from './group-free.js';
import { objectSizeBits, dptParts, dptNumber } from './dpt.js';
import { fmt } from './logic.js';

export const GA_STYLES = ['ThreeLevel', 'TwoLevel', 'Free'];
export const GA_TWO_MAX = 2047;
export const gaStyleOf = (tree) => (GA_STYLES.includes(tree?.style) ? tree.style : 'ThreeLevel');
export const gaSubMax = (tree) => (gaStyleOf(tree) === 'TwoLevel' ? GA_TWO_MAX : GA_LEVELS.ga.max);
export const gaNumber = (main, middle, node) => (main.address << 11) | (middle ? middle.address << 8 : 0) | node.address;

export const GA_LEVELS = {
  main: { max: 31, defaultName: N_('Neue Hauptgruppe'), label: N_('Hauptgruppe'), noun: NP_('im Satz', 'Hauptgruppe') },
  middle: { max: 7, defaultName: N_('Neue Mittelgruppe'), label: N_('Mittelgruppe'), noun: NP_('im Satz', 'Mittelgruppe') },
  ga: { max: 255, defaultName: N_('Neue Gruppenadresse'), label: N_('Gruppenadresse'), noun: NP_('im Satz', 'Gruppenadresse') },
};
export const SECURITY = ['auto', 'on', 'off'];
export const parentalSecurity = (ancestors = []) => ancestors.find((a) => a?.security && a.security !== 'auto')?.security ?? 'auto';
export const gaSecurity = (node, ancestors = []) => { const p = parentalSecurity(ancestors); return p !== 'auto' ? p : node?.security ?? 'auto'; };
export const canSetSecurity = (ancestors = []) => parentalSecurity(ancestors) === 'auto';
export const DPT_RE = /^(DPT-\d{1,5}|DPST-\d{1,5}-\d{1,5})$/;
export const COM_KEY_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,199}$/;

export const emptyGroupAddresses = () => ({ mains: [] });

export const gaText = (...parts) => parts.filter((x) => x !== undefined && x !== null).join('/');

const objs = (list) => (Array.isArray(list) ? list.filter((x) => x && typeof x === 'object') : []);

export function normalizeGroupAddresses(tree) {
  const t = tree && typeof tree === 'object' && !Array.isArray(tree) ? tree : {};
  if (isFree(t)) return { ...normalizeFree(t), mains: objs(t.mains).map((m) => ({ ...m })) };
  return {
    ...t,
    mains: objs(t.mains).map((m) => ({
      ...m,
      middles: objs(m.middles).map((mi) => ({ ...mi, addresses: objs(mi.addresses).map((g) => ({ ...g })) })),
      ...(gaStyleOf(t) === 'TwoLevel' && { addresses: objs(m.addresses).map((g) => ({ ...g })) }),
    })),
  };
}

export function walkGa(tree, fn) {
  if (isFree(tree)) { freeWalk(tree, (n, kind, chain) => fn(n, kind, null, null, chain)); return; }
  for (const m of tree?.mains ?? []) {
    fn(m, 'main', m, null);
    for (const mi of m.middles ?? []) {
      fn(mi, 'middle', m, mi);
      for (const g of mi.addresses ?? []) fn(g, 'ga', m, mi);
    }
    for (const g of m.addresses ?? []) fn(g, 'ga', m, null);
  }
}

const dptIndex = new WeakMap();
export function dptById(list, id) {
  if (!Array.isArray(list)) return undefined;
  let e = dptIndex.get(list);
  if (!e || e.length !== list.length) {
    const map = new Map();
    for (const x of list) if (!map.has(x.id)) map.set(x.id, x);
    e = { length: list.length, map };
    dptIndex.set(list, e);
  }
  return e.map.get(id);
}

export function dptText(dpts, dpt, { withNumber = false } = {}) {
  if (typeof dpt !== 'string' || !dpt.trim()) return '';
  return dpt.trim().split(/\s+/).map((id) => {
    const x = dptById(dpts, id);
    const p = dptParts(id);
    const number = x?.number ?? (p ? dptNumber(p[0], p[1]) : id);
    const text = x?.text && x.text !== number ? x.text : '';
    const shown = p?.length === 1 ? `${number}.*` : number;
    if (!withNumber) return text || shown;
    return `${shown}${text ? ` ${text}` : ''}`;
  }).join(', ');
}

export function gaOf(tree, id) {
  if (id == null) return null;
  if (isFree(tree)) {
    const f = freeFind(tree, id);
    return f && { level: f.kind, node: f.node, main: null, middle: null, chain: f.chain, parent: f.parent, text: f.text };
  }
  const hit = (node, level, main, middle) => {
    const text = level === 'main' ? gaText(main.address) : level === 'middle' ? gaText(main.address, middle.address) : gaText(main.address, middle?.address, node.address);
    return { level, node, main, middle: level === 'main' ? null : middle, text };
  };
  for (const m of tree?.mains ?? []) {
    if (m.id === id) return hit(m, 'main', m, null);
    for (const mi of m.middles ?? []) {
      if (mi.id === id) return hit(mi, 'middle', m, mi);
      for (const g of mi.addresses ?? []) if (g.id === id) return hit(g, 'ga', m, mi);
    }
    for (const g of m.addresses ?? []) if (g.id === id) return hit(g, 'ga', m, null);
  }
  return null;
}

export function unfilteredSource(level, main, middle, chain) {
  const above = level === 'ga' ? [middle && { level: 'middle', node: middle, text: gaText(main.address, middle.address) }, main && { level: 'main', node: main, text: gaText(main.address) }]
    : level === 'middle' ? [main && { level: 'main', node: main, text: gaText(main.address) }] : [];
  const ranges = [...(chain ?? [])].reverse().map((r) => ({ level: 'range', node: r, text: freeRangeText(r) }));
  return [...above, ...ranges].find((x) => x && x.node.unfiltered) ?? null;
}

export function inheritedUnfiltered(tree, id) {
  const f = gaOf(tree, id);
  return f ? unfilteredSource(f.level, f.main, f.level === 'ga' ? f.middle : f.level === 'middle' ? f.middle : null, f.chain) : null;
}

export function gaSubtreeIds(node) {
  if (node.ranges) return freeSubtreeIds(node);
  const ids = [node.id];
  for (const mi of node.middles ?? []) ids.push(...gaSubtreeIds(mi));
  for (const g of node.addresses ?? []) ids.push(g.id);
  return ids;
}

export function allGaIds(tree) {
  const ids = new Set();
  walkGa(tree, (n) => ids.add(n.id));
  return ids;
}

export function nextFree(list, lo, hi, skip) {
  const used = new Set((list ?? []).map((x) => x.address));
  for (let a = lo; a <= hi; a++) if (!used.has(a) && !skip?.(a)) return a;
  return null;
}

export function pasteAddresses(sources, used, { count = 1, mode = 'fill', start = 0, offset = 0, max = 255, skip = null } = {}) {
  const taken = new Set(used);
  const high = [...taken].reduce((a, x) => Math.max(a, x), -1);
  const out = [];
  const free = (from) => { for (let a = Math.max(0, from); a <= max; a++) if (!taken.has(a) && !skip?.(a)) return a; return null; };
  for (let k = 0; k < count; k++) {
    for (const src of sources) {
      const from = mode === 'append' ? high + 1 : mode === 'start' ? start : mode === 'offset' ? src + offset * (k + 1) : 0;
      if (mode === 'offset' && from < 0) return { error: 'offset' };
      const a = free(from);
      if (a === null) return { error: 'full' };
      taken.add(a);
      out.push(a);
    }
  }
  return out;
}

export const ALLOCATE_MODES = ['fill', 'append', 'start'];
const FULL_TEXT = N_('Mittelgruppe {address} hat keine freie Gruppenadresse mehr.');
const byAddress = (list) => list.sort((x, y) => x.address - y.address);
const lowest = (list) => (list ?? []).reduce((a, x) => (!a || x.address < a.address ? x : a), null);

export function allocateGroupAddresses(tree, count, { middle = null, mode = 'fill', start = 0, newId, names = [], dpts = [], t = (s) => s } = {}) {
  if (!Number.isInteger(count) || count < 0) throw new Error('allocateGroupAddresses: count ungültig');
  if (!ALLOCATE_MODES.includes(mode)) throw new Error(`allocateGroupAddresses: mode ${mode} unbekannt`);
  if (count === 0) return { created: [], groups: [] };
  if (gaStyleOf(tree) === 'TwoLevel') return allocateTwoLevel(tree, count, { main: middle, mode, start, newId, names, dpts, t });
  let main = null;
  let mid = null;
  if (middle !== null && middle !== undefined) {
    const hit = gaOf(tree, middle);
    if (!hit || hit.level !== 'middle') return { error: { code: 'middle', text: N_('Mittelgruppe nicht gefunden.'), params: null } };
    main = hit.main;
    mid = hit.node;
  } else {
    for (const m of [...(tree.mains ?? [])].sort((a, b) => a.address - b.address)) {
      const mi = lowest(m.middles);
      if (mi) { main = m; mid = mi; break; }
    }
  }
  const newMain = !mid && !lowest(tree.mains);
  if (!mid) main = newMain ? null : lowest(tree.mains);
  const mainAddress = main ? main.address : 0;
  const midAddress = mid ? mid.address : nextFree(main?.middles, 0, GA_LEVELS.middle.max);
  const zero = mainAddress === 0 && midAddress === 0;
  const used = new Set((mid?.addresses ?? []).map((g) => g.address));
  const high = (mid?.addresses ?? []).reduce((a, g) => Math.max(a, g.address), -1);
  const from = mode === 'append' ? high + 1 : mode === 'start' ? start : 0;
  const addresses = [];
  for (let a = Math.max(0, from); a <= GA_LEVELS.ga.max && addresses.length < count; a++) if (!used.has(a) && !(zero && a === 0)) addresses.push(a);
  if (addresses.length < count) return { error: { code: 'full', text: FULL_TEXT, params: { address: gaText(mainAddress, midAddress) } } };

  const ids = allGaIds(tree);
  const fresh = () => { let id; do id = newId(); while (ids.has(id)); ids.add(id); return id; };
  const groups = [];
  tree.mains ??= [];
  if (!main) {
    main = { id: fresh(), address: 0, name: t(GA_LEVELS.main.defaultName), middles: [] };
    tree.mains.push(main);
    byAddress(tree.mains);
    groups.push(main);
  }
  if (!mid) {
    mid = { id: fresh(), address: midAddress, name: t(GA_LEVELS.middle.defaultName), addresses: [] };
    (main.middles ??= []).push(mid);
    byAddress(main.middles);
    groups.push(mid);
  }
  mid.addresses ??= [];
  const created = addresses.map((address, i) => {
    const node = { id: fresh(), address, name: typeof names[i] === 'string' && names[i].trim() ? names[i] : t(GA_LEVELS.ga.defaultName) };
    if (typeof dpts[i] === 'string' && dpts[i]) node.dpt = dpts[i];
    mid.addresses.push(node);
    return { node, main, middle: mid, text: gaText(main.address, mid.address, address) };
  });
  byAddress(mid.addresses);
  return { created, groups };
}

const FULL_TEXT_TWO = N_('Hauptgruppe {address} hat keine freie Gruppenadresse mehr.');
function allocateTwoLevel(tree, count, { main: target, mode, start, newId, names, dpts, t }) {
  let main = null;
  if (target !== null && target !== undefined) {
    const hit = gaOf(tree, target);
    if (!hit || hit.level !== 'main') return { error: { code: 'middle', text: N_('Hauptgruppe nicht gefunden.'), params: null } };
    main = hit.node;
  } else main = lowest(tree.mains);
  const mainAddress = main ? main.address : 0;
  const used = new Set((main?.addresses ?? []).map((g) => g.address));
  const high = (main?.addresses ?? []).reduce((a, g) => Math.max(a, g.address), -1);
  const from = mode === 'append' ? high + 1 : mode === 'start' ? start : 0;
  const addresses = [];
  for (let a = Math.max(0, from); a <= GA_TWO_MAX && addresses.length < count; a++) if (!used.has(a) && !(mainAddress === 0 && a === 0)) addresses.push(a);
  if (addresses.length < count) return { error: { code: 'full', text: FULL_TEXT_TWO, params: { address: gaText(mainAddress) } } };
  const ids = allGaIds(tree);
  const fresh = () => { let id; do id = newId(); while (ids.has(id)); ids.add(id); return id; };
  const groups = [];
  tree.mains ??= [];
  if (!main) {
    main = { id: fresh(), address: 0, name: t(GA_LEVELS.main.defaultName), middles: [], addresses: [] };
    tree.mains.push(main);
    byAddress(tree.mains);
    groups.push(main);
  }
  main.addresses ??= [];
  const created = addresses.map((address, i) => {
    const node = { id: fresh(), address, name: typeof names[i] === 'string' && names[i].trim() ? names[i] : t(GA_LEVELS.ga.defaultName) };
    if (typeof dpts[i] === 'string' && dpts[i]) node.dpt = dpts[i];
    main.addresses.push(node);
    return { node, main, middle: null, text: gaText(main.address, address) };
  });
  byAddress(main.addresses);
  return { created, groups };
}

export function convertGaStyle(tree, to, { newId } = {}) {
  const from = gaStyleOf(tree);
  if (from === to) return { dropped: [] };
  if (from === 'Free' || to === 'Free' || !GA_STYLES.includes(to)) throw new Error(`convertGaStyle: ${from} → ${to} nicht möglich`);
  const dropped = [];
  if (to === 'TwoLevel') {
    for (const m of tree.mains ?? []) {
      const all = [...(m.addresses ?? [])];
      for (const mi of m.middles ?? []) {
        dropped.push(mi);
        for (const g of mi.addresses ?? []) all.push({ ...g, address: (mi.address << 8) | g.address });
      }
      m.addresses = byAddress(all);
      m.middles = [];
    }
    tree.style = 'TwoLevel';
    return { dropped };
  }
  const ids = allGaIds(tree);
  const fresh = () => { let id; do id = newId(); while (ids.has(id)); ids.add(id); return id; };
  for (const m of tree.mains ?? []) {
    m.middles ??= [];
    for (const g of m.addresses ?? []) {
      const sub = g.address;
      let mi = m.middles.find((x) => x.address === sub >> 8);
      if (!mi) { mi = { id: fresh(), address: sub >> 8, name: '', addresses: [] }; m.middles.push(mi); }
      mi.addresses.push({ ...g, address: sub & 0xff });
    }
    byAddress(m.middles);
    for (const mi of m.middles) byAddress(mi.addresses);
    delete m.addresses;
  }
  delete tree.style;
  return { dropped };
}

export function comKey(appId, comObjectId) {
  const pre = `${appId}_`;
  return typeof comObjectId === 'string' && comObjectId.startsWith(pre) && comObjectId.length > pre.length ? comObjectId.slice(pre.length) : null;
}

export function associations(project, gaId) {
  const out = [];
  for (const d of project?.devices ?? []) {
    for (const [com, list] of Object.entries(d.links ?? {})) if (Array.isArray(list) && list.includes(gaId)) out.push({ device: d.id, com });
  }
  return out;
}

export function associationIndex(project) {
  const index = new Map();
  for (const d of project?.devices ?? []) {
    for (const [com, list] of Object.entries(d.links ?? {})) {
      if (!Array.isArray(list)) continue;
      for (const id of new Set(list)) {
        if (!index.has(id)) index.set(id, []);
        index.get(id).push({ device: d.id, com });
      }
    }
  }
  return index;
}

export function associationRows(project, gaId, modelOf, links = associations(project, gaId)) {
  const out = [];
  for (const { device, com } of links) {
    const d = project.devices.find((x) => x.id === device);
    const gas = [...d.links[com]];
    const send = gas[0] === gaId;
    const m = modelOf(d);
    const vis = m?.visible.get(`_${com}`);
    const oid = `${d.appId}_${com}`;
    const found = vis?.com ?? (m ? Object.values(m.model.coms ?? {}).find((x) => x.oid === oid) : null);
    if (!found) { out.push({ device, com, send, gas, visible: false, address: d.address }); continue; }
    const c = effectiveCom(found, d.coms?.[comRef(d.appId, found.id)]);
    let text = c.text ?? '';
    if (m.texts?.has(com)) text = m.texts.get(com);
    else if (m.model && m.values) { try { text = fmt(m.model, m.values, text, found.tpr); } catch { } }
    let fn = c.fn ?? '';
    if (m.fns?.has(com)) fn = m.fns.get(com);
    else if (m.model && m.values) { try { fn = comFunctionText(m.model, m.values, found); } catch { } }
    out.push({
      device, com, number: c.number, text, fn, dpt: c.dpt ?? '', size: c.size ?? '', priority: c.prio ?? '',
      flags: { ...c.flags }, send, gas, visible: !!vis, address: d.address,
    });
  }
  out.sort((a, b) => compareDeviceAddress(a.address, b.address) || (a.number ?? Infinity) - (b.number ?? Infinity) || a.com.localeCompare(b.com));
  return out.map(({ address: _a, ...rest }) => rest);
}

export function gaLinkedBits(project, gaId, modelOf) {
  const links = associations(project, gaId);
  if (!links.length) return null;
  return associationRows(project, gaId, modelOf, links).map((r) => objectSizeBits(r.size)).find((b) => Number.isFinite(b) && b > 0) ?? null;
}

export function gaLinkedDpts(project, gaId, modelOf) {
  const links = associations(project, gaId);
  if (!links.length) return [];
  return associationRows(project, gaId, modelOf, links).map((r) => r.dpt).filter(Boolean);
}

export function gaLengths(project, modelOf, only = null) {
  const index = associationIndex(project);
  const out = {};
  if (!index.size) return out;
  const want = only === null || only === undefined ? null : new Set(only);
  if (want && !want.size) return out;
  walkGa(project?.groupAddresses, (n, level) => {
    if (level !== 'ga' || !index.has(n.id) || (want && !want.has(n.id))) return;
    const bits = associationRows(project, n.id, modelOf, index.get(n.id)).map((r) => objectSizeBits(r.size)).find((b) => Number.isFinite(b) && b > 0);
    if (bits) out[n.id] = bits;
  });
  return out;
}

export function linkedComIds(device) {
  const out = new Set();
  for (const [com, list] of Object.entries(device?.links ?? {})) if (Array.isArray(list) && list.length) out.add(`${device.appId}_${com}`);
  return out;
}

export function addLink(device, com, gaId, { send = false } = {}) {
  const cur = device.links?.[com] ?? [];
  if (cur.includes(gaId) && (!send || cur[0] === gaId)) return device.links;
  const list = cur.filter((x) => x !== gaId);
  if (send) list.unshift(gaId);
  else list.push(gaId);
  device.links = { ...(device.links ?? {}), [com]: list };
  return device.links;
}

export function removeLink(device, com, gaId) {
  const list = device.links?.[com];
  if (!Array.isArray(list) || !list.includes(gaId)) return false;
  const next = list.filter((x) => x !== gaId);
  if (next.length) device.links[com] = next;
  else delete device.links[com];
  if (!Object.keys(device.links).length) delete device.links;
  return true;
}

export function removeLinksTo(devices, ids) {
  const out = [];
  for (const d of devices ?? []) {
    for (const [com, list] of Object.entries(d.links ?? {})) {
      if (!Array.isArray(list)) continue;
      list.forEach((ga, index) => { if (ids.has(ga)) out.push({ device: d.id, com, ga, gas: [...list], index }); });
    }
  }
  for (const r of out) removeLink((devices ?? []).find((d) => d.id === r.device), r.com, r.ga);
  return out;
}

const addrKey = (a) => (typeof a === 'string' && /^\d+\.\d+\.\d+$/.test(a) ? a.split('.').map(Number) : [Infinity, Infinity, Infinity]);
export function compareDeviceAddress(a, b) {
  const x = addrKey(a);
  const y = addrKey(b);
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] < y[i] ? -1 : 1;
  return 0;
}

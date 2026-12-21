import { N_, NP_ } from './i18n.js';

export const FREE_MAX = 65535;
export const FREE_DEFAULT_SIZE = 256;
export const FREE_NAMES = { range: N_('Neuer Adressbereich'), ga: N_('Neue Gruppenadresse') };
export const FREE_LEVELS = { range: { label: N_('Gruppenbereich'), noun: NP_('im Satz', 'Gruppenbereich'), max: FREE_MAX } };

export class FreeError extends Error {
  constructor(status, text, params = null, extra = {}) {
    super(text);
    this.status = status;
    this.params = params;
    this.extra = extra;
  }
}
const fail = (status, text, params, extra) => { throw new FreeError(status, text, params, extra); };

export const FREE_TEXTS = {
  rangeInvalid: N_('Ungültiger Adressbereich (Start und Ende 0–{max}, Start höchstens gleich Ende).'),
  addressInvalid: N_('Ungültige Adresse der Gruppenadresse (1–{max}).'),
  noParent: N_('Gruppenadressen liegen in einem Gruppenbereich – bitte zuerst einen Gruppenbereich anlegen.'),
  outside: N_('Der Bereich {range} liegt nicht im übergeordneten Bereich {parent}.'),
  overlap: N_('Der Bereich {range} überlappt den Bereich „{other}“.'),
  gaOutside: N_('Die Adresse {address} liegt nicht im Adressbereich {range}.'),
  gaInChild: N_('Die Gruppenadresse liegt innerhalb eines anderen untergeordneten Adressbereichs.'),
  gaTaken: N_('Adresse {address} ist schon vergeben.'),
  notFree: N_('Die Position im Gruppenadressbereich ist nicht frei.'),
  noRoom: N_('Es ist kein freier Adressbereich mehr vorhanden.'),
  content: N_('Der Adressbereich enthält Elemente außerhalb des neuen Bereichs.'),
  childTarget: N_('Der Zielbereich ist ein untergeordneter Bereich eines Quell-Adressbereichs.'),
  gaInTarget: N_('Der Zielbereich enthält Gruppenadressen innerhalb von {range}.'),
};

export const isFree = (tree) => tree?.style === 'Free';
const list = (v) => (Array.isArray(v) ? v.filter((x) => x && typeof x === 'object') : []);
export const freeRoots = (tree) => list(tree?.ranges);

export function normalizeFree(tree) {
  const range = (r) => ({ ...r, ranges: list(r.ranges).map(range), addresses: list(r.addresses).map((g) => ({ ...g })) });
  return { ...tree, ranges: list(tree.ranges).map(range) };
}

export function freeWalk(tree, fn) {
  const rec = (r, chain) => {
    fn(r, 'range', chain);
    const inner = [...chain, r];
    for (const c of list(r.ranges)) rec(c, inner);
    for (const g of list(r.addresses)) fn(g, 'ga', inner);
  };
  for (const r of freeRoots(tree)) rec(r, []);
}

export const freeGaText = (g) => String(g.address);
export const freeRangeText = (r) => `${r.start}–${r.end}`;

export function freeFind(tree, id) {
  if (id == null) return null;
  const rec = (rs, chain) => {
    for (const r of rs) {
      if (r.id === id) return { kind: 'range', node: r, chain, parent: chain.at(-1) ?? null, siblings: rs, text: freeRangeText(r) };
      const inner = [...chain, r];
      const g = (r.addresses ?? []).find((x) => x.id === id);
      if (g) return { kind: 'ga', node: g, chain: inner, parent: r, siblings: r.addresses, text: freeGaText(g) };
      const hit = rec(r.ranges ?? [], inner);
      if (hit) return hit;
    }
    return null;
  };
  return rec(tree?.ranges ?? [], []);
}

export function freeSubtreeIds(node) {
  const ids = [node.id];
  for (const c of list(node.ranges)) ids.push(...freeSubtreeIds(c));
  for (const g of list(node.addresses)) ids.push(g.id);
  return ids;
}

export function freeAddresses(tree, node = null) {
  const out = [];
  freeWalk(tree, (n, kind, chain) => {
    if (kind === 'ga' && (!node || chain.includes(node))) out.push({ node: n, chain });
  });
  return out;
}

const bounds = (r) => [Number(r.start), Number(r.end)];
const inside = (r, outer) => r.start >= outer.start && r.end <= outer.end;
const overlaps = (a, b) => a.start <= b.end && b.start <= a.end;
const usedAddresses = (tree, except = null) => {
  const used = new Set();
  freeWalk(tree, (n, kind) => { if (kind === 'ga' && n !== except) used.add(n.address); });
  return used;
};
const inChild = (parent, a, except = null) => list(parent.ranges).some((c) => c !== except && a >= c.start && a <= c.end);

export const validRangeNumbers = (start, end) => Number.isInteger(start) && Number.isInteger(end) && start >= 0 && end <= FREE_MAX && start <= end;
export const validAddress = (a) => Number.isInteger(a) && a >= 1 && a <= FREE_MAX;

export function checkRange(tree, parent, start, end, except = null) {
  if (!validRangeNumbers(start, end)) fail(400, FREE_TEXTS.rangeInvalid, { max: FREE_MAX });
  const me = { start, end };
  const text = `${start}–${end}`;
  if (parent && !inside(me, parent)) fail(409, FREE_TEXTS.outside, { range: text, parent: freeRangeText(parent) }, { code: 'outside' });
  const sibs = parent ? list(parent.ranges) : freeRoots(tree);
  const hit = sibs.find((s) => s !== except && overlaps(me, s));
  if (hit) fail(409, FREE_TEXTS.overlap, { range: text, other: hit.name ?? freeRangeText(hit) }, { code: 'overlap' });
  if (parent) {
    const stray = list(parent.addresses).some((g) => g.address >= start && g.address <= end);
    if (stray) fail(409, FREE_TEXTS.gaInTarget, { range: text }, { code: 'gaInTarget' });
  }
}

export function checkAddress(tree, parent, a, except = null) {
  if (!validAddress(a)) fail(400, FREE_TEXTS.addressInvalid, { max: FREE_MAX });
  if (!parent) fail(409, FREE_TEXTS.noParent, null, { code: 'noParent' });
  if (a < parent.start || a > parent.end) fail(409, FREE_TEXTS.gaOutside, { address: a, range: freeRangeText(parent) }, { code: 'outside' });
  if (inChild(parent, a)) fail(409, FREE_TEXTS.gaInChild, null, { code: 'inChild' });
  if (usedAddresses(tree, except).has(a)) fail(409, FREE_TEXTS.gaTaken, { address: a }, { code: 'taken' });
}

export function suggestRange(tree, parent = null) {
  const lo = parent ? parent.start : 1;
  const hi = parent ? parent.end : FREE_MAX;
  const sibs = (parent ? list(parent.ranges) : freeRoots(tree)).map(bounds).sort((a, b) => a[0] - b[0]);
  const strays = parent ? list(parent.addresses).map((g) => g.address).sort((a, b) => a - b) : [];
  let from = lo;
  const blocked = [...sibs, ...strays.map((a) => [a, a])].sort((a, b) => a[0] - b[0]);
  for (const [s, e] of blocked) {
    if (s > from) break;
    if (e >= from) from = e + 1;
  }
  if (from > hi) return null;
  const next = blocked.find(([s]) => s >= from);
  const limit = Math.min(hi, next ? next[0] - 1 : hi, from + FREE_DEFAULT_SIZE - 1);
  return { start: from, end: limit };
}

export function suggestAddress(tree, parent, from = null, except = null) {
  if (!parent) return null;
  const used = usedAddresses(tree, except);
  for (let a = Math.max(from ?? parent.start, parent.start, 1); a <= Math.min(parent.end, FREE_MAX); a++) {
    if (!used.has(a) && !inChild(parent, a)) return a;
  }
  return null;
}

const sorted = (arr, node, key) => {
  const i = arr.findIndex((x) => x[key] > node[key]);
  if (i < 0) arr.push(node); else arr.splice(i, 0, node);
};

export function insertRange(tree, parent, node) {
  if (node.start === undefined) {
    const s = suggestRange(tree, parent);
    if (!s) fail(409, FREE_TEXTS.noRoom, null, { code: 'full' });
    node.start = s.start;
    node.end ??= s.end;
  }
  node.end ??= Math.min(parent ? parent.end : FREE_MAX, node.start + FREE_DEFAULT_SIZE - 1);
  checkRange(tree, parent, node.start, node.end);
  node.ranges ??= [];
  node.addresses ??= [];
  if (parent) sorted(parent.ranges ??= [], node, 'start');
  else sorted(tree.ranges ??= [], node, 'start');
  return node;
}

export function insertGa(tree, parent, node) {
  if (!parent) fail(409, FREE_TEXTS.noParent, null, { code: 'noParent' });
  if (node.address === undefined) {
    const a = suggestAddress(tree, parent);
    if (a === null) fail(409, FREE_TEXTS.notFree, null, { code: 'full' });
    node.address = a;
  }
  checkAddress(tree, parent, node.address);
  sorted(parent.addresses ??= [], node, 'address');
  return node;
}

export function resizeRange(tree, found, start, end) {
  const { node, parent } = found;
  checkRange(tree, parent, start, end, node);
  const me = { start, end };
  const fits = list(node.ranges).every((c) => inside(c, me)) && list(node.addresses).every((g) => g.address >= start && g.address <= end);
  if (!fits) fail(409, FREE_TEXTS.content, null, { code: 'content' });
  node.start = start;
  node.end = end;
  const sibs = found.siblings;
  sibs.splice(sibs.indexOf(node), 1);
  sorted(sibs, node, 'start');
}

export function renumberGa(tree, found, a) {
  checkAddress(tree, found.parent, a, found.node);
  found.node.address = a;
  const sibs = found.siblings;
  sibs.splice(sibs.indexOf(found.node), 1);
  sorted(sibs, found.node, 'address');
}

export function moveNode(tree, found, target) {
  const { node, kind } = found;
  if (kind === 'ga') {
    if (!target) fail(409, FREE_TEXTS.noParent, null, { code: 'noParent' });
    if (target === found.parent) return { moved: false };
    let a = node.address;
    try { checkAddress(tree, target, a, node); } catch (e) {
      if (!(e instanceof FreeError)) throw e;
      a = suggestAddress(tree, target, null, node);
      if (a === null) fail(409, FREE_TEXTS.notFree, null, { code: 'full' });
    }
    found.siblings.splice(found.siblings.indexOf(node), 1);
    node.address = a;
    sorted(target.addresses ??= [], node, 'address');
    return { moved: true, address: a };
  }
  if (target && freeSubtreeIds(node).includes(target.id)) fail(409, FREE_TEXTS.childTarget, null, { code: 'childTarget' });
  if (target === found.parent) return { moved: false };
  let shift = 0;
  try { checkRange(tree, target, node.start, node.end, node); } catch (e) {
    if (!(e instanceof FreeError)) throw e;
    const gap = findGap(tree, target, node.end - node.start, node);
    if (!gap) fail(409, FREE_TEXTS.noRoom, null, { code: 'full' });
    shift = gap.start - node.start;
    shiftRange(node, shift);
  }
  found.siblings.splice(found.siblings.indexOf(node), 1);
  if (target) sorted(target.ranges ??= [], node, 'start');
  else sorted(tree.ranges ??= [], node, 'start');
  return { moved: true, shift };
}

export function shiftRange(node, delta) {
  node.start += delta;
  node.end += delta;
  for (const g of node.addresses ?? []) g.address += delta;
  for (const c of node.ranges ?? []) shiftRange(c, delta);
}

export function findGap(tree, parent, width, except = null) {
  const lo = Math.max(parent ? parent.start : 0, 1);
  const hi = parent ? parent.end : FREE_MAX;
  const blocked = [
    ...(parent ? list(parent.ranges) : freeRoots(tree)).filter((r) => r !== except).map(bounds),
    ...(parent ? list(parent.addresses).map((g) => [g.address, g.address]) : []),
  ].sort((a, b) => a[0] - b[0]);
  let from = lo;
  for (const [s, e] of blocked) {
    if (s > from + width) break;
    if (e >= from) from = e + 1;
  }
  return from + width <= hi ? { start: from, end: from + width } : null;
}

export function removeNode(found) {
  found.siblings.splice(found.siblings.indexOf(found.node), 1);
}

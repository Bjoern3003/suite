import { canonical } from './device-history.js';
import { initialValues, restoreValues } from './logic.js';
import { importValue, sameParamValue } from './knxproj-values.js';
import { gaOf, gaStyleOf, gaSubMax, gaNumber, GA_LEVELS, allGaIds } from './group-addresses.js';
import { freeFind, insertRange, insertGa, FreeError, isFree } from './group-free.js';
import { walkFunctions, findFunction, removeChannelRefs } from './functions.js';

export function valueNormalizer(model) {
  if (!model?.params) return { values: (m) => m ?? {}, one: (ref, v) => v };
  let defaults = null;
  const defs = () => (defaults ??= initialValues(model));
  const typeOf = (ref) => model.types?.[model.params[ref]?.type];
  const one = (ref, v) => {
    if (v === undefined || !model.params[ref]) return v;
    const type = typeOf(ref);
    return sameParamValue(type, v, defs()[ref]) ? undefined : importValue(type, v);
  };
  const values = (map) => {
    let full;
    try { full = restoreValues(model, map ?? {}, { base: defs() }); } catch { return map ?? {}; }
    const out = {};
    for (const [k, v] of Object.entries(full)) { const n = one(k, v); if (n !== undefined) out[k] = n; }
    return out;
  };
  return { values, one };
}

export const refOfApp = (appId, ref) => typeof ref === 'string' && !!appId && ref.startsWith(`${appId}_`);

export class UndoNodeError extends Error {
  constructor(reason) { super(reason); this.reason = reason; }
}

const NODE_TEXTS = ['description', 'comment', 'dpt', 'security'];

export const childCount = (node) => (node?.middles?.length ?? 0) + (node?.addresses?.length ?? 0) + (node?.ranges?.length ?? 0);

export function describeNode(tree, id) {
  const f = gaOf(tree, id);
  if (!f) return null;
  const { level, node } = f;
  let parent = null;
  let siblings;
  if (isFree(tree)) {
    const x = freeFind(tree, id);
    parent = x.parent;
    siblings = x.siblings;
  } else if (level === 'main') {
    siblings = tree.mains;
  } else if (level === 'middle') {
    parent = f.main;
    siblings = f.main.middles;
  } else {
    parent = f.middle ?? f.main;
    siblings = parent.addresses;
  }
  const out = { level, parent: parent?.id ?? null };
  if (level === 'range') { out.start = node.start; out.end = node.end; } else out.address = node.address;
  if (level === 'ga') out.full = isFree(tree) ? node.address : gaNumber(f.main, f.middle, node);
  out.name = node.name;
  for (const k of NODE_TEXTS) if (node[k] !== undefined) out[k] = node[k];
  if (node.central) out.central = true;
  if (node.unfiltered !== undefined) out.passthrough = node.unfiltered;
  if (node.ets?.id) out.ets = node.ets.id;
  if (node.ets?.id && Number.isInteger(node.ets.puid)) out.etsPuid = node.ets.puid;
  out.index = siblings.indexOf(node);
  return out;
}

export const nodeSignature = (desc) => canonical(desc ? { ...desc, index: undefined, ets: undefined, etsPuid: undefined } : desc);

export function deletionOrder(tree, ids) {
  const rank = (id) => {
    const f = gaOf(tree, id);
    if (!f) return 0;
    if (f.level === 'ga') return 0;
    if (f.level === 'main') return 5000;
    if (f.level === 'middle') return 4000;
    return 1000 + (1000 - (f.chain?.length ?? 0));
  };
  return [...ids].sort((a, b) => rank(a) - rank(b));
}

export function createNode(tree, id, desc, { keepEts = false } = {}) {
  const bad = (why) => { throw new UndoNodeError(why); };
  if (allGaIds(tree).has(id)) bad('idTaken');
  const two = gaStyleOf(tree) === 'TwoLevel';
  const parentFound = desc.parent ? gaOf(tree, desc.parent) : null;
  if (desc.parent && !parentFound) bad('parentMissing');
  const extras = (node) => {
    for (const k of NODE_TEXTS) if (desc[k] !== undefined) node[k] = desc[k];
    if (desc.central) node.central = true;
    if (desc.passthrough !== undefined) node.unfiltered = desc.passthrough;
    if (keepEts && desc.ets) node.ets = { id: desc.ets, ...(Number.isInteger(desc.etsPuid) ? { puid: desc.etsPuid } : {}) };
    return node;
  };
  if (isFree(tree)) {
    if (tree.unmapped) bad('unmapped');
    try {
      if (desc.level === 'range') {
        if (parentFound && parentFound.level !== 'range') bad('parentLevel');
        return insertRange(tree, parentFound?.node ?? null, extras({ id, name: desc.name, start: desc.start, end: desc.end }));
      }
      if (desc.level === 'ga') {
        if (parentFound?.level !== 'range') bad('parentLevel');
        return insertGa(tree, parentFound.node, extras({ id, address: desc.address, name: desc.name }));
      }
      return bad('level');
    } catch (e) {
      if (e instanceof FreeError) bad('occupied');
      throw e;
    }
  }
  let list;
  let max;
  let zero = false;
  const extra = {};
  if (desc.level === 'main') {
    if (parentFound) bad('parentLevel');
    list = tree.mains;
    max = GA_LEVELS.main.max;
    extra.middles = [];
    if (two) extra.addresses = [];
  } else if (desc.level === 'middle') {
    if (two || parentFound?.level !== 'main') bad('parentLevel');
    list = parentFound.node.middles ??= [];
    max = GA_LEVELS.middle.max;
    extra.addresses = [];
  } else if (desc.level === 'ga') {
    if (!parentFound) bad('parentLevel');
    if (parentFound.level === 'main' && two) { list = parentFound.node.addresses ??= []; zero = parentFound.node.address === 0; }
    else if (parentFound.level === 'middle' && !two) { list = parentFound.node.addresses ??= []; zero = parentFound.main.address === 0 && parentFound.node.address === 0; }
    else bad('parentLevel');
    max = gaSubMax(tree);
  } else bad('level');
  if (!Number.isInteger(desc.address) || desc.address < 0 || desc.address > max) bad('range');
  if (zero && desc.address === 0) bad('zero');
  if (list.some((x) => x.address === desc.address)) bad('occupied');
  if (desc.level === 'ga' && desc.full !== undefined && desc.full !== gaNumber(parentFound.level === 'main' ? parentFound.node : parentFound.main, parentFound.level === 'main' ? null : parentFound.node, { address: desc.address })) bad('renumbered');
  const node = extras({ id, address: desc.address, name: desc.name });
  Object.assign(node, extra);
  list.push(node);
  list.sort((x, y) => x.address - y.address);
  return node;
}

export function removeNodeById(tree, id) {
  const f = gaOf(tree, id);
  if (!f) return false;
  let list;
  if (isFree(tree)) list = freeFind(tree, id).siblings;
  else if (f.level === 'main') list = tree.mains;
  else if (f.level === 'middle') list = f.main.middles;
  else list = (f.middle ?? f.main).addresses;
  list.splice(list.indexOf(f.node), 1);
  return true;
}

export function applyKeys(current, target, keys) {
  const has = (o, k) => !!o && Object.prototype.hasOwnProperty.call(o, k);
  const out = { ...(current ?? {}) };
  for (const k of keys) {
    if (has(target, k) && target[k] !== undefined) out[k] = JSON.parse(JSON.stringify(target[k])); else delete out[k];
  }
  return out;
}

export function channelRefsOf(buildings, dev) {
  const out = [];
  walkFunctions(buildings, (f) => {
    (f.channels ?? []).forEach((c, index) => { if (c.device === dev) out.push({ func: f.id, ...JSON.parse(JSON.stringify(c)), index }); });
  });
  return out;
}
const stripIndex = (list) => (list ?? []).map(({ index: _i, ...r }) => r);
export const sameChannelRefs = (a, b) => canonical(stripIndex(a)) === canonical(stripIndex(b));
export function restoreChannelRefs(buildings, dev, refs) {
  const list = refs ?? [];
  if (!list.every((r) => findFunction(buildings, r.func))) return false;
  removeChannelRefs(buildings, dev);
  for (const { func, index, ...c } of [...list].sort((a, b) => a.index - b.index)) {
    const f = findFunction(buildings, func).func;
    f.channels ??= [];
    f.channels.splice(Math.min(Number.isInteger(index) ? index : f.channels.length, f.channels.length), 0, c);
  }
  return true;
}

export function mergeReconstructGroups(list) {
  const createdIds = [];
  const touchedIds = [];
  const dptBefore = Object.create(null);
  for (const g of list ?? []) {
    for (const id of g?.createdIds ?? []) if (!createdIds.includes(id)) createdIds.push(id);
    for (const id of g?.touchedIds ?? []) if (!touchedIds.includes(id)) touchedIds.push(id);
    for (const [id, dpt] of Object.entries(g?.dptBefore ?? {})) if (!(id in dptBefore)) dptBefore[id] = dpt;
  }
  return { createdIds, touchedIds, dptBefore };
}

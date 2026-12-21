
const RUNTIME_ATTRS = new Set(['LastModified', 'ApplicationProgramLoaded', 'CommunicationPartLoaded', 'IndividualAddressLoaded', 'MediumConfigLoaded', 'ParametersLoaded']);

export function deviceSig(D) {
  const { comObjects: _c, loaded: _l, lastModified: _m, attrs, ...rest } = D;
  const a = {};
  for (const [k, v] of Object.entries(attrs ?? {})) if (!RUNTIME_ATTRS.has(k)) a[k] = v;
  return JSON.stringify({ ...rest, attrs: a });
}
export function paramRestSig(D) {
  const { parameters: _p, byParameter: _b, moduleInstances: _i, groupObjectTree: _g, appId: _a, ...rest } = D;
  return deviceSig(rest);
}

const isObj = (x) => x !== null && typeof x === 'object';
function deepEq(a, b) {
  if (a === b) return true;
  if (!isObj(a) || !isObj(b)) return false;
  const arr = Array.isArray(a);
  if (arr !== Array.isArray(b)) return false;
  if (arr) {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) if (!deepEq(a[i], b[i])) return false;
    return true;
  }
  const ka = Object.keys(a);
  if (ka.length !== Object.keys(b).length) return false;
  for (const k of ka) if (!Object.hasOwn(b, k) || !deepEq(a[k], b[k])) return false;
  return true;
}

function sameGroupAddresses(a, b, out) {
  if (a === b) return true;
  if (!isObj(a) || !isObj(b)) return false;
  const arr = Array.isArray(a);
  if (arr !== Array.isArray(b)) return false;
  if (arr) {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) if (!sameGroupAddresses(a[i], b[i], out)) return false;
    return true;
  }
  const node = typeof a.id === 'string' && a.id === b.id;
  if (node) {
    if ((a.dpt ?? null) !== (b.dpt ?? null)) out.dpts[a.id] = b.dpt ?? null;
    if (!!a.keyed !== !!b.keyed) (b.keyed ? out.add : out.drop).push(a.id);
  }
  const skip = node ? (k) => k === 'dpt' || k === 'keyed' : () => false;
  const ka = Object.keys(a).filter((k) => !skip(k));
  const kb = Object.keys(b).filter((k) => !skip(k));
  if (ka.length !== kb.length) return false;
  for (const k of ka) if (!Object.hasOwn(b, k) || !sameGroupAddresses(a[k], b[k], out)) return false;
  return true;
}

const sameLinks = (a, b) => deepEq(a ?? {}, b ?? {});

function gasOfChange(a, b, into) {
  const x = a ?? {};
  const y = b ?? {};
  for (const key of new Set([...Object.keys(x), ...Object.keys(y)])) {
    const l1 = Array.isArray(x[key]) ? x[key] : [];
    const l2 = Array.isArray(y[key]) ? y[key] : [];
    if (deepEq(l1, l2)) continue;
    const s1 = new Set(l1);
    const s2 = new Set(l2);
    const diff = [...l1.filter((g) => !s2.has(g)), ...l2.filter((g) => !s1.has(g))];
    for (const g of diff.length ? diff : l2) into.add(g);
  }
}

function changedDevices(pre, post, etsApplied, { links = false } = {}) {
  if (!isObj(pre) || !isObj(post) || !Array.isArray(pre.devices) || !Array.isArray(post.devices) || pre.devices.length !== post.devices.length) return null;
  const top = new Set([...Object.keys(pre), ...Object.keys(post)]);
  for (const k of top) if (k !== 'devices' && k !== 'modified' && !(links && k === 'groupAddresses') && !deepEq(pre[k], post[k])) return null;
  const changed = [];
  for (let i = 0; i < pre.devices.length; i++) {
    const a = pre.devices[i];
    const b = post.devices[i];
    if (a.id !== b.id) return null;
    for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
      if (k === 'links' || k === 'loaded' || k === 'modified') continue;
      if (!deepEq(a[k], b[k])) return null;
    }
    const linked = !sameLinks(a.links, b.links);
    if (linked && !links) return null;
    if (!linked && deepEq(a.loaded ?? {}, b.loaded ?? {}) && a.modified === b.modified) continue;
    if (!b.ets?.id || !etsApplied.has(b.ets.id)) return null;
    changed.push({ a, b });
  }
  return changed;
}

export function linksChangeOf(pre, post, etsApplied) {
  const changed = changedDevices(pre, post, etsApplied, { links: true });
  if (!changed) return null;
  const ga = { dpts: {}, add: [], drop: [] };
  if (!sameGroupAddresses(pre.groupAddresses, post.groupAddresses, ga)) return null;
  const all = new Set();
  const devices = changed.map(({ a, b }) => {
    const own = new Set();
    gasOfChange(a.links, b.links, own);
    for (const g of own) all.add(g);
    const dpts = {};
    for (const g of own) if (Object.hasOwn(ga.dpts, g)) dpts[g] = ga.dpts[g];
    return { id: b.id, links: structuredClone(b.links ?? {}), loaded: structuredClone(b.loaded ?? {}), dpts, ...(b.modified && { modified: b.modified }) };
  });
  for (const g of [...Object.keys(ga.dpts), ...ga.add, ...ga.drop]) if (!all.has(g)) return null;
  return { devices, gas: [...all], keyedAdd: ga.add, keyedDrop: ga.drop, ...(post.modified && { projectModified: post.modified }) };
}

export function valuesChangeOf(pre, post, etsApplied, after) {
  if (!changedDevices(pre, post, etsApplied)) return null;
  const devices = [];
  for (const b of post.devices) {
    if (!b.ets?.id || !etsApplied.has(b.ets.id)) continue;
    const now1 = after.get(b.ets.id);
    if (!now1?.changedAt) return null;
    devices.push({ id: b.id, changedAt: now1.changedAt, ...(now1.savedAt && { savedAt: now1.savedAt }), loaded: structuredClone(b.loaded ?? {}), ...(b.modified && { modified: b.modified }) });
  }
  return devices.length ? { devices, ...(post.modified && { projectModified: post.modified }) } : null;
}

import { lineOf, normalizeTopology } from './topology.js';
import { isFree } from './group-free.js';
import { N_ } from './i18n.js';
import { gaText } from './group-addresses.js';

export const SHARE_NAME = N_('Support-Export');
export const SHARE_TIME = '2000-01-01T00:00:00.000Z';

const STAMP_RE = / \d{4}-\d{2}-\d{2} \d{2}-\d{2}$/;
export function shareName(base, date = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  if (STAMP_RE.test(base)) return base;
  return `${base} ${date.getFullYear()}-${p(date.getMonth() + 1)}-${p(date.getDate())} ${p(date.getHours())}-${p(date.getMinutes())}`;
}

export const SHARE_NAME_MAX = 50;
const STAMP_LEN = 17;
export function shareFullName(raw, fallback, date = new Date()) {
  let base = typeof raw === 'string' ? raw.trim() : '';
  const m = STAMP_RE.exec(base);
  const stamp = m ? m[0] : '';
  if (stamp) base = base.slice(0, base.length - stamp.length).trim();
  if (!base) base = fallback;
  base = base.slice(0, SHARE_NAME_MAX - STAMP_LEN).trimEnd();
  return stamp ? base + stamp : shareName(base, date);
}

const list = (x) => (Array.isArray(x) ? x : []);
const pick = (o, keys) => Object.fromEntries(keys.filter((k) => o?.[k] !== undefined).map((k) => [k, o[k]]));

const DEVICE_KEYS = ['id', 'segment', 'address', 'additionalAddresses', 'additionalAddressCount', 'pid', 'appId', 'product', 'links', 'coms'];
const AREA_KEYS_NEUTRAL = ['address', 'medium'];
const RANGE_KEYS = ['id', 'address', 'name'];
const FREE_RANGE_KEYS = ['id', 'start', 'end', 'name'];
const GA_KEYS = ['id', 'address', 'name', 'dpt', 'central'];
const AREA_KEYS = AREA_KEYS_NEUTRAL;
const LINE_KEYS = ['address', 'medium'];

const COM_DROP = new Set(['description']);
function shareComs(coms) {
  if (!coms || typeof coms !== 'object') return undefined;
  const out = {};
  for (const [ref, c] of Object.entries(coms)) {
    if (!c || typeof c !== 'object') continue;
    const rest = Object.fromEntries(Object.entries(c).filter(([k]) => !COM_DROP.has(k)));
    if (Object.keys(rest).length) out[ref] = rest;
  }
  return out;
}

const NEW_ID = 'share';
const DUMMY = 'Dummy';
const dummy = (...n) => `${DUMMY} ${n.join('.')}`;

export function anonymizeGroupAddresses(tree, { names = false, renumber = false } = {}) {
  if (!names && !renumber) return tree;
  const style = tree?.style;
  const free = isFree(tree);
  const two = style === 'TwoLevel';
  if (!renumber) {
    const order = new Map();
    const keyed = [];
    if (free) { const rec = (r) => { list(r.addresses).forEach((g) => keyed.push([g.address, g])); list(r.ranges).forEach(rec); }; list(tree.ranges).forEach(rec); }
    else for (const m of list(tree?.mains)) {
      for (const mi of list(m.middles)) for (const g of list(mi.addresses)) keyed.push([(m.address << 11) | (mi.address << 8) | g.address, g]);
      for (const g of list(m.addresses)) keyed.push([(m.address << 11) | g.address, g]);
    }
    keyed.sort((a, b) => a[0] - b[0]).forEach(([, g], i) => order.set(g, i + 1));
    const gaName = (g) => (names ? { ...g, name: dummy(order.get(g)) } : g);
    if (free) {
      let ri = 0;
      const range = (r) => ({ ...r, name: names ? dummy(++ri) : `${r.start}-${r.end}`, ranges: list(r.ranges).map(range), addresses: list(r.addresses).map(gaName) });
      return { ...tree, ranges: list(tree.ranges).map(range) };
    }
    return { ...tree, mains: list(tree.mains).map((m, i) => ({
      ...m, name: names ? dummy(i + 1) : gaText(m.address),
      ...(m.middles !== undefined && { middles: list(m.middles).map((mi, j) => ({ ...mi, name: names ? dummy(i + 1, j + 1) : gaText(m.address, mi.address), addresses: list(mi.addresses).map(gaName) })) }),
      ...(m.addresses !== undefined && { addresses: list(m.addresses).map(gaName) }),
    })) };
  }
  const all = [];
  if (free) {
    const rec = (r) => { list(r.addresses).forEach((g) => all.push([g.address, g])); list(r.ranges).forEach(rec); };
    list(tree.ranges).forEach(rec);
  } else {
    for (const m of list(tree?.mains)) {
      for (const mi of list(m.middles)) for (const g of list(mi.addresses)) all.push([(m.address << 11) | (mi.address << 8) | g.address, g]);
      for (const g of list(m.addresses)) all.push([(m.address << 11) | g.address, g]);
    }
  }
  all.sort((a, b) => a[0] - b[0] || (a[1].id < b[1].id ? -1 : a[1].id > b[1].id ? 1 : 0));
  const numbered = all.slice(0, 65535).map(([, g], i) => [i + 1, g]);
  const fresh = (g, address, k) => ({ ...g, address, ...(names && { name: dummy(k) }) });
  if (free) {
    const n = numbered.length;
    if (!n) return { style, ranges: [] };
    return { style, ranges: [{ id: `${NEW_ID}-r`, start: 0, end: n, name: names ? dummy(1) : `0-${n}`, ranges: [], addresses: numbered.map(([k, g]) => fresh(g, k, k)) }] };
  }
  const mains = new Map();
  for (const [n, g] of numbered) {
    const mn = n >> 11;
    const mi = two ? 0 : (n >> 8) & 7;
    if (!mains.has(mn)) mains.set(mn, { id: `${NEW_ID}-m${mn}`, address: mn, name: names ? dummy(mn + 1) : gaText(mn), mids: new Map(), direct: [] });
    const m = mains.get(mn);
    if (two) { m.direct.push(fresh(g, n & 2047, n)); continue; }
    if (!m.mids.has(mi)) m.mids.set(mi, { id: `${NEW_ID}-m${mn}-${mi}`, address: mi, name: names ? dummy(mn + 1, mi + 1) : gaText(mn, mi), addresses: [] });
    m.mids.get(mi).addresses.push(fresh(g, n & 255, n));
  }
  return { ...(style !== undefined && { style }), mains: [...mains.values()].map((m) => ({
    id: m.id, address: m.address, name: m.name,
    ...(two ? { addresses: m.direct } : { middles: [...m.mids.values()] }),
  })) };
}

export function shareProject(project, deviceIds = [], { name, anonymize } = {}) {
  const want = new Set(list(deviceIds));
  const all = list(project?.devices);
  const devices = all.filter((d) => want.has(d.id)).map((d) => {
    const o = { name: '', ...pick(d, DEVICE_KEYS) };
    if (o.coms !== undefined) o.coms = shareComs(o.coms);
    if (o.links) o.links = Object.fromEntries(Object.entries(o.links).map(([k, v]) => [k, [...list(v)]]));
    if (o.product) o.product = { ...o.product };
    if (o.additionalAddresses) o.additionalAddresses = list(o.additionalAddresses).map((a) => (a && typeof a === 'object' ? { ...a } : a));
    return o;
  });
  const known = new Set(all.map((d) => d.id));
  const unknown = [...want].filter((id) => !known.has(id));

  const lines = new Set(devices.map((d) => lineOf(d.address)).filter(Boolean));
  const areaNos = new Set([0, ...[...lines].map((l) => Number(l.split('.')[0]))]);
  const segmentsOfLine = (node, ln) => {
    const segs = list(node.segments).filter((sg) => devices.some((d) => d.segment === sg.number && lineOf(d.address) === ln)).map((sg) => ({ number: sg.number, name: '', description: '', medium: sg.medium }));
    return segs.length ? { segments: segs } : {};
  };
  const areas = list(project?.topology?.areas)
    .filter((a) => areaNos.has(a.address))
    .map((a) => ({ ...pick(a, AREA_KEYS), name: '', description: '', ...segmentsOfLine(a, `${a.address}.0`), lines: list(a.lines).filter((l) => lines.has(`${a.address}.${l.address}`)).map((l) => ({ ...pick(l, LINE_KEYS), name: '', description: '', ...segmentsOfLine(l, `${a.address}.${l.address}`) })) }));
  const nodeOf = (ln) => { const [b, l] = String(ln).split('.').map(Number); const a = areas.find((x) => x.address === b); return l === 0 ? a : list(a?.lines).find((x) => x.address === l); };
  for (const d of devices) if (d.segment !== undefined && !list(nodeOf(lineOf(d.address))?.segments).some((sg) => sg.number === d.segment)) delete d.segment;
  const topology = normalizeTopology({ areas }, devices);

  const gaIds = new Set(devices.flatMap((d) => Object.values(d.links ?? {}).flat()));
  const ga = project?.groupAddresses ?? {};
  const gaOut = (g) => pick(g, GA_KEYS);
  let groupAddresses;
  let gaCount = 0;
  const keepGa = (g) => { const k = gaIds.has(g.id); if (k) gaCount++; return k; };
  if (isFree(ga)) {
    const range = (r) => {
      const ranges = list(r.ranges).map(range).filter(Boolean);
      const addresses = list(r.addresses).filter(keepGa).map(gaOut);
      return ranges.length || addresses.length ? { ...pick(r, FREE_RANGE_KEYS), ranges, addresses } : null;
    };
    groupAddresses = { style: ga.style, ranges: list(ga.ranges).map(range).filter(Boolean) };
  } else {
    const mains = list(ga.mains).map((m) => {
      const middles = list(m.middles).map((mi) => {
        const addresses = list(mi.addresses).filter(keepGa).map(gaOut);
        return addresses.length ? { ...pick(mi, RANGE_KEYS), addresses } : null;
      }).filter(Boolean);
      const direct = list(m.addresses).filter(keepGa).map(gaOut);
      if (!middles.length && !direct.length) return null;
      return { ...pick(m, RANGE_KEYS), ...(m.middles !== undefined && { middles }), ...(m.addresses !== undefined && { addresses: direct }) };
    }).filter(Boolean);
    groupAddresses = { ...(ga.style !== undefined && { style: ga.style }), mains };
  }
  const present = new Set();
  const collect = (g) => present.add(g.id);
  if (isFree(groupAddresses)) {
    const rec = (r) => { list(r.addresses).forEach(collect); list(r.ranges).forEach(rec); };
    groupAddresses.ranges.forEach(rec);
  } else for (const m of groupAddresses.mains) { list(m.addresses).forEach(collect); for (const mi of list(m.middles)) list(mi.addresses).forEach(collect); }
  for (const d of devices) {
    if (!d.links) continue;
    d.links = Object.fromEntries(Object.entries(d.links).map(([k, v]) => [k, v.filter((id) => present.has(id))]).filter(([, v]) => v.length));
  }

  if (anonymize?.names || anonymize?.renumber) groupAddresses = anonymizeGroupAddresses(groupAddresses, anonymize);
  const out = {
    id: project?.id,
    name: String(name ?? '').trim() || SHARE_NAME,
    description: '',
    ...(project?.charset !== undefined && { charset: project.charset }),
    topology,
    buildings: { spaces: [] },
    trades: { trades: [] },
    groupAddresses,
    devices,
  };
  return { project: out, devices: devices.map((d) => d.id), unknown, counts: { devices: devices.length, lines: lines.size, groupAddresses: gaCount } };
}

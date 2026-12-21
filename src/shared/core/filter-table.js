import { walkGa, gaNumber, gaText, unfilteredSource } from './group-addresses.js';
import { findLine, deviceSegment } from './topology.js';
import { tunnelsOf, tunnelHasBus, tunnelIsHost } from './tunnels.js';
import { ETS5_SCHEMA } from './schema-caps.js';

export const FILTER_MAX = 0x7000;

const parse = (a) => (typeof a === 'string' && /^\d+\.\d+\.\d+$/.test(a) ? a.split('.').map(Number) : null);
const parseLine = (a) => (typeof a === 'string' && /^\d+\.\d+$/.test(a) ? a.split('.').map(Number) : null);

const isEts6 = (project) => Number(project?.etsSchema) > ETS5_SCHEMA;
function tunnelGroups(d) {
  const out = [];
  tunnelsOf(d).forEach((tn, i) => { if (tunnelHasBus(tn) && (tn.address !== undefined || tunnelIsHost(tn)) && Array.isArray(tn.groups)) out.push([i, tn.groups]); });
  return out;
}

const insideC = (c, p) => {
  if (p.area !== c.area) return false;
  if (c.kind === 'segment') return p.line === c.line && p.segment === c.segment;
  if (c.segment) return p.line === (c.kind === 'area' ? 0 : c.line) && p.segment === c.segment;
  return c.kind === 'area' || p.line === c.line;
};

export const insideCoupler = insideC;

export function couplerOf(device) {
  const a = parse(device?.address);
  if (a && a[2] !== 0 && a[0] > 0 && device?.segmentCoupler === true && deviceSegment(device) !== null) {
    const segment = deviceSegment(device);
    return { kind: 'segment', area: a[0], line: a[1], segment, scope: `${a[0]}.${a[1]}/${segment}` };
  }
  if (!a || a[2] !== 0) return null;
  const seg = deviceSegment(device) ?? undefined;
  if (a[1] > 0) return a[0] > 0 ? { kind: 'line', area: a[0], line: a[1], ...(seg && { segment: seg }), scope: `${a[0]}.${a[1]}` } : null;
  return a[0] > 0 ? { kind: 'area', area: a[0], line: null, ...(seg && { segment: seg }), scope: String(a[0]) } : null;
}

export function placeOf(device) {
  const a = parse(device?.address);
  if (a) return { area: a[0], line: a[1], parked: false };
  const p = parseLine(device?.parkedOn);
  return p ? { area: p[0], line: p[1], parked: true } : null;
}

function additionalOf(topology, c) {
  const area = (topology?.areas ?? []).find((a) => a.address === c.area);
  const line = !area ? null : c.kind === 'area' || c.line === 0 ? area : (area.lines ?? []).find((l) => l.address === c.line);
  const src = !line ? null : c.segment ? (line.segments ?? []).find((x) => x.number === c.segment) : line;
  return Array.isArray(src?.filterGroups) ? src.filterGroups : [];
}
const numberText = (n, free) => (free ? String(n) : gaText(n >> 11, (n >> 8) & 7, n & 255));

function addresses(tree, only = null) {
  const out = [];
  walkGa(tree, (node, level, main, middle, chain) => {
    if (level !== 'ga' || (only && !only.has(node.id))) return;
    const number = tree?.style === 'Free' ? Number(node.address) : gaNumber(main, middle, node);
    const text = tree?.style === 'Free' ? String(node.address) : gaText(main.address, middle?.address, node.address);
    const unfiltered = !!node.unfiltered || !!unfilteredSource('ga', main, middle, chain);
    out.push({ node, number, text, unfiltered, main: main ? { id: main.id, address: main.address, name: main.name ?? '' } : null,
      middle: middle ? { id: middle.id, address: middle.address, name: middle.name ?? '' } : null });
  });
  return out;
}

function linksByGa(devices) {
  const map = new Map();
  const add = (ga, l) => (map.get(ga) ?? map.set(ga, []).get(ga)).push(l);
  for (const d of devices ?? []) {
    for (const [ko, list] of Object.entries(d.links ?? {})) {
      if (!Array.isArray(list)) continue;
      list.forEach((ga, i) => add(ga, { device: d.id, ko, dir: i === 0 ? 'send' : 'listen' }));
    }
    for (const [i, groups] of tunnelGroups(d)) for (const ga of new Set(groups)) add(ga, { device: d.id, tunnel: i, dir: 'both' });
  }
  return map;
}

function placesOf(project) {
  const places = new Map();
  const ets6 = isEts6(project);
  for (const d of project?.devices ?? []) {
    const p = placeOf(d);
    if (!p || (p.parked && ets6) || (p.parked && project?.topology && !findLine(project.topology, `${p.area}.${p.line}`))) continue;
    places.set(d.id, { ...p, segment: deviceSegment(d) });
  }
  return places;
}

export function prepareFilter(project) {
  const places = placesOf(project);
  const links = linksByGa(project?.devices);
  const flat = new Map();
  for (const [ga, list] of links) {
    const pl = [];
    for (const l of list) { const p = places.get(l.device); if (p) pl.push(p); }
    if (pl.length) flat.set(ga, { pl });
  }
  return { places, links, gas: addresses(project?.groupAddresses), flat };
}

export function filterTable(project, coupler, { limit = FILTER_MAX, prepared } = {}) {
  const c = couplerOf(coupler);
  if (!c) return null;
  const { places, links, gas } = prepared ?? prepareFilter(project);
  const insideOf = (p) => insideC(c, p);
  let parkedBelow = 0;
  for (const [id, p] of places) if (p.parked && id !== coupler.id && insideOf(p)) parkedBelow++;
  const extra = new Set(additionalOf(project?.topology, c));
  const seen = new Set();
  const entries = [];
  let high = 0;
  for (const g of gas) {
    const all = (links.get(g.node.id) ?? []).filter((l) => places.has(l.device));
    const down = all.filter((l) => insideOf(places.get(l.device)));
    const out = all.filter((l) => !insideOf(places.get(l.device)));
    const real = (l) => !places.get(l.device).parked;
    const needed = (d, o) => d.length > 0 && o.length > 0;
    const linked = needed(down, out);
    const added = extra.has(g.number);
    if (!linked && !g.unfiltered && !added) continue;
    seen.add(g.number);
    if (g.number >= limit) { high++; continue; }
    const grund = g.unfiltered ? 'unfiltered' : linked ? 'linked' : 'additional';
    entries.push({
      ga: { id: g.node.id, number: g.number, text: g.text, name: g.node.name ?? '', main: g.main, middle: g.middle },
      grund,
      parked: grund === 'linked' && !added && !needed(down.filter(real), out.filter(real)),
      quelle: down.map((l) => ({ ...l, parked: places.get(l.device).parked })),
      aussen: new Set(out.map((l) => l.device)).size,
    });
  }
  const free = project?.groupAddresses?.style === 'Free';
  for (const n of extra) {
    if (seen.has(n)) continue;
    if (n >= limit) { high++; continue; }
    entries.push({ ga: { id: null, number: n, text: numberText(n, free), name: '', main: null, middle: null }, grund: 'additional', parked: false, quelle: [], aussen: 0 });
  }
  entries.sort((x, y) => x.ga.number - y.ga.number);
  return { kind: c.kind, scope: c.scope, coupler: coupler.id, entries, high, parkedBelow, ets6: isEts6(project) };
}

function inTable(c, f, unfiltered, number) {
  let down = false, out = false;
  if (f) {
    for (let i = 0; i < f.pl.length && !(down && out); i++) {
      if (insideC(c, f.pl[i])) down = true; else out = true;
    }
  }
  return ((down && out) || unfiltered) && number < 0x10000;
}
function tableSig(project, device, prepared) {
  const c = couplerOf(device);
  if (!c) return null;
  const { flat, gas } = prepared;
  const nums = new Set(additionalOf(project?.topology, c));
  for (const g of gas) if (inTable(c, flat.get(g.node.id), g.unfiltered, g.number)) nums.add(g.number);
  return [...nums].sort((x, y) => x - y).join(',');
}

export function couplerTableSigs(project) {
  const sigs = new Map();
  let prepared = null;
  for (const d of project?.devices ?? []) {
    if (!d.loaded?.groups) continue;
    sigs.set(d.id, couplerOf(d) ? tableSig(project, d, prepared ??= prepareFilter(project)) : null);
  }
  return sigs;
}

export function changedCouplers(project, sigsBefore, { unchanged = false } = {}) {
  if (!sigsBefore?.size || unchanged) return [];
  const out = [];
  let prepared = null;
  for (const d of project?.devices ?? []) {
    if (!d.loaded?.groups || !sigsBefore.has(d.id)) continue;
    const now = couplerOf(d) ? tableSig(project, d, prepared ??= prepareFilter(project)) : null;
    if (now !== sigsBefore.get(d.id)) out.push(d.id);
  }
  return out;
}

const sameList = (a, b) => {
  if (a === b) return true;
  if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
};
const usedLinks = (l) => { let n = 0; for (const k in l) if (Array.isArray(l[k]) && l[k].length) n++; return n; };
function sameLinks(a, b) {
  if (a === b) return true;
  if (usedLinks(a ?? {}) !== usedLinks(b ?? {})) return false;
  for (const k in b) if (Array.isArray(b[k]) && b[k].length && !sameList(a?.[k], b[k])) return false;
  return true;
}
const counted = (t) => (tunnelHasBus(t) && (t.address !== undefined || tunnelIsHost(t)) ? t.groups : undefined);
function sameTunnels(a, b) {
  const x = tunnelsOf(a), y = tunnelsOf(b);
  if (x === y) return true;
  if (x.length !== y.length) return false;
  for (let i = 0; i < x.length; i++) {
    const gx = counted(x[i]), gy = counted(y[i]);
    if (!!x[i]?.bus !== !!y[i]?.bus || (gx?.length ?? 0) !== (gy?.length ?? 0) || (gx?.length && !sameList(gx, gy))) return false;
  }
  return true;
}
const segKeys = (x) => `${(x?.filterGroups ?? []).join(',')}|${(x?.segments ?? []).filter((g) => g.filterGroups?.length).map((g) => `${g.number}:${(g.filterGroups ?? []).join(',')}`).join(',')}`;
const lineKeys = (t) => (t?.areas ?? []).map((a) => `${a.address}[${segKeys(a)}]:${(a.lines ?? []).map((l) => `${l.address}[${segKeys(l)}]`).join(',')}`).join(';');

function sameGaTree(ta, tb) {
  if (ta === tb) return true;
  if (ta?.style === 'Free' || tb?.style === 'Free') {
    const ga = addresses(ta), gb = addresses(tb);
    if (ga.length !== gb.length) return false;
    for (let i = 0; i < ga.length; i++) if (ga[i].node.id !== gb[i].node.id || ga[i].number !== gb[i].number || ga[i].unfiltered !== gb[i].unfiltered) return false;
    return true;
  }
  const flatten = (tree) => {
    const out = [];
    walkGa(tree, (n, level, m, mi) => { if (level === 'ga') out.push(n.id, n.address, !!n.unfiltered, m?.address, !!m?.unfiltered, mi?.address, !!mi?.unfiltered); });
    return out;
  };
  return sameList(flatten(ta), flatten(tb));
}

const FULL = Object.freeze({ full: true, gas: null });
function gasOfDevice(d) {
  const set = new Set();
  for (const k in d.links) if (Array.isArray(d.links[k])) for (const g of d.links[k]) set.add(g);
  for (const [, groups] of tunnelGroups(d)) for (const g of groups) set.add(g);
  return set;
}

export function diffFilterInputs(a, b) {
  const da = a?.devices ?? [], db = b?.devices ?? [];
  if (da.length !== db.length || isEts6(a) !== isEts6(b)) return FULL;
  const byId = new Map(da.map((d) => [d.id, d]));
  const gas = new Set();
  for (const d of db) {
    const o = byId.get(d.id);
    if (!o || o.address !== d.address || o.parkedOn !== d.parkedOn || deviceSegment(o) !== deviceSegment(d) || (o.segmentCoupler === true) !== (d.segmentCoupler === true)) return FULL;
    const linksSame = sameLinks(o.links, d.links);
    if (linksSame && sameTunnels(o, d)) continue;
    const tx = tunnelsOf(o), ty = tunnelsOf(d);
    if (tx.length !== ty.length || tx.some((t, i) => !!t?.bus !== !!ty[i]?.bus)) return FULL;
    const sa = gasOfDevice(o), sb = gasOfDevice(d);
    for (const g of sa) if (!sb.has(g)) gas.add(g);
    for (const g of sb) if (!sa.has(g)) gas.add(g);
  }
  if (lineKeys(a?.topology) !== lineKeys(b?.topology) || !sameGaTree(a?.groupAddresses, b?.groupAddresses)) return FULL;
  return { full: false, gas };
}

export function sameFilterInputs(a, b) {
  const d = diffFilterInputs(a, b);
  return !d.full && d.gas.size === 0;
}

function prepareFor(project, gas) {
  const places = placesOf(project);
  const flat = new Map();
  const add = (ga) => {
    let f = flat.get(ga);
    if (!f) flat.set(ga, f = { pl: [] });
    return f;
  };
  for (const d of project?.devices ?? []) {
    const p = places.get(d.id);
    if (!p) continue;
    for (const k in d.links) if (Array.isArray(d.links[k])) for (const g of d.links[k]) if (gas.has(g)) add(g).pl.push(p);
    for (const [, groups] of tunnelGroups(d)) for (const g of new Set(groups)) if (gas.has(g)) add(g).pl.push(p);
  }
  const meta = new Map(addresses(project?.groupAddresses, gas).map((g) => [g.node.id, g]));
  return { flat, meta };
}

export function changedCouplersBetween(before, after, { full = false } = {}) {
  const was = new Map();
  for (const d of before?.devices ?? []) if (d.loaded?.groups) was.set(d.id, d);
  if (!was.size) return [];
  const diff = full ? FULL : diffFilterInputs(before, after);
  if (!diff.full && diff.gas.size === 0) return [];
  if (diff.full) return changedCouplers(after, couplerTableSigs(before));
  const pb = prepareFor(before, diff.gas), pa = prepareFor(after, diff.gas);
  const out = [];
  for (const d of after?.devices ?? []) {
    if (!d.loaded?.groups || !was.has(d.id)) continue;
    const c = couplerOf(d);
    if (!c) continue;
    for (const ga of diff.gas) {
      const m = pa.meta.get(ga) ?? pb.meta.get(ga);
      if (!m) continue;
      if (inTable(c, pb.flat.get(ga), m.unfiltered, m.number) !== inTable(c, pa.flat.get(ga), m.unfiltered, m.number)) { out.push(d.id); break; }
    }
  }
  return out;
}

export function withSegmentCouplers(project, ids) {
  if (!ids?.size || !project?.devices) return project;
  return { ...project, devices: project.devices.map((d) => (ids.has(d.id) ? { ...d, segmentCoupler: true } : d)) };
}

import { isFree, freeWalk } from './group-free.js';

function baselineOf({ project, topology, buildings, groupAddresses, devices, values, links, etsDevices = null }) {
  const B = {
    project: { name: project?.name ?? '', description: project?.description ?? '', charset: project?.charset ?? null, todos: (project?.todos ?? []).map(({ description, status, objectPath }) => ({ description, status, ...(objectPath !== undefined && { objectPath }) })) },
    areas: new Map(), lines: new Map(), segs: new Map(), synthAreas: new Map(), spaces: new Map(), ga: new Map(), synthGa: new Set(), devices: new Map(),
    mapped: new Set(), gaEts: new Map(), etsDevices, valuesOf: values, linksOf: links,
  };
  for (const a of topology?.areas ?? []) {
    if (a.ets?.id) { B.areas.set(a.ets.id, a); B.mapped.add(a.ets.id); } else B.synthAreas.set(a.address, a);
    if (a.ets?.line?.id) B.mapped.add(a.ets.line.id);
    for (const l of [a, ...(a.lines ?? [])]) for (const sg of l.segments ?? []) if (sg.ets?.id) { B.segs.set(sg.ets.id, sg); B.mapped.add(sg.ets.id); }
    for (const l of a.lines ?? []) if (l.ets?.id) { B.lines.set(l.ets.id, { ...l, area: a.address }); B.mapped.add(l.ets.id); }
  }
  const walkSpaces = (list) => { for (const s of list ?? []) { if (s.ets?.id) { B.spaces.set(s.ets.id, s); B.mapped.add(s.ets.id); } walkSpaces(s.spaces); } };
  walkSpaces(buildings?.spaces);
  const spaceEts = new Map();
  const idx = (list) => { for (const s of list ?? []) { spaceEts.set(s.id, s.ets?.id ?? null); idx(s.spaces); } };
  idx(buildings?.spaces);
  if (isFree(groupAddresses)) freeWalk(groupAddresses, (n, kind) => gaNode(B, n, kind === 'range' ? 1 : 3, kind === 'range' ? n.start : n.address));
  for (const m of groupAddresses?.mains ?? []) {
    const ma = m.address << 11;
    gaNode(B, m, 1, ma);
    for (const mi of m.middles ?? []) {
      const mia = ma | (mi.address << 8);
      gaNode(B, mi, 2, mia);
      for (const g of mi.addresses ?? []) gaNode(B, g, 3, mia | g.address);
    }
    for (const g of m.addresses ?? []) gaNode(B, g, 3, ma | g.address);
  }
  for (const d of devices ?? []) {
    if (!d.ets?.id) continue;
    B.devices.set(d.ets.id, { ...d, spaceEts: d.space ? spaceEts.get(d.space) ?? null : null });
    B.mapped.add(d.ets.id);
  }
  return B;
}
function gaNode(B, n, level, abs) {
  if (n.ets?.id) { B.ga.set(n.ets.id, { ...n, level, abs }); B.mapped.add(n.ets.id); B.gaEts.set(n.id, n.ets.id); } else B.synthGa.add(`${level}:${abs}:${n.name ?? ''}`);
}

export function baselineFromSnapshot(snap) {
  const byId = new Map((snap.devices ?? []).map((d) => [d.id, d]));
  const byEts = new Map((snap.devices ?? []).filter((d) => d.ets?.id).map((d) => [d.ets.id, d]));
  const B = baselineOf({ ...snap, values: null, links: null });
  B.valuesOf = (etsId) => { const d = byEts.get(etsId); return d ? snap.values?.[d.id] ?? {} : null; };
  B.linksOf = (etsId) => {
    const d = byEts.get(etsId);
    if (!d) return null;
    const out = new Map();
    for (const [k, list] of Object.entries(d.links ?? {})) out.set(k, list.map((g) => B.gaEts.get(g) ?? `#${g}`));
    return out;
  };
  B.deviceById = byId;
  return B;
}

export const emptyBaseline = () => baselineOf({ project: null, values: () => null, links: () => null });

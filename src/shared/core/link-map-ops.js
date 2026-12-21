
export const BATCH_MAX = 500;
export const MAP_ROWS_MAX = 50;

export const mapGaKey = (id) => `ga\n${id}`;
export const mapComKey = (dev, com) => `${dev}\n${com}`;

export function windowTargets(list, offsetStart, max = MAP_ROWS_MAX) {
  if (list.length <= max) return list;
  let start = 0;
  if (offsetStart != null) {
    const exact = list.findIndex((x) => x.number === offsetStart);
    const at = exact >= 0 ? exact : list.findIndex((x) => x.number > offsetStart);
    if (at > 0) start = at;
  }
  start = Math.min(start, list.length - max);
  return list.slice(start, start + max);
}

export function mapOps(pairs, refs, { linksOf, move = false }) {
  const out = { ops: [], gas: new Set(), devices: new Set(), added: 0, removed: 0, tooMany: false };
  const state = new Map();
  const listOf = (dev, com) => {
    const k = mapComKey(dev, com);
    if (!state.has(k)) state.set(k, [...(linksOf(dev)?.[com] ?? [])]);
    return state.get(k);
  };
  const link = (dev, com, gas) => {
    const list = listOf(dev, com);
    const fresh = [...new Set(gas)].filter((g) => !list.includes(g));
    if (!fresh.length) return;
    list.push(...fresh);
    out.ops.push({ op: 'link', device: dev, com, ...(fresh.length > 1 ? { gas: fresh } : { ga: fresh[0] }) });
    out.devices.add(dev);
    out.added += fresh.length;
    for (const g of fresh) out.gas.add(g);
  };
  for (const { source, target } of pairs ?? []) {
    const s = refs.get(source);
    const t = refs.get(target);
    if (!s || !t) continue;
    if (s.kind === 'com' && t.kind === 'ga') link(s.dev, s.com, [t.ga]);
    else if (s.kind === 'ga' && t.kind === 'com') link(t.dev, t.com, [s.ga]);
    else if (s.kind === 'com' && t.kind === 'com') {
      if (s.dev === t.dev && s.com === t.com) continue;
      const own = listOf(s.dev, s.com);
      const gas = move ? (linksOf(s.dev)?.[s.com] ?? []).filter((g) => own.includes(g)) : [...own];
      if (!gas.length) continue;
      link(t.dev, t.com, gas);
      if (!move) continue;
      if (own.length === gas.length) out.ops.push({ op: 'unlink', device: s.dev, com: s.com });
      else for (const g of gas) out.ops.push({ op: 'unlink', device: s.dev, com: s.com, ga: g });
      for (const g of gas) own.splice(own.indexOf(g), 1);
      out.devices.add(s.dev);
      out.removed += gas.length;
      for (const g of gas) out.gas.add(g);
    }
  }
  out.tooMany = out.ops.length > BATCH_MAX;
  return out;
}


const PARAM = /%([%s])/g;
export const hasParam = (raw) => [...String(raw ?? '').matchAll(PARAM)].some((m) => m[1] === 's');
export const fillName = (pattern, text) => {
  const p = String(pattern ?? '');
  const out = p.replace(PARAM, (_, c) => (c === 's' ? String(text ?? '') : '%'));
  return hasParam(p) ? out.trim() : out;
};

export const koText = (c, source) => (source === 'name' ? c?.name || c?.fn : c?.fn || c?.name) || '';

export const normAddress = (a) => {
  const p = String(a ?? '').trim().split('/');
  return p.every((x) => /^\d{1,5}$/.test(x)) ? p.map(Number).join('/') : null;
};

export const gaFits = (comBits, gaBits) => !Number.isFinite(comBits) || gaBits === null || gaBits === undefined || !Number.isFinite(gaBits) || comBits === gaBits;

const FIRST = { ThreeLevel: '0/0/1', TwoLevel: '0/1', Free: '1' };

export function createFor(layout, text) {
  const n = normAddress(text);
  if (n === null) return null;
  const k = n.split('/').map(Number);
  if (layout.style === 'Free') {
    if (k.length !== 1 || k[0] < 1 || k[0] > 65535 || layout.used?.has(k[0])) return null;
    const range = (layout.ranges ?? []).filter((r) => k[0] >= r.start && k[0] <= r.end).sort((a, b) => b.depth - a.depth)[0];
    return range ? { parent: range.id, address: k[0], groups: [] } : null;
  }
  const two = layout.style === 'TwoLevel';
  if (k.length !== (two ? 2 : 3)) return null;
  const [main, middle, sub] = two ? [k[0], null, k[1]] : k;
  if (main > 31 || (middle !== null && middle > 7) || sub > (layout.max ?? (two ? 2047 : 255))) return null;
  if (main === 0 && !middle && sub === 0) return null;
  const mainNode = (layout.mains ?? []).find((x) => x.address === main) ?? null;
  const midNode = two ? null : mainNode?.middles?.find((x) => x.address === middle) ?? null;
  if ((two ? mainNode : midNode)?.used?.has(sub)) return null;
  const groups = [];
  if (!mainNode) groups.push({ level: 'main', address: main, parent: null });
  if (!two && !midNode) groups.push({ level: 'middle', address: middle, parent: mainNode?.id ?? null });
  return { parent: (two ? mainNode : midNode)?.id ?? null, address: sub, groups };
}

export function noteCreated(layout, byAddr, address, ids) {
  const k = address.split('/').map(Number);
  const two = layout.style === 'TwoLevel';
  const sub = k.at(-1);
  let i = 0;
  if (layout.style === 'Free') (layout.used ??= new Set()).add(sub);
  else {
    let m = (layout.mains ??= []).find((x) => x.address === k[0]);
    if (!m) { m = { id: ids[i++], address: k[0], name: '', used: new Set(), middles: [] }; layout.mains.push(m); }
    if (two) m.used.add(sub);
    else {
      let mi = m.middles.find((x) => x.address === k[1]);
      if (!mi) { mi = { id: ids[i++], address: k[1], name: '', used: new Set() }; m.middles.push(mi); }
      mi.used.add(sub);
    }
  }
  byAddr.set(address, { id: ids.at(-1), bits: null });
}

export function createSeries({ layout, byAddr, step, start }) {
  const first = FIRST[layout.style] ?? FIRST.ThreeLevel;
  const visited = new Set([normAddress(start)]);
  let cur = start;
  return {
    next(comBits) {
      for (;;) {
        cur = step(cur) ?? first;
        const key = normAddress(cur);
        if (key === null || visited.has(key)) return { error: 'wrapped' };
        visited.add(key);
        const known = byAddr.get(key);
        if (known) {
          if (gaFits(comBits, known.bits)) return { ga: known.id, address: key };
          continue;
        }
        const create = createFor(layout, key);
        if (create) return { create, address: key };
      }
    },
    noted(slot, ids) { noteCreated(layout, byAddr, slot.address, ids); },
  };
}

const cloneLayout = (l) => ({
  ...l,
  ...(l.used && { used: new Set(l.used) }),
  ...(l.mains && { mains: l.mains.map((m) => ({ ...m, used: new Set(m.used ?? []), middles: (m.middles ?? []).map((x) => ({ ...x, used: new Set(x.used ?? []) })) })) }),
});

export function planSeries({ coms, layout, byAddr, step, start, firstGa = null, source = 'fn', pattern = '', firstName = '' }) {
  const startKey = normAddress(start);
  const slots = [{ c: coms[0], address: startKey, ga: firstGa, create: !firstGa, name: firstName }];
  const lay = cloneLayout(layout);
  const map = new Map(byAddr);
  if (!firstGa) noteCreated(lay, map, startKey, [null, null, null]);
  const series = createSeries({ layout: lay, byAddr: map, step, start: startKey });
  for (const c of coms.slice(1)) {
    const slot = series.next(c.bits);
    if (slot.error) return { slots, error: slot.error };
    if (slot.ga) { slots.push({ c, address: slot.address, ga: slot.ga, create: false, name: null }); continue; }
    series.noted(slot, [null, null, null]);
    slots.push({ c, address: slot.address, ga: null, create: true, name: pattern ? fillName(pattern, koText(c, source)) : koText(c, source) });
  }
  return { slots, error: null };
}

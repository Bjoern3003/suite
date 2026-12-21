
export const FAST_ACK_SLOT_MAX = 63;

export function isRfReceiver(flags, { unidirectional = false } = {}) {
  if (!flags?.c) return false;
  if (flags.i) return true;
  return !unidirectional && !!(flags.r || flags.w || flags.u);
}

export function firstFreeSlot(taken) {
  const t = new Set(taken);
  for (let n = 1; n <= FAST_ACK_SLOT_MAX; n++) if (!t.has(n)) return n;
  return null;
}

export function closeSlotGaps(items) {
  const at = (n) => items.find((x) => x.number === n);
  let lo = 1;
  let hi = FAST_ACK_SLOT_MAX;
  let moved = 0;
  while (lo < hi) {
    if (at(lo)) { lo++; continue; }
    let from = null;
    while (hi > lo && !from) { from = at(hi); hi--; }
    if (!from) break;
    from.number = lo;
    moved++;
    lo++;
  }
  return moved;
}

const slotIndex = (d, ga) => (d.rfFastAckSlots ?? []).findIndex((s) => s.ga === ga);

export function reconcileFastAckSlots({ devices, touched, infoOf, receivesOf }) {
  const byId = new Map(devices.map((d) => [d.id, d]));
  const before = new Map(devices.filter((d) => d.rfFastAckSlots).map((d) => [d.id, d.rfFastAckSlots.map((s) => ({ ...s }))]));
  const restore = () => { for (const d of devices) { if (before.has(d.id)) d.rfFastAckSlots = before.get(d.id); else delete d.rfFastAckSlots; } };
  const changed = new Set();
  const groups = new Map();
  const seen = new Set();
  const sameGroup = (x, info, ga) => { if (slotIndex(x, ga) < 0) return false; const i = infoOf(x); return !!i && i.doa === info.doa && i.cls === info.cls; };
  for (const { device, ga, add = false } of touched) {
    const key = `${device}\u0000${ga}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const d = byId.get(device);
    const info = d ? infoOf(d) : null;
    if (!info) continue;
    const at = slotIndex(d, ga);
    const receives = receivesOf(d, ga);
    if (receives === true && at < 0) {
      const taken = devices.filter((x) => x !== d && sameGroup(x, info, ga)).map((x) => x.rfFastAckSlots[slotIndex(x, ga)].number);
      const number = firstFreeSlot(taken);
      if (number === null) { restore(); return { changed: new Set(), limit: { device, ga } }; }
      (d.rfFastAckSlots ??= []).push({ ga, number });
      changed.add(d.id);
    } else if (receives === false && at >= 0 && !add) {
      d.rfFastAckSlots.splice(at, 1);
      if (!d.rfFastAckSlots.length) delete d.rfFastAckSlots;
      changed.add(d.id);
      groups.set(`${ga}\u0000${info.doa}\u0000${info.cls}`, { ga, info });
    }
  }
  for (const { ga, info } of groups.values()) {
    const members = devices.filter((x) => sameGroup(x, info, ga));
    const items = members.map((x) => x.rfFastAckSlots[slotIndex(x, ga)]);
    const nums = items.map((s) => s.number);
    closeSlotGaps(items.filter((s) => s.number >= 1));
    items.forEach((s, i) => { if (s.number !== nums[i]) changed.add(members[i].id); });
  }
  return { changed, limit: null };
}

export function slotClassOf(rf) {
  if (rf?.multi !== true) return null;
  const cls = rf.rx?.includes('Slow') ? 'slow' : rf.rx?.includes('ReadyFast') || rf.semi ? 'fast' : null;
  return cls ? { cls, semi: rf.semi === true } : null;
}

export function duplicateSlot({ devices, infoOf }) {
  const seen = new Map();
  for (const d of devices) {
    const info = (d.rfFastAckSlots?.length ? infoOf(d) : null);
    if (!info) continue;
    for (const s of d.rfFastAckSlots) {
      if (!(s.number >= 1)) continue;
      const key = `${s.ga}\u0000${info.doa}\u0000${info.cls}\u0000${s.number}`;
      if (seen.has(key)) return { ga: s.ga, number: s.number, devices: [seen.get(key), d.id] };
      seen.set(key, d.id);
    }
  }
  return null;
}

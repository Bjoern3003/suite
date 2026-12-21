
const u32 = (n) => [(n >>> 24) & 0xff, (n >> 16) & 0xff, (n >> 8) & 0xff, n & 0xff];

export const appIdBytes = (own) => [own.manufacturer >> 8, own.manufacturer & 0xff, own.number >> 8, own.number & 0xff, own.version];

export function loadObject(dev, id, { alloc = null, segments = [], writes = [], appId = null }) {
  const lsm = dev.lsm;
  lsm.event(id, [1]);
  if (alloc !== null) lsm.event(id, [3, 0x0b, ...u32(alloc), 1, 0]);
  for (const s of segments) lsm.event(id, [3, 0x00, s.start >> 8, s.start & 0xff, s.length >> 8, s.length & 0xff, 0x32, 0x02, 0x80]);
  for (const [addr, bytes] of writes) dev.writeMemory(addr === null ? lsm.ptr(id) : addr, bytes);
  if (appId) {
    const props = dev.objects[id]?.props;
    if (props) props.get(13)?.set(appId);
    else lsm.event(id, [3, 0x02, 0, 0, 0, ...appId]);
  }
  lsm.event(id, [2]);
}

export function preloadSystemB(dev, { model, image, appId }) {
  const seg = model.segments.find((s) => s.lsm === 4);
  const parts = { 1: image.tables.address, 2: image.tables.association, 3: new Uint8Array(0), 4: image.memory.subarray(0x8000, 0x8000 + (seg?.size ?? 0)) };
  for (const id of [1, 2, 3, 4]) loadObject(dev, id, { alloc: Math.max(parts[id].length, 1), writes: [[null, parts[id]]], appId: id === 4 ? appIdBytes(appId) : null });
  return dev;
}

export function preloadBim(dev, { model, image, appId }) {
  const { tables, segments } = model;
  const placed = segments.filter((s) => s.address !== null && s.address !== undefined);
  const ownerOf = (s) => (s.id === tables.address.seg ? 1 : s.id === tables.association.seg ? 2 : 3);
  for (const id of [1, 2, 3]) {
    const mine = placed.filter((s) => ownerOf(s) === id);
    loadObject(dev, id, { segments: mine.map((s) => ({ start: s.address, length: s.size })), writes: mine.map((s) => [s.address, image.memory.subarray(s.address, s.address + s.size)]), appId: id === 3 ? appIdBytes(appId) : null });
  }
  return dev;
}

export function preloadCoupler(dev, { gas }) {
  const spec = dev.profile.coupler;
  if (spec.deviceLsm !== null) {
    const l = dev.lsm;
    l.event(spec.deviceLsm, [4]); l.event(spec.deviceLsm, [1]);
    dev.objects[spec.deviceLsm].props.get(13)?.set([0x00, 0xfa, 0xf2, 0x20, 0x01]);
    l.event(spec.routerLsm, [4]); l.event(spec.routerLsm, [1]);
    l.event(spec.routerLsm, [3, 0x0b, ...u32(spec.filter.size), 0, 0]);
    dev.coupler.setGas(gas);
    l.event(spec.routerLsm, [2]); l.event(spec.deviceLsm, [2]);
  } else {
    dev.coupler.setGas(gas);
    if (spec.style === 'legacy') dev.writeMemory(0x010d, [0xff]);
  }
  return dev;
}

export function preload(dev, { model, image, appId, gas } = {}) {
  const family = dev.profile.family;
  if (family === 'systemB') return preloadSystemB(dev, { model, image, appId });
  if (family === 'bim') return preloadBim(dev, { model, image, appId });
  if (family === 'coupler') return preloadCoupler(dev, { gas: gas ?? [] });
  throw new RangeError(`Vorladen: Familie „${family}“ hat keinen Ladeablauf (BCU 1/BCU 2: memoryImage von createDummy und forceLoaded)`);
}

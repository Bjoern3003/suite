
const hex4 = (n) => n.toString(16).padStart(4, '0');
const encodeSerial = (s) => s.toLowerCase().replace(/[^0-9a-z.-]/g, (c) => `_${hex4(c.charCodeAt(0))}`);
const encodePort = (s) => s.toLowerCase().replace(/[^0-9a-z._-]+/g, '-');

const idOf = (d, withPort) => [
  hex4(d.vendorId), hex4(d.productId), ...(d.serial ? [encodeSerial(d.serial)] : []), ...(withPort || !d.serial ? ['port', encodePort(d.port)] : []),
  ...(d.interfaceNumber === null ? [] : [`if${d.interfaceNumber}`]), ...(d.collection === null ? [] : [`col${d.collection}`]),
].join(':');

export function withIds(found) {
  const count = new Map();
  for (const d of found) count.set(idOf(d), (count.get(idOf(d)) ?? 0) + 1);
  return found.map((d) => ({
    id: idOf(d, count.get(idOf(d)) > 1), vendorId: d.vendorId, productId: d.productId, serial: d.serial, name: d.name, manufacturer: d.manufacturer,
    path: d.path,
  }));
}

export const fallbackName = (vendorId, productId) => `KNX-USB ${hex4(vendorId)}:${hex4(productId)}`.toUpperCase();

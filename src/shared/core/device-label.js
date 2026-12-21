
export const NO_ADDRESS = '-.-.-';
export const DESCRIPTION_MAX = 50;

export function deviceName(device) {
  return String(device?.name || device?.product?.text || '').trim();
}

export function deviceAddressText(device) {
  if (device?.address) return String(device.address);
  const line = device?.line || device?.parkedOn;
  if (line && /^\d+\.\d+$/.test(line)) return `${line}.-`;
  return NO_ADDRESS;
}

export function deviceDescriptionText(device) {
  return String(device?.description ?? '').slice(0, DESCRIPTION_MAX)
    .replace(/\r\n?|\n/g, ' ').trim().replace(/ {2,}/g, ' ');
}

const NAME_ORDER = new Intl.Collator('de', { numeric: true, sensitivity: 'base' });
const addressParts = (a) => (a ? String(a).split('.').map(Number) : null);
function orderKey(d) {
  const a = addressParts(d?.address);
  if (a) return [a[0] ?? 0, a[1] ?? 0, a[2] ?? 0];
  const l = addressParts(d?.line || d?.parkedOn);
  return l ? [l[0] ?? 0, l[1] ?? 0, -1] : [Infinity, 0, 0];
}
export function compareDevicesByAddress(a, b) {
  const ka = orderKey(a);
  const kb = orderKey(b);
  for (let i = 0; i < 3; i++) if (ka[i] !== kb[i]) return ka[i] < kb[i] ? -1 : 1;
  return NAME_ORDER.compare(deviceName(a), deviceName(b));
}

export function deviceLabel(device, { description = true } = {}) {
  return [deviceAddressText(device), description ? deviceDescriptionText(device) : '', deviceName(device)].filter(Boolean).join(' ');
}

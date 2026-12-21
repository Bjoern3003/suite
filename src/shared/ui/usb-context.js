import { displayManufacturer } from '../core/meta.js';
import { expectedApp } from '../core/device-app.js';
import { deviceName } from '../core/device-label.js';

export function projectDevice(d) {
  const makerId = d.product?.manufacturerId ? String(d.product.manufacturerId).toUpperCase() : null;
  return { name: deviceName(d), makerId, maker: makerId ? displayManufacturer(makerId, d.product.manufacturer, d.appId ? expectedApp(d.appId)?.number : undefined) : null };
}
export function projectDeviceAt(project, ia) {
  const d = project?.devices?.find((x) => { const a = String(x.address ?? '').split('.').map(Number); return a.length === 3 && ((a[0] << 12) | (a[1] << 8) | a[2]) === ia; });
  return d ? projectDevice(d) : null;
}

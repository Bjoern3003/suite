import { iaText } from '../core/knxip.js';
import { t } from './i18n.js';

export const usbAddress = (info) => (Number.isInteger(info?.ia) ? iaText(info.ia) : '');
export const usbMakerId = (n) => (Number.isInteger(n) && n > 0 && n < 0xffff ? `M-${n.toString(16).toUpperCase().padStart(4, '0')}` : null);

const deviceOf = (info, context) => (Number.isInteger(info?.ia) ? context?.deviceAt?.(info.ia) ?? null : null);
function makerText(info, context) {
  const id = usbMakerId(info?.manufacturer);
  if (!id) return null;
  const device = deviceOf(info, context);
  return (device?.makerId === id ? device.maker : null) || info.makerName || id;
}

export function usbConflict(info, context) {
  const device = deviceOf(info, context);
  const id = usbMakerId(info?.manufacturer);
  if (!device?.makerId || !id || device.makerId === id) return null;
  return { address: usbAddress(info), name: device.name || device.maker || device.makerId, project: device.maker || device.makerId, maker: makerText(info, context) };
}
export function usbConflictText(info, context) {
  const c = usbConflict(info, context);
  return c ? t('Die Adresse {address} der KNX-USB-Schnittstelle hat im Projekt das Gerät „{name}“, der Hersteller passt aber nicht ({project} im Projekt, {maker} an der Schnittstelle). Womöglich ist es ein anderes Gerät.', c) : '';
}

export function usbRows(info, context = null, { live = false } = {}) {
  if (!info) return [];
  const bus = live && typeof info.busConnected === 'boolean' ? (info.busConnected ? t('angeschlossen') : t('nicht angeschlossen')) : '';
  return [
    [t('Individualadresse'), usbAddress(info)],
    [t('Projektgerät'), deviceOf(info, context)?.name],
    [t('Hersteller'), makerText(info, context)],
    [t('KNX-Bus'), bus],
  ].filter(([, value]) => value);
}
export const usbDetails = (info, context = null, options = {}) =>
  [...usbRows(info, context, options).map(([label, value]) => t('{label}: {value}', { label, value })), usbConflictText(info, context)].filter(Boolean).join('\n');

export function usbNotes(info, context = null, { live = true } = {}) {
  const out = [];
  const add = (id, text) => out.push({ level: 'warning', id: `usb-${id}`, text, group: 'usb' });
  if (live && info?.busConnected === false) add('bus', t('An der KNX-USB-Schnittstelle ist kein KNX-Bus angeschlossen.'));
  const conflict = usbConflictText(info, context);
  if (conflict) add('device', conflict);
  return out;
}

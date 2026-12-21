import { N_ } from '../bridge/editor-core.mjs';
import { isIpDevice, BACKBONE_LINE } from './ip-device.mjs';
import { isRfDevice } from './rf-device.mjs';

const MEDIUM_OF = { 'MT-0': 'TP', 'MT-2': 'RF', 'MT-5': 'IP' };

export function productMedia(info, mask) {
  const listed = [...new Set((info?.mediumTypes ?? []).map((t) => MEDIUM_OF[t]).filter(Boolean))];
  const media = listed.length ? listed : [isIpDevice(mask) ? 'IP' : isRfDevice(mask) ? 'RF' : 'TP'];
  if (info?.ipEnabled === true && !media.includes('IP') && !isRfDevice(mask)) media.push('IP');
  return media;
}

export function busMedium(config, line, segment = 0) {
  if (line === BACKBONE_LINE && !segment) return 'IP';
  if (/^\d+\.0$/.test(line) || line === BACKBONE_LINE) return 'TP';
  return config.lines.find((l) => l.id === line)?.media?.[segment] ?? 'TP';
}

export const mediumNames = (list) => list.join(', ');

export function productLabel(info, hex) {
  let c = null;
  try { c = info?.catalog?.() ?? null; } catch { c = null; }
  if (c?.name) return c.orderNumber ? `${c.name} (${c.orderNumber})` : c.name;
  return info?.key ?? hex;
}

export function mediumVerdict({ info = null, mask, device = null }, bus) {
  const media = productMedia(info, mask);
  const hex = mask === null || mask === undefined ? '' : mask.toString(16).toUpperCase().padStart(4, '0');
  const line = bus.line ?? String(bus.id ?? '').split('#')[0];
  const segment = bus.segment ?? 0;
  const id = bus.id ?? (segment ? `${line}#${segment}` : line);
  const onBackbone = line === BACKBONE_LINE && !segment;
  const medium = onBackbone ? 'IP' : bus.medium === 'RF' ? 'RF' : 'TP';
  const fail = () => ({ code: 'mediumMismatch', text: device === null ? N_('Das Produkt „{product}“ ist für das Medium {media} bestimmt und passt nicht auf den Bus {bus} ({medium})') : N_('Gerät {device}: Das Produkt „{product}“ ist für das Medium {media} bestimmt und passt nicht auf den Bus {bus} ({medium})'), params: { ...(device === null ? {} : { device }), product: productLabel(info, hex), media: mediumNames(media), bus: id, medium } });
  if (isIpDevice(mask)) return onBackbone ? null : fail();
  if (!media.includes(medium)) return fail();
  if (isRfDevice(mask) !== (medium === 'RF')) return fail();
  return null;
}

export const deviceFitsBus = mediumVerdict;

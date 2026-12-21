import { deviceLabel } from '../core/device-label.js';
import { currentSettings } from './settings.js';

export const descriptionInNameOf = (settings) => settings?.descriptionInName === true;

export function descriptionInNameOn() {
  let settings = null;
  try { settings = currentSettings(); } catch { }
  return descriptionInNameOf(settings);
}

export const treeDeviceLabel = (device) => deviceLabel(device, { description: descriptionInNameOn() });

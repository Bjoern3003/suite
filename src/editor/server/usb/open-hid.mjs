import { openLinuxHid } from './hid-linux.mjs';
import { openNativeHid } from './hid-native.mjs';
import { isKnxHid } from './knx-hid.mjs';
import { NATIVE_PLATFORMS } from './node-hid.mjs';
import { usbError } from './usb-error.mjs';

export async function openHid(device, { platform = process.platform, ...options } = {}) {
  if (!isKnxHid(device)) throw usbError('usbOpen', 'not a KNX interface');
  if (NATIVE_PLATFORMS.includes(platform)) return openNativeHid(device, { platform, ...options });
  if (platform === 'linux') return openLinuxHid(device, options);
  throw usbError('usbUnsupported', platform);
}

import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { failureReason, usbError } from './usb-error.mjs';

export const NATIVE_PLATFORMS = Object.freeze(['win32', 'darwin']);

export function loadNodeHid({
  platform = process.platform, env = process.env, resourcesPath = process.resourcesPath, exists = fs.existsSync, makeRequire = createRequire,
} = {}) {
  if (!NATIVE_PLATFORMS.includes(platform)) throw usbError('usbUnsupported', platform);
  if (env.OPENKNX_USB === 'off') throw usbError('usbUnsupported', 'OPENKNX_USB=off');
  const bundled = resourcesPath ? path.join(resourcesPath, 'native', 'node-hid.cjs') : null;
  try {
    const hid = makeRequire(import.meta.url)(bundled && exists(bundled) ? bundled : 'node-hid');
    hid.getHidapiVersion();
    return hid;
  } catch (e) { throw usbError('usbUnsupported', failureReason(e)); }
}

export function createNodeHidLoader(options) {
  let result = null;
  return () => {
    if (!result) { try { result = { hid: loadNodeHid(options) }; } catch (error) { result = { error }; } }
    if (result.error) throw result.error;
    return result.hid;
  };
}

export const nodeHid = createNodeHidLoader();

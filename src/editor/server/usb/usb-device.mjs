import { openHid } from './open-hid.mjs';
import { openUsbSession } from './usb-session.mjs';

export async function openUsbDevice({ device, openPort = openHid, ...options }) {
  const port = await openPort(device);
  return openUsbSession({ port, device, ...options });
}

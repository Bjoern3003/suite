import { createHidList } from './hid-list.mjs';
import { openUsbDevice } from './usb-device.mjs';

export const systemUsb = (env = process.env) => (env.OPENKNX_USB === 'off' ? null : { list: createHidList(), open: openUsbDevice });

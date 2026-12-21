
export const VID = Object.freeze({ RASPBERRY_PI: 0x2E8A, ESPRESSIF: 0x303A, SILABS: 0x10C4, WCH: 0x1A86, FTDI: 0x0403 });
export const PID_ESP_USB_JTAG_SERIAL = 0x1001;

const BRIDGES = [
  { vid: VID.SILABS, pid: 0xEA60, label: 'Silicon Labs CP210x' },
  { vid: VID.WCH, pid: null, label: 'WCH CH340/CH9102' },
  { vid: VID.FTDI, pid: 0x6001, label: 'FTDI FT232' },
  { vid: VID.FTDI, pid: 0x6015, label: 'FTDI FT231X' },
];

const UNKNOWN = Object.freeze({ chip: null, kind: 'unknown', label: null, certain: false });

export const needsDtr = (chip, kind) => chip === 'rp2040' || (chip === 'esp32' && kind === 'native');

export function classifyUsb(vendorId, productId) {
  if (!Number.isInteger(vendorId)) return UNKNOWN;
  if (vendorId === VID.RASPBERRY_PI) return { chip: 'rp2040', kind: 'native', label: 'Raspberry Pi RP2040/RP2350', certain: true };
  if (vendorId === VID.ESPRESSIF) {
    if (productId === PID_ESP_USB_JTAG_SERIAL) return { chip: 'esp32', kind: 'usb-jtag-serial', label: 'Espressif USB-Serial/JTAG', certain: true };
    return { chip: 'esp32', kind: 'native', label: 'Espressif USB', certain: true };
  }
  const b = BRIDGES.find((x) => x.vid === vendorId && (x.pid === null || x.pid === productId));
  if (b) return { chip: 'esp32', kind: 'uart-bridge', label: b.label, certain: false };
  return UNKNOWN;
}

export const isCandidate = (cls) => !!cls && cls.kind !== 'unknown';
export const isAutoAsk = (cls) => !!cls && (cls.chip === 'rp2040' || cls.chip === 'esp32') && cls.kind !== 'bootloader';
export const resetRisk = (cls) => !!cls && cls.chip === 'esp32';

export const posixResetRisk = (cls, platform = 'win32') => (platform === 'linux' || platform === 'darwin') && !!cls && cls.chip === 'esp32' && cls.kind !== 'native';
export const isAutoAskOn = (cls, platform = 'win32') => isAutoAsk(cls) && !posixResetRisk(cls, platform);

export function serialHint(status, reason, platform = 'win32') {
  if (status !== 'busy-or-denied') return null;
  if (platform !== 'linux' && platform !== 'darwin') return 'in-use';
  return reason === 'EACCES' || reason === 'EPERM' ? 'no-permission' : 'in-use';
}

export const REQUEST_FILTERS = Object.freeze([
  { usbVendorId: VID.RASPBERRY_PI },
  { usbVendorId: VID.ESPRESSIF },
  ...BRIDGES.map((b) => (b.pid === null ? { usbVendorId: b.vid } : { usbVendorId: b.vid, usbProductId: b.pid })),
]);

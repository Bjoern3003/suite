import { REQUEST_FILTERS } from '../../usb/usb-ids.mjs';
import { flashEsp, readEspInfo, EspFlashError } from '../../flash-web/esp-rom.mjs';

async function acquirePort({ portName, ident, granted, serial, bridge }) {
  if (granted) {
    if (typeof granted.open !== 'function') throw new EspFlashError('port-lost', 'the released port is not usable any more');
    const info = typeof granted.getInfo === 'function' ? granted.getInfo() : undefined;
    if (Number.isInteger(ident?.vendorId) && Number.isInteger(ident?.productId) && info && (info.usbVendorId !== ident.vendorId || info.usbProductId !== ident.productId)) {
      throw new EspFlashError('wrong-port', `expected ${ident.vendorId}:${ident.productId}, got ${info.usbVendorId}:${info.usbProductId}`);
    }
    return { port: granted, usbInfo: info };
  }
  const named = typeof portName === 'string' && portName.trim() !== '';
  if (named) {
    if (typeof bridge?.allowPort !== 'function') throw new EspFlashError('port-denied', 'no connection to the main process');
    if ((await bridge.allowPort(portName, ident)) !== true) throw new EspFlashError('port-denied', portName);
  }
  const hasIdent = Number.isInteger(ident?.vendorId) && Number.isInteger(ident?.productId);
  let port;
  try {
    port = await serial.requestPort(named ? {} : { filters: hasIdent ? [{ usbVendorId: ident.vendorId, usbProductId: ident.productId }] : REQUEST_FILTERS });
  } catch (e) {
    throw new EspFlashError(named ? 'port-not-found' : 'cancelled', e?.message ?? String(e));
  } finally {
    if (named) { try { await bridge.cancelPort?.(); } catch { } }
  }
  const usbInfo = typeof port.getInfo === 'function' ? port.getInfo() : undefined;
  if (hasIdent && usbInfo && (usbInfo.usbVendorId !== ident.vendorId || usbInfo.usbProductId !== ident.productId)) throw new EspFlashError('wrong-port', `expected ${ident.vendorId}:${ident.productId}, got ${usbInfo.usbVendorId}:${usbInfo.usbProductId}`);
  return { port, usbInfo };
}

export async function flashEspViaWebSerial({
  portName, ident, port: granted, image, kind, onProgress, signal,
  serial = globalThis.navigator?.serial, bridge = globalThis.window?.openknxFlash, flash = flashEsp, ...options
} = {}) {
  if (!serial || typeof serial.requestPort !== 'function') throw new EspFlashError('unsupported', 'Web Serial is not available');
  if (kind !== 'factory' && kind !== 'app') throw new EspFlashError('bad-args', `unknown kind ${kind}`);
  const { port, usbInfo } = await acquirePort({ portName, ident, granted, serial, bridge });
  return flash({ port, image, kind, usbInfo, onProgress, signal, ...options });
}

export async function readEspInfoViaWebSerial({
  portName, ident, port: granted, onProgress, signal,
  serial = globalThis.navigator?.serial, bridge = globalThis.window?.openknxFlash, read = readEspInfo, ...options
} = {}) {
  if (!serial || typeof serial.requestPort !== 'function') throw new EspFlashError('unsupported', 'Web Serial is not available');
  const { port, usbInfo } = await acquirePort({ portName, ident, granted, serial, bridge });
  return read({ port, usbInfo, onProgress, signal, ...options });
}

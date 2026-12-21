import { contextBridge, ipcRenderer } from 'electron';
import { FLASH_PORT_CHANNEL, FLASH_PORT_CANCEL_CHANNEL } from './flash-port.mjs';
import { OPEN_LOCAL_NETWORK_CHANNEL } from './system-settings.mjs';

try {
  contextBridge.exposeInMainWorld('openknxFlash', Object.freeze({
    allowPort: (portName, ident) => ipcRenderer.invoke(FLASH_PORT_CHANNEL, String(portName ?? ''), ident && typeof ident === 'object' ? { vendorId: ident.vendorId, productId: ident.productId, serialNumber: ident.serialNumber } : null),
    cancelPort: () => ipcRenderer.invoke(FLASH_PORT_CANCEL_CHANNEL),
  }));
} catch { }

try {
  contextBridge.exposeInMainWorld('openknxSystem', Object.freeze({
    openLocalNetworkSettings: () => ipcRenderer.invoke(OPEN_LOCAL_NETWORK_CHANNEL),
  }));
} catch { }

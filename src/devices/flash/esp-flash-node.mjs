import { flashEsp, readEspInfo, EspFlashError } from '../flash-web/esp-rom.mjs';
import { createBridgePort, comName } from '../serial/bridge-port.mjs';

export const LOCAL_FLASH_PLATFORMS = Object.freeze(['win32']);

export function canFlashLocally(platform = process.platform) {
  return LOCAL_FLASH_PLATFORMS.includes(platform);
}

function openLocalPort({ path, usbInfo, signal, platform, spawn, powershell, env }) {
  if (!canFlashLocally(platform)) throw new EspFlashError('unsupported-platform', `local flashing needs Windows (PowerShell bridge), not ${platform}`);
  if (!comName(path)) throw new EspFlashError('bad-args', `invalid port name ${path}`);
  const portOptions = { path, usbInfo: usbInfo ?? null, signal: signal ?? null };
  if (spawn) portOptions.spawn = spawn;
  if (powershell) portOptions.powershell = powershell;
  if (env) portOptions.env = env;
  return createBridgePort(portOptions);
}

export const LOCAL_FLASH_BAUD = 460800;

export async function flashEspLocal({ path, image, kind, usbInfo, onProgress, signal, platform = process.platform, spawn, powershell, env, baudRate = LOCAL_FLASH_BAUD, ...rest } = {}) {
  const port = openLocalPort({ path, usbInfo, signal, platform, spawn, powershell, env });
  return flashEsp({ port, image, kind, usbInfo, onProgress, signal, baudRate, ...rest });
}

export async function readEspInfoLocal({ path, usbInfo, onProgress, signal, platform = process.platform, spawn, powershell, env, ...rest } = {}) {
  const port = openLocalPort({ path, usbInfo, signal, platform, spawn, powershell, env });
  return readEspInfo({ port, usbInfo, onProgress, signal, ...rest });
}


export const OPEN_LOCAL_NETWORK_CHANNEL = 'openknx-devices:open-local-network-settings';
export const LOCAL_NETWORK_SETTINGS_URL = 'x-apple.systempreferences:com.apple.preference.security?Privacy_LocalNetwork';

export function createOpenLocalNetworkHandler({ openExternal, platform = process.platform }) {
  return async (event) => {
    if (platform !== 'darwin' || !event?.trusted) return false;
    try { await openExternal(LOCAL_NETWORK_SETTINGS_URL); return true; } catch { return false; }
  };
}

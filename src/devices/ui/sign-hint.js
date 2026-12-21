import { viewStorage } from '../../shared/platform/view-storage.js';

export const SIGN_HINT_KEY = 'openknx.devices.knxprodSignHint';

export function signHintShown(storage = viewStorage) {
  try { return storage().getItem(SIGN_HINT_KEY) !== 'off'; } catch { return true; }
}

export function setSignHintShown(on, storage = viewStorage) {
  try {
    if (on) storage().removeItem(SIGN_HINT_KEY); else storage().setItem(SIGN_HINT_KEY, 'off');
    return true;
  } catch { return false; }
}

import { viewStorage } from '../platform/view-storage.js';

export function createViewFlag(key, standard = true) {
  let session = null;
  return {
    get() {
      try {
        const v = viewStorage().getItem(key);
        if (v === '1') return true;
        if (v === '0') return false;
      } catch { }
      return session ?? standard;
    },
    set(on) {
      session = !!on;
      try { viewStorage().setItem(key, on ? '1' : '0'); } catch { }
    },
  };
}

import { ask } from '../../shared/ui/dialog.js';
import { t } from '../../shared/ui/i18n.js';
import { viewStorage } from '../../shared/platform/view-storage.js';

const SEEN_KEY = 'openknx.devices.storageNoticeSeen';
const seen = () => { try { return viewStorage().getItem(SEEN_KEY); } catch { return null; } };
const remember = (v) => { try { viewStorage().setItem(SEEN_KEY, v); } catch { } };
const forget = () => { try { if (viewStorage().getItem(SEEN_KEY) !== null) viewStorage().removeItem(SEEN_KEY); } catch { } };

let shown = null;
export const resetStorageNotice = () => { shown = null; };

export function createStorageNotice({ store, onError = () => {} }) {
  let alive = true;
  const check = () => {
    if (!alive || !store.state.loaded) return;
    const s = store.state.storage;
    const n = s?.notice ?? null;
    if (!n) { shown = null; forget(); return; }
    const id = JSON.stringify([n.text, n.params ?? null]);
    if (shown === id) return;
    shown = id;
    if (!s.locked && seen() === id) return;
    void ask(t(n.text, n.params ?? undefined), { title: t('OpenKNX Gerätemanager'), kind: 'error', icon: 'alert-circle-outline', buttons: [{ label: t('OK'), value: true, primary: true }] })
      .then(() => { if (!s.locked) remember(id); })
      .catch((e) => onError(e));
  };
  const off = store.on(() => check());
  check();
  return { destroy() { alive = false; off(); } };
}

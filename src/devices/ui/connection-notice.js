import { t } from '../../shared/ui/i18n.js';

export function createConnectionNotice({ state, notify }) {
  let lost = false;
  return {
    update() {
      const now = !!state.loaded && state.connection === 'retry';
      if (now && !lost) notify.showToast(t('Verbindung zum Programm unterbrochen …'), 'offline');
      lost = now;
    },
  };
}

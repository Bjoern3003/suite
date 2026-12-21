import { renderLogCard } from '../../shared/ui/log-card.js';
import { t } from '../../shared/ui/i18n.js';
import { N_ } from '../../shared/core/i18n.js';
import { openTelegramLogDialog } from '../../shared/ui/telegram-log-dialog.js';
import { errorText } from './labels.js';

const WAY_TEXT = { usb: N_('USB'), network: N_('Netzwerk'), knx: N_('KNX') };
const RESULT_TEXT = { ok: N_('Erfolgreich'), warning: N_('Warnung'), cancelled: N_('Abgebrochen'), error: N_('Fehler') };

export const flashLogLabels = () => ({
  title: t('Log vom Aufspielen'),
  colsKey: 'openknx.cols.flashLog',
  empty: t('Noch keine Vorgänge im Log vom Aufspielen.'),
  loadFail: t('Das Log vom Aufspielen konnte nicht geladen werden.'),
  actionText: (a) => `${t(WAY_TEXT[a.way] ?? N_('Aufspielen'))}${a.device ? ` ${a.device}` : ''}`,
  statusText: (a) => (a.result ? t(RESULT_TEXT[a.result] ?? a.result) : (a.open ? t('Läuft') : t('Ohne Ende'))),
});

export function renderFlashLogSection({ api, setStatus }, { sectionHead }) {
  const log = api.flashLog;
  return renderLogCard({ sectionHead, section: 'flash-log', cls: 'settings-flash-log', id: 'devices-settings-flash-telegrams', action: 'flash-log-download',
    title: t('Log vom Aufspielen'),
    hint: t('Für die Fehlersuche: schreibt beim Aufspielen über KNX jedes Telegramm des Vorgangs mit in flash.log. Ohne den Schalter stehen nur die Schritte darin; jedes Aufspielen ist ein eigener Eintrag.'),
    checkLabel: t('Telegramme in flash.log schreiben'),
    loadStatus: async () => { const s = await log.status(); return { on: s?.telegrams === true, exists: !!s?.exists }; },
    onToggle: async (box, card) => {
      const on = box.checked;
      try { const s = await log.setTelegrams(on); card.refresh({ on: s?.telegrams === true, exists: !!s?.exists }); } catch (e) { box.checked = !on; setStatus(errorText(e), true); }
    },
    onDownload: () => { openTelegramLogDialog(document.body, { api: log, setStatus, labels: flashLogLabels() }); } });
}

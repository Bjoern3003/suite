import { t } from './bridge/editor-ui.mjs';

const cardLabel = (c) => (c.card ? (c.card.name ? `${c.card.name} (${c.card.address})` : c.card.address) : '–');

export function couplingStatus(c) {
  if (!c?.available) return null;
  if (c.coupled) return { coupled: true, label: t('Online'), tip: t('Gekoppelt an den echten Bus über {card}', { card: cardLabel(c) }) };
  const why = c.reason === 'disabled' ? t('Virtual ist ausgeschaltet.')
    : c.reason === 'option' ? t('Dieser Start läuft ohne Verbindung zum Netz.')
      : c.reason === 'tests' ? t('Unter Tests ({env} gesetzt) wird nie an den echten Bus gekoppelt.', { env: c.env ?? c.blocked ?? '' })
        : c.reason === 'off' ? t('Das KNXnet/IP-Routing ist in den Einstellungen ausgeschaltet.')
          : c.reason === 'error' ? t('Die Kopplung lässt sich nicht herstellen: {reason}', { reason: c.error?.code ?? c.error?.message ?? '' })
            : t('Virtual läuft auf keiner Netzwerkkarte des LAN (unter Einstellungen → Netzwerk eine Karte wählen).');
  return { coupled: false, label: t('Nicht verbunden'), tip: why };
}

export function virtualLabel(c, base = t('Virtual')) {
  const s = couplingStatus(c);
  return s?.coupled ? `${base} (${s.label})` : base;
}

import { t } from '../../shared/ui/i18n.js';
import { N_ } from '../../shared/core/i18n.js';

export function errorText(e) {
  if (e?.code === 'network') return t(N_('Der Server des OpenKNX Gerätemanagers ist nicht erreichbar'));
  if (e?.text) return t(e.text, e.params ?? undefined);
  return e?.message || t(N_('Unbekannter Fehler'));
}

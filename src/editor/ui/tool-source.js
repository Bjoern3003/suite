import { t } from '../../shared/ui/i18n.js';
import { N_ } from '../../shared/core/i18n.js';

const ROUTING_SOURCE = N_('Absender {ia} (Routing, automatisch ermittelt)');

export const sourceText = (source) => (source?.kind === 'routing' && source.ia ? t(ROUTING_SOURCE, { ia: source.ia }) : '');

import { N_ } from '../core/i18n.js';
import { t } from './i18n.js';

const KIND_TEXT = {
  ia: N_('Programmieren(PA)'), full: N_('Programmieren(Appl.)'), partial: N_('Programmieren(Part.)'),
  unloadApp: N_('Entladen(Appl.)'), unloadIa: N_('Entladen(PA)'), unloadAll: N_('Entladen(PA+Appl.)'), factoryReset: N_('Werkszustand'), restart: N_('Neustart'),
};
export const kindText = (kind) => t(KIND_TEXT[kind] ?? KIND_TEXT.full);

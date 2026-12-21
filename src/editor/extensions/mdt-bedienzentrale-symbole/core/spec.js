import { N_ } from '../../../../shared/core/i18n.js';
import { SYMBOL_DEVICES } from '../../../core/symbol-devices.js';

const DEVICE = SYMBOL_DEVICES['mdt-bedienzentrale-symbole'];

export const SPEC = Object.freeze({
  id: 'bedienzentrale',
  addinId: DEVICE.addinId,
  count: DEVICE.count,
  locked: 0,
  special: 0,
  functional: [N_('Temperatur'), N_('Mode: Komfort'), N_('Mode: Standby'), N_('Mode: Nacht'), N_('Frostschutz'), N_('Hitzeschutz'), N_('Kühlen'), N_('Heizen')],
  paramPrefix: null,
  generations: null,
  library: {
    load: async () => (await import('../../shared/symbols/library/bedienzentrale.js')).BEDIENZENTRALE_SYMBOLS,
  },
});

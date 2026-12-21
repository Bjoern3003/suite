import { SYMBOL_DEVICES } from '../../core/symbol-devices.js';
import { SPEC } from './core/spec.js';

export default {
  id: 'mdt-glastaster-symbole',
  name: 'MDT Glastaster-Symbole',
  maker: 'M-0083',
  makerName: 'MDT',
  addinId: SPEC.addinId,
  devices: SYMBOL_DEVICES['mdt-glastaster-symbole'].devices,
  tab: { title: 'Symbole', icon: 'apps' },
  load: async () => {
    const { mountSymbols } = await import('../shared/symbols/ui/tab.js');
    return { mount: (host, context) => mountSymbols(host, context, SPEC) };
  },
};

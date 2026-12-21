import { N_ } from '../../core/i18n.js';
import { hasLogicChannel } from './core/present.js';
import { revealTarget } from './core/reveal.js';

export default {
  id: 'openknx-logik',
  name: 'OpenKNX Logikviewer',
  maker: 'M-00FA',
  makerName: 'OpenKNX',
  devices: [{ application: 'M-00FA_A-', text: N_('OpenKNX-Geräte mit Logikmodul') }],
  tab: { title: 'Logikviewer', icon: 'blur' },
  hasContent: hasLogicChannel,
  reveal: { label: N_('Im Logikviewer zeigen'), target: revealTarget },
  load: async () => {
    const { mountLogic } = await import('./ui/view.js');
    return { mount: (host, context) => mountLogic(host, context) };
  },
};

import { N_ } from '../../shared/core/i18n.js';
import { matchesApplication } from '../../shared/core/extension-match.js';

export const SYMBOL_DEVICES = Object.freeze({
  'mdt-glastaster-symbole': Object.freeze({
    addinId: 'M0083-A0041', count: 36,
    devices: [
      { application: 'M-0083_A-008A', text: N_('Glastaster Serie .01') },
      { application: 'M-0083_A-008B', text: N_('Glastaster Serie .01') },
      { application: 'M-0083_A-018A', text: N_('Glastaster Serie .02') },
      { application: 'M-0083_A-018B', text: N_('Glastaster Serie .02') },
      { application: 'M-00FA_A-F050', text: N_('Glastaster (Testprodukt)') },
    ],
  }),
  'mdt-bedienzentrale-symbole': Object.freeze({
    addinId: 'M0083-A00D1', count: 20,
    devices: [{ application: 'M-0083_A-0054', text: N_('Bedienzentrale Smart') }],
  }),
});

export function symbolDeviceOf(extensionId, applicationId) {
  const d = typeof extensionId === 'string' && Object.hasOwn(SYMBOL_DEVICES, extensionId) ? SYMBOL_DEVICES[extensionId] : null;
  return d && matchesApplication(d, applicationId) ? d : null;
}

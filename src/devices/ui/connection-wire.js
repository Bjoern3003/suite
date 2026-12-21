import { createConnectionSelect } from '../../shared/ui/connection-select.js';
import { errorText } from './labels.js';
import { changeInterfaceAddress } from '../../shared/ui/interface-address-dialog.js';

export function wireConnectionSelect({ host, api, showNote, onActive = () => {}, onManage = null }) {
  const toError = (e) => { throw new Error(errorText(e)); };
  return createConnectionSelect(host, {
    api: { state: () => api.knxState().then((s) => { onActive(s?.active ?? null, { keyMissing: Array.isArray(s?.routingKeyMissing) && s.routingKeyMissing.includes(s?.active) }); return s; }, toError), setActive: (key) => api.setKnxActive(key).catch(toError) },
    onManage,
    onAddress: api.diagnostics?.interfaceAddress ? (entry) => changeInterfaceAddress({ api: api.diagnostics.interfaceAddress, ...entry, app: 'devices', report: showNote }) : null,
    onError: showNote,
  });
}

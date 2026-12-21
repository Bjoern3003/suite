import { t } from './i18n.js';
import { parseAddress } from '../core/line-scan.js';
import { iaText } from '../core/knxip.js';
import { deviceName } from '../core/device-label.js';
import { tunnelsOf, tunnelIsHost } from '../core/tunnels.js';

const normal = (text) => { const n = parseAddress(text); return n === null ? null : iaText(n); };

export function projectAddressOwner(project, address, exceptId = null) {
  const want = normal(address);
  if (!want) return '';
  for (const d of project?.devices ?? []) {
    if (d.id === exceptId) continue;
    if (d.address && normal(d.address) === want) return deviceName(d);
    const line = d.address ? String(d.address).split('.').slice(0, 2).join('.') : d.parkedOn;
    if (!line) continue;
    const slots = tunnelsOf(d);
    for (let i = 0; i < slots.length; i++) {
      if (!tunnelIsHost(slots[i]) && Number.isInteger(slots[i].address) && normal(`${line}.${slots[i].address}`) === want) return `${deviceName(d)}, ${t('Tunnel {n}', { n: i + 1 })}`;
    }
  }
  return '';
}

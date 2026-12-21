import { CONNECTION_AUTO } from '../../../shared/core/knxip.js';
import { cloudSerialOf } from '../../../shared/core/cloud-connect.js';
import { usbIdOf } from '../../../shared/core/usb-connect.js';

const KEY_RE = /^(tunnel:[0-9.]{7,15}:\d{1,5}|routing:[^\0\r\n]{1,200})$/;

export const validProjectChoice = (key) => key === null || key === CONNECTION_AUTO || (typeof key === 'string' && (KEY_RE.test(key) || cloudSerialOf(key) !== null || usbIdOf(key) !== null));

export function createProjectConnections({ onForget = null } = {}) {
  const map = new Map();
  const monitors = new Map();
  return {
    get: (prj) => map.get(prj) ?? null,
    set(prj, key) {
      if (typeof prj !== 'string' || !prj) return;
      if (key === null || key === undefined || key === CONNECTION_AUTO) map.delete(prj); else map.set(prj, key);
    },
    monitorCloud: (id) => monitors.get(id) ?? null,
    setMonitorCloud(id, choice) { if (choice) monitors.set(id, choice); else monitors.delete(id); },
    forget: (prj) => { map.delete(prj); for (const [id, c] of monitors) if (c.project === prj) monitors.delete(id); try { onForget?.(prj); } catch { } },
    choices: () => Object.fromEntries(map),
  };
}

import { isIPv4 } from './ip-config.js';

export const BACKBONE_SECURITY = Object.freeze(['auto', 'on', 'off']);
const TO_ETS = { auto: 'Auto', on: 'On', off: 'Off' };
const FROM_ETS = { Auto: 'auto', On: 'on', Off: 'off' };

export const backboneSecurityFromEts = (attr) => FROM_ETS[attr] ?? null;
export const backboneSecurityToEts = (v) => TO_ETS[v] ?? null;
export const backboneSecurityOf = (project) => (BACKBONE_SECURITY.includes(project?.backboneSecurity) ? project.backboneSecurity : 'auto');

export function backboneSecure({ mode = 'auto', hasKey = false } = {}) {
  return !!hasKey && mode !== 'off';
}

export const projectBackboneSecure = (project) => backboneSecure({ mode: backboneSecurityOf(project), hasKey: project?.backboneKeyed === true });

export function backboneWantsKey(mode, ipDevices = []) {
  if (mode === 'on') return true;
  if (mode === 'off') return false;
  return ipDevices.length > 0 && ipDevices.every((d) => !!d.secureApp && d.secureCommissioning === true);
}

export function isMulticastAddress(s) {
  if (!isIPv4(s)) return false;
  const first = +s.split('.')[0];
  return first >= 224 && first <= 239;
}

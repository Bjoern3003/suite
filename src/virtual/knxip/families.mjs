import { FAMILY } from '../bridge/editor-core.mjs';

export const TCP_SUPPORTED = true;

export const DEFAULT_IP_SERVICES = Object.freeze({ core: 1, deviceManagement: 1, tunnelling: 1, routing: 0 });

export function serviceFamilies(ipServices = DEFAULT_IP_SERVICES, { tcp = TCP_SUPPORTED } = {}) {
  const s = { ...DEFAULT_IP_SERVICES, ...(ipServices ?? {}) };
  const core = Math.max(1, Math.min(s.core, tcp ? 2 : 1));
  const out = [[FAMILY.CORE, core]];
  if (s.deviceManagement) out.push([FAMILY.DEVICE_MGMT, s.deviceManagement]);
  if (s.tunnelling) out.push([FAMILY.TUNNELLING, Math.min(s.tunnelling, core >= 2 ? 2 : 1)]);
  if (s.routing) out.push([FAMILY.ROUTING, s.routing]);
  return out;
}

export const SECURE_IP_SERVICES = Object.freeze({ core: 2, deviceManagement: 2, tunnelling: 2, routing: 2 });
export const SECURITY_FAMILY_VERSION = 1;

export function secureFamilies(list) {
  const min = { [FAMILY.CORE]: SECURE_IP_SERVICES.core, [FAMILY.DEVICE_MGMT]: SECURE_IP_SERVICES.deviceManagement, [FAMILY.TUNNELLING]: SECURE_IP_SERVICES.tunnelling, [FAMILY.ROUTING]: SECURE_IP_SERVICES.routing };
  return list.map(([id, v]) => [id, v > 0 && min[id] ? Math.max(v, min[id]) : v]);
}

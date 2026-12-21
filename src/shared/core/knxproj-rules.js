import { child, kids } from './xml.js';
import { isIPv4 } from './ip-config.js';
import { backboneSecurityFromEts } from './backbone-security.js';
import { latencyMsFromEts, syncFractionFromEts } from './backbone-latency.js';
import { passwordsOfAttrs } from './device-security.js';

export const devicePrefixOf = (deviceId) => /^(P-[0-9A-Fa-f]{4}-\d+)_/.exec(deviceId ?? '')?.[1] ?? '';

export const fullGaId = (id, prefix) => (/^P-/.test(id) || !prefix ? id : `${prefix}_${id}`);

export const COM_REF_ATTRS = new Set(['Id', 'RefId', 'Links', 'ChannelId']);

export function deviceSecurityOf(di) {
  const attrs = child(di, 'Security')?.attrs;
  return { secureCommissioning: secureCommissioningOf(attrs), secureLoaded: secureLoadedOf(attrs), ipSecurity: passwordsOfAttrs(attrs), unicastBroadcastBlocking: blockingOfAttrs(attrs) };
}

export function blockingOfAttrs(attrs) {
  return blockingFromEts(attrs?.UnicastBroadcastBlocking);
}
export function blockingFromEts(text) {
  const v = String(text ?? '').trim().toLowerCase();
  return v === 'on' || v === 'off' ? v : 'auto';
}
export const blockingToEts = (mode) => (mode === 'on' ? 'On' : mode === 'off' ? 'Off' : 'Auto');

export function secureCommissioningOf(attrs) {
  return !!attrs?.ToolKey;
}

export function secureLoadedOf(attrs) {
  return !!attrs?.LoadedToolKey;
}

export const channelInstancesOf = (di) => kids(child(di, 'ChannelInstances') ?? { children: [] }, 'ChannelInstance')
  .map((c) => ({ id: c.attrs.Id ?? '', refId: c.attrs.RefId ?? '' }));

export const busInterfaceGasOf = (bi, prefix) => kids(child(bi, 'Connectors'), 'Connector').map((c) => c.attrs.GroupAddressRefId).filter(Boolean).map((g) => fullGaId(g, prefix));

export function installationSettingsOf(attrs) {
  return {
    ipMulticast: isIPv4(attrs.IPRoutingMulticastAddress) ? attrs.IPRoutingMulticastAddress : null,
    backboneSecurity: backboneSecurityFromEts(attrs.IPRoutingBackboneSecurity),
    installationId: /^\d{1,2}$/.test(attrs.InstallationId ?? '') && +attrs.InstallationId <= 15 ? +attrs.InstallationId : null,
    routingLatency: latencyMsFromEts(attrs.IPRoutingLatencyTolerance),
    syncLatencyFraction: syncFractionFromEts(attrs.IPSyncLatencyFraction),
  };
}

export function lastDownloadIso(attrs) {
  const t = attrs.LastDownload ? Date.parse(attrs.LastDownload) : NaN;
  return Number.isFinite(t) ? new Date(t).toISOString() : null;
}

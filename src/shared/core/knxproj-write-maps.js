import { ETS_CHARSET_IDS } from './charset.js';
import { SPACE_USAGE_OF, ETS_USAGE_TAG, isSpaceUsageRef } from './knxproj-read.js';
import { COMPLETION_STATUS, LOADED_FLAGS } from './project-info.js';

export const MEDIUM_REF = { TP: 'MT-0', PL: 'MT-1', RF: 'MT-2', IP: 'MT-5' };
export const SPACE_TYPE = { building: 'Building', buildingPart: 'BuildingPart', floor: 'Floor', room: 'Room', stairway: 'Stairway', corridor: 'Corridor', cabinet: 'DistributionBoard' };
export const ETS_USAGE = Object.fromEntries(Object.entries(ETS_USAGE_TAG).map(([su, tag]) => [SPACE_USAGE_OF[su], tag]));
export const SPACE_USAGE_ID = Object.fromEntries(Object.entries(SPACE_USAGE_OF).map(([id, key]) => [key, id]));

export function etsUsage(key, { style = 'tag', spaceUsages = null, maxSu = null, tags = !maxSu } = {}) {
  if (!key) return null;
  if (style === 'su' && SPACE_USAGE_ID[key]) {
    const id = SPACE_USAGE_ID[key];
    const out = id === 'SU-27' && !spaceUsages?.has('SU-27') ? 'SU-14' : id;
    return maxSu && Number(out.slice(3)) > maxSu ? null : out;
  }
  return tags ? `tag:${ETS_USAGE[key] ?? key}` : null;
}

export function usageStyle(inst) {
  let su = 0;
  let tag = 0;
  const walk = (e) => {
    if (e.name === 'Space' || e.name === 'BuildingPart') {
      const u = e.attrs.Usage;
      if (isSpaceUsageRef(u)) su++; else if (typeof u === 'string' && u.startsWith('tag:')) tag++;
    }
    for (const c of e.children) walk(c);
  };
  walk(inst);
  return su > tag ? 'su' : 'tag';
}
export const CODEPAGE_OF = { ...Object.fromEntries(ETS_CHARSET_IDS.map((id) => [id, id])), 'windows-1252': 'iso-8859-1' };
export const STATUS = COMPLETION_STATUS.map((x) => x.value);
export const SETTABLE_LOADED = new Set(LOADED_FLAGS.map((f) => f.key));

export const ATTR_ORDER = {
  Address: ['Address', 'Name', 'Description', 'Comment'],
  BusInterface: ['RefId', 'Name', 'Description', 'Comment', 'Password', 'PasswordHash', 'IsSecureEnabled'],
  DeviceInstance: ['Id', 'Address', 'Name', 'ProductRefId', 'Hardware2ProgramRefId', 'Comment', 'Description', 'CompletionStatus', 'InstallationHints',
    'SerialNumber', 'ApplicationProgramLoaded', 'CommunicationPartLoaded', 'IndividualAddressLoaded', 'MediumConfigLoaded', 'ParametersLoaded',
    'IsActivityCalculated', 'LastModified', 'CheckSums', 'LoadedImage', 'LastDownload', 'DownloadCounter', 'LastUsedAPDULength', 'ReadMaxAPDULength',
    'ReadMaxRoutingAPDULength', 'UniqueId', 'IsRFRetransmitter', 'Puid'],
  ProjectInformation: ['Name', 'GroupAddressStyle', 'ProjectNumber', 'ContractNumber', 'LastModified', 'ArchivedVersion', 'ProjectStart', 'ProjectEnd',
    'ProjectId', 'Comment', 'CompletionStatus', 'CodePage', 'LastUsedPuid', 'Guid', 'ProjectType'],
  Security: ['LoadedIPRoutingBackboneKey', 'DeviceAuthenticationCode', 'DeviceAuthenticationCodeHash', 'LoadedDeviceAuthenticationCodeHash', 'DeviceManagementPassword',
    'DeviceManagementPasswordHash', 'LoadedDeviceManagementPasswordHash', 'ToolKey', 'LoadedToolKey', 'LoadedMasterSalt', 'SequenceNumber', 'SequenceNumberTimestamp'],
  DeviceCertificate: ['SerialNumber', 'FDSK', 'Password'],
  Installation: ['Name', 'BCUKey', 'IPRoutingMulticastAddress', 'IPRoutingLatencyTolerance', 'IPSyncLatencyFraction', 'IPRoutingBackboneKey', 'IPRoutingBackboneSecurity'],
  GroupAddress: ['Id', 'Address', 'Name', 'Unfiltered', 'Central', 'Comment', 'Description', 'DatapointType', 'Key', 'Security', 'Puid'],
  GroupRange: ['Id', 'RangeStart', 'RangeEnd', 'Name', 'Unfiltered', 'Comment', 'Description', 'Security', 'Puid'],
  Space: ['Id', 'Name', 'Type', 'Usage', 'Number', 'Comment', 'Description', 'CompletionStatus', 'DefaultLine', 'Puid', 'Context'],
  BuildingPart: ['Id', 'Name', 'Type', 'Number', 'Comment', 'Description', 'CompletionStatus', 'DefaultLine', 'Puid', 'Context'],
  Area: ['Id', 'Address', 'Name', 'Comment', 'Description', 'CompletionStatus', 'Puid'],
  Line: ['Id', 'Address', 'Name', 'MediumTypeRefId', 'Comment', 'DomainAddress', 'Description', 'CompletionStatus', 'Puid'],
  Segment: ['Id', 'Name', 'Number', 'MediumTypeRefId', 'DomainAddress', 'MasterSalt', 'Comment', 'CompletionStatus', 'Description', 'Puid'],
  Function: ['Id', 'Name', 'Type', 'Implements', 'Number', 'Comment', 'Description', 'CompletionStatus', 'DefaultGroupRange', 'Puid', 'Context'],
  GroupAddressRef: ['Id', 'Name', 'Role', 'RefId', 'Puid', 'Context'],
  Trade: ['Id', 'Name', 'Number', 'Comment', 'CompletionStatus', 'Description', 'Puid', 'Context'],
};
export function setOrdered(e, k, v) {
  if (v === undefined || v === null || v === '') { delete e.attrs[k]; return; }
  if (k in e.attrs) { e.attrs[k] = String(v); return; }
  const order = ATTR_ORDER[e.name] ?? [];
  const rank = order.indexOf(k);
  const keys = Object.keys(e.attrs);
  const at = rank < 0 ? -1 : keys.findIndex((x) => order.indexOf(x) > rank);
  if (at < 0) { e.attrs[k] = String(v); return; }
  const out = {};
  keys.forEach((x, i) => { if (i === at) out[k] = String(v); out[x] = e.attrs[x]; });
  e.attrs = out;
}

export const ORDER = {
  DeviceInstance: ['ParameterInstanceRefs', 'ComObjectInstanceRefs', 'ChannelInstances', 'ModuleInstances', 'GroupObjectTree', 'AdditionalAddresses',
    'BinaryData', 'IPConfig', 'Security', 'BusInterfaces', 'RfFastAckSlots'],
  ProjectInformation: ['Tags', 'HistoryEntries', 'ToDoItems', 'ProjectTraces', 'DeviceCertificates'],
  Installation: ['Topology', 'Buildings', 'Locations', 'GroupAddresses', 'P2PLinks', 'Trades', 'SplitInfos'],
  Topology: ['Area', 'UnassignedDevices'],
  Area: ['Line'],
  Line: ['Segment'],
  Segment: ['DeviceInstance', 'BusAccess', 'AdditionalGroupAddresses'],
  Space: ['Space', 'DeviceInstanceRef', 'Function'],
  BuildingPart: ['BuildingPart', 'DeviceInstanceRef', 'Function'],
  Buildings: ['BuildingPart'],
  Function: ['GroupAddressRef'],
  Trade: ['Trade', 'DeviceInstanceRef'],
  Trades: ['Trade'],
  Locations: ['Space'],
  GroupRange: ['GroupRange', 'GroupAddress'],
  GroupRanges: ['GroupRange'],
};

export const LINE_ORDER_20 = ['DeviceInstance', 'BusAccess', 'AdditionalGroupAddresses'];

export function secAttr(s) { return s === 'on' ? 'On' : s === 'off' ? 'Off' : null; }

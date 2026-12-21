import { parseXml, child, kids } from './xml.js';
import { N_, format } from './i18n.js';
import { SCHEMA_MIN } from './schema-caps.js';
import { apduOfAttrs, routerApduOfAttrs } from './apdu.js';
import { USAGES, SPACE_USAGE_OF } from './buildings.js';
import { deviceLabel } from './device-label.js';
import { rtfToText, storedComment } from './rtf.js';
import { loadedOf, deviceCommentsOf } from './project-info.js';
import { tunnelsOfAttrs } from './tunnels.js';
import { ipConfigOf } from './ip-config.js';
import { busAccessOf } from './bus-access.js';
import { doaFromXml } from './rf-domain.js';
import { devicePrefixOf, fullGaId, COM_REF_ATTRS, deviceSecurityOf, channelInstancesOf, busInterfaceGasOf, installationSettingsOf, lastDownloadIso } from './knxproj-rules.js';
export { secureCommissioningOf, secureLoadedOf } from './knxproj-rules.js';
import { identOf } from './xml-splice.js';
import { detachStrings, flatString } from './detach.js';

export function bcuKeyOf(value) {
  if (value === undefined || value === null) return null;
  const text = String(value).trim();
  if (text === '') return null;
  let n;
  if (/^\d+$/.test(text)) n = BigInt(text);
  else if (/^(0x)?[0-9a-f]+$/i.test(text)) n = BigInt(/^0x/i.test(text) ? text : `0x${text}`);
  else return text;
  return n === 0xffffffffn ? null : Number(n);
}

export class KnxprojError extends Error {
  constructor(text, params = null) {
    super(format(text, params));
    this.text = text;
    this.params = params;
  }
}

export const MEDIUM_OF = { 'MT-0': 'TP', 'MT-1': 'PL', 'MT-2': 'RF', 'MT-5': 'IP' };
export const mainSegmentOf = (list) => list.find((s) => (s.number ?? Number(s.attrs?.Number)) === 0) ?? list[0] ?? null;

export const SPACE_TYPE_OF = {
  Building: 'building', BuildingPart: 'buildingPart', Floor: 'floor', Room: 'room', Stairway: 'stairway', Corridor: 'corridor',
  DistributionBoard: 'cabinet',
};

export const ETS_USAGE_TAG = {
  'SU-1': 'kitchen', 'SU-2': 'bedroom', 'SU-3': 'staircase', 'SU-4': 'livingRoom', 'SU-5': 'diningRoom', 'SU-6': 'nursery', 'SU-7': 'bathroom', 'SU-8': 'hall', 'SU-9': 'hallway',
  'SU-10': 'utilityRoom', 'SU-11': 'office', 'SU-12': 'meetingRoom', 'SU-13': 'garage', 'SU-14': 'terrace', 'SU-15': 'garden', 'SU-16': 'parking', 'SU-17': 'storeRoom', 'SU-18': 'pool',
  'SU-19': 'wellness', 'SU-20': 'restroom', 'SU-21': 'technicalRoom', 'SU-22': 'dressingRoom', 'SU-23': 'gym', 'SU-24': 'multimediaRoom', 'SU-25': 'homeCinema', 'SU-26': 'entrance', 'SU-27': 'balcony',
};
export const USAGE_OF = Object.fromEntries(Object.entries(ETS_USAGE_TAG).map(([su, tag]) => [`tag:${tag}`, SPACE_USAGE_OF[su]]));

export { SPACE_USAGE_OF };
export const isSpaceUsageRef = (usage) => typeof usage === 'string' && /^SU-\d+$/.test(usage);

export function usageKey(usage) {
  if (!usage) return '';
  if (Object.hasOwn(USAGE_OF, usage)) return USAGE_OF[usage];
  if (Object.hasOwn(SPACE_USAGE_OF, usage)) return SPACE_USAGE_OF[usage];
  const m = /^tag:(.+)$/.exec(usage);
  if (!m) return null;
  const want = m[1].toLowerCase();
  return USAGES.find((u) => u.key && u.key === want)?.key ?? null;
}

export function gaText(address, style = 'ThreeLevel') {
  const a = Number(address);
  if (style === 'TwoLevel') return `${a >> 11}/${a & 0x7ff}`;
  if (style === 'Free') return String(a);
  return `${a >> 11}/${(a >> 8) & 7}/${a & 0xff}`;
}

export function rangeText(start, end, level, style = 'ThreeLevel') {
  if (style === 'Free') return `${start}–${end}`;
  return level <= 1 ? String(start >> 11) : `${start >> 11}/${(start >> 8) & 7}`;
}

export { rtfToText };

const bool = (v) => v === 'true' || v === '1';
const int = (v) => (v === undefined || v === '' || !/^-?\d+$/.test(v) ? null : Number(v));
const str = (v) => v ?? '';
const raw = (el) => ({ name: el.name, attrs: { ...el.attrs }, children: el.children.map(raw) });

export class ReadMemo {
  constructor() { this.old = new Map(); this.cur = new Map(); this.hits = {}; this.misses = {}; this.pool = new Map(); }
  get(el, sig) {
    const tok = identOf(el);
    const e = this.old.get(tok);
    if (e && e.sig === sig) { this.cur.set(tok, e); this.hits[el.name] = (this.hits[el.name] ?? 0) + 1; return e; }
    this.misses[el.name] = (this.misses[el.name] ?? 0) + 1;
    return undefined;
  }
  set(el, sig, value) {
    detachStrings(value, { pool: this.pool });
    const e = { sig, ...value };
    this.cur.set(identOf(el), e);
    return e;
  }
  commit() { this.old = this.cur; this.cur = new Map(); this.pool = new Map(); }
  abort() { this.cur = new Map(); this.hits = {}; this.misses = {}; }
}

function viaMemo(ctx, el, sig, compute) {
  const memo = ctx.memo;
  if (!memo || !el) return compute(ctx);
  const hit = memo.get(el, sig);
  if (hit) { for (const [path, n] of hit.rec) ctx.unknownAt(path, n); return hit.value; }
  const rec = new Map();
  const value = compute({ ...ctx, unknownAt: (path, n = 1) => rec.set(path, (rec.get(path) ?? 0) + n) });
  memo.set(el, sig, { value, rec });
  for (const [path, n] of rec) ctx.unknownAt(path, n);
  return value;
}

function sortChildren(el, known, node, ctx, path, inName = null) {
  const unknown = node.unknown ?? [];
  for (const c of el.children) {
    if (known.includes(c.name)) continue;
    unknown.push(inName ? { ...raw(c), in: inName } : raw(c));
    ctx.unknownAt(`${path}/${c.name}`);
  }
  node.unknown = unknown;
  return node;
}

function items(parent, name, itemName, owner, ctx) {
  const el = child(parent, name);
  if (!el) return [];
  sortChildren(el, [itemName], owner, ctx, name, name);
  return kids(el, itemName);
}

function leafItems(parent, name, itemName, owner, ctx) {
  const el = child(parent, name);
  if (!el) return [];
  const { list, unknown } = viaMemo(ctx, el, '', (c) => {
    const tmp = {};
    const list = items(parent, name, itemName, tmp, c).map((x) => leaf(x, c, itemName));
    return { list, unknown: tmp.unknown ?? [] };
  });
  if (unknown.length || !owner.unknown) owner.unknown = [...(owner.unknown ?? []), ...unknown];
  return list;
}

function leaf(el, ctx, path) {
  const out = { ...el.attrs };
  if (el.children.length) {
    out.$children = el.children.map(raw);
    for (const c of el.children) ctx.unknownAt(`${path}/${c.name}`);
  }
  return out;
}

export function serialHex(b64) {
  if (!b64) return '';
  try {
    return [...atob(b64)].map((c) => c.charCodeAt(0).toString(16).padStart(2, '0')).join('').toUpperCase();
  } catch {
    return '';
  }
}

const APP_RE = /^(M-[0-9A-Fa-f]{4}_A-[^_]+)_(.+)$/;
export function splitParameterRef(refId) {
  const m = APP_RE.exec(refId ?? '');
  const out = { appId: m ? m[1] : null, ref: refId, param: refId, instances: [], mi: [] };
  if (!m) return out;
  const { keep, instances, mi } = splitInstances(m[2].split('_'));
  out.instances = instances;
  out.mi = mi;
  out.ref = `${m[1]}_${keep.join('_')}`;
  out.param = out.ref.replace(/_R-\d+$/, '');
  return out;
}

function splitInstances(parts) {
  const keep = [];
  const instances = [];
  const mi = [];
  for (const p of parts) {
    const x = /^MI-(\d+)$/.exec(p);
    if (x) {
      instances.push([...keep.filter((k) => !/^MI-\d+$/.test(k)).slice(-2), p].join('_'));
      mi.push(Number(x[1]));
      if (x[1] === '1') continue;
    }
    keep.push(p);
  }
  return { keep, instances, mi };
}

export function splitComObjectRef(refId) {
  const { keep, instances, mi } = splitInstances(String(refId ?? '').split('_'));
  const ref = keep.join('_');
  return { ref, comKey: ref.replace(/_R-\d+$/, ''), instances, mi };
}

export function readKnxprojXml({ projectXml = null, installations = [] } = {}, { rejectBcuKey = true, memo = null } = {}) {
  const report = [];
  const unknownCount = new Map();
  const ctx = {
    report,
    unknownAt: (path, n = 1) => unknownCount.set(path, (unknownCount.get(path) ?? 0) + n),
    warn: (code, text, params) => report.push({ code, text, params }),
    memo,
  };
  const model = { schema: null, projectId: null, project: null, installations: [], report };

  if (projectXml) {
    const knx = knxRoot(projectXml, 'project.xml');
    model.schema = schemaOf(knx);
    const prj = child(knx, 'Project');
    model.projectId = prj.attrs.Id ?? null;
    model.project = readProjectInfo(prj, ctx);
    sortChildren(knx, ['Project'], model.project, ctx, 'KNX');
    model.project.rootAttrs = { ...knx.attrs };
    ctx.style = model.project.info.groupAddressStyle;
  }

  for (const { file, text } of installations) {
    const knx = knxRoot(text, file);
    model.schema ??= schemaOf(knx);
    const prj = child(knx, 'Project');
    model.projectId ??= prj.attrs.Id ?? null;
    const insts = kids(child(prj, 'Installations'), 'Installation');
    insts.forEach((inst, i) => {
      const index = int(/^(\d+)\.xml$/.exec(file)?.[1]) ?? i;
      model.installations.push(readInstallation(inst, { file, index, prefix: `${model.projectId}-${index}` }, ctx));
    });
  }
  if (!model.project && !model.installations.length) throw new KnxprojError(N_('Kein Projekt in der Datei gefunden.'));
  if (model.installations.length > 1) throw new KnxprojError(N_('Die Datei enthält {count} Installationen. Der OpenKNX Editor unterstützt nur Projekte mit genau einer Installation – der Import wurde abgebrochen.'), { count: model.installations.length });
  if (rejectBcuKey && model.installations.some((i) => bcuKeyOf(i.attrs.BCUKey) !== null)) throw new KnxprojError(N_('Die Installation des Projekts trägt einen BCU-Schlüssel. Der OpenKNX Editor unterstützt keine BCU-Schlüssel – weder zum Lesen noch zum Schreiben in Geräte. Der Import wurde abgebrochen.'));

  const v = model.schema?.version;
  if (typeof v === 'number' && v < SCHEMA_MIN) throw new KnxprojError(N_('Das Projekt hat Schema {version}. Mindestens Schema {min} (ETS 5.0) wird unterstützt – ältere Projekte (ETS4) lassen sich nicht importieren.'), { version: v, min: SCHEMA_MIN });
  for (const [path, count] of unknownCount) {
    ctx.warn('unknownElement', N_('{count} × unbekanntes Element „{element}“ – unverändert aufbewahrt.'), { count, element: path });
  }
  return model;
}

function knxRoot(text, file) {
  const knx = child(typeof text === 'object' && text !== null ? text : parseXml(String(text ?? '')), 'KNX');
  if (!knx || !child(knx, 'Project')) throw new KnxprojError(N_('„{file}“ ist kein Projekt-XML der ETS.'), { file });
  return knx;
}

function schemaOf(knx) {
  const ns = knx.attrs.xmlns ?? '';
  const m = /\/project\/(\d+)$/.exec(ns);
  return { namespace: flatString(ns), version: m ? Number(m[1]) : null, createdBy: flatString(knx.attrs.CreatedBy ?? ''), toolVersion: flatString(knx.attrs.ToolVersion ?? '') };
}

function readProjectInfo(prj, ctx) {
  const pi = child(prj, 'ProjectInformation');
  const a = pi?.attrs ?? {};
  const info = {
    name: str(a.Name), groupAddressStyle: a.GroupAddressStyle ?? 'ThreeLevel', projectNumber: str(a.ProjectNumber),
    contractNumber: str(a.ContractNumber), lastModified: str(a.LastModified), archivedVersion: str(a.ArchivedVersion), projectStart: str(a.ProjectStart),
    projectEnd: str(a.ProjectEnd),
    comment: str(a.Comment), commentText: rtfToText(str(a.Comment)), completionStatus: str(a.CompletionStatus), codePage: str(a.CodePage),
    lastUsedPuid: int(a.LastUsedPuid), guid: str(a.Guid), projectType: str(a.ProjectType), attrs: { ...a },
  };
  const out = { attrs: { ...prj.attrs }, info, unknown: [] };
  if (pi) sortChildren(pi, ['Tags', 'ProjectTraces', 'DeviceCertificates', 'ToDoItems', 'HistoryEntries'], info, ctx, 'ProjectInformation');
  out.tags = leafItems(pi, 'Tags', 'Tag', info, ctx);
  out.traces = leafItems(pi, 'ProjectTraces', 'ProjectTrace', info, ctx);
  out.deviceCertificates = leafItems(pi, 'DeviceCertificates', 'DeviceCertificate', info, ctx);
  out.todos = leafItems(pi, 'ToDoItems', 'ToDoItem', info, ctx);
  for (const c of child(pi, 'HistoryEntries')?.children ?? []) if (c.name !== 'HistoryEntry') ctx.unknownAt(`ProjectInformation/HistoryEntries/${c.name}`);
  out.userFiles = leafItems(prj, 'UserFiles', 'UserFile', out, ctx);
  out.addinData = leafItems(prj, 'AddinData', 'AddinData', out, ctx);
  return sortChildren(prj, ['ProjectInformation', 'UserFiles', 'AddinData'], out, ctx, 'Project');
}

function readInstallation(inst, { file, index, prefix }, ctx) {
  const out = { file, index, prefix, name: str(inst.attrs.Name), attrs: { ...inst.attrs }, devices: [] };
  const style = ctx.style ?? 'ThreeLevel';
  const gasEl = child(inst, 'GroupAddresses');
  const { groupAddresses, gaIds } = viaMemo(ctx, gasEl, style, (c) => {
    const groupAddresses = readGroupAddresses(gasEl, style, c);
    const gaIds = new Set();
    walkGroupAddresses(groupAddresses, (ga) => gaIds.add(ga.id));
    return { groupAddresses, gaIds };
  });
  out.groupAddresses = groupAddresses;
  const lineRefs = new Map();
  out.topology = readTopology(child(inst, 'Topology'), { prefix, out, lineRefs, gaIds }, ctx);
  for (const D of out.devices) warnUnknownLinks(D, gaIds, ctx);
  out.buildings = readLocations(child(inst, 'Locations') ?? child(inst, 'Buildings'), { lineRefs, devices: out.devices }, ctx);
  out.trades = readTrades(child(inst, 'Trades'), ctx);
  return sortChildren(inst, ['Topology', 'Locations', 'Buildings', 'GroupAddresses', 'Trades'], out, ctx, 'Installation');
}

function warnUnknownLinks(D, gaIds, ctx) {
  const unknownLinks = D.comObjects.reduce((n, c) => n + c.links.filter((ga) => !gaIds.has(ga)).length, 0);
  if (!unknownLinks) return;
  const area = D.areaAddress;
  const line = D.lineAddress;
  ctx.warn('unknownLink', unknownLinks === 1
    ? N_('Gerät „{device}“: 1 Verknüpfung mit einer Gruppenadresse, die es im Projekt nicht gibt – unverändert aufbewahrt.')
    : N_('Gerät „{device}“: {count} Verknüpfungen mit Gruppenadressen, die es im Projekt nicht gibt – unverändert aufbewahrt.'),
  { device: deviceLabel({ address: D.individualAddress, line: Number.isInteger(area) && Number.isInteger(line) ? `${area}.${line}` : null, name: D.name, description: D.description }), count: unknownLinks });
}

const busAccessIn = (el) => { const b = kids(el, 'BusAccess')[0]; return b ? { busAccess: busAccessOf(b.attrs) } : {}; };
const additionalGroups = (el) => kids(el, 'AdditionalGroupAddresses').flatMap((a) => kids(a, 'GroupAddress')).map((g) => int(g.attrs.Address)).filter((n) => n !== null);

function readTopology(topo, env, ctx) {
  const out = { areas: [], unassigned: [], unknown: [] };
  if (!topo) return out;
  for (const area of kids(topo, 'Area')) {
    const A = {
      id: area.attrs.Id ?? '', puid: int(area.attrs.Puid), address: int(area.attrs.Address), name: str(area.attrs.Name),
      description: str(area.attrs.Description), completionStatus: str(area.attrs.CompletionStatus), attrs: { ...area.attrs }, lines: [],
    };
    for (const line of kids(area, 'Line')) {
      const L = {
        id: line.attrs.Id ?? '', puid: int(line.attrs.Puid), address: int(line.attrs.Address), name: str(line.attrs.Name),
        description: str(line.attrs.Description), completionStatus: str(line.attrs.CompletionStatus), medium: null, domainAddress: null, attrs: { ...line.attrs }, segments: [], devices: [], filterGroups: additionalGroups(line), ...busAccessIn(line),
      };
      env.lineRefs.set(L.id, A.address !== null && L.address !== null ? `${A.address}.${L.address}` : null);
      const where = { area: A, line: L };
      for (const seg of kids(line, 'Segment')) {
        const S = {
          id: seg.attrs.Id ?? '', puid: int(seg.attrs.Puid), name: str(seg.attrs.Name), number: int(seg.attrs.Number),
          description: str(seg.attrs.Description), completionStatus: str(seg.attrs.CompletionStatus),
          mediumTypeRefId: str(seg.attrs.MediumTypeRefId), medium: MEDIUM_OF[seg.attrs.MediumTypeRefId] ?? null, domainAddress: doaFromXml(seg.attrs.DomainAddress), attrs: { ...seg.attrs }, devices: [], filterGroups: additionalGroups(seg), ...busAccessIn(seg),
        };
        for (const di of kids(seg, 'DeviceInstance')) S.devices.push(readDevice(di, { ...where, segment: S }, env, ctx).id);
        L.segments.push(sortChildren(seg, ['DeviceInstance', 'BusAccess', 'AdditionalGroupAddresses'], S, ctx, 'Segment'));
      }
      for (const di of kids(line, 'DeviceInstance')) L.devices.push(readDevice(di, { ...where, segment: null }, env, ctx).id);
      L.medium = mainSegmentOf(L.segments)?.medium ?? MEDIUM_OF[line.attrs.MediumTypeRefId] ?? null;
      L.domainAddress = mainSegmentOf(L.segments)?.domainAddress ?? doaFromXml(line.attrs.DomainAddress);
      A.lines.push(sortChildren(line, ['Segment', 'DeviceInstance', 'BusAccess', 'AdditionalGroupAddresses'], L, ctx, 'Line'));
    }
    out.areas.push(sortChildren(area, ['Line'], A, ctx, 'Area'));
  }
  for (const di of items(topo, 'UnassignedDevices', 'DeviceInstance', out, ctx)) {
    out.unassigned.push(readDevice(di, { area: null, line: null, segment: null }, env, ctx).id);
  }
  return sortChildren(topo, ['Area', 'UnassignedDevices'], out, ctx, 'Topology');
}

const FLAG_ATTRS = { read: 'ReadFlag', write: 'WriteFlag', communication: 'CommunicationFlag', transmit: 'TransmitFlag', update: 'UpdateFlag', readOnInit: 'ReadOnInitFlag' };

const origins = new WeakMap();
export const deviceOrigin = (D) => origins.get(D) ?? null;

function readDevice(di, where, env, ctx) {
  const memo = ctx.memo;
  let D;
  if (!memo) D = readDeviceNow(di, where, env, ctx);
  else {
    const sig = `${env.prefix}|${where.area?.address ?? ''}|${where.line?.address ?? ''}|${where.line?.id ?? ''}|${where.segment?.id ?? ''}`;
    const base = viaMemo(ctx, di, sig, (c) => ({ ...readDeviceNow(di, where, env, c) }));
    D = { ...base };
    origins.set(D, base);
  }
  env.out.devices.push(D);
  return D;
}

function readDeviceNow(di, where, env, ctx) {
  const a = di.attrs;
  const area = where.area?.address ?? null;
  const line = where.line?.address ?? null;
  const address = int(a.Address);
  const security = deviceSecurityOf(di);
  const prefix = devicePrefixOf(a.Id);
  const D = {
    id: a.Id ?? '', puid: int(a.Puid), name: str(a.Name), description: str(a.Description),
    comment: str(a.Comment), commentText: rtfToText(str(a.Comment)), installationHints: str(a.InstallationHints),
    installationHintsText: rtfToText(str(a.InstallationHints)),
    address, individualAddress: address !== null && area !== null && line !== null ? `${area}.${line}.${address}` : null,
    areaAddress: area, lineAddress: line, lineId: where.line?.id ?? null, segmentId: where.segment?.id ?? null,
    productRefId: str(a.ProductRefId), hardware2ProgramRefId: str(a.Hardware2ProgramRefId),
    manufacturer: /^(M-[0-9A-Fa-f]{4})_/.exec(a.ProductRefId ?? a.Hardware2ProgramRefId ?? '')?.[1] ?? null, appId: null,
    serialNumber: str(a.SerialNumber), serialHex: serialHex(a.SerialNumber), uniqueId: str(a.UniqueId), completionStatus: str(a.CompletionStatus),
    loaded: {
      applicationProgram: bool(a.ApplicationProgramLoaded), communicationPart: bool(a.CommunicationPartLoaded),
      individualAddress: bool(a.IndividualAddressLoaded), mediumConfig: bool(a.MediumConfigLoaded), parameters: bool(a.ParametersLoaded),
    },
    lastModified: str(a.LastModified), lastDownload: str(a.LastDownload), downloadCounter: int(a.DownloadCounter),
    parameters: [], byParameter: Object.create(null), comObjects: [], moduleInstances: [], additionalAddresses: [], ipConfig: null, groupObjectTree: null,
    space: null, attrs: { ...a }, unknown: [],
    rfRetransmitter: bool(a.IsRFRetransmitter),
    secureCommissioning: security.secureCommissioning, secureLoaded: security.secureLoaded, unicastBroadcastBlocking: security.unicastBroadcastBlocking,
    busInterfaces: kids(child(di, 'BusInterfaces'), 'BusInterface').map((b) => ({ ...b.attrs,
      gas: busInterfaceGasOf(b, prefix) })),
    ipSecurity: security.ipSecurity,
    rfFastAckSlots: kids(child(di, 'RfFastAckSlots'), 'Slot').map((s) => ({ ga: fullGaId(s.attrs.GroupAddressRefId ?? '', prefix), number: int(s.attrs.Number) })).filter((s) => s.ga && Number.isInteger(s.number)),
  };

  for (const p of items(di, 'ParameterInstanceRefs', 'ParameterInstanceRef', D, ctx)) {
    const s = splitParameterRef(p.attrs.RefId);
    const rec = { refId: str(p.attrs.RefId), value: str(p.attrs.Value), ...s };
    if (Object.keys(p.attrs).some((k) => k !== 'RefId' && k !== 'Value') || p.children.length) rec.raw = leaf(p, ctx, 'ParameterInstanceRef');
    const index = D.parameters.push(rec) - 1;
    (D.byParameter[s.param] ??= []).push({ ref: s.ref, value: rec.value, index });
    D.appId ??= s.appId;
  }
  for (const c of items(di, 'ComObjectInstanceRefs', 'ComObjectInstanceRef', D, ctx)) D.comObjects.push(readComObject(c, env, ctx));
  for (const mi of items(di, 'ModuleInstances', 'ModuleInstance', D, ctx)) {
    const M = { id: str(mi.attrs.Id), refId: str(mi.attrs.RefId), repeatIndex: str(mi.attrs.RepeatIndex), attrs: { ...mi.attrs }, unknown: [] };
    M.arguments = items(mi, 'Arguments', 'Argument', M, ctx).map((x) => ({ refId: str(x.attrs.RefId), value: str(x.attrs.Value), attrs: leaf(x, ctx, 'Argument') }));
    D.moduleInstances.push(sortChildren(mi, ['Arguments'], M, ctx, 'ModuleInstance'));
  }
  D.additionalAddresses = items(di, 'AdditionalAddresses', 'Address', D, ctx).map((x) => leaf(x, ctx, 'Address'));
  D.ipConfig = child(di, 'IPConfig') ? leaf(child(di, 'IPConfig'), ctx, 'IPConfig') : null;
  D.groupObjectTree = child(di, 'GroupObjectTree') ? raw(child(di, 'GroupObjectTree')) : null;
  D.channelInstances = channelInstancesOf(di);

  for (const c of child(di, 'Security')?.children ?? []) ctx.unknownAt(`DeviceInstance/Security/${c.name}`);
  const bis = child(di, 'BusInterfaces');
  for (const c of bis?.children ?? []) if (c.name !== 'BusInterface') ctx.unknownAt(`DeviceInstance/BusInterfaces/${c.name}`);
  for (const b of kids(bis, 'BusInterface')) {
    for (const c of b.children) if (c.name !== 'Connectors') ctx.unknownAt(`DeviceInstance/BusInterfaces/BusInterface/${c.name}`);
  }
  return sortChildren(di, ['ParameterInstanceRefs', 'ComObjectInstanceRefs', 'ModuleInstances', 'AdditionalAddresses', 'IPConfig',
    'GroupObjectTree', 'Security', 'BusInterfaces', 'RfFastAckSlots'], D, ctx, 'DeviceInstance');
}

function readComObject(c, env, ctx) {
  const a = c.attrs;
  const s = splitComObjectRef(a.RefId);
  const full = (id) => fullGaId(id, env.prefix);
  let links = String(a.Links ?? '').split(/\s+/).filter(Boolean).map(full);
  let send = links[0] ?? null;
  const conn = child(c, 'Connectors');
  if (conn) {
    const sendEl = child(conn, 'Send');
    const recv = kids(conn, 'Receive').map((r) => r.attrs.GroupAddressRefId).filter(Boolean);
    const sendId = sendEl?.attrs.GroupAddressRefId ?? null;
    links = [...new Set([...(sendId ? [sendId] : []), ...recv, ...links])].map(full);
    send = sendId ? full(sendId) : (links[0] ?? null);
  }
  const flags = {};
  for (const [k, attr] of Object.entries(FLAG_ATTRS)) if (a[attr] !== undefined) flags[k] = a[attr] === 'Enabled';
  const out = {
    refId: str(a.RefId), ...s, links, send, linksRaw: a.Links ?? null, channelId: a.ChannelId ?? null, datapointType: a.DatapointType ?? null,
    priority: a.Priority ?? null, flags, text: a.Text ?? null, functionText: a.FunctionText ?? null, description: a.Description ?? null,
    attrs: { ...a }, connectors: conn ? raw(conn) : null,
  };
  return sortChildren(c, ['Connectors'], out, ctx, 'ComObjectInstanceRef');
}

function readLocations(loc, env, ctx) {
  const out = { spaces: [], unknown: [] };
  if (!loc) return out;
  const byId = new Map(env.devices.map((d) => [d.id, d]));
  const SPACE = ['Space', 'BuildingPart'];
  const read = (el) => {
    const a = el.attrs;
    const type = SPACE_TYPE_OF[a.Type] ?? null;
    const usage = str(a.Usage);
    const S = {
      id: str(a.Id), puid: int(a.Puid), etsType: str(a.Type), type, name: str(a.Name), description: str(a.Description), number: str(a.Number),
      usage, usageKey: usageKey(usage), status: str(a.CompletionStatus), defaultLine: a.DefaultLine ?? null, line: a.DefaultLine ? env.lineRefs.get(a.DefaultLine) ?? null : null,
      devices: [], attrs: { ...a }, unknown: [],
    };
    if (!type) ctx.warn('spaceType', N_('Ort „{name}“: Typ „{type}“ ist unbekannt – unverändert aufbewahrt.'), { name: S.name, type: S.etsType });
    if (S.usageKey === null) ctx.warn('usage', N_('Ort „{name}“: Nutzung „{usage}“ ist unbekannt – unverändert aufbewahrt.'), { name: S.name, usage });
    for (const r of kids(el, 'DeviceInstanceRef')) {
      if (r.children.length || Object.keys(r.attrs).some((k) => k !== 'RefId')) S.unknown.push({ ...raw(r), in: 'DeviceInstanceRef' });
      const id = str(r.attrs.RefId);
      S.devices.push(id);
      const d = byId.get(id);
      if (d && !d.space) d.space = S.id;
    }
    S.spaces = el.children.filter((c) => SPACE.includes(c.name)).map(read);
    S.functions = kids(el, 'Function').map((f) => readFunction(f, ctx));
    return sortChildren(el, [...SPACE, 'DeviceInstanceRef', 'Function'], S, ctx, el.name);
  };
  out.spaces = loc.children.filter((c) => SPACE.includes(c.name)).map(read);
  return sortChildren(loc, SPACE, out, ctx, loc.name);
}

export function readFunction(el, ctx = null) {
  const a = el.attrs;
  const F = {
    id: str(a.Id), puid: int(a.Puid), name: str(a.Name), type: str(a.Type), number: str(a.Number), description: str(a.Description),
    comment: str(a.Comment), status: str(a.CompletionStatus), attrs: { ...a },
    implements: String(a.Implements ?? '').split(/\s+/).filter(Boolean),
    refs: kids(el, 'GroupAddressRef').map((r) => ({
      id: str(r.attrs.Id), puid: int(r.attrs.Puid), refId: str(r.attrs.RefId), role: r.attrs.Role ?? null, name: r.attrs.Name ?? null, attrs: { ...r.attrs },
      ...(r.children.length && { unknown: r.children.map(raw) }),
    })),
  };
  return ctx ? sortChildren(el, ['GroupAddressRef'], F, ctx, 'Function') : { ...F, unknown: el.children.filter((c) => c.name !== 'GroupAddressRef').map(raw) };
}

export function readTrades(el, ctx = null) {
  const out = { trades: [], unknown: [] };
  if (!el) return out;
  const read = (t) => {
    const a = t.attrs;
    const T = {
      id: str(a.Id), puid: int(a.Puid), name: str(a.Name), number: str(a.Number), description: str(a.Description), comment: str(a.Comment),
      status: str(a.CompletionStatus), attrs: { ...a }, devices: kids(t, 'DeviceInstanceRef').map((r) => str(r.attrs.RefId)),
      trades: kids(t, 'Trade').map(read), unknown: [],
    };
    return ctx ? sortChildren(t, ['Trade', 'DeviceInstanceRef'], T, ctx, 'Trade') : T;
  };
  out.trades = kids(el, 'Trade').map(read);
  return ctx ? sortChildren(el, ['Trade'], out, ctx, 'Trades') : out;
}

function readGroupAddresses(gas, style, ctx) {
  const out = { style, ranges: [], addresses: [], unknown: [] };
  if (!gas) return out;
  const readGa = (el) => {
    const a = el.attrs;
    const address = int(a.Address);
    return sortChildren(el, [], {
      id: str(a.Id), puid: int(a.Puid), address, text: address === null ? '' : gaText(address, style), name: str(a.Name), description: str(a.Description),
      dpt: str(a.DatapointType), central: bool(a.Central), unfiltered: bool(a.Unfiltered),
      security: a.Security === 'On' ? 'on' : a.Security === 'Off' ? 'off' : 'auto', attrs: { ...a },
    }, ctx, 'GroupAddress');
  };
  const readRange = (el, level) => {
    const a = el.attrs;
    const start = int(a.RangeStart) ?? 0;
    const end = int(a.RangeEnd) ?? 0;
    const R = {
      id: str(a.Id), puid: int(a.Puid), name: str(a.Name), description: str(a.Description), start, end, level,
      text: rangeText(start, end, level, style), unfiltered: bool(a.Unfiltered),
      security: a.Security === 'On' ? 'on' : a.Security === 'Off' ? 'off' : 'auto', attrs: { ...a },
      ranges: kids(el, 'GroupRange').map((r) => readRange(r, level + 1)),
      addresses: kids(el, 'GroupAddress').map(readGa),
    };
    return sortChildren(el, ['GroupRange', 'GroupAddress'], R, ctx, 'GroupRange');
  };
  const ranges = child(gas, 'GroupRanges');
  if (ranges) sortChildren(ranges, ['GroupRange', 'GroupAddress'], out, ctx, 'GroupRanges', 'GroupRanges');
  out.ranges = kids(ranges, 'GroupRange').map((r) => readRange(r, 1));
  out.addresses = kids(ranges, 'GroupAddress').map(readGa);
  return sortChildren(gas, ['GroupRanges'], out, ctx, 'GroupAddresses');
}

export function readDeviceExtras(text) {
  const out = new Map();
  const walk = (e) => {
    if (e.name === 'DeviceInstance') { const x = deviceExtras(e); if (x) out.set(e.attrs.Id, x); return; }
    for (const c of e.children) walk(c);
  };
  walk(typeof text === 'string' ? parseXml(text) : text);
  return out;
}

export function comOverridesOf(cois) {
  const out = [];
  for (const c of kids(cois, 'ComObjectInstanceRef')) {
    const attrs = Object.fromEntries(Object.entries(c.attrs).filter(([k]) => !COM_REF_ATTRS.has(k)));
    if (!Object.keys(attrs).length) continue;
    out.push({ refId: c.attrs.RefId ?? '', comKey: splitComObjectRef(c.attrs.RefId).comKey, attrs });
  }
  return out;
}

function deviceExtras(di) {
  const prefix = devicePrefixOf(di.attrs.Id);
  const addressNodes = kids(child(di, 'AdditionalAddresses'), 'Address');
  const additionalAddresses = addressNodes.map((a) => int(a.attrs.Address)).filter((n) => n !== null);
  const additionalAddressCount = addressNodes.length;
  const busInterfaces = kids(child(di, 'BusInterfaces'), 'BusInterface').map((b) => ({
    refId: b.attrs.RefId ?? '', name: b.attrs.Name ?? '', password: b.attrs.Password ?? '',
    gas: busInterfaceGasOf(b, prefix),
  }));
  const comOverrides = comOverridesOf(child(di, 'ComObjectInstanceRefs'));
  if (!additionalAddressCount && !busInterfaces.length && !comOverrides.length) return null;
  const firstParam = kids(child(di, 'ParameterInstanceRefs'), 'ParameterInstanceRef')[0];
  const appId = firstParam ? splitParameterRef(firstParam.attrs.RefId).appId ?? null : null;
  const tunnels = tunnelsOfAttrs(addressNodes.map((a) => a.attrs));
  return { appId, additionalAddresses, additionalAddressCount, tunnels, busInterfaces, comOverrides };
}

export function readRawInfo(text) {
  const out = { devices: new Map(), areas: new Map(), groups: new Map(), spaces: new Map(), functions: new Map(), trades: null, ipMulticast: null, installationId: null, backboneSecurity: null };
  const walk = (e, area = null, line = null) => {
    const a = e.attrs ?? {};
    if ((e.name === 'Space' || e.name === 'BuildingPart') && a.Id) {
      out.spaces.set(a.Id, { type: SPACE_TYPE_OF[a.Type] ?? null, usage: a.Usage ?? '' });
      const fns = kids(e, 'Function');
      if (fns.length) out.functions.set(a.Id, fns.map((f) => readFunction(f)));
    }
    if (e.name === 'Installation') {
      const st = installationSettingsOf(a);
      if (st.ipMulticast) out.ipMulticast = st.ipMulticast;
      if (st.backboneSecurity) out.backboneSecurity = st.backboneSecurity;
      if (st.installationId !== null) out.installationId = st.installationId;
    }
    if (e.name === 'Trades') { out.trades = readTrades(e); return; }
    if (e.name === 'DeviceInstance') {
      const sec = deviceSecurityOf(e);
      out.devices.set(a.Id, { name: a.Name ?? '', ...deviceCommentsOf(a), loaded: loadedOf(a), apdu: apduOfAttrs(a), routerApdu: routerApduOfAttrs(a), lastDownload: lastDownloadIso(a), ...(a.CheckSums || a.LoadedImage ? { image: { checkSums: a.CheckSums || null, loadedImage: a.LoadedImage || null } } : {}), ipConfig: ipConfigOf(child(e, 'IPConfig')?.attrs),
        channelInstances: channelInstancesOf(e), ...sec,
        parkedOn: !a.Address && Number.isInteger(area) && Number.isInteger(line) ? `${area}.${line}` : null });
      return;
    }
    if (e.name === 'Area') out.areas.set(a.Id, a.Name ?? '');
    if (e.name === 'GroupRange' || e.name === 'GroupAddress') out.groups.set(a.Id, { ...(storedComment(a.Comment) !== undefined && { comment: a.Comment }), unfiltered: bool(a.Unfiltered) });
    const nextArea = e.name === 'Area' ? int(a.Address) : area;
    const nextLine = e.name === 'Line' ? int(a.Address) : e.name === 'Area' ? null : line;
    for (const c of e.children) walk(c, nextArea, nextLine);
  };
  walk(typeof text === 'string' ? parseXml(text) : text);
  return out;
}

export function walkGroupAddresses(groupAddresses, fn) {
  const rec = (range, path) => {
    for (const ga of range.addresses ?? []) fn(ga, path);
    for (const r of range.ranges ?? []) rec(r, [...path, r]);
  };
  rec(groupAddresses ?? {}, []);
}

export function walkSpaces(buildings, fn) {
  const rec = (list, path) => { for (const s of list ?? []) { fn(s, path); rec(s.spaces, [...path, s]); } };
  rec(buildings?.spaces, []);
}

export function knxprojSummary(model) {
  const s = {
    installations: model.installations.length, areas: 0, lines: 0, segments: 0, devices: 0, devicesWithoutAddress: 0, devicesWithParameters: 0,
    devicesWithComObjects: 0, devicesWithSerial: 0, parameters: 0, moduleParameters: 0, comObjects: 0, links: 0, linkedGroupAddresses: 0,
    moduleInstances: 0, mainGroups: 0, middleGroups: 0, groupAddresses: 0, spaces: 0, spacesWithUsage: 0, spacesWithLine: 0,
    placedDevices: 0, traces: model.project?.traces.length ?? 0, report: model.report.length,
  };
  for (const inst of model.installations) {
    for (const a of inst.topology.areas) {
      s.areas++;
      for (const l of a.lines) { s.lines++; s.segments += l.segments.length; }
    }
    const linked = new Set();
    for (const d of inst.devices) {
      s.devices++;
      if (d.address === null) s.devicesWithoutAddress++;
      if (d.parameters.length) s.devicesWithParameters++;
      if (d.comObjects.length) s.devicesWithComObjects++;
      if (d.serialNumber) s.devicesWithSerial++;
      if (d.space) s.placedDevices++;
      s.parameters += d.parameters.length;
      s.moduleParameters += d.parameters.filter((p) => p.instances.length).length;
      s.comObjects += d.comObjects.length;
      s.moduleInstances += d.moduleInstances.length;
      for (const c of d.comObjects) { s.links += c.links.length; for (const g of c.links) linked.add(g); }
    }
    s.linkedGroupAddresses += linked.size;
    const countRanges = (list) => { for (const r of list) { if (r.level === 1) s.mainGroups++; else s.middleGroups++; countRanges(r.ranges); } };
    countRanges(inst.groupAddresses.ranges);
    walkGroupAddresses(inst.groupAddresses, () => { s.groupAddresses++; });
    walkSpaces(inst.buildings, (sp) => { s.spaces++; if (sp.usage) s.spacesWithUsage++; if (sp.defaultLine) s.spacesWithLine++; });
  }
  return s;
}

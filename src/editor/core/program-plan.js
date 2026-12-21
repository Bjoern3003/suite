import { initialValues } from '../../shared/core/logic.js';
import { computeMemory } from '../../shared/core/memory.js';
import { withPropertySegments } from '../../shared/core/memory-export.js';
import { hardwareTypeOfImage } from '../../shared/core/hardware-type.js';
import { buildTablesOfDevice, gaNumberMap, groupObjectsOfDevice, linksOfDevice, memoVisible, resolveVisible } from './device-tables.js';
import { walkSteps } from '../../shared/core/load-steps.js';
import { resolveProcedure, isOpenKnxApplication } from './load-procedure.js';
import { resolvePartial } from './partial-procedure.js';
import { attachParamOctets, attachActiveOctets, segmentKnownWhole } from './param-octets.js';
import { compatibleManufacturers, masksCompatibleTo, findMask } from './load-master.js';
import { dynamicSteps, hasInlineCrc } from './dynamic-tables.js';
import { withSecureSteps } from './secure-tables.js';
import { SECURE_APDU_MIN } from '../../shared/core/apdu.js';
import { planProcedure, stepsUnsupported, LOAD_RUN_MASKS, isSecureApplication, applicationIdOf, stepObjectIndex, familyOfMask, segmentHasSource, memoryExtOf, propertyExtOf } from './load-run.js';
import { filterTable } from '../../shared/core/filter-table.js';
import { daFilterTableOf } from './da-filter-table.js';
import { withSegmentCouplerSteps } from './segment-coupler-steps.js';
import { withIpRouterSteps, ipRouterSteps } from './ip-router-steps.js';
import { withSecurityProxySteps, isolationBlocks, blockingFromEts } from './security-proxy-steps.js';
import { ipSecureSteps } from './ip-secure-steps.js';
import { ipToolManaged } from '../../shared/core/ip-config.js';
import { filterTableSize, filterTableBytes, filterLimitFor } from './filter-table-bytes.js';
import { rfContextOf, isRfMask, catalogItemOf, rfDomainOf } from './rf-path.js';
import { duplicateSlot, slotClassOf } from './rf-fast-ack.js';
import { withRfSteps } from './rf-config-steps.js';
import { rfTpTableEntries, rfTpTableHex, rfRfTableEntries, rfRfTableHex, rfTxInfoEntries, rfTxInfoHex, rfRxInfoEntries, rfRxInfoHex } from './rf-multi-tables.js';
import { ProgramError } from './program-error.js';
import { lsmStepsBySpec } from './lsm-spec.js';
import { isBimPeiMask, mergePeiSteps, peiProcedureProblem, segmentOverlap } from './pei-bim.js';
import { hasDeviceNumber, isSegmentCoupler } from './coupler-role.js';
import { buildCheckSums, buildLoadedImage, crc16Mcb } from '../../shared/core/knxproj-loaded-image.js';

export { ProgramError };

const COUPLER_TYPE_IMAGE = 'prop:t6/59';
const REPEATER_TYPE = 0x01;
const SEGMENT_COUPLER_TYPE = 0x02;
export { isSegmentCoupler };
export const noSegment = (device) => isSegmentCoupler(device) && !(Number.isInteger(device?.segment) && device.segment >= 1);
export const isRepeater = (device) => hasDeviceNumber(device) && device?.segmentCoupler !== true;
function couplerTypeImage(image, value) {
  const seg = (image?.segments ?? []).find((x) => x.kind === 'Property' && x.id === COUPLER_TYPE_IMAGE && x.bytes?.length);
  if (!seg) return false;
  seg.bytes = Uint8Array.from(seg.bytes, (_, i) => (i === 0 ? value : 0));
  return true;
}
export { hardwareTypeOfImage };
const repeaterTypeImage =(image, device) => isRepeater(device) && couplerTypeImage(image, REPEATER_TYPE);
function withRepeaterType(steps) {
  const list = Array.isArray(steps) ? steps : [];
  const at = list.findIndex((x) => x.op === 'WriteProp' && x.PropId === 52 && (x.ObjType ?? x.object?.type) === 6);
  if (at < 0) return list;
  const step = { op: 'WriteProp', ObjType: 6, PropId: 59, Verify: true, InlineData: '01', origin: { kind: 'ets', what: 'segmentCoupler' }, object: { type: 6, occurrence: 0 }, dataFrom: 'inline' };
  return [...list.slice(0, at), step, ...list.slice(at)];
}

export function identityPlacesOf(config) {
  const place = (name) => { const rs = (config?.resources ?? []).filter((x) => x.name === name && (x.space === 'SystemProperty' || x.space === 'Property') && Number.isInteger(x.objectRef) && Number.isInteger(x.propertyId)); const x = rs.find((y) => !y.mgmtStyle) ?? rs[0]; return x ? { space: x.space, objectRef: x.objectRef, propertyId: x.propertyId } : null; };
  const app = place('ApplicationId'), pei = place('PeiprogId');
  return app || pei ? { app, pei } : null;
}

export function maskOfModel(model) {
  const m = /^(?:MV-)?([0-9A-F]{4})/i.exec(String(model?.mask ?? ''));
  return m ? Number.parseInt(m[1], 16) : null;
}
export function manufacturerOfModel(model) {
  const m = /^M-([0-9A-F]{4})_/i.exec(String(model?.id ?? ''));
  return m ? Number.parseInt(m[1], 16) : null;
}

export function partialSub(loaded = {}) {
  if (!loaded.application) return { sub: 'all', fallback: { requested: 'partial', used: 'all', reason: 'noApplication' } };
  const par = !loaded.parameters;
  const grp = !loaded.groups;
  if (par && grp) return { sub: 'par,grp', fallback: null };
  if (par) return { sub: 'par', fallback: null };
  if (grp) return { sub: 'grp', fallback: null };
  return { sub: null, fallback: null };
}

export function koTableStale({ model, device, tree, values, mask, loadedImage = null, built = null, visible } = {}) {
  const blocks = (loadedImage?.blocks ?? []).filter((b) => b?.obj === 3 && b.space !== 'mem' && b.data?.length > 0);
  if (!blocks.length || !loadedImage?.checkSums?.some((x) => x.obj === 3 && x.entries?.length > 0)) return null;
  let bytes = null;
  let tables = null;
  try { tables = buildTablesOfDevice({ model, device, tree, values, mask, visible }); bytes = tables?.groupObject?.bytes ?? null; } catch { return null; }
  if (built) built.tables = tables;
  if (!bytes) return null;
  const stand = new Int16Array(bytes.length).fill(-1);
  for (const b of blocks) {
    for (let j = 0; j < b.data.length; j++) {
      const i = (b.offset ?? 0) + j;
      if (b.mask && b.mask[j] !== 0xff) continue;
      if (i < bytes.length) stand[i] = b.data[j];
    }
  }
  return bytes.some((x, i) => stand[i] !== x);
}

const ipConfigured = (mask, device, model) => (mask === 0x091a || !!device) && ipToolManaged({ mask, ipEnabled: device?.ipEnabled === true, ipConfig: model?.ipConfig ?? null });
const RF_CFG_MASKS = [0x2920, 0x2705, 0x27b0];

export function configDue(model, device, loaded = {}) {
  const mask = maskOfModel(model);
  if (!ipConfigured(mask, device, model)) return false;
  return loaded?.application === true && loaded?.config !== true;
}
function stepsLoadTables(steps) {
  let loads = false;
  walkSteps(steps, (s) => { if (s.LsmIdx === 1 || s.LsmIdx === 2 || ['tableSize', 'tableData'].includes(s.placeholder?.kind)) loads = true; });
  return loads;
}

const PARTS = { all: ['params', 'tables'], par: ['params'], grp: ['tables'], 'par,grp': ['params', 'tables'] };
const FLAGS = { all: ['application', 'parameters', 'groups', 'config'], par: ['parameters'], grp: ['groups'], 'par,grp': ['parameters', 'groups'] };

export function loadedAfter(kind, sub = 'all') {
  if (kind === 'unloadApp') return { set: [], clear: ['application', 'parameters', 'groups'] };
  if (sub === 'cfg') return { set: ['config'], clear: [] };
  return { set: FLAGS[sub] ?? FLAGS.all, clear: [] };
}

const withConfigFlag = (flags, on) => (on && !flags.set.includes('config') ? { ...flags, set: [...flags.set, 'config'] } : flags);
const ipSecureFor = (secureWanted, secureState) => (secureWanted && secureState?.ip && typeof secureState.ip === 'object' ? ipSecureSteps(secureState.ip) : []);

function planConfigOnly({ base, r, model, device, mask, ipMulticast, secureIp }) {
  const ip = withIpRouterSteps([{ op: 'Connect' }, { op: 'Disconnect' }], { mask, device: device ?? {}, multicast: ipMulticast, application: { ipConfig: model.ipConfig, additionalAddressesCount: model.additionalAddressesCount }, secureSteps: secureIp });
  const steps = secureMasterReset(ip.steps, model);
  const checked = planProcedure(steps, { image: null, tables: null, values: base.runValues, part: null, secureConnection: !!base.expect.secure });
  return { ...base, upToDate: false, sub: 'cfg', procedure: null, derived: null, part: null, readDiff: false, loadedImage: null, fallback: null, steps, image: null, tables: null, parts: [], flags: loadedAfter('partial', 'cfg'),
    issues: [...(r.issues ?? []), ...ip.issues, ...checked.issues],
    ...(secureIp.length ? { ipSecure: true } : {}),
    ...(device?.ipConfig?.assign !== 'Fixed' ? { readIp: { ext: propertyExtOf(model), index: mask === 0x091a ? 2 : mask === 0x5705 ? 5 : null } } : {}) };
}

export function planIaIpConfig({ model = null, device = null, ipMulticast = null, maskText = null } = {}) {
  if (!device) return null;
  if (!model) return ipToolManaged({ mask: maskText, ipEnabled: device.ipEnabled === true }) ? { skipped: 'noApplication' } : null;
  const mask = maskOfModel(model);
  if (!ipConfigured(mask, device, model)) return null;
  const ip = ipRouterSteps({ device, multicast: ipMulticast, application: { ipConfig: model.ipConfig, additionalAddressesCount: model.additionalAddressesCount } });
  if (ip.skipped) return null;
  const checked = planProcedure(ip.steps, { image: null, tables: null, values: {}, part: null });
  const expect = { ...(propertyExtOf(model) ? { propertyExt: true } : {}) };
  const bad = stepsUnsupported(ip.steps, mask, expect);
  if (bad) return { skipped: 'unsupported', code: bad.code, params: bad.params };
  return { steps: ip.steps, expect, issues: [...ip.issues, ...checked.issues] };
}

function planRfConfigOnly({ base, r, mask, rf }) {
  const coupler = mask === 0x2920;
  const rfSteps = withRfSteps(coupler ? [{ op: 'Connect' }, { op: 'Disconnect' }] : [{ op: 'Connect' }, { op: 'Restart' }, { op: 'Disconnect' }], { mask, rf, sub: 'none', cfg: true });
  const none = { ...base, upToDate: true, sub: null, fallback: null, steps: [], image: null, tables: null, parts: [] };
  if (!rfSteps.inserted) return coupler ? { ...none, skipSilently: true, flags: { set: ['config'], clear: [] } } : { ...none, rfCfgNeedsAddress: true, flags: { set: [], clear: [] } };
  const checked = planProcedure(rfSteps.steps, { image: null, tables: null, values: base.runValues, part: null, secureConnection: !!base.expect.secure });
  return { ...base, upToDate: false, sub: 'cfg', procedure: null, derived: null, part: null, readDiff: false, loadedImage: null, fallback: null, steps: rfSteps.steps, image: null, tables: null, parts: [], flags: coupler ? loadedAfter('partial', 'cfg') : { set: [], clear: [] }, ...(coupler ? {} : { rfCfgNeedsAddress: true }), issues: [...(r.issues ?? []), ...checked.issues] };
}

export function secureMasterReset(steps, model) {
  if (!isSecureApplication(model)) return steps;
  return steps.map((x) => (x.op === 'Restart' ? { op: 'MasterReset', EraseCode: 1, ChannelNumber: 0, ...(x.index !== undefined && { index: x.index }) } : x));
}

export function legacyOptionSteps(model) {
  const on = (n) => /^(1|true)$/i.test(String(model?.options?.[n] ?? ''));
  return [
    ...(on('LegacyNoOptimisticWrite') ? [{ op: 'SetControlVariable', Name: 'EnableOptimisticWrite', Value: false }] : []),
    ...(on('LegacyNoMemoryVerifyMode') ? [{ op: 'SetControlVariable', Name: 'EnableMemoryAutoVerify', Value: false }] : []),
    ...(on('LegacyDoNotReportPropertyWriteErrors') ? [{ op: 'MapError', OriginalError: 0xc0042b08, MappedError: 0, LdCtrlFilter: 5 }] : []),
  ];
}
export const INACTIVE_LDCTRL = new Set(['Merge', 'MapError', 'SetControlVariable', 'Delay', 'DeclarePropDesc', 'ClearCachedObjectTypes']);
export function withConnectFrame(steps) {
  const issues = [];
  if (!steps.length) return { steps, issues };
  const out = [];
  let connected = false;
  let seenConnect = false;
  let changed = false;
  const drop = (s, index) => { issues.push({ code: 'anomalyRemoved', op: s.op, index }); changed = true; };
  for (let i = 0; i < steps.length; i++) {
    const s = steps[i];
    if (s.op === 'Disconnect' && steps[i + 1]?.op === 'Connect' && connected) { drop(s, i); drop(steps[i + 1], i + 1); i++; continue; }
    if (s.op === 'Connect') {
      if (connected) { drop(s, i); continue; }
      connected = true; seenConnect = true; out.push(s); continue;
    }
    if (s.op === 'Disconnect') {
      if (!connected) { drop(s, i); continue; }
      connected = false; out.push(s); continue;
    }
    if (s.op === 'Restart' && out.at(-1)?.op === 'Restart') { drop(s, i); continue; }
    if (!seenConnect && !INACTIVE_LDCTRL.has(s.op)) {
      out.push({ op: 'Connect', origin: { kind: 'builder', what: 'missingConnect' } });
      issues.push({ code: 'missingConnect' });
      connected = true; seenConnect = true; changed = true;
    }
    out.push(s);
  }
  if (connected) { out.push({ op: 'Disconnect', origin: { kind: 'builder', what: 'missingDisconnect' } }); issues.push({ code: 'missingDisconnect' }); changed = true; }
  return { steps: changed ? out : steps, issues };
}
export function withLegacyOptions(steps, model) {
  const extra = legacyOptionSteps(model);
  if (!extra.length) return steps;
  const at = steps[0]?.op === 'Connect' ? 1 : 0;
  return [...steps.slice(0, at), ...extra, ...steps.slice(at)];
}

export function applyFixups(image, model, maskData) {
  const entries = new Map((maskData?.maskEntries ?? []).flatMap((e) => [[e.id, e], [e.name, e]]));
  for (const f of model?.fixups ?? []) {
    const entry = entries.get(f.ref);
    if (!entry) throw new ProgramError('inconsistentProduct', { reason: 'maskEntry', ref: f.ref });
    const seg = (model.segments ?? []).find((x) => x.id === f.segment);
    if (!Number.isInteger(seg?.address)) continue;
    for (const off of f.offsets) {
      const at = seg.address + off;
      const img = (image?.segments ?? []).find((x) => Number.isInteger(x.address) && x.bytes && at >= x.address && at + 1 < x.address + x.bytes.length);
      if (!img) continue;
      img.bytes[at - img.address] = (entry.address >> 8) & 0xff;
      img.bytes[at - img.address + 1] = entry.address & 0xff;
    }
  }
}

export function withoutRepeaterClear(steps, device) {
  const low = /^\d+\.\d+\.(\d+)$/.exec(String(device?.address ?? ''));
  if (!low || Number(low[1]) === 0 || device?.segmentCoupler !== false) return steps;
  const at = steps.findIndex((x) => x.op === 'ClearLCFilterTable');
  return at < 0 ? steps : [...steps.slice(0, at), ...steps.slice(at + 1)];
}

export const BIM_STAMP_MASKS = new Set([0x0705, 0x2705, 0x5705]);
export const BIM_PREFER_PLAIN_MASKS = new Set([0x0700, 0x0701]);
export const prefersPartial = (model) => /^(1|true)$/i.test(String(model?.options?.PreferPartialDownloadIfApplicationLoaded ?? ''));

export const promptsFullDownload = (model) => prefersPartial(model) && /^(1|true)$/i.test(String(model?.options?.PromptBeforeFullDownload ?? ''));

const NO_SECURE_TABLES = { groupKeys: { count: 0 }, individualAddresses: { count: 0 }, goFlags: { count: 0 } };

export function tablePolicy({ openKnx = false, allDevices = false } = {}) {
  const on = openKnx || allDevices;
  return { skipUnchanged: on ? [1, 2] : [], delta: on ? [1, 2] : [], bridgeGaps: on };
}

export function planDeviceProgram(args = {}) {
  const probe = {};
  try { return planDeviceProgramCore(args, probe); } catch (err) {
    if (probe.standardCheck === true && typeof probe.upToDate === 'function') return probe.upToDate();
    throw err;
  }
}
function planDeviceProgramCore({ kind, model, device, tree, values, loaded = {}, charset, master, filterProject = null, ipMulticast = null, loadedImage: loadedImageIn = null, preferPartial = false, secureState = null, rfRoute = null, tablesAllDevices = false, visible: visibleIn = null } = {}, probe = {}) {
  const visible = typeof visibleIn === 'function' ? visibleIn : memoVisible(() => resolveVisible(visibleIn, model, values));
  if (!['full', 'partial', 'unloadApp'].includes(kind)) throw new ProgramError('badKind', { kind });
  if (!model) throw new ProgramError('noApplication');
  const product = device?.productText ?? null;
  const policy = tablePolicy({ openKnx: isOpenKnxApplication(model, product), allDevices: tablesAllDevices === true });
  const loadedImage = standWithoutTables(loadedImageIn, policy);
  if (kind !== 'unloadApp' && (model.downloadPlugin === true || device?.downloadPlugin === true)) throw new ProgramError('downloadPlugin');
  if (kind !== 'unloadApp' && device?.applicationNotLoadable === true) throw new ProgramError('applicationNotLoadable');
  if (!master) throw new ProgramError('noMaster');
  const mask = maskOfModel(model);
  if (mask === null || !LOAD_RUN_MASKS.includes(mask)) throw new ProgramError('maskUnsupported', { mask: model.mask ?? null });
  let rf = null;
  if (rfRoute || isRfMask(mask)) {
    const ctx = rfContextOf({ address: device?.address ?? null, segment: device?.segment ?? null, device, mask, ...(rfRoute ?? {}) });
    if (ctx.rf) rf = ctx;
  }
  if (rf?.deviceMulti === true && kind !== 'unloadApp') {
    const areaNo = Number.parseInt(String(device?.address ?? '').split('.')[0], 10);
    const area = (rfRoute?.topology?.areas ?? []).find((a) => a.address === areaNo);
    if (area && String(area.medium ?? '').toUpperCase() === 'RF' && (device?.segment ?? null) === null) throw new ProgramError('rfMultiInArea', { address: device.address });
  }
  const secureWanted = device?.secureCommissioning === true && isSecureApplication(model);
  const rfMultiDevice = rf?.deviceMulti === true && mask === 0x2705;
  if (device?.ap2?.unavailable === true && kind !== 'unloadApp') throw new ProgramError('ap2Unavailable', { ap2: device.ap2.appId ?? null });
  const ap2Model = device?.ap2?.unavailable === true ? null : device?.ap2?.model ?? null;
  const bimPei = Boolean(ap2Model) && kind !== 'unloadApp' && isBimPeiMask(mask);
  if (bimPei && (kind === 'partial' || (preferPartial === true && prefersPartial(model)))) throw new ProgramError('ap2FullOnly', { mask: model.mask ?? null, ap2: ap2Model.id ?? null });
  if (ap2Model && kind !== 'unloadApp' && familyOfMask(mask) !== 'systemB' && !bimPei) throw new ProgramError('ap2Unsupported', { mask: model.mask ?? null, ap2: ap2Model.id ?? null });
  const ap2 = ap2Model && (familyOfMask(mask) === 'systemB' || bimPei) ? ap2Model : null;
  if (bimPei && (ap2.loadStyle !== 'ProductProcedure' || findMask(master, ap2.mask)?.id !== findMask(master, mask)?.id)) throw new ProgramError('ap2Incompatible', { reason: ap2.loadStyle !== 'ProductProcedure' ? 'style' : 'mask', ap2: ap2.id ?? null });
  if (ap2 && kind !== 'unloadApp' && !applicationIdOf(ap2)) throw new ProgramError('ap2Incompatible', { reason: 'id', ap2: ap2.id ?? null });
  const base = { kind, mask, ...(rf ? { rf } : {}), appId: model.id, ...(ap2 ? { ap2AppId: ap2.id } : {}), expect: { mask, manufacturer: manufacturerOfModel(model), ...(model.hardwareType ? { hardwareType: model.hardwareType } : {}), ...(memoryExtOf(model) || rfMultiDevice ? { memoryExt: true } : {}), ...(propertyExtOf(model) || rfMultiDevice ? { propertyExt: true } : {}), ...(isSecureApplication(model) ? { securityCheck: true } : {}), ...(model.secureLimits ? { secureLimits: model.secureLimits } : {}), ...(device && 'serialNumber' in device ? { serialInProject: Boolean(device.serialNumber) } : {}) }, runValues: { applicationId: applicationIdOf(model), ...(ap2 ? { applicationId2: applicationIdOf(ap2) } : {}), ...(Number.isInteger(model.peiType) ? { peiType: model.peiType } : {}), ...(bimPei ? { peiType2: Number.isInteger(ap2.peiType) ? ap2.peiType : 0 } : {}) }, issues: [] };

  const maskCompatible = model.linkable === true ? masksCompatibleTo(master, mask) : [];
  if (maskCompatible.length) base.expect.maskCompatible = maskCompatible;

  const notLoadable = kind === 'unloadApp' ? '' : String(model.options?.NotLoadable ?? '').trim();
  if (notLoadable === 'DisplayError') {
    const ref = model.options?.NotLoadableMessageRef;
    throw new ProgramError('notLoadable', { message: (ref && (model.messages ?? []).find((m) => m.id === ref)?.text) || null });
  }
  if (notLoadable === 'SkipSilently') {
    return { ...base, upToDate: true, skipSilently: true, sub: null, fallback: null, steps: [], image: null, tables: null, parts: [], flags: { set: ['address', 'application', 'parameters', 'groups', 'config'], clear: [] } };
  }

  const secureGate = () => {
    if (!secureWanted) return;
    const toolKey = secureState?.toolKeyLoaded === true;
    if (!toolKey && secureState?.certificate !== true) throw new ProgramError('secureNoCertificate', { serial: device?.serialNumber ?? null });
    const apdu = secureState?.apdu;
    if (Number.isInteger(apdu) && apdu < SECURE_APDU_MIN) throw new ProgramError('secureApduTooSmall', { apdu, minimum: SECURE_APDU_MIN });
    base.expect.secure = { commissioning: toolKey ? 'toolKey' : 'fdsk', serial: device?.serialNumber ?? null };
  };
  const withSecure = (list) => (secureWanted && kind !== 'unloadApp' ? withSecureSteps(list, NO_SECURE_TABLES) : list);

  if (Number.isInteger(base.expect.manufacturer)) base.expect.manufacturerCompatible = compatibleManufacturers(master, base.expect.manufacturer);

  const setAuthorizeLevels = (rr) => { if (rr.config?.features) base.expect.authorizeLevels = rr.config.features.AuthorizeLevels ?? 0; };

  if (kind === 'unloadApp') {
    secureGate();
    const r = resolveProcedure(model, master, { type: 'Unload', values });
    if (!r.ok && r.error === 'moduleMerge') throw moduleMergeError(r);
    if (!r.ok) throw new ProgramError('noProcedure', { reason: r.error, detail: r.reason ?? null });
    const checked = planProcedure(r.steps, { values: base.runValues, secureConnection: !!base.expect.secure });
    base.expect.manufacturerCheck = false;
    setAuthorizeLevels(r);
    return { ...base, upToDate: false, sub: 'all', fallback: null, steps: r.steps, image: null, tables: null, parts: [], flags: loadedAfter('unloadApp'), issues: [...r.issues, ...checked.issues] };
  }

  let want = 'all';
  let fallback = null;
  const koBuilt = {};
  let standardCheck = false;
  const upToDatePlan = () => ({ ...base, upToDate: true, sub: null, fallback: null, steps: [], image: null, tables: null, parts: [], flags: { set: [], clear: [] } });
  let koStale = false;
  const cfg = kind === 'partial' && configDue(model, device, loaded);
  let cfgOnly = false;
  const rfCfg = kind === 'partial' && rf?.rf === true && RF_CFG_MASKS.includes(mask) && loaded?.application === true && loaded?.config !== true;
  if (kind === 'partial') {
    const p = partialSub(loaded);
    if (p.sub === 'par' && koTableStale({ model, device, tree, values, mask, loadedImage, built: koBuilt, visible }) === true) { p.sub = 'par,grp'; koStale = true; }
    if (p.sub === null && !cfg && !rfCfg) {
      if (policy.bridgeGaps === true && familyOfMask(mask) === 'systemB' && rf?.rf !== true && !ap2 && !bimPei) { p.sub = 'par,grp'; standardCheck = true; probe.standardCheck = true; probe.upToDate = upToDatePlan; }
      else return upToDatePlan();
    }
    if (p.sub === null) cfgOnly = true;
    else { want = p.sub; fallback = p.fallback; }
  }
  secureGate();
  let r = want === 'all' && device?.hasAp2 === false ? resolveProcedure(model, master, { type: 'Load', sub: 'ap1', values, product }) : null;
  const bimPeiApp = bimPei && !cfgOnly;
  if (!r?.ok) r = kind === 'partial' && !cfgOnly ? resolvePartial(model, master, { sub: want, values, hasAp2: device?.hasAp2 ?? null, ap2, product }) : resolveProcedure(model, master, { type: 'Load', sub: want, values, ap2: cfgOnly || bimPei ? null : ap2, product });
  if (r.ok && bimPeiApp) {
    if (r.steps.some((x) => x.op === 'Load' && (x.target?.lsm ?? x.LsmIdx) === 4)) throw new ProgramError('ap2Unsupported', { mask: model.mask ?? null, ap2: ap2.id ?? null });
    const pr = resolveProcedure(ap2, master, { type: 'Load', sub: 'all', values: {} });
    if (!pr.ok) throw new ProgramError('ap2Incompatible', { reason: pr.error ?? 'procedure', ap2: ap2.id ?? null });
    const problem = peiProcedureProblem(pr.steps);
    if (problem) throw new ProgramError('ap2Incompatible', { reason: problem, ap2: ap2.id ?? null });
    const overlap = segmentOverlap(r.steps, pr.steps);
    if (overlap) throw new ProgramError('ap2Incompatible', { reason: 'segmentOverlap', ap2: ap2.id ?? null, ...overlap });
    r = { ...r, steps: mergePeiSteps(r.steps, pr.steps), issues: [...(r.issues ?? []), ...(pr.issues ?? [])] };
  }
  if (!r.ok && r.error === 'ap2Incompatible') throw new ProgramError('ap2Incompatible', { reason: r.reason ?? null, ap2: ap2?.id ?? null });
  if (!r.ok && r.error === 'moduleMerge') throw moduleMergeError(r);
  if (!r.ok) throw new ProgramError('noProcedure', { reason: r.error, detail: r.reason ?? null });
  if (standardCheck && !r.steps.some((x) => x.op === 'LoadImageProp' && x.PropId === 27)) return upToDatePlan();
  const part = r.part ?? null;
  const used = part ?? (r.subUsed in PARTS ? r.subUsed : 'all');
  if (r.fallback) fallback = r.fallback;
  setAuthorizeLevels(r);
  if (r.config?.resources?.length && !r.config.resources.some((x) => x.name === 'DeviceManufacturerId')) base.expect.manufacturerCheck = false;
  else if (/^(1|true)$/i.test(String(model.options?.LegacyDoNotCheckManufacturerId ?? ''))) base.expect.manufacturerCheck = false;
  const patchResource = /^(1|true)$/i.test(String(model.options?.LegacyPatchManufacturerIdInTaskSegment ?? ''))
    ? (r.config?.resources ?? []).find((x) => x.name === 'ApplicationId' && !x.mgmtStyle) ?? (r.config?.resources ?? []).find((x) => x.name === 'ApplicationId') : null;
  if (patchResource && Number.isInteger(base.expect.manufacturer)) {
    const original = Number.isInteger(model.originalManufacturer) ? model.originalManufacturer : 0;
    base.expect.patchManufacturer = {
      space: patchResource.space, start: patchResource.start ?? null, objectRef: patchResource.objectRef ?? null, propertyId: patchResource.propertyId ?? null, length: patchResource.length ?? 5,
      original, originalCompatible: original ? compatibleManufacturers(master, original) : [],
    };
  }
  if (familyOfMask(mask) === 'bcu1') {
    const reads = [];
    for (const name of ['DeviceManufacturerId', 'HardwareConfig1', 'HardwareConfig2', 'HardwareConfig3', 'HardwareConfig4']) {
      const x = (r.config?.resources ?? []).find((y) => y.name === name && y.space === 'StandardMemory' && Number.isInteger(y.start) && y.length > 0);
      if (x && !(name === 'DeviceManufacturerId' && base.expect.manufacturerCheck === false)) reads.push({ name, address: x.start, length: x.length });
    }
    if (reads.length) base.expect.memoryReads = reads;
  }
  {
    const places = identityPlacesOf(r.config);
    if (places) base.expect.identityPlaces = places;
  }
  if (cfgOnly) return rfCfg && !cfg ? planRfConfigOnly({ base, r, mask, rf }) : planConfigOnly({ base, r, model, device, mask, ipMulticast, secureIp: ipSecureFor(secureWanted, secureState) });
  const isCoupler = ['coupler1', 'router', 'coupler2'].includes(familyOfMask(mask));
  let tables = null;
  const tableIssues = [];
  if (koStale) tableIssues.push({ code: 'koTableStale', level: 'info' });
  if (!isCoupler) {
    let failed = false;
    try {
      const inlineCrc = hasInlineCrc(r.config?.features, r.steps);
      tables = koBuilt.tables && !inlineCrc ? koBuilt.tables : buildTablesOfDevice({ model, device, tree, values, mask, inlineCrc, visible });
    } catch (e) {
      if (!(e?.code && e.name === 'TableBuildError')) throw e;
      failed = true;
      let linked = 0;
      try { linked = linksOfDevice({ device, model, values, gaNumbers: gaNumberMap(tree), visible }).links.length; } catch { linked = 0; }
      if (stepsLoadTables(r.steps)) throw new ProgramError('tables', { reason: e.code, ...e.params });
      if (linked > 0 && (model.loadStyle ?? 'DefaultProcedure') === 'DefaultProcedure') throw new ProgramError('tables', { reason: e.code, ...e.params });
      if (linked > 0) tableIssues.push({ code: 'tablesNotLoaded', reason: e.code, links: linked });
    }
    const notPlaced = tables?.issues?.find((i) => i.code === 'associationNotPlaced');
    if (notPlaced) tableIssues.push({ code: 'associationNotPlaced', links: notPlaced.links });
    if (tables === null && !failed) tableIssues.push({ code: 'noTables', level: 'info' });
  }
  const image = attachActiveOctets(attachParamOctets(computeMemory(withPropertySegments(model), values, { charset, download: true }), model), model, values);
  const hwImage = hardwareTypeOfImage(image);
  if (hwImage) base.expect.hardwareType = hwImage;
  if (ap2) {
    const own = new Set(image.segments.filter((x) => x.kind === 'RelativeSegment').map((x) => x.lsm));
    for (const seg of computeMemory(ap2, {}, { charset, download: true }).segments) {
      if (seg.kind === 'RelativeSegment' && Number.isInteger(seg.lsm) && !own.has(seg.lsm)) image.segments.push({ ...seg, program: 2 });
    }
  }
  if (ap2 && bimPei) {
    const taken = new Set(image.segments.filter((x) => x.kind === 'AbsoluteSegment').map((x) => x.address));
    for (const seg of computeMemory(ap2, {}, { charset, download: true }).segments) {
      if (seg.kind === 'AbsoluteSegment' && !taken.has(seg.address)) image.segments.push({ ...seg, program: 2 });
    }
  }
  if (used === 'all' && !part && model.fixups?.length) applyFixups(image, model, findMask(master, mask));
  const bcu1Patches = familyOfMask(mask) === 'bcu1' && used === 'all' && !part ? [
    ...(applicationIdOf(model) ? [{ address: 0x0104, bytes: applicationIdOf(model).subarray(1) }] : []),
    ...(Number.isInteger(model.peiType) ? [{ address: 0x0109, bytes: Uint8Array.of(model.peiType) }] : []),
  ] : [];
  const bcu2Imageless = familyOfMask(mask) === 'bcu2' && used === 'all' && !part && !(image.segments ?? []).some((x) => Number.isInteger(x.address) && x.bytes && x.address <= 0x0103 && x.address + x.bytes.length > 0x0103 && segmentHasSource(x));
  const bcu2Patches = bcu2Imageless ? [
    ...(applicationIdOf(model) ? [{ address: 0x0103, bytes: applicationIdOf(model) }] : []),
    ...(Number.isInteger(model.peiType) ? [{ address: 0x0109, bytes: Uint8Array.of(model.peiType) }] : []),
  ] : [];
  const lonely = isCoupler && used === 'all' && noSegment(device);
  if (lonely) couplerTypeImage(image, REPEATER_TYPE);
  if (lonely && mask !== 0x0912) throw new ProgramError('segmentCouplerNoSegment', { address: device?.address ?? null });
  const repeater = isCoupler && used === 'all' && (repeaterTypeImage(image, device) || lonely);
  let daFilter = null;
  const segmentLsm = isCoupler && isSegmentCoupler(device) && !noSegment(device);
  if (segmentLsm && used === 'all') {
    if (!filterProject) throw new ProgramError('tables', { reason: 'segmentDevices' });
    daFilter = daFilterTableOf(filterProject, device);
    couplerTypeImage(image, SEGMENT_COUPLER_TYPE);
  }
  const bcuFamily = ['bcu1', 'bcu2'].includes(familyOfMask(mask));
  const runValues = isCoupler ? { ...base.runValues, ...couplerRunValues({ steps: r.steps, image, device, filterProject, mask }) } : { ...base.runValues, ...(bcuFamily ? { bcuFamily: true } : {}), ...(bcu1Patches.length || bcu2Patches.length ? { patches: [...bcu1Patches, ...bcu2Patches] } : {}) };
  const secureIp = ipSecureFor(secureWanted, secureState);
  const ip = ipConfigured(mask, device, model) && (used === 'all' || cfg)
    ? withIpRouterSteps(r.steps, { mask, device: device ?? {}, multicast: ipMulticast, application: { ipConfig: model.ipConfig, additionalAddressesCount: model.additionalAddressesCount }, secureSteps: secureIp }) : null;
  const dyn = dynamicSteps(repeater ? withRepeaterType(ip?.steps ?? r.steps) : segmentLsm ? withSegmentCouplerSteps(ip?.steps ?? r.steps, daFilter) : ip?.steps ?? r.steps, tables);
  const maskData = findMask(master, mask);
  const lsmSpec = lsmStepsBySpec(dyn.steps, maskData);
  const proxyTable = used === 'all' || used === 'grp' || used === 'par,grp';
  const proxyOn = secureWanted && isCoupler && device?.securityProxy === true;
  if (proxyOn) base.expect.propertyExt = true;
  const proxyEntries = proxyOn ? (secureState?.proxy?.entries ?? []) : [];
  const withProxy = (list) => {
    if (!proxyOn) return list;
    const block = isolationBlocks(blockingFromEts(device.unicastBroadcastBlocking), proxyEntries.length);
    const r2 = withSecurityProxySteps(list, { entries: proxyEntries, block, max: model.maxSecurityProxyGroupKeyTableEntries, table: proxyTable });
    if (r2.overflow) throw new ProgramError('tables', { reason: 'proxyTableOverflow', count: r2.overflow.count, max: r2.overflow.max });
    return r2.steps;
  };
  const rfTables = () => {
    if (!rf || !(used === 'all' || used === 'grp' || used === 'par,grp') || !filterProject) return null;
    const rfOf = (d) => (d ? catalogItemOf(rfRoute?.catalog ?? [], d)?.rf : null);
    const isMulti = (d) => rfOf(d)?.multi === true;
    const rxOf = (d) => rfOf(d)?.rx ?? [];
    const txOf = (d) => rfOf(d)?.tx ?? [];
    const zoneOf = (d) => rfDomainOf(filterProject.topology, d);
    const dup = duplicateSlot({
      devices: (filterProject.devices ?? []).filter((d) => d.rfFastAckSlots?.length && zoneOf(d) === rf.doa),
      infoOf: (d) => { const c = slotClassOf(rfOf(d)); return c ? { doa: zoneOf(d), ...c } : null; },
    });
    if (dup) throw new ProgramError('tables', { reason: 'duplicateFastAckSlot', slot: dup.number, ...(tree && Number.isInteger(gaNumberMap(tree).get(dup.ga)) ? { ga: gaNumberMap(tree).get(dup.ga) } : {}) });
    if (rf.selfMulti && isCoupler) {
      const coupler = { id: device?.id, address: device?.address ?? null, segment: device?.segment, segmentCoupler: isSegmentCoupler(device) };
      return {
        p82: rfRfTableHex(rfRfTableEntries({ project: filterProject, coupler, isMulti, rxOf, txOf })),
        p83: rfTpTableHex(rfTpTableEntries({ project: filterProject, coupler, isMulti, sendKeys: rfRoute?.sendKeys, rxOf, txOf })),
      };
    }
    if (rf.deviceMulti && tables?.gas) {
      const tsapOf = new Map(tables.gas.map((g, i) => [g, i + 1]));
      const gaNumbers = gaNumberMap(tree);
      return {
        p76: rfTxInfoHex(rfTxInfoEntries({ project: filterProject, device, gaNumbers, tsapOf, sendKeys: new Set(groupObjectsOfDevice({ device, model, values, visible }).filter((o) => o.flags?.t).map((o) => o.com)), viaCoupler: !!rf.coupler, rxOf, txOf })),
        p77: rfRxInfoHex(rfRxInfoEntries({ device: { ...(filterProject.devices ?? []).find((d) => d.id === device?.id), ...device }, gaNumbers, tsapOf })),
      };
    }
    return null;
  };
  const withRf = (list) => (rf ? withRfSteps(list, { mask, rf, sub: used, cfg: rfCfg, tables: rfTables() }).steps : list);
  const frame = withConnectFrame(lsmSpec.steps);
  const steps = withRf(withProxy(withSecure(withLegacyOptions(withoutRepeaterClear(secureMasterReset(frame.steps, model), device), model))));
  const identity = applicationIdOf(model) ? { id: applicationIdOf(model), memory: familyOfMask(mask) === 'bcu1', ...(base.expect.identityPlaces ? { places: base.expect.identityPlaces } : {}) } : null;
  const propertyTypes = Object.keys(master?.propertyTypes?.general ?? {}).length
    ? { general: master.propertyTypes.general, byType: master.propertyTypes.byType, objects: (r.config?.interfaceObjects ?? []).map((o) => ({ index: o.index, type: o.type, properties: o.properties })) } : null;
  if (propertyTypes) base.expect.propertyTypes = propertyTypes;
  const checked = planProcedure(steps, { image, tables, values: runValues, part, identity, propertyTypes, secureConnection: !!base.expect.secure });
  const readDiff = !/^(1|true)$/i.test(String(r.config?.features?.VerifyMode ?? ''));
  let prefer = kind === 'full' && preferPartial === true && prefersPartial(model) && (familyOfMask(mask) === 'systemB' || BIM_STAMP_MASKS.has(mask) || BIM_PREFER_PLAIN_MASKS.has(mask));
  let preferSteps = null;
  if (prefer && familyOfMask(mask) === 'systemB') {
    try {
      let alt = want === 'all' && device?.hasAp2 === false ? resolveProcedure(model, master, { type: 'Load', sub: 'ap1', values, kinds: ['par', 'grp'], product }) : null;
      if (!alt?.ok) alt = resolveProcedure(model, master, { type: 'Load', sub: want, values, kinds: ['par', 'grp'], ap2, product });
      if (alt.ok) {
        const altSteps = withSecure(withLegacyOptions(withoutRepeaterClear(secureMasterReset(withConnectFrame(lsmStepsBySpec(dynamicSteps(alt.steps, tables).steps, maskData).steps).steps, model), device), model));
        planProcedure(altSteps, { image, tables, values: runValues, part, identity });
        preferSteps = altSteps;
      }
    } catch { preferSteps = null; }
  }
  let preferPart = null;
  if (prefer && BIM_PREFER_PLAIN_MASKS.has(mask)) {
    try {
      const alt = resolvePartial(model, master, { sub: 'par,grp', values, product });
      if (alt.ok && alt.part) {
        const altSteps = withSecure(withLegacyOptions(withoutRepeaterClear(secureMasterReset(withConnectFrame(lsmStepsBySpec(dynamicSteps(alt.steps, tables).steps, maskData).steps).steps, model), device), model));
        planProcedure(altSteps, { image, tables, values: runValues, part: alt.part, identity });
        preferSteps = altSteps;
        preferPart = alt.part;
      }
    } catch { preferSteps = null; }
    if (!preferSteps) prefer = false;
  }
  const absStamp = absStampSources(checked.entries, mask);
  if (standardCheck && !checked.entries.some((x) => x.op === 'LoadImageProp' && x.step?.PropId === 27)) return upToDatePlan();
  return { ...base, ...(standardCheck ? { standardCheck: true } : {}), style: r.style ?? model.loadStyle ?? null, fragments: (model.loadProc ?? []).map((f) => f.merge ?? null), ...(prefer ? { preferPartial: true, preferImage: loadedImage, preferSteps, ...(preferPart ? { preferPart } : {}) } : {}), ...(absStamp.length ? { absStamp } : {}), runValues, upToDate: false, tablePolicy: policy, sub: used, procedure: r.subUsed, derived: r.derived ?? null, part, readDiff, loadedImage: part ? loadedImage : null, fallback, steps, image, tables, parts: PARTS[used], ...(rfCfg && mask !== 0x2920 ? { rfCfgNeedsAddress: true } : {}), flags: withConfigFlag(loadedAfter(kind, used), (cfg && ip?.inserted === true) || (rfCfg && mask === 0x2920)), issues: [...r.issues, ...tableIssues, ...lsmSpec.issues, ...frame.issues, ...(ip?.issues ?? []), ...checked.issues],
    ...(ip?.inserted && secureIp.length ? { ipSecure: true } : {}),
    ...(ip?.inserted && device?.ipConfig?.assign !== 'Fixed' ? { readIp: { ext: propertyExtOf(model), index: mask === 0x091a ? 2 : mask === 0x5705 ? 5 : null } } : {}) };
}

function couplerRunValues({ steps, image, device, filterProject, mask }) {
  const out = {};
  const size = filterTableSize(steps);
  if (size !== null && filterProject) {
    const result = filterTable(filterProject, { id: device?.id, address: device?.address ?? null, segment: device?.segment, segmentCoupler: device?.segmentCoupler }, { limit: filterLimitFor(size) });
    out.filterTable = filterTableBytes(result, size);
  }
  const step67 = (steps ?? []).find((x) => x.op === 'WriteProp' && x.PropId === 67 && (x.ObjType ?? x.object?.type) === 6);
  const occ67 = step67 ? (step67.Occurrence ?? step67.object?.occurrence ?? 0) : 0;
  const id67 = occ67 ? `prop:t6.${occ67}/67` : 'prop:t6/67';
  const use = (image?.segments ?? []).find((x) => x.kind === 'Property' && x.id === id67 && x.bytes?.length);
  if (use) out.filterTableUse = use.bytes[0];
  out.backbone = /^\d+\.0\.0$/.test(String(device?.address ?? ''));
  if ((steps ?? []).some((x) => x.op === 'WriteMem' && x.Address === 0x011a && x.Size === 229)) {
    const seg = (image?.segments ?? []).find((x) => Number.isInteger(x.address) && x.bitsUsed && x.address <= 0x011a && x.address + x.bitsUsed.length > 0x011c);
    const owned = [0x011a, 0x011b, 0x011c].map((a) => seg?.bitsUsed[a - seg.address] ?? 0);
    const lkdefForce = mask === 0x0900 || mask === 0x0910 ? 0xcc : 0;
    out.lcFlavour = { lkdefForce, lkgrpForce: 0xcc, ...(owned[0] || owned[1] & lkdefForce || owned[2] & 0xcc ? { owned } : {}) };
  }
  return out;
}

export function deviceImageOf(plan, seg, obj) {
  const data = Uint8Array.from(seg.bytes);
  if (plan.part || !seg.activeOctets) return data;
  const alloc = (plan.steps ?? []).find((s) => s.op === 'RelSegment' && stepObjectIndex(plan.mask, s) === obj);
  const fill = (alloc?.Mode ?? 0) === 1 ? alloc.Fill ?? 0 : 0;
  for (let i = 0; i < data.length; i++) if (!seg.activeOctets[i] && !seg.staticOctets?.[i]) data[i] = fill;
  return data;
}

export function absStampSources(entries, mask) {
  const byObj = new Map();
  const rel = new Set();
  for (const e of entries ?? []) {
    const s = e.step;
    if (e.skip) continue;
    if (s.op === 'RelSegment') rel.add(stepObjectIndex(mask, s));
    if (s.op !== 'AbsSegment' || (s.SegType ?? 0) !== 0 || !((s.SegFlags ?? 0) & 0x80) || ((s.MemType ?? 0) & 3) !== 3 || !Number.isInteger(s.Address)) continue;
    const obj = stepObjectIndex(mask, s);
    if (!Number.isInteger(obj)) continue;
    let known = null;
    if (e.auto) { known = new Uint8Array(e.auto.length); if (e.runs) for (const [a, b] of e.runs) known.fill(1, a, b); else known.fill(1); }
    if (!byObj.has(obj)) byObj.set(obj, []);
    byObj.get(obj).push({ address: s.Address, size: s.Size, data: e.auto ? Uint8Array.from(e.auto) : null, known: e.auto ? known : new Uint8Array(s.Size) });
  }
  return [...byObj].filter(([obj]) => !rel.has(obj)).map(([obj, segs]) => ({ obj, segs }));
}

export const STAMP_FIRST_OBJECT = 3;
const tableObjectsOf = (policy) => new Set([...(policy?.skipUnchanged ?? []), ...(policy?.delta ?? [])].filter((o) => o === 1 || o === 2));
const inStand = (plan, obj) => obj >= STAMP_FIRST_OBJECT || tableObjectsOf(plan?.tablePolicy).has(obj);
function standWithoutTables(loadedImage, policy) {
  if (!loadedImage) return loadedImage;
  const free = tableObjectsOf(policy);
  const drop = (o) => (o === 1 || o === 2) && !free.has(o);
  const has = (loadedImage.checkSums ?? []).some((x) => drop(x?.obj)) || (loadedImage.blocks ?? []).some((b) => drop(b?.obj) && b.space !== 'mem');
  if (!has) return loadedImage;
  return { ...loadedImage, ...(loadedImage.checkSums ? { checkSums: loadedImage.checkSums.filter((x) => !drop(x?.obj)) } : {}), ...(loadedImage.blocks ? { blocks: loadedImage.blocks.filter((b) => !(drop(b?.obj) && b.space !== 'mem')) } : {}) };
}

function writtenSourceOf(plan, obj) {
  const seg = (plan.image?.segments ?? []).find((x) => x.kind === 'RelativeSegment' && x.lsm === obj && x.bytes);
  if (seg) {
    const alloc = (plan.steps ?? []).find((s) => s.op === 'RelSegment' && stepObjectIndex(plan.mask, s) === obj);
    const whole = segmentKnownWhole(seg, { part: plan.part, mode: alloc?.Mode ?? 0 });
    const device = deviceImageOf(plan, seg, obj);
    const unwritten = !plan.part && seg.activeOctets && (plan.image?.invisibleMode === 'None' || plan.image?.invisibleMode === 'Background');
    const extra = { allocSize: Number.isInteger(alloc?.Size) ? alloc.Size : null, param: seg.paramOctets ?? null };
    if (unwritten) return { data: device, device, known: whole ? null : Uint8Array.from(seg.activeOctets, (x, i) => (x || seg.staticOctets?.[i] ? 1 : 0)), ...extra };
    return { data: Uint8Array.from(seg.bytes), device, known: whole ? null : seg.staticOctets ? Uint8Array.from(seg.paramOctets, (x, i) => (x || seg.staticOctets[i] ? 1 : 0)) : seg.paramOctets, ...extra };
  }
  const table = Object.values(plan.tables ?? {}).find((t) => t && typeof t === 'object' && t.object === obj && t.bytes?.length);
  if (table) {
    const data = Uint8Array.from(table.bytes);
    const alloc = (plan.steps ?? []).some((s) => s.op === 'RelSegment' && stepObjectIndex(plan.mask, s) === obj);
    return { data, device: data, known: null, allocSize: alloc && Number.isInteger(table.size) ? table.size : data.length };
  }
  return null;
}

export function imageOfPlan(plan, { mcb = null, diff, params = null, fullFor = null } = {}) {
  if (!plan || plan.kind === 'unloadApp' || plan.upToDate || !(plan.parts?.includes('params') || hasKoImageStep(plan))) return null;
  const objects = [];
  for (const s of plan.steps ?? []) {
    if (s.op !== 'LoadImageProp' || s.PropId !== 27) continue;
    const obj = stepObjectIndex(plan.mask, s);
    if (Number.isInteger(obj) && inStand(plan, obj) && !objects.includes(obj)) objects.push(obj);
  }
  if (!objects.length) return null;
  const writtenTo = new Set((plan.steps ?? []).filter((s) => s.op === 'WriteRelMem' && s.dataFrom === 'image').map((s) => stepObjectIndex(plan.mask, s)));
  const ko = new Set((plan.steps ?? []).filter(isKoStep(plan)).map((s) => stepObjectIndex(plan.mask, s)));
  const blocks = [];
  const sums = [];
  for (const obj of objects) {
    const reported = mcb ? (mcb.find((m) => m.object === obj)?.entries ?? null) : undefined;
    if (fullFor?.plan && fullFor.objects?.includes(obj)) {
      const srcF = writtenSourceOf(fullFor.plan, obj);
      const zero = Array.isArray(reported) && reported.length > 0 && reported.every((e) => e.size === 0);
      const ownF = srcF && reported !== null && !zero ? relativeStand(fullFor.plan, obj, srcF, reported, [], { table: isTableObject(fullFor.plan, obj) }) : null;
      if (!ownF) { if (isTableObject(fullFor.plan, obj)) continue; return null; }
      blocks.push(...ownF.blocks);
      sums.push({ obj, entries: ownF.entries });
      continue;
    }
    if (obj < STAMP_FIRST_OBJECT) {
      if (!Object.values(plan.tables ?? {}).some((t) => t && typeof t === 'object' && t.object === obj && t.bytes?.length)) continue;
      const reportedT = mcb ? (mcb.find((m) => m.object === obj)?.entries ?? null) : undefined;
      const srcT = writtenTo.has(obj) ? writtenSourceOf(plan, obj) : null;
      const noneT = reportedT === null || (Array.isArray(reportedT) && reportedT.length > 0 && reportedT.every((e) => e.size === 0));
      const ownT = noneT ? null : srcT ? relativeStand(plan, obj, srcT, reportedT, diff, { table: true, params: Array.isArray(params) && params.includes(obj) }) : keptStand(plan, obj, reportedT);
      if (ownT) { blocks.push(...ownT.blocks); sums.push({ obj, entries: ownT.entries }); }
      continue;
    }
    const abs = plan.absStamp?.find((x) => x.obj === obj)?.segs;
    if (abs) {
      if (plan.part) return null;
      const entries = mcb ? mcb.find((m) => m.object === obj)?.entries ?? null : abs.map((g) => ({ size: g.size, ctl: 0, crc: g.data && !g.known?.includes(0) ? crc16Mcb(g.data) : -1 }));
      if (!entries || entries.length !== abs.length || entries.some((e, i) => e.size !== abs[i].size || e.crc < 0)) return null;
      const list = [];
      let bad = false;
      entries.forEach((e, i) => {
        const g = abs[i];
        const valid = (e.ctl & 1) === 0;
        const full = g.data && !g.known.includes(0);
        if (valid && full && crc16Mcb(g.data) !== e.crc) bad = true;
        let first = -1;
        let last = -1;
        for (let k = 0; k < g.size; k++) if (g.known[k]) { if (first < 0) first = k; last = k; }
        if (valid && first >= 0) blocks.push({ obj: 0, space: 'mem', offset: g.address + first, data: g.data.slice(first, last + 1), mask: Uint8Array.from({ length: last - first + 1 }, (_, k) => (g.known[first + k] ? 0xff : 0)) });
        list.push({ ctl: valid ? 1 : 0, crc: e.crc });
      });
      if (bad) return null;
      sums.push({ obj, entries: list });
      continue;
    }
    const src = writtenTo.has(obj) ? writtenSourceOf(plan, obj) : null;
    if (ko.has(obj)) {
      const none = reported === null || (Array.isArray(reported) && reported.length > 0 && reported.every((e) => e.size === 0));
      const own = none ? null : src ? relativeStand(plan, obj, src, reported, diff, { table: true, params: Array.isArray(params) && params.includes(obj) }) : keptStand(plan, obj, reported);
      if (own) { blocks.push(...own.blocks); sums.push({ obj, entries: own.entries }); }
      continue;
    }
    if (reported === null) return null;
    if (reported && reported.length && reported.every((e) => e.size === 0)) {
      if (writtenTo.has(obj)) return null;
      sums.push({ obj, entries: [{ ctl: 1, crc: 0 }] });
      continue;
    }
    if (!src && mcb && ko.size) {
      const kept = keptStand(plan, obj, reported);
      if (!kept) continue;
      blocks.push(...kept.blocks);
      sums.push({ obj, entries: kept.entries });
      continue;
    }
    if (!src) { if (mcb) return null; sums.push({ obj, entries: [{ ctl: 1, crc: 0 }] }); continue; }
    const own = relativeStand(plan, obj, src, reported, diff, { params: Array.isArray(params) && params.includes(obj) });
    if (!own) return null;
    blocks.push(...own.blocks);
    sums.push({ obj, entries: own.entries });
  }
  return { blocks, objects: sums };
}

const isTableObject = (plan, obj) => Object.values(plan?.tables ?? {}).some((t) => t && typeof t === 'object' && t.object === obj && t.bytes?.length);

function relativeStand(plan, obj, src, reported, diff, { table = false, params = false } = {}) {
  const blocks = [];
  const entries = reported ?? [{ size: src.data.length, ctl: 0, crc: crc16Mcb(src.device) }];
  if (!entries.length) return null;
  let at = 0;
  const list = [];
  for (const e of entries) {
    const valid = (e.ctl & 1) === 0;
    const to = at + e.size;
    if (valid && e.size > 0 && at < src.data.length) {
      const wider = !table && to > Math.max(src.allocSize ?? 0, src.data.length);
      const onlyParams = params && src.param;
      const diffed = onlyParams || (!src.known && plan.part && src.param && (Array.isArray(diff) ? diff.includes(obj) : wider));
      if (!src.known && !wider && !diffed && (to > src.data.length || crc16Mcb(src.device.subarray(at, to)) !== e.crc)) return null;
      const view = diffed ? partKnownOf(plan, obj, src, { old: !onlyParams }) : src;
      let first = -1;
      let last = -1;
      for (let i = at; i < Math.min(to, view.data.length); i++) if (!view.known || view.known[i]) { if (first < 0) first = i; last = i; }
      if (first >= 0) blocks.push({ obj, offset: first, data: view.data.slice(first, last + 1), mask: Uint8Array.from({ length: last - first + 1 }, (_, k) => (!view.known || view.known[first + k] ? 0xff : 0)) });
    }
    list.push({ ctl: valid ? 1 : 0, crc: e.crc });
    at = to;
  }
  return { blocks, entries: list };
}

const isKoStep = (plan) => {
  const free = tableObjectsOf(plan?.tablePolicy);
  const objects = new Set(!plan?.part ? [] : Object.values(plan?.tables ?? {}).filter((t) => t && typeof t === 'object' && t.bytes?.length && (t.object === 3 || free.has(t.object))).map((t) => t.object));
  return (s) => objects.size > 0 && s.op === 'LoadImageProp' && s.PropId === 27 && objects.has(stepObjectIndex(plan.mask, s));
};
export function hasKoImageStep(plan) {
  return (plan?.steps ?? []).some(isKoStep(plan));
}

function keptStand(plan, obj, reported) {
  const old = plan.loadedImage?.checkSums?.find((x) => x.obj === obj)?.entries;
  if (!plan.part || !Array.isArray(reported) || !old?.length || reported.length !== old.length || !reported.every((e, i) => e.crc === old[i].crc)) return null;
  const blocks = (plan.loadedImage.blocks ?? []).filter((b) => b?.obj === obj && b.space !== 'mem' && b.data?.length)
    .map((b) => ({ obj, offset: b.offset ?? 0, data: Uint8Array.from(b.data), mask: b.mask ? Uint8Array.from(b.mask) : new Uint8Array(b.data.length).fill(b.complete === false ? 0 : 0xff) }));
  return { blocks, entries: reported.map((e) => ({ ctl: (e.ctl & 1) === 0 ? 1 : 0, crc: e.crc })) };
}

function partKnownOf(plan, obj, src, { old = true } = {}) {
  if (!src.param) return src;
  const data = Uint8Array.from(src.data);
  const known = Uint8Array.from(src.param, (x) => (x ? 1 : 0)).subarray(0, data.length);
  for (const b of old ? plan.loadedImage?.blocks ?? [] : []) {
    if (!b?.data || b.obj !== obj || b.space === 'mem') continue;
    const from = b.offset ?? 0;
    for (let j = 0; j < b.data.length; j++) {
      const i = from + j;
      if (i < 0 || i >= data.length || known[i] || !(b.mask ? b.mask[j] === 0xff : b.complete !== false)) continue;
      known[i] = 1;
      data[i] = b.data[j];
    }
  }
  return { data, known };
}

export function loadedImageAttrsOfPlan(plan, deflateRaw, options) {
  const img = imageOfPlan(plan, options);
  if (!img || !img.blocks.length) return null;
  return { checkSums: buildCheckSums(img.objects), loadedImage: buildLoadedImage(img.blocks, deflateRaw) };
}

function moduleMergeError(r) {
  return new ProgramError('moduleMerge', { reason: r.reason ?? null, mergeId: r.mergeId ?? null, module: r.module ?? null, arg: r.arg ?? null });
}

export const valuesForProgram = (model, saved) => ({ ...initialValues(model), ...(saved ?? {}) });

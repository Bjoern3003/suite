import crypto from 'node:crypto';
import { parseMaster, unloadedIndividualAddress, masksCompatibleTo } from '../../core/load-master.js';
import { isSecureApplication } from '../../core/load-run.js';
import { planDeviceProgram, planIaIpConfig, ProgramError, loadedImageAttrsOfPlan, loadedAfter, prefersPartial, promptsFullDownload, hasKoImageStep } from '../../core/program-plan.js';
import { partialDeviceCheck } from '../../core/partial-check.js';
import { deflateRawEts, inflateRaw } from '../knxproj/loaded-image.js';
import { parseCheckSums, parseLoadedImage, blockIsComplete } from '../../../shared/core/knxproj-loaded-image.js';
import { systemBroadcastForDevice } from '../../core/system-broadcast.js';
import { rfContextOf, isRfMultiPath } from '../../core/rf-path.js';
import { serialOffer } from '../../../shared/core/ia-program.js';
import { masterResetSupport } from '../../../shared/core/device-reset.js';
import { parseAddress } from '../../../shared/core/line-scan.js';
import { COUPLER_MASKS } from '../../../shared/core/coupler-ready.js';
import { ETS6_SCHEMA } from '../../../shared/core/schema-caps.js';
import { etsVersion } from '../../../shared/core/format.js';

const masters = new Map();
function parsedMaster(text) {
  const key = crypto.createHash('sha1').update(text).digest('hex');
  if (!masters.has(key)) {
    masters.set(key, parseMaster(text));
    while (masters.size > 8) masters.delete(masters.keys().next().value);
  }
  return masters.get(key);
}

const isRfMedium = (m) => String(m ?? '').toUpperCase() === 'RF';
export const hasRfTopology = (t) => (t?.areas ?? []).some((a) => isRfMedium(a.medium) || (a.segments ?? []).some((s) => isRfMedium(s.medium)) || (a.lines ?? []).some((l) => isRfMedium(l.medium) || (l.segments ?? []).some((s) => isRfMedium(s.medium))));
export const rfRouteOf = (x, local) => (hasRfTopology(x.filterProject?.topology) ? { topology: x.filterProject.topology, devices: x.filterProject.devices ?? [], catalog: x.rfCatalog ?? [], sendKeys: x.rfSendKeys, local } : null);

const mediumName = (raw) => { const m = String(raw ?? '').toUpperCase(); return !m ? null : m === 'TP1' ? 'TP' : m === 'PL110' ? 'PL' : m; };
const iaTextOk = (v) => (/^\d+\.\d+\.\d+$/.test(String(v ?? '')) ? String(v) : null);

export function localOfTarget(target) {
  if (!target || (target.kind !== 'tunnel' && target.kind !== 'usb')) return null;
  const medium = mediumName(target.medium);
  if (!medium) return null;
  const address = iaTextOk(target.interfaceIa);
  return { medium, ...(address && { address }) };
}

export function localOfLink(link) {
  if (!link || link.routing === true) return null;
  const medium = mediumName(link.medium);
  if (!medium) return null;
  const address = Number.isInteger(link.interfaceIa) ? `${link.interfaceIa >> 12}.${(link.interfaceIa >> 8) & 15}.${link.interfaceIa & 255}` : null;
  return { medium, ...(address && { address }) };
}

export const isCouplerItem = (i) => COUPLER_MASKS.has(i?.mask) || i?.segmentCoupler === true || (Number.isInteger(i?.ia) && (i.ia & 0xff) === 0);
export const couplersFirst = (items) => [...items.filter(isCouplerItem), ...items.filter((i) => !isCouplerItem(i))];
export const startOrder = (kind, items) => (kind === 'full' || kind === 'partial' ? couplersFirst(items) : items);

const PROMPT_KINDS = new Set(['systemB', 'bcu1', 'bcu2', 'bim']);

const maskNumberOf = (text) => {
  const m = /^(?:MV-)?([0-9A-F]{4})/i.exec(String(text ?? ''));
  return m ? Number.parseInt(m[1], 16) : null;
};

export async function buildProgramTargets({ projects, project, devices, kind, mode = 'button', oldIas = null, official = null, local: localArg = null, tablesAllDevices = false }) {
  if (!Array.isArray(devices) || !devices.length || devices.length > 500 || devices.some((d) => typeof d !== 'string')) throw new ProgramError('invalidDevices');
  if (new Set(devices).size !== devices.length) throw new ProgramError('invalidDevices', { reason: 'duplicate' });
  if (!['button', 'serial', 'overwrite'].includes(mode)) throw new ProgramError('invalidMode', { mode });
  if (kind === 'unloadAll') {
    const common = { projects, project, mode, oldIas, official, local: localArg };
    const pa = await buildProgramTargets({ ...common, devices, kind: 'unloadIa' });
    const rest = pa.filter((i) => i.unloadViaReset !== true).map((i) => i.id);
    const apps = new Map((rest.length ? await buildProgramTargets({ ...common, devices: rest, kind: 'unloadApp' }) : []).map((a) => [a.id, a]));
    return pa.map((i) => (apps.has(i.id) ? { ...i, appStep: apps.get(i.id) } : i));
  }
  const out = [];
  await projects.aheadTail?.(project);
  const held = await projects.devicesAhead?.(project, devices);
  const inputs = devices.map((id) => projects.programInputs(project, id));
  if (held) held.length = 0;
  const order = startOrder(kind, inputs.map((x) => ({ address: x.address ?? null, ia: x.address ? parseAddress(x.address) : null, mask: maskNumberOf(x.model?.mask ?? x.maskText), segmentCoupler: x.device?.segmentCoupler === true })));
  let local = localArg ?? null;
  if (typeof localArg === 'function') { try { local = await localArg({ address: order[0]?.address ?? null }) ?? null; } catch { local = null; } }
  const secureAccessOf = (base, x, anySwitch = false) => {
    if ((anySwitch || x.device?.secureCommissioning === true) && x.secure?.toolKeyLoaded === true && typeof projects.secureAccess === 'function') {
      const access = projects.secureAccess(project, x.id);
      base.secureOps = { keys: access.keys, sequence: access.sequence(), onSecure: access.persist };
    }
  };
  const withCouplerSecure = (ctx) => (ctx?.coupler?.id && typeof projects.secureCouplerAccess === 'function' ? { ...ctx, couplerSecure: () => { try { return projects.secureCouplerAccess(project, ctx.coupler.id); } catch { return null; } } } : ctx);
  const rfOnlineOf = (base, x) => {
    const route = base.address ? rfRouteOf(x, local) : null;
    if (!route) return;
    try { const ctx = rfContextOf({ address: x.address, device: x.device, mask: null, ...route, requireDoa: false }); if (ctx.rf && !ctx.self) { base.rfOnline = ctx; base.local = local; const c = withCouplerSecure(ctx); if (c.couplerSecure) base.rfCouplerSecure = c.couplerSecure; } } catch { }
  };
  for (const x of inputs) {
    const base = { id: x.id, name: x.name, address: x.address, ia: x.address ? parseAddress(x.address) : null, mask: maskNumberOf(x.model?.mask ?? x.maskText), segmentCoupler: x.device?.segmentCoupler === true, serial: null, oldIa: null, plan: null,
      product: x.device?.productText ?? null, app: x.model ? { name: String(x.model.name ?? ''), version: etsVersion(x.model.version) } : null };
    const attachProxies = () => {
      if (typeof projects.blockingProxies !== 'function') return;
      const now = () => projects.blockingProxies(project).filter((q) => q.id !== x.id);
      try { base.proxies = now(); } catch { base.proxies = []; }
      base.proxiesNow = now;
    };
    const needAddress = () => { if (base.ia === null) throw new ProgramError('noAddress', { device: x.id }); };
    const unloadByReset = () => base.ia !== null && base.mask !== null && masterResetSupport(base.mask) !== 'no' && x.secure?.toolKeyLoaded === true && typeof projects.secureAccess === 'function';
    switch (kind) {
      case 'ia':
      case 'unloadIa': {
        if (kind === 'ia') needAddress();
        if (base.ia !== null) attachProxies();
        if (kind === 'unloadIa' && mode !== 'overwrite' && unloadByReset()) {
          secureAccessOf(base, x, true);
          if (base.secureOps) { base.unloadViaReset = true; rfOnlineOf(base, x); break; }
        }
        if (x.device?.secureCommissioning === true && isSecureApplication(x.model) && typeof projects.secureAccess === 'function') {
          if (!x.secure?.toolKeyLoaded && !x.secure?.certificate) throw new ProgramError('secureNoCertificate', { serial: x.serialNumber ?? null });
          if (!x.serialNumber && !(kind === 'ia' && mode === 'button')) throw new ProgramError('secureNoCertificate', { serial: null });
          const access = projects.secureAccess(project, x.id);
          base.secure = { commissioning: x.secure.toolKeyLoaded ? 'toolKey' : 'fdsk', keys: access.keys, sequence: access.sequence(), onSecure: access.persist, serial: x.serialNumber ?? null };
        }
        if (kind === 'ia') {
          const ip = planIaIpConfig({ model: x.model, device: x.device, ipMulticast: x.ipMulticast, maskText: x.maskText });
          if (ip) base.ipConfig = base.secure && !ip.skipped ? { skipped: 'secure' } : ip;
        }
        if (kind === 'ia' && mode === 'button') base.systemBroadcast = systemBroadcastForDevice({ address: x.address, topology: x.filterProject?.topology, model: x.model, local });
        const needsRf = mode === 'serial' || mode === 'button';
        const route = (needsRf || (kind === 'ia' && mode === 'overwrite' && base.secure)) && base.address ? rfRouteOf(x, local) : null;
        if (route && !needsRf) {
          try {
            const ctx = rfContextOf({ address: x.address, device: x.device, mask: base.mask, ...route, requireDoa: false });
            if (ctx.rf && !ctx.self && isRfMultiPath(ctx)) { base.rf = withCouplerSecure(ctx); base.local = local; }
          } catch { }
        }
        if (route && needsRf) {
          try {
            const ctx = rfContextOf({ address: x.address, device: x.device, mask: base.mask, ...route, requireDoa: kind === 'ia' });
            if (ctx.rf && !ctx.self) { base.rf = withCouplerSecure(ctx); base.local = local; }
            else if (ctx.rf && ctx.self && base.mask === 0x2920 && ctx.doa) base.couplerDoa = ctx.doa;
          } catch (e) {
            if ((kind === 'ia' && mode !== 'button') || !(e instanceof ProgramError) || !['rfNoDomain', 'rfNoDomainAddress', 'rfDoaTooSmall', 'rfNoCoupler'].includes(e.code)) throw e;
          }
        }
        if (kind === 'ia' && mode === 'button' && base.mask === 0x2920) base.couplerSnp = true;
        if (kind === 'ia' && mode === 'button' && base.mask !== null) {
          let compatible = [];
          if (x.model?.linkable === true) {
            let text = x.masterXml;
            if (!text && official) { try { const r = await official(x.schema ?? ETS6_SCHEMA); text = r?.master?.data ? Buffer.from(r.master.data).toString('utf8') : null; } catch { text = null; } }
            if (text) compatible = masksCompatibleTo(parsedMaster(text), base.mask);
          }
          base.maskExpect = { mask: base.mask, compatible, expected: base.mask.toString(16).toUpperCase().padStart(4, '0') };
        }
        if (kind === 'unloadIa') {
          let text = x.masterXml;
          if (!text && official && base.mask !== null) {
            try { const r = await official(x.schema ?? ETS6_SCHEMA); text = r?.master?.data ? Buffer.from(r.master.data).toString('utf8') : null; } catch { text = null; }
          }
          base.unloadedIa = base.mask === null ? 0xffff : unloadedIndividualAddress(text ? parsedMaster(text) : null, base.mask);
        }
        if (kind === 'ia' && mode === 'overwrite') {
          const raw = oldIas && typeof oldIas === 'object' ? oldIas[x.id] : null;
          const old = typeof raw === 'string' && raw.trim() ? parseAddress(raw.trim()) : null;
          if (old === null || old === 0) throw new ProgramError('oldIaInvalid', { device: x.id });
          base.oldIa = old;
        } else if (mode === 'overwrite') throw new ProgramError('invalidMode', { mode });
        if (mode === 'serial') {
          const offer = serialOffer({ id: x.id, serial: x.serialNumber }, x.projectDevices);
          if (!offer.usable) throw new ProgramError(offer.code, { ...offer.params, device: x.id });
          base.serial = offer.serial;
        }
        break;
      }
      case 'restart': needAddress(); attachProxies(); secureAccessOf(base, x); rfOnlineOf(base, x); break;
      case 'factoryReset': {
        needAddress();
        attachProxies();
        secureAccessOf(base, x, true);
        rfOnlineOf(base, x);
        if (base.mask === null) throw new ProgramError('maskUnknown', { device: x.id });
        if (masterResetSupport(base.mask) === 'no') throw new ProgramError('masterResetUnsupported', { device: x.id, mask: base.mask });
        break;
      }
      case 'full': case 'partial': case 'unloadApp': {
        needAddress();
        if (kind === 'unloadApp' && unloadByReset()) {
          attachProxies();
          secureAccessOf(base, x, true);
          rfOnlineOf(base, x);
          base.unloadAppViaReset = true;
          break;
        }
        let masterText = x.masterXml;
        if (!masterText && official) {
          const r = await official(x.schema ?? ETS6_SCHEMA);
          masterText = r?.master?.data ? Buffer.from(r.master.data).toString('utf8') : null;
        }
        let loadedImage = null;
        const prefer = kind === 'full' && prefersPartial(x.model);
        if ((kind === 'partial' || prefer) && typeof projects.getImage === 'function') {
          try {
            const img = projects.getImage(project, x.id);
            if (img?.loadedImage) loadedImage = { blocks: parseLoadedImage(img.loadedImage, inflateRaw).map((b) => ({ obj: b.obj, offset: b.offset, space: b.space, data: b.data, mask: b.mask, complete: blockIsComplete(b) })), checkSums: img.checkSums ? parseCheckSums(img.checkSums) : [] };
          } catch { loadedImage = null; }
        }
        const input = { loadedImage, model: x.model, device: x.device, tree: x.tree, values: x.values, loaded: x.loaded, charset: x.charset ?? undefined, master: masterText ? parsedMaster(masterText) : null, filterProject: x.filterProject, ipMulticast: x.ipMulticast, secureState: x.secure, rfRoute: rfRouteOf(x, local), tablesAllDevices: tablesAllDevices === true, visible: x.visible };
        base.plan = planDeviceProgram({ kind, ...input, preferPartial: prefer });
        if (base.plan?.rf?.rf === true) base.local = local;
        if (base.plan?.rf?.rf === true) { const c = withCouplerSecure(base.plan.rf); if (c.couplerSecure) base.rfCouplerSecure = c.couplerSecure; }
        attachProxies();
        if (kind !== 'unloadApp' && x.device?.secureCommissioning !== true && x.secure?.toolKeyLoaded === true && typeof projects.secureAccess === 'function') {
          const access = projects.secureAccess(project, x.id);
          if (access.keys().fdsk) base.secureOff = { keys: access.keys, sequence: access.sequence(), onSecure: access.persist };
        }
        if (base.plan.expect?.secure && typeof projects.secureAccess === 'function') {
          const access = projects.secureAccess(project, x.id);
          base.secure = {
            commissioning: base.plan.expect.secure.commissioning, keys: access.keys, sequence: access.sequence(), onSecure: access.persist, ipSecure: access.ipSecure,
            proxyKeys: access.proxyKeys,
            tables: () => access.tables({ model: x.model, values: x.values, visible: x.visible, gas: base.plan.tables?.gas ?? [], groupObjectCount: base.plan.tables?.groupObject?.count ?? 0 }),
          };
        }
        if (base.plan.preferPartial) base.preferCheck = partialDeviceCheck(x.model, base.plan.mask, { plan: base.plan, downloadCounter: x.downloadCounter, lean: true });
        if (kind === 'full' && promptsFullDownload(x.model) && !base.plan.upToDate) {
          const check = partialDeviceCheck(x.model, base.plan.mask, { plan: base.plan });
          if (check && PROMPT_KINDS.has(check.kind)) {
            base.promptCheck = check;
            base.promptApp = { name: String(x.model?.name ?? ''), version: etsVersion(x.model?.version) };
          }
        }
        if (kind === 'partial' && !base.plan.upToDate && base.plan.sub !== 'all' && base.plan.sub !== 'cfg') {
          base.deviceCheck = partialDeviceCheck(x.model, base.plan.mask, { plan: base.plan, downloadCounter: x.downloadCounter });
          if (base.deviceCheck) base.replanFull = () => planDeviceProgram({ kind: 'full', ...input });
          else if (base.plan.standardCheck === true) base.plan = { ...base.plan, standardCheck: undefined, upToDate: true, sub: null, fallback: null, steps: [], image: null, tables: null, parts: [], flags: { set: [], clear: [] } };
          else if (base.plan.derived && base.plan.derived.legacyCoupler !== true) base.plan = { ...planDeviceProgram({ kind: 'full', ...input }), fallback: { requested: 'partial', used: 'all', reason: 'deviceCheckFailed' } };
        }
        break;
      }
      default: throw new ProgramError('badKind', { kind });
    }
    out.push(base);
  }
  return out;
}

function withAssocFormat(plan, format) {
  const alt = Number.isInteger(format) ? plan?.tables?.associationFormats?.[format] : null;
  if (!alt || !plan.tables.association) return plan;
  return { ...plan, tables: { ...plan.tables, association: { ...plan.tables.association, ...alt } } };
}

export function afterDevice({ projects, project, keepIa = false, now = () => new Date().toISOString(), deflateRaw = deflateRawEts }) {
  return ({ item, kind, result, error, cancelled }) => {
    const at = now();
    const touched = error?.unloaded === true || (cancelled && result?.unloaded === true);
    if (touched && ['full', 'partial', 'unloadApp'].includes(kind)) {
      projects.setLoaded(project, item.id, { clear: ['application', 'parameters', 'groups'], image: null, downloadCounter: null });
      return;
    }
    if (kind === 'ia' && error?.addressSet === true) { projects.setLoaded(project, item.id, { set: ['address'] }); return; }
    if (error || cancelled || !result) return;
    switch (kind) {
      case 'ia':
        projects.setLoaded(project, item.id, { set: result.configLoaded === false ? ['address'] : ['address', 'config'], serial: result.serial ?? undefined });
        break;
      case 'unloadIa':
        if (item.unloadViaReset === true) projects.setLoaded(project, item.id, { clear: ['address', 'config', 'application', 'parameters', 'groups'], image: null, downloadCounter: null });
        else projects.setLoaded(project, item.id, { clear: ['address', 'config'] });
        break;
      case 'unloadApp':
        projects.setLoaded(project, item.id, { ...loadedAfter('unloadApp'), image: null, downloadCounter: null });
        break;
      case 'factoryReset':
        projects.setLoaded(project, item.id, { clear: keepIa ? ['application', 'parameters', 'groups'] : ['address', 'config', 'application', 'parameters', 'groups'], image: null, downloadCounter: null });
        break;
      case 'full': case 'partial': {
        if (result.upToDate) {
          if (item.plan?.skipSilently === true) projects.setLoaded(project, item.id, { set: item.plan.flags.set });
          break;
        }
        const plan = item.plan;
        const diff = (result.issues ?? []).filter((i) => i.code === 'loadedImageDiff').map((i) => i.object);
        const params = (result.issues ?? []).filter((i) => i.code === 'loadedImageParams').map((i) => i.object);
        const objFull = Array.isArray(result.objectToFull) && result.objectToFull.length ? result.objectToFull : null;
        const fullFor = objFull ? { plan: item.objectFullPlan ? withAssocFormat(item.objectFullPlan, result.assocFormat) : null, objects: objFull } : null;
        const built = plan.parts.includes('params') || hasKoImageStep(plan) ? (fullFor && !fullFor.plan ? null : loadedImageAttrsOfPlan(withAssocFormat(plan, result.assocFormat), deflateRaw, { mcb: result.mcb ?? null, diff, params, fullFor })) : undefined;
        const image = built === null && !plan.parts.includes('params') ? undefined : built;
        projects.setLoaded(project, item.id, { set: ['address', ...plan.flags.set], serial: result.serial ?? undefined, ip: result.ip ?? undefined, lastDownload: at, image, downloadCounter: Number.isInteger(result.downloadCounter) ? result.downloadCounter : plan.mask === 0x2920 ? null : undefined });
        break;
      }
      default: break;
    }
  };
}


import { parseXml, child, kids } from '../../shared/core/xml.js';
import { parseLdSteps } from '../../shared/core/load-steps.js';
import { optionTrue, OPTION_STYLE_MASKS, newProgrammingStyle } from '../../shared/core/load-placeholders.js';

const dict = () => Object.create(null);
const num = (v) => (v !== undefined && /^-?\d+$/.test(v) ? Number(v) : v);
const words = (v) => (v ? v.trim().split(/\s+/) : []);

export { optionTrue as isTrue, OPTION_STYLE_MASKS };
const intOrNull = (v) => (v !== undefined && /^\s*-?\d+\s*$/.test(v) ? Number(v) : null);
const isLegacy = (c) => c.legacyVersion !== null && c.legacyVersion > 0;

function parseResource(r) {
  const loc = child(r, 'Location')?.attrs ?? {};
  const type = child(r, 'ResourceType')?.attrs ?? {};
  const rights = child(r, 'AccessRights')?.attrs ?? {};
  const img = child(r, 'ImgLocation')?.attrs;
  const place = (l) => ({
    space: l.AddressSpace,
    ...(l.StartAddress !== undefined ? { start: num(l.StartAddress) } : {}),
    ...(l.PtrResource !== undefined ? { ptrResource: l.PtrResource } : {}),
    ...(l.InterfaceObjectRef !== undefined ? { objectRef: num(l.InterfaceObjectRef) } : {}),
    ...(l.PropertyID !== undefined ? { propertyId: num(l.PropertyID) } : {}),
    ...(l.Occurrence !== undefined ? { occurrence: num(l.Occurrence) } : {}),
  });
  return {
    name: r.attrs.Name,
    access: words(r.attrs.Access),
    ...(r.attrs.MgmtStyle !== undefined ? { mgmtStyle: r.attrs.MgmtStyle } : {}),
    ...(r.attrs.Optional === 'true' ? { optional: true } : {}),
    ...place(loc),
    length: num(type.Length),
    ...(type.Flavour !== undefined ? { flavour: type.Flavour } : {}),
    read: rights.Read,
    write: rights.Write,
    ...(img ? { img: place(img) } : {}),
  };
}

function parseConfig(h) {
  const features = {};
  for (const f of kids(child(h, 'Features'), 'Feature')) features[f.attrs.Name] = num(f.attrs.Value);
  return {
    legacyVersion: intOrNull(h.attrs.LegacyVersion),
    ...(h.attrs.Ets3SystemPlugin !== undefined ? { ets3SystemPlugin: h.attrs.Ets3SystemPlugin } : {}),
    features,
    resources: kids(child(h, 'Resources'), 'Resource').map(parseResource),
    procedures: kids(child(h, 'Procedures'), 'Procedure').map((p) => ({
      type: p.attrs.ProcedureType,
      sub: p.attrs.ProcedureSubType,
      access: words(p.attrs.Access),
      steps: parseLdSteps(p),
    })),
    memorySegments: kids(child(h, 'MemorySegments'), 'MemorySegment').map((m) => {
      const loc = child(m, 'Location')?.attrs ?? {};
      const rights = child(m, 'AccessRights')?.attrs ?? {};
      return {
        type: m.attrs.MemoryType, length: num(m.attrs.Length), ...(m.attrs.Optional === 'true' ? { optional: true } : {}),
        space: loc.AddressSpace, start: num(loc.StartAddress), read: rights.Read, write: rights.Write,
      };
    }),
    interfaceObjects: kids(child(h, 'InterfaceObjects'), 'InterfaceObject').map((o) => ({
      index: num(o.attrs.Index), type: num(o.attrs.ObjectType),
      properties: kids(o, 'Property').map((p) => ({ id: num(p.attrs.PropertyID), dataType: p.attrs.PropertyDataType })),
    })),
  };
}

function parseMask(m) {
  const id = m.attrs.Id;
  const number = Number(m.attrs.MaskVersion);
  return {
    id,
    hex: /^MV-([0-9A-Fa-f]{4})/.exec(id)?.[1].toUpperCase() ?? (Number.isInteger(number) ? number.toString(16).toUpperCase().padStart(4, '0') : null),
    number,
    name: m.attrs.Name,
    model: m.attrs.ManagementModel,
    medium: m.attrs.MediumTypeRefId,
    ...(m.attrs.OtherMediumTypeRefId !== undefined ? { otherMedium: m.attrs.OtherMediumTypeRefId } : {}),
    ...(m.attrs.MgmtDescriptor01 !== undefined ? { mgmtDescriptor: m.attrs.MgmtDescriptor01 } : {}),
    maskEntries: kids(child(m, 'MaskEntries'), 'MaskEntry').map((e) => ({ id: e.attrs.Id, name: e.attrs.Name, address: num(e.attrs.Address) })).filter((e) => Number.isInteger(e.address)),
    downwardCompatible: kids(child(m, 'DownwardCompatibleMasks'), 'DownwardCompatibleMask').map((d) => d.attrs.RefId),
    configs: kids(m, 'HawkConfigurationData').map(parseConfig),
  };
}

export function parseMaster(input) {
  const root = typeof input === 'string' ? parseXml(input) : input;
  const knx = root?.name === 'KNX' ? root : child(root, 'KNX');
  const data = root?.name === 'MasterData' ? root : child(knx, 'MasterData');
  const masks = dict();
  for (const m of kids(child(data, 'MaskVersions'), 'MaskVersion')) masks[m.attrs.Id] = parseMask(m);
  const manufacturerGroups = dict();
  for (const f of kids(child(data, 'Manufacturers'), 'Manufacturer')) {
    if (/^\d+$/.test(f.attrs.KnxManufacturerId ?? '') && f.attrs.CompatibilityGroup !== undefined) manufacturerGroups[Number(f.attrs.KnxManufacturerId)] = f.attrs.CompatibilityGroup;
  }
  return { masks, manufacturerGroups, propertyTypes: parsePropertyTypes(data) };
}

function parsePropertyTypes(data) {
  const pdtOfId = dict();
  for (const t of kids(child(data, 'PropertyDataTypes'), 'PropertyDataType')) if (t.attrs.Id && /^\d+$/.test(t.attrs.Number ?? '')) pdtOfId[t.attrs.Id] = Number(t.attrs.Number);
  const typeOfId = dict();
  for (const t of kids(child(data, 'InterfaceObjectTypes'), 'InterfaceObjectType')) if (t.attrs.Id && /^\d+$/.test(t.attrs.Number ?? '')) typeOfId[t.attrs.Id] = Number(t.attrs.Number);
  const general = dict();
  const byType = dict();
  for (const p of kids(child(data, 'InterfaceObjectProperties'), 'InterfaceObjectProperty')) {
    const pid = Number(p.attrs.Number);
    if (!Number.isInteger(pid)) continue;
    const pdts = words(p.attrs.PDT).map((x) => pdtOfId[x]).filter((x) => x !== undefined);
    const pdt = pdts.length === 1 ? pdts[0] : null;
    if (p.attrs.ObjectType === undefined) general[pid] = pdt;
    else if (typeOfId[p.attrs.ObjectType] !== undefined) byType[`${typeOfId[p.attrs.ObjectType]}/${pid}`] = pdt;
  }
  return { general, byType };
}

export function compatibleManufacturers(master, manufacturer) {
  const groups = master?.manufacturerGroups ?? {};
  const group = groups[manufacturer];
  if (group === undefined) return [manufacturer];
  return [...new Set([manufacturer, ...Object.keys(groups).filter((id) => groups[id] === group).map(Number)])];
}

export function masksCompatibleTo(master, appMask) {
  const hex = (typeof appMask === 'number' ? appMask.toString(16) : String(appMask ?? '').replace(/^MV-|^0x/i, '')).slice(0, 4).toUpperCase().padStart(4, '0');
  const id = `MV-${hex}`;
  return Object.values(master?.masks ?? {}).filter((m) => m.hex !== hex && m.downwardCompatible.includes(id)).map((m) => m.number);
}

export function findMask(master, key) {
  const k = typeof key === 'number' ? `MV-${key.toString(16).toUpperCase().padStart(4, '0')}` : String(key ?? '');
  if (master.masks[k]) return master.masks[k];
  const hex = k.replace(/^MV-|^0x/i, '').toUpperCase();
  const list = Object.values(master.masks).filter((m) => m.hex === hex);
  return list.find((m) => !m.mgmtDescriptor) ?? list[0] ?? null;
}

export function selectConfig(mask, { options = {}, legacy } = {}) {
  const configs = mask?.configs ?? [];
  if (!configs.length) return null;
  const plain = configs.find((c) => !isLegacy(c));
  const old = configs.find(isLegacy);
  const pick = (wantLegacy, reason) => {
    const c = wantLegacy ? (old ?? plain) : (plain ?? old);
    return { config: c, legacy: isLegacy(c), reason };
  };
  if (legacy !== undefined) return pick(!!legacy, 'requested');
  if (OPTION_STYLE_MASKS.includes(mask.hex) && plain && old) return pick(!newProgrammingStyle(options), 'option');
  return pick(false, plain && old ? 'default' : 'only');
}

const UNLOADED_IA_FALLBACK = Object.freeze({ '0300': 0x02ff, '0900': 0xff00, '0910': 0xff00, '0911': 0xff00, '0912': 0xff00, '091A': 0xff00, '1900': 0x7f00, '2920': 0xff00 });

export function unloadedIndividualAddress(master, mask) {
  const key = typeof mask === 'number' ? mask.toString(16).toUpperCase().padStart(4, '0') : mask;
  if (!master) {
    const hex = String(key ?? '').replace(/^MV-|^0x/i, '').slice(0, 4).toUpperCase();
    return UNLOADED_IA_FALLBACK[hex] ?? 0xffff;
  }
  const m = findMask(master, key);
  const v = m?.configs.map((c) => c.features.UnloadedIndividualAddress).find((x) => Number.isInteger(x));
  return Number.isInteger(v) && v > 0 && v <= 0xffff ? v : 0xffff;
}

export function findProcedure(config, type, sub, access = 'remote') {
  return config?.procedures.find((p) => p.type === type && p.sub === sub && (!access || p.access.includes(access))) ?? null;
}

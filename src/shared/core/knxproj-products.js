import { isTrue } from './xsd-boolean.js';
import { parseXml, child, kids, decode } from './xml.js';
import { writeZip } from './zip-write.js';
import { isCp437Name, recoverZipName } from './knxproj-container.js';
import { isPeiProgramXml, primaryAppId } from './meta.js';
import { slotCountOfText, tunnelSlotCount } from './tunnels.js';
import { refIndexOf, resolveBaggageRef } from './baggage-ref.js';

const APP_FILE_RE = /^(M-[0-9A-Fa-f]{4})\/((M-[0-9A-Fa-f]{4})_A-[^/]+)\.xml$/;
export const BAGGAGE_REF_RE = /"(M-[0-9A-Fa-f]{4}_BG-[^"]+)"/g;
const REF_OR_NAME_RE = /"(M-[0-9A-Fa-f]{4}_BG-[^"]+)"|(?:Icon|Help)File/g;
const LEGACY_ATTRS = ['IconFile', 'ContextHelpFile', 'HelpFile'];
const tagAttrOf = (tag, name) => { const m = new RegExp(`\\s${name}=(?:"([^"]*)"|'([^']*)')`).exec(tag); return m?.[1] ?? m?.[2]; };

export function collectBaggageRefs(text, refs, fix = (t) => t) {
  let last = 0;
  const body = /(?:[^>"']|"[^"]*"|'[^']*')*>/y;
  let tagEnd = 0;
  for (const m of text.matchAll(REF_OR_NAME_RE)) {
    if (m[1] !== undefined) { refs.add(fix(m[1])); last = Math.max(last, m.index + m[0].length); continue; }
    if (m.index < tagEnd) continue;
    const start = text.lastIndexOf('<', m.index);
    if (start < 0) continue;
    const head = /^<(ApplicationProgram|Translation)\s/.exec(text.slice(start, start + 20));
    if (!head) continue;
    body.lastIndex = start + head[0].length - 1;
    if (!body.test(text)) continue;
    tagEnd = body.lastIndex;
    const tag = text.slice(start, tagEnd);
    const isTr = head[1] === 'Translation';
    if (isTr && !LEGACY_ATTRS.includes(tagAttrOf(tag, 'AttributeName'))) continue;
    for (const n of isTr ? ['Text'] : LEGACY_ATTRS) {
      const v = tagAttrOf(tag, n);
      if (v) { refs.add(decode(fix(v))); last = Math.max(last, tagEnd); }
    }
  }
  return last;
}

const manufacturerOf = (doc) => child(child(child(doc, 'KNX'), 'ManufacturerData'), 'Manufacturer');

function deviceAppOf({ products, h2p, names }, D, built, busOf) {
  const product = products.get(D.productRefId);
  const manufacturerId = product?.manufacturer ?? D.manufacturer ?? null;
  const info = {
    ...(manufacturerId && { manufacturerId, manufacturer: names.get(manufacturerId) ?? manufacturerId }),
    ...(product && { orderNumber: product.orderNumber, text: product.text, productRefId: product.id }),
    ...(product && D.hardware2ProgramRefId && { hardware2ProgramRefId: D.hardware2ProgramRefId }),
  };
  const hp = h2p.get(D.hardware2ProgramRefId);
  const ids = hp?.appIds ?? [];
  const appId = ids.includes(D.appId) ? D.appId : hp?.primary ?? ids[0] ?? D.appId ?? null;
  if (!appId) return { product: info, reason: 'noApplication' };
  const b = built.get(appId);
  if (!b) return { product: info, reason: 'appMissing' };
  const hw = product?.hardware ?? hp?.hardware;
  if (!(D.additionalAddresses?.length || D.busInterfaces?.length || hw?.ip)) return { pid: b.pid, appId, productText: product?.text, product: info, busInterfaces: [] };
  const bus = busOf(appId);
  return { pid: b.pid, appId, productText: product?.text, product: info, busInterfaces: bus.list, tunnelSlots: tunnelSlotCount(bus.count, bus.list) };
}

function leanDeviceApp(tables, bus) {
  return (D, built) => deviceAppOf(tables, D, built, (id) => bus.get(id) ?? { list: [], count: null });
}

export function readProductData(container) {
  const has = (name) => container.has(name);
  const apps = new Map();
  const h2p = new Map();
  const products = new Map();
  const baggagePaths = new Map();
  const baggageRefIndexes = new Map();

  for (const m of container.manufacturers) {
    for (const f of m.files) {
      const a = APP_FILE_RE.exec(f);
      if (a && a[1] === m.id) apps.set(a[2], { id: a[2], manufacturer: m.id, file: f });
    }
    const hwFile = `${m.id}/Hardware.xml`;
    if (has(hwFile)) {
      for (const hw of kids(child(manufacturerOf(parseXml(container.text(hwFile))), 'Hardware'), 'Hardware')) {
        const withRef = kids(child(hw, 'Hardware2Programs'), 'Hardware2Program').some((hp) => kids(hp, 'ApplicationProgramRef').length > 0);
        const hardware = { id: hw.attrs.Id ?? '', name: hw.attrs.Name ?? '', hasApplication: withRef, ...(isTrue(hw.attrs.HasApplicationProgram2) ? { hasAp2: true } : {}), ...(isTrue(hw.attrs.IsIPEnabled) ? { ip: true } : {}) };
        for (const p of kids(child(hw, 'Products'), 'Product')) {
          products.set(p.attrs.Id, { id: p.attrs.Id, manufacturer: m.id, text: p.attrs.Text ?? '', orderNumber: p.attrs.OrderNumber ?? '', hardware });
        }
        for (const hp of kids(child(hw, 'Hardware2Programs'), 'Hardware2Program')) {
          const appIds = kids(hp, 'ApplicationProgramRef').map((r) => r.attrs.RefId).filter(Boolean);
          h2p.set(hp.attrs.Id, { id: hp.attrs.Id, manufacturer: m.id, appIds, primary: appIds[0] ?? null, hardware });
        }
      }
    }
    const bgFile = `${m.id}/Baggages.xml`;
    baggagePaths.set(m.id, has(bgFile) ? baggagePathsOf(m.id, container.text(bgFile)) : new Map());
    baggageRefIndexes.set(m.id, has(bgFile) ? baggageRefIndexOf(container.text(bgFile)) : new Map());
  }

  const peiSeen = new Map();
  const isPei = (id) => {
    if (!peiSeen.has(id)) { const a = apps.get(id); let pei = null; try { pei = a ? isPeiProgramXml(container.text(a.file)) : null; } catch { pei = null; } peiSeen.set(id, pei); }
    return peiSeen.get(id);
  };
  for (const hp of h2p.values()) if (hp.appIds.length > 1 && hp.hardware.hasAp2) hp.primary = primaryAppId(hp.appIds, isPei);

  const names = new Map();
  if (container.master) {
    for (const x of container.text(container.master).matchAll(/<Manufacturer\s[^>]*>/g)) {
      const id = /\sId="([^"]+)"/.exec(x[0])?.[1];
      const name = /\sName="([^"]*)"/.exec(x[0])?.[1];
      if (id && name !== undefined) names.set(id, decode(name));
    }
  }

  const lower = new Map(container.names.map((n) => [n.toLowerCase(), n]));
  const zipNameRepairs = new Map();
  const knownPaths = new Set([...baggagePaths.values()].flatMap((m) => [...m.values()]).map((p) => p.toLowerCase()));
  for (const n of container.names) {
    const e = /^M-[0-9A-Fa-f]{4}\/Baggages\//.test(n) ? container.entry?.(n) : null;
    if (!e || isCp437Name(e)) continue;
    const r = recoverZipName(n, (p) => knownPaths.has(p.toLowerCase()), { c1: false });
    if (r && r.name !== n && !lower.has(r.name.toLowerCase())) zipNameRepairs.set(n, r);
  }
  const repaired = new Map([...zipNameRepairs].map(([n, r]) => [r.name.toLowerCase(), n]));
  const find = (p) => (has(p) ? p : lower.get(p.toLowerCase()) ?? repaired.get(p.toLowerCase()) ?? null);

  function filesOf(appId, known = null) {
    const app = apps.get(appId);
    if (!app) return null;
    const m = app.manufacturer;
    const files = [];
    if (container.master) files.push(container.master);
    for (const f of [`${m}/Baggages.xml`, `${m}/Catalog.xml`, `${m}/Hardware.xml`]) if (has(f)) files.push(f);
    files.push(app.file);
    const paths = baggagePaths.get(m) ?? new Map();
    const refs = new Set(known ?? []);
    if (!known) collectBaggageRefs(container.text(app.file), refs);
    const idx = baggageRefIndexes.get(m) ?? new Map();
    const bags = [...refs].map((r) => paths.get(resolveBaggageRef(r, app.id, (id) => paths.has(id), idx))).filter(Boolean).map(find).filter(Boolean);
    files.push(...[...new Set(bags)].sort());
    return files;
  }
  function build(appId) {
    const files = filesOf(appId);
    return files && { buffer: writeZip(files.map((name) => ({ name: zipNameRepairs.get(name)?.name ?? name, raw: container.raw(name) }))), files };
  }

  const deviceApp = (D, built) => deviceAppOf({ products, h2p, names }, D, built, busInterfacesOf);

  const busCache = new Map();
  function busInterfacesOf(appId) {
    if (busCache.has(appId)) return busCache.get(appId);
    const app = apps.get(appId);
    const text = app ? container.text(app.file) : '';
    const block = /<BusInterfaces>([\s\S]*?)<\/BusInterfaces>/.exec(text)?.[1] ?? '';
    const count = slotCountOfText(text);
    const out = [];
    for (const m of block.matchAll(/<BusInterface\s[^>]*>/g)) {
      const at = (n) => new RegExp(`\\s${n}="([^"]*)"`).exec(m[0])?.[1];
      const id = at('Id');
      const addressIndex = /^\d+$/.test(at('AddressIndex') ?? '') ? Number(at('AddressIndex')) : null;
      if (id && addressIndex !== null) out.push({ id, addressIndex, accessType: at('AccessType') ?? '' });
    }
    const flat = { list: JSON.parse(JSON.stringify(out)), count };
    busCache.set(appId, flat);
    return flat;
  }

  const detach = () => ({ deviceApp: leanDeviceApp({ products, h2p, names }, new Map(busCache)) });

  const appEntry = (appId) => apps.get(appId) ?? null;

  return { appEntry, apps, h2p, products, manufacturerName: (id) => names.get(id) ?? id, build, filesOf, deviceApp, detach, zipNameRepairs };
}

export function baggagePathsOf(manufacturerId, text) {
  const paths = new Map();
  for (const b of kids(child(manufacturerOf(parseXml(text)), 'Baggages'), 'Baggage')) {
    const dir = (b.attrs.TargetPath || '').replace(/\\/g, '/');
    paths.set(b.attrs.Id, `${manufacturerId}/Baggages/${dir ? dir + '/' : ''}${b.attrs.Name}`);
  }
  return paths;
}

export function baggageRefIndexOf(text) {
  return refIndexOf(kids(child(manufacturerOf(parseXml(text)), 'Baggages'), 'Baggage').map((b) => ({ id: b.attrs.Id, targetPath: b.attrs.TargetPath, name: b.attrs.Name })));
}

export function forApps(fields) {
  const ids = new Set((fields.apps ?? []).map((a) => a.id));
  const items = (fields.items ?? []).filter((it) => ids.has(it.appId));
  const keep = new Set(items.map((it) => it.id));
  const i18n = fields.i18n
    ? { ...fields.i18n, items: Object.fromEntries(Object.entries(fields.i18n.items ?? {}).filter(([id]) => keep.has(id))) }
    : fields.i18n;
  return { ...fields, items, i18n };
}

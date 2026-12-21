
import { parseXml, child, kids, decode } from './xml.js';
import { reconstructModeOf } from './reconstruct-mode.js';
import { schemaOf } from './knxproj-master.js';
import { etsClassOf, productSchemaAllowed, ETS6_SCHEMA } from './schema-caps.js';
import { entryPath } from './zip-path.js';
import { isTrue } from './xsd-boolean.js';
import { busCurrentOf } from './bus-current.js';
import { instantiate } from './instances.js';
import { pickText, appName } from './app-name.js';

const busCurrentField = (raw) => { const n = busCurrentOf(raw); return n == null ? {} : { busCurrent: n }; };

const META_VERSION = 8;
const dict = () => Object.create(null);
const MEDIUM = { 'MT-0': 'TP', 'MT-1': 'PL110', 'MT-2': 'RF', 'MT-5': 'IP' };

function readTranslations(languages, out) {
  for (const lang of kids(languages, 'Language')) {
    const id = lang.attrs.Identifier;
    if (!id) continue;
    for (const unit of kids(lang, 'TranslationUnit')) {
      for (const te of kids(unit, 'TranslationElement')) {
        for (const t of kids(te, 'Translation')) {
          if (!t.attrs.Text) continue;
          ((out[te.attrs.RefId] ??= dict())[t.attrs.AttributeName] ??= dict())[id] = t.attrs.Text;
        }
      }
    }
  }
  return out;
}

const textI18n = (lang, tr) => ({ ...(lang && { lang }), ...(tr && Object.keys(tr).length && { tr }) });

function hardwareOf(zip) {
  const out = [];
  for (const e of zip.getEntries()) {
    if (!/(^|\/)Hardware\.xml$/i.test(entryPath(e))) continue;
    const text = zip.readAsText(e);
    out.push({ schema: schemaOf(text), manu: child(child(child(parseXml(text, { detach: true }), 'KNX'), 'ManufacturerData'), 'Manufacturer') });
  }
  return out;
}

function readMeta(zip, hwFiles = hardwareOf(zip), { hardwareItems = false } = {}) {
  const products = dict();
  const h2p = dict();
  const productsOf = dict();
  const items = [];
  const i18n = { sections: dict(), items: dict() };
  const hwTr = dict();
  const productLang = dict();
  const peiSeen = new Map();
  let manufacturerId = null;
  let schema = null;
  for (const { schema: hwSchema, manu } of hwFiles) {
    schema = Math.max(schema ?? 0, hwSchema ?? 0) || null;
    manufacturerId ??= manu?.attrs.RefId;
    readTranslations(child(manu, 'Languages'), hwTr);
    for (const hw of kids(child(manu, 'Hardware'), 'Hardware')) {
      const a = hw.attrs;
      for (const p of kids(child(hw, 'Products'), 'Product')) {
        products[p.attrs.Id] = {
          text: p.attrs.Text, orderNumber: p.attrs.OrderNumber, railMounted: isTrue(p.attrs.IsRailMounted),
          widthMm: p.attrs.WidthInMillimeter, hardware: a.Name, serial: a.SerialNumber, hwVersion: a.VersionNumber,
          ...busCurrentField(a.BusCurrent), coupler: isTrue(a.IsCoupler), powerSupply: isTrue(a.IsPowerSupply),
          ipEnabled: isTrue(a.IsIPEnabled),
          ...hardwareFlagFields(a),
        };
        productLang[p.attrs.Id] = p.attrs.DefaultLanguage;
      }
      for (const hp of kids(child(hw, 'Hardware2Programs'), 'Hardware2Program')) {
        productsOf[hp.attrs.Id] = kids(child(hw, 'Products'), 'Product').map((p) => p.attrs.Id);
        h2p[hp.attrs.Id] = {
          medium: (hp.attrs.MediumTypes || '').split(/\s+/).filter(Boolean).map((m) => MEDIUM[m] ?? m),
          appIds: kids(hp, 'ApplicationProgramRef').map((r) => r.attrs.RefId),
          hasAp2: isTrue(a.HasApplicationProgram2),
          registration: child(hp, 'RegistrationInfo')?.attrs.RegistrationNumber,
          segmentCoupler: /(^|\s)SegmentCoupler(\s|$)/.test(hp.attrs.CouplerCapabilities ?? ''),
          ...(/(^|\s)SecurityProxy(\s|$)/.test(hp.attrs.CouplerCapabilities ?? '') ? { securityProxy: true } : {}),
          rf: rfOf(hp.attrs, isTrue(a.IsRFRetransmitter), isTrue(a.IsCoupler), isTrue(a.RuntimeUnidirectional)),
        };
      }
    }
  }
  const appOf = (hp) => (hp.hasAp2 ? primaryAppId(hp.appIds, (id) => peiInZip(zip, id, peiSeen)) : hp.appIds[0] ?? null);
  const programFields = (hp) => ({
    medium: hp.medium ?? [], registration: hp.registration,
    segmentCoupler: !!hp.segmentCoupler,
    ...(hp.securityProxy ? { securityProxy: true } : {}),
    ...(hp.rf && (hp.medium ?? []).includes('RF') ? { rf: hp.rf } : {}),
  });
  for (const e of zip.getEntries()) {
    if (!/(^|\/)Catalog\.xml$/i.test(entryPath(e))) continue;
    const text = zip.readAsText(e);
    schema = Math.max(schema ?? 0, schemaOf(text) ?? 0) || null;
    const manu = child(child(child(parseXml(text, { detach: true }), 'KNX'), 'ManufacturerData'), 'Manufacturer');
    const catTr = readTranslations(child(manu, 'Languages'), dict());
    (function walk(sec, trail, ids) {
      for (const s of kids(sec, 'CatalogSection')) {
        const id = s.attrs.Id ?? `${ids.join('/')}/${s.attrs.Name}`;
        i18n.sections[id] ??= { name: s.attrs.Name, ...textI18n(s.attrs.DefaultLanguage, catTr[s.attrs.Id]?.Name) };
        walk(s, [...trail, s.attrs.Name], [...ids, id]);
      }
      for (const ci of kids(sec, 'CatalogItem')) {
        const known = h2p[ci.attrs.Hardware2ProgramRefId];
        const hp = known ?? {};
        const appId = known ? appOf(known) : appIdOfHardware2Program(ci.attrs.Hardware2ProgramRefId);
        const product = products[ci.attrs.ProductRefId];
        items.push({
          id: ci.attrs.Id, name: ci.attrs.Name, section: trail.join(' / '), sectionPath: trail,
          product: product ?? {}, appId, ...programFields(hp),
        });
        const pr = product && textI18n(productLang[ci.attrs.ProductRefId], hwTr[ci.attrs.ProductRefId]?.Text);
        i18n.items[ci.attrs.Id] = {
          sections: ids, ...textI18n(ci.attrs.DefaultLanguage, catTr[ci.attrs.Id]?.Name), ...(pr && Object.keys(pr).length && { product: pr }),
        };
      }
    })(child(manu, 'Catalog'), [], []);
  }
  const bare = [];
  if (hardwareItems) {
    const listed = new Set(items.map((i) => i.appId));
    for (const [id, hp] of Object.entries(h2p)) {
      const appId = appOf(hp);
      if (!appId || listed.has(appId)) continue;
      for (const p of productsOf[id]) {
        if (bare.some((x) => x.appId === appId && x.productRefId === p)) continue;
        const product = products[p];
        const i18nText = textI18n(productLang[p], hwTr[p]?.Text);
        bare.push({ productRefId: p, hardware2ProgramRefId: id, name: product.text, product, appId, ...programFields(hp), ...(Object.keys(i18nText).length && { i18n: i18nText }) });
      }
    }
  }
  let manufacturer = manufacturerId;
  const master = zip.getEntries().find((e) => /knx_master\.xml$/i.test(entryPath(e)));
  if (master && manufacturerId) {
    const m = new RegExp(`<Manufacturer Id="${manufacturerId.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}"[^>]*Name="([^"]*)"`).exec(zip.readAsText(master));
    if (m) manufacturer = decode(m[1]);
  }
  return { manufacturerId, manufacturer, items, i18n, ...(hardwareItems && { hardwareItems: bare }), ...(schema && { schema }), noPluginApps: [...hardwareNoPluginAppIds(null, hwFiles)], ap2Apps: Object.values(h2p).filter((h) => h.hasAp2).flatMap((h) => h.appIds) };
}

function rfOf(attrs, retransmitter, isCoupler, runtimeUnidirectional = false) {
  const list = (v) => String(v ?? '').split(/\s+/).filter(Boolean);
  const rx = list(attrs.RFRxCapabilities);
  const tx = list(attrs.RFTxCapabilities);
  const caps = list(attrs.CouplerCapabilities);
  const coupler = { ready: caps.includes('RfReady'), multiFast: caps.includes('RfMultiFast'), multiSlow: caps.includes('RfMultiSlow') };
  return {
    rx, tx,
    multi: [...rx, ...tx].some((c) => c !== 'Ready') || (isCoupler && (coupler.multiFast || coupler.multiSlow)),
    semi: (tx.length > 0 && rx.length === 0) || runtimeUnidirectional,
    retransmitter,
    ...(isCoupler ? { coupler } : {}),
  };
}

function appIdOfHardware2Program(id) {
  const m = /^(M-[0-9A-F]+)_H-.*?_HP-(.+)$/i.exec(id ?? '');
  return m ? `${m[1]}_A-${m[2]}` : null;
}

function isPeiProgramXml(text) {
  const tag = /<ApplicationProgram\s[^>]*>/.exec(String(text ?? ''))?.[0] ?? '';
  return /\sProgramType\s*=\s*(["'])PeiProgram\1/.test(tag);
}
function primaryAppId(appIds, isPei) {
  const list = (appIds ?? []).filter(Boolean);
  if (list.length < 2 || isPei(list[0]) !== true) return list[0] ?? null;
  return list.find((id) => isPei(id) === false) ?? list[0];
}
function peiInZip(zip, appId, seen = new Map()) {
  if (seen.has(appId)) return seen.get(appId);
  const name = `${String(appId).toLowerCase()}.xml`;
  const e = zip.getEntries().find((x) => entryPath(x).split('/').pop().toLowerCase() === name);
  const pei = e ? isPeiProgramXml(zip.readAsText(e)) : null;
  seen.set(appId, pei);
  return pei;
}

const ENTITY_RE = /&(#x[0-9a-fA-F]+|#\d+|lt|gt|amp|quot|apos);/;
const manufacturerName = (name) => (typeof name === 'string' && ENTITY_RE.test(name) ? decode(name) : name);

const MAKER_KNX_ID = 'M-00FA';
const OPENKNX_FROM = 0xA000, OPENKNX_TO = 0xAEFF, PRIVATE_FROM = 0xAF00, PRIVATE_TO = 0xAFFF;
const MAKER_OPENKNX = 'OpenKNX', MAKER_PRIVATE = 'Private';

function openKnxMaker(manufacturerId, appNumber) {
  if (String(manufacturerId ?? '').toUpperCase() !== MAKER_KNX_ID) return null;
  const n = typeof appNumber === 'number' ? appNumber : /^\d+$/.test(String(appNumber ?? '').trim()) ? Number(appNumber) : NaN;
  if (!Number.isInteger(n)) return null;
  if (n >= OPENKNX_FROM && n <= OPENKNX_TO) return MAKER_OPENKNX;
  return n >= PRIVATE_FROM && n <= PRIVATE_TO ? MAKER_PRIVATE : null;
}

const displayManufacturer = (manufacturerId, manufacturer, appNumber) =>
  openKnxMaker(manufacturerId, appNumber) ?? manufacturerName(manufacturer) ?? manufacturerId;

const displayManufacturerOf = (entry, app) =>
  displayManufacturer(entry?.manufacturerId, entry?.manufacturer, (app ?? entry?.apps?.[0])?.number);

const makerRank = (name) => (name === MAKER_OPENKNX ? 0 : name === MAKER_PRIVATE ? 1 : 2);
const compareMakers = (a, b) => makerRank(a) - makerRank(b) || String(a).localeCompare(String(b), 'de');

const makerSymbol = (name) => (name === MAKER_OPENKNX ? { image: 'openknx' } : name === MAKER_PRIVATE ? { icon: 'flask-outline' } : null);

const makerIconId = (manufacturerId) => {
  const m = /^M-([0-9A-F]{4})$/i.exec(String(manufacturerId ?? '').trim());
  return m ? m[1].toUpperCase() : null;
};

function catalogItemRefs(zip, itemId) {
  if (!itemId) return null;
  for (const e of zip.getEntries()) {
    if (!/(^|\/)Catalog\.xml$/i.test(entryPath(e))) continue;
    const text = zip.readAsText(e);
    if (!text.includes(itemId.replace(/&/g, '&amp;'))) continue;
    const hit = (function walk(sec) {
      for (const ci of kids(sec, 'CatalogItem')) if (ci.attrs.Id === itemId) return ci;
      for (const s of kids(sec, 'CatalogSection')) { const x = walk(s); if (x) return x; }
      return null;
    })(child(child(child(child(parseXml(text, { detach: true }), 'KNX'), 'ManufacturerData'), 'Manufacturer'), 'Catalog'));
    if (hit) return { productRefId: hit.attrs.ProductRefId ?? '', hardware2ProgramRefId: hit.attrs.Hardware2ProgramRefId ?? '' };
  }
  return null;
}

function hardwareProducts(zip, appId, hw = hardwareOf(zip)) {
  const out = [];
  for (const { manu } of hw) {
    for (const hw of kids(child(manu, 'Hardware'), 'Hardware')) {
      const products = kids(child(hw, 'Products'), 'Product');
      for (const hp of kids(child(hw, 'Hardware2Programs'), 'Hardware2Program')) {
        if (!kids(hp, 'ApplicationProgramRef').some((r) => r.attrs.RefId === appId)) continue;
        for (const p of products) {
          if (out.some((x) => x.productRefId === p.attrs.Id && x.hardware2ProgramRefId === hp.attrs.Id)) continue;
          out.push({ productRefId: p.attrs.Id, hardware2ProgramRefId: hp.attrs.Id, orderNumber: p.attrs.OrderNumber ?? '', text: p.attrs.Text ?? '', hardware: hw.attrs.Name ?? '', ...(/^(1|true)$/i.test(hw.attrs.IsCoupler ?? '') && { coupler: true }) });
        }
      }
    }
  }
  return out;
}

function hardwareHasAp2(zip, appId, hw = hardwareOf(zip)) {
  let found = false;
  for (const { manu } of hw) {
    for (const hw of kids(child(manu, 'Hardware'), 'Hardware')) {
      for (const hp of kids(child(hw, 'Hardware2Programs'), 'Hardware2Program')) {
        if (!kids(hp, 'ApplicationProgramRef').some((r) => r.attrs.RefId === appId)) continue;
        found = true;
        if (/^(1|true)$/i.test(hw.attrs.HasApplicationProgram2 ?? '')) return true;
      }
    }
  }
  return found ? false : null;
}

function hardware2Programs(zip, hw = hardwareOf(zip)) {
  const out = [];
  for (const { manu } of hw) {
    for (const h of kids(child(manu, 'Hardware'), 'Hardware')) {
      for (const hp of kids(child(h, 'Hardware2Programs'), 'Hardware2Program')) {
        out.push({ id: hp.attrs.Id ?? '', appIds: kids(hp, 'ApplicationProgramRef').map((r) => r.attrs.RefId).filter(Boolean), hasAp2: isTrue(h.attrs.HasApplicationProgram2) });
      }
    }
  }
  return out;
}
function pickHardware2Program(list, { h2pId = null, appId = null } = {}) {
  const fits = (x) => !appId || x.appIds.includes(appId);
  return (h2pId ? list.find((x) => x.id === h2pId && fits(x)) : null) ?? (appId ? list.find((x) => x.appIds.includes(appId)) : null) ?? null;
}
const hardware2ProgramOf = (zip, opts = {}, hw = hardwareOf(zip)) => pickHardware2Program(hardware2Programs(zip, hw), opts);

function hardwareNoPluginAppIds(zip, hw = hardwareOf(zip)) {
  const out = new Set();
  for (const { manu } of hw) {
    for (const h of kids(child(manu, 'Hardware'), 'Hardware')) {
      if (!/^(1|true)$/i.test(h.attrs.NoDownloadWithoutPlugin ?? '')) continue;
      for (const hp of kids(child(h, 'Hardware2Programs'), 'Hardware2Program')) for (const r of kids(hp, 'ApplicationProgramRef')) out.add(r.attrs.RefId);
    }
  }
  return out;
}
const hardwareNoDownloadWithoutPlugin = (zip, appId, hw = hardwareOf(zip)) => hardwareNoPluginAppIds(zip, hw).has(appId);

const flagOf = (v) => !/^(0|false)$/i.test(String(v ?? '').trim());
function hardwareFlagsOfProduct(zip, productRefId, hw = hardwareOf(zip)) {
  if (!productRefId) return null;
  for (const { manu } of hw) {
    for (const h of kids(child(manu, 'Hardware'), 'Hardware')) {
      if (!kids(child(h, 'Products'), 'Product').some((x) => x.attrs.Id === productRefId)) continue;
      const a = h.attrs;
      return {
        hasIndividualAddress: flagOf(a.HasIndividualAddress), downloadIndividualAddress: flagOf(a.DownloadIndividualAddress),
        hasApplicationProgram: flagOf(a.HasApplicationProgram), downloadApplicationProgram: flagOf(a.DownloadApplicationProgram), downloadApplicationProgram2: flagOf(a.DownloadApplicationProgram2),
        isCoupler: /^(1|true)$/i.test(a.IsCoupler ?? ''),
        ipEnabled: /^(1|true)$/i.test(a.IsIPEnabled ?? ''),
      };
    }
  }
  return null;
}

function hardware2ProgramMedia(zip, h2pId, hw = hardwareOf(zip)) {
  if (!h2pId) return null;
  for (const { manu } of hw) {
    for (const h of kids(child(manu, 'Hardware'), 'Hardware')) {
      for (const hp of kids(child(h, 'Hardware2Programs'), 'Hardware2Program')) {
        if (hp.attrs.Id === h2pId) return (hp.attrs.MediumTypes || '').split(/\s+/).filter(Boolean).map((m) => MEDIUM[m] ?? m);
      }
    }
  }
  return null;
}
const hardwareFlagFields = (a) => ({
  ...(!flagOf(a.HasIndividualAddress) && { hasIndividualAddress: false }), ...(!flagOf(a.DownloadIndividualAddress) && { downloadIndividualAddress: false }),
  ...(!flagOf(a.HasApplicationProgram) && { hasApplicationProgram: false }), ...(!flagOf(a.DownloadApplicationProgram) && { downloadApplicationProgram: false }),
  ...(isTrue(a.IsChoke) && { choke: true }), ...(isTrue(a.IsPowerLineSignalFilter) && { powerLineFilter: true }), ...(isTrue(a.IsCable) && { cable: true }), ...(isTrue(a.IsAccessory) && { accessory: true }),
});
function hardwareCouplerCapabilities(zip, appId, hw = hardwareOf(zip)) {
  let found = false;
  const out = new Set();
  for (const { manu } of hw) {
    for (const hw of kids(child(manu, 'Hardware'), 'Hardware')) {
      for (const hp of kids(child(hw, 'Hardware2Programs'), 'Hardware2Program')) {
        if (appId != null && !kids(hp, 'ApplicationProgramRef').some((r) => r.attrs.RefId === appId)) continue;
        found = true;
        for (const c of String(hp.attrs.CouplerCapabilities ?? '').split(/\s+/).filter(Boolean)) out.add(c);
      }
    }
  }
  return found ? [...out] : null;
}

function metaFields(meta, apps) {
  return {
    metaVersion: META_VERSION,
    manufacturer: meta.manufacturer,
    manufacturerId: meta.manufacturerId,
    ...(meta.schema && { schema: meta.schema }),
    items: meta.items,
    i18n: meta.i18n,
    apps: apps.map((a) => ({
      id: a.id, name: a.name, number: a.number, version: a.version, mask: a.mask, secure: !!a.secure,
      ...(a.secure && (a.cloudConnect || !(meta.schema < ETS6_SCHEMA)) && { cloudConnect: a.cloudConnect ?? null }),
      ipConfig: a.ipConfig === 'Custom' ? 'Custom' : 'Tool',
      downloadPlugin: a.downloadPlugin === true || (meta.noPluginApps ?? []).includes(a.id),
      hasAp2: (meta.ap2Apps ?? []).includes(a.id),
      languages: a.languages, defaultLanguage: a.defaultLanguage,
      tr: appNameTr(a),
      reconstructable: reconstructModeOf(a.options?.Reconstructable),
      ...(a.replaces?.length && { replaces: [...a.replaces] }),
      ...realCounts(a),
    })),
  };
}

function appNameTr(a) {
  const out = dict();
  for (const [lang, map] of Object.entries(a.tr ?? {})) {
    const text = map?.[a.id]?.Name;
    if (lang && text) out[lang] = text;
  }
  return out;
}

function realCounts(a) {
  let m = a;
  if (a.template) {
    try { m = instantiate(a, {}); } catch { m = a; }
  }
  return {
    params: new Set(Object.values(m.params).map((p) => p.pid)).size,
    coms: new Set(Object.values(m.coms).map((c) => c.oid)).size,
  };
}

const appKey = (manufacturerId, a) => `${manufacturerId}|${a.number}|${a.version}`;

function productKeys(manufacturerId, items, apps) {
  const byId = new Map((apps ?? []).map((a) => [a.id, a]));
  const keys = new Map();
  for (const it of items ?? []) {
    const a = byId.get(it.appId);
    if (a) keys.set(`${appKey(manufacturerId, a)}|${it.product?.orderNumber || it.name || it.id}`, it);
  }
  return keys;
}

function findSameVersion(index, fields, excludeId) {
  const mine = new Map((fields.apps ?? []).map((a) => [appKey(fields.manufacturerId, a), a.id]));
  const myProducts = productKeys(fields.manufacturerId, fields.items, fields.apps);
  const out = [];
  for (const entry of index) {
    if (entry.id === excludeId) continue;
    const shared = (entry.apps ?? []).filter((a) => mine.has(appKey(entry.manufacturerId, a)));
    if (!shared.length) continue;
    const pairs = shared.map((a) => [a.id, mine.get(appKey(entry.manufacturerId, a))]);
    const theirs = productKeys(entry.manufacturerId, entry.items, entry.apps);
    if (!theirs.size || !myProducts.size) {
      out.push({ entry, pairs, covered: shared.length === entry.apps.length, products: [] });
      continue;
    }
    const same = [...theirs].filter(([k]) => myProducts.has(k)).map(([, it]) => ({ id: it.id, name: it.name }));
    if (same.length) out.push({ entry, pairs, covered: same.length === theirs.size, products: same });
  }
  return out;
}

const withoutHash = (id) => String(id).replace(/_(?:A|HP)-[^_]*/g, (part) => part.replace(/(-[0-9A-F]{4}-[0-9A-F]{2})-[0-9A-F]{4}(?=-|$)/gi, '$1'));
const sameAppId = (a, b) => (a && b ? withoutHash(a) === withoutHash(b) : !a && !b);

const sameMaker = (a, b) => { const [x, y] = [a, b].map((id) => /^M-[0-9A-F]{4}_/i.exec(id)?.[0]); return !x || !y || x === y; };

function chosenProduct(e, { appId, item, order }) {
  const items = (e.items ?? []).filter((x) => sameAppId(x.appId, appId));
  if (item && e.items?.length) {
    const hit = items.find((x) => x.id === item) ?? items.find((x) => withoutHash(x.id) === withoutHash(item))
      ?? items.find((x) => !!order && x.product?.orderNumber === order && sameMaker(x.id, item));
    return hit ? { appId: hit.appId ?? null, item: hit } : null;
  }
  const app = appId && ((e.apps ?? []).find((a) => a.id === appId) ?? (e.apps ?? []).find((a) => sameAppId(a.id, appId)));
  return app ? { appId: app.id, item: items.find((x) => x.appId === app.id) ?? null } : null;
}

const holdsProduct = (e, row) => e.id === row.pid || (!(row.item && !e.items?.length) && !!chosenProduct(e, row));

function hardwareItemsOf(entry, appId, devices) {
  const all = (entry?.hardwareItems ?? []).filter((x) => x.appId === appId);
  const refs = new Set((devices ?? []).filter((d) => d.appId === appId).map((d) => d.product?.productRefId).filter(Boolean));
  return { all, used: all.filter((x) => refs.has(x.productRefId)) };
}
function hardwareItemFor(entry, appId, devices) {
  const { all, used } = hardwareItemsOf(entry, appId, devices);
  return all.length === 1 ? all[0] : used.length === 1 ? used[0] : null;
}
function shownItem(entry, devices) {
  if (entry?.items?.length) return entry.items[0];
  const { all, used } = hardwareItemsOf(entry, entry?.apps?.[0]?.id, devices);
  return used[0] ?? all[0] ?? null;
}

function globalEntryOf(index, e) {
  const same = index.find((x) => x.id === e.id) ?? findSameVersion(index, e, e.id)[0]?.entry;
  if (same || e.apps?.length || !e.items?.length) return same ?? null;
  return index.find((x) => e.items.every((it) => (x.items ?? []).some((y) => y.id === it.id))) ?? null;
}

function fassungenOf(index, entry) {
  const out = [entry];
  if (!entry?.manufacturerId) return out;
  for (const other of index ?? []) {
    if (other.id === entry.id || other.manufacturerId !== entry.manufacturerId) continue;
    if (findSameVersion([entry], other, other.id)[0]?.covered) out.push(other);
  }
  return out;
}

function pickFassung(list, projectSchema) {
  const self = list[0];
  if (!self || etsClassOf(projectSchema) === null) return self ?? null;
  const rank = (f) => {
    const allowed = fassungAllowed(projectSchema, f);
    const n = Number(f.schema);
    const known = etsClassOf(f.schema) !== null;
    return [allowed ? 1 : 0, allowed && known && n === Number(projectSchema) ? 1 : 0, known ? n : -1, f.derivedFrom ? 0 : 1, f === self ? 1 : 0];
  };
  const better = (f, g) => {
    const x = rank(f);
    const y = rank(g);
    for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return x[i] > y[i];
    return String(f.added ?? '') > String(g.added ?? '');
  };
  let best = self;
  for (const f of list.slice(1)) if (better(f, best)) best = f;
  if (!fassungAllowed(projectSchema, best)) return self;
  return best;
}

const fassungAllowed = (projectSchema, entry) => productSchemaAllowed(projectSchema, entry?.schema);

function planVersionCleanup(index) {
  const list = index ?? [];
  const known = (e) => etsClassOf(e.schema) !== null;
  const rankOf = (e) => [e.derivedFrom ? 0 : 1, known(e) ? 1 : 0, known(e) ? -Number(e.schema) : 0];
  const better = (a, b) => {
    const x = rankOf(a);
    const y = rankOf(b);
    for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return x[i] > y[i];
    const da = String(a.added ?? '');
    const db = String(b.added ?? '');
    if (da !== db) return da > db;
    return String(a.id) > String(b.id);
  };
  const byApp = new Map();
  for (const e of list) {
    for (const a of e.apps ?? []) {
      const k = appKey(e.manufacturerId, a);
      if (!byApp.has(k)) byApp.set(k, []);
      byApp.get(k).push(e);
    }
  }
  const peersOf = (e) => {
    const out = new Set();
    for (const a of e.apps ?? []) for (const p of byApp.get(appKey(e.manufacturerId, a)) ?? []) if (p !== e) out.add(p);
    return out;
  };
  const memo = new Map();
  const covers = (p, e) => {
    const key = `${p.id}>${e.id}`;
    if (!memo.has(key)) memo.set(key, !!e.manufacturerId && e.manufacturerId === p.manufacturerId && !!findSameVersion([e], p, p.id)[0]?.covered);
    return memo.get(key);
  };
  const eligible = (p, e) => (e.derivedFrom ? true : !p.derivedFrom && known(p) && known(e) && covers(e, p));
  const keeperOf = new Map();
  for (const e of list) {
    let best = null;
    for (const p of peersOf(e)) if (better(p, e) && covers(p, e) && eligible(p, e) && (!best || better(p, best))) best = p;
    if (best) keeperOf.set(e, best);
  }
  const out = [];
  for (const [old, first] of keeperOf) {
    let keeper = first;
    while (keeperOf.has(keeper)) keeper = keeperOf.get(keeper);
    if (!covers(keeper, old) || !eligible(keeper, old)) continue;
    const pairs = findSameVersion([old], keeper, keeper.id)[0]?.pairs;
    if (pairs?.length) out.push({ old, keeper, pairs });
  }
  return out;
}

function applyVersionCleanup(index, plan) {
  const gone = new Set(plan.map((x) => x.old.id));
  const extra = new Map();
  for (const { old, keeper } of plan) if (!old.derivedFrom) extra.set(keeper, [...(extra.get(keeper) ?? []), old]);
  const next = index.filter((e) => !gone.has(e.id)).map((e) => {
    const reals = extra.get(e);
    if (!reals) return e;
    const merged = [...new Set([...(e.supersedes ?? []), ...(supersedesFor(reals, e.id) ?? [])])];
    return merged.length ? { ...e, supersedes: merged } : e;
  });
  return { index: next, gone, derived: plan.filter((x) => x.old.derivedFrom).map((x) => x.old) };
}

function stateMs(st) {
  const at = Date.parse(st?.changedAt ?? st?.savedAt ?? '');
  return Number.isFinite(at) ? at : -Infinity;
}

function latestStateIndex(states) {
  let best = -1;
  let bestAt = -Infinity;
  states.forEach((st, i) => {
    if (!st) return;
    const v = stateMs(st);
    if (best < 0 || v > bestAt) { best = i; bestAt = v; }
  });
  return best;
}

function movedAt(states, now = Date.now()) {
  const all = states.flatMap((st) => (st ? [Date.parse(st.changedAt ?? ''), Date.parse(st.savedAt ?? '')] : [])).filter(Number.isFinite);
  return new Date(Math.max(now, ...all.map((x) => x + 1))).toISOString();
}

function stateAt(st) {
  const ms = stateMs(st);
  return new Date(Number.isFinite(ms) ? ms : 0).toISOString();
}

function mapAppId(fromEntry, appId, toEntry) {
  if (!toEntry) return null;
  if ((toEntry.apps ?? []).some((a) => a.id === appId)) return appId;
  const from = (fromEntry?.apps ?? []).find((a) => a.id === appId);
  if (!from) return null;
  return (toEntry.apps ?? []).find((a) => String(a.number) === String(from.number) && String(a.version) === String(from.version))?.id ?? null;
}

function fassungSummary(list) {
  const known = list.filter((f) => etsClassOf(f.schema) !== null);
  const schemas = [...new Set(known.map((f) => Number(f.schema)))].sort((a, b) => a - b);
  const derived = {};
  for (const s of schemas) {
    const same = known.filter((f) => Number(f.schema) === s);
    if (same.every((f) => f.derivedFrom)) derived[s] = Number(same[0].derivedFrom.schema);
  }
  return { text: schemas.length ? schemas.join(' · ') : '?', schemas, derived };
}

function deviceProduct(entry, device, { exact = false } = {}) {
  const p = device?.product;
  const byOrder = (list) => (p?.orderNumber && list.find((i) => i?.appId === device.appId && i.product?.orderNumber === p.orderNumber)) || null;
  const items = entry?.items ?? [];
  if (items.length) {
    const own = p?.itemId ? items.find((i) => i?.id === p.itemId) ?? null : null;
    if (exact) return p?.itemId ? own : byOrder(items);
    return own ?? byOrder(items) ?? items.find((i) => i.appId === device?.appId) ?? items[0];
  }
  const { all } = hardwareItemsOf(entry, device?.appId);
  return (p?.productRefId && all.find((i) => i.productRefId === p.productRefId)) || byOrder(all) || (!exact && all.length === 1 ? all[0] : null);
}
const entryName = (e, devices) => shownItem(e, devices)?.name || e?.apps?.[0]?.name || e?.id || '';
const entrySummary = (entry) => ({
  id: entry.id, file: entry.file, added: entry.added,
  apps: (entry.apps ?? []).map((a) => ({ id: a.id, name: a.name, version: a.version })),
});

const conflictSummary = (hit) => ({ ...entrySummary(hit.entry), products: hit.products ?? [] });

const supersededBy = (index, id) => index.find((e) => Array.isArray(e.supersedes) && e.supersedes.includes(id)) ?? null;

function supersedesFor(dropped, newId) {
  const ids = [...new Set(dropped.flatMap((e) => [e.id, ...(Array.isArray(e.supersedes) ? e.supersedes : [])]))].filter((x) => x !== newId);
  return ids.length ? ids : undefined;
}

function remapState(state, fromAppId, toAppId) {
  if (!state || fromAppId === toAppId) return state;
  return JSON.parse(JSON.stringify(state).split(fromAppId + '_').join(toAppId + '_'));
}

function replacesInZip(zip) {
  const out = dict();
  for (const e of zip.getEntries()) {
    if (!/(^|\/)M-[0-9A-F]{4}_A-[^/]*\.xml$/i.test(entryPath(e))) continue;
    const tag = /<ApplicationProgram\s[^>]*>/.exec(zip.readAsText(e))?.[0] ?? '';
    const id = /\sId="([^"]+)"/.exec(tag)?.[1];
    if (!id) continue;
    const rv = /\sReplacesVersions="([^"]*)"/.exec(tag)?.[1] ?? '';
    out[id] = rv.trim().split(/\s+/).filter(Boolean).map(Number).filter((n) => Number.isInteger(n) && n >= 0);
  }
  return out;
}

function schemaInZip(zip, hw = null) {
  let schema = null;
  for (const x of hw ?? []) schema = Math.max(schema ?? 0, x.schema ?? 0) || null;
  for (const e of zip.getEntries()) {
    if (!(hw ? /(^|\/)Catalog\.xml$/i : /(^|\/)(Catalog|Hardware)\.xml$/i).test(entryPath(e))) continue;
    schema = Math.max(schema ?? 0, schemaOf(zip.readAsText(e)) ?? 0) || null;
  }
  return schema;
}
const hasSchema = (entry) => typeof entry?.schema === 'number';

const DERIVED_FIELDS = new Set(['metaVersion', 'manufacturer', 'manufacturerId', 'schema', 'items', 'i18n', 'apps']);

const metaStale = (entry) => entry?.metaVersion !== META_VERSION;

function ownAppsOnly(entry) {
  const ids = new Set((entry?.apps ?? []).map((a) => a?.id));
  return (entry?.items ?? []).every((it) => ids.has(it?.appId));
}

function rebuiltEntry(entry, fields) {
  const out = {};
  for (const [k, v] of Object.entries(entry)) if (!DERIVED_FIELDS.has(k)) out[k] = v;
  return { ...out, ...fields };
}

function localizeCatalog(entries, want = 'de-DE') {
  if (!Array.isArray(entries)) return entries;
  const sections = new Map();
  const byAge = [...entries].sort((a, b) => String(a.added ?? '').localeCompare(String(b.added ?? '')));
  for (const e of byAge) {
    for (const [id, s] of Object.entries(e.i18n?.sections ?? {})) {
      const m = sections.get(id) ?? { tr: {} };
      const tr = { ...s.tr };
      if (s.name && s.lang && !tr[s.lang]) tr[s.lang] = s.name;
      sections.set(id, { name: s.name || m.name, lang: s.name ? s.lang : m.lang, tr: { ...m.tr, ...tr } });
    }
  }
  const title = (id) => { const s = sections.get(id); return pickText(s.name, s, want); };
  return entries.map((e) => {
    if (e.hardwareItems) e = { ...e, hardwareItems: e.hardwareItems.map((x) => localizeHardwareItem(x, want)) };
    const ii = e.i18n?.items;
    if (!ii || !Array.isArray(e.items)) return e;
    const raw = dict();
    const items = e.items.map((it) => {
      const t = ii[it.id];
      if (!t) return it;
      const name = t.name ?? it.name;
      const text = t.product?.text ?? it.product?.text;
      raw[it.id] = { ...t, ...(name !== undefined && { name }), ...(t.product && text !== undefined && { product: { ...t.product, text } }) };
      const sectionPath = Array.isArray(t.sections) && t.sections.every((id) => sections.has(id)) ? t.sections.map(title) : it.sectionPath;
      return {
        ...it, name: pickText(name, t, want), section: sectionPath?.join(' / ') ?? it.section, sectionPath,
        product: it.product && t.product ? { ...it.product, text: pickText(text, t.product, want) } : it.product,
      };
    });
    return { ...e, items, i18n: { ...e.i18n, items: { ...ii, ...raw } } };
  });
}

function localizeHardwareItem(x, want) {
  if (!x.i18n) return x;
  const text = x.i18n.text ?? x.product.text;
  const name = pickText(text, x.i18n, want);
  return { ...x, name, product: { ...x.product, text: name }, i18n: { ...x.i18n, text } };
}

function itemName(entry, item, want) {
  const t = entry?.i18n?.items?.[item?.id];
  return t ? pickText(t.name ?? item.name, t, want) : item?.name;
}

function localizeProjectDevices(project, entries, want = 'de-DE') {
  if (!Array.isArray(project?.devices) || !Array.isArray(entries)) return project;
  let changed = false;
  const devices = project.devices.map((dv) => {
    const raw = dv?.product?.text;
    if (dv?.name || !raw) return dv;
    const list = entries.filter((e) => e?.id === dv.pid);
    for (const e of list.length ? list : entries) {
      const tr = e?.i18n?.items;
      const rawOf = (it) => tr?.[it.id]?.product?.text ?? it.product?.text;
      const orderOk = (x) => !dv.product.orderNumber || !x.product?.orderNumber || x.product.orderNumber === dv.product.orderNumber;
      const items = e?.items ?? [];
      const own = e?.hardwareItems?.find((x) => x.i18n && x.productRefId === dv.product.productRefId);
      if (own) {
        const text = pickText(own.i18n.text ?? own.product.text, own.i18n, want);
        if (text && text !== raw) { changed = true; return { ...dv, product: { ...dv.product, text } }; }
        break;
      }
      const it = items.find((x) => (dv.product.itemId ? x.id === dv.product.itemId : x.appId === dv.appId && rawOf(x) === raw && orderOk(x)))
        ?? (dv.product.itemId || !dv.product.orderNumber ? undefined : items.find((x) => x.appId === dv.appId && x.product?.orderNumber === dv.product.orderNumber));
      const pt = it && tr?.[it.id]?.product;
      if (!pt) continue;
      const text = pickText(rawOf(it), pt, want);
      if (text && text !== raw) { changed = true; return { ...dv, product: { ...dv.product, text } }; }
      break;
    }
    return dv;
  });
  return changed ? { ...project, devices } : project;
}

export {
  META_VERSION, readMeta, metaFields, realCounts, findSameVersion, sameAppId, chosenProduct, holdsProduct, hardwareItemFor, shownItem, deviceProduct, globalEntryOf, planVersionCleanup, applyVersionCleanup, latestStateIndex, movedAt, stateAt, fassungenOf, pickFassung, fassungAllowed, mapAppId, fassungSummary, entryName, entrySummary, conflictSummary, supersededBy, supersedesFor, remapState,
  metaStale, ownAppsOnly, rebuiltEntry, pickText, localizeCatalog, localizeProjectDevices, itemName, replacesInZip, hardwareOf, appNameTr, appName, schemaInZip, hasSchema, manufacturerName, openKnxMaker, displayManufacturer, displayManufacturerOf, makerSymbol, makerIconId, compareMakers, MAKER_OPENKNX, MAKER_PRIVATE, catalogItemRefs, hardwareProducts, hardwareHasAp2, hardware2Programs, pickHardware2Program, hardware2ProgramOf, isPeiProgramXml, primaryAppId, peiInZip, hardwareCouplerCapabilities, hardwareNoDownloadWithoutPlugin, hardwareNoPluginAppIds, hardwareFlagsOfProduct, hardware2ProgramMedia,
};

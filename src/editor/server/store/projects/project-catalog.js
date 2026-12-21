
import crypto from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { mergeDpts, readDpts } from '../../../../shared/core/dpt.js';
import { format, N_ } from '../../../../shared/core/i18n.js';
import { appLang, assetRefs, checkProductFileName, importErrorMessage, localize, readKnxprod, withAssets, withoutAssets } from '../../../../shared/core/knxprod.js';
import { checkProductSchemaOld } from '../product-schema-old.js';
import { checkProductBlocked } from '../product-blocked.js';
import { liftFailureMessage, liftNoteWarnings, productRaisedWarning } from '../../../../shared/core/knxproj-products-lift.js';
import { ConvertError } from '../../../../shared/knx-convert/src/index.js';
import { META_VERSION, chosenProduct, hardware2Programs, pickHardware2Program, conflictSummary, entrySummary, fassungAllowed, fassungenOf, findSameVersion, globalEntryOf, hardwareCouplerCapabilities, hasSchema, hardwareOf, mapAppId, metaFields, pickFassung, readMeta, sameAppId, schemaInZip } from '../../../../shared/core/meta.js';
import { etsCaps, productSchemaBlock, SCHEMA_MIN_PRODUCT } from '../../../../shared/core/schema-caps.js';
import { featureMinSchema } from '../../../../shared/core/schema-need.js';
import { checkKnxprodFile, translateProductCheck } from '../../knxproj/check.js';
import { checkZipLimits } from '../../zip-limits.js';
import { convertKnxprodBuffer } from '../knxprod-schema.js';
import { checkMainThreadLift } from '../main-lift-guard.js';
import { PID_RE, productId, StoreError } from './base.js';
import { KEEP, validEtsSchema } from './checks.js';
import { late } from './ctx.js';
import { narrowKnxprod, partOf } from './product-narrow.js';
import { createStampMemo, zipView } from './product-store.js';
import { DeriveVerifyError, getDeriveMode, onCachesRenewed, onDropMemory, READER_VERSION, readDerivedFile, writeDerivedFile } from './derive.js';
import { productBytes, templateBytes } from './model-cache.js';
import { hardwareOfItem, productKey } from './product-index.js';

export function createProjectCatalog(ctx) {
  const { catalog, cache, couplerCaps, dptBits, dptCache, masterCache, schemaCache } = ctx;
  const { boxOf, bringsNothing, sameApps, checkPid, exists, lockedError, readProject, readProjectShared, saveProject, stageLines, stageProducts, appFiles, appFilesOf, appHash, appStamp, appZips, assetsOf, buildKnxprod, hasProduct, listStamp, masterStamp, productState, productView, xmlSizes, noteDerivedFrom, productList } = late(ctx, 'boxOf', 'bringsNothing', 'sameApps', 'checkPid', 'exists', 'lockedError', 'readProject', 'readProjectShared', 'saveProject', 'stageLines', 'stageProducts', 'appFiles', 'appFilesOf', 'appHash', 'appStamp', 'appZips', 'assetsOf', 'buildKnxprod', 'hasProduct', 'listStamp', 'masterStamp', 'productState', 'productView', 'xmlSizes', 'noteDerivedFrom', 'productList');

  function readIndexShared(prj) {
    boxOf(prj);
    return productList(prj) ?? [];
  }
  const readIndex = (prj) => structuredClone(readIndexShared(prj));
  function publicIndex(prj) {
    const list = productList(prj);
    if (!list) throw lockedError(prj);
    return list;
  }
  const usedBy = (p, e) => {
    const direct = p.devices.filter((d) => d.pid === e.id).map((d) => d.id);
    if (direct.length) return direct;
    const makers = new Set((e.apps ?? []).map((a) => /^M-[0-9A-F]{4}_/i.exec(a.id ?? '')?.[0]).filter(Boolean));
    return makers.size ? p.devices.filter((d) => makers.has(/^M-[0-9A-F]{4}_/i.exec(d.appId ?? '')?.[0]) && ap2Uses(p.id, d, e)).map((d) => d.id) : [];
  };
  const h2pMemo = new Map();
  onDropMemory((prj) => { for (const k of h2pMemo.keys()) if (k.startsWith(`${prj}/`)) h2pMemo.delete(k); });
  function hardware2ProgramsOf(prj, pid) {
    const stamp = listStamp(prj, pid);
    if (!stamp) return [];
    const key = `${prj}/${pid}`;
    const hit = h2pMemo.get(key);
    if (hit?.stamp === stamp) return hit.list;
    let list = [];
    try { list = hardware2Programs(productView(prj, pid)); } catch { list = []; }
    h2pMemo.set(key, { stamp, list });
    return list;
  }
  const CAPS_FILE = 'coupler-caps.json';
  const CAPS_KEY = { kind: 'coupler-caps', v: 1, reader: READER_VERSION, meta: META_VERSION };
  function capsStore(prj) {
    let s = couplerCaps.get(prj);
    if (!s) { s = readDerivedFile(boxOf(prj), CAPS_FILE, CAPS_KEY) ?? {}; couplerCaps.set(prj, s); }
    return s;
  }
  onCachesRenewed((prj) => { couplerCaps.delete(prj); dptBits.delete(prj); });
  onDropMemory((prj) => { couplerCaps.delete(prj); dptBits.delete(prj); });
  function couplerCapabilitiesOf(prj, pid, appId) {
    if (typeof pid !== 'string' || !PID_RE.test(pid) || !publicIndex(prj).some((e) => e.id === pid)) return null;
    const stamp = listStamp(prj, pid);
    if (!stamp) return null;
    const store = capsStore(prj);
    const hit = store[pid]?.stamp === stamp ? store[pid] : null;
    if (hit && Object.hasOwn(hit.apps, appId)) return hit.apps[appId];
    let caps;
    try { caps = hardwareCouplerCapabilities(productView(prj, pid), appId); } catch { return null; }
    store[pid] = { stamp, apps: { ...hit?.apps, [appId]: caps } };
    writeDerivedFile(boxOf(prj), CAPS_FILE, CAPS_KEY, store);
    return caps;
  }
  function ap2Uses(prj, d, e) {
    if (!d?.pid || !d.appId || d.pid === e.id || !(e.apps ?? []).length || typeof d.pid !== 'string' || !PID_RE.test(d.pid)) return false;
    const hp = pickHardware2Program(hardware2ProgramsOf(prj, d.pid), { h2pId: d.product?.hardware2ProgramRefId ?? null, appId: d.appId });
    if (!hp?.hasAp2 || hp.appIds.length < 2) return false;
    return (e.apps ?? []).some((a) => a.id !== d.appId && hp.appIds.includes(a.id));
  }

  function entrySchema(e, { global = false } = {}) {
    if (hasSchema(e) || !global) return e.schema ?? null;
    if (!schemaCache.has(`|${e.id}`, 'global')) {
      let schema = null;
      try { schema = schemaInZip(zipView(catalog.getFile(e.id))); } catch { }
      schemaCache.set(`|${e.id}`, 'global', structuredClone(schema));
    }
    return schemaCache.get(`|${e.id}`, 'global');
  }
  const SCHEMA_FEATURE_TEXT = {
    secure: N_('KNX Secure gibt es erst ab Schema {schema}. Projekt mit „Schema anheben …“ anheben, um es zu nutzen.'),
    routingLatency: N_('Die Netzwerklatenz des Backbones gibt es erst ab Schema {schema}. Projekt mit „Schema anheben …“ anheben, um sie zu setzen.'),
    groupSecurity: N_('Die Sicherheit von Gruppenadressen gibt es erst ab Schema {schema}. Projekt mit „Schema anheben …“ anheben, um sie zu setzen.'),
    subnetIsolation: N_('Die Subnetz-Isolierung gibt es erst ab Schema {schema}. Projekt mit „Schema anheben …“ anheben, um sie zu setzen.'),
  };
  function requireSchemaFeature(p, feature) {
    if (p.etsSchema === undefined || p.etsSchema === null || etsCaps(p.etsSchema)[feature] !== false) return;
    const schema = featureMinSchema(feature);
    throw new StoreError(409, SCHEMA_FEATURE_TEXT[feature], { code: 'schemaSecure', schema }, { schema });
  }
  function checkProductCapabilities(p, zip, appId = null) {
    if (!zip || p.etsSchema === undefined || p.etsSchema === null || etsCaps(p.etsSchema).segmentCoupler !== false) return;
    let caps = null;
    try { caps = hardwareCouplerCapabilities(typeof zip === 'function' ? zip() : zip, appId); } catch { }
    if (!caps?.includes('SegmentCoupler')) return;
    const schema = featureMinSchema('segmentCoupler');
    throw new StoreError(409, N_('Segmentkoppler gibt es erst ab Schema {schema} (ETS6) – das Projekt hat Schema {project}. Projekt mit „Schema anheben …“ anheben, um dieses Produkt zu verwenden.'),
      { code: 'segmentCouplerSchema', schema }, { schema, project: p.etsSchema });
  }
  function checkProductSchema(p, schema) {
    const block = productSchemaBlock(p.etsSchema, schema);
    if (!block) return;
    if (block === 'tooOld') {
      try { checkProductSchemaOld(schema); } catch (e) {
        const m = importErrorMessage(e);
        throw new StoreError(409, m.text, { code: 'productSchemaOld', schema }, m.params);
      }
    }
    throw new StoreError(409, N_('Produktdaten in Schema {schema} – das Projekt hat Schema {project}. Neuere Produktdaten lassen sich erst nach dem Anheben des Projekts übernehmen.'),
      { code: 'productSchema', schema }, { schema, project: p.etsSchema });
  }

  function chooseFassung(prj, p, g, appId) {
    const same = { entry: g, appId };
    const list = fassungenOf(catalog?.listProducts?.() ?? [], g);
    const inProject = new Set(readIndex(prj).flatMap((e) => e.apps.map((a) => a.id)));
    const here = list.filter((f) => (f.apps ?? []).some((a) => inProject.has(a.id)) && fassungAllowed(p.etsSchema, f));
    const pick = pickFassung(here.length ? here : list, p.etsSchema);
    if (!pick || pick.id === g.id) return same;
    if (appId === undefined || appId === null) return { entry: pick, appId };
    const mapped = mapAppId(g, appId, pick);
    return mapped ? { entry: pick, appId: mapped } : same;
  }

  const withoutFiles = ({ files, makers, noHardware, ...e }) => e;
  function listCatalog(prj) {
    const p = readProjectShared(prj);
    return readIndexShared(prj).map((e) => ({ ...withoutFiles(e), usedBy: usedBy(p, e) }));
  }

  function getCatalogEntry(prj, pid) {
    readProjectShared(prj);
    const e = readIndexShared(prj).find((x) => x.id === pid);
    return e ? withoutFiles(e) : null;
  }

  const cloudConnectOf = (prj, pid, appId) => readIndexShared(prj).find((x) => x.id === pid)?.apps.find((x) => x.id === appId)?.cloudConnect ?? null;

  function addToCatalog(prj, { pid, appId = null, item = null, buffer, fileName, replace = false, t } = {}) {
    const p = readProject(prj);
    let global = null;
    if (pid !== undefined) {
      checkPid(pid);
      const g0 = catalog?.getEntry(pid);
      const c = g0 && chooseFassung(prj, p, g0, appId);
      const g = c?.entry;
      if (c) appId = c.appId;
      if (g) pid = g.id;
      global = g;
      buffer = g && catalog.getFile(pid);
      if (!buffer) throw new StoreError(404, 'Produkt nicht im globalen Katalog.');
      fileName = g.file;
    } else {
      if (!buffer?.length) throw new StoreError(400, 'Keine Datei empfangen.');
      try { checkProductFileName(fileName); } catch (e) { const m = importErrorMessage(e); throw new StoreError(400, m.text, { code: 'zipFile' }, m.params); }
    }
    checkProductBlocked(buffer, (text, params) => new StoreError(409, text, { code: 'productBlocked' }, params));
    const original = buffer;
    let converted = false;
    let liftNotes = [];
    let liftedFrom = null;
    let derivedFrom = global?.derivedFrom ?? null;
    if (validEtsSchema(p.etsSchema)) {
      let s = null;
      try { checkZipLimits(buffer); s = schemaInZip(zipView(buffer)); } catch { }
      if (s !== null && s >= SCHEMA_MIN_PRODUCT && s < p.etsSchema) {
        checkMainThreadLift(buffer, { file: fileName, schema: p.etsSchema });
        let r;
        try { r = convertKnxprodBuffer(buffer, p.etsSchema); } catch (e) {
          if (e instanceof ConvertError) { const m = liftFailureMessage(e, p.etsSchema); throw new StoreError(409, m.text, { code: 'productLiftFailed', convertCode: e.code }, m.params); }
          r = { changed: false };
        }
        if (r.changed) { derivedFrom ??= { schema: s, id: productId(original) }; buffer = r.buffer; converted = true; liftNotes = r.notes; liftedFrom = s; }
      }
    }
    const index = readIndex(prj);
    let parsed, fields, check, known, whole, named;
    try {
      checkZipLimits(original);
      check = checkKnxprodFile(original);
      parsed = parseProduct(buffer);
      fields = metaFields(readMeta(parsed.zip), parsed.apps);
      known = sameApps(prj, index, buffer);
      named = new Map(fields.items.map((i) => [i.id, { id: i.id, name: i.name || i.product?.text || i.id, orderNumber: i.product?.orderNumber ?? '' }]));
      whole = { buffer, apps: parsed.apps.map((a) => a.id) };
      if (global && (appId || item)) {
        appId = appId && (parsed.apps.find((a) => a.id === appId) ?? parsed.apps.find((a) => sameAppId(a.id, appId)))?.id;
        whole.appId = appId;
        whole.item = item && (chosenProduct({ apps: [], items: fields.items }, { appId, item })?.item?.id ?? item);
        const part = partOf({ apps: parsed.apps.map((a) => a.id), items: fields.items }, index, { appId, item }, known);
        if (part) {
          buffer = narrowKnxprod(buffer, part, fields.items);
          parsed = { ...parsed, apps: parsed.apps.filter((a) => part.apps.includes(a.id)), zip: zipView(buffer) };
          fields = metaFields(readMeta(parsed.zip), parsed.apps);
        }
      }
    } catch (e) {
      const m = importErrorMessage(e);
      throw new StoreError(400, m.text, {}, m.params);
    }
    checkProductSchema(p, fields.schema);
    checkProductCapabilities(p, parsed.zip);
    const hits = findSameVersion(index, fields).filter((x) => x.entry.items.length || !x.pairs.every(([id]) => known.has(id)));
    const drop = hits.filter((x) => x.covered).map((x) => x.entry);
    const ids = new Set([...(appId ? [appId] : item ? [hardwareOfItem(item)] : []).map(productKey)].concat([...parsed.apps.map((a) => a.id), ...fields.items.filter((i) => !i.appId).map((i) => hardwareOfItem(i.id))].map(productKey)));
    const entryNow = () => { const list = readIndex(prj); return withoutFiles([...ids].map((id) => list.find((e) => e.id === id)).find(Boolean) ?? {}); };

    const present = (hits.length || [...ids].every((id) => index.some((e) => e.id === id))) && bringsNothing(prj, { index, added: { buffer, apps: parsed.apps, schema: fields.schema } });
    if (present && !replace) return { entry: entryNow(), isNew: false, replaced: [], existing: true };
    if (!present && (!replace || drop.some((e) => usedBy(p, e).length))) {
      const lines = stageLines(prj, { index, ...whole, same: known, inUse: hits.some((x) => usedBy(p, x.entry).length) });
      if (lines) {
        lines.save(() => saveProject(p));
        return { entry: entryNow(), isNew: false, replaced: [], completed: lines.items, ...(lines.skipped.length && { skipped: lines.skipped.map((id) => named.get(id) ?? { id, name: id, orderNumber: '' }) }) };
      }
    }
    if (hits.length) {
      const inUse = [...new Set(drop.flatMap((e) => usedBy(p, e)))];
      const conflict = { identical: present, entries: hits.map(conflictSummary), inUse };
      if (!replace) {
        throw new StoreError(409, 'Diese Applikationsversion ist bereits im Projektkatalog.', { conflict });
      }
      if (inUse.length) {
        throw new StoreError(409, inUse.length === 1
          ? N_('Der Projektkatalog-Eintrag wird von 1 Gerät im Projekt verwendet und kann nicht ersetzt werden.')
          : N_('Der Projektkatalog-Eintrag wird von {n} Geräten im Projekt verwendet und kann nicht ersetzt werden.'), { conflict }, { n: inUse.length });
      }
    }
    if (present) {
      saveProject(p);
      return { entry: entryNow(), isNew: false, replaced: [] };
    }

    const answer = (entry) => {
      let report = check ? translateProductCheck(check, t) : null;
      if (converted) {
        report ??= { warnings: [], productData: [] };
        const lift = liftNoteWarnings(liftNotes, { ets6Schema: p.etsSchema }).map((w) => ({ code: w.code, message: format((t ?? KEEP)(w.text, w.params), w.params ?? {}) }));
        const raised = productRaisedWarning(liftedFrom, p.etsSchema);
        report = { ...report, productData: [...(report.productData ?? []), { code: raised.code, message: format((t ?? KEEP)(raised.text, raised.params), raised.params) }], warnings: [...report.warnings, ...lift, { code: 'productSignature', message: (t ?? KEEP)(N_('Die Herstellersignatur (M-XXXX.signature) entfällt, weil die Herstellerdateien umgeschrieben wurden; die Datei muss extern signiert werden.')) }] };
      }
      return { entry, isNew: true, replaced: drop.map((e) => e.id), ...(report && { report }) };
    };
    const appInUse = (app) => p.devices.some((d) => d.appId === app) || usedBy(p, { id: '', apps: [{ id: app }] }).length > 0;
    const staged = stageProducts(prj, { index, leaving: drop, added: { buffer, apps: parsed.apps, schema: fields.schema }, appInUse });
    staged.save(() => saveProject(p));
    for (const e of drop) cache.delete(`${prj}/${e.id}`);
    noteDerivedFrom(prj, new Map([...ids].filter((id) => derivedFrom || index.some((e) => e.id === id && e.derivedFrom)).map((id) => [id, derivedFrom])));
    try { for (const a of parsed.apps) rememberParts(prj, productKey(a.id), parsed); } catch { }
    return answer(entryNow());
  }

  function removeFromCatalog(prj, pid) {
    checkPid(pid);
    const p = readProject(prj);
    const index = readIndex(prj);
    const entry = index.find((e) => e.id === pid);
    if (!entry) throw new StoreError(404, 'Produkt nicht im Projektkatalog.');
    const inUse = usedBy(p, entry);
    if (inUse.length) {
      throw new StoreError(409, inUse.length === 1
        ? N_('Der Projektkatalog-Eintrag wird von 1 Gerät im Projekt verwendet und kann nicht entfernt werden.')
        : N_('Der Projektkatalog-Eintrag wird von {n} Geräten im Projekt verwendet und kann nicht entfernt werden.'), { inUse }, { n: inUse.length });
    }
    return dropEntries(p, index, [entry]);
  }

  function cleanupCatalog(prj) {
    const p = readProject(prj);
    const index = readIndex(prj);
    const unused = index.filter((e) => !usedBy(p, e).length);
    if (!unused.length) return { removed: [] };
    return dropEntries(p, index, unused);
  }

  function catalogToGlobal(prj, pid) {
    checkPid(pid);
    if (!catalog) throw new Error('catalogToGlobal: globaler Katalog fehlt');
    readProject(prj);
    const e = readIndex(prj).find((x) => x.id === pid);
    if (!e) throw new StoreError(404, 'Produkt nicht im Projektkatalog.');
    if (!e.apps?.length) {
      const there = globalEntryOf(catalog.listProducts(), e);
      if (there) return { status: 'present', entry: there };
    }
    let buffer;
    try { buffer = buildKnxprod(prj, pid); } catch (err) {
      if (err instanceof StoreError) throw err;
      if (err?.code === 'ENOENT') throw new StoreError(404, 'Produkt nicht im Projektkatalog.');
      const m = importErrorMessage(err);
      throw new StoreError(400, m.text, {}, m.params);
    }
    const fileName = `${e.apps?.[0]?.id ?? pid}.knxprod`;
    let r;
    try { r = catalog.addProduct(buffer, fileName, { onlyOwnApps: true, probeLift: false, ...(e.derivedFrom && { derivedFrom: e.derivedFrom }) }); } catch (err) {
      if (err?.syscall) throw err;
      if (err instanceof StoreError) throw err;
      const m = importErrorMessage(err);
      throw new StoreError(400, m.text, {}, m.params);
    }
    if (r.isNew) return { status: 'added', entry: r.entry };
    const present = r.entry ?? (r.conflict?.entries?.[0] ? catalog.getEntry(r.conflict.entries[0].id) : null);
    return { status: 'present', ...(present && { entry: present }) };
  }

  function dropEntries(p, index, entries) {
    const staged = stageProducts(p.id, { index, leaving: entries });
    staged.save(() => saveProject(p));
    for (const e of entries) cache.delete(`${p.id}/${e.id}`);
    return { removed: entries.map(entrySummary) };
  }

  function remember(key, parsed, disk = false) {
    cache.set(key, parsed, productBytes(parsed.xml, disk));
  }
  function parseProduct(buffer) {
    const apps = [];
    const parts = new Map();
    readKnxprod(buffer, { each: (app, entry) => { apps.push(app); if (!parts.has(entry)) parts.set(entry, []); parts.get(entry).push(withoutAssets(app)); } });
    return { apps, zip: zipView(buffer), parts };
  }
  function rememberParts(prj, pid, { zip, parts }) {
    const same = (f) => { const h = zip.getEntry(f.name)?.header; return !!h && `${(h.crc >>> 0).toString(16)}/${h.size}` === f.stamp; };
    const kept = new Map((appFiles(prj, pid) ?? []).filter((f) => parts.has(f.name) && same(f)).map((f) => [f.name, { stamp: f.stamp, apps: parts.get(f.name) }]));
    if (kept.size) remember(`${prj}/${pid}`, { apps: [], zip: null, parts: kept, xml: xmlSizes(prj, pid), stamp: null });
  }

  function productZip(prj, entry, global) {
    try { return global ? zipView(catalog.getFile(entry.id)) : getProduct(prj, entry.id)?.zip ?? null; } catch { return null; }
  }
  function getProduct(prj, pid, { appId = null } = {}) {
    if (typeof pid !== 'string' || !PID_RE.test(pid)) return null;
    const key = `${prj}/${pid}`;
    const stamp = productState(prj, pid);
    const hit = cache.get(key);
    if (hit && hit.stamp === stamp && !hit.partial) return hit;
    if (!exists(prj)) { cache.delete(key); throw new StoreError(404, 'Projekt nicht gefunden.'); }
    if (!stamp || !publicIndex(prj).some((e) => e.id === pid)) { cache.delete(key); return null; }
    const one = appId ? onlyFile(prj, pid, appId) : null;
    if (hit?.stamp === stamp && one && hit.parts.has(one.name)) return hit;
    const all = appFiles(prj, pid);
    const held = (x) => hit?.parts.get(x.name)?.stamp === x.stamp;
    const files = one ? all.filter((x) => x.name === one.name || held(x)) : all;
    const partial = files?.length < all?.length;
    let whole = null;
    const buffer = () => (whole ??= buildKnxprod(prj, pid));
    const disk = ctx.modelDisk?.enabled ? ctx.modelDisk : null;
    const xml = xmlSizes(prj, pid);
    const parts = new Map();
    const need = partial ? { total: files.reduce((n, x) => n + x.entry.size, 0) } : xml;
    for (const f of files ?? []) if (held(f)) parts.set(f.name, hit.parts.get(f.name));
    if (!parts.size) { cache.delete(key, { children: false }); cache.reserve(productBytes(need, !!disk)); }
    else if (parts.size < files.length) cache.reserve(productBytes(need, !!disk), key);
    const missing = [];
    const group = {};
    for (const f of files ?? []) {
      if (parts.has(f.name)) continue;
      const apps = disk?.read(appHash(prj, pid, f), { size: f.size });
      if (apps) { parts.set(f.name, { stamp: f.stamp, apps, disk: true }); } else missing.push(f);
    }
    if (missing.length) {
      const want = new Map(missing.map((f) => [f.name, { stamp: f.stamp, apps: [] }]));
      for (const z of whole ? [{ buffer: whole, names: [...want.keys()] }] : appZips(prj, pid, missing)) {
        readKnxprod(z.buffer, { assets: false, entries: new Set(z.names), each: (app, entry) => want.get(entry).apps.push(withoutAssets(app)) });
      }
      for (const f of missing) {
        parts.set(f.name, want.get(f.name));
        disk?.store(appHash(prj, pid, f), want.get(f.name).apps, { size: f.size, group });
      }
    }
    const zip = whole ? zipView(whole) : productView(prj, pid);
    const raw = (files ?? []).flatMap((f) => parts.get(f.name).apps);
    const without = () => { if (files?.length !== 0) return readKnxprod(buffer()); hardwareOf(zip); return []; };
    let apps = raw.length ? withAssets(zip, raw) : without();
    if (raw.length && missing.length < files.length && getDeriveMode() === 'verify' && !isDeepStrictEqual(apps, readKnxprod(buffer(), partial ? { entries: new Set(files.map((x) => x.name)) } : {}))) {
      throw new DeriveVerifyError(`Modell aus dem Zwischenspeicher weicht vom frisch gelesenen ab: Produkt ${pid}`);
    }
    apps = withoutDoubles(apps, files ?? [], parts);
    const parsed = { apps, zip, xml, stamp, parts, partial };
    cache.set(key, parsed, productBytes(need, diskShare(files ?? [], parts)));
    return parsed;
  }
  function diskShare(files, parts) {
    const sum = (list) => list.reduce((n, f) => n + f.entry.size, 0);
    return sum(files.filter((f) => parts.get(f.name)?.disk)) / (sum(files) || 1);
  }
  function withoutDoubles(apps, files, parts) {
    if (new Set(apps.map((a) => a.id)).size === apps.length) return apps;
    const from = files.flatMap((f) => parts.get(f.name).apps.map(() => f.key.toLowerCase()));
    return apps.filter((a, i) => from[i] === a.id.toLowerCase() || !apps.some((b, j) => j !== i && b.id === a.id && from[j] === a.id.toLowerCase()));
  }
  const refsMemo = createStampMemo(4096);
  const refKey = (prj, pid, appId) => `${prj}/${pid}#${appId}`;
  function templateStamp(prj, pid, appId) {
    const app = appStamp(prj, pid, appId);
    const refs = app && refsMemo.get(refKey(prj, pid, appId), app);
    return refs ? `${app}|${assetsOf(prj, pid, refs).stamp}` : null;
  }
  const knowRefs = (prj, pid, appId, refs) => { refsMemo.set(refKey(prj, pid, appId), appStamp(prj, pid, appId), JSON.parse(JSON.stringify(refs))); };
  const langsMemo = createStampMemo(4096);
  const knowLangs = (prj, pid, app) => langsMemo.set(refKey(prj, pid, app.id), appStamp(prj, pid, app.id), JSON.parse(JSON.stringify({ defaultLanguage: app.defaultLanguage, languages: app.languages })));
  function appLanguages(prj, pid, appId) {
    const stamp = appStamp(prj, pid, appId);
    const known = stamp && langsMemo.get(refKey(prj, pid, appId), stamp);
    if (known) return known;
    const disk = ctx.modelDisk?.enabled ? ctx.modelDisk : null;
    if (stamp && disk) {
      try {
        const file = onlyFile(prj, pid, appId);
        const app = file && disk.readHead(appHash(prj, pid, file), { size: file.size })?.apps?.find((x) => x.id === appId);
        if (app) return knowLangs(prj, pid, app);
      } catch { }
    }
    const raw = getProduct(prj, pid, { appId })?.apps.find((x) => x.id === appId);
    return raw ? knowLangs(prj, pid, raw) : null;
  }
  function requireApp(prj, pid, appId, lang) {
    try { if (quickTemplate(prj, pid, appId, lang) !== undefined) return; } catch (e) { if (e instanceof DeriveVerifyError) throw e; }
    getProduct(prj, pid, { appId });
  }
  function revivedHook(prj, pid, appId) {
    const revived = cache.stats.revived;
    return (model) => { if (cache.stats.revived !== revived) setImmediate(() => { ctx.factsModelLoaded?.(prj, pid, appId); }); return model; };
  }
  function quickTemplate(prj, pid, appId, lang) {
    const base = `${prj}/${pid}#T${appId}/`;
    const reqKey = base + (lang ?? '');
    const back = revivedHook(prj, pid, appId);
    const known = templateStamp(prj, pid, appId);
    const alias = cache.peek(reqKey)?.alias;
    const hit = cache.getAt(reqKey, known);
    const found = alias ? cache.getAt(alias, known) : hit;
    if (hit && found) return back(found.model);
    return diskTemplate(prj, pid, appId, lang, base, reqKey);
  }
  function localizedTemplate(prj, pid, appId, lang) {
    if (typeof pid !== 'string' || !PID_RE.test(pid)) return null;
    const quick = quickTemplate(prj, pid, appId, lang);
    if (quick !== undefined) return quick;
    const base = `${prj}/${pid}#T${appId}/`;
    const reqKey = base + (lang ?? '');
    const back = revivedHook(prj, pid, appId);
    const all = getProduct(prj, pid, { appId });
    const raw = all?.apps.find((x) => x.id === appId);
    if (!raw) return null;
    knowRefs(prj, pid, appId, assetRefs(raw));
    knowLangs(prj, pid, raw);
    const stamp = templateStamp(prj, pid, appId);
    const l = appLang(raw, lang);
    const resolved = cache.getAt(base + l, stamp);
    let template = resolved ? back(resolved.model) : null;
    if (!template) {
      cache.reserve(templateBytes(all.xml, appId, all.apps.length), `${prj}/${pid}`);
      template = localize(raw, l);
      saveTemplate(prj, pid, appId, l, all, template);
      cache.set(base + l, { model: template, stamp }, templateBytes(all.xml, appId, all.apps.length));
      setImmediate(() => { ctx.factsModelLoaded?.(prj, pid, appId); });
    }
    if (base + l !== reqKey) cache.set(reqKey, { alias: base + l, stamp }, 0);
    return template;
  }
  const headOf = (apps) => ({ apps: apps.map((a) => ({ id: a.id, defaultLanguage: a.defaultLanguage, languages: a.languages ? [...a.languages] : undefined, refs: assetRefs(a) })) });
  const templateHash = (prj, pid, file, refs) => crypto.createHash('sha1').update(`${appHash(prj, pid, file)}|${assetsOf(prj, pid, refs).hash()}`).digest('hex');
  const onlyFile = (prj, pid, appId) => { const files = appFilesOf(prj, pid, appId); return files?.length === 1 ? files[0] : null; };
  function saveTemplate(prj, pid, appId, l, all, template) {
    const disk = ctx.modelDisk?.enabled ? ctx.modelDisk : null;
    if (!disk) return;
    try {
      const file = onlyFile(prj, pid, appId);
      if (!all.parts.get(file?.name)?.apps.some((a) => a.id === appId)) return;
      const { apps } = all.parts.get(file.name);
      disk.storeHead(appHash(prj, pid, file), headOf(apps), { size: file.size });
      disk.storeTemplate(templateHash(prj, pid, file, assetRefs(apps.find((a) => a.id === appId))), appId, l, template, { size: file.size });
    } catch { }
  }
  function diskTemplate(prj, pid, appId, lang, base, reqKey) {
    const plan = diskPlan(prj, pid, appId, lang, base, reqKey);
    if (!plan) return plan;
    if (plan.model) return plan.model;
    ctx.cache.reserve(plan.bytes);
    const template = plan.disk.readTemplate(plan.hash, appId, plan.l, { size: plan.file.size });
    if (!template) return undefined;
    return adoptTemplate(plan, template);
  }
  function diskPlan(prj, pid, appId, lang, base, reqKey) {
    const disk = ctx.modelDisk?.enabled ? ctx.modelDisk : null;
    if (!disk) return undefined;
    const state = productState(prj, pid);
    const held = cache.peek(`${prj}/${pid}`);
    if (!state || (held?.stamp === state && !held.partial)) return undefined;
    let app;
    let file;
    let hash;
    const verify = getDeriveMode() === 'verify';
    try {
      if (!exists(prj) || !publicIndex(prj).some((e) => e.id === pid)) return undefined;
      file = onlyFile(prj, pid, appId);
      if (!file || (held?.stamp === state && held.parts.has(file.name))) return undefined;
      const head = disk.readHead(appHash(prj, pid, file), { size: file.size });
      if (!Array.isArray(head?.apps)) return undefined;
      if (verify && !isDeepStrictEqual(head, headOf(getProduct(prj, pid, { appId }).parts.get(file.name).apps))) throw new DeriveVerifyError(`Kopf aus dem Platten-Zwischenspeicher weicht vom frisch gelesenen ab: Produkt ${pid}`);
      app = head.apps.find((x) => x.id === appId);
      if (!app) return null;
      hash = templateHash(prj, pid, file, app.refs);
    } catch (e) { if (e instanceof DeriveVerifyError) throw e; return undefined; }
    knowRefs(prj, pid, appId, app.refs);
    knowLangs(prj, pid, app);
    const stamp = templateStamp(prj, pid, appId);
    const l = appLang(app, lang);
    const back = revivedHook(prj, pid, appId);
    const resolved = cache.getAt(base + l, stamp);
    if (resolved) {
      if (base + l !== reqKey) cache.set(reqKey, { alias: base + l, stamp }, 0);
      return { model: back(resolved.model) };
    }
    const xml = xmlSizes(prj, pid);
    return { disk, prj, pid, appId, base, reqKey, file, hash, stamp, l, verify, bytes: templateBytes(xml, appId, xml.byApp?.size) };
  }
  function adoptTemplate(plan, template) {
    const { prj, pid, appId, base, reqKey, stamp, l, bytes } = plan;
    if (plan.verify) {
      const raw = getProduct(prj, pid, { appId }).apps.find((x) => x.id === appId);
      if (!isDeepStrictEqual(template, localize(raw, l))) throw new DeriveVerifyError(`Vorlage aus dem Platten-Zwischenspeicher weicht von der frisch übersetzten ab: Produkt ${pid}, Applikation ${appId}`);
    }
    cache.set(base + l, { model: template, stamp }, bytes);
    setImmediate(() => { ctx.factsModelLoaded?.(prj, pid, appId); });
    if (base + l !== reqKey) cache.set(reqKey, { alias: base + l, stamp }, 0);
    return template;
  }
  function templateAhead(prj, pid, appId, lang, { onlyIfFile = false, onlyIfIdle = false, room = null } = {}) {
    if (typeof pid !== 'string' || !PID_RE.test(pid) || typeof appId !== 'string' || !appId) return null;
    const base = `${prj}/${pid}#T${appId}/`;
    const reqKey = base + (lang ?? '');
    let plan;
    try {
      const known = templateStamp(prj, pid, appId);
      const alias = cache.peek(reqKey)?.alias;
      const hit = known && cache.peek(alias ?? reqKey);
      if (hit?.stamp === known && hit.model) return hit.model;
      plan = diskPlan(prj, pid, appId, lang, base, reqKey);
    } catch { return null; }
    if (!plan) return null;
    if (plan.model) return plan.model;
    if (onlyIfIdle && aheadActive > 0) return null;
    if (onlyIfFile && !plan.disk.hasTemplate(plan.hash, appId, plan.l)) return null;
    if (room && !room(plan.bytes)) return null;
    return loadAhead(plan, reqKey);
  }
  let aheadChain = Promise.resolve();
  let aheadActive = 0;
  async function loadAhead(plan, reqKey) {
    const { prj, appId } = plan;
    const epoch = ctx.aheadEpochs.get(prj) ?? 0;
    aheadActive++;
    const before = aheadChain;
    let done;
    aheadChain = new Promise((r) => { done = r; });
    try {
      await before;
      const ready = cache.getAt(plan.base + plan.l, plan.stamp);
      if (ready) return finishAhead(plan, reqKey, epoch, null, ready);
      cache.reserve(plan.bytes);
      const template = await plan.disk.readTemplateAsync(plan.hash, appId, plan.l, { size: plan.file.size });
      if (!template) return null;
      return finishAhead(plan, reqKey, epoch, template, null);
    } catch { return null; } finally { aheadActive--; done(); }
  }
  function finishAhead(plan, reqKey, epoch, template, ready) {
    const { prj, pid, appId } = plan;
    try {
      if ((ctx.aheadEpochs.get(prj) ?? 0) !== epoch || !exists(prj) || templateStamp(prj, pid, appId) !== plan.stamp) return null;
      const again = ready ?? cache.getAt(plan.base + plan.l, plan.stamp);
      if (again) { if (plan.base + plan.l !== reqKey) cache.set(reqKey, { alias: plan.base + plan.l, stamp: plan.stamp }, 0); return again.model; }
      return adoptTemplate(plan, template);
    } catch { return null; }
  }
  function residentTemplate(prj, pid, appId, lang) {
    if (typeof pid !== 'string' || !PID_RE.test(pid)) return null;
    let stamp = null;
    try { stamp = templateStamp(prj, pid, appId); } catch { }
    if (!stamp) return null;
    const base = `${prj}/${pid}#T${appId}/`;
    const peekModel = (key) => {
      const hit = cache.peek(key);
      if (!hit || hit.stamp !== stamp) return null;
      if (!hit.alias) return hit.model ?? null;
      const target = cache.peek(hit.alias);
      return target?.stamp === stamp ? target.model ?? null : null;
    };
    return peekModel(base + (lang ?? ''));
  }

  function dptsOf(key, stamp, read, lang = 'de-DE') {
    const ckey = `${key}|${lang}`;
    if (dptCache.has(ckey, stamp)) return dptCache.get(ckey, stamp);
    let list = [];
    try {
      const zip = read();
      if (!zip) return [];
      const e = zip.getEntries().find((x) => /(^|\/)knx_master\.xml$/i.test(x.entryName));
      if (e) {
        const data = e.getData();
        const hash = crypto.createHash('sha1').update(data).digest('hex');
        const mkey = `${hash}|${lang}`;
        if (!masterCache.has(mkey)) masterCache.set(mkey, structuredClone(readDpts(zip.readAsText(e), { lang })));
        list = masterCache.get(mkey);
      }
    } catch { list = []; }
    dptCache.set(ckey, stamp, list);
    return list;
  }

  const masterOwner = (prj) => publicIndex(prj).find((e) => hasProduct(prj, e.id))?.id ?? null;
  function dptsOfProject(prj, lang, { check = true } = {}) {
    if (check) readProject(prj);
    const pid = masterOwner(prj);
    const own = pid ? dptsOf(`${prj}/${pid}`, masterStamp(prj, pid), () => productView(prj, pid), lang) : [];
    if (own.length) return { list: mergeDpts([own]), own: true };
    return { list: mergeDpts((catalog?.listProducts() ?? []).map((e) => dptsOf(`|${e.id}`, 'global', () => { const b = catalog.getFile(e.id); return b ? zipView(b) : null; }, lang))), own: false };
  }
  function listDpts(prj, { lang } = {}) {
    return dptsOfProject(prj, lang).list;
  }
  const DPT_FILE = 'dpt-bits.json';
  const dptKey = (src) => ({ kind: 'dpt-bits', v: 1, reader: READER_VERSION, meta: META_VERSION, src });
  const dptSrc = (prj) => { const pid = masterOwner(prj); return (pid && masterStamp(prj, pid)) ?? ''; };
  const globalSig = () => crypto.createHash('sha1').update((catalog?.listProducts() ?? []).map((e) => e.id).sort().join('|')).digest('hex');
  function dptBitsSaved(prj, src) {
    const hit = dptBits.get(prj);
    if (hit?.src === src && (hit.own || hit.global === globalSig())) return hit.bits;
    const v = readDerivedFile(boxOf(prj), DPT_FILE, dptKey(src));
    if (!v?.bits || (!v.own && v.global !== globalSig())) return null;
    const bits = new Map(Object.entries(v.bits));
    dptBits.set(prj, { src, bits, own: !!v.own, global: v.global ?? null });
    return bits;
  }
  function dptBitsOf(prj) {
    const src = dptSrc(prj);
    const saved = dptBitsSaved(prj, src);
    if (saved) return saved;
    boxOf(prj);
    const { list, own } = dptsOfProject(prj, undefined, { check: false });
    const obj = Object.fromEntries(list.filter((x) => Number.isFinite(x.bits)).map((x) => [x.id, x.bits]));
    const global = own ? null : globalSig();
    writeDerivedFile(boxOf(prj), DPT_FILE, dptKey(src), { own, global, bits: obj });
    const bits = new Map(Object.entries(obj));
    dptBits.set(prj, { src, bits, own, global });
    return bits;
  }
  const dptBitsMissing = (prj) => !dptBitsSaved(prj, dptSrc(prj));
  function couplerCapsMissing(prj, list) {
    const store = capsStore(prj);
    return list.some((x) => { const stamp = listStamp(prj, x.pid); const e = store[x.pid]; return !!stamp && !(e?.stamp === stamp && Object.hasOwn(e.apps, x.appId)); });
  }

  return { templateAhead, addToCatalog, catalogToGlobal, checkProductCapabilities, couplerCapabilitiesOf, cloudConnectOf, checkProductSchema, productZip, requireSchemaFeature, chooseFassung, cleanupCatalog, entrySchema, getCatalogEntry, getProduct, localizedTemplate, appLanguages, requireApp, residentTemplate, listCatalog, listDpts, dptBitsOf, dptBitsMissing, couplerCapsMissing, publicIndex, readIndex, readIndexShared, removeFromCatalog };
}

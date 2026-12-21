
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { cleanDeviceSpaces, normalizeBuildings } from '../../../../shared/core/buildings.js';
import { cleanChannelRefs, cleanTradeDevices, normalizeTrades } from '../../../../shared/core/functions.js';
import { gaStyleOf, normalizeGroupAddresses } from '../../../../shared/core/group-addresses.js';
import { decodeText } from '../../../../shared/core/knxproj-container.js';
import { readProductData as coreProductData } from '../../../../shared/core/knxproj-products.js';
import { VALUES_SCHEMA } from '../../../../shared/core/logic.js';
import { NAMESPACE_RE, namespaceOfSchema, validNamespace } from '../../../../shared/core/project-tags.js';
import { boundedComment } from '../../../../shared/core/rtf.js';
import { ETS6_SCHEMA } from '../../../../shared/core/schema-caps.js';
import { normalizeTopology } from '../../../../shared/core/topology.js';
import { NAME_MAX, StoreError } from './base.js';
import { PROJECT_SCHEMA, validEtsSchema } from './checks.js';
import { late } from './ctx.js';
import { assertSameDerived, deriveDevice, deriveLinks, deriveStructure, deviceModifiedOf, getDeriveMode, ModelDeferred, onDropMemory, projectIdOfFiles, xmlDevicesOf } from './derive.js';
import { isEntry, PLAIN, readJson, tamperedError } from './io.js';
import { outerNames, readOuter } from './outer-files.js';
import { journalGen } from './journal.js';
import * as deviceApps from './device-app-memo.js';
import { pidWithoutApp } from './product-index.js';
import { productsAt } from './product-store.js';
import { joinKeys, statKeys, XmlDoc } from './xml-doc.js';
import { runInUnit, unitOf } from './unit-scope.js';
import { outerRoot } from '../../../../shared/server/product-places.js';

export function projectOf({ id, s, links = {}, archived = false, projectId = null, modified = null }) {
  const { gaIds, key, report, counts, lastModified, devices, ...rest } = s;
  const nsNumber = Number(NAMESPACE_RE.exec(rest.namespace ?? '')?.[1]);
  const etsSchema = validNamespace(rest.namespace) && validEtsSchema(nsNumber) ? nsNumber : ETS6_SCHEMA;
  const p = {
    id, schema: PROJECT_SCHEMA, etsSchema, ...rest,
    name: String(rest.name || 'Projekt').trim().slice(0, NAME_MAX) || 'Projekt',
    description: boundedComment(rest.description),
    modified: lastModified ?? '',
    namespace: validNamespace(rest.namespace) && nsNumber === etsSchema ? rest.namespace : namespaceOfSchema(etsSchema),
    devices: devices.map((d) => {
      const { created: _c, ...bare } = d;
      const at = d.ets?.id ? modified?.get(d.ets.id) : null;
      const x = at ? { ...bare, modified: at } : bare;
      return links[d.id] && Object.keys(links[d.id]).length ? { ...x, links: structuredClone(links[d.id]) } : x;
    }),
    imported: { kind: 'knxproj', projectId: projectId ?? undefined, details: true, functions: true, ip: true, backbone: true, parked: true, passwords: true, secure: true },
    ...(projectId && { etsProjectId: projectId }),
    ...(archived && { archived: true }),
  };
  p.topology = normalizeTopology(p.topology, p.devices);
  p.buildings = normalizeBuildings(p.buildings);
  p.devices = cleanDeviceSpaces(p.buildings, p.devices);
  const unmapped = gaStyleOf(p.groupAddresses) === 'Free' && !Array.isArray(p.groupAddresses.ranges);
  p.groupAddresses = normalizeGroupAddresses(p.groupAddresses);
  if (unmapped) p.groupAddresses.unmapped = true;
  p.trades = cleanTradeDevices(normalizeTrades(p.trades), p.devices);
  cleanChannelRefs(p.buildings, p.devices);
  return p;
}

const todoMemo = new Map();
const todoMemoMax = 64;
export function alignTodoIds(prj, todos) {
  const prev = todoMemo.get(prj);
  const kept = new Set();
  if (prev?.length) {
    const free = [...prev];
    const same = (a, b, withStatus) => a.description === b.description && (a.objectPath ?? '') === (b.objectPath ?? '') && (!withStatus || a.status === b.status);
    const open = [];
    for (const t of todos) {
      const i = free.findIndex((x) => same(x, t, true));
      if (i >= 0) { t.id = free[i].id; free.splice(i, 1); kept.add(t); } else open.push(t);
    }
    for (const t of open) {
      const i = free.findIndex((x) => same(x, t, false));
      if (i >= 0) { t.id = free[i].id; free.splice(i, 1); kept.add(t); }
    }
  }
  const seen = new Set([...kept].map((t) => t.id));
  for (const t of todos) {
    if (kept.has(t)) continue;
    t.id = uniqueTodoId(t.id, seen);
    seen.add(t.id);
  }
  rememberTodoIds(prj, todos);
}
export function uniqueTodoId(id, used) {
  if (!used.has(id)) return id;
  let n = 2;
  while (used.has(`${id}-${n}`)) n++;
  return `${id}-${n}`;
}
export function rememberTodoIds(prj, todos, ids = todos.map((t) => t.id)) {
  todoMemo.delete(prj);
  todoMemo.set(prj, todos.map((t, i) => ({ id: ids[i], description: t.description, objectPath: t.objectPath, status: t.status })));
  while (todoMemo.size > todoMemoMax) todoMemo.delete(todoMemo.keys().next().value);
}

export const todoIdsOf = (prj) => (todoMemo.get(prj) ? todoMemo.get(prj).map((x) => ({ ...x })) : null);
export function setTodoIds(prj, list) {
  if (!Array.isArray(list)) return;
  todoMemo.delete(prj);
  todoMemo.set(prj, list.map((x) => ({ ...x })));
}

const APP_XML = /^M-[0-9A-Fa-f]{4}\/(?!(?:Catalog|Hardware|Baggages)\.xml$)[^/]+\.xml$/i;
function productContainer(sources) {
  const owner = new Map();
  for (const s of sources) for (const n of s.names) if (!owner.has(n)) owner.set(n, s);
  const byManufacturer = new Map();
  for (const n of owner.keys()) {
    const m = /^(M-[0-9A-Fa-f]{4})\//.exec(n);
    if (m) (byManufacturer.get(m[1]) ?? byManufacturer.set(m[1], []).get(m[1])).push(n);
  }
  return {
    names: [...owner.keys()], has: (n) => owner.has(n),
    text: (n) => decodeText(owner.get(n).read(n)),
    master: owner.has('knx_master.xml') ? 'knx_master.xml' : null,
    manufacturers: [...byManufacturer].map(([id, files]) => ({ id, files, signature: null })),
  };
}

export function hashValues(values) {
  const keys = Object.keys(values ?? {}).sort();
  return crypto.createHash('sha256').update(JSON.stringify(keys.map((k) => [k, values[k]]))).digest('base64url').slice(0, 22);
}

onDropMemory((prj) => { todoMemo.delete(prj); });

export function createXmlRead(ctx) {
  const { openProjects, xmlFiles } = ctx;
  const docsRef = new WeakRef(xmlFiles);
  onDropMemory((prj) => { docsRef.deref()?.delete(prj); });
  const { boxOf, dirOf, localizedTemplate, appStamp, mapStamp, placeStamp, productView, readIndexShared, stateFile } = late(ctx, 'boxOf', 'dirOf', 'localizedTemplate', 'appStamp', 'mapStamp', 'placeStamp', 'productView', 'readIndexShared', 'stateFile');

  function xmlFilesEntry(prj, box) {
    const hit = xmlFiles.get(prj);
    return hit && hit.cipher === box.cipher && hit.gen === journalGen(box.dir) && hit.key === joinKeys(statKeys(box)) ? hit : null;
  }
  function docOf(prj, box) {
    const hit = xmlFilesEntry(prj, box);
    if (hit) { xmlFiles.touch(prj); return hit; }
    xmlFiles.delete(prj);
    const doc = XmlDoc.load(box);
    if (!doc && !fs.existsSync(box.dir)) throw new StoreError(404, 'Projekt nicht gefunden.');
    if (!doc) throw box.cipher ? tamperedError() : new StoreError(409, 'Das Projekt enthält keine Projekt-XML.', { code: 'noXml' });
    xmlFiles.set(prj, doc);
    return doc;
  }
  const filesOf = (prj, box) => docOf(prj, box).view;
  function xmlTree(prj, name) {
    const file = docOf(prj, boxOf(prj)).files.get(name);
    if (!file) throw new StoreError(404, 'Datei der Projekt-XML nicht gefunden.');
    return file.tree;
  }
  function primeXmlFiles(prj, box, prev, written) {
    if (!prev) return;
    const next = prev.next(box, written);
    xmlFiles.delete(prj);
    if (next) xmlFiles.set(prj, next);
  }

  function catalogOf(prj, box) {
    const shared = readIndexShared(prj);
    const index = shared.filter(isEntry);
    const pids = index.map((e) => e.id);
    const at = { owner: docsRef, index, indexMark: deviceApps.indexMark(shared), box, viewOf: (pid) => productView(prj, pid), outerDir: outerRoot(dirOf(prj)),
      place: () => placeStamp(prj), stampOf: (pid) => mapStamp(prj, pid), appOf: (pid, appId) => appStamp(prj, pid, appId) };
    let memo = null;
    let c = null;
    function sync() {
      const next = deviceApps.sync(prj, at);
      if (next !== memo) { memo = next; c = catalogAt(at, memo); }
      return memo;
    }
    return {
      pids,
      fresh: () => { sync(); },
      stamp: () => deviceApps.stateOf(memo ?? sync()),
      holds: (state) => deviceApps.holds(memo ?? sync(), at, state),
      saved: () => sync().map.size > 0,
      get sig() { return String((memo ?? sync()).seq); },
      deviceApp: (D) => { if (!memo) sync(); return c.deviceApp(D); },
    };
  }

  function catalogAt(at, memo) {
    const { index, box } = at;
    let pd = null;
    const open = () => {
      const built = new Map(index.flatMap((e) => (e.apps ?? []).map((a) => [a.id, { pid: e.id }])));
      const sources = [];
      for (const e of index) {
        try {
          const z = at.viewOf(e.id);
          const read = (n) => {
            if (APP_XML.test(n)) deviceApps.used(memo, at, e.id, n.split('/').pop().replace(/\.xml$/i, ''));
            return z.readFile(n);
          };
          sources.push({ names: z.getEntries().filter((x) => !x.isDirectory).map((x) => x.entryName), read });
        } catch {
          deviceApps.gap(memo, at, e.id);
          for (const a of e.apps ?? []) built.delete(a.id);
        }
      }
      sources.push({ names: outerNames(box), read: (n) => readOuter(box, n) });
      return { built, pd: coreProductData(productContainer(sources)) };
    };
    return {
      deviceApp: (D) => {
        const k = [D.productRefId, D.hardware2ProgramRefId, D.appId, D.manufacturer, D.additionalAddresses?.length ? 'zusatz' : '', D.busInterfaces?.length ? 'busif' : ''].join('|');
        if (!memo.map.has(k)) {
          pd ??= open();
          const v = JSON.parse(JSON.stringify(pd.pd.deviceApp(D, pd.built) ?? {}));
          deviceApps.store(memo, at, k, v);
        }
        const r = structuredClone(memo.map.get(k));
        if (!r.pid && !r.appId) { const pid = pidWithoutApp(index, D); if (pid) r.pid = pid; }
        return r;
      },
    };
  }
  function primeDeviceAppsAt({ dir, box, index, files, structure }) {
    const products = productsAt(dir, { entryOf: (pid) => index.find((e) => e.id === pid) ?? null, box: () => box });
    const at = { index: index.filter(isEntry), box, viewOf: products.view, outerDir: outerRoot(dir), indexMark: deviceApps.indexMark(index),
      place: products.place, stampOf: products.mapStamp, appOf: products.appStamp };
    const memo = deviceApps.load(at);
    const c = catalogAt(at, memo);
    for (const D of xmlDevicesOf({ files, structure, box })) c.deviceApp(D);
    return deviceApps.stateOf(memo);
  }
  const modelOf = (prj, d, memo = null) => {
    const key = `${d.pid}/${d.appId}`;
    let m = memo?.get(key);
    if (!m) {
      m = d.pid && d.appId ? localizedTemplate(prj, d.pid, d.appId) : null;
      if (m && memo) memo.set(key, m);
    }
    if (!m) throw new StoreError(404, 'Applikation nicht im Produkt.');
    return m;
  };

  function readManage(prj) {
    try { return readJson(path.join(dirOf(prj), 'manage.json'), PLAIN) ?? {}; } catch { return {}; }
  }

  const pristine = new Map();
  const PRISTINE_MAX = 4;
  onDropMemory((prj) => { pristine.delete(prj); });
  xmlFiles.onDrop((prj) => { pristine.delete(prj); });

  function releasePristine({ keep = new Set() } = {}) {
    let n = 0;
    for (const prj of [...pristine.keys()]) if (!keep.has(prj)) { pristine.delete(prj); n++; }
    return n;
  }

  function adoptDerived(prj, { box, files }, structure, links, p2) {
    for (const d of p2.devices) if (links[d.id] && Object.keys(links[d.id]).length) d.links = links[d.id];
    const archived = readManage(prj).archived === true;
    if (archived) p2.archived = true;
    const hit = { files, s: structure, links, archived, cipher: box.cipher, p: p2, todoIds: p2.todos.map((t) => t.id) };
    if (getDeriveMode() === 'verify') {
      const fresh = projectOf({ id: prj, s: structuredClone(structure), links, archived, projectId: projectIdOfFiles(files), modified: deviceModifiedOf(files) });
      assertSameDerived(p2, fresh, 'Übernommenes Projekt weicht vom frisch abgeleiteten ab:');
    }
    pristine.delete(prj);
    if (xmlFiles.get(prj)?.view !== files) return;
    pristine.set(prj, hit);
    while (pristine.size > PRISTINE_MAX) pristine.delete(pristine.keys().next().value);
  }

  function linksOf(prj, box, files, s, opts) { return unitOf(ctx, prj) ? linksNow(prj, box, files, s, opts) : runInUnit(ctx, prj, () => linksNow(prj, box, files, s, opts)); }
  function linksNow(prj, box, files, s, { load = true } = {}) {
    const model = load
      ? (d) => { try { return modelOf(prj, d); } catch (e) { if ((e instanceof StoreError && e.status === 404) || e?.code === 'productDamaged') return null; throw e; } }
      : () => { throw new ModelDeferred(); };
    return deriveLinks({ files, structure: s, devices: s.devices, model, stamp: (d) => appStamp(prj, d.pid, d.appId), box });
  }
  function structureOf(prj) {
    const sc = unitOf(ctx, prj);
    const parts = xmlParts(prj);
    let s = sc?.structure?.structure;
    if (!s) {
      s = deriveStructure({ files: parts.files, catalog: parts.catalog, box: parts.box, shared: true });
      if (sc) sc.structure = { parts, structure: s };
    }
    return { ...parts, s };
  }
  function xmlLinks(prj, { load = true } = {}) {
    const { box, files, s } = structureOf(prj);
    return linksOf(prj, box, files, s, { load });
  }
  const xmlDevices = (prj) => structureOf(prj).s.devices;

  function readXmlProject(prj, opts = {}) { return unitOf(ctx, prj) ? readNow(prj, opts) : runInUnit(ctx, prj, () => readNow(prj, opts)); }
  function readNow(prj, { shared = false }) {
    const hit = derivedHit(prj);
    alignTodoIds(prj, hit.p.todos);
    return shared ? hit.p : structuredClone(hit.p);
  }

  function xmlProjectBare(prj) {
    openProjects.add(prj);
    const { files, s } = structureOf(prj);
    return projectOf({ id: prj, s: structuredClone(s), archived: readManage(prj).archived === true, projectId: projectIdOfFiles(files), modified: deviceModifiedOf(files) });
  }

  function derivedHit(prj) {
    openProjects.add(prj);
    const { box, files, s } = structureOf(prj);
    const links = linksOf(prj, box, files, s);
    const archived = readManage(prj).archived === true;
    let hit = pristine.get(prj);
    if (hit && hit.files === files && hit.s === s && hit.links === links && hit.archived === archived && hit.cipher === box.cipher) {
      hit.p.todos.forEach((t, i) => { t.id = hit.todoIds[i]; });
    } else {
      const p = projectOf({ id: prj, s: structuredClone(s), links, archived, projectId: projectIdOfFiles(files), modified: deviceModifiedOf(files) });
      hit = { files, s, links, archived, cipher: box.cipher, p, todoIds: p.todos.map((t) => t.id) };
      pristine.delete(prj);
      if (xmlFiles.get(prj)?.view === files) {
        pristine.set(prj, hit);
        while (pristine.size > PRISTINE_MAX) pristine.delete(pristine.keys().next().value);
      }
    }
    return hit;
  }

  function xmlDeviceState(prj, d, model = null, { shared = false, hold = false } = {}) {
    if (!d.appId) return null;
    const { box, files, s: structure } = structureOf(prj);
    const dd = deriveDevice({ files, structure, device: d, model: model ?? (() => modelOf(prj, d)), box, stamp: appStamp(prj, d.pid, d.appId), shared, hold });
    const stored = readJson(stateFile(prj, d.id), box);
    if (!stored && !Object.keys(dd.values).length) return null;
    const { values: _v, valuesSchema: _s, valuesStamp, ...view } = stored ?? {};
    const changedAt = valuesStamp && typeof valuesStamp.at === 'string' && valuesStamp.hash === hashValues(dd.values) ? valuesStamp.at : undefined;
    return { ...view, valuesSchema: VALUES_SCHEMA, values: dd.values, ...(changedAt && { changedAt }) };
  }

  function xmlParts(prj) {
    const sc = unitOf(ctx, prj);
    if (sc?.parts) return sc.parts;
    const box = boxOf(prj);
    const parts = { box, files: filesOf(prj, box), catalog: catalogOf(prj, box) };
    if (sc) sc.parts = parts;
    return parts;
  }

  function deviceAppsMissing(prj) {
    return !xmlParts(prj).catalog.saved();
  }
  function primeDeviceApps(prj) {
    const { box, files, catalog } = xmlParts(prj);
    if (catalog.saved()) return;
    const structure = deriveStructure({ files, catalog, box, shared: true });
    for (const D of xmlDevicesOf({ files, structure, box })) catalog.deviceApp(D);
  }

  return { pristineHeld: (prj) => pristine.has(prj), releasePristine, adoptDerived, deviceAppsMissing, primeDeviceApps, primeDeviceAppsAt, primeXmlFiles, readXmlProject, xmlDeviceState, xmlDevices, xmlFilesEntry, xmlLinks, xmlParts, xmlProjectBare, xmlTree, xmlModelOf: modelOf };
}

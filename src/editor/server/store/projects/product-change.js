import crypto from 'node:crypto';
import path from 'node:path';
import zlib from 'node:zlib';
import { ConvertError, ETS5_SCHEMA, schemaOfXml } from '../../../../shared/knx-convert/src/index.js';
import { liftFailureMessage } from '../../../../shared/core/knxproj-products-lift.js';
import { tidyManufacturer } from '../../../core/product-refs.js';
import { completeCatalog, ETS_RULES, hasAllEntries, mergeApplication, mergeManufacturer, missingLines } from '../../../core/product-merge.js';
import { N_ } from '../../../../shared/core/i18n.js';
import { appIdOfPath } from '../../../../shared/core/share-products.js';
import { hardwareRefs } from '../../../../shared/core/knxproj-write.js';
import { baggagePathsOf } from '../../../../shared/core/knxproj-products.js';
import { isCp437Name } from '../../../../shared/core/knxproj-container.js';
import { chooseMaster, masterInfo, otherMaster } from '../../../../shared/core/knxproj-master.js';
import { parseXml } from '../../../../shared/core/xml.js';
import { normPath } from '../../../../shared/core/zip-path.js';
import { decodeText, rawZipEntry, readZipDirectory, readZipEntry } from '../../knxproj/container.js';
import { bufferSource, entryHead } from '../../knxproj/zip-stream.js';
import { writeZip } from '../../knxproj/zip-write.js';
import { convertKnxprodBuffer } from '../knxprod-schema.js';
import { checkMainThreadLift } from '../main-lift-guard.js';
import { StoreError } from './base.js';
import { late } from './ctx.js';
import { outerChanges, outerNames, readOuter } from './outer-files.js';
import { baggageFilesOf, baggageRefsIn, diskName, FOLDER, isListFile, MASTER_NAME } from './product-folder.js';
import { appSummary } from './product-index.js';
import { applicationStart } from './product-store.js';

const ADDED = 'added';
const KINDS = { hardware: 'Hardware.xml', catalog: 'Catalog.xml', baggages: 'Baggages.xml' };
const MAKER_FILE = /^M-[0-9A-Fa-f]{4}\/./;
const HEAD_BYTES = 16 * 1024;
const LIFT_HERE_MAX = 16 * 1024 * 1024;
const makerOf = (name) => name.slice(0, 6);
const listsOf = (m) => Object.values(KINDS).map((f) => `${m}/${f}`);
const low = (name) => name.toLowerCase();
const both = (map, name, value) => { if (!map.has(low(name))) map.set(low(name), value); map.set(name, value); };
const pick = (map, name) => map.get(name) ?? map.get(low(name));
const ONLY_NEW = { ...ETS_RULES, baggage: () => 'keep', translation: () => 'keep' };
const oldestOf = (index) => Math.min(...index.map((e) => e.schema ?? Infinity));
const changedMeanwhile = () => new StoreError(409, N_('Der Projektkatalog wurde inzwischen geändert – die Änderung an den Produktdaten wurde nicht ausgeführt. Bitte erneut versuchen.'), { code: 'productsChanged' });

function appAttrs(head, whole) {
  const tagIn = (data) => { const at = data && applicationStart(data); return at && /^<ApplicationProgram\s(?:[^>"']|"[^"]*"|'[^']*')*>/.exec(decodeText(at))?.[0]; };
  const tag = tagIn(head) ?? tagIn(whole());
  return tag ? parseXml(tag.replace(/\/?>$/, '/>')).children[0].attrs : {};
}

export function createProductChange(ctx) {
  const { beginProducts, dirOf, folderFiles, primeProducts, productList, productsPending, productStamp, readIndexShared, tidyPlanOf, xmlParts } = late(ctx, 'beginProducts', 'dirOf', 'folderFiles', 'primeProducts', 'productList', 'productsPending', 'productStamp', 'readIndexShared', 'tidyPlanOf', 'xmlParts');

  const listMark = (prj, index) => JSON.stringify(index.map((e) => [e.id, e.schema, e.items?.map((i) => i.id), e.files, productStamp(prj, e.id)]));

  function stageProducts(prj, { index, leaving = [], added = null, appInUse = () => false, plan = null }) {
    const was = listMark(prj, index);
    const stay = index.filter((e) => !leaving.includes(e));
    const disk = folderFiles(prj);
    const source = new Map();
    if (added) for (const e of readZipDirectory(added.buffer)) if (!e.dir) source.set(normPath(e.name), e);
    const brought = new Set([...source.keys()].filter((n) => MAKER_FILE.test(n)).map(makerOf));
    const { box, plan: todo } = plan ?? tidyPlanOf(prj, { stay, leaving, added: added && { pid: ADDED, buffer: added.buffer, apps: added.apps.map((a) => a.id), makers: [...brought] } });
    const lists = added && leaving.length ? tidyPlanOf(prj, { stay, leaving }).plan : todo;
    const puts = new Map();
    const gone = new Set();
    const putText = (name, data) => puts.set(name, { data, crc: zlib.crc32(data) >>> 0, size: data.length });

    const named = new Map(index.map((e) => [e, e.files]));
    const makersIn = (e, files) => new Set([...files.map(makerOf), ...(e.manufacturerId ? [e.manufacturerId] : []), ...(e.makers ?? [])]);
    const left = new Set(stay.flatMap((e) => [...makersIn(e, named.get(e))]));

    if (plan || leaving.length) {
      for (const edits of lists.products.values()) {
        for (const [name, data] of edits) if (data === null) gone.add(name); else putText(name, data);
      }
    }
    const bytesNow = (name) => { if (gone.has(name)) return null; const x = puts.get(name); return x ? x.data ?? x.read() : disk.read(name); };
    const textNow = (name) => { const data = bytesNow(name); return data && decodeText(data); };
    const entryNow = (name) => (gone.has(name) ? null : puts.get(name) ?? disk.entry(name));
    const thereNow = (name) => !gone.has(name) && (puts.has(name) || disk.has(name));
    const refsNow = (name) => (puts.has(name) ? baggageRefsIn(bytesNow(name).toString('latin1')) : disk.refs(name));

    const files = [];
    const renamed = new Map();
    const keptApps = new Set();
    const newApps = new Set();
    const raised = new Map();
    const dropped = new Set();
    const more = new Map();
    const less = new Map();
    const liftedOuter = new Map();
    if (added) {
      takeUp(todo.products.get(ADDED) ?? new Map());
      for (const m of brought) liftRescued(m);
    }

    function takeUp(edits) {
      const contentOf = (e) => readZipEntry(added.buffer, e);
      const take = (name, e) => puts.set(name, { raw: () => rawZipEntry(added.buffer, e), read: () => contentOf(e), cp437: isCp437Name(e), crc: e.crc >>> 0, size: e.size });
      const decisions = new Map();
      const conflicts = [];
      for (const m of brought) {
        const [have, add] = [{}, {}];
        for (const [kind, file] of Object.entries(KINDS)) {
          const name = `${m}/${file}`;
          const e = source.get(name);
          add[kind] = edits.has(name) ? edits.get(name) && decodeText(edits.get(name)) : e ? decodeText(contentOf(e)) : null;
        }
        const haveNow = () => { for (const [kind, file] of Object.entries(KINDS)) have[kind] = left.has(m) ? textNow(`${m}/${file}`) : null; };
        haveNow();
        if (sameSchema(m, have, add)) haveNow();
        const known = left.has(m) && hasAllEntries(have, add);
        const r = known ? mergeManufacturer({ baggages: have.baggages }, { baggages: add.baggages }, { rules: ONLY_NEW }) : mergeManufacturer(have, add);
        conflicts.push(...r.conflicts);
        for (const [kind, file] of Object.entries(KINDS)) {
          const text = r.files[kind];
          if (text == null) continue;
          const name = `${m}/${file}`;
          gone.delete(name);
          if (have[kind] == null && !edits.has(name)) take(name, source.get(name)); else putText(name, Buffer.from(text, 'utf8'));
        }
        const paths = add.baggages == null ? new Map() : baggagePathsOf(m, add.baggages);
        for (const [id, d] of r.baggages) both(decisions, paths.get(id), d);
      }
      if (conflicts.length) {
        const ids = [...new Set(conflicts.map((c) => c.id))];
        throw new StoreError(409, N_('Das Produkt passt nicht zu den Produktdaten im Projekt: gleiche Kennung, aber andere Prüfsumme ({ids}). Es wurde nichts geändert.'), { code: 'productHash', ids }, { ids: ids.slice(0, 3).join(', ') + (ids.length > 3 ? ', …' : '') });
      }
      const there = new Map();
      for (const n of [...named.values()].flat()) both(there, n, n);
      const stays = new Set(stay.flatMap((e) => named.get(e)));
      const revived = new Set();
      for (const [own, e] of source) {
        if (!MAKER_FILE.test(own) || isListFile(own) || !diskName(own)) continue;
        const d = pick(decisions, own);
        const target = d?.action === 'keep' ? d.path : own;
        const name = d?.action === 'keep' ? pick(there, target) ?? target : target;
        if (files.includes(name)) continue;
        files.push(name);
        if (d?.oldPath) both(renamed, pick(there, d.oldPath) ?? d.oldPath, name);
        const old = there.get(name) === name ? entryNow(name) : null;
        if (!old && !appIdOfPath(name)) revived.add(name);
        if (old && (old.crc >>> 0) === (e.crc >>> 0) && old.size === e.size) continue;
        const app = appIdOfPath(name);
        if (old && app && stays.has(name)) {
          const action = mergeApplication(appAttrs(puts.has(name) ? bytesNow(name) : disk.head(name), () => bytesNow(name)), appAttrs(entryHead(bufferSource(added.buffer), e, HEAD_BYTES), () => contentOf(e)), { inUse: appInUse(app) });
          if (action === 'conflict') throw new StoreError(409, N_('Die Applikation {id} steht mit anderem Inhalt schon im Projekt und wird von einem Gerät verwendet. Es wurde nichts geändert.'), { code: 'productAppDiffers', appId: app }, { id: app });
          if (action === 'keep') { keptApps.add(app); continue; }
          newApps.add(app);
        } else if (old && d?.action === 'keep') continue;
        else if (old && stays.has(name) && !(d?.action === 'replace' && !d.oldPath)) {
          throw new StoreError(409, N_('Die Datei „{file}“ steht mit anderem Inhalt schon im Projekt und gehört zu einem anderen Produkt. Es wurde nichts geändert.'), { code: 'productFileDiffers', file: name }, { file: name.split('/').pop() });
        }
        take(name, e);
      }
      shareBaggages(revived);
      const master = source.get(MASTER_NAME);
      if (master && betterMaster(prj, masterInfo(contentOf(master)), disk)) take(MASTER_NAME, master);
    }

    function sameSchema(m, have, add) {
      const of = (texts) => Object.fromEntries(Object.keys(KINDS).filter((k) => texts[k] != null).map((k) => [k, schemaOfXml(texts[k])]));
      const [a, b] = [of(have), of(add)];
      const pairs = Object.keys(b).filter((k) => k in a && a[k] !== b[k]);
      if (!pairs.length) return false;
      const to = Math.max(...Object.values(b));
      if (Object.values(b).some((s) => s !== to) || Object.values(a).some((s) => !(s <= to))) {
        throw new StoreError(409, N_('Die Produktdaten des Herstellers {maker} haben im Projekt ein anderes Schema ({have}) als die aufgenommene Datei ({add}) und lassen sich nicht zusammenführen. Es wurde nichts geändert.'),
          { code: 'productSchemaMixed', maker: m }, { maker: m, have: a[pairs[0]], add: b[pairs[0]] });
      }
      liftMaker(m, Math.min(...Object.values(a)), to);
      return true;
    }
    function liftMaker(m, from, to) {
      const names = [...new Set([...listsOf(m), ...stay.flatMap((e) => named.get(e)).filter((n) => makerOf(n) === m && (appIdOfPath(n) || from < 14))])].filter(thereNow);
      const size = names.reduce((sum, name) => sum + (entryNow(name)?.size ?? 0), 0);
      if (size > LIFT_HERE_MAX) {
        throw new StoreError(409, N_('Die Produktdaten des Herstellers {maker} haben im Projekt noch Schema {from}, die aufgenommene Datei hat Schema {to}. Sie sind mit {mb} MB zu umfangreich, um sie beim Aufnehmen mit anzuheben. Bitte zuerst im Menü des Projekts „Schema anheben …“ ausführen, danach lässt sich das Produkt aufnehmen. Es wurde nichts geändert.'),
          { code: 'productLiftLarge', maker: m }, { maker: m, from, to, mb: Math.round(size / 1024 / 1024) });
      }
      const buffer = writeZip(names.map((name) => ({ name, ...(puts.has(name) ? { data: bytesNow(name) } : { raw: disk.raw(name) }) })));
      checkMainThreadLift(buffer, { file: m, schema: to });
      let r;
      try { r = convertKnxprodBuffer(buffer, to, { dropEmptyBaggages: to > ETS5_SCHEMA }); } catch (e) {
        if (!(e instanceof ConvertError)) throw e;
        const msg = liftFailureMessage(e, to);
        throw new StoreError(409, msg.text, { code: 'productLiftFailed', convertCode: e.code }, msg.params);
      }
      if (Object.keys(r.appIdMap ?? {}).length) {
        throw new StoreError(409, N_('Die Produktdaten des Herstellers {maker} haben im Projekt noch Schema {from}, die aufgenommene Datei hat Schema {to}. Beim Anheben bekommen Applikationen im Projekt neue Kennungen, das geht nicht beim Aufnehmen. Bitte zuerst im Menü des Projekts „Schema anheben …“ ausführen, danach lässt sich das Produkt aufnehmen. Es wurde nichts geändert.'),
          { code: 'productLiftIds', maker: m }, { maker: m, from, to });
      }
      const dir = new Map(readZipDirectory(r.buffer).map((e) => [normPath(e.name), e]));
      for (const f of r.files ?? []) putText(f.name, readZipEntry(r.buffer, dir.get(f.name)));
      for (const n of r.removed ?? []) { puts.delete(n); if (disk.has(n)) gone.add(n); }
      raised.set(m, to);
      for (const n of r.removed ?? []) dropped.add(n);
    }
    function liftRescued(m) {
      const to = Math.max(...listsOf(m).map((n) => (thereNow(n) ? schemaOfXml(textNow(n)) : 0) ?? 0));
      const planned = plan || leaving.length ? todo.outer : new Map();
      const now = new Map([...new Set([...outerNames(box), ...planned.keys()])].filter((n) => MAKER_FILE.test(n) && makerOf(n) === m && n.endsWith('.xml')).map((n) => [n, planned.has(n) ? planned.get(n) : readOuter(box, n)]).filter(([, data]) => data));
      const schemas = [...now.values()].map((data) => schemaOfXml(decodeText(data)));
      if (!schemas.some((x) => x < to) || schemas.some((x) => x === null || x < 14 || x > to) || [...now.keys()].some((n) => !isListFile(n)) || [...now.values()].reduce((sum, data) => sum + data.length, 0) > LIFT_HERE_MAX) return;
      let r;
      try { r = convertKnxprodBuffer(writeZip([...now].map(([name, data]) => ({ name, data }))), to, { dropEmptyBaggages: to > ETS5_SCHEMA }); } catch (e) { if (e instanceof ConvertError) return; throw e; }
      const dir = new Map(readZipDirectory(r.buffer).map((e) => [normPath(e.name), e]));
      for (const f of r.files ?? []) liftedOuter.set(f.name, readZipEntry(r.buffer, dir.get(f.name)));
      for (const n of r.removed ?? []) liftedOuter.set(n, null);
    }
    function shareBaggages(revived) {
      const at = new Map();
      for (const n of [...files, ...[...named.values()].flat()]) both(at, n, n);
      const resolver = (read, refs, there) => {
        const lists = new Map();
        return (name) => {
          const m = makerOf(name);
          if (!lists.has(m)) { const data = read(`${m}/Baggages.xml`); lists.set(m, data && decodeText(data)); }
          return lists.get(m) ? baggageFilesOf(m, refs(name), lists.get(m)).map((p) => pick(at, p)).filter((n) => n && there(n)) : [];
        };
      };
      const filesOfApp = resolver(bytesNow, refsNow, thereNow);
      const filesBefore = resolver(disk.read, disk.refs, disk.has);
      const isApp = (n) => appIdOfPath(n) && thereNow(n);
      const mine = new Set(files.filter(isApp));
      const revivedMakers = new Set([...revived].map(makerOf));
      for (const n of mine) for (const x of filesOfApp(n)) if (!files.includes(x)) files.push(x);
      for (const e of stay) {
        const own = named.get(e).filter(isApp);
        const extra = own.flatMap((n) => (mine.has(n) ? filesOfApp(n) : revivedMakers.has(makerOf(n)) ? filesOfApp(n).filter((x) => revived.has(x)) : []));
        if (extra.length) more.set(e, extra);
        const replaced = own.filter((n) => mine.has(n) && newApps.has(appIdOfPath(n)));
        if (!replaced.length) continue;
        const still = new Set(own.flatMap(filesOfApp));
        less.set(e, new Set(replaced.flatMap(filesBefore).filter((n) => !still.has(n))));
      }
    }

    const namesAfter = new Map(stay.map((e) => [e, [...new Set([...named.get(e).filter((n) => !less.get(e)?.has(n)).map((n) => pick(renamed, n) ?? n), ...(more.get(e) ?? [])])].filter((n) => !dropped.has(n))]));
    const all = [...new Set([...namesAfter.values()].flat().concat(files))];
    if (leaving.length || renamed.size || less.size) {
      const kept = new Set(all);
      for (const n of new Set([...named.values()].flat())) if (!kept.has(n) && disk.has(n)) gone.add(n);
    }
    for (const m of new Set([...less.values()].flatMap((x) => [...x]).filter((n) => gone.has(n)).map(makerOf))) dropListed(m);
    function dropListed(m) {
      const texts = Object.fromEntries(Object.entries(KINDS).map(([kind, file]) => { const text = textNow(`${m}/${file}`); return [kind, text ? [{ text }] : []]; }));
      const [stays, left] = [all, [...gone]].map((names) => new Set(names.map(low)));
      const everything = { has: () => true };
      const [text] = tidyManufacturer(m, texts, { hasApp: () => true, lostApp: () => false, hasFile: (p) => stays.has(low(p)), lostFile: (p) => left.has(low(p)), used: { h2p: everything, products: everything },
        appRefers: (ids) => new Set([...ids].filter(([, lost]) => !lost).map(([id]) => id)) }).baggages;
      const name = `${m}/${KINDS.baggages}`;
      if (text === null) { puts.delete(name); if (disk.has(name)) gone.add(name); } else if (text !== undefined) putText(name, Buffer.from(text, 'utf8'));
    }
    const makersAfter = new Set([...left, ...brought, ...all.map(makerOf)]);
    for (const m of new Set(leaving.flatMap((e) => [...makersIn(e, named.get(e))]))) {
      const own = left.has(m);
      for (const n of listsOf(m)) {
        if (own || (makersAfter.has(m) && puts.has(n))) continue;
        puts.delete(n);
        if (disk.has(n)) gone.add(n);
      }
    }

    function signatureOf(m) {
      const sig = source.get(`${m}.signature`);
      if (!sig) return null;
      const want = new Map([...source].filter(([n]) => MAKER_FILE.test(n) && makerOf(n) === m));
      const have = [...listsOf(m).filter(thereNow), ...all.filter((n) => makerOf(n) === m)];
      if (have.length !== want.size) return null;
      for (const n of have) {
        const [a, b] = [want.get(n), entryNow(n)];
        if (!a || !b || (a.crc >>> 0) !== (b.crc >>> 0) || a.size !== b.size) return null;
      }
      return { bytes: readZipEntry(added.buffer, sig), files: have.map((n) => signedFile(n, want.get(n))) };
    }
    const signedFile = (name, e) => ({ name, size: e.size, sha256: crypto.createHash('sha256').update(readZipEntry(added.buffer, e)).digest('hex'), ...(isCp437Name(e) && { cp437: true }) });
    const signatures = new Map([...new Set([...puts.keys(), ...gone].filter((n) => MAKER_FILE.test(n)).map(makerOf))].map((m) => [m, signatureOf(m)]));

    function save(before = () => {}) {
      const here = new Set(all.map(low));
      const rescued = plan || leaving.length ? [...todo.outer].filter(([name, data]) => data === null || isListFile(name) || !here.has(low(name))) : [];
      const master = puts.get(MASTER_NAME);
      const lists = new Map([...rescued, ...liftedOuter, ...(master ? [[MASTER_NAME, master.read()]] : [])]);
      before();
      const outer = outerChanges(box, lists);
      if (puts.size || gone.size || outer.length) {
        const batch = beginProducts(prj, { convert: !index.length });
        try {
          if (listMark(prj, readIndexShared(prj)) !== was) throw changedMeanwhile();
          for (const [name, x] of puts) if (name !== MASTER_NAME) batch.put(name, { ...(x.data ? { data: x.data } : { raw: x.raw }), cp437: !!x.cp437 });
          for (const name of gone) batch.remove(name);
          for (const [m, sig] of signatures) if (sig) batch.signature(m, sig.bytes, sig.files);
          for (const f of outer) batch.restore(f.rel, f.bytes);
          touch(prj, batch.places());
          batch.commit();
        } catch (e) { batch.discard(); throw e; }
        primeProducts(prj, readNow());
        refreshDevices([...puts.keys()]);
      }
      if (oldestOf(index) !== oldestOf(productList(prj))) ctx.refreshSummary?.(prj);
      if (productsPending(prj)) ctx.historyClear?.(prj, 'replaced');
    }
    function refreshDevices(names) {
      const apps = new Set(names.map(appIdOfPath).filter(Boolean));
      if (!apps.size || !ctx.refreshFacts) return;
      try {
        const ids = ctx.xmlDevices(prj).filter((d) => apps.has(d.appId)).map((d) => d.id);
        if (ids.length) ctx.refreshFacts(prj, ids);
      } catch { }
    }
    function readNow() {
      return new Map((added?.apps ?? []).map((app) => [files.find((n) => appIdOfPath(n) === app.id), app]).filter(([n]) => puts.get(n)?.raw).map(([n, app]) => [n, { stamp: `${puts.get(n).crc.toString(16)}/${puts.get(n).size}`, ...appSummary(app, added.schema) }]));
    }
    return { save };
  }
  function touch(prj, rels) {
    const root = path.join(dirOf(prj), FOLDER);
    for (const rel of rels) ctx.historyTouchFile?.(prj, path.join(root, ...rel.split('/')));
  }

  function stageLines(prj, { index, buffer, apps, item = null, appId = null, same = new Set(), inUse = false }) {
    const own = new Set(index.flatMap((e) => e.apps.map((a) => a.id)));
    const whole = !item && !appId;
    if (whole ? !apps.some((id) => own.has(id)) || (!inUse && !apps.every((id) => own.has(id))) : appId && !own.has(appId)) return null;
    const was = listMark(prj, index);
    const disk = folderFiles(prj);
    const source = new Map(readZipDirectory(buffer).filter((e) => !e.dir).map((e) => [normPath(e.name), e]));
    const puts = new Map();
    const items = [];
    const skipped = [];
    for (const m of new Set([...source.keys()].filter((n) => MAKER_FILE.test(n)).map(makerOf))) {
      const textsOf = (read) => Object.fromEntries(['hardware', 'catalog'].map((kind) => { const data = read(`${m}/${KINDS[kind]}`); return [kind, data ? decodeText(data) : null]; }));
      const have = textsOf((name) => (disk.has(name) ? disk.read(name) : null));
      const add = textsOf((name) => (source.has(name) ? readZipEntry(buffer, source.get(name)) : null));
      if (add.catalog === null) continue;
      const programs = appId && !item ? new Set(hardwareRefs(add.hardware ?? '<KNX/>').filter((x) => x.appId === appId).map((x) => x.hp)) : null;
      const r = missingLines(have, add, { hasApp: (id) => own.has(id), sameApp: (id) => same.has(id), wants: (a) => (item ? a.Id === item : !programs || programs.has(a.Hardware2ProgramRefId)) });
      if (!r) { if (whole) return null; continue; }
      if (r.differs.length || (r.fresh.length && !inUse)) return null;
      skipped.push(...r.fresh);
      if (!r.missing.length) continue;
      items.push(...r.missing);
      puts.set(`${m}/${KINDS.catalog}`, Buffer.from(completeCatalog(have.catalog, add.catalog, r.missing), 'utf8'));
    }
    if (!puts.size) return null;
    return {
      items,
      skipped,
      save(before = () => {}) {
        before();
        const batch = beginProducts(prj, { convert: false });
        try {
          if (listMark(prj, readIndexShared(prj)) !== was) throw changedMeanwhile();
          for (const [name, data] of puts) batch.put(name, { data });
          touch(prj, batch.places());
          batch.commit();
        } catch (e) { batch.discard(); throw e; }
        if (productsPending(prj)) ctx.historyClear?.(prj, 'replaced');
      },
    };
  }

  function betterMaster(prj, neu, disk) {
    if (!neu) return false;
    if (!disk.has(MASTER_NAME)) return true;
    const have = masterInfo(disk.read(MASTER_NAME));
    if (!have) return false;
    const list = [{ info: have }, { info: neu }];
    const schema = schemaOfXml(xmlParts(prj).files.installations[0]?.text) ?? have.schema;
    return (chooseMaster(list, schema) ?? otherMaster(list, schema)).info === neu;
  }

  function sameApps(prj, index, buffer) {
    const known = new Set(index.flatMap((e) => e.files));
    const disk = folderFiles(prj);
    return new Set(readZipDirectory(buffer).filter((e) => { const name = normPath(e.name); const old = appIdOfPath(name) && known.has(name) && disk.entry(name); return old && (old.crc >>> 0) === (e.crc >>> 0) && old.size === e.size; }).map((e) => appIdOfPath(normPath(e.name))));
  }

  function bringsNothing(prj, { index, added }) {
    const disk = folderFiles(prj);
    const source = new Map(readZipDirectory(added.buffer).filter((e) => !e.dir && MAKER_FILE.test(normPath(e.name))).map((e) => [normPath(e.name), e]));
    const edits = tidyPlanOf(prj, { stay: index, added: { pid: ADDED, buffer: added.buffer, apps: added.apps.map((a) => a.id), makers: [...new Set([...source.keys()].map(makerOf))] } }).plan.products.get(ADDED) ?? new Map();
    const known = new Set(index.flatMap((e) => e.files));
    for (const [name, e] of source) {
      if (isListFile(name)) continue;
      const old = known.has(name) && disk.entry(name);
      if (!old || (old.crc >>> 0) !== (e.crc >>> 0) || old.size !== e.size) return false;
    }
    return [...new Set([...source.keys()].map(makerOf))].every((m) => {
      const [have, add] = [{}, {}];
      for (const [kind, file] of Object.entries(KINDS)) {
        const name = `${m}/${file}`;
        const own = disk.read(name);
        have[kind] = own && decodeText(own);
        add[kind] = edits.has(name) ? edits.get(name) && decodeText(edits.get(name)) : source.has(name) ? decodeText(readZipEntry(added.buffer, source.get(name))) : null;
      }
      if (Object.keys(KINDS).some((k) => have[k] != null && add[k] != null && schemaOfXml(have[k]) !== schemaOfXml(add[k]))) return false;
      const r = mergeManufacturer(have, add);
      return !r.conflicts.length && Object.values(r.files).every((x) => x == null);
    });
  }

  return { bringsNothing, sameApps, stageLines, stageProducts };
}

import fs from 'node:fs';
import path from 'node:path';
import { isCp437Name } from '../../../../shared/core/knxproj-container.js';
import { entryName } from '../../../../shared/core/meta.js';
import { ETS5_SCHEMA, SCHEMA_MIN_PRODUCT } from '../../../../shared/core/schema-caps.js';
import { N_ } from '../../../../shared/core/i18n.js';
import { appIdOfPath } from '../../../../shared/core/share-products.js';
import { schemaOfXml } from '../../../../shared/knx-convert/src/index.js';
import { writeZip } from '../../knxproj/zip-write.js';
import { liftApplications } from '../knxprod-lift-parts.js';
import { addKnownApplication, applicationInfo, headText } from '../knxprod-schema.js';
import { StoreError } from './base.js';
import { late } from './ctx.js';
import { FOLDER, signedName } from './product-folder.js';
import { diskName } from '../../../../shared/server/product-places.js';
import { applicationStart } from './product-store.js';

const LISTS = ['Baggages.xml', 'Catalog.xml', 'Hardware.xml'];
const MAKER = /^M-[0-9A-Fa-f]{4}$/;
const XML = /^M-[0-9A-Fa-f]{4}\/[^/]+\.xml$/i;
const HASH_SCHEMA = 14;
const makerOf = (name) => name.slice(0, 6);

export const entriesBehind = (index, schema) => (index ?? []).some((e) => Number.isInteger(e?.schema) && e.schema < schema && e.schema >= SCHEMA_MIN_PRODUCT);

export function createProductRaise(ctx) {
  const { dirOf, folderFiles, readIndexShared } = late(ctx, 'dirOf', 'folderFiles', 'readIndexShared');
  const makersOf = (e, files) => [...new Set([...files.map(makerOf), e.manufacturerId, ...(Array.isArray(e.makers) ? e.makers : [])])].filter((m) => MAKER.test(m ?? ''));

  function readingFor(index, disk, name, read) {
    try { return read(); } catch (e) {
      if (e instanceof StoreError || (e?.code && e.code !== 'productDamaged')) throw e;
      const owner = index.find((x) => x.files.includes(name)) ?? index.find((x) => makersOf(x, []).includes(makerOf(name)));
      throw new StoreError(409, N_('Die Produktdatei „{file}“ im Projektkatalog ist nicht lesbar – das Schema wurde nicht angehoben.'), { code: 'productUnreadable' }, { file: entryName(owner) || name });
    }
  }
  function infoOf(disk, name) {
    const head = disk.head(name);
    const text = headText(head);
    const schema = schemaOfXml(text);
    const info = applicationInfo(text);
    if (info || schema === null || !appIdOfPath(name)) return { name, schema, ...info };
    const start = applicationStart(disk.read(name));
    return { name, schema, ...((start && applicationInfo(headText(start))) ?? { unknown: true }) };
  }
  function survey(disk, index) {
    const named = new Map(index.map((e) => [e, e.files]));
    const makers = new Map();
    for (const [e, files] of named) {
      for (const m of makersOf(e, files)) if (!makers.has(m)) makers.set(m, new Set(LISTS.map((n) => `${m}/${n}`)));
      for (const n of files) makers.get(makerOf(n))?.add(n);
    }
    for (const [m, names] of makers) {
      const all = [...names].filter(disk.has);
      const xml = all.filter((n) => XML.test(n)).map((name) => readingFor(index, disk, name, () => infoOf(disk, name))).filter((x) => x.schema !== null);
      makers.set(m, { xml, others: all.filter((n) => !XML.test(n)) });
    }
    return { makers, named };
  }
  function productsBehind(prj, schema, index = null) {
    const list = index ?? readIndexShared(prj);
    return entriesBehind(list, schema) || [...survey(folderFiles(prj), list).makers.values()].some((m) => m.xml.some((x) => x.schema < schema && x.schema >= SCHEMA_MIN_PRODUCT));
  }

  async function raiseFolders(prj, { index, to, run }) {
    const dir = dirOf(prj);
    const disk = folderFiles(prj);
    const { makers, named } = survey(disk, index);
    const relOf = (file) => path.relative(dir, file).split(path.sep).join('/');
    const works = [];
    let kept = 0;
    for (const [maker, { xml, others }] of makers) {
      const mine = xml.filter((x) => x.schema <= to);
      const oldest = Math.min(to, ...mine.map((x) => x.schema));
      const apps = mine.filter((x) => x.id);
      for (const a of apps) if (!run.appLoc.has(a.id)) { const e = disk.entry(a.name); run.appLoc.set(a.id, { file: e.file, name: e.name }); }
      const lost = oldest < to && mine.find((x) => x.unknown);
      if (lost) throw new StoreError(409, N_('In der Datei „{file}“ der Produktdaten ist keine Applikation zu erkennen. Das Schema lässt sich damit nicht anheben, es wurde nichts geändert.'), { code: 'productAppUnknown' }, { file: lost.name });
      const tooOld = oldest < SCHEMA_MIN_PRODUCT;
      if (tooOld) run.tooOld(oldest);
      if (tooOld) kept += mine.filter((x) => x.schema < SCHEMA_MIN_PRODUCT).length;
      if (tooOld || oldest === to) for (const a of apps) addKnownApplication(run.known, { oldId: a.id, id: a.id, hash: a.hash, fromHash: a.hash });
      else works.push({ maker, apps, rest: mine.filter((x) => !x.id).map((x) => x.name), others, oldest });
    }
    const total = works.reduce((n, w) => n + w.apps.length + w.rest.length, 0);
    let done = 0;
    const step = (n = 0) => { done += n; run.step(done, total); };
    step();
    const source = (w) => ({ file: w.maker, schema: w.oldest, readable: () => { try { for (const n of [...w.rest, ...w.apps.map((a) => a.name)]) disk.read(n); return true; } catch { return false; } } });
    for (const w of works) {
      w.file = run.outFor('zip');
      fs.writeFileSync(w.file, writeZip([...w.rest, ...(w.oldest < HASH_SCHEMA ? w.others : [])].map((name) => ({ name, raw: readingFor(index, disk, name, () => disk.raw(name)), ...(isCp437Name(disk.entry(name)) && { cp437: true }) }))));
      w.lifted = await liftApplications({
        plan: { apps: w.apps, staged: w.oldest < ETS5_SCHEMA }, file: w.file, fileOf: (a) => disk.entry(a.name).file, to, known: run.known, exec: (job) => run.exec(job, source(w)), outFor: run.outFor, beforeJob: run.pause,
        wantFacts: (a) => run.needApps.has(a.id),
        onMeta: (a, meta) => { if (meta.facts) run.factsByApp.set(a.id, meta.facts); step(1); },
      });
    }
    const changed = new Set();
    for (const w of works) {
      await run.pause();
      const r = await run.exec({ kind: 'maker', file: w.file, to, apps: w.apps.map((a) => ({ name: a.name, lifted: w.lifted.get(a.name) ?? null })), known: run.known, ownIds: w.apps.map((a) => a.id), out: run.outFor('d'), dropEmptyBaggages: to > ETS5_SCHEMA }, source(w));
      fs.rmSync(w.file, { force: true });
      step(w.rest.length);
      if (!r.changed) continue;
      changed.add(w.maker);
      run.note(r);
      for (const { name, was, file } of r.puts) {
        const rel = `${FOLDER}/${diskName(name)}`;
        run.stageFile(rel, file);
        if (was !== undefined && was !== name) run.drop(relOf(disk.entry(was).file));
      }
      for (const name of r.gone) run.drop(relOf(disk.entry(name).file));
      for (const n of [`${w.maker}.signature`, signedName(w.maker)]) if (fs.existsSync(path.join(dir, FOLDER, n))) run.drop(`${FOLDER}/${n}`);
    }
    return { kept, rewritten: index.filter((e) => makersOf(e, named.get(e)).some((m) => changed.has(m))).length };
  }

  return { productsBehind, raiseFolders };
}

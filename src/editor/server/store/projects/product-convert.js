import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { setImmediate as nextTurn, setTimeout as sleep } from 'node:timers/promises';
import { N_ } from '../../../../shared/core/i18n.js';
import { schemaOfXml } from '../../../../shared/knx-convert/src/index.js';
import { cp437Reading, isCp437Name } from '../../../../shared/core/knxproj-container.js';
import { chooseMaster, masterInfo, otherMaster } from '../../../../shared/core/knxproj-master.js';
import { appIdOfPath } from '../../../../shared/core/share-products.js';
import { child, mergeXmlTree, parseXml } from '../../../../shared/core/xml.js';
import { writeXml } from '../../../../shared/core/xml-write.js';
import { entryName } from '../../../../shared/core/meta.js';
import { normPath } from '../../../../shared/core/zip-path.js';
import { applyUserFileEdits, ATTACHMENT_DIR, hasEdits, normalizeEdits, userFilesOfXml } from '../../../../shared/core/project-attachments.js';
import { renameSync } from '../../fs-retry.js';
import { decodeText, readZipDirectory, readZipEntry } from '../../knxproj/container.js';
import { healCandidates, missingBaggages, zipNames } from '../../knxproj/zip-names-heal.js';
import { createRefScan } from '../../knxproj/products.js';
import { entryHead, fileSource, inflateChunks, rawEntry } from '../../knxproj/zip-stream.js';
import { skipRel, walk } from '../snapshot-common.js';
import { StoreError } from './base.js';
import { late } from './ctx.js';
import { dropDerived, readDerivedFile, READER_VERSION, writeDerivedFile } from './derive.js';
import { flushDeferred } from './deferred.js';
import { projectIdOfFiles, readXmlFiles } from './derive.js';
import { isEntry, rawPath, readBytes, readJson, sealFor, syncDir } from './io.js';
import { hardwareOfItem, productKey } from './product-index.js';
import { outerChanges } from './outer-files.js';
import { FIXED_NAMES, namesInXml, onDisk, unnamedNote } from './project-names.js';
import { isListFile, MASTER_NAME, statIf } from './product-folder.js';
import { diskName, FOLDER, isLegacy, isOuterRel, PROJECT_DIR, tryFolder } from '../../../../shared/server/product-places.js';

const ATTACHED = 'attachments';
const MARK_FILE = 'products-folder.json';
const MARK_KEY = { kind: 'products-folder', v: 1, reader: READER_VERSION };
const MAKER_FILE = /^M-[0-9A-Fa-f]{4}\/./;
const SIGNATURE = /^(M-[0-9A-Fa-f]{4})\.signature$/;
const IO = /^E[A-Z0-9]+$/;
const FULL = new Set(['ENOSPC', 'EDQUOT']);
const LATER = new Set(['workBusy', 'productsBusy', 'productsChanged', 'productsUnreadable', 'projectIndexUnreadable']);
const RESERVE = 64 * 1024 * 1024;
const PER_FILE = 8 * 1024;
const HEAD = 16 * 1024;
const EXPORT_WAIT_MS = 30000;
const MB = 1024 * 1024;

const makerOf = (name) => name.slice(0, 6);
const isApp = (name) => !!appIdOfPath(name);
const sameContent = (a, b) => (a.crc >>> 0) === (b.crc >>> 0) && a.size === b.size;
const trouble = (failed) => Object.assign(new Error(failed.code), { failed });
const stateOf = (file) => { const st = statIf(file); return st && `${st.size}/${st.mtimeMs}/${st.ctimeMs}`; };
const withFile = (file, fn) => { const src = fileSource(file); try { return fn(src); } finally { src.close(); } };

async function inspect({ file, entry }, app) {
  const src = fileSource(file);
  try {
    const hash = crypto.createHash('sha256');
    const scan = app ? createRefScan() : null;
    let [size, crc] = [0, 0];
    await inflateChunks(src, entry, (c) => { hash.update(c); size += c.length; crc = zlib.crc32(c, crc) >>> 0; scan?.add(c); });
    return size === entry.size && crc === (entry.crc >>> 0) ? { sha: hash.digest('hex'), refs: scan?.refs ?? null } : null;
  } catch (e) { if (IO.test(e?.code ?? '')) throw e; return null; } finally { src.close(); }
}

export function createProductConvert(ctx) {
  const { exporting } = ctx;
  const { acquireWork, beginProducts, boxOf, closeCheckpoint, createBackupHeld, dirOf, makeCheckpoint, noteDerivedFrom, readIndex, readIndexShared, productsDrop, productsGuard, warmProducts, xmlParts, xmlProjectBare } = late(ctx,
    'acquireWork', 'beginProducts', 'boxOf', 'closeCheckpoint', 'createBackupHeld', 'dirOf', 'makeCheckpoint', 'noteDerivedFrom', 'readIndex', 'readIndexShared', 'productsDrop', 'productsGuard', 'warmProducts', 'xmlParts', 'xmlProjectBare');

  const productFile = (prj, pid) => path.join(dirOf(prj), 'catalog', `${pid}.knxprod`);
  const filesState = (prj, index) => index.filter(isEntry).map((e) => `${e.id}@${stateOf(productFile(prj, e.id)) ?? '-'}`).join('|');
  const keyOf = (state) => crypto.createHash('sha1').update(state).digest('hex');
  const damageKey = (prj) => keyOf(filesState(prj, readIndexShared(prj)));
  const mark = (prj, value) => { try { writeDerivedFile(boxOf(prj), MARK_FILE, MARK_KEY, value); } catch { } };

  const REST = [`${FOLDER}/project.tmp`, `${FOLDER}/outer`, `${FOLDER}/import.json`, `${FOLDER}/import.bak.json`, `${FOLDER}/encrypted`, 'catalog', 'catalog.json', 'catalog.bak.json', ATTACHED, `${ATTACHED}.json`, `${ATTACHED}.bak.json`];
  const leftovers = (dir) => REST.map((rel) => path.join(dir, ...rel.split('/'))).filter((f) => fs.existsSync(f));
  function convertNeeded(prj) {
    const dir = dirOf(prj);
    if (!isLegacy(dir) && !leftovers(dir).length) return false;
    const damaged = readDerivedFile(boxOf(prj), MARK_FILE, MARK_KEY)?.damaged;
    return !damaged || damaged !== damageKey(prj);
  }

  function survey(prj, index) {
    const names = new Map();
    const products = index.filter(isEntry).map((item) => {
      const file = productFile(prj, item.id);
      const p = { item, file, own: new Map(), master: null, signatures: new Map(), size: statIf(file)?.size ?? null };
      if (p.size === null) return p;
      let list;
      try { list = withFile(file, (src) => readZipDirectory(src)); } catch (e) { if (IO.test(e?.code ?? '')) throw e; }
      if (!list) throw trouble({ code: 'damaged', product: nameOf(item) });
      for (const entry of list) {
        if (entry.dir) continue;
        const name = normPath(entry.name);
        const at = { file, entry, product: p };
        if (name === MASTER_NAME) p.master ??= at;
        else if (SIGNATURE.test(name)) p.signatures.set(name.slice(0, 6), at);
        else if (MAKER_FILE.test(name) && !p.own.has(name)) {
          p.own.set(name, entry);
          (names.get(name) ?? names.set(name, []).get(name)).push(at);
        }
      }
      return p;
    });
    checkNames(names);
    return { products, names };
  }
  const nameOf = (item) => String(entryName(item));
  function checkNames(names) {
    for (const [name, list] of names) if (!diskName(name)) throw trouble({ code: 'name', product: nameOf(list[0].product.item), file: name });
  }

  function checkSpace(dir, { products, names }) {
    const stand = walk(dir).filter((rel) => !skipRel(rel)).reduce((n, rel) => n + (statIf(path.join(dir, ...rel.split('/')))?.size ?? 0), 0);
    const mixed = [...names].filter(([name, list]) => isListFile(name) && list.length > 1).reduce((n, [, list]) => n + list.reduce((x, y) => x + y.entry.size, 0), 0);
    const need = stand + products.reduce((n, p) => n + (p.size ?? 0), 0) + Math.min(mixed, 256 * MB) + names.size * PER_FILE + RESERVE;
    let st = null;
    try { st = fs.statfsSync(dir); } catch { }
    if (!st?.blocks) return;
    const free = st.bavail * st.bsize;
    if (free < need) throw trouble({ code: 'space', mb: Math.ceil((need - free) / MB) });
  }

  const damagedAt = (at, name) => trouble({ code: 'damaged', product: nameOf(at.product.item), file: name });
  const readAt = ({ file, entry }) => withFile(file, (src) => readZipEntry(src, entry));
  async function mergeLists(name, list, unit) {
    let doc = null;
    for (const at of list) {
      try { unit(() => { const next = child(parseXml(decodeText(readAt(at))), 'KNX'); if (doc) mergeXmlTree(doc, next); else doc = next; }); } catch (e) { if (IO.test(e?.code ?? '')) throw e; throw damagedAt(at, name); }
      await nextTurn();
    }
    return unit(() => Buffer.from(writeXml(doc), 'utf8'));
  }
  async function valid(name, list, unit) {
    const first = list[0];
    const same = list.filter((x) => sameContent(x.entry, first.entry));
    if (isListFile(name) && same.length < list.length) {
      const data = await mergeLists(name, list, unit);
      return { at: null, data, crc: zlib.crc32(data) >>> 0, size: data.length, sha: null, refs: null };
    }
    for (const at of same) {
      const r = await inspect(at, isApp(name));
      if (r) return { at, data: null, crc: first.entry.crc >>> 0, size: first.entry.size, ...r };
    }
    throw damagedAt(first, name);
  }

  async function masterOf(prj, own, products) {
    const list = [];
    for (const p of products) {
      if (!p.master || list.some((x) => sameContent(x.at.entry, p.master.entry))) continue;
      let info = null;
      try { info = masterInfo(decodeText(withFile(p.file, (src) => entryHead(src, p.master.entry, HEAD))).slice(0, 6000)); } catch (e) { if (IO.test(e?.code ?? '')) throw e; }
      list.push({ at: p.master, info });
    }
    if (!list.length) return null;
    const schema = schemaOfXml(xmlParts(prj).files.installations[0]?.text) ?? null;
    const have = own && masterInfo(own);
    const best = (s) => chooseMaster(list, s) ?? null;
    let pick;
    if (own && (schema === null || have?.schema === schema)) { const x = best(have?.schema); pick = x && x.info.version > have.version ? x : null; } else pick = best(schema) ?? otherMaster(list, schema) ?? (own ? null : list[0]);
    if (!pick || (own && sameContent(pick.at.entry, { crc: zlib.crc32(own), size: own.length }))) return null;
    if (!await inspect(pick.at, false)) throw damagedAt(pick.at, MASTER_NAME);
    return pick.at;
  }

  async function signaturesOf(products, valids, outer) {
    const out = new Map();
    for (const p of products) {
      for (const [m, at] of p.signatures) {
        if (out.has(m)) continue;
        const own = [...p.own].filter(([n]) => makerOf(n) === m);
        const now = new Set([...valids.keys(), ...outer.map((o) => o.name).filter((n) => MAKER_FILE.test(n))].filter((n) => makerOf(n) === m));
        if (!own.length || own.length !== now.size) continue;
        const files = [];
        for (const [name, entry] of own) {
          const v = valids.get(name);
          if (!v || v.data || !sameContent(entry, v)) break;
          const sha = v.at.file === p.file ? v.sha : (await inspect({ file: p.file, entry }, false))?.sha;
          if (sha !== v.sha) break;
          files.push({ name, size: entry.size, sha256: sha, ...(isCp437Name(entry) && { cp437: true }) });
        }
        if (files.length !== own.length) continue;
        try { out.set(m, { bytes: readAt(at), files }); } catch (e) { if (IO.test(e?.code ?? '')) throw e; }
      }
    }
    return out;
  }

  function signedBefore(info, nameOfOld, valids, outer) {
    const shas = new Map();
    for (const o of outer) if (MAKER_FILE.test(o.name)) shas.set(o.name, () => crypto.createHash('sha256').update(o.read()).digest('hex'));
    for (const [n, v] of valids) shas.set(n, () => v.sha ?? crypto.createHash('sha256').update(v.data).digest('hex'));
    const list = (info?.manifest ?? []).filter((m) => typeof m?.name === 'string' && MAKER_FILE.test(m.name)).map((m) => ({ ...nameOfOld(m.name), size: m.size, sha256: m.sha256 }));
    const makers = [...new Set(list.map((f) => makerOf(f.name)))];
    return makers.map((m) => [m, list.filter((f) => makerOf(f.name) === m)])
      .filter(([m, files]) => files.length === [...shas.keys()].filter((n) => makerOf(n) === m).length && files.every((f) => f.sha256 && shas.get(f.name)?.() === f.sha256))
      .map(([m, files]) => [m, files.map(({ name, size, sha256, cp437 }) => ({ name, size, sha256, ...(cp437 && { cp437 }) }))]);
  }

  const TMP = /\.(tmp|seal-tmp|clear-tmp)$/;
  const OLD_WRAP = /^%~[0-9a-f]{32}\.zip$/;
  function oldFiles(dir, sub) {
    const root = path.join(dir, FOLDER, sub);
    try {
      return fs.readdirSync(root, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => { const file = path.join(e.parentPath, e.name); return { rel: path.relative(root, file).split(path.sep).join('/'), file }; });
    } catch (e) { if (e?.code === 'ENOENT' || e?.code === 'ENOTDIR') return []; throw e; }
  }
  function oldOuter(box) {
    return oldFiles(box.dir, 'outer').filter((f) => !TMP.test(f.rel)).map((f) => {
      if (OLD_WRAP.test(f.rel)) {
        const bytes = readBytes(box, f.file);
        try {
          const [e, more] = readZipDirectory(bytes);
          if (e && !more) return { name: e.name, read: () => readZipEntry(bytes, e) };
        } catch { }
      }
      return { name: f.rel, read: () => readBytes(box, f.file) };
    });
  }

  function copyRaw(prj, dir, box, batch, masterBytes, outer, info) {
    flushDeferred(dir);
    closeCheckpoint(prj);
    const pid = projectIdOfFiles(readXmlFiles(box));
    if (!pid) throw trouble({ code: 'io', detail: 'projectId' });
    const state = projectState(dir);
    const xmls = oldFiles(dir, 'project').map((f) => f.rel);
    const names = [...FIXED_NAMES, ...FIXED_NAMES.filter((n) => n.endsWith('.xml') && xmls.includes(onDisk(box, n))).flatMap((n) => namesInXml(decodeText(readBytes(box, rawPath(box, `project/${n}`)))))];
    const asInXml = xmlName(names);
    const { files: attached, xml, lost } = foldAttachments(dir, box);
    const named = new Set([...names, ...(xml ? namesInXml(xml) : [])].map((n) => onDisk(box, n)));
    const unnamed = [];
    const known = new Map([...names, ...(info?.manifest ?? []).filter((m) => m?.in === 'project').map((m) => m.name)].map((n) => [box.cipher ? onDisk(box, n) : n, n]));
    for (const f of oldFiles(dir, 'project')) {
      if (TMP.test(f.rel)) continue;
      const name = known.get(f.rel) ?? (box.cipher ? null : f.rel);
      const at = name === null ? f.rel : onDisk(box, asInXml(name));
      if (attached.has(at)) continue;
      batch.restore(`${FOLDER}/${pid}/${at}`, fs.readFileSync(f.file));
      if (!named.has(at)) unnamed.push(name ?? f.rel);
    }
    for (const [at, bytes] of attached) if (bytes) batch.restore(`${FOLDER}/${pid}/${at}`, bytes);
    const next = { ...box, layout: 'new', project: pid };
    const put = (name, data, cp437) => { for (const f of outerChanges(next, new Map([[name, data]]), { cp437 })) batch.restore(f.rel, f.bytes); };
    for (const o of outer) put(o.name, o.name === MASTER_NAME && masterBytes ? masterBytes : o.read(), o.cp437);
    if (masterBytes && !outer.some((o) => o.name === MASTER_NAME)) put(MASTER_NAME, masterBytes);
    return { pid, state, lost, unnamed };
  }
  function foldAttachments(dir, box) {
    const edits = normalizeEdits(readJson(path.join(dir, `${ATTACHED}.json`), box));
    const at = (name) => onDisk(box, `${ATTACHMENT_DIR}${name}`);
    const stored = (a) => { const file = path.join(dir, ATTACHED, a.file ?? ''); return /^[0-9a-f]{16}$/.test(a.file ?? '') && statIf(file) ? fs.readFileSync(file) : null; };
    if (!hasEdits(edits)) return { files: new Map(), xml: null, lost: [] };
    const all = edits.added.map((a) => ({ ...a, bytes: stored(a) }));
    const added = all.filter((a) => a.bytes);
    const gone = all.filter((a) => !a.bytes).map((a) => a.name);
    const removed = edits.removed.filter((n) => !gone.some((x) => x.toLowerCase() === n));
    const file = rawPath(box, 'project/project.xml');
    const doc = parseXml(decodeText(readBytes(box, file)));
    const old = new Map(userFilesOfXml(doc).map((u) => [u.Filename.toLowerCase(), u.Filename]));
    const orphans = edits.comments.filter((c) => !old.has(c.name.toLowerCase()) && !statIf(rawPath(box, `project/${ATTACHMENT_DIR}${c.name}`)));
    const changed = applyUserFileEdits(child(child(doc, 'KNX'), 'Project'), { added, removed, comments: edits.comments.filter((c) => !orphans.includes(c)) });
    const xml = changed ? writeXml(child(doc, 'KNX')) : null;
    const files = new Map([
      ...(changed ? [[onDisk(box, 'project.xml'), sealFor(box, Buffer.from(xml, 'utf8'))]] : []),
      ...removed.filter((n) => old.has(n)).map((n) => [at(old.get(n)), null]),
      ...added.map((a) => [at(old.get(a.name.toLowerCase()) ?? a.name), a.bytes]),
    ]);
    return { files, xml, lost: [...gone, ...orphans.map((c) => c.name)] };
  }
  const xmlName = (names) => {
    const exact = new Set(names);
    const lower = new Map(names.map((n) => [n.toLowerCase(), n]));
    return (name) => (exact.has(name) ? name : lower.get(name.toLowerCase()) ?? lower.get(cp437Reading(name)?.toLowerCase()) ?? name);
  };
  const projectState = (dir) => oldFiles(dir, 'project').map((f) => `${f.rel}:${stateOf(f.file)}`).join('|');

  const derivedOf = (index) => new Map(index.filter((e) => isEntry(e) && e.derivedFrom).flatMap((e) => [...(e.apps ?? []).map((a) => a.id), ...(e.items ?? []).filter((i) => !i.appId).map((i) => hardwareOfItem(i.id))]
    .map((id) => [productKey(id), e.derivedFrom])));

  function clearNew(prj, dir) {
    productsDrop(prj);
    const top = path.join(dir, FOLDER);
    for (const n of fs.readdirSync(top)) if (PROJECT_DIR.test(n) || /^M-[0-9A-Fa-f]{4}(\.|$)/.test(n) || isOuterRel(n)) fs.rmSync(path.join(top, n), { recursive: true, force: true });
  }
  async function backupAndSwitch(prj, dir, { pid, from, log }) {
    const top = path.join(dir, FOLDER);
    let lock = null;
    try {
      try { productsGuard(prj); } catch (e) { throw trouble({ code: 'io', detail: e.params?.detail ?? e.message }); }
      tryFolder(dir, pid);
      forgetOld(prj);
      lock = acquireWork(dir, 'products');
      await warmProducts(prj);
      noteDerivedFrom(prj, from);
      await nextTurn();
      xmlProjectBare(prj);
      await nextTurn();
      lock.check();
      lock.release();
      lock = null;
      ctx.repairProducts(prj, { log });
      lock = acquireWork(dir, 'products');
      await createBackupHeld(prj, boxOf(prj), { kind: 'backup', auto: true, checked: true });
      lock.check();
      renameSync(path.join(top, 'project'), path.join(top, 'project.tmp'));
    } catch (e) {
      try {
        lock ??= acquireWork(dir, 'products');
        lock.check();
        clearNew(prj, dir);
      } catch { }
      tryFolder(dir, null);
      forgetOld(prj);
      throw e;
    } finally { tryFolder(dir, null); lock?.release(); }
    try { syncDir(top); } catch { return; }
    sweep(dir);
  }
  const sweep = (dir) => { for (const f of leftovers(dir)) try { fs.rmSync(f, { recursive: true, force: true, maxRetries: 3 }); } catch { } };

  const exportRuns = (prj) => (exporting.get(prj) ?? 0) > 0;
  async function exportsDone(prj, stop) {
    const end = performance.now() + EXPORT_WAIT_MS;
    while (exportRuns(prj)) { if (stop() || performance.now() > end) return false; await sleep(100); }
    return true;
  }
  const forgetOld = (prj) => {
    for (const c of [ctx.rawCache, ctx.infoCache, ctx.xmlFiles]) c?.delete(prj);
    try { dropDerived(dirOf(prj)); } catch { }
  };

  async function convertRun(prj, { progress = () => {}, stop = () => false, unit = (fn) => fn(), log = (m) => console.warn(m) } = {}) {
    const out = { done: 0, total: 0, converted: false, conflicts: [], failed: null, interrupted: false };
    const notes = [];
    let batch = null;
    let [was, state] = [null, null];
    const pause = new Error('pause');
    const step = async () => { await nextTurn(); if (stop()) throw pause; };
    let seen = 0;
    const moved = () => { seen += 1; const done = Math.floor(seen / 2); if (done !== out.done) { out.done = done; progress(out); } };
    try {
      const dir = dirOf(prj);
      const box = boxOf(prj);
      const index = readIndex(prj);
      was = JSON.stringify(index);
      state = filesState(prj, index);
      if (isLegacy(dir)) {
        const found = unit(() => survey(prj, index));
        out.total = found.names.size;
        progress(out);
        await step();
        unit(() => checkSpace(dir, found));
        const valids = new Map();
        for (const [name, list] of found.names) {
          const v = await valid(name, list, unit);
          valids.set(name, v);
          if (!v.data && list.some((x) => !sameContent(x.entry, v))) out.conflicts.push(name);
          moved();
          await step();
        }
        if (ctx.holdHost && (!await ctx.holdHost() || !isLegacy(dir))) throw pause;
        const outer = oldOuter(box);
        const ownMaster = outer.find((o) => o.name === MASTER_NAME)?.read() ?? null;
        const master = await masterOf(prj, ownMaster, found.products);
        const info = readJson(rawPath(box, 'import.json'), box);
        const candidates = healCandidates(info).map((c) => ({ ...c, read: () => outer.find((o) => o.name === c.name)?.read() ?? null })).filter((c) => outer.some((o) => o.name === c.name));
        if (candidates.length) {
          for (const p of found.products) {
            if (p.size === null) continue;
            const dirOfFile = [...p.own].map(([name, entry]) => ({ name, entry }));
            for (const a of unit(() => missingBaggages({ dir: dirOfFile, read: (e) => readAt({ file: p.file, entry: e.entry }) }, candidates))) {
              if (valids.has(a.name)) continue;
              valids.set(a.name, { at: null, data: a.data, cp437: a.cp437, crc: zlib.crc32(a.data) >>> 0, size: a.data.length, sha: null, refs: null });
            }
          }
        }
        const lists = [...[...valids].filter(([n]) => n.endsWith('/Baggages.xml')).map(([n, v]) => [n, () => v.data ?? readAt(v.at)]), ...outer.filter((o) => /^M-[0-9A-Fa-f]{4}\/Baggages\.xml$/.test(o.name)).map((o) => [o.name, o.read])];
        const nameOfOld = zipNames(info, lists.map(([n, read]) => [n.slice(0, 6), decodeText(read())]));
        for (const o of outer) Object.assign(o, nameOfOld(o.name));
        const nameBytes = new Map((info?.manifest ?? []).filter((m) => typeof m?.name === 'string' && /[^\x00-\x7f]/.test(m.name)).map((m) => nameOfOld(m.name)).map((n) => [n.name, n.cp437]));
        const signatures = await signaturesOf(found.products, valids, outer);
        for (const [m, files] of signedBefore(info, nameOfOld, valids, outer)) {
          const bytes = outer.find((o) => o.name === `${m}.signature`)?.read();
          if (bytes) signatures.set(m, { bytes, files });
        }
        await step();
        if (filesState(prj, readIndexShared(prj)) !== state) throw pause;
        if (!unit(() => makeCheckpoint(prj, box, 'convertProducts', { force: true }))) throw trouble({ code: 'io', detail: 'checkpoint' });
        await step();

        const lock = acquireWork(dir, 'products');
        try { clearNew(prj, dir); } finally { lock.release(); }
        batch = beginProducts(prj, { convert: true });
        if (JSON.stringify(readIndex(prj)) !== was) throw pause;
        const put = (name, { at, data, cp437 }) => unit(() => {
          batch.put(name, data ? { data, cp437: nameBytes.get(name) ?? cp437 } : { raw: () => withFile(at.file, (src) => rawEntry(src, at.entry)), cp437: nameBytes.get(name) ?? isCp437Name(at.entry) });
          batch.check();
        });
        for (const [name, v] of valids) { put(name, v); moved(); await step(); }
        for (const [m, sig] of signatures) batch.signature(m, sig.bytes, sig.files);
        const raw = unit(() => copyRaw(prj, dir, box, batch, master ? readAt(master) : null, outer.filter((o) => !SIGNATURE.test(o.name)), info));
        unit(() => batch.check());
        if (!await exportsDone(prj, stop)) throw pause;
        await step();
        if (exportRuns(prj) || filesState(prj, index) !== state || projectState(dir) !== raw.state) throw pause;
        unit(() => batch.commit());
        batch = null;
        await backupAndSwitch(prj, dir, { pid: raw.pid, from: derivedOf(index), log });
        if (raw.unnamed.length) notes.push(unnamedNote(raw.unnamed, !!box.cipher));
        if (raw.lost.length) notes.push(`Anhänge ohne Datei, nicht übernommen: ${box.cipher ? raw.lost.length : raw.lost.join(', ')}`);
        const absent = found.products.filter((p) => p.size === null).map(({ item }) => [...new Set([nameOf(item), ...(item.items ?? []).map((i) => i?.product?.orderNumber), ...(item.apps ?? []).map((a) => a.id)])].filter(Boolean).join(', '));
        if (absent.length) notes.push(`Produktdatei fehlt: ${absent.join(' | ')}`);
      } else sweep(dir);
      out.converted = true;
      out.done = out.total;
      progress(out);
    } catch (e) {
      batch?.discard();
      const changed = state !== null && (() => { try { return filesState(prj, readIndexShared(prj)) !== state || JSON.stringify(readIndex(prj)) !== was; } catch { return true; } })();
      if (e === pause || LATER.has(e?.extra?.code) || changed) out.interrupted = true;
      else {
        const code = e?.code ?? e?.cause?.code;
        out.failed = e?.failed ?? (FULL.has(code) ? { code: 'space', mb: null } : { code: 'io', detail: code ?? String(e?.params?.detail ?? e?.message ?? e) });
      }
    }
    if (!out.converted) {
      out.conflicts = [];
      if (['damaged', 'name'].includes(out.failed?.code) && state !== null) mark(prj, { damaged: keyOf(state) });
      log(`Projekt ${prj}: Produktdaten nicht umgestellt, es gilt die bisherige Ablage (${out.failed ? Object.values(out.failed).filter((x) => x !== null).join(', ') : 'unterbrochen'}).`);
      return out;
    }
    ctx.factsChecked?.delete(prj);
    log(`Projekt ${prj}: Produktdaten umgestellt (${out.total} Dateien)${out.conflicts.length ? `; verschiedene Fassungen, es gilt die erste: ${out.conflicts.join(', ')}` : ''}${notes.map((n) => `; ${n}`).join('')}.`);
    return out;
  }
  const running = new Map();
  function convertProducts(prj, opts) {
    let run = running.get(prj);
    if (!run) { run = convertRun(prj, opts).finally(() => { running.delete(prj); ctx.releaseHost?.(); }); running.set(prj, run); }
    return run;
  }
  async function ensureProducts(prj, opts) {
    if (!isLegacy(dirOf(prj))) return;
    const r = await convertProducts(prj, opts);
    if (!r.converted) throw convertError(r.failed);
  }
  return { convertNeeded, convertProducts, ensureProducts };
}

export function convertError(failed) {
  const text = (t, params) => (tr) => tr(t, params);
  const cause = !failed ? text(N_('Die Umstellung wurde unterbrochen'))
    : failed.code === 'damaged' ? text(N_('Die Produktdatei „{product}“ ist beschädigt ({file})'), { product: failed.product, file: failed.file ?? '' })
      : failed.code === 'name' ? text(N_('In „{product}“ steht ein Dateiname, der nicht abgelegt werden kann: {file}'), { product: failed.product, file: failed.file })
        : failed.code === 'space' ? text(N_('Es fehlen etwa {mb} MB freier Speicherplatz'), { mb: failed.mb ?? '?' })
          : text(N_('Fehler des Datenträgers oder der Sicherung: {detail}'), { detail: failed.detail ?? failed.code });
  return new StoreError(409, N_('Die Produktdaten des Projekts konnten nicht umgestellt werden. {cause}. Das Projekt bleibt unverändert; beim nächsten Öffnen wird es erneut versucht.'), { code: 'productsOld', failed }, { cause });
}

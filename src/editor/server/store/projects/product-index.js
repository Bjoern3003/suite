import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { setImmediate as nextTurn, setTimeout as sleep } from 'node:timers/promises';
import { readKnxprod } from '../../../../shared/core/knxprod.js';
import { META_VERSION, metaFields, readMeta } from '../../../../shared/core/meta.js';
import { diskName, isListFile, LIST_NAMES } from '../../../../shared/server/product-places.js';
import { decodeText } from '../../knxproj/container.js';
import { CACHE_MAX } from './base.js';
import { READER_VERSION, readDerivedFile, writeDerivedFile } from './derive.js';
import { readClearIndex } from './io.js';
import { baggageFilesOf, FOLDER, MASTER_NAME, productsUnreadable } from './product-folder.js';

const CATALOG_FILE = 'catalog.json';
const KEY = { kind: 'catalog', v: 2, reader: READER_VERSION, meta: META_VERSION };
const MAKER = /^M-[0-9A-Fa-f]{4}$/;
const APP_FILE = /^(M-[0-9A-Fa-f]{4}_A-[\w.-]+)\.xml\.zip$/;
const SETTLED_MS = 100;

export const productKey = (id) => crypto.createHash('sha1').update(id).digest('hex').slice(0, 16);
const copy = (x) => JSON.parse(JSON.stringify(x));
export const hardwareOfItem = (id) => /^(.+?)_(?:HP|CI|P)-/.exec(String(id))?.[1] ?? String(id);
export const stampOfEntry = (e) => `${(e.crc >>> 0).toString(16)}/${e.size}`;
export const appSummary = (model, schema) => ({ app: copy(metaFields({ schema }, [model]).apps[0]), plugin: model.downloadPlugin === true });
export function pidWithoutApp(index, D) {
  const hw = /^(.+?)_P-/.exec(D.productRefId ?? '')?.[1];
  const pre = D.hardware2ProgramRefId ? `${D.hardware2ProgramRefId}_CI-` : hw && `${hw}_`;
  return (pre && index.find((e) => (e.items ?? []).some((i) => typeof i?.id === 'string' && i.id.startsWith(pre)))?.id) || null;
}
const empty = (derived = {}) => ({ entries: [], src: {}, makers: {}, derived, fresh: true });

export function createProductIndex({ writes, folders, boxFor, contentOf, save: saving = true }) {
  const held = new Map();
  const primed = new Map();
  const warming = new Map();

  function foldersOf(dir) {
    const root = path.join(dir, FOLDER);
    const out = new Map();
    const read = (d) => { try { return fs.readdirSync(d, { withFileTypes: true }); } catch (e) { if (e?.code === 'ENOENT' || e?.code === 'ENOTDIR') return []; throw productsUnreadable(e?.code ?? String(e)); } };
    for (const m of read(root)) if (m.isDirectory() && MAKER.test(m.name)) out.set(m.name, new Set(read(path.join(root, m.name)).filter((e) => e.isFile() && e.name.endsWith('.zip')).map((e) => e.name)));
    for (const [rel, from] of writes.waiting(dir)) {
      const [m, name, more] = rel.split('/');
      if (!MAKER.test(m) || !name?.endsWith('.zip') || more) continue;
      if (from === null) out.get(m)?.delete(name); else (out.get(m) ?? out.set(m, new Set()).get(m)).add(name);
    }
    return new Map([...out].filter(([, names]) => names.size).sort(([a], [b]) => (a < b ? -1 : 1)));
  }
  const stateOf = (dir) => folders.stand(dir).key;

  function* build(dir, box, old) {
    const disk = folders.open(dir, { id: '', manufacturerId: 'M-0000', noHardware: true, apps: [], files: [] }, box);
    const broken = new Set();
    const entryAt = (name) => {
      const e = disk.entry(name);
      if (e || !disk.has(name)) return e;
      try { fs.closeSync(fs.openSync(folders.fileOf(dir, name), 'r')); } catch (err) { throw productsUnreadable(err?.code ?? String(err)); }
      broken.add(name);
      return null;
    };
    const stampAt = (name) => { const e = entryAt(name); return e ? stampOfEntry(e) : broken.has(name) ? '!' : '-'; };
    const textAt = (name) => { const e = entryAt(name); return e && decodeText(contentOf(e)); };
    const master = disk.has(MASTER_NAME) ? stampAt(MASTER_NAME) : null;
    const before = new Map(old.entries.map((e) => [e.id, e]));

    const makers = new Map();
    for (const [maker, files] of foldersOf(dir)) {
      const lists = ['Hardware', 'Catalog'].map((n) => stampAt(`${maker}/${n}.xml`)).join('|');
      const had = old.makers[maker];
      makers.set(maker, { maker, files, lists, bags: stampAt(`${maker}/Baggages.xml`), hardware: files.has('Hardware.xml.zip'), apps: [...files].map((n) => APP_FILE.exec(n)?.[1]).filter((id) => id?.startsWith(maker)).sort(),
        meta: null, foreign: had?.lists === lists && !lists.includes('!') ? had.foreign : null });
    }
    function metaOf(m) {
      if (m.meta) return m.meta;
      const names = [MASTER_NAME, ...LIST_NAMES.map((n) => `${m.maker}/${n}`), ...m.apps.map((id) => `${m.maker}/${id}.xml`)].filter(disk.has);
      const entries = names.map((name) => ({ entryName: name, isDirectory: false, getData: () => contentOf(entryAt(name)) }));
      const view = { getEntries: () => entries, getEntry: (n) => entries.find((x) => x.entryName === n) ?? null, readAsText: (x) => x.getData().toString('utf8'), readFile: (x) => x.getData() };
      try { m.meta = copy(readMeta(view, undefined, { hardwareItems: true })); } catch (e) {
        if (e?.status) throw e;
        m.meta = { manufacturerId: m.maker, manufacturer: m.maker, items: [], i18n: { sections: {}, items: {} }, noPluginApps: [], ap2Apps: [] };
        m.lists += '!';
      }
      return m.meta;
    }
    for (const m of makers.values()) if (!m.foreign) { yield; m.foreign = [...new Set(metaOf(m).items.map((i) => i.appId).filter((id) => id && !id.startsWith(m.maker)))]; yield; }

    const looseNames = (m) => (m.names ??= new Map([...m.files].filter((n) => !APP_FILE.test(n) && !LIST_NAMES.includes(n.slice(0, -4))).map((n) => [n, null])));
    const out = { entries: [], src: {}, makers: Object.fromEntries([...makers.values()].map((m) => [m.maker, { lists: m.lists, foreign: m.foreign }])), derived: old.derived };
    const put = (entry, src) => {
      const had = before.get(entry.id);
      const from = old.derived[entry.id];
      const { derivedFrom: _, ...rest } = entry;
      const next = { ...rest, ...(from && entry.schema > from.schema && { derivedFrom: from }) };
      out.src[entry.id] = src;
      out.entries.push(had && JSON.stringify(had) === JSON.stringify(next) ? had : next);
    };
    const itemsFor = (list, test) => {
      const metas = list.map(metaOf);
      const items = metas.flatMap((x) => x.items.filter(test));
      const first = metas[0];
      const i18n = { sections: Object.assign({}, ...metas.map((x) => x.i18n.sections)), items: Object.fromEntries(metas.flatMap((x) => items.map((i) => [i.id, x.i18n.items[i.id]]).filter(([, v]) => v))) };
      return { manufacturer: first.manufacturer, manufacturerId: first.manufacturerId ?? list[0].maker, ...(Math.max(0, ...metas.map((x) => x.schema ?? 0)) && { schema: Math.max(...metas.map((x) => x.schema ?? 0)) }), items, i18n };
    };
    const named = (fields, had) => (master === null && had?.manufacturer ? { ...fields, manufacturer: had.manufacturer } : fields);
    const parts = [];
    for (const m of makers.values()) {
      for (const appId of m.apps) {
        const id = productKey(appId);
        const name = `${m.maker}/${appId}.xml`;
        const other = [...makers.values()].filter((x) => x !== m && x.foreign.includes(appId));
        const from = [m, ...other].sort((a, b) => b.hardware - a.hardware);
        const src = { app: stampAt(name), lists: from.map((x) => x.lists).join('#'), bags: m.bags, master };
        const was = old.src[id];
        const had = before.get(id);
        const same = !!had && !!was;
        const appSame = same && was.app === src.app;
        let { plugin, refs, named: bags } = was ?? {};
        let entry = same && (src.app === '!' || src.lists.includes('!')) ? had : null;
        if (!entry && appSame && was.lists === src.lists && (master === null || was.master === master)) { entry = had; src.master = was.master; }
        if (!entry) {
          yield;
          let app = appSame ? had.apps[0] : null;
          const fields = named(itemsFor(from, (i) => i.appId === appId), had);
          if (!app) {
            let now = primed.get(dir)?.get(name);
            if (now?.stamp !== src.app) {
              now = null;
              if (src.app !== '!') {
                try {
                  const model = readKnxprod(fs.readFileSync(entryAt(name).file), { assets: false, appId }).find((a) => a.id === appId);
                  now = model ? appSummary(model, fields.schema) : null;
                } catch (e) { if (/^E[A-Z0-9]+$/.test(e?.code ?? '')) throw productsUnreadable(e.code); }
              }
            }
            ({ app, plugin } = now ?? { app: null, plugin: false });
            if (!app) src.app = '!';
            yield;
          }
          const rules = from.map(metaOf);
          const bare = fields.items.length ? [] : rules.flatMap((x) => (x.hardwareItems ?? []).filter((i) => i.appId === appId));
          if (app) app = { ...app, downloadPlugin: plugin || rules.some((x) => x.noPluginApps.includes(appId)), hasAp2: rules.some((x) => x.ap2Apps.includes(appId)) };
          entry = { id, metaVersion: META_VERSION, ...fields, ...(bare.length && { hardwareItems: bare }), apps: [app ?? { id: appId, name: appId }], ...(other.length && { makers: from.map((x) => x.maker) }), ...(from.some((x) => !x.hardware) && { noHardware: true }) };
        }
        if (!appSame || !refs) {
          yield;
          const given = primed.get(dir)?.get(name);
          try { refs = src.app === '!' ? [] : given?.refs && given.stamp === src.app ? [...given.refs] : [...folders.refsOf(entryAt(name))]; } catch { refs = []; src.app = '!'; } yield; }
        if (!appSame || was.bags !== src.bags || !bags) { m.bagList ??= src.bags.startsWith('!') || src.bags === '-' ? '' : textAt(`${m.maker}/Baggages.xml`); try { bags = m.bagList ? baggageFilesOf(m.maker, refs, m.bagList) : []; } catch { bags = []; } }
        parts.push({ m, entry, src: { ...src, plugin, refs, named: bags }, app: name });
      }
      const loose = old.makers[m.maker]?.lists === m.lists && (master === null || old.makers[m.maker].master === master) ? old.entries.filter((e) => old.src[e.id]?.loose === m.maker) : null;
      if (loose) for (const entry of loose) parts.push({ m, entry, src: { loose: m.maker, named: [] }, app: null });
      else {
        yield;
        const hardware = new Map();
        for (const i of metaOf(m).items) if (!i.appId) { const hw = hardwareOfItem(i.id); (hardware.get(hw) ?? hardware.set(hw, new Set()).get(hw)).add(i.id); }
        for (const [hw, ids] of hardware) { const id = productKey(hw); parts.push({ m, entry: { id, metaVersion: META_VERSION, ...named(itemsFor([m], (i) => ids.has(i.id)), before.get(id)), apps: [] }, src: { loose: m.maker, named: [] }, app: null }); }
      }
      if (!parts.some((p) => p.m === m)) parts.push({ m, entry: { id: productKey(m.maker), metaVersion: META_VERSION, ...named(itemsFor([m], () => true), before.get(productKey(m.maker))), apps: [], ...(!m.hardware && { noHardware: true }) }, src: { named: [] }, app: null });
      out.makers[m.maker] = { lists: m.lists, foreign: m.foreign, master: loose ? old.makers[m.maker].master : master };
    }
    for (const m of makers.values()) {
      const own = parts.filter((p) => p.m === m);
      const at = looseNames(m);
      for (const p of own) for (const n of p.src.named) { const d = diskName(n)?.slice(7); if (at.has(d)) at.set(d, n); }
      const lower = new Map();
      for (const [d, n] of at) if (n === null) { const real = realName(dir, `${m.maker}/${d}`); if (real && !isListFile(real)) { at.set(d, real); lower.set(real.toLowerCase(), real); } else at.delete(d); }
      const there = new Set(at.values());
      const used = new Set();
      const filesOf = (p) => [...new Set(p.src.named.map((n) => (there.has(n) ? n : lower.get(n.toLowerCase()))).filter(Boolean))];
      for (const p of own) for (const n of p.files = filesOf(p)) used.add(n);
      const rest = [...there].filter((n) => !used.has(n)).sort();
      for (const p of own) {
        const files = [...(p.app ? [p.app] : []), ...p.files, ...rest];
        put(JSON.stringify(p.entry.files) === JSON.stringify(files) ? p.entry : { ...p.entry, files }, p.src);
      }
    }
    return out;
  }
  function realName(dir, rel) {
    const file = writes.locate(dir, rel);
    return file && folders.nameIn(file);
  }

  function keep(dir, key, open, value) {
    const state = { key, open, ...value, byId: new Map(value.entries.map((e) => [e.id, e])) };
    held.delete(dir);
    held.set(dir, state);
    while (held.size > CACHE_MAX) held.delete(held.keys().next().value);
    primed.delete(dir);
    return state;
  }
  const save = (dir, { entries, src, makers, derived }) => saving && writeDerivedFile({ dir, cipher: null }, CATALOG_FILE, KEY, { entries, src, makers, derived });
  const usable = (v) => Array.isArray(v?.entries) && v.entries.every((e) => typeof e?.id === 'string' && Array.isArray(e.apps) && Array.isArray(e.items)) && !!v.src && !!v.makers && !!v.derived;
  function known(dir) {
    const hit = held.get(dir);
    if (hit) return hit;
    const v = readDerivedFile({ dir, cipher: null }, CATALOG_FILE, KEY);
    if (usable(v)) return v;
    let derived;
    try { derived = JSON.parse(fs.readFileSync(path.join(dir, 'cache', CATALOG_FILE), 'utf8'))?.value?.derived; } catch { }
    return empty(derived && typeof derived === 'object' ? derived : {});
  }
  const valid = (dir, key, box) => { const hit = held.get(dir); return hit?.key === key && (hit.open || !box) ? hit : null; };
  function finish(dir, key, box, old, value) {
    const gone = Object.keys(old.src).some((id) => !value.src[id]);
    if (gone || old.fresh || JSON.stringify(old.src) !== JSON.stringify(value.src) || value.entries.some((e, i) => e !== old.entries[i])) save(dir, value);
    return keep(dir, key, !!box, value);
  }
  function current(dir) {
    const key = stateOf(dir);
    const box = boxFor(dir)();
    const hit = valid(dir, key, box);
    if (hit) return hit;
    const old = known(dir);
    const steps = build(dir, () => box, old);
    let r;
    do r = steps.next(); while (!r.done);
    return finish(dir, key, box, old, r.value);
  }
  function list(dir) {
    if (folders.legacy(dir)) { writes.ready(dir); return readClearIndex({ dir, cipher: boxFor(dir)()?.cipher ?? null }); }
    return current(dir).entries;
  }
  async function warmNow(dir, { stop = () => false } = {}) {
    if (folders.legacy(dir)) return;
    const box = boxFor(dir)();
    if (valid(dir, stateOf(dir), box)) return;
    if (folders.stand(dir).fresh) await sleep(2 * SETTLED_MS);
    const key = stateOf(dir);
    const old = known(dir);
    const steps = build(dir, () => box, old);
    for (;;) {
      const r = steps.next();
      if (r.done) { if (stateOf(dir) === key) finish(dir, key, box, old, r.value); return; }
      await nextTurn();
      if (stop()) return;
    }
  }
  function ready(dir) {
    if (folders.legacy(dir)) return true;
    const key = stateOf(dir);
    const box = boxFor(dir)();
    if (valid(dir, key, box)) return true;
    const old = known(dir);
    const r = build(dir, () => box, old).next();
    if (r.done) finish(dir, key, box, old, r.value);
    return !!r.done;
  }
  return {
    list, ready,
    entry: (dir, pid) => (folders.legacy(dir) ? list(dir)?.find((e) => e.id === pid) : current(dir).byId.get(pid)) ?? null,
    async warm(dir, opts = {}) {
      while (warming.has(dir)) await warming.get(dir);
      const run = warmNow(dir, opts);
      const done = run.catch(() => {}).finally(() => { if (warming.get(dir) === done) warming.delete(dir); });
      warming.set(dir, done);
      return run;
    },
    prime(dir, apps) { primed.set(dir, apps); },
    derived(dir, map) {
      const state = current(dir);
      const entries = state.entries.map(({ derivedFrom, ...e }) => { const from = map.has(e.id) ? map.get(e.id) : derivedFrom; return { ...e, ...(from && { derivedFrom: from }) }; });
      const derived = Object.fromEntries(Object.entries({ ...state.derived, ...Object.fromEntries(map) }).filter(([, v]) => v));
      const value = { entries, src: state.src, makers: state.makers, derived };
      save(dir, value);
      keep(dir, state.key, state.open, value);
    },
    forget(dir) { held.delete(dir); primed.delete(dir); },
  };
}

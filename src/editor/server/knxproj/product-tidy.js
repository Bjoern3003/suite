import { child, mergeXmlTree, parseXml } from '../../../shared/core/xml.js';
import { writeXml } from '../../../shared/core/knxproj-write.js';
import { isMissing } from '../../../shared/server/read-safe.js';
import { collectBaggageRefs } from '../../../shared/core/knxproj-products.js';
import { hardwareIds, pathKeys, tidyManufacturer } from '../../core/product-refs.js';
import { appIdOfPath } from '../../../shared/core/share-products.js';
import { decodeText, readZipDirectory, readZipEntry } from './container.js';

const KINDS = { hardware: 'Hardware.xml', catalog: 'Catalog.xml', baggages: 'Baggages.xml' };
const makerOf = (name) => /^(M-[0-9A-Fa-f]{4})\//.exec(name)?.[1] ?? null;
export const makerOfApp = (id) => /^(M-[0-9A-Fa-f]{4})_/.exec(id ?? '')?.[1] ?? null;
const zipFiles = (buffer) => ({ dir: readZipDirectory(buffer).filter((x) => !x.dir), read: (x) => readZipEntry(buffer, x), close() {} });
const unreadableNow = (err) => err?.extra?.code === 'productsUnreadable';
const ioFailure = (err) => /^E[A-Z0-9]+$/.test(err?.code ?? '') && !isMissing(err);

export function planTidy({ stay, leaving = [], outer = { names: [], read: () => null }, used, makers: wantedMakers = null, log = () => {} }) {
  const plan = { products: new Map(), outer: new Map(), complete: true, atRisk: [] };
  const open = [];
  const makersOf = (e) => (e.apps?.length ? [...e.apps.map(makerOfApp), ...(e.makers ?? [])] : [null]);
  const skip = new Set();
  const unread = new Set();
  const concerns = (e) => !wantedMakers || !e.apps?.length || makersOf(e).some((m) => wantedMakers.has(m));
  const load = (e, gone) => {
    try { open.push({ ...e, gone, ...(e.files ? e.files() : zipFiles(e.buffer)) }); } catch (err) {
      if (unreadableNow(err)) throw err;
      log(`Produktdatei ${e.pid} nicht lesbar (${err?.message ?? err})${gone ? '' : ' – ihr Hersteller bleibt unverändert'}.`);
      if (!gone) { plan.complete = false; for (const m of makersOf(e)) skip.add(m); } else if (ioFailure(err)) for (const m of makersOf(e)) unread.add(m);
    }
  };
  try {
    for (const e of stay) if (concerns(e)) load(e, false);
    for (const e of leaving) load(e, true);

    const kept = new Set(stay.flatMap((e) => e.items ?? []));
    const own = new Set(stay.every((e) => e.items) ? leaving.flatMap((e) => e.items ?? []).filter((id) => !kept.has(id)) : []);
    const have = new Set(outer.names.flatMap(pathKeys));
    const left = new Set(leaving.flatMap((e) => (e.apps ?? []).map((id) => `${makerOfApp(id)}/${id}.xml`.toLowerCase())));
    const makers = new Map();
    const slot = (m) => makers.get(m) ?? makers.set(m, { hardware: [], catalog: [], baggages: [] }).get(m);
    const seen = new Map();
    const addText = (name, key, read, where, gone) => {
      const kind = Object.keys(KINDS).find((k) => name.slice(7) === KINDS[k]);
      if (!kind) return;
      let t = seen.get(key);
      if (!t) { t = { name, read, where: [], gone: true }; seen.set(key, t); slot(makerOf(name))[kind].push(t); }
      t.gone &&= gone;
      if (!gone) t.where.push(where);
    };
    for (const p of open) {
      for (const e of p.dir) {
        if (!makerOf(e.name)) continue;
        if (p.gone) left.add(e.name.toLowerCase()); else have.add(e.name.toLowerCase());
        addText(e.name, `${e.name}|${e.crc}|${e.size}`, () => p.read(e), p.pid, p.gone);
      }
    }
    for (const n of outer.names) if (makerOf(n)) addText(n, `outer|${n}`, () => outer.read(n), null, false);

    const hasFile = (p) => have.has(p.toLowerCase());
    const lostFile = (p) => left.has(p.toLowerCase());
    const appPath = (id) => `${makerOfApp(id)}/${id}.xml`;
    for (const [m, files] of makers) {
      if (wantedMakers && !wantedMakers.has(m)) continue;
      const only = skip.has(m) || skip.has(null);
      try { if (!only) { tidyOne(m, files); continue; } } catch (err) {
        if (unreadableNow(err)) throw err;
        plan.complete = false;
        for (const edits of plan.products.values()) for (const n of edits.keys()) if (makerOf(n) === m) edits.delete(n);
        for (const n of plan.outer.keys()) if (makerOf(n) === m) plan.outer.delete(n);
        log(`Produktdaten von ${m} nicht bereinigt (${err?.message ?? err}).`);
      }
      try { rescueOnly(m, files); } catch (err) { unread.add(m); log(`Produktdaten von ${m} nicht übernommen (${err?.message ?? err}).`); }
    }
    for (const [pid, edits] of plan.products) if (!edits.size) plan.products.delete(pid);
    if (unread.size) plan.atRisk = [...(unread.has(null) ? new Set([...used.h2p, ...used.products].map((id) => id.slice(0, 6))) : unread)].filter(usedAtRisk).sort();

    function tidyOne(m, files) {
      for (const list of Object.values(files)) for (const t of list) t.text = decodeText(t.read());
      const r = tidyManufacturer(m, files, { hasApp: (id) => hasFile(appPath(id)), lostApp: (id) => lostFile(appPath(id)), hasFile, lostFile, used, leavesItem: (id) => own.has(id), appRefers: (ids, paths, where) => appRefers(m, ids, paths, where) });
      for (const kind of Object.keys(KINDS)) {
        files[kind].forEach((t, i) => {
          if (r[kind][i] === undefined) return;
          const data = r[kind][i] === null ? null : bytes(r[kind][i]);
          for (const pid of t.where) {
            if (pid === null) plan.outer.set(t.name, data);
            else (plan.products.get(pid) ?? plan.products.set(pid, new Map()).get(pid)).set(t.name, data);
          }
        });
      }
      rescue(m, files, r);
    }
    function appRefers(m, ids, paths, where) {
      const named = new Set();
      for (const p of open) {
        if (p.gone) continue;
        for (const e of p.dir) {
          const ask = [...ids.keys()].filter((id) => !named.has(id) && !(p.listed && left.has(where.get(id).toLowerCase())));
          if (!ask.length) break;
          if (makerOf(e.name) !== m || !appIdOfPath(e.name)) continue;
          if (p.refs) {
            const refs = p.refs(e);
            for (const id of ask) if (refs.has(id) || [...(paths.get(id) ?? [])].some((x) => refs.has(x))) named.add(id);
            continue;
          }
          const data = p.read(e);
          for (const id of ask) if (data.includes(`"${id}"`)) named.add(id);
          if (!ask.some((id) => !named.has(id) && paths.has(id))) continue;
          const refs = new Set();
          collectBaggageRefs(data.toString('latin1'), refs, (t) => Buffer.from(t, 'latin1').toString('utf8'));
          for (const id of ask) if ([...(paths.get(id) ?? [])].some((x) => refs.has(x))) named.add(id);
        }
      }
      return named;
    }

    function rescueOnly(m, files) {
      if (![...Object.values(files)].some((list) => list.some((t) => t.gone))) return;
      for (const list of Object.values(files)) {
        for (const t of list) {
          try { t.text = decodeText(t.read()); } catch (err) {
            if (t.where.includes(null) || (t.gone && ioFailure(err))) throw err;
            t.text = null;
          }
        }
      }
      rescue(m, files, { hardware: [], catalog: [], baggages: [], wanted: [] });
    }
    function usedAtRisk(m) {
      const there = new Set();
      for (const t of makers.get(m)?.hardware ?? []) if (!t.gone) for (const id of textIds(t)) there.add(id);
      for (const id of hardwareIds(plan.outer.get(`${m}/Hardware.xml`)?.toString('utf8') ?? '')) there.add(id);
      return [...used.h2p, ...used.products].some((id) => id.startsWith(`${m}_`) && !there.has(id));
    }
    function textIds(t) {
      try { t.text ??= decodeText(t.read()); } catch { return new Set(); }
      return hardwareIds(t.text);
    }

    function rescue(m, files, r) {
      const result = (kind, i) => (r[kind][i] === undefined ? files[kind][i].text : r[kind][i]);
      const leavingHw = files.hardware.map((t, i) => ({ t, text: result('hardware', i) })).filter((x) => x.t.gone && x.text);
      if (leavingHw.length) {
        const there = new Set(files.hardware.flatMap((t, i) => (t.gone ? [] : [...hardwareIds(result('hardware', i) ?? '')])));
        const own = new Set(open.filter((p) => p.gone).flatMap((p) => p.items ?? []));
        const foreign = new Set(files.catalog.flatMap((t, i) => (t.gone ? [...(result('catalog', i) ?? '').matchAll(/<CatalogItem\s[^>]*>/g)] : [])).filter(([tag]) => !own.has(/\sId="([^"]+)"/.exec(tag)?.[1]))
          .flatMap(([tag]) => [...tag.matchAll(/\s(?:Hardware2Program|Product)RefId="([^"]+)"/g)].map((m) => m[1])));
        const needed = leavingHw.some(({ text }) => [...hardwareIds(text)].some((id) => !there.has(id) && (foreign.has(id) || used.h2p.has(id) || used.products.has(id))));
        if (needed) {
          for (const [kind, file] of Object.entries(KINDS)) {
            const name = `${m}/${file}`;
            const docs = files[kind].map((t, i) => ({ t, text: result(kind, i) })).filter((x) => x.text && (x.t.gone || x.t.where.includes(null))).map((x) => x.text);
            if (!docs.length) continue;
            let text = docs[0];
            if (docs.length > 1) { const all = docs.map((d) => child(parseXml(d), 'KNX')); for (const d of all.slice(1)) mergeXmlTree(all[0], d); text = writeXml(all[0]); }
            plan.outer.set(name, bytes(text));
          }
        }
      }
      for (const path of r.wanted) {
        for (const p of open) {
          const e = p.gone && p.dir.find((x) => x.name.toLowerCase() === path.toLowerCase());
          if (e) { plan.outer.set(e.name, p.read(e)); break; }
        }
      }
    }
    return plan;
  } finally { for (const p of open) p.close(); }
}
const bytes = (text) => Buffer.from(text, 'utf8');

import { child, decode, kids, parseXml } from '../../shared/core/xml.js';
import { isTrue } from '../../shared/core/xsd-boolean.js';
import { writeXml } from '../../shared/core/knxproj-write.js';
import { baggagePathsOf } from '../../shared/core/knxproj-products.js';
import { cp437Reading } from '../../shared/core/knxproj-container.js';
import { schemaOf } from '../../shared/core/knxproj-master.js';
import { dropTranslations, manufacturerOf, pruneCatalog, pruneHardware } from '../../shared/core/share-products.js';

const attrValues = (text, re) => { const out = new Set(); for (const m of text.matchAll(re)) out.add(decode(m[1])); return out; };
const appRefsOf = (text) => attrValues(text, /<ApplicationProgramRef\s[^>]*?\bRefId="([^"]+)"/g);
export const hardwareIds = (text) => attrValues(text, /<(?:Product|Hardware2Program)\s[^>]*?\bId="([^"]+)"/g);
const catalogRefs = (text) => ({ h2p: attrValues(text, /\sHardware2ProgramRefId="([^"]+)"/g), products: attrValues(text, /\sProductRefId="([^"]+)"/g) });

export function usedProducts(texts) {
  const h2p = new Set();
  const products = new Set();
  for (const t of texts) {
    const r = catalogRefs(t);
    for (const id of r.h2p) h2p.add(id);
    for (const id of r.products) products.add(id);
  }
  return { h2p, products };
}

export function pathKeys(name) {
  const alt = cp437Reading(name);
  return alt === null ? [name.toLowerCase()] : [name.toLowerCase(), alt.toLowerCase()];
}

const PATH_REFS_BELOW = 20;
function refPaths(text, out) {
  if (!((schemaOf(text) ?? PATH_REFS_BELOW) < PATH_REFS_BELOW)) return;
  for (const { attrs } of kids(child(manufacturerOf(parseXml(text)), 'Baggages'), 'Baggage')) {
    if (attrs.Name) (out.get(attrs.Id) ?? out.set(attrs.Id, new Set()).get(attrs.Id)).add(attrs.TargetPath ? `${attrs.TargetPath}\\${attrs.Name}` : attrs.Name);
  }
}

function finish(doc, container) {
  const mf = manufacturerOf(doc);
  if (!child(mf, container)?.children.length) return null;
  const langs = child(mf, 'Languages');
  if (langs) {
    langs.children = langs.children.filter((l) => l.name !== 'Language' || l.children.length);
    if (!langs.children.length) mf.children = mf.children.filter((c) => c !== langs);
  }
  return writeXml(child(doc, 'KNX'));
}

export function tidyManufacturer(m, { hardware = [], catalog = [], baggages = [] }, rules) {
  const { hasApp, lostApp, hasFile, lostFile, used, appRefers, leavesItem = () => false } = rules;

  const items = catalog.flatMap(({ text }) => [...text.matchAll(/<CatalogItem\s[^>]*>/g)].map(([tag]) => ({ leaves: leavesItem([...attrValues(tag, /\sId="([^"]+)"/g)][0]), h2p: [...catalogRefs(tag).h2p] })));
  const stays = new Set(items.filter((i) => !i.leaves).flatMap((i) => i.h2p));
  const leaving = new Set(items.filter((i) => i.leaves).flatMap((i) => i.h2p).filter((id) => !stays.has(id) && !used.h2p.has(id)));

  const outHardware = hardware.map(({ text }) => {
    if (!leaving.size && [...appRefsOf(text)].every(hasApp)) return undefined;
    const r = pruneHardware(text, {
      refsOf: (hp, all, hw) => {
        if (!all.length && leaving.has(hp.attrs.Id)) return null;
        const missing = all.filter((x) => !hasApp(x.attrs.RefId));
        if (!missing.length) return all;
        const ap2 = isTrue(hw.attrs.HasApplicationProgram2);
        if (used.h2p.has(hp.attrs.Id)) {
          if (ap2 || missing.length === all.length) return all;
          return all.filter((x) => hasApp(x.attrs.RefId) || !lostApp(x.attrs.RefId));
        }
        if (missing.length === all.length) return null;
        return all.filter((x) => hasApp(x.attrs.RefId) || (ap2 && !lostApp(x.attrs.RefId)));
      },
      keepsHardware: (hw) => kids(child(hw, 'Products'), 'Product').some((p) => used.products.has(p.attrs.Id)),
    });
    if (!r.changed) return undefined;
    for (const hw of kids(child(manufacturerOf(r.doc), 'Hardware'), 'Hardware')) hw.children = hw.children.filter((c) => c.name !== 'Hardware2Programs' || c.children.length);
    return finish(r.doc, 'Hardware');
  });
  const textOf = (list, out, i) => (out[i] === undefined ? list[i].text : out[i]);

  const left = new Set();
  hardware.forEach((x, i) => { for (const id of hardwareIds(textOf(hardware, outHardware, i) ?? '')) left.add(id); });
  const goneH2p = (id) => !!id && !left.has(id) && !used.h2p.has(id);
  const goneProduct = (id) => !!id && !left.has(id) && !used.products.has(id);
  const outCatalog = catalog.map(({ text }) => {
    const refs = catalogRefs(text);
    if (![...refs.h2p].some(goneH2p) && ![...refs.products].some(goneProduct)) return undefined;
    const r = pruneCatalog(text, ({ attrs }) => goneH2p(attrs.Hardware2ProgramRefId) || goneProduct(attrs.ProductRefId));
    return r.changed ? finish(r.doc, 'Catalog') : undefined;
  });

  const open = baggages.map(({ text }) => [...baggagePathsOf(m, text)].filter(([, path]) => !hasFile(path)));
  const wanted = new Set();
  const gone = new Set();
  if (open.some((x) => x.length)) {
    const texts = [...hardware.map((_, i) => textOf(hardware, outHardware, i)), ...catalog.map((_, i) => textOf(catalog, outCatalog, i))].filter(Boolean);
    const ask = new Map();
    const where = new Map(open.flat());
    for (const [id, path] of where) if (!texts.some((t) => t.includes(`"${id}"`))) ask.set(id, lostFile(path));
    const paths = new Map();
    if (ask.size) for (const { text } of baggages) refPaths(text, paths);
    const named = ask.size ? appRefers(ask, paths, where) : new Set();
    for (const id of ask.keys()) if (!named.has(id)) gone.add(id);
    for (const [id, path] of open.flat()) if (!gone.has(id)) wanted.add(path);
  }
  const outBaggages = baggages.map(({ text }, i) => {
    if (!open[i].some(([id]) => gone.has(id))) return undefined;
    const mine = new Set(open[i].map(([id]) => id).filter((id) => gone.has(id)));
    const doc = parseXml(text);
    const mf = manufacturerOf(doc);
    const box = child(mf, 'Baggages');
    box.children = box.children.filter((c) => c.name !== 'Baggage' || !mine.has(c.attrs.Id));
    dropTranslations(mf, (ref) => mine.has(ref));
    return finish(doc, 'Baggages');
  });
  return { hardware: outHardware, catalog: outCatalog, baggages: outBaggages, wanted: [...wanted] };
}

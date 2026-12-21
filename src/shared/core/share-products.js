import { N_ } from './i18n.js';
import { parseXml, child, kids } from './xml.js';
import { writeXml } from './knxproj-write.js';

export function carriedApps(used, h2p) {
  const out = new Set([...used].filter(Boolean));
  for (const ids of h2p) if (ids.some((id) => out.has(id))) for (const id of ids) out.add(id);
  return out;
}

export const appIdOfPath = (name) => /^(M-[0-9A-Fa-f]{4})\/(\1_A-[^/]+)\.xml$/.exec(name)?.[2] ?? null;

const HARDWARE_RE = /^(M-[0-9A-Fa-f]{4})\/Hardware\.xml$/;
const CATALOG_RE = /^(M-[0-9A-Fa-f]{4})\/Catalog\.xml$/;
export const isShareProductXml = (name) => HARDWARE_RE.test(name) || CATALOG_RE.test(name);

export const manufacturerOf = (doc) => child(child(child(doc, 'KNX'), 'ManufacturerData'), 'Manufacturer');

export function dropTranslations(mf, drop) {
  for (const lang of kids(child(mf, 'Languages'), 'Language')) lang.children = lang.children.filter((u) => !(u.name === 'TranslationUnit' && drop(u.attrs.RefId ?? '')));
}

export function pruneHardware(text, { refsOf, keepsHardware = () => false }) {
  const doc = parseXml(text);
  const mf = manufacturerOf(doc);
  const gone = { h2p: new Set(), ids: new Set(), hw: new Set() };
  let changed = false;
  let refs = 0;
  const hwParent = child(mf, 'Hardware');
  for (const hw of kids(hwParent, 'Hardware')) {
    const hps = child(hw, 'Hardware2Programs');
    const had = kids(hps, 'Hardware2Program').length;
    for (const hp of kids(hps, 'Hardware2Program')) {
      const all = kids(hp, 'ApplicationProgramRef');
      const keep = refsOf(hp, all, hw);
      if (!keep) { gone.h2p.add(hp.attrs.Id); gone.ids.add(hp.attrs.Id); continue; }
      if (keep.length < all.length) {
        refs += all.length - keep.length;
        hp.children = hp.children.filter((c) => c.name !== 'ApplicationProgramRef' || keep.includes(c));
        changed = true;
      }
    }
    if (hps) hps.children = hps.children.filter((c) => c.name !== 'Hardware2Program' || !gone.h2p.has(c.attrs.Id));
    if (had && !kids(hps, 'Hardware2Program').length && !keepsHardware(hw)) {
      gone.ids.add(hw.attrs.Id);
      gone.hw.add(hw.attrs.Id);
      for (const p of kids(child(hw, 'Products'), 'Product')) gone.ids.add(p.attrs.Id);
    }
  }
  if (gone.ids.size) {
    changed = true;
    if (hwParent) hwParent.children = hwParent.children.filter((c) => c.name !== 'Hardware' || !gone.hw.has(c.attrs.Id));
    dropTranslations(mf, (ref) => gone.ids.has(ref) || [...gone.hw].some((h) => ref.startsWith(`${h}_`)));
  }
  return { doc, changed, refs, gone };
}

export function pruneCatalog(text, drop) {
  const doc = parseXml(text);
  const mf = manufacturerOf(doc);
  const goneItems = new Set();
  const goneSections = new Set();
  const prune = (el) => {
    for (const c of [...el.children]) {
      if (c.name === 'CatalogItem') {
        if (drop(c)) { goneItems.add(c.attrs.Id); el.children = el.children.filter((x) => x !== c); }
      } else if (c.name === 'CatalogSection') {
        prune(c);
        if (!c.children.length) { goneSections.add(c.attrs.Id); el.children = el.children.filter((x) => x !== c); }
      }
    }
  };
  const cat = child(mf, 'Catalog');
  if (cat) prune(cat);
  if (goneItems.size) dropTranslations(mf, (ref) => goneItems.has(ref) || goneSections.has(ref));
  return { doc, changed: goneItems.size > 0 };
}

export function restrictShareProducts(texts, has) {
  const out = new Map();
  let refs = 0;
  const dropped = new Map();
  for (const [name, text] of texts) {
    const m = HARDWARE_RE.exec(name);
    if (!m) continue;
    const r = pruneHardware(text, { refsOf: (hp, all) => { const keep = all.filter((x) => has(x.attrs.RefId)); return keep.length ? keep : null; } });
    refs += r.refs;
    dropped.set(m[1], r.gone.ids);
    if (r.changed) out.set(name, writeXml(child(r.doc, 'KNX')));
  }
  for (const [name, text] of texts) {
    const gone = dropped.get(CATALOG_RE.exec(name)?.[1]);
    if (!gone?.size) continue;
    const r = pruneCatalog(text, (c) => gone.has(c.attrs.Hardware2ProgramRefId ?? '') || gone.has(c.attrs.ProductRefId ?? ''));
    if (r.changed) out.set(name, writeXml(child(r.doc, 'KNX')));
  }
  return { texts: out, refs };
}

export const dropWarning = (count) => ({
  code: 'shareAppRefs',
  text: count === 1
    ? N_('1 Verweis auf eine Applikation ohne Produktdatei (nicht im Projektkatalog bzw. in der Datei) wurde aus der Hardware.xml entfernt.')
    : N_('{count} Verweise auf Applikationen ohne Produktdatei (nicht im Projektkatalog bzw. in der Datei) wurden aus der Hardware.xml entfernt.'),
  params: { count },
});

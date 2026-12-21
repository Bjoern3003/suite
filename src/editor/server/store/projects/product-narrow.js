import { hardwareOfItem } from './product-index.js';
import { baggageFilesOf, baggageRefsIn } from './product-folder.js';
import { chosenProduct, sameAppId } from '../../../../shared/core/meta.js';
import { isCp437Name } from '../../../../shared/core/knxproj-container.js';
import { writeXml } from '../../../../shared/core/knxproj-write.js';
import { appIdOfPath, dropTranslations, manufacturerOf, pruneCatalog } from '../../../../shared/core/share-products.js';
import { child, kids, parseXml } from '../../../../shared/core/xml.js';
import { normPath } from '../../../../shared/core/zip-path.js';
import { decodeText, rawZipEntry, readZipDirectory, readZipEntry } from '../../knxproj/container.js';
import { planTidy } from '../../knxproj/product-tidy.js';
import { writeZip } from '../../knxproj/zip-write.js';

export function partOf({ apps, items }, index, chosen, same = new Set()) {
  const only = chosen.item && same.has(chosen.appId) ? chosenProduct({ apps: [], items }, chosen)?.item?.id : null;
  if (only) return items.length === 1 && apps.length === 1 ? null : { apps: [chosen.appId], items: [], only };
  const loose = items.filter((i) => !i.appId);
  const hasApp = (id) => index.some((e) => e.apps.some((a) => sameAppId(a.id, id)));
  const hasItem = (id) => index.some((e) => !e.apps.length && e.items.some((i) => hardwareOfItem(i.id) === hardwareOfItem(id)));
  const own = chosen.appId ? { apps: apps.filter((id) => id === chosen.appId), items: [] } : { apps: [], items: loose.filter((i) => hardwareOfItem(i.id) === hardwareOfItem(chosen.item)).map((i) => i.id) };
  if (!own.apps.length && !own.items.length) return null;
  const there = chosen.appId ? hasApp(chosen.appId) : hasItem(chosen.item);
  const part = there ? own : { apps: apps.filter((id) => !hasApp(id)), items: loose.map((i) => i.id).filter((id) => !hasItem(id)) };
  return part.apps.length === apps.length && part.items.length === loose.length ? null : part;
}

export function narrowKnxprod(buffer, part, items) {
  const entries = readZipDirectory(buffer).filter((e) => !e.dir).map((e) => ({ e, name: normPath(e.name) }));
  const at = new Map(entries.map((x) => [x.name.toLowerCase(), x.e]));
  const stays = new Set();
  const goes = new Set();
  for (const { e, name } of entries) {
    const app = appIdOfPath(name);
    if (!app) continue;
    const list = at.get(`${name.slice(0, 6)}/Baggages.xml`.toLowerCase());
    const set = part.apps.includes(app) ? stays : goes;
    set.add(name.toLowerCase());
    if (list) for (const n of baggageFilesOf(name.slice(0, 6), baggageRefsIn(readZipEntry(buffer, e).toString('latin1')), decodeText(readZipEntry(buffer, list)))) set.add(n.toLowerCase());
  }
  const kept = entries.filter(({ name }) => !/^M-[0-9A-Fa-f]{4}\.signature$/.test(name) && (stays.has(name.toLowerCase()) || !goes.has(name.toLowerCase())));
  const write = (edits) => writeZip(kept.filter(({ name }) => edits.get(name) !== null).map(({ e, name }) => ({ name: e.name, cp437: isCp437Name(e), ...(edits.has(name) ? { data: edits.get(name) } : { raw: rawZipEntry(buffer, e) }) })));
  const smaller = write(new Map());
  const left = items.filter((i) => (i.appId ? !part.apps.includes(i.appId) : !part.items.includes(i.id))).map((i) => i.id);
  const plan = planTidy({
    stay: [{ pid: 'file', buffer: smaller, apps: part.apps, items: items.map((i) => i.id).filter((id) => !left.includes(id)) }],
    leaving: [{ pid: 'left', apps: [], items: left, files: () => ({ dir: [], read: () => null, close() {} }) }],
    used: { h2p: new Set(), products: new Set() },
  });
  const edits = plan.products.get('file') ?? new Map();
  if (part.only) {
    const textOf = (name) => decodeText(edits.get(name) ?? readZipEntry(buffer, at.get(name.toLowerCase())));
    const [catalog, hardware] = ['Catalog', 'Hardware'].map((n) => `${part.only.slice(0, 6)}/${n}.xml`);
    const one = onlyProduct(textOf(catalog), textOf(hardware), part.only);
    edits.set(catalog, Buffer.from(one.catalog, 'utf8')).set(hardware, Buffer.from(one.hardware, 'utf8'));
  }
  return write(edits);
}

function onlyProduct(catalogText, hardwareText, id) {
  let item = null;
  const catalog = pruneCatalog(catalogText, (c) => { if (c.attrs.Id !== id) return true; item = c.attrs; return false; }).doc;
  const hardware = parseXml(hardwareText);
  const mf = manufacturerOf(hardware);
  const box = child(mf, 'Hardware');
  const keeps = new Set([item.ProductRefId, item.Hardware2ProgramRefId]);
  box.children = kids(box, 'Hardware').filter((hw) => kids(child(hw, 'Products'), 'Product').some((p) => p.attrs.Id === item.ProductRefId));
  for (const hw of box.children) {
    keeps.add(hw.attrs.Id);
    for (const list of hw.children) if (list.name === 'Products' || list.name === 'Hardware2Programs') list.children = list.children.filter((c) => keeps.has(c.attrs.Id));
  }
  dropTranslations(mf, (ref) => !keeps.has(ref));
  return { catalog: writeXml(child(catalog, 'KNX')), hardware: writeXml(child(hardware, 'KNX')) };
}

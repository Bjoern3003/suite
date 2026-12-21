import { rewriteProduct, walk, unchanged } from './legacy.js';
import { md5 } from '../apphash.js';
import { schemaOfXml } from '../schema.js';
import { ConvertError } from '../errors.js';
import { legacyHandler, repCollector, normalizeTree, writeLegacy, streamResult, StreamUnsupported } from './legacy-stream.js';
import { streamRewrite, WINDOW } from '../stream.js';

const FROM = 11;
const TO = 12;

const RE_PARAM_TEXT = /\{\{(\d+)(:(.*?))?\}\}/s;
const RE_REF_NUMBER = /(?<=\{\{)\d+(?=(:.*?)?\}\})/gs;
const RE_NESTED_PB = /\{\{PB-(\d+) ?(H=\d+)?\}\}(.*)/s;
const PB_END = '{{/PB}}';
const NS_FROM = 'http://knx.org/xml/project/11';
const NS_TO = 'http://knx.org/xml/project/12';
const COLOR_HSV = '^#[0-9a-fA-F]{6}$(?# TypeColor:HSV)';
const COLOR_RGB = '^#[0-9a-fA-F]{6}$(?# TypeColor:RGB)';
const MASK_SYSTEM300 = 'MV-0300';
const MASK_SYSTEM300_NEW = 'MV-0300-01000001000000000000';
const EMPTY_VALUE_APPS = [['M-0001', 32515, 1, null], ['M-0001', 32778, 1, null], ['M-0029', 57344, 16, 'M-0001'], ['M-004C', 24705, 1, 'M-0001']];
const BINARY_BAGGAGE = /\.(dll|exe|msi)$/i;

const kidsOf = (e, name) => e.children.filter((c) => c.name === name);
const childOf = (e, name) => e?.children.find((c) => c.name === name);
const isTrue = (v) => v === '1' || String(v ?? '').toLowerCase() === 'true';
const hex2 = (b) => b.toString(16).padStart(2, '0');

export function baggageFileIntegrity(name, bytes) {
  if (!BINARY_BAGGAGE.test(name)) return '00000000';
  const h = md5(bytes);
  return [0, 1, 2, 3].map((i) => hex2(h[i] ^ h[i + 4] ^ h[i + 8] ^ h[i + 12])).join('').toUpperCase();
}

function baggageLookup(baggages) {
  if (!baggages) return null;
  const m = new Map();
  for (const [k, v] of baggages instanceof Map ? baggages : Object.entries(baggages)) m.set(k.replace(/\\/g, '/').toLowerCase(), v);
  return (p) => m.get(p.toLowerCase());
}

function baggageIntegrity(manu, ctx, rep) {
  const dir = String(ctx.name ?? '').replace(/\\/g, '/').replace(/\/[^/]*$/, '');
  const get = baggageLookup(ctx.options?.baggages);
  for (const b of kidsOf(childOf(manu, 'Baggages') ?? { children: [] }, 'Baggage')) {
    const name = b.attrs.Name ?? '';
    const path = [dir, 'Baggages', b.attrs.TargetPath || null, name].filter((x) => x !== null && x !== '').join('/').replace(/\\/g, '/');
    const bytes = get?.(path);
    if (!bytes && (get || BINARY_BAGGAGE.test(name))) { rep.note('baggageFileMissing', { baggage: b.attrs.Id, path }); continue; }
    if (!b.children.length) b.children.push({ name: 'FileInfo', attrs: {}, children: [] });
    b.attrs.FileIntegrity = BINARY_BAGGAGE.test(name) ? baggageFileIntegrity(name, bytes) : '00000000';
  }
}

function infraredDecoder(manu, app) {
  if (manu.attrs.RefId !== 'M-0001' || app.attrs.ApplicationNumber !== '32515' || app.attrs.ApplicationVersion !== '1') return;
  const statics = childOf(app, 'Static');
  const pt = kidsOf(childOf(statics, 'ParameterTypes') ?? { children: [] }, 'ParameterType').find((t) => t.attrs.Name === 'DummyParameterTypeNumber8');
  if (!pt) return;
  const oldId = pt.attrs.Id;
  pt.attrs.Name = 'DummyParameterTypeNone';
  pt.attrs.Id = oldId.replace('DummyParameterTypeNumber8', 'DummyParameterTypeNone');
  pt.children = pt.children.filter((c) => c.name !== 'TypeNumber');
  pt.children.push({ name: 'TypeNone', attrs: {}, children: [] });
  const p = kidsOf(childOf(statics, 'Parameters') ?? { children: [] }, 'Parameter').find((x) => x.attrs.ParameterType === oldId);
  if (!p) return;
  p.attrs.ParameterType = pt.attrs.Id;
  p.children = p.children.filter((c) => c.name !== 'Memory');
}

function parameterValues(manu, app) {
  const statics = childOf(app, 'Static');
  const types = kidsOf(childOf(statics, 'ParameterTypes') ?? { children: [] }, 'ParameterType');
  const parameters = childOf(statics, 'Parameters');
  const none = new Set(types.filter((t) => childOf(t, 'TypeNone')).map((t) => t.attrs.Id));
  if (none.size && parameters) {
    walk(parameters, (e) => { if (e.name === 'Parameter' && none.has(e.attrs.ParameterType) && e.attrs.Value !== undefined) e.attrs.Value = ''; });
  }
  const key = [manu.attrs.RefId, Number(app.attrs.ApplicationNumber), Number(app.attrs.ApplicationVersion), app.attrs.OriginalManufacturer ?? null];
  if (!parameters || !EMPTY_VALUE_APPS.some((k) => k.every((v, i) => v === key[i]))) return;
  const byId = new Map(types.map((t) => [t.attrs.Id, t]));
  for (const p of kidsOf(parameters, 'Parameter')) {
    if (p.attrs.Value !== '') continue;
    const first = byId.get(p.attrs.ParameterType)?.children[0];
    p.attrs.Value = first?.name === 'TypeNumber' ? first.attrs.minInclusive ?? '' : '';
  }
}

function renameElements(dynamic, rep) {
  const parents = [];
  walk(dynamic, (e) => { if (e.children.some((c) => c.name === 'ParameterBlockRename')) parents.push(e); });
  for (const p of parents) {
    const old = p.children.filter((c) => c.name === 'ParameterBlockRename');
    p.children = p.children.filter((c) => c.name !== 'ParameterBlockRename');
    for (const o of old) {
      const a = o.attrs;
      const attrs = { Id: a.Id ?? '', RefId: a.RefId ?? '' };
      if (a.Name !== undefined) attrs.Name = a.Name;
      attrs.Text = a.Text ?? '';
      if (a.InternalDescription !== undefined) attrs.InternalDescription = a.InternalDescription;
      p.children.push({ name: 'Rename', attrs, children: [] });
      rep.renamed('ParameterBlockRename', 'Rename');
    }
  }
}

function translationElements(manu) {
  const out = [];
  for (const lang of kidsOf(childOf(manu, 'Languages') ?? { children: [] }, 'Language')) {
    for (const unit of kidsOf(lang, 'TranslationUnit')) for (const te of kidsOf(unit, 'TranslationElement')) out.push({ unit, te });
  }
  return out;
}

function visibleDescriptions(manu, apps, rep) {
  const ids = new Set();
  for (const app of apps) {
    const statics = childOf(app, 'Static');
    const objects = [...kidsOf(childOf(statics, 'ComObjectTable') ?? { children: [] }, 'ComObject'), ...kidsOf(childOf(statics, 'ComObjectRefs') ?? { children: [] }, 'ComObjectRef')];
    for (const o of objects) {
      if (o.attrs.VisibleDescription === undefined) continue;
      delete o.attrs.VisibleDescription;
      rep.drop(o.name, 'VisibleDescription');
      if (o.attrs.Id !== undefined) ids.add(o.attrs.Id);
    }
  }
  if (!ids.size) return;
  for (const { unit, te } of translationElements(manu)) {
    if (!ids.has(te.attrs.RefId)) continue;
    const i = te.children.findIndex((c) => c.name === 'Translation' && c.attrs.AttributeName === 'VisibleDescription');
    if (i >= 0) { te.children.splice(i, 1); rep.drop('Translation', 'VisibleDescription'); }
    if (!te.children.length) unit.children = unit.children.filter((c) => c !== te);
  }
}

function nestedParameterBlocks(dynamic, manu, prgId) {
  const containers = [];
  const parentOf = new Map();
  walk(dynamic, (e) => {
    for (const k of e.children) parentOf.set(k, e);
    if (e !== dynamic && (e.name === 'ParameterBlock' || e.name === 'when')) containers.push(e);
  });
  const toBlock = new Map();
  const closers = new Set();
  const moves = [];
  const after = new Map();
  const blockOf = new Map();
  for (const c of containers) {
    const levels = new Map([[0, c]]);
    const lastAt = new Map();
    let level = 0;
    let prev = null;
    for (const k of [...c.children]) {
      const text = k.name === 'ParameterSeparator' ? k.attrs.Text : undefined;
      const m = text !== undefined ? RE_NESTED_PB.exec(text) : null;
      if (m) {
        if (level < 0) throw new ConvertError('xmlInvalid', `ParameterSeparator „{{/PB}}“ ohne öffnenden Block (${k.attrs.Id ?? ''}).`, { id: k.attrs.Id });
        const pb = { name: 'ParameterBlock', attrs: { Id: `${prgId}_PB-${m[1]}`, Text: m[3] }, children: [] };
        if (m[2]) pb.attrs.HelpTopic = m[2].replace('H=', '');
        if (k.attrs.Access !== undefined) pb.attrs.Access = k.attrs.Access;
        const parent = levels.get(level);
        moves.push([pb, parent]);
        if (parent.children.length) {
          const ref = lastAt.has(level) ? lastAt.get(level) : prev;
          if (ref) after.set(pb, ref);
        }
        lastAt.set(level, k);
        level++;
        levels.set(level, pb);
        if (k.attrs.Id !== undefined) toBlock.set(k.attrs.Id, pb.attrs.Id);
        blockOf.set(k, pb);
      } else if (text === PB_END) {
        levels.delete(level);
        level--;
        if (k.attrs.Id !== undefined) closers.add(k.attrs.Id);
      } else {
        if (level > 0) moves.push([k, levels.get(level)]);
        lastAt.set(level, k);
      }
      prev = k;
    }
  }
  if (!toBlock.size && !closers.size) return;
  for (const [k, parent] of moves) {
    const old = parentOf.get(k);
    if (old) old.children.splice(old.children.indexOf(k), 1);
    let ref = after.get(k);
    if (ref && blockOf.has(ref)) ref = blockOf.get(ref);
    const at = ref ? parent.children.indexOf(ref) : -1;
    if (at >= 0) parent.children.splice(at + 1, 0, k); else parent.children.push(k);
    parentOf.set(k, parent);
  }
  walk(dynamic, (e) => {
    if (e.children.some((k) => k.name === 'ParameterSeparator')) {
      e.children = e.children.filter((k) => k.name !== 'ParameterSeparator' || !(toBlock.has(k.attrs.Id) || closers.has(k.attrs.Id)));
    }
  });
  for (const { unit, te } of translationElements(manu)) {
    const id = te.attrs.RefId;
    if (closers.has(id)) { unit.children = unit.children.filter((x) => x !== te); continue; }
    if (!toBlock.has(id)) continue;
    te.attrs.RefId = toBlock.get(id);
    const first = te.children[0];
    if (first && first.attrs.Text !== undefined) first.attrs.Text = RE_NESTED_PB.exec(first.attrs.Text)?.[3] ?? '';
  }
}

function textParameterRefs(elements, parameterRefs, manu, rep) {
  const changed = new Set();
  let byNumber = null;
  const refOf = (n) => {
    if (!byNumber) {
      byNumber = new Map();
      for (const r of parameterRefs) {
        const id = String(r.attrs.Id ?? '');
        const at = id.lastIndexOf('_R-');
        const key = at >= 0 ? id.slice(at + 3) : null;
        if (key !== null && !byNumber.has(key)) byNumber.set(key, r);
      }
    }
    return byNumber.get(n);
  };
  for (const e of elements) {
    const text = e.attrs.Text;
    if (text === undefined || !text.includes('{{') || !text.includes('}}')) continue;
    const m = RE_PARAM_TEXT.exec(text);
    if (!m) continue;
    const ref = refOf(m[1]);
    if (!ref) { rep.note('textParameterRefMissing', { element: e.attrs.Id, number: m[1] }); continue; }
    e.attrs.TextParameterRefId = ref.attrs.Id;
    e.attrs.Text = text.replace(RE_REF_NUMBER, '0');
    if (e.attrs.Id !== undefined) changed.add(e.attrs.Id);
  }
  if (!changed.size) return;
  for (const { te } of translationElements(manu)) {
    if (!changed.has(te.attrs.RefId)) continue;
    const tr = te.children.find((c) => c.name === 'Translation' && c.attrs.AttributeName === 'Text');
    if (tr && tr.attrs.Text !== undefined && RE_PARAM_TEXT.test(tr.attrs.Text)) tr.attrs.Text = tr.attrs.Text.replace(RE_REF_NUMBER, '0');
  }
}

function typeColor(app) {
  for (const pt of kidsOf(childOf(childOf(app, 'Static'), 'ParameterTypes') ?? { children: [] }, 'ParameterType')) {
    for (const t of kidsOf(pt, 'TypeText')) {
      if (t.attrs.SizeInBit !== '56') continue;
      const space = t.attrs.Pattern === COLOR_HSV ? 'HSV' : t.attrs.Pattern === COLOR_RGB ? 'RGB' : null;
      if (!space) continue;
      pt.children = pt.children.filter((c) => c !== t);
      pt.children.push({ name: 'TypeColor', attrs: { Space: space }, children: [] });
    }
  }
}

function schemaHacks(manu, app, rep) {
  if (isTrue(app.attrs.ConvertedFromPreEts4Data) || isTrue(app.attrs.PreEts4Style)) return;
  const prgId = app.attrs.Id;
  const statics = childOf(app, 'Static');
  const dynamic = childOf(app, 'Dynamic');
  const parameterRefs = kidsOf(childOf(statics, 'ParameterRefs') ?? { children: [] }, 'ParameterRef');
  if (dynamic) nestedParameterBlocks(dynamic, manu, prgId);
  const blocks = [];
  if (dynamic) walk(dynamic, (e) => { if (e.name === 'ParameterBlock') blocks.push(e); });
  textParameterRefs(blocks, parameterRefs, manu, rep);
  textParameterRefs(kidsOf(childOf(statics, 'ComObjectRefs') ?? { children: [] }, 'ComObjectRef'), parameterRefs, manu, rep);
  typeColor(app);
}

export function hardwareAndCatalog(manu, rep) {
  const seenH2p = new Set();
  for (const hw of kidsOf(childOf(manu, 'Hardware') ?? { children: [] }, 'Hardware')) {
    for (const list of kidsOf(hw, 'Hardware2Programs')) {
      list.children = list.children.filter((h) => {
        if (h.name !== 'Hardware2Program' || h.attrs.Id === undefined) return true;
        if (!seenH2p.has(h.attrs.Id)) { seenH2p.add(h.attrs.Id); return true; }
        rep.drop('Hardware2Program', '');
        return false;
      });
    }
  }
  const catalog = childOf(manu, 'Catalog');
  if (!catalog) return;
  const items = [];
  const parentOf = new Map();
  walk(catalog, (e) => { for (const k of e.children) { parentOf.set(k, e); if (k.name === 'CatalogItem') items.push(k); } });
  const ids = new Map();
  for (const it of items) {
    const a = it.attrs;
    const part = (a.ProductRefId ?? ' _P- ').split('_P-')[1];
    if (a.Id === undefined || a.Hardware2ProgramRefId === undefined || part === undefined) continue;
    const id = `${a.Hardware2ProgramRefId}_CI-${part}-${a.Number ?? ''}`;
    if (id !== a.Id) { ids.set(a.Id, id); a.Id = id; }
  }
  if (ids.size) {
    walk(catalog, (e) => { if (e.name === 'TranslationElement' && ids.has(e.attrs.RefId)) e.attrs.RefId = ids.get(e.attrs.RefId); });
    for (const lang of kidsOf(childOf(manu, 'Languages') ?? { children: [] }, 'Language')) {
      walk(lang, (e) => { if (e.name === 'TranslationElement' && ids.has(e.attrs.RefId)) e.attrs.RefId = ids.get(e.attrs.RefId); });
    }
  }
  const seen = new Set();
  for (const it of items) {
    if (it.attrs.Id === undefined) continue;
    if (!seen.has(it.attrs.Id)) { seen.add(it.attrs.Id); continue; }
    const p = parentOf.get(it);
    p.children = p.children.filter((c) => c !== it);
    rep.drop('CatalogItem', '');
  }
}

function productTree(text, ctx = {}) {
  return rewriteProduct(text, ctx, {
    from: FROM, to: TO,
    edit(knx, rep) {
      walk(knx, (e) => {
        for (const [k, v] of Object.entries(e.attrs)) if (v.includes(NS_FROM)) e.attrs[k] = v.replaceAll(NS_FROM, NS_TO);
        if (typeof e.text === 'string' && e.text.includes(NS_FROM)) e.text = e.text.replaceAll(NS_FROM, NS_TO);
        for (const t of e.texts ?? []) if (t.text.includes(NS_FROM)) t.text = t.text.replaceAll(NS_FROM, NS_TO);
      });
      for (const manu of kidsOf(childOf(knx, 'ManufacturerData') ?? { children: [] }, 'Manufacturer')) {
        const apps = kidsOf(childOf(manu, 'ApplicationPrograms') ?? { children: [] }, 'ApplicationProgram');
        hardwareAndCatalog(manu, rep);
        baggageIntegrity(manu, ctx, rep);
        for (const app of apps) { infraredDecoder(manu, app); parameterValues(manu, app); }
        for (const app of apps) if (app.attrs.MaskVersion === MASK_SYSTEM300) app.attrs.MaskVersion = MASK_SYSTEM300_NEW;
        for (const app of apps) { const d = childOf(app, 'Dynamic'); if (d) renameElements(d, rep); }
        for (const b of kidsOf(childOf(manu, 'Baggages') ?? { children: [] }, 'Baggage')) {
          for (const a of ['InstallOnImport', 'GroupAddresses16BitEnabled']) if (b.attrs[a] !== undefined) { delete b.attrs[a]; rep.drop('Baggage', a); }
          const i = b.children.findIndex((c) => c.name === 'Data');
          if (i >= 0) { b.children.splice(i, 1); rep.drop('Baggage/Data', ''); }
        }
        visibleDescriptions(manu, apps, rep);
        walk(childOf(manu, 'Catalog') ?? { children: [] }, (e) => {
          if (e.name === 'CatalogItem' && e.attrs.MediumTypes !== undefined) { delete e.attrs.MediumTypes; rep.drop('CatalogItem', 'MediumTypes'); }
        });
        for (const app of apps) {
          const d = childOf(app, 'Dynamic');
          if (d) walk(d, (e) => { if (e.name === 'ParameterSeparator') e.attrs.HorizontalRuler = e.attrs.Text ? 'false' : 'true'; });
          const options = childOf(childOf(app, 'Static'), 'Options');
          if (options) options.attrs.DownloadInvisibleParameters = 'Background';
        }
        if (apps[0]) schemaHacks(manu, apps[0], rep);
      }
      walk(knx, (e) => { if (!e.children.length && typeof e.text === 'string' && !/[^ \t\r\n]/.test(e.text)) delete e.text; });
    },
  });
}

const REFUSE = new Set(['Hardware', 'Catalog', 'Product', 'Baggages', 'ParameterBlockRename']);
const MASK_KEYS = EMPTY_VALUE_APPS;
function productFacts(text) {
  const f = { apps: 0, manus: 0, pre: false, none: new Set(), ids: new Set(), refused: null };
  let curType = null;
  const handler = {
    start(el, path) {
      const parent = path[path.length - 1];
      if (REFUSE.has(el.name)) throw new StreamUnsupported(el.name);
      if (el.name === 'Manufacturer' && path.length === 2) { if (++f.manus > 1) throw new StreamUnsupported('mehrere Hersteller'); f.ref = el.attrs.RefId; }
      else if (el.name === 'ApplicationProgram' && parent === 'ApplicationPrograms') {
        if (++f.apps > 1) throw new StreamUnsupported('mehrere Applikationen');
        f.pre = isTrue(el.attrs.ConvertedFromPreEts4Data) || isTrue(el.attrs.PreEts4Style);
        const key = [f.ref, Number(el.attrs.ApplicationNumber), Number(el.attrs.ApplicationVersion), el.attrs.OriginalManufacturer ?? null];
        if (MASK_KEYS.some((k) => k.every((v, i) => v === key[i]))) throw new StreamUnsupported('Applikation mit Wertetabelle');
        if (f.ref === 'M-0001' && el.attrs.ApplicationNumber === '32515' && el.attrs.ApplicationVersion === '1') throw new StreamUnsupported('DummyParameterTypeNumber8');
      } else if (el.name === 'ParameterType' && parent === 'ParameterTypes') curType = el.attrs.Id;
      else if (el.name === 'TypeNone' && parent === 'ParameterType') { if (curType !== undefined) f.none.add(curType); }
      else if ((el.name === 'ComObject' && parent === 'ComObjectTable') || (el.name === 'ComObjectRef' && parent === 'ComObjectRefs')) {
        if (el.attrs.VisibleDescription !== undefined && el.attrs.Id !== undefined) f.ids.add(el.attrs.Id);
      }
      if (!f.pre && f.apps) {
        const t = el.attrs.Text;
        if (el.name === 'ParameterSeparator' && t !== undefined && (RE_NESTED_PB.test(t) || t === PB_END)) throw new StreamUnsupported('verschachtelte ParameterBlocks');
        if ((el.name === 'ParameterBlock' || (el.name === 'ComObjectRef' && parent === 'ComObjectRefs')) && t !== undefined && t.includes('{{') && t.includes('}}') && RE_PARAM_TEXT.test(t)) throw new StreamUnsupported('TextParameterRefId');
      }
      return undefined;
    },
  };
  streamRewrite(text, handler, { dry: true });
  return f;
}

function productStream(text, ctx, opts = {}) {
  const f = productFacts(text);
  const { rep, report } = repCollector();
  const drops = { ComObject: 0, ComObjectRef: 0, Translation: 0 };
  const handler = legacyHandler({
    to: TO, nsFrom: NS_FROM, nsTo: NS_TO, ctx, refuse: REFUSE,
    own(el, path) {
      const parent = path[path.length - 1];
      switch (el.name) {
        case 'ApplicationProgram':
          if (parent === 'ApplicationPrograms' && el.attrs.MaskVersion === MASK_SYSTEM300) el.attrs.MaskVersion = MASK_SYSTEM300_NEW;
          return undefined;
        case 'Options':
          if (parent === 'Static' && path[path.length - 2] === 'ApplicationProgram' && !f.optionsDone) { f.optionsDone = true; el.attrs.DownloadInvisibleParameters = 'Background'; }
          return undefined;
        case 'Parameter':
          if (f.none.size && path.includes('Parameters') && path[path.indexOf('Parameters') - 1] === 'Static' && f.none.has(el.attrs.ParameterType) && el.attrs.Value !== undefined) el.attrs.Value = '';
          return undefined;
        case 'ComObject':
        case 'ComObjectRef':
          if ((parent === 'ComObjectTable' || parent === 'ComObjectRefs') && el.attrs.VisibleDescription !== undefined) { delete el.attrs.VisibleDescription; drops[el.name]++; }
          return undefined;
        case 'ParameterSeparator': {
          const d = path.indexOf('Dynamic');
          if (d > 0 && path[d - 1] === 'ApplicationProgram') el.attrs.HorizontalRuler = el.attrs.Text ? 'false' : 'true';
          return undefined;
        }
        case 'ParameterType':
          return !f.pre && parent === 'ParameterTypes' ? WINDOW : undefined;
        case 'TranslationUnit':
          return f.ids.size && path.length === 5 && path[3] === 'Languages' ? WINDOW : undefined;
        default:
          return undefined;
      }
    },
    ownWindow(tree) {
      normalizeTree(tree, NS_FROM, NS_TO);
      if (tree.name === 'ParameterType') {
        for (const t of tree.children.filter((c) => c.name === 'TypeText')) {
          if (t.attrs.SizeInBit !== '56') continue;
          const space = t.attrs.Pattern === COLOR_HSV ? 'HSV' : t.attrs.Pattern === COLOR_RGB ? 'RGB' : null;
          if (!space) continue;
          tree.children = tree.children.filter((c) => c !== t);
          tree.children.push({ name: 'TypeColor', attrs: { Space: space }, children: [] });
        }
        return [tree];
      }
      for (const te of tree.children.filter((c) => c.name === 'TranslationElement')) {
        if (!f.ids.has(te.attrs.RefId)) continue;
        const i = te.children.findIndex((c) => c.name === 'Translation' && c.attrs.AttributeName === 'VisibleDescription');
        if (i >= 0) { te.children.splice(i, 1); drops.Translation++; }
        if (!te.children.length) tree.children = tree.children.filter((c) => c !== te);
      }
      return [tree];
    },
  });
  const out = writeLegacy(text, handler, opts);
  if (drops.ComObject) rep.drop('ComObject', 'VisibleDescription', drops.ComObject);
  if (drops.ComObjectRef) rep.drop('ComObjectRef', 'VisibleDescription', drops.ComObjectRef);
  if (drops.Translation) rep.drop('Translation', 'VisibleDescription', drops.Translation);
  return streamResult(out, report());
}

function product(text, ctx = {}) {
  if (schemaOfXml(text) !== FROM) return unchanged(text);
  try { return productStream(text, ctx); } catch (e) { if (!(e instanceof StreamUnsupported)) throw e; }
  return productTree(text, ctx);
}

const project = (text) => unchanged(text);

export const step11to12 = { id: 'step11to12', from: FROM, to: TO, project, product, productTree, productStream };

import { parseXml, child, writeXml } from '../xml.js';
import { schemaOfXml } from '../schema.js';
import { setRoot, emptyReport } from './step20to21.js';
import { headOf, unchanged, walk, rewriteProduct } from './legacy.js';
import { hardwareAndCatalog } from './step11to12.js';
import { legacyHandler, repCollector, normalizeTree, writeLegacy, streamResult, StreamUnsupported } from './legacy-stream.js';
import { WINDOW, DROP } from '../stream.js';

const FROM = 12;
const TO = 13;
const PUID_GONE = ['BinaryData', 'ParameterInstanceRef', 'ComObjectInstanceRef'];

const NS_FROM = 'http://knx.org/xml/project/12';
const NS_TO = 'http://knx.org/xml/project/13';
const EMPTY_VALUE_APPS = [['M-0001', 32515, 1, null], ['M-0001', 32778, 1, null], ['M-0029', 57344, 16, 'M-0001'], ['M-004C', 24705, 1, 'M-0001']];
const BROKEN_APPS = [['M-0001', 32778, 1, null]];
const EMPTY_SCRIPT_VBS = 'REM\\n';
const EMPTY_SCRIPT_OTHER = '//\\n';

const kidsOf = (e, name) => (e ? e.children.filter((c) => c.name === name) : []);
const childOf = (e, name) => e?.children.find((c) => c.name === name);
const isTrue = (v) => v === '1' || String(v ?? '').toLowerCase() === 'true';
const blank = (s) => !/[^ \t\r\n]/.test(s);
const appKey = (manu, app) => [manu.attrs.RefId, Number(app.attrs.ApplicationNumber), Number(app.attrs.ApplicationVersion), app.attrs.OriginalManufacturer ?? null];
const listed = (list, key) => list.some((k) => k.every((v, i) => v === key[i]));

function deviceCompare(app, rep) {
  if (!isTrue(app.attrs.PreEts4Style) && !isTrue(app.attrs.ConvertedFromPreEts4Data)) return;
  const statics = childOf(app, 'Static');
  if (!statics) return;
  const i = statics.children.findIndex((c) => c.name === 'DeviceCompare');
  if (i >= 0) { statics.children.splice(i, 1); rep.drop('DeviceCompare', ''); }
  const options = childOf(statics, 'Options');
  for (const a of ['Reconstructable', 'Comparable']) if (options?.attrs[a] !== undefined) { delete options.attrs[a]; rep.drop('Options', a); }
}

function parameterValues(manu, app) {
  const key = appKey(manu, app);
  const statics = childOf(app, 'Static');
  if (listed(EMPTY_VALUE_APPS, key) && statics) {
    const byId = new Map(kidsOf(childOf(statics, 'ParameterTypes'), 'ParameterType').map((t) => [t.attrs.Id, t]));
    const parameters = childOf(statics, 'Parameters');
    if (parameters) {
      walk(parameters, (p) => {
        if (p.name !== 'Parameter' || p.attrs.Value !== '') return;
        const first = byId.get(p.attrs.ParameterType)?.children[0];
        p.attrs.Value = first?.name === 'TypeNumber' ? first.attrs.minInclusive ?? '' : '';
      });
    }
  }
  if (listed(BROKEN_APPS, key)) app.attrs.Broken = 'true';
}

function emptyTransformations(app) {
  for (const calc of kidsOf(childOf(childOf(app, 'Static'), 'ParameterCalculations'), 'ParameterCalculation')) {
    for (const t of calc.children) {
      if (t.name !== 'RLTransformation' && t.name !== 'LRTransformation') continue;
      if (t.children.length || (typeof t.text === 'string' && !blank(t.text)) || t.texts?.some((x) => !blank(x.text))) continue;
      const vbs = calc.attrs.Language === undefined || calc.attrs.Language === 'VBScript';
      delete t.texts;
      t.text = vbs ? EMPTY_SCRIPT_VBS : EMPTY_SCRIPT_OTHER;
    }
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
      walk(knx, (e) => { if (!e.children.length && typeof e.text === 'string' && blank(e.text)) delete e.text; });
      for (const manu of kidsOf(childOf(knx, 'ManufacturerData'), 'Manufacturer')) {
        const app = kidsOf(childOf(manu, 'ApplicationPrograms'), 'ApplicationProgram')[0];
        if (app) { deviceCompare(app, rep); parameterValues(manu, app); emptyTransformations(app); }
        hardwareAndCatalog(manu, rep);
      }
    },
  });
}

const REFUSE = new Set(['Hardware', 'Catalog', 'Product']);
function productStream(text, ctx, opts = {}) {
  const { rep, report } = repCollector();
  let manuRef = null;
  let appsInManu = 0;
  let cur = null;
  const handler = legacyHandler({
    to: TO, nsFrom: NS_FROM, nsTo: NS_TO, ctx, refuse: REFUSE,
    own(el, path) {
      const parent = path[path.length - 1];
      if (el.name === 'Manufacturer' && path.length === 2) { manuRef = el.attrs.RefId; appsInManu = 0; }
      else if (el.name === 'ApplicationProgram' && parent === 'ApplicationPrograms' && ++appsInManu === 1) {
        if (listed(EMPTY_VALUE_APPS.concat(BROKEN_APPS), appKey({ attrs: { RefId: manuRef } }, el))) throw new StreamUnsupported('Applikation mit Wertetabelle');
        cur = { pre: isTrue(el.attrs.PreEts4Style) || isTrue(el.attrs.ConvertedFromPreEts4Data), compare: 0, options: [], optionsSeen: false };
      } else if (cur && parent === 'ApplicationProgram' && path.length === 5 && cur.static === undefined && el.name === 'Static') cur.static = true;
      else if (cur && cur.pre && el.name === 'DeviceCompare' && parent === 'Static' && cur.static) {
        if (++cur.compare > 1) throw new StreamUnsupported('mehrere DeviceCompare');
        return DROP;
      } else if (cur && cur.pre && el.name === 'Options' && parent === 'Static' && cur.static && !cur.optionsSeen) {
        cur.optionsSeen = true;
        for (const a of ['Reconstructable', 'Comparable']) if (el.attrs[a] !== undefined) { delete el.attrs[a]; cur.options.push(a); }
      } else if (cur && el.name === 'ParameterCalculation' && parent === 'ParameterCalculations' && cur.static) return WINDOW;
      return undefined;
    },
    ownWindow(tree) {
      normalizeTree(tree, NS_FROM, NS_TO);
      for (const t of tree.children) {
        if (t.name !== 'RLTransformation' && t.name !== 'LRTransformation') continue;
        if (t.children.length || (typeof t.text === 'string' && !blank(t.text))) continue;
        const vbs = tree.attrs.Language === undefined || tree.attrs.Language === 'VBScript';
        t.text = vbs ? EMPTY_SCRIPT_VBS : EMPTY_SCRIPT_OTHER;
      }
      return [tree];
    },
    end(el, info, path) {
      if (el.name === 'Static' && cur && path[path.length - 1] === 'ApplicationProgram') cur.static = false;
      if (el.name === 'ApplicationProgram' && cur && path[path.length - 1] === 'ApplicationPrograms' && appsInManu === 1) {
        if (cur.compare) rep.drop('DeviceCompare', '');
        for (const a of cur.options) rep.drop('Options', a);
        cur = null;
      }
    },
  });
  return streamResult(writeLegacy(text, handler, opts), report());
}

function product(text, ctx = {}) {
  if (schemaOfXml(text) !== FROM) return unchanged(text);
  try { return productStream(text, ctx); } catch (e) { if (!(e instanceof StreamUnsupported)) throw e; }
  return productTree(text, ctx);
}

function project(text, ctx = {}) {
  if (schemaOfXml(text) !== FROM) return unchanged(text);
  const knx = child(parseXml(text), 'KNX');
  const report = emptyReport();
  setRoot(knx, TO, headOf(ctx));
  if (ctx.role !== 'project') {
    const dropped = new Map();
    let multi = 0;
    walk(knx, (e) => {
      if (PUID_GONE.includes(e.name) && e.attrs.Puid !== undefined) { delete e.attrs.Puid; dropped.set(e.name, (dropped.get(e.name) ?? 0) + 1); }
      if (e.name === 'GroupAddress' && e.attrs.DatapointType !== undefined) {
        const list = e.attrs.DatapointType.trim().split(/\s+/);
        if (list.length > 1) { e.attrs.DatapointType = list[0]; multi++; }
      }
    });
    for (const [element, count] of dropped) report.dropped.push({ element, attribute: 'Puid', count });
    if (multi) report.notes.push({ code: 'datapointTypeFirstKept', params: { count: multi } });
  }
  return { text: writeXml(knx), changed: true, report };
}

export const step12to13 = { id: 'step12to13', from: FROM, to: TO, project, product, productTree, productStream };

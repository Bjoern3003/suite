import { parseXml, child, writeXml } from '../xml.js';
import { schemaOfXml } from '../schema.js';
import { setRoot, emptyReport } from './step20to21.js';
import { rewriteProduct, walk, unchanged, headOf } from './legacy.js';
import { hardwareAndCatalog } from './step11to12.js';
import { replacePlugins, finishPlugins } from './plugins13to14.js';
import { legacyHandler, repCollector, normalizeTree, writeLegacy, streamResult, StreamUnsupported } from './legacy-stream.js';
import { WINDOW } from '../stream.js';

const FROM = 13;
const TO = 14;
const LOADED_PLAIN = ['LoadedDeviceAuthenticationCode', 'LoadedDeviceManagementPassword'];

const NS_FROM = 'http://knx.org/xml/project/13';
const NS_TO = 'http://knx.org/xml/project/14';
const MASK_SYSTEM300 = 'MV-0300-01000000000000000000';
const SYSTEM300_PLUGIN = '{2C37063B-67BC-4CAD-9BCA-3BF516DA7995}';

const kidsOf = (e, name) => (e ? e.children.filter((c) => c.name === name) : []);
const childOf = (e, name) => e?.children.find((c) => c.name === name);
const blank = (s) => !/[^ \t\r\n]/.test(s);
const firstDeep = (e, name) => { for (const c of e.children) { if (c.name === name) return c; const d = firstDeep(c, name); if (d) return d; } return null; };

function system300(app) {
  if (app.attrs.MaskVersion !== MASK_SYSTEM300) return;
  let ext = firstDeep(app, 'Extension');
  const created = !ext;
  if (created) ext = { name: 'Extension', attrs: {}, children: [] };
  if (ext.attrs.EtsDownloadPlugin === undefined) ext.attrs.EtsDownloadPlugin = SYSTEM300_PLUGIN;
  if (!created) return;
  const statics = childOf(app, 'Static');
  if (!statics) return;
  const lp = statics.children.indexOf(childOf(statics, 'LoadProcedures'));
  statics.children.splice(lp >= 0 ? lp + 1 : Math.max(statics.children.length - 1, 0), 0, ext);
}

function tunnelingAddressIndices(app, rep) {
  const v = app.attrs.TunnelingAddressIndices;
  if (v === undefined) return;
  const list = { name: 'BusInterfaces', attrs: {}, children: v.split(' ').map((i) => ({ name: 'BusInterface', attrs: { AccessType: 'Tunneling', AddressIndex: i, Id: `${app.attrs.Id}_BI-${i}` }, children: [] })) };
  delete app.attrs.TunnelingAddressIndices;
  rep.note('tunnelingBusInterfacesCreated', { count: list.children.length });
  const statics = childOf(app, 'Static');
  if (!statics) return;
  const o = statics.children.indexOf(childOf(statics, 'Options'));
  statics.children.splice(o >= 0 ? o : statics.children.length, 0, list);
}

function horizontalRuler(app, rep) {
  const dyn = childOf(app, 'Dynamic');
  if (!dyn) return;
  const visit = (e, inBlock) => {
    for (const c of e.children) {
      if (c.name === 'ParameterSeparator' && inBlock) {
        if (c.attrs.HorizontalRuler !== undefined) { delete c.attrs.HorizontalRuler; rep.drop('ParameterSeparator', 'HorizontalRuler'); }
        const text = c.attrs.Text;
        if (text === undefined) continue;
        if (text === '') c.attrs.UIHint = 'HorizontalRuler';
        else if (blank(text)) c.attrs.Text = '';
      }
      visit(c, inBlock || c.name === 'ParameterBlock');
    }
  };
  visit(dyn, false);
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
      const manus = kidsOf(childOf(knx, 'ManufacturerData'), 'Manufacturer');
      const first = manus.map((m) => kidsOf(childOf(m, 'ApplicationPrograms'), 'ApplicationProgram')[0]).find(Boolean);
      if (first) { system300(first); tunnelingAddressIndices(first, rep); }
      for (const manu of manus) for (const app of kidsOf(childOf(manu, 'ApplicationPrograms'), 'ApplicationProgram')) horizontalRuler(app, rep);
      if (first) replacePlugins(first, ctx.shared ?? {}, rep);
      for (const manu of manus) hardwareAndCatalog(manu, rep);
    },
  });
}

const REFUSE = new Set(['Hardware', 'Catalog', 'Product']);
function productStream(text, ctx, opts = {}) {
  const { rep, report } = repCollector();
  let apps = 0;
  let first = null;
  let inFirst = false;
  let dynamics = 0;
  const handler = legacyHandler({
    to: TO, nsFrom: NS_FROM, nsTo: NS_TO, ctx, refuse: REFUSE,
    own(el, path) {
      if (el.name === 'ApplicationProgram') {
        apps++;
        dynamics = 0;
        if (apps === 1) {
          if (el.attrs.MaskVersion === MASK_SYSTEM300 || el.attrs.TunnelingAddressIndices !== undefined) throw new StreamUnsupported('System 300/Tunneling');
          first = { attrs: { ...el.attrs }, extensions: [] };
          inFirst = true;
        }
      } else if (el.name === 'Dynamic' && path[path.length - 1] === 'ApplicationProgram') {
        if (++dynamics > 1) throw new StreamUnsupported('mehrere Dynamic');
      } else if (inFirst && el.name === 'Extension' && path[path.length - 1] === 'Static') return WINDOW;
      else if (el.name === 'ParameterSeparator') {
        const d = path.lastIndexOf('Dynamic');
        if (d >= 0 && path[d - 1] === 'ApplicationProgram' && path.indexOf('ParameterBlock', d + 1) >= 0) {
          if (el.attrs.HorizontalRuler !== undefined) { delete el.attrs.HorizontalRuler; rep.drop('ParameterSeparator', 'HorizontalRuler'); }
          const t = el.attrs.Text;
          if (t === '') el.attrs.UIHint = 'HorizontalRuler';
          else if (t !== undefined && blank(t)) el.attrs.Text = '';
        }
      }
      return undefined;
    },
    ownWindow(tree) {
      normalizeTree(tree, NS_FROM, NS_TO);
      first.extensions.push(tree);
      return [tree];
    },
    end(el) {
      if (el.name !== 'ApplicationProgram' || apps !== 1 || !inFirst) return;
      inFirst = false;
      const mini = () => ({ name: 'ApplicationProgram', attrs: first.attrs, children: first.extensions.length ? [{ name: 'Static', attrs: {}, children: first.extensions }] : [] });
      const probe = repCollector();
      replacePlugins(mini(), {}, probe.rep);
      const r = probe.report();
      if (r.dropped.length || r.notes.length) throw new StreamUnsupported('Plugin-Ersatz');
      replacePlugins(mini(), ctx.shared ?? {}, rep);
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
    const drop = (key, n = 1) => dropped.set(key, (dropped.get(key) ?? 0) + n);
    const renamed = new Map();
    const rename = (from, to) => renamed.set(from, { to, count: (renamed.get(from)?.count ?? 0) + 1 });
    let security = 0;
    walk(knx, (e) => {
      if (e.name === 'Installation') for (const c of e.children) if (c.name === 'Buildings') { c.name = 'Locations'; rename('Buildings', 'Locations'); }
      if (e.name === 'BuildingPart') { e.name = 'Space'; rename('BuildingPart', 'Space'); }
      if (e.name === 'Security') for (const a of LOADED_PLAIN) if (e.attrs[a] !== undefined) { delete e.attrs[a]; drop(`Security/${a}`); security++; }
      if (e.name === 'DeviceInstance') {
        const bi = child(e, 'BusInterfaces');
        if (bi) {
          drop('BusInterfaces/BusInterface', bi.children.filter((c) => c.name === 'BusInterface').length);
          e.children = e.children.filter((c) => c !== bi);
        }
      }
    });
    for (const [k, count] of dropped) { const [element, attribute] = k.split('/'); if (count) report.dropped.push({ element, attribute, count }); }
    for (const [from, { to, count }] of renamed) report.notes.push({ code: 'elementRenamed', params: { from, to, count } });
    if (security) report.notes.push({ code: 'securityHashUnmapped', params: { count: security } });
  }
  return { text: writeXml(knx), changed: true, report };
}

const finish = ({ files, names, shared, options }) => finishPlugins({ files, names, shared, options });

export const step13to14 = { id: 'step13to14', from: FROM, to: TO, project, product, productTree, productStream, finish };

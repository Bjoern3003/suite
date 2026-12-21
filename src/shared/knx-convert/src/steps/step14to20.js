import { parseXml, child, writeXml, decode } from '../xml.js';
import { schemaOfXml, ETS6_HEAD } from '../schema.js';
import { setRoot, emptyReport, recomputeProductHashes, recomputeHardware2ProgramHashes } from './step20to21.js';
import { streamRewrite, StreamUnsupported, WINDOW } from '../stream.js';

const FROM = 14;
const TO = 20;
const REF_ATTRS = ['HelpFile', 'ContextHelpFile', 'IconFile'];
const HARDWARE_OLD = ['RFDeviceMode', 'RuntimeUnidirectional'];

const walk = (e, fn) => { fn(e); for (const c of e.children) walk(c, fn); };
const unchanged = (text) => ({ text, changed: false, report: emptyReport() });
const headOf = (ctx) => (ctx.options?.head === undefined ? ETS6_HEAD : ctx.options.head);
const counter = () => { const m = new Map(); return { add: (k, n = 1) => m.set(k, (m.get(k) ?? 0) + n), entries: () => [...m] }; };

const relGa = (id) => String(id).replace(/^P-[^_]+_/, '');
const relRef = (id) => String(id).replace(/^M-[^_]+_A-[^_]+_/, '');

function installation(text, ctx) {
  const knx = child(parseXml(text, { normalizeAttrSpace: true }), 'KNX');
  const report = emptyReport();
  const dropped = counter();
  const moved = counter();
  setRoot(knx, TO, headOf(ctx));
  walk(knx, (e) => {
    if (e.name === 'Installation') {
      const n = e.children.length;
      e.children = e.children.filter((c) => c.name !== 'BusAccess');
      if (e.children.length !== n) dropped.add('Installation/BusAccess', n - e.children.length);
    }
    if (e.name === 'DeviceInstance') {
      const attrs = {};
      let had = false;
      for (const [k, v] of Object.entries(e.attrs)) {
        if (k === 'IsCommunicationObjectVisibilityCalculated') { attrs.IsActivityCalculated = 'false'; had = true; dropped.add(`DeviceInstance/${k}`); } else attrs[k] = v;
      }
      if (!had) attrs.IsActivityCalculated = 'false';
      moved.add('IsActivityCalculated');
      e.attrs = attrs;
    }
    if (e.name === 'ComObjectInstanceRef') {
      if (e.attrs.RefId !== undefined) e.attrs.RefId = relRef(e.attrs.RefId);
      if (e.attrs.IsActive !== undefined) { delete e.attrs.IsActive; dropped.add('ComObjectInstanceRef/IsActive'); }
      const conn = child(e, 'Connectors');
      if (conn) {
        const sends = conn.children.filter((c) => c.name === 'Send' && c.attrs.GroupAddressRefId);
        const recvs = conn.children.filter((c) => c.name === 'Receive' && c.attrs.GroupAddressRefId);
        const links = [...sends, ...recvs].map((c) => relGa(c.attrs.GroupAddressRefId));
        const acks = sends.filter((c) => c.attrs.Acknowledge === 'true').map((c) => relGa(c.attrs.GroupAddressRefId));
        e.children = e.children.filter((c) => c !== conn);
        if (links.length) { e.attrs.Links = links.join(' '); moved.add('Links'); }
        if (acks.length) { e.attrs.Acknowledges = acks.join(' '); moved.add('Acknowledges'); }
      }
    }
  });
  for (const [k, count] of dropped.entries()) { const [element, attribute] = k.split('/'); report.dropped.push({ element, attribute, count }); }
  for (const [attribute, count] of moved.entries()) report.moved.push({ attribute, count });
  return { text: writeXml(knx), changed: true, report };
}

function project(text, ctx = {}) {
  if (schemaOfXml(text) !== FROM) return unchanged(text);
  if (ctx.role === 'project') {
    const knx = child(parseXml(text, { normalizeAttrSpace: true }), 'KNX');
    setRoot(knx, TO, headOf(ctx));
    return { text: writeXml(knx), changed: true, report: emptyReport() };
  }
  return installation(text, ctx);
}

const manufacturerOf = (id) => /^(M-[0-9A-Fa-f]{4})/.exec(String(id ?? ''))?.[1] ?? '';
const tagAttr = (tag, name) => { const m = new RegExp(`\\s${name}="([^"]*)"`).exec(tag); return m ? decode(m[1]) : undefined; };
const START_TAG = (name) => new RegExp(`<${name}\\s(?:[^>"']|"[^"]*"|'[^']*')*>`, 'g');

export function collectBaggageIndex(texts) {
  const byPath = new Map();
  const appsWithRefs = new Set();
  for (const text of texts) {
    if (text.includes('<Baggage ')) {
      for (const [tag] of text.matchAll(START_TAG('Baggage'))) {
        const id = tagAttr(tag, 'Id');
        const name = tagAttr(tag, 'Name');
        if (!id || !name) continue;
        const dir = tagAttr(tag, 'TargetPath');
        byPath.set(`${manufacturerOf(id)}|${dir ? `${dir}\\${name}` : name}`, id);
      }
    }
    if (text.includes('<ApplicationProgram ')) {
      for (const [tag] of text.matchAll(START_TAG('ApplicationProgram'))) {
        const id = tagAttr(tag, 'Id');
        if (id && REF_ATTRS.some((a) => tagAttr(tag, a))) appsWithRefs.add(id);
      }
    }
  }
  return { byPath, appsWithRefs };
}
const baggageIdOf = (index, manufacturer, file) => index.byPath.get(`${manufacturer}|${file}`);

function patchLanguages(languages, index, mapped, dropped) {
  for (const lang of languages.children.filter((c) => c.name === 'Language')) {
    for (const unit of lang.children.filter((c) => c.name === 'TranslationUnit')) {
      const appId = unit.attrs.RefId;
      if (!/^M-[0-9A-Fa-f]{4}_A-/.test(appId ?? '')) continue;
      const withRefs = index.appsWithRefs.has(appId);
      for (const el of unit.children.filter((c) => c.name === 'TranslationElement')) {
        el.children = el.children.filter((tr) => {
          const a = tr.name === 'Translation' ? tr.attrs.AttributeName : undefined;
          if (!REF_ATTRS.includes(a)) return true;
          const id = withRefs && tr.attrs.Text ? baggageIdOf(index, manufacturerOf(appId), tr.attrs.Text) : undefined;
          if (id) { tr.attrs.Text = id; mapped.add(`Translation/${a}`); return true; }
          dropped.add(`Translation/${a}`);
          return false;
        });
      }
    }
  }
  const hasTranslation = (e) => e.name === 'Translation' || e.children.some(hasTranslation);
  const prune = (e) => { e.children = e.children.filter((c) => c.name === 'Translation' || (hasTranslation(c) && (prune(c), true))); };
  prune(languages);
}

const CATALOG_OR_HARDWARE = /<(?:Catalog|Hardware)[\s>]/;
const TAG_ANY = /<[A-Za-z_][\w:.-]*(?:\s+[\w:.-]+\s*=\s*(?:"[^"]*"|'[^']*'))*\s*\/?>/g;
function chainTabsToSpace(text) {
  if (!text.includes('&#x9;') || !CATALOG_OR_HARDWARE.test(text)) return text;
  return text.replace(TAG_ANY, (tag) => (tag.includes('&#x9;') ? tag.replace(/&#x9;/g, ' ') : tag));
}

function productTree(text, ctx = {}) {
  if (schemaOfXml(text) !== FROM) return unchanged(text);
  const knx = child(parseXml(ctx.originSchema < FROM ? chainTabsToSpace(text) : text, { normalizeAttrSpace: true }), 'KNX');
  const index = ctx.baggageIndex ?? collectBaggageIndex([text]);
  const report = emptyReport();
  const moved = counter();
  const dropped = counter();
  let apps = 0;
  let hashComputed = 0;
  let h2pComputed = 0;
  let h2pSkipped = 0;
  setRoot(knx, TO, headOf(ctx));
  walk(knx, (e) => {
    const keep = [];
    for (const c of e.children) {
      if (c.children.length || !(c.name === 'Baggages' || (c.name === 'Attributes' && e.name === 'Product'))) keep.push(c);
      else dropped.add(`${e.name}/${c.name}`);
    }
    if (keep.length !== e.children.length) e.children = keep;
  });
  walk(knx, (e) => {
    if (e.text) e.text = e.text.replace(/\r\n/g, '\n');
    for (const t of e.texts ?? []) t.text = t.text.replace(/\r\n/g, '\n');
    if (e.name === 'Hardware' && e.attrs.Id !== undefined) {
      const ru = e.attrs.RuntimeUnidirectional;
      const fast = e.attrs.RFDeviceMode !== undefined && e.attrs.RFDeviceMode !== 'Ready';
      for (const a of HARDWARE_OLD) if (e.attrs[a] !== undefined) { delete e.attrs[a]; dropped.add(`Hardware/${a}`); }
      if (!(ru === 'true' || ru === '1')) { e.attrs.RFRxCapabilities = fast ? 'ReadyFast' : 'Ready'; moved.add('RFRxCapabilities'); }
      e.attrs.RFTxCapabilities = fast ? 'ReadyFastSlow' : 'Ready';
      moved.add('RFTxCapabilities');
      hashComputed += recomputeProductHashes(e);
      const h2p = recomputeHardware2ProgramHashes(e, ctx.applicationProgramHashes, { strict: ctx.requireHashes === true, file: ctx.name });
      h2pComputed += h2p.computed;
      h2pSkipped += h2p.skipped;
    }
    if (e.name === 'ApplicationProgram') {
      apps++;
      for (const a of REF_ATTRS) {
        const v = e.attrs[a];
        if (v === undefined) continue;
        const id = v ? baggageIdOf(index, manufacturerOf(e.attrs.Id), v) : undefined;
        if (id) { e.attrs[a] = id; moved.add(a); } else { delete e.attrs[a]; if (v) dropped.add(`ApplicationProgram/${a}`); }
      }
    }
  });
  const languages = child(child(child(knx, 'ManufacturerData'), 'Manufacturer'), 'Languages');
  if (languages && apps) patchLanguages(languages, index, moved, dropped);
  for (const [attribute, count] of moved.entries()) report.moved.push({ attribute, count });
  for (const [k, count] of dropped.entries()) { const [element, attribute] = k.split('/'); report.dropped.push({ element, attribute, count }); }
  if (apps) report.notes.push({ code: 'productIdsKept', params: { count: apps } });
  if (hashComputed) report.notes.push({ code: 'productHashComputed', params: { count: hashComputed } });
  if (h2pComputed) report.notes.push({ code: 'hardware2ProgramHashComputed', params: { count: h2pComputed } });
  if (h2pSkipped) report.notes.push({ code: 'hardware2ProgramHashSkipped', params: { count: h2pSkipped } });
  return { text: writeXml(knx, { crlf: true, collapse: true }), changed: true, report };
}

const NOT_APPLICATION_ONLY = new Set(['Hardware', 'Catalog', 'Product']);
function productStream(text, ctx, opts = {}) {
  const isText = typeof text === 'string';
  if (isText && ctx.originSchema < FROM && text.includes('&#x9;') && CATALOG_OR_HARDWARE.test(text)) return null;
  if (!isText && (!ctx.baggageIndex || ctx.appsPresent === undefined)) throw new StreamUnsupported('Bytes ohne Verzeichnis der Baggage');
  const index = ctx.baggageIndex ?? collectBaggageIndex([text]);
  const d1 = counter(); const d2 = counter(); const d3 = counter(); const m2 = counter(); const m3 = counter();
  let apps = 0;
  let appsPresent = null;
  let mdN = 0; let manuN = 0; let langN = 0;
  let patched = false;
  const hasTranslation = (e) => e.name === 'Translation' || e.children.some(hasTranslation);
  const prune = (e) => { e.children = e.children.filter((c) => c.name === 'Translation' || (hasTranslation(c) && (prune(c), true))); };
  const lf = (e) => { if (e.text) e.text = e.text.replace(/\r\n/g, '\n'); for (const t of e.texts ?? []) t.text = t.text.replace(/\r\n/g, '\n'); for (const c of e.children) lf(c); };
  const handler = {
    start(el, path) {
      if (!path.length) { setRoot(el, TO, headOf(ctx)); return undefined; }
      if (NOT_APPLICATION_ONLY.has(el.name)) throw new StreamUnsupported(el.name);
      if (patched) return path.length === 4 || path.length === 5 ? (path.length === 4 && el.name === 'Language' ? { dropIfNothingWritten: true } : WINDOW) : undefined;
      if (el.name === 'ManufacturerData' && path.length === 1) mdN++;
      else if (el.name === 'Manufacturer' && path.length === 2 && path[1] === 'ManufacturerData' && mdN === 1) manuN++;
      else if (el.name === 'Languages' && path.length === 3 && path[2] === 'Manufacturer' && mdN === 1 && manuN === 1 && ++langN === 1) {
        appsPresent ??= ctx.appsPresent ?? /<ApplicationProgram[\s/>]/.test(text);
        if (appsPresent) patched = true;
      } else if (el.name === 'ApplicationProgram') {
        apps++;
        for (const a of REF_ATTRS) {
          const v = el.attrs[a];
          if (v === undefined) continue;
          const id = v ? baggageIdOf(index, manufacturerOf(el.attrs.Id), v) : undefined;
          if (id) { el.attrs[a] = id; m2.add(a); } else { delete el.attrs[a]; if (v) d2.add('ApplicationProgram/' + a); }
        }
      }
      if (el.name === 'Baggages') return { dropIfNoChildren: true };
      return undefined;
    },
    leaf(el, t) { return t.replace(/\r\n/g, '\n'); },
    end(el, info, path) {
      if (el.name === 'Baggages' && info.kids === 0) d1.add(`${path[path.length - 1]}/Baggages`);
      if (el.name === 'Languages' && patched && path.length === 3) patched = false;
    },
    window(tree, path) {
      lf(tree);
      if (path.length === 5 && tree.name === 'TranslationUnit') {
        const appId = tree.attrs.RefId;
        if (/^M-[0-9A-Fa-f]{4}_A-/.test(appId ?? '')) {
          const withRefs = index.appsWithRefs.has(appId);
          for (const el of tree.children.filter((c) => c.name === 'TranslationElement')) {
            el.children = el.children.filter((tr) => {
              const a = tr.name === 'Translation' ? tr.attrs.AttributeName : undefined;
              if (!REF_ATTRS.includes(a)) return true;
              const id = withRefs && tr.attrs.Text ? baggageIdOf(index, manufacturerOf(appId), tr.attrs.Text) : undefined;
              if (id) { tr.attrs.Text = id; m3.add(`Translation/${a}`); return true; }
              d3.add(`Translation/${a}`);
              return false;
            });
          }
        }
      }
      if (tree.name === 'Translation') return [tree];
      if (!hasTranslation(tree)) return [];
      prune(tree);
      return [tree];
    },
  };
  const out = streamRewrite(text, handler, { crlf: true, collapse: true, normalizeAttrSpace: true, ...opts });
  const report = emptyReport();
  const moved = counter(); const dropped = counter();
  for (const part of [m2, m3]) for (const [k, n] of part.entries()) moved.add(k, n);
  for (const part of [d1, d2, d3]) for (const [k, n] of part.entries()) dropped.add(k, n);
  for (const [attribute, count] of moved.entries()) report.moved.push({ attribute, count });
  for (const [k, count] of dropped.entries()) { const [element, attribute] = k.split('/'); report.dropped.push({ element, attribute, count }); }
  if (apps) report.notes.push({ code: 'productIdsKept', params: { count: apps } });
  return typeof out === 'string' ? { text: out, changed: true, report } : { chunks: out, changed: true, report };
}

function product(text, ctx = {}) {
  if (schemaOfXml(text) !== FROM) return unchanged(text);
  try { const r = productStream(text, ctx); if (r) return r; } catch (e) { if (!(e instanceof StreamUnsupported)) throw e; }
  return productTree(text, ctx);
}

export const step14to20 = { id: 'step14to20', from: FROM, to: TO, project, product, productTree, productStream };

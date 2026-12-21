import { child, kids, parseXml } from '../../shared/core/xml.js';
import { sameXml, writeXml } from '../../shared/core/xml-write.js';
import { manufacturerOf, pruneCatalog } from '../../shared/core/share-products.js';

const num = (v) => { const n = Number(v); return Number.isFinite(n) ? n : 0; };

export function versionRule(have, add) {
  const a = num(have.NonRegRelevantDataVersion);
  const b = num(add.NonRegRelevantDataVersion);
  return (a === 0 && b === 0) || b > a ? 'replace' : 'keep';
}

const STATUS = ['Unregistered', 'Registered', 'Certified', 'FutureUseNotRecommended', 'FutureUseNotAllowed'];
const statusOf = (el) => Math.max(0, STATUS.indexOf(child(el, 'RegistrationInfo')?.attrs.RegistrationStatus));
const childrenOf = (hw) => [...kids(child(hw, 'Products'), 'Product'), ...kids(child(hw, 'Hardware2Programs'), 'Hardware2Program')];
const hardwareStatus = (hw) => Math.max(0, ...childrenOf(hw).map(statusOf));
export const statusRule = (have, add) => (add > have ? 'replace' : add < have ? 'keep' : null);

const otherHash = (a, b) => !!a.attrs.Hash && !!b.attrs.Hash && a.attrs.Hash !== b.attrs.Hash;

function compareVersion(a, b) {
  const [x, y] = [a, b].map((v) => (v ?? '').split('.').map(num));
  for (let i = 0; i < 4; i++) { const d = (x[i] ?? 0) - (y[i] ?? 0); if (d) return d; }
  return 0;
}
function ticks(v) {
  const m = /^(\d{4}-\d{2}-\d{2})(?:T(\d{2}:\d{2}(?::\d{2})?)(?:\.(\d+))?(Z|[+-]\d{2}:\d{2})?)?$/.exec(v ?? '');
  const ms = m ? Date.parse(`${m[1]}T${m[2] ?? '00:00'}${m[4] ?? 'Z'}`) : NaN;
  return Number.isNaN(ms) ? [-Infinity, 0] : [ms, Number((m[3] ?? '').slice(0, 7).padEnd(7, '0'))];
}
export function compareFileInfo(have, add) {
  const v = compareVersion(add.Version, have.Version);
  if (v) return v;
  const [a, b] = [ticks(have.TimeInfo), ticks(add.TimeInfo)];
  return a[0] === b[0] ? b[1] - a[1] : b[0] > a[0] ? 1 : -1;
}
const fileInfo = (el) => child(el, 'FileInfo')?.attrs ?? {};

export const ETS_RULES = Object.freeze({
  hardware: (have, add) => statusRule(hardwareStatus(have), hardwareStatus(add)) ?? versionRule(have.attrs, add.attrs),
  product: (have, add) => (otherHash(have, add) ? 'conflict' : statusRule(statusOf(have), statusOf(add)) ?? versionRule(have.attrs, add.attrs)),
  hardware2Program: (have, add) => (otherHash(have, add) ? 'conflict' : statusRule(statusOf(have), statusOf(add)) ?? 'keep'),
  section: (have, add) => versionRule(have.attrs, add.attrs),
  item: (have, add) => versionRule(have.attrs, add.attrs),
  translation: (have, add) => { const v = num(add.attrs.Version); return v === 0 ? 'overlay' : v > num(have.attrs.Version) ? 'replace' : 'keep'; },
  baggage: (have, add) => (compareFileInfo(fileInfo(have), fileInfo(add)) > 0 ? 'replace' : 'keep'),
  application: (have, add) => {
    const d = num(add.ApplicationVersion) - num(have.ApplicationVersion);
    return d ? (d > 0 ? 'replace' : 'keep') : versionRule(have, add);
  },
});

export function mergeApplication(have, add, { same = false, inUse = false, rules = ETS_RULES } = {}) {
  if (same) return 'keep';
  return inUse ? 'conflict' : rules.application(have, add);
}

const idsOf = (text, names) => {
  const out = new Set();
  const walk = (el) => { for (const c of el.children) { if (names.includes(c.name)) out.add(c.attrs.Id); walk(c); } };
  if (text != null) walk(parseXml(text));
  return out;
};
const HARDWARE_ENTRIES = ['Product', 'Hardware2Program'];
export function hasAllEntries(have, add) {
  const within = (a, b, names) => { const there = idsOf(a, names); return [...idsOf(b, names)].every((id) => there.has(id)); };
  return within(have.hardware, add.hardware, HARDWARE_ENTRIES) && within(have.catalog, add.catalog, ['CatalogItem']);
}

const trimmed = (el) => ({ ...el, text: el.text?.trim() ? el.text : undefined, children: el.children.map(trimmed) });
const same = (a, b) => sameXml(trimmed(a), trimmed(b));
const sameAttrs = (a, b) => same({ name: a.name, attrs: a.attrs, children: [] }, { name: a.name, attrs: b.attrs, children: [] });
const byKey = (list, attr) => new Map(list.map((x) => [x.attrs[attr], x]));
const replaceIn = (parent, old, neu) => { parent.children = parent.children.map((c) => (c === old ? neu : c)); };
function insertOrdered(parent, el, order) {
  const rank = order.indexOf(el.name);
  const at = rank < 0 ? -1 : parent.children.findIndex((c) => order.indexOf(c.name) > rank);
  parent.children = at < 0 ? [...parent.children, el] : [...parent.children.slice(0, at), el, ...parent.children.slice(at)];
}
const MANUFACTURER_ORDER = ['Catalog', 'ApplicationPrograms', 'Baggages', 'Hardware', 'Languages'];
const HARDWARE_ORDER = ['Products', 'Hardware2Programs'];
const SECTION_ORDER = ['CatalogSection', 'CatalogItem'];
function ensure(parent, name, order) {
  let el = child(parent, name);
  if (!el) { el = { name, attrs: {}, children: [] }; insertOrdered(parent, el, order); }
  return el;
}

function mergeFile(have, add, container, { conflicts, notes, rules }, run) {
  if (add == null || add === have) return undefined;
  if (have == null) return add;
  const [a, b] = [have, add].map((text) => parseXml(text));
  const [ma, mb] = [a, b].map(manufacturerOf);
  if (!mb) return undefined;
  if (!ma || ma.attrs.RefId !== mb.attrs.RefId) throw new Error(`mergeManufacturer: verschiedene Hersteller (${ma?.attrs.RefId}, ${mb.attrs.RefId})`);
  const ns = [a, b].map((d) => child(d, 'KNX').attrs.xmlns);
  if (ns[0] !== ns[1]) throw new Error(`mergeManufacturer: verschiedene Schemata (${ns[0]}, ${ns[1]})`);
  let changed = false;
  const before = conflicts.length;
  const src = child(mb, container);
  const ctx = { touch: () => { changed = true; }, skipped: new Set(), conflicts, notes, rules };
  if (src) run(ensure(ma, container, MANUFACTURER_ORDER), src, ctx);
  mergeLanguages(ma, mb, ctx);
  for (const c of mb.children) {
    if (c !== src && c.name !== 'Languages' && !child(ma, c.name)) { insertOrdered(ma, c, MANUFACTURER_ORDER); changed = true; }
  }
  return changed && conflicts.length === before ? writeXml(child(a, 'KNX')) : undefined;
}

function mergeElements(parent, src, { name, rule, touch, conflicts }) {
  const index = byKey(kids(parent, name), 'Id');
  const added = [];
  for (const neu of src.children) {
    if (neu.name !== name) {
      if (!parent.children.some((c) => same(c, neu))) added.push(neu);
      continue;
    }
    const old = index.get(neu.attrs.Id);
    if (!old) { added.push(neu); index.set(neu.attrs.Id, neu); continue; }
    const todo = rule(old, neu);
    if (todo === 'conflict') { conflicts.push({ kind: 'hash', element: name, id: neu.attrs.Id, have: old.attrs.Hash, add: neu.attrs.Hash }); continue; }
    if (todo !== 'replace' || same(old, neu)) continue;
    replaceIn(parent, old, neu);
    index.set(neu.attrs.Id, neu);
    touch();
  }
  if (added.length) { parent.children = [...parent.children, ...added]; touch(); }
}

function mergeHardware(box, src, { touch, conflicts, rules }) {
  const index = byKey(kids(box, 'Hardware'), 'Id');
  const added = [];
  for (const neu of kids(src, 'Hardware')) {
    const old = index.get(neu.attrs.Id);
    if (!old) { added.push(neu); index.set(neu.attrs.Id, neu); continue; }
    if (rules.hardware(old, neu) === 'replace' && !sameAttrs(old, neu)) { old.attrs = neu.attrs; touch(); }
    for (const c of neu.children) {
      const rule = { Products: ['Product', rules.product], Hardware2Programs: ['Hardware2Program', rules.hardware2Program] }[c.name];
      const box2 = child(old, c.name);
      if (!box2) { insertOrdered(old, c, HARDWARE_ORDER); touch(); } else if (rule) mergeElements(box2, c, { name: rule[0], rule: rule[1], touch, conflicts });
    }
  }
  if (added.length) { box.children = [...box.children, ...added]; touch(); }
}

function mergeCatalog(box, src, { touch, skipped, notes, rules }) {
  const sections = new Map();
  const items = new Map();
  const index = (parent) => {
    for (const c of parent.children) {
      if (c.name === 'CatalogSection') { sections.set(c.attrs.Id, c); index(c); } else if (c.name === 'CatalogItem') items.set(c.attrs.Id, { el: c, parent });
    }
  };
  index(box);
  const twins = new Map([...items.keys()].map((id) => [withoutFingerprint(id), id]));
  const walk = (parent, from) => {
    for (const neu of from.children) {
      if (neu.name === 'CatalogSection') {
        const old = sections.get(neu.attrs.Id);
        if (old) {
          if (rules.section(old, neu) === 'replace' && !sameAttrs(old, neu)) { old.attrs = neu.attrs; touch(); }
          walk(old, neu);
          continue;
        }
        const el = { ...neu, children: [] };
        sections.set(neu.attrs.Id, el);
        walk(el, neu);
        if (neu.children.length && !el.children.length) { sections.delete(neu.attrs.Id); skipped.add(neu.attrs.Id); continue; }
        insertOrdered(parent, el, SECTION_ORDER);
        touch();
      } else if (neu.name === 'CatalogItem') {
        const id = neu.attrs.Id;
        const old = items.get(id);
        if (!old) {
          const twin = twins.get(withoutFingerprint(id));
          if (twin) notes.push({ kind: 'fingerprintTwins', element: 'CatalogItem', id, other: twin });
          insertOrdered(parent, neu, SECTION_ORDER);
          items.set(id, { el: neu, parent });
          touch();
        } else if (rules.item(old.el, neu) === 'replace' && !(old.parent === parent && same(old.el, neu))) {
          if (old.parent === parent) replaceIn(parent, old.el, neu);
          else { old.parent.children = old.parent.children.filter((c) => c !== old.el); insertOrdered(parent, neu, SECTION_ORDER); }
          items.set(id, { el: neu, parent });
          touch();
        }
      } else if (!parent.children.some((c) => same(c, neu))) { parent.children = [...parent.children, neu]; touch(); }
    }
  };
  walk(box, src);
}
const withoutFingerprint = (id) => (id ?? '').replace(/_HP-[^_]*/, (hp) => hp.replace(/([0-9A-Fa-f]{4}-[0-9A-Fa-f]{2})-[0-9A-Fa-f]{4}(?=-|$)/g, '$1'));

function mergeLanguages(ma, mb, { touch, skipped, rules }) {
  for (const neu of kids(child(mb, 'Languages'), 'Language')) {
    const units = kids(neu, 'TranslationUnit').filter((u) => !skipped.has(u.attrs.RefId));
    if (!units.length) continue;
    const box = ensure(ma, 'Languages', MANUFACTURER_ORDER);
    let lang = kids(box, 'Language').find((l) => l.attrs.Identifier === neu.attrs.Identifier);
    if (!lang) { lang = { ...neu, children: [] }; box.children = [...box.children, lang]; }
    const index = byKey(kids(lang, 'TranslationUnit'), 'RefId');
    const added = [];
    for (const unit of units) {
      const old = index.get(unit.attrs.RefId);
      if (!old) { added.push(unit); index.set(unit.attrs.RefId, unit); continue; }
      const todo = rules.translation(old, unit);
      if (todo === 'replace' && !same(old, unit)) { replaceIn(lang, old, unit); index.set(unit.attrs.RefId, unit); touch(); } else if (todo === 'overlay') overlay(old, unit, touch);
    }
    if (added.length) { lang.children = [...lang.children, ...added]; touch(); }
  }
}
function overlay(old, unit, touch) {
  for (const el of kids(unit, 'TranslationElement')) {
    const to = kids(old, 'TranslationElement').find((x) => x.attrs.RefId === el.attrs.RefId);
    if (!to) { old.children = [...old.children, el]; touch(); continue; }
    for (const tr of kids(el, 'Translation')) {
      const hit = kids(to, 'Translation').find((x) => x.attrs.AttributeName === tr.attrs.AttributeName);
      if (!hit) { to.children = [...to.children, tr]; touch(); } else if (!sameAttrs(hit, tr)) { hit.attrs = tr.attrs; touch(); }
    }
  }
}

function itemsWithPath(box) {
  const out = [];
  const walk = (el, path) => { for (const c of el.children) { if (c.name === 'CatalogItem') out.push({ el: c, path }); else if (c.name === 'CatalogSection') walk(c, [...path, c]); } };
  if (box) walk(box, []);
  return out;
}
const programsOf = (mf) => {
  const products = new Map();
  const programs = new Map();
  for (const hw of kids(child(mf, 'Hardware'), 'Hardware')) {
    for (const p of kids(child(hw, 'Products'), 'Product')) products.set(p.attrs.Id, p);
    for (const p of kids(child(hw, 'Hardware2Programs'), 'Hardware2Program')) programs.set(p.attrs.Id, p);
  }
  return { products, programs };
};

export function missingLines(have, add, { hasApp, sameApp = () => false, wants = () => true }) {
  if (add.hardware == null || add.catalog == null) return null;
  const docs = [have.hardware, have.catalog, add.hardware, add.catalog].filter((x) => x != null).map((x) => parseXml(x));
  if (new Set(docs.map((d) => child(d, 'KNX')?.attrs.xmlns)).size > 1) return null;
  const mfs = docs.map(manufacturerOf);
  const addCatalog = mfs.pop();
  const theirs = programsOf(mfs.pop());
  const ours = programsOf(have.hardware == null ? null : mfs.shift());
  const lines = itemsWithPath(child(mfs[0], 'Catalog')).map(({ el }) => el.attrs);
  const pair = (a) => `${a.ProductRefId}|${a.Hardware2ProgramRefId}`;
  const known = new Set(lines.flatMap((a) => [a.Id, pair(a)]));
  const out = { missing: [], present: [], differs: [], fresh: [] };
  for (const { el: { attrs } } of itemsWithPath(child(addCatalog, 'Catalog'))) {
    if (!wants(attrs)) continue;
    const pairs = [[ours.products.get(attrs.ProductRefId), theirs.products.get(attrs.ProductRefId)], [ours.programs.get(attrs.Hardware2ProgramRefId), theirs.programs.get(attrs.Hardware2ProgramRefId)]];
    const apps = kids(pairs[1][0], 'ApplicationProgramRef').map((r) => r.attrs.RefId);
    const state = pairs.some(([a, b]) => a && b && a.attrs.Hash !== b.attrs.Hash) ? 'differs'
      : known.has(attrs.Id) || known.has(pair(attrs)) ? 'present'
        : !pairs.every(([a, b]) => a && b) || !apps.some(hasApp) ? 'fresh'
          : pairs.every(([a]) => a.attrs.Hash) || apps.every(sameApp) ? 'missing' : 'differs';
    out[state].push(attrs.Id);
  }
  return out;
}

export function completeCatalog(have, add, ids) {
  const wanted = new Set(ids);
  if (have == null) return writeXml(child(pruneCatalog(add, (c) => !wanted.has(c.attrs.Id)).doc, 'KNX'));
  const doc = parseXml(have);
  const [ma, mb] = [manufacturerOf(doc), manufacturerOf(parseXml(add))];
  const box = ensure(ma, 'Catalog', MANUFACTURER_ORDER);
  const sections = new Map();
  const index = (el) => { for (const c of kids(el, 'CatalogSection')) { sections.set(c.attrs.Id, c); index(c); } };
  index(box);
  const news = new Set();
  for (const { el, path } of itemsWithPath(child(mb, 'Catalog'))) {
    if (!wanted.has(el.attrs.Id)) continue;
    let parent = box;
    for (const s of path) {
      let own = sections.get(s.attrs.Id);
      if (!own) { own = { ...s, children: [] }; insertOrdered(parent, own, SECTION_ORDER); sections.set(s.attrs.Id, own); news.add(s.attrs.Id); }
      parent = own;
    }
    insertOrdered(parent, el, SECTION_ORDER);
    news.add(el.attrs.Id);
  }
  for (const from of kids(child(mb, 'Languages'), 'Language')) {
    const units = kids(from, 'TranslationUnit').filter((u) => news.has(u.attrs.RefId));
    if (!units.length) continue;
    const languages = ensure(ma, 'Languages', MANUFACTURER_ORDER);
    let lang = kids(languages, 'Language').find((l) => l.attrs.Identifier === from.attrs.Identifier);
    if (!lang) { lang = { ...from, children: [] }; languages.children = [...languages.children, lang]; }
    const there = new Set(kids(lang, 'TranslationUnit').map((u) => u.attrs.RefId));
    lang.children = [...lang.children, ...units.filter((u) => !there.has(u.attrs.RefId))];
  }
  return writeXml(child(doc, 'KNX'));
}

const pathOf = (m, el) => { const dir = (el.attrs.TargetPath || '').replace(/\\/g, '/'); return `${m}/Baggages/${dir ? `${dir}/` : ''}${el.attrs.Name}`; };

export function mergeManufacturer(have, add, { rules = ETS_RULES } = {}) {
  const conflicts = [];
  const notes = [];
  const baggages = new Map();
  const shared = { conflicts, notes, rules };
  const files = {
    hardware: mergeFile(have.hardware, add.hardware, 'Hardware', shared, mergeHardware),
    catalog: mergeFile(have.catalog, add.catalog, 'Catalog', shared, mergeCatalog),
    baggages: mergeFile(have.baggages, add.baggages, 'Baggages', shared, (box, src, ctx) => mergeElements(box, src, { ...ctx, name: 'Baggage', rule: rules.baggage })),
  };
  if (conflicts.length) return { files: {}, baggages, conflicts, notes };
  if (add.baggages != null) {
    const [old, neu] = [have.baggages, add.baggages].map((t) => (t == null ? null : manufacturerOf(parseXml(t))));
    const index = byKey(kids(child(old, 'Baggages'), 'Baggage'), 'Id');
    for (const b of kids(child(neu, 'Baggages'), 'Baggage')) {
      const was = index.get(b.attrs.Id);
      const path = pathOf(neu.attrs.RefId, b);
      if (!was) { baggages.set(b.attrs.Id, { action: 'add', path }); continue; }
      const oldPath = pathOf(neu.attrs.RefId, was);
      const action = rules.baggage(was, b);
      baggages.set(b.attrs.Id, action === 'keep' ? { action, path: oldPath } : { action, path, ...(oldPath !== path && { oldPath }) });
    }
  }
  return { files, baggages, conflicts, notes };
}

import AdmZip from './adm-zip-namen.js';
import { parseXml, createXmlParser, flat, child, kids } from './xml.js';
import { format, N_ } from './i18n.js';
import { createRun, convertDynamic, convertModuleDefs, templateAllocators } from './knxprod-dynamic.js';
import { parseLoadProcedures, readSegments, applyLoadProcedureScan, scanLoadProps } from './load-steps.js';
import { base64Bytes } from './memory.js';
import { entryPath, normPath } from './zip-path.js';
import { isTrue } from './xsd-boolean.js';
import { calcLanguage, commentOnly } from './calc/inline.js';
import { parseContext } from './calc/literal.js';
import { refIndexOf, resolveBaggageRef } from './baggage-ref.js';

const dict = () => Object.create(null);

function readKnxprod(buffer, { assets = true, appId, each = null, entries = null } = {}) {
  const legacy = legacyProductDbError(buffer);
  if (legacy) throw legacy;
  if (zipDirectory(buffer).reduce((n, e) => n + e.size, 0) > MAX_UNPACKED_BYTES) {
    throw messageError(N_('Die Datei ist beschädigt: Eintrag „{entry}“ lässt sich nicht entpacken.'), { entry: '*' });
  }
  const zip = new AdmZip(buffer);
  const baggages = readBaggages(zip);
  const cache = { icons: new Map(), help: new Map() };
  const apps = [];
  let count = 0;
  const seen = new Set();
  const files = zip.getEntries().filter((e) => !e.isDirectory && isAppEntry(entryPath(e)) && (!entries || entries.has(entryPath(e))));
  const own = appId ? files.filter((e) => entryPath(e).split('/').pop().replace(/\.xml$/i, '').toLowerCase() === String(appId).toLowerCase()) : [];
  const lesen = (entry) => {
    const { root, script } = parseEntry(entry.getData());
    for (const app of parseApplications(root)) {
      app.script = script;
      if (assets) attachAssets(zip, baggages, app, cache);
      else Object.assign(app, { baggages: baggages.paths, icons: dict(), iconsTr: dict(), help: dict() });
      count += 1;
      seen.add(app.id);
      if (each) each(app, entryPath(entry)); else apps.push(app);
    }
  };
  for (const entry of own.length ? own : files) lesen(entry);
  if (own.length && !seen.has(appId)) for (const entry of files) if (!own.includes(entry)) lesen(entry);
  if (!count && !entries) {
    const err = noApplicationError(zip);
    if (err.code === 'NO_APPLICATION') return apps;
    throw err;
  }
  return apps;
}

const isAppEntry = (path) => /_A-.*\.xml$/i.test(path.split('/').pop());

const ASSET_FIELDS = ['baggages', 'icons', 'iconsTr', 'help'];
function attachAssets(zip, baggages, app, cache) {
  app.baggages = baggages.paths;
  Object.assign(app, readIcons(zip, baggages, app, cache));
  app.help = readHelp(zip, baggages, app, cache);
  return app;
}
function withAssets(zip, apps) {
  const baggages = readBaggages(zip);
  const cache = { icons: new Map(), help: new Map() };
  return apps.map((a) => attachAssets(zip, baggages, { ...a }, cache));
}
const withoutAssets = (app) => Object.fromEntries(Object.entries(app).filter(([k]) => !ASSET_FIELDS.includes(k)));

const assetRefs = (app) => ({ appId: app.id, iconFile: app.iconFile ?? null, iconTr: { ...appAttrByLang(app, 'IconFile') }, helpFile: app.helpFile ?? null, helpTr: { ...appAttrByLang(app, 'ContextHelpFile') } });
function assetFiles(refs, baggages, names) {
  const out = [];
  const idOf = (value) => refOf(baggages, refs.appId, value);
  const main = idOf(refs.iconFile);
  if (main) out.push({ as: 'icon', path: baggages.paths[main] });
  else for (const path of names) if (isBaggageZip(path)) out.push({ as: 'icon', path });
  for (const [lang, ref] of Object.entries(refs.iconTr)) { const id = idOf(ref); if (id && id !== main) out.push({ as: `icon/${lang}`, path: baggages.paths[id] }); }
  if (refs.helpFile) for (const [lang, ref] of [['', refs.helpFile], ...Object.entries(refs.helpTr)]) { const id = idOf(ref); if (id) out.push({ as: `help/${lang}`, path: baggages.paths[id] }); }
  else for (const path of names) if (isHelpZip(path)) out.push({ as: 'help', path });
  return out;
}

const CHUNK_BYTES = 1024 * 1024;

function parseEntry(data, chunkBytes = CHUNK_BYTES) {
  const dec = new TextDecoder('utf-8', { ignoreBOM: true });
  const parser = createXmlParser({ detach: true });
  const sc = scriptScanner();
  for (let i = 0; i < data.length; i += chunkBytes) {
    const text = dec.decode(data.subarray(i, i + chunkBytes), { stream: true });
    sc.feed(text);
    parser.write(text);
  }
  const tail = dec.decode();
  sc.feed(tail);
  const root = parser.end(tail);
  return { root, script: flat(sc.result()) };
}

function scriptScanner() {
  const OPEN = /<Script(?:\s[^>]*)?>/;
  let phase = 0;
  let win = '';
  let body = '';
  let raw = '';
  return {
    feed(text) {
      if (phase === 2 || !text) return;
      let from = 0;
      if (phase === 0) {
        win += text;
        const m = OPEN.exec(win);
        if (!m) {
          const i = win.lastIndexOf('<Script');
          win = i >= 0 && win.indexOf('>', i) < 0 ? win.slice(i) : win.slice(-6);
          return;
        }
        body = win.slice(m.index + m[0].length);
        win = '';
        phase = 1;
      } else {
        from = Math.max(0, body.length - 8);
        body += text;
      }
      const end = body.indexOf('</Script>', from);
      if (end >= 0) { raw = body.slice(0, end); body = ''; phase = 2; }
    },
    result: () => (phase === 2 ? scriptText(raw) : ''),
  };
}

function knxprodProducts(buffer) {
  const zip = new AdmZip(buffer);
  const out = [];
  for (const e of zip.getEntries()) {
    if (!/(^|\/)Hardware\.xml$/i.test(entryPath(e))) continue;
    const manu = child(child(child(parseXml(zip.readAsText(e), { detach: true }), 'KNX'), 'ManufacturerData'), 'Manufacturer');
    for (const hw of kids(child(manu, 'Hardware'), 'Hardware')) {
      const appIds = kids(child(hw, 'Hardware2Programs'), 'Hardware2Program').flatMap((hp) => kids(hp, 'ApplicationProgramRef').map((r) => r.attrs.RefId).filter(Boolean));
      const programs = kids(child(hw, 'Hardware2Programs'), 'Hardware2Program').flatMap((hp) => kids(hp, 'ApplicationProgramRef').filter((r) => r.attrs.RefId).map((r) => ({
        appId: r.attrs.RefId, couplerCapabilities: hp.attrs.CouplerCapabilities ?? '', rfRx: hp.attrs.RFRxCapabilities ?? '', rfTx: hp.attrs.RFTxCapabilities ?? '', mediumTypes: hp.attrs.MediumTypes ?? '', runtimeUnidirectional: /^(true|1)$/i.test(hw.attrs.RuntimeUnidirectional ?? ''),
      })));
      for (const p of kids(child(hw, 'Products'), 'Product')) {
        const version = Number.parseInt(hw.attrs.VersionNumber ?? '', 10);
        out.push({
          id: p.attrs.Id ?? '', text: p.attrs.Text ?? '', orderNumber: p.attrs.OrderNumber ?? '', hardware: hw.attrs.Name ?? '',
          hardwareId: hw.attrs.Id ?? '', hardwareVersion: Number.isFinite(version) ? version : null, hardwareSerial: hw.attrs.SerialNumber ?? '', ipEnabled: /^(true|1)$/i.test(hw.attrs.IsIPEnabled ?? ''), hasAp2: /^(true|1)$/i.test(hw.attrs.HasApplicationProgram2 ?? ''), appIds, programs, defaultLanguage: p.attrs.DefaultLanguage ?? '',
        });
      }
    }
  }
  return out;
}

function messageError(text, params = null) {
  const err = new Error(format(text, params));
  err.text = text;
  err.params = params;
  return err;
}
function hasApplicationRef(hw) {
  return kids(child(hw, 'Hardware2Programs'), 'Hardware2Program').some((hp) => kids(hp, 'ApplicationProgramRef').length > 0);
}
function noApplicationError(zip) {
  const products = [];
  let onlyWithoutApp = false;
  for (const e of zip.getEntries()) {
    if (!/(^|\/)Hardware\.xml$/i.test(entryPath(e))) continue;
    const manu = child(child(child(parseXml(zip.readAsText(e), { detach: true }), 'KNX'), 'ManufacturerData'), 'Manufacturer');
    for (const hw of kids(child(manu, 'Hardware'), 'Hardware')) {
      if (hasApplicationRef(hw)) return messageError(N_('Keine Applikation in der knxprod gefunden.'));
      onlyWithoutApp = true;
      for (const p of kids(child(hw, 'Products'), 'Product')) products.push(p.attrs.OrderNumber || p.attrs.Text || hw.attrs.Name);
    }
  }
  if (!onlyWithoutApp) return messageError(N_('Keine Applikation in der knxprod gefunden.'));
  const list = products.length > 4 ? `${products.slice(0, 4).join(', ')} …` : products.join(', ');
  const err = list
    ? messageError(N_('Die Datei enthält nur Produkte ohne Applikationsprogramm ({list}) – sie haben keine Parameter und werden nicht in den Katalog übernommen.'), { list })
    : messageError(N_('Die Datei enthält nur Produkte ohne Applikationsprogramm – sie haben keine Parameter und werden nicht in den Katalog übernommen.'));
  err.code = 'NO_APPLICATION';
  err.products = products;
  return err;
}

const VD_ENTRY_RE = /(^|\/)[^/]*\.vd_$/i;

function zipDirectory(buffer) {
  const u8 = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  const list = [];
  try {
    let end = -1;
    for (let i = u8.length - 22; i >= Math.max(0, u8.length - 22 - 0xFFFF); i--) {
      if (dv.getUint32(i, true) === 0x06054b50) { end = i; break; }
    }
    if (end < 0) return list;
    let count = dv.getUint16(end + 10, true);
    let p = dv.getUint32(end + 16, true);
    if (count === 0xFFFF || p === 0xFFFFFFFF) {
      const loc = end - 20;
      if (loc < 0 || dv.getUint32(loc, true) !== 0x07064b50) return list;
      const rec = Number(dv.getBigUint64(loc + 8, true));
      if (rec < 0 || rec + 56 > u8.length || dv.getUint32(rec, true) !== 0x06064b50) return list;
      count = Number(dv.getBigUint64(rec + 32, true));
      p = Number(dv.getBigUint64(rec + 48, true));
    }
    for (let n = 0; n < count && p + 46 <= u8.length && dv.getUint32(p, true) === 0x02014b50; n++) {
      const nameLen = dv.getUint16(p + 28, true);
      const extraLen = dv.getUint16(p + 30, true);
      let size = dv.getUint32(p + 24, true);
      if (size === 0xFFFFFFFF) {
        let q = p + 46 + nameLen;
        const stop = q + extraLen;
        while (q + 4 <= stop) {
          const sz = dv.getUint16(q + 2, true);
          if (dv.getUint16(q, true) === 0x0001) { if (sz >= 8) size = Number(dv.getBigUint64(q + 4, true)); break; }
          q += 4 + sz;
        }
      }
      list.push({ name: String.fromCharCode(...u8.subarray(p + 46, p + 46 + nameLen)), size });
      p += 46 + nameLen + extraLen + dv.getUint16(p + 32, true);
    }
  } catch { }
  return list;
}
const zipEntryNames = (buffer) => zipDirectory(buffer).map((e) => normPath(e.name));

const MAX_UNPACKED_BYTES = 2 * 1024 * 1024 * 1024;

function legacyProductDbError(buffer) {
  const names = zipEntryNames(buffer).filter((n) => !n.endsWith('/'));
  if (!names.length || !names.some((n) => VD_ENTRY_RE.test(n)) || names.some((n) => /\.xml$/i.test(n))) return null;
  const err = messageError(N_('Die Datei ist eine Produktdatenbank im alten Format der ETS2/ETS3 (.vd1 bis .vd5), die hier nicht direkt gelesen werden kann. Bitte die Datei in der ETS importieren, das Gerät in ein Projekt einfügen und das Projekt als .knxproj exportieren – beim Projekt-Import werden die Produktdaten übernommen.'));
  err.code = 'LEGACY_VD';
  return err;
}

const isZipFileName = (name) => /\.zip$/i.test(String(name ?? ''));
function checkProductFileName(name) {
  if (!isZipFileName(name)) return;
  const err = messageError(N_('Eine .zip-Datei ist keine Produktdatenbank – Produktdatenbanken haben die Endung .knxprod (ETS-Projekte .knxproj).'));
  err.code = 'ZIP_FILE';
  throw err;
}

function importErrorMessage(e) {
  if (e?.code === 'NO_APPLICATION' || e?.code === 'LEGACY_VD' || e?.code === 'ZIP_FILE' || e?.code === 'CORRUPT' || e?.code === 'SCHEMA_OLD' || e?.code === 'PRODUCT_LIFT' || e?.code === 'PRODUCT_BLOCKED') return { text: e.text ?? String(e.message), params: e.params ?? null };
  const detail = typeof e?.text === 'string' ? { text: e.text, params: e.params ?? null } : String(e?.message ?? e);
  return { text: N_('Datei konnte nicht gelesen werden: {detail}'), params: { detail } };
}
function importErrorText(e, t = format) {
  const { text, params } = importErrorMessage(e);
  const d = params?.detail;
  return t(text, d && typeof d === 'object' ? { ...params, detail: t(d.text, d.params) } : params);
}

function readBaggages(zip) {
  const map = dict();
  const list = [];
  for (const e of zip.getEntries()) {
    if (!/(^|\/)Baggages\.xml$/i.test(entryPath(e))) continue;
    const folder = entryPath(e).replace(/Baggages\.xml$/i, '');
    const knx = child(parseXml(zip.readAsText(e), { detach: true }), 'KNX');
    const manu = child(child(knx, 'ManufacturerData'), 'Manufacturer');
    for (const b of kids(child(manu, 'Baggages'), 'Baggage')) {
      const dir = (b.attrs.TargetPath || '').replace(/\\/g, '/');
      map[b.attrs.Id] = `${folder}Baggages/${dir ? dir + '/' : ''}${b.attrs.Name}`;
      list.push({ id: b.attrs.Id, targetPath: b.attrs.TargetPath, name: b.attrs.Name });
    }
  }
  return { paths: map, refs: refIndexOf(list) };
}

function zipEntry(zip, path) {
  return path ? zip.getEntry(path) || zip.getEntries().find((e) => entryPath(e).toLowerCase() === normPath(path).toLowerCase()) : null;
}

const isBaggageZip = (path) => /Baggages\/.*\.zip$/i.test(path);
const isHelpZip = (path) => isBaggageZip(path) && /help/i.test(path);
const IMG_RE = /\.(png|gif|jpe?g|svg|bmp)$/i;
const mime = (name) => ({ png: 'image/png', gif: 'image/gif', jpg: 'image/jpeg', jpeg: 'image/jpeg', svg: 'image/svg+xml', bmp: 'image/bmp' })[name.split('.').pop().toLowerCase()] || 'application/octet-stream';

function appAttrByLang(app, attr) {
  const out = dict();
  for (const [lang, map] of Object.entries(app.tr ?? {})) {
    const v = map[app.id]?.[attr];
    if (v) out[lang] = v;
  }
  return out;
}

const CULTURE_RE = /^[a-z]{2,3}(?:-[a-z]{4})?-(?:[a-z]{2}|\d{3})$/i;

function iconSet(zip, paths, cache = null) {
  const key = paths.join('\0');
  const known = cache?.get(key);
  if (known) return known;
  const icons = dict();
  cache?.set(key, icons);
  for (const p of paths) {
    const e = zipEntry(zip, p);
    if (!e) continue;
    try {
      for (const i of new AdmZip(e.getData()).getEntries()) {
        if (!IMG_RE.test(entryPath(i))) continue;
        const parts = entryPath(i).split('/').pop().replace(/\.[^.]+$/, '').split('.');
        if (parts.slice(1).some((x) => /^inside$/i.test(x))) continue;
        const img = { type: mime(entryPath(i)), data: i.getData() };
        const culture = parts.length > 1 && CULTURE_RE.test(parts.at(-1)) ? parts.pop() : null;
        const entry = (icons[parts.join('.')] ??= dict());
        if (culture) (entry.cultures ??= dict())[culture] ??= img;
        else if (!entry.data) Object.assign(entry, img);
      }
    } catch { }
  }
  return icons;
}

const refOf = (baggages, appId, value) => resolveBaggageRef(value, appId, (id) => Object.hasOwn(baggages.paths, id), baggages.refs);

function readIcons(zip, baggages, app, cache = null) {
  const all = () => zip.getEntries().map((e) => entryPath(e)).filter(isBaggageZip);
  const own = refOf(baggages, app.id, app.iconFile);
  const icons = iconSet(zip, own ? [baggages.paths[own]] : all(), cache?.icons);
  const iconsTr = dict();
  for (const [lang, ref] of Object.entries(appAttrByLang(app, 'IconFile'))) {
    const id = refOf(baggages, app.id, ref);
    if (id && id !== own) iconsTr[lang] = iconSet(zip, [baggages.paths[id]], cache?.icons);
  }
  return { icons, iconsTr };
}

const keyOf = (obj, k) => (k && obj ? Object.keys(obj).find((x) => x.toLowerCase() === String(k).toLowerCase()) : undefined);

function iconOf(raw, name, lang) {
  lang ||= raw.defaultLanguage;
  for (const set of [raw.iconsTr?.[keyOf(raw.iconsTr, lang)], raw.icons]) {
    const e = set && Object.hasOwn(set, name) ? set[name] : null;
    if (!e) continue;
    const c = e.cultures ?? {};
    const hit = c[keyOf(c, lang)] ?? (e.data ? e : null) ?? c[keyOf(c, raw.defaultLanguage)] ?? Object.values(c)[0];
    if (hit) return { type: hit.type, data: hit.data };
  }
  return null;
}

function helpTexts(entry) {
  try {
    const out = dict();
    for (const i of new AdmZip(entry.getData()).getEntries()) {
      if (i.isDirectory) continue;
      const ext = entryPath(i).split('.').pop().toLowerCase();
      if (!['md', 'txt', 'htm', 'html', 'rtf'].includes(ext)) continue;
      out[entryPath(i).split('/').pop().replace(/\.[^.]+$/, '')] = { type: ext, text: i.getData().toString('utf8') };
    }
    return out;
  } catch { return null; }
}

function readHelp(zip, baggages, app, cache = null) {
  const help = dict();
  const texts = (e) => {
    if (!cache) return helpTexts(e);
    if (!cache.help.has(entryPath(e))) cache.help.set(entryPath(e), helpTexts(e));
    return cache.help.get(entryPath(e));
  };
  if (app.helpFile) {
    const files = { __proto__: null, [app.defaultLanguage || '*']: app.helpFile, ...appAttrByLang(app, 'ContextHelpFile') };
    for (const [lang, ref] of Object.entries(files)) {
      const e = zipEntry(zip, baggages.paths[refOf(baggages, app.id, ref)]);
      const t = e && texts(e);
      if (t) help[lang] = t;
    }
    return help;
  }
  for (const e of zip.getEntries().filter((x) => isHelpZip(entryPath(x)))) {
    const m = /help[_-]?([a-z]{2}(?:-[a-z]{2})?)?\.zip$/i.exec(entryPath(e));
    const lang = (m && m[1] ? m[1] : '*').toLowerCase();
    Object.assign(help[lang] ??= dict(), texts(e) ?? {});
  }
  return help;
}

function scriptText(inner) {
  let s = inner.trim();
  const cdata = /^<!\[CDATA\[([\s\S]*)\]\]>$/.exec(s);
  if (cdata) return cdata[1];
  return s.replace(/&(#x[0-9a-fA-F]+|#\d+|lt|gt|amp|quot|apos);/g, (all, e) => {
    if (e[0] === '#') {
      const code = e[1] === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isInteger(code) && code >= 0 && code <= 0x10FFFF && !(code >= 0xD800 && code <= 0xDFFF) ? String.fromCodePoint(code) : all;
    }
    return { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" }[e];
  });
}

function parseCalculations(st) {
  const json = (s) => parseContext(s, 'TransformationParameters');
  const side = (el) => kids(el, 'ParameterRefRef').map((r) => ({ ref: r.attrs.RefId, alias: r.attrs.AliasName }));
  const way = (c, dir, lang) => {
    const fn = c.attrs[`${dir}TransformationFunc`];
    if (fn) return lang === 'js' ? { fn, params: json(c.attrs[`${dir}TransformationParameters`]) } : null;
    const code = child(c, `${dir}Transformation`)?.text;
    return typeof code === 'string' && !commentOnly(code, lang) ? { code, lang } : null;
  };
  return kids(child(st, 'ParameterCalculations'), 'ParameterCalculation').map((c) => {
    const lang = calcLanguage(c.attrs.Language);
    return { id: c.attrs.Id, name: c.attrs.Name, rl: way(c, 'RL', lang), lr: way(c, 'LR', lang), L: side(child(c, 'LParameters')), R: side(child(c, 'RParameters')) };
  });
}

function parseValidations(st) {
  const json = (s) => parseContext(s, 'ValidationParameters');
  return kids(child(st, 'ParameterValidations'), 'ParameterValidation')
    .filter((v) => v.attrs.ValidationFunc)
    .map((v) => ({
      id: v.attrs.Id, name: v.attrs.Name, fn: v.attrs.ValidationFunc, params: json(v.attrs.ValidationParameters),
      refs: kids(child(v, 'Parameters'), 'ParameterRefRef').map((r) => ({ ref: r.attrs.RefId, ...(r.attrs.AliasName ? { alias: r.attrs.AliasName } : {}) })),
    }))
    .filter((v) => v.refs.length);
}

function parseMessages(st) {
  return kids(child(st, 'Messages'), 'Message').map((m) => ({ id: m.attrs.Id, name: m.attrs.Name ?? '', text: m.attrs.Text ?? '' }));
}

function parseApplications(root) {
  const knx = child(root, 'KNX');
  const manu = child(child(knx, 'ManufacturerData'), 'Manufacturer');
  if (!manu) return [];
  const tr = parseTranslations(child(manu, 'Languages'));
  return kids(child(manu, 'ApplicationPrograms'), 'ApplicationProgram').map((ap) => parseApplication(ap, tr, { release: true }));
}

function parseTranslations(languages) {
  const tr = dict();
  for (const lang of kids(languages, 'Language')) {
    const map = (tr[lang.attrs.Identifier] = dict());
    for (const unit of kids(lang, 'TranslationUnit')) {
      for (const el of kids(unit, 'TranslationElement')) {
        const e = (map[el.attrs.RefId] ??= dict());
        for (const t of kids(el, 'Translation')) e[t.attrs.AttributeName] = t.attrs.Text;
      }
    }
  }
  return tr;
}

function memoryOf(el) {
  const m = child(el, 'Memory');
  if (m) {
    return {
      seg: m.attrs.CodeSegment, bit: Number(m.attrs.Offset || 0) * 8 + Number(m.attrs.BitOffset || 0),
      ...(m.attrs.BaseOffset ? { baseOffset: m.attrs.BaseOffset } : {}),
    };
  }
  const p = child(el, 'Property');
  if (p) {
    return {
      prop: `${p.attrs.ObjectIndex ?? p.attrs.ObjectType}/${p.attrs.PropertyId}`, bit: Number(p.attrs.Offset || 0) * 8 + Number(p.attrs.BitOffset || 0),
      ...(p.attrs.ObjectIndex === undefined && p.attrs.ObjectType !== undefined ? { objType: Number(p.attrs.ObjectType) } : {}),
      ...(p.attrs.ObjectIndex === undefined && p.attrs.ObjectType !== undefined && Number(p.attrs.Occurrence || 0) > 0 ? { occurrence: Number(p.attrs.Occurrence) } : {}),
      ...(p.attrs.BaseOffset ? { baseOffset: p.attrs.BaseOffset } : {}),
      ...(p.attrs.BaseIndex ? { baseIndex: p.attrs.BaseIndex } : {}),
      ...(p.attrs.BaseOccurrence ? { baseOccurrence: p.attrs.BaseOccurrence } : {}),
    };
  }
  return null;
}

function readAllocators(st) {
  const out = dict();
  for (const a of kids(child(st, 'Allocators'), 'Allocator')) {
    out[a.attrs.Id] = { start: Number(a.attrs.Start || 0), max: a.attrs.maxInclusive !== undefined ? Number(a.attrs.maxInclusive) : Infinity };
  }
  return out;
}

const MASK_WITHOUT_INIT = /^MV-(00[0-9A-F]{2}|070[0-9A-F])$/i;
function maskLocksReadOnInit(mask) {
  return typeof mask === 'string' && MASK_WITHOUT_INIT.test(mask.trim());
}
const LOCK_ATTRS = { r: 'ReadFlagLocked', w: 'WriteFlagLocked', t: 'TransmitFlagLocked', u: 'UpdateFlagLocked', i: 'ReadOnInitFlagLocked' };
function lockedFlags(g, lockInit = false) {
  const locked = Object.fromEntries(Object.entries(LOCK_ATTRS).map(([k, a]) => [k, isTrue(g(a))]));
  if (lockInit) locked.i = true;
  return Object.values(locked).some(Boolean) ? { locked } : {};
}

function collectStatic(st, target, seq, { order = false, lockInit = false } = {}) {
  const baseParams = dict();
  target.memParams ??= dict();
  for (const el of child(st, 'Parameters')?.children ?? []) {
    if (el.name === 'Parameter') {
      baseParams[el.attrs.Id] = el.attrs;
      const mem = memoryOf(el);
      if (mem) target.memParams[el.attrs.Id] = isTrue(el.attrs.LegacyPatchAlways) ? { ...mem, patchAlways: true } : mem;
    } else if (el.name === 'Union') {
      const base = memoryOf(el);
      const union = ++seq.union;
      for (const p of kids(el, 'Parameter')) {
        baseParams[p.attrs.Id] = p.attrs;
        if (!base) continue;
        target.memParams[p.attrs.Id] = {
          ...base,
          bit: base.bit + Number(p.attrs.Offset || 0) * 8 + Number(p.attrs.BitOffset || 0),
          union, unionBits: Number(el.attrs.SizeInBit || 0),
          unionDefault: isTrue(p.attrs.DefaultUnionParameter),
        };
      }
    }
  }

  for (const r of kids(child(st, 'ParameterRefs'), 'ParameterRef')) {
    const p = baseParams[r.attrs.RefId];
    if (!p) continue;
    const displayOrder = order && r.attrs.DisplayOrder !== undefined ? Number(r.attrs.DisplayOrder) : NaN;
    target.params[r.attrs.Id] = {
      id: r.attrs.Id,
      pid: p.Id,
      name: p.Name,
      type: p.ParameterType,
      text: r.attrs.Text ?? p.Text ?? '',
      ownText: r.attrs.Text !== undefined,
      suffix: r.attrs.SuffixText ?? p.SuffixText ?? '',
      ownSuffix: r.attrs.SuffixText !== undefined,
      value: r.attrs.Value ?? p.Value ?? '',
      access: r.attrs.Access ?? p.Access ?? 'ReadWrite',
      ...(r.attrs.InitialValue !== undefined || p.InitialValue !== undefined ? { initial: r.attrs.InitialValue ?? p.InitialValue, ownInitial: r.attrs.InitialValue !== undefined } : {}),
      ...(Number.isFinite(displayOrder) ? { order: displayOrder } : {}),
      ...(r.attrs.TextParameterRefId ? { tpr: r.attrs.TextParameterRefId } : {}),
      ...(p.BaseValue ? { baseValue: p.BaseValue } : {}),
    };
  }

  const baseCos = dict();
  for (const tag of ['ComObjectTable', 'ComObjects']) for (const o of kids(child(st, tag), 'ComObject')) baseCos[o.attrs.Id] = o.attrs;
  for (const r of kids(child(st, 'ComObjectRefs'), 'ComObjectRef')) {
    const o = baseCos[r.attrs.RefId];
    if (!o) continue;
    const g = (k) => r.attrs[k] ?? o[k];
    target.coms[r.attrs.Id] = {
      id: r.attrs.Id,
      oid: o.Id,
      name: g('Name'),
      number: Number(o.Number),
      ...(o.BaseNumber ? { base: o.BaseNumber } : {}),
      text: g('Text') ?? '',
      ownText: r.attrs.Text !== undefined,
      fn: g('FunctionText') ?? '',
      ownFn: r.attrs.FunctionText !== undefined,
      desc: g('Description') ?? '',
      size: g('ObjectSize') ?? '',
      dpt: r.attrs.DatapointType ?? (r.attrs.ObjectSize !== undefined ? '' : o.DatapointType) ?? '',
      prio: g('Priority') ?? '',
      tpr: r.attrs.TextParameterRefId,
      flags: {
        c: g('CommunicationFlag') === 'Enabled',
        r: g('ReadFlag') === 'Enabled',
        w: g('WriteFlag') === 'Enabled',
        t: g('TransmitFlag') === 'Enabled',
        u: g('UpdateFlag') === 'Enabled',
        i: g('ReadOnInitFlag') === 'Enabled',
      },
      ...lockedFlags(g, lockInit),
      ...(FLAG_ATTRS.some(([a]) => r.attrs[a] !== undefined) || r.attrs.Priority !== undefined ? { def: { prio: o.Priority ?? '', flags: Object.fromEntries(FLAG_ATTRS.map(([a, k]) => [k, o[a] === 'Enabled'])) } } : {}),
    };
  }
}

const FLAG_ATTRS = [['CommunicationFlag', 'c'], ['ReadFlag', 'r'], ['WriteFlag', 'w'], ['TransmitFlag', 't'], ['UpdateFlag', 'u'], ['ReadOnInitFlag', 'i']];

export function parseApplication(ap, tr, { release = false } = {}) {
  const a = ap.attrs;
  const raw = {
    id: a.Id,
    name: a.Name,
    number: a.ApplicationNumber,
    version: a.ApplicationVersion,
    mask: a.MaskVersion,
    secure: isTrue(a.IsSecureEnabled),
    ...(['Peer', 'Broker'].includes(a.CloudConnect) ? { cloudConnect: a.CloudConnect } : {}),
    ipConfig: a.IPConfig === 'Custom' ? 'Custom' : 'Tool',
    defaultLanguage: a.DefaultLanguage,
    ...(a.MinEtsVersion ? { minEtsVersion: a.MinEtsVersion } : {}),
    iconFile: a.IconFile,
    helpFile: a.ContextHelpFile,
    languages: Object.keys(tr),
    tr,
    types: dict(),
    params: dict(),
    coms: dict(),
    dynamic: [],
  };
  const st = child(ap, 'Static');
  const opt = child(st, 'Options')?.attrs;
  if (opt) raw.options = { ...opt };
  const enc = opt?.TextParameterEncoding || a.TextParameterEncoding;
  const sel = opt?.TextParameterEncodingSelector || a.TextParameterEncodingSelector;
  if (enc) raw.textEncoding = enc.toLowerCase();
  if (sel) raw.textEncodingSelector = sel;
  const preEts4 = /^(1|true)$/i.test(a.PreEts4Style ?? '');
  if (preEts4) raw.preEts4 = true;
  const hwType = a.HardwareType ? base64Bytes(a.HardwareType) : null;
  if (hwType?.length === 6) raw.hardwareType = [...hwType].map((b) => b.toString(16).padStart(2, '0')).join('').toUpperCase();
  if (/^(1|true)$/i.test(a.Linkable ?? '')) raw.linkable = true;
  if (String(child(st, 'Extension')?.attrs.EtsDownloadPlugin ?? '').trim()) raw.downloadPlugin = true;
  if (/^\d+$/.test(a.PeiType ?? '') && Number(a.PeiType) <= 255) raw.peiType = Number(a.PeiType);
  if (a.ProgramType) raw.programType = a.ProgramType;
  if (/^\d+$/.test(a.AdditionalAddressesCount ?? '') && Number(a.AdditionalAddressesCount) <= 255) raw.additionalAddressesCount = Number(a.AdditionalAddressesCount);
  if (/^[0-9]+$/.test(a.MaxSecurityProxyGroupKeyTableEntries ?? '')) raw.maxSecurityProxyGroupKeyTableEntries = Number(a.MaxSecurityProxyGroupKeyTableEntries);
  const limitAttrs = { groupKeys: 'MaxSecurityGroupKeyTableEntries', individualAddresses: 'MaxSecurityIndividualAddressEntries', p2pKeys: 'MaxSecurityP2PKeyTableEntries', users: 'MaxUserEntries', tunnelingUsers: 'MaxTunnelingUserEntries' };
  const limits = Object.fromEntries(Object.entries(limitAttrs).filter(([, attr]) => /^[0-9]+$/.test(a[attr] ?? '')).map(([key, attr]) => [key, Number(a[attr])]));
  if (Object.keys(limits).length) raw.secureLimits = limits;
  const origManu = /^M-([0-9A-Fa-f]{4})$/.exec(a.OriginalManufacturer ?? '');
  if (origManu) raw.originalManufacturer = Number.parseInt(origManu[1], 16);
  if (/^(1|true)$/i.test(a.DynamicTableManagement ?? '')) raw.dynamicTableManagement = true;
  const replaces = (a.ReplacesVersions ?? '').trim().split(/\s+/).filter(Boolean).map(Number).filter((n) => Number.isInteger(n) && n >= 0);
  if (replaces.length) raw.replaces = replaces;
  for (const pt of kids(child(st, 'ParameterTypes'), 'ParameterType')) raw.types[pt.attrs.Id] = parseType(pt);
  const seq = { union: 0 };
  const lockInit = maskLocksReadOnInit(a.MaskVersion);
  collectStatic(st, raw, seq, { order: preEts4, lockInit });
  raw.calcs = parseCalculations(st);
  const tables = {};
  for (const [key, tag] of [['address', 'AddressTable'], ['association', 'AssociationTable'], ['comObject', 'ComObjectTable']]) {
    const a = child(st, tag)?.attrs;
    if (!a) continue;
    tables[key] = { ...(a.CodeSegment ? { seg: a.CodeSegment } : {}), ...(a.Offset !== undefined ? { offset: Number(a.Offset) } : {}), ...(a.MaxEntries !== undefined ? { max: Number(a.MaxEntries) } : {}) };
  }
  if (Object.keys(tables).length) raw.tables = tables;
  const validations = parseValidations(st);
  if (validations.length) raw.validations = validations;
  const messages = parseMessages(st);
  if (messages.length) raw.messages = messages;

  if (a.LoadProcedureStyle) raw.loadStyle = a.LoadProcedureStyle;
  const loadEl = child(st, 'LoadProcedures');
  if (loadEl) raw.loadProc = parseLoadProcedures(loadEl);

  raw.segments = readSegments(st);
  const fixups = kids(child(st, 'FixupList'), 'Fixup').map((f) => ({ ref: f.attrs.FunctionRef, segment: f.attrs.CodeSegment, offsets: kids(f, 'Offset').map((o) => Number(o.text)).filter((n) => Number.isInteger(n)) }));
  if (fixups.length) raw.fixups = fixups;
  const scan = applyLoadProcedureScan(raw.segments, loadEl);
  if (scan.loadProps.length) raw.loadProps = scan.loadProps;

  const warnings = new Set();
  if (scan.unassigned) warnings.add(N_('LdCtrlRelSegment ohne LsmIdx (ObjType/Occurrence nicht zuordenbar)'));

  const moduleDefs = dict();
  const topDefs = dict();
  (function register(parent, into) {
    for (const md of kids(parent, 'ModuleDef')) {
      const mst = child(md, 'Static');
      const def = { id: md.attrs.Id, params: dict(), coms: dict(), args: dict(), allocators: readAllocators(mst), validations: parseValidations(mst), calcs: parseCalculations(mst), dyn: child(md, 'Dynamic')?.children ?? [], sub: dict() };
      collectStatic(mst, def, seq, { lockInit });
      const mdLoadEl = child(mst, 'LoadProcedures');
      if (mdLoadEl) {
        def.loadProc = parseLoadProcedures(mdLoadEl);
        def.loadScan = scanLoadProps(mdLoadEl);
        (raw.moduleLoadProc ??= dict())[def.id] = def.loadProc;
      }
      for (const arg of kids(child(md, 'Arguments'), 'Argument')) {
        const g = arg.attrs;
        def.args[g.Id] = { name: g.Name, type: g.Type ?? 'Numeric', allocates: g.Allocates !== undefined ? Number(g.Allocates) : 1, align: Number(g.Alignment || 1) };
      }
      moduleDefs[def.id] = def;
      into[def.id] = def;
      register(child(md, 'SubModuleDefs'), def.sub);
    }
  })(child(ap, 'ModuleDefs'), topDefs);

  const appAllocDefs = readAllocators(st);
  if (release && st) st.children = [];
  const dynamicEl = child(ap, 'Dynamic');
  const run = createRun({ raw, warnings, seq, moduleDefs, dynamicEl });
  raw.dynamic = convertDynamic(run, dynamicEl);
  raw.template = true;
  raw.allocators = templateAllocators(appAllocDefs);
  raw.unionBase = seq.union;
  raw.moduleDefs = convertModuleDefs(run, topDefs);
  if (release) ap.children = [];
  raw.warnings = [...warnings];
  return raw;
}

function parseType(pt) {
  const el = pt.children[0];
  const t = { id: pt.attrs.Id, name: pt.attrs.Name, kind: 'unknown' };
  if (!el) return t;
  const x = el.attrs;
  const num = (v) => (v === undefined ? undefined : Number(v));
  t.ui = x.UIHint;
  if (pt.attrs.ValidationErrorRef) t.errRef = pt.attrs.ValidationErrorRef;
  t.size = num(x.SizeInBit);
  switch (el.name) {
    case 'TypeRestriction':
      t.kind = 'enum';
      if (x.Base === 'BinaryValue') t.base = 'BinaryValue';
      t.enums = kids(el, 'Enumeration').map((e, i) => ({
        id: e.attrs.Id, v: e.attrs.Value, text: e.attrs.Text ?? '', icon: e.attrs.Icon,
        ...(e.attrs.PictureAlignment ? { align: e.attrs.PictureAlignment } : {}),
        order: e.attrs.DisplayOrder !== undefined ? Number(e.attrs.DisplayOrder) : i,
        ...(t.base && e.attrs.BinaryValue !== undefined ? { bin: e.attrs.BinaryValue } : {}),
      })).sort((a, b) => a.order - b.order);
      break;
    case 'TypeNumber':
      t.kind = x.UIHint === 'CheckBox' ? 'checkbox' : 'number';
      t.min = num(x.minInclusive); t.max = num(x.maxInclusive); t.step = num(x.Increment);
      t.signed = x.Type === 'signedInt';
      break;
    case 'TypeFloat':
      t.kind = 'float'; t.min = num(x.minInclusive); t.max = num(x.maxInclusive); t.step = num(x.Increment); t.enc = x.Encoding;
      if (x.DisplayFormat) t.fmt = x.DisplayFormat;
      t.size = /DPT 9/i.test(x.Encoding || '') ? 16 : /Double/i.test(x.Encoding || '') ? 64 : 32;
      break;
    case 'TypeText': t.kind = 'text'; t.pattern = x.Pattern; break;
    case 'TypeIPAddress': t.kind = 'ip'; t.ipType = x.AddressType; t.version = x.Version; t.size = x.Version === 'IPv6' ? 128 : 32; break;
    case 'TypeColor': t.kind = 'color'; t.space = x.Space; t.size = /RGBW/i.test(x.Space || '') ? 32 : 24; break;
    case 'TypePicture': t.kind = 'picture'; t.ref = x.RefId; t.align = x.HorizontalAlignment; break;
    case 'TypeTime': t.kind = 'time'; t.unit = x.Unit; t.min = num(x.minInclusive); t.max = num(x.maxInclusive); break;
    case 'TypeDate': t.kind = 'date'; t.size = 24; if (/^(false|0)$/i.test(x.DisplayTheYear ?? '')) t.noYear = true; break;
    case 'TypeNone': t.kind = 'none'; break;
    case 'TypeRawData': t.kind = 'raw'; break;
  }
  return t;
}

function appLang(app, want) {
  const w = String(want ?? '').toLowerCase();
  if (!w) return app.defaultLanguage;
  const langs = app.languages ?? [];
  const base = w.split('-')[0];
  return langs.find((l) => l.toLowerCase() === w) ?? langs.find((l) => l.split('-')[0].toLowerCase() === base) ?? app.defaultLanguage;
}

function localize(raw, lang) {
  const tr = raw.tr[lang] ?? dict();
  const L = (id, attr) => (id && tr[id] ? tr[id][attr] : undefined);
  const initialOf = (p, tid, L0) => {
    const inLang = (get) => get(tid, 'InitialValue') ?? (p.ownInitial ? undefined : get(p.tpid ?? p.pid, 'InitialValue')) ?? p.initial;
    const initial = inLang(L0);
    const all = [initial, p.initial, ...Object.values(raw.tr).map((m) => inLang((id, attr) => (id && m[id] ? m[id][attr] : undefined)))];
    return { initial, initials: [...new Set(all)] };
  };
  const argMemo = new Map();
  const argsOf = (o) => {
    if (!o.argTr) return o.args;
    let r = argMemo.get(o.args);
    if (!r) {
      r = Object.assign(dict(), o.args);
      for (const [k, id] of Object.entries(o.argTr)) r[k] = L(id, 'Value') ?? r[k];
      argMemo.set(o.args, r);
    }
    return r;
  };
  const A = (text, o) => {
    const args = o.args && argsOf(o);
    return args && text && text.includes('{{') ? text.replace(/\{\{\s*([A-Za-z_]\w*)\s*\}\}/g, (m, k) => (Object.hasOwn(args, k) ? args[k] : m)) : text;
  };

  const types = dict();
  for (const [id, t] of Object.entries(raw.types)) {
    types[id] = t.enums ? { ...t, enums: t.enums.map((e) => ({ ...e, text: L(e.id, 'Text') ?? e.text })) } : t;
  }

  const localParams = (src) => {
    const out = dict();
    for (const [id, p] of Object.entries(src)) {
      const tid = p.tid ?? p.id ?? id;
      out[id] = {
        ...p,
        text: A(L(tid, 'Text') ?? (p.ownText ? p.text : L(p.tpid ?? p.pid, 'Text') ?? p.text), p),
        suffix: A(L(tid, 'SuffixText') ?? (p.ownSuffix ? p.suffix : L(p.tpid ?? p.pid, 'SuffixText') ?? p.suffix), p),
        ...(p.initial !== undefined ? initialOf(p, tid, L) : {}),
        args: undefined, argTr: undefined,
      };
    }
    return out;
  };
  const localComs = (src) => {
    const out = dict();
    for (const [id, c] of Object.entries(src)) {
      const tid = c.tid ?? c.id ?? id;
      out[id] = {
        ...c,
        text: A(L(tid, 'Text') ?? (c.ownText ? c.text : L(c.toid ?? c.oid, 'Text') ?? c.text), c),
        fn: A(L(tid, 'FunctionText') ?? (c.ownFn ? c.fn : L(c.toid ?? c.oid, 'FunctionText') ?? c.fn), c),
        desc: L(tid, 'Description') ?? L(c.toid ?? c.oid, 'Description') ?? c.desc,
        args: undefined, argTr: undefined,
      };
    }
    return out;
  };

  const T = (n) => A(L(n.tid ?? n.id, 'Text') ?? n.text, n);
  const map = (n, ps) => {
    const base = { ...n, args: undefined, argTr: undefined };
    const kids = (list) => list.map((c) => map(c, ps));
    switch (n.t) {
      case 'ch': case 'sep': case 'btn': return { ...base, text: T(n), children: n.children?.map((c) => map(c, ps)) };
      case 'rn': return { ...base, text: T(n) };
      case 'cib': return { ...base, children: kids(n.children) };
      case 'pb': {
        const own = T(n);
        const page = !own && n.pref ? ps[n.pref] : null;
        return {
          ...base, text: own || (page?.text ?? ''),
          ...(page?.tpr && !n.tpr ? { tpr: page.tpr } : {}),
          rows: n.rows.map((r) => ({ ...r, text: L(r.id, 'Text') ?? r.text })),
          cols: n.cols.map((c) => ({ ...c, text: L(c.id, 'Text') ?? c.text })),
          children: kids(n.children),
        };
      }
      case 'choose': return { ...base, whens: n.whens.map((w) => ({ ...w, children: kids(w.children) })) };
      case 'module': return n.args.some((a) => a.id)
        ? { ...n, args: n.args.map((a) => (a.id && L(a.id, 'Value') !== undefined ? { ...a, tvalue: L(a.id, 'Value') } : a)) }
        : n;
      case 'repeat': return { ...n, children: kids(n.children) };
      default: return base;
    }
  };

  const params = localParams(raw.params);
  const coms = localComs(raw.coms);
  const localDefs = (defs) => {
    const out = dict();
    for (const [id, d] of Object.entries(defs ?? {})) {
      const ps = localParams(d.params);
      out[id] = { ...d, params: ps, coms: localComs(d.coms), dynamic: d.dynamic.map((n) => map(n, ps)), subDefs: localDefs(d.subDefs) };
    }
    return out;
  };

  const short = (lang || '').split('-')[0];
  const def = raw.defaultLanguage || '';
  const helpLang = [lang, short, '*', def, def.split('-')[0]].map((l) => keyOf(raw.help, l)).find(Boolean) ?? Object.keys(raw.help)[0];
  const iconsTr = raw.iconsTr?.[keyOf(raw.iconsTr, lang)];

  const { tr: _tr, icons, iconsTr: _iconsTr, help, baggages, ...rest } = raw;
  return {
    ...rest, lang, types, params, coms, dynamic: raw.dynamic.map((n) => map(n, params)),
    moduleDefs: localDefs(raw.moduleDefs),
    ...(raw.messages ? { messages: raw.messages.map((m) => ({ ...m, text: L(m.id, 'Text') ?? m.text })) } : {}),
    iconNames: [...new Set([...Object.keys(icons), ...Object.keys(iconsTr ?? {})])],
    helpContexts: helpLang ? Object.keys(raw.help[helpLang]) : [],
    helpLang,
  };
}

export { zipDirectory, isAppEntry, readBaggages, withAssets, withoutAssets, assetRefs, assetFiles, readKnxprod, knxprodProducts, localize, appLang, iconOf, parseEntry, scriptScanner, scriptText, zipEntry, mime, importErrorText, importErrorMessage, maskLocksReadOnInit, checkProductFileName };

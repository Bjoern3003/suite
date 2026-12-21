import { ConvertError, withApplication } from './errors.js';
import { parseXml, child, writeXml } from './xml.js';
import { computeApplicationProgramHash } from './apphash.js';
import { recomputeProductHashes, recomputeHardware2ProgramHashes } from './steps/step20to21.js';
import { rehash11 } from './rehash11.js';

export const APP_TAG = /<ApplicationProgram\s(?:[^>"']|"[^"]*"|'[^']*')*>/;
const CATALOG_ITEM_TAG = /<CatalogItem\s(?:[^>"']|"[^"]*"|'[^']*')*>/g;
const BAGGAGE_TAG = /<Baggage\s(?:[^>"']|"[^"]*"|'[^']*')*>/g;
export const APP_ID = /^(M-[0-9A-Fa-f]{4}_A-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{2})-([0-9A-Fa-f]{4})(.*)$/;
export const attrOf = (tag, name) => new RegExp(`\\s${name}="([^"]*)"`).exec(tag)?.[1];
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const walkEls = (e, fn) => { fn(e); for (const c of e.children) walkEls(c, fn); };

const APP_ID_ATTRIBUTES = {
  ApplicationProgram: ['Id'], AbsoluteSegment: ['Id'], RelativeSegment: ['Id'], ParameterType: ['Id'], Enumeration: ['Id'],
  Parameter: ['Id', 'ParameterType'], Memory: ['CodeSegment'], ParameterRef: ['Id', 'RefId', 'TextParameterRefId'], ParameterCalculation: ['Id'],
  ParameterRefRef: ['RefId'], ComObjectTable: ['CodeSegment'], ComObject: ['Id'], ComObjectRef: ['Id', 'RefId', 'TextParameterRefId'],
  AddressTable: ['CodeSegment'], AssociationTable: ['CodeSegment'], Fixup: ['CodeSegment'], BinaryData: ['Id'], ExcludeMemory: ['CodeSegment'],
  ParameterSeparator: ['Id', 'TextParameterRefId'], choose: ['ParamRefId'], BinaryDataRef: ['RefId'], Assign: ['TargetParamRefRef', 'SourceParamRefRef'],
  Channel: ['Id', 'TextParameterRefId'], ComObjectRefRef: ['RefId'], ParameterBlock: ['Id', 'ParamRefId', 'TextParameterRefId'], Rename: ['Id', 'RefId'],
  TranslationUnit: ['RefId'], TranslationElement: ['RefId'], BusInterface: ['Id'],
};
const START_TAG = /<([A-Za-z][\w.-]*)(\s(?:[^>"']|"[^"]*"|'[^']*')*)>/g;

export function setFingerprintInIdAttributes(text, prefix, fingerprint) {
  const idRe = new RegExp(`(${escapeRe(prefix)}-)[0-9A-Fa-f]{4}(?![0-9A-Fa-f])`, 'g');
  if (!new RegExp(`${escapeRe(prefix)}-(?!${fingerprint}(?![0-9A-Fa-f]))[0-9A-Fa-f]{4}(?![0-9A-Fa-f])`).test(text)) return text;
  return text.replace(START_TAG, (tag, name, rest) => {
    const attrs = APP_ID_ATTRIBUTES[name];
    if (!attrs || !rest.includes(prefix)) return tag;
    const next = rest.replace(/(\s)([\w:.-]+)(\s*=\s*)"([^"]*)"/g, (a, sp, k, eq, v) => (attrs.includes(k) ? `${sp}${k}${eq}"${v.replace(idRe, (x, p) => `${p}${fingerprint}`)}"` : a));
    return `<${name}${next}>`;
  });
}

export function applyIdMap(text, map) {
  const entries = map instanceof Map ? [...map] : Object.entries(map ?? {});
  const pairs = entries.filter(([from, to]) => from !== to && from);
  if (!pairs.length) return text;
  const lookup = new Map(pairs);
  const keys = [...lookup.keys()].sort((a, b) => b.length - a.length).map(escapeRe);
  return text.replace(new RegExp(`(?<![0-9A-Za-z-])(?:${keys.join('|')})(?![0-9A-Za-z-])`, 'g'), (m) => lookup.get(m));
}

export function fingerprintRenamer(renames) {
  if (!renames.size) return (s) => s;
  const alt = [...renames.keys()].map(escapeRe).join('|');
  const re = new RegExp(`(?<=-)(?:${alt})(?![0-9A-Fa-f])`, 'g');
  return (s) => s.replace(re, (m) => renames.get(m));
}

export function rehashApplications({ files, names, changedNames, schema = 0, allHardware = false, idsOnly = false, catalogItemIds = false, known = null }) {
  if (schema === 11) return rehash11({ files, names: [...changedNames], known });
  if (idsOnly) {
    const out = { ...files };
    const changed = new Set(changedNames);
    for (const n of names) {
      if (!changedNames.has(n) || !out[n].includes('<ApplicationProgram ')) continue;
      const tag = APP_TAG.exec(out[n]);
      const m = tag ? APP_ID.exec(attrOf(tag[0], 'Id') ?? '') : null;
      if (!m) continue;
      const next = setFingerprintInIdAttributes(out[n], m[1], m[2].toUpperCase());
      if (next !== out[n]) { out[n] = next; changed.add(n); }
    }
    return { files: out, renamed: new Map(), changedNames: changed, appIdMap: {}, notes: [], hashed: new Set(), h2pCounts: new Map(), productCounts: new Map() };
  }
  const out = { ...files };
  const notes = [];
  const changed = new Set(changedNames);
  const hashed = new Set();
  const touched = new Set();
  const renames = new Map();
  const appIdMap = {};
  const conflicts = new Set();
  let baggageMap = null;
  const baggageIntegrities = () => {
    if (baggageMap) return baggageMap;
    baggageMap = new Map();
    for (const n of names) {
      if (!out[n].includes('<Baggage ')) continue;
      for (const m of out[n].matchAll(BAGGAGE_TAG)) {
        const id = attrOf(m[0], 'Id');
        const fi = attrOf(m[0], 'FileIntegrity');
        if (id !== undefined && fi !== undefined) baggageMap.set(id, fi);
      }
    }
    return baggageMap;
  };

  for (const n of names) {
    if (!changedNames.has(n)) continue;
    const text = out[n];
    if (!text.includes('<ApplicationProgram ')) continue;
    const tag = APP_TAG.exec(text);
    if (!tag) continue;
    const id = attrOf(tag[0], 'Id');
    const oldHash = attrOf(tag[0], 'Hash');
    if (id === undefined || oldHash === undefined) continue;
    let r;
    try { r = computeApplicationProgramHash(text, { schema, baggages: schema === 12 ? baggageIntegrities() : null }); } catch (e) {
      if (!(e instanceof ConvertError)) throw e;
      throw withApplication(e, n, id);
    }
    hashed.add(n);
    notes.push({ code: 'applicationProgramHashComputed', file: n, params: { count: 1 } });
    const m = APP_ID.exec(id);
    if (r.hash !== oldHash) {
      out[n] = text.slice(0, tag.index) + tag[0].replace(/(\sHash=")[^"]*"/, `$1${r.hash}"`) + text.slice(tag.index + tag[0].length);
      changed.add(n);
      if (m) touched.add(`${m[1]}-${r.fingerprint}${m[3]}`);
    }
    if (allHardware && m) {
      const next = setFingerprintInIdAttributes(out[n], m[1], r.fingerprint);
      if (next !== out[n]) { out[n] = next; changed.add(n); }
    }
    if (m && m[2].toUpperCase() !== r.fingerprint) {
      const key = `${m[1].slice(m[1].lastIndexOf('_A-') + 3)}-${m[2]}`;
      if (renames.has(key) && renames.get(key) !== `${key.slice(0, -4)}${r.fingerprint}`) conflicts.add(key);
      renames.set(key, `${key.slice(0, -4)}${r.fingerprint}`);
      appIdMap[id] = `${m[1]}-${r.fingerprint}${m[3]}`;
    }
  }
  for (const [oldId, k] of known ?? []) {
    const a = APP_ID.exec(oldId);
    const b = APP_ID.exec(k.id);
    if (!a || !b || a[1] !== b[1] || a[3] !== b[3] || a[2].toUpperCase() === b[2].toUpperCase()) continue;
    const key = `${a[1].slice(a[1].lastIndexOf('_A-') + 3)}-${a[2]}`;
    const neu = `${key.slice(0, -4)}${b[2].toUpperCase()}`;
    if (renames.has(key) && renames.get(key) !== neu) conflicts.add(key);
    renames.set(key, neu);
  }
  if (conflicts.size) {
    const [key] = conflicts;
    throw new ConvertError('idsRenameConflict', `Dateien ${names.join(', ')}: Applikations-Ids mit „${key}“ bekommen verschiedene neue Fingerprints, die Umbenennung ist nicht eindeutig.`, { key });
  }

  const rename = fingerprintRenamer(renames);
  const renamed = new Map();
  if (renames.size) {
    for (const n of names) {
      const text = out[n];
      for (const m of text.matchAll(/<Hardware2Program\s[^>]*?\bId="([^"]*)"/g)) {
        const to = rename(m[1]);
        if (to !== m[1]) appIdMap[m[1]] = to;
      }
      if (allHardware && hashed.has(n)) continue;
      const next = rename(text);
      if (next !== text) { out[n] = next; changed.add(n); }
    }
    const result = {};
    for (const [n, text] of Object.entries(out)) {
      const nn = names.includes(n) ? rename(n) : n;
      if (nn !== n) { renamed.set(n, nn); if (changed.delete(n)) changed.add(nn); }
      result[nn] = text;
    }
    for (const k of Object.keys(out)) delete out[k];
    Object.assign(out, result);
  }

  const newNames = names.map((n) => renamed.get(n) ?? n);

  if (catalogItemIds) {
    for (const n of newNames) {
      const text = out[n];
      if (!text.includes('<CatalogItem ')) continue;
      const map = new Map();
      for (const [tag] of text.matchAll(CATALOG_ITEM_TAG)) {
        const id = attrOf(tag, 'Id');
        const h2p = attrOf(tag, 'Hardware2ProgramRefId');
        const product = attrOf(tag, 'ProductRefId')?.split('_P-')[1];
        const number = attrOf(tag, 'Number');
        if (!id || !h2p || product === undefined || number === undefined) continue;
        const neu = `${h2p}_CI-${product}-${number}`;
        if (neu !== id) map.set(id, neu);
      }
      const next = map.size ? text.replace(/(\s(?:Id|RefId)=")([^"]*)"/g, (m, pre, v) => (map.has(v) ? `${pre}${map.get(v)}"` : m)) : text;
      if (next !== text) { out[n] = next; changed.add(n); }
    }
  }

  const hashes = new Map();
  for (const n of newNames) {
    const tag = out[n].includes('<ApplicationProgram ') ? APP_TAG.exec(out[n]) : null;
    if (!tag) continue;
    const id = attrOf(tag[0], 'Id');
    const h = attrOf(tag[0], 'Hash');
    if (id !== undefined && h !== undefined) hashes.set(id, h);
  }
  const knownApps = [...(known?.values() ?? [])];
  for (const k of knownApps) if (!hashes.has(k.id)) hashes.set(k.id, k.hash);
  const ids = [...new Set([...touched, ...Object.values(appIdMap), ...knownApps.map((k) => k.id)])];
  const h2pCounts = new Map();
  const productCounts = new Map();
  if (ids.length || allHardware) {
    for (const n of newNames) {
      const text = out[n];
      const betroffen = allHardware
        ? changed.has(n) && text.includes('<Hardware ')
        : text.includes('<Hardware2Program ') && ids.some((id) => text.includes(id));
      if (!betroffen) continue;
      let knx;
      try { knx = child(parseXml(text), 'KNX'); } catch (e) { throw new ConvertError('xmlInvalid', `Datei ${n}: nicht lesbar (${e.message}).`, { file: n }); }
      if (!knx) continue;
      let count = 0;
      let products = 0;
      walkEls(knx, (e) => {
        if (e.name !== 'Hardware' || e.attrs.Id === undefined) return;
        if (allHardware) products += recomputeProductHashes(e, { schema });
        count += recomputeHardware2ProgramHashes(e, hashes, { schema, strict: true, file: n }).computed;
      });
      if (!count && !products) continue;
      const next = writeXml(knx, { crlf: true });
      if (next !== text) { out[n] = next; changed.add(n); }
      if (count) h2pCounts.set(n, count);
      if (products) productCounts.set(n, products);
    }
  }
  return { files: out, renamed, changedNames: changed, appIdMap, notes, hashed, h2pCounts, productCounts };
}

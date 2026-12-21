import { ConvertError } from './errors.js';
import { schemaOfXml, ETS5_SCHEMA } from './schema.js';
import { convertProducts, composeIdMaps } from './index.js';

const APP_TAG = /<ApplicationProgram\s(?:[^>"']|"[^"]*"|'[^']*')*>/;
const attrOf = (tag, name) => new RegExp(`\\s${name}="([^"]*)"`).exec(tag)?.[1];
const own = (s) => (typeof s === 'string' ? (' ' + s).slice(1) : s);

export function applicationTag(text) {
  if (!text.includes('<ApplicationProgram ')) return null;
  const tag = APP_TAG.exec(text);
  const id = tag ? attrOf(tag[0], 'Id') : undefined;
  return id ? { id: own(id), hash: own(attrOf(tag[0], 'Hash')) ?? null } : null;
}

export const isApplicationFile = (text) => typeof text === 'string' && text.includes('<ApplicationProgram ') && applicationTag(text) !== null;

function checkTo(to) {
  if (!Number.isInteger(to) || to < ETS5_SCHEMA) throw new ConvertError('targetUnsupported', `Teilläufe brauchen ein Zielschema ab ${ETS5_SCHEMA} (angegeben: ${to}).`, { to });
}

export function earlyApplication(name, text, to, options = {}) {
  checkTo(to);
  const schema = schemaOfXml(text);
  if (schema === null || schema >= 14) return null;
  const old = applicationTag(text);
  const r = convertProducts({ files: { [name]: text }, to, options: { ...options, until: 14 } });
  const [[newName, newText]] = Object.entries(r.files);
  const now = applicationTag(newText);
  return { name: newName, text: newText, schema, oldId: old?.id ?? null, id: now?.id ?? old?.id ?? null, hash: now?.hash ?? old?.hash ?? null, fromHash: old?.hash ?? null, pluginState: r.pluginState ?? {}, appIdMap: r.appIdMap, notes: r.report.notes, from: schema };
}

function knownEntry(a) {
  const id1 = a.early ? a.early.id : a.oldId;
  const hash1 = a.early ? a.early.hash : a.hash;
  return { id: a.late ? a.late.id : id1, hash: a.late ? a.late.hash : hash1, fromHash: hash1, ...(a.early && a.early.schema < 11 && { mid: { id: id1 } }) };
}

function restOptions(apps, options) {
  const knownApplications = {};
  for (const a of apps) {
    if (!a.oldId) continue;
    const entry = knownEntry(a);
    if (typeof entry.hash === 'string') knownApplications[a.oldId] = entry;
  }
  return { ...options, knownApplications: { ...(options.knownApplications ?? {}), ...knownApplications }, ownApplications: apps.map((a) => a.oldId).filter(Boolean), pluginState: apps.filter((a) => a.early).map((a) => a.early.pluginState) };
}

export function baggageIndexOf({ rest, apps, to, options = {} }) {
  checkTo(to);
  const r = convertProducts({ files: rest, to, options: { ...restOptions(apps, options), until: 14 } });
  return r.baggageIndex;
}

export function lateApplication(input, to, baggageIndex, options = {}) {
  checkTo(to);
  const first = applicationTag(input.text);
  const r = convertProducts({ files: { [input.name]: input.text }, to, options: { ...options, ...(baggageIndex && { baggageIndex }), originSchemas: { [input.name]: input.origin ?? input.schema } } });
  const [[newName, newText]] = Object.entries(r.files);
  const now = applicationTag(newText);
  return { name: newName, text: newText, id: now?.id ?? first?.id ?? null, hash: now?.hash ?? first?.hash ?? null, fromHash: first?.hash ?? null, oldId: first?.id ?? null, appIdMap: r.appIdMap, notes: r.report.notes, changed: r.changed.length > 0 };
}

export function restPackage({ rest, apps, to, options = {} }) {
  checkTo(to);
  return convertProducts({ files: rest, to, options: restOptions(apps, options) });
}

export function convertProductsInParts({ files, to, options = {} }) {
  checkTo(to);
  const rest = {};
  const appFiles = [];
  for (const [n, t] of Object.entries(files)) { if (isApplicationFile(t) && schemaOfXml(t) !== null && schemaOfXml(t) <= to) appFiles.push([n, t]); else rest[n] = t; }
  const apps = appFiles.map(([name, text]) => {
    const tag = applicationTag(text);
    const schema = schemaOfXml(text);
    return { name, text, schema, oldId: tag.id, id: tag.id, hash: tag.hash, early: schema < 14 ? earlyApplication(name, text, to, options) : null, late: null };
  });
  const needIndex = apps.some((a) => a.schema < ETS5_SCHEMA) || Object.values(rest).some((t) => (schemaOfXml(t) ?? ETS5_SCHEMA) < ETS5_SCHEMA);
  const baggageIndex = needIndex ? baggageIndexOf({ rest, apps, to, options }) : null;
  const out = {};
  let appIdMap = {};
  for (const a of apps) {
    if (a.schema >= to) { out[a.name] = a.text; continue; }
    const input = a.early ? { name: a.early.name, text: a.early.text, schema: 14, origin: a.schema } : { name: a.name, text: a.text, schema: a.schema };
    a.late = lateApplication(input, to, baggageIndex, options);
    out[a.late.name] = a.late.text;
    appIdMap = composeAppMaps(appIdMap, a.early?.appIdMap, a.late.appIdMap);
  }
  const r = restPackage({ rest, apps, to, options });
  return { files: { ...out, ...r.files }, appIdMap: { ...appIdMap, ...r.appIdMap }, changed: r.changed, rest: r };
}

export function composeAppMaps(into, early, late) {
  const own = composeIdMaps(early ?? {}, late ?? {});
  for (const [a, b] of Object.entries(own)) {
    if (into[a] !== undefined && into[a] !== b) throw new ConvertError('idsRenameConflict', `idsRenameConflict: ${a} -> ${into[a]} / ${b}`, { key: a });
    into[a] = b;
  }
  return into;
}

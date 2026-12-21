import crypto from 'node:crypto';
import fs from 'node:fs';
import AdmZip from '../../../shared/core/adm-zip-namen.js';
import { liftProductPackage, mergeIdMaps } from '../../../shared/core/knxproj-products-lift.js';
import { schemaInZip } from '../../../shared/core/meta.js';
import { appFacts, isEmptyBaggagesFile } from '../../core/knxproj-ets6-import.js';
import { ConvertError, ETS5_SCHEMA, schemaOfXml } from '../../../shared/knx-convert/src/index.js';
import { createZipWriter } from './zip-writer.js';
import { baggageIndexOf, composeAppMaps } from '../../../shared/knx-convert/src/parts.js';
import { earlyApplicationBytes, lateApplicationBytes } from '../../../shared/knx-convert/src/bytes.js';
import { deflateRawEts } from '../knxproj/loaded-image.js';

const PRODUCT_XML = /(^|[\\/])M-[0-9A-Fa-f]+[\\/][^\\/]+\.xml$/;
const EMBEDDED = /^P-[0-9A-Fa-f]+(?:[\\/]|\.[^\\/]*$)/;
const BAGGAGE = /(^|[\\/])Baggages[\\/]/i;
const norm = (n) => String(n).replaceAll('\\', '/').toLowerCase();
const APP_TAG = /<ApplicationProgram\s(?:[^>"']|"[^"]*"|'[^']*')*>/;
const attrOf = (tag, name) => new RegExp(`\\s${name}="([^"]*)"`).exec(tag)?.[1];
const slash = (n) => n.replaceAll('\\', '/');
const own = (s) => (typeof s === 'string' ? Buffer.from(s, 'utf8').toString('utf8') : s);
const HEAD_BYTES = 1 << 16;
export const headText = (data) => Buffer.from(data.subarray(0, HEAD_BYTES)).toString('utf8');
export function applicationInfo(text) {
  if (!text.includes('<ApplicationProgram ')) return null;
  const tag = APP_TAG.exec(text);
  const id = tag ? attrOf(tag[0], 'Id') : undefined;
  return id ? { id: own(id), hash: own(attrOf(tag[0], 'Hash')) ?? null } : null;
}

export function convertKnxprodBuffer(buffer, to, { extraSteps = null, deflateRaw = deflateRawEts, appSource = null, probeOnly = false, onProgress = null, knownApplications = null, dropEmptyBaggages = false } = {}) {
  const zip = new AdmZip(buffer);
  const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
  const entries = zip.getEntries().filter((e) => !e.isDirectory);
  const texts = {};
  const original = new Map();
  let behind = false;
  let newer = 0;
  for (const e of entries) {
    if (!PRODUCT_XML.test(e.entryName)) continue;
    const text = zip.readAsText(e);
    const s = schemaOfXml(text);
    if (s === null) continue;
    if (s > to) { newer += 1; continue; }
    texts[e.entryName] = text;
    original.set(e.entryName, e);
    if (s < to) behind = true;
  }
  const none = { buffer, changed: false, notes: [], from: null, files: [], removed: [], appIdMap: {}, newer, applications: applicationsOf(texts, null, null) };
  if (!behind) return none;
  const embedded = entries.filter((e) => EMBEDDED.test(e.entryName)).map((e) => e.entryName);
  const old = Object.keys(texts).some((n) => schemaOfXml(texts[n]) < 14);
  const baggages = old ? Object.fromEntries(entries.filter((e) => BAGGAGE.test(e.entryName)).map((e) => [e.entryName, e.getData()])) : null;
  const extra = new Set();
  const liftFiles = { ...texts };
  if (appSource) {
    const have = new Set(Object.values(texts).flatMap((t) => [...t.matchAll(/<ApplicationProgram\s[^>]*?Id="([^"]+)"/g)].map((m) => m[1])));
    const wanted = [...new Set(Object.values(texts).flatMap((t) => [...t.matchAll(/<ApplicationProgramRef\s[^>]*?RefId="([^"]+)"/g)].map((m) => m[1])).filter((id) => !have.has(id)))];
    if (wanted.length) {
      for (const [name, text] of Object.entries(appSource(wanted) ?? {})) {
        const v = schemaOfXml(text);
        if (v === null || v > to || name in liftFiles) continue;
        liftFiles[name] = text;
        extra.add(name);
      }
    }
  }
  const r = liftProductPackage({ files: liftFiles, embedded, baggages, to, extraSteps, deflateRaw, onProgress, knownApplications });
  if (dropEmptyBaggages) dropEmptyBaggageFiles(r);
  if (extra.size) {
    const extraTo = new Set(r.moves ? r.moves.filter((m) => extra.has(m.from)).map((m) => m.to) : extra);
    const ownOnly = (n) => !extraTo.has(n) && !extra.has(n);
    r.files = Object.fromEntries(Object.entries(r.files).filter(([n]) => ownOnly(n)));
    r.changed = r.changed.filter(ownOnly);
    r.removed = r.removed.filter(ownOnly);
    if (r.moves) r.moves = r.moves.filter((m) => !extra.has(m.from));
  }
  if (!r.changed.length && !r.removed.length) return { ...none, notes: r.notes };
  if (probeOnly) return { ...none, changed: true, notes: r.notes, from: r.from };
  const out = new Map();
  const files = [];
  for (const [name, text] of Object.entries(r.files)) {
    if (!r.changed.includes(name)) continue;
    out.set(name, Buffer.from(text, 'utf8'));
  }
  if (r.moves) {
    for (const m of r.moves) {
      if (!m.changed || m.removed || !out.has(m.to)) continue;
      const e = original.get(m.from);
      files.push({ name: m.to.replaceAll('\\', '/'), ...(m.to !== m.from && { was: m.from.replaceAll('\\', '/') }), from: sha(e.getData()), to: sha(out.get(m.to)) });
    }
  }
  const gone = new Set([...r.removed, ...Object.keys(texts)].map(norm));
  const next = new AdmZip();
  for (const e of entries) {
    if (/\.(signature|certificate)$/i.test(e.entryName) || gone.has(norm(e.entryName))) continue;
    next.addFile(e.entryName, e.getData());
  }
  for (const [name, text] of Object.entries(r.files)) next.addFile(name, out.get(name) ?? Buffer.from(text, 'utf8'));
  return { buffer: next.toBuffer(), changed: true, notes: r.notes, from: r.from, files, removed: r.removed.map((n) => n.replaceAll('\\', '/')), appIdMap: r.appIdMap, newer, applications: applicationsOf(texts, r.files, r.moves) };
}

export function planKnxprod(buffer, to) {
  const zip = new AdmZip(buffer);
  const apps = [];
  let behind = false;
  let minSchema = Infinity;
  let newer = 0;
  for (const e of zip.getEntries()) {
    if (e.isDirectory || !PRODUCT_XML.test(e.entryName)) continue;
    const head = headText(e.getData());
    const s = schemaOfXml(head);
    if (s === null) continue;
    if (s > to) { newer += 1; continue; }
    if (s < to) behind = true;
    minSchema = Math.min(minSchema, s);
    const a = applicationInfo(head);
    if (a) apps.push({ name: e.entryName, schema: s, ...a });
  }
  let schema = null;
  try { schema = schemaInZip(zip); } catch { }
  return { schema, behind, splittable: behind && to >= ETS5_SCHEMA, staged: minSchema < ETS5_SCHEMA, old: minSchema < 14, newer, apps };
}

const partOptions = (to, extra = {}) => ({ ...(to <= ETS5_SCHEMA && { head: null }), ...extra });

export function earlyApplicationFile(buffer, name, to, { treeMaxBytes } = {}) {
  const e = new AdmZip(buffer).getEntry(name);
  if (!e) throw new Error(`Datei ${name} nicht im Paket`);
  return earlyApplicationBytes(name, e.getData(), to, partOptions(to, treeMaxBytes === undefined ? {} : { treeMaxBytes }));
}

export function liftApplicationFile(buffer, name, to, { deflateRaw = deflateRawEts, extraSteps = null, facts = false, staged = false, baggageIndex = null, early = null, earlyBytes = null, treeMaxBytes } = {}) {
  const zip = new AdmZip(buffer);
  const e = zip.getEntry(name);
  if (!e) throw new Error(`Datei ${name} nicht im Paket`);
  const data = e.getData();
  const head = headText(data);
  const old = applicationInfo(head);
  const f = facts ? { facts: appFacts(data.toString('utf8')) } : {};
  if (!staged && extraSteps) {
    const text = data.toString('utf8');
    const r = liftProductPackage({ files: { [name]: text }, to, extraSteps, deflateRaw });
    const none = { ...f, changed: false, name, chunks: null, oldId: old?.id ?? null, id: old?.id ?? null, fromHash: old?.hash ?? null, hash: old?.hash ?? null, appIdMap: {}, notes: r.notes, from: null, fromSha: null, toSha: null };
    if (!r.changed.length) return none;
    const newName = r.moves?.[0]?.to ?? Object.keys(r.files)[0];
    const out = r.files[newName];
    const now = applicationInfo(out);
    return { ...f, changed: true, name: newName, chunks: [new TextEncoder().encode(out)], oldId: old?.id ?? null, id: now?.id ?? old?.id ?? null, fromHash: old?.hash ?? null, hash: now?.hash ?? null, appIdMap: r.appIdMap, notes: r.notes, from: r.from, fromSha: sha256(data), toSha: sha256(Buffer.from(out, 'utf8')) };
  }
  const schema = schemaOfXml(head);
  const input = staged && early ? { name: early.name, bytes: earlyBytes, schema: 14, origin: early.schema } : { name, bytes: data, schema };
  const r = lateApplicationBytes(input, to, staged ? baggageIndex : null, partOptions(to, { deflateRaw, ...(treeMaxBytes !== undefined && { treeMaxBytes }) }));
  if (!staged && !r.changed) return { ...f, changed: false, name, chunks: null, oldId: old?.id ?? null, id: old?.id ?? null, fromHash: old?.hash ?? null, hash: old?.hash ?? null, appIdMap: {}, notes: r.notes, from: null, fromSha: null, toSha: null };
  const from = early ? early.from : input.schema;
  return {
    ...f, changed: true, name: r.name, chunks: r.chunks, oldId: old?.id ?? null, id: r.id ?? old?.id ?? null, fromHash: early ? early.hash : old?.hash ?? null, hash: r.hash ?? null,
    ...(early && early.schema < 11 && { mid: { id: early.id } }), ...(early && { pluginState: early.pluginState }),
    appIdMap: composeAppMaps({}, early?.appIdMap, r.appIdMap), notes: [...(early?.notes ?? []), ...r.notes], from, fromSha: sha256(data), toSha: sha256Chunks(r.chunks),
  };
}
const sha256 = (b) => crypto.createHash('sha256').update(b).digest('hex');
const sha256Chunks = (chunks) => { const h = crypto.createHash('sha256'); for (const c of chunks) h.update(c); return h.digest('hex'); };

function dropEmptyBaggageFiles(r) {
  for (const n of Object.keys(r.files)) {
    if (!isEmptyBaggagesFile(n.split('\\').join('/'), r.files[n])) continue;
    delete r.files[n];
    r.removed.push(n);
    r.changed = r.changed.filter((x) => x !== n);
  }
}

export function baggageIndexOfKnxprod(buffer, to, { apps }) {
  const zip = new AdmZip(buffer);
  const isApp = new Set(apps.map((a) => a.name));
  const rest = {};
  for (const e of zip.getEntries()) {
    if (e.isDirectory || !PRODUCT_XML.test(e.entryName) || isApp.has(e.entryName)) continue;
    const text = zip.readAsText(e);
    const s = schemaOfXml(text);
    if (s === null || s > to) continue;
    rest[e.entryName] = text;
  }
  const entries = apps.map((a) => ({ oldId: a.oldId, hash: a.hash, early: a.early ?? null, late: null }));
  return baggageIndexOf({ rest, apps: entries, to, options: partOptions(to) });
}

export function applicationFactsOf(buffer, name) {
  const e = new AdmZip(buffer).getEntry(name);
  if (!e) throw new Error(`Datei ${name} nicht im Paket`);
  return appFacts(e.getData().toString('utf8'));
}

export function addKnownApplication(known, { oldId, id, hash, fromHash, mid }) {
  if (!oldId || !id || typeof hash !== 'string') return known;
  const had = known[oldId];
  if (had && (had.id !== id || had.hash !== hash)) throw new ConvertError('idsRenameConflict', `idsRenameConflict: ${oldId} -> ${had.id} / ${id}`, { key: oldId });
  known[oldId] = { id, hash, ...(typeof fromHash === 'string' && { fromHash }), ...(mid && { mid }) };
  return known;
}
function applicationsOf(texts, files, moves) {
  const out = [];
  const moved = new Map((moves ?? []).map((m) => [m.from, m.to]));
  for (const [name, text] of Object.entries(texts)) {
    const old = applicationInfo(text);
    if (!old) continue;
    const now = files ? applicationInfo(files[moved.get(name) ?? name] ?? text) : old;
    out.push({ oldId: old.id, id: now?.id ?? old.id, hash: now?.hash ?? old.hash, fromHash: old.hash });
  }
  return out;
}

export function assembleKnxprod(buffer, to, { applications, knownApplications = null, extraSteps = null, deflateRaw = deflateRawEts, onProgress = null, dropEmptyBaggages = false, probeOnly = false, ownIds = null, outFile = null } = {}) {
  const zip = new AdmZip(buffer);
  const sha = sha256;
  const entries = zip.getEntries().filter((e) => !e.isDirectory);
  const texts = {};
  const original = new Map();
  let behind = false;
  let newer = 0;
  const order = [];
  for (const e of entries) {
    if (!PRODUCT_XML.test(e.entryName)) continue;
    if (applications.has(e.entryName)) { order.push({ name: e.entryName, app: applications.get(e.entryName) }); continue; }
    const text = zip.readAsText(e);
    const s = schemaOfXml(text);
    if (s === null) continue;
    if (s > to) { newer += 1; continue; }
    texts[e.entryName] = text;
    original.set(e.entryName, e);
    order.push({ name: e.entryName });
    if (s < to) behind = true;
  }
  const lifted = [...applications.values()].filter(Boolean);
  const none = { buffer, changed: false, notes: [], from: null, files: [], removed: [], appIdMap: {}, newer };
  if (!behind && !lifted.length) return none;
  const embedded = entries.filter((e) => EMBEDDED.test(e.entryName)).map((e) => e.entryName);
  const old = Object.keys(texts).some((n) => schemaOfXml(texts[n]) < 14) || lifted.some((a) => a.from < 14);
  const baggages = old ? Object.fromEntries(entries.filter((e) => BAGGAGE.test(e.entryName)).map((e) => [e.entryName, e.getData()])) : null;
  const pluginState = lifted.filter((a) => a.pluginState).map((a) => a.pluginState);
  const r = Object.keys(texts).length ? liftProductPackage({ files: texts, embedded, baggages, to, extraSteps, deflateRaw, onProgress, knownApplications, ...(ownIds && { ownApplications: ownIds }), ...(pluginState.length && { pluginState }) }) : { files: {}, changed: [], removed: [], appIdMap: {}, notes: [], moves: [], from: null };
  if (dropEmptyBaggages) dropEmptyBaggageFiles(r);
  if (!lifted.length && !r.changed.length && !r.removed.length) return { ...none, notes: r.notes };
  if (probeOnly) {
    let pfrom = r.from;
    for (const a of lifted) if (a.from !== null && a.from !== undefined) pfrom = pfrom === null ? a.from : Math.min(pfrom, a.from);
    return { ...none, changed: true, notes: [...lifted.flatMap((a) => a.notes), ...r.notes], from: pfrom };
  }
  const moved = new Map((r.moves ?? []).map((m) => [m.from, m]));
  const results = [];
  const files = [];
  const done = new Set();
  for (const o of order) {
    if (o.app === null) continue;
    if (o.app) {
      results.push({ name: o.app.name, data: o.app.data, file: o.app.out });
      files.push({ name: slash(o.app.name), ...(o.app.name !== o.name && { was: slash(o.name) }), from: o.app.fromSha, to: o.app.toSha });
      continue;
    }
    const m = moved.get(o.name);
    const nn = m?.to ?? o.name;
    if (!(nn in r.files)) continue;
    done.add(nn);
    const data = Buffer.from(r.files[nn], 'utf8');
    results.push({ name: nn, data });
    if (m?.changed && !m.removed) files.push({ name: slash(nn), ...(nn !== o.name && { was: slash(o.name) }), from: sha(original.get(o.name).getData()), to: sha(data) });
  }
  for (const [nn, text] of Object.entries(r.files)) if (!done.has(nn)) results.push({ name: nn, data: Buffer.from(text, 'utf8') });
  const goneNames = new Set([...r.removed, ...Object.keys(texts), ...[...applications].filter(([, v]) => v).map(([k]) => k)].map(norm));
  const next = outFile ? createZipWriter(outFile) : new AdmZip();
  const put = (name, data) => (outFile ? next.add(name, data) : next.addFile(name, data));
  try {
    for (const e of entries) {
      if (/\.(signature|certificate)$/i.test(e.entryName) || goneNames.has(norm(e.entryName))) continue;
      put(e.entryName, e.getData());
    }
    for (const x of results) put(x.name, x.data ?? fs.readFileSync(x.file));
  } catch (e) { if (outFile) next.abort(); throw e; }
  const size = outFile ? next.finish() : 0;
  const appIdMap = {};
  for (const a of lifted) mergeIdMaps(appIdMap, a.appIdMap);
  mergeIdMaps(appIdMap, r.appIdMap);
  const notes = [...lifted.flatMap((a) => a.notes), ...r.notes];
  let from = r.from;
  for (const a of lifted) if (a.from !== null && a.from !== undefined) from = from === null ? a.from : Math.min(from, a.from);
  return { buffer: outFile ? null : next.toBuffer(), ...(outFile && { size }), changed: true, notes, from, files, removed: r.removed.map(slash), appIdMap, newer };
}

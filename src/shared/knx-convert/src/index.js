import { ConvertError } from './errors.js';
import { schemaOfXml, nextSchema, SCHEMA_CHAIN, SCHEMA_MIN, SCHEMA_MIN_PRODUCT, SCHEMA_MIN_PROJECT, SCHEMA_MAX, ETS5_SCHEMA, ETS6_SCHEMA, ETS6_HEAD } from './schema.js';
import { listSteps, checkTarget, checkSchema, runChain, stepsWith } from './registry.js';
import { computeProductHash, computeHardware2ProgramHash, deriveApplicationProgramFingerprint } from './hash.js';
import { computeApplicationProgramHash } from './apphash.js';
import { rehashApplications, applyIdMap } from './rehash.js';
import { collectBaggageIndex } from './steps/step14to20.js';
import { exportPluginState, importPluginState } from './steps/plugins13to14.js';

export { composeIdMaps };
export { ConvertError, schemaOfXml, listSteps, nextSchema, SCHEMA_CHAIN, ETS6_HEAD, SCHEMA_MIN, SCHEMA_MIN_PRODUCT, SCHEMA_MIN_PROJECT, SCHEMA_MAX, ETS5_SCHEMA, ETS6_SCHEMA };
export { computeProductHash, computeHardware2ProgramHash, deriveApplicationProgramFingerprint, computeApplicationProgramHash, applyIdMap, importPluginState };

const baseName = (name) => name.slice(Math.max(name.lastIndexOf('/'), name.lastIndexOf('\\')) + 1);
const PRODUCT_FILE = /(^|[\\/])M-[0-9A-Fa-f]+[\\/][^\\/]+\.xml$/;
const INSTALLATION_FILE = /^\d+\.xml$/;
const ROOT_NAME = /^﻿?\s*(?:(?:<\?[\s\S]*?\?>|<!--[\s\S]*?-->|<!DOCTYPE[^>]*>)\s*)*<([A-Za-z_][\w.:-]*)/;
const EMBEDDED_PROJECT = /^P-([0-9A-Fa-f]+)(?:[\\/]|\.[^\\/]*$)/;
const foreignXml = (text) => { const m = typeof text === 'string' ? ROOT_NAME.exec(text) : null; return !!m && m[1] !== 'KNX'; };

function collectApplicationProgramHashes(input, names, known = null) {
  const map = new Map();
  for (const n of names) {
    const text = input[n];
    if (typeof text !== 'string' || !text.includes('<ApplicationProgram ')) continue;
    for (const m of text.matchAll(APP_TAG_ALL)) {
      const id = /\sId="([^"]*)"/.exec(m[0])?.[1];
      const hash = /\sHash="([^"]*)"/.exec(m[0])?.[1];
      if (id !== undefined && hash !== undefined) map.set(id, hash);
    }
  }
  if (known) for (const [old, k] of known) { if (!map.has(old)) map.set(old, k.fromHash ?? k.hash); if (!map.has(k.id)) map.set(k.id, k.hash); }
  return map;
}
function usedKnownApplications(options, texts) {
  const own = new Set(options.ownApplications ?? []);
  const all = options.knownApplications;
  if (all === undefined || all === null) return null;
  if (typeof all !== 'object' || Array.isArray(all)) throw new ConvertError('inputInvalid', 'options.knownApplications: Objekt { alte Id: { id, hash } } erwartet.');
  const have = new Set();
  const refs = new Set();
  for (const text of texts) {
    if (text.includes('<ApplicationProgram ')) for (const m of text.matchAll(/<ApplicationProgram\s[^>]*?\bId="([^"]+)"/g)) have.add(m[1]);
    if (text.includes('<ApplicationProgramRef ')) for (const m of text.matchAll(/<ApplicationProgramRef\s[^>]*?\bRefId="([^"]+)"/g)) refs.add(m[1]);
  }
  const known = new Map();
  for (const ref of new Set([...refs, ...own])) {
    if (have.has(ref) || !Object.prototype.hasOwnProperty.call(all, ref)) continue;
    const k = all[ref];
    if (!k || typeof k.id !== 'string' || typeof k.hash !== 'string' || (k.fromHash !== undefined && typeof k.fromHash !== 'string') || (k.mid !== undefined && typeof k.mid?.id !== 'string')) throw new ConvertError('inputInvalid', `options.knownApplications[${ref}]: { id, hash } erwartet.`, { application: ref });
    known.set(ref, k);
  }
  return known.size ? known : null;
}
const APP_TAG_ALL = /<ApplicationProgram\s(?:[^>"']|"[^"]*"|'[^']*')*>/g;

const asFiles = (files) => {
  if (files instanceof Map) return Object.fromEntries(files);
  if (!files || typeof files !== 'object') throw new ConvertError('inputInvalid', 'files: Objekt { Name: Text } erwartet.');
  return files;
};

function newAggregate() {
  return { dropped: [], moved: [], added: [], notes: [], codes: [] };
}
function absorb(agg, file, r) {
  for (const k of ['dropped', 'moved', 'added']) for (const e of r[k]) agg[k].push({ file, ...e });
  for (const n of r.notes) agg.notes.push({ code: n.code, file, params: n.params });
}
function finish(agg, { changed, kind, hashRelevant = null }) {
  const codes = new Set(agg.notes.map((n) => n.code));
  if (agg.dropped.length) codes.add('upgradeDropped');
  if (changed.length) codes.add('signatureNotWritten');
  if (changed.length && kind === 'product') {
    codes.add('productSignatureStale');
    const relevant = hashRelevant ? changed.filter((f) => hashRelevant.has(f)) : changed;
    const computedIn = new Set(agg.notes.filter((n) => n.code === 'productHashComputed').map((n) => n.file));
    if (relevant.some((f) => !computedIn.has(f))) codes.add('productHashStale');
    const h2pComputedIn = new Set(agg.notes.filter((n) => n.code === 'hardware2ProgramHashComputed').map((n) => n.file));
    if (relevant.some((f) => !h2pComputedIn.has(f))) codes.add('hardware2ProgramHashStale');
  }
  agg.codes = [...codes].sort();
  return agg;
}

function masterNote(agg, name, text, to) {
  const schema = schemaOfXml(text);
  if (schema !== null && schema < to) agg.notes.push({ code: 'masterNotConverted', file: name, params: { schema, to } });
}

export function convertProject({ files, from = null, to = ETS6_SCHEMA, options = {}, extraSteps = null } = {}) {
  const input = asFiles(files);
  const steps = stepsWith(extraSteps);
  checkTarget(to, steps);
  const names = Object.keys(input);
  const projects = names.filter((n) => baseName(n) === 'project.xml');
  if (projects.length > 1) throw new ConvertError('inputInvalid', 'Mehr als eine project.xml: ein Projekt je Aufruf.', { files: projects });
  const roleOf = (n) => (baseName(n) === 'project.xml' ? 'project' : INSTALLATION_FILE.test(baseName(n)) ? 'installation' : null);
  const todo = [...names.filter((n) => roleOf(n) === 'installation'), ...projects];
  const schemas = new Map(todo.map((n) => [n, checkSchema(n, input[n], { from, to, steps, kind: 'project' })]));
  const state = { maxPuid: 0 };
  const out = { ...input };
  const changed = [];
  const results = [];
  const agg = newAggregate();
  for (const n of todo) {
    const schema = schemas.get(n);
    const r = runChain(n, input[n], { schema, to, steps, kind: 'project', ctx: { name: n, role: roleOf(n), state, options } });
    const text = options.appIdMap ? applyIdMap(r.text, options.appIdMap) : r.text;
    const rewritten = r.changed || text !== r.text;
    out[n] = text;
    if (rewritten) changed.push(n);
    results.push({ file: n, from: schema, to, changed: rewritten, steps: r.steps });
    absorb(agg, n, r.report);
  }
  for (const n of names) if (baseName(n) === 'knx_master.xml') masterNote(agg, n, input[n], to);
  return { files: out, changed, results, report: finish(agg, { changed, kind: 'project' }) };
}

export function convertProducts({ files, from = null, to = ETS6_SCHEMA, options = {}, extraSteps = null } = {}) {
  const all = asFiles(files);
  const steps = stepsWith(extraSteps);
  checkTarget(to, steps);
  const droppedProjects = new Map();
  const input = {};
  for (const n of Object.keys(all)) {
    const m = EMBEDDED_PROJECT.exec(n);
    if (m) { const id = `P-${m[1]}`; if (!droppedProjects.has(id)) droppedProjects.set(id, []); droppedProjects.get(id).push(n); } else input[n] = all[n];
  }
  const names = Object.keys(input);
  const todo = names.filter((n) => PRODUCT_FILE.test(n) && !foreignXml(input[n]));
  const minProduct = options.minProductSchema ?? SCHEMA_MIN_PRODUCT;
  if (!Number.isInteger(minProduct) || minProduct < SCHEMA_MIN_PRODUCT || minProduct > SCHEMA_MIN_PROJECT) {
    throw new ConvertError('inputInvalid', `options.minProductSchema: ${SCHEMA_MIN_PRODUCT} … ${SCHEMA_MIN_PROJECT} erwartet.`, { minProductSchema: options.minProductSchema });
  }
  const schemas = new Map(todo.map((n) => [n, checkSchema(n, input[n], { from, to, steps, kind: 'product', minProduct })]));
  const withHash = options.applicationHash !== false;
  let known = usedKnownApplications(options, todo.map((n) => input[n]));
  const until = options.until ?? null;
  if (until !== null && !(Number.isInteger(until) && until < ETS5_SCHEMA && until <= to && steps.some((s) => s.to === until && s.rehash))) throw new ConvertError('inputInvalid', 'options.until: Zwischenschema 11 … 14 vor dem Ziel erwartet.', { until });
  const originOf = (n) => options.originSchemas?.[n];
  let out = { ...input };
  const cur = new Map(todo.map((n) => [n, n]));
  const now = new Map(schemas);
  const ran = new Map(todo.map((n) => [n, []]));
  const changedOrig = new Set();
  const toHash = new Set();
  const gone = new Set();
  const removed = [];
  const agg = newAggregate();
  if (droppedProjects.size) {
    removed.push(...[...droppedProjects.values()].flat());
    agg.notes.push({ code: 'embeddedProjectDropped', file: null, params: { projects: [...droppedProjects.keys()].sort(), files: [...droppedProjects.values()].flat() } });
  }
  let appIdMap = {};
  const nameAfter = (renamed) => (n) => renamed.get(n) ?? n;
  const absorbRehash = (rh) => {
    out = rh.files;
    const nameOf = nameAfter(rh.renamed);
    for (const [o, c] of cur) cur.set(o, nameOf(c));
    appIdMap = composeIdMaps(appIdMap, rh.appIdMap);
    agg.notes = agg.notes.filter((n) => !(n.code === 'productIdsKept' && rh.hashed.has(n.file)));
    for (const nt of agg.notes) if (nt.file) nt.file = nameOf(nt.file);
    const once = (code, file, params) => { if (!agg.notes.some((x) => x.code === code && x.file === file)) agg.notes.push({ code, file, params }); };
    for (const n of rh.notes) {
      if (n.file && n.code === 'applicationProgramHashComputed') once(n.code, nameOf(n.file), n.params);
      else agg.notes.push({ ...n, file: n.file ? nameOf(n.file) : n.file });
    }
    for (const [n, count] of rh.h2pCounts) once('hardware2ProgramHashComputed', n, { count });
    for (const [n, count] of rh.productCounts ?? []) once('productHashComputed', n, { count });
    for (const o of todo) if (rh.changedNames.has(cur.get(o))) { changedOrig.add(o); toHash.add(o); }
  };
  const stages = stagesOf(steps, to).filter((st) => until === null || st.to <= until);
  let pluginState = null;
  const report = typeof options.onProgress === 'function' ? (p) => { try { options.onProgress(p); } catch { } } : () => {};
  let stepNo = 0;
  for (const stage of stages) {
    report({ stage: stage.to, step: stepNo, total: stages.length });
    stepNo += 1;
    const applicationProgramHashes = collectApplicationProgramHashes(out, [...cur.values()], known);
    const stageChanged = new Set();
    const shared = options.pluginState && stage.steps.some((s) => s.finish) ? importPluginState(options.pluginState) : {};
    const alive = todo.filter((o) => !gone.has(o));
    let baggageIndex = stage.steps.some((s) => s.id === 'step14to20') && alive.some((o) => now.get(o) <= 14)
      ? collectBaggageIndex(alive.map((o) => out[cur.get(o)]))
      : undefined;
    if (baggageIndex && options.baggageIndex) baggageIndex = { byPath: new Map(options.baggageIndex.byPath), appsWithRefs: baggageIndex.appsWithRefs };
    for (const o of todo) {
      if (gone.has(o)) continue;
      const n = cur.get(o);
      const schema = now.get(o);
      if (schema >= stage.to) continue;
      const r = runChain(n, out[n], { schema, to: stage.to, steps: stage.steps, kind: 'product', ctx: { name: n, options, applicationProgramHashes, shared, baggageIndex, requireHashes: withHash, originSchema: originOf(n) ?? originOf(o) ?? schemas.get(o) } });
      now.set(o, stage.to);
      if (!r.changed) continue;
      out[n] = r.text;
      ran.get(o).push(...r.steps);
      changedOrig.add(o);
      if (r.rehash) toHash.add(o);
      stageChanged.add(n);
      absorb(agg, n, r.report);
    }
    for (const s of stage.steps) {
      if (!s.finish) continue;
      const live = todo.filter((o) => !gone.has(o));
      const origOf = (n) => live.find((o) => cur.get(o) === n);
      if (until !== null) pluginState = exportPluginState(shared);
      const fin = s.finish({ files: out, names: live.map((o) => cur.get(o)), shared, options });
      for (const [n, text] of Object.entries(fin.files)) { out[n] = text; stageChanged.add(n); if (origOf(n)) { changedOrig.add(origOf(n)); toHash.add(origOf(n)); } }
      for (const n of fin.removed) { const o = origOf(n); if (o) gone.add(o); delete out[n]; stageChanged.delete(n); removed.push(n); }
      agg.notes.push(...fin.notes);
    }
    const idsOnly = to >= ETS5_SCHEMA && (stage.rehash === 12 || stage.rehash === 13 || stage.rehash === 14);
    if (withHash && (stage.rehash ? stageChanged.size : stage.last && toHash.size)) {
      const catalogItemIds = !stage.rehash && [...ran.values()].some((ids) => ids.includes('step14to20') || ids.includes('step20to21'));
      const lastNames = new Set([...toHash].filter((o) => !gone.has(o)).map((o) => cur.get(o)));
      const rh = rehashApplications({ files: out, names: todo.filter((o) => !gone.has(o)).map((o) => cur.get(o)), changedNames: stage.rehash ? stageChanged : lastNames, schema: stage.rehash ?? 0, allHardware: Boolean(stage.rehash), idsOnly, catalogItemIds, known });
      absorbRehash(rh);
    }
    if (stage.rehash === 11 && known) known = new Map([...known].map(([old, k]) => { const { mid, ...rest } = k; return [mid ? mid.id : old, rest]; }));
  }
  report({ stage: to, step: stages.length, total: stages.length });
  if (until === null) for (const o of todo) if (changedOrig.has(o) && !gone.has(o)) out[cur.get(o)] = literalTabs(out[cur.get(o)], to <= 14);
  const curChanged = new Set([...changedOrig].map((o) => cur.get(o)));
  const changed = Object.keys(out).filter((n) => curChanged.has(n));
  const results = todo.map((o) => ({ file: cur.get(o), from: schemas.get(o), to, changed: changedOrig.has(o), steps: [...new Set(ran.get(o))], ...(gone.has(o) && { removed: true }) }));
  if (Object.keys(appIdMap).length && [...cur].some(([o, c]) => o !== c)) agg.notes.push({ code: 'applicationIdsRenamed', file: null, params: { count: Object.keys(appIdMap).length } });
  for (const n of names) if (baseName(n) === 'knx_master.xml') masterNote(agg, n, input[n], to);
  const hashRelevant = new Set([...toHash].map((o) => cur.get(o)));
  const result = { files: out, changed, results, appIdMap, removed, report: finish(agg, { changed, kind: 'product', hashRelevant }) };
  if (until !== null) {
    result.pluginState = pluginState ?? {};
    const index = collectBaggageIndex(todo.filter((o) => !gone.has(o)).map((o) => out[cur.get(o)]));
    result.baggageIndex = { byPath: [...index.byPath] };
  }
  return result;
}

const TAG_ANY = /<[A-Za-z_][\w:.-]*(?:\s+[\w:.-]+\s*=\s*(?:"[^"]*"|'[^']*'))*\s*\/?>/g;
function literalTabs(text, catalog) {
  if (typeof text !== 'string' || !text.includes('&#x9;') || !(/<Hardware[\s>]/.test(text) || (catalog && /<Catalog[\s>]/.test(text)))) return text;
  return text.replace(TAG_ANY, (tag) => (tag.includes('&#x9;') ? tag.replace(/&#x9;/g, '\t') : tag));
}

function stagesOf(steps, to) {
  const chain = steps.filter((s) => s.scopes.includes('product') && s.to <= to).sort((a, b) => a.from - b.from);
  const stages = [];
  let part = [];
  for (const s of chain) {
    part.push(s);
    if (s.rehash) { stages.push({ steps: part, to: s.to, rehash: s.rehash }); part = []; }
  }
  if (part.length) stages.push({ steps: part, to: part[part.length - 1].to, rehash: null });
  if (stages.length) stages[stages.length - 1].last = true;
  return stages;
}

function composeIdMaps(a, b) {
  const res = {};
  const mid = new Set(Object.values(a));
  for (const [k, v] of Object.entries(a)) res[k] = b[v] ?? v;
  for (const [k, v] of Object.entries(b)) if (!mid.has(k) && !(k in res)) res[k] = v;
  for (const [k, v] of Object.entries(res)) if (k === v) delete res[k];
  return res;
}

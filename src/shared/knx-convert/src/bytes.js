import { ConvertError, withApplication } from './errors.js';
import { schemaOfXml, ETS5_SCHEMA, bumpNamespace, setToolHead } from './schema.js';
import { StreamUnsupported } from './stream.js';
import { earlyApplication, lateApplication, applicationTag } from './parts.js';
import { APP_TAG, APP_ID, attrOf, setFingerprintInIdAttributes, fingerprintRenamer } from './rehash.js';
import { computeApplicationProgramHash } from './apphash.js';
import { collectBaggageIndex, step14to20 } from './steps/step14to20.js';
import { step20to21 } from './steps/step20to21.js';
import { step11to12 } from './steps/step11to12.js';
import { step12to13 } from './steps/step12to13.js';
import { step13to14 } from './steps/step13to14.js';
import { exportPluginState } from './steps/plugins13to14.js';
import { collapseBlankElements } from './steps/collapse.js';

export const bytesStats = { stream: 0, fallback: 0 };
const encoder = new TextEncoder();
const decoderOf = () => new TextDecoder('utf-8', { ignoreBOM: true });
const toParts = (input) => (typeof input === 'string' ? [encoder.encode(input)] : Array.isArray(input) ? input : [input]);

function checkTreeFallback(input, options) {
  const max = options?.treeMaxBytes;
  if (!(max >= 0)) return;
  let bytes = 0;
  for (const p of toParts(input)) bytes += p.length;
  if (bytes > max) throw new ConvertError('treeMemory', `treeMemory: ${bytes} Bytes ohne Strom über der Grenze ${max}`, { bytes, max });
}

export const stringToBytes = (text) => [encoder.encode(text)];
export function bytesToString(input) {
  const dec = decoderOf();
  const parts = toParts(input);
  return parts.map((p, i) => dec.decode(p, { stream: i < parts.length - 1 })).join('');
}
function textPieces(input) {
  const dec = decoderOf();
  const parts = toParts(input);
  let i = 0;
  return () => (i < parts.length ? dec.decode(parts[i++], { stream: true }) : null);
}
function headOf(input, bytes = 1 << 16) {
  const parts = toParts(input);
  const got = [];
  let n = 0;
  for (const p of parts) { if (n >= bytes) break; const q = p.subarray(0, Math.min(p.length, bytes - n)); got.push(q); n += q.length; }
  const dec = decoderOf();
  return got.map((p) => dec.decode(p, { stream: true })).join('');
}
const fresh = new WeakSet();
const mine = (list) => { for (const p of list) fresh.add(p); return list; };
function release(p) {
  if (!fresh.has(p)) return;
  try { if (p.byteOffset === 0 && p.buffer.transfer) p.buffer.transfer(0); } catch { }
}
function releaseAll(list) { for (const p of list) release(p); }
function mapParts(input, fn, own = false) {
  const dec = decoderOf();
  const parts = toParts(input);
  const out = own && Array.isArray(parts) ? parts : new Array(parts.length);
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i];
    const s = dec.decode(p);
    const t = fn(s, i);
    if (t === s) out[i] = p;
    else { out[i] = encoder.encode(t); fresh.add(out[i]); if (own) release(p); }
  }
  return out;
}
function editFirst(input, re, fn) {
  const parts = toParts(input);
  const out = parts.slice();
  const dec = decoderOf();
  for (let i = 0; i < parts.length; i++) {
    const s = dec.decode(parts[i]);
    const m = re.exec(s);
    if (!m) continue;
    out[i] = encoder.encode(s.slice(0, m.index) + fn(m[0]) + s.slice(m.index + m[0].length));
    break;
  }
  return out;
}
const noteFile = (notes, file) => notes.map((n) => ({ code: n.code, file, params: n.params }));
const checkTo = (to) => { if (!Number.isInteger(to) || to < ETS5_SCHEMA) throw new ConvertError('targetUnsupported', `Teilläufe brauchen ein Zielschema ab ${ETS5_SCHEMA} (angegeben: ${to}).`, { to }); };

const viaText = (r) => { const { text, ...rest } = r; return { ...rest, chunks: stringToBytes(text) }; };

const EARLY_STEPS = [step11to12, step12to13, step13to14];
function earlyStream(name, input, to, options) {
  const head = headOf(input);
  const schema = schemaOfXml(head);
  if (schema === null || schema < 11 || schema >= 14) throw new StreamUnsupported('Schema');
  const old = applicationTag(head);
  const withHash = options.applicationHash !== false;
  const shared = {};
  const ctx = { name, options, applicationProgramHashes: new Map(), shared, baggageIndex: undefined, requireHashes: withHash, originSchema: schema };
  const notes = [];
  let cur = toParts(input);
  let pluginState = {};
  for (const step of EARLY_STEPS) {
    if (step.from < schema) continue;
    const r = step.productStream(cur, ctx, { output: 'buffers' });
    cur = r.chunks;
    notes.push(...noteFile(r.report.notes, name));
    if (step.to === 14) pluginState = exportPluginState(shared);
    if (withHash) {
      const tag = APP_TAG.exec(headOf(cur));
      const m = tag ? APP_ID.exec(attrOf(tag[0], 'Id') ?? '') : null;
      if (m) cur = mapParts(cur, (s) => setFingerprintInIdAttributes(s, m[1], m[2].toUpperCase()));
    }
  }
  const now = applicationTag(headOf(cur));
  return { name, chunks: cur, schema, oldId: old?.id ?? null, id: now?.id ?? old?.id ?? null, hash: now?.hash ?? old?.hash ?? null, fromHash: old?.hash ?? null, pluginState, appIdMap: {}, notes, from: schema };
}

export function earlyApplicationBytes(name, input, to, options = {}) {
  checkTo(to);
  const schema = schemaOfXml(headOf(input));
  if (schema === null || schema >= 14) return null;
  try { const r = earlyStream(name, input, to, options); bytesStats.stream++; return r; } catch (e) { if (!(e instanceof StreamUnsupported)) throw e; }
  checkTreeFallback(input, options);
  bytesStats.fallback++;
  const r = earlyApplication(name, bytesToString(input), to, options);
  return r && viaText(r);
}

function bump(parts, from, toSchema, ctx, own = false) {
  return mapParts(parts, (s, i) => {
    if (s.includes('RFTxCapabilities="ReadyFast"')) throw new StreamUnsupported('RFTxCapabilities');
    let t = collapseBlankElements(s);
    if (i === 0) { t = bumpNamespace(t, toSchema); if (ctx.options?.head) t = setToolHead(t, ctx.options.head); }
    return t;
  }, own);
}

function lateStream(input, to, baggageIndex, options) {
  const parts = toParts(input.chunks ?? input.bytes);
  const head = headOf(parts);
  const schema = schemaOfXml(head);
  if (schema !== 14 && schema !== ETS5_SCHEMA) throw new StreamUnsupported('Schema');
  if (!(schema < to)) throw new StreamUnsupported('nichts zu tun');
  if (options.knownApplications && Object.keys(options.knownApplications).length) throw new StreamUnsupported('bekannte Applikationen');
  if (schema === 14 && !baggageIndex) throw new StreamUnsupported('Verzeichnis der Baggage fehlt');
  const first = applicationTag(head);
  if (!first) throw new StreamUnsupported('keine Applikation');
  const withHash = options.applicationHash !== false;
  const origin = input.origin ?? input.schema ?? schema;
  const idx = schema === 14 ? { byPath: new Map(baggageIndex.byPath), appsWithRefs: collectBaggageIndex([head]).appsWithRefs } : undefined;
  const ctx = { name: input.name, options: { ...options, ...(baggageIndex && { baggageIndex }) }, applicationProgramHashes: new Map(), shared: {}, baggageIndex: idx, requireHashes: withHash, originSchema: origin, appsPresent: true };
  const notes = [];
  let cur = parts;
  let own = false;
  let s = schema;
  let rehash = false;
  if (s === 14 && to >= 20) { const r = step14to20.productStream(cur, ctx, { output: 'buffers' }); if (!r) throw new StreamUnsupported('14 → 20'); if (own) releaseAll(cur); cur = mine(r.chunks); own = true; notes.push(...noteFile(r.report.notes, input.name)); s = 20; rehash = true; }
  if (s === 20 && to >= 21) { const r = step20to21.productStream(cur, ctx, { output: 'buffers' }); if (own) releaseAll(cur); cur = mine(r.chunks); own = true; notes.push(...noteFile(r.report.notes, input.name)); s = 21; rehash = true; }
  for (const next of [22, 23]) { if (s === next - 1 && to >= next) { cur = bump(cur, s, next, ctx, own); own = true; s = next; } }
  let name = input.name;
  let appIdMap = {};
  let renamedFile = false;
  if (withHash && rehash) {
    const tagText = APP_TAG.exec(headOf(cur));
    const id = tagText ? attrOf(tagText[0], 'Id') : undefined;
    const oldHash = tagText ? attrOf(tagText[0], 'Hash') : undefined;
    if (id !== undefined && oldHash !== undefined) {
      let r;
      try { r = computeApplicationProgramHash({ pieces: () => textPieces(cur) }, { schema: 0, baggages: null }); } catch (e) {
        if (!(e instanceof ConvertError)) throw e;
        throw withApplication(e, input.name, id);
      }
      for (let i = notes.length - 1; i >= 0; i--) if (notes[i].code === 'productIdsKept') notes.splice(i, 1);
      notes.push({ code: 'applicationProgramHashComputed', file: input.name, params: { count: 1 } });
      const m = APP_ID.exec(id);
      if (r.hash !== oldHash) cur = editFirst(cur, APP_TAG, (tag) => tag.replace(/(\sHash=")[^"]*"/, `$1${r.hash}"`));
      if (m && m[2].toUpperCase() !== r.fingerprint) {
        const key = `${m[1].slice(m[1].lastIndexOf('_A-') + 3)}-${m[2]}`;
        const renames = new Map([[key, `${key.slice(0, -4)}${r.fingerprint}`]]);
        appIdMap = { [id]: `${m[1]}-${r.fingerprint}${m[3]}` };
        const rename = fingerprintRenamer(renames);
        cur = mapParts(cur, (t) => rename(t), own);
        const nn = rename(input.name);
        if (nn !== input.name) { renamedFile = true; name = nn; for (const nt of notes) if (nt.file === input.name) nt.file = nn; }
      }
    }
  }
  if (Object.keys(appIdMap).length && renamedFile) notes.push({ code: 'applicationIdsRenamed', file: null, params: { count: Object.keys(appIdMap).length } });
  const now = applicationTag(headOf(cur));
  return { name, chunks: cur, id: now?.id ?? first.id ?? null, hash: now?.hash ?? first.hash ?? null, fromHash: first.hash ?? null, oldId: first.id ?? null, appIdMap, notes, changed: true };
}

export function lateApplicationBytes(input, to, baggageIndex, options = {}) {
  checkTo(to);
  try { const r = lateStream(input, to, baggageIndex, options); bytesStats.stream++; return r; } catch (e) { if (!(e instanceof StreamUnsupported)) throw e; }
  const headSchema = schemaOfXml(headOf(input.chunks ?? input.bytes));
  if (headSchema === null || headSchema < to) checkTreeFallback(input.chunks ?? input.bytes, options);
  bytesStats.fallback++;
  const text = bytesToString(input.chunks ?? input.bytes);
  const r = lateApplication({ name: input.name, text, schema: input.schema, origin: input.origin }, to, baggageIndex, options);
  return viaText(r);
}

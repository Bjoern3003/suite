import crypto from 'node:crypto';
import { once } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import { finished } from 'node:stream/promises';
import { isDeepStrictEqual } from 'node:util';
import v8 from 'node:v8';
import zlib from 'node:zlib';
import { renameSync } from '../../fs-retry.js';
import { parserSourceSum } from '../../../../shared/repo/parser-sum.mjs';

export const MODEL_DISK_FORMAT = 3;
const DEFAULT_MB = 512;
const KIND = '(?:mdl|hdr|[0-9a-f]{16}\\.tpl)';
const NAME_RE = new RegExp(`^[0-9a-f]{40}\\.([0-9a-f]{10})\\.${KIND}$`);
const TMP_RE = new RegExp(`^[0-9a-f]{40}\\.[0-9a-f]{10}\\.${KIND}\\.\\d+-[0-9a-f]{8}\\.tmp$`);
const STRAY_TMP_MS = 10 * 60_000;
const FOREIGN_MS = 24 * 3600_000;
export const PRUNE_AFTER_START_MS = 60_000;
export const MAX_PENDING = 4;
const STOP_CODES = new Set(['EROFS', 'ENOSPC', 'EDQUOT', 'EACCES', 'EPERM']);
const DISK_FULL = new Set(['EROFS', 'ENOSPC', 'EDQUOT']);
const MISSING = new Set(['ENOENT', 'ENOTDIR']);
const RENAME_MAX_MS = 250;
export const PORTION_BYTES = 1048576;
export const SLICE_MS = 15;
export const WRITE_BYTES = 262144;
const WALK_STEPS = 2048;

export function readLimits(size) {
  const s = Number.isFinite(size) && size > 0 ? size : 64 * 1048576;
  return { file: 16 * 1048576 + 8 * s, raw: 64 * 1048576 + 40 * s };
}

export function modelDiskLimits(env = process.env) {
  const mb = Number(env.OPENKNX_MODEL_DISK_MB);
  return { maxBytes: (Number.isFinite(mb) && mb >= 0 ? mb : DEFAULT_MB) * 1048576 };
}

export function parserSum({ built = typeof OPENKNX_PARSER_SUM === 'string' ? OPENKNX_PARSER_SUM : null, compute = () => parserSourceSum().sum, log = () => {} } = {}) {
  if (typeof built === 'string' && built) return built;
  try { return compute() || null; } catch (e) { log(e); return null; }
}

export function modelDiskTag({ reader = 0, parser = '' } = {}, v8Version = process.versions.v8) {
  return crypto.createHash('sha1').update(JSON.stringify([MODEL_DISK_FORMAT, v8Version, reader, parser])).digest('hex').slice(0, 10);
}

export const modelDiskHash = (buffer) => crypto.createHash('sha1').update(buffer).digest('hex');

const LEAF_PROTOS = new Set([Buffer.prototype, Uint8Array.prototype, Int8Array.prototype, Uint8ClampedArray.prototype, Int16Array.prototype, Uint16Array.prototype,
  Int32Array.prototype, Uint32Array.prototype, Float32Array.prototype, Float64Array.prototype, BigInt64Array.prototype, BigUint64Array.prototype, DataView.prototype,
  ArrayBuffer.prototype, Date.prototype, RegExp.prototype]);
const ALLOWED_PROTOS = new Set([Object.prototype, Array.prototype, Map.prototype, Set.prototype]);
const refuse = (why) => new Error(`Modell nicht ablegbar: ${why}`);

function childrenOf(o, proto) {
  if (proto === Map.prototype) { const out = []; let j = 0; for (const [k, v] of o) { out.push([{ m: j, k: 1 }, k], [{ m: j }, v]); j++; } return out; }
  if (proto === Set.prototype) { const out = []; let j = 0; for (const v of o) out.push([{ s: j++ }, v]); return out; }
  return null;
}

const estimate = (key, v) => (typeof key === 'string' ? key.length + 2 : 2) + (typeof v === 'string' ? v.length + 2 : ArrayBuffer.isView(v) || v instanceof ArrayBuffer ? v.byteLength + 8 : 4);
function createWalk(value, cut = Infinity) {
  const plan = [];
  const portions = [];
  const seen = new Set();
  const path = [];
  const frames = [];
  let pending = [];
  let bytes = 0;
  let over = false;
  const enter = (o, step) => {
    if (typeof o !== 'object' || o === null || seen.has(o)) return;
    seen.add(o);
    const proto = Object.getPrototypeOf(o);
    if (LEAF_PROTOS.has(proto)) return;
    if (proto !== null && !ALLOWED_PROTOS.has(proto)) throw refuse(`Objekt mit Prototyp ${proto?.constructor?.name ?? '?'}`);
    if (Object.getOwnPropertySymbols(o).length) throw refuse('Symbol-Schlüssel');
    const list = childrenOf(o, proto);
    const array = Array.isArray(o);
    const keys = list ? null : Object.keys(o);
    if (keys) {
      if (array && keys.length !== o.length) throw refuse('Array mit Lücken oder Zusatzeigenschaften');
      if (Object.getOwnPropertyNames(o).length !== keys.length + (array ? 1 : 0)) throw refuse('nicht aufzählbare Eigenschaft');
    }
    if (step !== undefined) path.push(step);
    if (proto === null) plan.push([...path]);
    frames.push({ o, list, keys: array ? null : keys, n: list ? list.length : keys.length, i: 0, step, start: pending.length });
  };
  enter(value);
  function step(max = Infinity) {
    for (let k = 0; k < max && frames.length; k++) {
      const f = frames[frames.length - 1];
      if (f.i < f.n) {
        const i = f.i++;
        let key = i;
        let child;
        if (f.list) { key = f.list[i][0]; child = f.list[i][1]; } else if (f.keys) { key = f.keys[i]; child = f.o[key]; } else child = f.o[i];
        bytes += estimate(key, child);
        enter(child, key);
        continue;
      }
      frames.pop();
      if (f.step !== undefined) path.pop();
      pending.length = Math.min(pending.length, f.start);
      pending.push(f.o);
      if (bytes >= cut && frames.length) {
        portions.push(pending);
        pending = [];
        bytes = 0;
        for (const g of frames) g.start = 0;
      }
    }
    if (frames.length) return false;
    if (!over) {
      over = true;
      portions.push(pending.length ? pending : [value]);
      seen.clear();
      pending = null;
    }
    return true;
  }
  return { plan, portions, step };
}

export function protoPlan(value) {
  const walk = createWalk(value);
  walk.step();
  return walk.plan;
}

function stepInto(o, st) {
  if (typeof o !== 'object' || o === null) return undefined;
  if (typeof st === 'string') return Object.hasOwn(o, st) ? o[st] : undefined;
  if (typeof st === 'number') return Array.isArray(o) && st < o.length ? o[st] : undefined;
  const nth = (it, j) => { let n = 0; for (const x of it) if (n++ === j) return x; return undefined; };
  if (st && Number.isInteger(st.m) && o instanceof Map) { const e = nth(o, st.m); return e && (st.k ? e[0] : e[1]); }
  if (st && Number.isInteger(st.s) && o instanceof Set) return nth(o, st.s);
  return undefined;
}

export function restorePlan(value, plan) {
  if (!Array.isArray(plan)) throw new Error('Prototyp-Plan fehlt');
  for (const steps of plan) {
    if (!Array.isArray(steps)) throw new Error('Prototyp-Plan passt nicht zum Modell');
    let o = value;
    for (const st of steps) o = stepInto(o, st);
    const proto = typeof o === 'object' && o !== null ? Object.getPrototypeOf(o) : undefined;
    if (proto !== Object.prototype && proto !== null) throw new Error('Prototyp-Plan passt nicht zum Modell');
    Object.setPrototypeOf(o, null);
  }
  return value;
}

export function internTexts(value) {
  const it = createInterner();
  it.add(value);
  it.step();
  return value;
}

export function createInterner() {
  const pool = new Map();
  const same = (s) => { const p = pool.get(s); if (p !== undefined) return p; pool.set(s, s); return s; };
  const seen = new Set();
  const stack = [];
  function step(max = Infinity) {
    for (let k = 0; k < max && stack.length; k++) {
      const o = stack.pop();
      if (typeof o !== 'object' || o === null || seen.has(o)) continue;
      seen.add(o);
      const proto = Object.getPrototypeOf(o);
      if (LEAF_PROTOS.has(proto)) continue;
      if (proto === Map.prototype) { for (const [key, v] of o) stack.push(key, v); continue; }
      if (proto === Set.prototype) { for (const v of o) stack.push(v); continue; }
      if (Array.isArray(o)) { for (let i = 0; i < o.length; i++) { const v = o[i]; if (typeof v === 'string') o[i] = same(v); else stack.push(v); } continue; }
      for (const key of Object.keys(o)) { const v = o[key]; if (typeof v === 'string') { if (key !== '__proto__') o[key] = same(v); } else stack.push(v); }
    }
    return stack.length === 0;
  }
  return { add: (value) => { stack.push(value); }, step };
}

export function createModelDiskCache({ dir, versions, maxBytes = modelDiskLimits().maxBytes, clock = Date.now, log = () => {}, v8Version = process.versions.v8, fsImpl = fs,
  maxPending = MAX_PENDING, intern = false, pruneAfterMs = PRUNE_AFTER_START_MS, limits = readLimits, portionBytes = PORTION_BYTES, sliceMs = SLICE_MS, writeBytes = WRITE_BYTES, verify = () => false } = {}) {
  if (!dir) throw new Error('createModelDiskCache: dir fehlt');
  const reason = !(maxBytes > 0) ? 'off' : !versions?.parser ? 'noParserSum' : null;
  const enabled = reason === null;
  const tag = modelDiskTag(versions, v8Version);
  const fileOf = (sha) => path.join(dir, `${sha}.${tag}.mdl`);
  const headFileOf = (sha) => path.join(dir, `${sha}.${tag}.hdr`);
  const templateFileOf = (sha, appId, lang) => path.join(dir, `${sha}.${tag}.${crypto.createHash('sha1').update(JSON.stringify([appId, lang])).digest('hex').slice(0, 16)}.tpl`);
  const queue = [];
  let running = null;
  let scheduled = false;
  let gen = 0;
  let waiters = [];
  let roomWaiters = [];
  let stopped = null;
  const stats = { hits: 0, misses: 0, writes: 0, evicted: 0, broken: 0, skipped: 0, tooLarge: 0, tplHits: 0, tplMisses: 0, verified: 0, verifyFailed: 0, asyncLoads: 0 };

  const touch = (file) => { try { const s = clock() / 1000; fs.utimesSync(file, s, s); } catch { } };
  const remove = (file) => { try { fs.rmSync(file, { force: true }); return true; } catch { return false; } };
  const drop = (file, e, miss = 'misses') => {
    stats.broken++; stats[miss]++;
    log(e);
    remove(file);
    return null;
  };

  function openRaw(plain, file, sha, id) {
    const d = new v8.DefaultDeserializer(plain);
    d.readHeader();
    const o = d.readValue();
    if (o?.f !== MODEL_DISK_FORMAT || o.tag !== tag || o.sha !== sha || !Number.isInteger(o.n) || o.n < 1 || o.kind !== id.kind || o.appId !== id.appId || o.lang !== id.lang) throw new Error(`Kopf passt nicht: ${file}`);
    return { d, o };
  }
  function rootOf(last, o, file) {
    if (!Array.isArray(last) || last.length !== 1 || last[0] === undefined) throw new Error(`Portionen passen nicht: ${file}`);
    return restorePlan(last[0], o.plan);
  }
  function decode(raw, lim, file, sha, id) {
    const { d, o } = openRaw(zlib.gunzipSync(raw, { maxOutputLength: lim.raw }), file, sha, id);
    let last;
    for (let i = 0; i < o.n; i++) last = d.readValue();
    return rootOf(last, o, file);
  }

  function load(file, sha, id, size, [hit, miss], alwaysIntern = false) {
    const lim = limits(size);
    let raw;
    try {
      const st = fsImpl.statSync(file);
      if (st.size > lim.file) return drop(file, new Error(`Datei zu groß (${st.size} Bytes): ${file}`), miss);
      raw = fsImpl.readFileSync(file);
    } catch (e) {
      stats[miss]++;
      if (!MISSING.has(e?.code)) log(e);
      return null;
    }
    try {
      const value = decode(raw, lim, file, sha, id);
      raw = null;
      if (intern || alwaysIntern) internTexts(value);
      touch(file);
      stats[hit]++;
      return value;
    } catch (e) {
      return drop(file, e, miss);
    }
  }

  const loading = new Map();
  function loadAsync(file, sha, id, size, counters, alwaysIntern = false) {
    const run = loading.get(file);
    if (run) return run;
    const p = loadParts(file, sha, id, size, counters, alwaysIntern).catch((e) => { log(e); return null; }).finally(() => { loading.delete(file); });
    loading.set(file, p);
    return p;
  }
  async function loadParts(file, sha, id, size, [hit, miss], alwaysIntern) {
    const lim = limits(size);
    const fsp = fsImpl.promises ?? fs.promises;
    let raw;
    try {
      const st = await fsp.stat(file);
      if (st.size > lim.file) return drop(file, new Error(`Datei zu groß (${st.size} Bytes): ${file}`), miss);
      raw = await fsp.readFile(file);
    } catch (e) {
      stats[miss]++;
      if (!MISSING.has(e?.code)) log(e);
      return null;
    }
    try {
      let plain = await new Promise((resolve, reject) => { zlib.gunzip(raw, { maxOutputLength: lim.raw }, (e, out) => { if (e) reject(e); else resolve(out); }); });
      raw = null;
      let t = performance.now();
      const pause = async () => { if (performance.now() - t < sliceMs) return; await new Promise((r) => { setImmediate(r); }); t = performance.now(); };
      const { d, o } = openRaw(plain, file, sha, id);
      plain = null;
      const interner = intern || alwaysIntern ? createInterner() : null;
      let last;
      for (let i = 0; i < o.n; i++) {
        await pause();
        last = d.readValue();
        if (!interner) continue;
        interner.add(last);
        while (!interner.step(WALK_STEPS)) await pause();
      }
      const value = rootOf(last, o, file);
      touch(file);
      stats[hit]++;
      stats.asyncLoads++;
      return value;
    } catch (e) {
      return drop(file, e, miss);
    }
  }

  function read(sha, { size } = {}) {
    if (!enabled) return null;
    return load(fileOf(sha), sha, {}, size, ['hits', 'misses']);
  }
  function readHead(sha, { size } = {}) {
    if (!enabled) return null;
    return load(headFileOf(sha), sha, { kind: 'hdr' }, size, ['tplHits', 'tplMisses']);
  }
  function readTemplate(sha, appId, lang, { size } = {}) {
    if (!enabled) return null;
    return load(templateFileOf(sha, appId, lang), sha, { kind: 'tpl', appId, lang }, size, ['tplHits', 'tplMisses'], true);
  }
  function readTemplateAsync(sha, appId, lang, { size } = {}) {
    if (!enabled) return Promise.resolve(null);
    return loadAsync(templateFileOf(sha, appId, lang), sha, { kind: 'tpl', appId, lang }, size, ['tplHits', 'tplMisses'], true);
  }
  function hasTemplate(sha, appId, lang) {
    if (!enabled) return false;
    try { return fsImpl.existsSync(templateFileOf(sha, appId, lang)); } catch { return false; }
  }

  function enqueue(job) {
    if (!enabled || stopped) return false;
    if (running?.file === job.file || queue.some((j) => j.file === job.file)) return false;
    const waiting = new Set(queue.filter((j) => j.kind === job.kind).map((j) => j.group ?? j));
    if (job.kind !== 'hdr' && !waiting.has(job.group) && waiting.size >= maxPending) { stats.skipped++; return false; }
    const firstModel = queue.findIndex((j) => !j.kind);
    if (job.kind && firstModel >= 0) queue.splice(firstModel, 0, job); else queue.push(job);
    schedule();
    return true;
  }

  function store(sha, value, { size, group } = {}) {
    return enqueue({ file: fileOf(sha), sha, value, size, group });
  }
  function storeHead(sha, value, { size } = {}) {
    const file = headFileOf(sha);
    if (enabled && fsImpl.existsSync(file)) { touch(file); return false; }
    return enqueue({ file, sha, value, size, kind: 'hdr' });
  }
  function storeTemplate(sha, appId, lang, value, { size } = {}) {
    const file = templateFileOf(sha, appId, lang);
    if (enabled && !stopped && fsImpl.existsSync(file)) { touch(file); return false; }
    return enqueue({ file, sha, value, size, kind: 'tpl', appId, lang });
  }

  function schedule() {
    if (scheduled || running) return;
    scheduled = true;
    setImmediate(pump);
  }
  function wake() { const w = waiters; waiters = []; for (const r of w) r(); }
  const hasRoom = () => queue.filter((j) => j.kind === 'tpl').length < Math.max(1, maxPending);
  function wakeRoom() { if (!roomWaiters.length || !hasRoom()) return; const w = roomWaiters; roomWaiters = []; for (const r of w) r(); }
  function done() {
    running = null;
    wakeRoom();
    if (queue.length) schedule(); else wake();
  }

  function pump() {
    scheduled = false;
    if (running) return;
    const job = queue.shift();
    if (!job) { wakeRoom(); wake(); return; }
    running = job;
    wakeRoom();
    put(job, gen).catch(log).finally(done);
  }

  async function put(job, mine) {
    let t = performance.now();
    const pause = async () => { if (performance.now() - t < sliceMs) return; await new Promise((r) => { setImmediate(r); }); t = performance.now(); };
    const gone = () => mine !== gen || !!stopped;
    const check = verify() ? job.value : null;
    let walk = createWalk(job.value, portionBytes);
    job.value = null;
    while (!walk.step(WALK_STEPS)) { await pause(); if (gone()) return; }
    const cut = { plan: walk.plan, portions: walk.portions };
    walk = null;
    let gz = await pack(job, cut, pause, gone);
    if (!gz || gone()) return;
    const ok = await write(job.file, gz, pause, gone);
    gz = null;
    if (ok && check !== null) verifyFile(job, check);
  }

  function verifyFile(job, value) {
    let same = false;
    let why = null;
    try {
      const back = decode(fsImpl.readFileSync(job.file), limits(job.size), job.file, job.sha, { kind: job.kind, appId: job.appId, lang: job.lang });
      same = isDeepStrictEqual(back, value);
    } catch (e) { why = e; }
    if (same) { stats.verified++; return; }
    stats.verifyFailed++;
    remove(job.file);
    log(new Error(`Modus verify: abgelegte Datei weicht vom Wert ab (während des Ablegens verändert?), entfernt: ${job.file}${why ? ` (${why.message})` : ''}`));
  }

  async function pack(job, { plan, portions }, pause, gone) {
    const max = limits(job.size).raw;
    const ser = new v8.DefaultSerializer();
    ser.writeHeader();
    ser.writeValue({ f: MODEL_DISK_FORMAT, tag, sha: job.sha, ...(job.kind && { kind: job.kind, ...(job.kind === 'tpl' && { appId: job.appId, lang: job.lang }) }), plan, n: portions.length });
    const zip = zlib.createGzip({ level: 1 });
    const out = [];
    zip.on('data', (b) => { out.push(b); });
    const ended = finished(zip);
    ended.catch(() => {});
    let raw = 0;
    let buf = ser.releaseBuffer();
    let closed = false;
    try {
      for (let i = 0; ; i++) {
      raw += buf.length;
        if (raw > max) {
          stats.tooLarge++;
          log(new Error(`Modell zu groß zum Ablegen (über ${raw} Bytes serialisiert): ${job.file}`));
          return null;
        }
        if (!zip.write(buf)) await once(zip, 'drain');
        if (i === portions.length) break;
        await pause();
        if (gone()) return null;
        ser.writeValue(portions[i]);
        portions[i] = null;
        buf = ser.releaseBuffer();
      }
      buf = null;
      zip.end();
      await ended;
      closed = true;
      return Buffer.concat(out);
    } finally {
      if (!closed) zip.destroy();
    }
  }

  function stop(e) {
    stopped = e.code;
    queue.length = 0;
    log(new Error(`Schreiben bis zum Neustart abgeschaltet (${e.code}): ${e.message}`));
  }

  async function write(file, gz, pause, gone) {
    const tmp = `${file}.${process.pid}-${crypto.randomBytes(4).toString('hex')}.tmp`;
    try {
      fsImpl.mkdirSync(dir, { recursive: true });
      fsImpl.writeFileSync(tmp, gz.subarray(0, writeBytes));
    } catch (e) {
      remove(tmp);
      if (STOP_CODES.has(e?.code)) stop(e); else log(e);
      return false;
    }
    for (let at = writeBytes; at < gz.length; at += writeBytes) {
      await pause();
      if (gone()) { remove(tmp); return false; }
      let fd = null;
      try {
        fd = fsImpl.openSync(tmp, 'r+');
        const n = Math.min(writeBytes, gz.length - at);
        if (fsImpl.writeSync(fd, gz, at, n, at) !== n) throw new Error(`unvollständig geschrieben: ${tmp}`);
      } catch (e) {
        remove(tmp);
        if (DISK_FULL.has(e?.code)) stop(e); else log(e);
        return false;
      } finally {
        if (fd !== null) try { fsImpl.closeSync(fd); } catch { }
      }
    }
    if (gone()) { remove(tmp); return false; }
    try {
      renameSync(tmp, file, { maxMs: RENAME_MAX_MS, log });
    } catch (e) {
      remove(tmp);
      if (DISK_FULL.has(e?.code)) stop(e); else log(e);
      return false;
    }
    touch(file);
    stats.writes++;
    prune(file);
    return true;
  }

  function settle() {
    if (!running && !queue.length) return Promise.resolve();
    return new Promise((resolve) => { waiters.push(resolve); });
  }

  function room() {
    if (hasRoom()) return Promise.resolve();
    return new Promise((resolve) => { roomWaiters.push(resolve); });
  }

  function prune(keep = null) {
    let names;
    try { names = fs.readdirSync(dir); } catch { return; }
    const own = [];
    const foreign = [];
    const t = clock();
    for (const name of names) {
      const tmp = TMP_RE.test(name);
      const m = tmp ? null : NAME_RE.exec(name);
      if (!tmp && !m) continue;
      const file = path.join(dir, name);
      let st;
      try { st = fs.statSync(file); } catch { continue; }
      if (tmp) { if (t - st.mtimeMs > STRAY_TMP_MS) remove(file); continue; }
      const x = { file, size: st.size, at: st.mtimeMs };
      if (m[1] === tag) own.push(x);
      else if (t - st.mtimeMs > FOREIGN_MS) remove(file);
      else foreign.push(x);
    }
    let total = [...own, ...foreign].reduce((a, x) => a + x.size, 0);
    const byAge = (a, b) => a.at - b.at;
    for (const x of [...foreign.sort(byAge), ...own.sort(byAge)]) {
      if (total <= maxBytes) break;
      if (x.file === keep) continue;
      if (remove(x.file)) { total -= x.size; stats.evicted++; }
    }
  }

  function usage() {
    let files = 0; let bytes = 0;
    try {
      for (const name of fs.readdirSync(dir)) {
        if (!NAME_RE.test(name)) continue;
        try { bytes += fs.statSync(path.join(dir, name)).size; files++; } catch { }
      }
    } catch { }
    return { files, bytes, maxBytes, enabled, ...(reason && { reason }) };
  }

  function clear() {
    gen++;
    queue.length = 0;
    let files = 0; let bytes = 0;
    let names = [];
    try { names = fs.readdirSync(dir); } catch { }
    for (const name of names) {
      const model = NAME_RE.test(name);
      if (!model && !TMP_RE.test(name)) continue;
      const file = path.join(dir, name);
      try { const st = fs.statSync(file); fs.rmSync(file, { force: true }); if (model) { files++; bytes += st.size; } } catch { }
    }
    return { files, bytes };
  }

  if (enabled && pruneAfterMs > 0) setTimeout(() => { try { prune(); } catch (e) { log(e); } }, pruneAfterMs).unref?.();

  return { enabled, reason, tag, dir, hashOf: modelDiskHash, fileOf, headFileOf, templateFileOf, read, readHead, readTemplate, readTemplateAsync, hasTemplate, store, storeHead, storeTemplate, settle, room, prune, usage, clear, stats, get stopped() { return stopped; }, get pending() { return queue.length + (running ? 1 : 0); } };
}

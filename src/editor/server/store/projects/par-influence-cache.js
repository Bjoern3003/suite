import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { influences, PAR_INFLUENCE_VERSION, refsWithoutInfluence } from '../../../core/par-influence.js';
import { renameSync } from '../../fs-retry.js';
import { late } from './ctx.js';
import { DeriveVerifyError } from './derive.js';

export const PAR_CACHE_FORMAT = 1;
const PID_RE = /^[0-9a-f]{16}$/;
const NAME_RE = /^[0-9a-f]{16}-[0-9a-f]{12}\.([0-9a-f]{10})\.json$/;
const TMP_RE = /^[0-9a-f]{16}-[0-9a-f]{12}\.[0-9a-f]{10}\.json\.\d+-[0-9a-f]{8}\.tmp$/;
const STRAY_TMP_MS = 10 * 60_000;
const FOREIGN_MS = 24 * 3600_000;
const TOUCH_MS = 3600_000;
const STOP_CODES = new Set(['EROFS', 'ENOSPC', 'EDQUOT', 'EACCES', 'EPERM']);
const DISK_FULL = new Set(['EROFS', 'ENOSPC', 'EDQUOT']);
const MISSING = new Set(['ENOENT', 'ENOTDIR']);
const RENAME_MAX_MS = 250;
const MAX_FILES = 2000;
const MAX_BYTES = 64 * 1048576;
const MAX_FILE_BYTES = 16 * 1048576;
const MAX_HELD = 16;
const IDLE_MS = 2 * 60_000;

const sha1 = (x) => crypto.createHash('sha1').update(x).digest('hex');
export const parCacheTag = (reader, code) => sha1(JSON.stringify(['app', PAR_CACHE_FORMAT, PAR_INFLUENCE_VERSION, reader, code])).slice(0, 10);

export function createParInfluenceCache({ dir, reader, code, clock = Date.now, log = () => {}, fsImpl = fs, maxFiles = MAX_FILES, maxBytes = MAX_BYTES, maxHeld = MAX_HELD, idleMs = IDLE_MS } = {}) {
  if (!dir) throw new Error('createParInfluenceCache: dir fehlt');
  const tag = parCacheTag(reader, code);
  const held = new Map();
  const stats = { hits: 0, misses: 0, writes: 0, broken: 0, evicted: 0 };
  let stopped = null;
  let timer = null;
  const nameOf = (pid, appId) => `${pid}-${sha1(appId).slice(0, 12)}.${tag}.json`;
  const fileOf = (pid, appId) => path.join(dir, nameOf(pid, appId));
  const valid = (pid, appId) => typeof pid === 'string' && PID_RE.test(pid) && typeof appId === 'string' && appId !== '';
  const remove = (file) => { try { fs.rmSync(file, { force: true }); return true; } catch { return false; } };

  function sweep(t = clock()) { for (const [k, e] of [...held]) if (t - e.at >= idleMs) held.delete(k); }
  function arm() {
    if (timer) return;
    timer = setTimeout(() => { timer = null; sweep(); if (held.size) arm(); }, Math.min(30_000, idleMs));
    timer.unref?.();
  }
  function hold(name, refs, size) {
    held.delete(name);
    const e = { refs: new Set(refs), size, at: clock() };
    held.set(name, e);
    while (held.size > maxHeld) held.delete(held.keys().next().value);
    arm();
    return e.refs;
  }

  function get(pid, appId, size) {
    if (!valid(pid, appId)) return null;
    const name = nameOf(pid, appId);
    const hit = held.get(name);
    if (hit?.size === size) {
      hit.at = clock();
      held.delete(name);
      held.set(name, hit);
      stats.hits++;
      return hit.refs;
    }
    const file = path.join(dir, name);
    let raw;
    let mtime;
    try {
      const st = fsImpl.statSync(file);
      mtime = st.mtimeMs;
      raw = st.size > MAX_FILE_BYTES ? '' : fsImpl.readFileSync(file, 'utf8');
    } catch (e) {
      stats.misses++;
      if (!MISSING.has(e?.code)) log(e);
      return null;
    }
    let o = null;
    try { o = JSON.parse(raw); } catch { }
    if (o?.f !== PAR_CACHE_FORMAT || o.tag !== tag || o.pid !== pid || o.app !== appId || o.size !== size || !Array.isArray(o.refs) || !o.refs.every((x) => typeof x === 'string')) {
      stats.broken++; stats.misses++;
      remove(file);
      return null;
    }
    const t = clock();
    if (t - mtime > TOUCH_MS) { try { fs.utimesSync(file, t / 1000, t / 1000); } catch { } }
    stats.hits++;
    return hold(name, o.refs, size);
  }

  function has(pid, appId) {
    if (!valid(pid, appId)) return false;
    try { return fsImpl.statSync(fileOf(pid, appId)).isFile(); } catch { return false; }
  }

  function put(pid, appId, size, list) {
    if (!valid(pid, appId)) return new Set(list);
    const json = textOf(pid, appId, size, list);
    write(fileOf(pid, appId), json);
    return hold(nameOf(pid, appId), JSON.parse(json).refs, size);
  }
  const textOf = (pid, appId, size, refs) => JSON.stringify({ f: PAR_CACHE_FORMAT, tag, pid, app: appId, size, refs });
  function persist(pid, appId, size) {
    const hit = valid(pid, appId) ? held.get(nameOf(pid, appId)) : null;
    if (hit?.size === size && !has(pid, appId)) write(fileOf(pid, appId), textOf(pid, appId, size, [...hit.refs]));
  }

  function write(file, json) {
    if (stopped) return;
    const tmp = `${file}.${process.pid}-${crypto.randomBytes(4).toString('hex')}.tmp`;
    const fail = (e, codes) => {
      remove(tmp);
      if (codes.has(e?.code)) stopped = e.code;
      log(e);
    };
    try {
      fsImpl.mkdirSync(dir, { recursive: true });
      fsImpl.writeFileSync(tmp, json);
    } catch (e) { fail(e, STOP_CODES); return; }
    try { renameSync(tmp, file, { maxMs: RENAME_MAX_MS, log }); } catch (e) { fail(e, DISK_FULL); return; }
    stats.writes++;
    prune(file);
  }

  function prune(keep = null) {
    let names;
    try { names = fs.readdirSync(dir); } catch { return; }
    const list = [];
    const t = clock();
    for (const name of names) {
      const tmp = TMP_RE.test(name);
      const m = tmp ? null : NAME_RE.exec(name);
      if (!tmp && !m) continue;
      const file = path.join(dir, name);
      let st;
      try { st = fs.statSync(file); } catch { continue; }
      const age = t - st.mtimeMs;
      if (tmp ? age > STRAY_TMP_MS : m[1] !== tag && age > FOREIGN_MS) remove(file);
      else if (m) list.push({ file, size: st.size, at: st.mtimeMs });
    }
    let count = list.length;
    let total = list.reduce((a, x) => a + x.size, 0);
    for (const x of list.sort((a, b) => a.at - b.at)) {
      if (count <= maxFiles && total <= maxBytes) break;
      if (x.file !== keep && remove(x.file)) { count--; total -= x.size; stats.evicted++; }
    }
  }

  function each(fn) {
    let files = 0; let bytes = 0;
    let names = [];
    try { names = fs.readdirSync(dir); } catch { }
    for (const name of names) {
      const list = NAME_RE.test(name);
      if (!list && !TMP_RE.test(name)) continue;
      const file = path.join(dir, name);
      try { const { size } = fs.statSync(file); fn(file); if (list) { files++; bytes += size; } } catch { }
    }
    return { files, bytes };
  }
  const usage = () => each(() => {});
  const clear = () => { held.clear(); return each((file) => fs.rmSync(file, { force: true })); };

  return { dir, tag, fileOf, get, has, put, persist, usage, clear, prune, sweep, stats, get held() { return held.size; }, get stopped() { return stopped; } };
}

export function createParInfluence(ctx) {
  const { appContent, getProduct, pluginOnly } = late(ctx, 'appContent', 'getProduct', 'pluginOnly');
  const { parCache } = ctx;
  const NONE = new Set();
  const keyOf = (content) => (content ? { pid: content.hash.slice(0, 16), size: content.size } : null);
  const needsPlugin = (prj, pid, appId) => { try { return pluginOnly(prj, pid, appId); } catch { return true; } };

  function build({ pid, size }, appId, template) {
    const t0 = performance.now();
    const refs = parCache.put(pid, appId, size, template.downloadPlugin === true ? [] : refsWithoutInfluence(template) ?? []);
    if (ctx.parStats) { ctx.parStats.built += 1; ctx.parStats.ms = performance.now() - t0; }
    return refs;
  }

  function parQuiet(prj, pid, appId) {
    try {
      if (!pid || !appId) return null;
      const key = keyOf(appContent(prj, pid, appId));
      if (!key) return null;
      if (needsPlugin(prj, pid, appId)) return NONE;
      const known = parCache.get(key.pid, appId, key.size);
      if (known) return known;
      const template = getProduct(prj, pid, { appId })?.apps.find((a) => a.id === appId);
      return template ? build(key, appId, template) : null;
    } catch (e) {
      if (e instanceof DeriveVerifyError) throw e;
      return null;
    }
  }
  const parListMissing = (prj, pid, appId) => {
    if (!pid || !appId || parCache.stopped) return false;
    try {
      const key = keyOf(appContent(prj, pid, appId));
      return !!key && !needsPlugin(prj, pid, appId) && !parCache.has(key.pid, appId);
    } catch { return false; }
  };
  function ensureParList(prj, pid, appId) {
    if (!parQuiet(prj, pid, appId)) return;
    const key = keyOf(appContent(prj, pid, appId));
    if (key) parCache.persist(key.pid, appId, key.size);
  }
  function parAffected(prj, d, refs) {
    const quiet = refs.length ? parQuiet(prj, d.pid, d.appId) : null;
    return !quiet || influences(quiet, refs);
  }
  function primeParInfluence({ appId, template, content }) {
    try { const key = keyOf(content()); if (key && !parCache.has(key.pid, appId)) build(key, appId, template); } catch { }
  }

  return { parQuiet, parListMissing, ensureParList, parAffected, primeParInfluence };
}

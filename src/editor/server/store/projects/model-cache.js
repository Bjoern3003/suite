import { zipDirectory } from '../../../../shared/core/knxprod.js';
import { normPath } from '../../../../shared/core/zip-path.js';
import { onDropMemory } from './derive.js';

export const XML_FACTOR_PRODUCT = 1.4;
export const XML_FACTOR_PRODUCT_DISK = 2;
export const XML_FACTOR_TEMPLATE = 1.5;
export const FALLBACK_XML_PER_FILE_BYTE = 20;

export function appXmlSizes(buffer) {
  let entries = [];
  try { entries = zipDirectory(buffer); } catch { }
  return entryXmlSizes(entries, buffer?.length ?? 0);
}
export function entryXmlSizes(entries, fileSize) {
  const byApp = new Map();
  for (const e of entries) {
    const m = /(?:^|\/)([^/]*_A-[^/]*)\.xml$/i.exec(normPath(e.name));
    if (m && Number.isFinite(e.size) && e.size > 0) byApp.set(m[1], (byApp.get(m[1]) ?? 0) + e.size);
  }
  if (!byApp.size) return { total: Math.max(0, fileSize) * FALLBACK_XML_PER_FILE_BYTE, byApp: null };
  return { total: [...byApp.values()].reduce((x, y) => x + y, 0), byApp };
}
export const productBytes = (xml, disk = false) => Math.round((xml?.total ?? 0) * (XML_FACTOR_PRODUCT + (XML_FACTOR_PRODUCT_DISK - XML_FACTOR_PRODUCT) * Number(disk)));
export const templateBytes = (xml, appId, apps = 1) => Math.round((xml?.byApp?.get(appId) ?? (xml?.total ?? 0) / Math.max(1, apps)) * XML_FACTOR_TEMPLATE);
const DEFAULT_MB = 160;
const DEFAULT_IDLE_MS = 2 * 60_000;
const SWEEP_MS = 30_000;
const WEAK_MAX = 512;
const ALIAS_MAX = 2048;

export function modelCacheLimits(env = process.env) {
  const mb = Number(env.OPENKNX_MODEL_CACHE_MB);
  const idle = Number(env.OPENKNX_MODEL_CACHE_IDLE_S);
  return { maxBytes: (Number.isFinite(mb) && mb >= 0 ? mb : DEFAULT_MB) * 1048576, idleMs: Number.isFinite(idle) && idle > 0 ? idle * 1000 : DEFAULT_IDLE_MS };
}

export class ModelCache {
  constructor({ maxBytes, idleMs, clock = Date.now, heavy = () => false } = modelCacheLimits()) {
    this.maxBytes = maxBytes;
    this.idleMs = idleMs;
    this.clock = clock;
    this.heavy = heavy;
    this.map = new Map();
    this.weak = new Map();
    this.bytes = 0;
    this.recent = null;
    this.fresh = new Set();
    this.freshJob = null;
    this.timer = null;
    this.stats = { hits: 0, misses: 0, evicted: 0, revived: 0 };
    const ref = new WeakRef(this);
    onDropMemory((prj) => { ref.deref()?.dropProject(prj); });
  }

  get size() { return this.map.size; }
  keys() { return [...new Set([...this.map.keys(), ...this.weak.keys(), ...(this.recent ? [this.recent.key] : [])])][Symbol.iterator](); }
  has(key) { return this.map.has(key); }
  peek(key) { return this.map.get(key)?.value; }
  touch(key) {
    const e = this.map.get(key);
    if (!e) return false;
    e.kept = this.clock();
    return true;
  }

  get(key) {
    const e = this.map.get(key);
    if (!e) { const v = this.revive(key); if (v !== undefined) return v; this.stats.misses++; return undefined; }
    e.at = this.clock();
    this.map.delete(key);
    this.map.set(key, e);
    this.stats.hits++;
    return e.value;
  }

  getAt(key, stamp) {
    const held = this.map.has(key) ? this.map.get(key).value : this.recent?.key === key ? this.recent : this.weak.get(key);
    if (held && held.stamp !== stamp) { this.delete(key, { children: false }); this.stats.misses++; return undefined; }
    return this.get(key);
  }

  set(key, value, bytes = 0) {
    this.delete(key, { children: false });
    this.map.set(key, { value, bytes, at: this.clock(), kept: -Infinity, ref: null });
    this.bytes += bytes;
    if (value && typeof value === 'object' && !value.alias && value.model != null) this.markFresh(key);
    if (bytes > 0) this.evict(key);
    this.arm();
    return this;
  }

  markFresh(key) {
    this.fresh.add(key);
    this.scheduleJob();
  }

  scheduleJob() {
    if (this.freshJob) return;
    this.freshJob = setImmediate(() => {
      this.freshJob = null;
      const r = this.recent;
      this.recent = null;
      if (r && !this.map.has(r.key)) this.weak.set(r.key, { ref: new WeakRef(r.model), stamp: r.stamp, bytes: r.bytes });
      while (this.weak.size > WEAK_MAX) this.weak.delete(this.weak.keys().next().value);
      for (const k of this.fresh) { const e = this.map.get(k); if (e && !e.ref && e.value?.model != null) e.ref = new WeakRef(e.value.model); }
      this.fresh.clear();
    });
    this.freshJob.unref?.();
  }

  delete(key, { children = true } = {}) {
    const e = this.map.get(key);
    const w = this.weak.delete(key);
    this.fresh.delete(key);
    if (this.recent && (this.recent.key === key || (children && !key.includes('#') && this.recent.key.startsWith(`${key}#`)))) this.recent = null;
    if (e) { this.bytes -= e.bytes; this.map.delete(key); }
    if (children && !key.includes('#')) for (const k of [...this.map.keys(), ...this.weak.keys()]) if (k.startsWith(`${key}#`)) this.delete(k, { children: false });
    return !!e || w;
  }

  evict(keep) { this.shrink(0, keep); }

  reserve(bytes, keep = null) { this.shrink(Math.max(0, bytes), keep); }

  shrink(extra, keep) {
    for (const [k, e] of [...this.map]) {
      if (this.bytes + extra <= this.maxBytes) break;
      if (k === keep || e.value?.alias) continue;
      this.demote(k);
      this.stats.evicted++;
    }
  }

  demote(key) {
    const e = this.map.get(key);
    if (!e) return;
    this.bytes -= e.bytes;
    this.map.delete(key);
    this.fresh.delete(key);
    this.weak.delete(key);
    if (!e.ref) {
      if (e.value?.model != null) { this.recent = { key, model: e.value.model, stamp: e.value.stamp, bytes: e.bytes }; this.scheduleJob(); }
      return;
    }
    this.weak.set(key, { ref: e.ref, stamp: e.value.stamp, bytes: e.bytes });
    if (this.weak.size > WEAK_MAX) this.weak.delete(this.weak.keys().next().value);
  }

  tidy() {
    for (const [k, w] of [...this.weak]) if (w.ref.deref() === undefined) this.weak.delete(k);
    for (const k of [...this.weak.keys()]) { if (this.weak.size <= WEAK_MAX) break; this.weak.delete(k); }
    let n = 0;
    for (const e of this.map.values()) if (e.value?.alias) n++;
    for (const [k, e] of [...this.map]) { if (n <= ALIAS_MAX) break; if (e.value?.alias) { this.map.delete(k); n--; } }
  }

  revive(key) {
    const r = this.recent;
    if (r?.key === key) {
      this.recent = null;
      const value = { model: r.model, stamp: r.stamp };
      this.stats.revived++;
      this.set(key, value, r.bytes);
      return value;
    }
    const w = this.weak.get(key);
    if (!w) return undefined;
    this.weak.delete(key);
    const obj = w.ref.deref();
    if (obj === undefined) return undefined;
    const value = { model: obj, stamp: w.stamp };
    this.stats.revived++;
    this.set(key, value, w.bytes);
    const back = this.map.get(key);
    if (back) back.ref = w.ref;
    return value;
  }

  dropProject(prj) {
    for (const k of [...this.keys()]) if (k.startsWith(`${prj}/`)) this.delete(k, { children: false });
  }

  release({ idleMs = 0, keep = null, kept = false } = {}) {
    const t = this.clock();
    let n = 0;
    const kept0 = [...(keep ?? [])];
    for (const [k, e] of [...this.map]) {
      if (e.value?.alias || t - (kept ? Math.max(e.at, e.kept) : e.at) < idleMs) continue;
      if (kept0.some((p) => k.startsWith(`${p}/`))) continue;
      this.demote(k);
      n++;
    }
    if (this.recent && !kept0.some((p) => this.recent.key.startsWith(`${p}/`))) { this.recent = null; n++; }
    return n;
  }

  clear() { this.recent = null; this.map.clear(); this.weak.clear(); this.fresh.clear(); this.bytes = 0; }

  sweep(t = this.clock()) {
    const heavy = this.heavy();
    for (const [k, e] of [...this.map]) if (t - (heavy ? e.at : Math.max(e.at, e.kept)) >= this.idleMs) { if (e.value?.alias) this.delete(k, { children: false }); else this.demote(k); }
    this.tidy();
  }

  arm() {
    if (this.timer) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      this.sweep();
      if (this.map.size || this.weak.size) this.arm();
    }, Math.min(SWEEP_MS, this.idleMs));
    this.timer.unref?.();
  }
}

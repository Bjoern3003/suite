import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { N_ } from '../../core/i18n.js';
import { readOrMissing } from '../read-safe.js';
import { renameRetrySync } from '../rename-retry.mjs';
import { parseXml } from '../../core/xml.js';
import { masterUrl, checkPublicMaster, readLimited, MASTER_MAX_BYTES, MASTER_TIMEOUT_MS, MASTER_SCHEMAS } from '../../core/knxproj-master.js';

export const MANUAL_INVALID = 'manualInvalid';
const sha256 = (data) => crypto.createHash('sha256').update(data).digest('hex');

function defaultUnreadable(code, text) {
  const e = new Error(text);
  return Object.assign(e, { status: 409, extra: { code }, text, params: null, translate: (t) => t(text) });
}

export function createMasterSource({ dir = null, fetch: doFetch = null, timeoutMs = MASTER_TIMEOUT_MS, now = () => new Date().toISOString(), rename = renameRetrySync(), unreadable = defaultUnreadable } = {}) {
  const inflight = new Map();
  const files = (schema) => ({ xml: path.join(dir, `project-${schema}.xml`), json: path.join(dir, `project-${schema}.json`) });

  const tmpName = (file) => `${file}.${process.pid}-${crypto.randomBytes(4).toString('hex')}.tmp`;
  function writeAtomic(file, content) {
    const tmp = tmpName(file);
    try { fs.writeFileSync(tmp, content); rename(tmp, file); } catch (e) { try { fs.rmSync(tmp, { force: true }); } catch { } throw e; }
  }
  const metaOf = (schema, data, version) => ({ schema, version, sha256: sha256(data), size: data.length, fetchedAt: now() });

  const wellFormed = (data) => { try { parseXml(Buffer.from(data.buffer, data.byteOffset, data.byteLength).toString('utf8')); return true; } catch { return false; } };

  function judge(schema, data, metaText) {
    let meta = null;
    try { meta = metaText === null ? null : JSON.parse(metaText.toString('utf8')); } catch { }
    const own = meta?.sha256 === sha256(data);
    const ok = checkPublicMaster(data, schema);
    if (!ok.ok) return { invalid: ok.reason, own, meta };
    if (!own && !wellFormed(data)) return { invalid: 'notWellFormed', own, meta };
    return { info: ok.info, own, meta };
  }

  function lookup(schema) {
    if (!dir) return null;
    const f = files(schema);
    let data = null;
    let metaText = null;
    try { data = readOrMissing(f.xml); metaText = readOrMissing(f.json); } catch { throw unreadable('masterUnreadable', N_('Die zwischengespeicherten Stammdaten (knx_master.xml) sind gerade nicht lesbar – es wurde nichts geändert. Bitte später erneut versuchen.')); }
    if (data === null && metaText === null) return null;
    if (data === null) { try { fs.rmSync(f.json, { force: true }); } catch { } return null; }
    const j = judge(schema, data, metaText);
    if (j.invalid) {
      if (!j.own) return { invalid: j.invalid };
      for (const p of [f.xml, f.json]) { try { fs.rmSync(p, { force: true }); } catch { } }
      return null;
    }
    if (!j.own) { try { writeAtomic(f.json, JSON.stringify(metaOf(schema, data, j.info.version), null, 2)); } catch { } }
    return { master: { data, sha256: sha256(data), schema, version: j.info.version, downloaded: false } };
  }
  const fromCache = (schema) => lookup(schema)?.master ?? null;

  const mayReplace = (loaded, present, { sameToo }) => { const a = Number(loaded); const b = Number(present); return !Number.isFinite(b) || a > b || (sameToo && a === b); };

  function store(schema, data, version, { strict = false, sameToo = false } = {}) {
    if (!dir) return { written: false };
    const f = files(schema);
    try {
      fs.mkdirSync(dir, { recursive: true });
      const current = inspect(schema)?.entry ?? null;
      if (current && !mayReplace(version, current.version, { sameToo })) return { written: false, skipped: Number(version) < Number(current.version) ? 'older' : 'same', currentVersion: current.version };
      writeAtomic(f.xml, data);
    } catch (e) {
      if (strict) throw Object.assign(e instanceof Error ? e : new Error(String(e)), { masterWrite: true });
      return { written: false };
    }
    try { writeAtomic(f.json, JSON.stringify(metaOf(schema, data, version), null, 2)); } catch { }
    return { written: true };
  }

  async function download(schema, { strict = false, sameToo = false } = {}) {
    const url = masterUrl(schema);
    if (!doFetch) return { master: null, error: 'offline' };
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), timeoutMs);
    try {
      const res = await doFetch(url, { signal: ctl.signal, redirect: 'follow', headers: { Accept: 'text/xml, application/xml' } });
      if (!res.ok) return { master: null, error: `HTTP ${res.status}` };
      if (res.url && !/^https:\/\//i.test(res.url)) return { master: null, error: 'no https' };
      const data = Buffer.from(await readLimited(res, MASTER_MAX_BYTES));
      const ok = checkPublicMaster(data, schema);
      if (!ok.ok) return { master: null, error: ok.reason };
      let w;
      try { w = store(schema, data, ok.info.version, { strict, sameToo }); } catch (e) { if (e?.masterWrite) return { master: null, error: 'write' }; throw e; }
      const master = { data, sha256: sha256(data), schema, version: ok.info.version, downloaded: w.written };
      if (w.skipped) {
        let kept = null;
        try { kept = fromCache(schema); } catch { }
        return { master: kept ?? master, error: null, skipped: w.skipped, currentVersion: w.currentVersion, loadedVersion: ok.info.version };
      }
      return { master, error: null };
    } catch (e) {
      return { master: null, error: ctl.signal.aborted ? 'timeout' : (e?.message ?? String(e)).slice(0, 120) };
    } finally { clearTimeout(timer); }
  }

  async function official(schema) {
    schema = Number(schema);
    if (!Number.isInteger(schema) || schema < 1 || schema > 999) return { master: null, error: 'schema' };
    const found = lookup(schema);
    if (found?.master) return { master: found.master, error: null };
    if (found?.invalid) return { master: null, error: `${MANUAL_INVALID}:${found.invalid}` };
    if (!inflight.has(schema)) inflight.set(schema, download(schema).finally(() => inflight.delete(schema)));
    return inflight.get(schema);
  }

  const cached = (schema) => fromCache(Number(schema));

  const manualHint = (schema) => ({ url: masterUrl(Number(schema)), file: `shared/master/project-${Number(schema)}.xml` });

  const supported = (schema) => Number.isInteger(schema) && MASTER_SCHEMAS.includes(schema);
  const unreadableNow = () => unreadable('masterUnreadable', N_('Die zwischengespeicherten Stammdaten (knx_master.xml) sind gerade nicht lesbar – es wurde nichts geändert. Bitte später erneut versuchen.'));

  function inspect(schema) {
    if (!dir) return null;
    const f = files(schema);
    let data = null;
    let metaText = null;
    try { data = readOrMissing(f.xml); metaText = readOrMissing(f.json); } catch { throw unreadableNow(); }
    if (data === null) return null;
    const j = judge(schema, data, metaText);
    if (j.invalid) return null;
    const sha = sha256(data);
    let fetchedAt = j.own && typeof j.meta?.fetchedAt === 'string' ? j.meta.fetchedAt : null;
    if (!fetchedAt) { try { fetchedAt = fs.statSync(f.xml).mtime.toISOString(); } catch { fetchedAt = null; } }
    return { entry: { schema, version: j.info.version, sha256: sha, size: data.length, fetchedAt }, data };
  }

  function stamp(schema) {
    if (!dir) return null;
    try { const st = fs.statSync(files(Number(schema)).xml); return `${st.mtimeMs}:${st.size}`; } catch { return null; }
  }

  function list() {
    if (!dir) return [];
    let names;
    try { names = fs.readdirSync(dir); } catch (e) { if (e?.code === 'ENOENT') return []; throw unreadableNow(); }
    const schemas = names.map((n) => /^project-(\d+)\.xml$/.exec(n)).filter(Boolean).map((m) => Number(m[1])).sort((x, y) => x - y);
    return schemas.map((s) => inspect(s)?.entry).filter(Boolean);
  }

  function put(data) {
    if (!dir) return { ok: false, reason: 'noCache' };
    const ok = checkPublicMaster(data, null);
    if (!ok.ok) return { ok: false, reason: ok.reason };
    const { schema, version } = ok.info;
    if (!supported(schema)) return { ok: false, reason: 'schema', schema };
    const current = inspect(schema)?.entry ?? null;
    const a = Number(version);
    const b = Number(current?.version);
    const relation = !current ? 'new' : !Number.isFinite(a) || !Number.isFinite(b) || a === b ? 'same' : a > b ? 'newer' : 'older';
    if (relation === 'same' || relation === 'older') return { ok: false, reason: relation, schema, version, currentVersion: current.version };
    const result = { ok: true, written: false, schema, version, present: current !== null, currentVersion: current ? current.version : null, relation, entry: current };
    fs.mkdirSync(dir, { recursive: true });
    const f = files(schema);
    writeAtomic(f.xml, data);
    writeAtomic(f.json, JSON.stringify(metaOf(schema, data, version), null, 2));
    return { ...result, written: true, entry: inspect(schema)?.entry ?? null };
  }

  function adopt(data) {
    try {
      const r = put(data instanceof Uint8Array ? data : Buffer.from(data));
      return r.ok ? { adopted: r.written, schema: r.schema, version: r.version, relation: r.relation } : { adopted: false, reason: r.reason };
    } catch (e) { return { adopted: false, error: (e?.message ?? String(e)).slice(0, 120) }; }
  }

  async function load(schema) {
    schema = Number(schema);
    if (!supported(schema)) return { ok: false, reason: 'schema', schema };
    if (!dir) return { ok: false, reason: 'noCache' };
    const before = inspect(schema)?.entry ?? null;
    if (!inflight.has(schema)) inflight.set(schema, download(schema, { strict: true, sameToo: true }).finally(() => inflight.delete(schema)));
    const r = await inflight.get(schema);
    if (!r.master) return { ok: false, reason: r.error ?? 'offline' };
    if (r.skipped === 'older') return { ok: false, reason: 'older', schema, version: r.loadedVersion, currentVersion: r.currentVersion };
    const entry = inspect(schema)?.entry ?? null;
    return { ok: true, entry, changed: before?.sha256 !== entry?.sha256, replaced: before !== null };
  }

  function remove(schema) {
    schema = Number(schema);
    if (!dir) return { removed: false, reason: 'noCache' };
    if (!Number.isInteger(schema) || schema < 1 || schema > 999) return { removed: false, reason: 'schema' };
    const f = files(schema);
    const existed = fs.existsSync(f.xml) || fs.existsSync(f.json);
    for (const p of [f.xml, f.json]) fs.rmSync(p, { force: true });
    return { removed: existed };
  }

  function read(schema) {
    schema = Number(schema);
    if (!dir) return { ok: false, reason: 'noCache' };
    const found = Number.isInteger(schema) ? inspect(schema) : null;
    return found ? { ok: true, data: found.data, entry: found.entry } : { ok: false, reason: 'notFound' };
  }

  return { official, cached, manualHint, list, put, adopt, load, remove, read, stamp };
}

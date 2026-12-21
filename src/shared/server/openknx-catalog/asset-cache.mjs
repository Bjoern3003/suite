import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { N_ } from '../../core/i18n.js';
import { USER_AGENT, MAX_REDIRECTS } from './catalog-source.mjs';

export const MAX_ASSET_BYTES = 128 * 1024 * 1024;
export const ASSET_TIMEOUT_MS = 120 * 1000;
const SHA = /^[0-9a-f]{64}$/;

export class AssetError extends Error {
  constructor(code, text, params = null, msg = null) {
    super(msg ?? (params ? text.replace(/\{(\w+)\}/g, (_, k) => String(params[k] ?? '')) : text));
    this.name = 'AssetError';
    this.code = code;
    this.text = text;
    this.params = params;
  }
}

export function parseDigest(text) {
  const m = /^(?:sha256:)?([0-9a-f]{64})$/i.exec(String(text ?? '').trim());
  return m ? m[1].toLowerCase() : null;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function createAssetCache({ dir, fetchImpl = (...a) => globalThis.fetch(...a), fsImpl = fs, timeoutMs = ASSET_TIMEOUT_MS, maxBytes = MAX_ASSET_BYTES, log = null, userAgent = USER_AGENT } = {}) {
  if (!dir) throw new TypeError('createAssetCache: dir fehlt');
  const fileOf = (sha) => path.join(dir, `${sha}.zip`);
  const indexFile = path.join(dir, 'index.json');
  const pending = new Map();

  function setAside() {
    for (let n = 1; n < 1000; n += 1) {
      const to = path.join(dir, `index.defekt.${n}.json`);
      if (fsImpl.existsSync(to)) continue;
      try { fsImpl.renameSync(indexFile, to); log?.(`asset index damaged, moved to ${path.basename(to)}`); } catch { }
      return;
    }
  }
  function readIndex() {
    let text;
    try { text = fsImpl.readFileSync(indexFile, 'utf8'); } catch { return {}; }
    try { const j = JSON.parse(text); if (j && typeof j === 'object' && !Array.isArray(j)) return j; } catch { }
    setAside();
    return {};
  }
  async function writeAtomic(file, data) {
    fsImpl.mkdirSync(dir, { recursive: true });
    const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
    fsImpl.writeFileSync(tmp, data);
    for (let i = 0; ; i += 1) {
      try { fsImpl.renameSync(tmp, file); return; } catch (e) {
        if (i >= 5 || !['EPERM', 'EBUSY', 'EACCES'].includes(e?.code)) { try { fsImpl.rmSync(tmp, { force: true }); } catch { } throw e; }
        await sleep(30 * (i + 1));
      }
    }
  }
  const remember = async (url, sha256, size) => { const idx = readIndex(); idx[url] = { sha256, size }; await writeAtomic(indexFile, JSON.stringify(idx)); };
  const sha256Of = (buf) => crypto.createHash('sha256').update(buf).digest('hex');

  function shaOnDisk(url, sha256) {
    const sha = sha256 ?? readIndex()[url]?.sha256 ?? null;
    return sha && SHA.test(sha) && fsImpl.existsSync(fileOf(sha)) ? sha : null;
  }
  function read({ url, sha256 = null }) {
    const sha = shaOnDisk(url, parseDigest(sha256));
    if (!sha) return { state: 'missing' };
    let buffer;
    try { buffer = fsImpl.readFileSync(fileOf(sha)); } catch { return { state: 'missing' }; }
    return sha256Of(buffer) === sha ? { state: 'ok', buffer, sha256: sha } : { state: 'mismatch', sha256: sha };
  }
  function peek(opts) {
    const r = read(opts);
    return r.state === 'ok' ? { buffer: r.buffer, sha256: r.sha256 } : null;
  }
  const status = (opts) => read(opts).state;
  const cached = ({ url, sha256 = null }) => shaOnDisk(url, parseDigest(sha256)) !== null;

  function useCached(url, sha, onProgress) {
    let buffer;
    try { buffer = fsImpl.readFileSync(fileOf(sha)); } catch { return null; }
    onProgress?.({ phase: 'verify', done: buffer.length, total: buffer.length });
    if (sha256Of(buffer) !== sha) { try { fsImpl.rmSync(fileOf(sha), { force: true }); } catch { } return null; }
    return buffer;
  }

  async function download(url, { size, signal, onProgress }) {
    const limit = Math.min(maxBytes, Number.isFinite(size) && size > 0 ? size : maxBytes);
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(new AssetError('timeout', N_('Das Laden hat zu lange gedauert'))), timeoutMs);
    const onAbort = () => ac.abort(new AssetError('aborted', N_('Abgebrochen')));
    if (signal?.aborted) onAbort(); else signal?.addEventListener?.('abort', onAbort, { once: true });
    try {
      let current = url;
      let res = null;
      for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
        let u;
        try { u = new URL(current); } catch { throw new AssetError('bad-url', N_('Ungültige Adresse')); }
        if (u.protocol !== 'https:') throw new AssetError('bad-url', N_('Nur https-Adressen werden geladen'));
        res = await fetchImpl(u.href, { redirect: 'manual', headers: { 'User-Agent': userAgent, Accept: 'application/octet-stream' }, signal: ac.signal });
        if (res.status >= 300 && res.status < 400 && res.headers.get('location')) { current = new URL(res.headers.get('location'), u).href; try { await res.body?.cancel?.(); } catch { } res = null; continue; }
        break;
      }
      if (!res) throw new AssetError('download-failed', N_('Zu viele Weiterleitungen'));
      if (!res.ok) throw new AssetError('download-failed', N_('Der Server antwortet mit Fehler {status}'), { status: res.status });
      const total = Number(res.headers.get('content-length')) || (Number.isFinite(size) ? size : 0);
      if (total && total > limit) throw new AssetError('too-large', N_('Die Datei ist zu groß'));
      const chunks = [];
      let done = 0;
      const reader = res.body.getReader();
      for (;;) {
        const { value, done: end } = await reader.read();
        if (end) break;
        done += value.length;
        if (done > limit) { try { await reader.cancel(); } catch { } throw new AssetError('too-large', N_('Die Datei ist zu groß')); }
        chunks.push(value);
        onProgress?.({ phase: 'download', done, total });
      }
      return Buffer.concat(chunks.map((c) => Buffer.from(c.buffer, c.byteOffset, c.byteLength)));
    } catch (e) {
      if (e instanceof AssetError) throw e;
      if (ac.signal.aborted && ac.signal.reason instanceof AssetError) throw ac.signal.reason;
      log?.(`asset download failed: ${e?.message ?? e}`);
      throw new AssetError('download-failed', N_('Das Laden ist fehlgeschlagen'));
    } finally { clearTimeout(timer); signal?.removeEventListener?.('abort', onAbort); }
  }

  async function loadOnce({ url, size, sha256, onProgress, signal }) {
    const want = parseDigest(sha256);
    const have = shaOnDisk(url, want);
    if (have) {
      const buffer = useCached(url, have, onProgress);
      if (buffer) return { buffer, sha256: have, verified: want !== null, size: buffer.length, cached: true };
    }
    const buffer = await download(url, { size, signal, onProgress });
    onProgress?.({ phase: 'verify', done: buffer.length, total: buffer.length });
    const actual = sha256Of(buffer);
    if (want && actual !== want) throw new AssetError('sha-mismatch', N_('Die Prüfsumme (SHA-256) der geladenen Datei stimmt nicht mit dem Katalog überein'));
    await writeAtomic(fileOf(actual), buffer);
    await remember(url, actual, buffer.length);
    log?.(`asset ${url} → ${actual}`);
    return { buffer, sha256: actual, verified: want !== null, size: buffer.length, cached: false };
  }

  function load(opts) {
    const key = `${opts.url}|${opts.sha256 ?? ''}`;
    let p = pending.get(key);
    if (!p) {
      p = loadOnce(opts).finally(() => pending.delete(key));
      pending.set(key, p);
    }
    return p;
  }

  async function remove({ url, sha256 = null }) {
    for (const k of pending.keys()) if (k.startsWith(`${url}|`)) throw new AssetError('busy', N_('Das Paket wird gerade geladen oder verwendet'));
    const sha = shaOnDisk(url, parseDigest(sha256));
    if (!sha) return false;
    try { fsImpl.rmSync(fileOf(sha), { force: true }); } catch (e) { throw new AssetError('remove-failed', N_('Das Paket lässt sich nicht löschen'), null, e?.message); }
    const idx = readIndex();
    let changed = false;
    for (const [k, v] of Object.entries(idx)) if (v?.sha256 === sha) { delete idx[k]; changed = true; }
    if (changed) await writeAtomic(indexFile, JSON.stringify(idx));
    log?.(`asset ${url} removed`);
    return true;
  }

  return { dir, load, cached, peek, status, remove };
}

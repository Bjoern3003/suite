import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { N_ } from '../../shared/core/i18n.js';
import { USER_AGENT, MAX_REDIRECTS } from '../../shared/server/openknx-catalog/catalog-source.mjs';
import { renameRetrySync } from '../../shared/server/rename-retry.mjs';
import { ManagedError } from '../store/managed-store.mjs';
import { crossSite } from './flash.mjs';

export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
export const IMAGE_TIMEOUT_MS = 20 * 1000;
const PREFIX = '/api/catalog/devices/';
const SUFFIX = '/image';

export function publicHttps(text) {
  let u;
  try { u = new URL(String(text ?? '').trim()); } catch { return null; }
  if (u.protocol !== 'https:') return null;
  const host = u.hostname.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
  if (!host || host === 'localhost' || host.endsWith('.localhost')) return null;
  const v4 = /^(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(host);
  if (v4) {
    const [a, b] = [Number(v4[1]), Number(v4[2])];
    if (a === 0 || a === 10 || a === 127 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168)) return null;
  }
  if (host.includes(':')) {
    const mapped = /^::ffff:(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(host);
    if (mapped) return publicHttps(`https://${mapped.slice(1).join('.')}/`) ? u.href : null;
    if (host === '::' || host === '::1' || /^f[cd][0-9a-f]{2}:/.test(host) || /^fe[89ab][0-9a-f]:/.test(host)) return null;
  }
  return u.href;
}

export const imageRoute = (id) => `${PREFIX}${encodeURIComponent(String(id))}${SUFFIX}`;

export function imageTypeOf(buf) {
  if (!buf || buf.length < 12) return null;
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return { ext: 'jpg', type: 'image/jpeg' };
  if (buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return { ext: 'png', type: 'image/png' };
  if (buf.subarray(0, 4).toString('latin1') === 'GIF8') return { ext: 'gif', type: 'image/gif' };
  if (buf.subarray(0, 4).toString('latin1') === 'RIFF' && buf.subarray(8, 12).toString('latin1') === 'WEBP') return { ext: 'webp', type: 'image/webp' };
  if (buf.subarray(4, 8).toString('latin1') === 'ftyp' && /^avi[fs]$/.test(buf.subarray(8, 12).toString('latin1'))) return { ext: 'avif', type: 'image/avif' };
  return null;
}
const TYPES = { jpg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp', avif: 'image/avif' };

const hash = (text) => crypto.createHash('sha256').update(String(text)).digest('hex').slice(0, 10);
export const stemOf = (id) => `${String(id).replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 60) || 'device'}-${hash(id)}`;

export function createCatalogImages({ source, dir, fetchImpl = (...a) => globalThis.fetch(...a), access = null, timeoutMs = IMAGE_TIMEOUT_MS, maxBytes = MAX_IMAGE_BYTES, userAgent = USER_AGENT, log = () => {}, fsImpl = fs } = {}) {
  const move = renameRetrySync((from, to) => fsImpl.renameSync(from, to));
  const pending = new Map();

  function stored(stem, want) {
    let names = [];
    try { names = fsImpl.readdirSync(dir); } catch { return []; }
    const own = names.filter((n) => n.startsWith(`${stem}-`) && TYPES[n.split('.').pop()] && !n.endsWith('.tmp'));
    return own.sort((a, b) => Number(b.startsWith(want)) - Number(a.startsWith(want)));
  }

  async function download(url) {
    const signal = AbortSignal.timeout(timeoutMs);
    let current = url;
    let res = null;
    try {
      for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
        if (!publicHttps(current)) throw new ManagedError(502, 'imageFailed', N_('Das Gerätebild lässt sich nicht laden'));
        res = await fetchImpl(current, { method: 'GET', redirect: 'manual', headers: { 'User-Agent': userAgent, Accept: 'image/*' }, signal });
        const location = res.status >= 300 && res.status < 400 ? res.headers?.get?.('location') : null;
        if (!location) break;
        current = new URL(location, current).href;
        try { await res.body?.cancel?.(); } catch { }
        res = null;
      }
      if (!res || res.status !== 200) throw new ManagedError(502, 'imageFailed', N_('Das Gerätebild lässt sich nicht laden'));
      const tooLarge = () => new ManagedError(413, 'imageTooLarge', N_('Das Gerätebild ist zu groß'));
      if (Number(res.headers?.get?.('content-length')) > maxBytes) { try { await res.body?.cancel?.(); } catch { } throw tooLarge(); }
      const chunks = [];
      let size = 0;
      const reader = res.body.getReader();
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        size += value.length;
        if (size > maxBytes) { try { await reader.cancel(); } catch { } throw tooLarge(); }
        chunks.push(Buffer.from(value.buffer, value.byteOffset, value.byteLength));
      }
      return Buffer.concat(chunks);
    } catch (e) {
      if (e instanceof ManagedError) throw e;
      if (signal.aborted) throw new ManagedError(504, 'imageTimeout', N_('Das Gerätebild antwortet nicht rechtzeitig'));
      log(`Device image ${url} could not be loaded: ${e?.message ?? e}`);
      throw new ManagedError(502, 'imageFailed', N_('Das Gerätebild lässt sich nicht laden'));
    }
  }

  async function imageOf(id) {
    const data = source?.state?.().devices?.data;
    const device = data && typeof data === 'object' && Object.hasOwn(data, id) ? data[id] : null;
    if (!device || typeof device !== 'object') throw new ManagedError(404, 'unknownDevice', N_('Dieses Gerät steht nicht im Katalog'));
    const url = publicHttps(device.image);
    if (!url) throw new ManagedError(404, 'noImage', N_('Zu diesem Gerät gibt es kein Bild'));
    const stem = stemOf(id);
    const want = `${stem}-${hash(url)}.`;
    const files = stored(stem, want);
    const read = (name) => { try { return { buffer: fsImpl.readFileSync(path.join(dir, name)), type: TYPES[name.split('.').pop()] }; } catch { return null; } };
    if (files[0]?.startsWith(want)) { const hit = read(files[0]); if (hit) return hit; }
    const key = want;
    if (!pending.has(key)) {
      pending.set(key, (async () => {
        const buffer = await download(url);
        const kind = imageTypeOf(buffer);
        if (!kind) throw new ManagedError(415, 'imageType', N_('Das Gerätebild hat kein bekanntes Format'));
        const file = path.join(dir, `${want}${kind.ext}`);
        try {
          fsImpl.mkdirSync(dir, { recursive: true });
          const tmp = `${file}.${process.pid}.${crypto.randomUUID().slice(0, 8)}.tmp`;
          fsImpl.writeFileSync(tmp, buffer);
          try { move(tmp, file); } catch (e) { try { fsImpl.rmSync(tmp, { force: true }); } catch { } throw e; }
          for (const old of files) if (!old.startsWith(want)) { try { fsImpl.rmSync(path.join(dir, old), { force: true }); } catch { } }
        } catch (e) { log(`Device image ${id} could not be stored: ${e?.message ?? e}`); }
        return { buffer, type: kind.type };
      })().finally(() => pending.delete(key)));
    }
    try { return await pending.get(key); } catch (e) {
      for (const name of files) { const hit = read(name); if (hit) return hit; }
      throw e;
    }
  }

  function route(req, res, url, fail) {
    const p = url.pathname;
    if (!p.startsWith(PREFIX) || !p.endsWith(SUFFIX)) return false;
    const raw = p.slice(PREFIX.length, -SUFFIX.length);
    if (!raw || raw.includes('/')) return false;
    const run = async () => {
      if (req.method !== 'GET' && req.method !== 'HEAD') throw new ManagedError(405, 'method', N_('Diese Methode ist hier nicht erlaubt'));
      if (!access && crossSite(req)) throw new ManagedError(403, 'forbiddenOrigin', N_('Anfrage von einer fremden Seite abgelehnt'));
      let id;
      try { id = decodeURIComponent(raw); } catch { throw new ManagedError(400, 'badRequest', N_('Ungültige Gerätekennung')); }
      if (!source) throw new ManagedError(404, 'unknownDevice', N_('Dieses Gerät steht nicht im Katalog'));
      const { buffer, type } = await imageOf(id);
      res.writeHead(200, { 'Content-Type': type, 'Content-Length': buffer.length, 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff' });
      return res.end(req.method === 'HEAD' ? undefined : buffer);
    };
    run().catch((e) => fail(res, e));
    return true;
  }

  return { route, imageOf, close() {} };
}

import fs from 'node:fs';
import path from 'node:path';

export { pageCsp } from './csp.js';

export const TYPES = new Map([
  ['.html', 'text/html; charset=utf-8'], ['.js', 'text/javascript; charset=utf-8'], ['.mjs', 'text/javascript; charset=utf-8'], ['.css', 'text/css; charset=utf-8'],
  ['.json', 'application/json; charset=utf-8'], ['.svg', 'image/svg+xml'], ['.png', 'image/png'], ['.ico', 'image/x-icon'], ['.woff2', 'font/woff2'], ['.woff', 'font/woff'], ['.ttf', 'font/ttf'],
]);

export const LICENSES_FILE = 'LICENSES.md';
export const LICENSES_TYPE = 'text/markdown; charset=utf-8';
export const LICENSES_BUILT_TYPE = 'text/plain; charset=utf-8';
export const LICENSES_TYPES = Object.freeze({ [LICENSES_FILE]: LICENSES_TYPE });

export const BASE_HEADERS = Object.freeze({ 'X-Content-Type-Options': 'nosniff' });
export const NO_STORE = Object.freeze({ 'Cache-Control': 'no-store' });
export const NO_CACHE = Object.freeze({ 'Cache-Control': 'no-cache' });
export const IMMUTABLE = 'public, max-age=31536000, immutable';
export const HASHED_ASSET = /^assets\/[A-Za-z0-9._-]+?-[0-9a-f]{8}\.[a-z0-9]+$/i;

function frisch(h = {}, etag, mtimeMs) {
  const inm = h['if-none-match'];
  if (inm !== undefined) {
    const schwach = (t) => t.trim().replace(/^W\//, '');
    return String(inm).trim() === '*' || String(inm).split(',').some((t) => schwach(t) === schwach(etag));
  }
  const ims = Date.parse(h['if-modified-since']);
  return Number.isFinite(ims) && Math.floor(mtimeMs / 1000) * 1000 <= ims;
}

export function createStaticFiles({ root, allow = [], files = [], deny = [], types = TYPES, fileTypes = {}, pages = {}, directories = false, headers, revalidate = false, immutable = null } = {}) {
  if (!root) throw new Error('createStaticFiles: root fehlt');
  const base = path.resolve(root);
  const realBase = fs.realpathSync.native(base);
  const antwortKopf = { ...BASE_HEADERS, ...(headers ?? (revalidate ? NO_CACHE : NO_STORE)) };

  const zugelassen = (rel, dir) => {
    const voll = dir ? `${rel}/` : rel;
    return (allow.some((d) => voll.startsWith(d)) || files.includes(rel)) && !deny.some((re) => re.test(rel)) && !rel.split('/').some((s) => s.startsWith('.'));
  };

  function resolve(urlPath) {
    let p;
    try { p = decodeURIComponent(urlPath); } catch { return null; }
    if (Object.hasOwn(pages, p)) p = `/${pages[p]}`;
    if (!p.startsWith('/') || p.includes('\0') || p.includes('\\')) return null;
    let rel = p.slice(1);
    const mitSlash = rel.endsWith('/');
    if (mitSlash && !directories) return null;
    if (mitSlash) rel = rel.slice(0, -1);
    if (rel.split('/').some((s) => s === '' || s === '.' || s === '..' || s.includes(':'))) return null;
    const ext = path.extname(rel).toLowerCase();
    if (!zugelassen(rel, mitSlash || directories)) return null;
    const file = path.join(base, ...rel.split('/'));
    try {
      const real = fs.realpathSync.native(file);
      const echt = path.relative(realBase, real).split(path.sep).join('/');
      if (echt === '' || echt.startsWith('..') || path.isAbsolute(echt)) return null;
      const stat = fs.statSync(real);
      const dir = stat.isDirectory();
      if (dir ? !directories : !stat.isFile()) return null;
      if (!zugelassen(echt, dir)) return null;
      if (dir) return { file: real, type: null, dir: true };
      if (mitSlash) return null;
      const type = Object.hasOwn(fileTypes, echt) ? fileTypes[echt] : types ? types.get(ext) : (TYPES.get(ext) ?? 'application/octet-stream');
      if (!type) return null;
      return { file: real, type, dir: false };
    } catch { return null; }
  }

  function serve(req, res, urlPath) {
    if (req.method !== 'GET' && req.method !== 'HEAD') return false;
    const r = resolve(urlPath);
    if (!r || r.dir) return false;
    let data;
    let stat;
    try { data = fs.readFileSync(r.file); stat = fs.statSync(r.file); } catch { return false; }
    const kopf = { ...antwortKopf };
    const rel = path.relative(realBase, r.file).split(path.sep).join('/');
    if (immutable && immutable.test(rel)) kopf['Cache-Control'] = IMMUTABLE;
    else if (revalidate) {
      const etag = `W/"${stat.size.toString(16)}-${Math.floor(stat.mtimeMs).toString(16)}"`;
      const gmt = stat.mtime.toUTCString();
      kopf.ETag = etag;
      kopf['Last-Modified'] = gmt;
      if (frisch(req.headers, etag, stat.mtimeMs)) { res.writeHead(304, kopf); res.end(); return true; }
    }
    res.writeHead(200, { 'Content-Type': r.type, 'Content-Length': data.length, ...kopf });
    res.end(req.method === 'HEAD' ? undefined : data);
    return true;
  }

  return { root: base, resolve, serve };
}

export function createBuiltUi(dir, { headers } = {}) {
  const types = new Map([...TYPES, ['.txt', LICENSES_BUILT_TYPE]]);
  return createStaticFiles({ root: dir, allow: ['assets/'], files: ['index.html'], types, pages: { '/': 'index.html' }, ...(headers ? { headers } : { immutable: HASHED_ASSET }) });
}

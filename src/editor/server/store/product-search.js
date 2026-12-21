import crypto from 'node:crypto';
import { N_ } from '../../../shared/core/i18n.js';
import {
  PRODUCT_SEARCH_URL, PRODUCT_SEARCH_FILE_FILTER, PRODUCT_SEARCH_PAGE, PRODUCT_SEARCH_PAGE_MAX, PRODUCT_SEARCH_SEARCH_MIN, ProductSearchError, productSearchError, NO_TOKEN_TEXT, FORMAT_TEXT, fileItem, publicItem, manufacturersOfMaster,
} from '../../core/product-search.js';

export const MAX_RETRIES = 2;
const MAX_WAIT_MS = 30_000;
const MAX_JSON_BYTES = 16 * 1048576;
const MAX_FILE_BYTES = 128 * 1048576;
const SEARCH_TIMEOUT_MS = 60_000;
const FILE_TIMEOUT_MS = 300_000;
export const HIT_TTL_MS = 30 * 60_000;
const HIT_MAX = 5000;
export const RESULT_TTL_MS = 60_000;
const RESULT_MAX = 50;
const CHECK_TTL_MS = 5 * 60_000;
const CHECK_TIMEOUT_MS = 10_000;

const MANUFACTURER_FILTER = 'Hersteller:';
const defaultSleep = (ms, signal) => new Promise((resolve, reject) => {
  const t = setTimeout(resolve, ms);
  signal?.addEventListener('abort', () => { clearTimeout(t); reject(signal.reason ?? new Error('aborted')); }, { once: true });
});
const num = (v, def, min, max) => { const n = Number(v); return Number.isFinite(n) ? Math.min(max, Math.max(min, Math.trunc(n))) : def; };

export function createProductSearch({ token = () => '', masterOf = null, fetch = globalThis.fetch, version = '', baseUrl = PRODUCT_SEARCH_URL, now = Date.now, sleep = defaultSleep, log = () => {}, timeouts = {} } = {}) {
  const base = new URL(baseUrl);
  const userAgent = `OpenKNX-Editor${version ? `/${version}` : ''} (catalog client)`;
  const searchTimeout = timeouts.search ?? SEARCH_TIMEOUT_MS;
  const fileTimeout = timeouts.file ?? FILE_TIMEOUT_MS;
  const hits = new Map();
  const results = new Map();

  const status = () => ({ tokenSet: !!token() });

  let makers = null;
  let makersRun = null;
  async function manufacturers() {
    if (makers) return { items: makers, source: 'master' };
    if (!makersRun) {
      makersRun = (async () => {
        let data = null;
        try { data = (await masterOf?.()) ?? null; } catch { data = null; }
        const list = data ? manufacturersOfMaster(Buffer.from(data).toString('utf8')) : [];
        if (list.length) makers = list;
      })().finally(() => { makersRun = null; });
    }
    await makersRun;
    return makers ? { items: makers, source: 'master' } : { items: [], source: 'none' };
  }

  async function request(url, { signal, timeoutMs, maxRetries = MAX_RETRIES }) {
    const bearer = token();
    if (!bearer) throw productSearchError('noToken', NO_TOKEN_TEXT);
    for (let attempt = 0; ; attempt++) {
      if (signal?.aborted) throw productSearchError('aborted', N_('Abgebrochen.'));
      const timeout = AbortSignal.timeout(timeoutMs);
      let res;
      try {
        res = await fetch(url, { method: 'GET', redirect: 'manual', signal: signal ? AbortSignal.any([signal, timeout]) : timeout, headers: { Authorization: `Bearer ${bearer}`, 'User-Agent': userAgent, Accept: 'application/json, */*', 'Accept-Encoding': 'gzip' } });
      } catch (e) {
        if (signal?.aborted) throw productSearchError('aborted', N_('Abgebrochen.'));
        if (timeout.aborted) throw productSearchError('timeout', N_('KNX Product Search Database antwortet nicht (Zeitüberschreitung).'));
        throw productSearchError('network', N_('KNX Product Search Database ist nicht erreichbar ({detail}).'), { detail: String(e?.cause?.code ?? e?.code ?? e?.message ?? e) });
      }
      const st = res.status;
      if (st === 401 || st === 403) {
        const body = await readJson(res);
        if (st === 403 && body?.code === 'BEARER_ROUTE_NOT_ALLOWED') throw productSearchError('bearerNotAllowed', N_('Dieser Abruf ist mit einem API-Token nicht erlaubt.'));
        throw productSearchError('unauthorized', N_('Token ungültig oder abgelaufen – bitte unter Einstellungen › Drittanbieter prüfen.'));
      }
      if (st === 404) { await drain(res); throw productSearchError('notFound', N_('Die Datei ist bei KNX Product Search Database nicht (mehr) vorhanden.')); }
      if (st === 429 || st >= 500) {
        const body = await readJson(res);
        if (st === 429 && body?.code === 'DOWNLOAD_DAILY_LIMIT') {
          const reset = resetOf(body.resetAt);
          throw productSearchError('dailyLimit', reset ? N_('Das Tageskontingent für Downloads bei KNX Product Search Database ist erschöpft (zurückgesetzt am {reset} UTC).') : N_('Das Tageskontingent für Downloads bei KNX Product Search Database ist erschöpft.'), reset ? { reset } : null);
        }
        if (attempt >= maxRetries) {
          throw st === 429 ? productSearchError('rateLimit', N_('KNX Product Search Database begrenzt gerade die Anfragen – bitte später erneut versuchen.'))
            : productSearchError('http', N_('KNX Product Search Database antwortete mit Fehler {status}.'), { status: st });
        }
        const wait = Math.min(MAX_WAIT_MS, retryAfterMs(res, body) ?? 2000 * (attempt + 1));
        log(`Wiederholung ${attempt + 1} nach ${st} in ${wait} ms`);
        try { await sleep(wait, signal); } catch { throw productSearchError('aborted', N_('Abgebrochen.')); }
        continue;
      }
      if (st < 200 || st >= 300) { await drain(res); throw productSearchError('http', N_('KNX Product Search Database antwortete mit Fehler {status}.'), { status: st }); }
      return res;
    }
  }

  async function search({ q = '', manufacturer, offset = 0, limit = PRODUCT_SEARCH_PAGE, signal } = {}) {
    if (!token()) throw productSearchError('noToken', NO_TOKEN_TEXT);
    const text = String(q ?? '').trim().slice(0, 300);
    const mi = typeof manufacturer === 'string' && /^[0-9A-Fa-f]{4}$/.test(manufacturer) ? manufacturer.toUpperCase() : '';
    const lim = num(limit, PRODUCT_SEARCH_PAGE, 1, PRODUCT_SEARCH_PAGE_MAX);
    const off = num(offset, 0, 0, 1_000_000);
    if (text.length < PRODUCT_SEARCH_SEARCH_MIN && !mi) return { total: 0, offset: off, limit: lim, next: off, items: [] };
    const full = [text, mi && `${MANUFACTURER_FILTER}${mi}`, PRODUCT_SEARCH_FILE_FILTER].filter(Boolean).join(' ');
    const key = `${full}\u0000${off}\u0000${lim}`;
    const t = now();
    const cached = results.get(key);
    if (cached && t - cached.at < RESULT_TTL_MS) return cached.value;
    const url = new URL('/api/files', base);
    url.searchParams.set('q', full);
    url.searchParams.set('offset', String(off));
    url.searchParams.set('limit', String(lim));
    const res = await request(url, { signal, timeoutMs: searchTimeout });
    let data;
    try { data = JSON.parse((await readCapped(res, MAX_JSON_BYTES)).toString('utf8')); } catch (e) { if (e instanceof ProductSearchError) throw e; throw productSearchError('format', FORMAT_TEXT); }
    if (!data || typeof data !== 'object' || !Array.isArray(data.files)) throw productSearchError('format', FORMAT_TEXT);
    const items = data.files.map(fileItem).filter(Boolean);
    for (const it of items) remember(it, t);
    const total = Number.isFinite(Number(data.total)) ? Number(data.total) : off + items.length;
    const value = { total, offset: off, limit: lim, next: off + data.files.length, items: items.map(publicItem) };
    results.set(key, { at: t, value });
    while (results.size > RESULT_MAX) results.delete(results.keys().next().value);
    return value;
  }

  let checked = null;
  async function check({ signal, force = false } = {}) {
    const bearer = token();
    if (!bearer) { checked = null; return { state: 'none' }; }
    const t = now();
    if (!force && checked && checked.forToken === bearer && t - checked.at < CHECK_TTL_MS) return checked.value;
    const url = new URL('/api/files', base);
    url.searchParams.set('q', `knx ${PRODUCT_SEARCH_FILE_FILTER}`);
    url.searchParams.set('offset', '0');
    url.searchParams.set('limit', '1');
    let value;
    try {
      const res = await request(url, { signal, timeoutMs: CHECK_TIMEOUT_MS, maxRetries: 0 });
      await drain(res);
      value = { state: 'active' };
    } catch (e) {
      if (!(e instanceof ProductSearchError)) throw e;
      if (e.code === 'aborted') throw e;
      if (e.code === 'unauthorized') value = { state: 'invalid' };
      else if (e.code === 'bearerNotAllowed') value = { state: 'active' };
      else if (e.code === 'dailyLimit') value = { state: 'limit', ...(e.params?.reset && { resetAt: e.params.reset }) };
      else value = { state: 'unreachable' };
    }
    if (value.state !== 'unreachable' && token() === bearer) checked = { at: t, forToken: bearer, value };
    return value;
  }

  function remember(it, t) {
    hits.delete(it.id);
    hits.set(it.id, { sha256: it.sha256, size: it.size, file: it.file, type: it.type, at: t });
    while (hits.size > HIT_MAX) hits.delete(hits.keys().next().value);
  }

  async function download({ id, signal } = {}) {
    if (!token()) throw productSearchError('noToken', NO_TOKEN_TEXT);
    const key = String(id ?? '');
    const hit = hits.get(key);
    if (!hit || now() - hit.at > HIT_TTL_MS) { hits.delete(key); throw productSearchError('notFound', N_('Der Eintrag stammt nicht aus einer aktuellen Suche – bitte die Suche wiederholen.')); }
    if (hit.size > MAX_FILE_BYTES) throw productSearchError('too-large', N_('Die Datei ist zu groß.'));
    const url = new URL(`/api/download?path=${encodeURIComponent(key)}`, base);
    const res = await request(url, { signal, timeoutMs: fileTimeout });
    const bytes = await readCapped(res, hit.size ? hit.size + 65536 : MAX_FILE_BYTES);
    const sha = crypto.createHash('sha256').update(bytes).digest('hex');
    if (sha !== hit.sha256) throw productSearchError('sha-mismatch', N_('Die geladene Datei stimmt nicht mit der Prüfsumme der Suche überein.'));
    return { bytes, fileName: hit.file, type: hit.type, sha256: sha };
  }

  return { status, check, manufacturers, search, download, ProductSearchError };
}

async function drain(res) { try { await res.arrayBuffer(); } catch { } }
async function readJson(res) { try { return JSON.parse(Buffer.from(await res.arrayBuffer()).toString('utf8')); } catch { return null; } }
function retryAfterMs(res, body) {
  const v = Number(res.headers.get('retry-after') ?? body?.retryAfter);
  return Number.isFinite(v) && v >= 0 ? v * 1000 : null;
}
function resetOf(resetAt) {
  const d = resetAt ? new Date(resetAt) : null;
  return d && Number.isFinite(d.getTime()) ? d.toISOString().replace('T', ' ').slice(0, 16) : '';
}
async function readCapped(res, max) {
  const len = Number(res.headers.get('content-length'));
  if (Number.isFinite(len) && len > max) { await drain(res); throw productSearchError('too-large', N_('Die Datei ist zu groß.')); }
  if (!res.body) return Buffer.alloc(0);
  const chunks = [];
  let n = 0;
  for await (const c of res.body) {
    n += c.length;
    if (n > max) { try { await res.body.cancel?.(); } catch { } throw productSearchError('too-large', N_('Die Datei ist zu groß.')); }
    chunks.push(c);
  }
  return Buffer.concat(chunks);
}

export { ProductSearchError };

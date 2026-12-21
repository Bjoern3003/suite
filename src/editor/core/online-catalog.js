import { N_ } from '../../shared/core/i18n.js';
import { ETS5_SCHEMA } from '../../shared/core/schema-caps.js';
import { etsVersion } from '../../shared/core/format.js';
import { compileOnline, onlineValue, entryMaker, entryMakerName } from '../../shared/core/online-search.js';
import { MAKER_OPENKNX, MAKER_PRIVATE } from '../../shared/core/meta.js';
import { createImportJobs } from '../../shared/core/import-jobs.js';

export function downloadVersion(schema) {
  const n = Number(schema);
  return schema !== null && schema !== undefined && schema !== '' && Number.isFinite(n) && n <= ETS5_SCHEMA ? '2.0' : '2.3';
}

export const OC_BASE = 'https://onlinecatalog.knx.org';
export const OC_PATHS = {
  markets: '/Download/MarketFile',
  manufacturers: '/Download/Manufacturers',
  index: (market, manufacturer) => `/Download/IndexForMarket/${market}/${manufacturer}`,
  download: (version) => `/Download/${version === '2.0' ? '2.0' : '2.3'}/DownloadProduct`,
};
export const DEFAULT_MARKET = '4dd6bb84-0eb7-4121-8c5c-40b5a0570fb6';
export const INDEX_FORMAT = 1;
export const MARKET_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const CATALOG_ID_RE = /^M-[0-9A-F]{4}_[A-Za-z0-9._-]{1,300}$/;
const MEDIUM = { 'MT-0': 'TP', 'MT-1': 'PL110', 'MT-2': 'RF', 'MT-5': 'IP' };
const PARALLEL = 6;
export const SEARCH_LIMIT = 500;

export class OnlineCatalogError extends Error {
  constructor(code, message, extra = {}) {
    super(message);
    this.code = code;
    Object.assign(this, extra);
  }
}

const decoder = new TextDecoder('utf-8');
export function textOf(bytes) {
  const s = typeof bytes === 'string' ? bytes : decoder.decode(bytes);
  return s.charCodeAt(0) === 0xfeff ? s.slice(1) : s;
}
export function parseJson(bytes) {
  try { return JSON.parse(textOf(bytes)); } catch { throw new OnlineCatalogError('format', N_('Unerwartete Antwort des Online-Katalogs.')); }
}

export function parseMarkets(data) {
  if (!data || !Array.isArray(data.Markets)) throw new OnlineCatalogError('format', N_('Unerwartete Antwort des Online-Katalogs.'));
  const markets = data.Markets.filter((m) => MARKET_RE.test(String(m?.Id ?? ''))).map((m) => ({
    id: String(m.Id).toLowerCase(),
    name: String(m.DefaultName ?? m.Id),
    names: Object.fromEntries((m.Translations ?? []).filter((x) => x?.Language && x?.Text).map((x) => [x.Language, String(x.Text)])),
  }));
  markets.sort((a, b) => a.name.localeCompare(b.name));
  return { version: Number(data.Version) || 0, markets };
}

export function parseManufacturers(xml) {
  const text = textOf(xml);
  if (!/ArrayOfunsignedShort/.test(text)) throw new OnlineCatalogError('format', N_('Unerwartete Antwort des Online-Katalogs.'));
  return [...new Set([...text.matchAll(/<unsignedShort>\s*(\d{1,5})\s*<\/unsignedShort>/g)].map((m) => Number(m[1])))].filter((n) => n > 0 && n < 65536);
}

export function textIn(texts, lang, fallback = '') {
  if (!texts) return fallback;
  if (lang && texts[lang]) return texts[lang];
  const main = String(lang ?? '').split('-')[0].toLowerCase();
  const near = main && Object.keys(texts).find((k) => k.split('-')[0].toLowerCase() === main);
  return (near && texts[near]) || fallback;
}

export function schemaOfVersion(v) {
  const m = /^(\d)\.(\d)$/.exec(String(v ?? '').trim());
  const n = m ? Number(m[1]) * 10 + Number(m[2]) : 0;
  return n >= 11 ? n : null;
}

export const VIRTUAL_MAKER = { openknx: MAKER_OPENKNX, private: MAKER_PRIVATE };
const virtualMaker = (key) => { const k = String(key ?? '').toLowerCase(); return Object.hasOwn(VIRTUAL_MAKER, k) ? VIRTUAL_MAKER[k] : undefined; };

const hex = (n, w) => Number(n).toString(16).toUpperCase().padStart(w, '0');

export function compactEntry(e, manufacturer = {}) {
  const ai = Array.isArray(e.ApplicationIdentifier) && e.ApplicationIdentifier.length >= 5 ? e.ApplicationIdentifier : null;
  const m = Number(manufacturer.id ?? e.ManufacturerId ?? (ai ? (ai[0] << 8) | ai[1] : 0)) || 0;
  const names = { '': String(e.ProductName ?? e.CatalogItemName ?? '') };
  const apps = { '': String(e.ApplicationProgramName ?? '') };
  for (const tr of e.Translations ?? []) {
    const x = tr?.Translation;
    if (!tr?.Language || !x) continue;
    if (x.ProductText || x.CatalogItemName) names[tr.Language] = String(x.ProductText || x.CatalogItemName);
    if (x.ApplicationProgramName) apps[tr.Language] = String(x.ApplicationProgramName);
  }
  if (e.ProductDefaultLanguage && !names[e.ProductDefaultLanguage]) names[e.ProductDefaultLanguage] = names[''];
  const langs = [...new Set([e.ProductDefaultLanguage, ...(e.Translations ?? []).map((x) => x?.Language)].filter(Boolean))];
  const mfr = ai ? (ai[0] << 8) | ai[1] : m;
  return {
    id: String(e.Id ?? ''),
    m,
    mn: String(manufacturer.name ?? e.ManufacturerName ?? ''),
    o: String(e.OrderNumber ?? ''),
    n: names,
    a: apps,
    app: ai && apps[''] ? `M-${hex(mfr, 4)}_${hex((ai[2] << 8) | ai[3], 4)}_${hex(ai[4], 2)}` : null,
    v: ai ? ai[4] : null,
    md: (e.MediumTypeIds ?? []).map((x) => MEDIUM[x] ?? String(x)),
    langs,
    rail: !!e.IsRailMounted,
    bus: Number(e.BusCurrent) || 0,
    sec: Number(e.SecurityInfo) > 0,
    plug: !!(e.NoDownloadWithoutPlugin || e.RequiresExternalSoftware),
    sl: !!e.SlReady,
    ...(schemaOfVersion(e.SchemaVersion) && { sc: schemaOfVersion(e.SchemaVersion) }),
  };
}

export function compactIndex(data) {
  if (!data || !Array.isArray(data.Entries)) throw new OnlineCatalogError('format', N_('Unerwartete Antwort des Online-Katalogs.'));
  const manufacturer = { id: Number(data.ManufacturerId) || 0, name: String(data.ManufacturerName ?? '') };
  return {
    ...manufacturer,
    version: Number(data.Version) || 0,
    entries: data.Entries.filter((e) => CATALOG_ID_RE.test(String(e?.Id ?? ''))).map((e) => compactEntry(e, manufacturer)),
  };
}

export function pickLanguage(entry, lang) {
  const langs = entry?.langs ?? [];
  if (!lang) return null;
  if (langs.includes(lang)) return lang;
  const main = lang.split('-')[0].toLowerCase();
  return langs.find((l) => l.split('-')[0].toLowerCase() === main) ?? null;
}

export function resultItem(e, lang) {
  return {
    id: e.id, manufacturer: entryMakerName(e), manufacturerId: e.m, name: textIn(e.n, lang, e.n['']), order: e.o,
    application: textIn(e.a, lang, e.a['']), app: e.app, version: e.v == null ? '' : etsVersion(e.v), versionNum: e.v,
    medium: e.md.join(','), langs: e.langs, lang: pickLanguage(e, lang), schema: e.sc ?? null, rail: e.rail, busCurrent: e.bus, secure: e.sec, plugin: e.plug, slReady: e.sl,
  };
}

export function searchEntries(entries, query, { lang, limit = SEARCH_LIMIT, manufacturer, app } = {}) {
  const q = typeof query === 'object' && query && typeof query.match === 'function' ? query : compileOnline(query);
  const mfr = manufacturerFilter(manufacturer);
  const appFilter = appBaseFilter(app);
  if (q.empty && !mfr && !appFilter) return { total: 0, items: [] };
  const hits = entries.filter((e) => (!mfr || mfr(e)) && (!appFilter || appFilter(e)) && (q.empty || q.match((k) => onlineValue(e, k))));
  hits.sort((a, b) => entryMakerName(a).localeCompare(entryMakerName(b)) || a.o.localeCompare(b.o) || (b.v ?? 0) - (a.v ?? 0));
  return { total: hits.length, items: hits.slice(0, Math.max(1, Math.min(limit, SEARCH_LIMIT))).map((e) => resultItem(e, lang)) };
}

function appBaseFilter(app) {
  if (typeof app !== 'string' || !/^M-[0-9A-F]{4}_[0-9A-F]{4}$/i.test(app)) return null;
  const prefix = `${app.toUpperCase()}_`;
  return (e) => typeof e.app === 'string' && e.app.toUpperCase().startsWith(prefix);
}

function manufacturerFilter(manufacturer) {
  const virtual = virtualMaker(manufacturer);
  if (virtual) return (e) => entryMaker(e) === virtual;
  const n = Number(manufacturer);
  return Number.isInteger(n) && n > 0 ? (e) => e.m === n && !entryMaker(e) : null;
}

export function productFileName(entry, lang) {
  const app = textIn(entry.a, lang, entry.a['']);
  const raw = [entry.mn, entry.o, app && `${app}${entry.v == null ? '' : ` ${etsVersion(entry.v)}`}`].filter(Boolean).join(' - ') || entry.id;
  return `${raw.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '_').replace(/\s+/g, ' ').trim().slice(0, 150)}.knxprod`;
}

export function readDownload(bytes, unzip) {
  let files;
  try { files = unzip(bytes); } catch { throw new OnlineCatalogError('format', N_('Unerwartete Antwort des Online-Katalogs.')); }
  const name = [...files.keys()].find((k) => /\.knxprod$/i.test(k));
  if (!name) throw new OnlineCatalogError('noProduct', N_('Der Online-Katalog hat keine Produktdatei geliefert.'));
  const map = files.get([...files.keys()].find((k) => /id-mapping\.xml$/i.test(k)) ?? '');
  const mapping = {};
  if (map) for (const m of textOf(map).matchAll(/<CatalogItem\s+Request="([^"]+)"\s+Response="([^"]+)"/g)) mapping[m[1]] = m[2];
  return { knxprod: files.get(name), mapping };
}

export function createOnlineCatalog({ fetch, store, unzip, headers = {}, base = OC_BASE, now = () => new Date().toISOString(), parallel = PARALLEL, guard }) {
  if (typeof fetch !== 'function' || !store || typeof unzip !== 'function') throw new Error('createOnlineCatalog: fetch, store und unzip nötig');
  const memo = new Map();

  async function request(path, init = {}, signal) {
    let res;
    try {
      res = await fetch(base + path, { ...init, headers: { ...headers, ...(init.headers ?? {}) }, signal });
    } catch (e) {
      if (signal?.aborted) throw e;
      throw new OnlineCatalogError('network', N_('Online-Katalog nicht erreichbar ({fehler}).'), { params: { fehler: String(e?.message ?? e) } });
    }
    if (!res.ok) throw new OnlineCatalogError('http', N_('Der Online-Katalog antwortet mit {status}.'), { status: res.status, params: { status: res.status } });
    return new Uint8Array(await res.arrayBuffer());
  }

  const checkMarket = (market) => {
    const m = String(market ?? '').toLowerCase();
    if (!MARKET_RE.test(m)) throw new OnlineCatalogError('notFound', N_('Unbekannter Markt.'));
    return m;
  };

  async function chosenMarket(market) {
    if (market) return checkMarket(market);
    const st = await store.get('state');
    return MARKET_RE.test(String(st?.market ?? '')) ? st.market : DEFAULT_MARKET;
  }

  async function loadIndex(market) {
    if (memo.has(market)) return memo.get(market);
    const idx = await store.get(`index:${market}`);
    const ok = idx?.format === INDEX_FORMAT && Array.isArray(idx.entries) ? idx : null;
    if (ok) { memo.clear(); memo.set(market, ok); }
    return ok;
  }

  function manufacturerList(idx) {
    const own = { openknx: 0, private: 0 };
    for (const e of idx?.entries ?? []) {
      const k = entryMaker(e);
      if (k) own[k === MAKER_OPENKNX ? 'openknx' : 'private']++;
    }
    const total = own.openknx + own.private;
    const list = (idx?.manufacturers ?? []).map(({ id, name, count }) => ({ id, name, count: id === 0xFA ? count - total : count }));
    for (const [id, name] of Object.entries(VIRTUAL_MAKER)) list.push({ id, name, count: own[id] });
    return list.filter((x) => x.count > 0).sort((a, b) => a.name.localeCompare(b.name) || String(a.id).localeCompare(String(b.id)));
  }

  async function status(market) {
    const m = await chosenMarket(market);
    if (market) await store.put('state', { market: m });
    const markets = await store.get('markets');
    const idx = await loadIndex(m);
    return {
      market: m,
      markets: (markets?.markets ?? []).map(({ id, name, names }) => ({ id, name, names })),
      fetchedAt: idx?.fetchedAt ?? null,
      count: idx?.entries.length ?? 0,
      manufacturers: idx?.manufacturers.length ?? 0,
      manufacturerList: manufacturerList(idx),
    };
  }

  async function refresh(market, { progress = () => {}, signal } = {}) {
    const m = await chosenMarket(market);
    progress({ step: 'markets', done: 0, total: 1 });
    const mk = parseMarkets(parseJson(await request(OC_PATHS.markets, {}, signal)));
    const list = parseManufacturers(await request(OC_PATHS.manufacturers, {}, signal));
    progress({ step: 'index', done: 0, total: list.length });
    const results = new Array(list.length);
    let next = 0;
    let done = 0;
    const worker = async () => {
      while (next < list.length) {
        const i = next++;
        signal?.throwIfAborted?.();
        results[i] = compactIndex(parseJson(await request(OC_PATHS.index(m, list[i]), {}, signal)));
        progress({ step: 'index', done: ++done, total: list.length });
      }
    };
    await Promise.all(Array.from({ length: Math.min(parallel, list.length) }, worker));
    signal?.throwIfAborted?.();
    const fetchedAt = now();
    const idx = {
      format: INDEX_FORMAT, market: m, fetchedAt,
      manufacturers: results.map((r) => ({ id: r.id, name: r.name, version: r.version, count: r.entries.length })),
      entries: results.flatMap((r) => r.entries),
    };
    progress({ step: 'save', done: 0, total: 1 });
    await store.put('markets', { ...mk, fetchedAt });
    await store.put(`index:${m}`, idx);
    await store.put('state', { market: m });
    memo.clear();
    memo.set(m, idx);
    return status(m);
  }

  async function search(market, query, { lang, limit, manufacturer, app } = {}) {
    const m = await chosenMarket(market);
    const idx = await loadIndex(m);
    if (!idx) return { total: 0, items: [], missing: true };
    const q = compileOnline(query);
    const run = () => searchEntries(idx.entries, q, { lang, limit, manufacturer, app });
    return guard && q.terms.some((x) => x.kind === 'regex' && x.re) ? guard(run) : run();
  }

  async function entryOf(market, id) {
    const idx = await loadIndex(await chosenMarket(market));
    if (!idx) throw new OnlineCatalogError('noIndex', N_('Der Index des Online-Katalogs fehlt – bitte zuerst aktualisieren.'));
    const e = idx.entries.find((x) => x.id === id);
    if (!e) throw new OnlineCatalogError('notFound', N_('Produkt nicht im Online-Katalog gefunden.'));
    return e;
  }

  async function download(market, id, lang, { signal } = {}) {
    if (!CATALOG_ID_RE.test(String(id ?? ''))) throw new OnlineCatalogError('notFound', N_('Produkt nicht im Online-Katalog gefunden.'));
    const e = await entryOf(market, id);
    const language = lang || e.langs[0] || 'en-US';
    const body = JSON.stringify({ CatalogIds: [id], LanguageIds: [language] });
    const zip = await request(OC_PATHS.download(downloadVersion(e.sc)), { method: 'POST', headers: { 'Content-Type': 'text/json' }, body }, signal);
    const { knxprod, mapping } = readDownload(zip, unzip);
    return { bytes: knxprod, name: productFileName(e, language), mapping, lang: language };
  }

  return { status, refresh, search, download, entryOf };
}

export const onlineCatalogErrorText = (e, t) => (e instanceof OnlineCatalogError ? t(e.message, e.params) : String(e?.message ?? e));

export function createOnlineCatalogRoutes(oc, { newId }) {
  const jobs = createImportJobs({ newId });
  const fail = (e, t) => {
    const code = e?.code ?? 'error';
    const status = code === 'notFound' ? 404 : code === 'noIndex' ? 409 : code === 'tooCostly' ? 422 : code === 'http' || code === 'network' || code === 'format' || code === 'noProduct' ? 502 : 500;
    return { status, json: { error: onlineCatalogErrorText(e, t), code: `onlineCatalog.${code}` } };
  };
  const jobOut = (job, t) => {
    const v = jobs.view(job);
    if (job.state === 'done') return { ...v, result: job.result };
    if (job.state === 'error') return { ...v, ...fail(job.error, t).json };
    return v;
  };

  async function handle({ method, path, query = {}, body = {}, t, window }) {
    if (path !== 'online-catalog' && !path.startsWith('online-catalog/')) return null;
    try {
      if (path === 'online-catalog' && method === 'GET') return { status: 200, json: await oc.status(query.market || undefined) };
      if (path === 'online-catalog/search' && method === 'GET') {
        const limit = Number(query.limit) || undefined;
        const manufacturer = virtualMaker(query.manufacturer) ? String(query.manufacturer).toLowerCase() : Number(query.manufacturer) || undefined;
        return { status: 200, json: await oc.search(query.market || undefined, String(query.q ?? ''), { lang: query.lang || undefined, limit, manufacturer, app: query.app || undefined }) };
      }
      if (path === 'online-catalog/download' && method === 'POST') {
        const r = await oc.download(body?.market || undefined, String(body?.id ?? ''), body?.lang ? String(body.lang) : undefined);
        return { status: 200, bytes: r.bytes, name: r.name, headers: { 'X-OpenKNX-Lang-Used': r.lang } };
      }
      if (path === 'online-catalog/refresh/jobs' && method === 'POST') {
        const market = body?.market ? String(body.market) : undefined;
        const tag = { scope: 'window', window: window ?? null, project: null, device: null, meta: { market: market ?? null } };
        const job = jobs.start(({ progress, signal }) => oc.refresh(market, { progress, signal }), { id: typeof body?.job === 'string' ? body.job : undefined, tag });
        return { status: 202, json: jobs.view(job) };
      }
      const m = /^online-catalog\/refresh\/jobs\/([^/]+)$/.exec(path);
      if (m) {
        const job = jobs.get(decodeURIComponent(m[1]));
        if (!job) return { status: 404, json: { error: t('Auftrag nicht gefunden.'), code: 'jobNotFound' } };
        if (method === 'GET') return { status: 200, json: jobOut(job, t) };
        if (method === 'DELETE') { jobs.cancel(job.id); return { status: job.state === 'running' ? 202 : 200, json: jobOut(job, t) }; }
        return { status: 405, json: { error: t('Methode nicht erlaubt.') } };
      }
      return { status: 404, json: { error: t('Nicht gefunden.') } };
    } catch (e) {
      return fail(e, t);
    }
  }

  return { handle, cancelAll: () => jobs.cancelAll(), jobs };
}

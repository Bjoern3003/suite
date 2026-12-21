import { ProductSearchError } from '../../core/product-search.js';

const STATUS = {
  noToken: 409, notFound: 404, unauthorized: 502, bearerNotAllowed: 502, dailyLimit: 429, rateLimit: 429, http: 502, network: 502, timeout: 504, format: 502,
  'too-large': 502, 'sha-mismatch': 502, aborted: 499,
};

export function productSearchFail(e, t) {
  if (e instanceof ProductSearchError) return { status: STATUS[e.code] ?? 502, json: { error: t(e.text, e.params ?? undefined), code: `productSearch.${e.code}` } };
  return { status: 500, json: { error: t('Interner Fehler: {detail}', { detail: String(e?.message ?? e) }), code: 'productSearch.error' } };
}

export function createProductSearchRoutes(service) {
  async function handle({ method, path, query = {}, body = {}, t, signal }) {
    if (path !== 'product-search' && !path.startsWith('product-search/')) return null;
    try {
      if (path === 'product-search' && method === 'GET') return { status: 200, json: service.status() };
      if (path === 'product-search/check' && method === 'GET') return { status: 200, json: await service.check({ signal, force: query.force === '1' }) };
      if (path === 'product-search/manufacturers' && method === 'GET') return { status: 200, json: await service.manufacturers() };
      if (path === 'product-search/search' && method === 'GET') {
        const r = await service.search({ q: String(query.q ?? ''), manufacturer: query.manufacturer ? String(query.manufacturer) : undefined, offset: query.offset, limit: query.limit, signal });
        return { status: 200, json: r };
      }
      if (path === 'product-search/download' && method === 'POST') {
        const r = await service.download({ id: String(body?.id ?? ''), signal });
        return { status: 200, bytes: r.bytes, name: r.fileName, headers: {} };
      }
      return { status: path.startsWith('product-search/') ? 404 : 405, json: { error: t('Nicht gefunden.') } };
    } catch (e) {
      return productSearchFail(e, t);
    }
  }
  return { handle };
}

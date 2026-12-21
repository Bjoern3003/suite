import { OpenKnxCatalogError } from '../store/openknx-catalog.js';
import { CatalogError } from '../../../shared/server/openknx-catalog/catalog-source.mjs';
import { AssetError } from '../../../shared/server/openknx-catalog/asset-cache.mjs';
import { ReleaseError } from '../../../shared/server/openknx-catalog/release-knxprod.js';
import { ZipError } from '../../../shared/server/openknx-catalog/zip-reader.mjs';

const STATUS = { notFound: 404, 'sha-mismatch': 502, 'download-failed': 502, timeout: 504, 'too-large': 502, 'bad-url': 502, 'not-zip': 502, 'no-xml': 502, 'bad-xml': 502, 'bad-baggages': 502, aborted: 499 };

export function openKnxCatalogFail(e, t) {
  if (e instanceof OpenKnxCatalogError || e instanceof AssetError || e instanceof ReleaseError || e instanceof CatalogError) {
    return { status: STATUS[e.code] ?? 502, json: { error: t(e.text, e.params ?? undefined), code: `openknxCatalog.${e.code}` } };
  }
  if (e instanceof ZipError) return { status: 502, json: { error: t('Das Release ist kein lesbares Zip ({detail})', { detail: e.code }), code: 'openknxCatalog.not-zip' } };
  return { status: 500, json: { error: t('Interner Fehler: {detail}', { detail: String(e?.message ?? e) }), code: 'openknxCatalog.error' } };
}

export function createOpenKnxCatalogRoutes(service) {
  async function handle({ method, path, body = {}, t, signal }) {
    if (path !== 'openknx-catalog' && !path.startsWith('openknx-catalog/')) return null;
    try {
      if (path === 'openknx-catalog' && method === 'GET') return { status: 200, json: service.list() };
      if (path === 'openknx-catalog/refresh' && method === 'POST') return { status: 200, json: await service.refresh({ force: body?.force === true }) };
      if (path === 'openknx-catalog/download' && method === 'POST') {
        const r = await service.build({ key: String(body?.key ?? ''), tag: String(body?.tag ?? ''), asset: String(body?.asset ?? ''), signal });
        const notes = r.warnings.map((w) => t(w.text, w.params ?? undefined));
        return { status: 200, bytes: r.bytes, name: r.fileName, headers: notes.length ? { 'X-OpenKNX-Warnings': Buffer.from(JSON.stringify(notes), 'utf8').toString('base64url') } : {} };
      }
      return { status: path.startsWith('openknx-catalog/') ? 404 : 405, json: { error: t('Nicht gefunden.') } };
    } catch (e) {
      return openKnxCatalogFail(e, t);
    }
  }
  return { handle };
}

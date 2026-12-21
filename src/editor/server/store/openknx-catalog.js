import fs from 'node:fs';
import path from 'node:path';
import { N_ } from '../../../shared/core/i18n.js';
import { dataLayout } from '../../../shared/repo/data-layout.mjs';
import { buildCatalog } from '../../../shared/core/openknx-catalog-model.js';
import { createCatalogSource } from '../../../shared/server/openknx-catalog/catalog-source.mjs';
import { createAssetCache, AssetError } from '../../../shared/server/openknx-catalog/asset-cache.mjs';
import { buildKnxprodFromRelease, knxprodNameOf } from '../../../shared/server/openknx-catalog/release-knxprod.js';

export class OpenKnxCatalogError extends Error {
  constructor(code, text, params = null) {
    super(params ? text.replace(/\{(\w+)\}/g, (_, k) => String(params[k] ?? '')) : text);
    this.name = 'OpenKnxCatalogError';
    this.code = code;
    this.text = text;
    this.params = params;
  }
}

const isZip = (a) => /\.zip$/i.test(a.name) && a.url;

export function createOpenKnxCatalog({ dataDir, fetch = globalThis.fetch, version = '', masterOf = null, log = () => {}, sourceOptions = {} } = {}) {
  if (!dataDir) throw new Error('createOpenKnxCatalog: dataDir fehlt');
  const userAgent = `OpenKNX-Editor${version ? `/${version}` : ''}`;
  let source = null;
  let assets = null;
  const parts = () => {
    if (!source) {
      const dir = dataLayout(dataDir).devices.catalog;
      source = createCatalogSource({ dir, fetchImpl: (...a) => fetch(...a), userAgent, log, ...sourceOptions });
      assets = createAssetCache({ dir: path.join(dir, 'assets'), fetchImpl: (...a) => fetch(...a), userAgent, log });
    }
    return { source, assets };
  };

  const modelOf = (state) => buildCatalog({ applications: state.applications, devices: state.devices, releases: state.releases });

  function itemsOf(state, model) {
    if (!state.applications && !state.releases) return [];
    const { assets: cache } = parts();
    const out = [];
    for (const app of model.apps) {
      for (const r of app.releases) {
        for (const a of r.assets.filter(isZip)) {
          out.push({
            id: `${app.key}|${r.tag}|${a.name}`, key: app.key, name: app.label, productName: app.productName, category: app.category, status: app.status, supersededBy: app.supersededBy, supersededByName: app.supersededBy ? model.labelOf(app.supersededBy) : null, appId: a.appId, appType: a.type, repository: app.repository, repoUrl: app.repoUrl, description: app.description ?? '',
            tag: r.tag, version: r.version ?? r.tag, prerelease: !!(a.prerelease ?? r.prerelease), publishedAt: r.publishedAt, releaseUrl: r.url, archived: !!app.archived,
            asset: { name: a.name, size: a.size, sha256: a.sha256 }, cached: cache.cached({ url: a.url, sha256: a.sha256 }),
          });
        }
      }
    }
    return out;
  }

  function view(state) {
    const now = parts().source.now;
    const model = modelOf(state);
    return {
      items: itemsOf(state, model), updatedAt: state.updatedAt, ageMs: state.updatedAt ? Math.max(0, now() - state.updatedAt) : null,
      source: state.source, refreshing: state.refreshing, error: state.error ? { code: state.error.code, text: state.error.text, params: state.error.params, source: state.error.source } : null,
      errors: state.errors, minIntervalMs: state.minIntervalMs,
    };
  }

  function find({ key, tag, asset }) {
    const { source: s } = parts();
    const state = s.state();
    const model = modelOf(state);
    const app = model.appOfKey(key);
    const rel = app?.releases.find((r) => r.tag === tag);
    const file = rel?.assets.filter(isZip).find((a) => a.name === asset);
    if (!file) throw new OpenKnxCatalogError('notFound', N_('Das Release wurde im OpenKNX-Katalog nicht gefunden.'));
    return { app, rel, file };
  }

  return {
    list: () => view(parts().source.state()),
    async refresh({ force = false } = {}) { return view(await parts().source.refresh({ force })); },
    async build({ key, tag, asset, signal, onProgress } = {}) {
      const { file } = find({ key, tag, asset });
      const { assets: cache } = parts();
      const loaded = await cache.load({ url: file.url, size: file.size, sha256: file.sha256, signal, onProgress });
      const built = await buildKnxprodFromRelease(loaded.buffer, { master: async (schema) => (await masterOf?.(schema))?.data ?? null });
      return { bytes: built.bytes, fileName: knxprodNameOf(file.name), warnings: built.warnings, masterKind: built.masterKind, schema: built.schema, verified: loaded.verified, cached: loaded.cached };
    },
    AssetError,
    dir: () => parts().source.dir,
    exists: () => fs.existsSync(parts().source.dir),
  };
}

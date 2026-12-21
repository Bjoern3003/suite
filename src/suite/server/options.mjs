import path from 'node:path';
import { parseAllowedHosts } from '../../shared/server/access/host-guard.js';

export function bundlePaths(dir) {
  return {
    root: dir,
    editorUi: path.join(dir, 'editor', 'public'),
    editorProbeWorker: path.join(dir, 'editor', 'knxprod-probe-worker.mjs'),
    devicesUi: path.join(dir, 'devices', 'public'),
    devicesReader: path.join(dir, 'devices', 'win-reader.cjs'),
    virtualUi: path.join(dir, 'virtual', 'public'),
    virtualWorker: path.join(dir, 'virtual', 'knxprod-worker.mjs'),
    virtualManifest: path.join(dir, 'virtual', 'products', 'manifest.json'),
  };
}

const insecureOf = (cfg) => cfg.passwordSource === 'insecure' || cfg.passwordSource === 'dev';

export function toolOptions(cfg, { name, data, secret, paths = null, sources = null, version, buildTime, shownVersion, env = {}, log = () => {} }) {
  const app = cfg.apps.find((a) => a.name === name);
  if (!app) throw new Error(`toolOptions: ${name} ist nicht eingeschaltet`);
  const dev = cfg.localMode === 'dev';
  const publicPort = cfg.port || null;
  const allowedHosts = parseAllowedHosts(app.hosts);
  const about = version || shownVersion ? { version, buildTime: buildTime ?? null, ...(shownVersion ? { shownVersion } : {}) } : null;
  const common = { gatewaySecret: secret, passwordByGateway: true, publicPort, allowedHosts, dev };
  if (name === 'editor') {
    return {
      ...common, dataDir: data,
      ui: sources ? { kind: 'source', root: sources.root } : { kind: 'build', dir: paths.editorUi },
      ...(paths ? { probeWorker: paths.editorProbeWorker } : {}),
      masterFetch: env.OPENKNX_MASTER_FETCH === 'off' ? null : globalThis.fetch,
      version, buildTime, ...(shownVersion ? { shownVersion } : {}), log,
    };
  }
  if (name === 'devices') {
    return {
      ...common, dataRoot: data, insecure: insecureOf(cfg),
      remote: !cfg.localMode,
      ...(paths ? { uiDir: paths.devicesUi, readerScript: paths.devicesReader } : {}),
      about,
    };
  }
  if (name === 'virtual') {
    return {
      ...common, dataRoot: data, insecure: insecureOf(cfg), isolated: Boolean(app.isolated),
      routing: app.routing ?? null, interfaceIp: app.interface ?? null,
      baseDir: sources ? sources.root : paths ? paths.root : data,
      ...(paths ? { uiDir: paths.virtualUi, knxprodWorker: paths.virtualWorker } : {}),
      about, env,
      extra: paths ? { defaultManifest: paths.virtualManifest } : {},
    };
  }
  throw new Error(`toolOptions: unbekanntes Werkzeug ${name}`);
}

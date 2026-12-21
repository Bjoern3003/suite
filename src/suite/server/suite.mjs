import path from 'node:path';
import { suiteConfig } from '../../shared/server/suite/config.js';
import { startGateway, newGatewaySecret } from '../../shared/server/suite/gateway.js';
import { createUpdateCheck, channelOf } from '../../shared/server/suite/update-check.js';
import { parseAllowedHosts } from '../../shared/server/access/host-guard.js';
import { dataLayout } from '../../shared/repo/data-layout.mjs';
import { ensureDataFormat } from '../../shared/server/data-version.js';
import { createEditorHandler } from '../../editor/server/handler.js';
import { createDevicesHandler } from '../../devices/bin/handler.mjs';
import { createVirtualHandler } from '../../virtual/bin/handler.mjs';
import { toolOptions, bundlePaths } from './options.mjs';

export const CLOSE_GRACE_MS = 28_000;
const FACTORIES = { editor: createEditorHandler, devices: createDevicesHandler, virtual: createVirtualHandler };

export const prefixed = (name, write) => (text) => { for (const l of String(text ?? '').split(/\r?\n/)) write(`[${name}] ${l}`); };

export async function startSuite({
  env = {}, data, local = null, dir = null, sources = null, port: portOpt, host: hostOpt, fallbackPort = false, signal = null, password: passwordOpt, version, buildTime, shownVersion, versionInfo = null, update = null,
  out = (t) => console.log(t), err = (t) => console.error(t), graceMs = CLOSE_GRACE_MS, factories = FACTORIES, extra = {}, options = {},
} = {}) {
  if (!data) throw new Error('startSuite: data fehlt');
  if (!sources && !dir) throw new Error('startSuite: dir fehlt (Ordner des Bündels)');
  const given = typeof passwordOpt === 'string' && passwordOpt !== '' ? { OPENKNX_PASSWORD: passwordOpt } : {};
  const cfg = suiteConfig({ ...env, ...given }, { data, local });
  if (portOpt !== undefined) cfg.port = portOpt;
  if (hostOpt) cfg.host = hostOpt;
  if (cfg.errors.length) throw Object.assign(new Error(cfg.errors.join('; ')), { code: 'SUITE_CONFIG', errors: cfg.errors });
  ensureDataFormat({ dataDir: data, version, log: err });
  const paths = sources ? null : bundlePaths(dir);
  const updateCheck = createUpdateCheck({ channel: channelOf(update?.channel, env), distribution: update?.distribution ?? '', current: update?.current ?? version ?? '', file: update && 'file' in update ? update.file : dataLayout(data).suite.updateCheck, ...(update?.fetchImpl ? { fetchImpl: update.fetchImpl } : {}), log: err });

  const tools = {};
  const entries = cfg.apps.map((app) => ({
    name: app.name, prefix: app.prefix, secret: newGatewaySecret(),
    handler: (req, res) => {
      const t = tools[app.name];
      if (!t?.ready()) { res.statusCode = 503; res.setHeader('Connection', 'close'); res.end(); return undefined; }
      return t.handler(req, res);
    },
    ready: () => Boolean(tools[app.name]?.ready()),
  }));
  const front = await startGateway({
    host: cfg.host, port: cfg.port, fallbackPort, apps: entries, password: cfg.password ?? '', throttle: cfg.passwordSource !== 'random', loginFirst: true,
    allowedProxies: cfg.allowedProxies, allowedPeers: cfg.peersCustom ? cfg.peers : null,
    startDir: sources?.startDir ?? path.join(dir, 'start'), versionInfo: versionInfo ?? (() => ({ version: shownVersion || version || null, hash: null })), updateCheck, updateInstall: update?.install ?? null, allowedHosts: parseAllowedHosts(env.OPENKNX_ALLOWED_HOSTS), log: err,
  });
  cfg.port = front.port;
  cfg.host = front.host;
  const closeTools = (ms) => closeAll(Object.values(tools), ms);
  const aborted = () => { if (signal?.aborted) throw Object.assign(new Error('startSuite: Start abgebrochen'), { code: 'ABORTED' }); };

  try {
    aborted();
    for (const [i, app] of cfg.apps.entries()) {
      const opts = { ...toolOptions(cfg, { name: app.name, data, secret: entries[i].secret, paths, sources, version, buildTime, shownVersion, env, log: prefixed(app.name, out) }), ...(options[app.name] ?? {}) };
      const extraOpts = { ...(opts.extra ?? {}), ...(extra[app.name] ?? {}) };
      tools[app.name] = factories[app.name]({ ...opts, ...(app.name === 'editor' ? {} : { out: prefixed(app.name, out), err: prefixed(app.name, err) }), extra: extraOpts });
      aborted();
    }
    for (const app of cfg.apps) { await tools[app.name].start(); aborted(); }
    updateCheck.start();
  } catch (e) {
    const soft = front.close();
    await closeTools(graceMs);
    front.closeAll();
    await soft;
    throw e;
  }

  let closing = null;
  const close = () => {
    closing ??= (async () => {
      updateCheck.stop();
      const soft = front.close();
      const code = await closeTools(graceMs);
      front.closeAll();
      await soft;
      return code;
    })();
    return closing;
  };
  return { server: front.server, port: front.port, host: cfg.host, cfg, gateway: front.gateway, tools, updateCheck, close };
}

async function closeAll(list, ms) {
  let timer;
  const all = Promise.all(list.map((t) => Promise.resolve().then(() => t.close()).then(() => true, () => false)));
  const late = new Promise((resolve) => { timer = setTimeout(() => resolve(null), ms); timer.unref?.(); });
  const r = await Promise.race([all, late]).finally(() => clearTimeout(timer));
  return r && r.every(Boolean) ? 0 : 1;
}

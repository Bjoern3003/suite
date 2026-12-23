
import { exportOperationJobs } from './routes/projects-lifecycle.js';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import express from 'express';
import multer from 'multer';
import { createCatalog } from './store/catalog.js';
import { attachmentHeader } from '../../shared/core/download.js';
import { routingSecuredBySearch, routingInterfaces, KNXIP_MULTICAST } from '../../shared/core/knxip.js';
import { createStateStore } from './store/state.js';
import { createProjects, StoreError } from './store/projects.js';
import { createSettingsStore } from './store/settings.js';
import { createSearchFolderStore } from './store/search-folders.js';
import { createI18n, uiLangOfHeaders, N_ } from '../../shared/core/i18n.js';
import { createProbePool } from './store/knxprod-probe.js';
import { createPrepareRunner } from './store/project-prepare-runner.js';
import { createHeavyGate } from './store/memory-budget.js';
import { catalogImportRoutes } from './routes/catalog-import.js';
import { createImportJobs } from '../../shared/core/import-jobs.js';
import { createOperations } from './operations.js';
import { operationRoutes } from './routes/operations.js';
import { pageCsp } from '../../shared/server/csp.js';
import { hostAllowed } from '../../shared/server/access/host-guard.js';
import { ONLINE_CAP_PATH } from './online-cap-path.js';
import { publicPrefix, publicProto, gatewayGuard } from './gateway.js';
import { GATEWAY_TRUST_PROXY } from '../../shared/server/access/gateway.js';
import { createDiscovery } from '../../shared/server/knxip/discovery.js';
import { diagnosticsRoutes } from './knxip/routes.js';
import { createConnectionStore, ConnectionError } from '../../shared/server/knxip/connections.js';
import { dataLayout } from '../../shared/repo/data-layout.mjs';
import { ensureDataFormat } from '../../shared/server/data-version.js';
import { createRoutingSecure } from './knxip/routing-secure.js';
import { openSecureTelegram } from './knxip/secure-monitor.js';
import { renameSync } from './fs-retry.js';
import { createMonitor } from '../../shared/server/knxip/monitor.js';
import { createToolsBusPool } from './knxip/group-buses.js';
import { createMonitorRegistry, TOOL_CHOICE_IDS } from './knxip/monitor-registry.js';
import { createBus, createRoutingSeen } from './knxip/bus.js';
import { createBusHub } from './knxip/bus-hub.js';
import { createUsbLearn } from './knxip/usb-learn.js';
import { createLocalMakerNames } from './knxip/local-maker-names.js';
import { createCloudConnect } from './knxip/cloud-socket.js';
import { createCloudTokens } from './knxip/cloud-tokens.js';
import { projectTargetKey, choiceTargetKey, monitorKeys, projectAutoKeys, choiceAutoKeys, openToolLink } from './knxip/tool-link.js';
import { scanLine } from '../../shared/core/line-scan.js';
import { parseLData } from '../../shared/core/scan-frames.js';
import { createInterfaceAddress } from './knxip/interface-address.js';
import { interfaceAddressRoutes } from './knxip/interface-address-routes.js';
import { createProjectConnections } from './knxip/project-connections.js';
import { createSecureAccess } from './knxip/secure-access.js';
import { createLastValues } from './knxip/last-values.js';
import { createLineScan } from './knxip/line-scan.js';
import { rfOnlineContextOf, rfLineScanOf } from './knxip/rf-online.js';
import { createDeviceBus } from './knxip/device-bus.js';
import { createDeviceService } from './knxip/device.js';
import { createInterfaceLast } from './knxip/interface-apdu-last.js';
import { createProgModeSearch } from './knxip/progmode.js';
import { createRouterEts } from './knxip/router-ets.js';
import { createOnlineService } from './knxip/online.js';
import { createProgramService } from './knxip/program.js';
import { createProgramQueue } from './knxip/program-queue.js';
import { createSymbolsWrite } from './knxip/symbols-write.js';
import { createCloudSend } from './knxip/cloud-send.js';
import { createGroupSendService } from './knxip/group-send.js';
import { sharedEventLog } from './knxip/connection-log.js';
import { createTelegramLog } from './knxip/telegram-log.js';
import { telegramLogRoutes } from './knxip/telegram-log-routes.js';
import { buildProgramTargets, afterDevice, localOfTarget } from './knxip/program-target.js';
import { writtenView } from './knxproj/loaded-image.js';
import { readInterfaceApdu } from '../../shared/server/knxip/interface-apdu.js';
import { createKeyringStore } from '../../shared/server/knx-secure/keyring-store.js';
import { createKeyringApi } from '../../shared/server/knx-secure/keyring-api.js';
import { keyringRoutes } from './keyring-routes.js';
import { createInterfaceSecure } from '../../shared/server/knx-secure/interface-secure.js';
import { hardwareProducts } from '../../shared/core/meta.js';
import { normalizeDiagnostics } from '../../shared/core/diagnostics-settings.js';
import { DEFAULT_IDLE_LOCK_MINUTES, idleLockMinutesOf } from '../../shared/core/idle-lock.js';
import { createLocalOnlyGuard } from './local-guard.js';
import { createNullOriginGuard } from './null-origin-guard.js';
import { createRequestTargetGuard } from './request-target.js';
import { createUploadStore } from './upload-store.js';
import { createEvents } from './events.js';
import { createApiGuard, parseAllowedHosts } from './api-guard.js';
import { createAuthGuard } from './auth-guard.js';
import { createServerOnlineCatalog } from './store/online-catalog.js';
import { scrubPaths, scrubParams } from '../../shared/server/path-scrub.js';
import { createOnlineCatalogRoutes } from '../core/online-catalog.js';
import { createOpenKnxCatalog } from './store/openknx-catalog.js';
import { createOpenKnxCatalogRoutes } from './routes/openknx-catalog.js';
import { createProductSearch } from './store/product-search.js';
import { createProductSearchRoutes } from './routes/product-search.js';
import { LAYOUT } from '../../shared/repo/layout.mjs';
import { createStaticFiles, LICENSES_FILE, LICENSES_TYPES } from '../../shared/server/static-files.js';
import { NO_CACHE, sendError, handle, windowOf } from './routes/kit.js';
import { productRoutes } from './routes/products.js';
import { masterRoutes } from './routes/master.js';
import { projectRoutes } from './routes/projects.js';
import { viewRoutes } from './routes/view.js';
import { createSupersede, deviceKey, sendSuperseded } from './routes/state-supersede.js';
import { createViewStore, VIEW_PREFIX } from '../../shared/server/view-store.js';
import { aboutVersion } from '../../shared/server/dev-version.js';
import { createMakerIconStore } from './store/maker-icons.js';
import { createMcpEndpoint, MCP_PATH } from './mcp/server.js';

export { NO_CACHE, CONTENT_HEADERS } from './routes/kit.js';
export { LOCK_FREE, EDIT_FREE, isEditFree } from './routes/projects-guard.js';
export const IMMUTABLE = 'public, max-age=31536000, immutable';
const HASHED_ASSET = /^\/[a-z0-9-]+?-[0-9a-f]{8}\.[a-z0-9]+$/i;

function sourceGuard(root) {
  const dirRe = (d) => new RegExp(`^${d.replace(/[\\^$.*+?()[\]{}|/]/g, '\\$&')}(?:/|$)`);
  const files = createStaticFiles({
    root, types: null, directories: true,
    allow: LAYOUT.browser.map((m) => `${m.dir}/`),
    deny: [/(?:^|\/)node_modules(?:\/|$)/, /\.md$/i, ...LAYOUT.browser.flatMap((m) => m.exclude).map(dirRe)],
  });
  return (req, res, next) => (files.resolve(`${req.baseUrl}${req.path}`) ? next() : res.status(404).end());
}

const WELL_FORMED_HOST = /^(?:[a-z0-9_-]+(?:\.[a-z0-9_-]+)*|\[[0-9a-f:.]+\])(?::\d{1,5})?$/i;
function pageCspFor(req, allowedHosts) {
  const behind = Boolean(req.app?.locals?.behindGateway);
  let host = '';
  try { host = String(behind ? req.headers.host ?? '' : req.host ?? ''); } catch { }
  const proto = publicProto(req);
  const ok = host && (allowedHosts.length ? hostAllowed(host, allowedHosts) : WELL_FORMED_HOST.test(host)) && /^https?$/.test(proto);
  return pageCsp('editor', ok ? { onlineEndpoint: `${proto}://${host.toLowerCase()}${publicPrefix(req)}${ONLINE_CAP_PATH}` } : {});
}

function serveSource(app, root, allowedHosts) {
  const editorPage = path.join(root, ...LAYOUT.apps.editor.page.split('/'));
  app.get(['/', '/index.html'], (req, res) => res.set({ 'Cache-Control': NO_CACHE, 'Content-Security-Policy': pageCspFor(req, allowedHosts) }).sendFile(path.basename(editorPage), { root: path.dirname(editorPage) }));
  const guard = sourceGuard(root);
  for (const mount of LAYOUT.browser) {
    app.use(`/${mount.dir}`, guard);
    app.use(`/${mount.dir}`, express.static(path.join(root, ...mount.dir.split('/')), { setHeaders: (res) => res.set('Cache-Control', NO_CACHE) }));
  }
  const licenses = createStaticFiles({ root, files: [LICENSES_FILE], fileTypes: LICENSES_TYPES, revalidate: true });
  app.get(`/${LICENSES_FILE}`, (req, res) => { if (!licenses.serve(req, res, req.path)) res.status(404).end(); });
  app.get(['/design', '/design/', '/design/index.html', '/styleguide', '/styleguide/', '/styleguide/index.html'], (req, res) => res.redirect(301, `${publicPrefix(req)}/${LAYOUT.apps.styleguide.dir}/`));
}

const clientStatus = (err) => { const st = err?.status ?? err?.statusCode; return Number.isInteger(st) && st >= 400 && st < 500 ? st : null; };

function serveBuild(app, dir, allowedHosts) {
  const index = path.join(dir, 'index.html');
  if (!fs.existsSync(index)) throw new Error(`Oberfläche fehlt: ${index}`);
  app.get(['/', '/index.html'], (req, res) => res.set({ 'Cache-Control': NO_CACHE, 'Content-Security-Policy': pageCspFor(req, allowedHosts) }).sendFile('index.html', { root: dir }));
  app.use('/assets', (req, res, next) => (HASHED_ASSET.test(req.path) ? next() : res.status(404).end()));
  app.use('/assets', express.static(path.join(dir, 'assets'), {
    index: false, redirect: false, fallthrough: false, setHeaders: (res) => res.set('Cache-Control', IMMUTABLE),
  }));
}

export const interfaceProbe = (endpoint, o) => readInterfaceApdu({ ip: endpoint.ip, port: endpoint.port, local: endpoint.local, nat: endpoint.nat, signal: o?.signal, ...(o?.secure && { secure: o.secure }), ...(o?.onEvent && { onEvent: o.onEvent }) });

export const UPLOAD_FILE_MAX = 500 * 1024 * 1024;
export const UPLOAD_FILES_MAX = 50;
export const UPLOAD_TOTAL_MAX = 1024 * 1024 * 1024;
export const MAX_IMPORTS = 2;

function limitedUpload(m, total = UPLOAD_TOTAL_MAX) {
  const wrap = (mw) => (req, res, next) => {
    const tooBig = () => res.status(413).json({ error: req.t(N_('Die hochgeladenen Dateien sind zusammen zu groß (höchstens 1 GiB je Anfrage).')) });
    if (Number(req.headers['content-length'] ?? 0) > total) return tooBig();
    let seen = 0;
    let aborted = false;
    mw(req, res, (e) => (aborted ? undefined : next(e)));
    req.on('data', (c) => {
      seen += c.length;
      if (seen > total && !aborted) { aborted = true; tooBig(); req.destroy(); }
    });
  };
  return { single: (name) => wrap(m.single(name)), array: (name, max) => wrap(m.array(name, max)) };
}

export function createServer({ dataDir, ui = { kind: 'none' }, discovery = createDiscovery(), localOnly = false, throttle = true, allowedHosts = parseAllowedHosts(), about = {}, dev = false, onlineFetch = globalThis.fetch, openknxFetch = onlineFetch, productSearchFetch = onlineFetch, productSearchBaseUrl, productSearchSleep, onlineSearchTimeoutMs, password = '', authNow, trustProxy = false, behindGateway = false, publicPort = '', gatewaySecret = '', passwordByGateway = false, masterFetch = process.env.OPENKNX_MASTER_FETCH === 'off' ? null : globalThis.fetch, kdf, timing, makerIconsFetch = onlineFetch, makerIconsUrl, closeNow, editLockNow, calcSpawn, usb = null, probeWorker, probePoolSize, probeTimeoutMs, log = null }) {
  ensureDataFormat({ dataDir, version: about.version, log: (m) => (log ?? console.warn)(m) });
  const stateStore = createStateStore({ dataDir });
  const catalog = createCatalog({ dataDir, stateStore, metaRunner: (items, o) => probePool.meta(items, o) });
  const settings = createSettingsStore({ dataDir });
  let telegramLogOn = settings.getSettings().telegramLog === true;
  const maxWay = () => connections.wayCap();
  const telegramLog = createTelegramLog({
    file: dataLayout(dataDir).editor.telegramLog,
    enabled: () => telegramLogOn,
    info: () => ({ version: about.version || 'Entwicklerversion', buildTime: about.buildTime ?? null, platform: `${process.platform} ${os.release()} ${process.arch}`, node: process.version }),
    warn: (m) => console.warn(m),
    ...(timing?.stall ?? {}),
  });
  const searchFolders = createSearchFolderStore({ dataDir });
  const heavyGate = createHeavyGate();
  const prepareRunner = createPrepareRunner({ gate: heavyGate, ...(probeWorker && { workerFile: probeWorker }) });
  const projects = createProjects({ dataDir, heavyGate, prepareRunner, catalog, backup: () => settings.getSettingsStrict().backup, masterFetch, kdf, calcSpawn, ...(probeWorker && { liftWorker: probeWorker }), ...(editLockNow && { now: editLockNow }), ...(closeNow && { closeNow }), memoryValve: process.env.VITEST || process.env.OPENKNX_MEMORY_VALVE === '0' ? null : {} });
  const importJobs = createImportJobs({ newId: () => crypto.randomBytes(12).toString('base64url') });
  projects.registerMemoryReleaser(() => importJobs.release());
  const serverId = crypto.randomBytes(9).toString('base64url');
  const operations = createOperations();
  const passwordJobs = createImportJobs({ newId: () => crypto.randomBytes(12).toString('base64url') });
  const restoreJobs = createImportJobs({ newId: () => crypto.randomBytes(12).toString('base64url') });
  const upgradeJobs = createImportJobs({ newId: () => crypto.randomBytes(12).toString('base64url') });
  const exportJobs = createImportJobs({ newId: () => crypto.randomBytes(12).toString('base64url') });
  const prepareJobs = createImportJobs({ newId: () => crypto.randomBytes(12).toString('base64url') });
  const appCheckJobs = createImportJobs({ newId: () => crypto.randomBytes(12).toString('base64url') });
  const appChangeJobs = createImportJobs({ newId: () => crypto.randomBytes(12).toString('base64url') });
  {
    const enc = encodeURIComponent;
    const prjPfad = (art) => (j) => `projects/${enc(j.tag.project)}/${art}/jobs/${enc(j.id)}`;
    const devPfad = (rest) => (j) => `projects/${enc(j.tag.project)}/devices/${enc(j.tag.device)}/${rest}/${enc(j.id)}`;
    operations.register('import', importJobs, { path: (j) => `projects/import/jobs/${enc(j.id)}` });
    operations.register('export', exportOperationJobs(exportJobs), { path: (j) => `projects/${enc(j.tag.project)}/${enc(j.tag.meta?.purpose === 'share' ? 'share' : 'export')}/jobs/${enc(j.id)}` });
    operations.register('password', passwordJobs, { path: prjPfad('password') });
    operations.register('restore', restoreJobs, { path: prjPfad('restore') });
    operations.register('upgrade', upgradeJobs, { path: prjPfad('upgrade') });
    operations.register('prepare', prepareJobs, { path: prjPfad('prepare') });
    operations.register('appCheck', appCheckJobs, { path: devPfad('application/check/jobs') });
    operations.register('appChange', appChangeJobs, { path: devPfad('application/jobs') });
  }
  const { getState, putState, removeStates } = stateStore;

  const app = express();
  app.locals.behindGateway = Boolean(behindGateway);
  if (behindGateway) app.use(gatewayGuard(gatewaySecret));
  app.use(createRequestTargetGuard());
  app.use(createNullOriginGuard());
  if (localOnly) app.use(createLocalOnlyGuard());
  const upload = limitedUpload(multer({ storage: multer.memoryStorage(), limits: { fileSize: UPLOAD_FILE_MAX, files: UPLOAD_FILES_MAX } }));
  const uploadStore = createUploadStore({ dir: dataLayout(dataDir).editor.uploads, log: (m) => console.warn(m) });
  app.locals.sweepStale = () => { projects.removeStaleStages({ all: true, log: (m) => console.warn(m) }); uploadStore.sweep(); exportFiles.sweep(); };
  const exportFiles = createUploadStore({ dir: dataLayout(dataDir).editor.exports, log: (m) => console.warn(m) });
  const diskUpload = limitedUpload(multer({ storage: uploadStore.storage, limits: { fileSize: UPLOAD_FILE_MAX, files: UPLOAD_FILES_MAX } }));
  let runningImports = 0;

  if (ui.kind === 'build') serveBuild(app, ui.dir, allowedHosts);
  else if (ui.kind === 'source') {
    if (!ui.root) throw new Error("ui.kind 'source' braucht ui.root (Wurzel des Repos), z. B. aus repoRoot() in src/editor/server/index.js");
    serveSource(app, ui.root, allowedHosts);
  } else if (ui.kind !== 'none') throw new Error(`Unbekannte Oberflächenquelle: ${ui.kind}`);

  const scrubRoots = [dataDir];
  app.use(['/api', MCP_PATH], (req, res, next) => {
    const { t, tn, lang } = createI18n(uiLangOfHeaders((h) => req.get(h)));
    req.uiLang = lang;
    const tScrubbed = (text, params) => t(text, scrubParams(params, scrubRoots));
    tScrubbed.locale = t.locale;
    req.t = tScrubbed;
    req.scrub = (text) => scrubPaths(text, scrubRoots);
    req.tn = tn;
    next();
  });
  app.use(['/api', MCP_PATH], createApiGuard({ allowedHosts, ...(behindGateway && publicPort !== null ? { ownPort: publicPort } : {}) }));
  if (behindGateway) app.set('trust proxy', GATEWAY_TRUST_PROXY);
  else if (password && !localOnly && trustProxy) app.set('trust proxy', trustProxy);
  const auth = createAuthGuard({ password, now: authNow, throttle, ...(behindGateway && { gatewaySecret, passwordByGateway }) });
  app.locals.auth = auth;
  app.use(['/api', MCP_PATH], auth.middleware);

  app.get('/api/catalog', (req, res) => res.json(catalog.listProducts()));

  const probePool = createProbePool({ gate: heavyGate, workDir: path.join(dataLayout(dataDir).editor.work, 'probe'), ...(probeWorker && { workerFile: probeWorker }), ...(probePoolSize && { size: probePoolSize }), ...(probeTimeoutMs && { timeoutMs: probeTimeoutMs }) });
  const catalogImport = catalogImportRoutes(app, { catalog, projects, upload, uploadStore, operations, probePool, newId: () => crypto.randomBytes(12).toString('base64url'), serverId });

  app.get('/api/catalog/:pid/hardware', (req, res) => {
    const parsed = catalog.getProduct(req.params.pid);
    if (!parsed) return res.status(404).json({ error: req.t('Produkt oder Applikation nicht im Katalog.') });
    try { res.json(hardwareProducts(parsed.zip, String(req.query.appId ?? ''))); } catch { res.json([]); }
  });

  app.get('/api/catalog/:pid/file', (req, res) => {
    const entry = catalog.getEntry(req.params.pid);
    const buffer = entry && catalog.getFile(entry.id);
    if (!buffer) return res.status(404).json({ error: req.t('Produkt nicht im Katalog.') });
    res.set({ 'Content-Type': 'application/octet-stream', 'Content-Disposition': attachmentHeader(entry.file), 'Cache-Control': 'no-store' });
    res.send(buffer);
  });

  app.delete('/api/catalog/:pid', handle((req, res) => {
    const ok = catalog.removeProduct(req.params.pid);
    if (ok) removeStates(req.params.pid);
    res.sendStatus(ok ? 204 : 404);
  }));

  const makerIcons = createMakerIconStore({ dataDir, fetch: makerIconsFetch, ...(makerIconsUrl && { url: makerIconsUrl }) });
  app.get('/api/maker-icons', (req, res) => res.json({ icons: makerIcons.list() }));
  app.post('/api/maker-icons/sync', async (req, res) => {
    try { res.json(await makerIcons.sync()); } catch (e) { sendError(req, res, e); }
  });
  app.get('/api/maker-icons/:id', (req, res) => {
    const data = makerIcons.get(req.params.id);
    if (!data) return res.status(404).json({ error: req.t('Herstellersymbol nicht gefunden.') });
    res.set({ 'Content-Type': 'image/png', 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'private, max-age=86400' }).send(data);
  });

  const onlineCatalog = createOnlineCatalogRoutes(createServerOnlineCatalog({ dataDir, fetch: onlineFetch, ...(onlineSearchTimeoutMs && { searchTimeoutMs: onlineSearchTimeoutMs }) }),
    { newId: () => crypto.randomBytes(12).toString('base64url') });
  app.use('/api/online-catalog', express.json({ limit: '64kb', type: 'application/json' }), async (req, res) => {
    const sub = req.path.replace(/\/+$/, '');
    const r = await onlineCatalog.handle({ method: req.method, path: `online-catalog${sub}`, query: req.query, body: req.body, t: req.t, window: windowOf(req) });
    if (!r) return res.sendStatus(404);
    if (r.bytes) {
      res.set({ 'Content-Type': 'application/octet-stream', 'Content-Disposition': attachmentHeader(r.name), 'Cache-Control': 'no-store', ...r.headers });
      return res.send(Buffer.from(r.bytes.buffer, r.bytes.byteOffset, r.bytes.byteLength));
    }
    res.status(r.status).json(r.json);
  });

  {
    operations.register('onlineIndex', onlineCatalog.jobs, { path: (j) => `online-catalog/refresh/jobs/${encodeURIComponent(j.id)}` });
  }

  const openknxMaster = projects.masterSource;
  const openknxCatalog = createOpenKnxCatalog({ dataDir, fetch: openknxFetch, version: about?.version ?? '', masterOf: async (schema) => (await openknxMaster.official(schema)).master, log: (line) => console.error(`OpenKNX-Katalog: ${line}`) });
  const openknxRoutes = createOpenKnxCatalogRoutes(openknxCatalog);
  app.use('/api/openknx-catalog', express.json({ limit: '4kb', type: 'application/json' }), async (req, res) => {
    const ac = new AbortController();
    res.on('close', () => { if (!res.writableFinished) ac.abort(); });
    const sub = req.path.replace(/\/+$/, '');
    const r = await openknxRoutes.handle({ method: req.method, path: `openknx-catalog${sub}`, body: req.body, t: req.t, signal: ac.signal });
    if (!r) return res.sendStatus(404);
    if (r.bytes) {
      res.set({ 'Content-Type': 'application/octet-stream', 'Content-Disposition': attachmentHeader(r.name), 'Cache-Control': 'no-store', ...r.headers });
      return res.send(r.bytes);
    }
    res.status(r.status).json(r.json);
  });

  const productSearch = createProductSearch({ masterOf: async () => (await openknxMaster.official(23)).master?.data ?? null, fetch: productSearchFetch, token: () => settings.productSearchToken(), version: about?.version ?? '', ...(productSearchBaseUrl && { baseUrl: productSearchBaseUrl }), ...(productSearchSleep && { sleep: productSearchSleep }), log: (line) => console.error(`KNX Product Search Database: ${line}`) });
  const productSearchRoutes = createProductSearchRoutes(productSearch);
  app.use('/api/product-search', express.json({ limit: '4kb', type: 'application/json' }), async (req, res) => {
    const ac = new AbortController();
    res.on('close', () => { if (!res.writableFinished) ac.abort(); });
    const sub = req.path.replace(/\/+$/, '');
    const r = await productSearchRoutes.handle({ method: req.method, path: `product-search${sub}`, query: req.query, body: req.body, t: req.t, signal: ac.signal });
    if (!r) return res.sendStatus(404);
    if (r.bytes) {
      res.set({ 'Content-Type': 'application/octet-stream', 'Content-Disposition': attachmentHeader(r.name), 'Cache-Control': 'no-store', ...r.headers });
      return res.send(r.bytes);
    }
    res.status(r.status).json(r.json);
  });

  app.get('/api/state/:pid/:appId', (req, res) => {
    try { res.json(getState(req.params.pid, req.params.appId) ?? {}); } catch (e) {
      if (e instanceof StoreError && e.status === 409) return res.status(409).json({ error: e.translate(req.t), ...e.extra });
      throw e;
    }
  });

  const lateState = createSupersede();
  app.put('/api/state/:pid/:appId', express.json({ limit: '20mb', type: 'application/json' }), (req, res) => {
    if (!catalog.getEntry(req.params.pid)) return res.status(404).json({ error: req.t('Produkt nicht im Katalog.') });
    const stateKey = deviceKey(req.params.pid, req.params.appId);
    if (lateState.isLate(stateKey, req)) return sendSuperseded(req, res);
    try {
      const saved = putState(req.params.pid, req.params.appId, req.body ?? {}, { base: req.get('X-OpenKNX-Base') ?? undefined });
      lateState.retire(stateKey, req);
      res.json({ savedAt: saved.savedAt, ...(saved.changedAt ? { changedAt: saved.changedAt } : {}) });
    } catch (e) {
      if (e instanceof StoreError && e.status === 409) return res.status(409).json({ error: e.translate(req.t), ...e.extra });
      res.status(400).json({ error: e instanceof StoreError ? e.translate(req.t) : req.scrub(e.message) });
    }
  });

  const boot = crypto.randomUUID();
  app.locals.boot = boot;
  app.get('/api/about', (req, res) => {
    const rebuild = catalog.rebuildStatus();
    res.json({ ...aboutVersion(about.version, about.devHash, about.shownVersion), buildTime: about.buildTime ?? null, boot, dev: !!dev, suite: behindGateway === true, ...(rebuild.total && { catalogRebuild: rebuild }) });
  });
  const events = createEvents({ boot, dev });
  app.locals.events = events;
  app.get('/api/events', (req, res) => events.route(req, res));
  app.locals.operations = operations;
  operationRoutes(app, { operations, serverId });

  const settingsJson = express.json({ limit: '64kb', type: 'application/json' });
  app.get('/api/settings', handle((req, res) => res.json(settings.getSettings())));
  app.patch('/api/settings', settingsJson, handle((req, res) => {
    const next = settings.updateSettings(req.body);
    applyDiagnostics();
    res.json(next);
  }));

  app.get('/api/apdu-max', handle((req, res) => res.json({ apduMax: connections.apduMax() })));
  app.put('/api/apdu-max', settingsJson, (req, res) => {
    try { res.json({ apduMax: connections.setApduMax(req.body?.apduMax) }); } catch (e) {
      if (e instanceof ConnectionError) return res.status(e.status).json({ error: e.translate(req.t) });
      return sendError(req, res, e);
    }
  });

  const viewStore = createViewStore(dataLayout(dataDir).editor.view, { prefix: VIEW_PREFIX, rename: (from, to) => renameSync(from, to, { maxMs: 300, log: () => {} }), log: (m) => console.warn(m) });
  app.locals.viewStore = viewStore;
  viewRoutes(app, { store: viewStore, onChange: (c) => events.send('view', c) });

  app.get('/api/search-folders', handle((req, res) => res.json(searchFolders.list())));
  app.post('/api/search-folders', settingsJson, handle((req, res) => res.status(201).json(searchFolders.add(req.body))));
  app.put('/api/search-folders/:id', settingsJson, handle((req, res) => res.json(searchFolders.update(req.params.id, req.body))));
  app.delete('/api/search-folders/:id', handle((req, res) => res.json(searchFolders.remove(req.params.id))));

  const withPar = (models, par) => ({ ...models, files: models.files + par.files, bytes: models.bytes + par.bytes });
  app.get('/api/model-cache', handle((req, res) => res.json(withPar(projects.modelDisk.usage(), projects.parCache.usage()))));
  app.delete('/api/model-cache', handle((req, res) => res.json(withPar(projects.modelDisk.clear(), projects.parCache.clear()))));

  masterRoutes(app, { source: projects.masterSource });

  const connections = createConnectionStore({ file: dataLayout(dataDir).shared.connections, bak: dataLayout(dataDir).shared.connectionsBak, legacyFile: dataLayout(dataDir).editor.settings, legacyBak: dataLayout(dataDir).editor.settingsBak, rename: renameSync });
  app.locals.maxWay = maxWay;
  const projectConnections = createProjectConnections({ onForget: (prj) => { monitor.forgetProject?.(prj); monitorKeyCache.delete(prj); if (lastValues.selected() === prj) lastValues.select(null); for (const b of monitors?.all?.() ?? []) b.dropProject?.(prj); app.locals.testRuns?.stopProject(prj); } });
  const monitor = createMonitor({ discovery, connections, ignoreSavedChoice: true, ...(Number.isFinite(timing?.monitor?.deadMs) && { deadMs: timing.monitor.deadMs }) });
  app.locals.monitor = monitor;
  app.locals.projectConnections = projectConnections;
  monitor.setProjectChoices(() => projectConnections.choices());
  monitor.setMonitorCloud(projectConnections.monitorCloud);
  monitor.setUsb(usb?.list);
  const keyring = createKeyringStore({ file: dataLayout(dataDir).shared.keyring, bak: dataLayout(dataDir).shared.keyringBak, lock: dataLayout(dataDir).shared.keyringLock, damaged: dataLayout(dataDir).shared.keyringDamaged, rename: renameSync });
  app.locals.keyring = keyring;
  keyringRoutes(app, createKeyringApi(keyring));
  const secureAccess = createSecureAccess({ dataDir, keyring, projectAccess: (serial, opts) => projects.interfaceAccessOfAsync(serial, opts) });
  setTimeout(() => { projects.warmInterfaceAccess().catch(() => {}); }, 2000).unref?.();
  const maxTelegrams = () => normalizeDiagnostics(settings.getSettings().diagnostics).maxTelegrams;
  const routingSeen = createRoutingSeen({ fixed: (key) => connections.routingOwn('editor', key) });
  const lastValues = createLastValues();
  let diagProject = null;
  const fixedOf = (prj) => (typeof prj === 'string' && prj ? projects.backboneConnection(prj) : null);
  const multicastOf = (prj) => (typeof prj === 'string' && prj ? projects.backboneMulticast(prj) ?? KNXIP_MULTICAST : null);
  const multicastMemo = { prj: null, group: null, at: 0 };
  const diagMulticast = () => {
    const prj = lastValues.selected() ?? diagProject;
    if (multicastMemo.prj !== prj || Date.now() - multicastMemo.at > 2000) { multicastMemo.prj = prj; multicastMemo.group = multicastOf(prj); multicastMemo.at = Date.now(); }
    return multicastMemo.group;
  };
  const reservedOf = (prj) => { if (typeof prj === 'string' && prj) diagProject = prj; return diagProject ? projects.backboneAddresses(diagProject) : null; };
  const securedCard = (tg) => {
    const res = monitor.state()?.result;
    const iface = (res?.interfaces ?? []).find((i) => `routing:${i.name}` === tg?.key);
    return !!iface && routingSecuredBySearch(res, iface, tg?.group ?? null);
  };
  const routingSecure = createRoutingSecure({ projects, keyring, projectOf: () => lastValues.selected() ?? diagProject, secured: securedCard, log: (m) => console.warn(m) });
  const monitorKeyCache = new Map();
  const monitorKeysOfProject = (project = null, { exact = false } = {}) => {
    const id = (typeof project === 'string' && project ? project : null) ?? (exact ? null : lastValues.selected());
    if (!id) return null;
    const hit = monitorKeyCache.get(id);
    if (hit && Date.now() - hit.at <= 2000) return hit.keys;
    for (const [k, v] of monitorKeyCache) if (Date.now() - v.at > 2000) monitorKeyCache.delete(k);
    const keys = projects.monitorKeys(id);
    monitorKeyCache.set(id, { at: Date.now(), keys });
    return keys;
  };
  const cloudTokens = createCloudTokens();
  const hub = createBusHub({ timing: timing?.bus, cloudConnect: createCloudConnect({ toolKey: projects.cloudToolKey, tokens: cloudTokens }), openUsb: usb?.open ?? null, usbMakerName: createLocalMakerNames(projects.masterSource), routingSeen, routingKey: (tg) => routingSecure.key(tg), routingConfirmed: (id) => routingSecure.confirmed(id), telegramLog, log, secureAccess: (tg) => (tg.cloud ? projects.cloudTunnelAccess(tg.project, tg.serial) : secureAccess.resolve(tg)) });
  const tunnelProbe = (tg) => hub.probe(tg);
  let monitors = null;
  const openForProject = (id, t) => {
    try {
      const keys = monitorKeysOfProject(id, { exact: true });
      if (!keys) return null;
      const r = openSecureTelegram(t, keys);
      return r.secure?.status === 'ok' && r.secure.kind === 'data' ? r : null;
    } catch {
      monitorKeyCache.set(id, { at: Date.now(), keys: null });
      return null;
    }
  };
  const groupValueOf = (inst) => (t, dir) => {
    if (!(monitors?.countsValues(inst) ?? true)) return;
    const prj = inst.cloudProject();
    if (!prj) lastValues.record(t, dir, openForProject, monitors?.boundProjects(inst) ?? [inst.boundProjectId?.()].filter(Boolean)); else lastValues.receive(prj, t, dir, openForProject);
  };
  const bus = createBus({ monitor, onGroupValue: (t, dir) => groupValueOf(bus)(t, dir), capacity: maxTelegrams(), ...monitorKeys('group'), routingSeen, routingKey: (tg) => routingSecure.key(tg), routingGroup: diagMulticast, routingConfirmed: (id) => routingSecure.confirmed(id), routingMissing: (tg) => routingSecure.missingFor(tg), reserved: (prj) => reservedOf(prj), telegramLog, log, timing: timing?.bus, secureAccess: secureAccess.resolve, hub, secureKeys: monitorKeysOfProject, probe: tunnelProbe });
  const busmonitor = createBus({ monitor, mode: 'busmon', capacity: maxTelegrams(), ...monitorKeys('busmon'), routingSeen, routingKey: (tg) => routingSecure.key(tg), routingGroup: diagMulticast, routingConfirmed: (id) => routingSecure.confirmed(id), routingMissing: (tg) => routingSecure.missingFor(tg), log, timing: timing?.bus, secureAccess: secureAccess.resolve, hub, secureKeys: monitorKeysOfProject, probe: tunnelProbe });
  const toolOptions = { monitor, capacity: 1000, holder: 'tools', routingSeen, routingKey: (tg) => routingSecure.key(tg), routingConfirmed: (id) => routingSecure.confirmed(id), routingMissing: (tg) => routingSecure.missingFor(tg), reserved: (prj) => reservedOf(prj), telegramLog, log, timing: timing?.bus, secureAccess: secureAccess.resolve, hub, probe: tunnelProbe };
  const makeToolBus = (targetKey, name, group = null, autoKeys = null) => createBus({ ...toolOptions, lane: name, targetKey, autoKeys, routingGroup: group ? () => group : diagMulticast });
  const createLane = (targetKey, name, autoKeys = null) => {
    const lane = { bus: makeToolBus(targetKey, name, null, autoKeys) };
    lane.pool = createToolsBusPool({ toolBus: lane.bus, diagGroup: diagMulticast, defaultGroup: KNXIP_MULTICAST, create: (g) => makeToolBus(targetKey, name, g, autoKeys) });
    lane.pick = (key = null, forIa = null) => lane.pool.pick(key, forIa);
    lane.buses = () => [lane.bus, ...lane.pool.all()];
    return lane;
  };
  let avoidFor = () => [];
  const lanes = {
    program: createLane(projectTargetKey, 'Programmieren', projectAutoKeys),
    groupSend: createLane(projectTargetKey, 'Gruppe senden', projectAutoKeys),
    cloudSend: createLane(projectTargetKey, 'Gruppe senden (Cloud)'),
    online: createLane(projectTargetKey, 'Online', projectAutoKeys),
    project: createLane(projectTargetKey, 'Projekt', projectAutoKeys),
    linescan: createLane(choiceTargetKey('linescan', (result, id) => avoidFor(result, id)), 'Linien-Scan', choiceAutoKeys('linescan', (result, id) => avoidFor(result, id))),
    linescanDevice: createLane(choiceTargetKey('linescan', (result, id) => avoidFor(result, id)), 'Linien-Scan, Gerät', choiceAutoKeys('linescan', (result, id) => avoidFor(result, id))),
    device: createLane(choiceTargetKey('device', (result, id) => avoidFor(result, id)), 'Gerät', choiceAutoKeys('device', (result, id) => avoidFor(result, id))),
    progmode: createLane(choiceTargetKey('progmode', (result, id) => avoidFor(result, id)), 'Programmiermodus', choiceAutoKeys('progmode', (result, id) => avoidFor(result, id))),
    progmodeDevice: createLane(choiceTargetKey('progmode', (result, id) => avoidFor(result, id)), 'Programmiermodus, Gerät', choiceAutoKeys('progmode', (result, id) => avoidFor(result, id))),
  };
  const toolBus = lanes.program.bus;
  const toolsPool = lanes.program.pool;
  const toolsBus = lanes.program.pick;
  const usbLearn = createUsbLearn({ usbInfo: hub.usbInfo, createBus: () => makeToolBus(projectTargetKey, 'Programmieren, Planung') });
  const toolLanes = {
    all: () => [...Object.values(lanes).flatMap((l) => l.buses()), ...usbLearn.buses()],
    global: () => [lanes.program, lanes.groupSend, lanes.cloudSend, lanes.online, lanes.project].flatMap((l) => l.buses()),
    of: (id) => (id === 'linescan' ? [...lanes.linescan.buses(), ...lanes.linescanDevice.buses()] : id === 'progmode' ? [...lanes.progmode.buses(), ...lanes.progmodeDevice.buses()] : lanes[id]?.buses() ?? []),
    choices: TOOL_CHOICE_IDS,
    closeAll() {
      const waits = [];
      for (const b of usbLearn.buses()) { b.dispose('exit'); waits.push(Promise.resolve(b.settled()).catch(() => {})); }
      for (const l of Object.values(lanes)) { try { l.bus.close(); } catch { } waits.push(Promise.resolve(l.bus.settled?.()).catch(() => {}), l.pool.closeAll()); }
      return Promise.all(waits);
    },
  };
  const createMonitorInstance = (id, mode) => {
    const inst = createBus({ monitor, mode, capacity: maxTelegrams(), ...monitorKeys(id), holder: mode, ...(mode === 'group' && { onGroupValue: (t, dir) => groupValueOf(inst)(t, dir), reserved: (prj) => reservedOf(prj), telegramLog }),
      routingSeen, routingKey: (tg) => routingSecure.key(tg), routingGroup: diagMulticast, routingConfirmed: (id2) => routingSecure.confirmed(id2), routingMissing: (tg) => routingSecure.missingFor(tg), log, timing: timing?.bus, secureAccess: secureAccess.resolve, hub, secureKeys: monitorKeysOfProject, probe: tunnelProbe });
    return inst;
  };
  const createRunBus = ({ project, onGroupValue }) => createBus({ monitor, mode: 'group', capacity: 64, holder: 'group', onGroupValue, reserved: (prj) => reservedOf(prj), telegramLog,
    targetKey: (st, { forIa = null } = {}) => projectTargetKey(st, { forIa: { ...(forIa !== null && typeof forIa === 'object' ? forIa : { ia: forIa }), project } }),
    choiceKey: (st) => st?.projects?.[project]?.chosen ?? null,
    routingSeen, routingKey: (tg) => routingSecure.key(tg), routingGroup: () => multicastOf(project), routingConfirmed: (id2) => routingSecure.confirmed(id2), routingMissing: (tg) => routingSecure.missingFor(tg), log, timing: timing?.bus, secureAccess: secureAccess.resolve, hub, secureKeys: monitorKeysOfProject, probe: tunnelProbe });
  monitors = createMonitorRegistry({ group: bus, busmon: busmonitor, create: createMonitorInstance, connections, ...(timing?.monitors ?? {}) });
  monitor.setMonitors(() => [...monitors.list().map((x) => ({ ...x, project: monitors.get(x.id)?.linkProject?.() })), ...TOOL_CHOICE_IDS.map((id) => ({ id, mode: 'group', tool: true }))]);
  function applyDiagnostics() { for (const b of monitors.all()) b.setCapacity(maxTelegrams()); telegramLogOn = settings.getSettings().telegramLog === true; }
  monitor.setBound(() => [...monitors.all(), ...toolLanes.all()].map((b) => b.bound()).filter(Boolean));
  monitor.setMulticast?.(diagMulticast);
  const memoByProject = (read) => {
    const map = new Map();
    return (prj) => {
      const m = map.get(prj);
      if (m && m.value !== null && Date.now() - m.at <= 2000) return m.value;
      let value = null;
      try { value = projects.exists(prj) ? read(prj) : []; } catch { value = m?.value ?? null; }
      map.set(prj, { at: Date.now(), value });
      return value;
    };
  };
  const cloudListOf = memoByProject((prj) => projects.cloudDevices(prj));
  monitor.setCloud((prj) => cloudListOf(prj)?.map((c) => (cloudTokens.has(c.serial) ? { ...c, token: true } : c)) ?? null, memoByProject((prj) => projects.deviceSerials(prj)),
    (prj) => toolLanes.global().filter((b) => b.jobProject() === prj).map((b) => b.bound()).filter(Boolean));
  const fixedMemo = { prj: null, key: null, at: 0 };
  const fixedByProject = new Map();
  monitor.setFixed((_result, forProject = null) => {
    if (forProject) {
      const m = fixedByProject.get(forProject);
      if (m && Date.now() - m.at <= 2000) return m.key;
      const key = fixedOf(forProject);
      fixedByProject.set(forProject, { key, at: Date.now() });
      return key;
    }
    const prj = lastValues.selected() ?? diagProject;
    if (fixedMemo.prj !== prj || Date.now() - fixedMemo.at > 2000) { fixedMemo.prj = prj; fixedMemo.key = fixedOf(prj); fixedMemo.at = Date.now(); }
    return fixedMemo.key;
  });
  avoidFor = (result, id) => {
    const keys = [];
    const held = (b) => { const k = b.bound() ?? b.holds(); return typeof k === 'string' && k.startsWith('tunnel:') ? k : null; };
    if (id) {
      const own = TOOL_CHOICE_IDS.includes(id) ? toolLanes.of(id) : [monitors.get(id)];
      for (const b of [...monitors.all(), ...toolLanes.all()]) { if (own.includes(b)) continue; const k = held(b); if (k) keys.push(k); }
    } else {
      for (const b of monitors.byMode('busmon')) { const bm = b.bound(); if (typeof bm === 'string' && bm.startsWith('tunnel:')) keys.push(bm); }
    }
    if (!routingSecure.key() && !routingSecure.offByProject?.()) for (const i of routingInterfaces(result)) if (routingSecuredBySearch(result, i)) keys.push(`routing:${i.name}`);
    return keys;
  };
  monitor.setAvoid((result, id) => avoidFor(result, id));
  app.locals.bus = bus;
  app.locals.busmonitor = busmonitor;
  app.locals.monitors = monitors;
  app.locals.toolBus = toolBus;
  app.locals.toolsPool = toolsPool;
  app.locals.toolLanes = toolLanes;
  const routerEts = createRouterEts({ routerApdu: { get: (prj, address) => projects.routerApduOf(prj, address), remember: (prj, address, value) => projects.rememberRouterApdu(prj, address, value) } });
  const blinkingIas = () => device?.blinkingIas?.() ?? [];
  const lineScan = createLineScan({ bus: lanes.linescan.pick, ignoreProgMode: blinkingIas, routerEts, lineKnown: (prj, line) => projects.hasLine(prj, line), deviceAt: (prj, address) => projects.hasDeviceAt(prj, address), segmentCouplers: (prj) => projects.segmentCouplers(prj), timing: timing?.scan, interfaceLink: (link, signal) => device.linkWithInterface(link, signal),
    rememberApdus: (prj, list) => projects.rememberDeviceApdus(prj, list), reserved: reservedOf, fixedOf, multicastOf, telegramLog, maxWay, rfScanOf: (prj, line, local) => rfLineScanOf({ projects, project: prj, line, local }) });
  app.locals.lineScan = lineScan;
  const secureOf = (prj, address) => {
    try {
      const d = projects.readProjectShared(prj)?.devices?.find((x) => x.address === address);
      if (!d || d.secureCommissioning !== true || d.secureLoaded !== true) return null;
      const access = projects.secureAccess(prj, d.id);
      const k = access.keys();
      return k.loaded || k.toolKey ? { id: d.id, access } : null;
    } catch { return null; }
  };
  const device = createDeviceService({ chosenKey: (prj, from) => (TOOL_CHOICE_IDS.includes(from) ? monitor.state().monitors?.[from]?.chosen : projectConnections.get(prj)) ?? null, bus: lanes.project.pick, buses: { device: lanes.device.pick, linescan: lanes.linescanDevice.pick, progmode: lanes.progmodeDevice.pick }, ignoreProgMode: blinkingIas, fixedOf, multicastOf, timing: timing?.device, interfaceProbe: (endpoint, o) => interfaceProbe(endpoint, { ...o, onEvent: sharedEventLog(log, 'Schnittstellenabfrage', 'Device Management') }), interfaceSecure: createInterfaceSecure({ access: secureAccess.resolve, timing: timing?.bus?.secure }), interfaceLast: createInterfaceLast({ file: dataLayout(dataDir).editor.interfaceApdu, rename: (from, to) => renameSync(from, to, { maxMs: 300, log: () => {} }) }),
     reserved: reservedOf, telegramLog, secureOf, maxWay, lineKnown: (prj, line) => projects.hasLine(prj, line), deviceAt: (prj, address) => projects.hasDeviceAt(prj, address), segmentCouplers: (prj) => projects.segmentCouplers(prj), routerEts, rfOf: (prj, address, local) => rfOnlineContextOf({ projects, project: prj, address, local }), proxiesOf: (prj) => projects.blockingProxies(prj) });
  app.locals.device = device;
  const progModeSearch = createProgModeSearch({ bus: lanes.progmode.pick, timing: timing?.progmode, ignoreProgMode: blinkingIas, fixedOf, multicastOf, reserved: reservedOf, telegramLog });
  app.locals.progModeSearch = progModeSearch;
  const program = createProgramService({ bus: toolsBus, fixedOf, multicastOf, timing: timing?.program, reserved: reservedOf, telegramLog, interfaceLink: (link, signal, opts) => device.linkWithInterface(link, signal, opts), lineKnown: (prj, line) => projects.hasLine(prj, line), deviceAt: (prj, address) => projects.hasDeviceAt(prj, address), segmentCouplers: (prj) => projects.segmentCouplers(prj), maxWay,
    chosenKey: (prj) => projectConnections.get(prj),
    ignoreProgMode: blinkingIas,
    quietBlink: (fn) => device.quiet(fn),
    routerEts, proxiesOf: (prj) => projects.blockingProxies(prj) });
  app.locals.program = program;
  const groupSend = createGroupSendService({ bus: lanes.groupSend.pick, fixedOf, multicastOf, timing: timing?.groupSend ?? timing?.program, reserved: reservedOf, telegramLog, interfaceLink: (link, signal) => device.linkWithInterface(link, signal), maxWay,
    proxiesOf: (prj) => projects.blockingProxies(prj), segmentCouplers: (prj) => projects.segmentCouplers(prj) });
  app.locals.groupSend = groupSend;
  const cloudSend = createCloudSend({ bus: lanes.cloudSend.bus, multicastOf, reserved: reservedOf, onResponse: (project, t) => lastValues.receive(project, t) });
  const online = createOnlineService({ bus: lanes.online.pick, fixedOf, multicastOf, timing: { ...(timing?.program ?? {}), ...(timing?.online ?? {}) }, ttlMs: timing?.online?.ttlMs, watchMs: timing?.online?.watchMs, limits: timing?.online?.limits, reserved: reservedOf, telegramLog, secureOf, rfOf: (prj, address, local) => rfOnlineContextOf({ projects, project: prj, address, local }), interfaceLink: async (link, signal) => device.linkWithInterface(link, signal),
    lineKnown: (prj, line) => projects.hasLine(prj, line), deviceAt: (prj, address) => projects.hasDeviceAt(prj, address), segmentCouplers: (prj) => projects.segmentCouplers(prj), rememberApdu: (prj, address, apdu) => projects.rememberDeviceApdu(prj, address, apdu), maxWay,
    routerEts, proxiesOf: (prj) => projects.blockingProxies(prj) });
  app.locals.online = online;
  app.locals.telegramLog = telegramLog;
  telegramLogRoutes(app, telegramLog);
  const deviceBus = createDeviceBus({ device, isProgramming: (prj, dev, task) => (task ? programJobBusy(prj, [dev]) : programBusy(prj, [dev])), valid: (prj, dev, address) => { try { return projects.readProjectShared(prj).devices?.find((x) => x.id === dev)?.address === address; } catch { return false; } }, ...(timing?.deviceBus ?? {}) });
  app.locals.deviceBus = deviceBus;
  const projectDevice = (prj, dev) => projects.readProjectShared(prj).devices?.find((x) => x.id === dev) ?? null;
  const symbolsWrite = createSymbolsWrite({ deviceBus, deviceOf: projectDevice, projects });
  const programHooks = {
    targets: ({ project, kind, devices, mode, oldIas, batch, signal = null }) => buildProgramTargets({ projects, project, devices, kind, mode, oldIas, tablesAllDevices: settings.getSettings().tablesAllDevices === true, official: (schema) => projects.masterSource.official(schema),
      local: async ({ address } = {}) => localOfTarget(await usbLearn.learn(program.plannedTarget({ project, address, batch }), signal)) }),
    onDevice: ({ project, keepIa }) => afterDevice({ projects, project, keepIa }),
    written: (prj, dev) => writtenView(projects.getImage(prj, dev)),
  };
  app.locals.programHooks = programHooks;
  const programQueue = createProgramQueue({ program, targets: (o) => programHooks.targets(o), onDevice: (o) => programHooks.onDevice(o), closeFor: (o) => deviceBus.closeFor(o),
    newId: () => crypto.randomBytes(12).toString('base64url'), onChange: (prj) => app.locals.events?.send('programQueue', { prj }), tasks: { 'symbols-write': (o) => symbolsWrite.run(o) } });
  app.locals.programQueue = programQueue;
  app.use('/api/projects', (req, res, next) => {
    const m = /^\/([^/]+)(\/close|\/lock)?\/?$/.exec(req.path);
    if (m && ((req.method === 'POST' && m[2]) || (req.method === 'DELETE' && !m[2]))) {
      res.on('finish', () => {
        if (res.statusCode >= 300) return;
        const prj = decodeURIComponent(m[1]);
        void deviceBus.closeAll(prj).catch(() => {});
        try { if (m[2] !== '/close' || projects.lockState(prj).locked) programQueue.dropProject(prj); } catch { }
      });
    }
    next();
  });
  {
    const enc = encodeURIComponent;
    const busPfad = (rest) => (j) => `diagnostics/${rest}/jobs/${enc(j.id)}`;
    operations.register('deviceInfo', device.infoJobs, { path: busPfad('device/info') });
    operations.register('memoryRead', device.readJobs, { path: busPfad('device/memory') });
    operations.register('progMode', progModeSearch.jobs, { path: busPfad('progmode') });
    operations.register('program', program.jobs, { path: busPfad('device/program') });
    operations.register('lineScan', lineScan.jobs, { path: busPfad('linescan') });
  }
  const checkOverInterface = async (key, addresses) => {
    if (key.startsWith('routing:')) return null;
    const b = makeToolBus(() => key, 'Adresse der Schnittstelle prüfen');
    let lease = null;
    try {
      lease = await b.acquire({ forIa: null });
      const { link } = await openToolLink(b, {});
      const out = {};
      const heard = new Set();
      const stop = link.listen((raw) => { const f = parseLData(raw); if (f?.kind === 'ind') heard.add(f.src); });
      try { for (const ia of addresses) {
        const r = await scanLine({ line: '0.0', targets: [ia], link, status: false, application: false, details: false, progModeSearch: false, timing: { repeats: 1 } });
        const d = r.found?.[0];
        out[ia] = heard.has(ia) || d?.state === 'read' ? true : d?.state === 'inUse' ? null : false;
      } } finally { stop?.(); }
      return out;
    } catch { return null; } finally {
      try { lease?.release(); } catch { }
      try { b.dispose('job'); await b.settled?.(); } catch { }
    }
  };
  const interfaceSecureOf = createInterfaceSecure({ access: secureAccess.resolve, timing: timing?.bus?.secure });
  interfaceAddressRoutes(app, { service: createInterfaceAddress({ hub, keyring: secureAccess.keyring, secureFor: (tg) => interfaceSecureOf({ key: tg.key, ip: tg.ip, port: tg.port, serial: tg.serial ?? null, hostIa: tg.hostIa ?? null, securedMgmt: tg.securedMgmt === true }), state: () => monitor.state(), usbOpen: usb?.open ?? null, connections, routingSeen, checkOverInterface, editGuard: (prj, win) => projects.guardEdit(prj, win), refresh: () => monitor.run({}, {}),
    projects: { exists: (id) => projects.exists(id), listDevices: (id) => projects.listDevices(id), updateDevice: (id, dev, body) => projects.updateDevice(id, dev, body), updateDeviceTunnel: (id, dev, i, body) => projects.updateDeviceTunnel(id, dev, i, body) } }) });
  diagnosticsRoutes(app, { log, usbInfo: hub.usbInfo, secureAccess, cloudTokens, lastValues, createRunBus, openSecure: openForProject, projectConnections, multicastOf, projectExists: (id) => projects.exists(id), discovery, connections, routingSecure, monitor, bus, busmonitor, monitors, toolBus, toolsBus, toolLanes, lineScan, device, progModeSearch, deviceTarget: (prj, dev) => (projects.memoryTarget(prj, dev)),
    deviceBus, deviceBusTarget: (prj, dev) => {
      const d = projects.readProjectShared(prj).devices?.find((x) => x.id === dev);
      if (!d) throw new StoreError(404, N_('Gerät nicht gefunden.'));
      if (!d.address) throw new StoreError(409, N_('Das Gerät hat keine physikalische Adresse.'));
      return { address: d.address };
    },
    infoTarget: (prj, dev, address = null) => {
      if (dev || !address) return projects.infoTarget(prj, dev);
      const d = prj ? projects.readProjectShared(prj).devices?.find((x) => x.address === address) : null;
      return d ? projects.infoTarget(prj, d.id) : { address, model: null, describe: null, projectGroups: null };
    },
    cloudSend, groupSend, groupSendTargets: (prj, ga) => projects.groupSendTargets(prj, ga), groupObjects: (prj, dev, ga) => projects.groupObjectNumbers(prj, dev, ga),
    editGuard: (req, prj) => { if (typeof prj === 'string' && projects.exists(prj)) { projects.guardEdit(prj, windowOf(req)); projects.touchActivity(prj); } },
    online, onlineTarget: (prj, dev) => {
      const d = projects.readProjectShared(prj).devices?.find((x) => x.id === dev);
      if (!d) throw new StoreError(404, N_('Gerät nicht gefunden.'));
      if (!d.address) throw new StoreError(409, N_('Das Gerät hat keine physikalische Adresse.'));
      let mask = null;
      try { const x = projects.programInputs(prj, dev); const m = /^(?:MV-)?([0-9A-F]{4})/i.exec(String(x.model?.mask ?? x.maskText ?? '')); mask = m ? Number.parseInt(m[1], 16) : null; } catch { mask = null; }
      return { address: d.address, mask };
    },
    program, programHooks,
    programQueue, symbolsWrite, projectLocked: (prj) => projects.lockState(prj).locked, lockedError: projects.lockedError, serverId });

  productRoutes(app, '/api', (req) => catalog.getProduct(req.params.pid), N_('Produkt oder Applikation nicht im Katalog.'),
    (req, appId, lang) => catalog.getTemplate(req.params.pid, appId, lang));

  const programJobBusy = (prj, ids) => { const j = program.latest?.(); const v = j && program.view(j); return !!v && v.state === 'running' && v.project === prj && (v.items ?? []).some((i) => ids.includes(i.id) && ['pending', 'running'].includes(i.state)); };
  const programBusy = (prj, ids) => programJobBusy(prj, ids) || programQueue.deviceBusy(prj, ids);
  projects.prepareVeto = (prj) => projectBusy(prj);
  const projectBusy = (prj) => online.busyFor(prj) || (() => { const j = program.latest?.(); const v = j && program.view(j); return !!v && v.state === 'running' && v.project === prj; })() || programQueue.busy(prj);
  projectRoutes(app, {
    projectBusy,
    historyBusy: (prj, ids) => programBusy(prj, ids),
    deviceBusy: (prj, dev) => programBusy(prj, [dev]),
    lastValues, projects, catalog, upload, diskUpload, exportFiles, serverId, importJobs, passwordJobs, restoreJobs, upgradeJobs, exportJobs, prepareJobs, appCheckJobs, appChangeJobs, imports: { acquire: () => { if (runningImports >= MAX_IMPORTS) return null; runningImports++; return () => { runningImports--; }; } }, dataDir, authNow });

  app.locals.catalog = catalog;
  app.locals.stateStore = stateStore;
  app.locals.projects = projects;
  const mcp = createMcpEndpoint({ app, about, deviceBusy: (prj, dev) => programBusy(prj, [dev]) });
  app.locals.mcp = mcp;
  app.all(MCP_PATH, express.json({ limit: '4mb', type: 'application/json' }), mcp.handle);
  app.locals.settings = settings;
  let lastIdleMinutes = null;
  app.locals.idleLockSweep = () => {
    try { lastIdleMinutes = idleLockMinutesOf((settings.getSettingsStrict ?? settings.getSettings)()); } catch { }
    const minutes = lastIdleMinutes ?? DEFAULT_IDLE_LOCK_MINUTES;
    for (const prj of app.locals.testRuns?.runningProjects() ?? []) projects.touchActivity(prj);
    for (const b of monitors.all()) { const prj = b.cloudProject?.(); if (prj) projects.touchActivity(prj); }
    const locked = projects.idleSweep({ minutes, busy: !!(program.busy?.() || online.busy?.() || programQueue.busy()) });
    for (const l of locked) projectConnections.forget(l.prj);
    for (const l of locked) programQueue.dropProject(l.prj);
    for (const l of locked) app.locals.events?.send('projectIdleLock', { prj: l.prj, minutes: l.minutes });
    for (const f of locked.failed ?? []) app.locals.events?.send('projectIdleLockFailed', { prj: f.prj, minutes: f.minutes });
    return locked;
  };
  app.locals.searchFolders = searchFolders;
  app.locals.importJobs = importJobs;
  app.locals.catalogImportJobs = catalogImport.jobs;
  app.locals.probePool = probePool;
  app.locals.exportJobs = exportJobs;
  app.locals.passwordJobs = passwordJobs;
  app.locals.restoreJobs = restoreJobs;
  app.locals.upgradeJobs = upgradeJobs;
  app.locals.prepareJobs = prepareJobs;
  app.locals.appCheckJobs = appCheckJobs;
  app.locals.appChangeJobs = appChangeJobs;
  app.locals.onlineCatalog = onlineCatalog;
  app.locals.openknxCatalog = openknxCatalog;
  app.locals.productSearch = productSearch;
  app.use((err, req, res, next) => {
    if (res.headersSent || !/^\/api(?:[/?#]|$)/i.test(req.originalUrl)) return next(err);
    const t = req.t ?? ((x, p) => x.replace(/\{(\w+)\}/g, (m, k) => p?.[k] ?? m));
    if (err?.type === 'entity.parse.failed') return res.status(400).json({ error: t('Ungültiges JSON.') });
    if (err?.type === 'entity.too.large') return res.status(413).json({ error: t('Die Anfrage ist zu groß.') });
    if (err instanceof multer.MulterError) {
      const status = err.code === 'LIMIT_FILE_SIZE' || err.code === 'LIMIT_FILE_COUNT' ? 413 : 400;
      return sendError(req, res, new StoreError(status, 'Upload fehlgeschlagen: {detail}', {}, { detail: err.message }));
    }
    if (err instanceof StoreError) return sendError(req, res, err);
    const st = clientStatus(err);
    if (st) return res.status(st).json({ error: t('Ungültige Anfrage.') });
    console.error(err);
    res.status(500).json({ error: t('Interner Fehler.') });
  });
  app.use((err, req, res, next) => {
    if (res.headersSent) return next(err);
    const st = clientStatus(err);
    if (!st) console.error(err);
    res.sendStatus(st ?? 500);
  });

  return app;
}

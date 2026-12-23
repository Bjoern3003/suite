
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createDevHash } from '../../shared/server/dev-version.js';
import { createServer } from './app.js';
import { flushDeferred } from './store/projects/deferred.js';
import { watchUi } from './dev-reload.js';
import { passwordFromEnv, trustProxyFromEnv } from './auth-guard.js';
import { PORTS } from '../../shared/core/ports.js';
import { passwordLines } from '../../shared/server/access/password-source.js';
import { gatewayConfigError, GATEWAY_HOST, GATEWAY_ENV } from '../../shared/server/access/gateway.js';
import { installProcessGuards } from '../../shared/server/process-guard.js';

export const portBusyText = (port) => `Port ${port} ist bereits belegt – läuft dort schon ein anderes Programm (z. B. ein zweiter Editor/Viewer)? Anderen Port wählen: PORT=<Port> (Windows PowerShell: $env:PORT=3011; npm run start:editor:dev) oder erstes Argument (Entwicklung: node src/editor/server/index.js 3011 --dev; gebauter Editor: npm run start:editor -- 3011).`;

export const BACKUP_TICK_MS = 60_000;
export function startBackupTimer(app, { log = console.log, everyMs = BACKUP_TICK_MS } = {}) {
  let busy = false;
  const reported = new Map();
  const timer = setInterval(async () => {
    try { app.locals.idleLockSweep?.(); } catch (e) { log(`Sperre bei Inaktivität fehlgeschlagen: ${e?.message ?? e}`); }
    if (busy) return;
    busy = true;
    try {
      const { created, failed, backups = [] } = await app.locals.projects.runScheduled();
      const keyOf = (f) => `${f.kind ?? 'checkpoint'}/${f.prj}`;
      for (const f of failed) if (reported.get(keyOf(f)) !== f.error) { reported.set(keyOf(f), f.error); log(`${f.kind === 'backup' ? 'Tägliche Sicherung' : 'Checkpoint'} von Projekt ${f.prj} fehlgeschlagen: ${f.error}`); }
      for (const k of [...reported.keys()]) if (!failed.some((f) => keyOf(f) === k)) reported.delete(k);
      if (created.length) log(`Checkpoints angelegt: ${created.length}`);
      if (backups.length) log(`Tägliche Sicherungen angelegt: ${backups.length}`);
    } catch (e) {
      log(`Zeitgesteuerte Checkpoints fehlgeschlagen: ${e?.message ?? e}`);
    } finally { busy = false; }
  }, everyMs);
  timer.unref?.();
  return { stop: () => clearInterval(timer) };
}

export function aboutOf({ version, buildTime, dev = false, shownVersion } = {}) {
  return { version: version || undefined, buildTime, ...(shownVersion ? { shownVersion } : {}), devHash: version ? null : createDevHash({ cwd: path.dirname(fileURLToPath(import.meta.url)), live: dev }) };
}

export const SHUTDOWN_TIMEOUT_MS = 8000;
export const DEVICE_SETTLE_MS = 6000;
export const LOG_SETTLE_MS = 2000;
export const TUNNEL_SETTLE_MS = 3000;
export const DEV_STOP_MESSAGE = 'dev-watch:stop';

export function startServer({ dataDir, port = PORTS.editor, host, ui, name = 'OpenKNX Editor', version, buildTime, shutdown = false, localOnly = false, dev = false, password = passwordFromEnv(), passwordSource, throttle = true, trustProxy = trustProxyFromEnv(), behindGateway = false, publicPort = '', gatewaySecret = '', insecure = false, calcSpawn, probeWorker, usb = null, log = console.log }) {
  if (behindGateway) {
    const bad = (localOnly ? `The gateway mode (${GATEWAY_ENV}) cannot be combined with the desktop program` : null)
      ?? gatewayConfigError({ host, publicPort, secret: gatewaySecret })
      ?? (!password && !insecure ? `The Editor behind the gateway (${GATEWAY_ENV}) needs a password (OPENKNX_PASSWORD) or OPENKNX_INSECURE=1` : null);
    if (bad) return Promise.reject(Object.assign(new Error(bad), { code: 'GATEWAY_CONFIG' }));
    host = GATEWAY_HOST;
  }
  fs.mkdirSync(dataDir, { recursive: true });
  const app = createServer({ dataDir, ui, localOnly, throttle, dev, password, trustProxy, ...(behindGateway ? { behindGateway: true, publicPort: publicPort ?? '', gatewaySecret } : {}), calcSpawn, usb, ...(probeWorker && { probeWorker }), log, about: aboutOf({ version, buildTime, dev }) });
  const { catalog } = app.locals;

  return new Promise((resolve, reject) => {
    const onListen = (err) => {
      if (err) return reject(err);
      const actual = server.address().port;
      app.locals.sweepStale?.();
      log(`Datenverzeichnis: ${dataDir}`);
      if (behindGateway) log(`Behind the gateway: listening on ${GATEWAY_HOST}:${actual} only (${GATEWAY_ENV})`);
      if (!passwordSource && app.locals.auth?.required) log('Anmeldung mit Passwort aktiv (OPENKNX_PASSWORD)');
      log(`${name}${version ? ` ${version}` : ''}${buildTime ? ` (Build ${buildTime})` : ''} läuft auf http://localhost:${actual} (${catalog.listProducts().length} Produkte im Katalog)`);
      if (passwordSource) for (const line of passwordLines({ source: passwordSource, password, tool: name })) log(line);
      const running = runApp(app, { dev, ui, log });
      const close = () => running.close(() => closeServer(server));
      const handle = { app, server, port: actual, close };
      if (shutdown) installShutdown(handle, log);
      resolve(handle);
    };
    const server = host ? app.listen(Number(port), host, onListen) : app.listen(Number(port), onListen);
    server.once('error', (e) => reject(e?.code === 'EADDRINUSE' ? Object.assign(e, { message: portBusyText(port) }) : e));
  });
}

export function runApp(app, { dev = false, ui, log = console.log } = {}) {
  const { catalog } = app.locals;
  app.locals.monitor?.start();
  catalog.rebuildStale({ log, onProgress: (st) => app.locals.events?.send('catalogRebuild', st) })
    .catch((e) => log(`Neuaufbau der Katalog-Kurzfassungen fehlgeschlagen: ${e?.message ?? e}`));
  const backup = startBackupTimer(app, { log });
  let uiWatch = null;
  if (dev && ui?.kind === 'source') {
    uiWatch = watchUi({ root: ui.root, send: (type) => app.locals.events?.send(type), log });
    log('Dev-Modus: Oberfläche lädt bei Änderungen neu');
  }
  const close = async (closeHttp = async () => {}) => {
    try { flushDeferred(); } catch (e) { log(`Zusammenschreiben beim Beenden fehlgeschlagen (${e?.message ?? e}) – das Protokoll bleibt, der nächste Start spielt es nach.`); }
    uiWatch?.close();
    backup.stop();
    await app.locals.mcp?.close();
    app.locals.events?.closeAll();
    app.locals.monitor?.stop();
    await catalog.stopRebuild();
    await settleJobs(app.locals.device, DEVICE_SETTLE_MS);
    await settleJobs(app.locals.progModeSearch, DEVICE_SETTLE_MS);
    await settleJobs(app.locals.programQueue, DEVICE_SETTLE_MS);
    await settleJobs(app.locals.program, DEVICE_SETTLE_MS);
    await app.locals.deviceBus?.closeAll?.().catch?.(() => {});
    await settleJobs(app.locals.online, DEVICE_SETTLE_MS);
    await settleJobs(app.locals.lineScan, DEVICE_SETTLE_MS);
    await app.locals.testRuns?.closeAll?.().catch?.(() => {});
    const extraMonitors = app.locals.monitors?.closeAll();
    app.locals.bus?.close();
    app.locals.busmonitor?.close();
    let tools = null;
    if (app.locals.toolLanes) tools = app.locals.toolLanes.closeAll();
    else { app.locals.toolBus?.close(); tools = app.locals.toolsPool?.closeAll(); }
    await settleTunnels([app.locals.bus, app.locals.busmonitor, app.locals.toolBus].map((b) => b?.settled?.()).concat([tools, extraMonitors]));
    await settleLog(app.locals.telegramLog);
    await Promise.all([app.locals.projects?.closePrepare?.(), closeHttp(), settleJobs(app.locals.importJobs), settleJobs(app.locals.passwordJobs), settleJobs(app.locals.restoreJobs), settleJobs(app.locals.upgradeJobs), settleJobs(app.locals.exportJobs), settleJobs(app.locals.prepareJobs), settleJobs(app.locals.catalogImportJobs)]);
    await app.locals.probePool?.close();
    try { flushDeferred(); } catch (e) { log(`Zusammenschreiben beim Beenden fehlgeschlagen (${e?.message ?? e}) – das Protokoll bleibt, der nächste Start spielt es nach.`); }
  };
  return { close };
}

export function closeServer(server, timeout = SHUTDOWN_TIMEOUT_MS) {
  return new Promise((resolve) => {
    const idle = setInterval(() => server.closeIdleConnections(), 100);
    const hard = setTimeout(() => server.closeAllConnections(), timeout);
    server.close(() => { clearInterval(idle); clearTimeout(hard); resolve(); });
    server.closeIdleConnections();
  });
}

export function settleLog(log, timeout = LOG_SETTLE_MS) {
  if (!log) return Promise.resolve();
  let timer;
  return Promise.race([Promise.resolve(log.flush()).catch(() => {}), new Promise((resolve) => { timer = setTimeout(resolve, timeout); })]).finally(() => clearTimeout(timer));
}

export function settleTunnels(promises, timeout = TUNNEL_SETTLE_MS) {
  let timer;
  return Promise.race([Promise.all(promises.map((p) => Promise.resolve(p).catch(() => {}))), new Promise((resolve) => { timer = setTimeout(resolve, timeout); })]).finally(() => clearTimeout(timer));
}

export function settleJobs(jobs, timeout = SHUTDOWN_TIMEOUT_MS) {
  if (!jobs) return Promise.resolve();
  let timer;
  return Promise.race([jobs.cancelAll(), new Promise((resolve) => { timer = setTimeout(resolve, timeout); })]).finally(() => clearTimeout(timer));
}

export function installShutdown(handle, log, proc = process) {
  let stopping = false;
  const stop = async (signal) => {
    if (stopping) return;
    stopping = true;
    log(`${signal} empfangen – beende laufende Anfragen …`);
    let code = 0;
    try { await handle.close(); log('Server beendet.'); } catch (e) { log(`Fehler beim Beenden: ${e?.message ?? e}`); code = 1; }
    proc.exit(code);
  };
  installProcessGuards({ log: (text, e) => log(`${text} ${e?.stack ?? e}`), shutdown: () => handle.close(), exit: (c) => proc.exit(c), proc });
  proc.on('SIGTERM', () => stop('SIGTERM'));
  proc.on('SIGINT', () => stop('SIGINT'));
  proc.on('SIGBREAK', () => stop('SIGBREAK'));
  if (proc.channel) {
    proc.on('message', (m) => { if (m?.type === DEV_STOP_MESSAGE) stop(DEV_STOP_MESSAGE); });
    proc.channel.unref?.();
  }
  proc.on('SIGHUP', () => stop('SIGHUP'));
}

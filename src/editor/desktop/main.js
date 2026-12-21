
import { app, BrowserWindow, Menu, dialog, shell, screen, session, utilityProcess } from 'electron';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomPassword } from '../server/password-start.js';
import { attachPassword } from '../../shared/desktop-kit/attach-password.mjs';
import {
  APP_NAME, HOST, macMenuTemplate, desktopPaths, createLog, desktopI18n, startupErrorText, crashText, unloadQuestion, handleBeforeQuit, startOnFreePort, preferredPort,
  loadWindowState, saveWindowState, initialWindow, isAppUrl, isExternalUrl, trackRequests, MIN_SIZE, needsNoSandbox, APPARMOR_USERNS_FILE,
} from '../server/desktop.js';
import { createUtilityCalcSpawn } from './calc-starter.mjs';
import { systemUsb } from '../server/usb/system-usb.mjs';
import { claimSingleInstance, redirectElectronPaths } from '../../shared/desktop-kit/runtime.mjs';
import { adoptOldView } from '../../shared/desktop-kit/view-store.mjs';
import { attachPermissionPolicy } from '../../shared/desktop-kit/permissions.mjs';
import { attachZoom, loadZoom } from '../../shared/desktop-kit/zoom.mjs';
import { attachVersionTitle } from '../../shared/desktop-kit/window-title.mjs';
import { showWindowSafely } from '../../shared/desktop-kit/show-window.mjs';
import { windowIconOption } from '../../shared/desktop-kit/window-icon.mjs';
import { ensureLinuxDesktopEntry } from '../../shared/desktop-kit/linux-desktop-entry.mjs';

const version = typeof OPENKNX_VERSION === 'string' ? OPENKNX_VERSION : app.getVersion();
const buildTime = typeof OPENKNX_BUILD_TIME === 'string' ? OPENKNX_BUILD_TIME : null;
const calcChild = path.join(app.isPackaged ? process.resourcesPath : path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'payload'), 'calc-child.cjs');
const probeWorker = path.join(app.isPackaged ? process.resourcesPath : path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'payload'), 'knxprod-probe-worker.mjs');
const calcSpawn = createUtilityCalcSpawn({ utilityProcess, scriptPath: calcChild });
const publicDir = path.join(path.dirname(fileURLToPath(import.meta.url)), 'public');
const paths = desktopPaths(process.env);
const noSandbox = needsNoSandbox();
if (noSandbox) app.commandLine.appendSwitch('no-sandbox');
app.setName(APP_NAME);
redirectElectronPaths(app, paths);

let win = null;
if (claimSingleInstance(app, () => win)) run();

function run() {
  const log = createLog(paths.log);
  for (const level of ['log', 'info', 'warn', 'error']) console[level] = (...a) => log(...a);
  let crashed = false;
  process.on('uncaughtException', (e) => {
    log('Unerwarteter Fehler:', e);
    if (crashed) return;
    crashed = true;
    try { dialog.showErrorBox(APP_NAME, crashText(desktopI18n(paths.root).t, e, paths.log)); } catch { }
    Promise.resolve(shutdown()).catch((err) => log('Beenden nach Fehler:', err)).finally(() => app.exit(1));
  });
  process.on('unhandledRejection', (e) => log('Unerwarteter Fehler:', e));
  if (noSandbox) log(`Chromium-Sandbox aus: AppImage unter Linux, ${APPARMOR_USERNS_FILE} = 1 (AppArmor sperrt Benutzer-Namensräume)`);
  log(`${APP_NAME} ${version}${buildTime ? ` (Build ${buildTime})` : ''} startet (Electron ${process.versions.electron}, Datenordner ${paths.root})`);

  let zoom = null;
  let server = null;
  let origin = null;
  let requests = null;
  let quitting = false;
  const password = randomPassword();

  const webPreferences = { contextIsolation: true, sandbox: true, nodeIntegration: false, spellcheck: false, plugins: true };
  const mainPreferences = webPreferences;

  function guard(contents) {
    contents.setWindowOpenHandler(({ url }) => {
      if (isAppUrl(url, origin)) return { action: 'allow', overrideBrowserWindowOptions: { autoHideMenuBar: true, webPreferences } };
      if (isExternalUrl(url)) shell.openExternal(url);
      return { action: 'deny' };
    });
    contents.on('will-navigate', (e, url) => {
      if (isAppUrl(url, origin)) return;
      e.preventDefault();
      if (isExternalUrl(url)) shell.openExternal(url);
    });
  }
  app.on('web-contents-created', (e, contents) => guard(contents));

  function createWindow() {
    const start = initialWindow(loadWindowState(paths.window), screen.getAllDisplays().map((d) => d.workArea));
    win = new BrowserWindow({
      ...(start.x !== undefined ? { x: start.x, y: start.y } : {}),
      width: start.width, height: start.height, minWidth: MIN_SIZE.width, minHeight: MIN_SIZE.height,
      title: APP_NAME, backgroundColor: '#ffffff', show: false, autoHideMenuBar: true, webPreferences: mainPreferences,
      ...windowIconOption(app.getAppPath()),
    });
    attachVersionTitle(win, typeof OPENKNX_VERSION === 'string' && OPENKNX_VERSION ? OPENKNX_VERSION : null, { title: APP_NAME });
    showWindowSafely(win, { maximized: start.maximized, log });
    zoom = attachZoom(win, { level: loadZoom(paths.window) });
    win.on('close', () => saveWindowState(paths.window, { bounds: win.getNormalBounds(), maximized: win.isMaximized(), zoom: zoom.level }));
    win.on('closed', () => { win = null; app.quit(); });
    win.on('session-end', () => { log('Windows-Sitzung endet'); shutdown(); });
    win.webContents.on('will-prevent-unload', (event) => {
      const q = unloadQuestion(desktopI18n(paths.root).t);
      const choice = dialog.showMessageBoxSync(win, { type: 'warning', buttons: [q.close, q.cancel], defaultId: 1, cancelId: 1, noLink: true, message: q.message, detail: q.detail });
      if (choice === 0) event.preventDefault();
    });
    win.loadURL(`${origin}/`);
  }

  app.whenReady().then(async () => {
    ensureLinuxDesktopEntry({ appPath: app.getAppPath(), name: APP_NAME, comment: 'OpenKNX Editor', log });
    const menuZoom = { step: (d) => zoom?.step(d), reset: () => zoom?.reset() };
    if (process.platform === 'darwin') Menu.setApplicationMenu(Menu.buildFromTemplate(macMenuTemplate(desktopI18n(paths.root).t, app.name, menuZoom)));
    else Menu.setApplicationMenu(null);
    try {
      server = await startOnFreePort({ port: preferredPort(process.env), dataDir: paths.root, ui: { kind: 'build', dir: publicDir }, version, buildTime, localOnly: true, password, passwordSource: 'desktop', throttle: false, calcSpawn, probeWorker, usb: systemUsb(), log });
    } catch (e) {
      log('Start fehlgeschlagen:', e);
      dialog.showErrorBox(APP_NAME, startupErrorText(desktopI18n(paths.root).t, e, paths.log));
      app.exit(1);
      return;
    }
    origin = `http://${HOST}:${server.port}`;
    log(`Oberfläche auf ${origin} (${preferredPort(process.env) ? 'Port von Hand: PORT' : 'zufälliger Port'}, nur 127.0.0.1)`);
    adoptOldView({ store: server.app.locals.viewStore, file: paths.view, log });
    attachPermissionPolicy(session.defaultSession, { isOwnUrl: (u) => isAppUrl(u, origin), log });
    attachPassword(session.defaultSession, origin, password);
    requests = trackRequests(server.server);
    createWindow();
    app.on('activate', () => { if (!win && !quitting) createWindow(); });
  });

  app.on('window-all-closed', () => app.quit());

  let stopped = null;
  function shutdown() {
    if (!server) return Promise.resolve();
    stopped ??= (async () => {
      quitting = true;
      for (const w of BrowserWindow.getAllWindows()) w.hide();
      log('Fenster geschlossen – Server wird beendet');
      const quiet = await requests.idle();
      if (!quiet) log(`Beenden: ${requests.active} Anfrage(n) liefen noch`);
      await server.close().catch((err) => log('Beenden des Servers:', err));
      server = null;
      log('beendet');
    })();
    return stopped;
  }
  app.on('before-quit', (e) => { handleBeforeQuit({ event: e, server, win, shutdown, quit: () => app.quit() }); });
}

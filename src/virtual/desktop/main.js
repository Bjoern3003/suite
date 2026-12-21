
import { app, BrowserWindow, Menu, dialog, shell, screen, ipcMain, session } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { main as startVirtual } from '../bin/openknx-virtual.mjs';
import { createLog, loadWindowState, saveWindowState, initialWindow, isAppUrl, isExternalUrl, claimSingleInstance, redirectElectronPaths, MIN_SIZE, needsNoSandbox, APPARMOR_USERNS_FILE } from '../../shared/desktop-kit/runtime.mjs';
import { createViewStore, attachViewStore } from '../../shared/desktop-kit/view-store.mjs';
import { attachZoom, loadZoom } from '../../shared/desktop-kit/zoom.mjs';
import { attachVersionTitle } from '../../shared/desktop-kit/window-title.mjs';
import { showWindowSafely } from '../../shared/desktop-kit/show-window.mjs';
import { windowIconOption } from '../../shared/desktop-kit/window-icon.mjs';
import { ensureLinuxDesktopEntry } from '../../shared/desktop-kit/linux-desktop-entry.mjs';
import { attachPermissionPolicy } from '../../shared/desktop-kit/permissions.mjs';
import { APP_NAME, macMenuTemplate, virtualPaths, cliArgs, resourcePaths, dialogLang, startupErrorText, crashText, startOnFreePort, attachPassword } from './launch.mjs';
import { randomPassword } from '../control/access.mjs';

const version = typeof OPENKNX_VERSION === 'string' ? OPENKNX_VERSION : app.getVersion();
const buildTime = typeof OPENKNX_BUILD_TIME === 'string' ? OPENKNX_BUILD_TIME : null;
const paths = virtualPaths();
fs.mkdirSync(paths.states, { recursive: true });
const noSandbox = needsNoSandbox();
if (noSandbox) app.commandLine.appendSwitch('no-sandbox');
app.setName(APP_NAME);
redirectElectronPaths(app, paths);

let win = null;
if (claimSingleInstance(app, () => win)) run();

function run() {
  const log = createLog(paths.log);
  for (const level of ['log', 'info', 'warn', 'error']) console[level] = (...a) => log(...a);
  const lang = () => dialogLang(paths.language);
  const origCwd = process.cwd();
  const { argv, ignored } = cliArgs(process.argv.slice(app.isPackaged ? 1 : 2), origCwd);
  process.chdir(paths.home);
  log(`${APP_NAME} ${version}${buildTime ? ` (Build ${buildTime})` : ''} startet (Electron ${process.versions.electron}, Datenordner ${paths.root}${argv.length ? `, Optionen ${argv.join(' ')}` : ''})`);
  if (ignored.length) log(`Ignorierte Argumente: ${ignored.join(' ')}`);
  if (noSandbox) log(`Chromium-Sandbox aus: AppImage unter Linux, ${APPARMOR_USERNS_FILE} = 1 (AppArmor sperrt Benutzer-Namensräume)`);

  let handle = null;
  let zoom = null;
  let quitting = false;
  let stopped = null;
  let crashed = false;
  process.on('uncaughtException', (e) => {
    log('Unerwarteter Fehler:', e);
    if (crashed) return;
    crashed = true;
    try { dialog.showErrorBox(APP_NAME, crashText(lang(), e, paths.log)); } catch { }
    Promise.resolve(shutdown()).catch((err) => log('Beenden nach Fehler:', err)).finally(() => app.exit(1));
  });
  process.on('unhandledRejection', (e) => log('Unerwarteter Fehler:', e));

  const webPreferences = { contextIsolation: true, sandbox: true, nodeIntegration: false, spellcheck: false };
  const mainPreferences = { ...webPreferences, preload: path.join(path.dirname(fileURLToPath(import.meta.url)), 'preload.cjs') };
  const view = createViewStore(paths.view, { log });
  if (view.source !== 'file') log(`Ansichtsdatei ${paths.view}: ${view.source === 'bak' ? 'aus der Sicherung geladen' : 'noch nicht vorhanden'}`);
  let origin = null;
  const password = randomPassword();
  app.on('web-contents-created', (e, contents) => {
    contents.setWindowOpenHandler(({ url }) => {
      if (isAppUrl(url, origin)) return { action: 'allow', overrideBrowserWindowOptions: { autoHideMenuBar: true, webPreferences } };
      if (isExternalUrl(url)) shell.openExternal(url);
      return { action: 'deny' };
    });
    contents.on('will-navigate', (ev, url) => {
      if (isAppUrl(url, origin)) return;
      ev.preventDefault();
      if (isExternalUrl(url)) shell.openExternal(url);
    });
  });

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
    win.loadURL(`${origin}/`);
  }

  app.whenReady().then(async () => {
    ensureLinuxDesktopEntry({ appPath: app.getAppPath(), name: APP_NAME, comment: 'OpenKNX Virtual', log });
    if (process.platform === 'darwin') Menu.setApplicationMenu(Menu.buildFromTemplate(macMenuTemplate(lang(), { step: (d) => zoom?.step(d), reset: () => zoom?.reset() })));
    else Menu.setApplicationMenu(null);
    const errors = [];
    const res = resourcePaths(process.resourcesPath);
    try {
      const r = await startOnFreePort(startVirtual, argv, {
        out: (line) => log(line), err: (line) => { errors.push(line); log(line); }, input: null, signals: false, desktop: true,
        args: { data: paths.root }, staticRoot: res.webRoot, defaultManifest: res.manifest, knxprodWorker: res.worker, about: { version, buildTime }, password,
      });
      if (r.code !== 0) throw r.error ?? new Error(errors.length ? errors.join(' ').replace(/^Error: /, '') : `Code ${r.code}`);
      handle = r;
    } catch (e) {
      log('Start fehlgeschlagen:', e);
      dialog.showErrorBox(APP_NAME, startupErrorText(lang(), e?.message ?? String(e), paths.log, e));
      app.exit(1);
      return;
    }
    origin = new URL(handle.url).origin;
    log(`Oberfläche auf ${origin} (zufälliger Port, nur 127.0.0.1)`);
    attachPermissionPolicy(session.defaultSession, { isOwnUrl: (u) => isAppUrl(u, origin), log });
    attachPassword(session.defaultSession, origin, password);
    attachViewStore({ ipcMain, store: view, log, isTrusted: (e) => !!win && e.sender === win.webContents && isAppUrl(e.senderFrame?.url ?? '', origin) });
    createWindow();
    app.on('activate', () => { if (!win && !quitting) createWindow(); });
  });

  app.on('window-all-closed', () => app.quit());

  function shutdown() {
    if (!handle) return Promise.resolve();
    stopped ??= (async () => {
      quitting = true;
      for (const w of BrowserWindow.getAllWindows()) w.hide();
      log('Fenster geschlossen – Anlage wird beendet');
      await handle.stop().catch((err) => log('Beenden der Anlage:', err));
      handle = null;
      log('beendet');
    })();
    return stopped;
  }
  app.on('before-quit', (e) => {
    if (!handle) return;
    e.preventDefault();
    shutdown().finally(() => app.quit());
  });
}

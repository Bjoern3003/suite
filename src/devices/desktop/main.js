
import { app, BrowserWindow, Menu, dialog, shell, screen, ipcMain, session, utilityProcess } from 'electron';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { main as startDevices } from '../bin/openknx-devices.mjs';
import { createLog, loadWindowState, saveWindowState, initialWindow, isAppUrl, isExternalUrl, claimSingleInstance, redirectElectronPaths, MIN_SIZE, needsNoSandbox, APPARMOR_USERNS_FILE } from '../../shared/desktop-kit/runtime.mjs';
import { adoptOldView } from '../../shared/desktop-kit/view-store.mjs';
import { attachZoom, loadZoom } from '../../shared/desktop-kit/zoom.mjs';
import { attachVersionTitle } from '../../shared/desktop-kit/window-title.mjs';
import { showWindowSafely } from '../../shared/desktop-kit/show-window.mjs';
import { windowIconOption } from '../../shared/desktop-kit/window-icon.mjs';
import { ensureLinuxDesktopEntry } from '../../shared/desktop-kit/linux-desktop-entry.mjs';
import { attachPermissionPolicy } from '../../shared/desktop-kit/permissions.mjs';
import { createUtilityReaderSpawn } from './reader-spawn.mjs';
import { createFlashPortGate, FLASH_PORT_CHANNEL, FLASH_PORT_CANCEL_CHANNEL } from './flash-port.mjs';
import { createOpenLocalNetworkHandler, OPEN_LOCAL_NETWORK_CHANNEL } from './system-settings.mjs';
import { APP_NAME, appTitle, devicesPaths, resourcePaths, kpsPathFor, dialogLang, chosenLanguage, startupErrorText, crashText, startOnFreePort, flashSerialAllowed, macMenuTemplate, quitWhileFlashingPrompt, quitConfirmed, pageUnloadDecision } from './launch.mjs';
import { randomPassword } from '../server/access.mjs';
import { attachPassword } from '../../shared/desktop-kit/attach-password.mjs';

const version = typeof OPENKNX_VERSION === 'string' ? OPENKNX_VERSION : app.getVersion();
const buildTime = typeof OPENKNX_BUILD_TIME === 'string' ? OPENKNX_BUILD_TIME : null;
const paths = devicesPaths();
const noSandbox = needsNoSandbox();
if (noSandbox) app.commandLine.appendSwitch('no-sandbox');
app.setName(APP_NAME);
redirectElectronPaths(app, paths);

let win = null;
let zoom = null;
if (claimSingleInstance(app, () => win)) run();

function run() {
  const log = createLog(paths.log);
  for (const level of ['log', 'info', 'warn', 'error']) console[level] = (...a) => log(...a);
  const lang = () => dialogLang(undefined, chosenLanguage(paths.language, paths.languageBak));
  log(`${APP_NAME} ${version}${buildTime ? ` (Build ${buildTime})` : ''} startet (Electron ${process.versions.electron}, Datenordner ${paths.root})`);
  if (noSandbox) log(`Chromium-Sandbox aus: AppImage unter Linux, ${APPARMOR_USERNS_FILE} = 1 (AppArmor sperrt Benutzer-Namensräume)`);

  let handle = null;
  const password = randomPassword();
  let quitting = false;
  let stopped = null;
  let crashed = false;
  process.on('uncaughtException', (e) => {
    log('Unerwarteter Fehler:', e);
    if (crashed) return;
    crashed = true;
    try { dialog.showErrorBox(appTitle(lang()), crashText(lang(), e, paths.log)); } catch { }
    Promise.resolve(shutdown()).catch((err) => log('Beenden nach Fehler:', err)).finally(() => app.exit(1));
  });
  process.on('unhandledRejection', (e) => log('Unerwarteter Fehler:', e));

  const webPreferences = { contextIsolation: true, sandbox: true, nodeIntegration: false, spellcheck: false };
  const mainPreferences = { ...webPreferences, preload: path.join(path.dirname(fileURLToPath(import.meta.url)), 'preload.cjs') };
  let origin = null;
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
      title: appTitle(lang()), backgroundColor: '#ffffff', show: false, autoHideMenuBar: true, webPreferences: mainPreferences,
      ...windowIconOption(app.getAppPath()),
    });
    attachVersionTitle(win, typeof OPENKNX_VERSION === 'string' && OPENKNX_VERSION ? OPENKNX_VERSION : null, { title: appTitle(lang()) });
    showWindowSafely(win, { maximized: start.maximized, log });
    zoom = attachZoom(win, { level: loadZoom(paths.window) });
    win.webContents.on('will-prevent-unload', (e) => {
      if (pageUnloadDecision({ quitAsked, quitting }) === 'allow') { e.preventDefault(); return; }
      if (askQuit()) e.preventDefault();
    });
    win.on('close', (e) => {
      if (!confirmQuit()) { e.preventDefault(); return; }
      saveWindowState(paths.window, { bounds: win.getNormalBounds(), maximized: win.isMaximized(), zoom: zoom.level });
    });
    win.on('closed', () => { win = null; app.quit(); });
    win.on('session-end', () => { log('Windows-Sitzung endet'); shutdown(); });
    win.loadURL(`${origin}/`);
  }

  app.whenReady().then(async () => {
    ensureLinuxDesktopEntry({ appPath: app.getAppPath(), name: appTitle(lang()), comment: 'OpenKNX Devices', log });
    if (process.platform === 'darwin') Menu.setApplicationMenu(Menu.buildFromTemplate(macMenuTemplate(lang(), { step: (d) => zoom?.step(d), reset: () => zoom?.reset() })));
    else Menu.setApplicationMenu(null);
    const errors = [];
    const res = resourcePaths(app.isPackaged ? process.resourcesPath : path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'payload'));
    try {
      const r = await startOnFreePort(startDevices, [], {
        out: (line) => log(line), err: (line) => { errors.push(line); log(line); }, signals: false,
        staticRoot: res.webRoot, about: { version, buildTime }, password,
        kpsPath: kpsPathFor({ packaged: app.isPackaged, res }),
        serialSpawn: createUtilityReaderSpawn({ utilityProcess, scriptPath: res.serialReader }),
      });
      if (r.code !== 0) throw r.error ?? new Error(errors.length ? errors.join(' ').replace(/^Error: /, '') : `Code ${r.code}`);
      handle = r;
    } catch (e) {
      log('Start fehlgeschlagen:', e);
      dialog.showErrorBox(appTitle(lang()), startupErrorText(lang(), e?.message ?? String(e), paths.log, e));
      app.exit(1);
      return;
    }
    origin = new URL(handle.url).origin;
    log(`Oberfläche auf ${origin} (zufälliger Port, nur 127.0.0.1)`);
    const ses = session.defaultSession;
    attachPassword(ses, origin, password);
    const trusted = (e) => !!win && e.sender === win.webContents && isAppUrl(e.senderFrame?.url ?? '', origin);
    const flashGate = createFlashPortGate();
    attachPermissionPolicy(ses, { isOwnUrl: (u) => isAppUrl(u, origin), extra: (permission, wc) => flashSerialAllowed(permission, flashGate.isOpen(), wc === win?.webContents), log });
    ses.on('select-serial-port', (event, portList, wc, callback) => {
      event.preventDefault();
      callback(wc === win?.webContents ? flashGate.select(portList) : '');
    });
    ipcMain.handle(FLASH_PORT_CHANNEL, (e, portName, ident) => (trusted(e) ? flashGate.allow(portName, ident) : false));
    ipcMain.handle(FLASH_PORT_CANCEL_CHANNEL, (e) => { if (trusted(e)) flashGate.cancel(); return true; });
    const openLocalNetwork = createOpenLocalNetworkHandler({ openExternal: (url) => shell.openExternal(url) });
    ipcMain.handle(OPEN_LOCAL_NETWORK_CHANNEL, (e) => openLocalNetwork({ trusted: trusted(e) }));
    adoptOldView({ store: handle.view, file: paths.view, log });
    createWindow();
    app.on('activate', () => { if (!win && !quitting) createWindow(); });
  });

  app.on('window-all-closed', () => app.quit());

  let quitAsked = false;
  function confirmQuit() {
    if (quitAsked || quitting || !handle || !(handle.http?.flashing?.() > 0)) return true;
    return askQuit();
  }
  function askQuit() {
    const answer = dialog.showMessageBoxSync(win ?? undefined, quitWhileFlashingPrompt(lang()));
    quitAsked = quitConfirmed(answer);
    log(quitAsked ? 'Beenden trotz laufendem Aufspielen bestätigt' : 'Beenden abgelehnt: Firmware wird noch aufgespielt');
    return quitAsked;
  }

  function shutdown() {
    if (!handle) return Promise.resolve();
    stopped ??= (async () => {
      quitting = true;
      for (const w of BrowserWindow.getAllWindows()) w.hide();
      log('Fenster geschlossen – Devices wird beendet');
      if (handle.http?.idle && !(await handle.http.idle())) log(`Beenden: ${handle.http.active} Anfrage(n) liefen noch`);
      await handle.stop().catch((err) => log('Beenden:', err));
      handle = null;
      log('beendet');
    })();
    return stopped;
  }
  app.on('before-quit', (e) => {
    if (!handle) return;
    if (!confirmQuit()) { e.preventDefault(); return; }
    if (win && !win.isDestroyed() && !quitting) { e.preventDefault(); win.close(); return; }
    e.preventDefault();
    shutdown().finally(() => app.quit());
  });
}

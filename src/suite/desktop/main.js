
import { app, BrowserWindow, Menu, dialog, shell, screen, ipcMain, session, utilityProcess } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startSuite } from '../server/suite.mjs';
import { trackRequests } from '../../shared/server/request-tracker.js';
import { createLog, loadWindowState, saveWindowState, initialWindow, isAppUrl, claimSingleInstance, redirectElectronPaths, MIN_SIZE, needsNoSandbox, APPARMOR_USERNS_FILE } from '../../shared/desktop-kit/runtime.mjs';
import { attachZoom, loadZoom } from '../../shared/desktop-kit/zoom.mjs';
import { showWindowSafely } from '../../shared/desktop-kit/show-window.mjs';
import { ensureLinuxDesktopEntry } from '../../shared/desktop-kit/linux-desktop-entry.mjs';
import { attachPermissionPolicy } from '../../shared/desktop-kit/permissions.mjs';
import { attachPassword } from '../../shared/desktop-kit/attach-password.mjs';
import { macMenuTemplate } from '../../shared/desktop-kit/menu.mjs';
import { createUtilityCalcSpawn } from '../../editor/desktop/calc-starter.mjs';
import { createUtilityReaderSpawn } from '../../devices/desktop/reader-spawn.mjs';
import { createFlashPortGate, FLASH_PORT_CHANNEL, FLASH_PORT_CANCEL_CHANNEL } from '../../devices/desktop/flash-port.mjs';
import { createOpenLocalNetworkHandler, OPEN_LOCAL_NETWORK_CHANNEL } from '../../devices/desktop/system-settings.mjs';
import { flashSerialAllowed, quitWhileFlashingPrompt, quitConfirmed, pageUnloadDecision } from '../../devices/desktop/launch.mjs';
import {
  APP_NAME, APP_ID, SUITE_PORT, suitePaths, windowFile, resourcePaths, windowIconFile, windowIconOption, argsOf, launchArgs, virtualEnv, languageOf, toolTitle, windowTitle, portNote, portNoticeText,
  startupErrorText, crashText, installFailedText, unloadQuestion, translator, desktopActions, userTasks, windowAppDetails,
} from './launch.mjs';
import { decideNavigation, windowUrl } from './routing.mjs';
import { desktopDistribution, channelOf } from '../../shared/server/suite/update-check.js';
import { createWindowManager } from './windows.mjs';
import { createDesktopUpdater } from './updater.mjs';
import { prepareInstall } from './install-order.mjs';

const version = typeof OPENKNX_VERSION === 'string' && OPENKNX_VERSION ? OPENKNX_VERSION : app.getVersion();
const buildTime = typeof OPENKNX_BUILD_TIME === 'string' ? OPENKNX_BUILD_TIME : null;
const paths = suitePaths();
const here = path.dirname(fileURLToPath(import.meta.url));
const resourcesBase = app.isPackaged ? process.resourcesPath : path.join(here, '..', 'payload');
const res = resourcePaths(resourcesBase);
const noSandbox = needsNoSandbox();
if (noSandbox) app.commandLine.appendSwitch('no-sandbox');
app.setName(APP_NAME);
if (process.platform === 'win32') app.setAppUserModelId(APP_ID);
redirectElectronPaths(app, paths);

const startArgs = launchArgs(argsOf(process.argv, null));
let pending = [];
let handleSecond = (argv) => { pending.push(argv); };
if (claimSingleInstance(app, () => null, { onSecond: (argv) => handleSecond(argv) })) run();

function run() {
  const log = createLog(paths.log);
  for (const level of ['log', 'info', 'warn', 'error']) console[level] = (...a) => log(...a);
  const lang = () => languageOf(paths);
  log(`${APP_NAME} ${version}${buildTime ? ` (Build ${buildTime})` : ''} startet (Electron ${process.versions.electron}, Datenordner ${paths.root})`);
  if (startArgs.ignored.length) log(`Ignorierte Argumente: ${startArgs.ignored.join(' ')}`);
  if (noSandbox) log(`Chromium-Sandbox aus: AppImage unter Linux, ${APPARMOR_USERNS_FILE} = 1 (AppArmor sperrt Benutzer-Namensräume)`);

  let suite = null;
  let origin = null;
  let requests = null;
  let quitting = false;
  let installPhase = null;
  let closeAborted = null;
  const abortClosing = () => { closeAborted?.(); };
  let stopped = null;
  let portHint = '';
  const zooms = new Map();
  const exe = process.env.PORTABLE_EXECUTABLE_FILE || process.execPath;

  let crashed = false;
  process.on('uncaughtException', (e) => {
    log('Unerwarteter Fehler:', e);
    if (crashed) return;
    crashed = true;
    try { dialog.showErrorBox(APP_NAME, crashText(lang(), e, paths.log)); } catch { }
    Promise.resolve(shutdown()).catch((err) => log('Beenden nach Fehler:', err)).finally(() => app.exit(1));
  });
  process.on('unhandledRejection', (e) => log('Unerwarteter Fehler:', e));

  const basePrefs = { contextIsolation: true, sandbox: true, nodeIntegration: false, spellcheck: false };
  const prefsOf = (name) => ({ ...basePrefs, ...(name === 'editor' ? { plugins: true } : {}), ...(name === 'devices' ? { preload: path.join(here, 'preload.cjs') } : {}) });

  const manager = createWindowManager({ create: createWindow, log });

  let quitAsked = false;
  const flashing = () => suite?.tools?.devices?.flashing?.() ?? 0;
  function askQuit(parent) {
    quitAsked = quitConfirmed(dialog.showMessageBoxSync(parent ?? undefined, quitWhileFlashingPrompt(lang())));
    log(quitAsked ? 'Beenden trotz laufendem Aufspielen bestätigt' : 'Beenden abgelehnt: Firmware wird noch aufgespielt');
    return quitAsked;
  }
  const confirmQuit = (parent) => quitAsked || quitting || flashing() === 0 || askQuit(parent);

  function guard(contents, own, name) {
    const act = (d, url) => {
      if (d.action === 'show') manager.show(d.window);
      else if (d.action === 'external') shell.openExternal(url);
    };
    contents.setWindowOpenHandler(({ url }) => {
      const d = decideNavigation({ url, origin, own, popup: true });
      if (d.action === 'popup') return { action: 'allow', overrideBrowserWindowOptions: { autoHideMenuBar: true, webPreferences: prefsOf(name) } };
      act(d, url);
      return { action: 'deny' };
    });
    contents.on('will-navigate', (event, url) => {
      const d = decideNavigation({ url, origin, own });
      if (d.action === 'allow') return;
      event.preventDefault();
      act(d, url);
    });
    contents.on('did-create-window', (child) => guard(child.webContents, own, name));
  }

  function createWindow(name) {
    const file = windowFile(paths, name);
    const state = loadWindowState(file);
    const saved = initialWindow(state, screen.getAllDisplays().map((d) => d.workArea));
    const start = name === 'start' && !state ? { width: 1000, height: 700, maximized: false } : saved;
    const icon = windowIconOption(process.platform, resourcesBase, name, fs.existsSync);
    const win = new BrowserWindow({
      ...(start.x !== undefined ? { x: start.x, y: start.y } : {}),
      width: start.width, height: start.height, minWidth: MIN_SIZE.width, minHeight: MIN_SIZE.height,
      title: toolTitle(name, lang()), backgroundColor: '#ffffff', show: false, autoHideMenuBar: true, webPreferences: prefsOf(name),
      ...(icon ? { icon } : {}),
    });
    const setTitle = (pageTitle) => win.setTitle(windowTitle(pageTitle, toolTitle(name, lang()), version, portHint));
    setTitle('');
    win.on('page-title-updated', (event, title) => { event.preventDefault(); setTitle(title); });
    const details = windowAppDetails({ name, exe, iconPath: windowIconFile(resourcesBase, name, 'ico'), lang: lang() });
    if (details && fs.existsSync(details.appIconPath)) { try { win.setAppDetails(details); } catch (e) { log('setAppDetails:', e); } }
    guard(win.webContents, name, name);
    showWindowSafely(win, { maximized: start.maximized, log });
    const zoom = attachZoom(win, { level: loadZoom(file) });
    const id = win.id;
    zooms.set(id, zoom);
    win.on('close', (e) => {
      if (name === 'devices' && !confirmQuit(win)) { e.preventDefault(); abortClosing(); return; }
      saveWindowState(file, { bounds: win.getNormalBounds(), maximized: win.isMaximized(), zoom: zoom.level });
    });
    win.on('closed', () => zooms.delete(id));
    win.on('session-end', () => { log('Windows-Sitzung endet'); shutdown(); });
    win.webContents.on('will-prevent-unload', (event) => {
      if (name === 'editor') {
        const q = unloadQuestion(lang());
        const choice = dialog.showMessageBoxSync(win, { type: 'warning', buttons: [q.close, q.cancel], defaultId: 1, cancelId: 1, noLink: true, message: q.message, detail: q.detail });
        if (choice === 0) event.preventDefault(); else abortClosing();
      } else if (name === 'devices') {
        if (pageUnloadDecision({ quitAsked, quitting }) === 'allow') { event.preventDefault(); return; }
        if (askQuit(win)) event.preventDefault(); else abortClosing();
      } else event.preventDefault();
    });
    win.loadURL(windowUrl(name, origin));
    return win;
  }

  function open(plan) {
    manager.open(plan.windows);
  }

  app.whenReady().then(async () => {
    ensureLinuxDesktopEntry({ appPath: app.getAppPath(), name: APP_NAME, comment: 'OpenKNX Suite', actions: desktopActions(), log });
    if (process.platform === 'win32') app.setUserTasks(userTasks({ exe, lang: lang(), iconOf: (t) => windowIconFile(resourcesBase, t, 'ico') }));
    if (process.platform === 'darwin') {
      const focused = () => zooms.get(BrowserWindow.getFocusedWindow()?.id);
      Menu.setApplicationMenu(Menu.buildFromTemplate(macMenuTemplate(translator(lang()), APP_NAME, { step: (d) => focused()?.step(d), reset: () => focused()?.reset() })));
    } else Menu.setApplicationMenu(null);
    const distribution = desktopDistribution({ platform: process.platform, env: process.env, isPackaged: app.isPackaged });
    const updater = createDesktopUpdater({
      distribution, log,
      loadLib: async () => { const m = await import('electron-updater'); return { autoUpdater: m.autoUpdater, CancellationToken: m.CancellationToken }; },
      getTarget: () => suite?.updateCheck?.state()?.latest?.tag ?? null,
      beforeInstall: () => prepareInstall({ confirmQuit: () => confirmQuit(BrowserWindow.getFocusedWindow()), closeWindows: closeWindowsForInstall, shutdown, setPhase: (p) => { installPhase = p; }, log }),
      onInstallFailed: async (code) => {
        try { dialog.showMessageBoxSync({ type: 'error', title: APP_NAME, message: installFailedText(lang(), code) }); } catch { }
        installPhase = 'launch';
        app.relaunch(process.env.APPIMAGE ? { execPath: process.env.APPIMAGE } : undefined);
        app.exit(0);
      },
    });
    try {
      suite = await startSuite({
        env: virtualEnv(startArgs.virtual, process.env), data: paths.root, local: 'local', dir: res.suite, host: '127.0.0.1', port: SUITE_PORT, fallbackPort: true,
        version, buildTime, versionInfo: () => ({ version, hash: null }),
        update: { distribution, channel: channelOf(typeof OPENKNX_CHANNEL === 'string' ? OPENKNX_CHANNEL : '', process.env), install: updater }, out: (t) => log(t), err: (t) => log(t),
        options: {
          editor: { calcSpawn: createUtilityCalcSpawn({ utilityProcess, scriptPath: res.calcChild }), usb: 'system' },
          devices: { serialSpawn: createUtilityReaderSpawn({ utilityProcess, scriptPath: path.join(res.suite, 'devices', 'win-reader.cjs') }), ...(app.isPackaged && process.platform === 'win32' ? { kpsPath: res.kps } : {}) },
        },
      });
    } catch (e) {
      log('Start fehlgeschlagen:', e);
      dialog.showErrorBox(APP_NAME, startupErrorText(lang(), e?.message ?? String(e), paths.log, e));
      app.exit(1);
      return;
    }
    const password = suite.cfg.password;
    origin = `http://${suite.host}:${suite.port}`;
    const fellBack = suite.port !== SUITE_PORT;
    log(`Suite auf ${origin} (${fellBack ? `Port ${SUITE_PORT} belegt, Ausweichport` : 'fester Port'}, nur 127.0.0.1)`);
    if (fellBack) portHint = portNote(lang(), suite.port);
    requests = trackRequests(suite.server);
    const ses = session.defaultSession;
    attachPassword(ses, origin, password);
    const devicesContents = () => manager.get('devices')?.webContents;
    const trusted = (e) => !!devicesContents() && e.sender === devicesContents() && isAppUrl(e.senderFrame?.url ?? '', origin);
    const flashGate = createFlashPortGate();
    attachPermissionPolicy(ses, { isOwnUrl: (u) => isAppUrl(u, origin), extra: (permission, wc) => flashSerialAllowed(permission, flashGate.isOpen(), !!wc && wc === devicesContents()), log });
    ses.on('select-serial-port', (event, portList, wc, callback) => {
      event.preventDefault();
      callback(wc === devicesContents() ? flashGate.select(portList) : '');
    });
    ipcMain.handle(FLASH_PORT_CHANNEL, (e, portName, ident) => (trusted(e) ? flashGate.allow(portName, ident) : false));
    ipcMain.handle(FLASH_PORT_CANCEL_CHANNEL, (e) => { if (trusted(e)) flashGate.cancel(); return true; });
    const openLocalNetwork = createOpenLocalNetworkHandler({ openExternal: (url) => shell.openExternal(url) });
    ipcMain.handle(OPEN_LOCAL_NETWORK_CHANNEL, (e) => openLocalNetwork({ trusted: trusted(e) }));

    handleSecond = (argv) => {
      log(`Zweiter Start: ${argv.slice(1).join(' ')}`);
      open({ windows: launchArgs(argsOf(argv, null)).windows });
    };
    open({ windows: startArgs.windows });
    for (const argv of pending.splice(0)) handleSecond(argv);
    if (fellBack) dialog.showMessageBox({ type: 'info', title: APP_NAME, message: portNoticeText(lang(), SUITE_PORT, suite.port) }).catch(() => {});
    app.on('activate', () => { if (manager.count() === 0 && !quitting) manager.show('start'); });
  });

  app.on('window-all-closed', () => { if (!installPhase) app.quit(); });

  function closeWindowsForInstall() {
    const names = manager.openNames();
    if (names.length === 0) return Promise.resolve(true);
    return new Promise((resolve) => {
      let poll = null; let limit = null;
      const end = (ok) => { clearInterval(poll); clearTimeout(limit); closeAborted = null; if (!ok) { quitAsked = false; manager.open(names); } resolve(ok); };
      closeAborted = () => end(false);
      poll = setInterval(() => { if (manager.count() === 0) end(true); }, 100);
      limit = setTimeout(() => end(false), 60_000);
      manager.closeAll();
    });
  }

  function shutdown() {
    if (!suite) return Promise.resolve();
    stopped ??= (async () => {
      quitting = true;
      for (const w of BrowserWindow.getAllWindows()) w.hide();
      log('Fenster geschlossen – Suite wird beendet');
      if (!(await requests.idle())) log(`Beenden: ${requests.active} Anfrage(n) liefen noch`);
      const code = await suite.close().catch((err) => { log('Beenden der Suite:', err); return 1; });
      if (code) log('Beenden: nicht jedes Werkzeug war rechtzeitig fertig');
      suite = null;
      log('beendet');
    })();
    return stopped;
  }
  app.on('before-quit', (e) => {
    if (!suite) return;
    if (installPhase === 'launch') return;
    e.preventDefault();
    if (installPhase === 'prepare') return;
    if (!confirmQuit(BrowserWindow.getFocusedWindow())) return;
    if (!quitting && manager.count() > 0) { manager.closeAll(); return; }
    shutdown().finally(() => app.quit());
  });
}

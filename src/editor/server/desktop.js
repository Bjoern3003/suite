
import { renameSync } from './fs-retry.js';
import os from 'node:os';
import { startServer } from './start.js';
import { createNodeLanguageStore } from '../../shared/server/ui-language.js';
import { dataLayout } from '../../shared/repo/data-layout.mjs';
import {
  desktopPlace, APPARMOR_USERNS_FILE, needsNoSandbox, createLog as kitCreateLog, saveWindowState as kitSaveWindowState, loadWindowState, initialWindow, isAppUrl, isExternalUrl,
  LOG_MAX_BYTES, DEFAULT_SIZE, MIN_SIZE, DESKTOP_HOST, DESKTOP_PORT_MIN, DESKTOP_PORT_MAX, DESKTOP_PORT_TRIES, randomDesktopPorts, portFree,
} from '../../shared/desktop-kit/runtime.mjs';
import { macMenuTemplate as kitMacMenuTemplate } from '../../shared/desktop-kit/menu.mjs';
import { dataNewerText } from '../../shared/desktop-kit/data-newer.mjs';
import { PORTS } from '../../shared/core/ports.js';
import { QUIET_MS, QUIET_MAX_MS, trackRequests } from '../../shared/server/request-tracker.js';
import { createI18n, uiLangForLang } from '../../shared/core/i18n.js';

export const APP_NAME = 'OpenKNX Editor';
export const HOST = DESKTOP_HOST;
export const PORT_TRIES = 10;
export const RESERVED_PORTS = Object.freeze([...Object.values(PORTS), 3671, 3672]);
export { LOG_MAX_BYTES };

export { APPARMOR_USERNS_FILE, needsNoSandbox };

export function desktopPaths(env = process.env, platform = process.platform, home = os.homedir(), argv = process.argv) {
  const p = desktopPlace({ program: 'editor', logName: 'editor.log' }, { env, platform, home, argv });
  return { root: p.root, home: p.dir, data: p.root, profile: p.profile, window: p.window, view: p.view, logsDir: p.logsDir, log: p.log };
}

export function preferredPort(env = process.env) {
  const p = Number(env.PORT);
  return Number.isInteger(p) && p > 0 && p < 65536 ? p : undefined;
}

export function createLog(file, opts = {}) {
  return kitCreateLog(file, { rename: (from, to) => renameSync(from, to, { maxMs: 300, log: () => {} }), ...opts });
}

export function desktopI18n(root, systemLocale = Intl.DateTimeFormat().resolvedOptions().locale) {
  let lang = '';
  try { lang = createNodeLanguageStore({ file: dataLayout(root).shared.language, bak: dataLayout(root).shared.languageBak }).get(); } catch { }
  return createI18n(uiLangForLang(lang, [systemLocale]));
}

export function startupErrorText(t, error, logFile) {
  const newer = dataNewerText(t, error);
  if (newer) return newer;
  const detail = error?.code === 'NO_PORT'
    ? t('Kein freier Port zwischen {from} und {to}.', { from: error.from, to: error.to })
    : (error?.message ?? String(error));
  return `${t('Der OpenKNX Editor konnte nicht starten: {detail}', { detail })}\n\n${t('Protokoll: {file}', { file: logFile })}`;
}

export function unloadQuestion(t) {
  return {
    message: t('Änderungen werden noch gespeichert. Trotzdem schließen?'),
    detail: t('Beim Schließen können die letzten Änderungen verloren gehen.'),
    close: t('Schließen'),
    cancel: t('Abbrechen'),
  };
}

export function crashText(t, error, logFile) {
  return `${t('Unerwarteter Fehler: {detail}', { detail: error?.message ?? String(error) })}

${t('Das Programm wird beendet.')} ${t('Protokoll: {file}', { file: logFile })}`;
}

export function macMenuTemplate(t, appName = APP_NAME, zoom = {}) {
  return kitMacMenuTemplate(t, appName, zoom);
}

export { portFree };

export async function startOnFreePort({ port, tries = PORT_TRIES, host = HOST, start = startServer, isFree = portFree, random, avoid = RESERVED_PORTS, randomTries = DESKTOP_PORT_TRIES, ...opts }) {
  const fixed = Number.isInteger(port);
  const candidates = fixed ? Array.from({ length: tries }, (_, i) => port + i) : randomDesktopPorts({ tries: randomTries, avoid, ...(random ? { random } : {}) });
  for (const p of candidates) {
    if (!await isFree(p, host)) continue;
    if (fixed && p !== port) opts.log?.(`Port ${port} belegt – weiche auf ${p} aus`);
    try {
      return await start({ ...opts, port: p, host });
    } catch (e) {
      if (e.code !== 'EADDRINUSE' && e.code !== 'EACCES') throw e;
    }
  }
  const [from, to] = fixed ? [port, port + tries - 1] : [DESKTOP_PORT_MIN, DESKTOP_PORT_MAX];
  const err = new Error(`Kein freier Port zwischen ${from} und ${to}.`);
  Object.assign(err, { code: 'NO_PORT', from, to });
  throw err;
}

export function quitStep({ hasServer, hasWindow }) {
  if (!hasServer) return 'allow';
  return hasWindow ? 'close-window' : 'shutdown';
}

export function handleBeforeQuit({ event, server, win, shutdown, quit }) {
  const step = quitStep({ hasServer: !!server, hasWindow: !!win && !(win.isDestroyed?.()) });
  if (step === 'allow') return step;
  event.preventDefault();
  if (step === 'close-window') win.close();
  else Promise.resolve(shutdown()).finally(quit);
  return step;
}

export { QUIET_MS, QUIET_MAX_MS, trackRequests };

export { DEFAULT_SIZE, MIN_SIZE, loadWindowState, initialWindow, isAppUrl, isExternalUrl };

export function saveWindowState(file, state) {
  kitSaveWindowState(file, state, { rename: (from, to) => renameSync(from, to, { maxMs: 300 }) });
}

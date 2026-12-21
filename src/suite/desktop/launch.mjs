import path from 'node:path';
import { N_, createI18n } from '../../shared/core/i18n.js';
import { desktopPlace } from '../../shared/desktop-kit/runtime.mjs';
import { dataNewerText } from '../../shared/desktop-kit/data-newer.mjs';
import { titleWithVersion } from '../../shared/desktop-kit/window-title.mjs';
import { PORTS } from '../../shared/core/ports.js';
import { appTitle as devicesTitle, dialogLang, chosenLanguage } from '../../devices/desktop/launch.mjs';
import { TOOL_WINDOWS, WINDOW_NAMES } from './routing.mjs';

export const APP_NAME = 'OpenKNX Suite';
export const LOG_NAME = 'suite.log';
export const APP_ID = 'org.openknx.suite';
export const SUITE_PORT = PORTS.suite;

export function suitePaths(env = process.env, platform = process.platform, home, argv = process.argv) {
  const p = desktopPlace({ program: 'suite', logName: LOG_NAME }, { env, platform, argv, ...(home ? { home } : {}) });
  return { root: p.root, home: p.dir, profile: p.profile, window: p.window, logsDir: p.logsDir, log: p.log, language: p.layout.shared.language, languageBak: p.layout.shared.languageBak };
}

const pathFor = (p) => (/^[A-Za-z]:|\\/.test(p) ? path.win32 : path.posix);

export function windowFile(paths, name) {
  if (!WINDOW_NAMES.includes(name)) throw new Error(`Unbekanntes Fenster: ${name}`);
  if (name === 'start') return paths.window;
  const P = pathFor(paths.window);
  return P.join(P.dirname(paths.window), `window-${name}.json`);
}

export function resourcePaths(resourcesPath) {
  return { suite: path.join(resourcesPath, 'suite'), calcChild: path.join(resourcesPath, 'calc-child.cjs'), kps: path.join(resourcesPath, 'kps.exe'), tools: path.join(resourcesPath, 'tools') };
}

export function windowIconFile(resourcesPath, name, ext) {
  return path.join(resourcePaths(resourcesPath).tools, name, `icon.${ext}`);
}

export function windowIconOption(platform, resourcesPath, name, exists) {
  const order = platform === 'win32' ? ['ico', 'png'] : platform === 'linux' ? ['png'] : [];
  for (const ext of order) { const f = windowIconFile(resourcesPath, name, ext); if (exists(f)) return f; }
  return null;
}

export const argsOf = (argv, packaged) => (Array.isArray(argv) ? (packaged === null ? argv.map(String) : argv.slice(packaged ? 1 : 2)) : []);

export function launchArgs(args) {
  const windows = [];
  const ignored = [];
  const virtual = {};
  let routingOn = false;
  let routingOff = false;
  const list = Array.isArray(args) ? args.map(String) : [];
  for (let i = 0; i < list.length; i++) {
    const a = list[i];
    const tool = a.startsWith('--') ? a.slice(2) : null;
    if (tool && TOOL_WINDOWS.includes(tool)) { if (!windows.includes(tool)) windows.push(tool); continue; }
    if (a === '--data') { if (list[i + 1] !== undefined && !list[i + 1].startsWith('--')) i++; continue; }
    if (a.startsWith('--data=')) continue;
    if (a === '--routing') { virtual.routing = true; routingOn = true; continue; }
    if (a === '--no-routing') { virtual.routing = false; routingOff = true; continue; }
    if (a === '--interface') { if (list[i + 1] !== undefined && !list[i + 1].startsWith('--')) virtual.interface = list[++i]; else ignored.push(a); continue; }
    if (a.startsWith('--interface=') && a.length > '--interface='.length) { virtual.interface = a.slice('--interface='.length); continue; }
    if (a.startsWith('--')) ignored.push(a);
  }
  if (routingOn && routingOff) { virtual.routing = false; ignored.push('--routing --no-routing (exclude each other, routing stays off)'); }
  return { windows: windows.length ? windows : ['start'], ignored, virtual };
}

export function virtualEnv(virtual = {}, processEnv = {}) {
  const env = {};
  for (const k of ['OPENKNX_VIRTUAL_ROUTING', 'OPENKNX_VIRTUAL_INTERFACE', 'OPENKNX_VIRTUAL_ISOLATED']) if (typeof processEnv[k] === 'string' && processEnv[k] !== '') env[k] = processEnv[k];
  if (typeof virtual.routing === 'boolean') env.OPENKNX_VIRTUAL_ROUTING = virtual.routing ? '1' : '0';
  if (typeof virtual.interface === 'string' && virtual.interface !== '') env.OPENKNX_VIRTUAL_INTERFACE = virtual.interface;
  return env;
}

const tr = (lang, text, params) => createI18n(lang).t(text, params);

export const languageOf = (paths, systemLocale) => dialogLang(systemLocale, chosenLanguage(paths.language, paths.languageBak));

export function toolTitle(name, lang) {
  if (name === 'editor') return 'OpenKNX Editor';
  if (name === 'devices') return devicesTitle(lang);
  if (name === 'virtual') return 'OpenKNX Virtual';
  return APP_NAME;
}

export function windowTitle(pageTitle, fallbackTitle, version, note = '') {
  const base = titleWithVersion(pageTitle || fallbackTitle, version);
  return note ? `${base} – ${note}` : base;
}
export const portNote = (lang, port) => tr(lang, N_('Port {port}'), { port });

export function portNoticeText(lang, wanted, port) {
  return tr(lang, N_('Port {wanted} ist belegt. Die OpenKNX Suite läuft stattdessen auf Port {port} (http://127.0.0.1:{port}/).'), { wanted, port });
}

export function startupErrorText(lang, detail, logFile, error = null) {
  const newer = dataNewerText((text, params) => tr(lang, text, params), error);
  if (newer) return newer;
  return `${tr(lang, N_('Die OpenKNX Suite konnte nicht starten: {detail}'), { detail })}\n\n${tr(lang, N_('Protokoll: {file}'), { file: logFile })}`;
}

export function crashText(lang, error, logFile) {
  return `${tr(lang, N_('Unerwarteter Fehler: {detail}'), { detail: error?.message ?? String(error) })}\n\n${tr(lang, N_('Das Programm wird beendet.'))} ${tr(lang, N_('Protokoll: {file}'), { file: logFile })}`;
}

export function installFailedText(lang, code) {
  const reason = code === 'not-writable' ? tr(lang, N_('Die Programmdatei oder ihr Ordner kann nicht beschrieben werden.'))
    : code === 'checksum' ? tr(lang, N_('Die heruntergeladene Datei ist nicht in Ordnung.')) : tr(lang, N_('Die Installation ist fehlgeschlagen.'));
  return `${tr(lang, N_('Das Update konnte nicht installiert werden.'))} ${reason}\n\n${tr(lang, N_('Die OpenKNX Suite wird neu gestartet.'))}`;
}

export function unloadQuestion(lang) {
  return {
    message: tr(lang, N_('Änderungen werden noch gespeichert. Trotzdem schließen?')),
    detail: tr(lang, N_('Beim Schließen können die letzten Änderungen verloren gehen.')),
    close: tr(lang, N_('Schließen')),
    cancel: tr(lang, N_('Abbrechen')),
  };
}

export const translator = (lang) => (text, params) => tr(lang, text, params);

const OPEN_TEXT = { editor: N_('Editor öffnen'), devices: N_('Gerätemanager öffnen'), virtual: N_('Virtual öffnen') };

export function desktopActions() {
  return TOOL_WINDOWS.map((tool) => ({ id: tool, name: tr('de', OPEN_TEXT[tool]), names: { en: tr('en', OPEN_TEXT[tool]) }, args: [`--${tool}`] }));
}

export function userTasks({ exe, lang, iconOf }) {
  return TOOL_WINDOWS.map((tool) => ({ program: exe, arguments: `--${tool}`, iconPath: iconOf(tool), iconIndex: 0, title: tr(lang, OPEN_TEXT[tool]), description: toolTitle(tool, lang) }));
}

export function windowAppDetails({ name, exe, iconPath, lang, platform = process.platform }) {
  if (platform !== 'win32') return null;
  const tool = name !== 'start';
  return {
    appId: tool ? `${APP_ID}.${name}` : APP_ID,
    appIconPath: iconPath, appIconIndex: 0,
    relaunchCommand: tool ? `"${exe}" --${name}` : `"${exe}"`,
    relaunchDisplayName: toolTitle(name, lang),
  };
}

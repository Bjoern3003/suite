import fs from 'node:fs';
import path from 'node:path';
import { PORTS } from '../../shared/core/ports.js';
import { createLanguageStore } from '../../shared/core/ui-language.js';
import { N_, createI18n, DICTS, uiLangForLang } from '../../shared/core/i18n.js';
import { desktopPlace, startOnFreeDesktopPort } from '../../shared/desktop-kit/runtime.mjs';
import { dataNewerText } from '../../shared/desktop-kit/data-newer.mjs';
import { macMenuTemplate as kitMacMenuTemplate } from '../../shared/desktop-kit/menu.mjs';
import en from '../i18n/en/devices.js';

export const APP_NAME = 'OpenKNX Devices';
export const LOG_NAME = 'devices.log';
export const RESERVED_PORTS = Object.freeze([...Object.values(PORTS), 3671, 3672]);

export function devicesPaths(env = process.env, platform = process.platform, home, argv = process.argv) {
  const p = desktopPlace({ program: 'devices', logName: LOG_NAME }, { env, platform, argv, ...(home ? { home } : {}) });
  return { root: p.root, home: p.dir, profile: p.profile, window: p.window, view: p.view, logsDir: p.logsDir, log: p.log, language: p.layout.shared.language, languageBak: p.layout.shared.languageBak };
}

export const resourcePaths = (resourcesPath) => ({ webRoot: path.join(resourcesPath, 'web'), serialReader: path.join(resourcesPath, 'serial-reader.cjs'), kps: path.join(resourcesPath, 'kps.exe') });

export const kpsPathFor = ({ packaged, platform = process.platform, res }) => (packaged && platform === 'win32' ? res.kps : null);

export function chosenLanguage(file, bak = file.replace(/.json$/i, '.bak.json')) {
  try {
    const read = (f) => { try { return fs.readFileSync(f, 'utf8'); } catch (e) { if (e?.code === 'ENOENT') return null; throw e; } };
    return createLanguageStore({ file, bak, io: { read } }).get();
  } catch { return ''; }
}

export const dialogLang = (systemLocale = Intl.DateTimeFormat().resolvedOptions().locale, chosen = '') => (chosen ? uiLangForLang(chosen) : String(systemLocale).toLowerCase().startsWith('en') ? 'en' : 'de');

const tr = (lang, text, params) => createI18n(lang, { dicts: { en: { ...DICTS.en, ...en } } }).t(text, params);

export const appTitle = (lang) => tr(lang, N_('OpenKNX Gerätemanager'));

export function startupErrorText(lang, detail, logFile, error = null) {
  const newer = dataNewerText((text, params) => tr(lang, text, params), error);
  if (newer) return newer;
  return `${tr(lang, N_('OpenKNX Gerätemanager konnte nicht starten: {detail}'), { detail })}\n\n${tr(lang, N_('Protokoll: {file}'), { file: logFile })}`;
}

export function macMenuTemplate(lang, zoom = {}) {
  return kitMacMenuTemplate((text, params) => tr(lang, text, params), appTitle(lang), zoom);
}

export const QUIT_ANYWAY = 1;

export function quitWhileFlashingPrompt(lang) {
  return {
    type: 'warning', title: appTitle(lang), noLink: true, defaultId: 0, cancelId: 0,
    message: tr(lang, N_('Es wird gerade Firmware aufgespielt')),
    detail: tr(lang, N_('Wird das Programm jetzt beendet, bricht der Vorgang ab. Das Gerät läuft danach unter Umständen nicht mehr, bis die Firmware erneut aufgespielt ist.')),
    buttons: [tr(lang, N_('Weiter aufspielen')), tr(lang, N_('Trotzdem beenden'))],
  };
}

export const pageUnloadDecision = ({ quitAsked = false, quitting = false } = {}) => (quitAsked || quitting ? 'allow' : 'ask');

export const quitConfirmed = (answer) => (typeof answer === 'object' && answer !== null ? answer.response : answer) === QUIT_ANYWAY;

export function startOnFreePort(start, argv, options = {}, hooks = {}) {
  const paths = devicesPaths();
  return startOnFreeDesktopPort(start, argv, { dataRoot: paths.root, ...options }, { portOption: 'defaultPort', inUse: /user interface is in use/, avoid: RESERVED_PORTS, ...hooks });
}

export function crashText(lang, error, logFile) {
  return `${tr(lang, N_('Unerwarteter Fehler: {detail}'), { detail: error?.message ?? String(error) })}\n\n${tr(lang, N_('Das Programm wird beendet.'))} ${tr(lang, N_('Protokoll: {file}'), { file: logFile })}`;
}

export const flashSerialAllowed = (permission, gateOpen = false, fromMainWindow = false) => permission === 'serial' && gateOpen === true && fromMainWindow === true;

import fs from 'node:fs';
import path from 'node:path';
import { N_, format, createI18n, DICTS, PORTS, uiLangForLang, createLanguageStore } from '../bridge/editor-core.mjs';
import { desktopPlace, startOnFreeDesktopPort } from '../../shared/desktop-kit/runtime.mjs';
import { macMenuTemplate as kitMacMenuTemplate } from '../../shared/desktop-kit/menu.mjs';
import { dataNewerText } from '../../shared/desktop-kit/data-newer.mjs';
import en from '../i18n/en/virtual.js';

export { needsNoSandbox, APPARMOR_USERNS_FILE } from '../../shared/desktop-kit/runtime.mjs';
export { attachPassword } from '../../shared/desktop-kit/attach-password.mjs';

export const APP_NAME = 'OpenKNX Virtual';
export const LOG_NAME = 'virtual.log';
export const RESERVED_PORTS = Object.freeze([...Object.values(PORTS), 3671, 3672]);

export function virtualPaths(env = process.env, platform = process.platform, home, argv = process.argv) {
  const p = desktopPlace({ program: 'virtual', logName: LOG_NAME }, { env, platform, argv, ...(home ? { home } : {}) });
  return { root: p.root, home: p.dir, profile: p.profile, window: p.window, view: p.view, logsDir: p.logsDir, log: p.log, settings: p.layout.virtual.settings, language: p.layout.shared.language, languageBak: p.layout.shared.languageBak, states: p.layout.virtual.states };
}

export function cliArgs(argv, cwd = process.cwd()) {
  const out = [];
  const ignored = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--routing' || a === '--no-routing') out.push(a);
    else if (a === '--interface' && argv[i + 1] !== undefined && !String(argv[i + 1]).startsWith('--')) out.push(a, argv[++i]);
    else if (a.startsWith('--interface=') && a.length > '--interface='.length) out.push(a);
    else if (a === '--config' && argv[i + 1] !== undefined) { out.push(a, path.resolve(cwd, argv[++i])); } else if (a.startsWith('--config=')) out.push('--config', path.resolve(cwd, a.slice('--config='.length)));
    else ignored.push(a);
  }
  if (out.includes('--routing') && out.includes('--no-routing')) {
    ignored.push('--routing --no-routing (exclude each other, routing stays off)');
    return { argv: [...out.filter((x) => x !== '--routing' && x !== '--no-routing'), '--no-routing'], ignored };
  }
  return { argv: out, ignored };
}

export function resourcePaths(resourcesPath, exists = fs.existsSync) {
  const manifest = path.join(resourcesPath, 'products', 'manifest.json');
  const worker = path.join(resourcesPath, 'knxprod-worker.mjs');
  return { webRoot: path.join(resourcesPath, 'web'), manifest: exists(manifest) ? manifest : null, worker: exists(worker) ? worker : null };
}

export function dialogLang(languageFile, systemLocale = Intl.DateTimeFormat().resolvedOptions().locale) {
  let lang = '';
  try {
    const read = (f) => { try { return fs.readFileSync(f, 'utf8'); } catch (e) { if (e?.code === 'ENOENT') return null; throw e; } };
    lang = createLanguageStore({ file: languageFile, bak: languageFile.replace(/.json$/i, '.bak.json'), io: { read } }).get();
  } catch { }
  if (lang) return uiLangForLang(lang);
  return String(systemLocale).toLowerCase().startsWith('en') ? 'en' : 'de';
}

const EN = { ...DICTS.en, ...en };
const tr = (lang, text, params) => format(lang === 'en' ? EN[text] ?? text : text, params);

export function startupErrorText(lang, detail, logFile, error = null) {
  const newer = dataNewerText((text, params) => tr(lang, text, params), error);
  if (newer) return newer;
  return `${tr(lang, N_('OpenKNX Virtual konnte nicht starten: {detail}'), { detail })}\n\n${tr(lang, N_('Protokoll: {file}'), { file: logFile })}`;
}

export function crashText(lang, error, logFile) {
  return `${tr(lang, N_('Unerwarteter Fehler: {detail}'), { detail: error?.message ?? String(error) })}\n\n${tr(lang, N_('Das Programm wird beendet.'))} ${tr(lang, N_('Protokoll: {file}'), { file: logFile })}`;
}

export function macMenuTemplate(lang, zoom = {}) {
  const { t } = createI18n(lang === 'en' ? 'en' : 'de', { dicts: { en: EN } });
  return kitMacMenuTemplate(t, APP_NAME, zoom);
}

export function startOnFreePort(start, argv, options = {}, hooks = {}) {
  return startOnFreeDesktopPort(start, argv, options, { portOption: 'defaultUiPort', inUse: /management UI is in use/, avoid: RESERVED_PORTS, ...hooks });
}

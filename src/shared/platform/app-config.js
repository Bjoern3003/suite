import { createApiClient, httpTransport, workerTransport } from './api-client.js';
import { pageIdentity } from './window-identity.js';
import { langOfSettings, uiLangForLang } from '../core/i18n.js';
import { localSettings, loadServerSettings } from './settings.js';
import { loadViewStorage, useViewStorage } from './view-storage.js';

function readSettings(win, source) {
  try { const v = (source ?? localSettings(win)).get(); return v && typeof v === 'object' ? v : {}; } catch { return {}; }
}

export function preferredLang(win, source) {
  return langOfSettings(readSettings(win, source)) || win.navigator?.language || 'de-DE';
}

export function preferredUiLang(win, source) {
  const nav = win.navigator;
  const browser = nav?.languages?.length ? nav.languages : [nav?.language].filter(Boolean);
  return uiLangForLang(langOfSettings(readSettings(win, source)), browser);
}

export function appSettings(win, spec, { api } = {}) {
  if (spec?.settings !== 'server') return localSettings(win);
  return loadServerSettings(win, api ?? createApiClient({ transport: httpTransport() }));
}

export async function appView(win, spec, { api, ...opts } = {}) {
  if (spec?.view !== 'server') { useViewStorage(null); return null; }
  const store = await loadViewStorage(api ?? createApiClient({ transport: httpTransport() }), { local: win.localStorage, win, ...opts });
  useViewStorage(store);
  return store;
}

export function createAppConfig(win, spec, { settings } = {}) {
  if (!spec) throw new Error('App-Konfiguration fehlt (src/<app>/web/config.js).');
  if (spec.transport === 'worker' && !spec.worker) throw new Error('App-Konfiguration: transport "worker" ohne worker-Adresse.');
  if (spec.settings === 'server' && !settings) throw new Error('App-Konfiguration: settings "server" ohne geladene Einstellungen (appSettings).');
  const transport = spec.transport === 'worker'
    ? workerTransport({ worker: new win.Worker(spec.worker), base: win.document?.baseURI ?? win.location?.href })
    : httpTransport();
  const source = settings ?? localSettings(win);
  const uiLang = preferredUiLang(win, source);
  const lang = () => preferredLang(win, source);
  return {
    name: spec.name ?? 'OpenKNX Editor',
    uiLang,
    lang,
    api: createApiClient({ transport, lang, uiLang, identity: transport.kind === 'http' ? pageIdentity() : null }),
    settings: source,
    features: {
      wipeData: !!spec.features?.wipeData,
      persistStorage: !!spec.features?.persistStorage,
      projects: !!spec.features?.projects,
      singleProject: !!spec.features?.singleProject,
      start: !!spec.features?.start,
      about: !!spec.features?.about,
      examples: !!spec.features?.examples,
      developerModeAlways: !!spec.features?.developerModeAlways,
      onlineCatalog: !!spec.features?.onlineCatalog,
      makerIcons: !!spec.features?.makerIcons,
      diagnostics: !!spec.features?.diagnostics,
      welcome: !!spec.features?.welcome,
      extensionSettings: !!spec.features?.extensionSettings,
      serverEvents: !!spec.features?.serverEvents,
    },
    modules: {
      ...(spec.features?.diagnostics
        ? { diagnostics: spec.modules?.diagnostics, connectionSelect: spec.modules?.connectionSelect, onlineBridge: spec.modules?.onlineBridge, backboneConnection: spec.modules?.backboneConnection, welcome: spec.modules?.welcome, gaImport: spec.modules?.gaImport, testsuite: spec.modules?.testsuite }
        : { diagnostics: undefined, connectionSelect: undefined, onlineBridge: undefined, backboneConnection: undefined, welcome: undefined, gaImport: undefined, testsuite: undefined }),
      extensions: spec.modules?.extensions,
    },
  };
}

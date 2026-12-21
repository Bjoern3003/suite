export const config = {
  name: 'OpenKNX Editor',
  transport: 'http',
  settings: 'server',
  view: 'server',
  features: { wipeData: false, persistStorage: false, projects: true, diagnostics: true, onlineCatalog: true, makerIcons: true, serverEvents: true, welcome: true, extensionSettings: true, login: true },
  modules: { diagnostics: () => import('../ui/diagnostics-view.js'), connectionSelect: () => import('../../shared/ui/connection-select.js'),
    onlineBridge: () => import('../ui/online-bridge.js'),
    backboneConnection: () => import('../ui/backbone-connection-live.js'),
    welcome: () => import('../ui/welcome-dialog.js'),
    gaImport: () => import('../ui/ga-import-dialog.js'),
    extensions: () => import('../ui/extensions-host.js'),
    testsuite: () => import('../ui/testsuite-panels.js') },
};

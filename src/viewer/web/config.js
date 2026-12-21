export const config = {
  name: 'OpenKNX Viewer',
  transport: 'worker',
  worker: 'engine.js',
  modules: { extensions: () => import('./extensions-host.js') },
  features: { wipeData: true, persistStorage: true, singleProject: true, start: true, examples: true, about: true, developerModeAlways: true },
};

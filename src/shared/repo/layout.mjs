
const testsSupport = 'tests/support';

const editor = {
  name: 'OpenKNX Editor',
  web: 'src/editor/web',
  page: 'src/editor/web/index.html',
  entry: 'src/editor/web/main.js',
  ui: 'src/editor/ui',
  core: 'src/editor/core',
  extensions: 'src/editor/extensions',
  server: 'src/editor/server',
  serverDev: 'src/editor/server/index.js',
  serverBundle: 'src/editor/server/bundle.js',
  probeWorker: 'src/editor/server/store/knxprod-probe-worker.mjs',
  desktop: 'src/editor/desktop',
  scripts: 'scripts/editor',
  buildOutputs: ['src/editor/desktop/app', 'src/editor/desktop/resources', 'src/editor/desktop/payload'],
};

const viewer = {
  name: 'OpenKNX Viewer',
  web: 'src/viewer/web',
  page: 'src/viewer/web/index.html',
  entry: 'src/viewer/web/main.js',
  worker: 'src/viewer/worker',
  scripts: 'scripts/viewer',
  serve: 'scripts/viewer/serve-viewer.js',
  watch: ['src/viewer', 'src/shared'],
  buildOutputs: ['src/viewer/desktop'],
};

const virtual = {
  name: 'OpenKNX Virtual',
  root: 'src/virtual',
  ui: 'src/virtual/ui',
  page: 'src/virtual/ui/index.html',
  desktop: 'src/virtual/desktop',
  products: 'src/virtual/products',
  scripts: 'scripts/virtual',
  roots: ['src/virtual', 'scripts/virtual', 'tests/virtual'],
  layers: { scripts: 'scripts/virtual', tests: 'tests/virtual' },
  bridgeCore: 'src/virtual/bridge/editor-core.mjs',
  bridgeUi: 'src/virtual/ui/bridge/editor-ui.mjs',
  bridgeAccess: 'src/virtual/bridge/server-access.mjs',
  bridgeStatic: 'src/virtual/bridge/server-static.mjs',
  bridgeData: 'src/virtual/bridge/data-layout.mjs',
  bridgeDurable: 'src/virtual/bridge/server-durable.mjs',
  bridgeMaster: 'src/virtual/bridge/server-master.mjs',
  bridgeSecure: 'src/virtual/bridge/server-secure.mjs',
  buildOutputs: ['src/virtual/desktop/app', 'src/virtual/desktop/resources', 'src/virtual/desktop/payload'],
};

const devices = {
  name: 'OpenKNX Devices',
  root: 'src/devices',
  ui: 'src/devices/ui',
  page: 'src/devices/ui/index.html',
  entry: 'src/devices/ui/main.js',
  bin: 'src/devices/bin/openknx-devices.mjs',
  desktop: 'src/devices/desktop',
  docker: 'src/devices/docker',
  scripts: 'scripts/devices',
  buildOutputs: ['src/devices/desktop/app', 'src/devices/desktop/resources', 'src/devices/desktop/payload'],
};

const suite = {
  name: 'OpenKNX Suite',
  root: 'src/suite',
  server: 'src/suite/server',
  desktop: 'src/suite/desktop',
  scripts: 'scripts/suite',
  buildOutputs: ['src/suite/desktop/app', 'src/suite/desktop/resources', 'src/suite/desktop/payload'],
};

const styleguide = {
  name: 'Musterseite',
  dir: 'src/styleguide',
  page: 'src/styleguide/index.html',
  entry: 'src/styleguide/main.js',
  scripts: 'scripts/styleguide',
  serve: 'scripts/styleguide/serve-styleguide.js',
};

const shared = {
  src: 'src',
  root: 'src/shared',
  core: 'src/shared/core',
  ui: 'src/shared/ui',
  server: 'src/shared/server',
  device: 'src/shared/device',
  platform: 'src/shared/platform',
  extensions: 'src/shared/extensions',
  assets: 'src/shared/assets',
  boot: 'src/shared/boot',
  splash: 'src/shared/boot/splash.js',
  appDirs: ['src/editor/web', 'src/viewer/web', 'src/shared/boot'],
  design: 'src/shared/design',
  designCss: 'src/shared/design/openknx.css',
  knxConvert: 'src/shared/knx-convert',
  desktopKit: 'src/shared/desktop-kit',
  repo: 'src/shared/repo',
  dataLayout: 'src/shared/repo/data-layout.mjs',
  electron: 'scripts/shared/electron',
};

const clientDirs = [
  'src/editor/web', 'src/editor/ui', 'src/editor/core', 'src/editor/extensions', 'src/viewer/web', viewer.worker,
  'src/shared/core', 'src/shared/ui', 'src/shared/device', 'src/shared/platform', 'src/shared/assets', 'src/shared/boot', 'src/shared/design', 'src/shared/extensions',
];

export const LAYOUT = {
  apps: { editor, viewer, virtual, devices, suite, styleguide },
  shared,
  clientDirs,

  uiRoots: ['src/editor', 'src/viewer', 'src/shared', 'src/styleguide'],

  build: {
    script: 'scripts/shared/build.js',
    out: 'build',
    releases: 'build/releases',
    viewer: { page: viewer.page, entry: viewer.entry, base: '.', worker: true, standalone: false },
    editor: { page: editor.page, entry: editor.entry, base: '.', worker: false, standalone: false },
    styleguide: { page: styleguide.page, entry: styleguide.entry, base: 'src/styleguide', worker: false, standalone: true },
  },

  browser: [
    { dir: 'src/editor/web', exclude: [] },
    { dir: 'src/editor/ui', exclude: [] },
    { dir: 'src/editor/core', exclude: [] },
    { dir: 'src/editor/extensions', exclude: [] },
    { dir: 'src/shared/core', exclude: [] },
    { dir: 'src/shared/ui', exclude: [] },
    { dir: 'src/shared/device', exclude: [] },
    { dir: 'src/shared/platform', exclude: [] },
    { dir: 'src/shared/extensions', exclude: [] },
    { dir: 'src/shared/assets', exclude: [] },
    { dir: 'src/shared/boot', exclude: [] },
    { dir: 'src/shared/design', exclude: [] },
    { dir: 'src/shared/knx-convert/src', exclude: [] },
    { dir: 'src/styleguide', exclude: [] },
  ],

  devReload: { skip: ['src/shared/core', 'src/shared/knx-convert', 'src/editor/core', 'src/viewer/worker', 'src/editor/server', 'src/editor/desktop', 'src/shared/desktop-kit', 'src/shared/repo', 'src/shared/server'] },

  i18n: {
    sourceDirs: ['src/editor', 'src/viewer', 'src/shared/core', 'src/shared/ui', 'src/shared/server', 'src/shared/device', 'src/shared/platform', 'src/shared/extensions', 'src/shared/boot', 'src/shared/desktop-kit/menu.mjs', 'src/suite/desktop'],
    pages: [editor.page, viewer.page],
    skipPrefixes: ['src/shared/server/suite/config.js', 'src/shared/server/suite/gateway.js', 'src/shared/core/i18n/', 'src/editor/desktop/app/', 'src/editor/desktop/resources/', 'src/editor/desktop/payload/', 'src/viewer/desktop/', 'src/suite/desktop/app/', 'src/suite/desktop/resources/', 'src/suite/desktop/payload/'],
    skipFiles: ['src/viewer/worker/adm-zip.js', 'src/viewer/worker/buffer-inject.js', 'src/shared/core/dpt-spec-data.js'],
  },

  docs: [
    { name: 'editor', docs: 'docs/editor', index: 'docs/editor/README.md', idPattern: '^(?!VIR-|DEV-)[A-Z][A-Z0-9]*-[0-9]+$', idExample: 'ABC-12', anfOhneWofuer: true,
      funktionen: 'docs/editor/funktionen', spec: null },
    { name: 'viewer', docs: 'docs/viewer', index: 'docs/viewer/README.md', idPattern: '^(?!VIR-|DEV-)[A-Z][A-Z0-9]*-[0-9]+$', idExample: 'ABC-12', anfOhneWofuer: true,
      funktionen: 'docs/viewer/funktionen', spec: null },
    { name: 'shared', docs: 'docs/shared', index: 'docs/shared/README.md', idPattern: '^(?!VIR-|DEV-)[A-Z][A-Z0-9]*-[0-9]+$', idExample: 'ABC-12', anfOhneWofuer: true,
      funktionen: 'docs/shared/funktionen', spec: null },
    { name: 'virtual', docs: 'docs/virtual', index: 'docs/virtual/README.md', idPattern: '^VIR-[0-9]+$', idExample: 'VIR-12', anfOhneWofuer: false,
      funktionen: null, spec: 'docs/virtual/spec' },
    { name: 'devices', docs: 'docs/devices', index: 'docs/devices/README.md', idPattern: '^DEV-[0-9]+$', idExample: 'DEV-12', anfOhneWofuer: false,
      funktionen: null, spec: null },
  ],
  claude: { dir: '.claude', index: 'CLAUDE.md' },
  skillPathRoots: ['docs', 'scripts', 'src', 'tests'],

  tests: {
    root: 'tests',
    apps: ['tests/editor', 'tests/viewer', 'tests/virtual', 'tests/devices', 'tests/suite', 'tests/shared', 'tests/styleguide'],
    stages: {
      unit: ['tests/*/unit', 'tests/*/component'],
      ref: ['tests/*/unit', 'tests/*/component'],
      contract: ['tests/*/contract'],
      browser: ['tests/*/browser'],
    },
    vitestDirs: ['tests'],
    slowList: 'tests/setup/slow-tests.json',
    e2eProjects: {
      viewer: 'tests/viewer/e2e',
      editor: 'tests/editor/e2e',
      'editor-dev': 'tests/editor/e2e-dev',
      styleguide: 'tests/styleguide/e2e',
      virtual: 'tests/virtual/e2e',
      docker: 'tests/editor/e2e-docker',
      umgebung: 'tests/shared/e2e',
    },
    e2eDirs: ['tests/viewer/e2e', 'tests/editor/e2e', 'tests/editor/e2e-dev', 'tests/editor/e2e-docker', 'tests/styleguide/e2e', 'tests/virtual/e2e', 'tests/shared/e2e', 'tests/support/e2e'],
    setup: 'tests/setup',
    generated: { results: 'tests/results', report: 'tests/report' },
    abdeckungKarte: 'tests/results/abdeckung/karte.json.gz',
    anforderungRefs: ['tests'],
  },

  runtime: {
    node: ['src/editor/server/**/*.{js,mjs}', 'src/editor/desktop/*.{js,mjs}', 'src/suite/**/*.{js,mjs}', 'src/shared/server/**/*.{js,mjs}', 'src/shared/desktop-kit/**/*.mjs', 'src/shared/repo/**/*.mjs', 'scripts/**/*.{js,mjs}', '*.config.mjs', 'tests/**/*.mjs'],
    libSource: ['src/shared/knx-convert/src/**/*.js'],
    libTests: ['tests/shared/unit/knx-convert/**/*.mjs'],
    core: ['src/shared/core/**/*.js', 'src/editor/core/**/*.js'],
    worker: ['src/viewer/worker/**/*.js'],
    browser: ['src/shared/ui/**/*.js', 'src/editor/ui/**/*.js', 'src/editor/extensions/**/*.js', 'src/shared/extensions/**/*.js', 'src/shared/device/**/*.js', 'src/shared/platform/**/*.js', 'src/shared/boot/**/*.js',
      'src/editor/web/**/*.js', 'src/viewer/web/**/*.js', 'src/styleguide/**/*.js'],
    noModuleState: ['src/shared/ui/**/*.js', 'src/editor/ui/**/*.js', 'src/shared/device/**/*.js', 'src/shared/core/**/*.js', 'src/editor/core/**/*.js'],
    noFetch: ['src/shared/ui/**/*.js', 'src/editor/ui/**/*.js', 'src/shared/device/**/*.js'],
    virtualNode: { files: ['src/virtual/**/*.{js,mjs}', 'scripts/virtual/**/*.{js,mjs}', 'tests/virtual/**/*.{js,mjs}'], ignores: ['src/virtual/ui/**'] },
    virtualUi: ['src/virtual/ui/**/*.{js,mjs}'],
    virtualUiApi: 'src/virtual/ui/api.js',
    devicesNode: { files: ['src/devices/**/*.{js,mjs}'], ignores: ['src/devices/ui/**'] },
    devicesUi: ['src/devices/ui/**/*.{js,mjs}'],
    devicesUiApi: 'src/devices/ui/api.js',
    browserTests: ['tests/*/component/**/*.mjs', 'tests/virtual/unit/ui/**/*.mjs', 'tests/*/browser/**/*.mjs', 'tests/*/e2e*/**/*.mjs', 'tests/support/e2e/**/*.mjs'],
  },

  virtualBoundary: {
    forbiddenDirs: [
      ['src/editor/', 'OpenKNX Editor (Server, Oberfläche, Kern, Desktop)'],
      ['src/viewer/', 'OpenKNX Viewer (Oberfläche, Worker)'],
      ['src/styleguide/', 'Musterseite'],
      ['src/shared/boot/', 'App-Start von Editor und Viewer'],
      ['src/shared/knx-convert/', 'Konverter-Bibliothek'],
      ['src/shared/server/', 'Node-Bausteine für Server (KNXnet/IP-Suche, Verbindungsablage)'],
      ['data/', 'Nutzerdaten'],
      ['ref/', 'Referenzdaten'],
    ],
    forbiddenFiles: [
      ['^scripts/(?!virtual/)', 'Skripte der anderen Anwendungen'],
      [`^tests/(?!virtual/|${testsSupport.slice('tests/'.length)}/)`, 'Tests der anderen Anwendungen'],
      ['^src/shared/ui/project-', 'Projekte'],
      ['^src/shared/ui/(?:settings-view|connections-section)\\.js$', 'Datenhaltung (Einstellungen/Verbindungen)'],
      ['^src/shared/platform/(?:settings|auth)\\.js$', 'Datenhaltung (Einstellungen/Anmeldung)'],
      ['^src/shared/core/knxproj-(?:write|import|read)\\.js$', 'Projekte (.knxproj lesen/schreiben)'],
    ],
    layerOnly: {
      'src/shared/desktop-kit/': { layers: ['desktop', 'scripts'], reason: 'Desktop-Bausteine (nur src/virtual/desktop und scripts/virtual)' },
      'src/shared/repo/': { layers: ['scripts', 'tests'], reason: 'Wurzel und Layout des Repos (nur scripts/virtual und tests/virtual)' },
      [`${testsSupport}/`]: { layers: ['tests', 'scripts'], reason: 'gemeinsame Test-Infrastruktur (nur aus tests/virtual und scripts/virtual, z. B. die Test-Applikationen des Simulators)' },
    },
    accessDir: 'src/shared/server/access/',
    scrubFile: 'src/shared/server/path-scrub.js',
    staticFile: 'src/shared/server/static-files.js',
    staticCompanions: ['src/shared/server/csp.js'],
    reloadFile: 'src/shared/server/dev-reload.js',
    durableFile: 'src/shared/server/durable-write.js',
    dataLayoutFile: 'src/shared/repo/data-layout.mjs',
    secureDir: 'src/shared/server/knx-secure/',
    masterDir: 'src/shared/server/knx-master/',
    masterCompanions: ['src/shared/server/read-safe.js', 'src/shared/server/rename-retry.mjs'],
    splashFiles: ['src/shared/boot/splash.js', 'src/shared/boot/splash.css'],
    assetDirs: ['src/shared/design/', 'src/shared/assets/'],
    noImportFrom: ['src/editor', 'src/viewer', 'src/shared', 'src/styleguide'],
  },
};

const freeze = (o) => { if (o && typeof o === 'object' && !Object.isFrozen(o)) { Object.freeze(o); Object.values(o).forEach(freeze); } return o; };
freeze(LAYOUT);

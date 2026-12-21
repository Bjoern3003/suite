
export const DATA_FORMAT = 1;

function trennzeichen(pfad) {
  return /^[A-Za-z]:|\\/.test(String(pfad)) && !String(pfad).startsWith('/') ? '\\' : '/';
}

function verbinden(basis, ...teile) {
  const sep = trennzeichen(basis);
  let ergebnis = String(basis).replace(/[\\/]+$/, '') || (sep === '/' ? '' : String(basis));
  for (const teil of teile) ergebnis += sep + teil;
  return ergebnis;
}

export function suiteRoot({ platform = 'linux', env = {}, repoRoot, mode = 'dev', override = null } = {}) {
  if (override) return override;
  if (mode === 'docker') return '/data';
  if (mode === 'dev') {
    if (!repoRoot) throw new Error('suiteRoot: repoRoot fehlt (Modus dev)');
    return verbinden(repoRoot, 'data');
  }
  if (mode !== 'desktop') throw new Error(`suiteRoot: unbekannter Modus ${mode}`);
  const home = env.HOME || env.USERPROFILE || '';
  if (platform === 'win32') {
    const lokal = env.LOCALAPPDATA || (env.USERPROFILE ? verbinden(env.USERPROFILE, 'AppData', 'Local') : '');
    if (!lokal) throw new Error('suiteRoot: LOCALAPPDATA fehlt');
    return verbinden(lokal, 'OpenKNX', 'Suite');
  }
  if (platform === 'darwin') {
    if (!home) throw new Error('suiteRoot: HOME fehlt');
    return verbinden(home, 'Library', 'Application Support', 'OpenKNX', 'Suite');
  }
  const daten = env.XDG_DATA_HOME || (home ? verbinden(home, '.local', 'share') : '');
  if (!daten) throw new Error('suiteRoot: HOME fehlt');
  return verbinden(daten, 'OpenKNX', 'Suite');
}

function desktop(dir, mitView) {
  const d = verbinden(dir, 'desktop');
  const r = { dir: d, browser: verbinden(d, 'browser'), window: verbinden(d, 'window.json') };
  if (mitView) r.view = verbinden(d, 'view.json');
  return r;
}

export function dataLayout(root) {
  const j = (...t) => verbinden(root, ...t);
  const catalogDir = j('shared', 'catalog');
  const editorDir = j('editor');
  const devicesDir = j('devices');
  const virtualDir = j('virtual');
  const suiteDir = j('suite');
  return {
    root,
    version: j('version.json'),
    shared: {
      dir: j('shared'),
      catalogDir,
      catalogIndex: verbinden(catalogDir, 'catalog.json'),
      catalogBak: verbinden(catalogDir, 'catalog.bak.json'),
      products: verbinden(catalogDir, 'products'),
      catalogState: verbinden(catalogDir, 'state'),
      catalogOnline: verbinden(catalogDir, 'online'),
      master: j('shared', 'master'),
      vendorIcons: j('shared', 'icons', 'vendor'),
      connections: j('shared', 'connections.json'),
      connectionsBak: j('shared', 'connections.bak.json'),
      language: j('shared', 'language.json'),
      languageBak: j('shared', 'language.bak.json'),
      keyring: j('shared', 'keyring.knxkeys'),
      keyringBak: j('shared', 'keyring.bak.knxkeys'),
      keyringLock: j('shared', 'keyring.lock'),
      keyringDamaged: j('shared', 'keyring.damaged-'),
    },
    editor: {
      dir: editorDir,
      projects: verbinden(editorDir, 'projects'),
      settings: verbinden(editorDir, 'settings.json'),
      settingsBak: verbinden(editorDir, 'settings.bak.json'),
      secureAccess: verbinden(editorDir, 'secure-access.json'),
      interfaceApdu: verbinden(editorDir, 'interface-apdu.json'),
      work: verbinden(editorDir, 'work'),
      uploads: verbinden(editorDir, 'work', 'uploads'),
      exports: verbinden(editorDir, 'work', 'exports'),
      cache: verbinden(editorDir, 'cache'),
      modelCache: verbinden(editorDir, 'cache', 'models'),
      parCache: verbinden(editorDir, 'cache', 'par'),
      logs: verbinden(editorDir, 'logs'),
      telegramLog: verbinden(editorDir, 'logs', 'telegram.log'),
      editorLog: verbinden(editorDir, 'logs', 'editor.log'),
      view: verbinden(editorDir, 'view.json'),
      desktop: desktop(editorDir, true),
    },
    devices: {
      dir: devicesDir,
      devicesJson: verbinden(devicesDir, 'devices.json'),
      catalog: verbinden(devicesDir, 'catalog'),
      settings: verbinden(devicesDir, 'settings.json'),
      settingsBak: verbinden(devicesDir, 'settings.bak.json'),
      logs: verbinden(devicesDir, 'logs'),
      view: verbinden(devicesDir, 'view.json'),
      desktop: desktop(devicesDir, true),
    },
    virtual: {
      dir: virtualDir,
      states: verbinden(virtualDir, 'states'),
      defaultState: verbinden(virtualDir, 'states', 'default.xml'),
      settings: verbinden(virtualDir, 'settings.json'),
      logs: verbinden(virtualDir, 'logs'),
      desktop: desktop(virtualDir, false),
    },
    suite: {
      dir: suiteDir,
      logs: verbinden(suiteDir, 'logs'),
      updateCheck: verbinden(suiteDir, 'update-check.json'),
      desktop: desktop(suiteDir, false),
    },
  };
}

export function projectLayout(projectDir) {
  const work = verbinden(projectDir, 'work');
  return {
    dir: projectDir,
    checkpoints: verbinden(projectDir, 'checkpoints'),
    backups: verbinden(projectDir, 'backups'),
    legacyArchive: verbinden(projectDir, 'archive'),
    work: {
      dir: work,
      rekey: verbinden(work, 'rekey'),
      restore: verbinden(work, 'restore'),
      upgrade: verbinden(work, 'upgrade'),
      products: verbinden(work, 'products'),
    },
    cache: verbinden(projectDir, 'cache'),
  };
}

export function parseDataArg(argv) {
  const a = Array.isArray(argv) ? argv : [];
  for (let i = 0; i < a.length; i++) {
    const s = String(a[i]);
    if (s === '--data') {
      const w = a[i + 1];
      return w !== undefined && !String(w).startsWith('--') && String(w) !== '' ? String(w) : null;
    }
    if (s.startsWith('--data=')) return s.slice(7) || null;
  }
  return null;
}

import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createStaticFiles, TYPES, LICENSES_FILE, LICENSES_TYPES } from '../../shared/server/static-files.js';

export { LICENSES_FILE };

export const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');

export const PAGE = 'src/devices/ui/index.html';
export const ERLAUBT = ['src/devices/ui/', 'src/devices/core/', 'src/devices/usb/', 'src/devices/checksum/', 'src/devices/flash-web/', 'src/devices/catalog/model/', 'src/devices/i18n/', 'src/shared/design/', 'src/shared/ui/', 'src/shared/core/', 'src/shared/assets/'];
export const ERLAUBTE_DATEIEN = ['src/shared/platform/view-storage.js', 'src/shared/platform/window-identity.js', 'src/shared/boot/splash.js', 'src/shared/boot/splash.css'];
export const GESPERRT = [
  /^src\/shared\/ui\/project-/,
  /^src\/shared\/ui\/settings-view\.js$/,
  /^src\/shared\/core\/knxproj-(?:write|import|read)\.js$/,
];
export const TYPEN = TYPES;

export const DEV_RELOAD_DIRS = ['src/devices/ui', 'src/devices/i18n', 'src/shared/ui', 'src/shared/design', 'src/shared/assets', 'src/shared/platform', 'src/shared/boot'];
export const DEV_RELOAD_ONLY = ['src/devices/ui', 'src/devices/i18n', 'src/shared/ui', 'src/shared/design', 'src/shared/assets', 'src/shared/platform/view-storage.js', 'src/shared/platform/window-identity.js', 'src/shared/boot/splash.js', 'src/shared/boot/splash.css'];
export const RESTART_PATHS = [
  ...['bin', 'catalog', 'checksum', 'core', 'desktop', 'discovery', 'drives', 'filetransfer', 'flash', 'flash-web', 'projects', 'serial', 'server', 'store', 'system', 'usb', 'usb-list'].map((d) => `src/devices/${d}`),
  'src/shared/core', 'src/shared/server',
];

export function createStatic({ root = REPO_ROOT } = {}) {
  const files = createStaticFiles({ root, allow: ERLAUBT, files: [...ERLAUBTE_DATEIEN, LICENSES_FILE], fileTypes: LICENSES_TYPES, deny: GESPERRT, pages: { '/': PAGE, '/index.html': PAGE }, revalidate: true });
  const repoPfad = (urlPath) => {
    if (urlPath === '/' || urlPath === '/index.html') return false;
    const r = files.resolve(urlPath);
    return r !== null && r.file === files.resolve('/')?.file;
  };
  return { root: files.root, resolve: (p) => (repoPfad(p) ? null : files.resolve(p)), serve: (req, res, p) => (repoPfad(p) ? false : files.serve(req, res, p)) };
}

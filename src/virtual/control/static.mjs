import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createStaticFiles, TYPES, LICENSES_FILE, LICENSES_TYPES } from '../bridge/server-static.mjs';

export { LICENSES_FILE };

export const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');

export const ERLAUBT = ['src/virtual/ui/', 'src/virtual/i18n/', 'src/shared/design/', 'src/shared/ui/', 'src/shared/core/', 'src/shared/assets/'];
export const ERLAUBTE_DATEIEN = [
  'src/shared/platform/sandbox.js', 'src/shared/platform/sandbox-worker.js', 'src/shared/platform/image-src.js',
  'src/shared/device/source.js', 'src/shared/device/structure.js', 'src/shared/device/app-title.js', 'src/shared/device/calc-hold.js',
  'src/shared/boot/splash.js', 'src/shared/boot/splash.css',
  'src/shared/platform/view-storage.js',
];
export const GESPERRT = [
  /^src\/shared\/ui\/project-/,
  /^src\/shared\/ui\/(?:settings-view|connections-section)\.js$/,
  /^src\/shared\/platform\/(?:settings|auth)\.js$/,
  /^src\/shared\/core\/knxproj-(?:write|import|read)\.js$/,
];
export const TYPEN = TYPES;

export const DEV_RELOAD_DIRS = ['src/virtual/ui', 'src/shared/ui', 'src/shared/design', 'src/shared/assets', 'src/shared/platform', 'src/shared/device', 'src/shared/boot'];
export const DEV_RELOAD_ONLY = ['src/virtual/ui', 'src/shared/ui', 'src/shared/design', 'src/shared/assets', ...ERLAUBTE_DATEIEN];

export function createStatic({ root = REPO_ROOT } = {}) {
  return createStaticFiles({ root, allow: ERLAUBT, files: [...ERLAUBTE_DATEIEN, LICENSES_FILE], fileTypes: LICENSES_TYPES, deny: GESPERRT, revalidate: true });
}

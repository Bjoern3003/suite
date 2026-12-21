import fs from 'node:fs';
import path from 'node:path';

export const WINDOW_ICON_NAME = 'icon.png';

export function windowIconOption(appPath, { platform = process.platform, exists = fs.existsSync } = {}) {
  if (platform !== 'linux' || !appPath) return {};
  const icon = path.join(appPath, WINDOW_ICON_NAME);
  return exists(icon) ? { icon } : {};
}

export function copyWindowIcon(resourcesDir, stageDir) {
  const src = path.join(resourcesDir, WINDOW_ICON_NAME);
  if (!fs.existsSync(src)) return false;
  fs.mkdirSync(stageDir, { recursive: true });
  fs.copyFileSync(src, path.join(stageDir, WINDOW_ICON_NAME));
  return true;
}

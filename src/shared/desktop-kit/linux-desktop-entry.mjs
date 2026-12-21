import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { WINDOW_ICON_NAME } from './window-icon.mjs';

export function desktopEntryId(appPath, { readFile = fs.readFileSync } = {}) {
  try {
    const name = JSON.parse(readFile(path.join(appPath, 'package.json'), 'utf8')).desktopName;
    return typeof name === 'string' && name ? name.replace(/\.desktop$/, '') : null;
  } catch { return null; }
}

export function quoteExecArg(arg) {
  const inner = arg.replace(/[\\"`$]/g, (c) => `\\${c}`).replace(/\\/g, '\\\\').replace(/%/g, '%%');
  return `"${inner}"`;
}

export function desktopActionLines(actions, appImage) {
  const ok = (Array.isArray(actions) ? actions : []).filter((a) => a && /^[A-Za-z][A-Za-z0-9-]*$/.test(a.id ?? '') && a.name && (a.args ?? []).every((x) => /^--[a-z][a-z0-9-]*$/.test(x)));
  if (!ok.length) return [];
  const lines = [`Actions=${ok.map((a) => a.id).join(';')};`];
  for (const a of ok) {
    lines.push('', `[Desktop Action ${a.id}]`, `Name=${a.name}`);
    for (const [lang, text] of Object.entries(a.names ?? {})) if (/^[a-z]{2,3}(_[A-Z]{2})?$/.test(lang) && text) lines.push(`Name[${lang}]=${text}`);
    lines.push(`Exec=${[quoteExecArg(appImage), ...(a.args ?? [])].join(' ')}`);
  }
  return lines;
}

export function desktopEntryText({ id, name, appImage, iconPath, comment, categories = 'Utility;', actions = [] }) {
  const aktionen = desktopActionLines(actions, appImage);
  const lines = [
    '[Desktop Entry]', 'Type=Application', `Name=${name}`,
    ...(comment ? [`Comment=${comment}`] : []),
    `Exec=${quoteExecArg(appImage)} %U`, `Icon=${iconPath}`, `StartupWMClass=${id}`, 'Terminal=false', `Categories=${categories}`,
    ...aktionen,
  ];
  return `${lines.join('\n')}\n`;
}

export function ensureLinuxDesktopEntry({ appPath, name, comment, categories, actions, id = desktopEntryId(appPath), env = process.env, platform = process.platform, home = os.homedir(), fsApi = fs, log = () => {} }) {
  if (platform !== 'linux' || !env.APPIMAGE || !id || !name) return null;
  try {
    const data = env.XDG_DATA_HOME || path.join(home, '.local', 'share');
    const iconPath = path.join(data, 'icons', 'hicolor', '512x512', 'apps', `${id}.png`);
    const desktopPath = path.join(data, 'applications', `${id}.desktop`);
    let changed = false;
    const src = path.join(appPath, WINDOW_ICON_NAME);
    if (fsApi.existsSync(src)) {
      const bytes = fsApi.readFileSync(src);
      const old = fsApi.existsSync(iconPath) ? fsApi.readFileSync(iconPath) : null;
      if (!old || !Buffer.from(old).equals(Buffer.from(bytes))) {
        fsApi.mkdirSync(path.dirname(iconPath), { recursive: true });
        fsApi.writeFileSync(iconPath, bytes);
        changed = true;
      }
    }
    const text = desktopEntryText({ id, name, appImage: env.APPIMAGE, iconPath, comment, categories, actions });
    const current = fsApi.existsSync(desktopPath) ? String(fsApi.readFileSync(desktopPath, 'utf8')) : null;
    if (current !== text) {
      fsApi.mkdirSync(path.dirname(desktopPath), { recursive: true });
      fsApi.writeFileSync(desktopPath, text);
      changed = true;
    }
    if (changed) log(`Desktop-Datei aktualisiert: ${desktopPath}`);
    return { changed };
  } catch (e) {
    try { log(`Desktop-Datei nicht angelegt: ${e?.message ?? e}`); } catch { }
    return null;
  }
}

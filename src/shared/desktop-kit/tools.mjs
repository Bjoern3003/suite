import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { REPO_ROOT } from './workdir.mjs';
import { LAYOUT } from '../repo/layout.mjs';

export const TOOLS_DIR = path.join(REPO_ROOT, ...LAYOUT.shared.electron.split('/'));

export const builderCli = (appDesktopDir) => path.posix.join(path.posix.relative(appDesktopDir, LAYOUT.shared.electron), 'node_modules', 'electron-builder', 'cli.js');
export const BUILDER_CLI = builderCli(LAYOUT.apps.editor.desktop);

export const toolBin = (name, tools = TOOLS_DIR) => path.join(tools, 'node_modules', '.bin', process.platform === 'win32' ? `${name}.cmd` : name);

export function toolEnv(env = process.env, nodeVersion = process.versions.node) {
  const [major, minor] = nodeVersion.split('.').map(Number);
  if (major > 22 || (major === 22 && minor >= 12)) return env;
  const opts = env.NODE_OPTIONS ?? '';
  return opts.includes('--experimental-require-module') ? env : { ...env, NODE_OPTIONS: `${opts} --experimental-require-module`.trim() };
}

export function toolCommand(cmd, args, platform = process.platform) {
  if (platform !== 'win32') return { cmd, args };
  const quote = (v) => (/[\s()]/.test(v) ? `"${v}"` : v);
  return { cmd: quote(cmd), args: args.map(quote) };
}

export const winTargetArgs = (platform = process.platform, ziele = ['portable']) => (platform === 'linux' ? ['--win', ...ziele, '--x64'] : []);

export function runTool(cmd, args, { cwd = TOOLS_DIR, env = {} } = {}) {
  const c = toolCommand(cmd, args);
  const r = spawnSync(c.cmd, c.args, { cwd, stdio: 'inherit', shell: process.platform === 'win32', env: { ...toolEnv(), ...env } });
  if (r.status !== 0) throw new Error(`${path.basename(cmd)} ${args.join(' ')} fehlgeschlagen (Code ${r.status})`);
}

export function toolsCurrent(desktop = TOOLS_DIR) {
  const { devDependencies } = JSON.parse(fs.readFileSync(path.join(desktop, 'package.json'), 'utf8'));
  return Object.entries(devDependencies).every(([name, want]) => {
    try { return JSON.parse(fs.readFileSync(path.join(desktop, 'node_modules', name, 'package.json'), 'utf8')).version === want; } catch { return false; }
  });
}

export function ensureTools(desktop = TOOLS_DIR) {
  if (toolsCurrent(desktop) && fs.existsSync(toolBin('electron', desktop)) && fs.existsSync(toolBin('electron-builder', desktop))) return;
  console.log(`Werkzeuge fehlen oder veraltet – npm ci in ${LAYOUT.shared.electron}/ …`);
  const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
  runTool(npm, [fs.existsSync(path.join(desktop, 'package-lock.json')) ? 'ci' : 'install', '--no-audit', '--no-fund'], { cwd: desktop });
}

import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { inspect } from 'node:util';
import { randomInt } from 'node:crypto';
import { suiteRoot, dataLayout, parseDataArg } from '../repo/data-layout.mjs';
import { VIEW_FILE } from './view-store.mjs';

export const LOG_MAX_BYTES = 2 * 1024 * 1024;
export const DEFAULT_SIZE = { width: 1440, height: 900 };
export const MIN_SIZE = { width: 800, height: 500 };

const pathFor = (p) => (/^[A-Za-z]:|\\/.test(p) ? path.win32 : path.posix);

export function desktopPlace({ program, logName }, { env = process.env, platform = process.platform, home = os.homedir(), argv = process.argv } = {}) {
  const override = parseDataArg(argv);
  const root = suiteRoot({ mode: 'desktop', platform, env: { HOME: home, ...env }, override: override ? path.resolve(override) : null });
  const layout = dataLayout(root);
  const area = layout[program];
  const P = pathFor(root);
  return {
    root, layout, dir: area.dir, data: area.dir,
    profile: area.desktop.browser, window: area.desktop.window, view: area.desktop.view ?? P.join(area.desktop.dir, VIEW_FILE),
    logsDir: area.logs, log: P.join(area.logs, logName),
  };
}

export function redirectElectronPaths(app, { profile, logsDir }) {
  const P = pathFor(profile);
  fs.mkdirSync(profile, { recursive: true });
  fs.mkdirSync(logsDir, { recursive: true });
  app.setPath('userData', profile);
  app.setPath('sessionData', profile);
  app.setPath('crashDumps', P.join(profile, 'crashes'));
  app.setAppLogsPath(logsDir);
}

export const DESKTOP_HOST = '127.0.0.1';
export const DESKTOP_PORT_MIN = 10000;
export const DESKTOP_PORT_MAX = 65535;
export const DESKTOP_PORT_TRIES = 40;

export function randomDesktopPort({ random = randomInt, avoid = [] } = {}) {
  const skip = new Set(avoid);
  for (let i = 0; i < 1000; i++) {
    const p = random(DESKTOP_PORT_MIN, DESKTOP_PORT_MAX + 1);
    if (Number.isInteger(p) && p >= DESKTOP_PORT_MIN && p <= DESKTOP_PORT_MAX && !skip.has(p)) return p;
  }
  throw new Error('Kein zufälliger Port außerhalb der festen Ports gefunden.');
}

export function* randomDesktopPorts({ tries = DESKTOP_PORT_TRIES, ...opts } = {}) {
  const seen = new Set();
  while (seen.size < tries) {
    const p = randomDesktopPort(opts);
    if (seen.has(p)) continue;
    seen.add(p);
    yield p;
  }
}

export function portFree(port, host = DESKTOP_HOST) {
  return new Promise((resolve) => {
    const s = net.createServer();
    s.once('error', () => resolve(false));
    s.listen(port, host, () => s.close(() => resolve(true)));
  });
}

export async function startOnFreeDesktopPort(start, argv, options = {}, { portOption, inUse, isFree = portFree, random, avoid = [], tries = DESKTOP_PORT_TRIES } = {}) {
  for (const port of randomDesktopPorts({ tries, avoid, ...(random ? { random } : {}) })) {
    if (!await isFree(port, DESKTOP_HOST)) continue;
    const lines = [];
    const r = await start(argv, { ...options, [portOption]: port, err: (line) => { lines.push(String(line)); options.err?.(line); } });
    if (r.code === 0 || !lines.some((l) => inUse.test(l))) return r;
  }
  options.err?.(`No free port between ${DESKTOP_PORT_MIN} and ${DESKTOP_PORT_MAX}.`);
  return { code: 1 };
}

export function createLog(file, { maxBytes = LOG_MAX_BYTES, now = () => new Date(), rename = fs.renameSync } = {}) {
  try { if (fs.statSync(file).size > maxBytes) rename(file, `${file}.1`); } catch { }
  return (...parts) => {
    const part = (p) => {
      if (p instanceof Error) return p.stack || p.message;
      if (typeof p === 'string') return p;
      try { const j = JSON.stringify(p); if (typeof j === 'string') return j; } catch { }
      try { return inspect(p, { depth: 3, breakLength: Infinity }); } catch { return String(p); }
    };
    const text = parts.map(part).join(' ');
    try { fs.appendFileSync(file, `${now().toISOString()} ${text}\n`); } catch { }
  };
}

export function loadWindowState(file) {
  try {
    const s = JSON.parse(fs.readFileSync(file, 'utf8'));
    const b = s?.bounds;
    const ok = b && ['x', 'y', 'width', 'height'].every((k) => Number.isFinite(b[k])) && b.width >= MIN_SIZE.width && b.height >= MIN_SIZE.height;
    return { bounds: ok ? { x: b.x, y: b.y, width: b.width, height: b.height } : undefined, maximized: s?.maximized === true };
  } catch { return null; }
}

export function saveWindowState(file, { bounds, maximized, zoom }, { rename = fs.renameSync } = {}) {
  try {
    const tmp = `${file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify({ bounds, maximized: !!maximized, ...(Number.isFinite(zoom) ? { zoom } : {}) }));
    rename(tmp, file);
  } catch { }
}

export function isWayland(env = process.env) {
  return env.XDG_SESSION_TYPE === 'wayland' || !!env.WAYLAND_DISPLAY;
}

export function initialWindow(state, workAreas, { platform = process.platform, env = process.env } = {}) {
  if (!state) return { ...DEFAULT_SIZE, maximized: true };
  const b = state.bounds;
  const areas = (workAreas || []).filter((a) => a && a.width > 0 && a.height > 0);
  const visible = b && areas.some((a) => b.x + b.width - 100 > a.x && b.x + 100 < a.x + a.width && b.y >= a.y - 10 && b.y + 30 < a.y + a.height);
  if (!visible) return { ...DEFAULT_SIZE, maximized: state.maximized };
  const size = { width: Math.max(b.width, MIN_SIZE.width), height: Math.max(b.height, MIN_SIZE.height) };
  if (platform === 'linux' && isWayland(env)) return { ...size, maximized: state.maximized };
  return { x: b.x, y: b.y, ...size, maximized: state.maximized };
}

export function isAppUrl(target, origin) {
  try { return new URL(target).origin === origin; } catch { return false; }
}

export function isExternalUrl(target) {
  try { return ['http:', 'https:', 'mailto:'].includes(new URL(target).protocol); } catch { return false; }
}

export function claimSingleInstance(app, getWindow, { onSecond } = {}) {
  if (!app.requestSingleInstanceLock()) {
    app.quit();
    return false;
  }
  app.on('second-instance', (event, argv, workingDirectory) => {
    if (typeof onSecond === 'function') { onSecond(argv ?? [], workingDirectory); return; }
    const win = getWindow();
    if (!win) return;
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
  });
  return true;
}

export const APPARMOR_USERNS_FILE = '/proc/sys/kernel/apparmor_restrict_unprivileged_userns';
export function needsNoSandbox({ platform = process.platform, env = process.env, readFile = (f) => fs.readFileSync(f, 'utf8') } = {}) {
  if (platform !== 'linux' || !env.APPIMAGE) return false;
  try { return String(readFile(APPARMOR_USERNS_FILE)).trim() === '1'; } catch { return false; }
}

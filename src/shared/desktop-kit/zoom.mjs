import fs from 'node:fs';

export const ZOOM_STEPS = Object.freeze([25, 33, 50, 67, 75, 80, 90, 100, 110, 125, 150, 175, 200, 250, 300, 400, 500]);
export const ZOOM_DEFAULT = 100;

export function normalizeZoom(value) {
  return ZOOM_STEPS.includes(value) ? value : ZOOM_DEFAULT;
}

export function nextZoom(level, direction) {
  const cur = Number.isFinite(level) ? level : ZOOM_DEFAULT;
  if (direction === 'in') return ZOOM_STEPS.find((s) => s > cur) ?? ZOOM_STEPS[ZOOM_STEPS.length - 1];
  if (direction === 'out') return [...ZOOM_STEPS].reverse().find((s) => s < cur) ?? ZOOM_STEPS[0];
  return normalizeZoom(cur);
}

export function zoomKeyAction(input, platform = process.platform) {
  if (!input || input.type !== 'keyDown' || input.alt) return null;
  const mod = platform === 'darwin' ? input.meta && !input.control : input.control && !input.meta;
  if (!mod) return null;
  if (input.key === '+' || input.key === '=' || input.code === 'NumpadAdd') return 'in';
  if (input.key === '-' || input.code === 'NumpadSubtract') return 'out';
  if (input.key === '0') return 'reset';
  return null;
}

export function zoomMenu(labels, zoom = {}) {
  return {
    label: labels.menu,
    submenu: [
      { label: labels.in, accelerator: 'CommandOrControl+Plus', click: () => zoom.step?.('in') },
      { label: labels.out, accelerator: 'CommandOrControl+-', click: () => zoom.step?.('out') },
      { label: labels.reset, accelerator: 'CommandOrControl+0', click: () => zoom.reset?.() },
    ],
  };
}

export function loadZoom(file) {
  try { return normalizeZoom(JSON.parse(fs.readFileSync(file, 'utf8'))?.zoom); } catch { return ZOOM_DEFAULT; }
}

export function attachZoom(win, { level = ZOOM_DEFAULT, platform = process.platform, onChange } = {}) {
  const wc = win.webContents;
  let current = normalizeZoom(level);
  const apply = () => { if (!wc.isDestroyed?.()) wc.setZoomFactor(current / 100); };
  const set = (next) => {
    if (next === current) return;
    current = next;
    apply();
    onChange?.(current);
  };
  const ctl = {
    get level() { return current; },
    step: (direction) => set(nextZoom(current, direction)),
    reset: () => set(ZOOM_DEFAULT),
  };
  wc.on('before-input-event', (event, input) => {
    const action = zoomKeyAction(input, platform);
    if (!action) return;
    event.preventDefault();
    if (action === 'reset') ctl.reset(); else ctl.step(action);
  });
  wc.on('zoom-changed', (event, direction) => ctl.step(direction));
  wc.on('dom-ready', apply);
  wc.on('did-finish-load', apply);
  apply();
  return ctl;
}

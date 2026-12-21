
export const SHOW_AFTER_LOAD_MS = 1500;
export const SHOW_AFTER_CREATE_MS = 8000;

export function showWindowSafely(win, { maximized = false, log = () => {}, platform = process.platform, setTimer = setTimeout, clearTimer = clearTimeout,
  afterLoadMs = SHOW_AFTER_LOAD_MS, afterCreateMs = SHOW_AFTER_CREATE_MS } = {}) {
  let done = false;
  const timers = [];
  const show = (why) => {
    if (done) return;
    done = true;
    for (const t of timers) clearTimer(t);
    try {
      if (maximized && platform !== 'linux') win.maximize();
      win.show();
      if (maximized && platform === 'linux') win.maximize();
    } catch (e) { log('Fenster zeigen fehlgeschlagen:', e); }
    if (why) log(`Fenster ohne ready-to-show gezeigt (${why})`);
  };
  win.once('ready-to-show', () => show(null));
  win.webContents.once('did-finish-load', () => { if (!done) timers.push(setTimer(() => show(`${afterLoadMs} ms nach did-finish-load`), afterLoadMs)); });
  timers.push(setTimer(() => show(`${afterCreateMs} ms nach Erzeugung, Seite nicht geladen`), afterCreateMs));
  return { shown: () => done };
}

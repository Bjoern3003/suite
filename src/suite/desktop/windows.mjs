import { WINDOW_NAMES } from './routing.mjs';

export function bringToFront(win) {
  if (!win || win.isDestroyed?.()) return false;
  if (win.isMinimized?.()) win.restore();
  if (!win.isVisible?.()) return true;
  win.show();
  win.focus();
  return true;
}

export function createWindowManager({ create, log = () => {} }) {
  const wins = new Map();
  const live = (w) => Boolean(w) && !w.isDestroyed?.();
  function show(name) {
    if (!WINDOW_NAMES.includes(name)) throw new Error(`Unbekanntes Fenster: ${name}`);
    const old = wins.get(name);
    if (live(old)) { bringToFront(old); log(`Fenster „${name}“ nach vorn geholt`); return old; }
    const win = create(name);
    log(`Fenster „${name}“ geöffnet`);
    wins.set(name, win);
    win.once('closed', () => { if (wins.get(name) === win) wins.delete(name); log(`Fenster „${name}“ geschlossen`); });
    return win;
  }
  return {
    show,
    open: (names) => names.map((n) => show(n)),
    get: (name) => { const w = wins.get(name); return live(w) ? w : null; },
    openNames: () => [...wins.entries()].filter(([, w]) => live(w)).map(([n]) => n),
    count: () => [...wins.values()].filter(live).length,
    closeAll: () => { for (const w of [...wins.values()]) if (live(w)) w.close(); },
  };
}

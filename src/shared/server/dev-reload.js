
import fs from 'node:fs';
import path from 'node:path';

export const DEBOUNCE_MS = 400;

export function relevant(rel, skip = [], only = null) {
  const p = String(rel ?? '').split(path.sep).join('/').replaceAll('\\', '/');
  if (!p || p.endsWith('/')) return false;
  if (/\.md$/i.test(p)) return false;
  if (skip.some((d) => p === d || p.startsWith(`${d}/`))) return false;
  if (only && !only.some((d) => p === d || p.startsWith(`${d}/`))) return false;
  return true;
}

export function watchDirs({ root, dirs, skip = [], only = null, send, watch = fs.watch, debounceMs = DEBOUNCE_MS, log = () => {} }) {
  const watchers = [];
  let timer = null;
  for (const dir of dirs) {
    const abs = path.join(root, dir);
    if (!fs.existsSync(abs)) continue;
    try {
      const w = watch(abs, { recursive: true }, (event, name) => {
        if (!name) return;
        if (!relevant(path.join(dir, String(name)), skip, only)) return;
        clearTimeout(timer);
        timer = setTimeout(() => { timer = null; send('reload'); }, debounceMs);
        timer.unref?.();
      });
      w.on?.('error', (e) => log(`Watcher ${dir}: ${e?.message ?? e}`));
      watchers.push(w);
    } catch (e) {
      log(`Watcher ${dir} not possible: ${e?.message ?? e}`);
    }
  }
  return {
    close() {
      clearTimeout(timer);
      timer = null;
      for (const w of watchers) w.close();
      watchers.length = 0;
    },
  };
}

import { t } from './i18n.js';
import { loadingBox } from './loading-box.js';

export const REBUILD_POLL_MS = 1000;

export function createCatalogRebuildHint({ status, onDone = () => {}, intervalMs = REBUILD_POLL_MS } = {}) {
  const node = loadingBox(t('Katalog wird aktualisiert …'), true);
  node.classList.add('cat-rebuild');
  node.hidden = true;
  const text = node.querySelector('.devinfo-loading-text');
  let timer = null;
  let asking = false;
  let seen = false;
  let alive = true;

  function show(s) {
    const label = s.total > 0 ? t('Katalog wird aktualisiert … {done} von {total}', { done: Math.min(s.done ?? 0, s.total), total: s.total }) : t('Katalog wird aktualisiert …');
    const changed = text.textContent !== label;
    if (changed) text.textContent = label;
    node.hidden = false;
    if (changed) {
      node.style.minWidth = '';
      const w = node.getBoundingClientRect().width;
      if (w % 1) node.style.minWidth = `${Math.ceil(w)}px`;
    }
  }
  async function ask() {
    timer = null;
    if (asking || !alive) return;
    asking = true;
    let s = null;
    try { s = await status(); } catch { s = null; }
    asking = false;
    if (!alive) return;
    if (s?.rebuilding) {
      seen = true;
      show(s);
      timer = setTimeout(ask, intervalMs);
      return;
    }
    if (!s && seen) { timer = setTimeout(ask, intervalMs); return; }
    node.hidden = true;
    if (seen) { seen = false; onDone(); }
  }
  return {
    node,
    check() { if (alive && !timer && !asking) ask(); },
    destroy() {
      alive = false;
      if (timer) clearTimeout(timer);
      timer = null;
      node.remove();
    },
  };
}

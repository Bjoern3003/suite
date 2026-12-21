import { createDialogFrame } from './dialog-frame.js';
import { loadingBox } from './loading-box.js';

export const OPEN_DELAY = 300;
export const RETRY = 100;
export const MIN_SHOWN = 600;

export function waitFrame(title, text) {
  const frame = createDialogFrame({ kind: 'info', size: 's', title, icon: 'information-outline', closable: false });
  const box = loadingBox(text, true);
  box.setAttribute('role', 'status');
  frame.body.append(box);
  frame.foot.remove();
  return { frame, textEl: box.querySelector('.devinfo-loading-text') };
}

export function createCatalogAddProgress(host, { title, text = '', openDelay = OPEN_DELAY, minShown = MIN_SHOWN }) {
  let line = text;
  let frame = null;
  let textEl = null;
  let openedAt = 0;
  let timer = null;
  let ended = false;
  const open = () => {
    timer = null;
    if (ended) return;
    if (host.ownerDocument.querySelector('dialog[open]')) { timer = setTimeout(open, RETRY); return; }
    ({ frame, textEl } = waitFrame(title, line));
    frame.open(host);
    openedAt = Date.now();
  };
  const close = () => { frame?.close(); frame = null; };
  timer = setTimeout(open, openDelay);

  return {
    setText(next) { line = next; if (textEl) textEl.textContent = next; },
    async finish() {
      if (timer) { clearTimeout(timer); timer = null; }
      ended = true;
      if (!frame) return;
      const wait = openedAt + minShown - Date.now();
      if (wait > 0) await new Promise((r) => setTimeout(r, wait));
      close();
    },
    destroy() {
      if (timer) { clearTimeout(timer); timer = null; }
      ended = true;
      close();
    },
  };
}

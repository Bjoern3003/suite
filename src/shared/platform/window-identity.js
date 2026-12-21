export const WINDOW_HEADER = 'X-OpenKNX-Window';
export const PAGE_HEADER = 'X-OpenKNX-Page';
export const WINDOW_KEY = 'openknx.windowId';
export const WINDOW_CHANNEL = 'openknx.window';

const randomId = () => {
  const c = globalThis.crypto;
  if (typeof c?.randomUUID === 'function') return c.randomUUID();
  return Array.from({ length: 4 }, () => Math.random().toString(36).slice(2, 10)).join('');
};

export function createWindowIdentity({ storage = globalThis.sessionStorage, channel = null, id = randomId, settleMs = 400 } = {}) {
  const pageId = id();
  const read = () => { try { return storage?.getItem(WINDOW_KEY) || null; } catch { return null; } };
  const write = (v) => { try { storage?.setItem(WINDOW_KEY, v); } catch { } };
  let windowId = read() ?? id();
  write(windowId);
  const subs = new Set();
  const redraw = () => {
    windowId = id();
    write(windowId);
    for (const f of [...subs]) { try { f(windowId); } catch { } }
  };
  let settle = () => {};
  const ready = new Promise((resolve) => {
    let timer = null;
    settle = () => { clearTimeout(timer); resolve(); };
    if (!channel) { resolve(); return; }
    timer = setTimeout(resolve, settleMs);
  });
  if (channel) {
    channel.onmessage = (e) => {
      const m = e?.data;
      if (!m || m.windowId !== windowId || m.pageId === pageId) return;
      if (m.type === 'hello') {
        channel.postMessage({ type: 'taken', windowId, pageId, to: m.pageId });
      } else if (m.type === 'taken' && m.to === pageId) {
        redraw();
        settle();
      }
    };
    try { channel.postMessage({ type: 'hello', windowId, pageId }); } catch { }
  }
  return {
    get windowId() { return windowId; },
    pageId,
    headers: () => ({ [WINDOW_HEADER]: windowId, [PAGE_HEADER]: pageId }),
    ready,
    onChange(fn) { subs.add(fn); return () => subs.delete(fn); },
  };
}

let page = null;
export function pageIdentity() {
  if (!page) {
    let channel = null;
    try { if (typeof BroadcastChannel === 'function') channel = new BroadcastChannel(WINDOW_CHANNEL); } catch { channel = null; }
    page = createWindowIdentity({ channel });
  }
  return page;
}

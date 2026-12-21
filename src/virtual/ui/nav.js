import { createNavHistory, bindNavKeys } from './bridge/editor-ui.mjs';

export const hashOf = (stelle) => JSON.stringify(stelle);
export const parseHash = (text) => JSON.parse(text);

export function createVirtualNav({ back = null, forward = null, go = () => true, signal = new AbortController().signal } = {}) {
  const nav = createNavHistory();
  let busy = false;

  function update() {
    if (back) back.disabled = !nav.canBack();
    if (forward) forward.disabled = !nav.canForward();
  }

  function record(stelle) {
    if (busy || !stelle?.win) return;
    nav.record(hashOf(stelle));
    update();
  }

  function step(dir) {
    let moved = 0;
    for (;;) {
      const r = nav.step(dir);
      if (!r) { for (let i = 0; i < moved; i++) nav.step(-dir); update(); return false; }
      moved++;
      busy = true;
      let ok = false;
      try { ok = go(parseHash(r.entry.hash)) !== false; } finally { busy = false; }
      if (ok) { update(); return true; }
    }
  }

  back?.addEventListener('click', () => step(-1), { signal });
  forward?.addEventListener('click', () => step(1), { signal });
  bindNavKeys({ go: step, signal });
  update();

  return {
    record, goBack: () => step(-1), goForward: () => step(1), update,
    canBack: () => nav.canBack(), canForward: () => nav.canForward(),
    current: () => (nav.current() ? parseHash(nav.current().hash) : null),
    applying: () => busy,
  };
}

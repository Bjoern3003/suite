import { isFind } from './keys.js';

const FIND_SELECTOR = '.search-box input, input[data-find]';

const REGION_SELECTOR = '.project-pane, #device, #catalog, #props, #settings, #diagnostics, .start-view, .project-home, .split-pane';
const CLOSED_REGION = '.split-pane';

const chain = (node) => { const out = []; for (let n = node; n; n = n.parentElement) out.push(n); return out; };

function commonDepth(a, b) {
  const set = new Set(chain(a));
  const up = chain(b).find((n) => set.has(n));
  return up ? chain(up).length : -1;
}

const defaultVisible = (el) => el.getClientRects().length > 0;

export function createFindKey({ isVisible = defaultVisible } = {}) {
  const ac = new AbortController();
  let pointerPath = [];

  const anchorOf = () => {
    let active = document.activeElement;
    active = active?.closest?.('.search-builder-popup')?.findAnchor ?? active;
    if (active && active !== document.body && active !== document.documentElement && isVisible(active)) return active;
    return pointerPath.find((n) => n.isConnected && isVisible(n)) ?? null;
  };

  const usable = (input) => !input.disabled && isVisible(input);

  function target() {
    const dialogs = [...document.querySelectorAll('dialog[open]')];
    const dlg = dialogs.at(-1);
    let list = [...document.querySelectorAll(FIND_SELECTOR)].filter(usable);
    if (dlg) list = list.filter((i) => dlg.contains(i));
    else list = list.filter((i) => !i.closest('dialog'));
    if (!list.length) return null;
    const anchor = anchorOf();
    if (!anchor) return list[0];
    const nearest = (inputs) => {
      let best = inputs[0];
      let depth = -1;
      for (const input of inputs) {
        const d = commonDepth(anchor, input);
        if (d > depth) { best = input; depth = d; }
      }
      return best;
    };
    if (dlg) return nearest(list);
    let inRegion = false;
    for (let r = anchor.closest(REGION_SELECTOR); r; r = r.parentElement?.closest(REGION_SELECTOR)) {
      inRegion = true;
      const own = list.filter((i) => r.contains(i) && (r.matches(CLOSED_REGION) || !i.closest(CLOSED_REGION)));
      if (own.length) return nearest(own);
      if (r.matches(CLOSED_REGION)) return null;
    }
    return inRegion ? null : nearest(list);
  }

  window.addEventListener('pointerdown', (e) => { pointerPath = chain(e.target instanceof Element ? e.target : null); }, { capture: true, signal: ac.signal });
  window.addEventListener('keydown', (e) => {
    if (!isFind(e)) return;
    e.preventDefault();
    const input = target();
    if (!input) return;
    input.focus();
    input.select();
  }, { capture: true, signal: ac.signal });

  return { destroy: () => ac.abort() };
}

import { createNavHistory } from '../core/nav-history.js';
import { $ } from './dom.js';
import { navKeyOf, upperHashOf } from './routes.js';
import { bindNavKeys } from './nav-keys.js';
import { onRegionChange, reapplyRegion, regionSnapshot, restoreRegion } from './region-mark.js';

export function replaceUrl(hash) {
  if (location.hash === hash) return;
  const api = globalThis.navigation?.updateCurrentEntry ? globalThis.navigation : null;
  let state;
  try { state = api?.currentEntry?.getState?.(); } catch { state = undefined; }
  history.replaceState(history.state, '', hash);
  if (api && state !== undefined) try { api.updateCurrentEntry({ state }); } catch { }
}

const KEY_MERGE_MS = 1000;
const NO_HISTORY = new Set(['prj']);
const GUARD = 'okxNavGuard';
const kindOf = (entry) => { try { return entry?.getState?.()?.[GUARD] ?? null; } catch { return null; } };
const checkedLoad = new WeakSet();

export function resetRestoredGuards() {
  try {
    const nav = globalThis.navigation;
    if (!nav?.updateCurrentEntry || checkedLoad.has(nav)) return;
    checkedLoad.add(nav);
    const kind = kindOf(nav.currentEntry);
    if (!kind) return;
    const restored = globalThis.performance?.getEntriesByType?.('navigation')?.[0]?.type === 'back_forward';
    if (kind === 'back' || kind === 'fwd' || restored) nav.updateCurrentEntry({ state: null });
  } catch { }
}

export function createNavControl(ctx) {
  const store = new Map();
  const none = createNavHistory();
  let lastKey = null;
  const keyFor = (hash) => navKeyOf(hash) ?? 'catalog';
  const slotOf = (hash) => {
    const k = keyFor(hash);
    const v = k.startsWith('prj:') ? ctx.navViewOf?.(hash) : undefined;
    return v ? `${k}|${v}` : k;
  };
  const frontKey = () => (navKeyOf(location.hash) ? slotOf(location.hash) : lastKey ?? 'catalog');
  const baseOf = (slot) => slot.split('|')[0];
  const historyOf = (key) => { if (NO_HISTORY.has(key)) return null; let h = store.get(key); if (!h) store.set(key, h = createNavHistory()); return h; };
  const front = () => store.get(frontKey()) ?? none;
  const nav = {
    keyOf: keyFor,
    slotOf,
    frontKey,
    of: (key) => {
      const direct = store.get(key);
      if (direct || !key.startsWith('prj:') || key.includes('|')) return direct ?? null;
      const v = ctx.navViewOf?.(`#/prj/${key.slice(4)}`);
      return (v && store.get(`${key}|${v}`)) || null;
    },
    keys: () => [...new Set([...store.keys()].map(baseOf))],
    slots: () => [...store.keys()],
    drop: (key) => { for (const k of [...store.keys()]) if (k === key || k.startsWith(`${key}|`)) store.delete(k); },
    dropView: (hash, viewId) => { store.delete(`${keyFor(hash)}|${viewId}`); },
    record: (hash, info) => historyOf(slotOf(hash))?.record(hash, info) ?? null,
    replace: (hash, info) => historyOf(slotOf(hash))?.replace(hash, info) ?? null,
    step: (dir) => front().step(dir),
    canBack: () => front().canBack(),
    canForward: () => front().canForward(),
    current: () => front().current(),
    mark: (extra) => front().mark(extra),
    entries: () => front().entries(),
    rewrite: (hash, fn) => { store.get(slotOf(hash))?.rewrite(fn); },
    rewriteAll: (hash, fn) => { for (const [slot, h] of store) if (baseOf(slot) === keyFor(hash)) h.rewrite(fn); },
    removeWhere: (pred) => { for (const h of store.values()) h.removeWhere(pred); },
  };
  let own = false;
  let ownKey = null;
  let seq = 0;
  let settled = '';
  let ownFocus = null;
  let ownMove = null;
  const ac = new AbortController();
  let held = null;
  let hold = false;
  let busy = false;
  let settling = null;

  const api = globalThis.navigation?.addEventListener ? globalThis.navigation : null;
  const stateOf = (kind) => ({ [GUARD]: kind });

  function replaceTo(url) {
    busy = true;
    try { api.navigate(url, { history: 'replace', state: api.currentEntry?.getState?.() }); } finally { busy = false; }
  }

  function onGuardStep(e, kind) {
    const dir = kind === 'back' ? -1 : 1;
    if (e.cancelable) { e.preventDefault(); go(dir); return; }
    const midKey = api.currentEntry?.key;
    if (!midKey) return;
    hold = true;
    let release;
    held = new Promise((r) => { release = r; });
    api.addEventListener('currententrychange', () => {
      const back = api.traverseTo(midKey);
      Promise.resolve(back.finished).catch(() => {}).then(() => setTimeout(() => { hold = false; held = null; try { go(dir); } finally { release(); } }, 0));
    }, { once: true, signal: ac.signal });
  }

  api?.addEventListener('navigate', (e) => {
    if (busy) return;
    if (e.navigationType === 'traverse') {
      const kind = kindOf(api.entries?.().find((x) => x.key === e.destination?.key));
      if (kind === 'back' || kind === 'fwd') onGuardStep(e, kind);
      return;
    }
    if (e.navigationType === 'push' && e.hashChange && e.cancelable && e.destination?.sameDocument !== false) {
      e.preventDefault();
      const url = e.destination.url;
      if (settling) settling.then(() => replaceTo(url));
      else replaceTo(url);
    }
  }, { signal: ac.signal });

  function ensureGuards() {
    if (!api || settling || hold || leaving) return;
    const cur = api.currentEntry;
    if (!cur) return;
    const list = api.entries();
    const kind = kindOf(cur);
    if (kind === 'back' || kind === 'fwd') return;
    const hasBack = kind === 'mid' && kindOf(list[cur.index - 1]) === 'back';
    const hasFwd = kind === 'mid' && kindOf(list[cur.index + 1]) === 'fwd';
    if (hasBack && hasFwd) return;
    const push = (k) => { history.pushState(history.state, '', location.href); api.updateCurrentEntry({ state: stateOf(k) }); };
    let midKey;
    busy = true;
    try {
      if (hasBack) midKey = cur.key;
      else {
        api.updateCurrentEntry({ state: stateOf('back') });
        push('mid');
        midKey = api.currentEntry.key;
      }
      push('fwd');
    } catch { return; } finally { busy = false; }
    settling = Promise.resolve(api.traverseTo(midKey).finished).catch(() => {}).then(() => { settling = null; });
  }
  let guardTimer = 0;
  let leaving = false;
  const planGuards = () => { leaving = false; if (!guardTimer) guardTimer = setTimeout(() => { guardTimer = 0; ensureGuards(); }, 0); };
  if (api) for (const type of ['pointerdown', 'keydown']) addEventListener(type, planGuards, { capture: true, signal: ac.signal });
  if (api) {
    addEventListener('beforeunload', () => { leaving = true; clearTimeout(guardTimer); guardTimer = 0; }, { signal: ac.signal });
    addEventListener('pageshow', (e) => { if (e.persisted) leaving = false; }, { signal: ac.signal });
  }

  function leaveAndRestore(from, to, noSnap = false) {
    const here = noSnap ? null : ctx.navSnapshot?.();
    if (here && from) from.place = here;
    if (to?.place) ctx.navPlace?.(to.place, to.hash);
  }

  const loadingStep = (key) => !!ctx.navStep && !ctx.navStep.own && !NO_HISTORY.has(key) && location.hash === settled && slotOf(location.hash) === key;
  function pendingStep(key) {
    if (!loadingStep(key)) return false;
    return store.get(key)?.current()?.hash !== location.hash && !!store.get(key)?.current();
  }

  function updateButtons() {
    const back = $('#nav-back');
    const fwd = $('#nav-forward');
    if (back) back.disabled = !nav.canBack() && !pendingStep(frontKey());
    if (fwd) fwd.disabled = !nav.canForward() || pendingStep(frontKey());
  }

  function begin() {
    const step = { seq: ++seq, own, key: own ? ownKey : null, from: lastKey, focus: own ? ownFocus : null, move: own ? ownMove : null, start: location.hash, keyed: !!ctx.navKeyStep?.(), at: { focus: focusNow(), region: regionSnapshot() } };
    own = false;
    ownKey = null;
    ownFocus = null;
    ownMove = null;
    settled = location.hash;
    const left = ctx.navTakeLeave?.() ?? null;
    step.leave = !step.own ? left : null;
    ctx.navStep = step;
    updateButtons();
    return step;
  }

  function overtaken(step) {
    if (location.hash === settled && (step.seq === seq || location.hash === step.start)) return false;
    const next = own || (ctx.navStep !== step && ctx.navStep?.own);
    if (step.own && !next) ctx.navPlaceDone?.();
    return true;
  }

  function settle(hash) { settled = hash; }

  const catalogDevice = () => ctx.view === 'device' && ctx.S && !ctx.S.prj && !!ctx.splitShown?.();
  const focusNow = () => ctx.navFocus?.() ?? (catalogDevice() && ctx.activeArea?.() === 'split' ? 'split' : undefined);
  function applyFocus(f) {
    if (/^#\/prj(\/|$)/.test(location.hash)) ctx.navFocusPane?.(f);
    else if (catalogDevice() && /^#\/p\//.test(location.hash)) ctx.setActiveArea?.(f === 'split' ? 'split' : 'main');
  }

  function revealPages() {
    const areas = /^#\/prj(\/|$)/.test(location.hash) ? ctx.navPageAreas?.() : ctx.view === 'device' && ctx.S ? [[ctx.S, 'main'], [ctx.S, 'split']] : null;
    for (const [st, area] of areas ?? []) if (st) ctx.centerChannelIn?.(st, area, null, true);
  }

  function note(H, key, h, step, info) {
    const prev = H.current();
    if (step.keyed && prev?.key && !H.canForward() && Date.now() - prev.at < KEY_MERGE_MS) { H.replace(h, { ...info, key: true, at: Date.now() }); return; }
    H.record(h, { ...info, ...(step.keyed && { key: true, at: Date.now() }) });
    if (step.leave && prev && H.current() !== prev && key === step.from) prev.place = step.leave;
  }

  function keepStep() {
    const key = frontKey();
    const step = ctx.navStep;
    const last = store.get(key)?.current();
    if (!loadingStep(key) || (last && upperHashOf(last.hash) === upperHashOf(location.hash))) return;
    note(historyOf(key), key, location.hash, step, step.at);
  }

  function end(step, hash) {
    if (location.hash === settled) {
      const h = hash ?? location.hash;
      const key = slotOf(h);
      const H = historyOf(key);
      if (!H) { }
      else if (step.own && step.key === key) { if (H.current() && H.current().hash !== h) H.mark({ hash: h }); }
      else if (key !== step.from && H.current()?.hash === h) { }
      else if (key !== step.from && step.from && baseOf(key) === baseOf(step.from) && H.current()) H.mark({ hash: h });
      else {
        reapplyRegion();
        note(H, key, h, step, { focus: focusNow(), region: regionSnapshot() });
      }
      lastKey = key;
      if (step.focus) applyFocus(step.focus);
      if (step.own) restoreRegion(H?.current()?.region);
      if (step.own) revealPages();
      if (step.own) ctx.navMarks?.(H?.current()?.place);
    }
    if (step.own && step.seq === seq) ctx.navPlaceDone?.();
    if (ctx.navStep === step) ctx.navStep = null;
    updateButtons();
  }

  const REGION_WAIT_MS = 300;
  let regionTimer = 0;
  function checkRegionStep(cur) {
    regionTimer = 0;
    if (ctx.isRouting?.() || own) { regionTimer = setTimeout(() => checkRegionStep(cur), REGION_WAIT_MS); return; }
    if (!cur || nav.current() !== cur || location.hash !== cur.hash) return;
    const region = regionSnapshot();
    if (JSON.stringify(region ?? null) === JSON.stringify(cur.region ?? null)) return;
    nav.record(location.hash, { focus: focusNow(), region });
    updateButtons();
  }
  const offRegion = onRegionChange(() => {
    clearTimeout(regionTimer);
    const cur = nav.current();
    regionTimer = setTimeout(() => checkRegionStep(cur), REGION_WAIT_MS);
  });

  function stepHere() {
    const left = ctx.navTakeLeave?.() ?? null;
    if (own || ctx.isRouting?.()) return false;
    const H = historyOf(slotOf(location.hash));
    const prev = H?.current();
    if (!prev || prev.hash !== location.hash) return false;
    H.push(location.hash, { focus: focusNow(), region: regionSnapshot() });
    if (left) prev.place = left;
    updateButtons();
    return true;
  }

  function stepAgain() {
    const step = ctx.navStep;
    const H = step?.move && step.seq === seq ? store.get(step.key) : null;
    if (!H?.current()) return null;
    while (H.current().hash === step.move.from) {
      const r = H.step(step.move.dir);
      if (!r) break;
      step.focus = r.focus ?? 'upper';
    }
    const to = H.current();
    ctx.navPlaceDone?.();
    if (to.place) ctx.navPlace?.(to.place, to.hash);
    return to.hash;
  }

  function go(d) {
    const key = frontKey();
    if (pendingStep(key)) {
      if (d > 0) return;
      reapplyRegion();
      historyOf(key)?.record(location.hash, { focus: focusNow(), region: regionSnapshot() });
    }
    const r = store.get(key)?.step(d);
    if (!r) return;
    const leftHash = r.from?.hash;
    leaveAndRestore(r.from, r.entry, own || !!ctx.isRouting?.());
    own = true;
    ownKey = key;
    ownFocus = r.focus ?? 'upper';
    ownMove = { dir: d, from: leftHash };
    updateButtons();
    if (location.hash === r.entry.hash) ctx.route(); else location.hash = r.entry.hash;
  }

  bindNavKeys({ go, signal: ac.signal });

  return { nav, begin, end, settle, overtaken, stepHere, keepStep, stepAgain, holdRoute: () => hold, whenReleased: () => held ?? Promise.resolve(), goBack: () => go(-1), goForward: () => go(1), updateButtons, destroy: () => { clearTimeout(regionTimer); clearTimeout(guardTimer); guardTimer = 0; offRegion(); ac.abort(); } };
}

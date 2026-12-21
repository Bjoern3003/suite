import { el } from './dom.js';
import { t } from './i18n.js';
import { currentSettings } from '../platform/settings.js';
import { matchesApplication } from '../core/extension-match.js';
import { createExtensionContext, createSharedEntry } from './extensions-context.js';
import { extensionTabKey, extensionTabDefs, setExtensionTabsProvider } from './device-tabs.js';

export const tabValue = extensionTabKey;
const idOfTab = (tab) => (typeof tab === 'string' && tab.startsWith('ext:') && tab.length > 4 ? tab.slice(4) : null);

export function disabledIds() { return disabledIdsOf(); }
function disabledIdsOf() {
  try { const v = currentSettings()?.extensionsDisabled; return new Set(Array.isArray(v) ? v : []); } catch { return new Set(); }
}

export function createExtensionsHost(ctx, { list: all = [], groupValues = null, honorDisabled = true } = {}) {
  const disabledIds = honorDisabled ? disabledIdsOf : () => new Set();
  const sharedEntries = new Map();
  const live = new Map();
  const liveKey = (st, id, area = 'main') => `${area}|${st.prj}|${st.dev}|${id}`;
  const restores = new Map();
  const RESTORE_MAX_MS = 10000;
  const RESTORE_SWAP_MS = 600000;
  const reveals = new Map();
  const lates = new Map();
  const LATE_MAX_MS = 60000;
  function deliver(key) {
    const e = live.get(key);
    if (!e || !e.mounted || e.pane.hidden) return;
    const r = restores.get(key);
    if (r) {
      restores.delete(key);
      try { e.context?.navHooks().restore?.(r.state); } catch (err) { console.warn('[Erweiterung] onRestore:', e.id, err); }
    }
    const v = reveals.get(key);
    if (v) {
      reveals.delete(key);
      try { e.context?.navHooks().reveal?.(v.target); } catch (err) { console.warn('[Erweiterung] onReveal:', e.id, err); }
    }
  }
  function resolveLates(area, st) {
    for (const [key, l] of [...lates]) {
      if (l.area !== area) continue;
      if (Date.now() - l.at > LATE_MAX_MS) { lates.delete(key); continue; }
      if (l.prj !== st.prj || l.dev !== st.dev) continue;
      if (typeof l.still === 'function' && !l.still()) { lates.delete(key); continue; }
      if (!st.model) continue;
      lates.delete(key);
      const e = all.find((x) => x.id === l.id);
      const r = e?.reveal && !disabledIds().has(e.id) && matchesApplication(e, st.appId) ? revealOf(e, st, l.place) : null;
      if (r?.blocked) ctx.setStatus?.(t(r.blocked), 'hint');
      else if (r?.target !== undefined) reveals.set(key, { target: r.target, at: Date.now() });
    }
  }
  const deliverAll = () => { for (const k of new Set([...restores.keys(), ...reveals.keys()])) deliver(k); };

  function shows(e, st, tab) {
    if (!e.hasContent || !st) return true;
    if (!st.model) return [st.tab, st.split?.tab, tab].includes(tabValue(e.id));
    try { return e.hasContent(st.model, st.values ?? {}) !== false; } catch (err) { console.warn('[Erweiterung] hasContent:', e.id, err); return true; }
  }
  const itemsFor = (applicationId, st = null, tab = null) => {
    const off = disabledIds();
    return all.filter((e) => !off.has(e.id) && matchesApplication(e, applicationId) && shows(e, st, tab));
  };

  function end(key) {
    const e = live.get(key);
    if (!e) return;
    live.delete(key);
    e.ended = true;
    try { e.handle?.destroy?.(); } catch (err) { console.warn('[Erweiterung] destroy:', e.id, err); }
    e.context?.destroy().catch((err) => console.warn('[Erweiterung] Kontext:', e.id, err));
    e.pane.remove();
    if (e.shared) { e.shared.users--; dropShared(e.sharedKey, e.shared); }
  }
  function dropShared(key, shared) {
    if (shared.users <= 0 && shared.op === null && sharedEntries.get(key) === shared) sharedEntries.delete(key);
  }

  const titlebarOf = (pane) => { for (let p = pane.parentElement; p; p = p.parentElement) { const bar = p.querySelector(':scope > .device-titlebar'); if (bar) return bar; } return null; };
  function placeToolbar(tb, pane, shown) {
    const bar = titlebarOf(pane);
    if (!bar || !tb) return;
    const box = bar.querySelector(':scope > .search-box:not(.extension-search)');
    if (tb.tools) { if (box) box.before(tb.tools); else bar.append(tb.tools); tb.tools.hidden = !shown; }
    if (tb.status) { bar.append(tb.status); tb.status.hidden = !shown; }
    if (tb.search) { bar.append(tb.search); tb.search.hidden = !shown; }
  }
  const leaveFullscreen = (e) => { if (e.pane.hidden && document.fullscreenElement === e.pane) { try { Promise.resolve(document.exitFullscreen?.()).catch(() => {}); } catch { } } };
  const showToolbar = (e) => { const tb = e.context?.toolbarParts(); if (tb) { if (tb.tools) tb.tools.hidden = e.pane.hidden; if (tb.status) tb.status.hidden = e.pane.hidden; if (tb.search) tb.search.hidden = e.pane.hidden; } };

  function start(st, ext, pane, area = 'main') {
    const key = liveKey(st, ext.id, area);
    const sharedKey = `${st.prj}|${st.dev}|${ext.id}`;
    const shared = sharedEntries.get(sharedKey) ?? createSharedEntry();
    shared.onIdle = () => dropShared(sharedKey, shared);
    sharedEntries.set(sharedKey, shared);
    shared.users++;
    const entry = { area, st, id: ext.id, pane, handle: null, context: null, ended: false, shared, sharedKey };
    live.set(key, entry);
    Promise.resolve().then(() => ext.load()).then((mod) => {
      if (entry.ended) return;
      entry.context = createExtensionContext({ ctx, st, ext, shared, pane, area, groupValues, restoreToolbar: () => placeToolbar(entry.context.toolbarParts(), pane, !pane.hidden), onToolbarUse: () => placeToolbar(entry.context?.toolbarParts(), pane, !pane.hidden) });
      entry.handle = mod.mount(pane, entry.context.context) ?? null;
      entry.mounted = true;
      deliver(key);
    }).catch((err) => {
      console.warn('[Erweiterung] Laden:', ext.id, err);
      if (entry.ended) return;
      pane.replaceChildren(el('p', 'settings-hint is-error', { role: 'alert', text: t('Die Erweiterung konnte nicht geladen werden.') }));
    });
  }

  function syncTabs({ main, st, tunnel }) {
    if (!main || !st) return;
    const items = !tunnel && st.prj && st.appId ? itemsFor(st.appId, st) : [];
    const want = new Map(items.map((e) => [tabValue(e.id), e]));
    for (const [k, e] of live) if ((e.area === 'main' && st.prj && e.st !== st) || !ctx.tabs?.some((x) => x.state === e.st) || !all.some((x) => x.id === e.id && !disabledIds().has(x.id))) end(k);
    const wanted = idOfTab(st.tab);
    if (wanted && !want.has(st.tab) && st.prj && st.appId) st.tab = 'params';
    const active = wanted && want.has(st.tab) ? wanted : null;
    main.classList.toggle('has-extension-tab', active !== null);
    for (const e of live.values()) if (e.area === 'main') { e.pane.hidden = !(e.st === st && e.id === active); leaveFullscreen(e); showToolbar(e); if (e.st === st) e.context?.notify(); }
    resolveLates('main', st);
    deliverAll();
    if (active === null || live.has(liveKey(st, active, 'main'))) return;
    const pane = el('div', 'extension', { 'data-extension': active });
    main.append(pane);
    start(st, want.get(st.tab), pane);
  }

  function syncPanes({ box, st, tab, tunnel }) {
    if (!box || !st) return;
    const items = !tunnel && st.prj && st.appId ? itemsFor(st.appId, st, tab) : [];
    const want = new Map(items.map((e) => [tabValue(e.id), e]));
    for (const [k, e] of live) if (e.area === 'split' && (e.st !== st || !want.has(tabValue(e.id)) || !ctx.tabs?.some((x) => x.state === e.st))) end(k);
    const active = want.has(tab) ? idOfTab(tab) : null;
    for (const e of live.values()) if (e.area === 'split') { e.pane.hidden = e.id !== active; leaveFullscreen(e); showToolbar(e); e.context?.notify(); }
    resolveLates('split', st);
    deliverAll();
    if (active === null || live.has(liveKey(st, active, 'split'))) return;
    const pane = el('div', 'extension', { 'data-extension': active });
    box.append(pane);
    start(st, want.get(tab), pane, 'split');
  }

  const tabDefs = (applicationId, tunnel = false, st = null, tab = null) => (tunnel ? [] : extensionTabDefs(itemsFor(applicationId, st, tab)));
  const tabsFor = (st, tunnel = false) => (st?.prj && st.appId ? tabDefs(st.appId, tunnel, st) : []);
  setExtensionTabsProvider((applicationId, st, tab) => tabDefs(applicationId, false, st, tab));
  function endArea(area, st = null) { for (const [k, e] of [...live]) if (e.area === area && (!st || e.st === st)) end(k); }

  function navState(st, area, id) {
    const e = live.get(liveKey(st, id, area));
    if (!e?.context) return undefined;
    const fn = e.context.navHooks().state;
    if (!fn) return undefined;
    try { const v = fn(); return v === undefined ? undefined : JSON.parse(JSON.stringify(v)); } catch (err) { console.warn('[Erweiterung] nav.state:', id, err); return undefined; }
  }
  function queueRestore(prj, dev, area, id, state, ttl = RESTORE_MAX_MS) {
    const key = `${area}|${prj}|${dev}|${id}`;
    restores.set(key, { state, at: Date.now(), ttl, prj, dev, area, id });
    deliver(key);
  }
  function sweepRestores() {
    const now = Date.now();
    for (const [k, r] of [...restores]) if (now - r.at > (r.ttl ?? RESTORE_MAX_MS)) restores.delete(k);
    for (const [k, v] of [...reveals]) if (now - v.at > RESTORE_MAX_MS) reveals.delete(k);
    for (const [k, l] of [...lates]) if (now - l.at > LATE_MAX_MS) lates.delete(k);
  }

  const tunnelHere = (st, area) => { try { return !!ctx.tunnelOf?.(st, area === 'split' ? 'split' : undefined); } catch { return false; } };
  function revealOf(e, st, place) {
    try {
      const r = e.reveal.target(st.model, st.values ?? {}, place);
      if (r && typeof r.blocked === 'string' && r.blocked) return { blocked: r.blocked };
      if (r && r.target !== undefined && r.target !== null) return { target: JSON.parse(JSON.stringify(r.target)) };
    } catch (err) { console.warn('[Erweiterung] reveal:', e.id, err); }
    return null;
  }
  function revealItems(st, area, place) {
    if (!st?.prj || !st.appId || (st.model && tunnelHere(st, area))) return [];
    const out = [];
    for (const e of itemsFor(st.appId, st.model ? st : null)) {
      if (!e.reveal || typeof e.reveal.target !== 'function' || typeof e.reveal.label !== 'string') continue;
      const r = revealOf(e, st, place);
      if (!r) continue;
      out.push({ id: e.id, label: t(e.reveal.label), icon: e.tab?.icon ?? null, ...(r.blocked ? { blocked: t(r.blocked) } : { target: r.target }) });
    }
    return out;
  }
  function queueReveal(prj, dev, area, id, target) {
    const key = `${area}|${prj}|${dev}|${id}`;
    reveals.set(key, { target, at: Date.now() });
    deliver(key);
  }
  function revealPlan(st, area, id, place, still = null) {
    if (area !== 'main' && area !== 'split') return false;
    const e = revealItems(st, area, place).find((x) => x.id === id);
    if (!e || e.blocked) return false;
    const key = liveKey(st, id, area);
    if (st.model) reveals.set(key, { target: e.target, at: Date.now() });
    else lates.set(key, { place: JSON.parse(JSON.stringify(place ?? {})), at: Date.now(), prj: st.prj, dev: st.dev, area, id, still });
    return true;
  }
  function revealSettle(st, area, mine) {
    if (mine && st?.model) return;
    for (const [key, l] of [...lates]) if (l.area === area && l.prj === st?.prj && l.dev === st?.dev) lates.delete(key);
  }
  function reveal(st, area, id, place) {
    if (area !== 'main' && area !== 'split') return false;
    const e = revealItems(st, area, place).find((x) => x.id === id);
    if (!e || e.blocked) return false;
    const key = liveKey(st, id, area);
    reveals.set(key, { target: e.target, at: Date.now() });
    const ok = ctx.openExtensionTab?.(st, area, tabValue(id)) === true;
    if (!ok) { reveals.delete(key); return false; }
    deliver(key);
    return true;
  }

  function swapAreas(prj) {
    const flip = (a) => (a === 'main' ? 'split' : 'main');
    const at = (a, dev, id) => `${a}|${prj}|${dev}|${id}`;
    const parts = new Map();
    for (const e of live.values()) if (e.st.prj === prj) parts.set(liveKey(e.st, e.id, e.area), { area: e.area, dev: e.st.dev, id: e.id });
    for (const [k, r] of restores) if (r.prj === prj) parts.set(k, { area: r.area, dev: r.dev, id: r.id });
    const states = new Map();
    for (const k of parts.keys()) {
      const e = live.get(k);
      states.set(k, restores.get(k)?.state ?? (e ? navState(e.st, e.area, e.id) : undefined) ?? null);
    }
    for (const [k, r] of [...restores]) if (r.prj === prj) restores.delete(k);
    for (const [k, x] of parts) if (live.has(k) && (states.get(at(flip(x.area), x.dev, x.id)) ?? null) === null) end(k);
    for (const [k, x] of parts) {
      const s = states.get(k);
      if (s !== null) queueRestore(prj, x.dev, flip(x.area), x.id, s, RESTORE_SWAP_MS);
    }
  }

  function applyDisabled() {
    const off = disabledIds();
    for (const [k, e] of live) if (off.has(e.id)) end(k);
  }
  function endAll() { for (const k of [...live.keys()]) end(k); }

  return { itemsFor, tabDefs, tabsFor, syncTabs, syncPanes, applyDisabled, endAll, endArea, navState, queueRestore, swapAreas, sweepRestores, revealItems, reveal, queueReveal, revealPlan, revealSettle, sessions: () => [...live.values()].map((e) => ({ area: e.area, id: e.id, st: e.st, pane: e.pane })) };
}

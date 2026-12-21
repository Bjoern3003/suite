import { initialValues, restoreValues, VALUES_SCHEMA } from '../core/logic.js';
import { sameParamValue } from '../core/knxproj-values.js';
import { startValues } from '../core/start-values.js';
import { chosenPage } from '../core/multi-page.js';
import { etsVersion } from '../core/format.js';
import { deviceProduct, itemName } from '../core/meta.js';
import { PROJECT_BUSY_CODES } from '../core/busy-codes.js';
import { appTitle } from './app-title.js';
import { N_, format, langOfSettings } from '../core/i18n.js';
import { sourceOf } from './source.js';
import { createInstanceCache } from '../core/instances.js';
import { dropOps, opsClaimed, opsFailed, opsSaved, takeOps } from './op-cuts.js';
import { dropHandover, handoverKey, newPageId, predecessorsOf, purgeHandovers, readHandover, valuesInFlight, writeHandover } from './state-handover.js';

export const newState = (pid, appId, meta, extra = {}) => ({
  ...extra,
  pid, appId, meta, lang: null,
  template: null, model: null, values: {}, defaults: {},
  tab: 'params', selected: { params: null, coms: null },
  expanded: new Set(), expandedInit: false, highlightCo: null, help: null,
  focus: null, areaFocus: null, focusCtx: null,
  mem: { seg: null, byte: null, sel: null, filter: '', onlyWritten: true, changes: false },
  active: 'main',
  split: {
    tab: null, used: false, selected: { params: null, coms: null }, expanded: null, highlightCo: null, comCollapsed: new Set(), selChannel: null,
    help: null, helpPage: null, areaFocus: null, focusCtx: null,
    mem: { seg: null, byte: null, sel: null, filter: '', onlyWritten: true, changes: false },
  },
});

export const VIEW_FIELDS = ['tab', 'hiddenTab', 'selected', 'expanded', 'expandedInit', 'highlightCo', 'comSel', 'comCollapsed', 'selChannel', 'mem', 'help', 'helpPage'];
const MEM_FIELDS = ['seg', 'byte', 'sel', 'filter', 'onlyWritten', 'changes'];

function cloneView(x) {
  if (x instanceof Set) return new Set([...x].map(cloneView));
  if (Array.isArray(x)) return x.map(cloneView);
  if (x && typeof x === 'object') return Object.fromEntries(Object.entries(x).map(([k, v]) => [k, cloneView(v)]));
  return x;
}

export function pickView(v) {
  const out = {};
  for (const k of VIEW_FIELDS) {
    if (!Object.hasOwn(v, k) || v[k] === undefined) continue;
    out[k] = k === 'mem' && v.mem && typeof v.mem === 'object' ? Object.fromEntries(MEM_FIELDS.filter((m) => m in v.mem).map((m) => [m, cloneView(v.mem[m])])) : cloneView(v[k]);
  }
  if (v.away && out.selected) out.selected.params = chosenPage(v);
  return out;
}

export function applyView(v, picked) {
  for (const k of VIEW_FIELDS) {
    if (!Object.hasOwn(picked, k)) { delete v[k]; continue; }
    v[k] = k === 'mem' ? { ...(v.mem && typeof v.mem === 'object' ? v.mem : {}), changes: false, ...cloneView(picked.mem) } : cloneView(picked[k]);
  }
}

export const deviceItem = (st) => st.meta?.items?.find((i) => i.appId === st.appId) ?? st.meta?.items?.[0] ?? deviceProduct(st.meta, { appId: st.appId, product: st.product }) ?? undefined;

export function productName(st, item = deviceItem(st)) {
  if (!item) return undefined;
  return st.lang ? itemName(st.meta, item, st.lang) : item.name;
}

export { appTitle };

export function deviceTitle(st, t = N_) {
  if (st.label) return st.label;
  const app = st.meta?.apps?.find((a) => a.id === st.appId);
  const name = productName(st) ?? (st.model ? appTitle(st) : undefined) ?? st.meta?.file ?? t('Gerät');
  return app?.version != null ? `${name} ${etsVersion(app.version)}` : name;
}

export function pickLang(app, settings) {
  const all = [...new Set([app.defaultLanguage, ...app.languages].filter(Boolean))];
  let pref = '';
  try { pref = langOfSettings(settings ?? JSON.parse(localStorage.getItem('openknx.settings') || '{}')); } catch { pref = ''; }
  const nav = (pref || navigator.language || '').toLowerCase();
  return all.find((l) => l.toLowerCase() === nav) ?? all.find((l) => l.toLowerCase().startsWith(nav.split('-')[0])) ?? app.defaultLanguage;
}

export { sourceOf };

export const SAVE_BLOCKED_MSG = N_('Gespeicherte Einstellungen konnten nicht geladen werden – automatisches Speichern ist für dieses Gerät deaktiviert. Bitte Seite neu laden.');

export const STATE_RESTORED_MSG = N_('Die gespeicherte Datei von „{device}“ war beschädigt – es wird der Stand der Sicherung angezeigt. Bitte die Einstellungen prüfen.');

export async function fetchState(api, pid, appId) {
  for (let i = 0; i < 6; i++) {
    try {
      const saved = await api.state.get(pid, appId);
      if (saved !== undefined) return saved;
    } catch (e) {
      if (e?.status === 409 && e?.data?.code === 'stateUnreadable') return undefined;
    }
    await new Promise((res) => setTimeout(res, 400 * (i + 1)));
  }
  return undefined;
}

export function restoreState(st, saved, { initial = false } = {}) {
  st.values = settleValues(st, saved.values, (m) => restoreValues(m, saved.values, { base: restoreBase(st, m, initial) }));
  dropOps(st);
  restoreView(st, saved);
  st.savedAt = saved.savedAt;
  st.changedAt = saved.changedAt;
  st.lastSaved = JSON.stringify(snapshot(st));
}

export function takeStored(st, stored) {
  const values = stored.values ?? {};
  st.values = settleValues(st, values, (m) => restoreValues(m, values, { base: m === st.model ? st.defaults : { ...initialValues(m), ...st.defaults } }));
  dropOps(st);
  st.lastSaved = JSON.stringify(snapshot(st));
  st.savedAt = stored.savedAt;
  st.changedAt = stored.changedAt;
}

export function restoreView(st, saved) {
  if (['params', 'coms', 'channels', 'memory'].includes(saved.tab)) st.tab = saved.tab;
  if (saved.page) st.selected.params = saved.page;
  if (Array.isArray(saved.expanded)) {
    st.expanded = new Set(saved.expanded);
    st.expandedInit = saved.expandedInit === true || saved.expanded.length > 0;
  }
  if (saved.memSeg) st.mem.seg = saved.memSeg;
  if (saved.split && typeof saved.split === 'object') {
    if (['params', 'coms', 'channels', 'memory'].includes(saved.split.tab)) st.split.tab = saved.split.tab;
    if (saved.split.page) st.split.selected.params = saved.split.page;
    if (saved.split.memSeg) st.split.mem.seg = saved.split.memSeg;
    if (Array.isArray(saved.split.expanded)) {
      st.split.expanded = new Set(saved.split.expanded);
      st.split.expandedInit = saved.split.expandedInit === true || saved.split.expanded.length > 0;
      st.split.revealed = st.split.selected.params;
    }
    st.split.used = true;
  }
}

const SETTLE_PASSES = 4;
const cacheOf = (st) => (st.instances ??= createInstanceCache({ max: 8 }));

function restoreBase(st, m, initial) {
  if (initial || !st.template) return initial ? initialValues(m) : st.values;
  return { ...initialValues(m), ...st.values };
}

function addDefaults(st, model) {
  const fresh = initialValues(model);
  for (const [r, v] of Object.entries(fresh)) if (!Object.hasOwn(st.defaults, r)) st.defaults[r] = v;
  return fresh;
}

export function solveValues(st, seed, build, { keep = false } = {}) {
  if (!st.template) return { model: st.model, values: build(st.model) };
  const cache = cacheOf(st);
  let model = cache.get(st.template, seed ?? {});
  let values = build(model);
  for (let i = 1; i < SETTLE_PASSES; i++) {
    const next = cache.get(st.template, values);
    if (next === model) break;
    model = next;
    values = build(model);
  }
  if (keep) for (const [r, v] of Object.entries(seed ?? {})) if (!Object.hasOwn(model.params, r)) values[r] = String(v);
  return { model, values };
}

export function settleValues(st, seed, build, opts) {
  const { model, values } = solveValues(st, seed, build, opts);
  if (st.template) {
    if (model !== st.model) {
      st.model = model; st.helpSet = new Set(model.helpContexts); st.useCoFlag = undefined;
      addDefaults(st, model);
    }
  }
  return values;
}

export function syncModel(st) {
  if (!st?.template) return false;
  const cache = cacheOf(st);
  let changed = false;
  for (let i = 0; i < SETTLE_PASSES; i++) {
    const model = cache.get(st.template, st.values);
    if (model === st.model) break;
    st.model = model;
    st.helpSet = new Set(model.helpContexts);
    st.useCoFlag = undefined;
    const fresh = addDefaults(st, model);
    for (const [r, v] of Object.entries(fresh)) if (!Object.hasOwn(st.values, r)) st.values[r] = v;
    changed = true;
  }
  return changed;
}

export function newAllocatorErrors(st, values) {
  if (!st?.template) return [];
  const errors = cacheOf(st).get(st.template, values).allocatorErrors ?? [];
  if (!errors.length) return [];
  const had = new Set((st.model?.allocatorErrors ?? []).map((e) => JSON.stringify(e)));
  return errors.filter((e) => !had.has(JSON.stringify(e)));
}

export function modelFor(st, values) {
  return st?.template ? cacheOf(st).get(st.template, values) : st?.model;
}

export function useTemplate(st, template, saved) {
  st.values = {};
  if (!template?.template) {
    st.template = null;
    st.model = template;
    st.helpSet = new Set(template.helpContexts);
    st.values = initialValues(template);
    st.defaults = { ...st.values };
    if (!saved && !st.source && !st.saveBlocked) st.values = startState(template, st.defaults);
    return;
  }
  st.template = template;
  st.model = null;
  const start = !saved && !st.source && !st.saveBlocked;
  const values = settleValues(st, saved?.values ?? {}, (m) => {
    const base = initialValues(m);
    if (saved) return restoreValues(m, saved.values, { base });
    return start ? startState(m, base) : base;
  });
  st.defaults = { ...initialValues(st.model) };
  st.values = values;
}

export function startState(model, defaults) {
  return startValues(model, { defaults }).values;
}

export function changedValues(st) {
  const values = {};
  const typeOf = (k) => st.model?.types?.[st.model?.params?.[k]?.type];
  for (const k of Object.keys(st.values)) {
    const v = st.values[k];
    if (v !== st.defaults[k] && !sameParamValue(typeOf(k), v, st.defaults[k])) values[k] = v;
  }
  return values;
}

const savedTab = (V) => (V.tab === 'params' && V.hiddenTab ? V.hiddenTab : V.tab);

export function snapshot(st) {
  const values = changedValues(st);
  const out = { valuesSchema: VALUES_SCHEMA, values, lang: st.lang, tab: savedTab(st), page: chosenPage(st), expanded: [...st.expanded], memSeg: st.mem.seg };
  if (st.expandedInit) out.expandedInit = true;
  if (st.split?.used) {
    out.split = { tab: savedTab(st.split), page: chosenPage(st.split), memSeg: st.split.mem.seg };
    if (st.split.expanded) { out.split.expanded = [...st.split.expanded]; if (st.split.expandedInit) out.split.expandedInit = true; }
  }
  return out;
}

export const SAVE_FAILED_MSG = N_('Die Änderungen an {device} konnten nicht gespeichert werden und wurden zurückgenommen. Grund: {reason}');
export const SAVE_STALE_MSG = N_('{device} wurde inzwischen an anderer Stelle geändert. Die Änderung wurde nicht gespeichert; der aktuelle Stand wird geladen.');
export const SAVE_VALUES_RELOADED_MSG = N_('Die Werte von {device} wurden an anderer Stelle geändert und neu geladen.');
export const SAVE_RETRY_LABEL = N_('Speichern wird wiederholt (Versuch {n} von {m}) …');
export const SAVE_RELOAD_LOST_MSG = N_('Die letzte Änderung an {device} vor dem Neuladen ist möglicherweise nicht gespeichert.');

export const SAVE_RETRY_DELAYS = [1000, 2000, 4000];

const canon = (v) => {
  if (Array.isArray(v)) return `[${v.map(canon).join(',')}]`;
  if (v && typeof v === 'object') return `{${Object.keys(v).sort().filter((k) => v[k] !== undefined).map((k) => `${JSON.stringify(k)}:${canon(v[k])}`).join(',')}}`;
  return JSON.stringify(v);
};

export const baseOf = (st) => st.changedAt || 'none';

const confirmedValues = (st) => {
  try { return JSON.parse(st.lastSaved ?? st.loadedSnap ?? 'null')?.values ?? null; } catch { return null; }
};
export function valuesDirty(st) {
  const base = confirmedValues(st);
  return base === null || canon(base) !== canon(snapshot(st).values);
}

export const valuesOpen = (st) => !!(st.saveRun || (st.saveTimer && (valuesDirty(st) || st.pendingUnlink?.length)));

export function rollbackState(st) {
  const values = confirmedValues(st);
  if (!st.model || values === null) return false;
  st.values = settleValues(st, values, (m) => restoreValues(m, values, { base: st.defaults }), { keep: true });
  dropOps(st);
  return true;
}

export function saveState(api, st, keepalive = false, hooks = {}) {
  clearTimeout(st.saveTimer);
  st.saveTimer = null;
  if (!st.model) return Promise.resolve(true);
  if (st.readonly || st.busy) return Promise.resolve(true);
  if (st.saveBlocked) return Promise.resolve(false);
  if (keepalive) return putOnce(api, st, true, hooks).then((r) => r.ok);
  st.saveWanted = true;
  if (st.saveRun) return st.saveRun;
  st.saveRun = (async () => {
    let ok = true;
    let viewRounds = 0;
    try {
      while (st.saveWanted) {
        st.saveWanted = false;
        const r = await attempts(api, st, hooks);
        if (r.more) st.saveWanted = true;
        if (r.kind === 'blocked') { ok = false; break; }
        if (r.ok || r.kind === 'silent') continue;
        if (r.kind === 'staleView') {
          let res = false;
          if (viewRounds++ < 3) { try { res = await hooks.onStaleView?.(); } catch { res = false; } }
          if (res === true) { st.saveWanted = true; continue; }
          if (res !== 'dirty') continue;
          r.kind = 'stale';
        }
        ok = false;
        if (r.kind === 'conflict') { st.saveBlocked = true; st.saveConflict = true; clearTimeout(st.saveTimer); st.saveTimer = null; }
        try { await hooks.onFail?.(r); } catch { }
        break;
      }
    } finally {
      st.saveWanted = false;
      st.saveRun = null;
    }
    return ok;
  })();
  return st.saveRun;
}

async function putOnce(api, st, keepalive, hooks = {}, unsure = false) {
  const snap = snapshot(st);
  const unlink = st.pendingUnlink?.length ? st.pendingUnlink : undefined;
  const early = keepalive && !!hooks.blocked?.();
  const mixed = early && st.histCuts?.length;
  const sent = early ? { parts: [], op: mixed ? hooks.plainOp?.() : st.histOp?.dirty ? st.histOp : undefined, later: [], values: snap.values } : takeOps(st, snap.values, { all: keepalive || !!unlink });
  const body = JSON.stringify({ ...snap, values: sent.values });
  if (body === st.lastSaved && !unlink && !unsure) {
    if (keepalive) opsFailed(st, sent.parts); else if (sent.more) opsSaved(st, sent.parts); else dropOps(st);
    return { ok: true, more: sent.more };
  }
  const confirmed = confirmedValues(st);
  const values = confirmed === null || canon(confirmed) !== canon(sent.values);
  const op = unlink ? undefined : sent.whole ? hooks.plainOp?.() : sent.op;
  const later = values && !unlink && !sent.whole && sent.later.length ? sent.later : undefined;
  try {
    const from = hooks.pageId?.();
    const supersedes = st.supersedes?.length ? st.supersedes : undefined;
    const res = await api.state.put(st.pid, st.appId, body, { keepalive, base: baseOf(st), ...(unlink && { unlink }), ...(op && { op }), ...(later && { later }), ...(from && { from }), ...(supersedes && { supersedes }), ...(keepalive && hooks.room && { room: hooks.room }) });
    opsSaved(st, sent.parts);
    st.lastSaved = body;
    st.savedAt = res.savedAt;
    if (res.changedAt) st.changedAt = res.changedAt;
    if (!keepalive) { try { hooks.confirmed?.(); } catch { } }
    if (values) { try { hooks.onValuesSaved?.(); } catch { } }
    if (res.loaded) { try { hooks.onSaved?.(res); } catch { } }
    return { ok: true, more: sent.more };
  } catch (error) {
    opsFailed(st, sent.parts);
    return { ok: false, error, status: error?.status, code: error?.data?.code ?? error?.code, body, parts: sent.parts };
  }
}

const wait = (ms) => new Promise((res) => setTimeout(res, ms));
export const VALUES_WAIT_MS = 3000;
const VALUES_POLL_MS = 100;
const KEEPALIVE_MAX = 60 * 1024;
export const SAVE_DELAY_MS = 1000;
const CALC_WAIT_MS = 50;
const sameValues = (a, b) => {
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every((k) => a[k] === b[k]);
};

async function claimSent(st, hooks, sent) {
  if (!sent.length || !hooks.fetchStored) return false;
  let stored;
  try { stored = await hooks.fetchStored(); } catch { return false; }
  if (!stored || typeof stored !== 'object') return false;
  const mine = canon(stored.values ?? {});
  for (const { body, parts } of [...sent].reverse()) {
    let b;
    try { b = JSON.parse(body); } catch { continue; }
    if (canon(b.values ?? {}) !== mine) continue;
    st.lastSaved = body;
    st.savedAt = stored.savedAt;
    st.changedAt = stored.changedAt;
    opsClaimed(st, parts, b.values ?? {}, valuesDirty(st));
    sent.length = 0;
    try { hooks.onValuesSaved?.(); } catch { }
    return true;
  }
  sent.length = 0;
  return false;
}

const BUSY_CODES = new Set(PROJECT_BUSY_CODES);
const BUSY_WAIT_MS = 1000;

async function attempts(api, st, hooks) {
  const delays = SAVE_RETRY_DELAYS.slice(0, hooks.retries ?? SAVE_RETRY_DELAYS.length);
  const sent = [];
  const open = () => valuesDirty(st) || sent.some((x) => canon(JSON.parse(x.body).values) !== canon(confirmedValues(st)));
  let tries = 0;
  let claims = 0;
  let pause = null;
  let throttled = 0;
  let busyWaits = 0;
  let renewed = 0;
  for (;;) {
    const end = pause ? hooks.busy?.begin?.(hooks.retryLabel?.(pause.n, delays.length + 1)) : null;
    let r;
    try {
      if (pause) await wait(pause.ms);
      pause = null;
      if (hooks.blocked?.()) await hooks.ready();
      if (st.saveBlocked) return { ok: false, kind: 'blocked' };
      if (st.readonly) return { ok: false, kind: 'locked' };
      r = await putOnce(api, st, false, hooks, sent.length > 0);
    } finally { end?.(); }
    if (r.ok) return r;
    if (r.status === 401 && r.code === 'auth' && api.auth?.whenAuthed) { await api.auth.whenAuthed(); continue; }
    if (r.status === 429 && r.code === 'throttle' && throttled++ < 20) { pause = { ms: Math.max(1, Number(r.error?.data?.retryAfter) || 1) * 1000, n: tries + 1 }; continue; }
    if (r.status === 409 && r.code === 'deviceBusy') { await wait(BUSY_WAIT_MS); continue; }
    if (r.status === 409 && BUSY_CODES.has(r.code)) { if (busyWaits++ < 120) { pause = { ms: BUSY_WAIT_MS, n: tries + 1 }; continue; } return { ok: false, kind: 'failed', error: r.error }; }
    if (r.status === 409 && r.code === 'editLocked') return { ok: false, kind: 'locked', error: r.error };
    if (r.status === 409 && r.code === 'superseded' && hooks.renewPageId && renewed++ < 2) { hooks.renewPageId(); continue; }
    if (r.status === 409 && r.code !== 'stale') return { ok: false, kind: 'conflict', error: r.error };
    const lost = r.status === undefined || r.status >= 500;
    if (lost) sent.push({ body: r.body, parts: r.parts });
    const netGone = r.status === undefined || ([502, 503, 504].includes(r.status) && !(r.error?.data && typeof r.error.data === 'object'));
    if (lost && netGone) { const held = hooks.holdOffline?.(); if (held) { await held; continue; } }
    const stale = r.status === 409;
    const giveUp = !stale && (!lost || tries >= delays.length);
    if (stale || giveUp) {
      if (sent.length && claims++ < 2 && await claimSent(st, hooks, sent)) continue;
      if (!open()) return stale ? { ok: false, kind: 'staleView', error: r.error } : { ok: false, kind: 'silent', error: r.error };
      return { ok: false, kind: stale ? 'stale' : 'failed', error: r.error };
    }
    if (!open()) return { ok: false, kind: 'silent', error: r.error };
    pause = { ms: delays[tries], n: tries + 2 };
    tries++;
  }
}

const unreachable = (e) => e instanceof TypeError || [502, 503, 504].includes(e?.status);

export const SAVE_CONFLICT_MSG = N_('Nicht gespeichert: Das Gerät verwendet inzwischen eine andere Applikation (z. B. in einem anderen Fenster gewechselt). Bitte neu laden.');

export function createDeviceState(ctx) {
  const t = (text, params) => (ctx.t ? ctx.t(text, params) : format(text, params));
  const pending = new Set();
  const live = () => { for (const s of pending) if (!s.saveTimer && !s.saveRun) pending.delete(s); return [...pending]; };
  const open = valuesOpen;
  const pendingStates = () => [...new Set([...ctx.tabs.map((tb) => tb.state).filter(open), ...live().filter(open)])];
  let quiet = 0;
  let pageId = newPageId();
  const written = new Set();
  const consumed = new Set();
  const session = () => ctx.session ?? null;
  const keyOf = (st, appId) => handoverKey(ctx.sessionScope, st, appId);
  purgeHandovers(session());
  const repaint = (st) => {
    const a = st.prj ? ctx.deviceAreas?.(st) : null;
    const upper = st.prj ? ctx.view === 'device' && !!a?.main : ctx.S === st && ctx.view === 'device';
    const lower = !upper && st.prj && !!a?.split;
    if ((!upper && !lower) || !ctx.render) return;
    const prev = ctx.S;
    quiet++;
    try {
      ctx.S = st;
      try { if (upper) ctx.render(true); else ctx.render(true, 'split', 'split'); } finally { ctx.S = prev; }
      ctx.renderProps?.();
    } finally { quiet--; }
  };
  const paces = new WeakMap();
  const paceOf = (st) => { if (!paces.has(st)) paces.set(st, { seen: null, due: false, urgent: false }); return paces.get(st); };
  const holds = new WeakMap();
  const blocked = (st) => !!st.calcOpen || !!holds.get(st)?.length;
  const ready = async (st) => { while (blocked(st)) await wait(CALC_WAIT_MS); };
  const fetchStored = (st) => sourceOf(ctx.config.api, st).state.get(st.pid, st.appId);
  const reasonOf = (e) => (ctx.config.api.transport === 'http' && unreachable(e) ? t('Server nicht erreichbar.') : (e?.message || t('Server nicht erreichbar.')));

  async function reloadFromServer(st) {
    const saved = await fetchStored(st);
    if (saved === undefined || saved === null) throw new Error(t('Server nicht erreichbar.'));
    st.values = settleValues(st, {}, (m) => initialValues(m));
    ctx.valuesSaved?.(st);
    if (Object.keys(saved).length) restoreState(st, saved, { initial: true });
    else {
      if (!st.source) st.values = settleValues(st, {}, (m) => startState(m, st.defaults));
      st.savedAt = undefined; st.changedAt = undefined; st.lastSaved = undefined; st.loadedSnap = JSON.stringify(snapshot(st));
    }
  }

  async function adoptServerValues(st) {
    const saved = await fetchStored(st);
    if (!saved || !Object.keys(saved).length) return false;
    if (valuesDirty(st)) return 'dirty';
    st.values = settleValues(st, saved.values, (m) => restoreValues(m, saved.values, { base: initialValues(m) }));
    dropOps(st);
    st.savedAt = saved.savedAt;
    st.changedAt = saved.changedAt;
    st.lastSaved = JSON.stringify({ ...snapshot(st), viewPending: true });
    ctx.valuesSaved?.(st);
    repaint(st);
    ctx.setStatus?.(t(SAVE_VALUES_RELOADED_MSG, { device: deviceTitle(st, t) }), 'note');
    return true;
  }

  async function onFail(st, f) {
    st.failCount = (st.failCount ?? 0) + 1;
    if (f.kind === 'locked') { st.readonly = true; if (valuesDirty(st)) { rollbackState(st); repaint(st); } return; }
    if (f.kind === 'conflict') { if (ctx.S === st) ctx.setStatus?.(t(SAVE_CONFLICT_MSG), true); return; }
    const device = deviceTitle(st, t);
    if (f.kind === 'stale') {
      let reloaded = false;
      let why = null;
      try { await reloadFromServer(st); reloaded = true; } catch (e) { why = e; }
      if (reloaded) { repaint(st); ctx.setStatus?.(t(SAVE_STALE_MSG, { device }), true); return; }
      rollbackState(st);
      repaint(st);
      ctx.setStatus?.(t(SAVE_FAILED_MSG, { device, reason: reasonOf(why) }), true);
      return;
    }
    rollbackState(st);
    repaint(st);
    ctx.setStatus?.(t(SAVE_FAILED_MSG, { device, reason: reasonOf(f.error) }), true);
  }

  const save = (st, keepalive = false, room = null) => {
    if (!keepalive) paceOf(st).urgent = false;
    const api = sourceOf(ctx.config.api, st);
    const run = saveState(api, st, keepalive, {
      retries: ctx.config.api.transport === 'http' ? SAVE_RETRY_DELAYS.length : 0,
      busy: ctx.config.api.busy,
      retryLabel: (n, m) => t(SAVE_RETRY_LABEL, { n, m }),
      fetchStored: () => fetchStored(st),
      onStaleView: () => adoptServerValues(st),
      onSaved: (res) => ctx.adoptLoaded?.(st, res.loaded),
      onValuesSaved: () => ctx.valuesSaved?.(st),
      holdOffline: () => ctx.serverOffline?.whenReachable?.() ?? null,
      onFail: (f) => onFail(st, f),
      blocked: () => blocked(st),
      ready: () => ready(st),
      room,
      plainOp: () => ctx.config.api.op?.(null),
      pageId: () => pageId,
      renewPageId: () => { pageId = newPageId(); },
      confirmed: () => { const h = st.handoverPending; if (h) { st.handoverPending = null; dropHandover(session(), h.key, h.from); } },
    });
    if (!keepalive) { pending.add(st); run.then(live, live); }
    return run;
  };

  async function loadApp(appId, lang) {
    const st = ctx.S;
    const app = st.meta.apps.find((a) => a.id === appId);
    if (!app) return ctx.setStatus(t('Applikation nicht im Katalog.'), true);
    ctx.setStatus(t('Lade Applikation …'));
    let saved = null;
    let handover = null;
    if (!st.model) {
      const src = sourceOf(ctx.config.api, st);
      let res = await fetchState(src, st.pid, app.id);
      if (res === undefined) {
        st.saveBlocked = true;
      } else {
        const key = keyOf(st, app.id);
        const entry = st.readonly || st.busy || st.memoryOnly || consumed.has(key) ? null : readHandover(session(), key);
        if (entry && entry.appId === app.id) {
          handover = { entry, key };
          const net = ctx.config.api.transport === 'http';
          const waitMs = ctx.valuesWaitMs ?? VALUES_WAIT_MS;
          for (let waited = 0; net && valuesInFlight(entry, res) && waited < waitMs; waited += VALUES_POLL_MS) {
            await wait(VALUES_POLL_MS);
            try { const again = await src.state.get(st.pid, app.id, { fresh: true }); if (again && typeof again === 'object') res = again; } catch { }
          }
          handover.late = net && valuesInFlight(entry, res);
        }
        if (Object.keys(res).length) saved = res;
      }
    }
    const langs = [app.defaultLanguage, ...app.languages];
    const useLang = lang ?? (saved?.lang && langs.includes(saved.lang) ? saved.lang : pickLang(app, ctx.config?.settings?.get()));
    let r = null;
    for (let i = 0; i < 5 && !r; i++) {
      try { r = await sourceOf(ctx.config.api, st).model.get(st.pid, app.id, useLang); }
      catch { await new Promise((res) => setTimeout(res, 500 * (i + 1))); }
    }
    if (!r) return ctx.setStatus(t('Server nicht erreichbar.'), 'offline');
    let model = r.data;
    if (!r.ok) return ctx.setStatus(model.error, true);
    if (!lang && !(saved?.lang && langs.includes(saved.lang)) && !app.languages.length && model.languages?.length) {
      const better = pickLang({ defaultLanguage: model.defaultLanguage ?? app.defaultLanguage, languages: model.languages }, ctx.config?.settings?.get());
      if (better && better !== model.lang) {
        try {
          const again = await sourceOf(ctx.config.api, st).model.get(st.pid, app.id, better);
          if (again?.ok) model = again.data;
        } catch { }
      }
    }
    const keep = !!(lang && st.model);
    st.appId = app.id;
    st.lang = model.lang;
    st.useCoFlag = undefined;
    if (!keep) {
      useTemplate(st, model, saved);
      if (saved) restoreState(st, saved);
      if (handover) {
        restoreView(st, handover.entry.view);
        st.supersedes = handover.late ? [] : predecessorsOf(handover.entry, pageId);
        consumed.add(handover.key);
        st.handoverPending = { key: handover.key, from: handover.entry.from };
      }
      st.loadedSnap = JSON.stringify(snapshot(st));
      ctx.beforeShowLoaded?.(st);
    } else if (model.template) {
      st.template = model;
      st.model = null;
      syncModel(st);
    } else { st.template = null; st.model = model; st.helpSet = new Set(model.helpContexts); }
    if (ctx.S === st && (ctx.view === 'device' || (st.prj && ctx.view === 'project'))) ctx.showDevice();
    if (saved?.restoredFromBackup && ctx.S === st) ctx.setStatus?.(t(STATE_RESTORED_MSG, { device: deviceTitle(st, t) }), 'note');
    if (handover && !keep) {
      if (handover.late) ctx.setStatus?.(t(SAVE_RELOAD_LOST_MSG, { device: deviceTitle(st, t) }), 'note');
      save(st);
    }
  }

  const saveDelay = () => ctx.saveDelayMs ?? SAVE_DELAY_MS;
  function scheduleSave(st = ctx.S, { changed: known = null } = {}) {
    if (!st?.model || st.saveBlocked || st.readonly || st.busy || quiet) return;
    pending.add(st);
    if (ctx.config.api.transport === 'worker') { armSave(st, 0); return; }
    const p = paceOf(st);
    const changed = known ?? (p.seen ? !sameValues(p.seen, st.values) : valuesDirty(st));
    if (known) p.seen = null;
    else if (known === null && (changed || !p.seen)) p.seen = { ...st.values };
    const kept = !!st.saveTimer && ((p.due && !changed) || p.urgent);
    if (!st.saveTimer) Object.assign(p, { due: false, urgent: false });
    if (changed) p.due = true;
    if (!kept) armSave(st, saveDelay());
  }
  function noteInput(states) {
    if (ctx.config.api?.transport === 'worker') return;
    for (const st of states) if (st.saveTimer && !paceOf(st).urgent) armSave(st, saveDelay());
  }
  function saveSoon(st) {
    if (!st?.model || !st.saveTimer || !valuesDirty(st)) return;
    if (!blocked(st)) { save(st); return; }
    paceOf(st).urgent = true;
    armSave(st, CALC_WAIT_MS);
  }
  function holdSave(st, values = st.calcOpen?.values ?? { ...st.values }) {
    const h = { values };
    holds.set(st, [...(holds.get(st) ?? []), h]);
    return () => holds.set(st, holds.get(st).filter((x) => x !== h));
  }
  function armSave(st, ms) {
    clearTimeout(st.saveTimer);
    st.saveTimer = setTimeout(() => { if (blocked(st) || (ctx.projectUndo?.busy?.() && !valuesOpen(st))) armSave(st, CALC_WAIT_MS); else save(st); }, ms);
  }

  async function flushSaves(only = null) {
    if (ctx.hasPending?.(only)) await ctx.commitPending(only);
    const res = await Promise.all(pendingStates().filter((st) => !only || only(st)).map((st) => (st.saveBlocked && !st.saveRun ? false : save(st))));
    return res.every(Boolean);
  }

  const hasPendingSaves = () => pendingStates().length > 0;

  function leavePage() {
    const todo = [];
    const settled = (st, fn) => {
      const now = st.values;
      const before = holds.get(st)?.[0]?.values ?? st.calcOpen?.values;
      if (before) st.values = before;
      try { return fn(); } finally { st.values = now; }
    };
    for (const st of new Set([...ctx.tabs.map((tb) => tb.state), ...pending])) {
      if (!st?.model || st.saveBlocked || st.readonly || st.busy) continue;
      if (!st.saveTimer && !st.saveRun) continue;
      settled(st, () => {
        const body = JSON.stringify(snapshot(st));
        if (body === st.lastSaved && !st.saveRun && !st.pendingUnlink?.length) return;
        todo.push({ st, body, values: valuesDirty(st) || !!st.pendingUnlink?.length });
      });
    }
    todo.sort((a, b) => Number(b.values) - Number(a.values));
    const room = { free: KEEPALIVE_MAX - todo.reduce((n, x) => n + new TextEncoder().encode(x.body).length, 0) };
    for (const { st, body } of todo) {
      const key = keyOf(st);
      settled(st, () => {
        if (writeHandover(session(), key, { from: pageId, supersedes: st.supersedes ?? [], at: Date.now(), appId: st.appId, base: baseOf(st), valuesPending: valuesDirty(st), view: JSON.parse(body) })) written.add(key);
        save(st, true, room);
      });
    }
  }

  function pageResumed() {
    for (const key of written) dropHandover(session(), key, pageId);
    written.clear();
    pageId = newPageId();
  }

  function rescheduleDirtySaves() {
    for (const st of new Set([...ctx.tabs.map((tb) => tb.state), ...pending])) {
      if (st.model && !st.saveBlocked && !st.saveTimer && !st.saveRun && valuesDirty(st)) scheduleSave(st);
    }
  }

  return { syncModel, newAllocatorErrors, deviceName: (st) => deviceTitle(st, t), loadApp, scheduleSave, saveSoon, noteInput, holdSave, saveState: save, flushSaves, hasPendingSaves, pendingStates, rescheduleDirtySaves, leavePage, pageResumed };
}

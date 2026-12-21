import { t, uiLang } from './i18n.js';
import { ask, messageBox } from './dialog.js';
import { askForm } from './form-dialog.js';
import { deviceItem } from '../device/state.js';
import { deviceName } from '../core/device-label.js';
import { N_ } from '../core/i18n.js';
import { deviceBusyText } from './device-busy-note.js';
import { copyLinkWithNote } from './app-context-menu.js';
import { createExtensionParams } from './extensions-params.js';
import { createComWatch, comSignature } from './extensions-com-watch.js';
import { koEntriesOf } from '../core/ko-tree.js';
import { el } from './dom.js';
import { createToolbarFit } from './toolbar-fit.js';
import { gaOf, dptText, gaNumber } from '../core/group-addresses.js';
import { comName, comFunctionText, effectiveCom, comRef } from '../core/com-settings.js';

export function addressRawOf(text) {
  const m = /^(\d{1,2})\.(\d{1,2})\.(\d{1,3})$/.exec(String(text ?? ''));
  if (!m) return null;
  const [a, l, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  return a > 15 || l > 15 || d > 255 ? null : (a << 12) | (l << 8) | d;
}

const guard = (value, type, what) => { if (typeof value !== type) throw Object.assign(new Error(t('Ungültige Angabe.') + ` (${what})`), { code: 'invalid' }); return value; };

export function emptyGroupValues() {
  return {
    available: false,
    get: () => new Map(),
    onChange: () => () => {},
    canRead: false,
    read: async () => 0,
    canWrite: false,
    writeItems: () => [],
    write: async () => {},
    canStart: false,
    startMonitor: async () => false,
    canClear: false,
    clear: async () => false,
  };
}

export function createSharedEntry() {
  const entry = { users: 0, value: undefined, promise: null, op: null, listeners: new Map() };
  entry.notify = (from) => {
    for (const [owner, set] of [...entry.listeners]) if (owner !== from) for (const fn of [...set]) { try { fn(); } catch (e) { console.error(e); } }
  };
  entry.view = (own) => ({
    state(init) {
      if (!entry.promise) entry.promise = Promise.resolve().then(init).then((v) => { entry.value = v; return v; }, (e) => { entry.promise = null; throw e; });
      return entry.promise;
    },
    changed: () => entry.notify(own),
    onChange(fn) {
      if (typeof fn !== 'function') return () => {};
      const set = entry.listeners.get(own) ?? new Set();
      entry.listeners.set(own, set);
      set.add(fn);
      return () => set.delete(fn);
    },
    get busy() { return entry.op !== null; },
  });
  return entry;
}

export function createExtensionContext({ ctx, st, ext, shared = createSharedEntry(), pane = null, area = 'main', restoreToolbar = null, onToolbarUse = null, groupValues: createGroupValues = null }) {
  const ownId = Symbol('area');
  const sharedView = shared.view(ownId);
  const api = () => ctx.config.api;
  const current = () => projectOf()?.devices?.find?.((x) => x.id === st.dev) ?? st.device ?? {};
  const projectOf = () => ctx.projectOf?.(st.prj) ?? ctx.P?.data?.get?.(st.prj)?.project;
  let destroyed = false;
  const cleanups = new Set();

  const device = {
    id: st.dev,
    project: { id: st.prj, get name() { return projectOf()?.name ?? ''; } },
    application: st.appId ?? '',
    product: (st.meta?.items?.length ? st.meta.items.find((i) => i.appId === st.appId) : deviceItem(st))?.name ?? '',
    name: () => st.label ?? current().name ?? '',
    address: () => current().address ?? '',
    addressRaw: () => addressRawOf(current().address),
    async comObjects() {
      for (let waited = 0; !st.model && waited < 10000; waited += 100) {
        if (destroyed) throw Object.assign(new Error(t('Die Erweiterung ist beendet.')), { code: 'closed' });
        await new Promise((r) => setTimeout(r, 100));
      }
      if (destroyed) throw Object.assign(new Error(t('Die Erweiterung ist beendet.')), { code: 'closed' });
      if (!st.model) throw Object.assign(new Error(t('Das Gerät ist nicht geladen.')), { code: 'internal' });
      const { model, values, appId } = st;
      const links = current().links ?? {};
      const tree = projectOf()?.groupAddresses;
      const pathOf = (g) => (g.chain?.length ? g.chain.map((r) => r.name ?? '') : [g.main?.name, g.middle?.name]).filter((x) => x != null);
      const gaList = (key) => (links[key] ?? []).map((id) => gaOf(tree, id)).filter((g) => g?.level === 'ga')
        .map((g) => ({ address: g.text, number: g.main ? gaNumber(g.main, g.middle, g.node) : g.node.address, name: g.node?.name ?? '', dpt: g.node?.dpt ? dptText([], g.node.dpt) : '', path: pathOf(g) }));
      const out = [];
      const seen = new Set();
      const extra = (c) => { const eff = effectiveCom(c, current().coms?.[comRef(appId, c?.id)]); return { dpt: eff?.dpt ? dptText([], eff.dpt) : '', flags: { c: !!eff?.flags?.c, r: !!eff?.flags?.r, w: !!eff?.flags?.w, t: !!eff?.flags?.t, u: !!eff?.flags?.u, i: !!eff?.flags?.i } }; };
      for (const e of koEntriesOf(model, values, appId)) {
        const c = model.coms?.[e.id];
        seen.add(c?.oid ?? e.id);
        out.push({ number: e.number, name: e.name, func: e.fn, objectName: c?.name ?? '', visible: true, ...extra(c), groupAddresses: gaList(e.com) });
      }
      for (const c of Object.values(model.coms ?? {})) {
        if (seen.has(c.oid ?? c.id)) continue;
        seen.add(c.oid ?? c.id);
        out.push({ number: c.number, name: comName(model, values, c), func: comFunctionText(model, values, c), objectName: c.name ?? '', visible: false, ...extra(c), groupAddresses: [] });
      }
      return out.sort((a, b) => a.number - b.number);
    },
    onComObjectsChange: (fn) => comWatch.onChange(fn),
    busy: () => ctx.programOps?.busy?.(st.prj, st.dev) ?? st.busy ?? null,
    async settle() {
      if (ctx.hasPending?.(st)) await ctx.commitPending(st);
      return !(st.saveTimer || st.saveRun) || !ctx.saveState || (await ctx.saveState(st)) !== false;
    },
  };
  const settleNow = () => {
    if (ctx.hasPending?.(st)) ctx.commitPending(st);
    if (st.saveTimer && !st.calcOpen) ctx.saveState?.(st);
  };
  const comWatch = createComWatch({
    hidden: () => !!pane?.hidden,
    signature: () => (st.model && !destroyed ? comSignature({ links: current().links, coms: current().coms, tree: projectOf()?.groupAddresses }) : null),
  });
  function onContextChange(fn) {
    if (typeof fn !== 'function') return () => {};
    const offs = [];
    if (typeof MutationObserver !== 'undefined' && globalThis.document) {
      const mo = new MutationObserver(() => { try { fn({ language: uiLang() }); } catch (e) { console.error(e); } });
      mo.observe(document.documentElement, { attributes: true, attributeFilter: ['lang', 'data-theme', 'class'] });
      offs.push(() => mo.disconnect());
    }
    let last = device.busy();
    const offBusy = ctx.programOps?.subscribe?.(() => {
      const now = device.busy();
      if (now === last) return;
      last = now;
      try { fn({ language: uiLang(), busy: now }); } catch (e) { console.error(e); }
    });
    if (offBusy) offs.push(offBusy);
    const off = () => { for (const o of offs.splice(0)) o(); cleanups.delete(off); };
    cleanups.add(off);
    return off;
  }

  let activeOp = null;
  const ownBusy = () => activeOp !== null;
  const operation = {
    start(title, { onCancel } = {}) {
      if (activeOp || shared.op) throw Object.assign(new Error(t('Es läuft bereits ein Vorgang der Erweiterung.')), { code: 'busy' });
      const blocked = device.busy();
      if (blocked) throw Object.assign(new Error(deviceBusyText(blocked)), { code: 'busy' });
      settleNow();
      const abort = new AbortController();
      const row = ctx.programOps?.track?.({
        project: st.prj, projectName: projectOf()?.name ?? '', device: { id: st.dev, label: ctx.projectDeviceTitle?.(st.prj, st.dev) ?? st.label ?? '' },
        title: String(title ?? ''), type: 'online', lock: true,
        onCancel: () => { abort.abort(); try { onCancel?.(); } catch (e) { console.error(e); } },
      }) ?? null;
      if (row) ctx.showOps?.();
      let ended = false;
      const run = { prj: st.prj, dev: st.dev, ctl: abort };
      (ctx.onlineRuns ??= new Set()).add(run);
      ctx.onlineRunning ??= (prj, dev = null) => [...(ctx.onlineRuns ?? [])].some((r) => r.prj === prj && (dev === null || dev === undefined || r.dev === dev));
      const handle = {
        signal: abort.signal,
        setConnection(connection) { if (!ended && row) row.progress({ connection }); },
        progress(done, total, text) {
          if (ended || !row) return;
          const d = Number(done); const n = Number(total);
          row.progress({ text: typeof text === 'string' && text ? text : Number.isFinite(d) && Number.isFinite(n) ? `${d} / ${n}` : undefined, fraction: n > 0 ? d / n : undefined });
        },
        log(kind, text) { if (!ended && row && (kind === 'warn' || kind === 'error')) row.log(kind, String(text ?? '')); },
        end(state = 'done', summary = '') {
          if (ended) return;
          ended = true;
          activeOp = null;
          ctx.onlineRuns?.delete(run);
          if (shared.op === handle) shared.op = null;
          shared.notify(ownId);
          row?.finish({ state: ['done', 'error', 'cancelled'].includes(state) ? state : 'done', text: summary ? String(summary) : '' });
          if (destroyed) closeSessions().catch(() => {});
          shared.onIdle?.();
        },
      };
      activeOp = handle;
      shared.op = handle;
      shared.notify(ownId);
      return handle;
    },
  };

  const serverTask = {
    start(action, payload) {
      const blocked = device.busy();
      if (blocked) throw Object.assign(new Error(deviceBusyText(blocked)), { code: 'busy' });
      settleNow();
      const label = ctx.projectDeviceTitle?.(st.prj, st.dev) ?? st.label ?? '';
      const r = ctx.programOps?.startTask?.({ project: st.prj, projectName: projectOf()?.name ?? '', device: { id: st.dev, label, address: current().address ?? '', name: current().name ?? '' }, action, payload: { extension: ext.id, ...payload } });
      if (!r?.ok) throw Object.assign(new Error(t('Programmieren ist hier nicht möglich.')), { code: 'unavailable' });
      ctx.showOps?.();
    },
    onEnd(action, fn) {
      const last = () => ctx.programOps?.lastEnded?.(st.prj, st.dev, action) ?? null;
      let seen = last();
      const offOps = ctx.programOps?.subscribe?.(() => {
        const now = last();
        if (now === seen) return;
        seen = now;
        if (now !== null) { try { fn(); } catch (e) { console.error(e); } }
      });
      const off = () => { offOps?.(); cleanups.delete(off); };
      cleanups.add(off);
      return off;
    },
  };

  let openGroup = null;
  let groupSeq = 0;
  const params = createExtensionParams({ ctx, st, extName: ext.name, group: () => openGroup, ownBusy, hidden: () => !!pane?.hidden });
  params.open = (names) => {
    if (destroyed) return false;
    const list = (Array.isArray(names) ? names : [names]).filter((x) => typeof x === 'string' && x);
    if (!list.length) throw Object.assign(new Error(t('Ungültige Angabe.') + ' (names)'), { code: 'invalid' });
    return ctx.openParamPage?.(st, area, list) === true;
  };
  const navFns = { state: null, restore: null, reveal: null };
  const hook = (k) => (fn) => { if (typeof fn !== 'function') return () => {}; navFns[k] = fn; return () => { if (navFns[k] === fn) navFns[k] = null; }; };
  const nav = {
    state: hook('state'),
    onRestore: hook('restore'),
    onReveal: hook('reveal'),
  };
  const undo = {
    async group(label, fn) {
      if (typeof fn !== 'function') throw Object.assign(new Error(t('Ungültige Angabe.')), { code: 'invalid' });
      if (openGroup) return fn();
      openGroup = { mergeKey: `ext:${ext.id}:group:${++groupSeq}`, label: typeof label === 'string' && label ? { key: label } : { key: N_('Erweiterung „{name}“: Parameter geändert'), params: { name: t(ext.name) } } };
      try { return await fn(); } finally { openGroup = null; await params.flush(); }
    },
  };

  const addin = () => api().projects.addinData;
  const projectData = {
    async list({ device } = {}) {
      const all = await addin().list(st.prj, ext.addinId);
      if (!device) return all;
      const prefix = device === true ? `${st.dev}.` : String(device);
      return all.filter((e) => e.name.startsWith(prefix));
    },
    get: (name) => addin().get(st.prj, ext.addinId, guard(name, 'string', 'name')),
    set: (name, bytes) => addin().set(st.prj, ext.addinId, guard(name, 'string', 'name'), bytes),
    delete: (name) => addin().delete(st.prj, ext.addinId, guard(name, 'string', 'name')),
    batch: (ops) => addin().batch(st.prj, ext.addinId, ops),
  };

  const devices = {
    sameApplication() {
      const list = projectOf()?.devices ?? [];
      return list.filter((d) => d.appId === st.appId).map((d) => ({ id: d.id, name: deviceName(d), address: d.address ?? '', addressRaw: addressRawOf(d.address) }));
    },
  };

  const sessions = new Set();
  const closeSessions = () => Promise.all([...sessions].map((x) => x.close()));
  const bus = {
    async open() {
      if (destroyed && !activeOp) throw Object.assign(new Error(t('Die Erweiterung ist beendet.')), { code: 'closed' });
      const bs = api().projects.deviceBus;
      const { sessionId, source = null } = await bs.open(st.prj, st.dev);
      if (source && activeOp) activeOp.setConnection(source);
      let closed = false;
      const call = (fn, ...a) => { if (closed) throw Object.assign(new Error(t('Die Bus-Sitzung ist geschlossen.')), { code: 'closed' }); return bs[fn](st.prj, st.dev, sessionId, ...a); };
      const session = {
        get source() { return source; },
        propRead: (p) => call('propRead', p),
        propWrite: (p) => call('propWrite', p),
        memRead: (p) => call('memRead', p),
        memWrite: (p) => call('memWrite', p),
        funcCommand: (p) => call('funcCommand', p),
        funcState: (p) => call('funcState', p),
        authorize: (key) => call('authorize', key),
        deviceDescriptor: () => call('deviceDescriptor'),
        restart: () => call('restart'),
        async close() {
          if (closed) return;
          const r = bs.close(st.prj, st.dev, sessionId);
          closed = true;
          sessions.delete(session);
          await r.catch(() => {});
        },
      };
      sessions.add(session);
      return session;
    },
  };

  let fsBar = null;
  let fsFit = null;
  const dialog = {
    ask: (message, opts = {}) => ask(String(message ?? ''), { title: opts.title ?? t(ext.name), icon: opts.icon ?? 'help-circle-outline', ...(opts.buttons && { buttons: opts.buttons }) }),
    message: (message, opts = {}) => messageBox(String(message ?? ''), { title: opts.title ?? t(ext.name), ...(opts.kind && { kind: opts.kind }) }),
    form: (opts = {}) => askForm({ title: t(ext.name), ...opts }),
  };
  const file = {
    save({ name, type = 'application/octet-stream', bytes }) {
      const url = URL.createObjectURL(new Blob([bytes], { type }));
      const a = document.createElement('a');
      a.href = url; a.download = String(name ?? 'datei');
      a.hidden = true;
      document.body.append(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10000);
    },
    open({ accept = '' } = {}) {
      return new Promise((resolve) => {
        const input = document.createElement('input');
        input.type = 'file'; input.accept = accept; input.hidden = true;
        const done = (f) => { input.remove(); resolve(f); };
        input.addEventListener('change', () => done(input.files?.[0] ?? null));
        input.addEventListener('cancel', () => done(null));
        document.body.append(input);
        input.click();
      });
    },
  };
  const status = (text) => ctx.setStatus?.(String(text ?? ''));

  let toolsEl = null;
  let searchEl = null;
  let statusEl = null;
  const toolbar = {
    get tools() { if (!toolsEl) { toolsEl = el('span', 'param-tools extension-tools', { hidden: '', 'data-extension-tools': ext.id }); toolbarUsed(); } return toolsEl; },
    get status() { if (!statusEl) { statusEl = el('span', 'extension-status', { hidden: '', 'data-extension-status': ext.id, 'data-fit-watch': '' }); toolbarUsed(); } return statusEl; },
    get search() { if (!searchEl) { searchEl = el('div', 'search-box extension-search', { hidden: '', 'data-extension-search': ext.id }); toolbarUsed(); } return searchEl; },
  };
  function toolbarUsed() {
    if (fsBar) { fsBar.append(toolsEl ?? [], statusEl ?? [], searchEl ?? []); if (toolsEl) toolsEl.hidden = false; if (statusEl) statusEl.hidden = false; if (searchEl) searchEl.hidden = false; } else onToolbarUse?.();
  }
  cleanups.add(() => { toolsEl?.remove(); statusEl?.remove(); searchEl?.remove(); });

  const fsListeners = new Set();
    const fsActive = () => !!pane && document.fullscreenElement === pane;
  const onFsChange = () => {
    if (fsActive() && !fsBar) {
      fsBar = el('div', 'device-titlebar extension-fullbar');
      if (toolsEl) { fsBar.append(toolsEl); toolsEl.hidden = false; }
      if (statusEl) { fsBar.append(statusEl); statusEl.hidden = false; }
      if (searchEl) { fsBar.append(searchEl); searchEl.hidden = false; }
      pane.prepend(fsBar);
      fsFit = createToolbarFit(fsBar, { wrap: true });
    } else if (!fsActive() && fsBar) {
      fsFit?.destroy(); fsFit = null;
      fsBar.remove(); fsBar = null;
      restoreToolbar?.();
    }
    for (const fn of [...fsListeners]) { try { fn(fsActive()); } catch (e) { console.error(e); } }
  };
  const fullscreen = {
    supported: !!pane?.requestFullscreen,
    active: fsActive,
    toggle() { if (fsActive()) document.exitFullscreen?.(); else pane?.requestFullscreen?.().catch(() => {}); },
    onChange(fn) {
      if (typeof fn !== 'function') return () => {};
      fsListeners.add(fn);
      return () => fsListeners.delete(fn);
    },
  };
  document.addEventListener('fullscreenchange', onFsChange);
  cleanups.add(() => {
    document.removeEventListener('fullscreenchange', onFsChange);
    if (fsActive()) document.exitFullscreen?.();
    fsFit?.destroy(); fsFit = null;
    if (fsBar) { fsBar.remove(); fsBar = null; }
    fsListeners.clear();
  });

  const groupValues = createGroupValues ? createGroupValues({ ctx, st, pane, api, status, isDestroyed: () => destroyed, onCleanup: (fn) => cleanups.add(fn) }) : emptyGroupValues();

  const link = {
    for: (target) => { try { return ctx.extensionLinkFor?.(st, ext.id, target ?? {}) ?? null; } catch { return null; } },
    copy: (text) => (typeof text === 'string' && text ? copyLinkWithNote(text, (m, err) => ctx.setStatus?.(m, err)) : Promise.resolve(false)),
  };

  const context = { device, toolbar, fullscreen, groupValues, link, readOnly: !!ctx.config?.features?.singleProject, language: () => uiLang(), onContextChange, shared: sharedView, params, nav, undo, projectData, devices, bus, operation, serverTask, dialog, file, status };

  return {
    context,
    navHooks: () => navFns,
    notify() { params.notify(); comWatch.notify(); },
    toolbarParts: () => ({ tools: toolsEl, status: statusEl, search: searchEl }),
    async destroy() {
      destroyed = true;
      shared.listeners.delete(ownId);
      for (const off of [...cleanups]) { try { off(); } catch (e) { console.error(e); } }
      if (!activeOp) await closeSessions();
    },
  };
}

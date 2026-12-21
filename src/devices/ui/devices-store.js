import { buildCatalog } from '../../shared/core/openknx-catalog-model.js';
import { HOLD_MS } from './devices-found.js';

export const RELEASE_MS = 500;
export function createDevicesStore(api, { setTimer = setTimeout, clearTimer = clearTimeout, now = Date.now, releaseMs = RELEASE_MS } = {}) {
  const state = { loaded: false, error: null, connection: 'connecting', discovered: new Map(), status: { running: false, interfaces: [], errors: [] }, managed: new Map(), storage: { source: 'new', locked: false, notice: null },
    drives: new Map(), driveSeen: new Map(), driveStatus: null, serialPorts: new Map(), serialStatus: null, serialInfo: new Map(), flash: new Map(), chipInfo: new Map(), webChip: new Map(), consoles: new Map(), files: new Map(), reachability: new Map(), pingRuns: new Map(), assetLoads: new Map(), filesSupport: new Map(), knxActive: null, knxKeyMissing: false,
    project: { loaded: false, available: false, reason: null, projects: [], selected: null, remembered: null, rememberedEncrypted: false }, projectDevices: [],
    catalog: null, catalogModel: null, catalogError: null, imports: [], favorites: [], usb: new Map(), usbAvailable: false, localUsb: null, webSerial: false, sameHost: false, askLocked: false, espLocal: false };
  const listeners = new Set();
  let events = null;
  const emit = (ev) => { for (const fn of [...listeners]) fn(ev); };
  const timers = new Set();
  const later = (fn, ms) => {
    const id = setTimer(() => { timers.delete(id); fn(); }, ms);
    timers.add(id);
    return id;
  };

  function applyProject(sel) {
    state.project = { ...state.project, selected: sel ?? null };
    state.projectDevices = (sel?.devices ?? []).map((d) => ({ ...d, id: `project:${sel.id}:${d.id}`, projectId: sel.id, projectName: sel.name }));
    emit({ kind: 'project' });
  }

  function applySnapshot(data) {
    if ('project' in data) applyProject(data.project);
    state.discovered = new Map((data.devices ?? []).map((d) => [d.id, d]));
    state.status = data.status ?? state.status;
    if (data.managed) state.managed = new Map(data.managed.map((d) => [d.id, d]));
    if (data.storage) state.storage = data.storage;
    if (data.drives) state.drives = new Map(data.drives.map((d) => [d.id, d]));
    for (const id of [...state.driveSeen.keys()]) if (!state.drives.has(id)) state.driveSeen.delete(id);
    if (data.driveStatus) state.driveStatus = data.driveStatus;
    if (data.serialPorts) state.serialPorts = new Map(data.serialPorts.map((d) => [d.id, d]));
    if (data.serialStatus) state.serialStatus = data.serialStatus;
    if (data.serialInfo) state.serialInfo = new Map(data.serialInfo.map((e) => [e.path, e]));
    state.chipInfo = new Map((data.chipInfo ?? []).map((e) => [e.key, e]));
    state.flash = new Map((data.flash ?? []).map((e) => [e.id, e]));
    state.consoles = new Map((data.consoles ?? []).map((c) => [c.id, c]));
    state.files = new Map((data.files ?? []).map((e) => [e.target, e]));
    held.flash.clear();
    held.files.clear();
    state.assetLoads = new Map((data.assetLoads ?? []).map((e) => [e.url, e]));
    state.pingRuns = new Map((data.pingRuns ?? []).map((e) => [e.way, e]));
    state.reachability = new Map((data.reachability ?? []).map((e) => [`${e.kind}:${e.target}`, e]));
    if (state.catalog) state.catalog = { ...state.catalog, revision: -1 };
    state.loaded = true;
    state.error = null;
    emit({ kind: 'loaded' });
  }

  function applyAssetLoad(ev) {
    if (ev?.url) { if (ev.phase === 'download' || ev.phase === 'verify') state.assetLoads.set(ev.url, ev); else state.assetLoads.delete(ev.url); }
    emit({ kind: 'assetload', event: ev });
  }

  function applyChange({ type, device }) {
    if (type === 'removed') state.discovered.delete(device.id);
    else state.discovered.set(device.id, device);
    emit({ kind: 'change', type, device });
  }

  function applyManaged({ type, device, storage }) {
    if (type === 'removed') state.managed.delete(device.id);
    else state.managed.set(device.id, device);
    if (storage) state.storage = storage;
    emit({ kind: 'managed', type, device });
  }

  function applyDrive({ type, device }) {
    if (type === 'removed') { state.drives.delete(device.id); state.driveSeen.delete(device.id); }
    else {
      if (!state.drives.has(device.id)) {
        state.driveSeen.set(device.id, now());
        later(() => emit({ kind: 'change' }), HOLD_MS + 100);
      }
      state.drives.set(device.id, device);
    }
    emit({ kind: 'drive', type, device });
  }

  function applySerialInfo(entry) {
    if (entry?.forget && entry.path) { if (state.serialInfo.delete(entry.path)) emit({ kind: 'serial' }); return; }
    if (!entry?.path || ![...state.serialPorts.values()].some((p) => p.path === entry.path)) return;
    state.serialInfo.set(entry.path, entry);
    emit({ kind: 'serial' });
  }

  const held = { flash: new Map(), files: new Map() };
  const finishedOpen = (e) => Boolean(e) && e.running !== true && e.seen === false;
  function settle(kind, key, ev) {
    const map = state[kind];
    const keep = held[kind];
    const prev = map.get(key);
    const h = keep.get(key);
    if (prev && Number.isFinite(prev.run) && Number.isFinite(ev.run) && ev.run < prev.run) {
      if (h?.run === ev.run) { if (finishedOpen(ev)) keep.set(key, ev); else keep.delete(key); }
      return [];
    }
    if (ev.running === true) {
      if (finishedOpen(prev) && Number.isFinite(ev.run) && ev.run > prev.run) keep.set(key, prev);
      map.set(key, ev);
      return [ev];
    }
    const open = h ?? (finishedOpen(prev) && prev.run !== ev.run ? prev : null);
    keep.delete(key);
    if (open && Number.isFinite(ev.run) && ev.run > open.run && ev.ok === false && ev.seen === true) { map.set(key, open); return [ev, open]; }
    map.set(key, ev);
    return [ev];
  }

  function applyFlash(ev) {
    if (!ev?.id) return;
    for (const event of settle('flash', ev.id, ev)) emit({ kind: 'flash', event });
  }

  function applyChipInfo(entry) {
    if (!entry?.key) return;
    for (const [k, e] of state.chipInfo) if (k !== entry.key && entry.path && e.path === entry.path) state.chipInfo.delete(k);
    state.chipInfo.set(entry.key, entry);
    emit({ kind: 'chipinfo' });
  }

  function applyFiles(ev) {
    if (!ev?.target) return;
    for (const event of settle('files', ev.target, ev)) emit({ kind: 'files', event });
  }

  function applyPing(ev) {
    if (!ev?.kind || !ev?.target) return;
    state.reachability.set(`${ev.kind}:${ev.target}`, ev);
    emit({ kind: 'ping', event: ev });
  }

  function applyPingRun(ev) {
    if (!ev?.way) return;
    state.pingRuns.set(ev.way, ev);
    emit({ kind: 'pingrun', event: ev });
  }

  function setKnxEffective(key, { keyMissing = false } = {}) {
    const next = typeof key === 'string' && key ? key : null;
    const missing = next !== null && next.startsWith('routing:') && keyMissing === true;
    if (next === state.knxActive && missing === state.knxKeyMissing) return;
    state.knxActive = next;
    state.knxKeyMissing = missing;
    emit({ kind: 'knx' });
  }

  function applyCatalog(c) {
    if (!c || typeof c !== 'object') return;
    if (state.catalog && Number.isFinite(c.revision) && Number.isFinite(state.catalog.revision) && c.revision < state.catalog.revision) return;
    const keep = c.dataIncluded === false;
    const prev = state.catalog;
    state.catalog = { ...c, ...(keep ? { applications: state.catalog?.applications ?? null, devices: state.catalog?.devices ?? null, releases: state.catalog?.releases ?? null } : {}), receivedAt: Date.now() };
    state.catalogError = null;
    const raw = state.catalog;
    if (raw.applications !== prev?.applications || raw.devices !== prev?.devices || raw.releases !== prev?.releases || !state.catalogModel) {
      state.catalogModel = raw.applications || raw.devices || raw.releases ? buildCatalog({ applications: raw.applications, devices: raw.devices, releases: raw.releases }) : null;
    }
    emit({ kind: 'catalog' });
  }

  function applyConsole(ev) {
    if (!ev?.id) return;
    if (ev.type === 'status') {
      if (ev.state === 'closed') state.consoles.delete(ev.id);
      else if (ev.state !== 'busy') state.consoles.set(ev.id, { id: ev.id, path: ev.path, state: ev.state });
    }
    emit({ kind: 'console', event: ev });
  }
  const consolePaths = () => new Set([...state.consoles.values()].map((c) => c.path));

  async function catalogCall(call) {
    try { const c = await call(); applyCatalog(c); return c; } catch (e) { state.catalogError = e; emit({ kind: 'catalog' }); throw e; }
  }

  function applySerial({ type, device }) {
    if (type === 'removed') { state.serialPorts.delete(device.id); state.serialInfo.delete(device.path); }
    else state.serialPorts.set(device.id, device);
    emit({ kind: 'serial', type, device });
  }

  const closeEvents = () => { events?.close(); events = null; };

  async function start() {
    closeEvents();
    events = api.openEvents({
      onSnapshot: applySnapshot,
      onChange: applyChange,
      onManaged: applyManaged,
      onDrive: applyDrive,
      onSerial: applySerial,
      onSerialStatus: (st) => { state.serialStatus = st; emit({ kind: 'serial' }); },
      onSerialInfo: (entry) => { applySerialInfo(entry); },
      onFlash: (ev) => { applyFlash(ev); },
      onChipInfo: (entry) => { applyChipInfo(entry); },
      onConsole: (ev) => { applyConsole(ev); },
      onFiles: (ev) => { applyFiles(ev); },
      onPing: (ev) => { applyPing(ev); },
      onPingRun: (ev) => { applyPingRun(ev); },
      onProject: (sel) => { applyProject(sel); },
      onProjects: () => { followProjects(); },
      onHello: (h) => { emit({ kind: 'hello', event: h }); },
      onReload: () => { emit({ kind: 'reload' }); },
      onView: (ev) => { emit({ kind: 'view', event: ev }); },
      onAssetLoad: (ev) => { applyAssetLoad(ev); },
      onCatalog: (c) => { applyCatalog(c); },
      onDriveStatus: (st) => { state.driveStatus = st; emit({ kind: 'drive' }); },
      onStatus: (status) => { state.status = status; emit({ kind: 'status' }); },
      onState: (s) => { state.connection = s; emit({ kind: 'connection' }); },
      onFatal: (e) => { state.error = e; emit({ kind: 'error' }); },
    });
    Promise.resolve(api.catalog?.()).then((c) => { if (c) applyCatalog(c); }, () => {});
    try {
      const data = await api.discovered();
      const managed = await Promise.resolve(api.managed?.()).catch(() => null);
      if (!state.loaded) applySnapshot({ ...data, ...(managed ? { managed: managed.devices, storage: managed.storage } : {}) });
    } catch (e) {
      if (!state.loaded) { state.error = e; emit({ kind: 'error' }); }
    }
  }

  function stop() { closeEvents(); for (const id of timers) clearTimer(id); timers.clear(); }

  let localFlashing = 0;
  const windowId = () => api.windowId?.() ?? null;
  const resultOpen = (ev) => Boolean(ev) && ev.running !== true && ev.owner === windowId() && ev.seen === false;
  const jobVisible = (ev) => Boolean(ev) && (ev.running === true || resultOpen(ev));
  async function ackFlash(ev) {
    if (!ev) return;
    const kind = ev.op === 'fwupdate' ? 'files' : 'flash';
    const key = kind === 'files' ? ev.target : ev.id;
    const cur = state[kind].get(key);
    if (cur && cur.run === ev.run && cur.seen !== true) {
      const next = { ...cur, seen: true };
      state[kind].set(key, next);
      emit({ kind, event: next });
    }
    if (held[kind].get(key)?.run === ev.run) held[kind].delete(key);
    try {
      await (kind === 'files' ? api.filesAck(ev.target, ev.run) : api.flashAck(ev.id, ev.run));
    } catch { }
  }
  const setFlashing = (flag) => { localFlashing = Math.max(0, localFlashing + (flag ? 1 : -1)); };
  let localWork = 0;
  const setWorking = (flag) => { localWork = Math.max(0, localWork + (flag ? 1 : -1)); };
  let bound = 0;
  const setBound = (flag) => { bound = Math.max(0, bound + (flag ? 1 : -1)); };
  const leaveBusy = () => flashActive() || bound > 0;
  const transferActive = () => flashActive() || localWork > 0 || [...state.files.values()].some((e) => e.running === true);
  const flashActive = () => localFlashing > 0 || [...state.flash.values()].some((e) => e.running === true) || [...state.files.values()].some((e) => e.running === true && e.op === 'fwupdate');

  let usbOff = null;
  let usbWatch = null;
  function attachUsb(watch) {
    detachUsb();
    usbWatch = watch;
    state.usbAvailable = Boolean(watch?.available);
    state.usb = new Map((watch?.list() ?? []).map((d) => [d.id, d]));
    usbOff = watch.on('change', ({ type, device }) => {
      const was = state.usb.get(device.id)?.state;
      if (type === 'removed') { state.usb.delete(device.id); state.webChip.delete(device.id); }
      else state.usb.set(device.id, device);
      if (type === 'updated' && was === 'asking' && device.state !== 'asking') releasedUsb(device.id);
      emit({ kind: 'usb', type, device });
    });
    emit({ kind: 'usb' });
    Promise.resolve(watch.start()).catch(() => {});
  }
  function detachUsb() {
    usbOff?.();
    usbOff = null;
    usbWatch?.stop?.();
    usbWatch = null;
    state.usb = new Map();
    state.webChip = new Map();
  }
  function noteWebChip(usbId, info) {
    if (!usbId || !info || typeof info !== 'object') return;
    state.webChip.set(usbId, { usbId, info, at: now() });
    emit({ kind: 'chipinfo' });
  }
  const setWebSerial = (flag) => { state.webSerial = flag === true; emit({ kind: 'usb' }); };
  const setLocalUsb = (flag) => { state.localUsb = Boolean(flag); emit({ kind: 'usb' }); };
  const setSameHost = (flag) => { state.sameHost = flag === true; emit({ kind: 'usb' }); };
  const setEspLocal = (flag) => { state.espLocal = flag === true; emit({ kind: 'usb' }); };
  const setAskLocked = (flag) => { state.askLocked = flag === true; emit({ kind: 'usb' }); };
  const requestUsb = () => usbWatch?.requestPort() ?? Promise.resolve(null);
  const askUsb = (id) => usbWatch?.ask(id);
  function releasedUsb(id) {
    const d = state.usb.get(id);
    if (!d?.usb || !state.sameHost || state.localUsb === false) return;
    const { vendorId, productId } = d.usb;
    later(() => {
      for (const p of state.serialPorts.values()) {
        if (!p.path || p.vendorId !== vendorId || p.productId !== productId) continue;
        const e = state.serialInfo.get(p.path);
        if (e?.status !== 'busy-or-denied' || e.hint === 'no-permission' || consolePaths().has(p.path) || (state.askLocked && p.chip !== 'rp2040')) continue;
        askSerial(p.path).catch(() => {});
      }
    }, releaseMs);
  }
  const hasServerPort = (id) => state.sameHost && state.localUsb !== false && [...state.serialPorts.values()].some((p) => p.vendorId === id?.vendorId && p.productId === id?.productId);

  async function askSerial(path) {
    const entry = await api.askSerial(path);
    applySerialInfo(entry);
    return entry;
  }

  async function loadProjects() {
    cancelFollow();
    const r = await api.projects();
    state.project = { ...state.project, loaded: true, available: Boolean(r.available), reason: r.reason ?? null, projects: r.projects ?? [], remembered: r.remembered ?? null, rememberedEncrypted: Boolean(r.rememberedEncrypted) };
    applyProject(r.selected ?? null);
    return r;
  }
  const FOLLOW_RETRY_MS = 2000;
  const FOLLOW_RETRIES = 3;
  let followTimer = null;
  let followSeq = 0;
  const cancelFollow = () => { followSeq += 1; if (followTimer !== null) { clearTimer(followTimer); timers.delete(followTimer); followTimer = null; } };
  async function followProjects(retries = 0) {
    if (followTimer !== null) { clearTimer(followTimer); timers.delete(followTimer); followTimer = null; }
    const seq = ++followSeq;
    let r = null;
    try { r = await api.projects(); } catch { r = null; }
    if (seq !== followSeq) return;
    const sel = r?.selected ?? null;
    const listed = sel ? (r.projects ?? []).find((x) => x.id === sel.id) : null;
    const transient = !r || (!r.available && state.project.available) || Boolean(sel && (sel.error || !listed || listed.openknx === false));
    if (transient && retries < FOLLOW_RETRIES) { followTimer = later(() => { followTimer = null; followProjects(retries + 1); }, FOLLOW_RETRY_MS); return; }
    if (!r) return;
    state.project = { ...state.project, loaded: true, available: Boolean(r.available), reason: r.reason ?? null, projects: r.projects ?? [], remembered: r.remembered ?? null, rememberedEncrypted: Boolean(r.rememberedEncrypted) };
    applyProject(sel);
  }
  async function selectProject(id, password) {
    cancelFollow();
    const r = await api.selectProject(id, password);
    cancelFollow();
    applyProject(r.selected ?? null);
    return r.selected ?? null;
  }
  const applyImports = (list) => { state.imports = Array.isArray(list) ? list : []; emit({ kind: 'catalog' }); return state.imports; };
  const applyFavorites = (list) => { state.favorites = Array.isArray(list) ? list.filter((x) => typeof x === 'string') : []; emit({ kind: 'catalog' }); return state.favorites; };
  const loadImports = async () => (api.catalogImports ? applyImports((await api.catalogImports())?.imports) : state.imports);
  const importKey = (i) => i?.sha256 ?? i?.id;
  const importZip = async (file, name, onProgress) => {
    const r = await api.catalogImport(file, name, { onProgress });
    const imp = r?.import ?? null;
    if (imp) applyImports([imp, ...state.imports.filter((i) => importKey(i) !== importKey(imp))]);
    loadImports().catch(() => {});
    return imp;
  };
  const removeImport = async (sha256) => {
    await api.catalogImportRemove(sha256);
    applyImports(state.imports.filter((i) => importKey(i) !== sha256));
    loadImports().catch(() => {});
  };
  const loadFavorites = async () => (api.catalogFavorites ? applyFavorites((await api.catalogFavorites())?.favorites) : state.favorites);
  let favQueue = Promise.resolve();
  let favPending = null;
  let favOpen = 0;
  const toggleFavorite = (name, on) => {
    favPending = new Set(favPending ?? state.favorites);
    if (on) favPending.add(name); else favPending.delete(name);
    favOpen += 1;
    const run = async () => {
      try {
        const names = [...favPending].sort((a, b) => a.localeCompare(b));
        applyFavorites((await api.catalogFavoritesSet(names))?.favorites ?? names);
      } catch (e) {
        try { await loadFavorites(); } catch { }
        favPending = new Set(state.favorites);
        throw e;
      } finally { favOpen -= 1; if (favOpen === 0) favPending = null; }
    };
    const p = favQueue.then(run, run);
    favQueue = p.catch(() => {});
    return p;
  };
  const setFavorites = async (names) => applyFavorites((await api.catalogFavoritesSet(names))?.favorites ?? names);
  const loadCatalog = () => catalogCall(() => api.catalog());
  const refreshCatalog = (opts) => catalogCall(() => api.refreshCatalog(opts));

  const act = (type, call) => async (...args) => {
    const device = await call(...args);
    applyManaged({ type, device });
    return device;
  };
  async function ping(request) {
    const r = await api.ping(request);
    if (r?.knx) applyPing({ kind: 'knx', ...r.knx });
    if (r?.ip) applyPing({ kind: 'ip', ...r.ip });
    return r;
  }
  const pingAll = (way, requests) => api.pingAll(way, requests);
  async function reloadManaged() {
    const r = await api.managed();
    state.managed = new Map((r?.devices ?? []).map((d) => [d.id, d]));
    if (r?.storage) state.storage = r.storage;
    emit({ kind: 'managed', type: 'reloaded', device: null });
    return state.managed;
  }
  const removeCall = async (id) => { const old = state.managed.get(id); await api.removeDevice(id); return old ?? { id }; };

  return {
    state, get windowId() { return windowId(); }, resultOpen, jobVisible, ackFlash, setKnxEffective, ping, pingAll, loadProjects, followProjects, selectProject, setFlashing, flashActive, transferActive, setWorking, setBound, leaveBusy,
    local: { roots: () => api.localRoots(), list: (p, hidden) => api.localList(p, hidden), mkdir: (p) => api.localMkdir(p), rename: (a, b) => api.localRename(a, b), remove: (p) => api.localDelete(p), info: (p, prefix) => api.localInfo(p, prefix) },
    files: {
      version: async (t) => {
        const mark = (entry) => { state.filesSupport.set(t, { ...entry, at: Date.now() }); emit({ kind: 'filesSupport', address: t }); };
        try {
          const r = await api.filesVersion(t);
          mark(r?.version?.compatible === false ? { ok: false, code: 'incompatible', version: r.version.text } : { ok: true, version: r?.version?.text ?? null });
          return r;
        } catch (e) {
          if (e?.code === 'noFileTransfer') mark({ ok: false, code: 'noFileTransfer' });
          throw e;
        }
      },
      list: (t, p) => api.filesList(t, p), exists: (t, p) => api.filesExists(t, p), info: (t, p) => api.filesInfo(t, p),
      remove: (t, p) => api.filesDelete(t, p), mkdir: (t, p) => api.filesMkdir(t, p), rmdir: (t, p) => api.filesRmdir(t, p), rmtree: (t, p) => api.filesRmtree(t, p), rename: (t, a, b) => api.filesRename(t, a, b),
      format: (t) => api.filesFormat(t), cancel: (t) => api.filesCancel(t), uploadLocal: (t, p, l, o) => api.filesUploadLocal(t, p, l, o), downloadLocal: (t, p, l, o) => api.filesDownloadLocal(t, p, l, o), uploadFile: (t, p, f, o) => api.filesUploadFile(t, p, f, o),fwupdate: (f, o) => api.filesFwupdate(f, o), firmware: (t, o) => api.filesFirmware(t, o), retryNow: (t) => api.filesRetryNow(t),
    },
    on: (fn) => { listeners.add(fn); return () => listeners.delete(fn); }, start, stop, askSerial, consolePaths, consoleOpen: (path) => api.consoleOpen(path), consoleKeys: (id, data) => api.consoleKeys(id, data), consoleClose: (id, reason) => api.consoleClose(id, reason), loadCatalog, refreshCatalog, loadImports, importZip, removeImport, loadFavorites, setFavorites, toggleFavorite, flashInspect: (file, o) => api.flashInspect(file, o), flashRp: (file, o) => api.flashRp(file, o), flashOta: (file, o) => api.flashOta(file, o), flashCancel: (...a) => api.flashCancel(...a), flashLog: api.flashLog, reportEspWeb: (body) => api.flashEspReport(body), flashEspUsb: (file, o) => api.flashEspUsb(file, o), flashEspInfo: (o) => api.flashEspInfo(o), reportEspInfo: (info, path) => api.reportEspInfo(info, path), catalogAsset: (o) => api.catalogAsset(o), catalogAssetState: (url) => api.catalogAssetState(url), catalogAssetStates: (o) => api.catalogAssetStates(o), catalogAssetRemove: (url) => api.catalogAssetRemove(url), catalogDeviceImage: (id) => api.catalogDeviceImage(id), knxprodSign: () => api.catalogKnxprodSign(), knxprodExport: (o) => api.catalogKnxprod(o), zipExport: (o) => api.catalogZip(o), catalogAssetFile: (o) => api.catalogAssetFile(o), portOfUsb: (id) => usbWatch?.portOf?.(id) ?? null, setEspLocal, setLocalUsb, setWebSerial, setSameHost, setAskLocked, attachUsb, detachUsb, requestUsb, askUsb, releasedUsb, noteWebChip, hasServerPort,
    create: act('added', (fields) => api.createDevice(fields)),
    adopt: act('added', (serial, extra) => api.adopt(serial, extra)),
    reloadManaged,
    update: act('updated', (id, fields) => api.updateDevice(id, fields)),
    remove: act('removed', removeCall),
  };
}

import { el } from '../../../shared/ui/dom.js';
import { t, tn, pt } from '../../../shared/ui/i18n.js';
import { createSplitter } from '../../../shared/ui/splitter.js';
import { createContextMenu } from '../../../shared/ui/context-menu.js';
import { createDialogFrame } from '../../../shared/ui/dialog-frame.js';
import { uiSelect } from '../../../shared/ui/ui-select.js';
import { askChoice, askText, notify } from '../dialog-kit.js';
import { formatShortcut } from '../../../shared/ui/keys.js';
import { errorText } from '../labels.js';
import { createPane } from './files-pane.js';
import {
  ROOT, joinPath, parentPath, nameProblem, localNameProblem, joinLocal, rootLabel, rootOf, sortEntries, byteText, rateText, durationText, progressView, opTitle, eventError, changeLock, supportView,
} from './files-model.js';
import { fileCrc32 } from '../../checksum/crc.mjs';
import { viewStorage } from '../../../shared/platform/view-storage.js';

const BG_GAP_MS = 300;
const MEMORY_KEY = 'openknx.devices.files.local';

export function askNameDialog({ title, label, value = '', parent = ROOT, validate = (n) => nameProblem(n, parent) }) {
  return askText({ title, label, value, validate });
}

export const browserMemory = {
  get() { try { return viewStorage().getItem(MEMORY_KEY) || null; } catch { return null; } },
  set(path) { try { viewStorage().setItem(MEMORY_KEY, path); } catch { } },
};

export function createFilesView({ host, toolsHost = null, store, target, ask: askNow = askChoice, askName: askNameNow = askNameDialog, setStatus: setStatusNow = (text, art) => (art === true ? notify(text, { title: t('Fehler') }) : notify(text, { title: t('Hinweis') })), onError: onErrorNow = (e) => setStatusNow(errorText(e), true), memory = browserMemory, onState = null, overlayDelayMs = 300, bgGapMs = BG_GAP_MS }) {
  const address = target.address;
  const label = target.label;
  let alive = true;
  let active = 'local';
  const L = { roots: [], restricted: false, sep: '/', path: null, parent: null, crumbs: [], entries: [], loading: false, error: null, hidden: false };
  const D = { path: ROOT, entries: [], loaded: false, loading: false, error: null };
  let support = 'checking';
  let supportError = null;
  const infos = new Map();
  let module = null;
  let inflight = 0;
  let loud = 0;
  let batchPos = null;
  let overlayOn = false;
  let overlayTimer = null;
  let batch = false;
  let queue = [];
  let lastRun = null;
  let failDlg = false;
  let queueCur = null;
  let drag = null;
  let result = null;
  let cancelRequested = false;
  let bgList = [];
  let bgCur = null;
  let bgTimer = null;
  let errorMark = false;
  let lastState = '';
  let waiters = [];
  let localSeq = 0;
  let deviceDone = Promise.resolve();
  let deviceAgain = null;
  const menu = createContextMenu();
  let chain = Promise.resolve();
  const offs = [];
  const shown = () => !element.hidden;
  const whenShown = () => (shown() || !alive ? Promise.resolve() : new Promise((resolve) => { waiters.push(resolve); }));
  const ask = async (...a) => { await whenShown(); return alive ? askNow(...a) : null; };
  const askName = async (...a) => { await whenShown(); return alive ? askNameNow(...a) : null; };
  const onError = async (e) => { await whenShown(); if (alive) await onErrorNow(e); };
  const ac = new AbortController();
  const { signal } = ac;

  const iconBtn = (side, action, icon, text, shortcut = '', cls = '') => {
    const tip = shortcut ? `${text} (${formatShortcut(shortcut)})` : text;
    const b = el('button', `tool-btn icon-only${cls}`, { type: 'button', 'data-action': action, 'data-side': side, title: tip, 'aria-label': text }, el('span', `mdi mdi-${icon}`, { 'aria-hidden': 'true' }));
    b.tip = tip;
    b.addEventListener('click', () => { setActive(side); run(action); }, { signal });
    return b;
  };
  const makeBar = (side) => {
    const sep = () => el('span', 'tool-sep');
    const B = {
      copy: side === 'local'
        ? iconBtn(side, 'toDevice', 'arrow-right-bold-outline', t('Auf das Gerät kopieren'), 'f5')
        : iconBtn(side, 'toLocal', 'arrow-left-bold-outline', t('Auf den Rechner kopieren'), 'f5'),
      mkdir: iconBtn(side, 'mkdir', 'folder-plus-outline', t('Neuer Ordner …')),
      rename: iconBtn(side, 'rename', 'pencil-outline', t('Umbenennen …'), 'rename'),
      remove: iconBtn(side, 'remove', 'delete-outline', t('Löschen'), 'delete'),
      refresh: iconBtn(side, 'refresh', 'refresh', pt('Dateien', 'Aktualisieren'), 'mod+r'),
    };
    const parts = [B.copy, sep(), B.mkdir, B.rename, B.remove, sep(), B.refresh];
    if (side === 'device') { B.format = iconBtn(side, 'format', 'delete-sweep-outline', t('Formatieren …'), '', ' is-danger'); parts.push(sep(), B.format); }
    panes[side].bar.append(...parts);
    return B;
  };
  const tools = el('span', 'view-tools files-tools');

  const busyFrame = createDialogFrame({ kind: 'info', size: 's', closable: false, className: 'files-busy-dlg', icon: 'loading devinfo-spinner' });
  const busyCancel = el('button', 'msg-btn is-cancel', { type: 'button', 'data-action': 'cancel', text: t('Abbrechen') });
  const retryBtn = el('button', 'msg-btn is-primary', { type: 'button', 'data-action': 'retry', text: t('Erneut versuchen') });
  const closeBtn = el('button', 'msg-btn is-cancel', { type: 'button', 'data-action': 'close', text: t('Schließen') });
  const busyLead = el('span', 'files-busy-lead', { 'data-role': 'lead' });
  const busyPct = el('span', 'files-busy-pct', { 'data-role': 'percent' });
  const busyFill = el('div', 'files-busy-fill');
  const busyBar = el('div', 'files-busy-bar', { 'data-role': 'progress' }, busyFill);
  const busyList = el('ul', 'files-busy-list', { 'data-role': 'list' });
  busyFrame.body.classList.add('files-busy-body');
  busyFrame.body.append(el('div', 'files-busy-meta', {}, busyLead, busyPct), busyBar, busyList);
  busyFrame.dialog.setAttribute('open', '');
  busyFrame.dialog.setAttribute('role', 'alertdialog');
  busyFrame.setButtons([busyCancel]);
  const busyEl = el('div', 'files-busy', { 'data-role': 'busy', hidden: '' }, busyFrame.dialog);
  const acceptsFrom = (side) => (entry, { os = false } = {}) => {
    if (os) return side === 'device' && deviceOk();
    if (!drag) return false;
    if (drag.side !== side) return drag.hasFile;
    if (!entry) return false;
    return entry.up ? (side === 'local' ? Boolean(L.parent) : D.path !== ROOT) : !drag.names.includes(entry.name);
  };
  const common = (side) => ({
    activate: () => setActive(side),
    open: (entry) => openDir(side, entry),
    up: () => goUp(side),
    crumb: (path) => (side === 'local' ? loadLocal(path) : loadDevice(path)),
    command: (name) => command(side, name),
    dragStart: (names) => dragBegin(side, names),
    dragEnd: () => { drag = null; },
    drop: (entry, info) => dropOn(side, entry, info),
    select: () => { drawTools(); if (side === 'device' && bgList.length) { bgPrefer(); } },
    menu: (info) => openMenu(side, info),
  });
  const localPane = createPane({ side: 'local', title: t('Dieser Rechner'), columns: { size: true, date: true }, acceptsDrop: acceptsFrom('local'), on: common('local') });
  const devicePane = createPane({ side: 'device', title: t('Gerät {name}', { name: `${label} (${address})` }), columns: { size: true, date: false }, acceptsDrop: acceptsFrom('device'), on: common('device') });
  const panes = { local: localPane, device: devicePane };
  const bars = { local: makeBar('local'), device: makeBar('device') };
  const rootsSelect = uiSelect('tool-select files-roots', { 'aria-label': t('Laufwerk oder Ordner wählen'), title: t('Laufwerk oder Ordner wählen') }, []);
  const hiddenBtn = el('button', 'tool-btn icon-only files-hidden', { type: 'button', 'aria-pressed': 'false', title: t('Versteckte Dateien anzeigen'), 'data-action': 'hidden' }, el('span', 'mdi mdi-eye-off-outline', { 'aria-hidden': 'true' }));
  panes.local.crumbsEnd.append(rootsSelect);
  panes.local.bar.append(el('span', 'files-bar-spacer'), hiddenBtn);
  const panesBox = el('div', 'files-panes', {}, localPane.element, devicePane.element);
  devicePane.element.append(busyEl);
  const coverDevice = (on) => { for (const c of devicePane.element.children) if (c !== busyEl) c.inert = on; };
  const element = el('div', 'view-frame files-frame', { 'data-files': address }, panesBox);
  host.append(element);
  if (toolsHost) toolsHost.append(tools); else element.prepend(tools);
  const splitter = createSplitter(localPane.element, { key: 'files-local', edge: 'right', min: 240, max: () => element.clientWidth - 240 });

  rootsSelect.addEventListener('change', () => { if (rootsSelect.value) loadLocal(rootsSelect.value); }, { signal });
  hiddenBtn.addEventListener('click', () => {
    L.hidden = !L.hidden;
    hiddenBtn.setAttribute('aria-pressed', String(L.hidden));
    hiddenBtn.title = L.hidden ? t('Versteckte Dateien ausblenden') : t('Versteckte Dateien anzeigen');
    hiddenBtn.firstChild.className = `mdi mdi-eye${L.hidden ? '' : '-off'}-outline`;
    if (L.path) loadLocal(L.path);
  }, { signal });

  const eventRunning = () => store.state.files.get(address)?.running === true;
  const busy = () => inflight > 0 || batch || eventRunning();
  const sideBusy = (side) => side === 'device' && (busy() || failDlg);
  const READ_OPS = new Set(['list', 'info', 'exists', 'version']);
  const overlayWanted = () => failDlg || loud > 0 || batch || (eventRunning() && !READ_OPS.has(store.state.files.get(address)?.op));
  const locked = () => changeLock(store.state);
  const deviceOk = () => support === 'ok';
  const supportInfo = () => supportView(support);
  const deviceReason = () => (deviceOk() ? null : support === 'checking' ? t('Das Gerät wird geprüft …') : supportInfo()?.reason ?? null);
  const say = (text, kind = 'info', toDialog = true) => {
    result = text && (kind === 'error' || kind === 'warn') ? { text, kind } : null;
    if (kind === 'error' && text && !shown()) errorMark = true;
    if (toDialog && text && (kind === 'error' || kind === 'warn' || kind === 'note')) whenShown().then(() => { if (alive) setStatusNow(text, kind === 'error' ? true : kind === 'warn' ? 'hint' : 'note'); });
    emitState();
  };

  function queued(fn, { quiet = false } = {}) {
    inflight += 1; if (!quiet) loud += 1;
    store.setWorking?.(true);
    drawTools();
    const p = chain.then(() => (alive ? fn() : null));
    chain = p.catch(() => {});
    return p.finally(() => { store.setWorking?.(false); inflight -= 1; if (!quiet) loud -= 1; if (alive) drawTools(); });
  }
  async function guard(fn) {
    try { return await fn(); } catch (e) { if (alive) onError(e); return null; }
  }
  function setActive(side) {
    active = side;
    for (const [k, p] of Object.entries(panes)) p.setActive(k === side);
    drawTools();
  }

  const localView = () => ({
    crumbs: L.crumbs, entries: L.entries, up: Boolean(L.parent), loading: L.loading, error: L.error,
  });
  function drawLocal() {
    localPane.setView(localView());
    const sel = rootOf(L.roots, L.path);
    rootsSelect.setOptions?.(L.roots.map((r) => ({ value: r.path, label: rootLabel(r) })));
    if (sel) rootsSelect.value = sel.path;
    rootsSelect.hidden = L.roots.length < 2;
    hiddenBtn.hidden = L.restricted;
    drawTools();
  }
  async function loadLocal(path, { fallback = null } = {}) {
    const seq = ++localSeq;
    L.loading = true; L.error = null;
    drawLocal();
    try {
      const r = await store.local.list(path, L.hidden);
      if (!alive || seq !== localSeq) return;
      Object.assign(L, { path: r.path, parent: r.parent, sep: r.sep ?? L.sep, crumbs: r.crumbs ?? [], entries: sortEntries(r.entries ?? []), error: null });
      memory.set(r.path);
      if (r.truncated) say(t('Der Ordner hat sehr viele Einträge – es werden nicht alle gezeigt'), 'note');
    } catch (e) {
      if (!alive || seq !== localSeq) return;
      if (fallback) { L.loading = false; await loadLocal(fallback); return; }
      L.error = errorText(e);
      say(L.error, 'error');
    } finally { if (seq === localSeq) L.loading = false; }
    if (alive && seq === localSeq) drawLocal();
  }
  async function initLocal() {
    try {
      const r = await store.local.roots();
      if (!alive) return;
      Object.assign(L, { roots: r.roots ?? [], restricted: Boolean(r.restricted), sep: r.sep ?? '/' });
      const remembered = memory.get();
      const start = remembered && (!L.restricted || rootOf(L.roots, remembered)) ? remembered : r.start;
      await loadLocal(start, { fallback: start !== r.start ? r.start : null });
    } catch (e) {
      if (!alive) return;
      L.error = errorText(e);
      L.loading = false;
      say(L.error, 'error');
      drawLocal();
    }
  }

  function deviceCrumbs() {
    const out = [{ name: '/', path: ROOT }];
    let cur = '';
    for (const seg of D.path.split('/').filter(Boolean)) { cur = `${cur}/${seg}`; out.push({ name: seg, path: cur }); }
    return out;
  }
  function deviceView() {
    const s = supportInfo();
    if (support === 'checking') return { crumbs: [], entries: [], message: { icon: 'timer-sand', title: t('Das Gerät wird geprüft …'), text: t('Devices fragt das Dateitransfer-Modul des Geräts nach seiner Version.') } };
    if (s) return { crumbs: [], entries: [], message: { icon: s.icon, title: s.title, text: support === 'error' && supportError ? supportError : s.text, action: { label: t('Erneut prüfen'), run: () => recheck() } } };
    if (!D.loaded && !D.loading && eventRunning()) return { crumbs: deviceCrumbs(), entries: [], message: { icon: 'timer-sand', title: t('Am Gerät läuft ein Vorgang'), text: t('Die Liste wird gelesen, sobald der Vorgang beendet ist.') } };
    const info = (e) => infos.get(joinPath(D.path, e.name));
    const pending = (e) => { const p = joinPath(D.path, e.name); return p === bgCur || bgList.includes(p); };
    return { crumbs: deviceCrumbs(), entries: D.entries, up: D.path !== ROOT, loading: D.loading, error: D.error, sizeOf: (e) => (info(e)?.size !== undefined ? byteText(info(e).size) : ''), sizeState: (e) => (pending(e) ? { pending: true } : info(e)?.error ? { error: info(e).error } : null) };
  }
  function drawDevice() { devicePane.setView(deviceView()); drawTools(); }

  async function checkSupport() {
    if (eventRunning() && store.state.filesSupport?.get(address)?.ok) { support = 'ok'; supportError = null; module = null; drawDevice(); return; }
    support = 'checking'; supportError = null; module = null; bgStop();
    drawDevice();
    try {
      module = await queued(() => store.files.version(address), { quiet: true });
      if (!alive) return;
      support = module?.version?.compatible === false ? 'incompatible' : 'ok';
    } catch (e) {
      if (!alive) return;
      module = null;
      support = e?.code === 'noFileTransfer' ? 'none' : e?.code === 'unreachable' ? 'unreachable' : 'error';
      supportError = support === 'error' ? errorText(e) : null;
    }
    drawDevice();
  }
  async function loadDevice(path = D.path) {
    if (!deviceOk()) return;
    if (D.loading) { deviceAgain = path; return deviceDone; }
    if (eventRunning()) { if (D.loaded) say(t('Es läuft gerade ein Vorgang – bitte warten'), 'note'); return; }
    D.loading = true; D.error = null; bgStop();
    let finish = () => {};
    deviceDone = new Promise((r) => { finish = r; });
    drawDevice();
    try {
      const r = await queued(() => store.files.list(address, path), { quiet: true });
      if (!alive) return;
      D.path = path;
      D.entries = sortEntries(r?.entries ?? []);
      D.loaded = true;
      for (const k of [...infos.keys()]) if (parentPath(k) === path && !D.entries.some((e) => joinPath(path, e.name) === k)) infos.delete(k);
    } catch (e) {
      if (!alive) return;
      D.error = errorText(e);
      say(D.error, 'error');
    } finally { D.loading = false; }
    if (alive) { bgStart(); drawDevice(); }
    if (alive && deviceAgain !== null) { const again = deviceAgain; deviceAgain = null; await loadDevice(again); }
    finish();
  }
  async function recheck() { await checkSupport(); if (deviceOk()) await loadDevice(D.path); }

  async function refresh() {
    result = null;
    const left = L.path ? loadLocal(L.path) : initLocal();
    const right = deviceOk() ? loadDevice(D.path) : recheck();
    await Promise.all([left, right]);
  }

  function forget(path) {
    for (const k of [...infos.keys()]) if (k === path || k.startsWith(`${path === ROOT ? '' : path}/`)) infos.delete(k);
  }
  function bgStart() {
    clearTimeout(bgTimer); bgTimer = null; bgList = [];
    if (!alive || !deviceOk()) return;
    bgList = D.entries.filter((e) => e.type === 'file').map((e) => joinPath(D.path, e.name)).filter((p) => !infos.has(p));
    bgPrefer();
    if (bgList.length) bgTimer = setTimeout(bgStep, 0);
  }
  function bgStop() { clearTimeout(bgTimer); bgTimer = null; bgList = []; }
  function bgPrefer() {
    const sel = devicePane.selection();
    if (sel.length !== 1 || sel[0].type !== 'file') return;
    const path = joinPath(D.path, sel[0].name);
    const i = bgList.indexOf(path);
    if (i > 0) { bgList.splice(i, 1); bgList.unshift(path); }
  }
  const bgIdle = () => inflight === 0 && !batch && !eventRunning() && !failDlg && !D.loading;
  async function bgStep() {
    bgTimer = null;
    if (!alive || !bgList.length) return;
    if (!deviceOk()) { bgStop(); drawDevice(); return; }
    if (!bgIdle()) { bgTimer = setTimeout(bgStep, bgGapMs); return; }
    const path = bgList.shift();
    bgCur = path;
    const mine = bgList;
    const p = chain.then(() => (alive ? store.files.info(address, path) : null));
    chain = p.catch(() => {});
    let stop = false;
    try {
      const r = await p;
      if (alive && r && D.entries.some((e) => joinPath(D.path, e.name) === path)) infos.set(path, { size: r.size, crc32Hex: r.crc32Hex });
    } catch (e) {
      if (e?.code === 'busy') { bgCur = null; if (alive && bgList === mine) { bgList.unshift(path); bgTimer = setTimeout(bgStep, bgGapMs); } return; }
      if (e?.code === 'noFileTransfer' || e?.code === 'unreachable') stop = true;
      else if (alive && D.entries.some((x) => joinPath(D.path, x.name) === path)) infos.set(path, { error: errorText(e) });
    }
    bgCur = null;
    if (!alive) return;
    if (bgList === mine) {
      if (stop) bgStop(); else if (bgList.length) bgTimer = setTimeout(bgStep, bgGapMs);
    }
    drawDevice();
  }

  function openDir(side, entry) {
    if (side === 'local') loadLocal(entry.path ?? joinLocal(L.path, entry.name, L.sep));
    else loadDevice(joinPath(D.path, entry.name));
  }
  function goUp(side) {
    if (side === 'local') { if (L.parent) loadLocal(L.parent); } else if (D.path !== ROOT) loadDevice(parentPath(D.path));
  }

  function finished(job) {
    return new Promise((resolve) => {
      let off = () => {};
      const check = (ev) => { if (ev && ev.id === job.id && ev.run === job.run && ev.running === false) { off(); resolve(ev); return true; } return false; };
      off = store.on((e) => { if (!alive) { off(); resolve(null); } else if (e.kind === 'files') check(e.event); else if (e.kind === 'loaded') {
        const cur = store.state.files.get(address);
        if (!check(cur) && (!cur || cur.id !== job.id || cur.run !== job.run)) { off(); resolve({ ok: false, error: { code: 'lost', text: t('Verbindung zum Programm verloren') } }); }
      } });
      offs.push(off);
      check(store.state.files.get(address));
    });
  }

  function copyBlock() {
    return changeLock(store.state) ?? deviceReason() ?? (busy() ? t('Es läuft gerade ein Vorgang') : failDlg ? t('Bitte zuerst den Fehlerdialog schließen') : null);
  }

  async function runBatch(items, fn, { after = null } = {}) {
    batch = true; cancelRequested = false; failDlg = false;
    store.setWorking?.(true);
    lastRun = { items, fn, opts: {}, after };
    queue = items.map((i) => ({ name: i.name, state: 'waiting', done: 0, total: Number.isFinite(i.size) ? i.size : null }));
    drawTools(); say('');
    const count = { ok: 0, skip: 0, fail: 0 };
    store.setBound?.(true);
    try {
      for (const [i, item] of items.entries()) {
        if (!alive || cancelRequested) break;
        batchPos = { n: i + 1, m: items.length };
        queueCur = queue[i]; queueCur.state = 'running'; drawOverlay();
        const r = await fn(item, queueCur);
        const q = queueCur; queueCur = null;
        if (r === 'stop') { q.state = 'waiting'; break; }
        q.state = r === 'ok' ? 'done' : r === 'same' ? 'same' : r === 'skip' ? 'skipped' : 'error';
        if (r === 'ok' && q.total !== null) q.done = q.total;
        count[r === 'same' ? 'skip' : r] += 1;
      }
    } finally { batch = false; batchPos = null; queueCur = null; store.setWorking?.(false); store.setBound?.(false); }
    if (!alive) return;
    if (cancelRequested) { } else if (count.fail > 0) {
      failDlg = true;
      if (result?.kind === 'error') result = null;
    }
    drawTools();
  }

  async function localFacts(file, prefix) {
    if (file.blob) {
      const bytes = new Uint8Array(await file.blob.arrayBuffer());
      return { size: bytes.length, crc32: fileCrc32(prefix === undefined ? bytes : bytes.subarray(0, prefix)) };
    }
    const r = await store.local.info(file.path, prefix);
    return { size: r.size, crc32: r.crc32 };
  }

  async function uploadOne(file, destDir, q) {
    const fail = (text, kind = 'error') => { if (q) q.error = text; say(text, kind, !q || kind === 'warn'); };
    const problem = nameProblem(file.name, destDir);
    if (problem) { fail(`${file.name}: ${problem}`); return 'fail'; }
    const path = joinPath(destDir, file.name);
    const exists = await guard(() => queued(() => store.files.exists(address, path)));
    if (exists === null || !alive) return 'stop';
    let resume;
    if (exists.exists) {
      const dev = await guard(() => queued(() => store.files.info(address, path)));
      if (dev === null || !alive) return 'stop';
      const mine = await guard(() => localFacts(file));
      if (mine === null || !alive) return 'stop';
      if (mine.size === dev.size && mine.crc32 === dev.crc32) return 'same';
      let prefixOk = false;
      if (module?.features?.resume === true && dev.size > 0 && dev.size < mine.size) {
        const head = await guard(() => localFacts(file, dev.size));
        if (head === null || !alive) return 'stop';
        prefixOk = head.crc32 === dev.crc32;
        if (prefixOk && q) q.resumed = true;
      }
      if (!prefixOk) {
        const choice = await ask(t('Die Datei „{path}“ gibt es im Gerät schon, ihr Inhalt ist ein anderer. Ersetzen?', { path }),
          { title: t('Datei ersetzen'), kind: 'danger', icon: 'upload', buttons: [{ label: t('Ersetzen'), value: 'replace' }, { label: t('Überspringen'), value: 'skip' }, { label: t('Abbrechen'), value: null, primary: true }] });
        if (!choice || !alive) return 'stop';
        if (choice === 'skip') return 'skip';
        resume = false;
      }
    }
    const job = await guard(() => (file.blob ? store.files.uploadFile(address, path, file.blob, { resume }) : store.files.uploadLocal(address, path, file.path, { resume })));
    if (!job || !alive) return 'stop';
    const ev = await finished(job);
    if (!ev || !alive) return 'stop';
    forget(path);
    if (ev.ok) {
      if (ev.crcOk === false) { fail(`${path}: ${t('Die Prüfsumme (CRC32) im Gerät weicht ab.')}`); return 'fail'; }
      return 'ok';
    }
    if (cancelRequested) return 'stop';
    fail(eventError(ev) ?? t('Das Hochladen ist fehlgeschlagen'));
    return 'fail';
  }

  async function downloadOne(entry, destDir, q) {
    const fail = (text, kind = 'error') => { if (q) q.error = text; say(text, kind, !q || kind === 'warn'); };
    const unsafe = localNameProblem(entry.name);
    if (unsafe) return 'skip';
    const path = joinPath(D.path, entry.name);
    const localPath = joinLocal(destDir, entry.name, L.sep);
    let overwrite = false;
    let resume = false;
    let mine = null;
    try { mine = await store.local.info(localPath); } catch { mine = null; }
    if (!alive) return 'stop';
    if (mine) {
      const dev = await guard(() => queued(() => store.files.info(address, path)));
      if (dev === null || !alive) return 'stop';
      if (mine.size === dev.size && mine.crc32 === dev.crc32) return 'same';
      if (mine.size < dev.size) { resume = true; if (q) q.resumed = true; }
    }
    let job = null;
    for (;;) {
      try { job = await store.files.downloadLocal(address, path, localPath, { overwrite, resume }); break; } catch (err) {
        if (!alive) return 'stop';
        if (err?.code === 'exists' && !overwrite) {
          const choice = await ask(t('Die Datei „{path}“ gibt es auf dem Rechner schon, ihr Inhalt ist ein anderer. Überschreiben?', { path: localPath }),
            { title: t('Datei überschreiben'), kind: 'danger', icon: 'download', buttons: [{ label: t('Überschreiben'), value: 'overwrite' }, { label: t('Überspringen'), value: 'skip' }, { label: t('Abbrechen'), value: null, primary: true }] });
          if (!choice || !alive) return 'stop';
          if (choice === 'skip') return 'skip';
          overwrite = true;
          continue;
        }
        onError(err);
        return 'stop';
      }
    }
    const ev = await finished(job);
    if (!ev || !alive) return 'stop';
    if (ev.ok) return 'ok';
    if (cancelRequested) return 'stop';
    fail(eventError(ev) ?? t('Das Herunterladen ist fehlgeschlagen'));
    return 'fail';
  }

  async function copyToDevice(names = localPane.selectedNames(), destDir = D.path) {
    const block = copyBlock();
    if (block) { say(block, 'warn'); return; }
    const files = L.entries.filter((e) => e.type === 'file' && names.includes(e.name));
    if (!files.length) { say(t('Bitte links mindestens eine Datei wählen'), 'warn'); return; }
    const after = async () => { if (alive && deviceOk() && destDir === D.path) await loadDevice(D.path); };
    await runBatch(files, (f, q) => uploadOne(f, destDir, q), { after });
    await after();
  }

  async function copyToLocal(names = devicePane.selectedNames(), destDir = L.path) {
    const block = copyBlock();
    if (block) { say(block, 'warn'); return; }
    if (!destDir) { say(t('Links ist kein Ordner geöffnet'), 'warn'); return; }
    const files = D.entries.filter((e) => e.type === 'file' && names.includes(e.name));
    if (!files.length) { say(t('Bitte rechts mindestens eine Datei wählen'), 'warn'); return; }
    const after = async () => { if (alive && destDir === L.path) await loadLocal(L.path); };
    await runBatch(files, (f, q) => downloadOne(f, destDir, q), { after });
    await after();
  }

  async function retryFailed() {
    const held = failDlg;
    failDlg = false;
    const block = copyBlock();
    if (block) { failDlg = held; say(block, 'warn'); return false; }
    if (!lastRun) { failDlg = held; return false; }
    const items = lastRun.items.filter((_, i) => queue[i] && (queue[i].state === 'error' || queue[i].state === 'waiting'));
    if (!items.length) { failDlg = held; return false; }
    const { fn, opts, after } = lastRun;
    await runBatch(items, fn, { ...opts, after });
    if (after) await after();
    return true;
  }

  function dragBegin(side, names) {
    const entries = (side === 'local' ? L.entries : D.entries).filter((e) => names.includes(e.name));
    drag = { side, names, hasFile: entries.some((e) => e.type === 'file') };
    if (entries.some((e) => e.type === 'dir')) say(drag.hasFile ? t('Ordner lassen sich nicht kopieren – nur die Dateien werden übertragen') : t('Ordner lassen sich nicht auf die andere Seite kopieren, nur innerhalb dieser Seite verschieben'), 'warn');
  }
  const destDirOf = (side, entry) => {
    if (side === 'device') return entry ? (entry.up ? parentPath(D.path) : joinPath(D.path, entry.name)) : D.path;
    return entry ? (entry.up ? L.parent : (entry.path ?? joinLocal(L.path, entry.name, L.sep))) : L.path;
  };

  async function dropOn(side, entry, { files = [] } = {}) {
    const d = drag;
    drag = null;
    if (!d && files.length) { await uploadOs(files, destDirOf('device', entry)); return; }
    if (!d) return;
    if (d.side === side) { await moveWithin(side, d.names, entry); return; }
    if (d.side === 'local') await copyToDevice(d.names, destDirOf('device', entry));
    else await copyToLocal(d.names, destDirOf('local', entry));
  }

  async function uploadOs(files, destDir) {
    const block = copyBlock();
    if (block) { say(block, 'warn'); return; }
    const list = files.map((f) => ({ name: f.name, size: f.size, blob: f }));
    const after = async () => { if (alive && deviceOk() && destDir === D.path) await loadDevice(D.path); };
    await runBatch(list, (f, q) => uploadOne(f, destDir, q), { after });
    await after();
  }

  async function moveWithin(side, names, entry) {
    if (!entry) return;
    const block = sideLock(side);
    if (block) { say(block, 'warn'); return; }
    if (sideBusy(side)) return;
    const destDir = destDirOf(side, entry);
    if (!destDir) return;
    const items = (side === 'local' ? L.entries : D.entries).filter((e) => names.includes(e.name));
    let moved = 0;
    for (const e of items) {
      if (side === 'local') {
        const from = e.path ?? joinLocal(L.path, e.name, L.sep);
        const to = joinLocal(destDir, e.name, L.sep);
        if (from === to) continue;
        if (await guard(() => store.local.rename(from, to)) === null) break;
      } else {
        const from = joinPath(D.path, e.name);
        const to = joinPath(destDir, e.name);
        if (from === to) continue;
        const problem = nameProblem(e.name, destDir);
        if (problem) { say(`${e.name}: ${problem}`, 'warn'); break; }
        const there = await guard(() => queued(() => store.files.exists(address, to)));
        if (there === null) break;
        if (there.exists) { say(t('„{path}“ gibt es im Zielordner schon', { path: to }), 'warn'); break; }
        forget(from);
        if (await guard(() => queued(() => store.files.rename(address, from, to))) === null) break;
      }
      moved += 1;
    }
    if (!alive) return;
    if (side === 'local') await loadLocal(L.path); else if (moved || deviceOk()) await loadDevice(D.path);
  }

  const sideLock = (side) => locked() ?? (side === 'device' ? deviceReason() : null);

  async function doMkdir() {
    const side = active;
    const block = sideLock(side);
    if (block) { say(block, 'warn'); return; }
    if (side === 'local') {
      const name = await askName({ title: t('Neuer Ordner'), label: t('Name'), value: '', validate: localNameProblem });
      if (!name || !alive) return;
      if (await guard(() => store.local.mkdir(joinLocal(L.path, name, L.sep))) === null) return;
      await loadLocal(L.path);
      if (alive) localPane.select([name]);
    } else {
      const name = await askName({ title: t('Neuer Ordner'), label: t('Name'), value: '', parent: D.path });
      if (!name || !alive) return;
      if (await guard(() => queued(() => store.files.mkdir(address, joinPath(D.path, name)))) === null) return;
      await loadDevice(D.path);
      if (alive) devicePane.select([name]);
    }
  }

  async function doRename() {
    const side = active;
    const block = sideLock(side);
    if (block) { say(block, 'warn'); return; }
    const sel = panes[side].selection();
    if (sel.length !== 1) { say(t('Bitte genau einen Eintrag wählen'), 'warn'); return; }
    const entry = sel[0];
    if (side === 'local') {
      const name = await askName({ title: t('Umbenennen'), label: t('Neuer Name'), value: entry.name, validate: localNameProblem });
      if (!name || name === entry.name || !alive) return;
      if (await guard(() => store.local.rename(entry.path ?? joinLocal(L.path, entry.name, L.sep), joinLocal(L.path, name, L.sep))) === null) return;
      await loadLocal(L.path);
      localPane.select([name]);
    } else {
      const name = await askName({ title: t('Umbenennen'), label: t('Neuer Name'), value: entry.name, parent: D.path });
      if (!name || name === entry.name || !alive) return;
      forget(joinPath(D.path, entry.name));
      if (await guard(() => queued(() => store.files.rename(address, joinPath(D.path, entry.name), joinPath(D.path, name)))) === null) return;
      await loadDevice(D.path);
      devicePane.select([name]);
    }
  }

  async function doRemove() {
    const side = active;
    const block = sideLock(side);
    if (block) { say(block, 'warn'); return; }
    const sel = panes[side].selection();
    if (!sel.length) { say(t('Bitte etwas zum Löschen wählen'), 'warn'); return; }
    const here = side === 'local';
    const name = sel[0].name;
    let text;
    if (sel.length > 1) text = here ? t('{n} Einträge auf dem Rechner löschen? Nur Dateien und leere Ordner lassen sich löschen.', { n: sel.length }) : t('{n} Einträge im Gerät löschen? Ordner werden mit ihrem Inhalt gelöscht.', { n: sel.length });
    else if (sel[0].type === 'dir') text = here ? t('Den Ordner „{name}“ auf dem Rechner löschen? Nur leere Ordner lassen sich löschen.', { name }) : t('Den Ordner „{name}“ mit allen Dateien und Unterordnern im Gerät löschen?', { name });
    else text = here ? t('Die Datei „{name}“ auf dem Rechner löschen?', { name }) : t('Die Datei „{name}“ im Gerät löschen?', { name });
    const yes = await ask(text, { title: t('Löschen'), kind: 'danger', icon: 'delete-outline', buttons: [{ label: t('Löschen'), value: true, danger: true }, { label: t('Abbrechen'), value: false, primary: true }] });
    if (!yes || !alive) return;
    cancelRequested = false;
    for (const entry of sel) {
      if (!here) forget(joinPath(D.path, entry.name));
      if (!here && entry.type === 'dir') {
        const ev = await guard(() => queued(async () => { const job = await store.files.rmtree(address, joinPath(D.path, entry.name)); return job ? finished(job) : null; }));
        if (ev === null || !alive) break;
        if (!ev.ok) {
          if (ev.error?.code === 'aborted') say(t('Abgebrochen – bereits gelöschte Einträge bleiben gelöscht ({done} von {total})', { done: ev.done ?? 0, total: ev.total ?? 0 }), 'warn');
          else say(eventError(ev) ?? t('Das Löschen ist fehlgeschlagen'), 'error');
          break;
        }
        continue;
      }
      const r = await guard(() => (side === 'local'
        ? store.local.remove(entry.path ?? joinLocal(L.path, entry.name, L.sep))
        : queued(() => store.files.remove(address, joinPath(D.path, entry.name)))));
      if (r === null) break;
      if (cancelRequested) break;
    }
    if (side === 'local') await loadLocal(L.path); else await loadDevice(D.path);
  }

  async function doFormat() {
    const block = locked() ?? deviceReason();
    if (block) { say(block, 'warn'); return; }
    const yes = await ask(t('Das Dateisystem von „{name}“ formatieren? Alle Dateien und Ordner auf dem Gerät gehen unwiderruflich verloren – auch die Konfiguration, die das Gerät dort ablegt.', { name: label }),
      { title: t('Formatieren'), kind: 'danger', icon: 'alert-outline', buttons: [{ label: t('Formatieren'), value: true, danger: true }, { label: t('Abbrechen'), value: false, primary: true }] });
    if (!yes || !alive) return;
    if (await guard(() => queued(() => store.files.format(address))) === null) return;
    infos.clear(); bgStop(); D.path = ROOT;
    await loadDevice(ROOT);
  }

  async function doCancel() {
    cancelRequested = true;
    await guard(() => store.files.cancel(address));
  }

  async function refreshSide() {
    if (active === 'local') await (L.path ? loadLocal(L.path) : initLocal());
    else await (deviceOk() ? loadDevice(D.path) : recheck());
  }
  const NEEDS_DEVICE = new Set(['toDevice', 'toLocal', 'format']);
  const ACTIONS = {
    refresh: refreshSide, toDevice: () => copyToDevice(), toLocal: () => copyToLocal(), mkdir: doMkdir, rename: doRename, remove: doRemove, format: doFormat, cancel: doCancel,
  };
  async function run(action) {
    if (!alive || !ACTIONS[action]) return;
    if (action !== 'cancel' && (NEEDS_DEVICE.has(action) ? busy() || failDlg : sideBusy(active))) return;
    if (action !== 'cancel') say('');
    await ACTIONS[action]();
  }
  function command(side, name) {
    if (name === 'switch' || name === 'switchBack') { const other = side === 'local' ? 'device' : 'local'; setActive(other); panes[other].focus(); return; }
    if (name === 'copy') { run(side === 'local' ? 'toDevice' : 'toLocal'); return; }
    if (name === 'rename' || name === 'remove' || name === 'refresh') run(name);
  }

  function openMenu(side, { x, y, entry = null, up = false }) {
    setActive(side);
    drawTools();
    const item = (action, key, icon, label, shortcut) => {
      const b = bars[side][key === 'toDevice' || key === 'toLocal' ? 'copy' : key];
      return { action, icon, label, disabled: b.disabled, title: b.disabled ? b.title : '', ...(shortcut ? { shortcut } : {}) };
    };
    const copyKey = side === 'local' ? 'toDevice' : 'toLocal';
    const items = [];
    if (entry && entry.type === 'dir') items.push({ action: 'open', icon: 'folder-open-outline', label: t('Öffnen') }, { separator: true });
    if (entry && entry.type === 'file') items.push(item(copyKey, copyKey, side === 'local' ? 'arrow-right-bold-outline' : 'arrow-left-bold-outline', side === 'local' ? t('Auf das Gerät kopieren') : t('Auf den Rechner kopieren'), 'f5'), { separator: true });
    if (entry) items.push(item('rename', 'rename', 'pencil-outline', t('Umbenennen …'), 'rename'), item('remove', 'remove', 'delete-outline', t('Löschen'), 'delete'), { separator: true });
    items.push(item('mkdir', 'mkdir', 'folder-plus-outline', t('Neuer Ordner …')), item('refresh', 'refresh', 'refresh', pt('Dateien', 'Aktualisieren'), 'mod+r'));
    if (side === 'device' && !entry && !up) items.push({ separator: true }, item('format', 'format', 'delete-sweep-outline', t('Formatieren …')));
    menu.open(items, x, y, (action) => {
      if (action === 'open') { if (entry) openDir(side, entry); return; }
      run(action);
    });
  }

  function emitState() {
    if (!onState || !alive) return;
    const on = busy();
    const live = store.state.files.get(address);
    let s = { state: null, text: '', fraction: null };
    if (on) {
      const fraction = live?.running === true ? progressView(live).fraction : null;
      s = { state: 'busy', text: live?.running === true ? `${opTitle(live.op)}${fraction === null ? '' : ` ${Math.round(fraction * 100)} %`}` : t('Dateivorgang läuft'), fraction };
    } else if (errorMark) s = { state: 'error', text: result?.text ?? '', fraction: null };
    const sig = JSON.stringify(s);
    if (sig === lastState) return;
    lastState = sig;
    onState(s);
  }

  function drawTools() {
    if (!alive) return;
    const b = busy() || failDlg;
    const lock = locked();
    const dev = deviceReason();
    const set = (button, disabled, why) => { button.disabled = Boolean(disabled); button.title = disabled && why ? why : button.tip; };
    const wait = b ? (failDlg && !busy() ? t('Bitte zuerst den Fehlerdialog schließen') : t('Es läuft gerade ein Vorgang')) : null;
    const selFiles = (pane) => pane.selection().filter((e) => e.type === 'file').length;
    for (const side of ['local', 'device']) {
      const B = bars[side];
      const sideDev = side === 'device' ? dev : null;
      const count = panes[side].selection().length;
      if (side === 'local') set(B.copy, b || lock || dev || !selFiles(localPane), wait ?? lock ?? dev ?? t('Zuerst links eine Datei wählen'));
      else set(B.copy, b || lock || dev || !selFiles(devicePane) || !L.path, wait ?? lock ?? dev ?? t('Zuerst rechts eine Datei wählen'));
      const sb = sideBusy(side);
      const sideWait = sb ? wait : null;
      set(B.mkdir, sb || lock || sideDev, sideWait ?? lock ?? sideDev);
      set(B.rename, sb || lock || sideDev || count !== 1, sideWait ?? lock ?? sideDev ?? t('Zuerst einen Eintrag wählen'));
      set(B.remove, sb || lock || sideDev || !count, sideWait ?? lock ?? sideDev ?? t('Zuerst etwas wählen'));
      set(B.refresh, sb, sideWait);
      if (B.format) set(B.format, b || lock || dev, wait ?? lock ?? dev);
    }
    emitState();
    drawOverlay();
  }

  const ROW_ICON = {
    waiting: ['clock-outline', 'is-muted'], running: ['loading devinfo-spinner', 'is-accent'], resumed: ['play-circle-outline', 'is-accent'], retry: ['restart', 'is-accent'],
    done: ['check-circle-outline', 'is-ok'], same: ['equal', 'is-muted'], skipped: ['debug-step-over', 'is-muted'], error: ['alert-circle-outline', 'is-error'],
  };
  const rowKey = (q) => (q.state === 'running' ? (q.retry ? 'retry' : q.resumed ? 'resumed' : 'running') : q.state);
  const isDone = (q) => q.state === 'done' || q.state === 'same';
  function rowSize(q) {
    if (q.state === 'skipped') return t('übersprungen');
    if (q.state === 'error') return q.retry ? t('nach {n} Versuchen: {error}', { n: q.retry.of ?? q.retry.n, error: q.error ?? '' }) : q.error ?? '';
    if (q.state === 'running' && q.retry) return q.retry.of ? t('Versuch {n} von {of} · in {s} s', { n: q.retry.n, of: q.retry.of, s: q.retry.waitS ?? 0 }) : t('Versuch {n} · in {s} s', { n: q.retry.n, s: q.retry.waitS ?? 0 });
    if (!Number.isFinite(q.total)) return '';
    return `${byteText(isDone(q) ? q.total : Math.min(q.done ?? 0, q.total))} / ${byteText(q.total)}`;
  }
  function rowsFraction(rows) {
    let total = 0; let done = 0;
    for (const q of rows) {
      if (q.state === 'skipped' || !Number.isFinite(q.total)) continue;
      total += q.total; done += isDone(q) ? q.total : Math.min(q.done ?? 0, q.total);
    }
    if (total > 0) return Math.min(1, done / total);
    return rows.length ? rows.filter((q) => isDone(q) || q.state === 'skipped').length / rows.length : 0;
  }
  let listRows = [];
  let listFor = null;
  let runningIdx = -1;
  let busyMode = null;
  let opLabel = '';

  function drawList(rows, source) {
    if (listFor !== source || listRows.length !== rows.length) {
      listFor = source; runningIdx = -1;
      listRows = rows.map(() => {
        const icon = el('span', 'mdi', { 'aria-hidden': 'true' });
        const name = el('span', 'files-busy-name');
        const size = el('span', 'files-busy-size');
        return { li: el('li', 'files-busy-row', {}, icon, name, size), icon, name, size, sig: '' };
      });
      busyList.replaceChildren(...listRows.map((r) => r.li));
    }
    rows.forEach((q, i) => {
      const r = listRows[i];
      const key = rowKey(q);
      const sig = `${key}|${q.name}|${rowSize(q)}`;
      if (sig === r.sig) return;
      r.sig = sig;
      const [icon, tone] = ROW_ICON[key] ?? ROW_ICON.waiting;
      r.li.className = `files-busy-row ${tone}${q.state === 'running' ? ' is-current' : ''}`;
      r.li.dataset.state = key;
      r.icon.className = `mdi mdi-${icon}`;
      r.name.textContent = q.name; r.name.title = q.name;
      r.size.textContent = rowSize(q);
    });
    const cur = rows.findIndex((q) => q.state === 'running');
    if (cur >= 0 && cur !== runningIdx) { runningIdx = cur; listRows[cur].li.scrollIntoView?.({ block: 'nearest' }); }
  }

  function drawOverlay() {
    if (!alive) return;
    if (!overlayWanted()) {
      clearTimeout(overlayTimer); overlayTimer = null;
      if (overlayOn) { overlayOn = false; busyEl.hidden = true; coverDevice(false); busyMode = null; opLabel = ''; listFor = null; busyList.replaceChildren(); listRows = []; }
      return;
    }
    if (!overlayOn) {
      const show = () => { overlayTimer = null; if (!alive || !overlayWanted()) return; overlayOn = true; busyEl.hidden = false; coverDevice(true); drawOverlay(); if (shown()) (failDlg ? retryBtn : busyCancel).focus(); };
      if (failDlg) { clearTimeout(overlayTimer); show(); return; }
      if (overlayTimer) return;
      if (overlayDelayMs > 0) overlayTimer = setTimeout(show, overlayDelayMs); else show();
      return;
    }
    const ev = store.state.files.get(address);
    const live = ev?.running === true;
    if (live) opLabel = opTitle(ev.op);
    const mode = failDlg ? 'fail' : 'run';
    if (mode !== busyMode) {
      busyMode = mode;
      busyFrame.setKind(failDlg ? 'error' : 'info');
      busyFrame.setIcon(failDlg ? 'alert-circle-outline' : 'loading devinfo-spinner');
      busyFrame.setButtons(failDlg ? [retryBtn, closeBtn] : [busyCancel]);
      if (failDlg && shown()) retryBtn.focus();
    }
    busyFrame.setTitle(opLabel || t('Dateivorgang läuft'));
    const inRun = batch || failDlg;
    const rows = inRun ? queue : [{ name: live ? (ev.path || opTitle(ev.op)) : t('Dateivorgang läuft'), state: 'running', done: live ? ev.done : 0, total: live && ev.total > 0 ? ev.total : null, retry: live ? ev.retry ?? null : null, resumed: live && ev.resumedFrom > 0 }];
    drawList(rows, inRun ? queue : null);
    const frac = inRun ? rowsFraction(rows) : (live ? progressView(ev).fraction : null);
    busyFill.style.width = `${Math.round((frac ?? 0) * 100)}%`;
    busyPct.textContent = frac === null ? '' : `${Math.round(frac * 100)} %`;
    const retrying = rows.find((q) => q.state === 'running' && q.retry);
    if (failDlg) {
      const ok = rows.filter(isDone).length;
      const fails = rows.filter((q) => q.state === 'error').length;
      busyLead.textContent = `${tn(rows.length, '{ok} von 1 Datei kopiert', '{ok} von {n} Dateien kopiert', { ok })}, ${tn(fails, '1 Fehler', '{n} Fehler')}`;
      busyFrame.setStatus('');
    } else {
      const finished = rows.filter((q) => isDone(q) || q.state === 'skipped').length;
      busyLead.textContent = batch ? t('Datei {n} von {m}', { n: batchPos?.n ?? Math.min(rows.length, finished + 1), m: rows.length }) : live && ev.op === 'rmtree' && ev.total > 0 ? t('{done} von {total} Einträgen', { done: ev.done ?? 0, total: ev.total }) : live && ['connect', 'start', 'done'].includes(ev.phase) ? progressView(ev).text : '';
      const stats = live ? [rateText(ev.rate), Number.isFinite(ev.etaS) ? t('noch {time}', { time: durationText(ev.etaS) }) : ''].filter(Boolean).join(' · ') : '';
      busyFrame.setStatus(retrying ? t('Wird fortgesetzt … Versuch {n} von {of}', { n: retrying.retry.n, of: retrying.retry.of }) : stats);
    }
    const noStop = live && ev.op === 'fwupdate' && ev.phase === 'start';
    busyCancel.disabled = noStop;
    busyCancel.title = noStop ? t('Das Gerät führt das Firmware-Update gerade aus und startet neu. Das lässt sich nicht mehr abbrechen.') : '';
  }
  async function closeFail() {
    if (!failDlg) return;
    failDlg = false;
    drawTools();
    if (alive && deviceOk()) await loadDevice(D.path);
  }
  busyCancel.addEventListener('click', () => { if (!busyCancel.disabled) run('cancel'); }, { signal });
  retryBtn.addEventListener('click', () => { retryFailed(); }, { signal });
  closeBtn.addEventListener('click', () => { closeFail(); }, { signal });
  busyEl.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || e.defaultPrevented || e.isComposing) return;
    e.preventDefault(); e.stopPropagation();
    if (failDlg) closeFail(); else if (!busyCancel.disabled) run('cancel');
  }, { signal });

  let lastRunning = eventRunning();
  offs.push(store.on((ev) => {
    if (!alive) return;
    if (ev.kind === 'files' && ev.event.target === address) {
      if (queueCur && ev.event.running === true) { if (Number.isFinite(ev.event.total)) queueCur.total = ev.event.total; if (Number.isFinite(ev.event.done)) queueCur.done = ev.event.done; queueCur.retry = ev.event.retry ?? null; if (ev.event.resumedFrom > 0) queueCur.resumed = true; }
      drawTools();
      if (!D.loaded) drawDevice();
      const ended = ev.event.running === false && lastRunning && inflight === 0 && !batch;
      if (ended && ev.event.op === 'fwupdate') {
        if (!ev.event.ok) {
          say(eventError(ev.event) ?? t('Das Firmware-Update ist fehlgeschlagen'), 'error');
          if (deviceOk() && !D.loaded) loadDevice(D.path);
        }
      } else if (ended && deviceOk() && !D.loaded) loadDevice(D.path);
      else if (ended && !deviceOk() && support !== 'incompatible') recheck();
      lastRunning = ev.event.running === true;
    } else if (ev.kind === 'loaded') { drawTools(); }
  }));

  setActive('local');
  drawLocal(); drawDevice();
  initLocal();
  checkSupport().then(() => (deviceOk() ? loadDevice(ROOT) : null));

  return {
    element, tools,
    activate() { errorMark = false; const w = waiters; waiters = []; for (const r of w) r(); drawTools(); emitState(); },
    refresh,
    pane: (side) => panes[side],
    snapshot: () => ({ active, support, module, running: busy(), op: store.state.files.get(address)?.running === true ? store.state.files.get(address).op : null, phase: store.state.files.get(address)?.running === true ? store.state.files.get(address).phase : null, result, local: { path: L.path, roots: L.roots.map((r) => r.path), entries: L.entries.map((e) => e.name) }, device: { path: D.path, entries: D.entries.map((e) => e.name) } }),
    run,
    retryFailed,
    queue: () => queue.map((q) => ({ ...q })),
    destroy() {
      if (!alive) return;
      alive = false;
      clearTimeout(bgTimer);
      for (const r of waiters) r();
      waiters = [];
      for (const off of offs) off();
      clearTimeout(overlayTimer);
      menu.destroy(); ac.abort(); splitter.destroy(); localPane.destroy(); devicePane.destroy(); element.remove(); tools.remove();
    },
  };
}

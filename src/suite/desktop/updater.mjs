import fs from 'node:fs';
import path from 'node:path';
import { parseAssets, findAsset, ASSETS_FILE } from '../../shared/server/suite/release-assets.js';
import { UpdateFailure, classifyError } from '../../shared/core/update-errors.js';

export const UPDATE_DISTRIBUTIONS = ['installer', 'appimage'];
export const DOWNLOAD_BASE = 'https://github.com/OpenKNX/suite/releases/download/';
export const feedUrlOf = (tag, base = DOWNLOAD_BASE) => `${base}${tag}/`;
const MAX_ASSETS_BYTES = 256 * 1024;

export class UpdateActionError extends Error {
  constructor(code, message = code) { super(message); this.name = 'UpdateActionError'; this.code = code; }
}

export const semverOfTag = (tag) => {
  const m = /(\d{4})-(\d{2})-(\d{2})-\d{4}$/.exec(String(tag));
  return m ? `${Number(m[1])}.${Number(m[2])}.${Number(m[3])}` : '1.0.0';
};

export function makeAssetsProvider({ baseUrl, entry, version }) {
  const info = { version, path: entry.name, sha512: entry.sha512, files: [{ url: encodeURIComponent(entry.name), sha512: entry.sha512, size: entry.size }], releaseDate: new Date().toISOString() };
  return class AssetsProvider {
    constructor() { this.requestHeaders = null; }
    get isUseMultipleRangeRequest() { return false; }
    get fileExtraDownloadHeaders() { return null; }
    setRequestHeaders(v) { this.requestHeaders = v; }
    async getLatestVersion() { return info; }
    resolveFiles(updateInfo) { return updateInfo.files.map((f) => ({ url: new URL(f.url, baseUrl), info: f })); }
  };
}

export function checkAppImageWritable(file = process.env.APPIMAGE, access = fs.accessSync) {
  if (!file) throw new UpdateFailure('not-writable', 'APPIMAGE not set');
  try { access(file, fs.constants.W_OK); access(path.dirname(file), fs.constants.W_OK); } catch (e) { throw new UpdateFailure('not-writable', e?.message ?? String(e)); }
}

export function createDesktopUpdater({
  distribution = '', loadLib, getTarget = () => null, beforeInstall = null, onInstallFailed = null, log = () => {}, setTimer = (fn, ms) => setTimeout(fn, ms), installDelayMs = 300,
  fetchImpl = (...a) => globalThis.fetch(...a), arch = process.arch, timeoutMs = 10_000, downloadBase = DOWNLOAD_BASE,
  checkWritable = (dist) => { if (dist === 'appimage') checkAppImageWritable(); }, fileSize = (f) => fs.statSync(f).size,
} = {}) {
  const possible = UPDATE_DISTRIBUTIONS.includes(distribution) && typeof loadLib === 'function';
  let st = { state: 'idle', percent: 0, error: null };
  let lib = null;
  let configured = false;
  let token = null;
  let running = null;
  let installing = false;
  let installStarted = false;
  let loadedTag = null;

  function normalize() {
    if (st.state === 'ready' && !installing && getTarget() !== loadedTag) { st = { state: 'idle', percent: 0, error: null }; loadedTag = null; }
  }
  const state = () => { normalize(); return { possible, state: st.state, percent: st.percent, error: st.error, installing }; };
  const need = () => { if (!possible) throw new UpdateActionError('not-possible', 'This version cannot update itself'); };
  const fail = (e) => {
    const code = classifyError(e);
    st = { state: 'error', percent: 0, error: code };
    log(`Warning: update download: ${code}: ${String(e?.message ?? e).slice(0, 300)}`);
  };

  function configure(autoUpdater) {
    if (configured) return;
    configured = true;
    autoUpdater.logger = { info: (m) => log(`update: ${m}`), warn: (m) => log(`update: ${m}`), error: (m) => log(`update: ${m}`), debug: () => {} };
    autoUpdater.autoDownload = false;
    autoUpdater.autoInstallOnAppQuit = false;
    autoUpdater.autoRunAppAfterInstall = true;
    autoUpdater.disableDifferentialDownload = true;
    autoUpdater.channel = 'latest';
    autoUpdater.allowDowngrade = false;
    autoUpdater.allowPrerelease = false;
    const SemVer = autoUpdater.currentVersion?.constructor;
    if (typeof SemVer === 'function') autoUpdater.currentVersion = new SemVer('0.0.0');
    autoUpdater.on('download-progress', (p) => { if (st.state === 'downloading') st = { ...st, percent: Math.max(0, Math.min(100, Math.round(Number(p?.percent) || 0))) }; });
    autoUpdater.on('error', (e) => {
      if (installStarted) { installFailed(e); return; }
      if (st.state === 'downloading') fail(e); else log(`Warning: update: ${e?.message ?? e}`);
    });
  }

  async function fetchEntry(tag) {
    const url = `${feedUrlOf(tag, downloadBase)}${ASSETS_FILE}`;
    let res;
    try { res = await fetchImpl(url, { headers: { 'User-Agent': 'OpenKNX-Suite' }, signal: AbortSignal.timeout(timeoutMs) }); } catch (e) { throw new UpdateFailure(classifyError(e), `assets.json: ${e?.message ?? e}`); }
    if (res.status === 404) throw new UpdateFailure('file-missing', 'assets.json: HTTP 404');
    if (res.status !== 200) throw new UpdateFailure('bad-response', `assets.json: HTTP ${res.status}`);
    let text;
    try { text = await res.text(); } catch (e) { throw new UpdateFailure(classifyError(e), `assets.json: ${e?.message ?? e}`); }
    if (text.length > MAX_ASSETS_BYTES) throw new UpdateFailure('bad-response', 'assets.json too large');
    const parsed = parseAssets(text, { tag });
    if (!parsed.ok) throw new UpdateFailure('bad-response', `assets.json: ${parsed.reason}`);
    const entry = findAsset(parsed.assets, distribution, arch);
    if (!entry) throw new UpdateFailure('file-missing', `assets.json: no entry for ${distribution}/${arch}`);
    return entry;
  }

  async function flow(tag) {
    const mine = {};
    token = mine;
    try {
      const entry = await fetchEntry(tag);
      if (token !== mine) return;
      lib ??= await loadLib();
      const { autoUpdater, CancellationToken } = lib;
      configure(autoUpdater);
      const Provider = makeAssetsProvider({ baseUrl: new URL(feedUrlOf(tag, downloadBase)), entry, version: semverOfTag(tag) });
      autoUpdater.setFeedURL({ provider: 'custom', updateProvider: Provider });
      const result = await autoUpdater.checkForUpdates();
      if (token !== mine) return;
      if (!result || result.isUpdateAvailable === false) throw new UpdateFailure('general', 'The update is not usable');
      mine.cancel = new CancellationToken();
      const files = await autoUpdater.downloadUpdate(mine.cancel);
      if (token !== mine) return;
      const file = Array.isArray(files) ? files[0] : null;
      if (!file) throw new UpdateFailure('general', 'No file downloaded');
      let size;
      try { size = fileSize(file); } catch (e) { throw new UpdateFailure('general', `downloaded file not readable: ${e?.message ?? e}`); }
      if (size !== entry.size) { try { fs.rmSync(file, { force: true }); } catch { } throw new UpdateFailure('checksum', `size ${size} != ${entry.size}`); }
      st = { state: 'ready', percent: 100, error: null };
      loadedTag = tag;
    } catch (e) {
      if (token !== mine || mine.cancel?.cancelled || e?.name === 'CancellationError') return;
      fail(e);
    }
  }

  function download() {
    need();
    normalize();
    if (st.state === 'downloading') throw new UpdateActionError('busy');
    if (st.state === 'ready') return state();
    const tag = getTarget();
    if (!tag) throw new UpdateActionError('no-update', 'No newer version known');
    try { checkWritable(distribution); } catch (e) { fail(e); return state(); }
    st = { state: 'downloading', percent: 0, error: null };
    running = flow(tag).finally(() => { running = null; });
    return state();
  }

  function cancel() {
    need();
    if (st.state !== 'downloading') return state();
    const t = token;
    token = null;
    try { t?.cancel?.cancel(); } catch (e) { log(`Warning: update cancel: ${e?.message ?? e}`); }
    st = { state: 'idle', percent: 0, error: null };
    return state();
  }

  function installFailed(e) {
    const code = classifyError(e);
    log(`Warning: update install failed: ${code}: ${String(e?.message ?? e).slice(0, 300)}`);
    const wasStarted = installStarted;
    installing = false;
    installStarted = false;
    st = { state: 'error', percent: 0, error: code };
    if (wasStarted) Promise.resolve(onInstallFailed?.(code)).catch((err) => log(`Warning: update: restart after failed install: ${err?.message ?? err}`));
  }

  function install() {
    need();
    normalize();
    if (st.state !== 'ready' || !lib) throw new UpdateActionError('not-ready', 'Nothing downloaded');
    if (installing) return state();
    try { checkWritable(distribution); } catch (e) { fail(e); return state(); }
    installing = true;
    setTimer(async () => {
      try {
        if (beforeInstall && (await beforeInstall()) === false) { installing = false; return; }
        installStarted = true;
        lib.autoUpdater.quitAndInstall(true, true);
      } catch (e) {
        if (installStarted) installFailed(e); else { installing = false; fail(e); }
      }
    }, installDelayMs);
    return state();
  }

  return { possible, state, download, cancel, install, whenIdle: () => running ?? Promise.resolve() };
}

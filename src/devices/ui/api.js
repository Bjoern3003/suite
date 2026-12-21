import { createAuth, AUTH_HEADER } from '../../shared/core/auth-session.js';
import { t } from '../../shared/ui/i18n.js';
import { fileNameFromHeader } from '../../shared/core/download.js';
import { createKeyringClient } from '../../shared/core/keyring-client.js';
import { createBusy } from '../../shared/core/busy.js';
import { createUpdateClient } from '../../shared/core/update-client.js';
import { pageIdentity } from '../../shared/platform/window-identity.js';

const API = 'api/';

function xhrPost(XHR, url, { headers, body, onProgress, signal = null }) {
  return new Promise((resolve, reject) => {
    const x = new XHR();
    if (signal?.aborted) { reject(new TypeError('Aborted')); return; }
    signal?.addEventListener('abort', () => x.abort(), { once: true });
    x.open('POST', url);
    for (const [k, v] of Object.entries(headers ?? {})) x.setRequestHeader(k, v);
    x.responseType = 'blob';
    x.upload.onprogress = (e) => { if (e.lengthComputable && e.total) onProgress(e.loaded / e.total); };
    x.upload.onload = () => onProgress(1);
    x.onload = () => {
      const h = new Headers();
      for (const line of x.getAllResponseHeaders().trim().split(/[\r\n]+/)) {
        const i = line.indexOf(':');
        if (i > 0) h.append(line.slice(0, i).trim(), line.slice(i + 1).trim());
      }
      resolve(new Response([204, 205, 304].includes(x.status) ? null : x.response, { status: x.status, statusText: x.statusText, headers: h }));
    };
    x.onerror = () => reject(new TypeError('Network error'));
    x.onabort = () => reject(new TypeError('Aborted'));
    x.ontimeout = () => reject(new TypeError('Timeout'));
    x.send(body ?? null);
  });
}

export class ApiError extends Error {
  constructor(status, error = {}) {
    super(error.msg ?? error.text ?? error.code ?? `HTTP ${status}`);
    this.name = 'ApiError';
    this.status = status;
    this.code = error.code ?? 'error';
    this.text = error.text ?? null;
    this.params = error.params ?? null;
    this.field = error.field ?? null;
  }
}

export const RETRY_MS = 2000;

const errorOf = (data) => {
  const raw = data?.error;
  if (raw && typeof raw === 'object') return raw;
  return typeof raw === 'string' ? { code: data.code, text: data.text ?? raw, params: data.params, msg: raw, field: data.field } : {};
};
const enc = (value) => encodeURIComponent(value);
const warningsOf = (value) => {
  if (!value) return [];
  try {
    const b64 = value.replace(/-/g, '+').replace(/_/g, '/');
    const list = JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))));
    return Array.isArray(list) ? list.filter((w) => w && typeof w.text === 'string') : [];
  } catch { return []; }
};

const SIGN_STATES = new Set(['signed', 'unsupported', 'no-ets', 'failed']);
const signErrorOf = (value) => {
  if (!value) return null;
  try {
    const b64 = value.replace(/-/g, '+').replace(/_/g, '/');
    const e = JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))));
    return e && typeof e.text === 'string' ? { text: e.text, params: e.params ?? null } : null;
  } catch { return null; }
};

const HANDLERS = { snapshot: 'onSnapshot', change: 'onChange', status: 'onStatus', managed: 'onManaged', drive: 'onDrive', drivestatus: 'onDriveStatus', serial: 'onSerial', serialstatus: 'onSerialStatus', serialinfo: 'onSerialInfo', flash: 'onFlash', chipinfo: 'onChipInfo', assetload: 'onAssetLoad', catalog: 'onCatalog', console: 'onConsole', files: 'onFiles', ping: 'onPing', pingrun: 'onPingRun', project: 'onProject', projects: 'onProjects', view: 'onView', hello: 'onHello', reload: 'onReload' };

export async function readEvents(body, onEvent) {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buf = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (done) return;
    buf += decoder.decode(value, { stream: true }).replace(/\r\n/g, '\n');
    let i;
    while ((i = buf.indexOf('\n\n')) >= 0) {
      const block = buf.slice(0, i);
      buf = buf.slice(i + 2);
      const name = /^event: (.+)$/m.exec(block)?.[1];
      if (!name) continue;
      const data = block.split('\n').filter((l) => l.startsWith('data: ')).map((l) => l.slice(6)).join('\n');
      try { onEvent(name, JSON.parse(data)); } catch { }
    }
  }
}

const BACKGROUND = /(?:^|\/)(?:events|diagnostics\/state|console\/keys)(?:[?#]|$)/;

const READ_POST = /(?:^|\/)(?:ping(?:\/all)?|files\/(?:list|version|exists|info)|serial\/ask|console\/open|local\/(?:roots|list|info)|flash\/esp-info)(?:[?#]|$)/;

export function createApi({ fetchImpl: rawFetchImpl = (...a) => fetch(...a), auth = createAuth(), retryMs = RETRY_MS, XMLHttpRequest: XHR = globalThis.XMLHttpRequest, identity = pageIdentity() } = {}) {
  const withWindow = (init = {}) => ({ ...init, headers: { ...identity.headers(), ...init.headers } });
  const xhr = (url, o) => xhrPost(XHR, url, { ...o, headers: { ...identity.headers(), ...o.headers } });
  const busy = createBusy();
  const rawFetch = (path, init) => rawFetchImpl(path, withWindow(init));
  const fetchImpl = (path, init = {}) => {
    if (BACKGROUND.test(String(path))) return rawFetch(path, init);
    const method = String(init.method ?? 'GET').toUpperCase();
    const done = busy.begin(undefined, method === 'GET' || method === 'HEAD' || (method === 'POST' && READ_POST.test(String(path))) ? 'read' : 'write');
    return Promise.resolve(rawFetch(path, init)).then((r) => { busy.reached(![502, 503, 504].includes(r?.status)); return r; }, (e) => { if (e instanceof TypeError) busy.reached(false); throw e; }).finally(done);
  };
  async function read(res, sent) {
    let data = null;
    try { data = await res.json(); } catch { }
    if (!res.ok) {
      const error = errorOf(data);
      if (res.status === 401 && error.code === 'auth') auth.lost(sent);
      throw Object.assign(new ApiError(res.status, { ...error, code: error.code ?? (res.status === 429 ? 'throttle' : res.status === 401 ? 'auth' : 'error') }), { body: data });
    }
    return data;
  }

  async function call(path, method = 'GET', body = undefined, { keepalive = false, signal = null } = {}) {
    const sent = auth.header()[AUTH_HEADER] ?? null;
    let res;
    const init = { method, ...(keepalive && { keepalive: true }), ...(signal && { signal }), cache: 'no-store', credentials: 'same-origin', headers: { ...auth.header(), ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) };
    try { res = await fetchImpl(path, init); } catch (e) { throw new ApiError(0, { code: 'network', msg: e?.message }); }
    return read(res, sent);
  }

  const shaped = async (fn) => {
    try { return await fn(); } catch (e) {
      if (!(e instanceof ApiError)) throw e;
      throw Object.assign(new Error(e.text ? t(e.text, e.params ?? undefined) : e.message), { status: e.status, data: { code: e.code, ...(e.field && { field: e.field }) } });
    }
  };
  const sharedCall = (method, path, body) => shaped(() => call(`${API}${path}`, method, body));
  async function downloadFile(path, body) {
    const sent = auth.header()[AUTH_HEADER] ?? null;
    let res;
    try { res = await fetchImpl(`${API}${path}`, { method: 'POST', cache: 'no-store', credentials: 'same-origin', headers: { ...auth.header(), 'Content-Type': 'application/json' }, body: JSON.stringify(body) }); } catch (e) { return shaped(() => Promise.reject(new ApiError(0, { code: 'network', msg: e?.message }))); }
    if (!res.ok) await shaped(() => read(res, sent));
    return { blob: await res.blob(), name: fileNameFromHeader(res.headers.get('Content-Disposition')) ?? 'keyring.knxkeys' };
  }
  async function downloadGet(path, fallback) {
    const sent = auth.header()[AUTH_HEADER] ?? null;
    let res;
    try { res = await fetchImpl(`${API}${path}`, { method: 'GET', cache: 'no-store', credentials: 'same-origin', headers: { ...auth.header() } }); } catch (e) { throw new ApiError(0, { code: 'network', msg: e?.message }); }
    if (!res.ok) await read(res, sent);
    return { blob: await res.blob(), name: fileNameFromHeader(res.headers.get('Content-Disposition')) ?? fallback };
  }
  const keyring = createKeyringClient({ call: sharedCall, download: downloadFile });
  const knxConnectionsApi = {
    list: () => sharedCall('GET', 'diagnostics/connections'),
    add: (fields) => sharedCall('POST', 'diagnostics/connections', fields),
    update: (key, fields) => sharedCall('PUT', `diagnostics/connections/${enc(key)}`, fields),
    remove: (key) => sharedCall('DELETE', `diagnostics/connections/${enc(key)}`),
  };
  const addressCall = async (method, path, body) => {
    try { return await call(`${API}${path}`, method, body); } catch (e) {
      if (!(e instanceof ApiError)) throw e;
      const { error: _error, ...extra } = e.body ?? {};
      throw Object.assign(new Error(e.text ? t(e.text, e.params ?? undefined) : e.message), { status: e.status, data: { ...extra, code: e.code } });
    }
  };
  const interfaceAddress = {
    read: (key) => addressCall('GET', `diagnostics/interface-address?key=${encodeURIComponent(key)}`),
    write: (body) => addressCall('PUT', 'diagnostics/interface-address', body),
  };
  const secureSession = {
    pending: () => sharedCall('GET', 'diagnostics/secure-access/session/pending'),
    put: (body) => sharedCall('PUT', 'diagnostics/secure-access/session', body),
  };

  async function upload(path, file, extra = {}, onProgress = null, signal = null) {
    const sent = auth.header()[AUTH_HEADER] ?? null;
    const headers = { ...auth.header(), 'Content-Type': 'application/octet-stream', ...extra };
    let res;
    try {
      res = onProgress && XHR && file
        ? await xhr(path, { headers, body: file, onProgress, signal })
        : await fetchImpl(path, { method: 'POST', cache: 'no-store', credentials: 'same-origin', headers, body: file, ...(signal ? { signal } : {}) });
    } catch (e) { throw new ApiError(0, { code: signal?.aborted ? 'aborted' : 'network', msg: e?.message }); }
    return read(res, sent);
  }
  const aim = (o = {}) => ({ tile: o.tile, chip: o.chip, targetVersion: o.targetVersion, targetFirmware: o.targetFirmware, deviceName: o.deviceName, deviceSn: o.deviceSn, release: o.release });
  const fromCatalog = (c) => (c ? { source: 'catalog', ...(c.import ? { import: c.import } : { url: c.url, sha256: c.sha256 }), file: c.file } : {});
  const query = (params) => Object.entries(params).filter(([, v]) => v !== undefined && v !== null && v !== '').map(([k, v]) => `${k}=${enc(v)}`).join('&');

  async function authStatus({ password } = {}) {
    const headers = password !== undefined ? auth.headerFor(password) : auth.header();
    let res;
    try { res = await fetchImpl(`${API}auth`, { cache: 'no-store', credentials: 'same-origin', headers }); } catch (e) { throw new ApiError(0, { code: 'network', msg: e?.message }); }
    let data = null;
    try { data = await res.json(); } catch { }
    if (!res.ok) { const error = data?.error ?? {}; throw new ApiError(res.status, { ...error, code: error.code ?? (res.status === 429 ? 'throttle' : 'error') }); }
    if (data?.required) auth.markRequired(true);
    return data;
  }

  function openEvents(handlers = {}) {
    const { onState = () => {}, onFatal = null } = handlers;
    const ac = new AbortController();
    let closed = false;
    const pause = () => new Promise((resolve) => { const id = setTimeout(resolve, retryMs); ac.signal.addEventListener('abort', () => { clearTimeout(id); resolve(); }, { once: true }); });
    const dispatch = (name, data) => { const fn = handlers[HANDLERS[name]]; if (fn) fn(data); };

    async function run() {
      while (!closed) {
        const sent = auth.header()[AUTH_HEADER] ?? null;
        try {
          const res = await fetchImpl(`${API}events`, { credentials: 'same-origin', cache: 'no-store', headers: { Accept: 'text/event-stream', ...auth.header() }, signal: ac.signal });
          if (!res.ok) {
            let data = null;
            try { data = await res.json(); } catch { }
            if (res.status === 401 && data?.error?.code === 'auth') auth.lost(sent);
            if (res.status === 403 && data?.error?.code === 'noPassword') { closed = true; onFatal?.(new ApiError(res.status, data.error)); return; }
            onState('retry');
          } else {
            onState('open');
            await readEvents(res.body, dispatch);
            if (!closed) onState('retry');
          }
        } catch { if (!closed) onState('retry'); }
        if (!closed) await pause();
      }
    }
    run();
    return { close() { closed = true; ac.abort(); } };
  }

  const get = (path) => call(path);
  const update = createUpdateClient((method, sub) => fetchImpl(`../_update${sub}`, { method, cache: 'no-store', credentials: 'same-origin', headers: { ...auth.header() } }));
  return {
    auth: {
      status: authStatus,
      set: (password) => auth.set(password),
      clear: () => auth.clear(),
      onLost: (fn) => auth.onLost(fn),
      stash: () => auth.stash(),
      restore: () => auth.restore(),
      get active() { return auth.active; },
      header: () => auth.header(),
    },
    busy, windowId: () => identity.windowId, discovered: () => get(`${API}discovered`), about: () => get(`${API}about`), update, openEvents,
    managed: () => get(`${API}managed`),
    projects: () => get(`${API}projects`),
    selectProject: (id, password) => call(`${API}projects/select`, 'POST', { id, ...(password === undefined ? {} : { password }) }),
    catalog: () => get(`${API}catalog`),
    refreshCatalog: ({ force = false } = {}) => call(`${API}catalog/refresh`, 'POST', { force }),
    askSerial: (path) => call(`${API}serial/ask`, 'POST', { path }),
    flashInspect: (file, { name, firmware, catalog, onProgress = null, signal = null } = {}) => upload(`${API}flash/inspect?${query({ name, firmware, ...fromCatalog(catalog) })}`, file, {}, onProgress, signal),
    flashRp: (file, { path, drive, name, confirm, ident, catalog, ...rest } = {}) => upload(`${API}flash/rp?${query({ path, drive, name, ident, confirm, ...fromCatalog(catalog), ...aim(rest) })}`, file),
    flashOta: (file, { id, name, deviceChip, host, confirm, password, catalog, ...rest } = {}) => upload(`${API}flash/ota?${query({ id, name, deviceChip, host, confirm, ...fromCatalog(catalog), ...aim(rest) })}`, file, password ? { 'X-Flash-Password': enc(password) } : {}),
    flashEspUsb: (file, { path, name, ident, confirm, catalog, ...rest } = {}) => upload(`${API}flash/esp-usb?${query({ path, name, ident, confirm, ...fromCatalog(catalog), ...aim(rest) })}`, file),
    flashEspInfo: ({ path, ident } = {}) => call(`${API}flash/esp-info`, 'POST', { path, ident }),
    flashEspReport: (body) => call(`${API}flash/esp-web-report`, 'POST', body),
    flashLog: {
      status: () => get(`${API}flash/log`),
      setTelegrams: (telegrams) => call(`${API}flash/log`, 'POST', { telegrams }),
      actions: () => get(`${API}flash/log/actions`),
      file: () => downloadGet('flash/log/file', 'flash.log'),
      actionFile: (id) => downloadGet(`flash/log/actions/${enc(id)}/file`, 'flash.log'),
      actionText: async (id) => (await downloadGet(`flash/log/actions/${enc(id)}/file`, 'flash.log')).blob.text(),
    },
    reportEspInfo: (info, path) => call(`${API}flash/esp-info-report`, 'POST', { info, ...(path ? { path } : {}) }),
    catalogAsset: ({ url, sha256, import: imported, cachedOnly } = {}) => get(`${API}catalog/asset?${query(imported ? { import: imported } : { url, sha256, ...(cachedOnly ? { cachedOnly: '1' } : {}) })}`),
    catalogAssetFile: async ({ url, sha256, file, import: imported }) => {
      const sent = auth.header()[AUTH_HEADER] ?? null;
      let res;
      try { res = await fetchImpl(`${API}catalog/asset-file?${query(imported ? { import: imported, file } : { url, sha256, file })}`, { cache: 'no-store', credentials: 'same-origin', headers: auth.header() }); } catch (e) { throw new ApiError(0, { code: 'network', msg: e?.message }); }
      if (!res.ok) return read(res, sent);
      return res.arrayBuffer();
    },
    catalogAssetState: (url) => get(`${API}catalog/asset-state?${query({ url })}`),
    catalogAssetRemove: (url) => call(`${API}catalog/asset?${query({ url })}`, 'DELETE'),
    catalogDeviceImage: async (id) => {
      const sent = auth.header()[AUTH_HEADER] ?? null;
      let res;
      try { res = await fetchImpl(`${API}catalog/devices/${enc(id)}/image`, { credentials: 'same-origin', headers: auth.header() }); } catch (e) { throw new ApiError(0, { code: 'network', msg: e?.message }); }
      if (!res.ok) return read(res, sent);
      return res.blob();
    },
    catalogAssetStates: ({ archs = false } = {}) => get(`${API}catalog/asset-states${archs ? '?archs=1' : ''}`),
    catalogKnxprodSign: () => get(`${API}catalog/knxprod-sign`),
    catalogKnxprod: async ({ key, tag, asset, import: imported, sign = false, signal = null }) => {
      const sent = auth.header()[AUTH_HEADER] ?? null;
      let res;
      try { res = await fetchImpl(`${API}catalog/knxprod`, { method: 'POST', cache: 'no-store', credentials: 'same-origin', headers: { ...auth.header(), 'Content-Type': 'application/json' }, body: JSON.stringify({ ...(imported ? { import: imported } : { key, tag, asset }), ...(sign ? { sign: true } : {}) }), ...(signal ? { signal } : {}) }); } catch (e) { if (signal?.aborted) throw e; throw new ApiError(0, { code: 'network', msg: e?.message }); }
      if (!res.ok) return read(res, sent);
      const state = res.headers.get('X-OpenKNX-Sign');
      return { blob: await res.blob(), name: fileNameFromHeader(res.headers.get('Content-Disposition')), warnings: warningsOf(res.headers.get('X-OpenKNX-Warnings')), sign: SIGN_STATES.has(state) ? state : null, signError: signErrorOf(res.headers.get('X-OpenKNX-Sign-Error')) };
    },
    catalogZip: async ({ key, tag, asset, import: imported }) => {
      const sent = auth.header()[AUTH_HEADER] ?? null;
      let res;
      try { res = await fetchImpl(`${API}catalog/zip`, { method: 'POST', cache: 'no-store', credentials: 'same-origin', headers: { ...auth.header(), 'Content-Type': 'application/json' }, body: JSON.stringify(imported ? { import: imported } : { key, tag, asset }) }); } catch (e) { throw new ApiError(0, { code: 'network', msg: e?.message }); }
      if (!res.ok) return read(res, sent);
      return { blob: await res.blob(), name: fileNameFromHeader(res.headers.get('Content-Disposition')) };
    },
    catalogImports: () => get(`${API}catalog/imports`),
    catalogImport: async (file, name, { onProgress = null } = {}) => {
      const sent = auth.header()[AUTH_HEADER] ?? null;
      const headers = { ...auth.header(), 'Content-Type': 'application/zip', 'X-OpenKNX-Filename': enc(name ?? '') };
      let res;
      try {
        res = onProgress && XHR
          ? await xhr(`${API}catalog/import`, { headers, body: file, onProgress })
          : await fetchImpl(`${API}catalog/import`, { method: 'POST', cache: 'no-store', credentials: 'same-origin', headers, body: file });
      } catch (e) { throw new ApiError(0, { code: 'network', msg: e?.message }); }
      return read(res, sent);
    },
    catalogImportRemove: (sha256) => call(`${API}catalog/import/${enc(sha256)}`, 'DELETE'),
    catalogFavorites: () => get(`${API}catalog/favorites`),
    catalogFavoritesSet: (favorites) => call(`${API}catalog/favorites`, 'PUT', { favorites }),
    flashCancel: (id, run) => call(`${API}flash/cancel`, 'POST', Number.isInteger(run) ? { id, run } : { id }),
    flashAck: (id, run) => call(`${API}flash/ack`, 'POST', { id, run }),
    consoleOpen: (path) => call(`${API}console/open`, 'POST', { path }),
    consoleKeys: (id, data) => call(`${API}console/keys`, 'POST', { id, data }),
    consoleClose: (id, reason) => call(`${API}console/close`, 'POST', reason ? { id, reason } : { id }),
    ping: ({ address, ip }) => call(`${API}ping`, 'POST', { ...(address ? { address } : {}), ...(ip ? { ip } : {}) }),
    pingAll: (way, requests) => call(`${API}ping/all`, 'POST', { way, requests }),
    filesVersion: (target) => call(`${API}files/version`, 'POST', { target }),
    filesList: (target, path) => call(`${API}files/list`, 'POST', { target, path }),
    filesExists: (target, path) => call(`${API}files/exists`, 'POST', { target, path }),
    filesInfo: (target, path) => call(`${API}files/info`, 'POST', { target, path }),
    filesDelete: (target, path) => call(`${API}files/delete`, 'POST', { target, path }),
    filesMkdir: (target, path) => call(`${API}files/mkdir`, 'POST', { target, path }),
    filesRmdir: (target, path) => call(`${API}files/rmdir`, 'POST', { target, path }),
    filesRmtree: (target, path) => call(`${API}files/rmtree`, 'POST', { target, path }),
    filesRename: (target, from, to) => call(`${API}files/rename`, 'POST', { target, from, to }),
    filesFormat: (target) => call(`${API}files/format`, 'POST', { target, confirm: true }),
    filesCancel: (target) => call(`${API}files/cancel`, 'POST', { target }),
    filesAck: (target, run) => call(`${API}files/ack`, 'POST', { target, run }),
    filesRetryNow: (target) => call(`${API}files/retry-now`, 'POST', { target }),
    filesFirmware: (target, { signal } = {}) => call(`${API}files/firmware`, 'POST', { target }, { signal }),
    filesUploadFile: (target, path, file, { resume } = {}) => upload(`${API}files/upload?${query({ target, path, resume: resume === false ? '0' : undefined })}`, file),
    filesUploadLocal: (target, path, localPath, { resume } = {}) => call(`${API}files/upload-local`, 'POST', { target, path, localPath, ...(resume === false ? { resume: false } : {}) }),
    filesDownloadLocal: (target, path, localPath, { overwrite, resume } = {}) => call(`${API}files/download-local`, 'POST', { target, path, localPath, ...(overwrite ? { overwrite: true } : {}), ...(resume ? { resume: true } : {}) }),
    localRoots: () => call(`${API}local/roots`, 'POST', {}),
    localList: (path, hidden = false) => call(`${API}local/list`, 'POST', { path, ...(hidden ? { hidden: true } : {}) }),
    localMkdir: (path) => call(`${API}local/mkdir`, 'POST', { path }),
    localRename: (from, to) => call(`${API}local/rename`, 'POST', { from, to }),
    localDelete: (path) => call(`${API}local/delete`, 'POST', { path }),
    localInfo: (path, prefix) => call(`${API}local/info`, 'POST', { path, ...(prefix === undefined ? {} : { prefix }) }),
    filesFwupdate: (file, { target, name, confirm, force, catalog, ...rest } = {}) => upload(`${API}files/fwupdate?${query({ target, name, confirm, force: force ? '1' : undefined, ...fromCatalog(catalog), ...aim(rest) })}`, file),
    createDevice: (fields) => call(`${API}managed`, 'POST', fields),
    adopt: (serial, extra = {}) => call(`${API}managed/adopt`, 'POST', { ...extra, serial }),
    updateDevice: (key, fields) => call(`${API}managed/${enc(key)}`, 'PATCH', fields),
    removeDevice: (key) => call(`${API}managed/${enc(key)}`, 'DELETE'),
    keyring, diagnostics: { secureSession, interfaceAddress, connections: knxConnectionsApi, state: () => get(`${API}diagnostics/state`) },
    view: { get: () => call(`${API}view`), patch: (change, opts) => call(`${API}view`, 'PATCH', change, { keepalive: opts?.keepalive === true }), adopt: (entries) => call(`${API}view/adopt`, 'POST', { entries }) },
    language: { get: () => sharedCall('GET', 'language'), set: (lang) => sharedCall('PUT', 'language', { lang }), setDescriptionInName: (on) => sharedCall('PUT', 'language', { descriptionInName: on }) },
    apduMax: { get: () => sharedCall('GET', 'apdu-max'), set: (apduMax) => sharedCall('PUT', 'apdu-max', { apduMax }) },
    knxState: () => get(`${API}diagnostics/state`),
    setKnxActive: (key) => call(`${API}diagnostics/active`, 'PUT', { key }),
    knxConnections: () => get(`${API}diagnostics/connections`),
    addKnxConnection: (fields) => call(`${API}diagnostics/connections`, 'POST', fields),
    updateKnxConnection: (key, fields) => call(`${API}diagnostics/connections/${enc(key)}`, 'PUT', fields),
    removeKnxConnection: (key) => call(`${API}diagnostics/connections/${enc(key)}`, 'DELETE'),
  };
}

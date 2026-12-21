import { fileNameFromHeader } from '../core/download.js';
import { decodeWarnings } from '../core/openknx-warnings.js';
import { createKeyringClient } from '../core/keyring-client.js';
import { createBusy } from '../core/busy.js';
import { createUpdateClient } from '../core/update-client.js';
import { authSession, AUTH_HEADER } from './auth.js';

import { localizeCatalog, localizeProjectDevices } from '../core/meta.js';
import { deviceName, deviceLabel } from '../core/device-label.js';
import { createI18n, UI_LANG_HEADER, SOURCE_LANG, format, N_ } from '../core/i18n.js';

function transportError(Ctor, text, params = null) {
  const e = new Ctor(format(text, params));
  e.text = text;
  e.params = params;
  return e;
}

export function httpTransport({ base = 'api/', fetch: doFetch = (...a) => globalThis.fetch(...a), XMLHttpRequest: XHR = globalThis.XMLHttpRequest } = {}) {
  return {
    kind: 'http',
    request({ method = 'GET', path, headers, body, keepalive, onUploadProgress, signal, cache }) {
      if (onUploadProgress && XHR) return xhrRequest(XHR, base + path, { method, headers, body, onUploadProgress, signal });
      const init = { method };
      if (cache) init.cache = cache;
      if (headers) init.headers = headers;
      if (body !== undefined) init.body = body;
      if (keepalive) init.keepalive = true;
      if (signal) init.signal = signal;
      return doFetch(base + path, init);
    },
    assetUrl: (path) => base + path,
    stop() {},
  };
}

const RESPONSE_WAIT_MS = 120000;
function xhrRequest(XHR, url, { method, headers, body, onUploadProgress, signal }) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) { reject(transportError(TypeError, N_('Anfrage abgebrochen'))); return; }
    const x = new XHR();
    signal?.addEventListener('abort', () => x.abort(), { once: true });
    let timer = null;
    const wait = () => { clearTimeout(timer); timer = setTimeout(() => { x.onabort = null; x.abort(); reject(transportError(TypeError, N_('Zeitüberschreitung: keine Antwort vom Server'))); }, RESPONSE_WAIT_MS); };
    x.onloadend = () => clearTimeout(timer);
    x.onprogress = () => { if (timer) wait(); };
    x.open(method, url);
    for (const [k, v] of Object.entries(headers ?? {})) x.setRequestHeader(k, v);
    x.responseType = 'blob';
    x.upload.onprogress = (e) => { if (e.lengthComputable && e.total) onUploadProgress(e.loaded / e.total); };
    x.upload.onload = () => { onUploadProgress(1); wait(); };
    x.onload = () => {
      const h = new Headers();
      for (const line of x.getAllResponseHeaders().trim().split(/[\r\n]+/)) {
        const i = line.indexOf(':');
        if (i > 0) h.append(line.slice(0, i).trim(), line.slice(i + 1).trim());
      }
      const empty = [204, 205, 304].includes(x.status);
      resolve(new Response(empty ? null : x.response, { status: x.status, statusText: x.statusText, headers: h }));
    };
    x.onerror = () => reject(transportError(TypeError, N_('Netzwerkfehler')));
    x.onabort = () => reject(transportError(TypeError, N_('Anfrage abgebrochen')));
    x.ontimeout = () => reject(transportError(TypeError, N_('Zeitüberschreitung')));
    x.send(body ?? null);
  });
}

export function workerTransport({ worker, base = globalThis.document?.baseURI ?? globalThis.location?.href }) {
  const pending = new Map();
  let seq = 0;
  let stopped = false;
  const apiBase = new URL('api/', base);
  worker.onmessage = (e) => {
    const m = e.data;
    const p = pending.get(m.id);
    if (!p) return;
    pending.delete(m.id);
    p.resolve(new Response(m.status === 204 ? null : m.body, { status: m.status, headers: m.headers }));
  };
  const failAll = (text, params) => {
    const list = [...pending.values()];
    pending.clear();
    for (const p of list) p.reject(transportError(Error, text, params));
  };
  worker.onerror = (e) => (e?.message ? failAll(N_('Worker-Fehler: {detail}'), { detail: e.message }) : failAll(N_('Worker-Fehler')));
  worker.onmessageerror = () => failAll(N_('Worker-Nachricht nicht lesbar'));
  return {
    kind: 'worker',
    async request({ method = 'GET', path, headers, body }) {
      if (stopped) throw transportError(Error, N_('Daten gelöscht'));
      const req = new Request(new URL(path, apiBase), { method, headers, body });
      const url = new URL(req.url);
      const buf = typeof body === 'string' ? new TextEncoder().encode(body).buffer : body == null ? new ArrayBuffer(0) : await req.arrayBuffer();
      return new Promise((resolve, reject) => {
        const id = ++seq;
        pending.set(id, { resolve, reject });
        const h = {};
        req.headers.forEach((v, k) => { h[k] = v; });
        worker.postMessage({ id, method: req.method, path: url.pathname.slice(apiBase.pathname.length), url: req.url, headers: h, body: buf }, buf.byteLength ? [buf] : []);
      });
    },
    assetUrl: () => null,
    stop() { stopped = true; worker.terminate(); },
  };
}

const POLL_MS = 300;
const CHECK_CALC_ROUNDS = 8;
const POLL_GRACE_MS = 60_000;
const POLL_BACKOFF_MS = 3000;
const POLL_RETRIES = 5;

export class ApiError extends Error {
  constructor(status, message, data) {
    super(message);
    this.status = status;
    this.data = data;
  }
}

export const isUnreachable = (e) => e instanceof TypeError || (e instanceof ApiError && [502, 503, 504].includes(e.status));

export const PROBE_TIMEOUT_MS = 5000;
const isGatewayStatus = (s) => [502, 503, 504].includes(s);
export const isGatewayReply = (r) => isGatewayStatus(r?.status) && !/json/i.test(r?.headers?.get?.('Content-Type') ?? '');
export const isServerGone = (e) => e instanceof TypeError || (e instanceof ApiError && isGatewayStatus(e.status) && (e.data === null || typeof e.data !== 'object'));

export const OP_HEADER = 'X-OpenKNX-Op';
export const STEP_HEADER = 'X-OpenKNX-Step';
export const HISTORY_HEADER = 'X-OpenKNX-History';
const BATCH_HEADER = 'X-OpenKNX-Batch';
export const STEP_MAX = 2048;

const byteLength = (text) => new TextEncoder().encode(text).length;
const b64url = (text) => {
  const bytes = new TextEncoder().encode(text);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
};
const cut = (v, n) => (typeof v === 'string' && v.length > n ? `${v.slice(0, n - 1)}…` : v);
const cutParams = (params, n) => (params ? Object.fromEntries(Object.entries(params).map(([k, v]) => [k, cut(v, n)])) : params);
export function encodeStepHeader(info) {
  if (!info || typeof info !== 'object') return null;
  const shrink = [
    (x) => x,
    (x) => ({ ...x, object: x.object && { ...x.object, text: cut(x.object.text, 80) }, label: x.label && { ...x.label, params: cutParams(x.label.params, 80) } }),
    (x) => ({ ...x, object: x.object && { ...x.object, text: cut(x.object.text, 24) }, label: x.label && { ...x.label, params: cutParams(x.label.params, 24) } }),
    (x) => ({ ...x, object: x.object && { kind: x.object.kind, id: cut(x.object.id, 120) }, label: x.label && { key: x.label.key } }),
    (x) => ({ label: x.label && { key: cut(x.label.key, 200) }, jump: x.jump?.kind ? { kind: x.jump.kind } : undefined }),
  ];
  for (const f of shrink) {
    const text = b64url(JSON.stringify(f(info)));
    if (text.length <= STEP_MAX) return text;
  }
  return null;
}

export async function withPageCalcs(send, body, { lang, signal = null, cancelled = null, onCalc = null } = {}) {
  let results = null;
  const state = { spent: 0, stopped: false };
  const stop = () => { if (signal?.aborted) throw (cancelled ? cancelled() : new Error('aborted')); };
  for (let round = 1; ; round++) {
    stop();
    const r = await send(results ? { ...body, calcResults: results, calcRound: round } : body);
    if (!r || !Array.isArray(r.calcJobs)) return r;
    stop();
    const { runCalcJobs } = await import('./sandbox.js');
    onCalc?.(round, { done: 0, total: r.calcJobs.length });
    results = { ...(results ?? {}), ...await runCalcJobs(r.calcJobs, { script: typeof r.calcScript === 'string' ? r.calcScript : '', lang, state, ...(onCalc && { onProgress: (x) => onCalc(round, x) }) }) };
  }
}

export const CHECK_BANDS = { compat: [0, 5], plan: [5, 30], calc: [30, 70], reset: [70, 80], paths: [80, 100] };
export const APPLY_BANDS = { prepare: [0, 5], app: [5, 30], write: [30, 70], derive: [70, 98] };
export const APPLY_PHASES = Object.keys(APPLY_BANDS);
const PREPARE_FIRST_POLL_MS = 50;
const PREPARE_POLL_MS = 150;
const APPLY_FIRST_POLL_MS = 50;
export function checkPct(step, done, total) {
  const b = CHECK_BANDS[step];
  if (!b) return 0;
  const f = Number.isFinite(done) && Number.isFinite(total) && total > 0 ? Math.min(1, Math.max(0, done / total)) : 0;
  return Math.round(b[0] + (b[1] - b[0]) * f);
}
const jobIdOf = () => Array.from(globalThis.crypto.getRandomValues(new Uint8Array(16)), (b) => 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_'[b & 63]).join('');
const jobResult = ({ id: _id, state: _state, step: _step, cancellable: _c, steps: _steps, server: _server, ...rest }) => rest;

export function createApiClient({ transport, lang = () => 'de-DE', uiLang = SOURCE_LANG, auth = authSession, identity = null }) {
  const enc = encodeURIComponent;
  const bytesToBase64 = (bytes) => { let s = ''; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000)); return btoa(s); };
  const base64ToBytes = (text) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
  const bytesToHex = (bytes) => Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  const hexToBytes = (hex) => Uint8Array.from({ length: hex.length / 2 }, (_, i) => parseInt(hex.slice(i * 2, i * 2 + 2), 16));
  const { t, lang: ui } = createI18n(uiLang);
  const langHeader = ui === SOURCE_LANG ? null : { [UI_LANG_HEADER]: ui };
  const localizeError = (e) => {
    if (e && typeof e.text === 'string') e.message = t(e.text, e.params);
    throw e;
  };
  const busy = createBusy({ enabled: () => transport.kind === 'http' });
  const lockedSubs = new Set();
  const PRJ_PATH = /^\/?(?:api\/)?projects\/([^/?#]+)/;
  const noteLocked = (path, r, sentAt) => {
    const m = PRJ_PATH.exec(path);
    if (!m || !lockedSubs.size || typeof r.clone !== 'function') return;
    let prj = m[1];
    try { prj = decodeURIComponent(prj); } catch { }
    r.clone().json().then((data) => {
      if (data?.code !== 'locked') return;
      for (const f of [...lockedSubs]) { try { f(prj, data, { sentAgoMs: performance.now() - sentAt }); } catch { } }
    }, () => { });
  };
  const editLockedSubs = new Set();
  const noteEditLocked = (path, r) => {
    const m = PRJ_PATH.exec(path);
    if (!editLockedSubs.size || typeof r.clone !== 'function' || /\/edit-session(?:[?#]|$)/.test(path)) return;
    let prj = m ? m[1] : null;
    try { if (prj) prj = decodeURIComponent(prj); } catch { }
    r.clone().json().then((data) => {
      if (data?.code !== 'editLocked') return;
      if (!prj) prj = typeof data.prj === 'string' ? data.prj : null;
      if (!prj) return;
      for (const f of [...editLockedSubs]) { try { f(prj, data); } catch { } }
    }, () => { });
  };
  const noteAuth = (r, sent) => {
    if (typeof r.clone !== 'function') return Promise.resolve();
    return r.clone().json().then((data) => { if (data?.code === 'auth') auth.lost(sent); }, () => { });
  };
  const opStack = [];
  let opSeq = 0;
  const makeOp = (info) => {
    const op = { id: `${Date.now().toString(36)}-${(++opSeq).toString(36)}-${Math.random().toString(36).slice(2, 6)}`, step: undefined };
    op.headers = () => {
      if (op.step === undefined) { try { const i = typeof info === 'function' ? info() : info; op.step = i ? encodeStepHeader(i) : null; } catch { op.step = null; } }
      return { [OP_HEADER]: op.id, ...(op.step && { [STEP_HEADER]: op.step }) };
    };
    op.run = async (fn, { match } = {}) => {
      op.match = match ?? null;
      opStack.push(op);
      try { return await fn(op); } finally { const i = opStack.lastIndexOf(op); if (i >= 0) opStack.splice(i, 1); }
    };
    op.pause = async (fn) => {
      const i = opStack.lastIndexOf(op);
      if (i < 0) return fn();
      opStack.splice(i, 1);
      try { return await fn(); } finally { opStack.splice(Math.min(i, opStack.length), 0, op); }
    };
    return op;
  };
  const NO_OP_PATH = /\/(?:edit-session|history)(?:[/?#]|$)/;
  const opHeadersFor = (method, path, explicit, headers) => {
    if (method === 'GET' || method === 'HEAD' || NO_OP_PATH.test(path)) return null;
    let op = explicit ?? null;
    for (let i = opStack.length - 1; !op && i >= 0; i--) if (!opStack[i].match || opStack[i].match(path)) op = opStack[i];
    if (op) return op.headers();
    const batch = headers?.[BATCH_HEADER];
    return batch ? { [OP_HEADER]: String(batch) } : null;
  };
  const historySubs = new Set();
  const noteHistory = (path, r) => {
    if (!historySubs.size || typeof r?.headers?.get !== 'function') return;
    const raw = r.headers.get(HISTORY_HEADER);
    if (!raw) return;
    let info;
    try { info = JSON.parse(raw); } catch { return; }
    if (!info || typeof info !== 'object') return;
    const m = PRJ_PATH.exec(path);
    let prj = m ? m[1] : null;
    try { if (prj) prj = decodeURIComponent(prj); } catch { }
    for (const f of [...historySubs]) { try { f(prj, info); } catch { } }
  };
  const unreachableSubs = new Set();
  const noteUnreachable = () => { for (const f of [...unreachableSubs]) { try { f(); } catch { } } };
  const req = (method, path, { background = false, quiet = false, ...init } = {}) => {
    const writing = method !== 'GET' && method !== 'HEAD';
    if (writing) writeGen++;
    const counted = !(background || init.onUploadProgress);
    const done = counted ? busy.begin(undefined, method === 'GET' || method === 'HEAD' ? 'read' : 'write') : null;
    let p;
    const authHeader = transport.kind === 'http' ? auth.header() : {};
    const sent = authHeader[AUTH_HEADER] ?? null;
    const idHeader = transport.kind === 'http' && identity ? identity.headers() : null;
    const { op: explicitOp, ...rest } = init;
    const opHead = transport.kind === 'http' ? opHeadersFor(method, path, explicitOp, rest.headers) : null;
    const bgHeader = background && transport.kind === 'http' ? { 'X-OpenKNX-Background': '1' } : null;
    const watch = (pr) => {
      if (transport.kind !== 'http' || quiet || init.keepalive || !unreachableSubs.size) return pr;
      return Promise.resolve(pr).then((r) => { if (isGatewayReply(r)) noteUnreachable(); return r; },
        (e) => { if (e instanceof TypeError && !init.signal?.aborted) noteUnreachable(); throw e; });
    };
    const extra = { ...langHeader, ...authHeader, ...idHeader, ...opHead, ...bgHeader };
    const sentAt = performance.now();
    try {
      if (!langHeader && !sent && !idHeader && !opHead && !bgHeader) p = Promise.resolve(watch(transport.request({ method, path, ...rest })));
      else p = Promise.resolve(watch(transport.request({ method, path, ...rest, headers: { ...extra, ...rest.headers, ...(opHead && rest.headers?.[BATCH_HEADER] && { [BATCH_HEADER]: opHead[OP_HEADER] }) } }))).catch(localizeError);
    } catch (e) { done?.(); throw e; }
    p = p.then(async (r) => {
      if (r?.status === 401 && transport.kind === 'http') await noteAuth(r, sent);
      if (r?.status === 423) noteLocked(path, r, sentAt);
      if (r?.status === 409 && transport.kind === 'http') noteEditLocked(path, r);
      if (transport.kind === 'http') noteHistory(path, r);
      return r;
    });
    if (writing) p = p.finally(() => { writeGen++; });
    if (!counted) return p;
    return p.then((r) => { busy.reached(![502, 503, 504].includes(r.status)); return r; }, (e) => { if (e instanceof TypeError) busy.reached(false); throw e; }).finally(done);
  };
  const blobs = new Map();

  function asset(path) {
    const url = auth.required && transport.kind === 'http' ? null : transport.assetUrl(path);
    if (url != null) return url;
    if (!blobs.has(path)) {
      const p = req('GET', path).then((r) => (r.ok ? r.blob() : null)).then((b) => (b ? URL.createObjectURL(b) : null)).catch(() => null)
        .then((url) => { if (url == null && blobs.get(path) === p) blobs.delete(path); return url; });
      blobs.set(path, p);
    }
    return blobs.get(path);
  }
  const appPath = (kind, pid, appId) => `${kind}/${pid}/${enc(appId)}`;

  const projectBody = (project) => (project === undefined ? undefined : { project: project || null });
  async function call(method, path, body, opts) {
    const init = { ...((opts?.background || opts?.keepalive) && { background: true }), ...(opts?.keepalive && { keepalive: true }), ...(opts?.headers && { headers: opts.headers }), ...(opts?.op && { op: opts.op }), ...(opts?.signal && { signal: opts.signal }) };
    if (body instanceof FormData) init.body = body;
    else if (body !== undefined) { init.headers = { ...init.headers, 'Content-Type': 'application/json' }; init.body = JSON.stringify(body); }
    const r = await req(method, path, init);
    let data = null;
    try { data = await r.json(); } catch { }
    if (!r.ok) throw new ApiError(r.status, (await deviceFailure(path, data)) ?? data?.error ?? t('Server-Antwort {status}', { status: r.status }), data);
    return data;
  }
  const conditional = new Map();
  const recent = new Map();
  const RECENT_MS = 3000;
  let writeGen = 0;
  async function readConditional(path, variant) {
    const hit = conditional.get(path);
    const use = hit && hit.variant === variant;
    const r = await req('GET', path, use ? { headers: { 'If-None-Match': hit.etag } } : {});
    if (r.status === 304 && use) {
      try { await r.arrayBuffer(); } catch { }
      return { text: hit.text, data: JSON.parse(hit.text) };
    }
    let text = '';
    let data = null;
    try { text = await r.text(); data = JSON.parse(text); } catch { }
    if (!r.ok) throw new ApiError(r.status, data?.error ?? t('Server-Antwort {status}', { status: r.status }), data);
    const etag = r.headers?.get?.('ETag');
    if (etag && data !== null) conditional.set(path, { etag, variant, text }); else conditional.delete(path);
    return { text, data };
  }
  async function callConditional(path, variant = '', build = (d) => d, { reuse = false } = {}) {
    const memo = recent.get(path);
    if (memo && (memo.gen !== writeGen || Date.now() - memo.at >= RECENT_MS)) recent.delete(path);
    if (reuse && memo && memo.gen === writeGen && memo.variant === variant && Date.now() - memo.at < RECENT_MS) {
      try { return build(JSON.parse(await memo.text)); } catch { }
    }
    const run = readConditional(path, variant);
    const entry = { gen: writeGen, at: Date.now(), variant, text: run.then((x) => x.text) };
    entry.text.catch(() => {});
    recent.set(path, entry);
    return build((await run).data);
  }
  const releaseBlobs = (prefix) => {
    for (const k of [...blobs.keys()]) {
      if (prefix !== undefined && !k.startsWith(prefix)) continue;
      const p = blobs.get(k);
      blobs.delete(k);
      Promise.resolve(p).then((url) => { if (url) URL.revokeObjectURL(url); }, () => {});
    }
  };
  const shownDevices = async (prj, list) => {
    const arr = Array.isArray(list) ? list : [list];
    if (!arr.some((d) => d && !d.name && d.product?.text)) return list;
    const l = lang();
    try {
      const out = localizeProjectDevices({ devices: arr }, await callConditional(prjPath(prj, '/catalog'), String(l), (d) => localizeCatalog(d, l)), l).devices;
      return Array.isArray(list) ? out : out[0];
    } catch { return list; }
  };
  const deviceFailure = async (path, data) => {
    const prj = path.startsWith('projects/') ? path.slice('projects/'.length).split(/[/?]/)[0] : '';
    if (!prj || typeof data?.text !== 'string' || !data.params || typeof data.params !== 'object') return undefined;
    const refs = Object.keys(data.params).filter((k) => (k.endsWith('Device') || k.endsWith('DeviceLabel')) && typeof data.params[k] === 'string');
    if (!refs.length) return undefined;
    try {
      const all = (await callConditional(prjPath(decodeURIComponent(prj))))?.devices;
      if (!Array.isArray(all)) return undefined;
      const known = refs.map((k) => all.find((d) => d.id === data.params[k])).filter(Boolean);
      const shown = known.length ? await shownDevices(decodeURIComponent(prj), known) : [];
      const params = { ...data.params };
      let changed = false;
      for (const k of refs) {
        const dev = shown.find((d) => d.id === data.params[k]);
        const label = k.endsWith('DeviceLabel');
        const name = dev ? (label ? deviceLabel(dev) : deviceName(dev)) : '';
        if (name) { params[k.slice(0, -(label ? 'DeviceLabel' : 'Device').length)] = name; changed = true; }
      }
      return changed ? t(data.text, params) : undefined;
    } catch { return undefined; }
  };
  const forgetProject = (prj) => {
    for (const k of [...conditional.keys()]) if (k === prjPath(prj) || k.startsWith(prjPath(prj) + '/')) conditional.delete(k);
    for (const k of [...recent.keys()]) if (k === prjPath(prj) || k.startsWith(prjPath(prj) + '/')) recent.delete(k);
    releaseBlobs(prjPath(prj) + '/');
  };
  const putHeaders = (base, from, supersedes) => ({ 'Content-Type': 'application/json', ...(base !== undefined && { 'X-OpenKNX-Base': String(base) }),
    ...(from && { 'X-OpenKNX-From': String(from) }), ...(supersedes?.length && { 'X-OpenKNX-Supersedes': supersedes.join(',') }) });
  const putError = async (r) => {
    let data = null;
    try { data = await r.json(); } catch { }
    return new ApiError(r.status, data?.error ?? t('Server-Antwort {status}', { status: r.status }), data);
  };
  let freshN = 0;
  const freshSeq = () => `${Date.now().toString(36)}${(freshN++).toString(36)}`;
  const stateOf = async (r) => {
    if (r.ok) return r.json();
    if (r.status === 404) return undefined;
    throw await putError(r);
  };
  const prjPath = (prj, rest = '') => `projects/${enc(prj)}${rest}`;
  const langQuery = (l) => (l ? `?lang=${enc(l)}` : '');
  function deviceSource(prj, dev) {
    const base = prjPath(prj);
    const statePath = prjPath(prj, `/devices/${enc(dev)}/state`);
    return {
      kind: 'project', prj, dev,
      model: {
        async get(pid, appId, lang) {
          const r = await req('GET', `${base}/${appPath('model', pid, appId)}?lang=${enc(lang)}`);
          let data;
          try { data = await r.json(); } catch { return { ok: false, status: r.status, data: { error: t('Server-Antwort {status}', { status: r.status }) } }; }
          return { ok: r.ok, status: r.status, data };
        },
      },
      state: {
        async get(_pid, _appId, { fresh = false } = {}) {
          return stateOf(await req('GET', fresh ? `${statePath}?fresh=${freshSeq()}` : statePath, fresh ? { cache: 'no-store' } : {}));
        },
        async put(pid, appId, body, { keepalive = false, base, unlink, op, later, from, supersedes, room } = {}) {
          if (later?.length) {
            const history = later.map(({ op: o, before }) => { const h = o.headers(); return { op: h[OP_HEADER], ...(h[STEP_HEADER] && { step: h[STEP_HEADER] }), before }; });
            const full = JSON.stringify({ ...JSON.parse(body), history });
            const extra = room ? byteLength(full) - byteLength(body) : 0;
            if (room && extra > room.free) op = makeOp(null); else { body = full; if (room) room.free -= extra; }
          }
          const r = await req('PUT', `${statePath}?appId=${enc(appId)}`, { headers: putHeaders(base, from, supersedes), body: unlink ? JSON.stringify({ ...JSON.parse(body), unlink }) : body, keepalive, background: keepalive, ...(op && { op }) });
          if (!r.ok) throw await putError(r);
          return r.json();
        },
      },
      help: {
        async get(pid, appId, lang, ctx) {
          const r = await req('GET', `${base}/${appPath('help', pid, appId)}/${enc(lang)}/${enc(ctx)}`);
          if (r.status === 404) return null;
          if (!r.ok) throw new ApiError(r.status, t('Server-Antwort {status}', { status: r.status }), null);
          return r.json();
        },
      },
      icon: (pid, appId, name, lang) => asset(`${base}/${appPath('icon', pid, appId)}/${enc(name)}${langQuery(lang)}`),
      baggage: (pid, appId, id) => asset(`${base}/${appPath('baggage', pid, appId)}/${enc(id)}`),
    };
  }

  const owned = new Set();
  const ownId = () => { const id = jobIdOf(); owned.add(id); return id; };
  const ackJob = (kind, id) => {
    if (transport.kind !== 'http' || !kind || !id) return;
    try { Promise.resolve(req('POST', `operations/${enc(kind)}/${enc(id)}/ack`, { background: true })).catch(() => { }); } catch { }
  };

  const pollJob = async (jobPath, { onProgress, signal, pollMs = POLL_MS, firstMs = pollMs, first = null, kind = null, id = null } = {}, result) => {
    const emit = (x) => { try { onProgress?.(x); } catch { } };
    const readJson = async (res) => { try { return await res.json(); } catch { return null; } };
    const onAbort = () => { req('DELETE', jobPath).catch(() => { }); };
    if (signal?.aborted) onAbort(); else signal?.addEventListener('abort', onAbort, { once: true });
    try {
      let data = first;
      let failures = 0;
      let firstPoll = true;
      let waitFirst = !!first;
      for (;;) {
        if (data) {
          emit({ step: data.step, state: data.state, cancellable: !!data.cancellable, steps: data.steps ?? {} });
          if (data.state === 'done') {
            const out = await result(data);
            ackJob(kind, id);
            return out;
          }
          if (data.state === 'error' || data.state === 'cancelled') {
            ackJob(kind, id);
            throw new ApiError(data.status ?? 500, data.error ?? t('Server-Antwort {status}', { status: data.status ?? 500 }), { ...data, step: data.step });
          }
        }
        if (waitFirst) await new Promise((resolve) => setTimeout(resolve, firstPoll ? firstMs : pollMs));
        firstPoll = false;
        waitFirst = true;
        let r;
        let next = null;
        try {
          r = await req('GET', jobPath, { background: true });
          next = await readJson(r);
        } catch (e) {
          if (++failures > POLL_RETRIES) throw e;
          continue;
        }
        if (!r.ok) {
          if (r.status === 404 || ++failures > POLL_RETRIES) throw new ApiError(r.status, next?.error ?? t('Server-Antwort {status}', { status: r.status }), next);
          continue;
        }
        if (!next || typeof next !== 'object') {
          if (++failures > POLL_RETRIES) throw new ApiError(r.status, t('Server-Antwort {status}', { status: r.status }), null);
          continue;
        }
        failures = 0;
        data = next;
      }
    } finally {
      signal?.removeEventListener('abort', onAbort);
    }
  };
  const runJob = async (startPath, jobPathOf, body, { onProgress, signal, pollMs = POLL_MS, firstMs = pollMs, kind = null, meta = null } = {}, result) => {
    const http = transport.kind === 'http';
    const sent = kind && http ? { ...body, job: body?.job ?? ownId(), ...(meta && { meta }) } : body;
    const r = await req('POST', startPath, { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(sent) });
    let data = null;
    try { data = await r.json(); } catch { }
    if (r.ok && !data?.id && data?.state === 'ready') return result(data);
    if (!r.ok || !data?.id) throw new ApiError(r.status, data?.error ?? t('Server-Antwort {status}', { status: r.status }), data);
    if (http) owned.add(data.id);
    return pollJob(jobPathOf(data.id), { onProgress, signal, pollMs, firstMs, first: data, kind: http ? kind : null, id: data.id }, result);
  };
  const cancelledCheck = () => new ApiError(409, t('Abgebrochen – die Applikation wurde nicht geprüft.'), { code: 'cancelled', state: 'cancelled' });
  const checkEmitter = (onProgress) => {
    let top = 0;
    return (step, done = null, total = null, pct = checkPct(step, done, total)) => {
      top = Math.max(top, pct);
      try { onProgress?.({ step, done, total, pct: top, cancellable: true }); } catch { }
    };
  };
  const checkPoll = (emit) => ({ step, state, steps }) => {
    if (state === 'done') return emit(step ?? 'paths', null, null, 100);
    if (!step) return emit('compat');
    const x = steps?.[step] ?? {};
    return emit(step, Number.isFinite(x.done) ? x.done : null, Number.isFinite(x.total) ? x.total : null);
  };
  async function checkApplication(prj, dev, { pid, appId, global = false, charset } = {}, { onProgress, signal, pollMs, meta = null } = {}) {
    const emit = checkEmitter(onProgress);
    if (signal?.aborted) throw cancelledCheck();
    const body = { pid, appId, ...(global && { global: true }), ...(charset && { charset }) };
    const D = prjPath(prj, `/devices/${enc(dev)}/application/check`);
    if (transport.kind === 'http') {
      return runJob(`${D}/jobs${langQuery(lang())}`, (id) => `${D}/jobs/${enc(id)}`, body, {
        signal, ...(pollMs !== undefined && { pollMs }), kind: 'appCheck', meta,
        onProgress: checkPoll(emit),
      }, (data) => jobResult(data));
    }
    emit('compat');
    emit('plan');
    const r = await withPageCalcs((b) => call('POST', `${D}${langQuery(lang())}`, b), body, {
      lang: ui, signal, cancelled: cancelledCheck,
      onCalc: (round, { done, total }) => {
        const n = Math.min(round, CHECK_CALC_ROUNDS);
        emit('calc', n, CHECK_CALC_ROUNDS, checkPct('calc', (n - 1) + (total ? done / total : 1), CHECK_CALC_ROUNDS));
      },
    });
    emit('paths', 1, 1, 100);
    return r;
  }
  const applyEmitter = (onProgress) => {
    let top = 0;
    let at = -1;
    return (phase, pct) => {
      const n = APPLY_PHASES.indexOf(phase);
      if (n >= 0 && n <= at) return;
      if (n >= 0) at = n;
      top = Math.max(top, pct);
      try { onProgress?.({ step: 'apply', phase, done: n >= 0 ? n + 1 : null, total: n >= 0 ? APPLY_PHASES.length : null, pct: top, cancellable: false }); } catch { }
    };
  };
  const applyResult = async (prj, r) => (r?.device ? { ...r, device: await shownDevices(prj, r.device) } : r);
  async function changeWithTicket(prj, dev, { ticket, variant } = {}, { onProgress, pollMs, meta = null } = {}) {
    const emit = applyEmitter(onProgress);
    const D = prjPath(prj, `/devices/${enc(dev)}/application`);
    emit(null, 0);
    let r;
    if (transport.kind === 'http') {
      const job = ownId();
      let running = true;
      const wait = pollMs ?? POLL_MS;
      (async () => {
        for (let first = true; running; first = false) {
          await new Promise((resolve) => setTimeout(resolve, first ? Math.min(wait, APPLY_FIRST_POLL_MS) : wait));
          if (!running) return;
          try {
            const res = await req('GET', `${D}/jobs/${enc(job)}`, { background: true });
            const data = res.ok ? await res.json() : null;
            if (running && data?.state === 'running' && APPLY_BANDS[data.step]) emit(data.step, APPLY_BANDS[data.step][0]);
          } catch { }
        }
      })();
      try {
        r = await runJob(`${D}/jobs${langQuery(lang())}`, (id) => `${D}/jobs/${enc(id)}`, { ticket, variant, job }, { ...(pollMs !== undefined && { pollMs }), kind: 'appChange', meta }, (data) => jobResult(data));
      } finally { running = false; }
    } else {
      r = await call('POST', `${D}${langQuery(lang())}`, { ticket, variant });
    }
    emit('done', 100);
    return applyResult(prj, r);
  }
  const jobEnded = (prj) => { for (const f of [...historySubs]) { try { f(prj, {}); } catch { } } };
  const afterJob = (prj, p) => p.finally(() => jobEnded(prj));
  const passwordResult = (data) => ({ encrypted: data.encrypted, locked: data.locked });
  const setPassword = (prj, { password, newPassword } = {}, opts) => afterJob(prj, runJob(prjPath(prj, '/password/jobs'), (id) => prjPath(prj, `/password/jobs/${enc(id)}`),
    { ...(password !== undefined && { password }), ...(newPassword !== undefined && { newPassword }) }, { ...opts, kind: 'password' }, passwordResult));
  const restoreResult = (data) => ({ kind: data.kind, id: data.id });
  const restoreSnapshot = (prj, kind, id, opts) => afterJob(prj, runJob(prjPath(prj, `/snapshots/${enc(kind)}/${enc(id)}/restore/jobs`), (job) => prjPath(prj, `/restore/jobs/${enc(job)}`),
    {}, { ...opts, kind: 'restore' }, restoreResult));

  const upgradeResult = (data) => {
    const { id, state, step, cancellable, steps, ...rest } = data;
    return rest;
  };
  const upgradeRun = (prj, route, opts) => afterJob(prj, runJob(prjPath(prj, route), (id) => prjPath(prj, `/upgrade/jobs/${enc(id)}`), opts?.to !== undefined ? { to: opts.to } : {}, { ...opts, kind: 'upgrade' }, upgradeResult));

  async function fileOf(path, fallbackName) {
    const r = await req('GET', path);
    if (!r.ok) {
      let data = null;
      try { data = await r.json(); } catch { }
      throw new ApiError(r.status, data?.error ?? t('Server-Antwort {status}', { status: r.status }), data);
    }
    return { blob: await r.blob(), name: fileNameFromHeader(r.headers.get('Content-Disposition')) ?? fallbackName };
  }

  const exportResult = (prj, kind) => async (data) => {
    const r = await req('GET', prjPath(prj, `/${kind}/jobs/${enc(data.id)}/file`));
    if (!r.ok) {
      let e = null;
      try { e = await r.json(); } catch { }
      throw new ApiError(r.status, e?.error ?? t('Server-Antwort {status}', { status: r.status }), e);
    }
    return { blob: await r.blob(), name: data.fileName ?? fileNameFromHeader(r.headers.get('Content-Disposition')) ?? `${prj}.knxproj`, report: data.report ?? (kind === 'share' ? {} : []) };
  };
  const onlineIndexResult = (data) => data.result;
  const exportJob = (prj, kind, body, opts) => runJob(prjPath(prj, `/${kind}/jobs`), (id) => prjPath(prj, `/${kind}/jobs/${enc(id)}`), body, { ...opts, kind: 'export' }, exportResult(prj, kind));

  const pathSegmentsOk = (path) => path.split('/').every((x) => {
    if (x === '') return false;
    try { const d = decodeURIComponent(x); return d !== '.' && d !== '..'; } catch { return false; }
  });
  const resume = (entry, { onProgress, signal, pollMs } = {}) => {
    const path = String(entry.path ?? '').replace(/^\/api\//, '');
    if (!path || path.startsWith('/') || /^[A-Za-z][A-Za-z0-9+.-]*:/.test(path) || /[?#\\]/.test(path) || !pathSegmentsOk(path)) {
      return Promise.reject(new ApiError(400, t('Ungültiger Auftragspfad'), { code: 'invalidPath' }));
    }
    const prj = entry.project;
    const o = { onProgress, signal, pollMs, id: entry.id };
    const plain = (kind, result, extra = {}) => pollJob(path, { ...o, ...extra, kind }, result);
    switch (entry.kind) {
      case 'export': return plain('export', exportResult(prj, /(^|\/)share\/jobs\//.test(path) ? 'share' : 'export'));
      case 'password': return afterJob(prj, plain('password', passwordResult));
      case 'restore': return afterJob(prj, plain('restore', restoreResult));
      case 'upgrade': return afterJob(prj, plain('upgrade', upgradeResult));
      case 'appCheck': return plain('appCheck', (data) => jobResult(data), { onProgress: checkPoll(checkEmitter(onProgress)) });
      case 'appChange': {
        const emit = applyEmitter(onProgress);
        emit(null, 0);
        return afterJob(prj, plain('appChange', async (data) => {
          emit('done', 100);
          return applyResult(prj, jobResult(data));
        }, { onProgress: ({ state, step }) => { if (state === 'running' && APPLY_BANDS[step]) emit(step, APPLY_BANDS[step][0]); } }));
      }
      case 'onlineIndex': return plain('onlineIndex', onlineIndexResult);
      default: return pollJob(path, { ...o, id: null }, (data) => jobResult(data));
    }
  };
  const operations = transport.kind !== 'http' ? undefined : {
    list: async () => {
      const r = await req('GET', 'operations', { background: true });
      let data = null;
      try { data = await r.json(); } catch { }
      if (!r.ok || !data) throw new ApiError(r.status, data?.error ?? t('Server-Antwort {status}', { status: r.status }), data);
      return data;
    },
    ack: async (kind, id) => {
      const r = await req('POST', `operations/${enc(kind)}/${enc(id)}/ack`, { background: true });
      if (!r.ok && r.status !== 404) throw new ApiError(r.status, t('Server-Antwort {status}', { status: r.status }), null);
    },
    claim: (id) => (owned.has(id) ? false : (owned.add(id), true)),
    resume,
  };

  return {
    transport: transport.kind,
    operations,
    busy,
    writeGeneration: () => writeGen,
    onLocked(fn) { lockedSubs.add(fn); return () => lockedSubs.delete(fn); },
    onUnreachable(fn) { unreachableSubs.add(fn); return () => unreachableSubs.delete(fn); },
    async probe() {
      if (transport.kind !== 'http') return true;
      try {
        const r = await transport.request({ method: 'GET', path: 'about', cache: 'no-store', signal: typeof AbortSignal.timeout === 'function' ? AbortSignal.timeout(PROBE_TIMEOUT_MS) : undefined });
        return !!r && !isGatewayReply(r);
      } catch { return false; }
    },
    onEditLocked(fn) { editLockedSubs.add(fn); return () => editLockedSubs.delete(fn); },
    identity: transport.kind === 'http' ? identity : null,
    op(info, fn, opts) {
      const op = makeOp(info);
      return fn ? op.run(fn, opts) : op;
    },
    onHistory(fn) { historySubs.add(fn); return () => historySubs.delete(fn); },
    catalog: {
      async list() {
        const r = await req('GET', 'catalog');
        if (!r.ok) {
          let data = null;
          try { data = await r.json(); } catch { }
          throw new ApiError(r.status, data?.error ?? t('Server-Antwort {status}', { status: r.status }), data);
        }
        return localizeCatalog(await r.json(), lang());
      },
      async hardware(pid, appId) {
        try {
          const r = await req('GET', `catalog/${encodeURIComponent(pid)}/hardware?appId=${encodeURIComponent(appId)}`);
          return r.ok ? await r.json() : [];
        } catch { return []; }
      },
      async import(files, { overwrite = false, onProgress, onStatus, signal, pollMs = POLL_MS } = {}) {
        const fd = new FormData();
        for (const f of files) fd.append('file', f);
        if (overwrite) fd.append('overwrite', '1');
        fd.append('async', '1');
        const r = await req('POST', 'catalog', { body: fd, ...(onProgress && { onUploadProgress: onProgress }) });
        let res = await r.json();
        if (Array.isArray(res)) return res;
        const names = files.map((x) => x.name).join(', ');
        const failed = (data, status) => [{ ok: false, file: names, error: data?.error ?? t('Server-Antwort {status}', { status }) }];
        if (!res?.id || !res.state) return failed(res, r.status);
        const jobPath = `catalog/import/jobs/${enc(res.id)}`;
        const onAbort = () => { req('DELETE', jobPath).catch(() => { }); };
        if (signal?.aborted) onAbort(); else signal?.addEventListener('abort', onAbort, { once: true });
        try {
          let failures = 0;
          for (;;) {
            try { onStatus?.(res); } catch { }
            if (res.state === 'done') return Array.isArray(res.results) ? res.results : failed(res, 200);
            if (res.state === 'error' || res.state === 'cancelled') return failed(res, res.status ?? 500);
            await new Promise((resolve) => setTimeout(resolve, pollMs));
            let next = null;
            let rr;
            try { rr = await req('GET', jobPath, { background: true }); next = await rr.json(); } catch (e) {
              if (++failures > POLL_RETRIES) throw e;
              continue;
            }
            if (!rr.ok) {
              if (rr.status === 404 || ++failures > POLL_RETRIES) return failed(next, rr.status);
              continue;
            }
            failures = 0;
            res = next;
          }
        } finally {
          signal?.removeEventListener('abort', onAbort);
        }
      },
      async file(pid) {
        const r = await req('GET', `catalog/${enc(pid)}/file`);
        if (!r.ok) {
          let data = null;
          try { data = await r.json(); } catch { }
          throw new ApiError(r.status, data?.error ?? t('Server-Antwort {status}', { status: r.status }), data);
        }
        return { blob: await r.blob(), name: fileNameFromHeader(r.headers.get('Content-Disposition')) ?? `${pid}.knxprod` };
      },
      async remove(pid) {
        return (await req('DELETE', `catalog/${pid}`)).ok;
      },
    },
    makerIcons: {
      async status() {
        const r = await req('GET', 'maker-icons', { background: true });
        return r.ok ? r.json() : { icons: {} };
      },
      sync: () => call('POST', 'maker-icons/sync'),
      src: (id, stamp) => asset(`maker-icons/${enc(id)}${stamp ? `?v=${enc(stamp)}` : ''}`),
    },
    onlineCatalog: {
      status: (market) => call('GET', `online-catalog${market ? `?market=${enc(market)}` : ''}`),
      refresh: (market, opts) => runJob('online-catalog/refresh/jobs', (id) => `online-catalog/refresh/jobs/${enc(id)}`, { ...(market && { market }) }, { ...opts, kind: 'onlineIndex' }, onlineIndexResult),
      search: (market, q, { lang, limit, manufacturer, app } = {}) => call('GET', `online-catalog/search?${new URLSearchParams({ ...(market && { market }), q: q ?? '', ...(lang && { lang }), ...(limit && { limit: String(limit) }), ...(manufacturer && { manufacturer: String(manufacturer) }), ...(app && { app: String(app) }) })}`),
      async download(market, id, lang, { signal } = {}) {
        const r = await req('POST', 'online-catalog/download', { signal, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...(market && { market }), id, ...(lang && { lang }) }) });
        if (!r.ok) {
          let data = null;
          try { data = await r.json(); } catch { }
          throw new ApiError(r.status, data?.error ?? t('Server-Antwort {status}', { status: r.status }), data);
        }
        return { blob: await r.blob(), name: fileNameFromHeader(r.headers.get('Content-Disposition')) ?? 'produkt.knxprod', lang: r.headers.get('X-OpenKNX-Lang-Used') ?? lang ?? '' };
      },
    },
    openknxCatalog: {
      list: () => call('GET', 'openknx-catalog'),
      refresh: ({ force = false } = {}) => call('POST', 'openknx-catalog/refresh', { force }),
      async download({ key, tag, asset }, { signal } = {}) {
        const r = await req('POST', 'openknx-catalog/download', { signal, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ key, tag, asset }) });
        if (!r.ok) {
          let data = null;
          try { data = await r.json(); } catch { }
          throw new ApiError(r.status, data?.error ?? t('Server-Antwort {status}', { status: r.status }), data);
        }
        return { blob: await r.blob(), name: fileNameFromHeader(r.headers.get('Content-Disposition')) ?? 'OpenKNX.knxprod', warnings: decodeWarnings(r.headers.get('X-OpenKNX-Warnings')) };
      },
    },
    productSearch: {
      status: () => call('GET', 'product-search'),
      check: ({ force = false } = {}) => call('GET', `product-search/check${force ? '?force=1' : ''}`),
      manufacturers: () => call('GET', 'product-search/manufacturers'),
      async search(q, { manufacturer, offset, limit, signal } = {}) {
        const r = await req('GET', `product-search/search?${new URLSearchParams({ q: q ?? '', ...(manufacturer && { manufacturer: String(manufacturer) }), ...(offset && { offset: String(offset) }), ...(limit && { limit: String(limit) }) })}`, { signal });
        let data = null;
        try { data = await r.json(); } catch { }
        if (!r.ok) throw new ApiError(r.status, data?.error ?? t('Server-Antwort {status}', { status: r.status }), data);
        return data;
      },
      async download({ id }, { signal } = {}) {
        const r = await req('POST', 'product-search/download', { signal, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id }) });
        if (!r.ok) {
          let data = null;
          try { data = await r.json(); } catch { }
          throw new ApiError(r.status, data?.error ?? t('Server-Antwort {status}', { status: r.status }), data);
        }
        return { blob: await r.blob(), name: fileNameFromHeader(r.headers.get('Content-Disposition')) ?? 'produkt.knxprod' };
      },
    },
    model: {
      async get(pid, appId, lang) {
        const r = await req('GET', `${appPath('model', pid, appId)}?lang=${enc(lang)}`);
        let data;
        try { data = await r.json(); } catch { return { ok: false, status: r.status, data: { error: t('Server-Antwort {status}', { status: r.status }) } }; }
        return { ok: r.ok, status: r.status, data };
      },
    },
    state: {
      async get(pid, appId, { fresh = false } = {}) {
        return stateOf(await req('GET', fresh ? `${appPath('state', pid, appId)}?fresh=${freshSeq()}` : appPath('state', pid, appId), fresh ? { cache: 'no-store' } : {}));
      },
      async put(pid, appId, body, { keepalive = false, base, from, supersedes } = {}) {
        const r = await req('PUT', appPath('state', pid, appId), { headers: putHeaders(base, from, supersedes), body, keepalive, background: keepalive });
        if (!r.ok) throw await putError(r);
        return r.json();
      },
    },
    help: {
      async get(pid, appId, lang, ctx) {
        const r = await req('GET', `${appPath('help', pid, appId)}/${enc(lang)}/${enc(ctx)}`);
        if (r.status === 404) return null;
        if (!r.ok) throw new ApiError(r.status, t('Server-Antwort {status}', { status: r.status }), null);
        return r.json();
      },
    },
    icon: (pid, appId, name, lang) => asset(`${appPath('icon', pid, appId)}/${enc(name)}${langQuery(lang)}`),
    baggage: (pid, appId, id) => asset(`${appPath('baggage', pid, appId)}/${enc(id)}`),
    storage: {
      async info() {
        return (await req('GET', 'storage')).json();
      },
    },
    data: {
      async wipe() {
        const r = await req('DELETE', 'data');
        releaseBlobs();
        if (!r.ok) throw await putError(r);
      },
    },
    about: (opts) => call('GET', 'about', undefined, opts),
    update: transport.kind === 'http' ? createUpdateClient((method, sub) => req(method, `../../_update${sub}`, { background: true, quiet: true })) : undefined,
    auth: {
      status: async ({ password } = {}) => {
        const s = await call('GET', 'auth', undefined, { background: true, ...(password !== undefined && { headers: auth.headerFor(password) }) });
        if (typeof s?.required === 'boolean') auth.markRequired(s.required);
        return s;
      },
      set: (password) => auth.set(password),
      clear: () => auth.clear(),
      stash: () => auth.stash(),
      restore: () => auth.restore(),
      whenAuthed: () => auth.whenAuthed(),
      onLost: (fn) => auth.onLost(fn),
    },
    async events({ onEvent, signal } = {}) {
      const r = await req('GET', 'events', { background: true, quiet: true, signal });
      if (!r.ok || !r.body) throw new ApiError(r.status, t('Server-Antwort {status}', { status: r.status }), null);
      const reader = r.body.getReader();
      const dec = new TextDecoder();
      let buf = '';
      let type = '';
      let data = [];
      const line = (l) => {
        if (l === '') {
          if (data.length || type) {
            const raw = data.join('\n');
            let val = raw;
            try { val = JSON.parse(raw); } catch { }
            const ev = { type: type || 'message', data: val };
            type = ''; data = [];
            onEvent?.(ev);
          }
          return;
        }
        if (l.startsWith(':')) return;
        const i = l.indexOf(':');
        const field = i < 0 ? l : l.slice(0, i);
        let value = i < 0 ? '' : l.slice(i + 1);
        if (value.startsWith(' ')) value = value.slice(1);
        if (field === 'event') type = value;
        else if (field === 'data') data.push(value);
      };
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          buf += dec.decode(value, { stream: true });
          let m;
          while ((m = /\r\n|\n|\r/.exec(buf))) {
            if (m[0] === '\r' && m.index === buf.length - 1) break;
            const l = buf.slice(0, m.index);
            buf = buf.slice(m.index + m[0].length);
            line(l);
          }
        }
      } finally { try { reader.releaseLock(); } catch { } }
    },
    settings: {
      get: () => call('GET', 'settings'),
      update: (patch) => call('PATCH', 'settings', patch),
    },
    view: {
      get: () => call('GET', 'view', undefined, { background: true }),
      patch: (change, opts) => call('PATCH', 'view', change, { background: true, ...(opts?.keepalive && { keepalive: true }) }),
      adopt: (entries) => call('POST', 'view/adopt', { entries }, { background: true }),
    },
    apduMax: {
      get: () => call('GET', 'apdu-max'),
      set: (apduMax) => call('PUT', 'apdu-max', { apduMax }),
    },
    searchFolders: {
      list: () => call('GET', 'search-folders'),
      create: (data) => call('POST', 'search-folders', data),
      update: (id, data) => call('PUT', `search-folders/${enc(id)}`, data),
      remove: (id) => call('DELETE', `search-folders/${enc(id)}`),
    },
    modelCache: {
      usage: () => call('GET', 'model-cache'),
      clear: () => call('DELETE', 'model-cache'),
    },
    master: {
      list: () => call('GET', 'master'),
      upload: async (file) => { const fd = new FormData(); fd.append('file', file); const r = await call('POST', 'master', fd); return { schema: r.schema, version: r.version, relation: r.relation }; },
      load: async (schema) => { const { schema: s, present, version, size, fetchedAt } = await call('POST', `master/${enc(schema)}/load`); return { schema: s, present, version, size, fetchedAt }; },
      remove: async (schema) => { await call('DELETE', `master/${enc(schema)}`); },
      download: async (schema) => {
        const r = await req('GET', `master/${enc(schema)}`);
        if (!r.ok) { let data = null; try { data = await r.json(); } catch { } throw new ApiError(r.status, data?.error ?? t('Server-Antwort {status}', { status: r.status }), data); }
        return { blob: await r.blob(), name: `knx_master_${schema}.xml` };
      },
    },
    keyring: createKeyringClient({
      call,
      download: async (path, body) => {
        const r = await req('POST', path, { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
        if (!r.ok) {
          let data = null;
          try { data = await r.json(); } catch { }
          throw new ApiError(r.status, data?.error ?? t('Server-Antwort {status}', { status: r.status }), data);
        }
        return { blob: await r.blob(), name: fileNameFromHeader(r.headers.get('Content-Disposition')) ?? 'keyring.knxkeys' };
      },
    }),
    diagnostics: {
      interfaces: () => call('GET', 'diagnostics/interfaces'),
      setProject: (id) => call('PUT', 'diagnostics/project', { id: id || null }, { background: true }),
      state: (project = '') => call('GET', `diagnostics/state${project ? `?project=${encodeURIComponent(project)}` : ''}`, undefined, { background: true }),
      monitor: {
        status: (since = 0, project = '') => call('GET', `diagnostics/monitor?since=${Number(since) || 0}${project ? `&project=${encodeURIComponent(project)}` : ''}`, undefined, { background: true }),
        start: (project) => call('POST', 'diagnostics/monitor/start', projectBody(project)),
        setProject: (project) => call('PUT', 'diagnostics/monitor/project', projectBody(project ?? null)),
        stop: () => call('POST', 'diagnostics/monitor/stop'),
        clear: () => call('POST', 'diagnostics/monitor/clear'),
        setConnection: (key, project = '') => call('PUT', 'diagnostics/monitor/connection', { key, ...(project && { project }) }),
        send: (body) => call('POST', 'diagnostics/monitor/send', body),
      },
      busmonitor: {
        status: (since = 0, project = '') => call('GET', `diagnostics/busmonitor?since=${Number(since) || 0}${project ? `&project=${encodeURIComponent(project)}` : ''}`, undefined, { background: true }),
        start: (project) => call('POST', 'diagnostics/busmonitor/start', projectBody(project)),
        setProject: (project) => call('PUT', 'diagnostics/busmonitor/project', projectBody(project ?? null)),
        stop: () => call('POST', 'diagnostics/busmonitor/stop'),
        clear: () => call('POST', 'diagnostics/busmonitor/clear'),
        setConnection: (key, project = '') => call('PUT', 'diagnostics/busmonitor/connection', { key, ...(project && { project }) }),
      },
      testRuns: {
        start: (project, steps) => call('POST', 'diagnostics/testruns', { project, steps }),
        latest: (project) => call('GET', `diagnostics/testruns?project=${encodeURIComponent(project)}`, undefined, { background: true }),
        get: (run, { since = 0, wait = 0, signal } = {}) => call('GET', `diagnostics/testruns/${encodeURIComponent(run)}?since=${Number(since) || 0}&wait=${Number(wait) || 0}`, undefined, { background: true, ...(signal && { signal }) }),
        cancel: (run) => call('DELETE', `diagnostics/testruns/${encodeURIComponent(run)}`),
      },
      monitorList: () => call('GET', 'diagnostics/monitors', undefined, { background: true }),
      monitors: (id) => {
        const base = `diagnostics/monitors/${encodeURIComponent(id)}`;
        return {
          create: (mode) => call('PUT', base, { mode }),
          remove: () => call('DELETE', base),
          status: (since = 0, project = '') => call('GET', `${base}?since=${Number(since) || 0}${project ? `&project=${encodeURIComponent(project)}` : ''}`, undefined, { background: true }),
          start: (project) => call('POST', `${base}/start`, projectBody(project)),
          setProject: (project) => call('PUT', `${base}/project`, projectBody(project ?? null)),
          stop: () => call('POST', `${base}/stop`),
          clear: () => call('POST', `${base}/clear`),
          setConnection: (key, project = '') => call('PUT', `${base}/connection`, { key, ...(project && { project }) }),
          send: (body) => call('POST', `${base}/send`, body),
        };
      },
      lineScan: {
        start: (line, { details = true, application = true, status = false, apdu = false, project = null, expect = null, page = null } = {}) => call('POST', 'diagnostics/linescan/jobs', { line, details, application, ...(page && { page }), ...(status && { status }), ...(apdu && { apdu }), ...(project && { project }), ...(expect?.length && { expect }) }),
        latest: () => call('GET', 'diagnostics/linescan', undefined, { background: true }),
        get: (id) => call('GET', `diagnostics/linescan/jobs/${encodeURIComponent(id)}`, undefined, { background: true }),
        cancel: (id) => call('DELETE', `diagnostics/linescan/jobs/${encodeURIComponent(id)}`),
        recheck: (address, { project = null } = {}) => call('POST', 'diagnostics/linescan/recheck', { address, ...(project && { project }) }),
        setConnection: (key, project = '') => call('PUT', 'diagnostics/linescan/connection', { key, ...(project && { project }) }),
      },
      progmode: {
        start: ({ project = null } = {}) => call('POST', 'diagnostics/progmode/jobs', { ...(project && { project }) }),
        latest: () => call('GET', 'diagnostics/progmode', undefined, { background: true }),
        get: (id) => call('GET', `diagnostics/progmode/jobs/${encodeURIComponent(id)}`, undefined, { background: true }),
        cancel: (id) => call('DELETE', `diagnostics/progmode/jobs/${encodeURIComponent(id)}`),
        setConnection: (key, project = '') => call('PUT', 'diagnostics/progmode/connection', { key, ...(project && { project }) }),
      },
      device: {
        setConnection: (key, project = '') => call('PUT', 'diagnostics/device/connection', { key, ...(project && { project }) }),
        check: (address, { application = false, project = null, from = null } = {}) => call('POST', 'diagnostics/device/check', { address, ...(application && { application: true }), ...(project && { project }), ...(from && { from }) }),
        readIp: (address, { project = null, from = null } = {}) => call('POST', 'diagnostics/device/ip', { address, ...(project && { project }), ...(from && { from }) }),
        setProgMode: (address, on, { project = null, from = null } = {}) => call('POST', 'diagnostics/device/progmode', { address, on, ...(project && { project }), ...(from && { from }) }),
        blink: {
          start: (address, { project = null, from = null } = {}) => call('POST', 'diagnostics/device/blink/jobs', { address, ...(project && { project }), ...(from && { from }) }),
          latest: () => call('GET', 'diagnostics/device/blink', undefined, { background: true }),
          get: (id) => call('GET', `diagnostics/device/blink/jobs/${encodeURIComponent(id)}`, undefined, { background: true }),
          cancel: (id) => call('DELETE', `diagnostics/device/blink/jobs/${encodeURIComponent(id)}`),
        },
        memory: {
          start: (project, device, { params, from = null, op = null } = {}) => call('POST', 'diagnostics/device/memory/jobs', { project, device, ...(typeof params === 'boolean' && { params }), ...(from && { from }), ...(op && { op }) }),
          latest: () => call('GET', 'diagnostics/device/memory', undefined, { background: true }),
          get: (id) => call('GET', `diagnostics/device/memory/jobs/${encodeURIComponent(id)}`, undefined, { background: true }),
          cancel: (id) => call('DELETE', `diagnostics/device/memory/jobs/${encodeURIComponent(id)}`),
        },
        online: {
          start: (project, device, { mode = 'ConnectionOriented' } = {}) => call('POST', 'diagnostics/device/online/jobs', { project, device, mode }),
          heartbeat: (id) => call('POST', `diagnostics/device/online/jobs/${encodeURIComponent(id)}/heartbeat`, undefined, { background: true }),
          cancel: (id) => call('POST', `diagnostics/device/online/jobs/${encodeURIComponent(id)}/cancel`),
          end: (id) => call('DELETE', `diagnostics/device/online/jobs/${encodeURIComponent(id)}`),
          get: (id) => call('GET', `diagnostics/device/online/jobs/${encodeURIComponent(id)}`, undefined, { background: true }),
          effect: (id, n, wire) => call('POST', `diagnostics/device/online/jobs/${encodeURIComponent(id)}/effects/${n}`, wire, { background: true }),
        },
        info: {
          start: async (project, device, { groups = false, groupsOnly = false, from = null, meta = null } = {}) => {
            const http = transport.kind === 'http';
            const v = await call('POST', 'diagnostics/device/info/jobs', { project, device, ...(groups && { groups: true }), ...(groupsOnly && { groupsOnly: true }), ...(from && { from }), ...(http && { job: ownId(), ...(meta && { meta }) }) });
            if (http && v?.id) owned.add(v.id);
            return v;
          },
          startAt: (address, { project = null, from = null } = {}) => call('POST', 'diagnostics/device/info/jobs', { address, ...(project && { project }), ...(from && { from }) }),
          get: (id) => call('GET', `diagnostics/device/info/jobs/${encodeURIComponent(id)}`, undefined, { background: true }),
          cancel: (id) => call('DELETE', `diagnostics/device/info/jobs/${encodeURIComponent(id)}`),
        },
        program: {
          queue: {
            state: () => call('GET', 'diagnostics/device/program/queue', undefined, { background: true }),
            history: () => call('GET', 'diagnostics/device/program/queue/history', undefined, { background: true }),
            start: (body) => call('POST', 'diagnostics/device/program/queue', body),
            startSymbols: ({ symbols, ...body }) => call('POST', 'diagnostics/device/program/queue/symbols', { ...body, symbols: symbols.map((s) => ({ slot: s.slot, data: bytesToBase64(s.data) })) }),
            cancel: (id) => call('DELETE', `diagnostics/device/program/queue/entries/${enc(id)}`),
            cancelAll: (project) => call('DELETE', `diagnostics/device/program/queue?project=${enc(project)}`),
            answer: (id, yes) => call('POST', `diagnostics/device/program/queue/entries/${enc(id)}/answer`, { answer: yes === true ? 'yes' : 'no' }),
            useSerial: (id, { all = false } = {}) => call('POST', `diagnostics/device/program/queue/entries/${enc(id)}/serial`, { all: all === true }),
            dismiss: (id) => call('POST', `diagnostics/device/program/queue/entries/${enc(id)}/dismiss`),
            clearHistory: ({ project, state, entry }) => call('DELETE', `diagnostics/device/program/queue/history?project=${enc(project)}${state ? `&state=${enc(state)}` : ''}${entry ? `&entry=${enc(entry)}` : ''}`),
          },
          written: (project, device) => call('GET', `diagnostics/device/program/written?project=${encodeURIComponent(project)}&device=${encodeURIComponent(device)}`, undefined, { background: true }),
        },
      },
      telegramLog: {
        status: () => call('GET', 'diagnostics/telegram-log', undefined, { background: true }),
        actions: () => call('GET', 'diagnostics/telegram-log/actions', undefined, { background: true }),
        file: () => fileOf('diagnostics/telegram-log/file', 'telegram.log'),
        actionFile: (id) => fileOf(`diagnostics/telegram-log/actions/${enc(id)}/file`, 'telegram.log'),
      },
      projectConnection: {
        get: (prj) => call('GET', `diagnostics/projects/${enc(prj)}/connection`, undefined, { background: true }),
        set: (prj, key) => call('PUT', `diagnostics/projects/${enc(prj)}/connection`, { key }),
      },
      connections: {
        list: () => call('GET', 'diagnostics/connections'),
        add: (c) => call('POST', 'diagnostics/connections', c),
        update: (id, c) => call('PUT', `diagnostics/connections/${encodeURIComponent(id)}`, c),
        remove: (id) => call('DELETE', `diagnostics/connections/${encodeURIComponent(id)}`),
        test: (c) => call('POST', 'diagnostics/connections/test', c),
      },
      interfaceAddress: {
        read: (key, project = null) => call('GET', `diagnostics/interface-address?key=${encodeURIComponent(key)}${project ? `&project=${encodeURIComponent(project)}` : ''}`),
        write: (body) => call('PUT', 'diagnostics/interface-address', body),
      },
      secureSession: {
        pending: () => call('GET', 'diagnostics/secure-access/session/pending', undefined, { background: true }),
        put: (body) => call('PUT', 'diagnostics/secure-access/session', body),
      },
      cloudToken: {
        set: (prj, serial, token) => call('PUT', `diagnostics/projects/${enc(prj)}/cloud/${enc(serial)}/token`, { token }),
        remove: (prj, serial) => call('DELETE', `diagnostics/projects/${enc(prj)}/cloud/${enc(serial)}/token`),
      },
      routingSecureSession: {
        put: (body) => call('PUT', 'diagnostics/routing-secure/session', body),
        remove: () => call('DELETE', 'diagnostics/routing-secure/session'),
      },
      search: ({ timeoutMs, interfaces, addresses } = {}) => call('POST', 'diagnostics/search', { ...(timeoutMs !== undefined && { timeoutMs }), ...(interfaces && { interfaces }), ...(addresses && { addresses }) }),
    },
    backups: {
      async file(prj, id) {
        const r = await req('GET', `backups/${enc(prj)}/${enc(id)}/file`);
        if (!r.ok) {
          let data = null;
          try { data = await r.json(); } catch { }
          throw new ApiError(r.status, data?.error ?? t('Server-Antwort {status}', { status: r.status }), data);
        }
        return { blob: await r.blob(), name: fileNameFromHeader(r.headers.get('Content-Disposition')) ?? 'sicherung.knxproj' };
      },
      remove: (prj, id) => call('DELETE', `backups/${enc(prj)}/${enc(id)}`),
    },
    projects: {
      list: () => call('GET', 'projects'),
      create: (data) => call('POST', 'projects', data),
      get: async (prj) => {
        const p = await callConditional(prjPath(prj));
        if (!Array.isArray(p?.devices) || !p.devices.some((d) => !d?.name && d?.product?.text)) return p;
        const l = lang();
        try { return localizeProjectDevices(p, await callConditional(prjPath(prj, '/catalog'), String(l), (d) => localizeCatalog(d, l), { reuse: true }), l); } catch { return p; }
      },
      update: (prj, data) => call('PATCH', prjPath(prj), data),
      remove: (prj) => { forgetProject(prj); return call('DELETE', prjPath(prj)); },
      duplicate: (prj, data = {}) => call('POST', prjPath(prj, '/duplicate'), data),
      unlock: (prj, { password } = {}) => call('POST', prjPath(prj, '/unlock'), { password }),
      lock: (prj) => { forgetProject(prj); return call('POST', prjPath(prj, '/lock')); },
      close: async (prj) => { const r = await call('POST', prjPath(prj, '/close')); forgetProject(prj); return r; },
      prepare: (prj, opts) => runJob(prjPath(prj, '/prepare'), (id) => prjPath(prj, `/prepare/jobs/${enc(id)}`), {}, { pollMs: PREPARE_POLL_MS, firstMs: PREPARE_FIRST_POLL_MS, ...opts }, (data) => {
        const { id: _id, cancellable: _c, steps: _s, step: _st, ...rest } = data;
        return rest;
      }),
      editSession: {
        acquire: (prj, { takeover = false } = {}) => call('POST', prjPath(prj, '/edit-session'), { takeover: !!takeover }),
        heartbeat: (prj, { device = null } = {}) => call('POST', prjPath(prj, '/edit-session/heartbeat'), device ? { device } : {}, { background: true }),
        release: (prj, { keepalive = false, close = false } = {}) => call('POST', prjPath(prj, '/edit-session/release'), close ? { close: true } : {}, { background: true, keepalive }),
        status: (prj) => call('GET', prjPath(prj, '/edit-session'), undefined, { background: true }),
      },
      setPassword,
      removePassword: (prj, password, opts) => setPassword(prj, { password }, opts),
      snapshots: (prj) => call('GET', prjPath(prj, '/snapshots')),
      createBackup: (prj, data) => call('POST', prjPath(prj, '/backups'), data),
      removeCheckpoint: (prj, id) => call('DELETE', prjPath(prj, `/checkpoints/${enc(id)}`)),
      restoreSnapshot,
      upgradeSchema: (prj, opts) => upgradeRun(prj, '/upgrade-schema', opts),
      upgradeEts6: (prj, opts) => upgradeRun(prj, '/upgrade-ets6', opts),
      async import(file, { password, mode, target, onProgress, signal, pollMs = POLL_MS, graceMs = POLL_GRACE_MS } = {}) {
        const cancelled = () => new ApiError(0, t('Import abgebrochen – es wurde kein Projekt angelegt.'), { code: 'cancelled' });
        const emit = (x) => { try { onProgress?.(x); } catch { } };
        const size = Number(file?.size) || 0;
        const upload = (done) => ({ upload: { done, total: size } });
        if (signal?.aborted) throw cancelled();
        const fd = new FormData();
        fd.append('file', file);
        if (password) fd.append('password', password);
        if (mode) fd.append('mode', mode);
        if (target) fd.append('target', target);
        emit({ step: 'upload', state: 'running', cancellable: true, steps: upload(0) });
        let r;
        try {
          r = await req('POST', 'projects/import/jobs', { body: fd, signal, ...(onProgress && { onUploadProgress: (x) => emit({ step: 'upload', state: 'running', cancellable: true, steps: upload(Math.round(x * size)) }) }) });
        } catch (e) {
          if (signal?.aborted) throw cancelled();
          throw e;
        }
        const readJson = async (res) => { try { return await res.json(); } catch { return null; } };
        let data = await readJson(r);
        if (!r.ok || !data?.id) throw new ApiError(r.status, data?.error ?? t('Server-Antwort {status}', { status: r.status }), data);
        const jobPath = `projects/import/jobs/${enc(data.id)}`;
        const serverSeen = typeof data.server === 'string' ? data.server : null;
        const onAbort = () => { req('DELETE', jobPath).catch(() => { }); };
        if (signal?.aborted) onAbort(); else signal?.addEventListener('abort', onAbort, { once: true });
        try {
          let failures = 0;
          let troubleSince = 0;
          let polledOk = false;
          const trouble = (e) => { troubleSince ||= Date.now(); failures++; if (Date.now() - troubleSince > graceMs) throw signal?.aborted ? cancelled() : e; };
          for (;;) {
            emit({ step: data.step, state: data.state, cancellable: !!data.cancellable, steps: { ...upload(size), ...data.steps } });
            if (data.state === 'done') return { project: data.project, report: data.report };
            if (data.state === 'error' || data.state === 'cancelled') {
              throw new ApiError(data.status ?? 500, data.error ?? t('Server-Antwort {status}', { status: data.status ?? 500 }), { ...data, step: data.step });
            }
            await new Promise((resolve) => setTimeout(resolve, failures ? Math.min(pollMs * 2 ** Math.min(failures, 10), Math.max(pollMs, POLL_BACKOFF_MS)) : pollMs));
            let next = null;
            try {
              r = await req('GET', jobPath, { background: true });
              next = await readJson(r);
            } catch (e) {
              trouble(e);
              continue;
            }
            if (!r.ok) {
              if (r.status === 404 && serverSeen && typeof next?.server === 'string' && next.server !== serverSeen) {
                throw new ApiError(404, t('Der Server wurde während des Imports neu gestartet – vermutlich reichte der Arbeitsspeicher nicht. Bitte erneut importieren.'), { ...next, restarted: true });
              }
              if (polledOk && (r.status === 401 || r.status === 403)) throw new ApiError(r.status, t('Der Server wurde während des Imports neu gestartet – vermutlich reichte der Arbeitsspeicher nicht. Bitte erneut importieren.'), { ...next, restarted: true });
              if (r.status === 404) throw new ApiError(r.status, next?.error ?? t('Server-Antwort {status}', { status: r.status }), next);
              trouble(new ApiError(r.status, next?.error ?? t('Server-Antwort {status}', { status: r.status }), next));
              continue;
            }
            failures = 0;
            troubleSince = 0;
            polledOk = true;
            data = next;
          }
        } finally {
          signal?.removeEventListener('abort', onAbort);
          if (mode === 'overwrite' && target) jobEnded(target);
        }
      },
      exportKnxproj: (prj, opts) => exportJob(prj, 'export', {}, opts),
      shareKnxproj: (prj, { devices = [], name = '', omitNames = false, renumber = false } = {}, opts) =>
        exportJob(prj, 'share', { devices, name, ...(omitNames && { omitNames: true }), ...(renumber && { renumber: true }) }, opts),
      cover: (prj, tag) => asset(prjPath(prj, `/cover${tag ? `?v=${enc(tag)}` : ''}`)),
      async setCover(prj, blob) {
        const r = await req('PUT', prjPath(prj, '/cover'), { headers: { 'Content-Type': blob?.type || 'application/octet-stream' }, body: blob });
        let data = null;
        try { data = await r.json(); } catch { }
        if (!r.ok) throw new ApiError(r.status, data?.error ?? t('Server-Antwort {status}', { status: r.status }), data);
        return data;
      },
      removeCover: (prj) => call('DELETE', prjPath(prj, '/cover')),
      view: {
        get: (prj) => call('GET', prjPath(prj, '/view'), undefined, { background: true }),
        put: (prj, view, { keepalive = false } = {}) => call('PUT', prjPath(prj, '/view'), view, { background: true, keepalive }),
      },
      catalog: {
        list: (prj) => { const l = lang(); return callConditional(prjPath(prj, '/catalog'), String(l), (d) => localizeCatalog(d, l)); },
        add(prj, { pid, file, appId, item, replace = false }) {
          if (file) {
            const fd = new FormData();
            fd.append('file', file);
            if (replace) fd.append('replace', '1');
            return call('POST', prjPath(prj, '/catalog'), fd);
          }
          return call('POST', prjPath(prj, '/catalog'), { pid, ...(appId && { appId }), ...(item && { item }), ...(replace && { replace: true }) });
        },
        remove: (prj, pid, { batch } = {}) => call('DELETE', prjPath(prj, `/catalog/${enc(pid)}`), undefined, batch ? { headers: { 'X-OpenKNX-Batch': batch } } : undefined),
        hardware: (prj, pid, appId) => call('GET', prjPath(prj, `/catalog/${enc(pid)}/hardware?appId=${encodeURIComponent(appId)}`)),
        cleanup: (prj) => call('POST', prjPath(prj, '/catalog/cleanup')),
        toGlobal: (prj, pid) => call('POST', prjPath(prj, `/catalog/${enc(pid)}/global`)),
      },
      addinData: {
        list: (prj, addinId) => call('GET', prjPath(prj, `/addin-data/${enc(addinId)}`)),
        get: async (prj, addinId, name) => {
          try { return base64ToBytes((await call('GET', prjPath(prj, `/addin-data/${enc(addinId)}/${enc(name)}`))).data); } catch (e) { if (e?.status === 404) return null; throw e; }
        },
        set: (prj, addinId, name, bytes) => call('PUT', prjPath(prj, `/addin-data/${enc(addinId)}/${enc(name)}`), { data: bytesToBase64(bytes) }),
        delete: (prj, addinId, name) => call('DELETE', prjPath(prj, `/addin-data/${enc(addinId)}/${enc(name)}`)),
        batch: (prj, addinId, ops) => call('POST', prjPath(prj, `/addin-data/${enc(addinId)}`), { ops: ops.map((o) => (o.delete === true ? { name: o.name, delete: true } : { name: o.name, data: bytesToBase64(o.data) })) }),
      },
      deviceBus: (() => {
        const bus = (prj, dev, action, body) => call('POST', prjPath(prj, `/devices/${enc(dev)}/device-bus/${action}`), body, { background: true });
        const withData = ({ data, ...rest }) => ({ ...rest, ...(data !== undefined && { hex: bytesToHex(data) }) });
        const func = async (prj, dev, action, sessionId, p) => { const r = await bus(prj, dev, action, { sessionId, ...withData(p) }); return { returnCode: r.returnCode, service: r.service, data: hexToBytes(r.hex ?? '') }; };
        return {
          open: (prj, dev) => bus(prj, dev, 'open', {}),
          propRead: async (prj, dev, sessionId, p) => hexToBytes((await bus(prj, dev, 'prop-read', { sessionId, ...p })).hex),
          propWrite: (prj, dev, sessionId, p) => bus(prj, dev, 'prop-write', { sessionId, ...withData(p) }),
          memRead: async (prj, dev, sessionId, p) => hexToBytes((await bus(prj, dev, 'mem-read', { sessionId, ...p })).hex),
          memWrite: (prj, dev, sessionId, p) => bus(prj, dev, 'mem-write', { sessionId, ...withData(p) }),
          funcCommand: (prj, dev, sessionId, p) => func(prj, dev, 'func-command', sessionId, p),
          funcState: (prj, dev, sessionId, p) => func(prj, dev, 'func-state', sessionId, p),
          authorize: (prj, dev, sessionId, key) => bus(prj, dev, 'authorize', { sessionId, key }),
          deviceDescriptor: (prj, dev, sessionId) => bus(prj, dev, 'device-descriptor', { sessionId }),
          restart: (prj, dev, sessionId) => bus(prj, dev, 'restart', { sessionId }),
          close: (prj, dev, sessionId) => bus(prj, dev, 'close', { sessionId }),
        };
      })(),
      devices: {
        list: async (prj) => shownDevices(prj, await call('GET', prjPath(prj, '/devices'))),
        add: async (prj, data) => shownDevices(prj, await call('POST', prjPath(prj, '/devices'), data)),
        update: async (prj, dev, data) => shownDevices(prj, await call('PATCH', prjPath(prj, `/devices/${enc(dev)}`), data)),
        remove: (prj, dev, { batch } = {}) => call('DELETE', prjPath(prj, `/devices/${enc(dev)}`), undefined, batch ? { headers: { 'X-OpenKNX-Batch': batch } } : undefined),
        addCertificate: (prj, dev, certificate, { takeOver = false } = {}) => call('POST', prjPath(prj, `/devices/${enc(dev)}/certificate`), { certificate, ...(takeOver && { takeOver: true }) }),
        secureImpact: (prj, dev) => call('GET', prjPath(prj, `/devices/${enc(dev)}/secure-impact`)),
        koTree: (prj, dev, lang) => call('GET', prjPath(prj, `/devices/${enc(dev)}/ko-tree${langQuery(lang)}`)),
        passwords: (prj, dev) => call('GET', prjPath(prj, `/devices/${enc(dev)}/passwords`)),
        checkApplication: (prj, dev, body = {}, opts = {}) => checkApplication(prj, dev, body, opts),
        changeWithTicket: (prj, dev, body = {}, opts = {}) => changeWithTicket(prj, dev, body, opts),
        reconstruct: (prj, dev, { image, parts, charset, params }) => call('POST', prjPath(prj, `/devices/${enc(dev)}/reconstruct`), { image, ...(parts && { parts }), ...(charset && { charset }), ...(typeof params === 'boolean' && { params }) }),
        duplicate: async (prj, dev, data = {}) => shownDevices(prj, await call('POST', prjPath(prj, `/devices/${enc(dev)}/duplicate`), data)),
        channels: (prj, dev) => call('GET', prjPath(prj, `/devices/${enc(dev)}/channels`)),
        link: (prj, dev, { com, coms, ga, gas, send, adoptDpt, mixedDpt }) => call('POST', prjPath(prj, `/devices/${enc(dev)}/links`), {
          ...(coms ? { coms } : { com }), ...(gas ? { gas } : { ga }), ...(send !== undefined && { send }), ...(adoptDpt !== undefined && { adoptDpt }), ...(mixedDpt !== undefined && { mixedDpt }),
        }),
        moveLink: (prj, dev, com, ga, { to, adoptDpt, mixedDpt }) => call('PATCH', prjPath(prj, `/devices/${enc(dev)}/links/${enc(com)}/${enc(ga)}`), { to, ...(adoptDpt && { adoptDpt: true }), ...(mixedDpt && { mixedDpt: true }) }),
        batchLinks: (prj, ops, { adoptDpt, mixedDpt } = {}) => call('POST', prjPath(prj, '/links/batch'), { ops, ...(adoptDpt && { adoptDpt: true }), ...(mixedDpt && { mixedDpt: true }) }),
        unlink: (prj, dev, com, ga) => call('DELETE', prjPath(prj, `/devices/${enc(dev)}/links/${enc(com)}${ga === undefined ? '' : `/${enc(ga)}`}`)),
        updateCom: (prj, dev, ref, data) => call('PATCH', prjPath(prj, `/devices/${enc(dev)}/coms/${enc(ref)}`), data),
        undoState: (prj, dev, parts, options) => {
          const o = Array.isArray(options) ? { gas: options } : options ?? {};
          const list = [].concat(parts);
          const path = `/devices/${enc(dev)}/undo-state`;
          const query = `?parts=${enc(list.join(','))}${o.gas?.length ? `&gas=${enc(o.gas.join(','))}` : ''}${o.nodes?.length ? `&nodes=${enc(o.nodes.join(','))}` : ''}`;
          if (query.length <= 1500) return call('GET', prjPath(prj, path + query));
          return call('POST', prjPath(prj, `${path}/read`), { parts: list, ...(o.gas?.length && { gas: o.gas }), ...(o.nodes?.length && { nodes: o.nodes }) });
        },
        restoreUndo: (prj, dev, body) => call('POST', prjPath(prj, `/devices/${enc(dev)}/undo-state`), body),
        updateTunnel: (prj, dev, index, data) => call('PATCH', prjPath(prj, `/devices/${enc(dev)}/tunnels/${enc(index)}`), data),
        updateTunnelGroups: (prj, dev, index, data) => call('PATCH', prjPath(prj, `/devices/${enc(dev)}/tunnels/${enc(index)}/groups`), data),
        async tunnelKeyring(prj, dev, index, password) {
          const r = await req('POST', prjPath(prj, `/devices/${enc(dev)}/tunnels/${enc(index)}/keyring`), { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password }) });
          if (!r.ok) {
            let data = null;
            try { data = await r.json(); } catch { }
            throw new ApiError(r.status, data?.error ?? t('Server-Antwort {status}', { status: r.status }), data);
          }
          return { blob: await r.blob(), name: fileNameFromHeader(r.headers.get('Content-Disposition')) ?? 'schluesselbund.knxkeys' };
        },
        tunnelPassword: (prj, dev, index) => call('GET', prjPath(prj, `/devices/${enc(dev)}/tunnels/${enc(index)}/password`)),
      },
      certificates: (prj) => call('GET', prjPath(prj, '/certificates')),
      attachments: (prj) => call('GET', prjPath(prj, '/attachments')),
      async attachmentFile(prj, name) {
        const r = await req('GET', prjPath(prj, `/attachments/${enc(name)}`));
        if (!r.ok) {
          let data = null;
          try { data = await r.json(); } catch { }
          throw new ApiError(r.status, data?.error ?? t('Server-Antwort {status}', { status: r.status }), data);
        }
        return { blob: await r.blob(), name: fileNameFromHeader(r.headers.get('Content-Disposition')) ?? name };
      },
      addAttachment(prj, file, { overwrite = false } = {}) {
        const fd = new FormData();
        fd.append('file', file, file.name);
        if (overwrite) fd.append('overwrite', '1');
        return call('POST', prjPath(prj, '/attachments'), fd);
      },
      attachmentComment: (prj, name, comment) => call('PATCH', prjPath(prj, `/attachments/${enc(name)}`), { comment }),
      removeAttachment: (prj, name) => call('DELETE', prjPath(prj, `/attachments/${enc(name)}`)),
      addCertificate: (prj, certificate) => call('POST', prjPath(prj, '/certificates'), { certificate }),
      removeCertificate: (prj, serial) => call('DELETE', prjPath(prj, `/certificates/${enc(serial)}`)),
      async exportKeyring(prj, { password, withCertificates = false } = {}) {
        const r = await req('POST', prjPath(prj, '/keyring'), { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password, withCertificates }) });
        if (!r.ok) {
          let data = null;
          try { data = await r.json(); } catch { }
          throw new ApiError(r.status, data?.error ?? t('Server-Antwort {status}', { status: r.status }), data);
        }
        return { blob: await r.blob(), name: fileNameFromHeader(r.headers.get('Content-Disposition')) ?? 'schluesselbund.knxkeys' };
      },
      async importKeyring(prj, file, password) {
        const bytes = new Uint8Array(await file.arrayBuffer());
        let bin = '';
        for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
        return call('POST', prjPath(prj, '/keyring/import'), { file: btoa(bin), password });
      },
      history: {
        list: (prj) => call('GET', prjPath(prj, '/history'), undefined, { background: true }),
        undo: (prj, step) => call('POST', prjPath(prj, '/history/undo'), { step }),
        redo: (prj, step) => call('POST', prjPath(prj, '/history/redo'), { step }),
        goto: (prj, step) => call('POST', prjPath(prj, '/history/goto'), { step: step ?? null }),
      },
      groupAddresses: {
        get: (prj) => call('GET', prjPath(prj, '/group-addresses')),
        setStyle: (prj, style) => call('PUT', prjPath(prj, '/group-addresses/style'), { style }),
        add: (prj, data) => call('POST', prjPath(prj, '/group-addresses'), data),
        update: (prj, id, data) => call('PATCH', prjPath(prj, `/group-addresses/${enc(id)}`), data),
        remove: (prj, id, { batch } = {}) => call('DELETE', prjPath(prj, `/group-addresses/${enc(id)}`), undefined, batch ? { headers: { 'X-OpenKNX-Batch': batch } } : undefined),
        copy: (prj, id, data = {}) => call('POST', prjPath(prj, `/group-addresses/${enc(id)}/copy`), data),
        move: (prj, id, data = {}) => call('POST', prjPath(prj, `/group-addresses/${enc(id)}/move`), data),
        associations: (prj, id) => call('GET', prjPath(prj, `/group-addresses/${enc(id)}/associations`)),
        lengths: (prj, gas) => (gas && !gas.length ? Promise.resolve({}) : call('GET', prjPath(prj, `/group-addresses/lengths${gas ? `?gas=${gas.map(enc).join(',')}` : ''}`))),
        references: (prj, id) => call('GET', prjPath(prj, `/group-addresses/${enc(id)}/references`)),
        referencesMany: (prj, ids) => call('POST', prjPath(prj, '/group-addresses/references'), { ids }),
        importPlan: (prj, parsed) => call('POST', prjPath(prj, '/group-addresses/import/plan'), { parsed }),
        import: (prj, ops, { fileName } = {}) => call('POST', prjPath(prj, '/group-addresses/import'), { ops, ...(fileName && { fileName }) }),
      },
      dpts: (prj) => call('GET', prjPath(prj, '/dpts')),
      lastValues: (prj, since = null, epoch = null, watch = false) => call('GET', prjPath(prj, `/last-values${[since === null ? '' : `since=${Number(since)}&epoch=${encodeURIComponent(epoch ?? '')}`, watch ? 'watch=1' : ''].filter(Boolean).map((x, i) => `${i ? '&' : '?'}${x}`).join('')}`), undefined, { background: true }),
      clearLastValues: (prj) => call('DELETE', prjPath(prj, '/last-values')),
      topology: {
        get: (prj) => call('GET', prjPath(prj, '/topology')),
        addArea: (prj, data = {}) => call('POST', prjPath(prj, '/topology/areas'), data),
        updateArea: (prj, area, data) => call('PATCH', prjPath(prj, `/topology/areas/${enc(area)}`), data),
        removeArea: (prj, area) => call('DELETE', prjPath(prj, `/topology/areas/${enc(area)}`)),
        addLine: (prj, area, data = {}) => call('POST', prjPath(prj, `/topology/areas/${enc(area)}/lines`), data),
        updateLine: (prj, line, data) => call('PATCH', prjPath(prj, `/topology/lines/${enc(line)}`), data),
        removeLine: (prj, line) => call('DELETE', prjPath(prj, `/topology/lines/${enc(line)}`)),
        addSegment: (prj, line, data = {}) => call('POST', prjPath(prj, `/topology/lines/${enc(line)}/segments`), data),
        updateSegment: (prj, line, segment, data) => call('PATCH', prjPath(prj, `/topology/lines/${enc(line)}/segments/${enc(segment)}`), data),
        removeSegment: (prj, line, segment, { devices } = {}) => call('DELETE', prjPath(prj, `/topology/lines/${enc(line)}/segments/${enc(segment)}${devices === undefined ? '' : `?devices=${Number(devices)}`}`)),
      },
      buildings: {
        get: (prj) => call('GET', prjPath(prj, '/buildings')),
        addSpace: (prj, data) => call('POST', prjPath(prj, '/buildings/spaces'), data),
        updateSpace: (prj, id, data) => call('PATCH', prjPath(prj, `/buildings/spaces/${enc(id)}`), data),
        removeSpace: (prj, id) => call('DELETE', prjPath(prj, `/buildings/spaces/${enc(id)}`)),
        copySpace: (prj, id, data = {}) => call('POST', prjPath(prj, `/buildings/spaces/${enc(id)}/copy`), data),
      },
      functions: {
        list: (prj) => call('GET', prjPath(prj, '/functions')),
        get: (prj, id) => call('GET', prjPath(prj, `/functions/${enc(id)}`)),
        add: (prj, space, data) => call('POST', prjPath(prj, `/buildings/spaces/${enc(space)}/functions`), data),
        update: (prj, id, data) => call('PATCH', prjPath(prj, `/functions/${enc(id)}`), data),
        remove: (prj, id) => call('DELETE', prjPath(prj, `/functions/${enc(id)}`)),
        copy: (prj, id, data = {}) => call('POST', prjPath(prj, `/functions/${enc(id)}/copy`), data),
        addGroupAddress: (prj, id, data) => call('POST', prjPath(prj, `/functions/${enc(id)}/group-addresses`), data),
        removeGroupAddress: (prj, id, ga) => call('DELETE', prjPath(prj, `/functions/${enc(id)}/group-addresses/${enc(ga)}`)),
        addChannel: (prj, id, data) => call('POST', prjPath(prj, `/functions/${enc(id)}/channels`), data),
        removeChannel: (prj, id, dev, channel) => call('DELETE', prjPath(prj, `/functions/${enc(id)}/channels/${enc(dev)}/${enc(channel)}`)),
      },
      trades: {
        get: (prj) => call('GET', prjPath(prj, '/trades')),
        getOne: (prj, id) => call('GET', prjPath(prj, `/trades/${enc(id)}`)),
        add: (prj, data = {}) => call('POST', prjPath(prj, '/trades'), data),
        update: (prj, id, data) => call('PATCH', prjPath(prj, `/trades/${enc(id)}`), data),
        remove: (prj, id) => call('DELETE', prjPath(prj, `/trades/${enc(id)}`)),
        copy: (prj, id, data = {}) => call('POST', prjPath(prj, `/trades/${enc(id)}/copy`), data),
        setDevice: (prj, id, dev) => call('PUT', prjPath(prj, `/trades/${enc(id)}/devices/${enc(dev)}`)),
        removeDevice: (prj, id, dev) => call('DELETE', prjPath(prj, `/trades/${enc(id)}/devices/${enc(dev)}`)),
      },
      todos: {
        create: (prj, data) => call('POST', prjPath(prj, '/todos'), data),
        update: (prj, id, data) => call('PATCH', prjPath(prj, `/todos/${enc(id)}`), data),
        remove: (prj, id) => call('DELETE', prjPath(prj, `/todos/${enc(id)}`)),
        restore: (prj, items) => call('POST', prjPath(prj, '/todos/restore'), { items }),
      },
      etsapps: {
        list: (prj) => call('GET', prjPath(prj, '/etsapps')),
        icon: (prj, id) => asset(prjPath(prj, `/etsapps/${enc(id)}/icon`)),
      },
      source: deviceSource,
    },
    stop: () => transport.stop(),
  };
}

export { setImageSrc } from './image-src.js';

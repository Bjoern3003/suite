import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { browserOf } from './trusted-proxy.js';
import { peerAllowed, isLoopbackPeer, addressText } from './peer-filter.js';
import { givenOf, createPasswordGate, refusal } from '../access/password-gate.js';
import { createI18n, N_ } from '../../core/i18n.js';
import { loginPage, LOGIN_CSP } from './login-page.js';
import { GATEWAY_HEADER, forwardedProto } from '../access/gateway.js';
import { startPage, langOfAcceptLanguage, START_PATH, START_FILES } from './start-page.js';
import { errorPage, ERROR_CSP, homeHref } from './error-page.js';
import { ALL_APPS } from './config.js';
import { checkHostAndOrigin } from '../access/host-guard.js';

export const SESSION_COOKIE_PREFIX = 'openknx_suite_session';
export const sessionCookieName = (port) => `${SESSION_COOKIE_PREFIX}_${port}`;
export const SESSION_TTL_MS = 12 * 60 * 60 * 1000;
export const SESSION_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
export const MAX_SESSIONS = 10_000;
export const SESSIONS_PER_ADDRESS = 20;
export const SESSION_WINDOW_MS = 10 * 60 * 1000;
export const HEALTH_PATH = '/_health';
export const HEALTH_CACHE_MS = 1500;
export const AUTH_PATH = '/api/auth';
export const UPDATE_PATH = '/_update';
const UPDATE_ACTIONS = ['download', 'cancel', 'install'];
const NO_INSTALL = { possible: false, state: 'idle', percent: 0, error: null, installing: false };
export const START_CSP = "default-src 'none'; script-src 'self'; connect-src 'self'; style-src 'self'; img-src 'self'; font-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'";
const START_CACHE = 'no-cache';
const NEVER_HOP = new Set(['authorization', 'x-authorization', 'cookie']);
const FROM_BROWSER_DROPPED = new Set([GATEWAY_HEADER, 'x-forwarded-for', 'x-forwarded-host', 'x-forwarded-proto', 'x-forwarded-prefix', 'x-forwarded-port', 'x-forwarded-server', 'x-real-ip', 'forwarded']);
const PLAIN = { 'Content-Type': 'text/plain; charset=utf-8', 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-store' };

const sha = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');
const connectionTokens = (h) => String(h ?? '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
export const newGatewaySecret = () => crypto.randomBytes(32).toString('base64url');
const HANDLER_KEEP = new Set(['host', 'connection', 'content-length', 'content-type', 'transfer-encoding', 'expect', 'upgrade']);

const DISABLED_UPDATE = { enabled: false, channel: '', distribution: '', current: '', latest: null, newer: 0, listUrl: 'https://github.com/OpenKNX/suite/releases', checkedAt: null, checking: false, error: null };
const TOOL_NAMES = ALL_APPS;

const BAD_CHAIN_TEXT = 'Bad Request: invalid X-Forwarded-For from a trusted proxy';
const REFUSED_TEXT = 'Forbidden: your address is not allowed (OPENKNX_ALLOWED_PEERS)';
function reply(res, status, body = '', extra = {}) {
  if (res.headersSent) { res.destroy(); return; }
  res.writeHead(status, { ...PLAIN, ...extra });
  res.end(res.req?.method === 'HEAD' ? undefined : body);
}

const API_PATH = /^\/(?:[a-z]+\/)?api(?:\/|$)/;
export function wantsHtml(req) {
  const p = String(req?.url ?? '').split(/[?#]/)[0].replace(/\/{2,}/g, '/');
  if (API_PATH.test(p) || p === HEALTH_PATH || p === UPDATE_PATH || p.startsWith(`${UPDATE_PATH}/`)) return false;
  const raw = req?.headers?.accept;
  const accept = String(Array.isArray(raw) ? raw.join(',') : raw ?? '').toLowerCase();
  if (accept.trim() === '') return true;
  const types = accept.split(',').map((x) => x.split(';')[0].trim());
  if (types.includes('text/html')) return true;
  if (types.includes('application/json') || types.includes('text/event-stream')) return false;
  return types.some((x) => x === '*/*' || x === 'text/*' || x === 'application/xhtml+xml');
}
function replyError(res, status, plain, extra = {}, opts = {}) {
  const req = res.req;
  if (res.headersSent || !req || !wantsHtml(req)) return reply(res, status, plain, extra);
  let body;
  try { body = errorPage({ status, ...opts, lang: langOfAcceptLanguage(req.headers['accept-language']), home: homeHref(req.url) }); } catch { return reply(res, status, plain, extra); }
  return reply(res, status, body, { 'Content-Type': 'text/html; charset=utf-8', 'Content-Security-Policy': ERROR_CSP, 'Referrer-Policy': 'no-referrer', Vary: 'Accept-Language, Accept', 'Content-Length': String(Buffer.byteLength(body)), ...extra });
}

export function splitSessionCookie(header, name) {
  if (typeof header !== 'string' || header === '') return { token: null, rest: header };
  let token = null;
  const session = (piece) => {
    const eq = piece.indexOf('=');
    const k = (eq >= 0 ? piece.slice(0, eq) : piece).trim();
    if (k === name) { if (eq >= 0) token ??= piece.slice(eq + 1).trim(); return true; }
    return k === SESSION_COOKIE_PREFIX || k.startsWith(`${SESSION_COOKIE_PREFIX}_`);
  };
  const rest = [];
  for (const part of header.split(';')) {
    const pieces = part.split(',');
    const kept = pieces.filter((piece) => !session(piece));
    const p = kept.length === pieces.length ? part.trim() : kept.map((piece) => piece.trim()).filter(Boolean).join(', ');
    if (p) rest.push(p);
  }
  return { token, rest: rest.length ? rest.join('; ') : null };
}

export function requestPath(url) {
  const raw = String(url ?? '');
  if (!raw.startsWith('/')) return null;
  const q = raw.search(/[?#]/);
  const p = q < 0 ? raw : raw.slice(0, q);
  const query = q < 0 ? '' : raw.slice(q).replace(/#.*$/, '');
  for (const seg of p.split('/')) {
    let d = seg;
    try { d = decodeURIComponent(seg); } catch { return null; }
    if (d === '.' || d === '..') return null;
  }
  return { path: p, query };
}

export function rewriteLocation(loc, { prefix }) {
  if (typeof loc !== 'string' || loc === '') return loc;
  if (!loc.startsWith('/') || loc.startsWith('//')) return loc;
  return loc === prefix || loc.startsWith(`${prefix}/`) || loc.startsWith(`${prefix}?`) ? loc : `${prefix}${loc}`;
}

export function createGateway({ apps = [], password = '', loginFirst = false, throttle = true, allowedProxies = [], allowedPeers = null, publicPort = '', startDir = null, versionInfo = null, updateCheck = null, updateInstall = null, allowedHosts = [], now = () => Date.now(), sessionTtlMs = SESSION_TTL_MS, sessionMaxAgeMs = SESSION_MAX_AGE_MS, maxSessions = MAX_SESSIONS, sessionsPerAddress = SESSIONS_PER_ADDRESS, sessionWindowMs = SESSION_WINDOW_MS, healthCacheMs = HEALTH_CACHE_MS, log = () => {} } = {}) {
  const pw = typeof password === 'string' ? password : '';
  const cookieName = publicPort === '' || publicPort === null || publicPort === undefined ? SESSION_COOKIE_PREFIX : sessionCookieName(publicPort);
  apps = apps.map((a) => (typeof a.handler === 'function' && !a.secret ? { ...a, secret: newGatewaySecret() } : a));
  const byName = new Map(apps.map((a) => [a.name, a]));
  loginFirst = Boolean(loginFirst) || apps.some((a) => typeof a.handler === 'function');
  const sessions = new Map();
  const startCache = new Map();
  const streams = new Set();
  const issued = new Map();

  function sessionValid(token) {
    if (!pw || !token) return false;
    const key = sha(token);
    const s = sessions.get(key);
    if (s === undefined) return false;
    const t = now();
    if (t - s.last > sessionTtlMs || t - s.created > sessionMaxAgeMs) { sessions.delete(key); return false; }
    sessions.delete(key); s.last = t; sessions.set(key, s);
    return true;
  }
  function newSession() {
    const t = now();
    for (const [k, s] of sessions) { if (t - s.last > sessionTtlMs) sessions.delete(k); else break; }
    while (sessions.size >= maxSessions) sessions.delete(sessions.keys().next().value);
    const token = crypto.randomBytes(32).toString('base64url');
    sessions.set(sha(token), { created: t, last: t });
    return token;
  }
  function sessionAllowed(address) {
    const t = now();
    const key = address || '';
    for (const [k, list] of issued) { if (t - list[list.length - 1] >= sessionWindowMs) issued.delete(k); else break; }
    const recent = (issued.get(key) ?? []).filter((x) => t - x < sessionWindowMs);
    if (recent.length >= sessionsPerAddress) return false;
    recent.push(t);
    issued.delete(key); issued.set(key, recent);
    while (issued.size > maxSessions) issued.delete(issued.keys().next().value);
    return true;
  }
  const proxies = Array.isArray(allowedProxies) ? allowedProxies : [];
  const clientOf = (req) => browserOf(req.socket?.remoteAddress, req.headers, proxies);
  const cookieOf = (token, https) => `${cookieName}=${token}; HttpOnly; SameSite=Strict; Path=/${https ? '; Secure' : ''}`;

  function invoke(req, res, app, rest, query, client) {
    const proto = (client.trusted ? forwardedProto(req.headers) : '') || (req.socket?.encrypted ? 'https' : 'http');
    const browser = client.address;
    const h = req.headers;
    for (const t of connectionTokens(h.connection)) if (!NEVER_HOP.has(t) && !HANDLER_KEEP.has(t)) delete h[t];
    for (const k of FROM_BROWSER_DROPPED) delete h[k];
    const { token, rest: cookies } = splitSessionCookie(h.cookie, cookieName);
    if (cookies) h.cookie = cookies; else delete h.cookie;
    if (givenOf(h).length === 0 && sessionValid(token)) h.authorization = `Bearer ${encodeURIComponent(pw)}`;
    Object.assign(h, { [GATEWAY_HEADER]: app.secret, 'x-forwarded-for': browser, 'x-forwarded-proto': proto, 'x-forwarded-prefix': app.prefix });
    if (!browser) delete h['x-forwarded-for'];
    const url = `${rest}${query}`;
    req.url = url;
    if (typeof req.originalUrl === 'string') req.originalUrl = url;
    wrapResponse(res, (loc) => rewriteLocation(loc, { prefix: app.prefix }));
    const failed = (e) => {
      log(`Error: gateway: ${app.name}: ${e?.message ?? e}`);
      if (!res.headersSent) replyError(res, 500, 'Internal Server Error');
      else res.destroy();
    };
    try {
      const r = app.handler(req, res);
      if (r && typeof r.then === 'function') r.then(undefined, failed);
    } catch (e) { failed(e); }
  }

  function wrapResponse(res, location) {
    const real = res.writeHead;
    const lowerKey = (o, name) => Object.keys(o).find((k) => k.toLowerCase() === name);
    const pairsOf = (headers) => (Array.isArray(headers[0]) ? headers : headers.flatMap((v, i) => (i % 2 === 0 ? [[v, headers[i + 1]]] : [])));
    res.writeHead = function writeHead(status, msg, headers) {
      if (typeof msg !== 'string') { headers = msg; msg = undefined; }
      if (res.hasHeader('location')) res.setHeader('location', location(String(res.getHeader('location'))));
      let type = '';
      if (Array.isArray(headers)) {
        if (Array.isArray(headers[0])) headers = headers.map(([k, v]) => (String(k).toLowerCase() === 'location' ? [k, location(String(v))] : [k, v]));
        else headers = headers.map((v, i) => (i % 2 === 1 && String(headers[i - 1]).toLowerCase() === 'location' ? location(String(v)) : v));
        type = String(pairsOf(headers).find(([k]) => String(k).toLowerCase() === 'content-type')?.[1] ?? '');
      } else if (headers && typeof headers === 'object') {
        const k = lowerKey(headers, 'location');
        if (k !== undefined) headers = { ...headers, [k]: location(String(headers[k])) };
        const c = lowerKey(headers, 'content-type');
        if (c !== undefined) type = String(headers[c]);
      }
      if (!type) type = String(res.getHeader('content-type') ?? '');
      if (/^text[/]event-stream/i.test(type)) { streams.add(res); res.once('close', () => streams.delete(res)); }
      return msg === undefined ? real.call(res, status, headers) : real.call(res, status, msg, headers);
    };
  }

  const gate = createPasswordGate({ password: pw, now, throttle });
  const LOGIN_PATH = '/_login';
  const LOGIN_BODY_MAX = 4096;
  const authLang = (req) => langOfAcceptLanguage(req.headers['x-openknx-lang'] ?? req.headers['accept-language']);
  const authJson = (req, res, r) => {
    const f = refusal(r);
    const { t } = createI18n(authLang(req));
    const body = JSON.stringify({ error: t(f.text, f.params), code: f.code, ...(f.retryAfter ? { retryAfter: f.retryAfter } : {}) });
    return reply(res, f.status, body, { 'Content-Type': 'application/json; charset=utf-8', ...(f.status === 401 ? { 'WWW-Authenticate': 'Bearer' } : { 'Retry-After': String(f.retryAfter) }) });
  };
  const sendLogin = (req, res, status, { next = '', error = '', params = {}, extra = {} } = {}) => {
    const body = loginPage({ lang: langOfAcceptLanguage(req.headers['accept-language']), action: `${homeHref(req.url)}${LOGIN_PATH.slice(1)}`, next, error, params });
    return reply(res, status, body, { 'Content-Type': 'text/html; charset=utf-8', 'Content-Security-Policy': LOGIN_CSP, 'Referrer-Policy': 'no-referrer', Vary: 'Accept-Language', 'Content-Length': String(Buffer.byteLength(body)), ...extra });
  };
  const safeNext = (n) => {
    const s = String(n ?? '');
    if (s.length > 2048 || !/^[A-Za-z0-9\-._~!$&'()*+,;=:@%/?]*$/.test(s) || s.startsWith('/')) return '';
    return requestPath(`/${s}`) ? s : '';
  };
  const passwordHeaders = (given) => (given ? { authorization: `Bearer ${encodeURIComponent(given)}` } : {});
  function loginPost(req, res, client) {
    if (req.method !== 'POST') return reply(res, 303, '', { Location: './' });
    if (!/^application\/x-www-form-urlencoded\b/i.test(String(req.headers['content-type'] ?? ''))) return replyError(res, 400, 'Bad Request');
    const chunks = [];
    let size = 0;
    let over = false;
    req.on('data', (c) => { if (over) return; size += c.length; if (size > LOGIN_BODY_MAX) { over = true; chunks.length = 0; } else chunks.push(c); });
    req.on('error', () => res.destroy());
    req.on('end', () => {
      try {
        if (over) return replyError(res, 400, 'Bad Request', { Connection: 'close' });
        const form = new URLSearchParams(Buffer.concat(chunks).toString('utf8'));
        const next = safeNext(form.get('next'));
        const r = gate.state(client.address, passwordHeaders(form.get('password') ?? ''));
        if (r.state === 'blocked') { const f = refusal(r); return sendLogin(req, res, 429, { next, error: f.text, params: f.params, extra: { 'Retry-After': String(f.retryAfter) } }); }
        if (r.state !== 'ok') return sendLogin(req, res, 401, { next, error: N_('Falsches Passwort.') });
        if (!sessionAllowed(client.address)) return sendLogin(req, res, 429, { next, error: N_('Zu viele Anmeldungen von dieser Adresse. Bitte später erneut versuchen.') });
        const https = ((client.trusted ? forwardedProto(req.headers) : '') || (req.socket?.encrypted ? 'https' : 'http')) === 'https';
        return reply(res, 303, '', { Location: `./${next}`, 'Set-Cookie': cookieOf(newSession(), https) });
      } catch (e) {
        log(`Error: gateway: ${e?.message ?? e}`);
        return replyError(res, 500, 'Internal Server Error');
      }
    });
  }
  function admitted(req, res, p, query, client) {
    if (!loginFirst || pw === '') return true;
    if (p === HEALTH_PATH || p.startsWith(START_PATH)) return true;
    if (p === LOGIN_PATH) { loginPost(req, res, client); return false; }
    const { token } = splitSessionCookie(req.headers.cookie, cookieName);
    const given = givenOf(req.headers);
    const seg = /^\/([a-z]+)(\/.*)$/.exec(p);
    const authPath = seg && byName.has(seg[1]) && seg[2].replace(/\/{2,}/g, '/') === AUTH_PATH && (req.method === 'GET' || req.method === 'HEAD');
    if (authPath) {
      let ok = sessionValid(token) && given.length === 0;
      const extra = { 'Content-Type': 'application/json; charset=utf-8' };
      if (given.length) {
        const r = gate.state(client.address, req.headers);
        if (r.state === 'blocked') { authJson(req, res, r); return false; }
        ok = r.state === 'ok';
        const https = ((client.trusted ? forwardedProto(req.headers) : '') || (req.socket?.encrypted ? 'https' : 'http')) === 'https';
        if (ok && !sessionValid(token) && sessionAllowed(client.address)) extra['Set-Cookie'] = cookieOf(newSession(), https);
      }
      reply(res, 200, JSON.stringify({ required: true, ok }), extra);
      return false;
    }
    if (given.length) {
      const r = gate.state(client.address, req.headers);
      if (r.state === 'ok') return true;
      authJson(req, res, r);
      return false;
    }
    if (sessionValid(token)) return true;
    if ((req.method === 'GET' || req.method === 'HEAD') && wantsHtml(req)) sendLogin(req, res, 401, { next: safeNext(`${p.slice(1)}${query}`) });
    else authJson(req, res, { state: 'missing' });
    return false;
  }

  const updateState = () => { try { return updateCheck?.state() ?? null; } catch { return null; } };

  function startFile(name) {
    if (!Object.hasOwn(START_FILES, name) || !startDir) return null;
    try {
      const file = path.join(startDir, name);
      const st = fs.statSync(file);
      const key = `${st.mtimeMs}:${st.size}`;
      let hit = startCache.get(name);
      if (!hit || hit.key !== key) {
        const body = fs.readFileSync(file);
        hit = { key, body, etag: `"${crypto.createHash('sha256').update(body).digest('hex').slice(0, 16)}"` };
        startCache.set(name, hit);
      }
      return hit;
    } catch { return null; }
  }

  async function probe(app) {
    if (typeof app.ready !== 'function') return true;
    try { return (await app.ready()) === true; } catch { return false; }
  }
  let healthAt = -Infinity;
  let healthLast = false;
  let healthRunning = null;
  const health = () => {
    if (healthRunning) return healthRunning;
    if (now() - healthAt < healthCacheMs) return Promise.resolve(healthLast);
    healthRunning = Promise.all(apps.map(probe)).then((r) => r.every(Boolean), () => false).then((ok) => { healthLast = ok; healthAt = now(); healthRunning = null; return ok; });
    return healthRunning;
  };

  const refusedAt = new Map();
  const win = { at: -Infinity, lines: 0, more: 0 };
  function logLimited(text, line) {
    const t = now();
    if (t - win.at >= 60_000) {
      if (win.more > 0) log(`Refused: … ${win.more} more refused in the last minute`);
      win.at = t; win.lines = 0; win.more = 0;
    }
    for (const [k, at] of refusedAt) { if (t - at >= 60_000) refusedAt.delete(k); else break; }
    if (refusedAt.has(text)) return;
    if (refusedAt.size >= 1000) { win.more++; return; }
    refusedAt.set(text, t);
    if (win.lines >= 20) { win.more++; return; }
    win.lines++;
    log(line);
  }
  const logRefused = (address, unknown = 'unknown address') => { const text = (addressText(address) ?? unknown).slice(0, 45); logLimited(text, `Refused: address ${text} is not allowed (OPENKNX_ALLOWED_PEERS)`); };
  const logBadChain = (address) => { const text = (addressText(address) ?? 'unknown address').slice(0, 45); logLimited(`bad:${text}`, `Refused: invalid X-Forwarded-For from trusted proxy ${text}`); };
  const ownMachine = (socket) => {
    const r = socket?.remoteAddress;
    if (isLoopbackPeer(r)) return true;
    const a = addressText(r);
    return a !== null && a === addressText(socket?.localAddress);
  };
  const isHealth = (req) => (req.method === 'GET' || req.method === 'HEAD') && String(req.url ?? '').split('?')[0] === HEALTH_PATH;
  function peerStatus(req, given) {
    try {
      const client = given ?? clientOf(req);
      const own = req.socket?.remoteAddress;
      if (client.forwarded && !client.valid) { logBadChain(own); return 400; }
      if (!allowedPeers) return 200;
      if (client.forwarded) {
        if (peerAllowed(client.address, allowedPeers)) return 200;
        logRefused(client.address);
        return 403;
      }
      if (client.trusted) {
        if (isHealth(req) || peerAllowed(own, allowedPeers)) return 200;
        logRefused(own);
        return 403;
      }
      if (ownMachine(req.socket) || peerAllowed(own, allowedPeers)) return 200;
      logRefused(own);
      return 403;
    } catch {
      return 403;
    }
  }
  const refuse = (req, res, status) => {
    if (status === 400) return replyError(res, 400, BAD_CHAIN_TEXT, { Connection: 'close' });
    let address = '';
    try { const c = clientOf(req); address = c.valid ? c.address : ''; } catch { }
    return replyError(res, 403, REFUSED_TEXT, { Connection: 'close' }, { address });
  };
  const socketOk = (socket) => { try { return !allowedPeers || ownMachine(socket) || peerAllowed(socket?.remoteAddress, allowedPeers) || peerAllowed(socket?.remoteAddress, proxies); } catch { return false; } };

  function handle(req, res) {
    try {
      let client = null;
      try { client = clientOf(req); } catch { }
      const status = peerStatus(req, client);
      if (status !== 200) return refuse(req, res, status);
      if (req.httpVersion === '1.1' && !req.headers.host) return replyError(res, 400, 'Bad Request: Host header missing', { Connection: 'close' });
      const target = requestPath(req.url);
      if (!target) return replyError(res, 400, 'Bad Request');
      const { path: p, query } = target;
      if (!admitted(req, res, p, query, client)) return undefined;
      const read = req.method === 'GET' || req.method === 'HEAD';
      const seg = /^\/([a-z]+)(\/.*)?$/.exec(p);
      const app = seg ? byName.get(seg[1]) : undefined;
      if (app && p.startsWith(`${app.prefix}/`)) return invoke(req, res, app, `/${p.slice(app.prefix.length).replace(/^\/+/, '')}`, query, client);
      if (app && p === app.prefix) return reply(res, 301, '', { Location: `${app.name}/${query}` });
      if (seg && !app && TOOL_NAMES.includes(seg[1])) return replyError(res, 404, 'Not Found', {}, { kind: 'tool-off', tool: seg[1] });
      if (p === '/') {
        if (!read) return replyError(res, 405, 'Method Not Allowed', { Allow: 'GET, HEAD' });
        const html = startPage({ apps: apps.map((a) => a.name), about: versionInfo?.(), update: updateState(), lang: langOfAcceptLanguage(req.headers['accept-language']) });
        return reply(res, 200, html, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache', 'Content-Security-Policy': START_CSP, Vary: 'Accept-Language', 'Referrer-Policy': 'no-referrer' });
      }
      if (p.startsWith(START_PATH)) {
        const name = p.slice(START_PATH.length);
        const file = read ? startFile(name) : null;
        if (!read) return replyError(res, 405, 'Method Not Allowed', { Allow: 'GET, HEAD' });
        if (!file) return replyError(res, 404, 'Not Found');
        const { body, etag } = file;
        const given = String(req.headers['if-none-match'] || '').split(',').map((t) => t.trim().replace(/^W\//, ''));
        if (given.includes(etag) || given.includes('*')) return reply(res, 304, '', { ETag: etag, 'Cache-Control': START_CACHE });
        return reply(res, 200, body, { 'Content-Type': START_FILES[name], 'Cache-Control': START_CACHE, ETag: etag, 'Content-Length': String(body.length) });
      }
      if (p === UPDATE_PATH || p === `${UPDATE_PATH}/check` || UPDATE_ACTIONS.some((x) => p === `${UPDATE_PATH}/${x}`)) {
        const sub = p === UPDATE_PATH ? '' : p.slice(UPDATE_PATH.length + 1);
        if (sub ? req.method !== 'POST' : !read) return replyError(res, 405, 'Method Not Allowed', { Allow: sub ? 'POST' : 'GET, HEAD' });
        if (sub && checkHostAndOrigin(req.method, req.headers, allowedHosts, publicPort)) return replyError(res, 403, 'Forbidden');
        const json = (st, code = 200) => reply(res, code, JSON.stringify(st), { 'Content-Type': 'application/json; charset=utf-8' });
        const install = () => { try { return updateInstall?.state() ?? NO_INSTALL; } catch { return NO_INSTALL; } };
        const full = (st) => ({ ...st, install: install() });
        if (UPDATE_ACTIONS.includes(sub)) {
          if (!updateInstall?.possible) return json({ error: 'not-possible' }, 409);
          try { updateInstall[sub](); } catch (e) { return json({ error: String(e?.code ?? 'failed') }, 409); }
          return json(full(updateCheck ? updateCheck.state() : DISABLED_UPDATE));
        }
        if (!updateCheck) return json(full(DISABLED_UPDATE));
        if (!sub) return json(full(updateCheck.state()));
        return Promise.resolve(updateCheck.check({ force: true })).then((st) => json(full(st)), () => json(full(updateCheck.state())));
      }
      if (p === HEALTH_PATH) {
        if (!read) return replyError(res, 405, 'Method Not Allowed', { Allow: 'GET, HEAD' });
        return health().then((ok) => reply(res, ok ? 200 : 503, ok ? 'OK' : 'Service Unavailable'), () => reply(res, 503, 'Service Unavailable'));
      }
      return replyError(res, 404, 'Not Found');
    } catch (e) {
      log(`Error: gateway: ${e?.message ?? e}`);
      return replyError(res, 500, 'Internal Server Error');
    }
  }

  return { handle, refuse, peerStatus, socketOk, health, cookieName, secretOf: (name) => byName.get(name)?.secret ?? null, sessions: { size: () => sessions.size }, endStreams: () => { for (const r of [...streams]) r.destroy(); streams.clear(); }, close: () => {} };
}

export function startGateway({ host = '0.0.0.0', port, fallbackPort = false, ...opts }) {
  let gateway = null;
  const server = http.createServer((req, res) => (gateway ? gateway.handle(req, res) : replyError(res, 503, 'Service Unavailable')));
  server.requireHostHeader = false;
  server.requestTimeout = 0;
  server.on('checkContinue', (req, res) => {
    if (!gateway) return replyError(res, 503, 'Service Unavailable');
    const status = gateway.peerStatus(req);
    if (status !== 200) return gateway.refuse(req, res, status);
    res.writeContinue();
    gateway.handle(req, res);
  });
  server.on('checkExpectation', (req, res) => {
    if (!gateway) return replyError(res, 503, 'Service Unavailable');
    const status = gateway.peerStatus(req);
    if (status !== 200) return gateway.refuse(req, res, status);
    reply(res, 417, 'Expectation Failed', { Connection: 'close' });
  });
  server.on('clientError', (e, socket) => { if (gateway && !gateway.socketOk(socket)) { socket.destroy(); return; } if (socket.writable) socket.end('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n'); else socket.destroy(); });
  const listenOn = (p, h) => new Promise((ok, fail) => {
    server.once('error', fail);
    server.listen(p, h, () => { server.off('error', fail); ok(); });
  });
  return (async () => {
    let fellBack = false;
    try {
      await listenOn(port, host);
    } catch (e) {
      if (!fallbackPort || e?.code !== 'EADDRINUSE') throw e;
      fellBack = true;
      await listenOn(0, '127.0.0.1');
    }
    const bound = server.address().port;
    gateway = createGateway({ ...opts, publicPort: bound });
    server.on('error', (e) => opts.log?.(`Error: gateway: ${e?.message ?? e}`));
    const close = () => new Promise((done) => { server.close(() => done()); server.closeIdleConnections(); gateway.endStreams(); });
    const closeAll = () => { server.closeAllConnections(); gateway.close(); };
    return { server, port: bound, host: fellBack ? '127.0.0.1' : host, fellBack, gateway, close, closeAll };
  })();
}

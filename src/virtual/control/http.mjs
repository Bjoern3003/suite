import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { N_, format, PORTS, DICTS, MASTER_MAX_BYTES } from '../bridge/editor-core.mjs';
import { ConfigError, PlantError } from '../plant/errors.mjs';
import crypto from 'node:crypto';
import { scrubPaths, scrubParams, gatewayHostError, gatewayConfigError, gatewaySecretError, GATEWAY_TRUST_PROXY, GATEWAY_HOST } from '../bridge/server-access.mjs';
import { createVirtualAccess } from './access.mjs';
import { createStatic, DEV_RELOAD_DIRS, DEV_RELOAD_ONLY } from './static.mjs';
import { pageCsp, createBuiltUi, watchDirs } from '../bridge/server-static.mjs';
import { ControlError } from './control.mjs';
import { createDevHash, aboutVersion } from '../bridge/server-static.mjs';
import { fileURLToPath } from 'node:url';
import en from '../i18n/en/virtual.js';

const HOST = '127.0.0.1';
const isLoopback = (h) => h === 'localhost' || h === '::1' || h === '[::1]' || /^127(\.\d{1,3}){3}$/.test(h);
const PAGE_CSP = pageCsp('virtual');
const BODY_LIMIT = 65536;
export const IMPORT_LIMIT = 256 * 1024 * 1024;
export const UI_PORT = PORTS.virtual;

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const EN = { ...DICTS.en, ...en };
const tr = (lang, text, params) => format(lang === 'en' ? EN[text] ?? text : text, params);

function scrubbed(r) {
  const er = r.body.error;
  const reason = er.reason && typeof er.reason === 'object' ? { ...er.reason, params: scrubParams(er.reason.params), msg: scrubPaths(er.reason.msg) } : undefined;
  return { ...r, body: { error: { ...er, params: scrubParams(er.params), msg: scrubPaths(er.msg), ...(reason ? { reason } : {}) } } };
}

function errorBody(e, log) {
  return scrubbed(errorBodyRaw(e, log));
}

function reasonOf(errors) {
  const why = errors.find((x) => x.code);
  return why ? { reason: { code: why.code, text: why.text, params: why.params ?? null, msg: why.msg } } : {};
}

function errorBodyRaw(e, log) {
  if (e instanceof ControlError) return { status: e.status, body: { error: { code: e.code, text: e.text, params: e.params, msg: e.message, ...(e.extra ?? {}) } } };
  if (e?.name === 'KeyringError') return { status: e.status, body: { error: { code: e.code, text: e.text, params: e.params ?? null, msg: e.message, ...(e.field ? { field: e.field } : {}), ...(e.retryAfter ? { retryAfter: e.retryAfter } : {}) } }, ...(e.retryAfter ? { headers: { 'Retry-After': String(e.retryAfter) } } : {}) };
  if (e instanceof ConfigError) return { status: 422, body: { error: { code: 'config', text: N_('Die Prüfung der Eingabe hat Fehler gefunden'), params: null, msg: e.message, errors: e.errors, ...reasonOf(e.errors) } } };
  if (e?.name === 'ProductError') return { status: 422, body: { error: { code: 'product', text: e.text, params: e.params, msg: e.message } } };
  if (e instanceof PlantError) return { status: 409, body: { error: { code: 'conflict', text: e.text, params: e.params, msg: e.message } } };
  log?.(e);
  return { status: 500, body: { error: { code: 'internal', text: N_('Interner Fehler: {reason}'), params: { reason: e?.message ?? String(e) }, msg: e?.message ?? String(e) } } };
}

const rawQuery = (url) => ['1', 'true'].includes(url.searchParams.get('raw'));

async function readJson(req) {
  const chunks = [];
  let size = 0;
  for await (const c of req) {
    size += c.length;
    if (size > BODY_LIMIT) throw new ControlError('tooLarge', N_('Der Inhalt ist zu groß (höchstens {max} Byte)'), { max: BODY_LIMIT }, 413);
    chunks.push(c);
  }
  if (!size) return undefined;
  if (!String(req.headers['content-type'] ?? '').toLowerCase().startsWith('application/json')) throw new ControlError('unsupportedType', N_('Der Inhalt muss als application/json gesendet werden'), null, 415);
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch (e) { throw new ControlError('badJson', N_('Der Inhalt ist kein gültiges JSON: {reason}'), { reason: e.message }); }
}

async function readUpload(req, { limit = IMPORT_LIMIT, named = true } = {}) {
  const type = String(req.headers['content-type'] ?? '').toLowerCase();
  if (!type.startsWith('application/octet-stream')) throw new ControlError('unsupportedType', N_('Die Datei muss als application/octet-stream gesendet werden'), null, 415);
  const declared = req.headers['content-length'] === undefined ? null : Number(req.headers['content-length']);
  if (declared !== null && (!Number.isFinite(declared) || declared > limit)) throw new ControlError('tooLarge', N_('Der Inhalt ist zu groß (höchstens {max} Byte)'), { max: limit }, 413);
  let name = req.headers['x-file-name'];
  if (named) {
    if (typeof name !== 'string' || !name.trim()) throw new ControlError('badRequest', N_('Der Dateiname fehlt (Kopfzeile X-File-Name, URI-kodiert)'));
    try { name = decodeURIComponent(name); } catch { throw new ControlError('badRequest', N_('Der Dateiname in X-File-Name ist nicht URI-kodiert')); }
  }
  const too = () => new ControlError('tooLarge', N_('Der Inhalt ist zu groß (höchstens {max} Byte)'), { max: limit }, 413);
  if (declared !== null && Number.isInteger(declared) && declared > 0) {
    const data = Buffer.from(new SharedArrayBuffer(declared));
    let size = 0;
    for await (const c of req) {
      if (size + c.length > declared) throw too();
      data.set(c, size);
      size += c.length;
    }
    return { data: size === declared ? data : data.subarray(0, size), name };
  }
  const chunks = [];
  let size = 0;
  for await (const c of req) {
    size += c.length;
    if (size > limit) throw too();
    chunks.push(c);
  }
  const data = Buffer.from(new SharedArrayBuffer(size));
  let at = 0;
  for (const c of chunks.splice(0)) { data.set(c, at); at += c.length; }
  return { data, name };
}

function placeholder(lang) {
  const title = 'OpenKNX Virtual';
  const text = tr(lang, N_('Die Oberfläche von OpenKNX Virtual folgt. Die Steuer-API läuft bereits unter /api/.'));
  return `<!doctype html>\n<html lang="${lang}"><head><meta charset="utf-8"><title>${title}</title></head><body><h1>${title}</h1><p>${esc(text)}</p></body></html>\n`;
}

export async function startHttp(control, { port = 0, password = '', throttle = true, now, allowedHosts, bundleMs = 100, maxPending = 10000, heartbeatMs = 20000, timers = { setTimeout, clearTimeout }, staticRoot, uiDir = null, host = HOST, ui = true, log = null, about = null, behindGateway = false, publicPort = '', gatewaySecret = '', insecure = false, dev = false, watchUi = watchDirs, listen = true, passwordByGateway = false } = {}) {
  const devHash = about?.version ? null : createDevHash({ cwd: path.dirname(fileURLToPath(import.meta.url)), live: dev });
  if (behindGateway && listen) {
    if (host !== GATEWAY_HOST) throw new Error(gatewayHostError(host) ?? `Behind the gateway the server listens on ${GATEWAY_HOST} only`);
    const bad = gatewayConfigError({ host, publicPort: publicPort || '', secret: gatewaySecret });
    if (bad) throw new Error(bad);
  } else if (behindGateway) {
    const bad = gatewaySecretError(gatewaySecret);
    if (bad) throw new Error(bad);
  }
  const network = (behindGateway || !isLoopback(host)) && !insecure;
  const access = createVirtualAccess({ password, ...(allowedHosts ? { allowedHosts } : {}), now, throttle, ...(behindGateway ? { trustProxy: GATEWAY_TRUST_PROXY, ...(listen || publicPort ? { ownPort: publicPort } : {}), gatewaySecret, passwordByGateway } : {}) });
  const bootId = crypto.randomUUID();
  const files = uiDir ? createBuiltUi(uiDir) : createStatic(staticRoot ? { root: staticRoot } : undefined);
  const subs = new Set();
  let rev = 0;

  const json = (res, status, body, headers = {}) => {
    const data = Buffer.from(JSON.stringify(body));
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': data.length, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...headers });
    res.end(data);
  };
  const binary = (req, res, { data, name, type = 'application/octet-stream' }) => {
    const safe = String(name).replace(/[^A-Za-z0-9._-]/g, '_');
    res.writeHead(200, { 'Content-Type': type, 'Content-Length': data.length, 'Content-Disposition': `attachment; filename="${safe}"; filename*=UTF-8''${encodeURIComponent(name)}`, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
    res.end(req.method === 'HEAD' ? undefined : data);
  };
  const cached = (req, res, { body, etag }) => {
    const data = Buffer.from(body);
    const same = String(req.headers['if-none-match'] ?? '').split(',').some((t) => t.trim() === etag);
    const headers = { ETag: etag, 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff' };
    if (same) { res.writeHead(304, headers); return res.end(); }
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': data.length, ...headers });
    return res.end(req.method === 'HEAD' ? undefined : data);
  };
  const fail = (res, e) => { const r = errorBody(e, log); json(res, r.status, r.body, r.headers); };

  const offControl = control.onEvent((ev) => { for (const s of subs) s.push(ev); });

  function subscribe(req, res, url) {
    const q = url.searchParams;
    const wanted = q.getAll('line').flatMap((v) => v.split(',')).filter(Boolean);
    const known = control.lineIds();
    for (const l of wanted) if (!known.has(l)) throw new ControlError('notFound', N_('Unbekannte Linie {line}'), { line: l }, 404);
    const kind = q.get('kind') ?? 'all';
    if (kind !== 'all' && kind !== 'group') throw new ControlError('badRequest', N_('„kind“ muss „all“ oder „group“ sein'));
    const sub = { queue: [], keyed: new Map(), pendingTelegrams: 0, dropped: 0, timer: null, packet: 0, lines: wanted.length ? new Set(wanted) : null, group: kind === 'group', telegrams: q.get('telegrams') !== '0', closed: false };

    res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-store', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
    res.write('retry: 2000\n\n');
    const schedule = () => { if (!sub.timer && !sub.closed && sub.queue.length) sub.timer = timers.setTimeout(flush, bundleMs); };
    function flush() {
      sub.timer = null;
      if (sub.closed || !sub.queue.length) return;
      if (res.writableNeedDrain) { res.once('drain', schedule); return; }
      const packet = { seq: ++sub.packet, events: sub.queue.map((x) => x.ev), dropped: sub.dropped };
      sub.queue = []; sub.keyed.clear(); sub.pendingTelegrams = 0; sub.dropped = 0;
      res.write(`id: ${packet.seq}\nevent: batch\ndata: ${JSON.stringify(packet)}\n\n`);
    }
    sub.push = (ev) => {
      if (sub.closed) return;
      if (ev.type === 'telegram') {
        if (!sub.telegrams || (sub.lines && !sub.lines.has(ev.line)) || (sub.group && ev.dstType !== 'group')) return;
        if (sub.pendingTelegrams >= maxPending) { sub.dropped++; return; }
        sub.pendingTelegrams++;
        sub.queue.push({ ev });
      } else {
        const key = ev.type === 'plant' && ev.action === 'products' ? 'products' : ev.type === 'device' ? `device:${ev.key}` : ev.type === 'tunnel' ? `tunnel:${ev.interface}` : ev.type === 'tables' ? `tables:${ev.key}` : ev.type === 'externPort' ? `externPort:${ev.bus}` : null;
        const old = key ? sub.keyed.get(key) : null;
        if (old) old.ev = ev;
        else { const item = { ev }; sub.queue.push(item); if (key) sub.keyed.set(key, item); }
      }
      schedule();
    };
    const beat = setInterval(() => { if (!res.writableNeedDrain) res.write(': keepalive\n\n'); }, heartbeatMs);
    beat.unref();
    sub.close = () => {
      if (sub.closed) return;
      sub.closed = true;
      timers.clearTimeout(sub.timer); clearInterval(beat); subs.delete(sub);
      res.end();
    };
    subs.add(sub);
    req.on('close', sub.close);
    sub.push({ type: 'hello', version: 1, telegramSeq: control.telegramSeq(), boot: bootId, dev: Boolean(dev), rev });
  }

  const num = (v) => (v === null ? undefined : Number(v));
  const routes = [
    ['GET', /^\/api\/snapshot$/, () => control.snapshot()],
    ['GET', /^\/api\/devices$/, () => ({ devices: control.devices() })],
    ['GET', /^\/api\/tunnels$/, () => ({ interfaces: control.tunnels() })],
    ['GET', /^\/api\/knxip-log$/, (ctx) => { const q = ctx.url.searchParams; return control.knxipLog({ router: q.get('router'), since: num(q.get('since')) ?? 0, limit: num(q.get('limit')) }); }],
    ['GET', /^\/api\/products$/, () => control.products()],
    ['POST', /^\/api\/products$/, async (ctx) => { const up = await readUpload(ctx.req); return { status: 201, body: await control.importProduct(up.data, up.name) }; }],
    ['DELETE', /^\/api\/products\/file\/([^/]+)$/, (ctx) => control.removeImported(ctx.arg(1))],
    ['GET', /^\/api\/products\/knxprods\.zip$/, async (ctx) => ({ binary: await control.productsZip({ raw: rawQuery(ctx.url) }) })],
    ['GET', /^\/api\/products\/([^/]+)\/knxprod$/, async (ctx) => ({ binary: await control.productFile(ctx.arg(1), { raw: rawQuery(ctx.url) }) })],
    ['GET', /^\/api\/products\/([^/]+)\/model$/, (ctx) => ({ cached: control.productModel(ctx.arg(1), { lang: ctx.url.searchParams.get('lang') }) })],
    ['GET', /^\/api\/master$/, () => control.masterList()],
    ['POST', /^\/api\/master$/, async (ctx) => control.masterPut((await readUpload(ctx.req, { limit: MASTER_MAX_BYTES, named: false })).data)],
    ['POST', /^\/api\/master\/([^/]+)\/load$/, async (ctx) => control.masterLoad(ctx.arg(1))],
    ['GET', /^\/api\/master\/([^/]+)$/, (ctx) => ({ binary: { ...control.masterRead(ctx.arg(1)), type: 'application/xml' } })],
    ['DELETE', /^\/api\/master\/([^/]+)$/, (ctx) => control.masterRemove(ctx.arg(1))],
    ['GET', /^\/api\/lines$/, (ctx) => { const q = ctx.url.searchParams; const target = { product: q.get('product') ?? undefined, mask: q.get('mask') ?? undefined }; const media = control.mediaOf(target); return { lines: control.lines(target), ...(media ? { media } : {}) }; }],
    ['GET', /^\/api\/telegrams$/, (ctx) => {
      const q = ctx.url.searchParams;
      const lines = q.getAll('line').flatMap((v) => v.split(',')).filter(Boolean);
      return control.telegrams({ line: lines.length ? lines : null, since: num(q.get('since')) ?? 0, limit: num(q.get('limit')), kind: q.get('kind') ?? 'all' });
    }],
    ['GET', /^\/api\/settings$/, () => control.settings()],
    ['PUT', /^\/api\/settings$/, async (ctx) => control.updateSettings(await readJson(ctx.req))],
    ['GET', /^\/api\/enabled$/, () => control.enabled()],
    ['PUT', /^\/api\/enabled$/, async (ctx) => control.setEnabled(await readJson(ctx.req))],
    ['GET', /^\/api\/about$/, () => ({ ...aboutVersion(about?.version, devHash, about?.shownVersion), buildTime: about?.buildTime ?? null, suite: behindGateway === true })],
    ['GET', /^\/api\/network$/, () => control.network()],
    ['GET', /^\/api\/coupling$/, () => control.coupling()],
    ['GET', /^\/api\/send-limit$/, () => control.sendLimit()],
    ['PUT', /^\/api\/send-limit$/, async (ctx) => control.setSendLimit(await readJson(ctx.req))],
    ['GET', /^\/api\/backbone-key$/, () => control.backboneKey()],
    ['POST', /^\/api\/keyring\/unlock$/, async (ctx) => control.unlockKeyring(await readJson(ctx.req))],
    ['POST', /^\/api\/keyring\/lock$/, async (ctx) => { await readJson(ctx.req); return control.lockKeyring(); }],
    ['POST', /^\/api\/devices$/, async (ctx) => { const body = await readJson(ctx.req); return { status: 201, body: { device: await control.addDevice(body) } }; }],
    ['POST', /^\/api\/couplers$/, async (ctx) => { const body = await readJson(ctx.req); return { status: 201, body: { device: await control.addCoupler(body) } }; }],
    ['DELETE', /^\/api\/devices\/([^/]+)$/, (ctx) => control.removeDevice(ctx.arg(1))],
    ['DELETE', /^\/api\/lines\/([^/]+)$/, (ctx) => control.removeLine(ctx.arg(1), { recursive: ['1', 'true'].includes(ctx.url.searchParams.get('recursive')) })],
    ['GET', /^\/api\/devices\/([^/]+)\/tables$/, (ctx) => control.tables(ctx.arg(1))],
    ['GET', /^\/api\/devices\/([^/]+)\/params$/, (ctx) => control.params(ctx.arg(1), { lang: ctx.url.searchParams.get('lang') })],
    ['GET', /^\/api\/devices\/([^/]+)\/model$/, (ctx) => ({ cached: control.deviceModel(ctx.arg(1), { lang: ctx.url.searchParams.get('lang') }) })],
    ['POST', /^\/api\/devices\/([^/]+)\/prog$/, (ctx) => ({ device: control.progButton(ctx.arg(1)) })],
    ['POST', /^\/api\/devices\/([^/]+)\/restart$/, (ctx) => ({ device: control.restart(ctx.arg(1)) })],
    ['POST', /^\/api\/devices\/([^/]+)\/factory$/, async (ctx) => ({ device: await control.factoryReset(ctx.arg(1)) })],
    ['POST', /^\/api\/devices\/([^/]+)\/unload$/, async (ctx) => ({ device: await control.unload(ctx.arg(1)) })],
    ['POST', /^\/api\/unload$/, async (ctx) => { const body = await readJson(ctx.req); return { devices: await control.unloadAll(body?.keys) }; }],
    ['PUT', /^\/api\/devices\/([^/]+)\/ia$/, async (ctx) => { const body = await readJson(ctx.req); return { device: await control.changeIa(ctx.arg(1), body?.ia) }; }],
    ['PUT', /^\/api\/devices\/([^/]+)\/serial$/, async (ctx) => { const body = await readJson(ctx.req); return { device: await control.changeSerial(ctx.arg(1), body?.serial) }; }],
    ['PUT', /^\/api\/devices\/([^/]+)\/fdsk$/, async (ctx) => { const body = await readJson(ctx.req); return { device: await control.changeFdsk(ctx.arg(1), body?.fdsk) }; }],
    ['GET', /^\/api\/suggestion$/, (ctx) => { const q = ctx.url.searchParams; return control.suggestion({ line: q.get('line') ?? undefined, ia: q.get('ia') ?? undefined, serial: q.get('serial') ?? undefined, product: q.get('product') ?? undefined, mask: q.get('mask') ?? undefined, style: q.get('style') ?? undefined }); }],
    ['PUT', /^\/api\/devices\/([^/]+)\/max-apdu$/, async (ctx) => { const body = await readJson(ctx.req); return { device: await control.changeMaxApdu(ctx.arg(1), body) }; }],
    ['PUT', /^\/api\/devices\/([^/]+)\/faults$/, async (ctx) => { const body = await readJson(ctx.req); return { device: await control.changeFaults(ctx.arg(1), body) }; }],
    ['POST', /^\/api\/devices\/([^/]+)\/move$/, async (ctx) => { const body = await readJson(ctx.req); return { device: await control.move(ctx.arg(1), body) }; }],
    ['POST', /^\/api\/devices\/([^/]+)\/power$/, async (ctx) => { const body = await readJson(ctx.req); return { device: control.power(ctx.arg(1), body?.on) }; }],
    ['GET', /^\/api\/extern-ports$/, () => control.externPorts()],
    ['PUT', /^\/api\/extern-ports\/([^/]+)$/, async (ctx) => { const body = await readJson(ctx.req); return { externPort: await control.setExternPort(ctx.arg(1), body) }; }],
    ['DELETE', /^\/api\/extern-ports\/([^/]+)$/, (ctx) => control.removeExternPort(ctx.arg(1))],
  ];

  async function api(req, res, url) {
    if (req.method === 'GET' && url.pathname === '/api/events') return subscribe(req, res, url);
    const matching = routes.map(([method, re, fn]) => ({ method, m: re.exec(url.pathname), fn })).filter((r) => r.m);
    if (!matching.length) throw new ControlError('notFound', N_('Unbekannte Adresse {path}'), { path: url.pathname }, 404);
    const route = matching.find((r) => r.method === req.method) ?? (req.method === 'HEAD' ? matching.find((r) => r.method === 'GET') : null);
    if (!route) {
      const allow = [...new Set(matching.map((r) => r.method))].join(', ');
      const e = new ControlError('methodNotAllowed', N_('Die Methode {method} gilt hier nicht (erlaubt: {allow})'), { method: req.method, allow }, 405);
      return json(res, 405, { error: { code: e.code, text: e.text, params: e.params, msg: e.message } }, { Allow: allow });
    }
    const out = await route.fn({ req, url, arg: (i) => decodeURIComponent(route.m[i]) });
    if (out?.binary) return binary(req, res, out.binary);
    if (out?.cached) return cached(req, res, out.cached);
    if (out && out.body !== undefined && out.status) return json(res, out.status, out.body);
    return json(res, 200, out ?? { ok: true });
  }

  async function handle(req, res) {
    const refused = access.check(req);
    if (refused?.auth) return json(res, 200, refused.auth);
    const url = new URL(req.url, `http://${HOST}`);
    const isApi = url.pathname === '/api' || url.pathname.startsWith('/api/');
    if (refused?.status === 403) {
      if (isApi) return json(res, 403, { error: { code: 'forbidden' } });
      res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
      return res.end('Forbidden');
    }
    if (refused) {
      const params = refused.params ?? null;
      return json(res, refused.status, { error: { code: refused.code, text: refused.text, params, msg: format(refused.text, params) } }, refused.retryAfter ? { 'Retry-After': String(refused.retryAfter) } : {});
    }
    if (network && !access.required && isApi && !((req.method === 'GET' || req.method === 'HEAD') && url.pathname === '/api/about')) {
      const text = N_('Ohne Passwort im Netzbetrieb nicht erlaubt: Zugriff auf OpenKNX Virtual. Bitte OPENKNX_PASSWORD setzen.');
      return json(res, 403, { error: { code: 'noPassword', text, params: null, msg: format(text, null) } });
    }
    try {
      if (isApi) return await api(req, res, url);
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        res.writeHead(405, { Allow: 'GET, HEAD', 'Content-Type': 'text/plain; charset=utf-8' });
        return res.end('Method Not Allowed');
      }
      if (ui && (url.pathname === '/' || url.pathname === '/index.html')) res.setHeader('Content-Security-Policy', PAGE_CSP);
      if ((url.pathname === '/' || url.pathname === '/index.html') && ui && uiDir) { if (files.serve(req, res, '/')) return undefined; }
      if ((url.pathname === '/' || url.pathname === '/index.html') && ui) {
        const index = path.join(files.root, 'src', 'virtual', 'ui', 'index.html');
        if (fs.existsSync(index)) { if (files.serve(req, res, '/src/virtual/ui/index.html')) return undefined; }
        const lang = /^\s*en\b/i.test(String(req.headers['accept-language'] ?? '')) ? 'en' : 'de';
        const html = Buffer.from(placeholder(lang));
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Content-Length': html.length, 'Cache-Control': 'no-store' });
        return res.end(req.method === 'HEAD' ? undefined : html);
      }
      if (ui && !uiDir && url.pathname !== '/' && url.pathname !== '/index.html' && files.resolve(url.pathname)?.file === files.resolve('/src/virtual/ui/index.html')?.file) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); return res.end('Not Found'); }
      if (ui && files.serve(req, res, url.pathname)) return undefined;
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      return res.end('Not Found');
    } catch (e) {
      if (res.headersSent) return res.end();
      return fail(res, e);
    }
  }

  const handler = (req, res) => { handle(req, res).catch((e) => { try { if (!res.headersSent) fail(res, e); else res.end(); } catch { } }); };
  const server = listen ? http.createServer(handler) : null;
  if (server) {
    await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(port, host, () => { server.off('error', reject); resolve(); });
    });
  }
  const bound = server ? server.address().port : null;
  const url = server ? `http://${isLoopback(host) ? host : '127.0.0.1'}:${bound}/` : null;

  let uiWatch = null;
  if (dev && ui && !uiDir && !staticRoot) {
    uiWatch = watchUi({ root: files.root, dirs: DEV_RELOAD_DIRS, only: DEV_RELOAD_ONLY, send: (type) => { if (type === 'reload') rev++; for (const s of subs) s.push({ type }); }, log: (text) => log?.(text) });
  }

  return {
    host, port: bound, url, passwordRequired: access.required, access, server,
    handler: server ? null : handler,
    async close() {
      uiWatch?.close();
      offControl();
      for (const s of [...subs]) s.close();
      if (server) await new Promise((resolve) => { server.close(() => resolve()); server.closeAllConnections(); });
    },
  };
}

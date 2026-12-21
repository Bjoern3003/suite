import https from 'node:https';
import { createHash, randomBytes } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { lookupCloudAddress } from './cloud-address.js';
import { cloudAuthorization, cloudBearer } from './cloud-auth.js';
import { OP, buildClose, buildFrame, createFrameReader } from './websocket-frames.js';
import { BusError } from './bus-util.js';

const SUBPROTOCOL = 'netip.knx.org';
const GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
const STATUS_CODE = { 401: 'cloudLogin', 404: 'cloudAbsent', 403: 'cloudToken', 503: 'cloudLimit', 504: 'cloudOffline' };

function upgradeValid(headers, key) {
  const accept = createHash('sha1').update(key + GUID).digest('base64');
  const protocol = headers['sec-websocket-protocol'];
  return String(headers.upgrade ?? '').toLowerCase() === 'websocket' && headers['sec-websocket-accept'] === accept
    && !headers['sec-websocket-extensions'] && (protocol === undefined || protocol === SUBPROTOCOL);
}

function openSocket({ serial, toolKey, token, onReject, request, now, onFail }) {
  const out = new EventEmitter();
  const abort = new AbortController();
  let raw = null;
  let over = false;
  const close = () => { if (over) return; over = true; abort.abort(); raw?.destroy(); out.emit('close'); };
  const fail = (code, detail = '') => { if (over) return; const e = new BusError(code, detail); onFail(e); out.emit('error', e); close(); };

  function upgraded(res, sock, head, key) {
    if (over) { sock.destroy(); return; }
    sock.on('error', () => close());
    if (!upgradeValid(res.headers, key)) { sock.destroy(); fail('cloudHttp', 'websocket'); return; }
    raw = sock;
    sock.setTimeout(0);
    const closing = (code) => { raw.end(buildClose(code)); setImmediate(close); };
    const feed = createFrameReader({
      onMessage: (data) => { if (!over) out.emit('data', data); },
      onPing: (data) => { if (!over) raw.write(buildFrame(OP.PONG, data)); },
      onClose: () => closing(1000),
    });
    const read = (data) => { const bad = feed(data); if (bad) closing(bad); };
    sock.on('data', read);
    sock.on('end', close);
    sock.on('close', close);
    out.localAddress = sock.localAddress;
    out.localPort = sock.localPort;
    out.emit('connect');
    if (head?.length) read(head);
  }

  async function open() {
    let url;
    try { url = await lookupCloudAddress({ serial, request, signal: abort.signal }); } catch (e) { fail('cloudAddress', e.message); return; }
    if (over) return;
    url = new URL('connect', url);
    url.searchParams.set('c', serial);
    const key = randomBytes(16).toString('base64');
    const req = request(url, {
      agent: false, signal: abort.signal,
      headers: { Authorization: token ? cloudBearer(token) : cloudAuthorization(toolKey, now()), Connection: 'Upgrade', Upgrade: 'websocket', 'Sec-WebSocket-Version': '13', 'Sec-WebSocket-Key': key, 'Sec-WebSocket-Protocol': SUBPROTOCOL },
    });
    req.on('error', (e) => fail('connect', e?.code ?? 'error'));
    req.on('response', (res) => {
      res.on('error', () => {});
      if (token && res.statusCode === 404) { onReject?.(); fail('cloudTokenRejected', 'HTTP 404'); } else fail(STATUS_CODE[res.statusCode] ?? 'cloudHttp', `HTTP ${res.statusCode}`);
      req.destroy();
    });
    req.on('upgrade', (res, sock, head) => upgraded(res, sock, head, key));
    req.end();
  }

  out.write = (data, cb) => {
    if (over || !raw) { cb?.(new Error('closed')); return false; }
    return raw.write(buildFrame(OP.BINARY, data), cb);
  };
  out.end = () => { if (!over && raw) raw.end(buildClose()); };
  out.destroy = () => close();
  out.setNoDelay = (on) => raw?.setNoDelay(on);
  open().catch((e) => fail('connect', e?.code ?? 'error'));
  return out;
}

export function createCloudConnect({ toolKey, tokens = null, request = (url, options) => https.request(url, options), now = Date.now }) {
  return (tg) => {
    const token = tokens?.get(tg.serial) ?? null;
    let key = null;
    if (!token) {
      try { key = toolKey(tg.project, tg.serial); } catch { }
      if (!key) throw new BusError('cloudKey');
    }
    let error = null;
    let sock = null;
    const stop = () => sock?.destroy();
    tg.signal?.addEventListener('abort', stop, { once: true });
    return {
      createConnection: () => { sock = openSocket({ serial: tg.serial, toolKey: key, token, onReject: () => tokens.discard(tg.serial, token), request, now, onFail: (e) => { error = e; } }); return sock; },
      established: () => tg.signal?.removeEventListener('abort', stop),
      error: () => error,
    };
  };
}

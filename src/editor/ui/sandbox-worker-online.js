import { buildWorkerSource } from '../../shared/platform/sandbox-worker.js';
import { MAX_TEXT_LENGTH } from '../../shared/core/calc/script-write.js';

const PRE = `
  var XHR = G.XMLHttpRequest, XP = XHR.prototype;
  var xOpen = XP.open, xSend = XP.send, xStatus = gopd(XP, 'status').get, xText = gopd(XP, 'responseText').get;
  var jParse = JSON.parse, Num = Number, DateC = Date, nowFn = Date.now, sSlice = String.prototype.slice;`;

const API = `
  var cfgSet = false, scriptLoaded = false, epC = '', tokC = '', langC = 'de';
  var writeNo = 0, broken = false;
  var progText = null, progVal = null, progDirty = false, progLast = 0;
  function flushProgress(force) {
    if (!progDirty) return;
    var now = apply(nowFn, DateC, []);
    if (!force && now - progLast < 50) return;
    progLast = now; progDirty = false;
    send({ type: 'progress', text: progText, value: progVal });
  }
  function uint(v, max, name) {
    var n = Num(v);
    if (!((n % 1) === 0) || n < 0 || n > max) fail('args', name, 'Ungültige Argumente für ' + name + '()');
    return n;
  }
  function bytesJson(b, name) {
    var s = '[';
    if (b !== undefined && b !== null) {
      var len = Num(b.length);
      if (!((len % 1) === 0) || len < 0 || len > 1024) fail('args', name, 'Ungültige Argumente für ' + name + '()');
      for (var i = 0; i < len; i++) s += (i ? ',' : '') + Str(uint(b[i], 255, name));
    }
    return s + ']';
  }
  function rpc(op, args) {
    if (broken) fail('ended', '', 'Die Online-Sitzung wurde beendet');
    flushProgress(false);
    var body = tokC + '\\n{"op":"' + op + '","args":' + args + ',"lang":"' + langC + '"}';
    var st = 0, tx = '';
    try {
      var x = new XHR();
      apply(xOpen, x, ['POST', epC, false]);
      apply(xSend, x, [body]);
      st = apply(xStatus, x, []);
      tx = apply(xText, x, []);
      x = null;
    } catch (e) { st = 0; }
    if (st === 0 || st === 401 || st === 410) fail('ended', '', 'Die Online-Sitzung wurde beendet');
    var r = null;
    try { r = apply(jParse, null, [tx]); } catch (e) { r = null; }
    if (typeof r !== 'object' || r === null) fail('reply', '', 'Ungültige Antwort der Online-Sitzung');
    if (st !== 200 || r.ok !== true) {
      var msg = apply(hasOwn, r, ['message']) && typeof r.message === 'string' ? apply(sSlice, r.message, [0, 300]) : '';
      throw new Err(msg ? msg : 'HTTP ' + Str(st));
    }
    return r;
  }
  function apduOf(r) {
    var n = Num(r.maxApdu);
    if (!((n % 1) === 0) || n < 0 || n > 65535) fail('reply', '', 'Ungültige Antwort der Online-Sitzung');
    return n;
  }
  function listOf(w, k, vals) {
    var src = apply(hasOwn, w, [k]) ? w[k] : null, out = [];
    if (typeof src !== 'object' || src === null || !apply(hasOwn, src, ['length'])) fail('reply', '', 'Ungültige Antwort der Online-Sitzung');
    var len = Num(src.length);
    if (!((len % 1) === 0) || len < 0 || len > 1000000) fail('reply', '', 'Ungültige Antwort der Online-Sitzung');
    for (var i = 0; i < len; i++) {
      var v = apply(hasOwn, src, [i]) ? src[i] : null;
      if (!(typeof v === 'string' && v.length <= ${MAX_TEXT_LENGTH}) && !(vals && typeof v === 'number')) fail('reply', '', 'Ungültige Antwort der Online-Sitzung');
      add(out, v);
    }
    return out;
  }
  function effectOf(ref, v, x) {
    if (broken) fail('ended', '', 'Die Online-Sitzung wurde beendet');
    var n = ++writeNo;
    send({ type: 'write', n: n, ref: ref, v: v, x: x });
    var done = false;
    try {
      var r = rpc('writeEffect', '[' + Str(n) + ']'), w = apply(hasOwn, r, ['effect']) ? r.effect : null;
      if (typeof w !== 'object' || w === null) fail('reply', '', 'Ungültige Antwort der Online-Sitzung');
      var e = apply(hasOwn, w, ['e']) ? w.e : null, out = create(null);
      if (e !== null && typeof e !== 'string') fail('reply', '', 'Ungültige Antwort der Online-Sitzung');
      out.e = e === null ? null : apply(sSlice, e, [0, 1000]);
      out.c = listOf(w, 'c', false); out.n = listOf(w, 'n', true); out.on = listOf(w, 'on', false); out.off = listOf(w, 'off', false);
      if (out.c.length !== out.n.length) fail('reply', '', 'Ungültige Antwort der Online-Sitzung');
      done = true;
      return out;
    } finally { if (!done) broken = true; }
  }
  function fnProp(op, obj, pid, bytes) {
    var r = rpc(op, '[' + uint(obj, 65535, op) + ',' + uint(pid, 65535, op) + ',' + bytesJson(bytes, op) + ']');
    var src = r.bytes, out = [];
    if (typeof src !== 'object' || src === null) fail('reply', '', 'Ungültige Antwort der Online-Sitzung');
    var len = Num(src.length);
    if (!((len % 1) === 0) || len < 0 || len > 1024) fail('reply', '', 'Ungültige Antwort der Online-Sitzung');
    for (var i = 0; i < len; i++) {
      var b = src[i];
      if (typeof b !== 'number' || !((b % 1) === 0) || b < 0 || b > 255) fail('reply', '', 'Ungültige Antwort der Online-Sitzung');
      add(out, b);
    }
    return out;
  }
  function onlineApi() {
    var o = create(null);
    o.connect = function () { rpc('connect', '[]'); };
    o.disconnect = function () { rpc('disconnect', '[]'); };
    o.getMaxApduLength = function () { return apduOf(rpc('getMaxApduLength', '[]')); };
    o.invokeFunctionProperty = function (obj, pid, bytes) { return fnProp('invokeFunctionProperty', obj, pid, bytes); };
    o.readFunctionProperty = function (obj, pid, bytes) { return fnProp('readFunctionProperty', obj, pid, bytes); };
    o.writeProperty = function () { fail('unsupported', 'online.writeProperty'); };
    o.readProperty = function () { fail('unsupported', 'online.readProperty'); };
    return o;
  }
  function progressApi() {
    var o = create(null);
    o.setText = function (t) {
      progText = typeof t === 'string' ? apply(sSlice, t, [0, 200]) : typeof t === 'number' ? Str(t) : '';
      progDirty = true; flushProgress(false);
    };
    o.setProgress = function (v) {
      var n = Num(v);
      if (n - n === 0) { progVal = n; progDirty = true; flushProgress(false); }
    };
    o.isCanceled = function () { return rpc('isCanceled', '[]').canceled === true; };
    return o;
  }`;

const CONFIG = `
    if (m.type === 'online-config') {
      if (cfgSet || scriptLoaded) { send({ type: 'ready', id: m.id, code: 'cfgSet' }); return; }
      if (typeof m.endpoint !== 'string' || typeof m.token !== 'string' || m.token.length < 1 || m.token.length > 200
        || (apply(sIndexOf, m.endpoint, ['http://']) !== 0 && apply(sIndexOf, m.endpoint, ['https://']) !== 0)) {
        send({ type: 'ready', id: m.id, code: 'cfgInvalid' }); return;
      }
      epC = m.endpoint; tokC = m.token; langC = m.lang === 'en' ? 'en' : 'de'; cfgSet = true;
      send({ type: 'ready', id: m.id });
      return;
    }`;
const INIT = `
      if (!cfgSet) { send({ type: 'ready', id: m.id, code: 'cfgMissing' }); return; }
      scriptLoaded = true;`;

export const SANDBOX_ONLINE_WORKER_SOURCE = buildWorkerSource({
  pre: PRE,
  api: API,
  config: CONFIG,
  init: INIT,
  readyOn: "m.type === 'init' || m.type === 'online-config'",
  flush: 'flushProgress(true);',
  effect: 'effectOf',
  onlineExpr: "guard('online', onlineApi())",
  progressExpr: "guard('progress', progressApi(), true)",
});
